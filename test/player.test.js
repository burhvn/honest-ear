// Runs the real playback worklet on a tone delivered the way the API delivers speech.
import test from 'node:test';
import assert from 'node:assert/strict';

let Player;
globalThis.sampleRate = 48000;
globalThis.currentTime = 0;
globalThis.AudioWorkletProcessor = class { port = { sent: [], postMessage(m) { this.sent.push(m); } }; };
globalThis.registerProcessor = (_, c) => { Player = c; };
await import('../public/player-worklet.js');

function play({ ms, lateAt = -1, lateBy = 0, flushAt = -1 }) {
  const p = new Player(), out = [];
  globalThis.currentTime = 0;
  let sent = 0;
  const F = 440, block = 128 / 48000;
  for (let t = 0; t < ms / 1000 + 0.8; t += block) {
    globalThis.currentTime = t;
    while (sent * 10 < ms && t * 1000 >= sent * 10 + (sent >= lateAt && lateAt >= 0 && t * 1000 < lateAt * 10 + lateBy ? lateBy : 0)) {
      const at = sent * 240;
      p.port.onmessage({ data: Int16Array.from({ length: 240 }, (_, i) => 16000 * Math.sin((2 * Math.PI * F * (at + i)) / 24000)) });
      sent++;
    }
    if (flushAt >= 0 && t * 1000 >= flushAt) { p.port.onmessage({ data: 'flush' }); flushAt = Infinity; sent = Infinity; }
    const ch = new Float32Array(128);
    p.process([], [[ch]]);
    out.push(...ch);
  }
  const loud = out.map((v, i) => (Math.abs(v) > 0.01 ? i : -1)).filter((i) => i >= 0);
  const longestGap = loud.slice(1).reduce((m, x, i) => Math.max(m, x - loud[i]), 0);
  const biggestJump = out.slice(1).reduce((m, v, i) => Math.max(m, Math.abs(v - out[i])), 0);
  return { lengthMs: (loud.at(-1) - loud[0]) / 48, longestGapMs: longestGap / 48, biggestJump, done: p.port.sent };
}
const smooth = 0.03; // a 440 Hz tone at this level moves 0.028 per sample at most

test('one continuous sound, no clicks, nothing lost', () => {
  const r = play({ ms: 1000 });
  assert.ok(r.biggestJump < smooth, `jump ${r.biggestJump}`);
  assert.ok(Math.abs(r.lengthMs - 1000) < 10, `length ${r.lengthMs}`);
  assert.deepEqual(r.done, ['done']);
});
test('pieces arriving 100 ms late are not heard', () => {
  const r = play({ ms: 1000, lateAt: 40, lateBy: 100 });
  assert.ok(r.longestGapMs < 1 && r.biggestJump < smooth, JSON.stringify(r));
});
test('a reply shorter than the reserve still plays', () => assert.ok(play({ ms: 80 }).lengthMs > 70));
test('being interrupted stops quickly without a click', () => {
  const r = play({ ms: 1000, flushAt: 600 });
  assert.ok(r.lengthMs < 500 && r.biggestJump < smooth, JSON.stringify(r));
});
