// The whole product, headless: the same Tutor, prompts and second ear as the web page, with a clip
// for a microphone. The tutor's own model writes the likely-mistakes list, so it can't know what
// the clip contains.
import WebSocket from 'ws';
import { streamRealTime } from '../audio.js';
import { collect } from './collect.js';
import { saySpanish, socketUrl } from '../../tokens.js';
import { Tutor } from '../../shared/tutor.js';
import { tutorSession } from '../../shared/prompts.js';
import { likelyMistakes } from '../../shared/ear-settings.js';
import { openEar } from '../../public/ear.js';

export const honestEar = (clip, trace = () => {}) => collect(({ fail, final, reply }) => {
  const ws = new WebSocket(process.env.AAI_AGENT_URL || 'wss://agents.assemblyai.com/v1/ws', { headers: { Authorization: `Bearer ${process.env.ASSEMBLYAI_API_KEY}` } });
  const send = (e) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(e));
  const now = () => (feed ? performance.now() - feed.t0 : null);
  let pending = 0, said = false, spoke = false, feed, ear, playingUntil = 0, stage = 'greeting', timer, mistakes = [];

  const tutor = new Tutor({
    send: (e) => { trace(now(), '->', e); send(e); },
    openEar: (target, soundAlikes) => { mistakes = likelyMistakes(target, soundAlikes); return (ear = openEar(() => socketUrl('ear', { target, soundAlikes }))); },
    play(b64) {
      playingUntil = Math.max(playingUntil, performance.now()) + Buffer.byteLength(b64, 'base64') / 48;
      if (feed) { if (!said) trace(now(), 'AUDIO'); said = true; reply(now()); }
    },
    flush() { playingUntil = 0; },
    async sayPhrase(text) {
      pending++;
      const pcm = await saySpanish(text).catch(fail);
      if (pcm) tutor.play(pcm.toString('base64'));
      pending--;
    },
    ui: {
      user() {}, agent() {}, attempt() {}, withheld: (t) => trace(now(), 'withheld', t), waiting: () => trace(now(), 'waiting'),
      verdict: (v) => { trace(now(), 'verdict', v.kind, v.reason, v.ear);
        // Our own rate limit isn't the product's fault: try the clip again.
        if (v.reason === 'no_second_ear') return fail(new Error('Too many concurrent sessions (second ear)'));
        final(v.heard, now(), { verdict: v.kind, reason: v.reason, primary: v.primary, ear: v.ear, mistakes }); },
    },
  });

  // Once the tutor has gone quiet, take the next step.
  const whenQuiet = (fn) => {
    clearTimeout(timer);
    timer = setTimeout(() => (pending || performance.now() < playingUntil ? whenQuiet(fn) : fn()), Math.max(0, playingUntil - performance.now()) + 700);
  };
  const next = () => {
    if (stage === 'greeting' && !clip.target) return listen(); // chat clips need no phrase first
    if (stage === 'greeting') {
      stage = 'asking';
      send({ type: 'conversation.message', role: 'user', content: `Teach me to say exactly this: ${clip.target}` });
      send({ type: 'reply.create' });
    } else if (stage === 'asking' && tutor.attempt) listen();
  };
  const listen = () => {
    stage = 'listening';
    feed = streamRealTime(clip.pcm, (c) => {
      send({ type: 'input.audio', audio: c.toString('base64') });
      ear?.push(c, performance.now() < playingUntil);
    });
  };

  ws.on('open', () => send({ type: 'session.update', session: tutorSession() }));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type !== 'reply.audio' && !/delta/.test(m.type)) trace(now(), m.type, m.name || '', m.text || '', m.status || '', m.arguments ? JSON.stringify(m.arguments) : '');
    if (m.type === 'session.error') return fail(new Error(`${m.code}: ${m.message}`));
    if (m.type === 'transcript.user' && !clip.target) final(m.text, now());
    if (m.type === 'reply.started' || m.type === 'tool.call') clearTimeout(timer); // more is coming
    tutor.handle(m);
    if (m.type === 'reply.done' && !feed && spoke) { spoke = false; whenQuiet(next); }
    if (m.type === 'reply.audio') spoke = true;
  });
  ws.on('error', fail);
  ws.on('close', () => fail(new Error('Connection closed early')));
  return () => {
    clearTimeout(timer); feed?.stop(); tutor.close();
    if (ws.readyState === WebSocket.OPEN) send({ type: 'session.end' }); else ws.terminate();
  };
}, clip, { needsReply: true, startupMs: 40000 });
