// Plays the same clips through each provider and prints a scorecard.
//   npm run swap-test -- --providers honest-ear,recorded --only wrong
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { dir, loadClips } from './audio.js';
import { METRICS, cell, scoreClip, summarise, wilson } from './score.js';
import { earAnswer, earMistakes, earPlain, voiceAgent } from './providers/assemblyai.js';
import { honestEar } from './providers/honest-ear.js';
import { INCUMBENT_FILE, deepgram, recorded, simHonest, simTidy } from './providers/others.js';

if (existsSync(dir('../.env'))) process.loadEnvFile(dir('../.env'));

const AAI = 'ASSEMBLYAI_API_KEY';
const each = (run) => ({ run });
const PROVIDERS = {
  recorded: { ...each(recorded), about: "Customer's current provider, from their own run" },
  deepgram: { ...each(deepgram), about: 'Deepgram nova-3 speech-to-text, a stand-in for the current provider', needs: 'DEEPGRAM_API_KEY' },
  'honest-ear': { ...each(honestEar), stream: true, about: 'This tutor, end to end', needs: AAI },
  'voice-agent': { ...each(voiceAgent), about: 'AssemblyAI Voice Agent API on its own, default settings', needs: AAI },
  'ear-plain': { batch: earPlain, stream: true, about: 'AssemblyAI speech-to-text, told nothing', needs: AAI },
  'ear-mistakes': { batch: earMistakes, stream: true, about: 'AssemblyAI speech-to-text, told the likely slips', needs: AAI },
  'ear-answer': { batch: earAnswer, stream: true, about: 'AssemblyAI speech-to-text, told the answer', needs: AAI },
  'sim-tidy': { ...each(simTidy), about: 'SIMULATED provider that tidies mistakes', sim: true },
  'sim-honest': { ...each(simHonest), about: 'SIMULATED provider that reports exactly what was said', sim: true },
};

const { values: args } = parseArgs({ options: { providers: { type: 'string' }, only: { type: 'string' }, parallel: { type: 'string', default: '6' }, 'per-minute': { type: 'string', default: '5' } } });
const names = args.providers?.split(',')
  ?? Object.keys(PROVIDERS).filter((n) => (n === 'recorded' ? existsSync(INCUMBENT_FILE) : process.env[PROVIDERS[n].needs]));

const stop = (msg) => { console.error(msg); process.exit(1); };
if (!names.length) stop('No provider is ready. Add ASSEMBLYAI_API_KEY to .env, or try "npm run swap-test:simulate".');
for (const n of names) {
  if (!PROVIDERS[n]) stop(`Unknown provider "${n}". Choose from: ${Object.keys(PROVIDERS).join(', ')}`);
  if (PROVIDERS[n].needs && !process.env[PROVIDERS[n].needs]) stop(`${n} needs ${PROVIDERS[n].needs} in .env`);
}

const marks = JSON.parse(readFileSync(dir('./pass-marks.json')));
let clips;
try { clips = loadClips(); } catch (e) { stop(e.message); }
if (args.only) clips = clips.filter((c) => [c.type, c.id, c.set].includes(args.only));
if (!clips.length) stop(`No clips match "${args.only}".`);

const rows = Object.fromEntries(names.map((n) => [n, []]));

function record(name, clip, result) {
  const row = scoreClip(clip, result);
  rows[name].push({ ...row, finals: result.finals });
  const flags = `${row.praised && clip.type === 'wrong' ? 'FALSE PRAISE  ' : ''}${row.cutOff && clip.type === 'pause' ? 'CUT OFF  ' : ''}`;
  console.log(`${clip.id.padEnd(9)} ${name.padEnd(12)} ${row.error ? `ERROR ${row.error}` : flags + row.heard}`);
}

// AssemblyAI limits NEW streams per minute (free: 5, paid: 200), so they are spaced out.
let nextSlot = 0;
async function streamSlot() {
  const gap = 61000 / Number(args['per-minute']);
  const at = Math.max(Date.now(), nextSlot);
  nextSlot = at + gap;
  await new Promise((r) => setTimeout(r, at - Date.now()));
}

async function attempt(name, clip) {
  const p = PROVIDERS[name];
  for (let tries = 1; ; tries++) {
    if (p.stream && clip.target) await streamSlot();
    const result = await p.run(clip).catch((e) => ({ error: e.message }));
    if (!/too many concurrent sessions/i.test(result.error || '') || tries === 3) return result;
  }
}

await Promise.all(names.map(async (name) => {
  const p = PROVIDERS[name];
  if (p.batch) {
    for (let tries = 1; ; tries++) {
      await streamSlot();
      const got = [];
      await p.batch(clips, (clip, result) => got.push([clip, result]));
      if (/too many concurrent sessions/i.test(got[0]?.[1].error || '') && tries < 4) continue;
      return got.forEach(([clip, result]) => record(name, clip, result));
    }
  }
  const queue = [...clips];
  await Promise.all(Array.from({ length: Math.max(1, Number(args.parallel)) }, async () => {
    for (let clip; (clip = queue.shift());) record(name, clip, await attempt(name, clip));
  }));
}));
names.forEach((n) => rows[n].sort((a, b) => a.id.localeCompare(b.id)));

const sums = Object.fromEntries(names.map((n) => [n, summarise(rows[n])]));
const real = clips.filter((c) => c.source === 'real').length;
const wrongs = clips.filter((c) => c.type === 'wrong').length;
const warnings = [
  names.some((n) => PROVIDERS[n].sim) && '**Includes SIMULATED providers. Those columns are made up to test this tool and measure nobody.**',
  real < clips.length && `${clips.length - real} of ${clips.length} clips are synthetic voices. They check the tool, not the providers. Replace them with real learners before drawing conclusions.`,
  !marks.agreed_with_customer && 'Pass marks are a draft. Agree them with the customer before looking at results.',
  wrongs && `Pilot size: even 0 out of ${wrongs} wrong attempts praised is consistent with a true rate of up to ${Math.round(wilson(0, wrongs)[1] * 100)}%.`,
  ...names.filter((n) => sums[n].failed).map((n) => `${n}: ${sums[n].failed} clips errored and are left out of its scores.`),
].filter(Boolean);

const table = [
  ['Measure', 'Pass mark', ...names],
  ...METRICS.map(([k, label, note]) => [`${label} (${note})`, `≤ ${k.endsWith('Ms') ? `${marks[k].max} ms` : `${marks[k].max * 100}%`}`, ...names.map((n) => cell(k, sums[n][k], marks))]),
];
const md = [
  '# Swap test scorecard', '', `${clips.length} clips, ${real} from real learners. ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC.`, '',
  ...table.flatMap((r, i) => [`| ${r.join(' | ')} |`, ...(i ? [] : [`|${r.map(() => ' - ').join('|')}|`])]), '',
  ...names.map((n) => `- **${n}**: ${PROVIDERS[n].about}`), '', '## Read this first', '', ...warnings.map((w) => `- ${w}`), '',
].join('\n');

const widths = table[0].map((_, c) => Math.max(...table.map((r) => r[c].length)));
console.log(`\n${table.map((r) => r.map((x, c) => x.padEnd(widths[c])).join('  ')).join('\n')}\n`);
warnings.forEach((w) => console.log(`! ${w.replaceAll('**', '')}`));

mkdirSync(dir('./results/'), { recursive: true });
const base = dir(`./results/${new Date().toISOString().replace(/[:.]/g, '-')}`);
writeFileSync(`${base}.md`, md);
writeFileSync(`${base}.json`, JSON.stringify({ marks, summary: sums, rows }, null, 2));
console.log(`\nSaved ${base}.md and .json`);
