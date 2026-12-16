/**
 * Shared contract for every system. Systems READ WorldState each frame and only the owner listed
 * beside each field WRITES it. Cross-system notifications go through EventBus (src/core/EventBus.ts).
 *
 * Coordinate conventions (all systems):
 *  - The train is the frame of reference and stays at the origin; the world scrolls past it.
 *  - The train travels toward -Z. +X is the scenic side (our compartment window faces +X).
 *  - Rail head is at y = 0. Track coordinate u = trackDistance - z (increases ahead of the train).
 *  - Units: metres, seconds, radians.
 */

export type QualityTier = 'low' | 'medium' | 'high';

export type InteriorCameraMode = 'seated' | 'freelook' | 'bed' | 'window';
export type ExteriorCameraMode = 'tracking' | 'rear' | 'wide' | 'front34' | 'orbit';
export type CameraMode = InteriorCameraMode | ExteriorCameraMode;

export const INTERIOR_MODES: readonly InteriorCameraMode[] = ['seated', 'freelook', 'bed', 'window'];
export const EXTERIOR_MODES: readonly ExteriorCameraMode[] = ['tracking', 'rear', 'wide', 'front34', 'orbit'];
export const isInteriorMode = (m: CameraMode): m is InteriorCameraMode =>
  (INTERIOR_MODES as readonly string[]).includes(m);

/** Scheduled, non-repeating set pieces along the line (Phase 2 fills most of these in). */
export type WorldEventKind =
  | 'forest' | 'open' | 'station' | 'chalet' | 'bridge' | 'tunnel' | 'crossing'
  /** mountain biomes: rolling foothills, a curving pass cut into a mountainside, the great river gorge */
  | 'foothills' | 'pass' | 'gorge'
  /** the line runs along the rim of a caldera lake (after Lake Mashū) */
  | 'caldera'
  /** the long granite portal tunnel between worlds (built like 'tunnel', curved so neither mouth is visible mid-bore) */
  | 'portal'
  /** Tokyo 4500: wide avenue, dense canyon blocks, Shuto expressway arches, flooded canal, arcology foundations, bay */
  | 'avenue' | 'canyon' | 'shuto' | 'canal' | 'arcology' | 'bay'
  | DesertKind;
/** Desert Sand Sea: rolling erg, open sand flats, the pylon corridor, a remote halt */
export type DesertKind = 'erg' | 'flats' | 'pylons' | 'halt';
export const DESERT_KINDS: readonly WorldEventKind[] = ['erg', 'flats', 'pylons', 'halt'];
export const isDesertKind = (k: WorldEventKind) => (DESERT_KINDS as readonly string[]).includes(k);
export const TOKYO_KINDS: readonly WorldEventKind[] = ['avenue', 'canyon', 'shuto', 'canal', 'arcology', 'bay'];
export const isTokyoKind = (k: WorldEventKind) => (TOKYO_KINDS as readonly string[]).includes(k);

export interface WorldEvent {
  kind: WorldEventKind;
  /** Track coordinate where the event begins / ends. */
  start: number;
  end: number;
  seed: number;
}

export interface TrainMotion {
  /** m/s along the track (owner: train). */
  velocity: number;
  /** Target cruise speed the train eases toward (owner: train / UI). */
  cruiseVelocity: number;
  /** Total metres travelled (owner: train). */
  trackDistance: number;
  /** Lateral sway (m) and roll (rad) applied to the carriage body (owner: train). */
  sway: number;
  roll: number;
  /** High-frequency vertical micro-vibration (m) (owner: train). */
  vibration: number;
  /** Track curvature (1/m, + = bends toward +X) and grade (rise per metre) under the train (owner: environment). */
  curvature: number;
  grade: number;
  /** Accumulated heading change of the line (rad); rotates the sky/moon relative to the track (owner: environment). */
  heading: number;
  /** Station stop (owner: environment): track distance to come to rest at (NaN = none), the service braking
   *  rate (m/s²), the acceleration cap (m/s²; gentle when pulling out), and the stop's phase for cameras / HUD. */
  stopAt: number;
  brake: number;
  accelCap: number;
  stop: 'run' | 'braking' | 'dwell' | 'departing';
  /** Seconds left at the platform while dwelling. */
  dwellLeft: number;
  /** Name (romaji) of the station we are stopping at / next stop. */
  stopName: string;
}

export type WeatherPhase = 'clear' | 'light' | 'steady' | 'heavy' | 'blizzard';

export interface Atmosphere {
  /** 0 = deep blue hour, 1 = full night (owner: lighting). */
  twilight: number;
  /** Legacy switch: 0 freezes the clock (tests / UI). Any positive value lets the clock run at clockRate. */
  twilightRate: number;
  /** Time of day as a cycle phase 0..1: dusk → night → pre-dawn → dawn → morning blue hour (owner: sky director). */
  clock: number;
  /** Clock phase advance per second (one full cycle = 1 / clockRate s). */
  clockRate: number;
  /** 0..1 strength of the eastern dawn glow (owner: sky director). */
  dawn: number;
  /** Weather phase and its smoothed multipliers on snowfall / wind / fog, plus cloud cover hiding stars & moon. */
  weather: { phase: WeatherPhase; next: WeatherPhase; snow: number; wind: number; fog: number; cloud: number; locked: boolean };
  /** Base snowfall 0..1 and current gust-modulated value (owner: weather). */
  snowfall: number;
  snowfallEffective: number;
  /** Wind in world space, m/s (owner: weather). Train-relative airflow is added by consumers. */
  wind: { x: number; z: number };
  /** Exponential fog density (owner: weather). */
  fogDensity: number;
  /** 0..1, how enclosed the line currently is (1 inside a tunnel) (owner: environment). */
  enclosure: number;
  /** Smoothed enclosure: 0 open air → 1 deep inside a tunnel. Drives moon/hemisphere/environment/sky
   *  attenuation to a ~0.01 floor so a blown-out candle means true darkness (owner: lighting). */
  tunnelFactor: number;
}

export interface CameraState {
  mode: CameraMode;
  /** True while a smooth transition is running (owner: camera). */
  transitioning: boolean;
  autoCinematic: boolean;
  interior: boolean;
}

export interface PerformanceState {
  tier: QualityTier;
  isMobile: boolean;
  /** Current device-pixel-ratio actually used by the renderer (owner: performance). */
  dpr: number;
  maxDpr: number;
  /** Smoothed FPS and frame-time (owner: performance). */
  fps: number;
  frameMs: number;
  /** renderer.info.render.calls for the whole last frame, post-processing included (owner: performance). */
  drawCalls: number;
  triangles: number;
  postprocessing: boolean;
}

/**
 * Compartment lighting mode: 'candle' (candlelight only, lamps a faint glow), 'dim' (default evening lounge:
 * sconces medium, pendants ~35 %), 'bright' (every lamp on), 'off' (candle blown out: window light only).
 */
export type CabinLighting = 'candle' | 'dim' | 'bright' | 'off';

export interface CabinState {
  /** Interior lighting mode (owner: UI). */
  lighting: CabinLighting;
  /** Roller blind, 0 = up (open) .. 1 = down to the sill (owner: UI; the blind eases there). */
  blind: number;
}

export type Biome = 'hokkaido' | 'tokyo4500' | 'desert';
/** The continuous journey's order: Hokkaido → Desert Sand Sea → Tokyo 4500 → Hokkaido … */
export const NEXT_BIOME: Record<Biome, Biome> = { hokkaido: 'desert', desert: 'tokyo4500', tokyo4500: 'hokkaido' };
export type JourneyMode = 'continuous' | 'loop';

/** Journey & pacing (owner: journeyDirector; UI writes only through bus events). */
export interface JourneyState {
  /** World the train is in (switches at the dark core of a portal tunnel). */
  biome: Biome;
  /** Tokyo 4500 weight of the look, 0..1, eased through the portal tunnel (drives sky, fog, neon, glass). */
  biomeBlend: number;
  /** Desert weight of the look, 0..1 (Hokkaido = 1 − biomeBlend − desertBlend). Only two worlds ever blend. */
  desertBlend: number;
  startBiome: Biome;
  journeyMode: JourneyMode;
  /** Speed multiplier of the cruise velocity, 0 (paused) … 2.5; the train eases toward it. */
  trainSpeed: number;
  biomeDurationsSec: { hokkaido: number; tokyo4500: number; desert: number };
  /** Seconds spent in the current biome (only advances while the train moves). */
  biomeElapsedSec: number;
  /** 0 outside a portal; ramps 0→1 from the portal entrance to its exit. */
  portalProgress: number;
  /** Track coordinate of the committed portal tunnel (NaN when none is scheduled). */
  portalStart: number;
  portalEnd: number;
}

export interface WorldState {
  /** Seconds since start (owner: main loop). */
  time: number;
  /** Last frame delta, clamped (owner: main loop). */
  dt: number;
  seed: number;
  train: TrainMotion;
  atmosphere: Atmosphere;
  camera: CameraState;
  perf: PerformanceState;
  cabin: CabinState;
  /** Currently relevant upcoming / active events (owner: environment). */
  events: WorldEvent[];
  journey: JourneyState;
}

/** Every system implements this. `update` must not allocate per frame. */
export interface WorldSystem {
  readonly name: string;
  update(state: WorldState): void;
  dispose?(): void;
}

export function createWorldState(seed = 1729): WorldState {
  return {
    time: 0,
    dt: 0,
    seed,
    train: { velocity: 0, cruiseVelocity: 19, trackDistance: 0, sway: 0, roll: 0, vibration: 0, curvature: 0, grade: 0, heading: 0, stopAt: NaN, brake: 0.55, accelCap: 3.0, stop: 'run', dwellLeft: 0, stopName: '' },
    atmosphere: {
      twilight: 0.18,
      twilightRate: 1 / 900,
      clock: 0.029,
      clockRate: 1 / 2400,
      dawn: 0,
      weather: { phase: 'steady', next: 'steady', snow: 1, wind: 1, fog: 1, cloud: 0.9, locked: false },
      snowfall: 0.62,
      snowfallEffective: 0.62,
      wind: { x: 0.6, z: 0 },
      fogDensity: 0.0085,
      enclosure: 0,
      tunnelFactor: 0,
    },
    camera: { mode: 'seated', transitioning: false, autoCinematic: false, interior: true },
    perf: {
      tier: 'high',
      isMobile: false,
      dpr: 1,
      maxDpr: 2,
      fps: 60,
      frameMs: 16.7,
      drawCalls: 0,
      triangles: 0,
      postprocessing: true,
    },
    cabin: { lighting: 'dim', blind: 0 },
    events: [],
    journey: {
      biome: 'hokkaido',
      biomeBlend: 0,
      desertBlend: 0,
      startBiome: 'hokkaido',
      journeyMode: 'continuous',
      trainSpeed: 1,
      biomeDurationsSec: { hokkaido: 300, tokyo4500: 600, desert: 420 },
      biomeElapsedSec: 0,
      portalProgress: 0,
      portalStart: Number.NaN,
      portalEnd: Number.NaN,
    },
  };
}
