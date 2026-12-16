/**
 * Ground snow (Hokkaido terrain) — GLSL building blocks for the ground material's onBeforeCompile patch
 * (systems/environment.ts). Requires NOISE_GLSL. Coordinates are anchored terrain metres p = (x lateral, u along track),
 * so nothing swims as the world scrolls. Falling snow (weather.ts) is untouched.
 *
 *  ns_snowDrift   multi-scale wind-sculpted relief → slope (∂h/∂x, ∂h/∂u), crest and valley masks, and the
 *                 roughness to add for detail filtered away (Toksvig-style): irregular drift mounds (~6 × 16 m,
 *                 domain-warped, patchy, rounded crests with occasional wind-cut lips), scalloped sastrugi
 *                 (~1.2 × 2.6 m) and broken ripples (~12 cm) — no periodic stripes. Each octave fades out as its wavelength approaches a pixel → no shimmer.
 *  ns_snowGlints  sparkle from ice-crystal facets: three cell densities (60 / 18 / 5 per metre) blended by pixel
 *                 footprint so there is always ~1 crystal per few pixels; each crystal is a point at a random spot
 *                 in its cell with its own facet normal and brightness. The lobe is ~4° wide, so crystals flash on
 *                 and off as the camera (half-vector) moves — the twinkle.
 *  ns_snowVelvet  soft subsurface look: wrap lighting beyond the terminator + a forward-scattering rim along mound
 *                 silhouettes (grazing view, light from behind), tinted cold.
 */
export const SNOW_GROUND_GLSL = /* glsl */ `
// prevailing wind in (x, u): mostly across the line, a little along it. Crests run perpendicular to it.
const vec2 NS_WIND = vec2(0.82, 0.57);

// Drifts are NOT periodic: domain-warped noise stretched ~2.7:1 across the wind, so ridges wander, fork, end and
// change spacing; a low-frequency patch mask leaves stretches of smooth, wind-packed snow between drift fields.
// Crests are rounded (1 − n²), only occasionally sharpened by the wind (cornice-like lips in places).
vec2 ns_warp(vec2 w, float k, uint s) {
  return vec2(ns_vnoise(w * k, s), ns_vnoise(w * k + 7.31, s + 1u)) - 0.5;
}
float ns_d0(vec2 w) {   // drift mounds ~6 × 16 m, up to ~0.6 m, irregular
  vec2 q = vec2(w.x / 6.0, w.y / 16.0) + ns_warp(w, 0.035, 210u) * 2.6 + ns_warp(w, 0.11, 214u) * 0.5;
  float n = ns_vnoise(q, 201u) * 0.65 + ns_vnoise(q * 2.13 + 3.7, 212u) * 0.35;
  float c = 2.0 * n - 1.0;
  float soft = 1.0 - c * c;                                  // rounded crest
  float sharp = 1.0 - abs(c);                                // wind-cut lip
  float lip = smoothstep(0.62, 0.9, ns_vnoise(w * 0.021 + 4.1, 216u));
  float r = mix(soft, sharp, lip * 0.6);
  r = r * r * (3.0 - 2.0 * r);
  float patchy = smoothstep(0.22, 0.78, ns_vnoise(w * 0.016, 203u));
  return r * mix(0.12, 1.0, patchy) * 0.6;
}
float ns_d1(vec2 w) {   // sastrugi ~1.2 × 2.6 m, scalloped, warped
  vec2 q = vec2(w.x * 0.8, w.y * 0.38) + ns_warp(w, 0.3, 220u) * 1.2;
  float c = 2.0 * ns_vnoise(q, 204u) - 1.0;
  float r = 1.0 - c * c;
  return r * r * smoothstep(0.2, 0.8, ns_vnoise(w * 0.07, 205u)) * 0.08;
}
float ns_d2(vec2 w) {   // wind ripples ~12 cm, broken up
  vec2 q = vec2(w.x * 8.0, w.y * 3.2) + ns_warp(w, 1.6, 222u) * 1.5;
  return ns_vnoise(q, 206u) * 0.01;
}

/** p: anchored metres (x, u); fw: pixel footprint (m). Returns the roughness to add for filtered-away detail. */
float ns_snowDrift(vec2 p, float fw, out vec2 slope, out float crest, out float valley) {
  vec2 W = NS_WIND, Wp = vec2(-W.y, W.x);
  vec2 w = vec2(dot(p, W), dot(p, Wp));
  // octave weights: fade each scale out before its wavelength reaches ~4 px
  float k0 = 1.0 - smoothstep(1.2, 3.0, fw);
  float k1 = 1.0 - smoothstep(0.2, 0.5, fw);
  float k2 = 1.0 - smoothstep(0.02, 0.05, fw);
  vec2 g = vec2(0.0);
  float h0 = 0.0, h1 = 0.0;
  if (k0 > 0.0) {
    float e = 0.12;
    h0 = ns_d0(w);
    g += vec2(ns_d0(w + vec2(e, 0.0)) - h0, ns_d0(w + vec2(0.0, e)) - h0) / e * k0;
  }
  if (k1 > 0.0) {
    float e = 0.04;
    h1 = ns_d1(w);
    g += vec2(ns_d1(w + vec2(e, 0.0)) - h1, ns_d1(w + vec2(0.0, e)) - h1) / e * k1;
  }
  if (k2 > 0.0) {
    float e = 0.008, h2 = ns_d2(w);
    g += vec2(ns_d2(w + vec2(e, 0.0)) - h2, ns_d2(w + vec2(0.0, e)) - h2) / e * k2;
  }
  slope = W * g.x + Wp * g.y;                 // back to (x, u)
  float n0 = h0 / 0.6, n1 = h1 / 0.08;
  crest = smoothstep(0.7, 0.98, n0) * k0 * 0.7 + smoothstep(0.6, 0.95, n1) * k1 * 0.3;
  valley = (1.0 - n0) * k0 * 0.75 + (1.0 - n1) * k1 * 0.25;
  // slope variance of the octaves that faded away re-appears as roughness
  return (1.0 - k1) * 0.12 + (1.0 - k2) * 0.08;
}

// one density of crystal facets; returns the sparkle for light L (unshadowed — multiply by N·L)
float ns_glintLayer(vec2 p, float cpm, vec3 Nw, vec3 V, vec3 L, float fw, uint seed) {
  vec2 q = p * cpm;
  ivec2 c = ivec2(floor(q));
  if (ns_hash(c, seed) < 0.72) return 0.0;
  vec2 o = vec2(ns_hash(c, seed + 1u), ns_hash(c, seed + 2u)) * 0.6 + 0.2;
  float px = fw * cpm;                                   // pixel size in cell units
  float spot = 1.0 - smoothstep(0.1, 0.16 + px, length(fract(q) - o));
  vec3 fn = normalize(Nw + (vec3(ns_hash(c, seed + 3u), ns_hash(c, seed + 4u), ns_hash(c, seed + 5u)) - 0.5) * 1.2);
  float g = pow(max(dot(fn, normalize(L + V)), 0.0), 700.0);          // ~4° lobe: flashes as the view moves
  return spot * g * (0.35 + 0.65 * ns_hash(c, seed + 6u)) / max(1.0, px * 2.0);
}
float ns_snowGlints(vec2 p, vec3 Nw, vec3 V, vec3 L, float fw) {
  // keep each layer's cells ≥ ~1.5 px: fine crystals near the lens, coarser sparkle further out
  float w60 = 1.0 - smoothstep(0.008, 0.016, fw);
  float w18 = smoothstep(0.006, 0.012, fw) * (1.0 - smoothstep(0.03, 0.06, fw));
  float w5 = smoothstep(0.025, 0.05, fw) * (1.0 - smoothstep(0.12, 0.25, fw));
  float s = 0.0;
  if (w60 > 0.0) s += ns_glintLayer(p, 60.0, Nw, V, L, fw, 71u) * w60;
  if (w18 > 0.0) s += ns_glintLayer(p, 18.0, Nw, V, L, fw, 81u) * w18;
  if (w5 > 0.0) s += ns_glintLayer(p, 5.0, Nw, V, L, fw, 91u) * w5;
  return s;
}

// soft scattering inside the snowpack: light wrapping past the terminator + a velvet rim at grazing views
vec3 ns_snowVelvet(vec3 Nw, vec3 V, vec3 L, vec3 lightCol, float crest) {
  float nl = dot(Nw, L);
  float wrap = max(0.0, (nl + 0.45) / 1.45) - max(0.0, nl);          // only the part Lambert misses
  float nv = clamp(dot(Nw, V), 0.0, 1.0);
  float rim = pow(1.0 - nv, 3.0) * (0.35 + 0.65 * max(0.0, dot(-V, L)) + 0.15 * crest);
  return lightCol * (wrap * vec3(0.55, 0.68, 1.0) * 0.35 + rim * vec3(0.7, 0.8, 1.0) * 0.22);
}
`;
