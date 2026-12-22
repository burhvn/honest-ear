export const toBase64 = (buf) => {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s);
};

/** Microphone in, agent voice out. Device-rate context, so Safari and Firefox behave too. */
export async function openAudio(onChunk) {
  const stream = await navigator.mediaDevices.getUserMedia({
    // Echo cancellation stops the tutor hearing itself. The server does its own noise suppression.
    audio: { echoCancellation: true, noiseSuppression: false },
  });
  const ctx = new AudioContext();
  await ctx.resume();
  await Promise.all(['mic', 'player'].map((n) => ctx.audioWorklet.addModule(`/public/${n}-worklet.js`)));
  const node = new AudioWorkletNode(ctx, 'mic');
  node.port.onmessage = (e) => onChunk(e.data);
  ctx.createMediaStreamSource(stream).connect(node);
  node.connect(ctx.destination); // outputs silence, but keeps the worklet running

  const player = new AudioWorkletNode(ctx, 'player', { numberOfInputs: 0 });
  player.connect(ctx.destination);
  let speaking = false;
  player.port.onmessage = () => { speaking = false; }; // everything queued has been heard

  return {
    get speaking() { return speaking; },
    play(b64) {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
      if (!pcm.length) return;
      speaking = true;
      player.port.postMessage(pcm, [pcm.buffer]);
    },
    flush() {
      player.port.postMessage('flush');
      speaking = false;
    },
    close() {
      stream.getTracks().forEach((t) => t.stop());
      ctx.close();
    },
  };
}
