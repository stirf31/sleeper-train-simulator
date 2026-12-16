/** CPU mirror of NOISE_GLSL ns_hash (bit-identical PCG, Math.imul), for features the street shader also draws. */
function pcg(v: number): number {
  const state = (Math.imul(v >>> 0, 747796405) + 2891336453) >>> 0;
  const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}
/** = ns_hash(ivec2(ix, iy), seed) */
export function nsHash(ix: number, iy: number, seed: number): number {
  return pcg(((ix >>> 0) + pcg(((iy >>> 0) + pcg(seed)) >>> 0)) >>> 0) / 4294967295;
}

/** Steam vents in the heated avenue lanes: at most one per 32 m period (shared with streets.ts VENT_GLSL). */
export const VENT_PERIOD = 32;
export interface Vent { u: number; x: number }
export function ventOf(j: number, out: Vent): boolean {
  if (nsHash(j, 7, 901) >= 0.42) return false;
  out.u = j * VENT_PERIOD + 6 + 20 * nsHash(j, 8, 901);
  out.x = (nsHash(j, 10, 901) < 0.5 ? -1 : 1) * (4.6 + 5.2 * nsHash(j, 9, 901));
  return true;
}
export const VENT_GLSL = /* glsl */ `
// returns (distance to the vent in this 32 m period, vent exists 0/1); ul = anchored local metres, anc = anchor (m)
vec2 tk_vent(float x, float ul, int anc) {
  float pj = floor(ul / ${VENT_PERIOD.toFixed(1)});
  int j = int(pj) + anc / ${VENT_PERIOD};
  if (ns_hash(ivec2(j, 7), 901u) >= 0.42) return vec2(1e3, 0.0);
  float vu = pj * ${VENT_PERIOD.toFixed(1)} + 6.0 + 20.0 * ns_hash(ivec2(j, 8), 901u);
  float vx = (ns_hash(ivec2(j, 10), 901u) < 0.5 ? -1.0 : 1.0) * (4.6 + 5.2 * ns_hash(ivec2(j, 9), 901u));
  return vec2(length(vec2(x - vx, ul - vu)), 1.0);
}
`;
