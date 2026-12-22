// The agent's voice arrives as 10 ms pieces in real time, sometimes 100 ms late. Playing each piece
// as its own sound clicks at every join, so this plays one continuous stream, holding a little back
// before it starts so that a late piece isn't heard as a gap.
const RATE = 24000;
const CUSHION = RATE * 0.12;  // wait for 120 ms before starting
const STALE = 0.15;           // nothing new for this long: that was the end, so play what's left
const FADE = 1 / 240;         // 5 ms at 48 kHz, so starts and stops don't click

class Player extends AudioWorkletProcessor {
  constructor() {
    super();
    this.clear();
    this.gain = 0;
    this.last = 0;
    this.busy = false;
    this.port.onmessage = ({ data }) => {
      if (data === 'flush') return this.clear();
      this.queue.push(data);
      this.queued += data.length;
      this.lastPush = currentTime;
      this.busy = true;
    };
  }

  clear() { this.queue = []; this.head = 0; this.queued = 0; this.pos = 0; this.playing = false; this.lastPush = 0; this.h = [0, 0, 0, 0]; }

  next() {
    if (!this.queue.length) return null;
    const v = this.queue[0][this.head++] / 32768;
    this.queued--;
    if (this.head >= this.queue[0].length) { this.queue.shift(); this.head = 0; }
    return v;
  }

  process(_, [out]) {
    const stale = currentTime - this.lastPush > STALE;
    if (!this.playing && this.queued && (this.queued >= CUSHION || stale)) this.playing = true;
    const step = RATE / sampleRate;
    const ch = out[0];
    for (let i = 0; i < ch.length; i++) {
      if (this.playing) {
        this.pos += step;
        while (this.pos >= 1) {
          this.pos -= 1;
          const v = this.next();
          if (v === null) { this.playing = false; break; }
          this.h = [this.h[1], this.h[2], this.h[3], v];
        }
      }
      if (this.playing) {
        // Smooth curve through four neighbouring samples, carried across piece boundaries.
        const [a, b, c, d] = this.h, t = this.pos;
        this.last = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
        this.gain = Math.min(1, this.gain + FADE);
      } else this.gain = Math.max(0, this.gain - FADE);
      ch[i] = this.last * this.gain;
    }
    for (let k = 1; k < out.length; k++) out[k].set(ch);
    if (this.busy && !this.playing && !this.queued && stale) { this.busy = false; this.port.postMessage('done'); }
    return true;
  }
}
registerProcessor('player', Player);
