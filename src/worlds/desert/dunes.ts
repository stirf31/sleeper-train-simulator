import * as THREE from 'three';
import { vnoise, fbm } from '../../core/terrain';
import { GEOLOGY_GLSL, bergHeight } from './geology';

/**
 * Desert Sand Sea — the dune height field, GPU (GLSL) and CPU (TS) in lockstep (same PCG-hashed value noise as
 * core/terrain.ts ↔ NOISE_GLSL). Coordinates are DESERT-LOCAL metres: x lateral, u = track distance − the desert's
 * origin (kept small so float32 stays exact for the fine ripple/glint detail).
 *
 * Shape (transverse barchanoid ridges, as in the Rub' al Khali / Namib):
 *  - crests run across the prevailing wind (NS_DWIND, mostly along the line), domain-warped so ridges bend,
 *    fork and change spacing; each ridge has its own height that varies along its length
 *  - asymmetric profile: a long windward back (~78 %), a sharp brink, a ~30° slip face with a concave foot
 *  - a smaller crossing generation on top, broad interdune swells, and big draa ridges on the horizon
 *  - the track corridor is a flat interdune pan (|x| < ~8 m), dunes rising beyond it
 *  - zones (flats, halts) scale the amplitude along the line (uDzone: start, end, amplitude, -)
 */
export const CORRIDOR_Y = -1.75;
// (x, u) — world (0.4, 0, −0.92): the wind runs toward the moon's side of the sky, so slip faces take its raking
// light while the long backs fall into soft shade — every ridge reads half lit, half dark
export const NS_DWIND = new THREE.Vector2(0.4, 0.92).normalize();

export const DUNES_GLSL = /* glsl */ `
uniform vec4 uDzone[4];
const vec2 NS_DW = vec2(${NS_DWIND.x.toFixed(5)}, ${NS_DWIND.y.toFixed(5)});
${GEOLOGY_GLSL}
float ns_dzoneAmp(float u) {
  float a = 1.0;
  for (int i = 0; i < 4; i++) {
    vec4 z = uDzone[i];
    if (z.y > z.x) a = mix(a, z.z, smoothstep(z.x - 260.0, z.x + 90.0, u) * (1.0 - smoothstep(z.y - 90.0, z.y + 260.0, u)));
  }
  return a;
}
// asymmetric ridge profile 0..1 over one wavelength (t in [0,1)): windward back, brink, slip face
float ns_ridgeProfile(float t, float k) {
  if (t < 1.0 - k) { float s = t / (1.0 - k); return s * s * (3.0 - 2.0 * s) * (0.55 + 0.45 * s); }
  float q = (t - (1.0 - k)) / k;
  return pow(1.0 - q, 1.6);
}
// one generation of transverse ridges; returns height and writes the crest closeness (0 trough .. 1 brink)
float ns_ridges(vec2 p, vec2 W, float lam, float k, float aMin, float aMax, uint seed, out float crest) {
  vec2 C = vec2(-W.y, W.x);
  float a = dot(p, W), c = dot(p, C);
  a += (ns_vnoise(p * 0.0032, seed) - 0.5) * 3.4 * lam * 0.33 + (ns_vnoise(p * 0.0105, seed + 1u) - 0.5) * lam * 0.26;
  float ph = a / lam + (ns_vnoise(vec2(c * 0.0042, 0.5), seed + 2u) - 0.5) * 1.3;
  float t = fract(ph);
  float hv = ns_vnoise(vec2(c * 0.0055, floor(ph) * 1.7 + 0.3), seed + 3u);
  float pr = ns_ridgeProfile(t, k);
  crest = pr * smoothstep(0.55, 1.0, pr);
  return pr * mix(aMin, aMax, hv * hv * (3.0 - 2.0 * hv));
}
/** Height (m, world y) at desert-local (x, u). crest: 0..1 brink mask; trough: 0..1 interdune mask. */
float ns_duneH(float x, float u, out float crest, out float trough) {
  vec2 p = vec2(x, u);
  float ax = abs(x);
  float amp = ns_dzoneAmp(u);
  float near = smoothstep(7.0, 34.0, ax);
  float grow = mix(0.5, 1.0, smoothstep(25.0, 200.0, ax));
  float cr1, cr2;
  float h1 = ns_ridges(p, NS_DW, 150.0, 0.22, 4.0, 21.0, 301u, cr1);
  vec2 W2 = vec2(NS_DW.x * 0.64 - NS_DW.y * 0.77, NS_DW.x * 0.77 + NS_DW.y * 0.64);
  float h2 = ns_ridges(p + 37.0, W2, 46.0, 0.3, 0.4, 2.4, 311u, cr2);
  float swell = (ns_fbm(p * 0.0011, 321u, 3) - 0.45) * 26.0 * smoothstep(60.0, 300.0, ax);
  float r = ns_fbm(p * 0.00055 + 3.1, 331u, 3);
  float draa = (1.0 - abs(2.0 * r - 1.0)); draa *= draa;
  float horizon = draa * 120.0 * smoothstep(900.0, 2400.0, ax);
  float body = (h1 + h2 * (1.0 - 0.6 * cr1)) * grow * amp * (0.55 + 0.6 * ns_vnoise(p * 0.0012, 305u));
  crest = cr1 * near * amp;
  trough = (1.0 - smoothstep(0.6, 3.5, body)) ;
  float sandH = ${CORRIDOR_Y.toFixed(2)} + near * (body + swell * amp) + horizon * (0.5 + 0.5 * amp);
  // inselbergs: rock rises from the plain; sand banks against the foot (max), the rock mask is where it shows
  float ap, bu;
  float rockH = ${CORRIDOR_Y.toFixed(2)} + ns_bergs(x, u, amp, ap, bu);
  nsRockW = smoothstep(sandH + 0.3, sandH + 2.5, rockH);
  nsApronW = ap * (1.0 - nsRockW);
  nsButte = bu;
  crest *= 1.0 - nsRockW; trough *= 1.0 - nsRockW;
  return max(sandH, rockH);
}
float ns_duneH(float x, float u) { float c, t; return ns_duneH(x, u, c, t); }
`;

export interface DuneZone { start: number; end: number; amp: number }

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const fract = (v: number) => v - Math.floor(v);

function zoneAmp(u: number, zones: readonly DuneZone[]) {
  let a = 1;
  for (const z of zones) if (z.end > z.start) {
    const w = smooth(z.start - 260, z.start + 90, u) * (1 - smooth(z.end - 90, z.end + 260, u));
    a += (z.amp - a) * w;
  }
  return a;
}
function profile(t: number, k: number) {
  if (t < 1 - k) { const s = t / (1 - k); return s * s * (3 - 2 * s) * (0.55 + 0.45 * s); }
  return Math.pow(1 - (t - (1 - k)) / k, 1.6);
}
const out = { crest: 0 };
function ridges(px: number, pu: number, wx: number, wy: number, lam: number, k: number, aMin: number, aMax: number, seed: number) {
  const cx = -wy, cy = wx;
  let a = px * wx + pu * wy;
  const c = px * cx + pu * cy;
  a += (vnoise(px * 0.0032, pu * 0.0032, seed) - 0.5) * 3.4 * lam * 0.33 + (vnoise(px * 0.0105, pu * 0.0105, seed + 1) - 0.5) * lam * 0.26;
  const ph = a / lam + (vnoise(c * 0.0042, 0.5, seed + 2) - 0.5) * 1.3;
  const hv = vnoise(c * 0.0055, Math.floor(ph) * 1.7 + 0.3, seed + 3);
  const pr = profile(fract(ph), k);
  out.crest = pr * smooth(0.55, 1, pr);
  return pr * (aMin + (aMax - aMin) * hv * hv * (3 - 2 * hv));
}

/** CPU mirror of ns_duneH (float64 vs float32: agrees to millimetres). Writes crest / trough into `res`. */
export function duneHeight(x: number, u: number, zones: readonly DuneZone[], res?: { crest: number; trough: number }): number {
  const ax = Math.abs(x);
  const amp = zoneAmp(u, zones);
  const near = smooth(7, 34, ax);
  const grow = 0.5 + 0.5 * smooth(25, 200, ax);
  const W = NS_DWIND;
  const h1 = ridges(x, u, W.x, W.y, 150, 0.22, 4, 21, 301);
  const cr1 = out.crest;
  const w2x = W.x * 0.64 - W.y * 0.77, w2y = W.x * 0.77 + W.y * 0.64;
  const h2 = ridges(x + 37, u + 37, w2x, w2y, 46, 0.3, 0.4, 2.4, 311);
  const swell = (fbm(x * 0.0011, u * 0.0011, 321, 3) - 0.45) * 26 * smooth(60, 300, ax);
  const r = fbm(x * 0.00055 + 3.1, u * 0.00055 + 3.1, 331, 3);
  let draa = 1 - Math.abs(2 * r - 1); draa *= draa;
  const horizon = draa * 120 * smooth(900, 2400, ax);
  const body = (h1 + h2 * (1 - 0.6 * cr1)) * grow * amp * (0.55 + 0.6 * vnoise(x * 0.0012, u * 0.0012, 305));
  const sandH = CORRIDOR_Y + near * (body + swell * amp) + horizon * (0.5 + 0.5 * amp);
  const rockH = CORRIDOR_Y + bergHeight(x, u, amp, W.x, W.y);
  const rw = smooth(sandH + 0.3, sandH + 2.5, rockH);
  if (res) { res.crest = cr1 * near * amp * (1 - rw); res.trough = (1 - smooth(0.6, 3.5, body)) * (1 - rw); }
  return Math.max(sandH, rockH);
}
