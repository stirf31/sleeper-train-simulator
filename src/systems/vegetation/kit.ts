import * as THREE from 'three';

/**
 * Geometry kit for the procedural trees. Every vertex carries:
 *  position · normal · color (albedo with baked occlusion) · aMat (kind, snow capacity) · aCard (atlas uv, −1 = solid)
 * kinds (vegetation material, VEG_KIND):
 *  0 bark · 1 needle bough · 2 marcescent leaves (card) · 3 hoarfrost twigs (card) · 4 snow pillow · 5 bare twigs (card)
 * Snow is NOT painted on: the material whitens surfaces by their world-up normal × capacity (aMat.y) with breakup.
 */
export const VEG_KIND = { bark: 0, needles: 1, leaves: 2, rime: 3, pillow: 4, twigs: 5 } as const;
/** Atlas tiles (2 × 2): bare twig spray, hoarfrost spray, leaf cluster, conifer spray. */
export const TILE = { twigs: 0, rime: 1, leaves: 2, spray: 3 } as const;

type V3 = THREE.Vector3;
const v = () => new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Smooth 1D value noise (deterministic). */
export function noise1(x: number, seed: number) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  const h = (n: number) => { const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return s - Math.floor(s); };
  return h(i) + (h(i + 1) - h(i)) * u;
}

export class Geo {
  private P: number[] = []; private N: number[] = []; private C: number[] = []; private M: number[] = []; private T: number[] = [];
  private I: number[] = [];
  get count() { return this.P.length / 3; }
  get tris() { return this.I.length / 3; }
  vert(p: V3, n: V3, c: THREE.Color, kind: number, snow: number, uv?: [number, number]) {
    this.P.push(p.x, p.y, p.z); this.N.push(n.x, n.y, n.z); this.C.push(c.r, c.g, c.b);
    this.M.push(kind, snow); this.T.push(uv ? uv[0] : -1, uv ? uv[1] : -1);
    return this.count - 1;
  }
  tri(a: number, b: number, c: number) { this.I.push(a, b, c); }
  quad(a: number, b: number, c: number, d: number) { this.I.push(a, b, c, a, c, d); }
  build(): THREE.BufferGeometry {
    // winding follows the authored normals (double-sided lighting flips normals of back-facing triangles, so a
    // reversed triangle would shade as if lit from behind)
    const P = this.P, N = this.N, I = this.I;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
      const nx = N[a] + N[b] + N[c], ny = N[a + 1] + N[b + 1] + N[c + 1], nz = N[a + 2] + N[b + 2] + N[c + 2];
      if (fx * nx + fy * ny + fz * nz < 0) { const k = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = k; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.M, 2));
    g.setAttribute('aCard', new THREE.Float32BufferAttribute(this.T, 2));
    g.setIndex(this.I);
    g.computeBoundingSphere();
    return g;
  }
}

/** Rotation-minimising frames along a polyline (normal ⟂ tangent, no twist). */
function frames(path: V3[]) {
  const T: V3[] = [], Nn: V3[] = [], B: V3[] = [];
  for (let i = 0; i < path.length; i++) {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
    T.push(v().subVectors(b, a).normalize());
  }
  let n = Math.abs(T[0].y) < 0.9 ? v().crossVectors(T[0], UP).normalize() : v().set(1, 0, 0);
  for (let i = 0; i < path.length; i++) {
    if (i > 0) { const t = T[i]; n = n.clone().sub(t.clone().multiplyScalar(n.dot(t))).normalize(); }
    Nn.push(n.clone()); B.push(v().crossVectors(T[i], n).normalize());
  }
  return { T, N: Nn, B };
}

/** Tapered tube along a path (bark / stems). col(t, angle) gives the albedo. */
export function tube(g: Geo, path: V3[], radius: (t: number) => number, sides: number,
  col: (t: number, a: number) => THREE.Color, kind: number = VEG_KIND.bark, snow = 0.7) {
  const F = frames(path);
  const base = g.count;
  const p = v(), n = v();
  for (let i = 0; i < path.length; i++) {
    const t = i / (path.length - 1), r = radius(t);
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      n.copy(F.N[i]).multiplyScalar(Math.cos(a)).addScaledVector(F.B[i], Math.sin(a));
      p.copy(path[i]).addScaledVector(n, r);
      g.vert(p, n, col(t, a), kind, snow);
    }
  }
  for (let i = 0; i < path.length - 1; i++) for (let s = 0; s < sides; s++) {
    const a = base + i * sides + s, b = base + i * sides + ((s + 1) % sides);
    g.quad(a, a + sides, b + sides, b);
  }
}

/**
 * Snow pillow resting on the upper side of a limb: a lumpy half-tube whose crown rises above the bark, thickest where
 * the limb is near-horizontal (snow slides off steep limbs), tapering to nothing at both ends.
 */
export function pillow(g: Geo, path: V3[], radius: (t: number) => number, amount: number, seed: number, sides = 4) {
  const F = frames(path);
  const base = g.count;
  const p = v(), n = v(), side = v(), up = v();
  const snow = new THREE.Color();
  let rings = 0;
  for (let i = 0; i < path.length; i++) {
    const t = i / (path.length - 1), r = radius(t), T = F.T[i];
    side.crossVectors(T, UP);
    if (side.lengthSq() < 1e-4) side.copy(F.N[i]);
    side.normalize();
    up.crossVectors(side, T).normalize();
    const flat = Math.max(0, 1 - Math.abs(T.y) * 1.25);                       // steep limbs shed their snow
    const ends = Math.sin(Math.PI * Math.min(1, Math.max(0, t * 1.08 - 0.02)));
    const lump = 0.65 + 0.7 * noise1(t * 5.5 + seed * 0.37, seed);
    const th = (r * (1.4 + 2.6 * amount) + 0.03 * amount) * flat * ends * lump;
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI;                                       // 0 … π over the top
      const w = r * 1.25 + 0.015;
      p.copy(path[i]).addScaledVector(side, Math.cos(a) * w).addScaledVector(up, r * 0.25 + Math.sin(a) * th);
      n.copy(side).multiplyScalar(Math.cos(a) * 0.6).addScaledVector(up, Math.sin(a) + 0.35).normalize();
      snow.setRGB(0.93, 0.95, 0.99).multiplyScalar(0.86 + 0.14 * Math.sin(a));
      g.vert(p, n, snow, VEG_KIND.pillow, 1);
    }
    rings++;
  }
  const k = sides + 1;
  for (let i = 0; i < rings - 1; i++) for (let s = 0; s < sides; s++) {
    const a = base + i * k + s;
    g.quad(a, a + 1, a + k + 1, a + k);
  }
}

/** Alpha card (atlas tile) spanning `right` × `up` from its base centre. Normal leans outward + up for lighting. */
export function card(g: Geo, base: V3, right: V3, upv: V3, normal: V3, tile: number, kind: number, snow: number, col: THREE.Color) {
  const tx = (tile % 2) * 0.5, ty = Math.floor(tile / 2) * 0.5;
  const c0 = v().copy(base).addScaledVector(right, -0.5), c1 = v().copy(base).addScaledVector(right, 0.5);
  const c2 = v().copy(c1).add(upv), c3 = v().copy(c0).add(upv);
  const e = 0.004;
  const a = g.vert(c0, normal, col, kind, snow, [tx + e, ty + e]);
  const b = g.vert(c1, normal, col, kind, snow, [tx + 0.5 - e, ty + e]);
  const c = g.vert(c2, normal, col, kind, snow, [tx + 0.5 - e, ty + 0.5 - e]);
  const d = g.vert(c3, normal, col, kind, snow, [tx + e, ty + 0.5 - e]);
  g.quad(a, b, c, d);
}

/**
 * A limb path: starts at `from` heading `dir`, `segs` steps of len/segs, bending toward `tropism` (up for
 * phototropic limbs, down for drooping boughs) with smooth random wander → gnarled, never straight.
 */
export function limb(from: V3, dir: V3, len: number, segs: number, tropism: V3, bend: number, wander: number, r: () => number) {
  const pts = [from.clone()];
  const d = dir.clone().normalize();
  const w1 = r() * 100, w2 = r() * 100;
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    d.addScaledVector(tropism, bend / segs);
    const side = v().crossVectors(d, UP);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const up2 = v().crossVectors(side, d).normalize();
    d.addScaledVector(side, (noise1(t * 2.3 + w1, 7) - 0.5) * wander)
      .addScaledVector(up2, (noise1(t * 2.1 + w2, 9) - 0.5) * wander).normalize();
    pts.push(pts[i - 1].clone().addScaledVector(d, len / segs));
  }
  return pts;
}

/** Point and direction at fraction t along a polyline. */
export function along(path: V3[], t: number) {
  const f = Math.min(path.length - 1.0001, Math.max(0, t * (path.length - 1)));
  const i = Math.floor(f), k = f - i;
  const p = path[i].clone().lerp(path[i + 1], k);
  const d = v().subVectors(path[i + 1], path[i]).normalize();
  return { p, d };
}

/** Card ribbon along a path (drooping boughs): atlas tile mapped base → tip, normal = the ribbon's upper side. */
export function ribbon(g: Geo, path: V3[], width: (t: number) => number, tile: number, kind: number, snow: number, col: THREE.Color) {
  const tx = (tile % 2) * 0.5, ty = Math.floor(tile / 2) * 0.5, e = 0.004;
  const base = g.count;
  const side = v(), n = v(), p = v();
  for (let i = 0; i < path.length; i++) {
    const t = i / (path.length - 1);
    const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
    const T = v().subVectors(b, a).normalize();
    side.crossVectors(T, UP);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    n.crossVectors(side, T).normalize();
    const w = width(t) / 2;
    const vv = ty + e + t * (0.5 - 2 * e);
    g.vert(p.copy(path[i]).addScaledVector(side, -w), n, col, kind, snow, [tx + e, vv]);
    g.vert(p.copy(path[i]).addScaledVector(side, w), n, col, kind, snow, [tx + 0.5 - e, vv]);
  }
  for (let i = 0; i < path.length - 1; i++) {
    const a = base + i * 2;
    g.quad(a, a + 1, a + 3, a + 2);
  }
}
