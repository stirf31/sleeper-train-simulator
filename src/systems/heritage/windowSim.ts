import type { QualityTier } from '../../types/world';
import { W } from './layout';
import { WindowSimGpu } from './windowSimGpu';

/**
 * Outer-pane water + snow simulation (CPU physics, GPU drawing in windowSimGpu.ts). Units: millimetres on the pane,
 * x = window u (towards the rear, +z), y up (= uv.y). Sizes are real: flakes 1.5–4 mm across, condensation beads
 * 0.15–1.4 mm radius, sliding drops 2–5 mm radius.
 *  - BEAD   stationary condensation / melt-water beads (≈ 85–90 % of all drops; power-law radii, median ≈ 0.4 mm),
 *           slowly growing, joined by fresh melt water, evaporating
 *  - SNOW   a flake stuck to the glass → MELT (matte cluster shrinks into a clear bead) → BEAD
 *  - SLIDE  ≤ 25 heavy drops: gravity + speed-coupled wind with boundary-layer turbulence, stick-slip pinning
 *           (lower on wet tracks), coalescence with beads in the path (volume adds, the drop surges), irregular
 *           micro-bead residue in the wake, wet/clear trail stamps for the glass haze
 *  - FADE   evaporating
 * Zero allocation per tick; ticks at 30 Hz.
 */
export const PANE_W = (W.zMax - W.zMin) * 1000, PANE_H = (W.yMax - W.yMin) * 1000;
const ST_FREE = 0, ST_SNOW = 1, ST_MELT = 2, ST_BEAD = 3, ST_SLIDE = 4, ST_FADE = 5;
const MAX_SLIDERS = 25;
const GRAV = 140;           // effective mm/s² on the glass (after viscous drag, before pinning)
const PIN = 560;            // pinning: accel threshold = PIN·adh / r²  (r in mm): r=2 mm ≈ gravity, r=1 mm ≈ 4 g
const WG = 48, HG = 28;     // coarse wetness grid: sliders prefer previous tracks

/** 1D smooth value noise (deterministic, allocation-free). */
function vn(x: number, seed: number) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  const h = (n: number) => { const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return s - Math.floor(s); };
  return h(i) + (h(i + 1) - h(i)) * u;
}
function vn2(x: number, y: number, seed: number) {
  const a = vn(x + Math.floor(y) * 57.3, seed), b = vn(x + Math.floor(y + 1) * 57.3, seed);
  const f = y - Math.floor(y), u = f * f * (3 - 2 * f);
  return a + (b - a) * u;
}

export class WindowSnowSim {
  readonly gpu: WindowSimGpu;
  private n: number; private beadTarget: number;
  private st: Uint8Array; private x: Float32Array; private y: Float32Array; private vx: Float32Array; private vy: Float32Array;
  private r: Float32Array; private fr: Float32Array; private t: Float32Array; private dwell: Float32Array; private meltT: Float32Array;
  private life: Float32Array; private seed: Float32Array; private adh: Float32Array; private tanC: Float32Array;
  private dist: Float32Array; private nextDep: Float32Array; private still: Float32Array; private moving: Uint8Array;
  private wet = new Float32Array(WG * HG);
  private spawnAcc = 0; private runAcc = 0; private acc = 0; private time = 0; private rnd = 0x9e3779b9;
  private sliders = 0; private beads = 0; private flakeRate: number;
  /** last tick's state (debug / tests) */
  readonly stats = { beads: 0, sliders: 0, snow: 0, merges: 0, deposits: 0 };

  constructor(tier: QualityTier) {
    this.n = tier === 'low' ? 1000 : tier === 'medium' ? 1800 : 2600;
    this.beadTarget = tier === 'low' ? 750 : tier === 'medium' ? 1400 : 2000;
    this.flakeRate = tier === 'low' ? 0.6 : tier === 'medium' ? 0.8 : 1;
    const n = this.n, F = () => new Float32Array(n);
    this.st = new Uint8Array(n); this.moving = new Uint8Array(n);
    this.x = F(); this.y = F(); this.vx = F(); this.vy = F(); this.r = F(); this.fr = F(); this.t = F();
    this.dwell = F(); this.meltT = F(); this.life = F(); this.seed = F(); this.adh = F(); this.tanC = F();
    this.dist = F(); this.nextDep = F(); this.still = F();
    this.gpu = new WindowSimGpu(tier, n);
    // the pane already carries condensation, a few flakes and a couple of runs when the journey starts
    for (let k = 0; k < this.beadTarget * 0.85; k++) { const i = this.spawnBead(); if (i >= 0) this.t[i] = this.R() * this.life[i] * 0.8; }
    for (let k = 0; k < 18; k++) { const i = this.spawnFlake(); if (i >= 0) this.t[i] = this.R() * this.dwell[i]; }
  }

  private R() { this.rnd ^= this.rnd << 13; this.rnd ^= this.rnd >>> 17; this.rnd ^= this.rnd << 5; return (this.rnd >>> 0) / 4294967296; }
  private slot() { for (let i = 0; i < this.n; i++) if (this.st[i] === ST_FREE) return i; return -1; }
  private init(i: number, x: number, y: number) {
    this.x[i] = x; this.y[i] = y; this.vx[i] = this.vy[i] = 0; this.t[i] = 0; this.fr[i] = 0; this.r[i] = 0;
    this.seed[i] = this.R() * 100; this.adh[i] = 0.6 + 0.8 * this.R(); this.tanC[i] = 1.0 + 0.35 * this.R();   // contact 45–54°
    this.dist[i] = 0; this.nextDep[i] = 2.5 + 6.5 * this.R(); this.still[i] = 0; this.moving[i] = 0;
    this.life[i] = 35 + 70 * this.R();
  }

  /** Condensation bead: power-law radius, cold (edge) bias. */
  private spawnBead() {
    const i = this.slot(); if (i < 0) return -1;
    let x = 0, y = 0;
    for (let k = 0; k < 4; k++) {
      x = PANE_W * this.R(); y = PANE_H * this.R();
      const e = Math.min(x, PANE_W - x, y * 0.6, PANE_H - y) / 260;   // 0 at the frame → 1 inside
      if (this.R() < 0.65 + 0.35 * (1 - Math.min(1, e))) break;
    }
    this.init(i, x, y);
    this.r[i] = 0.15 + 1.25 * Math.pow(this.R(), 2.2);                  // median ≈ 0.4 mm, ~⅓ above 0.6 mm, max 1.4
    this.st[i] = ST_BEAD;
    return i;
  }

  private spawnFlake() {
    const i = this.slot(); if (i < 0) return -1;
    this.init(i, PANE_W * (0.03 + 0.94 * this.R()), PANE_H * (0.1 + 0.88 * Math.pow(this.R(), 0.8)));
    const clump = this.R() < 0.07;
    this.fr[i] = clump ? 1.6 + 0.6 * this.R() : 0.75 + 1.25 * Math.pow(this.R(), 1.5);   // radius mm (1.5–4.4 mm across)
    this.dwell[i] = 1.2 + 4.5 * this.R(); this.meltT[i] = 1.8 + 3.2 * this.R();
    this.st[i] = ST_SNOW;
    return i;
  }

  /** Melt water gathering into heavy drops (off the upper seal, or where flakes pile up and melt together):
   *  keeps a handful of drops on the move. */
  private spawnRunner() {
    const i = this.slot(); if (i < 0) return -1;
    const seal = this.R() < 0.35;
    this.init(i, PANE_W * (0.04 + 0.92 * this.R()), PANE_H * (seal ? 0.86 + 0.12 * this.R() : 0.3 + 0.6 * this.R()));
    this.r[i] = 2.1 + 1.4 * this.R();
    this.adh[i] *= 0.7;
    this.st[i] = ST_SLIDE; this.sliders++;
    return i;
  }

  private wetAt(x: number, y: number) {
    const gx = Math.min(WG - 1, Math.max(0, (x / PANE_W * WG) | 0)), gy = Math.min(HG - 1, Math.max(0, (y / PANE_H * HG) | 0));
    return gy * WG + gx;
  }

  /** @param dt seconds; @param speed train speed (m/s, signed: + = forward); @param enclosure 0 open air … 1 tunnel */
  /** `dry` 0..1 (the desert): no flakes, no new condensation, runners stop, beads evaporate within seconds. */
  update(dt: number, speed: number, enclosure: number, snowfall = 0.6, dry = 0) {
    this.acc += Math.min(dt, 0.1);
    if (this.acc < 1 / 30) return;
    const h = this.acc; this.acc = 0;
    this.time += h;
    const T = this.time, R = () => this.R();
    const s = Math.min(1.6, Math.abs(speed) / 19), dir = speed >= 0 ? 1 : -1;
    const open = 1 - enclosure;
    // pane-wide gust envelope; boundary-layer turbulence is added per drop / position below
    const gust = 0.7 + 0.45 * vn(T * 0.33, 1) + 0.25 * vn(T * 1.4, 2);
    const windX = dir * 260 * s * s * gust;
    this.gpu.begin(h);

    // snowfall onto the glass (none in tunnels, more at speed), condensation upkeep, runners from the seal
    const sk = Math.min(1.7, Math.max(0.08, snowfall / 0.6));   // weather: a clear spell leaves the glass nearly bare
    this.spawnAcc += h * open * (12 + 30 * Math.min(1.2, s)) * this.flakeRate * sk * (1 - dry);
    while (this.spawnAcc > 1) { this.spawnAcc -= 1; this.spawnFlake(); }
    for (let k = 0; k < 6 && this.beads < this.beadTarget * (1 - dry) && R() < 0.7; k++) this.spawnBead();
    const want = Math.round((6 + 14 * Math.min(1, s)) * (0.4 + 0.6 * open) * (0.55 + 0.45 * Math.min(1.3, sk)) * (1 - dry));
    this.runAcc += h * 1.6;
    if (this.sliders < want && this.runAcc > 1) { this.runAcc = 0; this.spawnRunner(); }
    const wd = Math.exp(-h / 9);
    for (let k = 0; k < WG * HG; k++) this.wet[k] *= wd;

    let beads = 0, snow = 0;
    for (let i = 0; i < this.n; i++) {
      const st = this.st[i];
      if (st === ST_FREE) continue;
      this.t[i] += h;
      if (st === ST_SNOW) { snow++; if (this.t[i] > this.dwell[i]) { this.st[i] = ST_MELT; this.t[i] = 0; } }
      else if (st === ST_MELT) {
        snow++;
        if (this.t[i] >= this.meltT[i]) {
          this.r[i] = 0.72 * this.fr[i]; this.fr[i] = 0; this.st[i] = ST_BEAD; this.t[i] = 0; this.life[i] = 25 + 40 * R();
          this.absorbInto(i);
        }
      } else if (st === ST_BEAD) {
        beads++;
        this.r[i] = Math.min(1.35, this.r[i] + h * 0.0012 * open);     // slow condensation growth
        // a bead that has grown heavy enough (melt + merges) breaks away when wind + gravity beat its pinning
        if (this.r[i] > 0.85 && this.sliders < MAX_SLIDERS) {
          const fa = Math.hypot(windX, GRAV), pin = PIN * this.adh[i] / (this.r[i] * this.r[i]);
          if (fa > pin) { this.st[i] = ST_SLIDE; this.sliders++; beads--; }
        }
        // over budget (melt water + wake residue): the finest condensation evaporates first
        const crowded = this.beads > this.beadTarget * 1.1 && this.r[i] < 0.35 && R() < h * 0.6;
        const dried = dry > 0 && R() < h * 0.4 * dry;
        if (this.t[i] > this.life[i] || crowded || dried) { this.st[i] = ST_FADE; this.t[i] = 0; }
      } else if (st === ST_SLIDE) this.slide(i, h, T, s, windX);
      else if (st === ST_FADE) { this.r[i] *= Math.exp(-h * 1.6); if (this.t[i] > 2) this.st[i] = ST_FREE; }
    }
    this.beads = beads;
    this.stats.beads = beads; this.stats.sliders = this.sliders; this.stats.snow = snow;
    this.emit();
  }

  private slide(i: number, h: number, T: number, s: number, windX: number) {
    const r = this.r[i], sd = this.seed[i];
    // boundary-layer turbulence: per-drop wander, a spatial curl field that lifts / presses drops during gusts
    const wander = (vn(T * 0.9 + sd, 3) - 0.5) * 2;
    const curl = (vn2(this.x[i] * 0.004 + T * 0.6, this.y[i] * 0.006, 5) - 0.5) * 2;
    let fx = windX * (1 + 0.35 * wander);
    let fy = -GRAV + s * s * 150 * curl + Math.abs(windX) * 0.18 * wander;
    fx += -fy * 0.12 * curl;
    const f = Math.hypot(fx, fy);
    // stick-slip: kinetic pinning is lower, wet tracks are slick, dirt / micro-scratches stall drops
    const wk = this.wetAt(this.x[i], this.y[i]);
    const dirt = vn2(this.x[i] * 0.09, this.y[i] * 0.09, 7);
    const stutter = vn(T * 2.7 + sd * 1.7, 4);
    const pin = PIN * this.adh[i] / (r * r) * (this.moving[i] ? 0.55 : 1) * (1 - 0.5 * this.wet[wk])
      * (0.7 + 0.6 * stutter) * (0.8 + 0.5 * dirt);
    if (f > pin) {
      this.moving[i] = 1;
      const k = (f - pin) / f;
      this.vx[i] += fx * k * h; this.vy[i] += fy * k * h;
    } else this.moving[i] = 0;
    const damp = Math.exp(-h * (4 + 6 / r));
    this.vx[i] *= damp; this.vy[i] *= damp;
    const px = this.x[i], py = this.y[i];
    this.x[i] += this.vx[i] * h; this.y[i] += this.vy[i] * h;
    const step = Math.hypot(this.x[i] - px, this.y[i] - py);
    if (step > 1e-3) {
      this.wet[wk] = Math.min(1, this.wet[wk] + 0.25);
      this.gpu.stamp(px, py, this.x[i], this.y[i], r, sd);
      this.r[i] = Math.cbrt(Math.max(0, r * r * r - step * r * r * 0.0012));   // film left on the glass
      this.still[i] = 0;
      this.coalesce(i);
      this.residue(i, step);
    } else this.still[i] += h;
    const x = this.x[i], y = this.y[i];
    if (y < -this.r[i] * 2 || x < -8 || x > PANE_W + 8 || y > PANE_H + 8) { this.st[i] = ST_FREE; this.sliders--; }
    else if (this.r[i] < 0.75 || (this.still[i] > 2.5 && this.r[i] < 1.1)) {
      this.st[i] = ST_BEAD; this.t[i] = 0; this.life[i] = 20 + 30 * this.R(); this.sliders--;
    }
  }

  /** Absorb beads (and smaller sliders) in the path: volume adds, the drop surges forward. */
  private coalesce(i: number) {
    const xi = this.x[i], yi = this.y[i];
    for (let j = 0; j < this.n; j++) {
      if (j === i) continue;
      const sj = this.st[j];
      if (sj !== ST_BEAD && sj !== ST_SLIDE && sj !== ST_FADE) continue;
      const rr = (this.r[i] + this.r[j]) * 0.92;
      const dx = this.x[j] - xi, dy = this.y[j] - yi;
      if (Math.abs(dx) > rr || Math.abs(dy) > rr || dx * dx + dy * dy > rr * rr) continue;
      if (sj === ST_SLIDE && this.r[j] > this.r[i]) continue;   // the bigger one absorbs
      const ri = this.r[i], rj = this.r[j];
      this.r[i] = Math.cbrt(ri * ri * ri + rj * rj * rj);
      const w = (rj * rj * rj) / (ri * ri * ri + rj * rj * rj);
      this.x[i] += dx * w * 0.6; this.y[i] += dy * w * 0.6;          // centre of mass shifts towards the bead
      const boost = 1.12 + 0.5 * w, sp = Math.hypot(this.vx[i], this.vy[i]) + 1e-3;
      this.vx[i] = this.vx[i] * boost + this.vx[i] / sp * 10 * w;
      this.vy[i] = this.vy[i] * boost + this.vy[i] / sp * 10 * w - 6 * w;
      if (sj === ST_SLIDE) this.sliders--;
      this.st[j] = ST_FREE;
      this.stats.merges++;
    }
  }

  /** Fresh melt water touching a resting drop joins it: drops grow where snow keeps landing, then break away. */
  private absorbInto(i: number) {
    const xi = this.x[i], yi = this.y[i];
    let best = -1, bd = 1e9;
    for (let j = 0; j < this.n; j++) {
      if (j === i || this.st[j] !== ST_BEAD) continue;
      const dx = this.x[j] - xi, dy = this.y[j] - yi, rr = this.r[i] + this.r[j] + 0.4;
      if (Math.abs(dx) > rr || Math.abs(dy) > rr) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 < rr * rr && d2 < bd) { bd = d2; best = j; }
    }
    if (best < 0) return;
    const ri = this.r[i], rj = this.r[best];
    this.r[best] = Math.cbrt(ri * ri * ri + rj * rj * rj);
    this.life[best] = Math.max(this.life[best], this.t[best] + 25);
    this.st[i] = ST_FREE;
    this.stats.merges++;
  }

  /** Irregularly spaced stationary micro-beads left behind in the wake. */
  private residue(i: number, step: number) {
    this.dist[i] += step;
    if (this.dist[i] < this.nextDep[i]) return;
    this.dist[i] = 0; this.nextDep[i] = 3 + 12 * Math.pow(this.R(), 1.5);
    if (this.beads > this.beadTarget * 1.2) return;
    const r = this.r[i], j = this.slot();
    if (j < 0) return;
    this.beads++;
    const sp = Math.hypot(this.vx[i], this.vy[i]) + 1e-3;
    const bx = this.x[i] - this.vx[i] / sp * r * 1.1, by = this.y[i] - this.vy[i] / sp * r * 1.1;
    const side = (this.R() - 0.5) * r * 0.9;
    this.init(j, bx - this.vy[i] / sp * side, by + this.vx[i] / sp * side);
    const rb = Math.min(0.6, r * (0.07 + 0.11 * this.R()));
    this.r[j] = rb; this.life[j] = 8 + 18 * this.R(); this.st[j] = ST_BEAD;
    this.r[i] = Math.cbrt(Math.max(0.3, r * r * r - rb * rb * rb));
    this.stats.deposits++;
  }

  /** Live sliding drops (tests / QA framing): pane mm + radius. */
  slidersNow() {
    const out: { x: number; y: number; r: number }[] = [];
    for (let i = 0; i < this.n; i++) if (this.st[i] === ST_SLIDE) out.push({ x: this.x[i], y: this.y[i], r: this.r[i] });
    return out;
  }

  /** Hand every live particle to the GPU instance buffers. */
  private emit() {
    const g = this.gpu;
    for (let i = 0; i < this.n; i++) {
      const st = this.st[i];
      if (st === ST_FREE) continue;
      let water = 1, snow = 0, rw = this.r[i], fr = this.fr[i];
      if (st === ST_SNOW) { water = 0; snow = Math.min(1, this.t[i] * 5); }
      else if (st === ST_MELT) {
        const m = Math.min(1, this.t[i] / this.meltT[i]), e = m * m * (3 - 2 * m);
        snow = 1 - e; fr = this.fr[i] * (1 - 0.55 * e); water = e; rw = 0.72 * this.fr[i] * Math.cbrt(Math.max(e, 0.02));
      } else if (st === ST_FADE) water = Math.max(0, 1 - this.t[i] / 2);
      const vx = this.vx[i], vy = this.vy[i], sp = Math.hypot(vx, vy);
      const moving = st === ST_SLIDE && sp > 0.5;
      const ang = moving ? Math.atan2(vy, vx) : -Math.PI / 2;
      // sliding drops stretch into a tail behind the leading bulge; resting drops sag a touch downwards
      const stretch = moving ? 1 + Math.min(1.4, sp * 0.03) : st === ST_SLIDE ? 1.15 : 1.0 + Math.min(0.12, rw * 0.08);
      g.drop(this.x[i], this.y[i], rw, fr, water, snow, ang, stretch, this.seed[i], this.tanC[i] * (moving ? 0.85 : 1));
    }
  }
}
