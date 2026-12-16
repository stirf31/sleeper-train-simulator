import * as THREE from 'three';
import type { HMats } from './materials';
import { aabb, cyl, lathe, rbox, roundRect, wallFrameZ, worldUv, type Add } from './geo';
import { MIRROR, RACK, VANITY, VANITY_XC, X0, Y0, Z0, Z1 } from './layout';
import { FIXTURES, LINEN_H, LINEN_OFF, LINEN_R, PENDANT_DROP, PENDANT_H, PLEAT_ARM } from './fixtures';

/**
 * Heritage props: burl vanity + rounded mirror with brass-galleried shelves (crystal tumblers, silver bud vases),
 * woven leather luggage rack, every light fixture (pendants, pleated & linen sconces, reading lights), coat hooks,
 * and the tabletop flutes / pen. Every piece rests on, or is fixed flush to, a surface given by the layout constants.
 */
export function buildProps(H: HMats, add: Add, table: { x0: number; x1: number; z0: number; z1: number; y: number }, bookTop: { x: number; y: number; z: number }) {
  // ---------------- vanity: rounded burl cabinet, walnut top with rolled front edge, drawer with a brass pull
  const { x0, x1, z0, z1, top } = VANITY;
  add(H.walnut, worldUv(aabb(x0 + 0.03, Y0, z0, x1 - 0.03, Y0 + 0.07, z1 - 0.04)));              // recessed plinth
  add(H.burl, worldUv(rbox(x0, Y0 + 0.07, z0 - 0.02, x1, top - 0.045, z1, 0.07, 4), 1.3));        // carcass (back sinks into the wall)
  add(H.walnut, worldUv(rbox(x0 - 0.015, top - 0.05, z0 - 0.02, x1 + 0.015, top, z1 + 0.02, 0.024, 4)));
  add(H.recess, aabb(x0 + 0.06, top - 0.2, z1 - 0.004, x1 - 0.06, top - 0.192, z1 + 0.001));       // drawer shadow gap
  add(H.brass, cyl(0.008, 0.008, 0.16, 12).rotateZ(Math.PI / 2).translate(VANITY_XC, top - 0.125, z1 + 0.022));
  for (const s of [-1, 1]) add(H.brass, cyl(0.006, 0.006, 0.02, 8).rotateX(Math.PI / 2).translate(VANITY_XC + s * 0.07, top - 0.125, z1 + 0.01));
  // books + pen on the vanity top
  book(H, add, VANITY_XC - 0.12, top, z0 + 0.2, 0.2, 0.14, 0.028, -0.06, H.leather);
  book(H, add, VANITY_XC - 0.11, top + 0.028, z0 + 0.2, 0.18, 0.13, 0.02, 0.05, H.stem);
  pen(H, add, VANITY_XC - 0.1, top + 0.048, z0 + 0.22, 0.35);

  // ---------------- rounded mirror on the head wall above the vanity, two shelves with brass galleries
  const mcx = (MIRROR.x0 + MIRROR.x1) / 2, mcy = (MIRROR.y0 + MIRROR.y1) / 2, mhw = (MIRROR.x1 - MIRROR.x0) / 2, mhh = (MIRROR.y1 - MIRROR.y0) / 2, fr = 0.035;
  add(H.walnut, worldUv(wallFrameZ(mcx, mcy, mhw, mhh, MIRROR.r, mhw - fr, mhh - fr, MIRROR.r - 0.02, 0.028, 0.008).translate(0, 0, Z0), 1.2));
  add(H.mirror, new THREE.ShapeGeometry(roundRect(new THREE.Shape(), mcx, mcy, mhw - fr + 0.004, mhh - fr + 0.004, MIRROR.r - 0.016) as THREE.Shape, 10).translate(0, 0, Z0 + 0.006));
  const SD = 0.16, ST = 0.022;
  const shelves = [MIRROR.y0 + 0.2, MIRROR.y0 + 0.52];
  for (const sy of shelves) {
    const sx0 = MIRROR.x0 + fr + 0.01, sx1 = MIRROR.x1 - fr - 0.01;
    add(H.walnut, worldUv(rbox(sx0, sy - ST, Z0 + 0.004, sx1, sy, Z0 + SD, 0.009, 3)));
    // gallery: front + side rails on short posts
    const gy = sy + 0.045;
    add(H.brass, cyl(0.0035, 0.0035, sx1 - sx0 - 0.02, 10).rotateZ(Math.PI / 2).translate((sx0 + sx1) / 2, gy, Z0 + SD - 0.012));
    for (const x of [sx0 + 0.01, sx1 - 0.01]) add(H.brass, cyl(0.0035, 0.0035, SD - 0.03, 10).rotateX(Math.PI / 2).translate(x, gy, Z0 + 0.004 + (SD - 0.03) / 2 + 0.01));
    for (const x of [sx0 + 0.01, (sx0 + sx1) / 2, sx1 - 0.01]) add(H.brass, cyl(0.0028, 0.0028, gy - sy, 8).translate(x, (gy + sy) / 2, Z0 + SD - 0.012));
    for (const x of [sx0 + 0.01, sx1 - 0.01]) add(H.brass, cyl(0.0028, 0.0028, gy - sy, 8).translate(x, (gy + sy) / 2, Z0 + 0.03));
  }
  // brass support rods at the front corners, floor of the lower shelf to the upper shelf
  for (const x of [MIRROR.x0 + fr + 0.02, MIRROR.x1 - fr - 0.02]) add(H.brass, cyl(0.004, 0.004, shelves[1] - shelves[0] + ST, 10).translate(x, (shelves[0] - ST + shelves[1]) / 2, Z0 + SD - 0.012));
  // lower shelf: three crystal tumblers; upper shelf: two silver bud vases with stems and a lidded crystal jar
  const tumbler = lathe([[0, 0], [0.026, 0], [0.028, 0.004], [0.031, 0.075], [0.028, 0.075], [0.025, 0.006], [0, 0.006]], 18);
  for (const dx of [-0.08, 0, 0.08]) add(H.crystal, tumbler.clone().translate(mcx + dx, shelves[0], Z0 + 0.085));
  const vase = lathe([[0, 0], [0.022, 0], [0.024, 0.006], [0.012, 0.02], [0.008, 0.07], [0.014, 0.1], [0.011, 0.104], [0, 0.1]], 18);
  for (const [dx, hgt, lean] of [[-0.12, 0.2, -0.12], [-0.05, 0.16, 0.1]] as const) {
    const vx = mcx + dx, vz = Z0 + 0.08;
    add(H.silver, vase.clone().translate(vx, shelves[1], vz));
    const stem = cyl(0.0022, 0.0022, hgt, 6).translate(0, hgt / 2, 0).rotateZ(lean).translate(vx, shelves[1] + 0.06, vz);
    add(H.stem, stem);
    const tip = new THREE.Vector3(-Math.sin(lean) * hgt, Math.cos(lean) * hgt, 0).add(new THREE.Vector3(vx, shelves[1] + 0.06, vz));
    for (let k = 0; k < 5; k++) add(H.petal, new THREE.SphereGeometry(0.016, 8, 6).scale(1, 0.45, 0.7).rotateZ(k * 1.25).translate(tip.x + Math.cos(k * 1.25) * 0.012, tip.y + Math.sin(k * 1.25) * 0.006, tip.z));
  }
  add(H.crystal, lathe([[0, 0], [0.032, 0], [0.034, 0.05], [0.026, 0.056], [0.03, 0.062], [0.012, 0.072], [0.008, 0.084], [0, 0.086]], 16).translate(mcx + 0.09, shelves[1], Z0 + 0.08));

  // ---------------- woven tan leather luggage rack above the bed (straps over/under), walnut rail, brass brackets
  const ry = RACK.y, sw = 0.05, st = 0.006, rx0 = RACK.x0 + 0.01, rx1 = RACK.x1 - 0.02;
  const nx = 5, nz = Math.round((RACK.z1 - RACK.z0) / 0.11);
  for (let i = 0; i < nx; i++) {
    const x = rx0 + 0.03 + (i * (rx1 - rx0 - 0.06)) / (nx - 1);
    add(H.leather, worldUv(aabb(x - sw / 2, ry - st / 2, RACK.z0, x + sw / 2, ry + st / 2, RACK.z1), 6));
  }
  for (let j = 0; j <= nz; j++) {
    const z = RACK.z0 + 0.03 + (j * (RACK.z1 - RACK.z0 - 0.06)) / nz, dy = (j % 2 ? 1 : -1) * st;
    add(H.leather, worldUv(aabb(rx0, ry + dy - st / 2, z - sw / 2, rx1, ry + dy + st / 2, z + sw / 2), 6));
  }
  add(H.walnut, worldUv(rbox(rx1, ry - 0.02, RACK.z0 - 0.02, RACK.x1 + 0.02, ry + 0.02, RACK.z1 + 0.02, 0.015)));
  for (const z of [RACK.z0 - 0.01, (RACK.z0 + RACK.z1) / 2, RACK.z1 + 0.01]) {
    add(H.brass, aabb(X0, ry - 0.026, z - 0.008, RACK.x1, ry - 0.016, z + 0.008));
    const L = Math.hypot(RACK.x1 - X0 - 0.04, 0.24);
    add(H.brass, cyl(0.006, 0.006, L, 8).rotateZ(-Math.atan2(RACK.x1 - X0 - 0.04, 0.24)).translate(X0 + (RACK.x1 - X0 - 0.04) / 2, ry - 0.026 - 0.12, z));
    add(H.brass, cyl(0.02, 0.02, 0.006, 16).rotateZ(Math.PI / 2).translate(X0 + 0.003, ry - 0.266, z));
  }

  // ---------------- light fixtures
  for (const f of FIXTURES) {
    const [mx, my, mz] = f.mount, [px, py, pz] = f.p;
    if (f.group === 'pendant') {
      add(H.brass, cyl(0.026, 0.03, 0.012, 20).translate(mx, my - 0.006, mz));                     // ceiling rose on the beam
      add(H.brass, cyl(0.004, 0.004, PENDANT_DROP, 8).translate(mx, my - PENDANT_DROP / 2, mz));
      add(H.brass, lathe([[0.012, 0], [0.03, -0.012], [0.034, -0.02], [0, -0.02]], 16).translate(mx, my - PENDANT_DROP, mz));
      // cut-glass teardrop: faceted (few segments, flat facets catch the light)
      const tg = lathe([[0, 0], [0.034, -0.012], [0.05, -0.045], [0.048, -0.08], [0.032, -0.11], [0.012, -0.125], [0, PENDANT_H * -1]], 10).toNonIndexed();
      tg.computeVertexNormals();
      add(H.pendantGlass, tg.translate(mx, my - PENDANT_DROP - 0.02, mz));
      void px; void py; void pz;
    } else if (f.group === 'pleat') {
      add(H.brass, cyl(0.04, 0.04, 0.012, 24).rotateX(Math.PI / 2).translate(mx, my, mz + 0.004 + 0.006));   // backplate flush on the panel field
      add(H.brass, cyl(0.007, 0.007, PLEAT_ARM, 10).rotateX(Math.PI / 2).translate(mx, my, mz + 0.016 + PLEAT_ARM / 2));
      add(H.brass, new THREE.SphereGeometry(0.014, 12, 10).translate(mx, my, mz + 0.016 + PLEAT_ARM));
      add(H.brass, cyl(0.006, 0.006, 0.05, 10).translate(px, my + 0.025, pz));
      add(H.pleatShade, pleatedShade(0.06, 0.1, 0.13, 22).translate(px, py - 0.04, pz));
    } else if (f.group === 'linen') {
      const cx = mx - LINEN_OFF - LINEN_R - 0.01;
      add(H.brass, aabb(mx - 0.016, my - 0.05, mz - 0.03, mx - 0.004, my + 0.05, mz + 0.03));         // backplate flush on the panel field
      add(H.brass, aabb(cx + LINEN_R - 0.004, my - 0.012, mz - 0.01, mx - 0.016, my + 0.012, mz + 0.01));
      add(H.linenShade, cyl(LINEN_R, LINEN_R, LINEN_H, 28, ).translate(cx, my, mz));
      for (const s of [-1, 1]) add(H.leather, whipStitch(LINEN_R + 0.002, 36).translate(cx, my + s * (LINEN_H / 2 - 0.006), mz));
    } else {
      // recessed circular brass reading light in the headboard: bezel ring, glowing lens, tiny swivel nose
      add(H.brass, new THREE.TorusGeometry(0.03, 0.006, 10, 28).translate(mx, my, mz + 0.002));
      add(H.lens, cyl(0.026, 0.026, 0.006, 24).rotateX(Math.PI / 2).translate(mx, my, mz + 0.001));
      add(H.brass, new THREE.SphereGeometry(0.012, 12, 10).scale(1, 1, 0.6).translate(mx, my + 0.012, mz + 0.007));
    }
  }

  // ---------------- coat hooks on the right wardrobe door (the robe hangs from the outer one)
  for (const x of COAT_HOOKS_X) {
    add(H.brass, cyl(0.014, 0.014, 0.008, 16).rotateX(Math.PI / 2).translate(x, COAT_HOOK_Y, Z1 - 0.034));
    add(H.brass, cyl(0.005, 0.005, 0.05, 10).rotateX(Math.PI / 2).translate(x, COAT_HOOK_Y, Z1 - 0.063));
    add(H.brass, cyl(0.005, 0.005, 0.03, 10).translate(x, COAT_HOOK_Y + 0.015, Z1 - 0.086));
    add(H.brass, new THREE.SphereGeometry(0.008, 10, 8).translate(x, COAT_HOOK_Y + 0.03, Z1 - 0.086));
  }

  // ---------------- tabletop: a fountain pen on the book stack
  void table;
  pen(H, add, bookTop.x, bookTop.y, bookTop.z, 0.6);
}
export const COAT_HOOKS_X = [0.71, 0.95] as const;
export const COAT_HOOK_Y = 2.64;

function book(H: HMats, add: Add, x: number, y: number, z: number, w: number, d: number, t: number, yaw: number, cover: THREE.Material) {
  const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
  add(cover, aabb(-w / 2, 0, -d / 2, w / 2, t, d / 2).applyMatrix4(m));
  add(H.petal, aabb(-w / 2 + 0.004, 0.003, -d / 2 - 0.0005, w / 2 - 0.006, t - 0.003, d / 2 + 0.0005).applyMatrix4(m));
}
function pen(H: HMats, add: Add, x: number, y: number, z: number, yaw: number) {
  const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y + 0.005, z);
  add(H.recess, cyl(0.005, 0.0045, 0.13, 12).rotateZ(Math.PI / 2).applyMatrix4(m));
  add(H.brass, cyl(0.0052, 0.0052, 0.012, 12).rotateZ(Math.PI / 2).translate(0.02, 0, 0).applyMatrix4(m));
  add(H.brass, aabb(-0.04, 0.004, -0.001, 0.0, 0.006, 0.001).applyMatrix4(m));
}
/** Pleated drum/empire shade: open truncated cone with radial pleats, top radius r0, bottom r1. */
function pleatedShade(r0: number, r1: number, h: number, pleats: number) {
  const seg = pleats * 4, rows = 4, pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2, t = j / rows, r = (r0 + (r1 - r0) * t) * (1 + 0.06 * (i % 4 === 0 ? 1 : i % 2 === 0 ? -1 : 0));
    pos.push(Math.cos(a) * r, h / 2 - t * h, Math.sin(a) * r); uv.push(i / seg * 3, t);
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < seg; i++) {
    const a = j * (seg + 1) + i, b = a + 1, c = a + seg + 1, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g.toNonIndexed();
}
/** Whip-stitched leather edge: a ring of small slanted stitches. */
function whipStitch(r: number, n: number) {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    parts.push(new THREE.BoxGeometry(0.003, 0.014, 0.0025).rotateZ(0.5).rotateY(-a).translate(Math.cos(a) * r, 0, Math.sin(a) * r).toNonIndexed());
  }
  return mergeNonIndexed(parts);
}
function mergeNonIndexed(list: THREE.BufferGeometry[]) {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [];
  for (const g of list) {
    pos.push(...(g.getAttribute('position').array as Float32Array));
    nrm.push(...(g.getAttribute('normal').array as Float32Array));
    uv.push(...(g.getAttribute('uv').array as Float32Array));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}
