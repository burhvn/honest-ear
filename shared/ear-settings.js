// What the second ear is told. Never the phrase itself: only that a beginner is speaking, and which
// slips are likely. Left alone, the model corrects those slips ("una vaso" becomes "un vaso").
import { EAR_MODEL, SAMPLE_RATE } from './config.js';
import { compare, likeness } from './verdict.js';

const PROMPT = 'A beginner learning Spanish repeats short phrases and makes grammar mistakes, such as the wrong gender, verb ending or word.';

// The slips English speakers make most: gender, singular/plural verbs, and ser/estar.
const SWAPS = {
  un: ['una'], una: ['un'], el: ['la'], la: ['el'], los: ['las'], las: ['los'], del: ['de la'], al: ['a la'],
  mucho: ['mucha'], mucha: ['mucho'], muchos: ['muchas'], muchas: ['muchos'], mi: ['mí'], por: ['para'], para: ['por'],
  es: ['está'], está: ['es'], son: ['están'], están: ['son'], soy: ['estoy'], estoy: ['soy'], era: ['estaba'], estaba: ['era'],
  gusta: ['gustan'], gustan: ['gusta'], hay: ['está'], tengo: ['tiene'], tiene: ['tengo'], quiero: ['quiere'], quiere: ['quiero'],
};
// cansado / cansada. Only for endings where the other gender is also a real word.
const gender = (w) => (/[ai]do$/.test(w) ? [`${w.slice(0, -1)}a`] : /[ai]da$/.test(w) ? [`${w.slice(0, -1)}o`] : []);
const split = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

/**
 * The phrase with one word wrong, several ways. Real words only: measured live, made-up words in
 * the list ("tengo hambrea") stop it working. So rules build it, and the tutor's model may add
 * at most two sound-alikes, as [{ word: 'hambre', sounds_like: 'hombre' }].
 */
export function likelyMistakes(target, soundAlikes = []) {
  const T = split(target);
  const swap = (i, x) => [...T.slice(0, i), x, ...T.slice(i + 1)].join(' ');
  const heard = soundAlikes.slice(0, 2)
    .filter((s) => typeof s?.word === 'string' && typeof s?.sounds_like === 'string')
    .map((s) => ({ i: T.indexOf(s.word.toLowerCase()), x: split(s.sounds_like) }))
    .filter(({ i, x }) => i >= 0 && x.length === 1 && likeness(T[i], x[0]) >= 0.6)
    .map(({ i, x }) => swap(i, x[0]));
  const rules = T.flatMap((w, i) => (SWAPS[w] || gender(w)).map((x) => swap(i, x)));
  // Never the answer, not even with only an accent missing.
  return [...new Set([...rules, ...heard])]
    .filter((g) => g.length <= 50 && !['match', 'accent', 'empty'].includes(compare(target, g).status))
    .slice(0, 12);
}

export function earParams(target = '', soundAlikes = []) {
  const mistakes = likelyMistakes(target, soundAlikes);
  return {
    sample_rate: String(SAMPLE_RATE),
    speech_model: EAR_MODEL,
    mode: 'manual',                // we end the turn, so it can't cut anyone off
    previous_context_n_turns: '0', // don't carry over what the tutor just said
    prompt: PROMPT,
    ...(mistakes.length && { keyterms_prompt: JSON.stringify(mistakes) }),
  };
}
