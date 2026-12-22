// The second ear: a separate streaming session that hears the same microphone but has never
// been told the answer. We decide when a turn ends (manual mode), so it can't cut anyone off.

const RETRY_MS = 400;
const FINISH_MS = 3000;  // after this we give up, and the verdict becomes "unsure"

export function openEar(getUrl, onStatus = () => {}) {
  let ws, dead = false, outbox = [], finals = [], waiting = null;

  const send = (data) => {
    if (dead) return;
    if (ws?.readyState === WebSocket.OPEN) ws.send(data);
    else outbox.push(data);
  };
  const settle = (value) => { const w = waiting; waiting = null; if (w) { clearTimeout(w.timer); w.resolve(value); } };
  const fail = () => { if (!dead) { dead = true; onStatus('offline'); } settle(null); };

  getUrl().then((url) => {
    if (dead) return;
    ws = new WebSocket(url);
    ws.onopen = () => {
      if (dead) { ws.send('{"type":"Terminate"}'); return; }
      outbox.splice(0).forEach((d) => ws.send(d));
      onStatus('ready');
    };
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.type === 'Error') { console.error('Second ear:', m.error); fail(); }
      if (m.type === 'Termination') ws.close();
      if (m.type !== 'Turn' || !m.end_of_turn) return;
      if (m.transcript) finals.push(m);
      if (waiting) { // the one final that answers our ForceEndpoint
        if (!finals.length && !waiting.retried) { // still catching up: ask once more
          waiting.retried = true;
          setTimeout(() => send('{"type":"ForceEndpoint"}'), RETRY_MS);
          return;
        }
        const turns = finals.splice(0);
        settle({ text: turns.map((t) => t.transcript).join(' '), words: turns.flatMap((t) => t.words || []) });
      }
    };
    ws.onclose = ws.onerror = fail;
  }).catch(fail);

  return {
    /**
     * Every mic chunk goes here, live: audio sent in a burst isn't transcribed in time. Chunks from
     * while the tutor is talking are dropped, or an echo of the phrase could pass as the learner.
     */
    push(chunk, tutorSpeaking) { if (!tutorSpeaking) send(chunk); },
    finish() {
      if (dead) return Promise.resolve(null);
      settle(null);
      return new Promise((resolve) => {
        waiting = { resolve, timer: setTimeout(() => settle(null), FINISH_MS) };
        send('{"type":"ForceEndpoint"}');
      });
    },
    close() {
      if (dead) return;
      dead = true;
      settle(null);
      if (ws?.readyState === WebSocket.OPEN) ws.send('{"type":"Terminate"}'); // otherwise billing runs on
    },
  };
}
