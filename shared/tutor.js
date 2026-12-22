// The tutor's brain on our side of the socket. No DOM and no network, so tests can drive it.

import { judge } from './verdict.js';
import { guidance } from './prompts.js';
import { PACE, PATIENCE_MS } from './config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Tutor {
  /**
   * @param send     (event) => void            send an event to the Voice Agent API
   * @param openEar  (target, soundAlikes) => ear {finish(): Promise<{text,words}|null>, close()}
   * @param play     (base64) => void
   * @param flush    () => void                 drop queued playback
   * @param sayPhrase (text) => void         the phrase in a native voice, after what's already queued
   * @param ui       {attempt, verdict, user, agent, withheld, waiting}
   * @param patience keep quiet for a while when the learner stops partway through
   */
  constructor({ send, openEar, play, flush, sayPhrase, ui, patience = true, patienceMs = PATIENCE_MS }) {
    Object.assign(this, { send, openEar, play, flush, sayPhrase, ui, patience, patienceMs });
    this.attempt = null;   // { target, meaning, tries, ear }
    this.gate = null;      // set while a reply must wait for a verdict
    this.cue = false;      // the native voice should say the phrase after the next reply
    this.spoke = false;    // the current reply has been heard
    this.mute = false;     // the rest of a reply that began before its verdict
    this.results = [];     // tool results waiting for the right moment
    this.last = null;
    this.epoch = 0;        // goes up on every interruption, so stale results are dropped
  }

  async handle(ev) {
    switch (ev.type) {
      case 'input.speech.started':
        this.last = ev.type;
        this.gate?.resume();
        break;

      case 'transcript.user.delta': // the API doesn't always send speech.started when they carry on
        this.gate?.resume();
        break;

      case 'transcript.user':
        this.ui.user(ev.text);
        if (this.attempt && ev.text.trim()) this.#check(ev.text);
        break;

      case 'reply.started':
        this.last = ev.type;
        this.mute = false;
        break;

      case 'reply.audio':
        if (this.mute) break;
        if (this.gate) this.gate.audio.push(ev.data);
        else { this.spoke = true; this.play(ev.data); }
        break;

      case 'transcript.agent':
        if (this.mute) break;
        if (this.gate) this.gate.text.push(ev.text);
        else this.ui.agent(ev.text);
        break;

      case 'tool.call':
        await this.#tool(ev);
        break;

      case 'reply.done':
        this.last = ev.type;
        if (ev.status === 'interrupted') {
          this.epoch++;
          this.spoke = false; // the cue stays: they still need to hear the phrase
          this.results = [];
          if (this.gate) Object.assign(this.gate, { audio: [], text: [] });
          this.flush();
        } else {
          if (this.cue && this.spoke && this.attempt) { this.cue = false; this.sayPhrase(this.attempt.target); }
          this.spoke = false;
          this.#sendResults();
          await this.#catchUncheckedReply();
        }
        break;
    }
  }

  close() { this.attempt?.ear.close(); this.attempt = null; }

  // Only speaks up when something changes, so without a hesitation nothing is ever sent.
  #pace(name) {
    if (name === (this.pace ?? 'normal')) return;
    this.pace = name;
    this.send({ type: 'session.update', session: { input: { turn_detection: PACE[name] } } });
  }

  // The verdict starts the moment the learner stops. We don't wait for the model to ask for it.
  #check(primary) {
    const { attempt } = this;
    const prev = this.gate; // still here means they spoke again before we answered
    const gate = { audio: [], text: [], checked: false, verdict: null };
    gate.resumed = new Promise((r) => (gate.resume = r));
    gate.replaced = new Promise((r) => (gate.replace = r));
    this.gate = gate;
    prev?.replace();
    gate.judgement = (async () => {
      let ear = await attempt.ear.finish().catch(() => null);
      // They paused partway and carried on: join the pieces.
      const before = await prev?.judgement;
      if (before?.unfinished) {
        primary = `${before.primary} ${primary}`;
        ear = ear && { text: `${before.ear} ${ear.text}`, words: [...before.earWords, ...ear.words] };
      }
      const verdict = { ...judge({ target: attempt.target, primary, ear, heardBefore: attempt.heard }), earWords: ear?.words ?? [] };
      gate.verdict = verdict;
      if (this.gate !== gate) return verdict; // a newer turn has replaced this one
      if (verdict.kind === 'other') this.#open(gate);
      else if (verdict.unfinished && this.patience) {
        gate.waitUntil = Date.now() + this.patienceMs;
        this.#pace('waiting');
        this.ui.waiting?.(verdict);
      } else {
        this.#pace('normal');
        this.ui.verdict(verdict);
      }
      return verdict;
    })();
  }

  /** The checked turn to act on, or null if it has been dealt with. If they stopped partway, give them time to finish first. */
  async #settle(gate) {
    const verdict = await gate.judgement;
    if (!gate.waitUntil) return this.gate === gate ? gate : this.#latest();
    await Promise.race([sleep(gate.waitUntil - Date.now()), gate.replaced, gate.resumed.then(() => Promise.race([gate.replaced, sleep(this.patienceMs)]))]);
    if (this.gate !== gate) return this.#latest();
    this.#pace('normal');
    this.ui.verdict(verdict);
    return gate;
  }

  #latest() { return this.gate ? this.#settle(this.gate) : null; }

  // Not an attempt (a question, say): let the normal reply through.
  #open(gate) {
    this.gate = null;
    gate.audio.forEach((a) => this.play(a));
    gate.text.forEach((t) => this.ui.agent(t));
  }

  #deliver(verdict) {
    this.gate = null;
    if (!this.attempt) return;
    this.attempt.heard = verdict.ear;
    if (verdict.kind === 'match') {
      this.attempt.ear.close();
      this.attempt = null;
    } else {
      this.attempt.tries++;
      this.cue = true;
    }
  }

  async #tool({ name, call_id, arguments: args = {} }) {
    const epoch = this.epoch;
    this.spoke = false; // anything said before the call was a lead-in
    let result;
    if (name === 'start_attempt') {
      if (!args.phrase?.trim()) result = { error: 'PHRASE is empty. Call start_attempt again with the Spanish phrase.' };
      else {
        this.attempt?.ear.close();
        this.gate = null;
        this.attempt = { target: args.phrase, meaning: args.meaning || '', tries: 0, heard: null, ear: this.openEar(args.phrase, args.sound_alikes || []) };
        this.cue = true;
        this.ui.attempt(this.attempt);
        result = { ready: true, next: 'In one sentence, say what it means and ask them to listen and repeat. Do not say the phrase: it plays when you finish.' };
      }
    } else if (name === 'check_attempt') {
      const gate = this.gate;
      if (!gate) result = { error: this.attempt ? 'The learner has not spoken yet. Ask them to try the phrase.' : 'No phrase is set. Call start_attempt first.' };
      else {
        gate.checked = true;
        this.mute = this.last === 'reply.started'; // nothing said before the verdict is ever played
        const tries = this.attempt?.tries ?? 0;
        const settled = await this.#settle(gate);
        if (epoch !== this.epoch) return; // interrupted
        if (gate.verdict.kind === 'other') return this.#answer(call_id, { verdict: 'other', guidance: guidance(gate.verdict, 0) });
        if (!settled || settled !== this.gate) return; // answered already
        const { verdict } = settled;
        result = { verdict: verdict.kind, expected: verdict.expected, heard: verdict.heard, guidance: guidance(verdict, tries) };
        this.#deliver(verdict);
      }
    } else result = { error: `Unknown tool ${name}.` };

    this.#answer(call_id, result);
  }

  #answer(call_id, result) {
    this.results.push({ type: 'tool.result', call_id, result: JSON.stringify(result) });
    this.#sendResults();
  }

  // The API wants results only while reply.done is the latest event.
  #sendResults() {
    if (this.last !== 'reply.done') return;
    this.results.splice(0).forEach((r) => this.send(r));
  }

  // The model answered an attempt without checking it. The learner never hears that reply.
  async #catchUncheckedReply() {
    const gate = this.gate;
    if (!gate || gate.checked || !(gate.audio.length || gate.text.length)) return;
    const epoch = this.epoch;
    const tries = this.attempt?.tries ?? 0;
    const settled = await this.#settle(gate);
    if (!settled || settled !== this.gate || epoch !== this.epoch) return;
    const { verdict } = settled;
    this.ui.withheld?.(gate.text.join(' '));
    this.#deliver(verdict);
    this.send({
      type: 'reply.create',
      instructions: `The learner did not hear your last reply, so ignore it. Expected "${verdict.expected}". Heard "${verdict.heard}". ${guidance(verdict, tries)}`,
    });
  }
}
