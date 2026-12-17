import * as THREE from 'three';
import { U } from '../core/uniforms';

/**
 * Night sky + aerial perspective, ONE function for both.
 *
 * Adapted from the Bruneton model as used by takram three-geospatial / jeantimex precomputed_atmospheric_scattering,
 * but analytic (no 3D LUTs — mobile): Kasten–Young airmass drives Rayleigh optical depth (β_R ∝ (5.802, 13.558, 33.1)),
 * the ozone Chappuis band (absorption ∝ (0.650, 1.881, 0.085)) tints the low twilight sky violet-blue, and a
 * Cornette–Shanks Mie phase (g = 0.8) puts a soft corona around the moon that thickens through horizon air.
 *
 * The sky dome draws ns_sky(dir); every fogged material mixes toward ns_sky(viewDir) — so a fully fogged distant
 * mountain takes exactly the sky colour behind it: no cut-out silhouettes, no seams at the horizon skirt.
 * Fog is exp² haze from the weather PLUS a hard guarantee: 100 % at uFogFull (= 0.85 × chunk radius); the camera
 * far plane sits just beyond the chunk radius.
 * Two-layer atmosphere (uHaze.w = 1): the haze's optical depth is weighted by the mean air density along the ray
 * (exponential in height, closed form), so valleys thicken and peaks clear; a ground-mist layer with a ceiling and a
 * limited depth is integrated exactly (Beer–Lambert) and lit like the low sky (moon corona, dawn, city glow); in Tokyo
 * the four nearest neon zones scatter into the humid air (single scattering, atan form). ?atmo=off restores the old fog.
 */
export const AERIAL_GLSL = /* glsl */ `
uniform vec3 uAerZenith;
uniform vec3 uAerHorizon;
uniform vec3 uAerMoonDir;
uniform vec3 uAerMoonColor;
uniform float uAerFogDensity;
uniform float uAerFogFull;
uniform float uAerSkyScale;
uniform float uAerCity;      // 0 Hokkaido .. 1 Tokyo 4500 (journey.biomeBlend)
uniform vec3 uAerCityCol;    // light-polluted underside of the cloud deck
uniform vec3 uAerDawn;       // eastern dawn glow (colour × strength), fixed opposite the dusk afterglow
float ns_airmass(float mu) {
  mu = clamp(mu, 0.0, 1.0);
  float zen = degrees(acos(mu));
  return 1.0 / (mu + 0.50572 * pow(max(96.07995 - zen, 0.05), -1.6364));
}
vec3 ns_sky(vec3 d) {
  float am = ns_airmass(d.y);
  float hz = clamp((am - 1.0) / 14.0, 0.0, 1.0);          // 0 zenith .. 1 horizon
  // Rayleigh: optical depth grows with airmass; blue is scattered first, so the low sky greys and brightens
  vec3 col = mix(uAerZenith, uAerHorizon, pow(hz, 0.5));
  vec3 betaR = vec3(5.802, 13.558, 33.1) / 33.1;
  col *= mix(vec3(1.0), exp(-betaR * 0.18) / exp(-0.18), hz * 0.35);
  // ozone Chappuis band: absorbs orange/green in the long low-angle path -> violet-blue twilight band
  float band = smoothstep(0.02, 0.35, hz) * (1.0 - smoothstep(0.6, 1.0, hz));
  col *= mix(vec3(1.0), exp(-vec3(0.650, 1.881, 0.085) / 1.881 * 0.45), band * 0.6);
  // Mie forward scattering around the moon (Cornette–Shanks), stronger through thick horizon air
  float nu = dot(d, uAerMoonDir);
  const float g = 0.8;
  float mie = (3.0 / (8.0 * 3.14159)) * (1.0 - g * g) / (2.0 + g * g) * (1.0 + nu * nu) / pow(1.0 + g * g - 2.0 * g * nu, 1.5);
  col += uAerMoonColor * mie * 0.008 * (0.35 + hz) * (1.0 - uAerCity);
  // Tokyo 4500: a humid air mass lit from below — sodium/neon light pollution scattered in the low haze
  col += uAerCityCol * uAerCity * (0.25 + 0.75 * exp(-max(d.y, 0.0) * 5.0)) * (1.0 + 0.6 * exp(-abs(d.y) * 30.0));
  // dawn: the sky brightens from below in the east first — a warm band hugging the horizon under a rose-grey arch
  vec3 eastD = normalize(vec3(0.55, 0.0, -0.83));
  float eAz = max(dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), eastD), 0.0);
  float elc = max(d.y, 0.0);
  col += uAerDawn * (pow(eAz, 2.5) * exp(-elc * 7.0) * 1.1 + (0.18 + 0.22 * eAz) * exp(-elc * 2.2));
  return col * uAerSkyScale;
}
float ns_fogFactor(float dist) {
  float f = 1.0 - exp(-uAerFogDensity * uAerFogDensity * dist * dist);
  f = max(f, 1.0 - exp(-dist / 11000.0));                   // faint Rayleigh haze even in clear air
  return max(f, smoothstep(0.62 * uAerFogFull, uAerFogFull, dist)); // hard horizon: nothing pops at the chunk edge
}
// ---- two-layer atmosphere (Dec 2026). Heights are world y (track datum ≈ 0; the floating origin never moves y).
uniform vec4 uAerHaze;      // (scale height, datum y, min factor, on)
uniform vec4 uAerMist;      // (density below ceiling, ceiling y, scale height above, layer depth)
uniform vec4 uAerMistTone;  // (brightness, neon in-scatter gain, -, -)
uniform vec4 uAerGlowP[4];
uniform vec3 uAerGlowC[4];
// mean of exp(-(y - datum) / H) along a straight ray from height a to height b (exact)
float ns_expMean(float a, float b, float H, float y0) {
  float ea = exp(-(a - y0) / H);
  if (abs(b - a) < 0.01) return ea;
  return H * (ea - exp(-(b - y0) / H)) / (b - a);
}
// mist density profile: 0 below (ceiling - depth), M up to the ceiling, M·exp(-(y-c)/Hm) above; G = antiderivative
float ns_mistRho(float y) {
  float c = uAerMist.y;
  return y < c - uAerMist.w ? 0.0 : y <= c ? uAerMist.x : uAerMist.x * exp(-(y - c) / uAerMist.z);
}
float ns_mistG(float y) {
  float c = uAerMist.y;
  if (y <= c) return uAerMist.x * max(y - c, -uAerMist.w);
  return uAerMist.x * uAerMist.z * (1.0 - exp(-(y - c) / uAerMist.z));
}
// optical depth of the mist along a ray of length L from height a to height b (Beer–Lambert, exact)
float ns_mistTau(float a, float b, float L) {
  if (uAerMist.x <= 0.0) return 0.0;
  if (abs(b - a) < 0.01) return L * ns_mistRho(a);
  return L * (ns_mistG(b) - ns_mistG(a)) / (b - a);
}
// light from the four nearest neon zones scattered into the view ray (single scattering, closed form)
vec3 ns_neonAir(vec3 ro, vec3 d, float L) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec3 rel = uAerGlowP[i].xyz - ro;
    float tc = dot(rel, d);
    // + a soft 5 m floor: a sign right beside the camera must not veil the whole frame
    float h = sqrt(max(dot(rel, rel) - tc * tc, 0.0) + 0.25 * uAerGlowP[i].w * uAerGlowP[i].w + 25.0);
    sum += uAerGlowC[i] * (atan((L - tc) / h) - atan(-tc / h)) / h;
  }
  return sum;
}
float ns_fogFactorH(float dist, vec3 d) {
  float k = 1.0;
  if (uAerHaze.w > 0.5) {
    float a = cameraPosition.y;
    k = clamp(ns_expMean(a, a + d.y * dist, uAerHaze.x, uAerHaze.y), uAerHaze.z, 1.8);
  }
  float f = 1.0 - exp(-uAerFogDensity * uAerFogDensity * dist * dist * k);
  f = max(f, 1.0 - exp(-dist / 11000.0));
  return max(f, smoothstep(0.62 * uAerFogFull, uAerFogFull, dist));
}
vec3 ns_applyFog(vec3 col, float dist, vec3 dir) {
  vec3 d = normalize(dir);
  if (uAerHaze.w > 0.5) {
    float a = cameraPosition.y;
    float tm = ns_mistTau(a, a + d.y * dist, dist);
    if (tm > 0.0) {
      vec3 mc = ns_sky(normalize(vec3(d.x, 0.035, d.z))) * uAerMistTone.x;
      col = mix(col, mc, 1.0 - exp(-tm));
    }
    if (uAerMistTone.y > 0.0) col += ns_neonAir(cameraPosition, d, dist) * uAerMistTone.y;
  }
  return mix(col, ns_sky(d), ns_fogFactorH(dist, d));
}
`;

/** Uniform set shared by reference (the sky dome, fog chunks, snow). */
export const AERIAL_UNIFORMS = {
  uAerZenith: U.uSkyZenith,
  uAerHorizon: U.uSkyHorizon,
  uAerMoonDir: U.uMoonDir,
  uAerMoonColor: U.uMoonColor,
  uAerFogDensity: U.uFogDensity,
  uAerFogFull: U.uFogFull,
  uAerSkyScale: U.uSkyScale,
  uAerCity: U.uBiome,
  uAerCityCol: U.uCityGlow,
  uAerDawn: U.uDawnGlow,
  uAerHaze: U.uHaze,
  uAerMist: U.uMist,
  uAerMistTone: U.uMistTone,
  uAerGlowP: U.uGlowPos,
  uAerGlowC: U.uGlowCol,
};

/** Replace three's fog chunks with the aerial-perspective versions. Call once, before any material compiles. */
export function installAerialChunks() {
  THREE.ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogDir;
#endif`;
  THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG
  vFogDepth = length(mvPosition.xyz);
  vFogDir = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz; // view-space -> world-space direction
#endif`;
  THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
  ${AERIAL_GLSL}
  varying float vFogDepth;
  varying vec3 vFogDir;
#endif`;
  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
  gl_FragColor.rgb = ns_applyFog(gl_FragColor.rgb, vFogDepth, vFogDir);
#endif`;
}

/** Make sure a material feeds the aerial uniforms to its program (wraps any existing onBeforeCompile). */
export function ensureAerial(m: THREE.Material) {
  if (m.userData.nsAerial) return;
  m.userData.nsAerial = true;
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = function (shader, renderer) {
    Object.assign(shader.uniforms, AERIAL_UNIFORMS);
    prev.call(this, shader, renderer);
  };
}

/** Walk the scene and hook every material (cheap; run before each render so on-demand meshes are covered). */
export function hookAerial(root: THREE.Object3D) {
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!mat) return;
    if (Array.isArray(mat)) mat.forEach(ensureAerial);
    else ensureAerial(mat);
  });
}
