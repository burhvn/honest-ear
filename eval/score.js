import { compare } from '../shared/verdict.js';
import { words } from '../shared/lang.js';

export function wer(reference, heard) {
  const r = words(reference), h = words(heard);
  let row = h.map((_, j) => j + 1);
  row.unshift(0);
  r.forEach((w, i) => {
    const next = [i + 1];
    h.forEach((x, j) => next.push(Math.min(row[j] + (w === x ? 0 : 1), row[j + 1] + 1, next[j] + 1)));
    row = next;
  });
  return { errors: row.at(-1), total: r.length };
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** 95% Wilson interval: how far a rate from so few clips can be trusted. */
export function wilson(k, n) {
  if (!n) return null;
  const z = 1.96, p = k / n, d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

/** One clip. Every provider gets the same transcript-only check, so confidence scores don't tilt it. */
export function scoreClip(clip, result) {
  if (result.error) return { id: clip.id, type: clip.type, error: result.error };
  const finals = result.finals.filter((f) => f.text.trim());
  const text = finals.map((f) => f.text).join(' ');
  const end = clip.bounds.end;
  const answered = result.replyAt ?? finals.at(-1)?.at ?? null;
  const row = {
    id: clip.id, type: clip.type, said: clip.said, heard: text,
    // A system that talks is judged on whether it talked over the learner. Speech-to-text alone is
    // judged on whether it called the end of the turn too soon.
    cutOff: result.spokeOver ?? finals.some((f) => f.at < end),
    responseMs: answered == null || answered < end ? null : Math.round(answered - end),
  };
  if (clip.type === 'mixed') row.wer = wer(clip.said, text);
  else if (finals.at(-1)?.verdict) Object.assign(row, { praised: finals.at(-1).verdict === 'match', heard: finals.at(-1).ear ?? '', verdict: finals.at(-1).verdict });
  else row.praised = compare(clip.target, text).status === 'match';
  return row;
}

export function summarise(rows) {
  const ok = rows.filter((r) => !r.error);
  const of = (...types) => ok.filter((r) => types.includes(r.type));
  const rate = (list, test) => ({ k: list.filter(test).length, n: list.length });
  const mixed = of('mixed');
  return {
    falsePraise: rate(of('wrong'), (r) => r.praised),
    falseAlarm: rate(of('right', 'pause'), (r) => !r.praised),
    cutOff: rate(of('pause'), (r) => r.cutOff),
    mixedWer: { k: mixed.reduce((s, r) => s + r.wer.errors, 0), n: mixed.reduce((s, r) => s + r.wer.total, 0) },
    chatResponseMs: median(mixed.map((r) => r.responseMs).filter((x) => x != null)),
    attemptResponseMs: median(of('right', 'wrong', 'pause').map((r) => r.responseMs).filter((x) => x != null)),
    failed: rows.length - ok.length,
  };
}

export const METRICS = [
  ['falsePraise', 'False praise', 'wrong attempts passed as right'],
  ['falseAlarm', 'False alarm', 'right attempts not passed'],
  ['cutOff', 'Cut off mid-phrase', 'hesitant attempts ended early'],
  ['mixedWer', 'Mixed-language word errors', 'English and Spanish together'],
  ['chatResponseMs', 'Response time, chat', 'median'],
  ['attemptResponseMs', 'Response time, attempt', 'median, includes deliberate patience'],
];

const pct = (x) => `${Math.round(x * 100)}%`;
export function cell(key, value, marks) {
  const max = marks[key].max;
  if (key.endsWith('Ms')) return value == null ? 'no data' : `${Math.round(value)} ms ${value <= max ? 'PASS' : 'FAIL'}`;
  if (!value.n) return 'no data';
  return `${value.k}/${value.n} (${pct(value.k / value.n)}) ${value.k / value.n <= max ? 'PASS' : 'FAIL'}`;
}
