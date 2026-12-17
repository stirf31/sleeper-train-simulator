import * as THREE from 'three';
import { U } from '../core/uniforms';
import { NOISE_GLSL, POOLS_GLSL, SPILL_GLSL } from '../shaders/chunks';
import { BEND_GLSL } from '../core/track';
import { AERIAL_GLSL, AERIAL_UNIFORMS } from '../shaders/aerial';
import { NEON_GLSL } from '../shaders/common.glsl';
import { SteamLayer } from './steam';
import { TRAIN, TRAIN_HALF_EXTENT } from '../core/constants';
import { vnoise } from '../core/terrain';
import { clamp, damp, smoothstep } from '../core/random';
import type { QualityTier, WorldState, WorldSystem } from '../types/world';

/**
 * GPU snow, adapted from SnowSystemThreeJS (src/snow.js): instanced billboards wrapped by mod() inside a
 * volume, with the per-flake figure-eight flutter. Additions for a moving train:
 *  - train-relative drift integrated on the CPU (per-layer modulo, so float32 never loses precision),
 *  - streaks: each quad is stretched along its view-space velocity (shutter-like motion blur),
 *  - warm catch-light from the analytic window spill, fog, and culling inside the carriage envelope.
 * Layers: `world` (around the train, all views), `near` (camera-proximate, exterior only),
 *         `wake` (powder kicked up along the rails, exterior only).
 * Tokyo 4500 keeps exactly the same snow (no rain): denser / gustier urban convergence, and every flake is lit by
 * the 8 nearest neon zones (translucent ice: Henyey-Greenstein forward scattering toward the camera when the tube is
 * behind the flake + a soft omni term), fading back to cold indigo between signs.
 */

interface LayerOpts {
  count: number;
  volume: THREE.Vector3;
  size: number;
  speed: number;
  sway: number;
  opacity: number;
  shutter: number;
  nearFade: [number, number];
  brightness: number;
  rise?: number;
  follow?: boolean;
  bokeh?: boolean;
  farFade?: [number, number];
}

const VERT = /* glsl */ `
uniform float uTime;
uniform vec3 uDriftL;
uniform vec3 uAirflow;
uniform vec3 uCenter;
uniform vec3 uVolume;
uniform float uSpeed, uSize, uSway, uShutter;
uniform vec2 uNearFade;
attribute vec3 aSeed;
attribute float aRand;
varying vec2 vQuad;
varying float vAlpha;
varying vec3 vCol;
uniform float uBrightness, uOpacity;
${AERIAL_GLSL}
uniform vec2 uTunnelZ;
uniform float uFollowTrack;
uniform float uTrainSpeed;
uniform vec2 uFarFade;
uniform float uBiome;      // 0 Hokkaido .. 1 Tokyo 4500 (neon rim light; the snow itself is identical)
uniform vec3 uCityGlow;
uniform float uDust;       // 0 snow .. 1 desert: low blowing sand (sandy, hugs the ground, streams sideways)
${BEND_GLSL}
${NOISE_GLSL}
#define NS_SPILL_REACH 6.0
${SPILL_GLSL}
${POOLS_GLSL}
${NEON_GLSL}
// Neon in-scattering of a translucent ice flake: HG phase (g = 0.55) on the angle between the light's travel
// direction and the flake→camera ray (bright rim when the tube is behind the flake) + a softer omni term.
vec3 ns_flakeNeon(vec3 p, vec3 toCam) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec3 d = uNeonPos[i].xyz - p;
    float r = uNeonPos[i].w;
    float d2 = dot(d, d);
    float att = max(0.0, 1.0 - d2 / (r * r));
    att *= att;
    float c = dot(-d * inversesqrt(max(d2, 1e-4)), toCam);
    const float g = 0.55;
    float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5);   // 0.19 (back) .. 7.7 (forward)
    acc += uNeonCol[i] * att * (0.45 + 0.4 * hg);
  }
  return acc;
}
void main() {
  vQuad = position.xy * 2.0;
  vec3 vol = uVolume;
  vec3 origin = uCenter - vol * 0.5;
  float speed = uSpeed * (0.6 + 0.7 * aRand);
  float phase = aRand * 6.2831853;
  float t = uTime;
  vec3 sway = vec3(
    sin(t * 0.7 + phase) + 0.35 * sin(t * 1.6 + phase * 1.7),
    0.0,
    cos(t * 0.6 + phase) + 0.35 * cos(t * 1.3 + phase * 1.3)) * uSway * (0.4 + 0.6 * aRand);
  vec3 disp = vec3(uDriftL.x, -speed * t, uDriftL.z) + sway;
  vec3 pos = mod(aSeed * vol + disp - origin, vol) + origin;
  // Aerodynamic slipstream (train-relative): the hull shoves flakes outward and up; behind the tail they swirl
  // in a curl-noise vortex street that decays over ~45 m. Scales with train speed.
  {
    float k = clamp(uTrainSpeed / 19.0, 0.0, 1.4);
    float sx = pos.x >= 0.0 ? 1.0 : -1.0;
    float gap = max(abs(pos.x) - ${TRAIN.halfWidth.toFixed(2)}, 0.0);
    float head = -${(TRAIN_HALF_EXTENT + 3.5).toFixed(1)}, tail = ${TRAIN_HALF_EXTENT.toFixed(1)};
    float alongHull = smoothstep(head - 6.0, head + 4.0, pos.z) * (1.0 - smoothstep(tail, tail + 3.0, pos.z));
    float hull = exp(-gap / 1.5) * alongHull * (1.0 - smoothstep(4.2, 6.0, pos.y));
    vec3 off = vec3(sx * hull * 1.2, hull * 0.45, 0.0);
    float behind = pos.z - tail;
    float wake = smoothstep(0.0, 5.0, behind) * exp(-behind / 45.0) * exp(-gap / 3.0) * (1.0 - smoothstep(3.5, 8.0, pos.y));
    vec2 cq = vec2(pos.x * 0.32, pos.y * 0.42) + vec2(0.0, behind * 0.07 - uTime * 0.7);
    float e = 0.2;
    float n0 = ns_vnoise(cq, 101u);
    float nx = ns_vnoise(cq + vec2(e, 0.0), 101u), ny = ns_vnoise(cq + vec2(0.0, e), 101u);
    vec2 curl = vec2(ny - n0, -(nx - n0)) / e;
    off.xy += curl * wake * 1.6 + vec2(sx * wake * 0.6, wake * 0.3);
    pos += off * k;
  }
  // straight track-space position for culling/lighting; visual position follows the curve if the layer hugs the track
  vec4 bnd = ns_bendAt(pos.z);
  vec3 vis = pos;
  if (uFollowTrack > 0.5) vis.xy += bnd.xy; else pos.xy -= bnd.xy;

  // Hide flakes inside the carriage envelope (cabin interior and shell).
  float inside = step(abs(pos.x), ${(TRAIN.halfWidth + 0.12).toFixed(2)}) * step(pos.y, ${(TRAIN.roofTop + 0.15).toFixed(2)})
               * step(-0.4, pos.y) * step(abs(pos.z), ${(TRAIN_HALF_EXTENT + 0.6).toFixed(2)});
  // ...and inside a tunnel bore
  inside = max(inside, step(uTunnelZ.x, pos.z) * step(pos.z, uTunnelZ.y) * step(abs(pos.x), 5.2) * step(pos.y, 8.5));

  vec4 mv = viewMatrix * vec4(vis, 1.0);
  vec3 vel = uAirflow + vec3(0.0, -speed, 0.0);
  vec3 vv = mat3(viewMatrix) * vel;
  float len = length(vv.xy);
  vec2 ax = len > 1e-4 ? vv.xy / len : vec2(0.0, 1.0);
  vec2 pp = vec2(ax.y, -ax.x); // rotation of (x,y) basis: keeps quad winding (no back-face cull)
  float size = uSize * (0.5 + aRand);
  float streak = len * uShutter;
  float width = size;
  mv.xy += (pp * position.x * width + ax * position.y * (size + streak)) * (1.0 - inside);
  gl_Position = projectionMatrix * mv;

  float depth = -mv.z;
  float fog = ns_fogFactor(length(mv.xyz));
  // flakes catch the window light from every side (omnidirectional form factor); cheaper reach for particles
  vec3 lit = ns_spill(pos, vec3(0.0, 1.0, 0.0), 1.0) * 2.2 + ns_pools(pos, vec3(0.0, 1.0, 0.0), 0.0) * 3.0;
  vec3 col = (uAerHorizon * 0.75 + uAerMoonColor * 0.35) * uAerSkyScale * uBrightness + lit;
  if (uBiome > 0.001) {
    // Tokyo: cold indigo between the signs (city glow from below), neon rim light near them
    vec3 toCam = normalize(cameraPosition - vis);
    col += (uCityGlow * 0.9 + vec3(0.010, 0.012, 0.030)) * uBrightness * uAerSkyScale * uBiome;
    vec3 nl = ns_flakeNeon(pos, toCam);
    nl /= 1.0 + 0.18 * max(nl.r, max(nl.g, nl.b));    // soft knee: a flake glints, it never turns into a lamp
    col += nl * 1.1 * uBiome;
  }
  float dustH = 1.0;
  if (uDust > 0.001) {
    vec3 sandC = (uAerHorizon * 0.9 + uAerMoonColor * 0.5) * vec3(1.0, 0.78, 0.56) * uAerSkyScale * uBrightness * 0.5 + lit * vec3(1.0, 0.85, 0.7) * 0.3;
    col = mix(col, sandC, uDust);
    dustH = mix(1.0, (1.0 - smoothstep(-1.0, 2.2, pos.y)) * 0.55, uDust);
  }
  vCol = mix(col, ns_sky(normalize(vis - cameraPosition)), fog);
  float energy = pow(size / (size + streak), 0.32);
  vAlpha = uOpacity * (0.55 + 0.45 * aRand) * energy * (1.0 - fog * 0.85) * (1.0 - inside)
         * smoothstep(uNearFade.x, uNearFade.y, depth) * (1.0 - smoothstep(uFarFade.x, uFarFade.y, depth)) * dustH;
}`;

const FRAG = /* glsl */ `
uniform float uBokeh;
varying vec2 vQuad;
varying float vAlpha;
varying vec3 vCol;
void main() {
  float d = length(vQuad);
  float disc = smoothstep(1.0, 0.15, d);
  float core = smoothstep(0.55, 0.0, d) * 0.5;
  // out-of-focus near flakes: a soft disc with a slightly brighter rim (lens bokeh), no hard core
  float bok = smoothstep(1.0, 0.55, d) * (0.75 + 0.25 * smoothstep(0.5, 0.9, d));
  float a = mix(disc + core, bok, uBokeh) * vAlpha;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vCol, a);
}`;

/** Shared dust-mode weight (owner: WeatherSystem). */
const DUST = { value: 0 };

class SnowLayer {
  readonly mesh: THREE.Mesh;
  readonly uniforms: Record<string, THREE.IUniform>;
  readonly geometry: THREE.InstancedBufferGeometry;
  /** Hokkaido instance budget; `extra` × more instances are allocated for the taller Tokyo column. */
  readonly max: number;
  readonly cap: number;
  baseSpeed = 1;
  baseOpacity = 1;
  constructor(o: LayerOpts, seed: number, extra = 1) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const cap = Math.floor(o.count * extra);
    const seeds = new Float32Array(cap * 3), rand = new Float32Array(cap);
    let s = seed >>> 0;
    const r = () => ((s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296);
    for (let i = 0; i < cap; i++) {
      seeds[i * 3] = r(); seeds[i * 3 + 1] = r(); seeds[i * 3 + 2] = r(); rand[i] = r();
    }
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 3));
    g.setAttribute('aRand', new THREE.InstancedBufferAttribute(rand, 1));
    g.instanceCount = o.count;
    this.geometry = g;
    this.max = o.count;
    this.cap = cap;
    this.baseSpeed = o.speed;
    this.baseOpacity = o.opacity;
    this.uniforms = {
      ...AERIAL_UNIFORMS,
      uTime: U.uTime, uAirflow: U.uAirflow, uSpillColor: U.uSpillColor, uSpillStrength: U.uSpillStrength, uOurSpill: U.uOurSpill, uOurBlind: U.uOurBlind, uOtherSpill: U.uOtherSpill,
      uTunnelZ: U.uTunnelZ, uPool: U.uPool, uPoolCol: U.uPoolCol, uBend: U.uBend,
      uFollowTrack: { value: o.follow ? 1 : 0 },
      uTrainSpeed: { value: 19 },
      uBokeh: { value: o.bokeh ? 1 : 0 },
      uBiome: U.uBiome, uCityGlow: U.uCityGlow, uNeonPos: U.uNeonPos, uNeonCol: U.uNeonCol, uDust: DUST,
      uFarFade: { value: new THREE.Vector2(...(o.farFade ?? [1e5, 2e5])) },
      uDriftL: { value: new THREE.Vector3() },
      uCenter: { value: new THREE.Vector3() },
      uVolume: { value: o.volume.clone() },
      uSpeed: { value: o.speed }, uSize: { value: o.size }, uSway: { value: o.sway },
      uShutter: { value: o.shutter }, uOpacity: { value: o.opacity }, uBrightness: { value: o.brightness },
      uNearFade: { value: new THREE.Vector2(...o.nearFade) },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms,
      transparent: true, depthWrite: false, blending: THREE.NormalBlending, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  /** Per-layer drift modulo the volume keeps float32 inputs small forever. */
  setDrift(dx: number, dz: number) {
    const v = this.uniforms.uVolume.value as THREE.Vector3;
    (this.uniforms.uDriftL.value as THREE.Vector3).set(((dx % v.x) + v.x) % v.x, 0, ((dz % v.z) + v.z) % v.z);
  }
  /** `scale` > 1 uses the extra Tokyo instances (same seeds: the first `max` flakes never change). */
  setFraction(f: number, scale = 1) {
    this.geometry.instanceCount = Math.max(1, Math.min(this.cap, Math.floor(clamp(f, 0, 1) * this.max * scale)));
  }
}

/** Over Tokyo the world layer's column reaches down to the street (y = −14) so flakes fall past the shopfronts. */
const TOKYO_COLUMN = new THREE.Vector3(64, 33, 140);
/** Atmosphere switches: ?atmo=off restores the old distance-only fog (A/B); ?mist= ?hazeH= ?tone= ?neon= tune it. */
const ATMO_Q = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
const ATMO = {
  on: ATMO_Q.get('atmo') !== 'off',
  mist: Number(ATMO_Q.get('mist') ?? 0.35),
  tkMist: Number(ATMO_Q.get('tkmist') ?? 1),
  hazeH: Number(ATMO_Q.get('hazeH') ?? 250),
  tone: Number(ATMO_Q.get('tone') ?? 0.9),
  neon: Number(ATMO_Q.get('neon') ?? 0.006),
  dsHaze: Number(ATMO_Q.get('dshaze') ?? 0.7),
  dsH: Number(ATMO_Q.get('dsH') ?? 150),
};
/** Radiation-fog build-up over the clock (phase, amount). */
const MIST_CLOCK: [number, number][] = [[0, 0], [0.16, 0.45], [0.56, 1], [0.74, 1], [0.88, 0.25], [1, 0]];
const GLOW_KEY = new Float32Array(8);
function piecewise(x: number, pts: [number, number][]) {
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    if (x <= x1) { const [x0, y0] = pts[i - 1]; return y0 + (y1 - y0) * smoothstep(0, 1, (x - x0) / (x1 - x0)); }
  }
  return pts[pts.length - 1][1];
}
const TOKYO_CENTER_Y = 0.5;
/** Desert: blowing sand fills only the lowest few metres over the pan (ground ≈ −1.75). */
const DESERT_COLUMN_Y = 4.6;
const DESERT_CENTER_Y = 0.25;

const COUNTS: Record<QualityTier, { world: number; near: number; wake: number; bokeh: number }> = {
  high: { world: 18000, near: 2600, wake: 1600, bokeh: 260 },
  medium: { world: 9000, near: 1400, wake: 900, bokeh: 160 },
  low: { world: 5000, near: 800, wake: 500, bokeh: 90 },
};

export class WeatherSystem implements WorldSystem {
  readonly name = 'weather';
  readonly world: SnowLayer;
  readonly near: SnowLayer;
  readonly wake: SnowLayer;
  readonly bokeh: SnowLayer;
  private driftX = 0;
  private driftZ = 0;
  private wakeZ = 0;
  clear = 0;
  private bz = 0;
  private column = 'hk';
  readonly steam: SteamLayer;

  constructor(scene: THREE.Scene, tier: QualityTier, private camera: THREE.Camera) {
    const c = COUNTS[tier];
    this.world = new SnowLayer({
      count: c.world, volume: new THREE.Vector3(64, 19, 140), size: 0.024, speed: 1.15, sway: 0.35,
      opacity: 1.0, shutter: 0.010, nearFade: [0.05, 0.6], brightness: 2.6,
    }, 11, TOKYO_COLUMN.y / 19);
    this.world.uniforms.uCenter.value.set(0, 7.5, -38);
    this.near = new SnowLayer({
      count: c.near, volume: new THREE.Vector3(16, 10, 16), size: 0.014, speed: 1.0, sway: 0.3,
      opacity: 0.9, shutter: 0.012, nearFade: [1.2, 3.0], brightness: 2.4,
    }, 23);
    this.wake = new SnowLayer({
      count: c.wake, volume: new THREE.Vector3(6, 1.8, 96), size: 0.055, speed: -0.25, sway: 0.9,
      opacity: 0.4, shutter: 0.004, nearFade: [0.4, 1.5], brightness: 2.4, follow: true,
    }, 37);
    this.wake.uniforms.uCenter.value.set(0, 0.55, 12);
    // soft out-of-focus flakes right in front of the lens (exterior shots)
    this.bokeh = new SnowLayer({
      count: c.bokeh, volume: new THREE.Vector3(7, 6, 7), size: 0.085, speed: 0.8, sway: 0.25,
      opacity: 0.07, shutter: 0.002, nearFade: [0.2, 0.7], brightness: 1.8, bokeh: true, farFade: [2.4, 3.4],
    }, 53);
    scene.add(this.world.mesh, this.near.mesh, this.wake.mesh, this.bokeh.mesh);
    // Tokyo: faint steam wisps from street manholes and rooftop vents, swirling with the snow (1 draw call)
    this.steam = new SteamLayer(tier);
    scene.add(this.steam.mesh);
  }

  private exterior = true;
  /** Nearness of the caldera (0..1): the lake keeps its own bowl mist, the ground-mist layer stands back. */
  private cald = 0;
  setExterior(exterior: boolean) {
    this.exterior = exterior;
    this.near.mesh.visible = exterior;
    this.wake.mesh.visible = exterior;
    this.bokeh.mesh.visible = exterior;
  }

  /** Events near the train (s.events only covers the visible span; the clearing starts earlier). */
  private wide(s: WorldState) {
    return this.schedule ? this.schedule.filter((e) => e.end > s.train.trackDistance - 200 && e.start < s.train.trackDistance + 1000) : s.events;
  }
  schedule?: import('../types/world').WorldEvent[];

  update(s: WorldState): void {
    const a = s.atmosphere;
    const t = s.time;
    // Gusts: slow noise envelope drives wind, effective snowfall and fog.
    const gust = vnoise(t * 0.045, 1.5, 31) * 0.7 + vnoise(t * 0.17, 2.5, 32) * 0.3;
    // Over the gorge and the caldera the cloud breaks: snow thins and the air clears so the far rim is visible kilometres away.
    let clear = 0, cald = 0;
    const d = s.train.trackDistance;
    for (const e of this.wide(s)) {
      const dist = Math.max(e.start - d, d - e.end, 0);
      if (e.kind === 'gorge') clear = Math.max(clear, 1 - smoothstep(150, 900, dist));
      else if (e.kind === 'caldera') {
        clear = Math.max(clear, 1 - smoothstep(150, 900, dist));
        cald = Math.max(cald, 1 - smoothstep(150, 1000, dist));   // 0 where the event enters the 1 km window
      }
      else if (e.kind === 'pass') clear = Math.max(clear, 0.6 * (1 - smoothstep(100, 500, dist)));
    }
    this.clear = damp(this.clear, clear, 0.6, s.dt);
    this.cald = damp(this.cald, cald, 0.6, s.dt);
    // Tokyo 4500: the same Hokkaido snow front continues over the megacity. Urban convergence (waste-heat updrafts
    // feeding the band) makes it denser, and the street canyons channel faster, choppier gusts.
    const bz = s.journey.biomeBlend;
    const gustTk = clamp(gust * 0.75 + vnoise(t * 0.33, 4.5, 33) * 0.4 - 0.08, 0, 1);
    const g = gust + (gustTk - gust) * bz;
    // weather phase (sky director): snow / wind / fog multipliers. A blizzard is mostly wind + fog: the flake column
    // is already near full at heavy snowfall, so it reads as horizontal, blinding snow rather than "more flakes".
    const W = a.weather;
    const snowHk = clamp(a.snowfall * W.snow * (0.7 + 0.55 * gust) * (1 - 0.8 * this.clear), 0, 1);
    const snowTk = clamp(a.snowfall * (0.6 + 0.4 * W.snow) * (1.05 + 0.6 * gustTk), 0, 1);
    // Desert Sand Sea: no snow at all — a steady night wind across the line lifting low streams of sand
    const dz = s.journey.desertBlend;
    a.snowfallEffective = (snowHk + (snowTk - snowHk) * bz) * (1 - dz);
    const windHk = (0.4 + 2.2 * gust) * W.wind, windTk = (1.0 + 2.6 * gustTk) * (0.7 + 0.3 * W.wind);
    a.wind.x = windHk + (windTk - windHk) * bz;
    a.wind.x += (3.0 + 4.5 * gust - a.wind.x) * dz;
    DUST.value = dz;
    a.wind.z = (-0.3 + 0.8 * (g - 0.5)) * (0.6 + 0.4 * W.wind);
    const snowFog = (0.0058 + 0.0042 * snowHk) * W.fog * (1 - 0.95 * this.clear);
    // over the city the band is lifted by the heat island: a thin snow haze (not a white-out) so the megastructures
    // still read at 1–2.5 km (exp² 0.00080–0.00095; 100 % at 0.85 R regardless)
    const tkFog = (0.00056 + 0.00038 * snowTk) * (0.75 + 0.25 * W.fog);
    const dsFog = (0.00058 + 0.00028 * gust) * ATMO.dsHaze;    // dry haze: dunes read 2–3 km out
    a.fogDensity = ((snowFog + (tkFog - snowFog) * bz) * (1 - dz) + dsFog * dz) * (1 + a.enclosure * 1.5);
    this.updateAtmosphere(s, bz, dz);
    // rain is gone for good: the snow model owns Tokyo too; streets are slushy-wet under the neon (melt from waste heat)
    U.uRain.value = 0;
    U.uWet.value = bz;
    this.bz = bz;

    const v = s.train.velocity;
    const airZ = v + a.wind.z;
    U.uAirflow.value.set(a.wind.x, 0, airZ);
    this.driftX += a.wind.x * s.dt;
    this.driftZ += airZ * s.dt;
    U.uDrift.value.set(this.driftX, 0, this.driftZ);
    this.world.setDrift(this.driftX, this.driftZ);
    this.near.setDrift(this.driftX, this.driftZ);
    // Wake powder trails behind at most of the train speed and barely drifts sideways.
    this.wakeZ += v * 0.82 * s.dt;
    this.wake.setDrift(this.driftX * 0.15, this.wakeZ);
    U.uAirflow.value.z = airZ;

    this.near.uniforms.uCenter.value.copy(this.camera.position);
    this.bokeh.uniforms.uCenter.value.copy(this.camera.position);
    this.bokeh.setDrift(this.driftX, this.driftZ);
    for (const l of [this.world, this.near, this.wake, this.bokeh]) l.uniforms.uTrainSpeed.value = v;
    const f = (0.25 + 0.75 * a.snowfallEffective) * (1 - dz);
    // the column swaps at the biome swap (inside the bore's darkness, where flakes are culled anyway):
    // Tokyo reaches down to the street; the desert's is a low layer of blowing sand over the interdune pan
    const col = s.journey.biome === 'tokyo4500' ? 'tk' : s.journey.biome === 'desert' ? 'ds' : 'hk';
    if (col !== this.column) {
      this.column = col;
      (this.world.uniforms.uVolume.value as THREE.Vector3).set(64, col === 'tk' ? TOKYO_COLUMN.y : col === 'ds' ? DESERT_COLUMN_Y : 19, 140);
      (this.world.uniforms.uCenter.value as THREE.Vector3).y = col === 'tk' ? TOKYO_CENTER_Y : col === 'ds' ? DESERT_CENTER_Y : 7.5;
      this.world.setDrift(this.driftX, this.driftZ);
    }
    for (const l of [this.world, this.near, this.bokeh]) l.uniforms.uSpeed.value = l.baseSpeed * (1 - 0.96 * dz);
    // the desert keeps its air clean: no airborne specks at all (they read as snow) — layers fade out and hide
    this.world.setFraction(f, col === 'tk' ? TOKYO_COLUMN.y / 19 : 1);
    this.near.setFraction(f);
    this.bokeh.setFraction(f);
    const air = 1 - dz;
    for (const l of [this.world, this.near, this.bokeh, this.wake]) l.uniforms.uOpacity.value = l.baseOpacity * air;
    this.world.mesh.visible = air > 0.01;
    for (const l of [this.near, this.bokeh, this.wake]) l.mesh.visible = this.exterior && air > 0.01;
    this.wake.setFraction(clamp(v / 18, 0, 1));
    this.steam.update(s, this.bz);
  }

  /**
   * Two-layer atmosphere profile (shaders/aerial.ts): haze scale height per biome, a radiation-fog ground layer in
   * Hokkaido (clear, calm nights; builds through the night, thickest before dawn, burns off after sunrise; none in
   * snow or in a bore), humid low haze + neon in-scatter in Tokyo, clean air in the desert (haze weighting only).
   */
  private updateAtmosphere(s: WorldState, bz: number, dz: number) {
    if (!ATMO.on) { U.uHaze.value.w = 0; U.uMist.value.x = 0; U.uMistTone.value.y = 0; return; }
    const a = s.atmosphere, W = a.weather, hk = 1 - bz;
    const bore = 1 - clamp(a.tunnelFactor, 0, 1);
    U.uHaze.value.set((ATMO.hazeH * hk + 260 * bz) * (1 - dz) + ATMO.dsH * dz, 0, 0.3, 1);
    // radiation fog: time of night (dusk 0 → night .16 → pre-dawn .56 → dawn .74 → morning .88) × clear and calm
    const tf = piecewise(a.clock, MIST_CLOCK);
    const wf = (1 - smoothstep(0.3, 0.9, W.snow)) * (1 - smoothstep(0.7, 1.25, W.wind));
    const mHk = 0.010 * ATMO.mist * tf * wf * (1 - this.cald);
    const mTk = 0.0035 * ATMO.tkMist;
    U.uMist.value.set((mHk * hk + mTk * bz) * (1 - dz) * bore, -2 - 4 * bz, 3 + 7 * bz, 25 + 5 * bz);
    U.uMistTone.value.set(ATMO.tone, ATMO.neon * bz * (1 - dz) * bore, 0, 0);
    // the four neon zones that light the air around the camera most (of the 8 nearest uploaded by the city)
    const cp = this.camera.position, P = U.uNeonPos.value, C = U.uNeonCol.value;
    for (let i = 0; i < 8; i++) {
      const p = P[i], c = C[i];
      const dx = p.x - cp.x, dy = p.y - cp.y, dzz = p.z - cp.z;
      GLOW_KEY[i] = (c.r + c.g + c.b) / (dx * dx + dy * dy + dzz * dzz + p.w * p.w + 1);
    }
    for (let k = 0; k < 4; k++) {
      let bi = 0;
      for (let i = 1; i < 8; i++) if (GLOW_KEY[i] > GLOW_KEY[bi]) bi = i;
      U.uGlowPos.value[k].copy(P[bi]);
      U.uGlowCol.value[k].copy(C[bi]);
      GLOW_KEY[bi] = -1;
    }
  }
}
