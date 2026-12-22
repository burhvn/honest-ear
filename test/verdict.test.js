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

test('rehearsal: language is the control', () => {
  const seen = [];
  const r = new Rehearsal((s) => seen.push(s));
  r.user("I'm viewing a flat in Madrid"); // briefing, not a pause
  r.agent('Understood. I will be the landlord. Hola, buenos días. ¿Vienes a ver el piso?'); // seen live
  r.agent('Perfecto. Pasa, por favor. ¿Te gusta el salón?');
  r.user('Sí, hola, quiero ver el piso');
  r.user('Wait, how do I ask about the deposit?');
  r.agent('You can say: ¿cuánto es la fianza? Now try it with him.');
  r.agent('You can say, ¿cuánto es la fianza? Hola, el piso es muy luminoso. ¿Has visto las fotos?'); // seen live
  r.user('¿Cuánto es la fianza?');
  assert.deepEqual(seen, ['scene', 'coaching', 'scene']);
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
