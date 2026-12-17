import * as THREE from 'three';
import { U } from '../../core/uniforms';
import { R } from '../../systems/reflections';
import { NEON_UNIFORM_COUNT, type NeonFlicker, type NeonZone } from '../../types/tokyoLighting';
import { TokyoRegistry } from './registry';
import type { LightSink } from '../tokyo/sink';

/**
 * Neon light zones: A's zones (TokyoRegistry) merged with B's own sign / installation zones.
 *  - upload(): the 8 nearest → U.uNeonPos / U.uNeonCol (same layout & score as TokyoRegistry.uploadNearest, which
 *    cannot take extra zones) + R.uNeonExt (area extents for the street / facade area-light stain).
 *  - collect(): the ~32 nearest → the shared 12-pool selector (environment picks by camera distance).
 * Flicker gains mirror the shader's nb_flicker (same integer PCG hash), so the spill dips with the tube.
 * Allocation-free per frame.
 */
export type BZone = NeonZone & { tx: number; tz: number; seed: number };

const MODE: Record<NeonFlicker, number> = { steady: 0, hum60: 1, buzz: 2, pulse: 3 };

function pcg(v: number): number {
  const st = (Math.imul(v >>> 0, 747796405) + 2891336453) >>> 0;
  const w = Math.imul(((st >>> ((st >>> 28) + 4)) ^ st) >>> 0, 277803737) >>> 0;
  return ((w >>> 22) ^ w) >>> 0;
}
/** CPU twin of GLSL ns_hash(ivec2(x, y), seed). */
export function nsHash(x: number, y: number, seed: number): number {
  return pcg((x + pcg((y + pcg(seed)) >>> 0)) >>> 0) / 4294967295;
}
/** CPU twin of GLSL nb_flicker (along = 0, first letter). */
export function flickerGain(mode: number, ph: number, _seed: number, t: number): number {
  // The light a sign throws on snow / streets never strobes: only the slow components are mirrored here
  // (a short stutter of one letter is invisible in the spill, but a whole street flashing reads as a bug).
  if (mode === 1) return 1 + 0.02 * Math.sin(t * (0.35 + 0.25 * ph) + ph * 6.2832);
  if (mode === 3) return 0.8 + 0.2 * Math.sin(t * 0.9 + ph * 6.2832);
  return 1;
}

const POOL_MAX = 32;
const BOARD_N = 10, BOARD_R = 220;

export class NeonLights {
  /** B's own zones (pooled objects, `count` live). */
  readonly own: BZone[] = [];
  count = 0;
  private time = 0;
  private best: NeonZone[] = [];
  private keys = new Float32Array(POOL_MAX);
  private cols = Array.from({ length: POOL_MAX }, () => new THREE.Color());

  constructor(cap: number) {
    for (let i = 0; i < cap; i++) {
      this.own.push({ x: 0, y: 0, u: 0, r: 0, g: 0, b: 0, radius: 1, intensity: 0, flickerPhase: 0, flicker: 'steady', halfW: 0, halfH: 0, tx: 1, tz: 0, seed: 0 });
    }
  }

  next(): BZone | undefined { return this.count < this.own.length ? this.own[this.count++] : undefined; }

  gain = (z: NeonZone): number => {
    const seed = (z as BZone).seed ?? ((z.flickerPhase * 65536) | 0);
    return flickerGain(MODE[z.flicker] ?? 0, z.flickerPhase, seed, this.time);
  };

  private sd = 0; private sx = 0; private sy = 0; private sz = 0; private sn = 0;
  private consider(z: NeonZone) {
    const best = this.best, keys = this.keys, n = this.sn;
    const dz = this.sd - z.u - this.sz, dx = z.x - this.sx, dy = z.y - this.sy;
    const s = (dx * dx + dy * dy + dz * dz) / (z.radius * z.radius * Math.max(0.2, z.intensity));
    if (best.length < n) { keys[best.length] = s; best.push(z); return; }
    let wi = 0;
    for (let i = 1; i < n; i++) if (keys[i] > keys[wi]) wi = i;
    if (s < keys[wi]) { best[wi] = z; keys[wi] = s; }
  }

  /** Select the n best zones around (px, py, pz) (train-local) into this.best; returns how many. */
  private select(d: number, px: number, py: number, pz: number, n: number): number {
    this.best.length = 0;
    this.sd = d; this.sx = px; this.sy = py; this.sz = pz; this.sn = n;
    for (const c of TokyoRegistry.chunks()) {
      if (c.uEnd < d - 400 || c.uStart > d + 900) continue;
      for (const z of c.zones) this.consider(z);
    }
    for (let i = 0; i < this.count; i++) {
      const z = this.own[i];
      if (z.u < d - 400 || z.u > d + 900) continue;
      this.consider(z);
    }
    return this.best.length;
  }

  upload(d: number, px: number, py: number, pz: number, time: number) {
    this.time = time;
    const m = this.select(d, px, py, pz, NEON_UNIFORM_COUNT);
    const pos = U.uNeonPos.value, col = U.uNeonCol.value, ext = R.uNeonExt.value;
    for (let i = 0; i < NEON_UNIFORM_COUNT; i++) {
      if (i >= m) { pos[i].set(0, -1e4, 0, 0.001); col[i].setRGB(0, 0, 0); ext[i].set(1, 0, 0, 0); continue; }
      const z = this.best[i];
      pos[i].set(z.x, z.y, d - z.u, z.radius);
      const k = z.intensity * this.gain(z);
      col[i].setRGB(z.r * k, z.g * k, z.b * k);
      const b = z as BZone;
      let tx = b.tx, tz = b.tz;
      if (tx === undefined) { tx = z.nz !== undefined ? z.nz : 1; tz = z.nx !== undefined ? -z.nx : 0; }
      ext[i].set(tx, tz, z.halfW ?? 0, z.halfH ?? 0);
    }
  }

  /**
   * Billboards and screens (zones with an area and a facing, published by megaAds) nearest the camera →
   * U.uBoardPos/Col/Ext for facades. Each is faded by its distance against the next-nearest one that missed the
   * list (and 220 m), so a light leaving or joining the list is already dark: nothing pops.
   */
  private bKeys = new Float32Array(BOARD_N + 1);
  private bBest: NeonZone[] = [];
  uploadBoards(d: number, cx: number, cy: number, cz: number) {
    const best = this.bBest, keys = this.bKeys;
    best.length = 0;
    for (const c of TokyoRegistry.chunks()) {
      if (c.id !== 'mega-ads') continue;
      for (const z of c.zones) {
        if (!z.halfW || z.nx === undefined || z.nz === undefined) continue;
        const dx = z.x - cx, dy = z.y - cy, dz = d - z.u - cz;
        const s = dx * dx + dy * dy + dz * dz;
        if (s > BOARD_R * BOARD_R) continue;
        // keep the BOARD_N + 1 nearest, sorted ascending (bounded insertion; n is tiny)
        let i: number;
        if (best.length <= BOARD_N) { i = best.length; best.push(z); }
        else if (s < keys[BOARD_N]) i = BOARD_N;
        else continue;
        while (i > 0 && keys[i - 1] > s) { keys[i] = keys[i - 1]; best[i] = best[i - 1]; i--; }
        keys[i] = s; best[i] = z;
      }
    }
    const cut = Math.sqrt(best.length > BOARD_N ? keys[BOARD_N] : BOARD_R * BOARD_R);
    const P = U.uBoardPos.value, C = U.uBoardCol.value, E = U.uBoardExt.value;
    for (let i = 0; i < BOARD_N; i++) {
      const z = best[i];
      if (!z || i >= best.length) { P[i].set(0, -1e4, 0, 0.001); C[i].setRGB(0, 0, 0); continue; }
      const dist = Math.sqrt(keys[i]);
      const t = Math.min(1, Math.max(0, (dist - 0.6 * cut) / (0.4 * cut)));
      const k = z.intensity * this.gain(z) * (1 - t * t * (3 - 2 * t));
      const nzL = -(z.nz as number);                         // zones store nz along +u; train-local z = d − u
      P[i].set(z.x, z.y, d - z.u, Math.max(60, z.radius * 4));
      C[i].setRGB(z.r * k, z.g * k, z.b * k);
      E[i].set(z.nx as number, nzL, z.halfW as number, z.halfH ?? 0);
    }
  }

  /** The 16 street-level neon emitters (signs, standing boxes, installations) nearest the camera → R.uNbGround. */
  private gKeys = new Float32Array(16);
  private gBest: NeonZone[] = [];
  private considerGround(z: NeonZone) {
    if (z.y > -6) return;
    const dz = this.sd - z.u - this.sz, dx = z.x - this.sx;
    const s = (dx * dx + dz * dz) / (z.radius * z.radius * Math.max(0.2, z.intensity));
    const best = this.gBest, keys = this.gKeys;
    if (best.length < 16) { keys[best.length] = s; best.push(z); return; }
    let wi = 0;
    for (let i = 1; i < 16; i++) if (keys[i] > keys[wi]) wi = i;
    if (s < keys[wi]) { best[wi] = z; keys[wi] = s; }
  }
  uploadGround(d: number, px: number, pz: number) {
    this.gBest.length = 0;
    this.sd = d; this.sx = px; this.sz = pz;
    // only B's own neon: A's shop-window / lamp zones already light the street through the pools
    for (let i = 0; i < this.count; i++) this.considerGround(this.own[i]);
    const P = R.uNbGround.value, C = R.uNbGroundCol.value;
    for (let i = 0; i < 16; i++) {
      const z = this.gBest[i];
      if (!z) { P[i].set(0, -1e4, 0, 0.001); C[i].setRGB(0, 0, 0); continue; }
      P[i].set(z.x, z.y, d - z.u, z.radius * 1.6);
      const k = z.intensity * this.gain(z);
      C[i].setRGB(z.r * k, z.g * k, z.b * k);
    }
  }

  collect(d: number, px: number, py: number, pz: number, add: LightSink, max = 28) {
    const m = this.select(d, px, py, pz, Math.min(max, POOL_MAX));
    for (let i = 0; i < m; i++) {
      const z = this.best[i];
      const c = this.cols[i].setRGB(z.r, z.g, z.b);
      // tight, saturated pools: each sign stains its own patch of snow instead of a lavender average
      add(z.x, z.y, d - z.u, z.radius * 0.85, c, z.intensity * this.gain(z) * 1.25);
    }
  }
}
