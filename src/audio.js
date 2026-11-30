export class GameAudio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.nodes = {};
  }

  init() {
    if (this.ready) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      const ctx = new Ctx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0.55;
      master.connect(ctx.destination);
      this.nodes.master = master;

      // ---- engine ----
      const engineGain = ctx.createGain();
      engineGain.gain.value = 0.0;
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 620;
      engineFilter.Q.value = 3;
      engineGain.connect(engineFilter);
      engineFilter.connect(master);

      const oscA = ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscA.frequency.value = 52;
      const oscB = ctx.createOscillator();
      oscB.type = 'square';
      oscB.frequency.value = 78;
      const oscGainB = ctx.createGain();
      oscGainB.gain.value = 0.35;
      oscA.connect(engineGain);
      oscB.connect(oscGainB);
      oscGainB.connect(engineGain);
      oscA.start();
      oscB.start();

      // ---- water rush ----
      const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const nd = noiseBuf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < nd.length; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.03 * white) / 1.03;
        nd[i] = last * 2.6;
      }
      const rush = ctx.createBufferSource();
      rush.buffer = noiseBuf;
      rush.loop = true;
      const rushFilter = ctx.createBiquadFilter();
      rushFilter.type = 'bandpass';
      rushFilter.frequency.value = 900;
      rushFilter.Q.value = 0.6;
      const rushGain = ctx.createGain();
      rushGain.gain.value = 0;
      rush.connect(rushFilter);
      rushFilter.connect(rushGain);
      rushGain.connect(master);
      rush.start();

      // ---- ocean ambience ----
      const ocean = ctx.createBufferSource();
      ocean.buffer = noiseBuf;
      ocean.loop = true;
      const oceanFilter = ctx.createBiquadFilter();
      oceanFilter.type = 'lowpass';
      oceanFilter.frequency.value = 340;
      const oceanGain = ctx.createGain();
      oceanGain.gain.value = 0.075;
      ocean.connect(oceanFilter);
      oceanFilter.connect(oceanGain);
      oceanGain.connect(master);
      ocean.start();
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.09;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.035;
      lfo.connect(lfoGain);
      lfoGain.connect(oceanGain.gain);
      lfo.start();

      // ---- boost whoosh ----
      const boostSrc = ctx.createBufferSource();
      boostSrc.buffer = noiseBuf;
      boostSrc.loop = true;
      const boostFilter = ctx.createBiquadFilter();
      boostFilter.type = 'bandpass';
      boostFilter.frequency.value = 2200;
      boostFilter.Q.value = 1.1;
      const boostGain = ctx.createGain();
      boostGain.gain.value = 0;
      boostSrc.connect(boostFilter);
      boostFilter.connect(boostGain);
      boostGain.connect(master);
      boostSrc.start();

      this.nodes.engineGain = engineGain;
      this.nodes.engineFilter = engineFilter;
      this.nodes.oscA = oscA;
      this.nodes.oscB = oscB;
      this.nodes.rushGain = rushGain;
      this.nodes.rushFilter = rushFilter;
      this.nodes.boostGain = boostGain;
      this.ready = true;
    } catch (e) {
      console.warn('Audio unavailable', e);
    }
  }

  update(speed, throttle, boosting, menu) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const t = Math.min(1, speed / 26);
    const active = menu ? 0.15 : 0.3 + throttle * 0.7;
    const pitch = 46 + t * 78 + Math.max(0, throttle) * 22 + (boosting ? 16 : 0);
    this.nodes.oscA.frequency.setTargetAtTime(pitch, now, 0.08);
    this.nodes.oscB.frequency.setTargetAtTime(pitch * 1.51, now, 0.08);
    this.nodes.engineFilter.frequency.setTargetAtTime(480 + t * 1500 + throttle * 500, now, 0.1);
    this.nodes.engineGain.gain.setTargetAtTime(menu ? 0.02 : 0.035 + throttle * 0.06 + t * 0.02, now, 0.15);
    this.nodes.rushGain.gain.setTargetAtTime(menu ? 0.01 : t * t * 0.16 + throttle * 0.02, now, 0.12);
    this.nodes.rushFilter.frequency.setTargetAtTime(700 + t * 1800, now, 0.12);
    this.nodes.boostGain.gain.setTargetAtTime(boosting ? 0.075 : 0, now, 0.15);
  }

  chime() {
    if (!this.ready) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    [880, 1320, 1760].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, now);
      g.gain.linearRampToValueAtTime(0.09 / (i + 1), now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.7 + i * 0.1);
      o.connect(g);
      g.connect(this.nodes.master);
      o.start(now);
      o.stop(now + 0.9);
    });
  }

  splash() {
    if (!this.ready) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const o = ctx.createBufferSource();
    const len = ctx.sampleRate * 0.45;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.2);
    o.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1200;
    f.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.value = 0.2;
    o.connect(f);
    f.connect(g);
    g.connect(this.nodes.master);
    o.start(now);
  }

  click() {
    if (!this.ready) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(520, now);
    o.frequency.exponentialRampToValueAtTime(220, now + 0.12);
    g.gain.setValueAtTime(0.07, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    o.connect(g);
    g.connect(this.nodes.master);
    o.start(now);
    o.stop(now + 0.2);
  }

  victory() {
    if (!this.ready) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = f;
      const t0 = now + i * 0.12;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.11, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.1);
      o.connect(g);
      g.connect(this.nodes.master);
      o.start(t0);
      o.stop(t0 + 1.2);
    });
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.nodes.master) this.nodes.master.gain.value = this.muted ? 0 : 0.55;
    return this.muted;
  }
}
