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
vec3 ns_applyFog(vec3 col, float dist, vec3 dir) {
  return mix(col, ns_sky(normalize(dir)), ns_fogFactor(dist));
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
