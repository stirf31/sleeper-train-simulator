import * as THREE from 'three';
import { U } from '../core/uniforms';
import { AERIAL_GLSL, AERIAL_UNIFORMS } from '../shaders/aerial';
import { NOISE_GLSL } from '../shaders/chunks';
import { clamp, smoothstep, damp } from '../core/random';
import type { WorldState, WorldSystem } from '../types/world';

/**
 * Cold blue-hour / moonlit exterior vs warm tungsten practicals.
 * Owns: sky dome, hemisphere + moon lights, scene fog colour, the shared colour uniforms and twilight.
 * Cabin practical lights are created by the cabin system but their intensities are scaled here.
 */

// Palette keyed by twilight (0 = blue hour, 1 = night). sRGB hex, converted to linear by THREE.Color.
/** Tokyo 4500 at night in snow: cold indigo air under a low snow-cloud deck lit from below by the city's neon. */
const T = {
  zenith: '#06060f', horizon: '#1a1330', afterglow: '#000000',
  hemiSky: '#3b2f6e', hemiGround: '#3a1a40', moon: '#7a6aa8', fog: 0.0011,
};
const P = {
  zenith: ['#1a2c52', '#060c1c'],
  horizon: ['#6f84a6', '#1a2640'],
  afterglow: ['#c48f7a', '#2a2a44'],
  hemiSky: ['#7d95c0', '#33476e'],
  hemiGround: ['#4a5368', '#1c2233'],
  moon: ['#aebfe8', '#a9bdf0'],
} as const;

/** Dawn at full strength (blue-hour darkness): a lighter, rose-tinged sky and cool clean light on the snow. */
const D = {
  zenith: '#2f4c80', horizon: '#9a9cbc', glow: '#ff9c72',
  hemiSky: '#9fb2d6', hemiGround: '#5c6680', moon: '#c4cfe8',
  cityZenith: '#16173a', cityHorizon: '#4b3358',
} as const;

/** Desert Sand Sea: dry, clear air — deeper indigo zenith, a dusty rose-amber horizon at dusk, warm sand bounce,
 *  a bright silver moon. Keyed by twilight like P; DD is its dawn. */
const DS = {
  zenith: ['#22305c', '#060918'],
  horizon: ['#b27b5f', '#221d33'],
  afterglow: ['#e8935a', '#3a2836'],
  hemiSky: ['#8890b8', '#353a58'],
  hemiGround: ['#8f6649', '#3a2c26'],
  moon: ['#e0d9d6', '#d6d6e2'],
} as const;
const DD = { zenith: '#38508a', horizon: '#d4a68a', hemiSky: '#a9b4d8', hemiGround: '#9c7558', moon: '#dcdfee' } as const;

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // pin to far plane
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uAfterglow;
uniform float uTwilight, uTime, uDawn, uCloud;
uniform float uDesert, uHeading;   // desert weight; train heading (rad) — stars live in the sky's frame, not the train's
varying vec3 vDir;
${AERIAL_GLSL}
${NOISE_GLSL}
// blackbody-ish star colour from temperature (K), normalised to unit luminance-ish
vec3 starColor(float T) {
  vec3 c3 = vec3(1.0, 0.56, 0.32);   // ~3200 K  M
  vec3 c4 = vec3(1.0, 0.78, 0.58);   // ~4500 K  K
  vec3 c5 = vec3(1.0, 0.94, 0.86);   // ~5800 K  G
  vec3 c7 = vec3(0.90, 0.93, 1.0);   // ~7500 K  A/F
  vec3 c9 = vec3(0.68, 0.77, 1.0);   // ~12000 K B/O
  vec3 c = T < 4500.0 ? mix(c3, c4, (T - 3200.0) / 1300.0)
         : T < 5800.0 ? mix(c4, c5, (T - 4500.0) / 1300.0)
         : T < 7500.0 ? mix(c5, c7, (T - 5800.0) / 1700.0)
         : mix(c7, c9, clamp((T - 7500.0) / 4500.0, 0.0, 1.0));
  return c / max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
}
float u01(uint h) { return float(h) * (1.0 / 4294967295.0); }
// one calibrated star per hashed cell (dw: sky-frame direction). mLo..mHi: magnitude range, p: fill probability.
vec3 ns_starLayer(vec3 dw, vec3 dTrack, float S, uint seed, float p, float mLo, float mHi) {
  vec3 g = dw * S;
  ivec3 cell = ivec3(floor(g));
  uvec3 uc = uvec3(cell + 4096);
  uint h0 = ns_pcg(uc.x + ns_pcg(uc.y + ns_pcg(uc.z + seed)));
  if (u01(h0) >= p) return vec3(0.0);
  uint h1 = ns_pcg(h0), h2 = ns_pcg(h1), h3 = ns_pcg(h2), h4 = ns_pcg(h3);
  vec3 sp = (vec3(cell) + 0.2 + 0.6 * vec3(u01(h1), u01(h2), u01(h3))) / S;
  vec3 sd = normalize(sp);
  float lo = pow(10.0, 0.5 * mLo), hi = pow(10.0, 0.5 * mHi);
  float mag = 2.0 * log(lo + u01(h4) * (hi - lo)) / log(10.0);   // N(<m) ∝ 10^(0.5 m)
  float flux = pow(10.0, -0.4 * (mag - 1.0));
  float T = mix(3200.0, 12000.0, pow(u01(ns_pcg(h4 + 9u)), mag < 2.0 ? 0.8 : 2.2));
  float am = ns_airmass(max(dTrack.y, 0.0));
  float ext = exp(-0.3 * (am - 1.0));
  float scint = 1.0 + (0.12 + 0.45 * clamp((am - 1.0) / 10.0, 0.0, 1.0))
              * (ns_vnoise(vec2(uTime * 9.0, float(h1 % 1024u)), 99u) * 2.0 - 1.0);
  float pix = max(length(fwidth(dw)), 1e-4);
  float ang = length(dw - sd);
  float psf = exp(-(ang * ang) / (pix * pix * 0.8));
  return starColor(T) * flux * ext * scint * psf;
}
void main() {
  vec3 d = normalize(vDir);
  float el = d.y;
  vec3 col = ns_sky(d);
  // lingering afterglow low in the west (behind the line), fading with night
  vec3 west = normalize(vec3(-0.55, 0.0, 0.83));
  float az = max(dot(normalize(vec3(d.x, 0.0, d.z)), west), 0.0);
  col += uAfterglow * pow(az, 3.0) * exp(-max(el, 0.0) * 9.0) * (1.0 - uTwilight * 0.85) * 0.55 * uAerSkyScale;

  // Crescent moon: lit disc minus an offset dark disc, faint earthshine
  float md = dot(d, uAerMoonDir);
  vec3 mt = normalize(cross(uAerMoonDir, vec3(0.0, 1.0, 0.0)));
  vec3 shadowDir = normalize(uAerMoonDir + mt * 0.0062 + vec3(0.0, 0.0022, 0.0));
  float disc = smoothstep(0.99985, 0.99992, md);
  float shade = smoothstep(0.99984, 0.99991, dot(d, shadowDir));
  col += uAerMoonColor * (disc * (1.0 - shade) * 2.2 + disc * shade * 0.035) * uAerSkyScale * (1.0 - uAerCity)
       * (1.0 - 0.8 * uCloud) * (1.0 - 0.55 * uDawn);

  // Calibrated procedural starfield: one candidate star per cell (integer PCG hash), magnitude drawn from
  // N(<m) ∝ 10^(0.5 m) between m = -1.5 and 6.5, spectral temperature biased hot for bright stars,
  // extinction exp(-0.3·airmass) and scintillation growing with airmass. Computed in the SKY's frame (the track
  // heading undone, exactly as the moon is placed) so the stars turn with the moon on curves and never slide
  // with forward motion.
  if (el > -0.02) {
    float ch = cos(uHeading), sh = sin(uHeading);
    vec3 dw = vec3(d.x * ch - d.z * sh, d.y, d.x * sh + d.z * ch);
    // stars fade with the dawn and hide behind the snow cloud (a clear spell opens the sky)
    float night = smoothstep(0.15, 0.8, uTwilight) * (1.0 - smoothstep(0.05, 0.6, uDawn)) * (1.0 - 0.9 * uCloud);
    vec3 stars = ns_starLayer(dw, d, 210.0, 777u, 0.045, -1.5, 6.5);
    if (uDesert > 0.001 && night > 0.001) {
      // Desert: dry, dark air. A faint Milky Way along a fixed tilted great circle — soft glow, dark dust lanes,
      // and a deeper field of faint pinpoints (to m ≈ 7.5) that crowds into the band.
      vec3 gn = normalize(vec3(0.42, 0.52, 0.74));
      float b = dot(dw, gn);
      float n1 = ns_fbm(dw.xy * 7.0 + dw.z * 3.1, 611u, 4), n2 = ns_fbm(dw.zy * 7.0 - dw.x * 2.7 + 5.3, 612u, 4);
      float clump = 0.5 * (n1 + n2);
      float band = exp(-b * b / 0.022) * (0.55 + 0.9 * clump) + exp(-b * b / 0.0035) * 0.6 * clump;
      float lane = smoothstep(0.45, 0.72, ns_fbm(dw.xz * 11.0 + dw.y * 4.0 + 9.1, 613u, 4)) * exp(-b * b / 0.004);
      band *= 1.0 - 0.85 * lane;
      float hz = smoothstep(0.02, 0.3, el);                         // thick horizon air swallows it
      vec3 glow = vec3(0.0080, 0.0076, 0.0088) * band * hz;
      float extra = mix(0.05, 0.22, clamp(band, 0.0, 1.0)) * (1.0 - 0.7 * lane);
      stars += ns_starLayer(dw, d, 300.0, 991u, extra, 4.5, 7.5) * 0.8;
      col += glow * night * uDesert * uAerSkyScale * (1.0 - uAerCity);
      // a faint lift of airglow and scattered dune light just above the horizon
      col += uAerHorizon * 0.18 * exp(-max(el, 0.0) * 14.0) * uDesert * night * uAerSkyScale;
    }
    col += stars * night * 0.55 * uAerSkyScale * (1.0 - uAerCity);
  }
  // Tokyo 4500: a low snow-cloud deck (≈1.2 km), its underside lit violet / magenta / amber by the city
  if (uAerCity > 0.001 && el > 0.0) {
    vec2 cp = d.xz / max(el, 0.04) * 1.2 + vec2(uTime * 0.004, uTime * 0.011);
    float cov = ns_fbm(cp * 1.6, 501u, 5);
    float wisp = ns_fbm(cp * 5.0 + cov * 2.0, 502u, 3);
    float dens = smoothstep(0.32, 0.72, cov * 0.75 + wisp * 0.35);
    float low = exp(-el * 4.0);
    vec3 under = mix(uAerCityCol * 1.3, uAerCityCol * vec3(1.9, 1.1, 0.8) * 1.6, low) * (0.5 + 0.7 * wisp);
    vec3 cloud = mix(under * 0.25, under, dens) * uAerSkyScale;
    col = mix(col, cloud, uAerCity * (0.6 + 0.4 * dens) * smoothstep(0.015, 0.14, el)); // no smeared streaks at the horizon
  }
  // triangular dither
  vec2 fc = gl_FragCoord.xy;
  ivec2 fci = ivec2(fc);
  float n = ns_hash(fci, 401u) + ns_hash(fci, 402u) - 1.0;   // triangular-PDF integer hash (no sine)
  col += n / 512.0;
  gl_FragColor = vec4(col, 1.0);
}`;

export class LightingSystem implements WorldSystem {
  readonly name = 'lighting';
  readonly hemi: THREE.HemisphereLight;
  readonly moon: THREE.DirectionalLight;
  readonly sky: THREE.Mesh;
  /** Prefiltered sky reflections for exterior lacquer / metal. Refreshed as twilight advances. */
  readonly skyEnvTargets: THREE.Material[] = [];
  private pmrem?: THREE.PMREMGenerator;
  private envScene = new THREE.Scene();
  private envRT?: THREE.WebGLRenderTarget;
  private envTwilight = -1;
  private tmpA = new THREE.Color();
  private yAxis = new THREE.Vector3(0, 1, 0);
  private tmpB = new THREE.Color();

  constructor(private scene: THREE.Scene) {
    this.hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
    this.moon = new THREE.DirectionalLight(0xffffff, 0.4);
    this.moon.position.copy(U.uMoonDir.value).multiplyScalar(100);
    scene.add(this.hemi, this.moon);

    const geo = new THREE.SphereGeometry(1, 48, 24);
    const mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: { ...AERIAL_UNIFORMS, uAfterglow: U.uAfterglow, uTwilight: U.uTwilight, uTime: U.uTime, uDawn: U.uDawn, uCloud: U.uCloud, uDesert: U.uDesert, uHeading: this.uHeading },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.sky = new THREE.Mesh(geo, mat);
    this.sky.scale.setScalar(5000);
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    this.sky.name = 'sky';
    scene.add(this.sky);

    scene.fog = new THREE.FogExp2(0x000000, U.uFogDensity.value);
    const envSky = new THREE.Mesh(geo, mat);
    envSky.scale.setScalar(100);
    // snowfield below the horizon reflects brighter than the fog-coloured sky shader
    const snowDisc = new THREE.Mesh(new THREE.CircleGeometry(90, 32), new THREE.MeshBasicMaterial({ color: 0x3a4a66 }));
    snowDisc.rotation.x = -Math.PI / 2;
    snowDisc.position.y = -3;
    this.envScene.add(envSky, snowDisc);
  }

  /** Call once with the renderer; regenerates the sky PMREM when twilight has moved noticeably. */
  refreshSkyEnv(renderer: THREE.WebGLRenderer, force = false) {
    const key = U.uTwilight.value + 1.7 * U.uDawn.value;
    if (!force && Math.abs(key - this.envTwilight) < 0.03) return;
    this.envTwilight = key;
    this.pmrem ??= new THREE.PMREMGenerator(renderer);
    const disc = this.envScene.children[1] as THREE.Mesh;
    (disc.material as THREE.MeshBasicMaterial).color.copy(this.hemi.groundColor).lerp(U.uSkyHorizon.value, 0.5).multiplyScalar(0.9);
    const old = this.envRT;
    this.envRT = this.pmrem.fromScene(this.envScene, 0.035, 0.1, 500);
    for (const m of this.skyEnvTargets) {
      (m as THREE.MeshStandardMaterial).envMap = this.envRT.texture;
    }
    old?.dispose();
  }

  private lerpHex(pair: readonly [string, string], t: number, out: THREE.Color) {
    this.tmpA.set(pair[0]);
    this.tmpB.set(pair[1]);
    return out.copy(this.tmpA).lerp(this.tmpB, t);
  }

  private tmpC = new THREE.Color();
  private uHeading = { value: 0 };
  private moonWorld = new THREE.Vector3(0.55, 0.36, -0.75).normalize();

  update(s: WorldState): void {
    const a = s.atmosphere;
    // The sky is fixed in the world; the line turns under it. Express the moon in track space.
    U.uMoonDir.value.copy(this.moonWorld).applyAxisAngle(this.yAxis, s.train.heading);
    this.uHeading.value = s.train.heading;
    this.moon.position.copy(U.uMoonDir.value).multiplyScalar(100);
    // twilight / dawn come from the sky director's clock
    const t = smoothstep(0, 1, clamp(a.twilight, 0, 1));
    U.uTwilight.value = t;
    const dawn = clamp(a.dawn, 0, 1), cloud = clamp(a.weather.cloud, 0, 1);
    U.uDawn.value = dawn;
    U.uCloud.value = cloud;
    // the lighter dawn palette takes over as the darkness lifts (pre-dawn is still mostly night)
    const dk = dawn * (1 - t);

    this.lerpHex(P.zenith, t, U.uSkyZenith.value).lerp(this.tmpA.set(D.zenith), dk);
    this.lerpHex(P.horizon, t, U.uSkyHorizon.value).lerp(this.tmpA.set(D.horizon), dk);
    this.lerpHex(P.afterglow, t, U.uAfterglow.value).multiplyScalar(1 - dawn);
    // the glow: dim and deep red low in pre-dawn, rose-amber at dawn; muted by thick cloud
    U.uDawnGlow.value.set(D.glow).lerp(this.tmpA.setRGB(0.5, 0.16, 0.22), t * 0.6)
      .multiplyScalar(dawn * (0.55 + 0.45 * (1 - t)) * 0.42 * (1 - 0.45 * cloud));
    const bz = s.journey.biomeBlend;
    if (bz > 0) {
      U.uSkyZenith.value.lerp(this.tmpB.set(T.zenith).lerp(this.tmpA.set(D.cityZenith), dk), bz);
      U.uSkyHorizon.value.lerp(this.tmpB.set(T.horizon).lerp(this.tmpA.set(D.cityHorizon), dk), bz);
      U.uAfterglow.value.lerp(this.tmpA.set(T.afterglow), bz);
      U.uDawnGlow.value.multiplyScalar(1 - 0.55 * bz);   // the city deck swallows most of it
    }
    const dz = s.journey.desertBlend;
    if (dz > 0) {
      U.uSkyZenith.value.lerp(this.lerpHex(DS.zenith, t, this.tmpC).lerp(this.tmpA.set(DD.zenith), dk), dz);
      U.uSkyHorizon.value.lerp(this.lerpHex(DS.horizon, t, this.tmpC).lerp(this.tmpA.set(DD.horizon), dk), dz);
      U.uAfterglow.value.lerp(this.lerpHex(DS.afterglow, t, this.tmpC).multiplyScalar(1 - dawn), dz);
      U.uDawnGlow.value.multiplyScalar(1 + 0.35 * dz / Math.max(0.2, 1 - 0.45 * cloud));   // no cloud to mute it
      U.uCloud.value = cloud * (1 - dz);
    }
    // city glow on the haze pulses faintly with the Cherenkov conduits
    U.uCityGlow.value.setRGB(0.05, 0.022, 0.062).multiplyScalar(1 + 0.06 * Math.sin(s.time * 0.9));
    // Tunnel darkness: a smoothed factor attenuates every outdoor light source to a ~1 % floor.
    a.tunnelFactor = damp(a.tunnelFactor, a.enclosure, 3.0, s.dt);
    const tf = a.tunnelFactor;
    const outdoor = Math.max(0.01, 1 - tf);
    U.uSkyScale.value = outdoor;
    U.uOtherSpill.value = Math.max(0.0, 1 - 1.0 * a.tunnelFactor);
    this.scene.environmentIntensity = outdoor;
    // legacy fog colour (unused by the aerial chunks, kept for any material that reads scene.fog.color)
    U.uFogColor.value.copy(U.uSkyHorizon.value).multiplyScalar(0.8 * outdoor);
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.copy(U.uFogColor.value);
    fog.density = a.fogDensity;
    U.uFogDensity.value = a.fogDensity;

    this.lerpHex(P.hemiSky, t, this.hemi.color).lerp(this.tmpA.set(D.hemiSky), dk);
    this.lerpHex(P.hemiGround, t, this.hemi.groundColor).lerp(this.tmpA.set(D.hemiGround), dk);
    if (bz > 0) { this.hemi.color.lerp(this.tmpA.set(T.hemiSky), bz); this.hemi.groundColor.lerp(this.tmpA.set(T.hemiGround), bz); }
    if (dz > 0) {
      this.hemi.color.lerp(this.lerpHex(DS.hemiSky, t, this.tmpC).lerp(this.tmpA.set(DD.hemiSky), dk), dz);
      this.hemi.groundColor.lerp(this.lerpHex(DS.hemiGround, t, this.tmpC).lerp(this.tmpA.set(DD.hemiGround), dk), dz);
    }
    const open = outdoor; // a bore is pitch black (1 % floor)
    this.hemi.intensity = (1.2 - 0.55 * t) * (1 + 0.45 * dk) * open * (1 - 0.25 * bz);
    this.lerpHex(P.moon, t, this.moon.color).lerp(this.tmpA.set(D.moon), dk);
    if (bz > 0) this.moon.color.lerp(this.tmpA.set(T.moon), bz);
    if (dz > 0) this.moon.color.lerp(this.lerpHex(DS.moon, t, this.tmpC).lerp(this.tmpA.set(DD.moon), dk), dz);
    U.uMoonColor.value.copy(this.moon.color);
    // thin crescent: faint, cold — and hidden above Tokyo's cloud deck
    // the key light: moonlight at night, the cold diffuse dawn sky by morning; cloud softens it
    // the desert's dry air: no cloud, a brighter moon throwing crisp dune relief
    this.moon.intensity = (0.26 + 0.08 * t) * (1 + 0.35 * dk) * (1 - 0.35 * cloud * (1 - dz) * t) * open * (1 - 0.85 * bz) * (1 + 1.2 * dz);
    this.hemi.intensity *= 1 - 0.5 * dz;     // dry air: less sky fill, the dunes model in the moon's raking light

    // Windows read brighter as the exterior darkens.
    U.uSpillStrength.value = 0.75 + 0.6 * t;
    // no sky to reflect inside a bore
    for (const m of this.skyEnvTargets) (m as THREE.MeshStandardMaterial).envMapIntensity = (m.userData.envBase ??= (m as THREE.MeshStandardMaterial).envMapIntensity) * outdoor;
  }
}
