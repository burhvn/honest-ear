import { detectLang } from './lang.js';

/**
 * setup -> scene <-> coaching. The model does the acting. This only keeps the screen in step.
 * The learner's language flips it instantly, then the agent's own reply confirms or corrects it.
 */
export class Rehearsal {
  constructor(onChange) { this.state = 'setup'; this.onChange = onChange; }

  #set(next) {
    if (next === this.state) return;
    this.state = next;
    this.onChange(next);
  }

  user(text) {
    if (this.state === 'setup') return; // English here is the briefing, not a pause
    const lang = detectLang(text);
    if (lang === 'en') this.#set('coaching');
    if (lang === 'es') this.#set('scene');
  }

  agent(text) {
    const langs = text.split(/(?<=[.!?])\s+/).map(detectLang);
    // The first Spanish sentence raises the curtain, even after "Understood, I'll be the landlord."
    if (this.state === 'setup') return langs.includes('es') ? this.#set('scene') : undefined;
    // After that, how a reply opens is what counts: coaching often ends by quoting a Spanish line.
    const lang = langs.find(Boolean);
    if (lang === 'es') this.#set('scene');
    if (lang === 'en') this.#set('coaching');
  }
}
