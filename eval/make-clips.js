// Builds stand-in clips from the voices that ship with macOS. They prove the tool works.
// They do NOT prove a provider works: a synthetic voice makes "mistakes" crisply, real learners don't.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RATE, dir, speechBounds } from './audio.js';

if (process.platform !== 'darwin') { console.error('Synthetic clips need macOS. Put recordings in eval/clips/real instead.'); process.exit(1); }

const { clips } = JSON.parse(readFileSync(dir('./clips.json')));
const out = dir('./clips/synthetic/');
const tmp = mkdtempSync(join(tmpdir(), 'clips-'));
const run = promisify(execFile);
let n = 0;
mkdirSync(out, { recursive: true });

async function speak(voice, text) {
  const wav = join(tmp, `${n++}.wav`);
  await run('say', ['-v', voice, '-r', '150', '-o', wav, `--data-format=LEI16@${RATE}`, text]);
  const { stdout: raw } = await run('ffmpeg', ['-v', 'error', '-i', wav, '-f', 's16le', '-ac', '1', '-ar', String(RATE), '-'], { maxBuffer: 1 << 28, encoding: 'buffer' });
  const pcm = new Int16Array(new Uint8Array(raw).buffer);
  const { start, end } = speechBounds(pcm); // trim, so pauses are as long as the script says
  return pcm.slice((start * RATE) / 1000, (end * RATE) / 1000);
}
const silence = (ms) => new Int16Array((ms * RATE) / 1000);

async function build(clip) {
  const parts = [silence(300)];
  for (const [i, s] of clip.say.entries()) {
    if (typeof s === 'number') { parts.push(silence(s)); continue; }
    if (i && typeof clip.say[i - 1] !== 'number') parts.push(silence(80));
    parts.push(await speak(...s));
  }
  const pcm = Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)));
  writeFileSync(`${out}${clip.id}.pcm`, pcm);
  console.log(clip.id.padEnd(10), `${(pcm.length / 2 / RATE).toFixed(1)}s`, clip.said);
}

const queue = [...clips];
await Promise.all(Array.from({ length: 4 }, async () => { for (let c; (c = queue.shift());) await build(c); }));
rmSync(tmp, { recursive: true });
