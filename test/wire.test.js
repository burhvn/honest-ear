// The swap test's AssemblyAI adapters and the second ear, over real sockets, against the fake server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeAssemblyAI } from './fake-aai.js';
import { earAnswer, earMistakes, voiceAgent } from '../eval/providers/assemblyai.js';
import { openEar } from '../public/ear.js';
import { earParams } from '../shared/ear-settings.js';

const T = 'Estoy cansado';
const clip = { id: 'x', type: 'wrong', target: T, said: 'Estoy casado', pcm: new Int16Array(24000), bounds: { start: 0, end: 1000 } };
const script = [{ primary: 'Estoy cansado', ear: 'Estoy casado', reply: 'Perfect!' }];

test('swap test adapters', async (t) => {
  const fake = await fakeAssemblyAI({ script });
  t.after(fake.close);
  Object.assign(process.env, fake.env);
  const batch = (run) => new Promise((resolve) => run([clip], (_, r) => resolve(r)));
  const [mistakes, answer, agent] = await Promise.all([batch(earMistakes), batch(earAnswer), voiceAgent(clip)]);

  assert.equal(mistakes.finals[0].text, 'Estoy casado');
  assert.ok(mistakes.finals[0].at >= 1400, 'audio goes out at real speed');
  assert.equal(answer.finals.length, 1);
  assert.equal(agent.finals[0].text, 'Estoy cansado');
  assert.ok(agent.replyAt > 1000, 'the greeting is not mistaken for the reply');
  assert.equal(agent.spokeOver, false);

  const told = fake.seen.earConfig.map((c) => c.keyterms_prompt);
  assert.ok(told.some((k) => k.includes(T)) && told.some((k) => k.length && !k.includes(T)), 'only one session is told the answer');
});

test('second ear: buffers, answers, and fails safe', async (t) => {
  const fake = await fakeAssemblyAI({ script });
  t.after(fake.close);
  const url = async () => `${fake.env.AAI_STREAM_URL}?${new URLSearchParams(earParams())}`;
  const chunk = new Int16Array(1200).buffer;
  const ear = openEar(url);
  for (let i = 0; i < 5; i++) ear.push(chunk, true); // tutor talking: dropped
  for (let i = 0; i < 5; i++) ear.push(chunk, false); // before the socket opens: kept
  ear.push(chunk, false);
  assert.deepEqual(await ear.finish(), { text: '', words: [] });
  assert.equal(fake.seen.earBytes, 6 * 2400);
  ear.close();

  const broken = openEar(async () => { throw new Error('no token'); });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(await broken.finish(), null, 'null becomes "unsure", never praise');
});
