// Mic audio at whatever rate the device runs, turned into 50 ms chunks of 24 kHz PCM16.
// Averaging each window when downsampling avoids the harshness of dropping samples.
class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 24000;
    this.pos = 0; this.sum = 0; this.n = 0;
    this.out = new Int16Array(1200); this.len = 0;
  }
  process([input]) {
    const ch = input?.[0];
    if (!ch) return true;
    for (const s of ch) {
      this.sum += s; this.n++; this.pos++;
      if (this.pos < this.step) continue;
      this.pos -= this.step;
      this.out[this.len++] = Math.max(-1, Math.min(1, this.sum / this.n)) * 32767;
      this.sum = 0; this.n = 0;
      if (this.len === this.out.length) {
        this.port.postMessage(this.out.buffer, [this.out.buffer]);
        this.out = new Int16Array(1200); this.len = 0;
      }
    }
    return true;
  }
}
registerProcessor('mic', Mic);
