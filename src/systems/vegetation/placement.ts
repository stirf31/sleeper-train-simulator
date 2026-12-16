import { fbm, terrainHeight } from '../../core/terrain';
import { hash2, smoothstep } from '../../core/random';
import { rng } from './kit';

/**
 * Ecological placement (pure, deterministic in world coordinates (u along the line, x lateral)):
 *  1. Candidates: toroidal Poisson-disk (Bridson) patterns, 4 per band, chosen per 48 m tile by hash → blue noise, no grid.
 *  2. Density: stand noise (forest patches with soft edges) × the route context (tunnel hills are wooded, open fields,
 *     stations and chalets are cleared, Tokyo is empty) × slope (no trees on cliffs) × ridge bonus.
 *  3. Species by habitat: spruce stands on ridges and in stand interiors; birch / larch groves in valleys; rime-frosted
 *     shrubs and spruce saplings on stand edges; a lone spruce or a spreading oak as a focal tree in open snow, with a
 *     clearing around it.
 *  4. Organic variation: scale by habitat (edges smaller, interiors taller), lean, yaw, tint.
 */
export type Species = 'spruce' | 'birch' | 'oak' | 'larch' | 'shrub' | 'grass';
export interface Plant {
  sp: Species; variant: number; lod: 0 | 1 | 2;
  x: number; u: number; s: number; rot: number; lean: number; leanDir: number; tint: number;
  slot: number;                                              // instance index (owned by the instance pool)
  key?: string;                                              // the pool it lives in
}
/** Route context at (u, x): forest capacity 0..1, open-field character 0..1, deciduous affinity 0..1. */
export interface Eco { forest: number; open: number; decid: number }
export type EcoFn = (u: number, x: number) => Eco;

export const TILE_M = 48;

/** Toroidal Bridson Poisson-disk sampling in a size×size tile, sorted by v (= u offset) for strip lookups. */
function poisson(size: number, r: number, seed: number): Float32Array {
  const R = rng(seed), cell = r / Math.SQRT2, n = Math.ceil(size / cell);
  const grid = new Int32Array(n * n).fill(-1);
  const pts: number[] = [], active: number[] = [];
  const wrap = (a: number) => ((a % size) + size) % size;
  const add = (x: number, y: number) => {
    const i = pts.length / 2; pts.push(x, y); active.push(i);
    grid[Math.floor(y / cell) % n * n + Math.floor(x / cell) % n] = i;
  };
  add(R() * size, R() * size);
  while (active.length) {
    const k = Math.floor(R() * active.length), i = active[k];
    let found = false;
    for (let t = 0; t < 24; t++) {
      const a = R() * Math.PI * 2, d = r * (1 + R());
      const x = wrap(pts[i * 2] + Math.cos(a) * d), y = wrap(pts[i * 2 + 1] + Math.sin(a) * d);
      const gx = Math.floor(x / cell), gy = Math.floor(y / cell);
      let ok = true;
      for (let dy = -2; dy <= 2 && ok; dy++) for (let dx = -2; dx <= 2; dx++) {
        const j = grid[((gy + dy + n) % n) * n + ((gx + dx + n) % n)];
        if (j < 0) continue;
        let ex = Math.abs(pts[j * 2] - x), ey = Math.abs(pts[j * 2 + 1] - y);
        ex = Math.min(ex, size - ex); ey = Math.min(ey, size - ey);
        if (ex * ex + ey * ey < r * r) { ok = false; break; }
      }
      if (ok) { add(x, y); found = true; break; }
    }
    if (!found) active.splice(k, 1);
  }
  const idx = Array.from({ length: pts.length / 2 }, (_, i) => i).sort((a, b) => pts[a * 2 + 1] - pts[b * 2 + 1]);
  const out = new Float32Array(pts.length);
  idx.forEach((j, o) => { out[o * 2] = pts[j * 2]; out[o * 2 + 1] = pts[j * 2 + 1]; });
  return out;
}

export interface Band { xMin: number; xMax: number; r0: number; lod: 0 | 1 | 2; patterns: Float32Array[] }
export function makeBand(xMin: number, xMax: number, r0: number, lod: 0 | 1 | 2, seed: number): Band {
  return { xMin, xMax, r0, lod, patterns: [0, 1, 2, 3].map((k) => poisson(TILE_M, r0, seed + k * 977)) };
}

/** Large forest stands with soft edges (0 open … 1 deep stand). */
export function standAt(u: number, x: number) {
  const side = x > 0 ? 0 : 37.1;
  const n = fbm(u * 0.0042 + side, x * 0.0065 + 5.3, 171, 3);
  return smoothstep(0.38, 0.66, n);
}
/** Terrain shape: +1 crest … −1 hollow, from the height against a 22 m ring average. */
function curvatureAt(u: number, x: number) {
  const h = terrainHeight(x, u), d = 22;
  const m = (terrainHeight(x + d, u) + terrainHeight(x - d, u) + terrainHeight(x, u + d) + terrainHeight(x, u - d)) * 0.25;
  const gx = terrainHeight(x + 2, u) - h, gz = terrainHeight(x, u + 2) - h;
  return { c: Math.max(-1, Math.min(1, (h - m) / 3.5)), slope: Math.hypot(gx, gz) / 2 };
}

/** A focal tree for each 160 m segment of each side, or none. Deterministic. */
export function focalAt(seg: number, side: number, eco: EcoFn): Plant | null {
  const h = hash2(seg, side, 913);
  if (h > 0.55) return null;
  const u = (seg + 0.2 + 0.6 * hash2(seg, side, 914)) * 160;
  const x = side * (30 + 85 * hash2(seg, side, 915));
  const e = eco(u, x);
  if (e.forest <= 0.01 || standAt(u, x) > 0.35 || curvatureAt(u, x).slope > 0.45) return null;
  const oak = hash2(seg, side, 916) < 0.5 + 0.3 * e.open;
  return {
    sp: oak ? 'oak' : 'spruce', variant: 0, lod: 0, x, u, slot: -1,
    s: oak ? 1.0 + 0.35 * hash2(seg, side, 917) : 1.25 + 0.3 * hash2(seg, side, 917),
    rot: hash2(seg, side, 918) * 6.283, lean: 0.03 * hash2(seg, side, 919), leanDir: hash2(seg, side, 920) * 6.283, tint: 1,
  };
}
export const FOCAL_SEG = 160, CLEARING = 24;

/**
 * Plants in the strip u ∈ [u0, u1) of one band (both sides), appended to `out`.
 * `minX(side)` keeps the line clear; `focals` are the focal trees near this strip (their clearings are honoured).
 */
export function plantStrip(band: Band, u0: number, u1: number, eco: EcoFn, minX: (side: number) => number, focals: Plant[], out: Plant[]) {
  const T = TILE_M;
  const tu0 = Math.floor(u0 / T), tu1 = Math.floor((u1 - 1e-6) / T);
  for (const side of [-1, 1]) {
    const xa = Math.max(band.xMin, minX(side)), xb = band.xMax;
    if (xa >= xb) continue;
    const tx0 = Math.floor(xa / T), tx1 = Math.floor(xb / T);
    for (let tu = tu0; tu <= tu1; tu++) for (let tx = tx0; tx <= tx1; tx++) {
      const pat = band.patterns[Math.floor(hash2(tu, tx * side, 31) * 4) % 4];
      const lo = Math.max(u0, tu * T) - tu * T, hi = Math.min(u1, (tu + 1) * T) - tu * T;
      for (let i = lowerBound(pat, lo); i < pat.length / 2 && pat[i * 2 + 1] < hi; i++) {
        const ax = tx * T + pat[i * 2], u = tu * T + pat[i * 2 + 1];
        if (ax < xa || ax >= xb) continue;
        const p = choose(band, side * ax, u, eco, focals, i + tx * 7919 + tu * 104729);
        if (p) out.push(p);
      }
    }
  }
}

function lowerBound(pat: Float32Array, v: number) {
  let lo = 0, hi = pat.length / 2;
  while (lo < hi) { const m = (lo + hi) >> 1; if (pat[m * 2 + 1] < v) lo = m + 1; else hi = m; }
  return lo;
}

function choose(band: Band, x: number, u: number, eco: EcoFn, focals: Plant[], id: number): Plant | null {
  for (const f of focals) {
    const dx = f.x - x, du = f.u - u;
    if (dx * dx + du * du < CLEARING * CLEARING) return null;           // the focal tree stands alone
  }
  const e = eco(u, x);
  if (e.forest <= 0.005) return null;
  const st = standAt(u, x);
  const { c, slope } = curvatureAt(u, x);
  const ridge = Math.max(0, c), valley = Math.max(0, -c);
  const slopeOk = 1 - smoothstep(0.55, 1.05, slope);
  const edge = Math.max(0, 1 - Math.abs(st - 0.3) / 0.22);              // the fringe of a stand
  const hz = (k: number) => hash2(id, Math.floor(u), 4000 + k);
  // occupancy: dense in stands (thicker on crests), a sparse sprinkle of groves elsewhere, a fringe of small growth
  const groves = smoothstep(0.55, 0.85, fbm(u * 0.021 + 3.3, x * 0.024, 181, 2)) * (0.25 + 0.75 * valley) * (1 - st);
  const dens = Math.min(1, e.forest * slopeOk * (st * (0.83 + 0.56 * ridge) + 0.55 * groves + 0.35 * edge + 0.03));   // stands ~10–15 % denser
  if (hz(0) > dens) return null;
  // species by habitat
  // mixed stands: spruce leads on crests and in stand interiors, birch and larch take the hollows, groves and
  // the stand fringes; birch also mixes thinly into the stands
  const wSpruce = (0.14 + 1.25 * st) * (1 + 1.6 * ridge) * (1 - 0.5 * e.decid) * (1 - 0.35 * valley);
  const far = band.lod === 2;
  const wBirch = (0.12 + 0.25 * st + groves * 2.0 + 0.6 * e.decid + 0.6 * edge) * (1 - 0.5 * ridge) * (far ? 0.8 : 1);
  // the rime-frosted larch is a rare accent, seen mostly far off in the fog
  const wLarch = (0.02 + 0.3 * valley + 0.1 * e.decid * groves + 0.05 * edge) * (far ? 1.7 : band.lod === 1 ? 0.7 : 0.3);
  const wShrub = far ? 0 : (edge * 1.8 + groves * 0.5 + 0.15 * e.open) * (band.lod === 1 ? 0.5 : 1);
  const tot = wSpruce + wBirch + wLarch + wShrub;
  let pick = hz(1) * tot;
  const sp: Species = (pick -= wSpruce) < 0 ? 'spruce' : (pick -= wBirch) < 0 ? 'birch' : (pick -= wLarch) < 0 ? 'larch' : 'shrub';
  // size by habitat: tall in deep stands, small and young towards the edge (saplings)
  const young = smoothstep(0.55, 0.15, st) * (sp === 'spruce' ? 1 : 0.4);
  let s = 0.75 + 0.5 * hz(2);
  if (sp === 'spruce') s *= hz(3) < young * 0.8 ? 0.28 + 0.3 * hz(4) : 0.85 + 0.35 * st;
  if (sp === 'shrub') s = 0.6 + 0.8 * hz(4);
  const leanMax = sp === 'birch' ? 0.14 : sp === 'shrub' ? 0.16 : 0.05;
  return {
    sp, variant: sp === 'spruce' ? (hz(5) < 0.5 ? 0 : 1) : sp === 'birch' ? (hz(5) < 0.35 ? 1 : 0) : 0, lod: band.lod,
    x, u, s, rot: hz(6) * 6.283, lean: leanMax * hz(7) * hz(7), leanDir: hz(8) * 6.283, tint: 0.82 + 0.3 * hz(9), slot: -1,
  };
}
