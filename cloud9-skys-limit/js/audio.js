// All sound is synthesised on the fly with the Web Audio API: no audio files,
// nothing to download, and the booth build still has sound when the venue
// Wi-Fi is down.

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.noiseBuffer = null;
    this.drone = null;
    this.droneGain = null;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return true;
    }
    try {
      const AC = window.AudioContext || window['webkitAudioContext'];
      if (!AC) return false;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.8;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 1.0;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;
      return true;
    } catch (err) {
      return false;
    }
  }

  setMuted(m) {
    this.muted = !!m;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.8;
  }

  tone({ freq = 440, to = null, dur = 0.12, type = 'sine', gain = 0.2, attack = 0.005, when = 0, curve = 'exp' }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + when;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (to != null) {
      if (curve === 'exp') osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t0 + dur);
      else osc.frequency.linearRampToValueAtTime(to, t0 + dur);
    }
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.04);
  }

  noise({ dur = 0.12, gain = 0.2, band = 1800, q = 1.2, when = 0, sweepTo = null }) {
    if (!this.ctx || this.muted || !this.noiseBuffer) return;
    const t0 = this.ctx.currentTime + when;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(band, t0);
    if (sweepTo) filt.frequency.exponentialRampToValueAtTime(Math.max(40, sweepTo), t0 + dur);
    filt.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filt).connect(g).connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.03);
  }

  ui() { this.tone({ freq: 880, to: 1320, dur: 0.06, type: 'triangle', gain: 0.12 }); }
  beep() { this.tone({ freq: 520, dur: 0.12, type: 'square', gain: 0.09 }); }
  go() { this.tone({ freq: 780, to: 1240, dur: 0.28, type: 'triangle', gain: 0.16 }); }

  spawn(kind) {
    switch (kind) {
      case 'beam': this.tone({ freq: 190, to: 420, dur: 0.5, type: 'sawtooth', gain: 0.05 }); break;
      case 'blast': this.tone({ freq: 120, to: 70, dur: 0.6, type: 'sine', gain: 0.12 }); break;
      case 'snipe': this.tone({ freq: 980, to: 700, dur: 0.2, type: 'square', gain: 0.035 }); break;
      case 'sweep': this.tone({ freq: 260, to: 520, dur: 0.5, type: 'triangle', gain: 0.05 }); break;
      case 'spark': this.tone({ freq: 660, to: 880, dur: 0.18, type: 'sine', gain: 0.05 }); break;
      default: break;
    }
  }

  fire(kind) {
    if (kind === 'blast') {
      this.noise({ dur: 0.22, gain: 0.22, band: 500, sweepTo: 120, q: 0.8 });
      this.tone({ freq: 110, to: 45, dur: 0.22, type: 'sine', gain: 0.2 });
    } else if (kind === 'snipe') {
      this.noise({ dur: 0.10, gain: 0.16, band: 3200, sweepTo: 900, q: 1.4 });
      this.tone({ freq: 1500, to: 200, dur: 0.14, type: 'sawtooth', gain: 0.08 });
    } else if (kind === 'sweep') {
      this.noise({ dur: 0.15, gain: 0.06, band: 900, sweepTo: 400 });
    } else if (kind === 'spark') {
      this.tone({ freq: 320, to: 240, dur: 0.1, type: 'sine', gain: 0.06 });
    } else {
      this.noise({ dur: 0.14, gain: 0.15, band: 2400, sweepTo: 600, q: 1.0 });
      this.tone({ freq: 240, to: 90, dur: 0.16, type: 'sawtooth', gain: 0.09 });
    }
  }

  graze(chain) {
    // Rising, pentatonic-ish bell so a long chain plays like a melody.
    const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28, 31, 33, 36];
    const step = scale[Math.min(scale.length - 1, Math.max(0, chain - 1) % scale.length)];
    const oct = Math.floor((chain - 1) / scale.length);
    const freq = 523.25 * Math.pow(2, (step + oct * 12) / 12);
    this.tone({ freq, dur: 0.16, type: 'sine', gain: 0.14 });
    this.tone({ freq: freq * 2, dur: 0.09, type: 'triangle', gain: 0.05 });
  }

  milestone() {
    [0, 4, 7, 12].forEach((s, i) => {
      this.tone({ freq: 392 * Math.pow(2, s / 12), dur: 0.22, type: 'triangle', gain: 0.08, when: i * 0.055 });
    });
  }

  hit() {
    this.noise({ dur: 0.3, gain: 0.3, band: 300, sweepTo: 80, q: 0.7 });
    this.tone({ freq: 140, to: 38, dur: 0.34, type: 'square', gain: 0.16 });
  }

  death() {
    this.tone({ freq: 440, to: 55, dur: 0.8, type: 'sawtooth', gain: 0.14 });
    this.noise({ dur: 0.7, gain: 0.22, band: 1400, sweepTo: 100, q: 0.6 });
  }

  overtime() {
    [0, 7, 12, 16, 19].forEach((s, i) => {
      this.tone({ freq: 329.63 * Math.pow(2, s / 12), dur: 0.3, type: 'triangle', gain: 0.1, when: i * 0.07 });
    });
  }

  startDrone() {
    if (!this.ctx || this.drone) return;
    try {
      const g = this.ctx.createGain();
      g.gain.value = 0;
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.value = 340;
      const o1 = this.ctx.createOscillator();
      const o2 = this.ctx.createOscillator();
      o1.type = 'sawtooth'; o1.frequency.value = 55;
      o2.type = 'sawtooth'; o2.frequency.value = 82.4;
      o1.connect(filt); o2.connect(filt); filt.connect(g).connect(this.master);
      o1.start(); o2.start();
      g.gain.linearRampToValueAtTime(this.muted ? 0 : 0.035, this.ctx.currentTime + 1.5);
      this.drone = [o1, o2];
      this.droneGain = g;
    } catch (err) { /* audio is best effort */ }
  }

  stopDrone() {
    if (!this.ctx || !this.drone) return;
    try {
      this.droneGain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 0.4);
      const nodes = this.drone;
      setTimeout(() => { nodes.forEach((o) => { try { o.stop(); } catch (e) {} }); }, 600);
    } catch (err) {}
    this.drone = null;
    this.droneGain = null;
  }
}
