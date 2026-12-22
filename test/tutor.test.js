import test from 'node:test';
import assert from 'node:assert/strict';
import { Tutor } from '../shared/tutor.js';
import { tutorSession } from '../shared/prompts.js';

const T = '¿Dónde está la biblioteca?';
const tick = () => new Promise((r) => setImmediate(r));

function rig({ patience = true, patienceMs = 40 } = {}) {
  const log = { said: [], sent: [], played: [], agent: [], withheld: [], closed: 0 };
  const heard = []; // what the second ear will return, in order
  const tutor = new Tutor({
    send: (e) => log.sent.push(e),
    openEar: () => ({ finish: async () => heard.shift() ?? null, close: () => log.closed++ }),
    play: (a) => log.played.push(a), flush: () => log.played.push('FLUSH'), patience, patienceMs,
    sayPhrase: (t) => log.said.push(t),
    ui: { user() {}, agent: (t) => log.agent.push(t), attempt() {}, verdict() {}, withheld: (t) => log.withheld.push(t) },
  });
  const say = async (...evs) => { for (const e of evs) { tutor.handle(e); await tick(); } };
  const arm = () => say({ type: 'reply.started' }, { type: 'tool.call', name: 'start_attempt', call_id: 'a', arguments: { phrase: T, meaning: 'x' } }, { type: 'reply.done', status: 'completed' });
  const speak = (primary, second) => { heard.push(second && { text: second, words: [] }); return say({ type: 'input.speech.started' }, { type: 'transcript.user', text: primary }); };
  const reply = (audio, ...middle) => [{ type: 'reply.started' }, { type: 'reply.audio', data: audio }, ...middle, { type: 'transcript.agent', text: audio }, { type: 'reply.done', status: 'completed' }];
  const check = { type: 'tool.call', name: 'check_attempt', call_id: 'c', arguments: {} };
  const result = () => JSON.parse(log.sent.findLast((e) => e.type === 'tool.result').result);
  return { tutor, log, say, arm, speak, reply, check, result };
}

test('tool results wait for reply.done', async () => {
  const r = rig();
  const results = () => r.log.sent.filter((e) => e.type === 'tool.result').length;
  await r.say({ type: 'reply.started' }, { type: 'tool.call', name: 'start_attempt', call_id: 'a', arguments: { phrase: T } });
  assert.equal(results(), 0);
  await r.say({ type: 'reply.done', status: 'completed' });
  assert.equal(results(), 1);
});

test('a tidied-up transcript does not earn praise', async () => {
  const r = rig();
  await r.arm();
  await r.speak(T, '¿Dónde es la biblioteca?');
  await r.say(...r.reply('early', r.check));
  assert.equal(r.result().verdict, 'unsure');
  await r.say(...r.reply('one more go'));
  assert.deepEqual(r.log.played, ['one more go'], 'nothing said before the verdict is played');
  assert.deepEqual(r.log.agent, ['one more go'], 'or shown');
});

test('praise without a check never reaches the learner', async () => {
  const r = rig();
  await r.arm();
  await r.speak(T, '¿Dónde es la biblioteca?');
  await r.say(...r.reply('Perfect!'));
  assert.deepEqual(r.log.played, []);
  assert.deepEqual(r.log.withheld, ['Perfect!']);
  assert.match(r.log.sent.at(-1).instructions, /Do not say it was right/);
});

test('a question during an attempt is answered normally', async () => {
  const r = rig();
  await r.arm();
  await r.speak('What does that mean?', 'What does that mean?');
  await r.say(...r.reply('It means where is the library'));
  assert.deepEqual(r.log.played, ['It means where is the library']);
  assert.ok(r.tutor.attempt, 'still waiting for the attempt');
});

test('two halves of an interrupted phrase are joined', async () => {
  const r = rig();
  await r.arm();
  await r.speak('Dónde está', 'Dónde está');
  await r.say({ type: 'reply.started' }, { type: 'reply.done', status: 'interrupted' });
  await r.speak('la biblioteca', 'la biblioteca');
  await r.say(...r.reply('x', r.check));
  assert.equal(r.result().verdict, 'match');
  assert.equal(r.log.closed, 1, 'second ear closed after a match');
});

test('an unfinished phrase is waited for, then joined', async () => {
  const r = rig();
  await r.arm();
  await r.speak('Dónde está', 'Dónde está');
  await r.say(...r.reply('You stopped', r.check));
  const results = () => r.log.sent.filter((e) => e.call_id === 'c').length;
  assert.equal(results(), 0, 'says nothing while they think');
  const pace = () => r.log.sent.filter((e) => e.type === 'session.update').map((e) => e.session.input.turn_detection.max_silence);
  assert.deepEqual(pace(), [6000]);
  await r.speak('la biblioteca', 'la biblioteca');
  await r.say({ type: 'reply.started' }, { type: 'reply.done', status: 'completed' });
  assert.equal(results(), 1);
  assert.deepEqual(pace(), [6000, 1280]);
  assert.deepEqual(pace(), [6000, 1280]);
  assert.equal(r.result().verdict, 'match');
});

test('waiting ends if they never finish, and is skipped with patience off', async () => {
  const on = rig();
  await on.arm(); await on.speak('Dónde está', 'Dónde está'); await on.say(...on.reply('x', on.check));
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(on.result().verdict, 'incomplete');
  const off = rig({ patience: false });
  await off.arm(); await off.speak('Dónde está', 'Dónde está'); await off.say(...off.reply('x', off.check));
  assert.equal(off.result().verdict, 'incomplete');
  assert.ok(!off.log.sent.some((e) => e.type === 'session.update'), 'adaptive pacing left alone');
});

test('the same slip twice is no longer "unsure"', async () => {
  const r = rig();
  await r.arm();
  for (const want of ['unsure', 'mismatch']) {
    await r.speak(T, '¿Dónde es la biblioteca?');
    await r.say(...r.reply('x', r.check), ...r.reply('again'));
    assert.equal(r.result().verdict, want);
  }
});

test('the target phrase never goes into transcription settings', async () => {
  const r = rig();
  await r.arm(); await r.speak(T, T); await r.say(...r.reply('x', r.check));
  for (const e of [{ session: tutorSession() }, ...r.log.sent.filter((x) => x.type === 'session.update')]) {
    assert.ok(!e.session.input?.keyterms && !e.session.input?.transcription_prompt);
    assert.ok(!JSON.stringify(e.session.input ?? {}).includes('biblioteca'));
  }
});

test('the native voice says the phrase after teaching and after a miss, not after a match', async () => {
  const r = rig();
  await r.arm();
  assert.deepEqual(r.log.said, [], 'not before it has been introduced');
  await r.say(...r.reply('It means where is the library. Listen and repeat.'));
  assert.deepEqual(r.log.said, [T]);
  await r.speak('¿Dónde es la biblioteca?', '¿Dónde es la biblioteca?');
  await r.say(...r.reply('early', r.check), ...r.reply('I heard es. Listen again.'));
  assert.equal(r.log.said.length, 2);
  await r.speak(T, T);
  await r.say(...r.reply('early', r.check), ...r.reply('Well done. What next?'));
  assert.equal(r.log.said.length, 2);
});
