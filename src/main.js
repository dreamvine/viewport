import { AudioEngine, deriveParams, ZONES } from './audio.js';
import { SpaceView } from './space.js';

const $ = (id) => document.getElementById(id);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

const engine = new AudioEngine();
const view = new SpaceView($('space'));

const pad = $('pad');
const padCanvas = $('padCanvas');
const pg = padCanvas.getContext('2d');
const powerBtn = $('power');
const hint = $('hint');
const zoneEls = [...$('zones').children];
const valuesEl = $('values');

// target = where the pointer is; smooth = what both audio and visuals actually use.
const target = { x: 0.35, y: 0.3 };
const smooth = { x: target.x, y: target.y };
const trail = [];
let dragging = false;
let lfoPhase = 0;
let level = 0;
let lastAudioTime = 0;

/* ---------- Power ---------- */

function setPowerUI(on) {
  powerBtn.setAttribute('aria-pressed', String(on));
  $('powerLabel').textContent = on ? 'Stop' : 'Start';
  $('statusDot').classList.toggle('on', on);
}

async function start() {
  setPowerUI(true);
  hint.classList.add('hidden');
  try {
    await engine.start();
  } catch (err) {
    console.error(err);
    setPowerUI(false);
    toast('Audio could not start in this browser.', true);
  }
}

async function stop() {
  setPowerUI(false);
  await engine.stop();
}

powerBtn.addEventListener('click', () => (engine.running ? stop() : start()));

/* ---------- Volume / mix sliders ---------- */

function paintRange(input) {
  input.style.setProperty('--fill', `${input.value * 100}%`);
}

const volume = $('volume');
paintRange(volume);
volume.addEventListener('input', () => {
  paintRange(volume);
  engine.setVolume(Number(volume.value));
});

const mix = $('mix');
paintRange(mix);
mix.addEventListener('input', () => {
  paintRange(mix);
  engine.setMix(Number(mix.value));
});

/* ---------- WAV upload ---------- */

$('file').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const looksWav = /\.wav$/i.test(file.name) || /wav|wave/i.test(file.type);
  if (!looksWav) {
    toast('Please choose a .wav file.', true);
    return;
  }
  toast(`Loading ${file.name}…`);
  try {
    const buf = await engine.loadSample(await file.arrayBuffer());
    $('sampleName').textContent = `${file.name} · ${buf.duration.toFixed(1)}s`;
    $('sampleBar').hidden = false;
    setMode('solo');
    if (!engine.running) await start();
    toast('Playing your WAV on its own. X scans through it, Y adds shimmer.');
    const snapStatus = $('snapStatus');
    snapStatus.textContent = 'analyzing…';
    const pitched = await engine.pitchReady;
    if (engine.sample === buf) snapStatus.textContent = pitched ? '' : 'no pitch found';
  } catch (err) {
    console.error(err);
    toast('That file could not be decoded as WAV audio.', true);
  }
});

const modeButtons = [...document.querySelectorAll('.segmented button')];
function setMode(mode) {
  modeButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('mixRow').hidden = mode !== 'mix';
  engine.setSampleMode(mode);
}
modeButtons.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

const snapBtn = $('snap');
snapBtn.addEventListener('click', () => {
  const on = snapBtn.getAttribute('aria-pressed') !== 'true';
  snapBtn.setAttribute('aria-pressed', String(on));
  engine.setSnap(on);
});

$('clearSample').addEventListener('click', () => {
  engine.clearSample();
  $('sampleBar').hidden = true;
});

let toastTimer;
function toast(msg, isError = false) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.toggle('error', isError);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

/* ---------- XY pad input ---------- */

function setFromEvent(e) {
  const r = pad.getBoundingClientRect();
  target.x = clamp01((e.clientX - r.left) / r.width);
  target.y = clamp01(1 - (e.clientY - r.top) / r.height);
}

pad.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  dragging = true;
  pad.setPointerCapture(e.pointerId);
  pad.classList.add('active');
  setFromEvent(e);
  if (!engine.running) start();
});

pad.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  setFromEvent(events.length ? events[events.length - 1] : e);
});

const endDrag = () => {
  dragging = false;
  pad.classList.remove('active');
};
pad.addEventListener('pointerup', endDrag);
pad.addEventListener('pointercancel', endDrag);
pad.addEventListener('lostpointercapture', endDrag);

// Two-finger trackpad swipes (or a mouse wheel) nudge the puck like scrolling content.
pad.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    target.x = clamp01(target.x - e.deltaX * unit * 0.0016);
    target.y = clamp01(target.y + e.deltaY * unit * 0.0016);
  },
  { passive: false }
);

pad.addEventListener('keydown', (e) => {
  const step = e.shiftKey ? 0.1 : 0.02;
  const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
  if (moves[e.key]) {
    e.preventDefault();
    target.x = clamp01(target.x + moves[e.key][0]);
    target.y = clamp01(target.y + moves[e.key][1]);
    if (!engine.running) start();
  } else if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault();
    engine.running ? stop() : start();
  }
});

/* ---------- Pad rendering ---------- */

function sizePad() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const r = pad.getBoundingClientRect();
  padCanvas.width = Math.round(r.width * dpr);
  padCanvas.height = Math.round(r.height * dpr);
}
new ResizeObserver(sizePad).observe(pad);

function drawPad(p) {
  const W = padCanvas.width;
  const H = padCanvas.height;
  if (!W || !H) return;
  const dpr = W / pad.clientWidth;
  const g = pg;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, W, H);
  g.scale(dpr, dpr);
  const w = W / dpr;
  const h = H / dpr;

  g.lineWidth = 1;
  for (let i = 1; i < 8; i++) {
    const major = i === 4;
    g.strokeStyle = major ? 'rgba(150,190,255,0.12)' : 'rgba(150,190,255,0.045)';
    const gx = Math.round((w * i) / 8) + 0.5;
    const gy = Math.round((h * i) / 8) + 0.5;
    g.beginPath();
    g.moveTo(gx, 0);
    g.lineTo(gx, h);
    g.moveTo(0, gy);
    g.lineTo(w, gy);
    g.stroke();
  }

  const px = smooth.x * w;
  const py = (1 - smooth.y) * h;
  const warm = [255, 178, 122];
  const cool = [124, 196, 255];
  const col = warm.map((c, i) => Math.round(c + (cool[i] - c) * smooth.x));
  const rgb = col.join(',');

  const glowR = w * (0.18 + 0.12 * smooth.y);
  const glow = g.createRadialGradient(px, py, 0, px, py, glowR);
  glow.addColorStop(0, `rgba(${rgb},${0.14 + level * 0.5})`);
  glow.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = glow;
  g.fillRect(0, 0, w, h);

  g.strokeStyle = `rgba(${rgb},0.16)`;
  g.setLineDash([2, 5]);
  g.beginPath();
  g.moveTo(px, 0);
  g.lineTo(px, h);
  g.moveTo(0, py);
  g.lineTo(w, py);
  g.stroke();
  g.setLineDash([]);

  if (trail.length > 1) {
    g.lineCap = 'round';
    for (let i = 1; i < trail.length; i++) {
      const a = (i / trail.length) ** 2 * 0.6;
      g.strokeStyle = `rgba(${rgb},${a.toFixed(3)})`;
      g.lineWidth = 1 + (i / trail.length) * 2;
      g.beginPath();
      g.moveTo(trail[i - 1].x * w, (1 - trail[i - 1].y) * h);
      g.lineTo(trail[i].x * w, (1 - trail[i].y) * h);
      g.stroke();
    }
  }

  // Ring breathes with the audio LFO so the puck visibly carries the modulation.
  const ring = 13 + 3 * Math.sin(lfoPhase * Math.PI * 2) * smooth.y + level * 20;
  g.strokeStyle = `rgba(${rgb},0.85)`;
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(px, py, ring, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#f2f8ff';
  g.shadowColor = `rgba(${rgb},0.9)`;
  g.shadowBlur = 12;
  g.beginPath();
  g.arc(px, py, 4, 0, Math.PI * 2);
  g.fill();
  g.shadowBlur = 0;

  const tx = target.x * w;
  const ty = (1 - target.y) * h;
  if (Math.hypot(tx - px, ty - py) > 2) {
    g.strokeStyle = 'rgba(230,240,255,0.35)';
    g.lineWidth = 1;
    g.beginPath();
    g.arc(tx, ty, 3, 0, Math.PI * 2);
    g.stroke();
  }
}

function fmtHz(f) {
  return f >= 1000 ? `${(f / 1000).toFixed(1)}k` : `${Math.round(f)}`;
}

let lastText = '';
function updateReadout(p) {
  const w = [p.wDrone, p.wPad, p.wCrystal];
  const max = Math.max(...w);
  zoneEls.forEach((el, i) => {
    const a = 0.25 + 0.75 * (w[i] / max) ** 2;
    el.style.color = `rgba(214,228,255,${a.toFixed(2)})`;
  });
  const text = `CUT ${fmtHz(p.cutoff)}Hz · LFO ${p.lfoRate.toFixed(2)}Hz · VERB ${Math.round(p.reverb * 100)}%`;
  if (text !== lastText) {
    valuesEl.textContent = text;
    lastText = text;
  }
  pad.setAttribute('aria-valuetext', `X ${smooth.x.toFixed(2)}, Y ${smooth.y.toFixed(2)}, zone ${ZONES[w.indexOf(max)]}`);
}

/* ---------- Main loop ---------- */

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;

  // Exponential smoothing with a time constant, so the glide feels identical at 30, 60 or 144 fps.
  const a = 1 - Math.exp(-dt * 10);
  smooth.x += (target.x - smooth.x) * a;
  smooth.y += (target.y - smooth.y) * a;

  engine.update(smooth.x, smooth.y);
  const p = deriveParams(smooth.x, smooth.y);

  // Advance the visual LFO by audio-clock time when running, so twinkle stays locked to the audible wobble.
  let lfoDt = dt;
  if (engine.ctx && engine.running) {
    const t = engine.ctx.currentTime;
    lfoDt = Math.max(0, Math.min(0.1, t - lastAudioTime));
    lastAudioTime = t;
  }
  lfoPhase = (lfoPhase + lfoDt * p.lfoRate) % 1;

  const rms = engine.getLevel();
  level += (rms - level) * (1 - Math.exp(-dt * 12));

  trail.push({ x: smooth.x, y: smooth.y });
  if (trail.length > 48) trail.shift();

  view.render(dt, {
    x: smooth.x,
    y: smooth.y,
    level,
    lfo: Math.sin(lfoPhase * Math.PI * 2),
    notes: engine.running ? engine.drainEvents() : [],
  });
  drawPad(p);
  updateReadout(p);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

document.addEventListener('visibilitychange', () => {
  last = performance.now();
  if (document.visibilityState === 'visible') engine.recover();
});
// After switching apps on a phone, the next touch anywhere brings the sound back.
document.addEventListener('pointerdown', () => engine.recover(), true);
