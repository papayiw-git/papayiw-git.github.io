// A single-cylinder diesel is one thump per two turns. Each firing is synthesised:
// a falling low tone, a filtered noise bark and, under load, a hard knock.
export class Sound {
  constructor() {
    this.ctx = null;
    this.on = true;
  }

  ensure() {
    if (!this.ctx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return;
      this.ctx = new C();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  env(gain, t, peak, decay) {
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  }

  burst(t, type, freq, peak, decay, q = 0.7) {
    const n = this.ctx.createBufferSource();
    n.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    this.env(g, t, peak, decay);
    n.connect(f).connect(g).connect(this.master);
    n.start(t, Math.random() * 0.5, decay + 0.05);
  }

  thump(strength, rpm) {
    if (!this.on || !this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(70 + rpm * 0.01, t);
    o.frequency.exponentialRampToValueAtTime(36, t + 0.13);
    const g = this.ctx.createGain();
    this.env(g, t, 0.45 * strength + 0.12, 0.17);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.2);
    this.burst(t, 'lowpass', 380 + rpm * 0.4, 0.3 * strength + 0.1, 0.11);
    if (strength > 0.25) this.burst(t, 'bandpass', 2600, 0.12 * strength, 0.04, 3);
  }

  puff(rpm) {
    if (!this.on || !this.ctx) return;
    this.burst(this.ctx.currentTime, 'lowpass', 260 + rpm * 0.3, 0.12, 0.12);
  }
}
