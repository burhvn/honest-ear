import WebSocket from 'ws';
import { streamRealTime } from '../audio.js';
import { EAR_MODEL } from '../../shared/config.js';
import { earParams } from '../../shared/ear-settings.js';
import { tutorSession } from '../../shared/prompts.js';
import { collect } from './collect.js';

const headers = (prefix = '') => ({ Authorization: prefix + process.env.ASSEMBLYAI_API_KEY });

/**
 * Speech-to-text only. All clips go through ONE session with nothing carried between them, because
 * free accounts can only open 5 streams a minute. Turn settings are the API's defaults.
 */
const streaming = (perClip) => (clips, report) => new Promise((resolve) => {
  const params = new URLSearchParams({ sample_rate: '24000', speech_model: EAR_MODEL, previous_context_n_turns: '0' });
  const ws = new WebSocket(`${process.env.AAI_STREAM_URL || 'wss://streaming.assemblyai.com/v3/ws'}?${params}`, { headers: headers() });
  let deliver = null, broken = null, breakNow = () => {};
  const fail = (e) => { broken ??= e; breakNow(broken); };
  const quiet = Buffer.alloc(2400);

  ws.on('message', async (raw) => {
    const m = JSON.parse(raw);
    if (m.type === 'Error') return fail(new Error(m.error));
    if (m.type === 'Turn' && m.end_of_turn) return deliver?.(m.transcript);
    if (m.type !== 'Begin') return;
    // Unknown parameters are silently ignored, so check we got the model we asked for.
    if (m.configuration && m.configuration.model !== EAR_MODEL) fail(new Error(`Got model ${m.configuration.model}`));
    for (const clip of clips) {
      const result = await (broken ? Promise.reject(broken) : collect(({ fail: failClip, final }) => {
        breakNow = failClip;
        ws.send(JSON.stringify({ type: 'UpdateConfiguration', prompt: '', keyterms_prompt: [], ...perClip(clip) }));
        const feed = streamRealTime(clip.pcm, (c) => ws.readyState === WebSocket.OPEN && ws.send(c));
        deliver = (text) => final(text, performance.now() - feed.t0);
        return () => { deliver = null; feed.stop(); };
      }, clip)).catch((e) => ({ error: e.message }));
      report(clip, result);
      if (!broken) for (let i = 0; i < 10; i++) ws.send(quiet);
    }
    if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"Terminate"}');
    resolve();
  });
  ws.on('error', fail);
  ws.on('close', () => {
    if (broken && !deliver) clips.forEach((c) => report(c, { error: broken.message }));
    fail(new Error('Connection closed early'));
    resolve();
  });
});

/** Told nothing at all. */
export const earPlain = streaming(() => ({}));

/** Told which slips are likely, never the answer. Rules only: no tutor model here to add sound-alikes. */
export const earMistakes = streaming((clip) => {
  const { prompt, keyterms_prompt } = earParams(clip.target);
  return clip.target ? { prompt, keyterms_prompt: JSON.parse(keyterms_prompt || '[]') } : {};
});

/** The obvious setup, and the trap: handed the answer. */
export const earAnswer = streaming((clip) => (clip.target ? { keyterms_prompt: [clip.target] } : {}));

/** The Voice Agent API on its own, as most people would first build it: says the phrase, then listens. */
export const voiceAgent = (clip) => collect(({ fail, final, reply }) => {
  const ws = new WebSocket(process.env.AAI_AGENT_URL || 'wss://agents.assemblyai.com/v1/ws', { headers: headers('Bearer ') });
  let feed, greetingBytes = 0, firstAudioAt = null, begun = false;
  const now = () => performance.now() - feed.t0;
  ws.on('open', () => ws.send(JSON.stringify({
    type: 'session.update',
    session: {
      system_prompt: 'You are a Spanish tutor. Reply in one short sentence.',
      greeting: clip.target ? `Repeat after me: ${clip.target}` : tutorSession().greeting,
      output: tutorSession().output,
    },
  })));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type === 'reply.audio') {
      if (feed) reply(now());
      else { firstAudioAt ??= performance.now(); greetingBytes += Buffer.byteLength(m.data, 'base64'); }
    }
    if (m.type === 'reply.done' && !begun) {
      begun = true;
      // Wait until the greeting would have finished playing, as a learner would.
      const left = (firstAudioAt ?? performance.now()) + greetingBytes / 48 + 300 - performance.now();
      setTimeout(() => { feed = streamRealTime(clip.pcm, (c) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: 'input.audio', audio: c.toString('base64') }))); }, Math.max(0, left));
    }
    if (m.type === 'transcript.user' && feed) final(m.text, now());
    if (m.type === 'session.error') fail(new Error(`${m.code}: ${m.message}`));
  });
  ws.on('error', fail);
  ws.on('close', () => fail(new Error('Connection closed early')));
  return () => { feed?.stop(); if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"session.end"}'); else ws.terminate(); };
}, clip, { needsReply: true, startupMs: 20000 });
