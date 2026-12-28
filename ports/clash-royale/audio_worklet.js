// Game sound output (AudioWorklet): plays the ring buffer the game's audio thread fills in wasm memory.
// Freeze guard: if the game's per-frame heartbeat stops, everything fades out until frames come again.

class GameOut extends AudioWorkletProcessor {
  constructor(opts) {
    super();
    const o = opts.processorOptions;
    if (o.mem) {                           // ring filled by the runtime's audio thread, in wasm memory
      this.ring = new Float32Array(o.mem, o.ringOff, o.ringFrames * 2);
      this.wr = new Int32Array(o.mem, o.ctlOff, 2);
    } else {
      this.ring = new Float32Array(o.ring);
    }
    this.ctl = new Int32Array(o.ctl);      // 0 write, 1 read (frame counters), 2 heartbeat, 3 user mute
    if (!this.wr) this.wr = this.ctl;
    this.cap = this.ring.length / 2;
    this.lastBeat = -1;
    this.still = 0;
    this.freezeQuanta = o.freezeQuanta;
    this.gain = 0;
  }
  process(inputs, outputs) {
    const out = outputs[0], L = out[0], R = out[1] || out[0], n = L.length;
    const beat = Atomics.load(this.ctl, 2);
    if (beat !== this.lastBeat) { this.lastBeat = beat; this.still = 0; } else this.still++;
    const frozen = this.still > this.freezeQuanta;
    const target = frozen || Atomics.load(this.ctl, 3) ? 0 : 1;
    const w = Atomics.load(this.wr, 0);
    let r = Atomics.load(this.wr, 1);
    if (frozen) r = w;                     // effects queued before the freeze would play late: drop them
    const inp = inputs[0], mL = inp && inp[0], mR = inp && (inp[1] || inp[0]);
    for (let i = 0; i < n; i++) {
      this.gain += (target - this.gain) * 0.004;
      let l = 0, rr = 0;
      if (((w - r) | 0) > 0) { const k = ((r >>> 0) % this.cap) * 2; l = this.ring[k]; rr = this.ring[k + 1]; r = (r + 1) | 0; }
      if (mL) { l += mL[i]; rr += mR[i]; }
      L[i] = l * this.gain;
      if (R !== L) R[i] = rr * this.gain;
    }
    Atomics.store(this.wr, 1, r);
    return true;
  }
}
registerProcessor('game-out', GameOut);
