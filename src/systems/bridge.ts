import * as THREE from 'three';
import { placePieces, type Kit } from './kit';

/**
 * Hero set piece: a tall steel deck-arch railway viaduct over a deep river gorge (Garabit / Müngsten lineage).
 *
 * Everything is emitted as flat-shaded, non-indexed geometry (position / normal / color) and merged per
 * material, so the whole bridge costs at most three draw calls (steel, concrete, lamps). Members are cheap
 * hexahedra (8 corners → 6 quads, end caps optional) generated straight into typed arrays — no per-member
 * BufferGeometry allocations. Long members that run along the track are segmented (≤ 6 m) so the caller's
 * world-bend vertex transform can curve them.
 *
 * Local conventions: +Y up, track along Z, the train arrives from +Z at rim A (z = 0) and leaves at rim B
 * (z = -length). The corridor |x| < 1.75, y > deckY is left empty for the caller's rails, sleepers and train.
 */

export interface BridgeSpec {
  /** Deck runs from local z = 0 (rim A, where the train arrives from +z) to z = -length (rim B). */
  length: number;
  /** Top of the deck slab directly under the sleepers (sleepers sit at y≈-0.235, rails top at y=0). Use -0.32. */
  deckY: number;
  /** Arch springing points on the gorge walls, local coords (x = 0 centreline). springA.z > springB.z. */
  springA: { z: number; y: number };
  springB: { z: number; y: number };
  /** Terrain height (local x, local z) — use it to found approach piers / abutments on the ground. */
  ground: (x: number, z: number) => number;
}
export interface BridgeMaterials {
  steel: THREE.Material; concrete: THREE.Material; lamp: THREE.Material;
  /** Near-track kit: the deck railings become bevelled Blender bays (posts, round rails, toe plates). */
  kit?: { kit: Kit; material: THREE.Material } | null;
}
export interface BridgeParts {
  group: THREE.Group;
  /** local positions of small warm/red warning lamps (optional, for light pools) */
  lamps: THREE.Vector3[];
}

// ---------------------------------------------------------------- geometry accumulator

type P = [number, number, number];

class Acc {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];

  tri(a: P, b: P, c: P, n: P, k: THREE.Color) {
    for (const v of [a, b, c]) {
      this.pos.push(v[0], v[1], v[2]);
      this.nor.push(n[0], n[1], n[2]);
      this.col.push(k.r, k.g, k.b);
    }
  }

  /** Planar-ish quad; winding is fixed up so the normal points away from `inside`. */
  quad(a: P, b: P, c: P, d: P, inside: P, k: THREE.Color) {
    // normal from the diagonals (robust for slightly non-planar quads)
    const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2];
    const vx = d[0] - b[0], vy = d[1] - b[1], vz = d[2] - b[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l; ny /= l; nz /= l;
    const fx = (a[0] + b[0] + c[0] + d[0]) / 4 - inside[0];
    const fy = (a[1] + b[1] + c[1] + d[1]) / 4 - inside[1];
    const fz = (a[2] + b[2] + c[2] + d[2]) / 4 - inside[2];
    if (nx * fx + ny * fy + nz * fz < 0) {
      const n: P = [-nx, -ny, -nz];
      this.tri(a, c, b, n, k);
      this.tri(a, d, c, n, k);
    } else {
      const n: P = [nx, ny, nz];
      this.tri(a, b, c, n, k);
      this.tri(a, c, d, n, k);
    }
  }

  /** Single triangle, wound to face away from `inside`. */
  facet(a: P, b: P, c: P, inside: P, k: THREE.Color) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const d = nx * (a[0] - inside[0]) + ny * (a[1] - inside[1]) + nz * (a[2] - inside[2]);
    if (d < 0) this.tri(a, c, b, [-nx, -ny, -nz], k);
    else this.tri(a, b, c, [nx, ny, nz], k);
  }

  /** Hexahedron: s0..s3 = start face ring, e0..e3 = matching end face ring. */
  hexa(s: P[], e: P[], k: THREE.Color, capStart = true, capEnd = true) {
    const c: P = [0, 0, 0];
    for (const v of [...s, ...e]) { c[0] += v[0] / 8; c[1] += v[1] / 8; c[2] += v[2] / 8; }
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) & 3;
      this.quad(s[i], s[j], e[j], e[i], c, k);
    }
    if (capStart) this.quad(s[0], s[1], s[2], s[3], c, k);
    if (capEnd) this.quad(e[0], e[1], e[2], e[3], c, k);
  }

  /**
   * Rectangular member from a to b. `w` is the width along the side axis (horizontal where possible),
   * `h` the height along the member's "up" axis. Optional end sizes make a tapered member.
   */
  beam(a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, k: THREE.Color, caps = true, w1 = w, h1 = h) {
    const dir = _d.subVectors(b, a);
    if (dir.lengthSq() < 1e-8) return;
    dir.normalize();
    const hint = Math.abs(dir.y) > 0.7 ? _z : _y; // near-vertical members: width runs along x
    const side = _s.crossVectors(dir, hint).normalize();
    const up = _u.crossVectors(side, dir).normalize();
    const ring = (o: THREE.Vector3, ww: number, hh: number): P[] => {
      const r: P[] = [];
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        r.push([
          o.x + side.x * sx * ww / 2 + up.x * sy * hh / 2,
          o.y + side.y * sx * ww / 2 + up.y * sy * hh / 2,
          o.z + side.z * sx * ww / 2 + up.z * sy * hh / 2,
        ]);
      }
      return r;
    };
    this.hexa(ring(a, w, h), ring(b, w1, h1), k, caps, caps);
  }

  /** Axis-aligned box from min/max corners. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, k: THREE.Color, caps = true) {
    this.hexa(
      [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]],
      [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
      k, caps, caps,
    );
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

const _d = new THREE.Vector3(), _s = new THREE.Vector3(), _u = new THREE.Vector3();
const _z = new THREE.Vector3(0, 0, 1), _y = new THREE.Vector3(0, 1, 0);
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- builder

export function buildArchBridge(spec: BridgeSpec, mats: BridgeMaterials): BridgeParts {
  const { length: L, deckY, springA, springB, ground } = spec;
  const R = rng(0xb41d6e);
  const steel = new Acc(), conc = new Acc(), lamp = new Acc();

  // palette — weathered steel: dark rust-grey with per-member drift; pale board-marked concrete
  const steelA = new THREE.Color('#4a4644'), steelB = new THREE.Color('#6e4a38');
  const steelCol = (bias = 0) => {
    const c = steelA.clone().lerp(steelB, Math.min(1, Math.max(0, 0.35 + bias + (R() - 0.5) * 0.45)));
    return c.multiplyScalar(0.88 + R() * 0.22);
  };
  const concBase = new THREE.Color('#b4afa5');
  const concCol = (v = 0) => concBase.clone().multiplyScalar(0.86 + v + R() * 0.12).lerp(new THREE.Color('#9c968b'), R() * 0.25);

  // ---------------------------------------------------------------- deck levels
  const SLAB = 0.3, GIRDER = 1.6;
  const slabBot = deckY - SLAB;
  const girderBot = slabBot - GIRDER;
  const XG = 2.2; // edge girder centreline
  const XRAIL = 2.75, XSLAB = 3.05;
  const CAP = 1.1; // steel cap beam depth at spandrel bents
  const capBot = girderBot - CAP;

  // ---------------------------------------------------------------- arch geometry
  const zA = springA.z, yA = springA.y, zB = springB.z, yB = springB.y;
  const D_SPRING = 7.2, D_CROWN = 3.0;
  const X_SPRING = 11, X_CROWN = 4;
  const crownTop = girderBot - 0.35; // rib top chord just under the girders
  const rise = crownTop - D_CROWN / 2 - (yA + yB) / 2;
  const q = (t: number) => (2 * t - 1) * (2 * t - 1); // 1 at springings, 0 at crown
  const midZ = (t: number) => zA + (zB - zA) * t;
  const midY = (t: number) => yA + (yB - yA) * t + rise * 4 * t * (1 - t);
  const depth = (t: number) => D_CROWN + (D_SPRING - D_CROWN) * q(t);
  const leanX = (t: number) => X_CROWN + (X_SPRING - X_CROWN) * q(t);
  const halfW = (t: number) => 1.0 + 0.7 * q(t); // half-width of each rib box
  /** unit normal of the arch curve in the (z, y) plane, pointing up/outward */
  const normalZY = (t: number): [number, number] => {
    const tz = zB - zA, ty = (yB - yA) + rise * 4 * (1 - 2 * t);
    const l = Math.hypot(tz, ty);
    return [ty / l, -tz / l]; // (nz, ny); ny > 0 since tz < 0
  };
  const topAt = (t: number, s: number, side: number) => {
    const [nz, ny] = normalZY(t), d = depth(t) / 2;
    return V(s * leanX(t) + side * halfW(t), midY(t) + ny * d, midZ(t) + nz * d);
  };
  const botAt = (t: number, s: number, side: number) => {
    const [nz, ny] = normalZY(t), d = depth(t) / 2;
    return V(s * leanX(t) + side * halfW(t), midY(t) - ny * d, midZ(t) - nz * d);
  };
  /** rib top-chord centre height at a given z (between the two chord lines) */
  const tOfZ = (z: number) => (zA - z) / (zA - zB);

  // arc-length parametrisation so panels are evenly spaced along the rib
  const SAMPLES = 512;
  const cum: number[] = [0];
  for (let i = 1; i <= SAMPLES; i++) {
    const t0 = (i - 1) / SAMPLES, t1 = i / SAMPLES;
    cum.push(cum[i - 1] + Math.hypot(midZ(t1) - midZ(t0), midY(t1) - midY(t0)));
  }
  const arcLen = cum[SAMPLES];
  const tAtLen = (s: number) => {
    let lo = 0, hi = SAMPLES;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] < s) lo = m; else hi = m; }
    const f = (s - cum[lo]) / Math.max(1e-6, cum[hi] - cum[lo]);
    return (lo + f) / SAMPLES;
  };
  let N = Math.max(16, Math.round(arcLen / 8));
  if (N % 2) N++;
  const T: number[] = [];
  for (let i = 0; i <= N; i++) T.push(tAtLen((i / N) * arcLen));

  const CH = 0.95, POST = 0.5, DIAG = 0.42, TIE = 0.38;
  for (const s of [-1, 1]) {
    const ribTint = (R() - 0.5) * 0.1;
    for (let i = 0; i < N; i++) {
      const ta = T[i], tb = T[i + 1];
      const k = steelCol(ribTint);
      // four chords (continuous → no caps)
      for (const side of [-1, 1]) {
        steel.beam(topAt(ta, s, side), topAt(tb, s, side), CH, CH, k, false);
        steel.beam(botAt(ta, s, side), botAt(tb, s, side), CH, CH * 1.15, k, false);
      }
      // side-plane webs: N-truss, diagonals mirrored about the crown
      for (const side of [-1, 1]) {
        const kw = steelCol(ribTint + 0.05);
        steel.beam(botAt(ta, s, side), topAt(ta, s, side), POST, POST, kw);
        if (i < N / 2) steel.beam(botAt(ta, s, side), topAt(tb, s, side), DIAG, DIAG, kw);
        else steel.beam(topAt(ta, s, side), botAt(tb, s, side), DIAG, DIAG, kw);
      }
      // top / bottom plane ties + top-plane zig-zag
      steel.beam(topAt(ta, s, -1), topAt(ta, s, 1), TIE, TIE, k);
      steel.beam(botAt(ta, s, -1), botAt(ta, s, 1), TIE, TIE, k);
      if (i % 2 === 0) steel.beam(topAt(ta, s, -1), topAt(tb, s, 1), TIE * 0.8, TIE * 0.8, k);
      else steel.beam(topAt(ta, s, 1), topAt(tb, s, -1), TIE * 0.8, TIE * 0.8, k);
    }
    // closing post at the far springing
    for (const side of [-1, 1]) steel.beam(botAt(T[N], s, side), topAt(T[N], s, side), POST, POST, steelCol());
    steel.beam(topAt(T[N], s, -1), topAt(T[N], s, 1), TIE, TIE, steelCol());
  }

  // lateral bracing between the ribs: struts at every 2nd panel point (top + bottom chord level), X in between
  const BR = 0.5;
  for (let i = 2; i <= N - 2; i += 2) {
    const ta = T[i], tb = T[Math.min(N - 2, i + 2)];
    const kb = steelCol(-0.05);
    steel.beam(topAt(ta, -1, 1), topAt(ta, 1, -1), BR, BR, kb);
    steel.beam(botAt(ta, -1, 1), botAt(ta, 1, -1), BR * 0.9, BR * 0.9, kb);
    if (tb > ta) {
      steel.beam(topAt(ta, -1, 1), topAt(tb, 1, -1), BR * 0.8, BR * 0.8, kb);
      steel.beam(topAt(ta, 1, -1), topAt(tb, -1, 1), BR * 0.8, BR * 0.8, kb);
      steel.beam(botAt(ta, -1, 1), botAt(tb, 1, -1), BR * 0.7, BR * 0.7, kb);
      steel.beam(botAt(ta, 1, -1), botAt(tb, -1, 1), BR * 0.7, BR * 0.7, kb);
    }
  }

  // concrete skewbacks at the four springings: a thrust block keyed into the gorge wall, its underside
  // stepped down to the rock (per-corner), so it never floats whatever the wall slope is
  for (const [t, zOut] of [[0, 1], [1, -1]] as const) {
    for (const s of [-1, 1]) {
      const x = s * leanX(t), hw = halfW(t) + 1.4;
      const z = midZ(t), y = midY(t), d = depth(t);
      const zIn = z - zOut * 2.5, zBack = z + zOut * 10;
      const yTopIn = y + d / 2 + 0.6, yTopBack = y + d / 2 + 2.2;
      const g = (gx: number, gz: number, top: number) => Math.min(ground(gx, gz) - 3, top - d - 3);
      const k = concCol(-0.22);
      conc.hexa(
        [[x - hw, g(x - hw, zIn, yTopIn), zIn], [x + hw, g(x + hw, zIn, yTopIn), zIn], [x + hw, yTopIn, zIn], [x - hw, yTopIn, zIn]],
        [[x - hw - 1.5, g(x - hw - 1.5, zBack, yTopBack), zBack], [x + hw + 1.5, g(x + hw + 1.5, zBack, yTopBack), zBack], [x + hw + 1.5, yTopBack, zBack], [x - hw - 1.5, yTopBack, zBack]],
        k,
      );
    }
  }

  // ---------------------------------------------------------------- piers & spandrel bents (positions)
  const ABUT = 7; // abutment front face distance from each rim
  const zPierA = zA + 8, zPierB = zB - 8; // tall concrete piers just outside the springings
  const approach = (zFrom: number, zTo: number) => {
    // piers from zFrom (main pier) toward the abutment at zTo, ≤ 32 m spans, skipping ones that would be stubby
    const out: number[] = [];
    const spans = Math.max(1, Math.ceil(Math.abs(zTo - zFrom) / 32));
    for (let k = 0; k < spans; k++) {
      const z = zFrom + (zTo - zFrom) * (k / spans);
      if (girderBot - ground(0, z) > 4 || k === 0) out.push(z);
    }
    return out;
  };
  const piers = [...approach(zPierA, -ABUT), ...approach(zPierB, -L + ABUT)];

  const bents: number[] = [];
  {
    const span = zPierA - zPierB;
    const n = Math.max(2, Math.round(span / 18));
    for (let k = 1; k < n; k++) bents.push(zPierA - (span * k) / n);
  }

  // ---------------------------------------------------------------- spandrel bents (steel trestles on the ribs)
  const XHEAD = 3.3, COL = 1.05, LEVEL = 22;
  for (const z of bents) {
    const t = Math.min(1, Math.max(0, tOfZ(z)));
    const ribTop = (topAt(t, 1, 0).y) - 0.2; // centre of rib top (both chords share y)
    const xr = leanX(t), hw = halfW(t);
    const k = steelCol(0.05);
    const h = capBot - ribTop;
    if (h > 1.2) {
      // paired battered columns: wide at the foot (straddling both top chords), slim under the cap
      // paired battered columns (slightly flared at the foot), each landing on a shoe beam across its rib
      for (const s of [-1, 1]) {
        steel.beam(V(s * xr, ribTop, z), V(s * XHEAD, capBot, z), COL * 1.5, COL * 1.25, k, true, COL, COL);
        steel.beam(V(s * xr - hw - 0.35, ribTop - 0.15, z), V(s * xr + hw + 0.35, ribTop - 0.15, z), 1.5, 0.9, k);
      }
      // transverse X bracing every ~14 m
      const levels = Math.floor((h - 4) / LEVEL);
      const yAt = (f: number) => capBot - f * (capBot - ribTop);
      const xAt = (f: number) => XHEAD + (xr - XHEAD) * f;
      let prev = 0;
      for (let l = 1; l <= levels; l++) {
        const f = (l * LEVEL) / h;
        const kb = steelCol(0);
        const y0 = yAt(f), x0 = xAt(f);
        steel.beam(V(-x0, y0, z), V(x0, y0, z), 0.45, 0.6, kb);
        const yp = yAt(prev), xp = xAt(prev);
        const yq = prev === 0 ? yp - 0.6 : yp;
        steel.beam(V(-xp, yq, z), V(x0, y0, z), 0.3, 0.3, kb);
        steel.beam(V(xp, yq, z), V(-x0, y0, z), 0.3, 0.3, kb);
        prev = f;
      }
      // longitudinal tie to the previous bent along each column line at mid height is left to the girders
    } else if (h > -1.5) {
      // near the crown the rib rises to the girders: short stools
      for (const s of [-1, 1]) {
        steel.box(s * xr - hw, ribTop - 0.2, z - 0.6, s * xr + hw, capBot + 0.1, z + 0.6, k);
      }
    }
    // cap beam under both girders, spanning to the columns (or the rib top near the crown)
    const xc = h > 1.2 ? XHEAD + 0.9 : xr + hw + 0.3;
    steel.box(-xc, capBot, z - 0.7, xc, girderBot + 0.02, z + 0.7, steelCol(0.1));
  }

  // ---------------------------------------------------------------- concrete approach piers
  for (const zp of piers) {
    const capTop = girderBot + 0.02;
    const capH = 1.6;
    const shaftTop = capTop - capH;
    const wx0 = 5.6, wz0 = 3.0; // top dimensions
    // footprint grows with height (batter); find the ground under the widest footprint
    let yBot = Infinity;
    const hGuess = shaftTop - ground(0, zp);
    const wx1 = wx0 + (2 * Math.max(0, hGuess)) / 32, wz1 = wz0 + (2 * Math.max(0, hGuess)) / 55;
    for (const gx of [-wx1 / 2, 0, wx1 / 2]) for (const gz of [zp - wz1 / 2, zp, zp + wz1 / 2]) yBot = Math.min(yBot, ground(gx, gz));
    yBot -= 2;
    const H = shaftTop - yBot;
    const wxB = wx0 + (2 * H) / 32, wzB = wz0 + (2 * H) / 55;
    // lifts of ~10 m with slightly varying tone (pour joints)
    const lifts = Math.max(1, Math.round(H / 10));
    for (let i = 0; i < lifts; i++) {
      const f0 = i / lifts, f1 = (i + 1) / lifts;
      const y0 = yBot + H * f0, y1 = yBot + H * f1;
      const ax = (wxB + (wx0 - wxB) * f0) / 2, az = (wzB + (wz0 - wzB) * f0) / 2;
      const bx = (wxB + (wx0 - wxB) * f1) / 2, bz = (wzB + (wz0 - wzB) * f1) / 2;
      const k = concCol(-0.16 + 0.14 * Math.min(1, (y1 - yBot) / 60) + (i % 2) * 0.03); // damp-stained foot, paler top
      conc.hexa(
        [[-ax, y0, zp - az], [ax, y0, zp - az], [ax, y0, zp + az], [-ax, y0, zp + az]],
        [[-bx, y1, zp - bz], [bx, y1, zp - bz], [bx, y1, zp + bz], [-bx, y1, zp + bz]],
        k, i === 0, i === lifts - 1,
      );
    }
    // flared cap carrying the girders
    const k = concCol(0.04);
    conc.hexa(
      [[-wx0 / 2, shaftTop, zp - wz0 / 2], [wx0 / 2, shaftTop, zp - wz0 / 2], [wx0 / 2, shaftTop, zp + wz0 / 2], [-wx0 / 2, shaftTop, zp + wz0 / 2]],
      [[-4.0, capTop, zp - 2.0], [4.0, capTop, zp - 2.0], [4.0, capTop, zp + 2.0], [-4.0, capTop, zp + 2.0]],
      k,
    );
  }

  // ---------------------------------------------------------------- abutments at both rims
  for (const [zf, dir] of [[-ABUT, 1], [-L + ABUT, -1]] as const) {
    // dir = +1: rim A (abutment body extends toward +z), -1: rim B
    const zBack = zf + dir * 22;
    let gmin = Infinity;
    for (const gx of [-5, 0, 5]) for (const gz of [zf, zf + dir * 8, zBack]) gmin = Math.min(gmin, ground(gx, gz));
    const yBot = gmin - 6;
    const k = concCol(-0.02);
    // seat block: battered front face, top at the girder soffit for the first metre (bearing shelf)
    const zSeat = zf + dir * 1.0; // girder ends / backwall face
    conc.hexa(
      [[-4.6, yBot, zf - dir * 2.5], [4.6, yBot, zf - dir * 2.5], [4.2, girderBot + 0.02, zf], [-4.2, girderBot + 0.02, zf]],
      [[-4.6, yBot, zSeat], [4.6, yBot, zSeat], [4.2, girderBot + 0.02, zSeat], [-4.2, girderBot + 0.02, zSeat]],
      k,
    );
    // abutment body / backwall: flush with the deck top, carries the track bed onto the rim
    conc.hexa(
      [[-4.6, yBot, zSeat], [4.6, yBot, zSeat], [4.2, deckY, zSeat], [-4.2, deckY, zSeat]],
      [[-4.6, yBot, zBack], [4.6, yBot, zBack], [4.2, deckY, zBack], [-4.2, deckY, zBack]],
      k,
    );
    // wing walls with parapets, flaring outward into the hillside
    for (const s of [-1, 1]) {
      const kw = concCol(0);
      const xi = s * 3.15, xo = s * 3.8;
      const z0 = zf - dir * 0.5, z1 = zf + dir * 26;
      const g1 = Math.min(ground(s * 6, z1), deckY - 1);
      conc.hexa(
        [[xi, yBot, z0], [xo, yBot, z0], [xo, deckY + 1.0, z0], [xi, deckY + 1.0, z0]],
        [[xi + s * 2.5, Math.min(yBot, g1 - 3), z1], [xo + s * 2.5, Math.min(yBot, g1 - 3), z1], [xo + s * 2.5, Math.max(g1 + 0.6, deckY + 0.2), z1], [xi + s * 2.5, Math.max(g1 + 0.6, deckY + 0.2), z1]],
        kw,
      );
    }
  }

  // ---------------------------------------------------------------- deck (segmented ≤ 6 m for the world bend)
  const SEG = 6;
  const zDeck0 = -ABUT + 1, zDeck1 = -L + ABUT - 1;
  const nSeg = Math.ceil((zDeck0 - zDeck1) / SEG);
  const kSlab = concCol(-0.08);
  for (let i = 0; i < nSeg; i++) {
    const z0 = zDeck0 - ((zDeck0 - zDeck1) * i) / nSeg;
    const z1 = zDeck0 - ((zDeck0 - zDeck1) * (i + 1)) / nSeg;
    const first = i === 0, last = i === nSeg - 1;
    const kg = steelCol(0.08);
    // edge girders: web + bottom flange + top flange
    for (const s of [-1, 1]) {
      const x = s * XG;
      steel.hexa(
        [[x - 0.22, girderBot, z0], [x + 0.22, girderBot, z0], [x + 0.22, slabBot, z0], [x - 0.22, slabBot, z0]],
        [[x - 0.22, girderBot, z1], [x + 0.22, girderBot, z1], [x + 0.22, slabBot, z1], [x - 0.22, slabBot, z1]],
        kg, first, last,
      );
      steel.box(x - 0.5, girderBot, z1, x + 0.5, girderBot + 0.14, z0, kg, first || last);
      // vertical web stiffener at mid-segment, outside face (catches light)
      const zm = (z0 + z1) / 2;
      steel.box(x + s * 0.22, girderBot + 0.14, zm - 0.09, x + s * 0.42, slabBot - 0.02, zm + 0.09, kg);
    }
    // slab (concrete deck plate) with a slight overhang + fascia
    conc.box(-XSLAB, slabBot, z1, XSLAB, deckY, z0, kSlab, first || last);
    // cross beam + lower lateral X bracing between the girders
    const zm = (z0 + z1) / 2;
    steel.box(-XG + 0.22, slabBot - 1.0, zm - 0.18, XG - 0.22, slabBot - 0.02, zm + 0.18, kg);
    if (i % 2 === 0) {
      steel.beam(V(-XG, girderBot + 0.3, z0), V(XG, girderBot + 0.3, z1), 0.2, 0.2, kg);
      steel.beam(V(XG, girderBot + 0.3, z0), V(-XG, girderBot + 0.3, z1), 0.2, 0.2, kg);
    }
    // kerbs (outside the train corridor) and railings
    for (const s of [-1, 1]) {
      const kr = steelCol(-0.1);
      steel.box(s * 1.85 - 0.1, deckY, z1, s * 1.85 + 0.1, deckY + 0.18, z0, kSlab, first || last);
      const xr = s * XRAIL;
      if (mats.kit) continue;                                      // kit railings are placed after the loop
      for (const yr of [deckY + 0.98, deckY + 0.52]) {
        steel.beam(V(xr, yr, z0), V(xr, yr, z1), 0.07, 0.07, kr, false);
      }
      // posts every 3 m (two per segment)
      for (const f of [0.25, 0.75]) {
        const zp = z0 + (z1 - z0) * f;
        steel.beam(V(xr, deckY, zp), V(xr, deckY + 1.02, zp), 0.08, 0.08, kr, false);
      }
    }
  }

  // ---------------------------------------------------------------- warning lamps
  const lamps: THREE.Vector3[] = [];
  const kLamp = new THREE.Color('#ff3a22');
  const addLamp = (x: number, z: number) => {
    const kp = steelCol(-0.1);
    steel.beam(V(x, deckY, z), V(x, deckY + 1.15, z), 0.1, 0.1, kp);
    steel.box(x - 0.14, deckY + 1.15, z - 0.14, x + 0.14, deckY + 1.22, z + 0.14, kp);
    const p = V(x, deckY + 1.36, z);
    // small faceted lens (octahedron-ish) in the lamp material
    const r = 0.14;
    const top: P = [p.x, p.y + r * 1.2, p.z], bot: P = [p.x, p.y - r, p.z];
    const ring: P[] = [[p.x + r, p.y, p.z], [p.x, p.y, p.z + r], [p.x - r, p.y, p.z], [p.x, p.y, p.z - r]];
    const c: P = [p.x, p.y, p.z];
    for (let i = 0; i < 4; i++) {
      const a = ring[i], b = ring[(i + 1) & 3];
      lamp.facet(top, a, b, c, kLamp);
      lamp.facet(bot, a, b, c, kLamp);
    }
    lamps.push(p);
  };
  const zCrown = midZ(0.5);
  addLamp(-XSLAB + 0.12, zCrown);
  addLamp(XSLAB - 0.12, zCrown);
  addLamp(XSLAB - 0.12, zPierA);
  addLamp(-XSLAB + 0.12, zPierB);

  // ---------------------------------------------------------------- assemble (≤ 3 draw calls)
  const group = new THREE.Group();
  group.name = 'arch-bridge';
  const add = (acc: Acc, m: THREE.Material, name: string) => {
    if (!acc.pos.length) return;
    const mesh = new THREE.Mesh(acc.geometry(), m);
    mesh.name = name;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  };
  add(steel, mats.steel, 'bridge-steel');
  add(conc, mats.concrete, 'bridge-concrete');
  add(lamp, mats.lamp, 'bridge-lamps');
  if (mats.kit) {
    // railing bays every 3 m along the deck (z from 0 to −L), mirrored for the left-hand side
    const place: [string, THREE.Matrix4][] = [];
    for (let z = -1.5; z > -L + 1.5; z -= 3) for (const s of [-1, 1]) {
      place.push(['bridgeRail', new THREE.Matrix4().makeTranslation(s * XRAIL, deckY, z).multiply(new THREE.Matrix4().makeScale(s, 1, 1))]);
    }
    const mesh = new THREE.Mesh(placePieces(mats.kit.kit, place), mats.kit.material);
    mesh.name = 'bridge-rail-kit';
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  return { group, lamps };
}
