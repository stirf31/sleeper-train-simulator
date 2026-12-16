import { CABIN } from '../../core/constants';

/**
 * Shared architectural constants for the heritage compartment (carriage-local metres). Every bay, rib, panel,
 * light and fixture is derived from these; left/right pairs mirror about XC (±WALL_INNER_X), longitudinal
 * repeats sit on BAY_Z (rib lines) or BAY_CENTERS.
 */
export const X0 = CABIN.xCorridor;            // corridor-side wall (inner face)
export const X1 = CABIN.xOuter;               // window-side wall (inner face)
export const XC = (X0 + X1) / 2;              // cabin centreline
export const WALL_INNER_X = (X1 - X0) / 2;    // half width: walls at XC ± WALL_INNER_X
export const CABIN_WIDTH = X1 - X0;
export const Y0 = CABIN.floorY;
export const SPRING_Y = CABIN.ceilingY;       // vault springs from the side walls here
export const RISE = 0.34;                     // vault rise above the springing line
export const CROWN_Y = SPRING_Y + RISE;       // flat crown panel between the two longitudinal beams
export const CEILING_BEAM_X = 0.27;           // longitudinal beams at XC ± CEILING_BEAM_X
export const BEAM_W = 0.075, BEAM_D = 0.085;  // beam width / depth below the crown
export const RIB_W = 0.06, RIB_D = 0.05;      // arched rib width (along z) / depth
export const Z0 = CABIN.zMin, Z1 = CABIN.zMax;
/** Rib lines (end ribs sit just inside the end walls). */
export const BAY_Z = [Z0 + RIB_W / 2, -0.96, 0, 0.96, Z1 - RIB_W / 2] as const;
export const BAY_CENTERS = [-1.44, -0.48, 0.48, 1.44] as const;
export const DADO_Y = 1.9;                    // dado rail: lower wainscot below, upper panelling above
export const SKIRT_H = 0.12;
export const UPPER_TOP = SPRING_Y - 0.1;      // top of upper panels (under the cornice)
export const STRING_W = 0.012;                // stringing (dotted inlay) width
export const SCONCE_Y = 2.55;                 // eye-level wall sconce centre
export const PENDANT_Z = [-0.96, 0.96] as const; // pendants at rib × beam intersections
export const W = CABIN.window;
/** Bed (corridor side, head at Z0) and its centreline: headboard fixtures mirror about BED_XC. */
export const BED = { x0: X0, x1: 0.4, z0: Z0, z1: 0.32, top: 1.8 };
export const BED_XC = (BED.x0 + BED.x1) / 2;
export const HEADBOARD_TOP = 2.62;
/** Vanity in the head-wall corner beside the window wall. */
export const VANITY = { x0: 0.52, x1: X1 - 0.1, z0: Z0, z1: Z0 + 0.4, top: Y0 + 0.78 };
export const VANITY_XC = (VANITY.x0 + VANITY.x1) / 2;
export const MIRROR = { x0: VANITY_XC - 0.27, x1: VANITY_XC + 0.27, y0: VANITY.top + 0.22, y1: 3.02, r: 0.08 };
/** Woven leather luggage rack above the bed, centred on the bed length. */
export const RACK = { x0: X0, x1: X0 + 0.42, y: 3.06, z0: -1.66, z1: 0.12 };

/** Vault profile: flat crown between the beams, quarter-ellipse down to each wall. */
export function vaultY(x: number) {
  const d = Math.abs(x - XC);
  if (d <= CEILING_BEAM_X) return CROWN_Y;
  const a = WALL_INNER_X - CEILING_BEAM_X, t = Math.min(1, (d - CEILING_BEAM_X) / a);
  return SPRING_Y + RISE * Math.sqrt(Math.max(0, 1 - t * t));
}
