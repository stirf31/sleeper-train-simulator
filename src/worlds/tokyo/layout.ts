import type * as THREE from 'three';
import type { WorldEvent } from '../../types/world';
import { h01, NEON } from './common';

/** Water geometry of an event in track space: lateral band [x0, x1] (x0 < x1) for u ∈ [start, end]. */
export interface WaterBand { x0: number; x1: number }

/** Canals: under the viaduct (piers stand in the water) or a channel to one side. Bays: open water on one side. */
export function waterOf(e: WorldEvent, out: WaterBand): boolean {
  if (e.kind === 'canal') {
    const r = h01(e.seed, 1, 77);
    if (r < 0.4) { const w = 13 + 6 * h01(e.seed, 2, 77); out.x0 = -w; out.x1 = w; }
    else {
      const side = r < 0.7 ? 1 : -1, w = 26 + 16 * h01(e.seed, 3, 77), inner = 7;
      out.x0 = side > 0 ? inner : -inner - w; out.x1 = side > 0 ? inner + w : -inner;
    }
    return true;
  }
  if (e.kind === 'bay') {
    const side = h01(e.seed, 4, 77) < 0.75 ? 1 : -1, shore = 38 + 30 * h01(e.seed, 5, 77);
    out.x0 = side > 0 ? shore : -6000; out.x1 = side > 0 ? 6000 : -shore;
    return true;
  }
  return false;
}

/** Fixed-capacity ring of practical-light candidates, filled alongside the near cells. */
export class LightRing {
  readonly x: Float64Array; readonly y: Float64Array; readonly u: Float64Array;
  readonly r: Float32Array; readonly k: Float32Array; readonly c: Int8Array;
  private n: Int32Array;
  private kOf: Float64Array;
  constructor(readonly cells: number, readonly per: number, readonly len: number) {
    const N = cells * per;
    this.x = new Float64Array(N); this.y = new Float64Array(N); this.u = new Float64Array(N);
    this.r = new Float32Array(N); this.k = new Float32Array(N); this.c = new Int8Array(N);
    this.n = new Int32Array(cells);
    this.kOf = new Float64Array(cells).fill(Number.NaN);
  }
  private ring(k: number) { return ((k % this.cells) + this.cells) % this.cells; }
  clear(k: number) { const c = this.ring(k); this.n[c] = 0; this.kOf[c] = k; }
  add(k: number, x: number, y: number, u: number, r: number, colorIdx: number, intensity: number) {
    const ci = this.ring(k);
    if (this.n[ci] >= this.per) return;
    const i = ci * this.per + this.n[ci]++;
    this.x[i] = x; this.y[i] = y; this.u[i] = u; this.r[i] = r; this.c[i] = colorIdx; this.k[i] = intensity;
  }
  /** Push the candidates within `range` metres of the train (z = d − u), nearest cells first (history-independent). */
  emit(d: number, range: number, add: (x: number, y: number, z: number, r: number, c: THREE.Color, k: number) => void, max: number) {
    let pushed = 0;
    const kd = Math.floor(d / this.len), span = Math.ceil(range / this.len);
    for (let o = 0; o <= 2 * span && pushed < max; o++) {
      const k = kd + (o % 2 ? (o + 1) / 2 : -o / 2);
      const ci = this.ring(k);
      if (this.kOf[ci] !== k) continue;
      for (let j = 0; j < this.n[ci] && pushed < max; j++) {
        const i = ci * this.per + j;
        const z = d - this.u[i];
        if (Math.abs(z) > range) continue;
        add(this.x[i], this.y[i], z, this.r[i], NEON[this.c[i]] ?? NEON[0], this.k[i]);
        pushed++;
      }
    }
  }
}
