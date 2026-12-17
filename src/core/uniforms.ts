import * as THREE from 'three';
import { bend } from './track';

/**
 * Uniform objects shared BY REFERENCE across every custom/patched material (SnowSystemThreeJS pattern:
 * snow and ground accumulation share uTime / uWind so they stay in lockstep).
 * Owners: lighting writes colours/moon/spill; train writes distance; weather writes fog/drift/snow.
 */
export const U = {
  uTime: { value: 0 },
  /** Train distance snapped to the ground grid step, and the remainder (owner: environment). */
  uDistBase: { value: 0 },
  uMoonDir: { value: new THREE.Vector3(0.55, 0.36, -0.75).normalize() },
  uMoonColor: { value: new THREE.Color(0.62, 0.7, 0.92) },
  uSkyZenith: { value: new THREE.Color() },
  uSkyHorizon: { value: new THREE.Color() },
  uAfterglow: { value: new THREE.Color() },
  uFogColor: { value: new THREE.Color() },
  uFogDensity: { value: 0.007 },
  uTwilight: { value: 0 },
  /** Eastern dawn glow colour × strength (0 at night); shared by the sky and the aerial fog. */
  uDawnGlow: { value: new THREE.Color(0, 0, 0) },
  /** 0..1 dawn factor and cloud cover (stars / moon disc / glints). */
  uDawn: { value: 0 },
  /** 0..1 desert weight (Desert Sand Sea), and the snow cover on world materials (0 in the desert). */
  uDesert: { value: 0 },
  uSnowCover: { value: 1 },
  uCloud: { value: 0.9 },
  uSpillColor: { value: new THREE.Color(1.0, 0.56, 0.24) },
  uSpillStrength: { value: 1 },
  uOtherSpill: { value: 1 },
  uOurSpill: { value: 0.75 },
  uOurBlind: { value: 0 },
  /** Integrated train-relative snow drift (m) and current relative airflow (m/s) (owner: weather). */
  uDrift: { value: new THREE.Vector3() },
  uAirflow: { value: new THREE.Vector3() },
  uSnowAmount: { value: 0.6 },
  uSparkle: { value: 1 },
  /** Angle (rad) one screen pixel subtends vertically: pixel-footprint LOD for procedural detail. */
  uPxAngle: { value: 0.0015 },
  /** Nearest tunnel (track coords) for terrain/ground; the same bore in train-local z for snow culling. */
  uTunnel: { value: new THREE.Vector2(1e9, -1e9) },
  uTunnelZ: { value: new THREE.Vector2(1e9, -1e9) },
  uPool: { value: Array.from({ length: 12 }, () => new THREE.Vector4(0, -1000, 0, 0.001)) },
  uPoolCol: { value: Array.from({ length: 12 }, () => new THREE.Color(0, 0, 0)) },
  /** Light from passing practicals reaching our window (cabin adds it to the window fill). */
  uWindowFlash: { value: new THREE.Color(0, 0, 0) },
  /** Track bend table (see core/track.ts), shared by reference with the CPU array. */
  uBend: { value: bend },
  /** Aerial perspective: fog reaches 100 % here (0.85 × chunk radius); sky/fog brightness (tunnels → 0.01). */
  uFogFull: { value: 2800 },
  uChunkR: { value: 3400 },
  /** Far ring's snapped train distance (FAR_STEP grid). */
  uFarBase: { value: 0 },
  uSkyScale: { value: 1 },
  uMtn: { value: Array.from({ length: 4 }, () => new THREE.Vector4(1e9, -1e9, 0, 0)) },
  /** 0 = Hokkaido, 1 = Tokyo 4500 (journey.biomeBlend): snow caps fade, surfaces wet, sky turns to cloud deck. */
  uBiome: { value: 0 },
  /** Tokyo: the 8 nearest neon zones (train-local x, y, z, radius) and colour × intensity (owner: neon system). */
  uNeonPos: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, -1e4, 0, 0.001)) },
  uNeonCol: { value: Array.from({ length: 8 }, () => new THREE.Color(0, 0, 0)) },
  /** Tokyo light pollution colour on the cloud deck / haze (owner: lighting). */
  uCityGlow: { value: new THREE.Color(0.11, 0.05, 0.14) },
  /** The two practical lights (tunnel / station / signal / street lamps) best placed to shine in through our window:
   *  world position + radius, and colour × intensity (written with the light pools; read by the cabin). */
  uWinSrc: { value: [new THREE.Vector4(0, -1e4, 0, 0.001), new THREE.Vector4(0, -1e4, 0, 0.001)] },
  uWinSrcCol: { value: [new THREE.Color(0, 0, 0), new THREE.Color(0, 0, 0)] },
  /** Rain amount 0..1 (owner: weather) and the street wetness 0..1 (owner: weather). */
  uRain: { value: 0 },
  uWet: { value: 0 },
  uGorge: { value: new THREE.Vector4(1e9, -1e9, 210, 0) },
  /** Atmosphere (owner: weather; shaders/aerial.ts). Haze height weighting: (scale height m, datum y, min factor,
   *  on 0/1). Off = the old distance-only fog exactly. */
  uHaze: { value: new THREE.Vector4(0, 0, 1, 0) },
  /** Ground mist layer: (density 1/m below the ceiling, ceiling y, scale height above it m, layer depth m). */
  uMist: { value: new THREE.Vector4(0, -2, 3, 25) },
  /** Mist look: (brightness × low-sky colour, neon in-scatter gain, -, -). */
  uMistTone: { value: new THREE.Vector4(0.9, 0, 0, 0) },
  /** Four nearest neon zones for in-scatter in the humid Tokyo air (copied from uNeonPos/uNeonCol; world space). */
  uGlowPos: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, -1e4, 0, 0.001)) },
  uGlowCol: { value: Array.from({ length: 4 }, () => new THREE.Color(0, 0, 0)) },
  /** Tokyo facade realism switches (worlds/tokyo4500/tkdetail.ts): (age, variety, interiors, billboard-light gain). */
  uTkFx: { value: new THREE.Vector4(1, 1, 1, 1.6) },
  /** 10 billboard / screen zones nearest the camera (train-local): (pos, reach), colour × intensity × fade,
   *  (normal x, normal z, half width, half height). Written by NeonLights.uploadBoards. */
  uBoardPos: { value: Array.from({ length: 10 }, () => new THREE.Vector4(0, -1e4, 0, 0.001)) },
  uBoardCol: { value: Array.from({ length: 10 }, () => new THREE.Color(0, 0, 0)) },
  uBoardExt: { value: Array.from({ length: 10 }, () => new THREE.Vector4(1, 0, 0, 0)) },
  /** Caldera lake (Lake Mashū): (centre u, active, -, -). Mirrors terrain.ts `caldera`. */
  uCald: { value: new THREE.Vector4(1e9, 0, 0, 0) },
};
export type SharedUniforms = typeof U;
