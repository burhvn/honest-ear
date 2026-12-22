// Tiny English/Spanish detector. Voice Agent transcripts carry no language field, and the
// rehearsal screen needs an answer straight away, so common function words are enough.

const EN = new Set(`a an the i i'm i'd you he she it it's we they my your this that is are was were do does did
don't can can't could would should what what's how when where why who which and or but not to of for with in on at from
have has had say said mean means wait stop sorry please help again repeat slower know think want need like right
okay correct was word english spanish tell me let's about there so if just get got go`.split(/\s+/));

const ES = new Set(`el la los las un una unos unas yo tú tu usted él ella nosotros ellos mi su es son está están
estoy soy eres hay qué que cómo como cuándo dónde donde por para con sin de del en y o pero muy más sí hola gracias
buenos buenas días tardes noches quiero quisiera tengo tiene puedo puede necesito me te se lo le al este esta eso
cuánto cuesta bien también aquí ahora vale claro favor`.split(/\s+/));

export const FILLERS = new Set(['um', 'umm', 'uh', 'uhm', 'er', 'erm', 'eh', 'em', 'hmm', 'mm', 'ah', 'oh', 'este']);

export function words(text) {
  return (text || '').normalize('NFC').toLowerCase().replace(/’/g, "'").match(/[\p{L}\p{N}']+/gu) || [];
}

/** @returns {'es'|'en'|'mixed'|null} null means too little evidence to say. */
export function detectLang(text) {
  let en = 0, es = 0;
  for (const w of words(text)) {
    if (FILLERS.has(w)) continue;
    if (ES.has(w) || /[ñáéíóú]/.test(w)) es++;
    else if (EN.has(w)) en++;
  }
  if (/[¿¡]/.test(text || '')) es++;
  if (!en && !es) return null;
  if (en >= 2 * es) return 'en';
  if (es >= 2 * en) return 'es';
  return 'mixed';
}
