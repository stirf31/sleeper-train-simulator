import * as THREE from 'three';
import { TRAIN } from '../core/constants';

/**
 * Exterior detail for a sleeper carriage, as plain geometry lists merged into the carriage's existing meshes
 * (dark running gear, gold trim, roof) so the extra realism costs no extra draw calls.
 * Carriage-local metres: x across (+ = scenic side), y up (rail head 0), z along (centre 0).
 */
const HW = TRAIN.halfWidth;
const L = TRAIN.carriageLength;
type Geo = THREE.BufferGeometry;
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const cylX = (r: number, len: number, x: number, y: number, z: number, seg = 14) => new THREE.CylinderGeometry(r, r, len, seg).rotateZ(Math.PI / 2).translate(x, y, z);
const cylY = (r: number, h: number, x: number, y: number, z: number, seg = 10) => new THREE.CylinderGeometry(r, r, h, seg).translate(x, y, z);
const cylZ = (r: number, len: number, x: number, y: number, z: number, seg = 14) => new THREE.CylinderGeometry(r, r, len, seg).rotateX(Math.PI / 2).translate(x, y, z);

/** Two-axle bogie: side frames, axle boxes, coil springs, wheels with brake discs, bolster, yaw dampers. */
export function bogie(bz: number): Geo[] {
  const g: Geo[] = [];
  for (const sx of [-1, 1]) {
    g.push(box(0.14, 0.26, 2.7, sx * 0.86, 0.6, bz));                         // side frame
    g.push(box(0.1, 0.12, 2.9, sx * 0.86, 0.44, bz));                         // lower flange
    for (const wz of [-1.05, 1.05]) {
      g.push(cylX(0.43, 0.13, sx * 0.72, 0.43, bz + wz, 18));                 // wheel
      g.push(cylX(0.3, 0.05, sx * 0.5, 0.43, bz + wz, 16));                   // brake disc
      g.push(box(0.22, 0.24, 0.3, sx * 0.95, 0.45, bz + wz));                 // axle box
      for (const o of [-0.1, 0.1]) g.push(cylY(0.075, 0.24, sx * 0.95, 0.68, bz + wz + o));   // coil springs
    }
    g.push(cylZ(0.045, 0.9, sx * 1.02, 0.78, bz + 0.2).rotateX(0));         // yaw damper
  }
  g.push(cylX(0.075, 1.6, 0, 0.43, bz - 1.05), cylX(0.075, 1.6, 0, 0.43, bz + 1.05));  // axles
  g.push(box(2.0, 0.18, 0.45, 0, 0.78, bz));                                  // bolster
  return g;
}

/** Underfloor equipment between the bogies: air-con compressor, batteries, water tank, generator. */
export function underfloor(): Geo[] {
  return [
    box(1.5, 0.5, 1.9, 0, 0.72, -4.4), box(1.2, 0.42, 1.2, 0.35, 0.76, -2.0),
    cylZ(0.34, 2.3, -0.25, 0.68, 0.9), box(1.7, 0.55, 1.6, 0, 0.7, 3.9),
    box(0.06, 0.06, 11.0, 0.6, 0.9, 0), box(0.06, 0.06, 11.0, -0.6, 0.9, 0),  // pipe runs
  ];
}

/** Side skirt between the bogies only (bogies stay visible). */
export function skirts(): Geo[] {
  return [box(HW * 2 - 0.12, 0.42, 9.8, 0, 0.78, 0), box(HW * 2 - 0.12, 0.42, 1.4, 0, 0.78, -L / 2 + 1.1), box(HW * 2 - 0.12, 0.42, 1.4, 0, 0.78, L / 2 - 1.1)];
}

/** Corrugated gangway bellows towards the next carriage. */
export function bellows(): Geo[] {
  const g: Geo[] = [];
  const z0 = L / 2, n = 7;
  for (let i = 0; i < n; i++) {
    const w = i % 2 ? 2.08 : 2.18, h = i % 2 ? 2.86 : 2.96;
    g.push(box(w, h, TRAIN.gap / n + 0.02, 0, 2.45, z0 + (i + 0.5) * (TRAIN.gap / n)));
  }
  return g;
}

/** Door steps (dark). */
export function steps(): Geo[] {
  const g: Geo[] = [];
  for (const sx of [1, -1]) for (const dz of [-L / 2 + 0.9, L / 2 - 0.9]) {
    g.push(box(0.3, 0.05, 0.9, sx * (HW + 0.1), 1.0, dz), box(0.05, 0.25, 0.9, sx * (HW + 0.23), 0.9, dz));
  }
  return g;
}

/** Gold trim: window surrounds and door grab-rails. */
export function goldTrim(windows: { side: number; z: number; w: number; h: number; cy: number }[]): Geo[] {
  const g: Geo[] = [];
  const t = 0.022;
  for (const w of windows) {
    const x = w.side * (HW + 0.03);
    g.push(box(0.012, t, w.w + 0.18, x, w.cy + w.h / 2 + 0.085, w.z), box(0.012, t, w.w + 0.18, x, w.cy - w.h / 2 - 0.085, w.z));
    g.push(box(0.012, w.h + 0.19, t, x, w.cy, w.z - w.w / 2 - 0.09), box(0.012, w.h + 0.19, t, x, w.cy, w.z + w.w / 2 + 0.09));
  }
  for (const sx of [1, -1]) for (const dz of [-L / 2 + 0.9, L / 2 - 0.9]) for (const e of [-0.56, 0.56]) {
    g.push(cylY(0.016, 1.05, sx * (HW + 0.06), 2.05, dz + e, 8));
  }
  return g;
}

/** Roof equipment that carries snow: two air-con units with fan grilles, a row of vents, an antenna mast. */
export function roofKit(): Geo[] {
  const g: Geo[] = [];
  for (const z of [-5.6, 5.6]) {
    g.push(box(1.6, 0.32, 2.4, 0, TRAIN.roofTop + 0.12, z));
    g.push(cylY(0.36, 0.06, -0.38, TRAIN.roofTop + 0.3, z - 0.55, 16), cylY(0.36, 0.06, 0.38, TRAIN.roofTop + 0.3, z + 0.55, 16));
  }
  for (let i = -3; i <= 3; i++) if (i !== 0) g.push(box(0.36, 0.1, 0.24, 0, TRAIN.roofTop + 0.04, i * 1.15));
  g.push(cylY(0.025, 0.5, 0.45, TRAIN.roofTop + 0.25, -0.2, 6), box(0.08, 0.04, 0.3, 0.45, TRAIN.roofTop + 0.5, -0.2));
  return g.map((x) => x.toNonIndexed());
}
