import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** Geometry helpers for the heritage interior (all carriage-local metres). */
export type Add = (m: THREE.Material, g: THREE.BufferGeometry) => void;

export function aabb(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  return new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}
export function rbox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, seg = 3) {
  const w = x1 - x0, h = y1 - y0, d = z1 - z0;
  return new RoundedBoxGeometry(w, h, d, seg, Math.min(r, Math.min(w, h, d) / 2 - 1e-3)).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}
export function cyl(r0: number, r1: number, h: number, seg = 16) {
  return new THREE.CylinderGeometry(r0, r1, h, seg);
}
/** Planar UVs in metres × scale, projected along the dominant normal axis (wood grain / inlay scale). */
export function worldUv(g: THREE.BufferGeometry, scale = 1) {
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (ay >= ax && ay >= az) uv.setXY(i, x * scale, z * scale);
    else if (ax >= az) uv.setXY(i, z * scale, y * scale);
    else uv.setXY(i, x * scale, y * scale);
  }
  return g;
}
/** Rounded rectangle path (centre cx, cy; half sizes hw, hh; corner radius r). */
export function roundRect(path: THREE.Path, cx: number, cy: number, hw: number, hh: number, r: number, hole = false) {
  const pts: [number, number, number, number, number][] = [
    [cx + hw - r, cy - hh + r, -Math.PI / 2, 0, 0], [cx + hw - r, cy + hh - r, 0, Math.PI / 2, 0],
    [cx - hw + r, cy + hh - r, Math.PI / 2, Math.PI, 0], [cx - hw + r, cy - hh + r, Math.PI, Math.PI * 1.5, 0],
  ];
  const seq = hole ? [...pts].reverse() : pts;
  seq.forEach(([x, y, a0, a1], i) => {
    const s = hole ? a1 : a0, e = hole ? a0 : a1;
    const sx = x + Math.cos(s) * r, sy = y + Math.sin(s) * r;
    if (i === 0) path.moveTo(sx, sy); else path.lineTo(sx, sy);
    path.absarc(x, y, r, s, e, hole);
  });
  path.closePath();
  return path;
}
/** Rounded-rectangle ring (frame) in a wall plane: shape x → world z, y → world y; extruded towards -x. */
export function wallFrameX(cz: number, cy: number, ohw: number, ohh: number, orr: number, ihw: number, ihh: number, ir: number, depth: number, bevel: number, bevelSegments = 2) {
  const s = roundRect(new THREE.Shape(), cz, cy, ohw, ohh, orr) as THREE.Shape;
  s.holes.push(roundRect(new THREE.Path(), cz, cy, ihw, ihh, ir, true));
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments, curveSegments: 10 });
  return g.rotateY(-Math.PI / 2); // shape z (extrusion) → world -x; shape x → world z
}
/**
 * A rounded-rectangle opening in the x-facing wall, sampled by arc length: point (z, y) and the outward normal
 * (away from the opening centre, into the wall) at parameter t ∈ [0, 1). Seam at the bottom centre.
 */
export class RoundRectX {
  readonly len: number;
  private segs: number[];
  constructor(readonly cz: number, readonly cy: number, readonly hw: number, readonly hh: number, readonly r: number) {
    const sw = 2 * (hw - r), sh = 2 * (hh - r), q = (Math.PI / 2) * r;
    // bottom-right half, right-bottom corner, right, top-right corner, top, top-left corner, left, bottom-left, bottom-left half
    this.segs = [sw / 2, q, sh, q, sw, q, sh, q, sw / 2];
    this.len = this.segs.reduce((a, b) => a + b, 0);
  }
  at(t: number, p: THREE.Vector2, n: THREE.Vector2) {
    const { cz, cy, hw, hh, r } = this;
    let s = (((t % 1) + 1) % 1) * this.len;
    const corner = (ccz: number, ccy: number, a0: number, f: number) => {
      const a = a0 + f * (Math.PI / 2);
      n.set(Math.cos(a), Math.sin(a)); p.set(ccz + n.x * r, ccy + n.y * r);
    };
    const S = this.segs;
    if (s < S[0]) { p.set(cz + s, cy - hh); n.set(0, -1); return; } s -= S[0];
    if (s < S[1]) return corner(cz + hw - r, cy - hh + r, -Math.PI / 2, s / S[1]); s -= S[1];
    if (s < S[2]) { p.set(cz + hw, cy - hh + r + s); n.set(1, 0); return; } s -= S[2];
    if (s < S[3]) return corner(cz + hw - r, cy + hh - r, 0, s / S[3]); s -= S[3];
    if (s < S[4]) { p.set(cz + hw - r - s, cy + hh); n.set(0, 1); return; } s -= S[4];
    if (s < S[5]) return corner(cz - hw + r, cy + hh - r, Math.PI / 2, s / S[5]); s -= S[5];
    if (s < S[6]) { p.set(cz - hw, cy + hh - r - s); n.set(-1, 0); return; } s -= S[6];
    if (s < S[7]) return corner(cz - hw + r, cy - hh + r, Math.PI, s / S[7]); s -= S[7];
    p.set(cz - hw + r + s, cy - hh); n.set(0, -1);
  }
  /** Parameters for one lap: dense on the corner arcs, a few along the straights (for smooth light gradients). */
  params(arcSeg = 10, straightSeg = 6) {
    const ts: number[] = [];
    let acc = 0;
    this.segs.forEach((L, i) => {
      const k = i % 2 === 1 ? arcSeg : Math.max(1, Math.round(straightSeg * L / (this.hw)));
      for (let j = 0; j < k; j++) ts.push((acc + (L * j) / k) / this.len);
      acc += L;
    });
    return ts;
  }
}

/**
 * Sweep a 2-D profile around a rounded-rectangle opening in the x-facing wall (window reveals, glazing beads).
 * Profile points are [a, i]: a = x offset from `x0`, i = inset from the opening contour towards its centre.
 * Normals are analytic (profile normal ⊗ perimeter normal), so light rolls smoothly over every bevel and corner;
 * the seam (bottom centre) duplicates a column for continuous wood UVs (u = arc length, v = profile length).
 */
export function sweepX(rr: RoundRectX, x0: number, profile: [number, number][], uvScale = 1, arcSeg = 10) {
  const ts = rr.params(arcSeg);
  ts.push(1);
  const np = profile.length;
  // profile normals (central differences of the tangent, rotated +90°: faces the opening / the room)
  const pn = profile.map((_, k) => {
    const a = profile[Math.max(0, k - 1)], b = profile[Math.min(np - 1, k + 1)];
    const ta = b[0] - a[0], ti = b[1] - a[1], l = Math.hypot(ta, ti) || 1;
    return [-ti / l, ta / l];
  });
  const pv = [0];
  for (let k = 1; k < np; k++) pv.push(pv[k - 1] + Math.hypot(profile[k][0] - profile[k - 1][0], profile[k][1] - profile[k - 1][1]));
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  const P = new THREE.Vector2(), N = new THREE.Vector2();
  for (const t of ts) {
    rr.at(t, P, N);
    for (let k = 0; k < np; k++) {
      const [a, i] = profile[k], [na, ni] = pn[k];
      pos.push(x0 + a, P.y - N.y * i, P.x - N.x * i);
      const nx = na, ny = -N.y * ni, nz = -N.x * ni, l = Math.hypot(nx, ny, nz) || 1;
      nor.push(nx / l, ny / l, nz / l);
      uv.push(t * rr.len * uvScale, pv[k] * uvScale);
    }
  }
  for (let c = 0; c < ts.length - 1; c++) for (let k = 0; k < np - 1; k++) {
    const a = c * np + k, b = a + np;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  // wind every triangle to agree with its analytic normal
  const I = g.index!.array as Uint32Array | Uint16Array, p = g.getAttribute('position'), n = g.getAttribute('normal');
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), F = new THREE.Vector3(), M = new THREE.Vector3();
  for (let q = 0; q < I.length; q += 3) {
    A.fromBufferAttribute(p, I[q]); B.fromBufferAttribute(p, I[q + 1]); C.fromBufferAttribute(p, I[q + 2]);
    F.subVectors(B, A).cross(M.subVectors(C, A));
    M.fromBufferAttribute(n, I[q]).add(B.fromBufferAttribute(n, I[q + 1])).add(C.fromBufferAttribute(n, I[q + 2]));
    if (F.dot(M) < 0) { const tmp = I[q + 1]; I[q + 1] = I[q + 2]; I[q + 2] = tmp; }
  }
  return g;
}

/** The same opening as a closed 3-D curve (x fixed, inset `i` toward the centre): the path for a TubeGeometry. */
export class RoundRectCurveX extends THREE.Curve<THREE.Vector3> {
  private P = new THREE.Vector2(); private N = new THREE.Vector2();
  constructor(private rr: RoundRectX, private x: number, private inset: number) { super(); }
  getPoint(t: number, out = new THREE.Vector3()) {
    this.rr.at(t, this.P, this.N);
    return out.set(this.x, this.P.y - this.N.y * this.inset, this.P.x - this.N.x * this.inset);
  }
}

/** Same in the end-wall plane: shape x → world x, y → world y; extruded towards +z. */
export function wallFrameZ(cx: number, cy: number, ohw: number, ohh: number, orr: number, ihw: number, ihh: number, ir: number, depth: number, bevel: number) {
  const s = roundRect(new THREE.Shape(), cx, cy, ohw, ohh, orr) as THREE.Shape;
  if (ihw > 0) s.holes.push(roundRect(new THREE.Path(), cx, cy, ihw, ihh, ir, true));
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 10 });
}
/** Lathe from [radius, height] pairs. */
export function lathe(pts: number[][], seg = 24) {
  return new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), seg);
}
