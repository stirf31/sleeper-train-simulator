import { clamp, damp, mulberry32, smoothstep } from '../core/random';
import type { WeatherPhase, WorldState, WorldSystem } from '../types/world';

/**
 * Time of day and weather, as slow scheduled phases (runs before lighting and weather, which only read them).
 *
 * Clock (phase 0..1 of one cycle, default 40 min):
 *   0.00 dusk      blue hour → night, afterglow low in the west
 *   0.16 night     moon, stars (when the cloud breaks)
 *   0.56 pre-dawn  the sky lightens from below in the east, stars fade
 *   0.74 dawn      rose/amber band on the eastern horizon, cold blue light on the snow
 *   0.88 morning   the glow dies back into an overcast blue hour, which the next dusk continues
 * `twilight` (0 blue hour .. 1 night) and `dawn` (0..1) are derived; lighting maps them to the palette.
 *
 * Weather is a seeded Markov walk over clear / light / steady / heavy / blizzard with dwell times per phase; the
 * multipliers ease toward each phase's targets (~25 s), so there is never a hard switch.
 */
export const CLOCK = { dusk: 0, night: 0.16, predawn: 0.56, dawn: 0.74, morning: 0.88 } as const;

const PHASES: Record<WeatherPhase, { snow: number; wind: number; fog: number; cloud: number; dwell: [number, number]; to: WeatherPhase[] }> = {
  clear:    { snow: 0.1,  wind: 0.55, fog: 0.4,  cloud: 0.12, dwell: [90, 170],  to: ['light', 'light', 'steady'] },
  light:    { snow: 0.5,  wind: 0.8,  fog: 0.75, cloud: 0.55, dwell: [100, 200], to: ['clear', 'steady', 'steady'] },
  steady:   { snow: 1.0,  wind: 1.0,  fog: 1.0,  cloud: 0.9,  dwell: [120, 240], to: ['light', 'heavy', 'heavy', 'light', 'clear'] },
  heavy:    { snow: 1.32, wind: 1.35, fog: 1.45, cloud: 1.0,  dwell: [80, 160],  to: ['steady', 'steady', 'blizzard'] },
  blizzard: { snow: 1.62, wind: 2.3,  fog: 2.3,  cloud: 1.0,  dwell: [45, 90],   to: ['heavy'] },
};
export const WEATHER_PHASES = Object.keys(PHASES) as WeatherPhase[];

/** Darkness (0 blue hour .. 1 night) and dawn glow for a clock phase. */
export function clockLight(phase: number): { twilight: number; dawn: number } {
  const p = ((phase % 1) + 1) % 1;
  if (p < CLOCK.night) return { twilight: p / CLOCK.night, dawn: 0 };
  if (p < CLOCK.predawn) return { twilight: 1, dawn: 0 };
  if (p < CLOCK.dawn) { const k = (p - CLOCK.predawn) / (CLOCK.dawn - CLOCK.predawn); return { twilight: 1 - 0.45 * k, dawn: 0.5 * smoothstep(0, 1, k) }; }
  if (p < CLOCK.morning) { const k = (p - CLOCK.dawn) / (CLOCK.morning - CLOCK.dawn); return { twilight: 0.55 * (1 - k), dawn: 0.5 + 0.5 * smoothstep(0, 0.6, k) }; }
  const k = (p - CLOCK.morning) / (1 - CLOCK.morning);
  return { twilight: 0, dawn: 1 - smoothstep(0, 1, k) };
}

/** Named times for URLs / tests. */
export const TIMES: Record<string, number> = { dusk: 0.03, night: 0.3, predawn: 0.66, dawn: 0.8, morning: 0.9 };

export class SkyDirector implements WorldSystem {
  readonly name = 'sky';
  private rand: () => number;
  private left: number;

  constructor(state: WorldState) {
    this.rand = mulberry32(state.seed * 7 + 11);
    const w = state.atmosphere.weather, ph = PHASES[w.phase];
    this.left = ph.dwell[0] + this.rand() * (ph.dwell[1] - ph.dwell[0]);
    w.next = this.pick(w.phase);
    this.snap(state);
  }

  private pick(from: WeatherPhase): WeatherPhase {
    const to = PHASES[from].to;
    return to[Math.floor(this.rand() * to.length) % to.length];
  }

  /** Jump the multipliers to the current phase (URL / test / reinit). */
  snap(s: WorldState) {
    const w = s.atmosphere.weather, t = PHASES[w.phase];
    w.snow = t.snow; w.wind = t.wind; w.fog = t.fog; w.cloud = t.cloud;
    const l = clockLight(s.atmosphere.clock);
    s.atmosphere.twilight = l.twilight; s.atmosphere.dawn = l.dawn;
  }

  /** Force a phase (lock = stay there) or release the schedule (null). */
  setWeather(s: WorldState, phase: WeatherPhase | null, snap = false) {
    const w = s.atmosphere.weather;
    if (phase === null) { w.locked = false; return; }
    w.phase = phase; w.next = this.pick(phase); w.locked = true;
    if (snap) this.snap(s);
  }

  /** Twilight given directly (legacy ?twilight=): place the clock on the dusk ramp at that darkness. */
  static clockForTwilight(t: number) { return clamp(t, 0, 1) * CLOCK.night; }

  update(s: WorldState): void {
    const a = s.atmosphere, w = a.weather, dt = s.dt;
    if (a.twilightRate > 0 && a.clockRate > 0) a.clock = (a.clock + a.clockRate * dt) % 1;
    const l = clockLight(a.clock);
    a.twilight = l.twilight;
    a.dawn = l.dawn;

    if (!w.locked) {
      this.left -= dt;
      if (this.left <= 0) {
        w.phase = w.next;
        const ph = PHASES[w.phase];
        this.left = ph.dwell[0] + this.rand() * (ph.dwell[1] - ph.dwell[0]);
        w.next = this.pick(w.phase);
      }
    }
    const t = PHASES[w.phase];
    // snow builds a little slower than it clears; wind leads the snow, fog lags it
    w.wind = damp(w.wind, t.wind, 1 / 14, dt);
    w.snow = damp(w.snow, t.snow, t.snow > w.snow ? 1 / 30 : 1 / 22, dt);
    w.fog = damp(w.fog, t.fog, 1 / 34, dt);
    w.cloud = damp(w.cloud, t.cloud, 1 / 40, dt);
  }

  /** Seconds left in the current weather phase (HUD / tests). */
  get remaining() { return this.left; }
}
