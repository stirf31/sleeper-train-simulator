import type { Biome, CabinLighting, CameraMode, JourneyMode, QualityTier, WorldEvent } from '../types/world';

/** Typed event map. Add events here, never ad-hoc strings. */
export interface WorldEvents {
  'camera:request': { mode: CameraMode; instant?: boolean };
  'camera:changed': { mode: CameraMode; interior: boolean };
  'camera:auto': { enabled: boolean };
  /** The user touched the camera controls (drag / pinch / wheel). */
  'camera:user': Record<string, never>;
  'gyro:toggle': Record<string, never>;
  'gyro:state': { on: boolean };
  'cabin:lighting': { lighting: CabinLighting };
  'cabin:blind': { blind: number };
  'quality:changed': { tier: QualityTier; dpr: number };
  'world:event-enter': WorldEvent;
  'world:event-exit': WorldEvent;
  'fade:request': { durationMs: number; midpoint: () => void };
  resize: { width: number; height: number };
  /** Journey & pacing controls (UI → journeyDirector). */
  'journey:speed': { trainSpeed: number };
  'journey:mode': { mode: JourneyMode };
  /** Switch world now (dip to black) and remember it as the boot biome. */
  'journey:start-biome': { biome: Biome };
  'journey:durations': { hokkaido?: number; tokyo4500?: number; desert?: number };
  /** QA / "next chapter": pretend `seconds` more have elapsed in the current biome. */
  'journey:advance': { seconds: number };
  /** Jump ahead (behind a dip to black) to the next sight, or the next tunnel / portal mouth. */
  'journey:skip': { to: 'sight' | 'tunnel' };
  /** Result of a skip: where we landed (event kind), or why not. */
  'journey:skipped': { to: 'sight' | 'tunnel'; kind?: string; reason?: string };
  /** Director → everyone: the world behind the portal is now `biome`. */
  'journey:biome': { biome: Biome };
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<keyof WorldEvents, Set<Handler<unknown>>>();

  on<K extends keyof WorldEvents>(type: K, fn: Handler<WorldEvents[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(fn as Handler<unknown>);
    return () => set!.delete(fn as Handler<unknown>);
  }

  emit<K extends keyof WorldEvents>(type: K, payload: WorldEvents[K]): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const fn of set) (fn as Handler<WorldEvents[K]>)(payload);
  }
}
