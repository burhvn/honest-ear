const RATE = 24000;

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
  await ctx.audioWorklet.addModule('/public/mic-worklet.js');
  const node = new AudioWorkletNode(ctx, 'mic');
  node.port.onmessage = (e) => onChunk(e.data);
  ctx.createMediaStreamSource(stream).connect(node);
  node.connect(ctx.destination); // outputs silence, but keeps the worklet running

  let endsAt = 0;
  let live = new Set();
  return {
    get speaking() { return ctx.currentTime < endsAt; },
    play(b64) {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
      if (!pcm.length) return;
      const buf = ctx.createBuffer(1, pcm.length, RATE);
      buf.copyToChannel(Float32Array.from(pcm, (v) => v / 32768), 0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      endsAt = Math.max(endsAt, ctx.currentTime);
      src.start(endsAt);
      endsAt += buf.duration;
      live.add(src);
      src.onended = () => live.delete(src);
    },
    flush() {
      live.forEach((s) => s.stop());
      live = new Set();
      endsAt = 0;
    },
    close() {
      stream.getTracks().forEach((t) => t.stop());
      ctx.close();
    },
  };
}
