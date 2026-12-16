import {
  BEAM_D, BED_XC, CEILING_BEAM_X, CROWN_Y, HEADBOARD_TOP, PENDANT_Z, SCONCE_Y, BAY_CENTERS, X1, XC, Z0,
} from './layout';

/**
 * Light fixtures, all derived from the shared layout constants (the geometry in props.ts and the analytic lights in
 * lights.ts read the same anchors, so a lamp's glow always sits exactly in its shade).
 *  - pendant: cut-glass teardrops on the underside centreline of both longitudinal beams, at the rib intersections
 *  - pleat:   pleated cream shades on brass arms, mirrored about the bed centreline on the head wall
 *  - linen:   whip-stitched linen cylinders on the window wall, centred in the two end bays (z = ±1.44)
 *  - reading: recessed circular brass reading lights in the headboard, mirrored about the bed centreline
 */
export type FixtureGroup = 'pendant' | 'pleat' | 'linen' | 'reading';
export interface Fixture {
  group: FixtureGroup;
  /** light centre (carriage-local) */
  p: [number, number, number];
  /** main beam direction (carriage-local, unit) */
  dir: [number, number, number];
  /** cos of the beam half-angle; -1 = omnidirectional glow; > 1.5 = up + down beams with cos (cone - 2) */
  cone: number;
  /** mount point on the structure (beam underside / wall face) */
  mount: [number, number, number];
}

export const PENDANT_DROP = 0.07;       // brass stem below the beam
export const PENDANT_H = 0.13;          // teardrop height
export const PLEAT_ARM = 0.15;          // sconce arm reach from the wall
export const PLEAT_Y = HEADBOARD_TOP + 0.26;
export const PLEAT_DX = 0.34;           // ± from the bed centreline
export const LINEN_R = 0.05, LINEN_H = 0.32, LINEN_OFF = 0.03;
export const READ_DX = 0.3, READ_Y = 2.33, HEADBOARD_FACE = Z0 + 0.1;

export const FIXTURES: Fixture[] = [];
for (const side of [-1, 1]) for (const z of PENDANT_Z) {
  const x = XC + side * CEILING_BEAM_X, yb = CROWN_Y - BEAM_D;
  FIXTURES.push({ group: 'pendant', mount: [x, yb, z], p: [x, yb - PENDANT_DROP - PENDANT_H * 0.55, z], dir: [0, -1, 0], cone: -1 });
}
for (const side of [-1, 1]) {
  const x = BED_XC + side * PLEAT_DX;
  FIXTURES.push({ group: 'pleat', mount: [x, PLEAT_Y, Z0], p: [x, PLEAT_Y + 0.07, Z0 + 0.016 + PLEAT_ARM], dir: [0, -1, 0], cone: 0.55 });
}
for (const z of [BAY_CENTERS[0], BAY_CENTERS[3]]) {
  // cone > 1.5 encodes a two-ended beam (cos = cone - 2): light exits the open top and bottom of the cylinder
  FIXTURES.push({ group: 'linen', mount: [X1, SCONCE_Y, z], p: [X1 - LINEN_OFF - LINEN_R - 0.01, SCONCE_Y, z], dir: [0, -1, 0], cone: 2.6 });
}
for (const side of [-1, 1]) {
  const x = BED_XC + side * READ_DX, d = Math.hypot(0.75, 1);
  FIXTURES.push({ group: 'reading', mount: [x, READ_Y, HEADBOARD_FACE], p: [x, READ_Y - 0.01, HEADBOARD_FACE + 0.02], dir: [0, -0.75 / d, 1 / d], cone: 0.8 });
}
