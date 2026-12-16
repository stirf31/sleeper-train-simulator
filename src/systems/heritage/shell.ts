import * as THREE from 'three';
import type { HMats } from './materials';
import { aabb, cyl, rbox, RoundRectCurveX, RoundRectX, sweepX, wallFrameX, worldUv, type Add } from './geo';
import {
  BAY_CENTERS, BAY_Z, BEAM_D, BEAM_W, BED, CEILING_BEAM_X, CROWN_Y, DADO_Y, HEADBOARD_TOP, MIRROR, RIB_D, RIB_W, SKIRT_H,
  RACK, SPRING_Y, STRING_W, UPPER_TOP, VANITY, W, X0, X1, XC, Y0, Z0, Z1, vaultY,
} from './layout';

/**
 * Architecture of the heritage compartment: walnut walls with recessed burl panels traced in holly/ebony stringing,
 * botanical marquetry panels, a cream vault on walnut arched ribs and two longitudinal beams with brass lattice
 * vents, a rounded window surround with a brass bezel and roller-blind valance, panelled door and wardrobe.
 * Wall descriptor: axis of the wall normal, plane coordinate `c` (inner face) and `s` = sign pointing into the room.
 */
type Wall = { axis: 'x' | 'z'; c: number; s: number };
const OUTER: Wall = { axis: 'x', c: X1, s: -1 };
const CORRIDOR: Wall = { axis: 'x', c: X0, s: 1 };
const HEAD: Wall = { axis: 'z', c: Z0, s: 1 };
export const WALL_T = 0.05;
const GLASS_X = 1.42, OUTER_X = 1.47;
/** Roller blind plane (inside the reveal) and its travel: the rolled-up drop at the top .. down to the sill. */
export const BLIND = { x: X1 + 0.036, top: W.yMax - 0.008, minDrop: 0.1, maxDrop: W.yMax - 0.008 - (W.yMin + 0.012), z0: W.zMin + 0.01, z1: W.zMax - 0.01 };

/** The window opening (bezel inner edge) and the glazing details inside it; the glass shader shares these. */
export const OPEN = { hw: W.zMax - (W.zMax + W.zMin) / 2 - 0.014, hh: (W.yMax - W.yMin) / 2 - 0.014, r: 0.106 };
/** Reveal profile [a = x − GLASS_X, inset from the opening]: wall, 4 mm cove, step, 6 mm bead, slope to the glass. */
const arc = (ca: number, ci: number, r: number, a0: number, a1: number, n = 4): [number, number][] =>
  Array.from({ length: n + 1 }, (_, k) => { const a = a0 + ((a1 - a0) * k) / n; return [ca + Math.cos(a) * r, ci + Math.sin(a) * r] as [number, number]; });
export const REVEAL_PROFILE: [number, number][] = [
  [-0.034, 0], [-0.027, 0],
  ...arc(-0.021, 0.004, 0.004, -Math.PI / 2, 0),          // cove: reveal wall → step face (concave)
  ...arc(-0.011, 0.007, 0.006, Math.PI, Math.PI / 2).slice(1), // bead: step face → bead top (convex)
  [-0.0075, 0.0135], [-0.004, 0.0145],
];
export const GASKET = { r: 0.0045, inset: 0.018 };
/** Where the visible glass begins, inset from the opening (gasket inner tangent). */
export const GLASS_INSET = GASKET.inset + GASKET.r;

/** Box on a wall: along-wall span [a0,a1], height [y0,y1], from depth d0 to d1 off the wall face. */
function onWall(w: Wall, a0: number, a1: number, y0: number, y1: number, d0: number, d1: number) {
  const p0 = w.c + w.s * d0, p1 = w.c + w.s * d1;
  return w.axis === 'x' ? aabb(p0, y0, a0, p1, y1, a1) : aabb(a0, y0, p0, a1, y1, p1);
}

export function buildShell(H: HMats, add: Add) {
  const wood = (g: THREE.BufferGeometry, s = 1.0) => add(H.walnut, worldUv(g, s));
  const strip = (g: THREE.BufferGeometry) => add(H.stringing, worldUv(g, 1 / 0.024));
  /**
   * Recessed inlay panel: raised walnut moulding at the edge, a 12 mm stringing border inset 30 mm, and the field
   * (burl or a marquetry picture) inside it. Nothing is coplanar: moulding 14 mm, stringing 5 mm, field 4 mm proud.
   */
  const panel = (w: Wall, a0: number, a1: number, y0: number, y1: number, field: 'burl' | 'walnut' | 'marq0' | 'marq1' = 'burl', lift = 0) => {
    const m = 0.03, L = lift;
    for (const [p0, p1, q0, q1] of [[a0, a1, y0, y0 + m], [a0, a1, y1 - m, y1], [a0, a0 + m, y0 + m, y1 - m], [a1 - m, a1, y0 + m, y1 - m]]) wood(onWall(w, p0, p1, q0, q1, L, L + 0.014));
    const b0 = a0 + m, b1 = a1 - m, c0 = y0 + m, c1 = y1 - m, s = STRING_W;
    for (const [p0, p1, q0, q1] of [[b0, b1, c0, c0 + s], [b0, b1, c1 - s, c1], [b0, b0 + s, c0 + s, c1 - s], [b1 - s, b1, c0 + s, c1 - s]]) strip(onWall(w, p0, p1, q0, q1, L, L + 0.005));
    const f = onWall(w, b0 + s, b1 - s, c0 + s, c1 - s, L, L + 0.004);
    if (field === 'marq0' || field === 'marq1') add(H[field], f);         // box face UVs span 0..1: the whole picture
    else add(field === 'burl' ? H.burl : H.walnut, worldUv(f, field === 'burl' ? 1.3 : 0.9));
  };
  /** Horizontal rail (dado / cornice) along a wall with a stringing line on its face. */
  const rail = (w: Wall, a0: number, a1: number, y: number, h: number, d: number) => {
    wood(onWall(w, a0, a1, y - h, y, 0, d));
    strip(onWall(w, a0, a1, y - h / 2 - STRING_W / 2, y - h / 2 + STRING_W / 2, d, d + 0.002));
  };

  // ---- floor + walls (walnut throughout; the old woven-silk upper walls are gone)
  add(H.carpet, worldUv(aabb(X0, Y0 - WALL_T, Z0, X1, Y0, Z1), 2.2));
  for (const [z0, z1] of [[Z0 - WALL_T, Z0], [Z1, Z1 + WALL_T]]) wood(aabb(X0, Y0, z0, X1, CROWN_Y + 0.05, z1), 0.9);
  wood(aabb(X0 - WALL_T, Y0, Z0, X0, SPRING_Y + 0.02, Z1), 0.9);
  wood(aabb(X1, Y0, Z0, OUTER_X, W.yMin, Z1), 0.9);
  wood(aabb(X1, W.yMax, Z0, OUTER_X, SPRING_Y + 0.02, Z1), 0.9);
  wood(aabb(X1, W.yMin, Z0, OUTER_X, W.yMax, W.zMin), 0.9);
  wood(aabb(X1, W.yMin, W.zMax, OUTER_X, W.yMax, Z1), 0.9);

  // ---- vault: cream plaster on the profile, arched walnut ribs on BAY_Z, two longitudinal beams, lattice vents
  const span = X1 - X0, NU = 36;
  add(H.ceiling, vaultSurface(span, NU));
  for (const z of BAY_Z) {
    for (let k = 0; k < NU; k++) {
      const xa = X0 + (k / NU) * span, xb = X0 + ((k + 1) / NU) * span;
      const ya = vaultY(xa), yb = vaultY(xb);
      const len = Math.hypot(xb - xa, yb - ya) + 0.004;
      wood(new THREE.BoxGeometry(len, RIB_D, RIB_W).rotateZ(Math.atan2(yb - ya, xb - xa)).translate((xa + xb) / 2, (ya + yb) / 2 - RIB_D / 2 + 0.003, z));
    }
  }
  for (const side of [-1, 1]) {
    const bx = XC + side * CEILING_BEAM_X;
    wood(aabb(bx - BEAM_W / 2, CROWN_Y - BEAM_D, Z0, bx + BEAM_W / 2, CROWN_Y + 0.002, Z1));
    // cornice where the vault springs from each side wall, with a stringing line
    const w = side < 0 ? CORRIDOR : OUTER;
    rail(w, Z0, Z1, SPRING_Y + 0.02, 0.09, 0.035);
  }
  for (const zc of BAY_CENTERS) {
    const hx = CEILING_BEAM_X - BEAM_W / 2 - 0.05, hz = 0.2;
    add(H.recess, aabb(XC - hx, CROWN_Y - 0.003, zc - hz, XC + hx, CROWN_Y - 0.001, zc + hz));
    const lat = new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(Math.PI / 2).translate(XC, CROWN_Y - 0.008, zc);
    const uv = lat.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (2 * hx) / 0.08, uv.getY(i) * (2 * hz) / 0.08);
    add(H.lattice, lat);
    for (const [x0, x1, z0, z1] of [[-hx - 0.02, hx + 0.02, -hz - 0.02, -hz], [-hx - 0.02, hx + 0.02, hz, hz + 0.02], [-hx - 0.02, -hx, -hz, hz], [hx, hx + 0.02, -hz, hz]]) {
      wood(aabb(XC + x0, CROWN_Y - 0.016, zc + z0, XC + x1, CROWN_Y, zc + z1));
    }
  }

  // ---- dado rail + skirting on every wall run that is not hidden by furniture
  rail(OUTER, Z0, Z1, DADO_Y, 0.05, 0.03);
  rail(CORRIDOR, 0.32, 0.55, DADO_Y, 0.05, 0.03);
  rail(CORRIDOR, 1.55, Z1, DADO_Y, 0.05, 0.03);
  wood(onWall(OUTER, Z0, Z1, Y0, Y0 + SKIRT_H, 0, 0.018));
  wood(onWall(HEAD, BED.x1, X1, Y0, Y0 + SKIRT_H, 0, 0.018));

  // ---- outer (window) wall: lower burl panels per bay, upper burl panels in the side bays (linen sconces sit on them)
  for (let i = 0; i < 4; i++) panel(OUTER, BAY_Z[i] + 0.06, BAY_Z[i + 1] - 0.06, Y0 + SKIRT_H + 0.07, DADO_Y - 0.1);
  for (const s of [-1, 1]) {
    const a = s < 0 ? BAY_Z[0] + 0.06 : BAY_Z[3] + 0.06, b = s < 0 ? BAY_Z[1] - 0.06 : BAY_Z[4] - 0.06;
    panel(OUTER, a, b, DADO_Y + 0.08, UPPER_TOP);
  }
  // ---- corridor wall above the bed: two botanical marquetry panels centred in their bays
  for (const [i, zc] of [[0, BAY_CENTERS[0]], [1, BAY_CENTERS[1]]] as const) {
    panel(CORRIDOR, zc - 0.36, zc + 0.36, BED.top + 0.12, RACK.y - 0.1, 'walnut');
    panel(CORRIDOR, zc - 0.16, zc + 0.16, BED.top + 0.2, RACK.y - 0.18, i === 0 ? 'marq0' : 'marq1', 0.004);
  }
  // ---- head wall: burl panel above the headboard, a small panel above the vanity mirror
  panel(HEAD, BED.x0 + 0.06, BED.x1 - 0.02, HEADBOARD_TOP + 0.08, UPPER_TOP);
  panel(HEAD, VANITY.x0, VANITY.x1, MIRROR.y1 + 0.08, UPPER_TOP);

  // ---- window: rounded chamfered walnut surround + brushed brass bezel + roller-blind valance
  const cz = (W.zMin + W.zMax) / 2, cy = (W.yMin + W.yMax) / 2, hw = (W.zMax - W.zMin) / 2, hh = (W.yMax - W.yMin) / 2;
  wood(wallFrameX(cz, cy, hw + 0.17, hh + 0.15, 0.22, hw, hh, 0.12, 0.035, 0.014, 4).translate(X1, 0, 0), 1.2);
  add(H.brass, wallFrameX(cz, cy, hw + 0.004, hh + 0.004, 0.12, OPEN.hw, OPEN.hh, OPEN.r, 0.012, 0).translate(X1 + 0.03, 0, 0));
  // Reveal: one swept walnut profile round the rounded opening (no square liners, no 90° edge at the glass). From
  // under the bezel it runs back flush with the bezel's inner edge, steps in over a soft cove, rolls over a convex
  // glazing bead (4-segment arcs, analytic normals so the warm light rolls across) and slopes down to the glass.
  const rr = new RoundRectX(cz, cy, OPEN.hw, OPEN.hh, OPEN.r);
  wood(sweepX(rr, GLASS_X, REVEAL_PROFILE, 1.2, 12));
  // EPDM weatherstrip where the glass is seated: a tube along the rounded perimeter, pressed onto the pane
  add(H.rubber, new THREE.TubeGeometry(new RoundRectCurveX(rr, GLASS_X - GASKET.r, GASKET.inset), 220, GASKET.r, 8, true));
  // Outside the pane: the outer seal lip and the body-skin opening follow the same rounded contour, so looking out at
  // an angle you see a rounded dark reveal rather than the square wall blocks behind the glass.
  add(H.rubber, sweepX(rr, GLASS_X, [[0.0004, GASKET.inset - 0.004], [0.0004, GLASS_INSET + 0.001]], 1, 10));  // lip on the pane, facing in
  add(H.recess, sweepX(rr, GLASS_X, [[0.001, GASKET.inset - 0.004], [OUTER_X - GLASS_X + 0.002, GASKET.inset - 0.004]], 1, 10));
  // (no sill ledge: right above the candle its edge caught the flame as a hot streak; the surround closes the opening)
  const vTop = W.yMax + 0.15 + 0.17;
  add(H.walnut, rbox(X1 - 0.13, W.yMax + 0.16, W.zMin - 0.19, X1 - 0.002, vTop, W.zMax + 0.19, 0.025));
  add(H.brass, aabb(X1 - 0.134, W.yMax + 0.175, W.zMin - 0.19, X1 - 0.128, W.yMax + 0.183, W.zMax + 0.19));
  // (the roller blind itself is a separate, animated mesh: cabin.ts buildBlind)

  // ---- corridor door: frame, two burl panels, recessed circular pocket pull + lever
  const D0 = 0.55, D1 = 1.55, DT = 3.15;
  wood(onWall(CORRIDOR, D0, D0 + 0.05, Y0, DT, 0, 0.03));
  wood(onWall(CORRIDOR, D1 - 0.05, D1, Y0, DT, 0, 0.03));
  wood(onWall(CORRIDOR, D0, D1, DT - 0.05, DT, 0, 0.03));
  panel(CORRIDOR, D0 + 0.12, D1 - 0.12, Y0 + 0.2, 2.08);
  panel(CORRIDOR, D0 + 0.12, D1 - 0.12, 2.24, DT - 0.14);
  add(H.brassDark, cyl(0.032, 0.032, 0.004, 24).rotateZ(Math.PI / 2).translate(X0 + 0.002, 2.16, D0 + 0.09));
  add(H.brass, new THREE.TorusGeometry(0.03, 0.004, 8, 28).rotateY(Math.PI / 2).translate(X0 + 0.005, 2.16, D0 + 0.09));
  add(H.brass, cyl(0.012, 0.012, 0.1, 12).rotateX(Math.PI / 2).translate(X0 + 0.06, 2.16, D1 - 0.15));
  add(H.brass, cyl(0.024, 0.024, 0.02, 16).rotateZ(Math.PI / 2).translate(X0 + 0.01, 2.16, D1 - 0.1));
  add(H.brass, cyl(0.008, 0.008, 0.05, 10).rotateZ(Math.PI / 2).translate(X0 + 0.035, 2.16, D1 - 0.1));

  // ---- wardrobe on the foot wall: two doors with burl panels, brass knobs
  const FOOT: Wall = { axis: 'z', c: Z1 - 0.03, s: -1 };
  for (const [a, b] of [[X0 + 0.05, 0.33], [0.38, X1 - 0.08]] as const) {
    wood(aabb(a, Y0 + 0.05, Z1 - 0.03, b, 3.2, Z1));
    panel(FOOT, a + 0.06, b - 0.06, Y0 + 0.25, 2.1);
    panel(FOOT, a + 0.06, b - 0.06, 2.3, 3.1);
    add(H.brass, new THREE.SphereGeometry(0.018, 12, 10).translate(a < 0 ? 0.28 : 0.43, 2.2, Z1 - 0.05));
  }
}

function vaultSurface(span: number, nu: number) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const nv = 4;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const x = X0 + (i / nu) * span, z = Z0 + (j / nv) * (Z1 - Z0);
    pos.push(x, vaultY(x), z); uv.push(i / nu, j / nv);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(a, d, b, a, c, d); // faces down into the room
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (g.getAttribute('normal').getY(0) > 0) { // make sure the plaster faces down into the room
    const ix = g.getIndex()!.array as Uint32Array | Uint16Array;
    for (let k = 0; k < ix.length; k += 3) { const t = ix[k + 1]; ix[k + 1] = ix[k + 2]; ix[k + 2] = t; }
    g.computeVertexNormals();
  }
  return g.toNonIndexed();
}
