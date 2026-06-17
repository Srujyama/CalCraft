import { SETTINGS } from '../config.js';

/**
 * All game audio, synthesized with WebAudio — the project ships no sound
 * files. Filtered noise bursts make footsteps/break/place sounds (tuned
 * per block material), oscillators make UI blips, bird chirps, cricket
 * pulses and pig oinks, and a looping filtered-noise bed provides wind.
 *
 * The AudioContext is created in `init()`, which Game calls from the
 * click-to-play gesture (browsers refuse autoplaying audio otherwise).
 */

// Bandpass center frequency per block sound material.
const MATERIAL_FREQ = {
  stone: 760,
  wood: 1250,
  sand: 2400,
  grass: 1700,
  leaves: 3100,
};

export class AudioEngine {
  constructor() {
    this.ctx = null;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch {
      return; // no audio support — every play call below no-ops
    }

    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.sfx = this.ctx.createGain();
    this.sfx.connect(this.master);
    this.ambient = this.ctx.createGain();
    this.ambient.connect(this.master);
    this.applyVolumes();

    // 1.5s of white noise, reused by every noise-based sound.
    const len = Math.floor(this.ctx.sampleRate * 1.5);
    this._noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this._noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    this._startWind();
  }

  applyVolumes() {
    if (!this.ctx) return;
    this.master.gain.value = SETTINGS.masterVolume;
    this.ambient.gain.value = SETTINGS.ambientVolume;
    this.sfx.gain.value = 1;
  }

  // ---- one-shot helpers ---------------------------------------------------

  /** Filtered noise burst — the workhorse for block/step sounds. */
  _noiseBurst({ freq = 1000, q = 1.5, dur = 0.1, gain = 0.5, type = 'bandpass' }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;

    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq * (0.92 + Math.random() * 0.16);
    filter.Q.value = q;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);

    src.connect(filter).connect(g).connect(this.sfx);
    src.start(t, Math.random()); // random offset into the noise buffer
    src.stop(t + dur + 0.02);
  }

  _blip({ freq = 1000, freqEnd = null, dur = 0.08, gain = 0.2, type = 'sine', dest = null, when = 0 }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g).connect(dest ?? this.sfx);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  // ---- game events ----------------------------------------------------------

  blockBreak(material) {
    const f = MATERIAL_FREQ[material] ?? 1000;
    this._noiseBurst({ freq: f, dur: 0.14, gain: 0.55, q: 1.2 });
    this._blip({ freq: f * 0.4, freqEnd: f * 0.2, dur: 0.08, gain: 0.12, type: 'triangle' });
  }

  blockPlace(material) {
    const f = (MATERIAL_FREQ[material] ?? 1000) * 0.8;
    this._noiseBurst({ freq: f, dur: 0.07, gain: 0.4, q: 2 });
  }

  footstep(material) {
    const f = (MATERIAL_FREQ[material] ?? 1200) * 1.1;
    this._noiseBurst({ freq: f, dur: 0.05, gain: 0.16, q: 1 });
  }

  land() {
    this._noiseBurst({ freq: 500, dur: 0.12, gain: 0.4, q: 0.8 });
  }

  splash() {
    this._noiseBurst({ freq: 1400, dur: 0.35, gain: 0.4, q: 0.5, type: 'lowpass' });
  }

  uiClick() {
    this._blip({ freq: 900, dur: 0.04, gain: 0.12, type: 'square' });
  }

  craft() {
    this._noiseBurst({ freq: 1600, dur: 0.08, gain: 0.25, q: 2 });
    this._blip({ freq: 620, freqEnd: 880, dur: 0.1, gain: 0.1, type: 'triangle' });
  }

  /** Quiet crunch loop while mining a block. */
  mining(material) {
    const f = (MATERIAL_FREQ[material] ?? 1000) * 1.05;
    this._noiseBurst({ freq: f, dur: 0.06, gain: 0.12, q: 1.4 });
  }

  attack() {
    this._noiseBurst({ freq: 900, dur: 0.07, gain: 0.3, q: 0.8 });
    this._blip({ freq: 300, freqEnd: 160, dur: 0.08, gain: 0.12, type: 'triangle' });
  }

  playerHurt() {
    this._blip({ freq: 220, freqEnd: 130, dur: 0.16, gain: 0.3, type: 'square' });
  }

  eat() {
    for (let i = 0; i < 3; i++) {
      this._blip({ freq: 380 + Math.random() * 120, dur: 0.05, gain: 0.12, type: 'triangle', when: i * 0.12 });
      this._noiseBurst({ freq: 2400, dur: 0.04, gain: 0.08, q: 1 });
    }
  }

  toolBreak() {
    this._noiseBurst({ freq: 2800, dur: 0.15, gain: 0.4, q: 3 });
    this._blip({ freq: 700, freqEnd: 200, dur: 0.18, gain: 0.18, type: 'sawtooth' });
  }

  pop() {
    this._blip({ freq: 600, freqEnd: 1300, dur: 0.06, gain: 0.14, type: 'sine' });
  }

  mobDeath() {
    this._blip({ freq: 320, freqEnd: 90, dur: 0.3, gain: 0.22, type: 'sawtooth' });
  }

  zombieGroan() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(95, t);
    osc.frequency.linearRampToValueAtTime(70, t + 0.5);
    osc.frequency.linearRampToValueAtTime(82, t + 0.8);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    filter.Q.value = 4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    osc.connect(filter).connect(g).connect(this.sfx);
    osc.start(t);
    osc.stop(t + 0.95);
  }

  oink() {
    if (!this.ctx) return;
    // Two short falling saw grunts through a vocal-ish lowpass.
    for (const [delay, f0, f1] of [[0, 240, 110], [0.16, 200, 95]]) {
      const t = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(f1, t + 0.12);
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 520;
      filter.Q.value = 3;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.3, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(filter).connect(g).connect(this.sfx);
      osc.start(t);
      osc.stop(t + 0.16);
    }
  }

  // ---- end-update sounds ----------------------------------------------------

  /** Generic falling-saw animal vocalization through a lowpass. */
  _voice(f0, f1, dur, gain, q = 3) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = f0 * 2.2;
    filter.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(filter).connect(g).connect(this.sfx);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  moo() { this._voice(180, 130, 0.6, 0.26, 4); }
  baa() { this._voice(300, 360, 0.4, 0.2, 6); }
  cluck() {
    for (let i = 0; i < 2; i++) this._blip({ freq: 900 + Math.random() * 200, freqEnd: 600, dur: 0.05, gain: 0.14, type: 'square', when: i * 0.09 });
  }
  skeletonRattle() {
    for (let i = 0; i < 5; i++) this._noiseBurst({ freq: 1800, dur: 0.03, gain: 0.1, q: 4 });
  }
  creeperHiss() {
    this._noiseBurst({ freq: 2200, dur: 0.6, gain: 0.3, q: 0.5, type: 'highpass' });
  }
  fuse() {
    this._noiseBurst({ freq: 3200, dur: 0.05, gain: 0.12, q: 2, type: 'highpass' });
  }
  explosion() {
    if (!this.ctx) return;
    this._noiseBurst({ freq: 120, dur: 0.6, gain: 0.85, q: 0.3, type: 'lowpass' });
    this._noiseBurst({ freq: 60, dur: 0.9, gain: 0.6, q: 0.2, type: 'lowpass' });
    this._blip({ freq: 90, freqEnd: 30, dur: 0.5, gain: 0.3, type: 'sawtooth' });
  }
  bowShoot() {
    this._noiseBurst({ freq: 1400, dur: 0.08, gain: 0.18, q: 1, type: 'highpass' });
    this._blip({ freq: 520, freqEnd: 900, dur: 0.06, gain: 0.1, type: 'triangle' });
  }
  arrowHit() { this._noiseBurst({ freq: 1100, dur: 0.05, gain: 0.18, q: 2 }); }
  levelUp() {
    const notes = [523, 659, 784, 1047];
    notes.forEach((f, i) => this._blip({ freq: f, dur: 0.16, gain: 0.16, type: 'triangle', when: i * 0.1 }));
  }
  xpPickup() { this._blip({ freq: 900 + Math.random() * 300, freqEnd: 1400, dur: 0.07, gain: 0.08, type: 'sine' }); }
  enchant() {
    for (let i = 0; i < 4; i++) this._blip({ freq: 700 + Math.random() * 700, dur: 0.12, gain: 0.08, type: 'sine', when: i * 0.08 });
  }
  thunder() {
    if (!this.ctx) return;
    this._noiseBurst({ freq: 80, dur: 1.4, gain: 0.7, q: 0.2, type: 'lowpass' });
    this._blip({ freq: 50, freqEnd: 28, dur: 1.0, gain: 0.25, type: 'sawtooth' });
  }
  fizz() { this._noiseBurst({ freq: 1600, dur: 0.45, gain: 0.32, q: 0.6, type: 'lowpass' }); }
  ignite() { this._noiseBurst({ freq: 2600, dur: 0.12, gain: 0.18, q: 2, type: 'highpass' }); }

  /** Rain ambience level: set 0..1; lazily builds a filtered-noise loop. */
  setRain(level) {
    if (!this.ctx) return;
    if (!this._rainGain) {
      const src = this.ctx.createBufferSource();
      src.buffer = this._noiseBuf;
      src.loop = true;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 4200;
      filter.Q.value = 0.3;
      this._rainGain = this.ctx.createGain();
      this._rainGain.gain.value = 0;
      src.connect(filter).connect(this._rainGain).connect(this.ambient);
      src.start();
    }
    const t = this.ctx.currentTime;
    this._rainGain.gain.linearRampToValueAtTime(0.16 * level, t + 1.0);
  }

  // ---- ambient bed ----------------------------------------------------------

  _startWind() {
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 280;
    filter.Q.value = 0.4;
    this._windGain = this.ctx.createGain();
    this._windGain.gain.value = 0.045;
    // Slow LFO so the wind breathes.
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 0.025;
    lfo.connect(lfoGain).connect(this._windGain.gain);
    src.connect(filter).connect(this._windGain).connect(this.ambient);
    src.start();
    lfo.start();
  }

  /** Random bird chirps by day, crickets by night. Call once per frame. */
  ambientTick(dt, daylight) {
    if (!this.ctx) return;
    if (daylight > 0.6 && Math.random() < dt * 0.09) {
      const base = 2400 + Math.random() * 900;
      const notes = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < notes; i++) {
        this._blip({
          freq: base * (1 + Math.random() * 0.2),
          freqEnd: base * 0.8,
          dur: 0.09,
          gain: 0.05,
          dest: this.ambient,
          when: i * 0.12,
        });
      }
    } else if (daylight < 0.25 && Math.random() < dt * 0.5) {
      for (let i = 0; i < 3; i++) {
        this._blip({
          freq: 4200,
          dur: 0.03,
          gain: 0.022,
          dest: this.ambient,
          when: i * 0.07,
        });
      }
    }
  }
}
