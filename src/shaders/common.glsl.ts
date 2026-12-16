/**
 * Shared GLSL library (one place for hash / FBM / Fresnel / ripple / fog, used by Hokkaido and Tokyo 4500 shaders).
 *  - hashes & value noise & fBm: NOISE_GLSL (integer PCG — never sine hashes)
 *  - aerial-perspective sky + fog: AERIAL_GLSL
 *  - anchored noise (track-space patterns that never drift or lose float precision): ns_anoise / ns_afbm
 *  - Schlick Fresnel, raindrop ripple normals + splash crowns (adapted from demo-2023-rain-puddle)
 */
export { NOISE_GLSL } from './chunks';
export { AERIAL_GLSL, AERIAL_UNIFORMS } from './aerial';

export const FRESNEL_GLSL = /* glsl */ `
float ns_schlick(float cosT, float f0) { float m = 1.0 - clamp(cosT, 0.0, 1.0); float m2 = m * m; return f0 + (1.0 - f0) * m2 * m2 * m; }
`;

/**
 * Track-anchored coordinates: `p` is a small local coordinate (x lateral, y = local track distance in metres
 * relative to an anchor that is a multiple of 1024 m) and `cellOff` the anchor expressed in cells — so integer
 * cell ids are exact at any distance, and nothing swims when the floating origin moves.
 * Requires NOISE_GLSL (ns_hash).
 */
export const ANCHORED_GLSL = /* glsl */ `
float ns_anoise(vec2 p, ivec2 cellOff, uint seed) {
  vec2 i = floor(p), f = fract(p);
  ivec2 c = ivec2(i) + cellOff;
  vec2 w = f * f * (3.0 - 2.0 * f);
  float a = ns_hash(c, seed), b = ns_hash(c + ivec2(1, 0), seed);
  float cc = ns_hash(c + ivec2(0, 1), seed), d = ns_hash(c + ivec2(1, 1), seed);
  return mix(mix(a, b, w.x), mix(cc, d, w.x), w.y);
}
// fBm whose octave k lives on a grid of 2^k cells per unit: the anchor offset (in units) stays an exact integer
float ns_afbm(vec2 p, int unitOff, uint seed, int oct) {
  float s = 0.0, a = 0.5;
  for (int k = 0; k < 6; k++) {
    if (k >= oct) break;
    int sc = 1 << k;
    s += a * ns_anoise(p * float(sc), ivec2(0, unitOff * sc), seed + uint(k) * 17u);
    a *= 0.5;
  }
  return s / (1.0 - pow(0.5, float(oct)));
}
`;

/**
 * Raindrop ripples: each cell owns one drop per cycle that lands at a random point and time, and spreads a damped
 * ring wave packet (two trailing rings). Returns the height gradient (for a normal) in .xy and the splash-crown
 * intensity in .z. Two cell scales overlap so the pattern never looks gridded. Requires NOISE_GLSL.
 */
export const RIPPLE_GLSL = /* glsl */ `
vec3 ns_rippleCell(vec2 p, ivec2 cellOff, float t, float rate, uint seed) {
  vec2 i = floor(p);
  ivec2 c = ivec2(i) + cellOff;
  float h0 = ns_hash(c, seed), h1 = ns_hash(c, seed + 1u), h2 = ns_hash(c, seed + 2u);
  float cyc = t * rate + h0;
  float life = fract(cyc);
  // a new drop position every cycle (hash the cycle number too)
  int k = int(floor(cyc));
  vec2 ctr = i + 0.2 + 0.6 * vec2(ns_hash(c + ivec2(k * 7, 0), seed + 3u), ns_hash(c + ivec2(0, k * 7), seed + 4u));
  vec2 dv = p - ctr;
  float dist = length(dv);
  float r = life * 0.48;                        // ring radius (cells), stays inside the cell
  float x = (dist - r) * 30.0;
  // two trailing rings, damped by age and spreading
  float wave = sin(x) * exp(-x * x * 0.03) * (1.0 - life) * (1.0 - life) * step(h2, 0.85);
  float dwave = (cos(x) * 30.0 - sin(x) * x * 0.06 * 30.0) * exp(-x * x * 0.03) * (1.0 - life) * (1.0 - life) * step(h2, 0.85);
  vec2 g = dist > 1e-4 ? dv / dist * dwave : vec2(0.0);
  float crown = exp(-dist * dist * 900.0) * smoothstep(0.08, 0.0, life) * step(h2, 0.85);
  return vec3(g * 0.004, crown);
}
// p: local (x, track metres since the anchor); anchorM: the anchor in metres (a multiple of 1024)
vec3 ns_ripples(vec2 p, int anchorM, float t, float rain) {
  vec3 a = ns_rippleCell(p * 2.0, ivec2(0, anchorM * 2), t, 1.3, 61u);
  vec3 b = ns_rippleCell(p * 4.0 + vec2(0.37, 0.61), ivec2(0, anchorM * 4), t, 1.9, 67u);
  return (a + b * 0.7) * rain;
}
`;

/**
 * Hokkaido ice-crystal glints, shareable by any snowy surface (ground, roofs, setbacks, ledges, pipes, viaducts).
 * Each cell owns a random micro-facet normal (integer hash); it flashes only when aligned with the half-vector of the
 * given light. Multiply the result by the light colour and N·L (so it is zero in shadow). Requires NOISE_GLSL.
 *  p: surface coordinates in metres (keep them small / anchored), off: integer cell offset of the anchor.
 */
export const SNOW_GLSL = /* glsl */ `
float ns_iceGlint(vec2 p, ivec2 off, float cellsPerM, vec3 Nw, vec3 V, vec3 L, float sharp) {
  ivec2 c = ivec2(floor(p * cellsPerM)) + off;
  float crystal = step(0.86, ns_hash(c, 71u));
  vec3 fn = normalize(Nw + (vec3(ns_hash(c, 72u), ns_hash(c, 73u), ns_hash(c, 74u)) - 0.5) * 1.1);
  return crystal * pow(max(dot(fn, normalize(L + V)), 0.0), sharp);
}
// world-up accumulation (snow sits where the surface faces the sky)
float ns_snowUp(vec3 Nw) { return smoothstep(0.55, 0.85, Nw.y); }
`;

/**
 * The 8 nearest neon zones (registry → U.uNeonPos / U.uNeonCol, train-local, straight space).
 * ns_neonLight: soft area-ish spill with wrap lighting (wrap 0..1: 0 = Lambert, 0.5 = snow-like subsurface bounce).
 * ns_neonNear: unshadowed in-scattering for particles / glass (no normal).
 */
export const NEON_GLSL = /* glsl */ `
uniform vec4 uNeonPos[8];
uniform vec3 uNeonCol[8];
vec3 ns_neonLight(vec3 p, vec3 N, float wrap) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec3 d = uNeonPos[i].xyz - p;
    float r = uNeonPos[i].w;
    float d2 = dot(d, d);
    float att = max(0.0, 1.0 - d2 / (r * r));
    att *= att / (1.0 + d2 * 0.05);
    float nl = (dot(N, d * inversesqrt(max(d2, 1e-4))) + wrap) / (1.0 + wrap);
    acc += uNeonCol[i] * att * max(nl, 0.0);
  }
  return acc;
}
vec3 ns_neonNear(vec3 p) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec3 d = uNeonPos[i].xyz - p;
    float r = uNeonPos[i].w;
    float att = max(0.0, 1.0 - dot(d, d) / (r * r));
    acc += uNeonCol[i] * att * att;
  }
  return acc;
}
`;
/** Uniforms for NEON_GLSL (spread into a material's uniforms). */
export { U as SHARED_UNIFORMS } from '../core/uniforms';
