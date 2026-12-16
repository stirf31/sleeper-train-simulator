import * as THREE from 'three';
import { isTokyoKind, type QualityTier, type WorldEvent, type WorldEventKind } from '../../types/world';

/** Street level (rail head is y = 0); canal / bay water sits a little lower. */
export const STREET_Y = -14;
export const WATER_Y = -15.6;
/** Pattern period for street markings (a multiple of every street-grid cell). */
export const DMOD = 4000;
/** Near-cell length = one city block along the line (incl. a 14 m cross street at the cell start). */
export const BLOCK = 80;
export const CROSS = 14;
/** Half-width of the portal arcology foundation. */
export const FOUND_X = 45;

/** fog reaches 100 % at 0.85 × chunk radius (mirrors environment.CHUNK_RADIUS; kept local so this module stays standalone). */
export const FOG_FULL: Record<QualityTier, number> = { high: 3400 * 0.85, medium: 2600 * 0.85, low: 1900 * 0.85 };

/** Tokyo-local uniforms, shared by reference by every Tokyo material. Written once per frame by Tokyo4500World. */
export const TK = {
  /** (zNear, zFar): train-local z bounds of the contiguous Tokyo span around the train. Continuous meshes
   *  (street, viaduct, water, clouds) discard outside zFar < z < zNear. */
  uTkClip: { value: new THREE.Vector2(-1e9, 1e9) },
  /** Same, extended over the portal foundations (street level continues around them for |x| > FOUND_X). */
  uTkClipE: { value: new THREE.Vector2(-1e9, 1e9) },
  /** trackDistance mod DMOD (street markings / pattern phase). */
  uTkDMod: { value: 0 },
  /** trackDistance mod 2^20 (noise phase; float32 error < 6 cm). */
  uTkD: { value: 0 },
  /** Water zones in train-local space: (zNear, zFar, xMin, xMax); zNear < zFar = unused. */
  uTkWater: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0)) },
  /** Portal foundations in local z: (zFront, zBack) pairs for up to 2 portals (street is hidden under them). */
  uTkFound: { value: new THREE.Vector4(1e9, 1e9, 1e9, 1e9) },
  /** Anchored track coordinates: metres since the floating-origin anchor, and the anchor (multiple of 1024 m). */
  uTkLocalD: { value: 0 },
  uTkAnchor: { value: 0 },
  /** Building frontage per event in train-local space: (zNear, zFar, frontage |x| left, frontage |x| right); 0 = none. */
  uTkFront: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0)) },
};

/** Read-only view on the shared schedule (a sliding window, mutated in place by the director). */
export class Sched {
  ev: readonly WorldEvent[] = [];
  private sN = -1; private sA = 0; private sB = 0; private sS = 0; private sK = '';

  /** Point at the (mutable) schedule window; returns true when it was edited since the last call. */
  set(ev: readonly WorldEvent[]): boolean {
    this.ev = ev;
    const n = ev.length;
    const a = n ? ev[0].start : 0, l = n ? ev[n - 1] : undefined;
    const b = l ? l.start : 0, sd = l ? l.seed : 0, k = l ? l.kind : '';
    if (n === this.sN && a === this.sA && b === this.sB && sd === this.sS && k === this.sK) return false;
    this.sN = n; this.sA = a; this.sB = b; this.sS = sd; this.sK = k;
    return true;
  }

  index(u: number): number {
    const sch = this.ev;
    if (!sch.length || u < sch[0].start) return -1;
    let lo = 0, hi = sch.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (sch[mid].start <= u) lo = mid; else hi = mid - 1;
    }
    return u < sch[lo].end ? lo : -1;
  }

  at(u: number): WorldEvent | undefined {
    const i = this.index(u);
    return i < 0 ? undefined : this.ev[i];
  }

  kind(u: number): WorldEventKind | undefined { return this.at(u)?.kind; }

  tokyo(u: number): boolean {
    const k = this.kind(u);
    return k !== undefined && isTokyoKind(k);
  }

  /** Set by city(): true when u lies over a portal foundation (the city only continues beyond |x| > FOUND_X). */
  ext = false;
  /** The Tokyo event that governs u — including the stretch of a portal covered by its arcology foundation
   *  (0.45 × len on the Tokyo side), where the city carries on around the foundation. */
  city(u: number): WorldEvent | undefined {
    this.ext = false;
    const i = this.index(u);
    if (i < 0) return undefined;
    const e = this.ev[i];
    if (isTokyoKind(e.kind)) return e;
    if (e.kind !== 'portal') return undefined;
    const reach = 0.45 * (e.end - e.start);
    if (i + 1 < this.ev.length && isTokyoKind(this.ev[i + 1].kind) && u > e.end - reach) { this.ext = true; return this.ev[i + 1]; }
    if (i > 0 && isTokyoKind(this.ev[i - 1].kind) && u < e.start + reach) { this.ext = true; return this.ev[i - 1]; }
    return undefined;
  }

  /** May a city lot whose inner edge is at lateral |x| = ax stand at u? */
  lotOk(u: number, ax: number): boolean {
    return this.city(u) !== undefined && (!this.ext || ax > FOUND_X + 4);
  }

  /** Track bounds [start, end] of the contiguous Tokyo span that contains (or adjoins the portal at) u.
   *  Returns false if there is none. */
  span(u: number, out: { a: number; b: number; ea: number; eb: number }): boolean {
    const sch = this.ev;
    let i = this.index(u);
    if (i < 0) return false;
    if (sch[i].kind === 'portal') {
      if (i + 1 < sch.length && isTokyoKind(sch[i + 1].kind)) i = i + 1;
      else if (i > 0 && isTokyoKind(sch[i - 1].kind)) i = i - 1;
      else return false;
    } else if (!isTokyoKind(sch[i].kind)) return false;
    let a = i, b = i;
    while (a > 0 && isTokyoKind(sch[a - 1].kind)) a--;
    while (b + 1 < sch.length && isTokyoKind(sch[b + 1].kind)) b++;
    out.a = sch[a].start;
    out.b = b + 1 < sch.length ? sch[b].end : 1e12; // the tail may still grow
    // the city wraps around portal foundations: extend over the foundation (lateral clip is the caller's job)
    out.ea = a > 0 && sch[a - 1].kind === 'portal' ? out.a - 0.45 * (sch[a - 1].end - sch[a - 1].start) : out.a;
    out.eb = b + 1 < sch.length && sch[b + 1].kind === 'portal' ? out.b + 0.45 * (sch[b + 1].end - sch[b + 1].start) : out.b;
    return true;
  }
}

/** Integer hash → [0,1) (deterministic per (a, b, seed)). */
export function h01(a: number, b: number, seed: number): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Neon palette (linear, unit intensity): pink, cyan, amber, violet, white-blue, red, green-cyan. */
export const NEON = [
  new THREE.Color(1.0, 0.12, 0.45),
  new THREE.Color(0.1, 0.85, 1.0),
  new THREE.Color(1.0, 0.55, 0.12),
  new THREE.Color(0.62, 0.25, 1.0),
  new THREE.Color(0.75, 0.85, 1.0),
  new THREE.Color(1.0, 0.1, 0.08),
  new THREE.Color(0.15, 1.0, 0.65),
  /** 7: sodium / tungsten (lights only) */
  new THREE.Color(1.0, 0.6, 0.3),
];
export const PALETTE_GLSL = /* glsl */ `
vec3 tk_neon(int i) {
  i = i - 7 * (i / 7);
  if (i == 0) return vec3(1.0, 0.12, 0.45);
  if (i == 1) return vec3(0.1, 0.85, 1.0);
  if (i == 2) return vec3(1.0, 0.55, 0.12);
  if (i == 3) return vec3(0.62, 0.25, 1.0);
  if (i == 4) return vec3(0.75, 0.85, 1.0);
  if (i == 5) return vec3(1.0, 0.1, 0.08);
  return vec3(0.15, 1.0, 0.65);
}
`;
/** @deprecated alias kept for older imports (Tokyo palette, not the shared neon-zone NEON_GLSL). */
export const NEON_GLSL = PALETTE_GLSL;

/** Per-tier counts. */
export interface TierCfg {
  nearAhead: number; nearBehind: number; boxesPerBlock: number; signsPerBlock: number; steamPerBlock: number;
  midAhead: number; midBoxes: number; midLattice: number; midBeams: number; pods: number;
  farCells: number; streetRows: number; viaductAhead: number; clouds: boolean;
}
export const TIER: Record<QualityTier, TierCfg> = {
  high: { nearAhead: 1500, nearBehind: 200, boxesPerBlock: 30, signsPerBlock: 22, steamPerBlock: 3, midAhead: 3000, midBoxes: 26, midLattice: 2, midBeams: 2, pods: 64, farCells: 3, streetRows: 120, viaductAhead: 1400, clouds: true },
  medium: { nearAhead: 1100, nearBehind: 160, boxesPerBlock: 24, signsPerBlock: 16, steamPerBlock: 2, midAhead: 2300, midBoxes: 20, midLattice: 2, midBeams: 2, pods: 40, farCells: 3, streetRows: 90, viaductAhead: 1000, clouds: true },
  low: { nearAhead: 800, nearBehind: 120, boxesPerBlock: 18, signsPerBlock: 10, steamPerBlock: 1, midAhead: 1600, midBoxes: 14, midLattice: 1, midBeams: 1, pods: 24, farCells: 2, streetRows: 64, viaductAhead: 760, clouds: false },
};
