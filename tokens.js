// Short-lived tokens, so the API key never reaches the browser.
import { earParams } from './shared/ear-settings.js';

const env = process.env;
const SOCKETS = {
  agent: () => ({ product: 'speech_to_speech', url: env.AAI_AGENT_URL || 'wss://agents.assemblyai.com/v1/ws' }),
  ear: ({ target, soundAlikes }) => ({ product: 'streaming', url: env.AAI_STREAM_URL || 'wss://streaming.assemblyai.com/v3/ws', params: earParams(target, soundAlikes) }),
};

export async function socketUrl(kind, options = {}) {
  const { product, url, params } = SOCKETS[kind](options);
  const res = await fetch(env.AAI_TOKEN_URL || 'https://token.assemblyai.com/v1/token', {
    method: 'POST',
    headers: { Authorization: env.ASSEMBLYAI_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ product, expires_in_seconds: 60, max_session_duration_seconds: 900 }),
  });
  if (!res.ok) throw new Error(`AssemblyAI refused the token request (${res.status}). Check ASSEMBLYAI_API_KEY.`);
  const { token } = await res.json();
  return `${url}?${new URLSearchParams({ ...params, token })}`;
}
