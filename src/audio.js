const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
// Equal-power bump: adjacent zones (0, 0.5, 1) always sum to constant power.
const zone = (x, c) => {
  const d = Math.abs(x - c);
  return d >= 0.5 ? 0 : Math.cos(Math.PI * d);
};

// D minor: i – VI – III – VII, voiced as open, slightly jazzy pads.
const CHORDS = [
  { root: 38, tones: [50, 57, 60, 64, 65] }, // Dm9
  { root: 34, tones: [46, 53, 57, 62, 65] }, // Bbmaj7
  { root: 41, tones: [53, 57, 60, 64, 67] }, // Fmaj9
  { root: 36, tones: [48, 55, 62, 64, 67] }, // C6/9
];
const BPM = 84;
const STEP = 60 / BPM / 4; // 16th note
const STEPS_PER_CHORD = 32;
const ARP = [0, 2, 4, 1, 3, 4, 2, 3, 0, 4, 2, 1, 3, 2, 4, 3];

export const ZONES = ['Void', 'Nebula', 'Prism'];

/**
 * The single source of truth for the XY mapping. Both the audio engine and the
 * renderer call this with the same smoothed (x, y), so they can't drift apart.
 *   X (0 → 1): dark → bright. Filter cutoff, harmonic content, zone crossfade.
 *   Y (0 → 1): still → moving. LFO rate/depth, resonance, reverb, arp density.
 */
export function deriveParams(x, y) {
  return {
    cutoff: 160 * Math.pow(2, x * 5.8), // 160 Hz → ~8.9 kHz
    q: 0.6 + 6 * y * y,
    lfoRate: 0.07 * Math.pow(80, y), // 0.07 → 5.6 Hz
    lfoDepth: 150 + 2100 * y, // cents applied to filter cutoff
    vibrato: 2 + 16 * y, // cents applied to oscillator pitch
    reverb: 0.15 + 0.6 * y,
    delay: 0.06 + 0.42 * y,
    wDrone: 0.22 + 0.78 * zone(x, 0),
    wPad: 0.15 + 0.85 * zone(x, 0.5),
    wCrystal: zone(x, 1),
    arpLevel: smoothstep(0.12, 0.85, y),
    arpChance: 0.1 + 0.85 * y,
    noise: 0.012 + 0.08 * y,
    grainDur: 0.34 - 0.25 * y,
    spray: y,
  };
}

function makeImpulse(ctx, seconds, decay) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      // One-pole lowpass that closes over time so the tail darkens like a real room.
      const a = 0.9 - 0.78 * t;
      lp += ((Math.random() * 2 - 1) - lp) * a;
      d[i] = lp * Math.pow(1 - t, decay);
    }
  }
  return buf;
}

function makeNoise(ctx, seconds) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

const SCALE = [2, 4, 5, 7, 9, 10, 0]; // D natural minor pitch classes

export function nearestInSet(midi, pcs) {
  const base = Math.round(midi);
  for (let d = 0; d <= 6; d++) {
    for (const c of d ? [base - d, base + d] : [base]) {
      if (pcs.includes(((c % 12) + 12) % 12)) return c;
    }
  }
  return midi;
}

function lookupPitch(map, t) {
  const i = Math.round((t - map.offsetSec) / map.hopSec);
  return map.f0[clamp(i, 0, map.f0.length - 1)];
}

/**
 * YIN pitch tracker over a downsampled mono copy. Returns f0 per frame (0 = unpitched/silent).
 * Runs in chunks so the UI stays responsive on long files.
 */
export async function analyzePitch(buf) {
  const ds = Math.max(1, Math.round(buf.sampleRate / 11025));
  const sr = buf.sampleRate / ds;
  const len = Math.floor(buf.length / ds);
  const x = new Float32Array(len);
  const chans = [];
  for (let ch = 0; ch < buf.numberOfChannels; ch++) chans.push(buf.getChannelData(ch));
  const norm = 1 / (ds * chans.length);
  for (let i = 0; i < len; i++) {
    let s = 0;
    for (const d of chans) for (let k = 0; k < ds; k++) s += d[i * ds + k];
    x[i] = s * norm;
  }
  const W = 512;
  const maxLag = Math.floor(sr / 60);
  const minLag = Math.max(2, Math.floor(sr / 1200));
  const usable = len - W - maxLag;
  if (usable <= 0) return null;
  const hop = Math.max(256, Math.floor(usable / 1500));
  const frames = Math.floor(usable / hop) + 1;
  const f0 = new Float32Array(frames);
  const diff = new Float32Array(maxLag + 1);
  for (let f = 0; f < frames; f++) {
    if (f % 40 === 39) await new Promise((r) => setTimeout(r, 0));
    const s0 = f * hop;
    let e = 0;
    for (let j = 0; j < W; j++) e += x[s0 + j] * x[s0 + j];
    if (Math.sqrt(e / W) < 0.01) continue;
    let run = 0;
    let tau = -1;
    for (let t = 1; t <= maxLag; t++) {
      let s = 0;
      for (let j = 0; j < W; j++) {
        const d = x[s0 + j] - x[s0 + j + t];
        s += d * d;
      }
      run += s;
      diff[t] = run > 0 ? (s * t) / run : 1;
    }
    for (let t = minLag; t <= maxLag; t++) {
      if (diff[t] < 0.15) {
        while (t + 1 <= maxLag && diff[t + 1] < diff[t]) t++;
        tau = t;
        break;
      }
    }
    if (tau < 0) continue;
    const a = diff[tau - 1];
    const b = diff[tau];
    const c = tau + 1 <= maxLag ? diff[tau + 1] : b;
    const den = a - 2 * b + c;
    const refined = den !== 0 ? tau + (0.5 * (a - c)) / den : tau;
    f0[f] = sr / refined;
  }
  return { hopSec: hop / sr, offsetSec: W / 2 / sr, f0 };
}

const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let silentEl = null;

/**
 * On iPhone, Web Audio follows the ringer switch and goes mute in silent mode. Declaring a
 * "playback" session (Safari 17+) or playing a silent media element (older iOS) routes it like
 * music instead. Must run inside a user gesture.
 */
function unlockPlaybackSession() {
  if (navigator.audioSession) {
    try {
      navigator.audioSession.type = 'playback';
    } catch {}
    return;
  }
  if (!IS_IOS) return;
  if (!silentEl) {
    const sr = 8000;
    const n = sr / 2;
    const bytes = new DataView(new ArrayBuffer(44 + n * 2));
    const str = (o, s) => [...s].forEach((c, i) => bytes.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF');
    bytes.setUint32(4, 36 + n * 2, true);
    str(8, 'WAVEfmt ');
    bytes.setUint32(16, 16, true);
    bytes.setUint16(20, 1, true);
    bytes.setUint16(22, 1, true);
    bytes.setUint32(24, sr, true);
    bytes.setUint32(28, sr * 2, true);
    bytes.setUint16(32, 2, true);
    bytes.setUint16(34, 16, true);
    str(36, 'data');
    bytes.setUint32(40, n * 2, true);
    silentEl = document.createElement('audio');
    silentEl.src = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
    silentEl.loop = true;
    silentEl.setAttribute('playsinline', '');
    silentEl.setAttribute('x-webkit-airplay', 'deny');
  }
  silentEl.play().catch(() => {});
}

const HANN = (() => {
  const n = 128;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = 0.5 * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  return c;
})();

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.running = false;
    this.x = 0.35;
    this.y = 0.3;
    this.params = deriveParams(this.x, this.y);
    this.volumeLevel = 0.75;
    this.mix = 0.5;
    this.sampleMode = 'solo';
    this.snap = true;
    this.synthLevel = 1;
    this.sampleLevel = 0;
    this.sample = null;
    this.pitchMap = null;
    this.events = [];
    this.step = 0;
    this.nextStep = 0;
    this.nextGrain = 0;
    this.timer = null;
    this.gen = 0;
    this._lx = -1;
    this._ly = -1;
  }

  ensureContext() {
    if (!this.ctx) this._build();
    return this.ctx;
  }

  _build() {
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }));
    const p = this.params;
    const gain = (v) => {
      const g = ctx.createGain();
      g.gain.value = v;
      return g;
    };

    // Output chain: mix → pre → volume → out (start/stop fade) → compressor → analyser → speakers
    this.pre = gain(1);
    this.volume = gain(this.volumeLevel * this.volumeLevel);
    this.out = gain(0);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 18;
    comp.ratio.value = 3;
    comp.attack.value = 0.01;
    comp.release.value = 0.25;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this._scope = new Float32Array(this.analyser.fftSize);
    this.pre.connect(this.volume).connect(this.out).connect(comp).connect(this.analyser).connect(ctx.destination);

    this.mixBus = gain(1);
    this.mixBus.connect(this.pre);

    this.reverbSend = gain(p.reverb);
    const reverb = ctx.createConvolver();
    reverb.buffer = makeImpulse(ctx, 4.5, 2.4);
    this.mixBus.connect(this.reverbSend).connect(reverb).connect(gain(0.9)).connect(this.pre);

    this.delaySend = gain(p.delay);
    const delay = ctx.createDelay(2);
    delay.delayTime.value = STEP * 3;
    const fb = gain(0.4);
    const dlyTone = ctx.createBiquadFilter();
    dlyTone.type = 'lowpass';
    dlyTone.frequency.value = 3200;
    this.delaySend.connect(delay).connect(dlyTone).connect(fb).connect(delay);
    dlyTone.connect(this.mixBus);

    this.synthMix = gain(1);
    this.sampleMix = gain(0);
    this.synthMix.connect(this.mixBus);
    this.sampleMix.connect(this.mixBus);
    this.sampleMix.connect(this.delaySend);

    // Shared slow LFO: modulates filter cutoff and pitch (vibrato). Rate/depth follow Y.
    this.lfo = ctx.createOscillator();
    this.lfo.frequency.value = p.lfoRate;
    this.lfoFilter = gain(p.lfoDepth);
    this.lfoVib = gain(p.vibrato);
    this.lfo.connect(this.lfoFilter);
    this.lfo.connect(this.lfoVib);

    const chord = CHORDS[0];

    // Zone 2 — Nebula: detuned saw pad through a resonant lowpass.
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = p.cutoff;
    this.padFilter.Q.value = p.q;
    this.lfoFilter.connect(this.padFilter.detune);
    this.padGain = gain(p.wPad);
    this.padFilter.connect(this.padGain).connect(this.synthMix);
    this.padOscs = [];
    chord.tones.forEach((m, v) => {
      for (const det of [-8, 8]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = mtof(m);
        o.detune.value = det;
        this.lfoVib.connect(o.detune);
        const pan = ctx.createStereoPanner();
        pan.pan.value = (v % 2 ? 0.45 : -0.45) * (det > 0 ? 1 : -0.6);
        o.connect(gain(0.045)).connect(pan).connect(this.padFilter);
        this.padOscs.push({ o, voice: v });
      }
    });

    // Zone 1 — Void: sub sine + soft triangle drone, darker filter.
    this.droneFilter = ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = p.cutoff * 0.6;
    this.droneFilter.Q.value = 0.8;
    this.lfoFilter.connect(this.droneFilter.detune);
    this.droneGain = gain(p.wDrone);
    this.droneFilter.connect(this.droneGain).connect(this.synthMix);
    const droneDef = [
      ['sine', 0, 0.34],
      ['triangle', 12, 0.12],
      ['sine', 19, 0.06],
    ];
    this.droneOscs = droneDef.map(([type, off, lvl]) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = mtof(chord.root + off);
      o.connect(gain(lvl)).connect(this.droneFilter);
      return { o, off };
    });

    // Subtle breathing noise ("hull air"), band-passed near the cutoff.
    const noise = ctx.createBufferSource();
    noise.buffer = makeNoise(ctx, 2.5);
    noise.loop = true;
    this.noiseFilter = ctx.createBiquadFilter();
    this.noiseFilter.type = 'bandpass';
    this.noiseFilter.frequency.value = p.cutoff * 0.5;
    this.noiseFilter.Q.value = 1.1;
    this.lfoFilter.connect(this.noiseFilter.detune);
    this.noiseGain = gain(p.noise);
    noise.connect(this.noiseFilter).connect(this.noiseGain).connect(this.synthMix);

    // Zone 3 — Prism: high glassy sines with tremolo, fed into the delay.
    this.crystalLfo = ctx.createOscillator();
    this.crystalLfo.frequency.value = p.lfoRate * 3;
    this.crystalTremDepth = gain(0.5 * this.y);
    this.crystalTrem = gain(0.6);
    this.crystalLfo.connect(this.crystalTremDepth).connect(this.crystalTrem.gain);
    this.crystalGain = gain(p.wCrystal);
    this.crystalTrem.connect(this.crystalGain);
    this.crystalGain.connect(this.synthMix);
    this.crystalGain.connect(this.delaySend);
    const crystalDef = [
      ['sine', 2, 24, 0.07, -0.5],
      ['sine', 3, 24, 0.06, 0.5],
      ['sine', 4, 24, 0.05, 0],
      ['triangle', 0, 36, 0.02, 0.2],
    ];
    this.crystalOscs = crystalDef.map(([type, idx, off, lvl, pn]) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = mtof(chord.tones[idx] + off);
      this.lfoVib.connect(o.detune);
      const pan = ctx.createStereoPanner();
      pan.pan.value = pn;
      o.connect(gain(lvl)).connect(pan).connect(this.crystalTrem);
      return { o, idx, off };
    });

    // Arp plucks bus (notes are created per-step by the scheduler).
    this.arpBus = gain(p.arpLevel * 0.8);
    this.arpBus.connect(this.synthMix);
    this.arpBus.connect(this.delaySend);

    // Uploaded sample: granular voices → shared-cutoff lowpass → sample mix.
    this.sampleBus = gain(1);
    this.sampleFilter = ctx.createBiquadFilter();
    this.sampleFilter.type = 'lowpass';
    this.sampleFilter.frequency.value = Math.min(18000, p.cutoff * 2);
    this.sampleFilter.Q.value = 0.5;
    this.sampleBus.connect(this.sampleFilter).connect(this.sampleMix);

    const t = ctx.currentTime;
    [this.lfo, this.crystalLfo, ...this.padOscs.map((v) => v.o), ...this.droneOscs.map((v) => v.o), ...this.crystalOscs.map((v) => v.o)].forEach((o) => o.start(t));
    noise.start(t);

    this._applyMix();
  }

  async start() {
    const gen = ++this.gen;
    unlockPlaybackSession();
    this.ensureContext();
    if (this.ctx.state !== 'running') await this.ctx.resume();
    if (gen !== this.gen) return;
    const t = this.ctx.currentTime;
    const g = this.out.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(1, t + 0.6);
    this.nextStep = Math.max(this.nextStep, t + 0.06);
    this.nextGrain = Math.max(this.nextGrain, t + 0.06);
    if (!this.timer) this.timer = setInterval(() => this._tick(), 25);
    this.running = true;
  }

  async stop() {
    if (!this.ctx) return;
    const gen = ++this.gen;
    this.running = false;
    const t = this.ctx.currentTime;
    const g = this.out.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + 0.3);
    clearInterval(this.timer);
    this.timer = null;
    this.events.length = 0;
    if (silentEl) silentEl.pause();
    await new Promise((r) => setTimeout(r, 340));
    if (gen === this.gen && this.ctx.state === 'running') await this.ctx.suspend();
  }

  /** iOS suspends/interrupts the context when the app is backgrounded; call from a user gesture to recover. */
  recover() {
    if (this.running && this.ctx && this.ctx.state !== 'running') {
      unlockPlaybackSession();
      this.ctx.resume().catch(() => {});
    }
  }

  setVolume(v) {
    this.volumeLevel = v;
    if (this.ctx) this.volume.gain.setTargetAtTime(v * v, this.ctx.currentTime, 0.03);
  }

  /** mode: 'solo' (WAV only), 'mix' (balance slider), 'synth' (WAV muted). */
  setSampleMode(mode) {
    this.sampleMode = mode;
    this._applyMix();
  }

  /** Mix-mode balance: 0 = synths only, 0.5 = both at full level, 1 = sample only. */
  setMix(m) {
    this.mix = m;
    this._applyMix();
  }

  setSnap(on) {
    this.snap = on;
  }

  _applyMix() {
    let synth = 1;
    let sample = 0;
    if (this.sample) {
      if (this.sampleMode === 'solo') [synth, sample] = [0, 1];
      else if (this.sampleMode === 'mix') [synth, sample] = [Math.min(1, 2 * (1 - this.mix)), Math.min(1, 2 * this.mix)];
    }
    this.synthLevel = synth;
    this.sampleLevel = sample;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.synthMix.gain.setTargetAtTime(synth, t, 0.08);
    this.sampleMix.gain.setTargetAtTime(sample, t, 0.08);
  }

  async loadSample(arrayBuffer) {
    const ctx = this.ensureContext();
    const buf = await ctx.decodeAudioData(arrayBuffer);
    let peak = 0;
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < d.length; i += 4) peak = Math.max(peak, Math.abs(d[i]));
    }
    this.sampleBus.gain.value = clamp(0.8 / (peak || 1), 0.2, 4);
    this.sample = buf;
    this.pitchMap = null;
    this.nextGrain = ctx.currentTime + 0.05;
    this._applyMix();
    const token = (this._analysis = {});
    this.pitchReady = analyzePitch(buf)
      .then((map) => {
        if (this._analysis === token) this.pitchMap = map;
        return !!map && map.f0.some((f) => f > 0);
      })
      .catch(() => false);
    return buf;
  }

  clearSample() {
    this.sample = null;
    this.pitchMap = null;
    this._analysis = null;
    this._applyMix();
  }

  /** Called every animation frame with the smoothed XY position. */
  update(x, y) {
    this.x = x;
    this.y = y;
    const p = (this.params = deriveParams(x, y));
    if (!this.ctx || (Math.abs(x - this._lx) + Math.abs(y - this._ly) < 1e-5)) return;
    this._lx = x;
    this._ly = y;
    const t = this.ctx.currentTime;
    const set = (param, v) => param.setTargetAtTime(v, t, 0.03);
    set(this.padFilter.frequency, p.cutoff);
    set(this.padFilter.Q, p.q);
    set(this.droneFilter.frequency, p.cutoff * 0.6);
    set(this.noiseFilter.frequency, Math.max(120, p.cutoff * 0.5));
    set(this.sampleFilter.frequency, Math.min(18000, p.cutoff * 2));
    set(this.sampleFilter.Q, 0.5 + p.q * 0.4);
    set(this.lfo.frequency, p.lfoRate);
    set(this.crystalLfo.frequency, p.lfoRate * 3);
    set(this.lfoFilter.gain, p.lfoDepth);
    set(this.lfoVib.gain, p.vibrato);
    set(this.crystalTremDepth.gain, 0.5 * y);
    set(this.reverbSend.gain, p.reverb);
    set(this.delaySend.gain, p.delay);
    set(this.padGain.gain, p.wPad);
    set(this.droneGain.gain, p.wDrone);
    set(this.crystalGain.gain, p.wCrystal);
    set(this.noiseGain.gain, p.noise);
    set(this.arpBus.gain, p.arpLevel * 0.8);
  }

  getLevel() {
    if (!this.ctx || !this.running) return 0;
    this.analyser.getFloatTimeDomainData(this._scope);
    let s = 0;
    for (let i = 0; i < this._scope.length; i++) s += this._scope[i] * this._scope[i];
    return Math.sqrt(s / this._scope.length);
  }

  /** Returns scheduled note events whose audio time has arrived, so visuals flash exactly when notes sound. */
  drainEvents() {
    if (!this.ctx || !this.events.length) return [];
    const now = this.ctx.currentTime;
    const out = [];
    while (this.events.length && this.events[0].t <= now) out.push(this.events.shift());
    return out;
  }

  _setChord(i, t) {
    const c = CHORDS[i];
    for (const { o, voice } of this.padOscs) o.frequency.setTargetAtTime(mtof(c.tones[voice]), t, 0.4);
    for (const { o, off } of this.droneOscs) o.frequency.setTargetAtTime(mtof(c.root + off), t, 0.6);
    for (const { o, idx, off } of this.crystalOscs) o.frequency.setTargetAtTime(mtof(c.tones[idx] + off), t, 0.25);
    this.chord = c;
  }

  _pluck(t, midi, level, bright, pan) {
    const ctx = this.ctx;
    const dur = 0.5 + 0.9 * (1 - this.y);
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o1.type = 'sawtooth';
    o2.type = 'triangle';
    o1.frequency.value = mtof(midi);
    o2.frequency.value = mtof(midi + 12);
    o2.detune.value = 4;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 3;
    f.frequency.setValueAtTime(bright, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(180, bright * 0.12), t + dur * 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const pn = ctx.createStereoPanner();
    pn.pan.value = pan;
    o1.connect(f);
    o2.connect(f);
    f.connect(g).connect(pn).connect(this.arpBus);
    o1.start(t);
    o2.start(t);
    o1.stop(t + dur + 0.05);
    o2.stop(t + dur + 0.05);
  }

  _grain(t) {
    const ctx = this.ctx;
    const buf = this.sample;
    const p = this.params;
    const dur = Math.min(p.grainDur, buf.duration);
    // Octave-up "shimmer" grains as Y rises; octaves never leave the key.
    let rate = Math.random() < 0.35 * p.spray * p.spray ? 2 : 1;
    const jitter = (Math.random() * 2 - 1) * (0.015 + 0.12 * p.spray);
    const place = (r) => {
      const span = dur * r;
      return clamp(this.x * Math.max(0, buf.duration - span) + jitter, 0, Math.max(0, buf.duration - span));
    };
    let offset = place(rate);
    if (this.snap && this.pitchMap) {
      // Retune this grain so its detected pitch lands on the nearest note the synths are playing
      // (current chord when mixing, D natural minor when the WAV plays alone).
      const f0 = lookupPitch(this.pitchMap, offset + (dur * rate) / 2);
      if (f0 > 0) {
        const midi = 69 + 12 * Math.log2((f0 * rate) / 440);
        const pcs = this.synthLevel > 0 ? (this.chord || CHORDS[0]).tones.map((m) => m % 12) : SCALE;
        rate *= Math.pow(2, (nearestInSet(midi, pcs) - midi) / 12);
        offset = place(rate);
      }
    }
    rate *= Math.pow(2, ((Math.random() * 2 - 1) * 10 * p.spray) / 1200);
    const span = dur * rate;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = 0;
    g.gain.setValueCurveAtTime(HANN, t, dur);
    const pn = ctx.createStereoPanner();
    pn.pan.value = (Math.random() * 2 - 1) * (0.15 + 0.6 * p.spray);
    src.connect(g).connect(pn).connect(this.sampleBus);
    src.start(t, offset, span);
    src.stop(t + dur + 0.02);
    this.nextGrain += (dur / 4) * (0.85 + Math.random() * 0.3);
  }

  _tick() {
    const ctx = this.ctx;
    const ahead = ctx.currentTime + 0.12;
    while (this.nextStep < ahead) {
      const t = this.nextStep;
      const s = this.step;
      if (s % STEPS_PER_CHORD === 0) this._setChord((s / STEPS_PER_CHORD) % CHORDS.length, t);
      const p = this.params;
      const chance = p.arpChance * (s % 4 === 0 ? 1 : s % 2 === 0 ? 0.7 : 0.45);
      if (this.synthLevel > 0 && p.arpLevel > 0.02 && Math.random() < chance) {
        const c = this.chord || CHORDS[0];
        const lift = this.x > 0.55 && s % 8 === 7 ? 24 : 12;
        const midi = c.tones[ARP[s % ARP.length]] + lift;
        const level = 0.12 * (s % 4 === 0 ? 1 : 0.7);
        const bright = Math.min(12000, p.cutoff * 2.2 + 500);
        const pan = Math.sin(s * 0.9) * 0.6;
        this._pluck(t, midi, level, bright, pan);
        this.events.push({ t, type: 'note', v: level * 8 * p.arpLevel, pan });
      }
      this.step++;
      this.nextStep += STEP;
    }
    if (this.sample && this.sampleLevel > 0) {
      if (this.nextGrain < ctx.currentTime) this.nextGrain = ctx.currentTime + 0.01;
      while (this.nextGrain < ahead) this._grain(this.nextGrain);
    }
  }
}
