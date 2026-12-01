import { deriveParams } from './audio.js';

const STAR_COUNT = 1600;
const BUCKETS = 7;
const TINTS = 3;
const lerp = (a, b, t) => a + (b - a) * t;

// Star colour follows X, the same axis as filter cutoff: warm/dim when dark, icy/bright when open.
const WARM = [255, 172, 112];
const NEUTRAL = [232, 238, 255];
const ICY = [140, 196, 255];
function starColor(x) {
  const [a, b, t] = x < 0.5 ? [WARM, NEUTRAL, x * 2] : [NEUTRAL, ICY, (x - 0.5) * 2];
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function makeNebula(size, palette, seed) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  g.globalCompositeOperation = 'lighter';
  const scatter = () => (rnd() + rnd() + rnd() - 1.5) * 0.16;
  for (let i = 0; i < 90; i++) {
    // Blobs cluster along a diagonal band, like a distant galactic arm.
    const t = rnd();
    const cx = size * (0.08 + 0.84 * t + scatter());
    const cy = size * (0.68 - 0.36 * t + scatter());
    const r = size * (0.03 + rnd() * rnd() * 0.22);
    const [cr, cg, cb] = palette[Math.floor(rnd() * palette.length)];
    const grd = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    const a = 0.04 + rnd() * 0.07;
    grd.addColorStop(0, `rgba(${cr},${cg},${cb},${a})`);
    grd.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
  }
  // Dust lanes
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 18; i++) {
    const cx = size * rnd();
    const cy = size * (0.35 + rnd() * 0.3);
    const r = size * (0.03 + rnd() * 0.1);
    const grd = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    grd.addColorStop(0, 'rgba(0,0,0,0.5)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
  }
  return c;
}

function makePlanet(r) {
  const pad = r * 0.35;
  const size = Math.ceil((r + pad) * 2);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const m = size / 2;
  const atmo = g.createRadialGradient(m, m, r * 0.9, m, m, r + pad);
  atmo.addColorStop(0, 'rgba(110,150,255,0.18)');
  atmo.addColorStop(1, 'rgba(110,150,255,0)');
  g.fillStyle = atmo;
  g.fillRect(0, 0, size, size);
  g.beginPath();
  g.arc(m, m, r, 0, Math.PI * 2);
  const body = g.createRadialGradient(m - r * 0.55, m - r * 0.5, r * 0.05, m - r * 0.2, m - r * 0.1, r * 1.35);
  body.addColorStop(0, '#4a5a7a');
  body.addColorStop(0.35, '#1c2436');
  body.addColorStop(0.75, '#070910');
  body.addColorStop(1, '#020305');
  g.fillStyle = body;
  g.fill();
  g.save();
  g.clip();
  g.globalAlpha = 0.07;
  g.filter = `blur(${Math.max(1, r * 0.03)}px)`;
  for (let i = 0; i < 9; i++) {
    g.fillStyle = i % 2 ? '#8aa0c8' : '#3b4660';
    g.fillRect(m - r, m - r + (i / 9) * 2 * r + Math.sin(i * 1.7) * r * 0.05, 2 * r, r * (0.05 + (i % 3) * 0.03));
  }
  g.filter = 'none';
  g.globalAlpha = 1;
  // Re-darken the night side over the bands.
  const shade = g.createRadialGradient(m - r * 0.55, m - r * 0.5, r * 0.3, m - r * 0.2, m - r * 0.1, r * 1.3);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(0.6, 'rgba(2,3,6,0.5)');
  shade.addColorStop(1, 'rgba(2,3,6,0.95)');
  g.fillStyle = shade;
  g.fillRect(0, 0, size, size);
  g.restore();
  g.beginPath();
  g.arc(m, m, r, Math.PI * 0.95, Math.PI * 1.65);
  g.strokeStyle = 'rgba(160,190,255,0.35)';
  g.lineWidth = Math.max(1, r * 0.015);
  g.stroke();
  return c;
}

function viewportPath(g, w, h) {
  const portrait = h > w;
  const top = h * (portrait ? 0.07 : 0.06);
  const bot = h * (portrait ? 0.9 : 0.86);
  const lt = w * (portrait ? 0.03 : 0.06);
  const lb = w * (portrait ? 0.07 : 0.13);
  const ch = Math.min(w, h) * 0.08;
  const pts = [
    [lt + ch, top],
    [w - lt - ch, top],
    [w - lt, top + ch],
    [w - lb, bot - ch * 0.5],
    [w - lb - ch, bot],
    [lb + ch, bot],
    [lb, bot - ch * 0.5],
    [lt, top + ch],
  ];
  g.beginPath();
  const r = Math.min(w, h) * 0.02;
  const n = pts.length;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const start = mid(pts[n - 1], pts[0]);
  g.moveTo(start[0], start[1]);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    const mq = mid(p, q);
    g.arcTo(p[0], p[1], mq[0], mq[1], r);
  }
  g.closePath();
  return { top, bot };
}

export class SpaceView {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext('2d', { alpha: false });
    this.x = new Float32Array(STAR_COUNT);
    this.y = new Float32Array(STAR_COUNT);
    this.z = new Float32Array(STAR_COUNT);
    this.tint = new Uint8Array(STAR_COUNT);
    for (let i = 0; i < STAR_COUNT; i++) this._spawn(i, 0.05 + Math.random() * 0.95);
    this.flash = 0;
    this.time = 0;
    this.leds = [];
    this.nebulaWarm = makeNebula(640, [[255, 110, 80], [200, 70, 140], [255, 170, 90], [120, 40, 110]], 7);
    this.nebulaCool = makeNebula(640, [[60, 140, 255], [40, 200, 210], [120, 90, 255], [30, 80, 160]], 31);
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  _spawn(i, z) {
    this.x[i] = (Math.random() * 2 - 1) * 1.7 * z;
    this.y[i] = (Math.random() * 2 - 1) * 1.1 * z;
    this.z[i] = z;
    this.tint[i] = Math.random() < 0.7 ? 0 : Math.random() < 0.5 ? 1 : 2;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.dpr = dpr;
    this.w = w;
    this.h = h;
    this.c.width = Math.round(w * dpr);
    this.c.height = Math.round(h * dpr);
    this.c.style.width = w + 'px';
    this.c.style.height = h + 'px';
    this.planet = makePlanet(Math.min(w, h) * 0.14 * dpr);
    this._buildFrame();
  }

  _buildFrame() {
    const { w, h, dpr } = this;
    const f = document.createElement('canvas');
    f.width = this.c.width;
    f.height = this.c.height;
    const g = f.getContext('2d');
    g.scale(dpr, dpr);

    const hull = g.createLinearGradient(0, 0, 0, h);
    hull.addColorStop(0, '#07090e');
    hull.addColorStop(0.6, '#05070b');
    hull.addColorStop(1, '#020305');
    g.fillStyle = hull;
    g.fillRect(0, 0, w, h);

    g.globalCompositeOperation = 'destination-out';
    const { bot } = viewportPath(g, w, h);
    g.fill();
    g.globalCompositeOperation = 'source-over';

    // Inner shadow so the glass feels recessed into the hull.
    g.save();
    viewportPath(g, w, h);
    g.clip();
    g.shadowColor = 'rgba(0,0,0,0.95)';
    g.shadowBlur = 60;
    g.lineWidth = 40;
    g.strokeStyle = 'rgba(0,0,0,0.9)';
    viewportPath(g, w, h);
    g.stroke();
    g.shadowBlur = 0;
    const glare = g.createLinearGradient(0, 0, w, h);
    glare.addColorStop(0.0, 'rgba(255,255,255,0.035)');
    glare.addColorStop(0.18, 'rgba(255,255,255,0)');
    glare.addColorStop(0.62, 'rgba(255,255,255,0)');
    glare.addColorStop(0.7, 'rgba(160,200,255,0.025)');
    glare.addColorStop(0.78, 'rgba(255,255,255,0)');
    g.fillStyle = glare;
    g.fillRect(0, 0, w, h);
    g.restore();

    viewportPath(g, w, h);
    g.lineWidth = 8;
    g.strokeStyle = '#0d1119';
    g.stroke();
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(140,175,220,0.16)';
    g.stroke();

    // Console silhouette along the bottom.
    g.beginPath();
    g.moveTo(0, h);
    g.lineTo(0, bot + (h - bot) * 0.55);
    g.quadraticCurveTo(w * 0.5, bot - h * 0.025, w, bot + (h - bot) * 0.55);
    g.lineTo(w, h);
    g.closePath();
    const dash = g.createLinearGradient(0, bot, 0, h);
    dash.addColorStop(0, '#0b0f17');
    dash.addColorStop(1, '#020305');
    g.fillStyle = dash;
    g.fill();
    g.strokeStyle = 'rgba(120,160,210,0.12)';
    g.stroke();

    this.leds = [];
    const ledY = bot + (h - bot) * 0.5;
    for (let i = 0; i < 6; i++) {
      const side = i < 3 ? -1 : 1;
      const k = i % 3;
      this.leds.push({ x: w * 0.5 + side * (w * 0.3 + k * 16), y: ledY + k * 3 + 6, hue: k });
    }
    this.frame = f;
  }

  /**
   * st: { x, y, level (output RMS), lfo (-1..1, phase of the audio LFO), notes: [{v, pan}] }
   */
  render(dt, st) {
    const { g, w, h, dpr } = this;
    const p = deriveParams(st.x, st.y);
    this.time += dt;
    for (const n of st.notes) this.flash = Math.min(1.2, this.flash + 0.35 + n.v * 0.5);
    this.flash *= Math.exp(-dt * 5);

    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#010208';
    g.fillRect(0, 0, w, h);

    // Vanishing point leans toward the puck; Y pushes it subtly forward/up.
    const cx = w * 0.5 + (st.x - 0.5) * w * 0.1;
    const cy = h * 0.46 - (st.y - 0.5) * h * 0.03;
    const f = Math.max(w, h) * 0.42;

    // Nebula glow tracks reverb send (Y): more space in the sound = more haze in the sky.
    g.globalCompositeOperation = 'lighter';
    const neb = ((0.2 + 0.6 * p.reverb) * (0.85 + 0.15 * st.lfo * st.y) + st.level * 0.5) * 0.75;
    const nsz = Math.max(w, h) * 1.35;
    const nx = w * 0.5 - nsz / 2 - (st.x - 0.5) * w * 0.06;
    const ny = h * 0.42 - nsz / 2 + Math.sin(this.time * 0.05) * 10;
    g.globalAlpha = Math.min(1, neb * (1 - st.x) * 0.95);
    g.drawImage(this.nebulaWarm, nx, ny, nsz, nsz);
    g.globalAlpha = Math.min(1, neb * st.x * 0.95);
    g.drawImage(this.nebulaCool, nx + w * 0.04, ny - h * 0.03, nsz, nsz);
    g.globalAlpha = 1;

    // Star motion: Y = warp (forward speed + streak length), X = yaw/roll drift.
    const speed = 0.05 + 1.7 * Math.pow(st.y, 1.7);
    const tail = speed * (0.035 + 0.11 * st.y);
    const yaw = (st.x - 0.5) * 0.32 * dt;
    const roll = (st.x - 0.5) * 0.07 * dt;
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    const dz = speed * dt;
    const limX = (w / f) * 0.75 + 0.2;
    const limY = (h / f) * 0.75 + 0.2;

    const paths = [];
    for (let i = 0; i < TINTS * BUCKETS; i++) paths.push(new Path2D());

    const X = this.x;
    const Y = this.y;
    const Z = this.z;
    for (let i = 0; i < STAR_COUNT; i++) {
      let z = Z[i] - dz;
      if (z <= 0.03) {
        this._spawn(i, 0.85 + Math.random() * 0.15);
        continue;
      }
      let x = X[i] + yaw * z;
      let y = Y[i];
      const rx = x * cr - y * sr;
      y = x * sr + y * cr;
      x = rx;
      if (x / z > limX) x -= 2 * limX * z;
      else if (x / z < -limX) x += 2 * limX * z;
      if (Math.abs(y / z) > limY * 1.4) {
        this._spawn(i, 0.85 + Math.random() * 0.15);
        continue;
      }
      X[i] = x;
      Y[i] = y;
      Z[i] = z;
      const hx = cx + (x / z) * f;
      const hy = cy + (y / z) * f;
      const tz = z + tail;
      let tx = cx + (x / tz) * f;
      let ty = cy + (y / tz) * f;
      const ddx = hx - tx;
      const ddy = hy - ty;
      if (ddx * ddx + ddy * ddy < 0.36) {
        tx = hx - 0.6;
        ty = hy;
      }
      const b = Math.min(BUCKETS - 1, Math.floor((1 - z) * BUCKETS));
      const path = paths[this.tint[i] * BUCKETS + b];
      path.moveTo(tx, ty);
      path.lineTo(hx, hy);
    }

    const base = starColor(st.x);
    const tints = [base, [lerp(base[0], 255, 0.4), lerp(base[1], 200, 0.4), lerp(base[2], 160, 0.4)], [lerp(base[0], 170, 0.4), lerp(base[1], 210, 0.4), 255]];
    // Brightness = filter openness (X) + output loudness + arp-note flashes, with LFO twinkle scaled by Y.
    const bright = Math.min(1.6, 0.38 + 0.42 * st.x + st.level * 1.8 + this.flash * 0.45 + st.lfo * 0.12 * st.y);
    g.lineCap = 'round';
    for (let t = 0; t < TINTS; t++) {
      const [r, gg, bb] = tints[t];
      for (let b = 0; b < BUCKETS; b++) {
        const k = (b + 1) / BUCKETS;
        const a = Math.min(1, (0.22 + 0.78 * k * k) * bright);
        g.strokeStyle = `rgba(${r | 0},${gg | 0},${bb | 0},${a.toFixed(3)})`;
        g.lineWidth = 0.6 + k * k * (1.8 + st.y * 0.8);
        g.stroke(paths[t * BUCKETS + b]);
      }
    }

    // Warp bloom at the vanishing point.
    const warp = st.y * st.y * 0.22 + this.flash * 0.04;
    if (warp > 0.01) {
      const rad = Math.min(w, h) * (0.2 + 0.25 * st.y);
      const grd = g.createRadialGradient(cx, cy, 0, cx, cy, rad);
      grd.addColorStop(0, `rgba(${base[0] | 0},${base[1] | 0},${base[2] | 0},${warp.toFixed(3)})`);
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd;
      g.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }

    // Distant planet: slow parallax opposite the yaw.
    g.globalCompositeOperation = 'source-over';
    const pl = this.planet;
    const ps = pl.width / dpr;
    g.drawImage(pl, w * 0.8 - ps / 2 - (st.x - 0.5) * 26, h * 0.66 - ps / 2 + (st.y - 0.5) * 8, ps, ps);

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.frame, 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    const ledCols = [[255, 160, 90], [120, 200, 255], [160, 255, 200]];
    for (const led of this.leds) {
      const [r, gg, bb] = ledCols[led.hue];
      const a = 0.25 + Math.min(0.75, this.flash * 0.6 + st.level * 2 * (led.hue === 1 ? 1 : 0.4));
      g.fillStyle = `rgba(${r},${gg},${bb},${a.toFixed(3)})`;
      g.beginPath();
      g.arc(led.x, led.y, 1.6, 0, Math.PI * 2);
      g.fill();
    }
  }
}
