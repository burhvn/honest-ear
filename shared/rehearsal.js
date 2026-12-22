import { detectLang } from './lang.js';

/**
 * setup -> scene <-> coaching. Two agents hear the same microphone: a partner who plays
 * the scene in Spanish and a coach who helps in English. The language the learner used decides which
 * one is heard. The partner's lines are spoken by a native Spanish voice, never by the agent itself.
 */
export class Rehearsal {
  /**
   * @param send     { partner(event), coach(event) }
   * @param play     (base64) => void
   * @param flush    () => void
   * @param sayLine  (text) => void   Spanish in a native voice, after what's queued
   * @param ui       { scene(state), caption(text), user(text), agent(who, text) }
   */
  constructor({ send, play, flush, sayLine, ui }) {
    Object.assign(this, { send, play, flush, sayLine, ui });
    this.state = 'setup';
    this.last = {};               // latest event type per agent
    this.on = { coach: true };    // whose current reply may be heard (the coach's greeting, at first)
    this.line = null;
    this.results = { coach: [], partner: [] };
    this.said = false;            // the partner has had its turn
    this.nudges = 0;
  }

  #set(next) {
    if (next === this.state) return;
    this.state = next;
    this.ui.scene(next);
  }

  /** Who should answer this? Unclear words ("okay", "Madrid") stay with whoever they were talking to. */
  #addressee(text) {
    if (this.state === 'setup') return 'partner'; // the briefing: the scene opens in reply
    const lang = detectLang(text);
    if (lang === 'en') return 'coach';
    if (lang === 'es') return 'partner';
    return this.state === 'coaching' ? 'coach' : 'partner';
  }

  handle(who, ev) {
    const on = this.on[who];
    if (/^(reply\.(started|done)|input\.speech\.started)$/.test(ev.type)) this.last[who] = ev.type;
    switch (ev.type) {
      case 'transcript.user.delta':
        if (who === 'coach') this.ui.caption(ev.text);
        break;
      case 'transcript.user': {
        // Each agent transcribes for itself, so each decides for itself. That avoids a race.
        const to = this.#addressee(ev.text);
        this.on[who] = to === who;
        if (who === 'partner') { this.said = false; this.nudges = 0; }
        else this.flush(); // they've moved on, so stop any line still playing
        if (this.state !== 'setup') this.#set(to === 'coach' ? 'coaching' : 'scene');
        if (who === 'coach') { this.ui.caption(ev.text); this.ui.user(ev.text); }
        break;
      }
      case 'reply.audio':
        if (on && who === 'coach') this.play(ev.data);
        break;
      case 'transcript.agent':
        if (!on) break;
        if (who === 'partner') { if (detectLang(ev.text) === 'es') this.#act(ev.text); break; } // forgot to use say_line
        this.ui.agent(who, ev.text);
        if (!this.line) this.ui.caption(ev.text);
        break;
      case 'tool.call': {
        const spanish = ev.arguments?.spanish;
        if (on && spanish && who === 'partner') this.#act(spanish);
        if (on && spanish && who === 'coach') { this.line = spanish; this.ui.caption(spanish); }
        const next = who === 'partner' ? 'Reply only "ok" and wait.' : 'In a few English words, tell them to try that line. Do not say it.';
        this.results[who].push({ type: 'tool.result', call_id: ev.call_id, result: JSON.stringify({ ok: true, next }) });
        this.#sendResults(who);
        break;
      }
      case 'reply.done':
        if (ev.status === 'interrupted') {
          this.results[who] = [];
          if (who === 'coach') { this.line = null; if (on) this.flush(); }
          break;
        }
        // The line follows the coach's sentence, not the silent tool call before it.
        if (who === 'coach' && on && this.line && !this.results.coach.length) { this.sayLine(this.line); this.ui.agent('line', this.line); this.line = null; }
        // The model sometimes answers without using say_line, which would leave a silence.
        if (who === 'partner' && on && !this.said && this.nudges++ < 2) {
          this.send.partner({ type: 'reply.create', instructions: "It is your character's turn and the learner heard nothing. Call say_line now with your character's next line, in Spanish." });
        }
        this.#sendResults(who);
        break;
    }
  }

  /** The partner's line for this turn. Only one, however many times the agent tries. */
  #act(text) {
    if (this.said) return;
    this.said = true;
    this.#set('scene');
    this.ui.agent('partner', text);
    this.ui.caption(text);
    this.sayLine(text);
    this.send.coach({ type: 'conversation.message', role: 'system', content: `The actor just said: "${text}"` });
  }

  #sendResults(who) {
    if (this.last[who] === 'reply.done') this.results[who].splice(0).forEach((r) => this.send[who](r));
  }
}
