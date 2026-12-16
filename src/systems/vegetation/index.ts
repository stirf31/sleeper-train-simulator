import { bendAt } from '../../core/track';
import * as THREE from 'three';
import { terrainHeight } from '../../core/terrain';
import { hash2 } from '../../core/random';
import type { QualityTier } from '../../types/world';
import { buildAtlas } from './atlas';
import { buildGrassClump, grassStrip } from './grass';
import { vegetationMaterial } from './material';
import { CLEARING, FOCAL_SEG, focalAt, makeBand, plantStrip, type Band, type EcoFn, type Plant } from './placement';
import { buildBirch, buildLarch, buildOak, buildShrub, buildSpruce, tris } from './species';

/**
 * Winter vegetation: 14 instanced meshes (species × variant × LOD + oak + grass), one material program.
 * Streams 8 m strips along the line: a strip entering the window [d − behind, d + ahead] is planted (placement.ts,
 * grass.ts); a strip leaving it frees its instances. Pools stay packed (swap-remove) and mesh.count = live
 * instances, so empty capacity costs nothing; a full pool hands the plant to the next coarser LOD instead of
 * leaving a hole. Bands by lateral distance |x|: near 0–52 m (detailed), mid 44–100 m, far 90–520 m, each pair
 * dithered across its overlap. Focal oaks and the grass are never faded (they stay within 115 m / 55 m).
 */
const STRIP = 8;
const SINK: Record<string, number> = { spruce: 0.35, birch: 0.3, oak: 0.45, larch: 0.25, shrub: 0.15, grass: 0.06 };
type Caps = Record<string, number>;
// capacities sized from the review runs (verify/veg/stats.py) with ~30 % headroom over the densest stretches
const CAPS: Record<QualityTier, Caps> = {
  high: { spruce00: 600, spruce10: 600, spruce_1: 1500, spruce_2: 3400, birch00: 420, birch10: 260, birch_1: 500, birch_2: 1050,
    oak: 24, larch00: 300, larch_1: 400, larch_2: 1400, shrub00: 700, shrub_1: 400, grass: 4200 },
  medium: { spruce00: 440, spruce10: 440, spruce_1: 1000, spruce_2: 2200, birch00: 280, birch10: 170, birch_1: 330, birch_2: 700,
    oak: 18, larch00: 200, larch_1: 260, larch_2: 900, shrub00: 450, shrub_1: 260, grass: 2400 },
  low: { spruce00: 300, spruce10: 300, spruce_1: 650, spruce_2: 1300, birch00: 220, birch10: 130, birch_1: 240, birch_2: 460,
    oak: 12, larch00: 120, larch_1: 160, larch_2: 520, shrub00: 260, shrub_1: 150, grass: 1200 },
};
// Poisson radius per band (near, mid, far): lower tiers plant sparser, same look
const R0: Record<QualityTier, [number, number, number]> = { high: [3.4, 4.6, 7.5], medium: [3.9, 5.4, 8.8], low: [4.6, 6.4, 10.5] };
/** Coarser pool to use when one is full. */
// variant sibling first (same distance band), then the coarser band (only helps beyond its fade-in)
const FALLBACK: Record<string, string> = { spruce00: 'spruce10', spruce10: 'spruce_1', spruce_1: 'spruce_2', birch10: 'birch00', birch00: 'birch_1',
  birch_1: 'birch_2', larch00: 'larch_1', larch_1: 'larch_2', shrub00: 'shrub_1' };

/**
 * Instances live in packed master arrays (swap-remove keeps them dense). Each frame cull() copies only the instances
 * whose bounding sphere passes the view frustum (and, from inside the compartment, the window portal) into the
 * mesh's instance buffers, so mesh.count = visible instances: off-screen trees cost no vertex work at all.
 */
class Pool {
  readonly mesh: THREE.InstancedMesh;
  readonly plants: Plant[] = [];
  readonly tris: number;
  overflow = 0;
  visible = 0;
  private mats: Float32Array; private cols: Float32Array;
  private bc: THREE.Vector3; private br: number;
  constructor(readonly key: string, geo: THREE.BufferGeometry, mat: THREE.Material, readonly cap: number) {
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.name = `veg-${key}`;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mats = new Float32Array(cap * 16); this.cols = new Float32Array(cap * 3);
    geo.computeBoundingSphere();
    this.bc = geo.boundingSphere!.center.clone(); this.br = geo.boundingSphere!.radius;
    this.tris = tris(geo);
  }
  add(p: Plant) {
    if (this.plants.length >= this.cap) { this.overflow++; return false; }
    p.slot = this.plants.length; this.plants.push(p);
    return true;
  }
  set(slot: number, m: THREE.Matrix4, c: THREE.Color) {
    m.toArray(this.mats, slot * 16);
    this.cols[slot * 3] = c.r; this.cols[slot * 3 + 1] = c.g; this.cols[slot * 3 + 2] = c.b;
  }
  remove(p: Plant) {
    const last = this.plants.length - 1, i = p.slot;
    if (i < 0) return;
    if (i !== last) {
      const q = this.plants[last];
      this.mats.copyWithin(i * 16, last * 16, last * 16 + 16);
      this.cols.copyWithin(i * 3, last * 3, last * 3 + 3);
      this.plants[i] = q; q.slot = i;
    }
    this.plants.pop(); p.slot = -1;
  }
  /** Copy the instances that pass `test(center, radius)` (local space of the parent) into the render buffers. */
  cull(test: (x: number, y: number, z: number, r: number) => boolean) {
    const M = this.mats, C = this.cols, n = this.plants.length;
    const out = this.mesh.instanceMatrix.array as Float32Array, oc = this.mesh.instanceColor!.array as Float32Array;
    const cy = this.bc.y, cxz = Math.hypot(this.bc.x, this.bc.z), r0 = this.br;
    let v = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 16;
      const sy = Math.hypot(M[o + 4], M[o + 5], M[o + 6]);        // ≈ instance scale
      const x = M[o + 12] + M[o + 4] * cy, y = M[o + 13] + M[o + 5] * cy, z = M[o + 14] + M[o + 6] * cy;
      if (!test(x, y, z, (r0 + cxz) * sy * 1.05)) continue;
      if (v !== i) { out.set(M.subarray(o, o + 16), v * 16); oc.set(C.subarray(i * 3, i * 3 + 3), v * 3); }
      else { out.set(M.subarray(o, o + 16), o); oc.set(C.subarray(i * 3, i * 3 + 3), i * 3); }
      v++;
    }
    this.visible = v;
    this.mesh.count = v;
    const im = this.mesh.instanceMatrix, ic = this.mesh.instanceColor!;
    im.clearUpdateRanges(); ic.clearUpdateRanges();
    if (v > 0) { im.addUpdateRange(0, v * 16); ic.addUpdateRange(0, v * 3); im.needsUpdate = true; ic.needsUpdate = true; }
  }
}

export interface VegOptions { behind: number; ahead: number; poleX: number; minX: (side: number) => number; seed: number }

export class VegetationSystem {
  readonly meshes: THREE.InstancedMesh[] = [];
  private pools = new Map<string, Pool>();
  private strips = new Map<number, Plant[]>();
  private focals = new Map<string, Plant | null>();
  private bands: Band[];
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private q2 = new THREE.Quaternion();
  private p = new THREE.Vector3(); private sc = new THREE.Vector3(); private ax = new THREE.Vector3(); private c = new THREE.Color();
  private anchor = 0;

  private grassK: number;

  constructor(parent: THREE.Object3D, tier: QualityTier, private eco: EcoFn, private o: VegOptions) {
    this.grassK = tier === 'high' ? 1 : tier === 'medium' ? 0.75 : 0.5;
    const atlas = buildAtlas(o.seed);
    const a2c = tier === 'high';   // the high tier renders into a 4× MSAA buffer
    const mat = (a: number, b: number, c: number, d: number) => vegetationMaterial(atlas, new THREE.Vector4(a, b, c, d), a2c);
    const near = mat(-2, -1, 46, 51), mid = mat(46, 51, 92, 98), far = mat(92, 98, 1e4, 2e4), solo = mat(-2, -1, 1e4, 2e4);
    const s = o.seed, caps = CAPS[tier];
    const farBirch = buildBirch(s + 6, 1, 1), farLarch = buildLarch(s + 9, 1), shrub = buildShrub(s + 10);
    // phones: the mid-detail spruce and single-stem birches up close (≈ ⅓ of the triangles)
    const lo = tier === 'low', nearSpruce = lo ? 1 : 0;
    const defs: [string, THREE.BufferGeometry, THREE.Material][] = [
      ['spruce00', buildSpruce(s + 1, nearSpruce, 1), near], ['spruce10', buildSpruce(s + 2, nearSpruce, 0.8), near],
      ['spruce_1', buildSpruce(s + 3, 1, 0.9), mid], ['spruce_2', buildSpruce(s + 4, 2, 0.9), far],
      ['birch00', buildBirch(s + 4, 0, 1), near], ['birch10', buildBirch(s + 5, 0, lo ? 1 : 2), near],
      ['birch_1', farBirch, mid], ['birch_2', farBirch, far],
      ['oak', buildOak(s + 7), solo],
      ['larch00', buildLarch(s + 8, 0), near], ['larch_1', farLarch, mid], ['larch_2', farLarch, far],
      ['shrub00', shrub, near], ['shrub_1', shrub, mid],
      ['grass', buildGrassClump(s + 11), solo],
    ];
    for (const [k, geo, m] of defs) {
      const pool = new Pool(k, geo, m, caps[k]);
      this.pools.set(k, pool); this.meshes.push(pool.mesh); parent.add(pool.mesh);
    }
    const r0 = R0[tier];
    this.bands = [makeBand(0, 52, r0[0], 0, s + 100), makeBand(44, 100, r0[1], 1, s + 200), makeBand(90, 520, r0[2], 2, s + 300)];
  }

  private key(p: Plant) {
    if (p.sp === 'oak' || p.sp === 'grass') return p.sp;
    return p.lod === 0 ? `${p.sp}${p.variant}0` : `${p.sp}_${p.lod}`;
  }

  private focal(seg: number, side: number) {
    const k = `${seg}:${side}`;
    if (!this.focals.has(k)) this.focals.set(k, focalAt(seg, side, this.eco));
    return this.focals.get(k)!;
  }

  private plant(i: number) {
    const u0 = i * STRIP, u1 = u0 + STRIP, list: Plant[] = [];
    const focals: Plant[] = [];
    for (let seg = Math.floor((u0 - CLEARING) / FOCAL_SEG); seg <= Math.floor((u1 + CLEARING) / FOCAL_SEG); seg++) {
      for (const side of [-1, 1]) {
        const f = this.focal(seg, side);
        if (!f) continue;
        focals.push(f);
        if (f.u >= u0 && f.u < u1) list.push({ ...f });
      }
    }
    for (const b of this.bands) plantStrip(b, u0, u1, this.eco, (side) => Math.max(b.xMin, this.o.minX(side)), focals, list);
    const grass: Plant[] = [];
    grassStrip(u0, u1, list, this.eco, this.o.poleX, grass, this.grassK);
    const kept: Plant[] = [];
    for (const p of [...list, ...grass]) {
      let k: string | undefined = this.key(p);
      while (k) {
        const pool = this.pools.get(k)!;
        if (pool.add(p)) { p.key = k; this.write(pool, p); kept.push(p); break; }
        k = FALLBACK[k];
      }
    }
    this.strips.set(i, kept);
  }

  private write(pool: Pool, p: Plant) {
    const s = p.s;
    this.ax.set(Math.cos(p.leanDir), 0, Math.sin(p.leanDir));
    this.q.setFromAxisAngle(this.ax, p.lean);
    this.q2.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, p.rot);
    this.q.multiply(this.q2);
    const y = terrainHeight(p.x, p.u) - SINK[p.sp] * s;
    const sy = s * (0.94 + 0.12 * hash2(Math.floor(p.u * 3), Math.floor(p.x * 3), 77));
    this.m.compose(this.p.set(p.x, y, this.anchor - p.u), this.q, this.sc.set(s, sy, s));
    const t = p.tint;
    pool.set(p.slot, this.m, p.sp === 'grass' ? this.c.setRGB(t * 1.02, t, t * 0.94) : this.c.setRGB(t, t * 0.99, t * 1.01));
  }

  private release(i: number) {
    for (const p of this.strips.get(i) ?? []) this.pools.get(p.key!)?.remove(p);
    this.strips.delete(i);
  }

  /** Stream strips; `rewrite` re-places every live instance (origin shift, tunnel hill or gorge changed the terrain). */
  update(d: number, anchor: number, rewrite: boolean, maxNew = 3) {
    if (anchor !== this.anchor || rewrite) {
      this.anchor = anchor;
      for (const pool of this.pools.values()) for (const p of pool.plants) this.write(pool, p);
    }
    const lo = Math.floor((d - this.o.behind) / STRIP), hi = Math.floor((d + this.o.ahead) / STRIP);
    for (const i of [...this.strips.keys()]) if (i < lo || i > hi) this.release(i);
    let n = 0;
    for (let i = lo; i <= hi; i++) {
      if (this.strips.has(i)) continue;
      if (n++ >= maxNew) break;
      this.plant(i);
    }
    if (this.focals.size > 4000) this.focals.clear();
  }

  /** Drop everything (route rebuilt / teleport); the next update re-plants the whole window. */
  reset() {
    for (const i of [...this.strips.keys()]) this.release(i);
    this.focals.clear();
  }

  private shown = true;
  setVisible(v: boolean) { this.shown = v; for (const m of this.meshes) m.visible = v; }

  /**
   * Per-instance culling, once per rendered frame (after the camera moved): spheres are tested in the parent's local
   * space against the camera frustum and, from inside the compartment, the window portal (`portal` planes, world).
   */
  cull(parent: THREE.Object3D, camera: THREE.Camera, portal: THREE.Plane[] | null) {
    parent.updateWorldMatrix(true, false);
    this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.fr.setFromProjectionMatrix(this.vp);
    const planes = portal ? [...this.fr.planes, ...portal] : this.fr.planes;
    const n = planes.length, e = parent.matrixWorld.elements, b = this.b4;
    // world = parent · local, then the vertex shader's track bend (x/y offset by bendAt(z)).
    const test = (x: number, y: number, z: number, r: number) => {
      const wx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
      const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
      bendAt(wz, b);
      const px = wx + b.x, py = wy + b.y, rr = r * 1.04 + 0.5;
      for (let k = 0; k < n; k++) { const p = planes[k]; if (p.normal.x * px + p.normal.y * py + p.normal.z * wz + p.constant < -rr) return false; }
      return true;
    };
    for (const pool of this.pools.values()) { pool.cull(test); pool.mesh.visible = this.shown && pool.visible > 0; }
  }
  /** Turn culling off (QA / A-B): every live instance is drawn. */
  cullAll() { for (const pool of this.pools.values()) { pool.cull(() => true); pool.mesh.visible = this.shown && pool.visible > 0; } }
  private vp = new THREE.Matrix4(); private fr = new THREE.Frustum(); private b4 = new THREE.Vector4();

  /** QA: the k-th live plant of a pool (train-local position inside the scroll group), or null. */
  find(key: string, k = 0) {
    const pool = this.pools.get(key);
    const p = pool?.plants[k % Math.max(1, pool.plants.length)];
    return p ? { x: p.x, u: p.u, y: terrainHeight(p.x, p.u), z: this.anchor - p.u, s: p.s, n: pool!.plants.length } : null;
  }

  /** Review numbers: live instances, triangles and overflow per pool. */
  stats() {
    const out: Record<string, { n: number; cap: number; tris: number; overflow: number }> = {};
    let total = 0;
    let drawn = 0;
    for (const [k, p] of this.pools) {
      out[k] = { n: p.plants.length, cap: p.cap, tris: p.plants.length * p.tris, overflow: p.overflow };
      total += p.plants.length * p.tris; drawn += p.visible * p.tris;
    }
    return { pools: out, tris: total, drawnTris: drawn, strips: this.strips.size };
  }
}
