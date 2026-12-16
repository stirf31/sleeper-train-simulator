import type * as THREE from 'three';
import type { ArchetypeId, SocketKind } from '../../types/tokyoLighting';
import { GB, PART, octo, p2, pt, superellipse, ngon, scaleP, shiftP, type P2, type V3 } from './geom';
import { mansionGeo, tokyoGeo, tokyoSockets } from './archetypesTokyo';

/**
 * The eight procedural archetypes (+ a far-field silhouette atlas). Each is ONE merged parametric geometry
 * (rel × instance scale + abs metres, see geom.ts) instanced once per building; a few have two variants in an
 * atlas (the vertex shader collapses the module the instance does not use).
 * Local frame: +x = the face toward the line ("front"), y up from the street, z along the line.
 * `sockets(S)` returns mount planes in local metres for an instance of scale S = (W, H, D).
 */
export interface LocalSocket { kind: SocketKind; c: V3; n: V3; w: number; h: number }
export interface Archetype {
  id: ArchetypeId;
  code: number;
  geo: (variants?: number) => THREE.BufferGeometry;
  /** Mount planes clear of every protrusion by ≥ 0.5 m (flat wall portions only). */
  sockets: (S: V3, out: LocalSocket[], module: number) => void;
}
const P = PART;
const F = (x: number, y: number, z: number, w: number, h: number, kind: SocketKind = 'facade', n: V3 = [1, 0, 0]): LocalSocket => ({ kind, c: [x, y, z], n, w, h });

// ----------------------------------------------------------------- deco-arcology
const DECO_T: [number, number, number, number][] = [[0, 0.34, 0.5, 0.13], [0.34, 0.58, 0.4, 0.11], [0.58, 0.77, 0.29, 0.085], [0.77, 0.87, 0.2, 0.06]];
function decoGeo() {
  const g = new GB([36, 160, 36]);
  DECO_T.forEach(([y0, y1, h, ch], i) => {
    g.prism(octo(h, h, ch), [y0, 0], [y1, 0], P.WALL, {});
    // cornice (snow ledge) and a glowing trim band under it
    g.prism(octo(h, h, ch, 0.7, 0.7), [y1, -1.1], [y1, 0], P.METAL, { top: P.ROOF, bottom: P.METAL });
    g.prism(octo(h, h, ch, 0.3, 0.3), [y1, -2.6], [y1, -1.9], P.GLOW, {});
    if (i === 1) {
      // central pilasters on each face of tier 1, rising past the setback (deco fins)
      for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const lo = pt(ax * h, y0, az * h, ax ? Math.min(0, ax * 1.4) : -0.8, 0, az ? Math.min(0, az * 1.4) : -0.8);
        const hi = pt(ax * h, y1, az * h, ax ? Math.max(0, ax * 1.4) : 0.8, 9, az ? Math.max(0, az * 1.4) : 0.8);
        g.box(lo, hi, P.METAL, '-y');
      }
    }
  });
  // stepped crown with sunburst glazing, then the needle spire and its beacon
  g.loft(octo(0.2, 0.2, 0.06), [0.87, 0], octo(0.12, 0.12, 0.035), [0.935, 0], P.GLOW, {});
  g.loft(octo(0.12, 0.12, 0.035), [0.935, 0], octo(0.07, 0.07, 0.02), [0.955, 0], P.METAL, { top: P.ROOF });
  g.loft(ngon(4, 0.022, 0, 0, 0, 0, 0, Math.PI / 4), [0.95, 0], ngon(4, 0.002, 0, 0, 0, 0, 0, Math.PI / 4), [1.0, 0], P.METAL, {});
  g.boxAt([0, 0.985, 0], [0, 0, 0], [0.5, 0.6, 0.5], P.BEACON);
  return g.build();
}
function decoSockets(S: V3, out: LocalSocket[]) {
  const [W, H, D] = S, h0 = DECO_T[0];
  const top0 = h0[1] * H;
  // flat front of the chamfered tier 0, below the glow band / cornice (top0 − 2.6) with 0.5 m clearance
  const M = Math.min(top0 - 3.6, 42);
  out.push(F(W * 0.5, M / 2 + 2.5, 0, D * (1 - 2 * h0[3]) - 1, M - 5));
  // setback terrace in front of tier 1 (roof billboards / beacons)
  const fx = (0.5 + 0.4) / 2 * W;
  out.push(F(fx, top0, 0, D * 0.55, W * 0.08, 'roof', [0, 1, 0]));
  // tier-1 face above the terrace (big screens)
  // tier-1 face beside its central pilaster (|z| ≤ 0.8 + 1.4 m) and inside the chamfers (|z| ≤ 0.29 D)
  out.push(F(W * 0.4, top0 + (DECO_T[1][1] - DECO_T[1][0]) * H * 0.5, D * 0.19, D * 0.16 - 1, (DECO_T[1][1] - DECO_T[1][0]) * H * 0.7));
}

// ----------------------------------------------------------------- zakkyo-pencil (2 variants)
function zakkyoGeo(variants = 2) {
  const g = new GB([18, 40, 10]);
  for (let m = 0; m < variants; m++) {
    g.module = m;
    const top = m ? 0.8 : 0.86;
    g.box(pt(-0.5, 0, -0.5), pt(0.5, top, 0.5), P.WALL, '-y', { '+y': P.ROOF });
    // zoning slant: upper floors step back from the street
    g.box(pt(-0.5, top, -0.5), pt(m ? 0.05 : 0.2, 1.0, 0.5), P.WALL, '-y', { '+y': P.ROOF });
    if (m) g.box(pt(-0.5, top, -0.5, 0, 0, 0), pt(-0.15, 1.0, 0.5, 0, 3.2, 0), P.WALL, '-y', { '+y': P.ROOF });
    // exterior fire stair against the +z wall (variant 1: against the -z wall, nearer the front)
    const sz = m ? -1 : 1, xr = m ? 0.32 : 0.2, x0 = -1.6, x1 = 1.6, z0 = 0.05, z1 = 1.45;
    const Z = (a: number) => sz * a;
    for (const xa of [x0, x1]) g.box(pt(xr, 0, sz * 0.5, xa - 0.08, 0, Math.min(Z(z1 - 0.08), Z(z1))), pt(xr, top, sz * 0.5, xa + 0.08, 0, Math.max(Z(z1 - 0.08), Z(z1))), P.STAIR, sz > 0 ? '-y+y-z' : '-y+y+z');
    const N = 8;
    for (let i = 0; i < N; i++) {
      const ya = (i / N) * top, yb = ((i + 1) / N) * top;
      const [xa, xb] = i % 2 ? [x1, x0] : [x0, x1];
      const q = (x: number, y: number, z: number, dy: number) => pt(xr, y, sz * 0.5, x, dy, Z(z));
      g.face([q(xa, ya, z0, 0.12), q(xb, yb, z0, -0.25), q(xb, yb, z1, -0.25), q(xa, ya, z1, 0.12)], P.STAIR, [0, 1, 0]);
      g.face([q(xa, ya, z0, -0.05), q(xb, yb, z0, -0.42), q(xb, yb, z1, -0.42), q(xa, ya, z1, -0.05)], P.STAIR, [0, -1, 0]);
      // landing (a slab seen from above and below as one double quad)
      const la = (i % 2 ? x0 : x1) - (i % 2 ? 0.9 : 0), lb = (i % 2 ? x0 : x1) + (i % 2 ? 0 : 0.9);
      g.face([q(la, yb, z0, -0.25), q(lb, yb, z0, -0.25), q(lb, yb, z1, -0.25), q(la, yb, z1, -0.25)], P.STAIR, [0, 1, 0]);
    }
    // outer railing screen (zigzag rails drawn + cut out in the shader)
    g.face([pt(xr, 0, sz * 0.5, x0 - 0.9, 0, Z(z1)), pt(xr, 0, sz * 0.5, x1 + 0.9, 0, Z(z1)), pt(xr, top, sz * 0.5, x1 + 0.9, 1.1, Z(z1)), pt(xr, top, sz * 0.5, x0 - 0.9, 1.1, Z(z1))], P.RAIL, [0, 0, sz],
      [[0, 0], [1, 0], [1, 1], [0, 1]]);
    // clustered AC condensers on the opposite side wall and under the front windows
    const rnd = mul(7 + m);
    for (let i = 0; i < 5; i++) {
      const yr = 0.14 + rnd() * (top - 0.2), xr2 = -0.4 + rnd() * 0.75;
      g.boxAt([xr2, yr, -sz * 0.5], [0, 0, -sz * 0.19], [0.42, 0.3, 0.18], P.AC, sz > 0 ? '+z-y' : '-z-y');
    }
  }
  return g.build();
}
function zakkyoSockets(S: V3, out: LocalSocket[], module: number) {
  const [W, H, D] = S;
  const top = (module ? 0.8 : 0.86) * H;
  // the front face carries nothing (stairs / AC are on the side walls); 0.5 m margins at the edges and the slant
  out.push(F(W * 0.5, (top + 3.6) / 2 - 0.25, 0, D - 1.0, top - 4.6));
  const x0 = module ? 0.05 : 0.2;
  out.push(F(W * (x0 + 0.5) / 2, top, 0, D - 1, W * (0.5 - x0) - 1, 'roof', [0, 1, 0]));
  // rooftop billboard behind the slant, facing the line (most pencils carry one in real Shinjuku)
  out.push(F(-W * 0.3, H + 0.8, 0, Math.min(D * 0.95, 12), Math.min(D * 0.4, H * 0.35, 5), 'billboard'));
}

// ----------------------------------------------------------------- brutalist-mega
function brutalGeo() {
  const g = new GB([40, 80, 50]);
  g.box(pt(-0.5, 0, -0.5), pt(0.15, 0.3, 0.5), P.WALL, '-y', { '+y': P.ROOF });
  g.box(pt(-0.45, 0.3, -0.45), pt(0.1, 0.36, 0.45), P.METAL, '-y+y');
  g.box(pt(-0.5, 0.36, -0.5), pt(0.5, 0.92, 0.5), P.WALL, '', { '+y': P.ROOF, '-y': P.SOLID });
  g.box(pt(-0.42, 0.92, -0.46), pt(0.28, 1.0, 0.46), P.SOLID, '-y', { '+y': P.ROOF });
  // vertical ribs: 9 on the cantilevered front, 4 on each side
  for (let i = 0; i < 9; i++) {
    const z = -0.45 + i * 0.1125;
    g.box(pt(0.5, 0.36, z, 0, -1.4, -0.5), pt(0.5, 0.92, z, 1.9, 1.2, 0.5), P.RIBS, '-x');
  }
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
    const x = -0.4 + i * 0.25;
    g.box(pt(x, 0.36, s * 0.5, -0.5, -1.4, s > 0 ? 0 : -1.4), pt(x, 0.92, s * 0.5, 0.5, 1.2, s > 0 ? 1.4 : 0), P.RIBS, s > 0 ? '-z' : '+z');
  }
  // raking corbels carrying the cantilever
  for (const zr of [-0.36, 0, 0.36]) {
    const A = (dz: number) => pt(0.15, 0.1, zr, 0, 0, dz), B = (dz: number) => pt(0.15, 0.36, zr, 0, 0, dz), C = (dz: number) => pt(0.47, 0.36, zr, 0, 0, dz);
    g.face([A(-1.2), B(-1.2), C(-1.2)], P.SOLID, [0, 0, -1]);
    g.face([A(1.2), B(1.2), C(1.2)], P.SOLID, [0, 0, 1]);
    g.face([A(-1.2), C(-1.2), C(1.2), A(1.2)], P.SOLID, [1, -1, 0]);
  }
  return g.build();
}
function brutalSockets(S: V3, out: LocalSocket[]) {
  const [W, H, D] = S;
  // podium front between the three raking corbels (z = 0, ±0.36 D, ±1.2 m) — two bays, 0.5 m clear
  const bw = 0.36 * D - 3.4;
  for (const s of [-1, 1]) {
    out.push(F(W * 0.15, (0.3 * H) / 2 + 1.25, s * 0.18 * D, bw, 0.3 * H - 4));
    out.push(F(W * 0.31, 0.36 * H, s * 0.18 * D, bw, W * 0.2, 'arch', [0, -1, 0]));
  }
  out.push(F(-W * 0.07, H, 0, D * 0.3, W * 0.55, 'roof', [0, 1, 0]));
}

// ----------------------------------------------------------------- glass-monolith (twisted in the vertex shader)
function glassGeo() {
  const g = new GB([36, 240, 52]);
  const plan = superellipse(0.5, 0.5, 3.4, 20);
  const inset = scaleP(plan, 0.86);
  const seg: [number, number, P2[]][] = [[0, 0.3, plan], [0.3, 0.34, inset], [0.34, 0.62, plan], [0.62, 0.66, inset]];
  for (const [y0, y1, p] of seg) g.prism(p, [y0, 0], [y1, 0], p === plan ? P.GLASS : P.GARDEN, {});
  for (const y of [0.3, 0.62]) { annulus(g, plan, inset, y, 1, P.ROOF); annulus(g, plan, inset, y + 0.04, -1, P.SOLID); }
  const top = scaleP(plan, 0.84);
  g.loft(plan, [0.66, 0], top, [0.9, 0], P.GLASS, {});
  // sheared crown: a sloped glass roof rising toward the front
  const yOf = (q: P2) => 0.915 + 0.075 * (q.rx / 0.42 + 1) / 2;
  const n = top.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = top[i], b = top[j];
    g.face([pt(a.rx, 0.9, a.rz), pt(b.rx, 0.9, b.rz), pt(b.rx, yOf(b), b.rz), pt(a.rx, yOf(a), a.rz)], P.GLASS, [a.rx + b.rx, 0, a.rz + b.rz]);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = top[i], b = top[j];
    g.face([pt(a.rx, yOf(a), a.rz), pt(b.rx, yOf(b), b.rz), pt(0, yOf(p2(0, 0)), 0)], P.ROOF, [-0.3, 1, 0]);
  }
  // titanium spines at the narrow ends + a light blade along the crown edge
  for (const s of [-1, 1]) g.box(pt(0, 0, s * 0.5, -0.9, 0, s > 0 ? -0.6 : -2.8), pt(0, 0.95, s * 0.5, 0.9, 0, s > 0 ? 2.8 : 0.6), P.METAL, '-y');
  return g.build();
}
function annulus(g: GB, outer: P2[], inner: P2[], y: number, dir: 1 | -1, part: number) {
  const n = outer.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    g.face([pt(outer[i].rx, y, outer[i].rz), pt(outer[j].rx, y, outer[j].rz), pt(inner[j].rx, y, inner[j].rz), pt(inner[i].rx, y, inner[i].rz)], part, [0, dir, 0]);
  }
}
function glassSockets(S: V3, out: LocalSocket[]) {
  const [W, H, D] = S;
  // the near-flat nose of the squircle, below the twist onset (0.2 H) so the plane stays flush
  const h = Math.min(26, 0.2 * H - 6);
  out.push(F(W * 0.5, 5 + h / 2, 0, D * 0.3, h));
  out.push(F(W * 0.5 + 9, 0, 0, D * 0.8, 14, 'plaza', [0, 1, 0]));
}

// ----------------------------------------------------------------- energy-pylon (Kardashev III tether base)
const PY = [[0, 8, 0.17], [0.06, 0, 0.15], [0.18, 0, 0.11], [0.45, 0, 0.075], [0.75, 0, 0.05], [1.0, 0, 0.032]];
function pylonGeo() {
  const g = new GB([160, 1600, 160]);
  g.prism(octo(0.5, 0.5, 0.15), [0, 0], [0, 8], P.SOLID, { top: P.ROOF });
  const oc = (r: number) => octo(r, r, r * 0.29);
  for (let i = 0; i + 1 < PY.length; i++) {
    const [y0, a0, r0] = PY[i], [y1, a1, r1] = PY[i + 1];
    g.loft(oc(r0), [y0, a0], oc(r1), [y1, a1], P.CONDUIT, i + 2 === PY.length ? { top: P.GLOW } : {});
  }
  for (const [y, r] of [[0.06, 0.19], [0.18, 0.135], [0.45, 0.095], [0.75, 0.065]]) g.prism(oc(r), [y, -14], [y, 0], P.METAL, { top: P.ROOF, bottom: P.GLOW });
  // truss buttresses (cardinal) and upper corbels
  const butt = (ri: number, ro: number, yb: number, yba: number, rt: number, yt: number, t: number) => {
    for (const [cx, cz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const at = (r: number, y: number, ya: number, s: number) => pt(cx * r - cz * s * t, y, cz * r + cx * s * t, 0, ya, 0);
      const side: V3 = [-cz, 0, cx];
      g.face([at(ri, yb, yba, 1), at(ro, yb, yba, 1), at(rt, yt, 0, 1)], P.TRUSS, side);
      g.face([at(ri, yb, yba, -1), at(ro, yb, yba, -1), at(rt, yt, 0, -1)], P.TRUSS, [-side[0], 0, -side[2]]);
      g.face([at(ro, yb, yba, -1), at(ro, yb, yba, 1), at(rt, yt, 0, 1), at(rt, yt, 0, -1)], P.TRUSS, [cx, 0.6, cz]);
    }
  };
  butt(0.15, 0.5, 0, 8, 0.115, 0.2, 0.03);
  butt(0.12, 0.24, 0.18, 0, 0.078, 0.44, 0.018);
  return g.build();
}
function pylonSockets(S: V3, out: LocalSocket[]) {
  const [W, , D] = S;
  out.push(F(W * 0.33, 8, D * 0.33, W * 0.14, W * 0.14, 'plaza', [0, 1, 0]));
  out.push(F(W * 0.33, 8, -D * 0.33, W * 0.14, W * 0.14, 'plaza', [0, 1, 0]));
}

// ----------------------------------------------------------------- capsule-stack (metabolist)
function capsuleGeo() {
  const g = new GB([20, 54, 22]);
  g.box(pt(-0.5, 0, -0.5), pt(0.5, 0, 0.5, 0, 6, 0), P.WALL, '-y', { '+y': P.ROOF });
  const cores: [number, number, number][] = [[-0.42, -0.08, 1.0], [0.08, 0.42, 0.86]];
  for (const [z0, z1, top] of cores) g.box(pt(-0.2, 0, z0, 0, 6, 0), pt(0.12, top, z1), P.SOLID, '-y', { '+y': P.ROOF });
  for (const y of [0.32, 0.62]) g.box(pt(-0.16, y, -0.08), pt(0.08, y, 0.08, 0, 2.6, 0), P.GLASS, '');
  const rnd = mul(31);
  cores.forEach(([z0, z1, top], ci) => {
    const zc = (z0 + z1) / 2, out = ci ? 1 : -1;
    const levels = Math.floor((0.86 * 44 - 7) / 2.55);
    const faces: [V3, V3, number][] = [[[0.12, 0, zc], [1, 0, 0], 0], [[-0.2, 0, zc], [-1, 0, 0], 0], [[-0.04, 0, out > 0 ? z1 : z0], [0, 0, out], 1]];
    void top;
    for (let i = 0; i < levels; i++) {
      for (const [a, n] of faces) {
        if (rnd() < 0.18) continue;
        const off = (i % 2 ? 1.3 : -1.3) + (rnd() - 0.5) * 0.4;
        const c: V3 = [n[0] * 2.05 + (n[0] ? 0 : off), 6.6 + i * 2.55 + 1.15, n[2] * 2.05 + (n[2] ? 0 : off)];
        const half: V3 = [n[0] ? 2.0 : 1.2, 1.1, n[2] ? 2.0 : 1.2];
        const back = n[0] > 0 ? '-x' : n[0] < 0 ? '+x' : n[2] > 0 ? '-z' : '+z';
        const front = n[0] > 0 ? '+x' : n[0] < 0 ? '-x' : n[2] > 0 ? '+z' : '-z';
        g.boxAt(a, c, half, P.CAPSULE, back + '-y', { [front]: P.CAPWIN });
      }
    }
  });
  g.box(pt(-0.16, 1.0, -0.38), pt(0.08, 1.0, -0.12, 0, 3.5, 0), P.METAL, '-y', { '+y': P.ROOF });
  return g.build();
}
function capsuleSockets(S: V3, out: LocalSocket[]) {
  const [W, , D] = S;
  out.push(F(W * 0.5, 3.3, 0, D - 1, 4.4));
  out.push(F(W * 0.42, 6, 0, D * 0.9, W * 0.12, 'roof', [0, 1, 0]));
}

// ----------------------------------------------------------------- temple-podium (temple under a cantilevered tower)
function roof(g: GB, x0: number, x1: number, hz: number, over: number, y0: number, y1: number, y2: number, lift: number, rx0: number, rx1: number, rhz: number) {
  // eave ring (corners swept up), a mid ring (concave curve), ridge ring
  const ring = (a0: number, a1: number, z: number, ab: number, y: number, l: number) => [
    { q: p2(a1, -z, ab, -ab), y: y + l }, { q: p2(a1, z, ab, ab), y: y + l }, { q: p2(a0, z, -ab, ab), y: y + l }, { q: p2(a0, -z, -ab, -ab), y: y + l },
  ];
  const eave = ring(x0, x1, hz, over, y0, lift), mid = ring(x0 + (rx0 - x0) * 0.35, x1 + (rx1 - x1) * 0.35, hz + (rhz - hz) * 0.35, over * 0.45, y0 + (y1 - y0) * 0.45, lift * 0.3);
  const ridge = ring(rx0, rx1, rhz, 0, y1, 0);
  const band = (A: typeof eave, B: typeof eave) => {
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const q = (e: (typeof eave)[0]) => pt(e.q.rx, 0, e.q.rz, e.q.ax, e.y, e.q.az);
      const mx = (A[i].q.rx + A[j].q.rx) / 2, mz = (A[i].q.rz + A[j].q.rz) / 2;
      g.face([q(A[i]), q(A[j]), q(B[j]), q(B[i])], P.TROOF, [mx - (x0 + x1) / 2, 0.8, mz]);
    }
  };
  band(eave, mid); band(mid, ridge);
  // eave underside
  g.face(eave.map((e) => pt(e.q.rx, 0, e.q.rz, e.q.ax, e.y - 0.35, e.q.az)), P.TWALL, [0, -1, 0]);
  // ridge: a hip ridge cap up to y2
  const top = ridge.map((e) => pt(e.q.rx, 0, e.q.rz, 0, y1, 0));
  const rc = pt((rx0 + rx1) / 2, 0, 0, 0, y2, 0);
  for (let i = 0; i < 4; i++) g.face([top[i], top[(i + 1) % 4], rc], P.TROOF, [i === 0 ? 1 : i === 2 ? -1 : 0, 1, i === 1 ? 1 : i === 3 ? -1 : 0]);
}
function templeGeo() {
  const g = new GB([44, 140, 44]);
  g.box(pt(-0.05, 0, -0.42), pt(0.5, 0, 0.42, 0, 1.6, 0), P.STONE, '-y', { '+y': P.ROOF });
  g.box(pt(0.0, 0, -0.36, 0, 1.6, 0), pt(0.44, 0, 0.36, 0, 7.5, 0), P.TWALL, '-y+y');
  roof(g, 0.0, 0.44, 0.36, 3.0, 7.5, 11.2, 12.0, 1.1, 0.12, 0.32, 0.2);
  g.box(pt(0.12, 0, -0.18, 0, 11.0, 0), pt(0.32, 0, 0.18, 0, 14.0, 0), P.TWALL, '-y+y');
  roof(g, 0.12, 0.32, 0.18, 2.2, 14.0, 16.8, 17.6, 0.8, 0.19, 0.25, 0.07);
  // torii in the forecourt
  for (const z of [-3.1, 3.1]) g.boxAt([0.5, 0, 0], [5.5, 3.3, z], [0.28, 3.3, 0.28], P.VERMIL, '-y');
  g.boxAt([0.5, 0, 0], [5.5, 6.85, 0], [0.4, 0.22, 4.4], P.VERMIL);
  g.boxAt([0.5, 0, 0], [5.5, 5.7, 0], [0.18, 0.16, 3.5], P.VERMIL);
  // the modern tower behind and its cantilever hovering over the temple roofs
  g.prism(octo(0.22, 0.42, 0.05, 0, 0).map((q) => p2(q.rx - 0.28, q.rz)), [0, 0], [0.45, 0], P.WALL, {});
  g.prism(octo(0.45, 0.4, 0.06).map((q) => p2(q.rx - 0.05, q.rz)), [0.45, 0], [0.97, 0], P.WALL, { bottom: P.SOLID });
  g.prism(octo(0.45, 0.4, 0.06, 0.4, 0.4).map((q) => p2(q.rx - 0.05, q.rz, q.ax, q.az)), [0.45, -0.8], [0.45, 0.6], P.GLOW, { bottom: P.GLOW });
  g.prism(octo(0.3, 0.3, 0.05).map((q) => p2(q.rx - 0.12, q.rz)), [0.97, 0], [1.0, 0], P.METAL, { top: P.ROOF });
  return g.build();
}
function templeSockets(S: V3, out: LocalSocket[]) {
  const [W, H, D] = S;
  out.push(F(W * 0.5 + 12, 0, 0, D * 0.7, 9, 'plaza', [0, 1, 0]));
  out.push(F(W * 0.4, 0.45 * H + (0.52 * H) * 0.3, 0, D * 0.6, 0.52 * H * 0.4));
  out.push(F(W * 0.25, 0.45 * H, 0, D * 0.6, W * 0.24, 'arch', [0, -1, 0]));
}

// ----------------------------------------------------------------- infrastructure atlas
export const INFRA = { BOX: 0, DECK: 1, PIER: 2, GANTRY: 3, QUAY: 4, GUIDE: 0, TRAY: 6, POD: 7 } as const;
function infraGeo() {
  const g = new GB([20, 10, 20]);
  g.module = INFRA.BOX; g.box(pt(-0.5, 0, -0.5), pt(0.5, 1, 0.5), P.INFRA, '', { '+y': P.ROOF });
  g.module = INFRA.DECK;
  g.box(pt(-0.5, 0.35, -0.5), pt(0.5, 1, 0.5), P.INFRA, '', { '+y': P.ROOF });
  for (const s of [-1, 1]) {
    g.box(pt(s * 0.5, 1, -0.5, s > 0 ? -0.45 : 0, 0, 0), pt(s * 0.5, 1, 0.5, s > 0 ? 0 : 0.45, 1.15, 0), P.INFRA, '-y', { '+y': P.ROOF });
    g.box(pt(s * 0.25, 0, -0.5, -0.45, 0, 0), pt(s * 0.25, 0.35, 0.5, 0.45, 0, 0), P.METAL, '+y');
  }
  g.module = INFRA.PIER;
  const col = octo(0.09, 0.2, 0.03);
  g.prism(col, [0, 0], [1, -2.6], P.INFRA, {});
  g.loft(col, [1, -2.6], octo(0.5, 0.25, 0.02), [1, -1.2], P.INFRA, {});
  g.prism(octo(0.5, 0.25, 0.02), [1, -1.2], [1, 0], P.INFRA, { top: P.ROOF });
  g.module = INFRA.GANTRY;
  for (const s of [-1, 1]) g.box(pt(s * 0.5, 0, 0, s > 0 ? -0.8 : 0, 0, -0.4), pt(s * 0.5, 1, 0, s > 0 ? 0 : 0.8, 0, 0.4), P.METAL, '-y');
  g.box(pt(-0.5, 1, 0, 0, -1.7, -0.7), pt(0.5, 1, 0, 0, 0, 0.7), P.TRUSS, '', { '+y': P.ROOF });
  g.module = INFRA.QUAY;
  g.box(pt(-0.5, 0, -0.5), pt(0.5, 1, 0.5, 0, -0.3, 0), P.STONE, '');
  g.box(pt(-0.5, 1, -0.5, -0.3, -0.3, 0), pt(0.5, 1, 0.5, 0.3, 0, 0), P.STONE, '', { '+y': P.ROOF });
  g.module = INFRA.TRAY;
  g.box(pt(-0.5, 0, -0.5), pt(0.5, 0.2, 0.5), P.METAL, '');
  g.box(pt(-0.4, 0.2, -0.5), pt(0.4, 0.75, 0.5), P.PIPE, '-y');
  g.module = INFRA.POD;
  g.box(pt(-0.5, 0.1, -0.5), pt(0.5, 1, 0.5), P.GLASS, '', { '+y': P.ROOF });
  return g.build();
}

// ----------------------------------------------------------------- far-field silhouette atlas
function farGeo() {
  const g = new GB([60, 300, 60]);
  g.module = 0;
  [[0, 0.45, 0.5], [0.45, 0.72, 0.36], [0.72, 0.9, 0.24]].forEach(([a, b, r]) => g.prism(octo(r, r, r * 0.27), [a, 0], [b, 0], P.WALL, { top: P.ROOF }));
  g.fan(octo(0.1, 0.1, 0.03), [0.9, 0], p2(0, 0), P.METAL, 1, [1.0, 0]);
  g.module = 1;
  const pl = superellipse(0.5, 0.42, 3, 12);
  g.loft(pl, [0, 0], scaleP(pl, 0.9), [0.55, 0], P.GLASS, {});
  g.loft(scaleP(pl, 0.9), [0.55, 0], scaleP(pl, 0.78), [0.88, 0], P.GLASS, {});
  g.fan(scaleP(pl, 0.78), [0.88, 0], p2(-0.2, 0), P.ROOF, 1, [1.0, 0]);
  g.module = 2;
  g.box(pt(-0.5, 0, -0.5), pt(0.15, 0.4, 0.5), P.WALL, '-y', { '+y': P.ROOF });
  g.box(pt(-0.5, 0.4, -0.45), pt(0.5, 0.82, 0.45), P.WALL, '', { '+y': P.ROOF });
  g.module = 3;
  g.prism(shiftP(octo(0.2, 0.2, 0.06), -0.25, 0), [0, 0], [1, 0], P.WALL, { top: P.ROOF });
  g.prism(shiftP(octo(0.18, 0.18, 0.05), 0.26, 0.1), [0, 0], [0.72, 0], P.WALL, { top: P.ROOF });
  g.box(pt(-0.1, 0.5, -0.06), pt(0.1, 0.54, 0.06), P.GLOW, '');
  return g.build();
}

/** Deterministic tiny RNG for geometry layout (the geometry is shared by every instance). */
function mul(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const none = () => {};

/** Archetype table; `code` is written per instance (aI.y) and drives the facade style. */
export const ARCH = {
  deco: { id: 'deco-arcology', code: 0, geo: decoGeo, sockets: decoSockets },
  zakkyo: { id: 'zakkyo-pencil', code: 1, geo: zakkyoGeo, sockets: zakkyoSockets },
  brutal: { id: 'brutalist-mega', code: 2, geo: brutalGeo, sockets: brutalSockets },
  glass: { id: 'glass-monolith', code: 3, geo: glassGeo, sockets: glassSockets },
  pylon: { id: 'energy-pylon', code: 4, geo: pylonGeo, sockets: pylonSockets },
  infra: { id: 'infrastructure', code: 5, geo: infraGeo, sockets: none },
  capsule: { id: 'capsule-stack', code: 6, geo: capsuleGeo, sockets: capsuleSockets },
  temple: { id: 'temple-podium', code: 7, geo: templeGeo, sockets: templeSockets },
  far: { id: 'far-field', code: 8, geo: farGeo, sockets: none },
  real: { id: 'tokyo-present', code: 11, geo: tokyoGeo, sockets: tokyoSockets },
  mansion: { id: 'tokyo-mansion', code: 11, geo: mansionGeo, sockets: tokyoSockets },
} satisfies Record<string, Archetype>;
export type ArchKey = keyof typeof ARCH;
