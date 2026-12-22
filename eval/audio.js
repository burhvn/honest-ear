import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'node:path';

export const RATE = 24000;
export const dir = (p) => fileURLToPath(new URL(p, import.meta.url));
const REAL = dir('./clips/real/'), SYNTH = dir('./clips/synthetic/');

const FRAME = RATE / 50; // 20 ms

/** First and last moment of speech in ms, from loudness. Fine for clean clips; check noisy ones by ear. */
export function speechBounds(pcm) {
  const loud = [];
  for (let i = 0; i + FRAME <= pcm.length; i += FRAME) {
    let sum = 0;
    for (let k = i; k < i + FRAME; k++) sum += pcm[k] ** 2;
    loud.push(Math.sqrt(sum / FRAME));
  }
  const floor = Math.max(150, Math.max(0, ...loud) * 0.03);
  return { start: Math.max(0, loud.findIndex((l) => l > floor)) * 20, end: (loud.findLastIndex((l) => l > floor) + 1) * 20 };
}

export function loadClips() {
  const { clips } = JSON.parse(readFileSync(dir('./clips.json')));
  const real = readdirSync(REAL).filter((f) => f !== 'README.md');
  return clips.map((clip) => {
    const file = real.find((f) => parse(f).name === clip.id);
    let pcm;
    if (file) {
      const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', REAL + file, '-f', 's16le', '-ac', '1', '-ar', String(RATE), '-'], { maxBuffer: 1 << 28 });
      pcm = new Int16Array(new Uint8Array(raw).buffer);
    } else {
      const path = `${SYNTH}${clip.id}.pcm`;
      if (!existsSync(path)) throw new Error(`No audio for ${clip.id}. Run "npm run clips" (macOS), or add a recording to eval/clips/real.`);
      pcm = new Int16Array(new Uint8Array(readFileSync(path)).buffer);
    }
    return { ...clip, source: file ? 'real' : 'synthetic', pcm, bounds: speechBounds(pcm) };
  });
}

/** Send a clip at real speed, then silence until stop() is called. Returns the audio clock's start. */
export function streamRealTime(pcm, onChunk) {
  const CHUNK = RATE / 20; // 50 ms
  const t0 = performance.now();
  let sent = 0;
  const timer = setInterval(() => {
    while (sent * 50 <= performance.now() - t0) { // catch up if the timer ran late
      const c = new Int16Array(CHUNK);
      c.set(pcm.subarray(sent * CHUNK, (sent + 1) * CHUNK));
      onChunk(Buffer.from(c.buffer));
      sent++;
    }
  }, 10);
  return { t0, stop: () => clearInterval(timer) };
}
