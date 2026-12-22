import { existsSync, readFileSync } from 'node:fs';
import WebSocket from 'ws';
import { streamRealTime } from '../audio.js';
import { collect } from './collect.js';

/** A stand-in for the customer's current provider until we know who it is. Not run yet: needs a key. */
export const deepgram = (clip) => collect(({ fail, final }) => {
  const params = new URLSearchParams({
    model: 'nova-3', language: 'multi', encoding: 'linear16', sample_rate: '24000', channels: '1',
    interim_results: 'true', punctuate: 'true',  endpointing: '100', // Deepgram's own advice for mixed-language speech
  });
  const ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${params}`, { headers: { Authorization: `Token ${process.env.DEEPGRAM_API_KEY}` } });
  let feed, parts = [];
  ws.on('open', () => { feed = streamRealTime(clip.pcm, (c) => ws.readyState === WebSocket.OPEN && ws.send(c)); });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type !== 'Results' || !m.is_final) return;
    parts.push(m.channel.alternatives[0].transcript);
    if (m.speech_final) { final(parts.filter(Boolean).join(' '), performance.now() - feed.t0); parts = []; }
  });
  ws.on('error', fail);
  ws.on('close', () => fail(new Error('Connection closed early')));
  return () => { feed?.stop(); if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"CloseStream"}'); else ws.terminate(); };
}, clip);

/**
 * Any provider at all: the customer plays the clips through their own stack and gives us
 * eval/incumbent.json as { "right-01": { "finals": [{ "text": "...", "at": 1850 }] } }
 * where `at` is ms since the clip started playing.
 */
export const INCUMBENT_FILE = new URL('../incumbent.json', import.meta.url);
export const recorded = async (clip) => {
  if (!existsSync(INCUMBENT_FILE)) throw new Error('eval/incumbent.json not found');
  const r = JSON.parse(readFileSync(INCUMBENT_FILE))[clip.id];
  if (!r) throw new Error('Not in incumbent.json');
  return r;
};

// ---- Simulated. For checking the scorecard itself. These are not measurements of anyone. ----
export const simTidy = async (clip) => {
  const end = clip.bounds.end;
  if (clip.type !== 'pause') return { finals: [{ text: clip.target || clip.said, at: end + 400 }] };
  const [first, ...rest] = clip.said.split(' ');
  return { finals: [{ text: first, at: end - 900 }, { text: rest.join(' '), at: end + 400 }] };
};
export const simHonest = async (clip) => ({ finals: [{ text: clip.said, at: clip.bounds.end + (clip.type === 'mixed' ? 500 : 1300) }] });
