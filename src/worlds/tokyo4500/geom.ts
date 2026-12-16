import * as THREE from 'three';

/**
 * Parametric "rel + abs" geometry builder for instanced architecture.
 * Every vertex is   local = rel ⊙ S + abs   (S = the instance's scale, metres), so setbacks / tiers scale with the
 * building while stairs, AC units, capsules, ledges and fins keep their real size. The vertex shader
 * (surface.ts) rebuilds `transformed = (rel ⊙ S + abs) / S` so the instance matrix lands it exactly.
 * Normals for lighting / snow are flat derivative normals in the fragment, so any mix of rel/abs is correct.
 * Attributes: position (rel), aG = (abs.xyz, part), aM = module (atlas id, collapsed per instance), uv (face 0..1),
 * normal (at the reference scale; only for the shared patch's approximate varyings).
 */
export type V3 = [number, number, number];
export interface Pt { r: V3; a: V3 }
/** A profile point in the xz plane (rel + abs). */
export interface P2 { rx: number; rz: number; ax: number; az: number }
/** A height: rel × H + abs. */
export type Y = [number, number];

export const pt = (rx: number, ry: number, rz: number, ax = 0, ay = 0, az = 0): Pt => ({ r: [rx, ry, rz], a: [ax, ay, az] });
export const p2 = (rx: number, rz: number, ax = 0, az = 0): P2 => ({ rx, rz, ax, az });

export class GB {
  private pos: number[] = [];
  private ab: number[] = [];
  private md: number[] = [];
  private uv: number[] = [];
  private idx: number[] = [];
  module = 0;
  constructor(readonly sref: V3) {}

  /** Real position at the reference scale. */
  real(p: Pt): V3 { const s = this.sref; return [p.r[0] * s[0] + p.a[0], p.r[1] * s[1] + p.a[1], p.r[2] * s[2] + p.a[2]]; }

  private v(p: Pt, part: number, u: number, w: number): number {
    this.pos.push(p.r[0], p.r[1], p.r[2]);
    this.ab.push(p.a[0], p.a[1], p.a[2], part);
    this.md.push(this.module);
    this.uv.push(u, w);
    return this.pos.length / 3 - 1;
  }

  /** Planar polygon (3 or 4 points, in order). Winding is fixed so the face normal points along `hint`. */
  face(pts: Pt[], part: number, hint: V3, uvs?: [number, number][]) {
    const R = pts.map((p) => this.real(p));
    const e1 = sub(R[1], R[0]), e2 = sub(R[2], R[0]);
    let n = cross(e1, e2);
    if (pts.length === 4 && len(n) < 1e-9) n = cross(sub(R[2], R[1]), sub(R[3], R[1]));
    const flip = dot(n, hint) < 0;
    const order = flip ? [...pts.keys()].reverse() : [...pts.keys()];
    const def: [number, number][] = pts.length === 4 ? [[0, 0], [1, 0], [1, 1], [0, 1]] : [[0, 0], [1, 0], [0.5, 1]];
    const ids = order.map((i) => this.v(pts[i], part, (uvs ?? def)[i][0], (uvs ?? def)[i][1]));
    this.idx.push(ids[0], ids[1], ids[2]);
    if (ids.length === 4) this.idx.push(ids[0], ids[2], ids[3]);
  }

  /** Axis-aligned box from a min corner and a max corner (rel + abs each). `skip`: faces to omit (+x,-x,+y,-y,+z,-z). */
  box(lo: Pt, hi: Pt, part: number, skip = '', parts: Partial<Record<string, number>> = {}) {
    const c = (sx: number, sy: number, sz: number): Pt => ({
      r: [sx ? hi.r[0] : lo.r[0], sy ? hi.r[1] : lo.r[1], sz ? hi.r[2] : lo.r[2]],
      a: [sx ? hi.a[0] : lo.a[0], sy ? hi.a[1] : lo.a[1], sz ? hi.a[2] : lo.a[2]],
    });
    const F: [string, Pt[], V3][] = [
      ['+x', [c(1, 0, 0), c(1, 0, 1), c(1, 1, 1), c(1, 1, 0)], [1, 0, 0]],
      ['-x', [c(0, 0, 1), c(0, 0, 0), c(0, 1, 0), c(0, 1, 1)], [-1, 0, 0]],
      ['+y', [c(0, 1, 0), c(1, 1, 0), c(1, 1, 1), c(0, 1, 1)], [0, 1, 0]],
      ['-y', [c(0, 0, 1), c(1, 0, 1), c(1, 0, 0), c(0, 0, 0)], [0, -1, 0]],
      ['+z', [c(1, 0, 1), c(0, 0, 1), c(0, 1, 1), c(1, 1, 1)], [0, 0, 1]],
      ['-z', [c(0, 0, 0), c(1, 0, 0), c(1, 1, 0), c(0, 1, 0)], [0, 0, -1]],
    ];
    for (const [k, q, n] of F) if (!skip.includes(k)) this.face(q, parts[k] ?? part, n);
  }

  /** Box by centre + half-size, all abs offsets around a rel anchor. */
  boxAt(anchor: V3, cA: V3, half: V3, part: number, skip = '', parts: Partial<Record<string, number>> = {}) {
    this.box(pt(anchor[0], anchor[1], anchor[2], cA[0] - half[0], cA[1] - half[1], cA[2] - half[2]),
      pt(anchor[0], anchor[1], anchor[2], cA[0] + half[0], cA[1] + half[1], cA[2] + half[2]), part, skip, parts);
  }

  /** Loft between two closed profiles (same point count) at heights y0 / y1; caps optional. */
  loft(a: P2[], y0: Y, b: P2[], y1: Y, part: number, cap: { top?: number; bottom?: number; shift?: V3 } = {}) {
    const n = a.length;
    const ca = centroid(a), cb = centroid(b);
    const P = (q: P2, y: Y): Pt => pt(q.rx, y[0], q.rz, q.ax, y[1], q.az);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const q = [P(a[i], y0), P(a[j], y0), P(b[j], y1), P(b[i], y1)];
      const R = q.map((p) => this.real(p));
      const mid = [(R[0][0] + R[1][0] + R[2][0] + R[3][0]) / 4, 0, (R[0][2] + R[1][2] + R[2][2] + R[3][2]) / 4];
      const c0 = this.real(P(ca, y0)), c1 = this.real(P(cb, y1));
      const hint: V3 = [mid[0] - (c0[0] + c1[0]) / 2, 0, mid[2] - (c0[2] + c1[2]) / 2];
      this.face(q, part, hint);
    }
    if (cap.top !== undefined) this.fan(b, y1, cb, cap.top, 1);
    if (cap.bottom !== undefined) this.fan(a, y0, ca, cap.bottom, -1);
  }

  /** Prism: loft of one profile. */
  prism(p: P2[], y0: Y, y1: Y, part: number, cap: { top?: number; bottom?: number } = { top: 2 }) { this.loft(p, y0, p, y1, part, cap); }

  /** Cap a convex profile with a triangle fan (or a pyramid when apexY is given). */
  fan(p: P2[], y: Y, c: P2, part: number, dir: 1 | -1, apexY?: Y) {
    const n = p.length;
    const C = pt(c.rx, (apexY ?? y)[0], c.rz, c.ax, (apexY ?? y)[1], c.az);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const A = pt(p[i].rx, y[0], p[i].rz, p[i].ax, y[1], p[i].az), B = pt(p[j].rx, y[0], p[j].rz, p[j].ax, y[1], p[j].az);
      let hint: V3 = [0, dir, 0];
      if (apexY) {
        const ra = this.real(A), rb = this.real(B), rc = this.real(C);
        hint = [(ra[0] + rb[0]) / 2 - rc[0], 0.01, (ra[2] + rb[2]) / 2 - rc[2]];
      }
      this.face([A, B, C], part, hint, [[0, 0], [1, 0], [0.5, 1]]);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aG', new THREE.Float32BufferAttribute(this.ab, 4));
    g.setAttribute('aM', new THREE.Float32BufferAttribute(this.md, 1));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    // normals at the reference scale (real positions), then stored as-is
    const real = new Float32Array(this.pos.length);
    for (let i = 0; i < this.pos.length; i += 3) {
      const r = this.real({ r: [this.pos[i], this.pos[i + 1], this.pos[i + 2]], a: [this.ab[(i / 3) * 4], this.ab[(i / 3) * 4 + 1], this.ab[(i / 3) * 4 + 2]] });
      real[i] = r[0]; real[i + 1] = r[1]; real[i + 2] = r[2];
    }
    const tmp = new THREE.BufferGeometry();
    tmp.setAttribute('position', new THREE.BufferAttribute(real, 3));
    tmp.setIndex(this.idx);
    tmp.computeVertexNormals();
    g.setAttribute('normal', tmp.getAttribute('normal'));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    return g;
  }
  get triangles() { return this.idx.length / 3; }
}

/** Chamfered rectangle (octagon when ch > 0), rel half-sizes hx/hz, rel chamfer ch; CCW from +x. */
export function octo(hx: number, hz: number, ch: number, ax = 0, az = 0): P2[] {
  if (ch <= 0) return [p2(hx, -hz, ax, -az), p2(hx, hz, ax, az), p2(-hx, hz, -ax, az), p2(-hx, -hz, -ax, -az)];
  return [
    p2(hx, -hz + ch, ax, -az), p2(hx, hz - ch, ax, az), p2(hx - ch, hz, ax, az), p2(-hx + ch, hz, -ax, az),
    p2(-hx, hz - ch, -ax, az), p2(-hx, -hz + ch, -ax, -az), p2(-hx + ch, -hz, -ax, -az), p2(hx - ch, -hz, ax, -az),
  ];
}
/** Superellipse plan (exponent e: 2 = ellipse, 4 = squircle) with n points, offset (ox, oz) rel. */
export function superellipse(hx: number, hz: number, e: number, n: number, ox = 0, oz = 0): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const c = Math.cos(t), s = Math.sin(t);
    out.push(p2(ox + hx * Math.sign(c) * Math.pow(Math.abs(c), 2 / e), oz + hz * Math.sign(s) * Math.pow(Math.abs(s), 2 / e)));
  }
  return out;
}
/** n-gon with rel radius r (and abs radius a), centred at (ox, oz) rel / (oax, oaz) abs. */
export function ngon(n: number, r: number, a = 0, ox = 0, oz = 0, oax = 0, oaz = 0, rot = 0): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const t = rot + (i / n) * Math.PI * 2;
    out.push(p2(ox + r * Math.cos(t), oz + r * Math.sin(t), oax + a * Math.cos(t), oaz + a * Math.sin(t)));
  }
  return out;
}
export const scaleP = (p: P2[], k: number, ka = k): P2[] => p.map((q) => p2(q.rx * k, q.rz * k, q.ax * ka, q.az * ka));
export const shiftP = (p: P2[], dx: number, dz: number, ax = 0, az = 0): P2[] => p.map((q) => p2(q.rx + dx, q.rz + dz, q.ax + ax, q.az + az));

function centroid(p: P2[]): P2 {
  let rx = 0, rz = 0, ax = 0, az = 0;
  for (const q of p) { rx += q.rx; rz += q.rz; ax += q.ax; az += q.az; }
  const n = p.length;
  return p2(rx / n, rz / n, ax / n, az / n);
}
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

/** Part ids (aG.w) — the surface shader styles each part. */
export const PART = {
  WALL: 0, SOLID: 1, ROOF: 2, METAL: 3, GLOW: 4, STAIR: 5, RAIL: 6, AC: 7, CAPSULE: 8, CAPWIN: 9,
  CONDUIT: 10, GARDEN: 11, TRUSS: 12, TROOF: 13, TWALL: 14, VERMIL: 15, GLASS: 16, INFRA: 17, PIPE: 18,
  GRILLE: 19, BEACON: 20, STONE: 21, RIBS: 22, SHOP: 23,
} as const;
