// The verdict is plain code, not the language model's opinion. It compares WORDS. It knows
// nothing about accent or pronunciation, and nothing here should claim otherwise.

import { words, detectLang, FILLERS } from './lang.js';
import { MIN_WORD_CONFIDENCE } from './config.js';

const NUMBERS = `cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince
dieciséis diecisiete dieciocho diecinueve veinte`.split(/\s+/);

const tokens = (text) => words(text).map((w) => (/^\d+$/.test(w) && NUMBERS[+w]) || w);

// Drops á/é/í/ó/ú/ü but keeps ñ, which is a different letter (año / ano).
const plain = (w) => w.normalize('NFD').replace(/[\u0301\u0308]/g, '').normalize('NFC');

// 1 for the same letters, 0 for nothing in common.
export function likeness(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j - 1] + (a[i - 1] !== b[j - 1]), row[j] + 1, next[j - 1] + 1));
    row = next;
  }
  return 1 - row.at(-1) / Math.max(a.length, b.length);
}

/**
 * What's left once hesitation is taken out: "quiero, um, un... un vaso" is "quiero un vaso". Fillers go,
 * and so does the first copy of anything said twice in a row, unless the phrase itself has it.
 */
function steady(heard, T) {
  const H = heard.map((w, at) => ({ w, at })).filter(({ w }) => T.includes(w) || !FILLERS.has(w));
  const same = (list, i, n) => i + 2 * n <= list.length && list.slice(i, i + n).join(' ') === list.slice(i + n, i + 2 * n).join(' ');
  for (let n = 4; n > 0; n--)
    for (let i = 0; i + 2 * n <= H.length;) {
      const run = H.slice(i, i + n).map((x) => x.w).join(' ');
      const wanted = T.some((_, k) => same(T, k, n) && T.slice(k, k + n).join(' ') === run);
      if (!wanted && same(H.map((x) => x.w), i, n)) H.splice(i, n);
      else i++;
    }
  return H;
}

/**
 * Line up what was heard against the target. Words before and after the phrase are set aside
 * first, so "um, okay... quiero agua" can still match "quiero agua".
 */
export function compare(target, heard) {
  const T = tokens(target), said = tokens(heard), kept = steady(said, T), H = kept.map((x) => x.w);
  if (!H.length || !T.length) return { status: 'empty', slots: T.map((e) => ({ expected: e, heard: null, status: 'missing' })), okRatio: 0, aside: [] };

  // Similar words cost a little less, so "una" lines up with "un" and not with "agua".
  const alike = (a, b) => likeness(a, b) >= 0.5;
  const cost = (a, b) => (a === b ? 0 : plain(a) === plain(b) ? 0.1 : alike(a, b) ? 1 - 0.3 * likeness(a, b) : 1);
  // D[i][j]: cheapest way to cover the first i target words, ending at heard word j.
  const D = Array.from({ length: T.length + 1 }, (_, i) => Array.from({ length: H.length + 1 }, () => i));
  for (let i = 1; i <= T.length; i++)
    for (let j = 1; j <= H.length; j++)
      D[i][j] = Math.min(D[i - 1][j - 1] + cost(T[i - 1], H[j - 1]), D[i - 1][j] + 1, D[i][j - 1] + 1);

  let end = 0;
  for (let j = 1; j <= H.length; j++) if (D[T.length][j] <= D[T.length][end]) end = j;

  const near = (a, b) => Math.abs(a - b) < 1e-9;
  const slots = [];
  let i = T.length, j = end;
  while (i > 0) {
    // On a tie, "quiero una un vaso" has an extra "una". It isn't "una" in place of "quiero".
    const extra = j > 0 && !alike(T[i - 1], H[j - 1]) && near(D[i][j], D[i][j - 1] + 1);
    if (j > 0 && !extra && near(D[i][j], D[i - 1][j - 1] + cost(T[i - 1], H[j - 1]))) {
      const c = cost(T[i - 1], H[j - 1]);
      slots.unshift({ expected: T[i - 1], heard: H[j - 1], status: c === 0 ? 'ok' : c <= 0.1 ? 'accent' : 'wrong', at: kept[j - 1].at });
      i--; j--;
    } else if (!extra && near(D[i][j], D[i - 1][j] + 1)) {
      slots.unshift({ expected: T[i - 1], heard: null, status: 'missing' });
      i--;
    } else {
      slots.unshift({ expected: null, heard: H[j - 1], status: 'extra', at: kept[j - 1].at });
      j--;
    }
  }

  const before = H.slice(0, j), after = H.slice(end);
  const harmless = (seg) => {
    const real = seg.filter((w) => !FILLERS.has(w));
    return !real.length || detectLang(real.join(' ')) === 'en' || real.every((w) => T.includes(w));
  };
  const has = (s) => slots.some((x) => x.status === s);
  const firstMissing = slots.findIndex((s) => s.status === 'missing');
  const cutShort = firstMissing > 0
    && slots.slice(0, firstMissing).every((s) => s.status === 'ok')
    && slots.slice(firstMissing).every((s) => s.status === 'missing');

  // They stopped before the last word, whether or not the start was right.
  const unfinished = slots.at(-1).status === 'missing' && slots.some((s) => s.status === 'ok');

  let status = 'match';
  if (cutShort) status = 'partial';
  else if (has('wrong') || has('missing') || has('extra')) status = 'mismatch';
  else if (!harmless(before) || !harmless(after)) status = 'extra'; // e.g. "no quiero agua"
  else if (has('accent')) status = 'accent'; // e.g. hablo / habló: a spelling slip or a real one

  // A short word can come back as a hum: "un" as "um". Then we can't say it was missing.
  const hums = said.filter((w) => FILLERS.has(w));
  const hummed = status === 'mismatch' && slots.every((s) => s.status === 'ok'
    || (s.status === 'missing' && hums.some((h) => likeness(h, s.expected) >= 0.5)));

  return { status, unfinished, hummed, slots, okRatio: slots.filter((s) => s.status === 'ok').length / T.length, aside: [...before, ...after] };
}

/** Lowest confidence across the words that make up the phrase, or null if unknown. */
function phraseConfidence(slots, earWords) {
  const conf = (earWords || []).flatMap((w) => tokens(w.text).map(() => w.confidence));
  const used = slots.filter((s) => s.at != null).map((s) => conf[s.at]).filter((c) => typeof c === 'number');
  return used.length ? Math.min(...used) : null;
}

/**
 * Praise needs both ears to agree and the unprimed one to be confident. Every other route ends
 * in "wrong word", "unfinished" or "unsure". A failure of our own never becomes praise.
 *
 * @param heardBefore what the second ear heard on the last attempt. The same slip twice isn't a fluke.
 * @param primary what the Voice Agent API heard (may be primed by the tutor saying the phrase)
 * @param ear     {text, words:[{text,confidence}]} from the second ear, or null if unavailable
 */
export function judge({ target, primary, ear, heardBefore = null, minConfidence = MIN_WORD_CONFIDENCE }) {
  const p = compare(target, primary);
  const out = (kind, reason, c = p, heard = primary) => ({
    kind, reason, expected: target, heard, slots: c.slots, primary, ear: ear?.text ?? null, unfinished: Boolean(c.unfinished),
  });

  const size = tokens(target).length;
  const english = p.aside.filter((w) => !FILLERS.has(w));
  const isTalk = (detectLang(primary) === 'en' && p.okRatio < 0.5)
    || (english.length >= 3 && english.length > size && detectLang(english.join(' ')) === 'en');
  if (isTalk) return out('other', 'not_an_attempt');

  if (!ear) return out('unsure', 'no_second_ear');
  const e = compare(target, ear.text);
  const say = (kind, reason) => out(kind, reason, e, ear.text);

  if (e.status === 'empty') return out('unsure', 'second_ear_heard_nothing');
  if (e.status === 'partial') return p.status === 'match' ? say('unsure', 'ears_disagree') : say('incomplete', 'stopped_early');
  if (e.hummed) return say('unsure', 'heard_a_hum');
  if (e.status === 'mismatch') {
    if (p.status !== 'match') return say('mismatch', 'different_words');
    return heardBefore && tokens(heardBefore).join(' ') === tokens(ear.text).join(' ') ? say('mismatch', 'heard_twice') : say('unsure', 'ears_disagree');
  }
  if (e.status === 'extra') return say('unsure', 'extra_words');
  if (e.status === 'accent') return say('unsure', 'accent_mark_differs');
  if (p.status !== 'match' && !p.hummed) return say('unsure', 'ears_disagree');
  const conf = phraseConfidence(e.slots, ear.words);
  if (conf != null && conf < minConfidence) return say('unsure', 'low_confidence');
  return say('match', 'both_ears_agree');
}
