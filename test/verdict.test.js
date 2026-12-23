import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, judge } from '../shared/verdict.js';
import { detectLang } from '../shared/lang.js';
import { Rehearsal } from '../shared/rehearsal.js';
import { earParams, likelyMistakes } from '../shared/ear-settings.js';
import { scoreClip, summarise, wer } from '../eval/score.js';

const ear = (text, confidence = 0.95) => ({ text, words: text.split(' ').map((t) => ({ text: t, confidence })) });
const T = '¿Dónde está la biblioteca?';

test('compare', () => {
  for (const [target, heard, status] of [
    [T, 'Dónde está la biblioteca.', 'match'],
    [T, 'donde está la biblioteca', 'accent'],
    [T, '¿Dónde es la biblioteca?', 'mismatch'],
    [T, 'Dónde está', 'partial'],
    [T, 'Dónde está um la biblioteca', 'match'],
    [T, 'okay um dónde está la biblioteca', 'match'],
    ['Quiero agua', 'No quiero agua', 'extra'],
    ['Quiero agua', 'quiero quiero agua', 'match'],
    ['Quiero un vaso de agua', 'Quiero un. Un vaso de agua.', 'match'], // restarting after a pause
    ['Quiero un vaso de agua', 'quiero, eh, un vaso, um, un vaso de agua', 'match'],
    ['Quiero un vaso de agua', 'quiero una una vaso de agua', 'mismatch'],
    ['Quiero un vaso de agua', 'quiero una un vaso de agua', 'mismatch'],
    ['Es muy muy grande', 'es muy muy grande', 'match'],
    ['Es muy muy grande', 'es muy grande', 'mismatch'],
    ['Quiero este', 'quiero este', 'match'],
    ['dos cafés', '2 cafés', 'match'],
    ['Tengo un año', 'Tengo un ano', 'mismatch'],
    ['El problema es grande', 'La problema es grande', 'mismatch'],
    [T, '', 'empty'],
  ]) assert.equal(compare(target, heard).status, status, `${target} / ${heard}`);
});

test('praise needs both ears and confidence', () => {
  for (const [primary, second, kind, reason] of [
    [T, ear(T), 'match', 'both_ears_agree'],
    [T, ear('¿Dónde es la biblioteca?'), 'unsure', 'ears_disagree'], // the tidied-up transcript
    ['¿Dónde es la biblioteca?', ear(T), 'unsure', 'ears_disagree'],
    ['¿Dónde es la biblioteca?', ear('¿Dónde es la biblioteca?'), 'mismatch', 'different_words'],
    [T, ear(T, 0.2), 'unsure', 'low_confidence'],
    [T, null, 'unsure', 'no_second_ear'],
    [T, { text: '', words: [] }, 'unsure', 'second_ear_heard_nothing'],
    ['¿Dónde está', ear('Dónde está'), 'incomplete', 'stopped_early'],
    ['What does that mean?', ear('What does that mean?'), 'other', 'not_an_attempt'],
  ]) {
    const v = judge({ target: T, primary, ear: second });
    assert.deepEqual([v.kind, v.reason], [kind, reason], `${primary} / ${second?.text}`);
  }
});

test('a self-correction is described as an extra word, not a swap', () => {
  const { slots } = compare('Quiero un vaso de agua', 'Quiero una. Un vaso de agua.');
  assert.deepEqual(slots.filter((s) => s.status !== 'ok').map((s) => [s.status, s.heard]), [['extra', 'una']]);
});

test('a short word heard as a hum is not a mistake, and not proof either', () => {
  const W = 'Quiero un vaso de agua', hum = 'Quiero. Um. Vaso. De agua.', omitted = 'Quiero vaso de agua';
  for (const [primary, second, kind] of [
    [hum, W, 'match'], // the second ear heard the word clearly
    [W, hum, 'unsure'], [hum, hum, 'unsure'],
    [omitted, W, 'unsure'], [omitted, omitted, 'mismatch'],
    [hum, 'Quiero una vaso de agua', 'mismatch'],
  ]) assert.equal(judge({ target: W, primary, ear: ear(second) }).kind, kind, `${primary} / ${second}`);
  assert.equal(judge({ target: W, primary: hum, ear: ear(W, 0.2) }).kind, 'unsure');
});

test('asking about a one-word phrase is not an attempt at it', () => {
  const q = 'What does hola mean?';
  assert.equal(judge({ target: 'hola', primary: q, ear: ear(q) }).kind, 'other');
});

test('the second ear is told likely mistakes, never the answer', () => {
  const p = earParams(T, [{ word: 'está', sounds_like: 'esta' }, { word: 'está', sounds_like: 'estás' }, { word: 'la', sounds_like: 'las' }]);
  assert.equal(p.previous_context_n_turns, '0');
  const terms = JSON.parse(p.keyterms_prompt);
  assert.ok(terms.includes('dónde es la biblioteca') && terms.includes('dónde está el biblioteca'));
  for (const t of terms) assert.ok(!['match', 'accent'].includes(compare(T, t).status), t);
  assert.ok(terms.includes('dónde estás la biblioteca') && !terms.some((t) => t.includes(' las ')), 'at most two sound-alikes');
  assert.ok(likelyMistakes('Quiero un vaso').includes('quiero una vaso'));
  assert.ok(!('agent_context' in p));
});

test('stopping partway counts as unfinished even after a slip', () => {
  assert.equal(compare('Quiero un vaso de agua', 'Quiero una').unfinished, true);
  assert.equal(compare('Quiero un vaso de agua', 'Quiero una vaso de agua').unfinished, false);
});

test('language detection', () => {
  for (const [t, l] of [['How do I ask about the deposit?', 'en'], ['Quiero ver el piso', 'es'], ['Buenos días, vengo por el flat', 'es'], ['okay', 'en'], ['Madrid', null]])
    assert.equal(detectLang(t), l, t);
});

test('rehearsal: the language decides who is heard', () => {
  const log = [], sent = [];
  const r = new Rehearsal({
    send: { partner: (e) => sent.push(['partner', e.type]), coach: (e) => sent.push(['coach', e.type]) },
    play: (a) => log.push(a), flush() {}, sayLine: (t) => log.push(`native: ${t}`),
    ui: { scene: (s) => log.push(`[${s}]`), caption() {}, user() {}, agent() {} },
  });
  const reply = (who, text) => {
    r.handle(who, { type: 'reply.started' });
    r.handle(who, { type: 'reply.audio', data: `${who}: ${text}` });
    r.handle(who, { type: 'transcript.agent', text });
    r.handle(who, { type: 'reply.done', status: 'completed' });
  };
  const act = (text) => {
    r.handle('partner', { type: 'reply.started' });
    r.handle('partner', { type: 'tool.call', call_id: 'p', arguments: { spanish: text } });
    r.handle('partner', { type: 'reply.done', status: 'completed' });
    reply('partner', 'ok');
  };
  const learner = (text) => ['coach', 'partner'].forEach((w) => r.handle(w, { type: 'transcript.user', text }));

  reply('coach', 'What are you dreading?');
  learner("I'm viewing a flat in Madrid"); // the briefing, not a pause
  reply('coach', 'Go on.'); act('Hola, ¿vienes a ver el piso?');
  learner('Sí, quiero ver el piso');
  reply('partner', 'ok'); // forgot to use say_line
  assert.deepEqual(sent.at(-1), ['partner', 'reply.create']);
  reply('coach', 'Go on.'); act('¿Tienes trabajo?');
  learner('Wait, how do I ask about the deposit?');
  act('Te espero.');
  r.handle('coach', { type: 'reply.started' });
  r.handle('coach', { type: 'tool.call', call_id: 'c', arguments: { spanish: '¿Cuánto es la fianza?' } });
  r.handle('coach', { type: 'reply.done', status: 'completed' });
  reply('coach', 'Ask him like this.');
  learner('Okay'); // unclear: still talking to the coach
  learner('¿Cuánto es la fianza?');
  reply('coach', 'Go on.'); reply('partner', 'Son dos meses.');

  assert.deepEqual(log, [
    'coach: What are you dreading?', '[scene]', 'native: Hola, ¿vienes a ver el piso?', 'native: ¿Tienes trabajo?',
    '[coaching]', 'coach: Ask him like this.', 'native: ¿Cuánto es la fianza?', '[scene]', 'native: Son dos meses.',
  ]);
  assert.equal(sent.filter(([w, t]) => w === 'coach' && t === 'conversation.message').length, 3, 'the coach follows the scene');
});

test('scoring', () => {
  const bounds = { start: 0, end: 2000 };
  const wrong = { id: 'w', type: 'wrong', target: T, said: '¿Dónde es la biblioteca?', bounds };
  const pause = { id: 'p', type: 'pause', target: T, said: T, bounds };
  const rows = [
    scoreClip(wrong, { finals: [{ text: T, at: 2400 }] }),
    scoreClip(pause, { finals: [{ text: 'Dónde está', at: 900 }, { text: 'la biblioteca', at: 2600 }] }),
    scoreClip(pause, { error: 'boom' }),
  ];
  const s = summarise(rows);
  assert.deepEqual(s.falsePraise, { k: 1, n: 1 });
  assert.deepEqual(s.cutOff, { k: 1, n: 1 });
  assert.equal(s.attemptResponseMs, 500);
  assert.equal(s.failed, 1);
  assert.deepEqual(wer('a b c', 'a x c d'), { errors: 2, total: 3 });
});
