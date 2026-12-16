import type { Biome, JourneyMode, JourneyState } from '../types/world';

/**
 * Journey preferences: persisted in localStorage ('ns.journey.v1') and overridable per visit by URL params
 *   ?biome=hokkaido|desert|tokyo4500   ?speed=0.25..2.5   ?journey=loop|continuous   ?dur=<hokkaido s>,<tokyo s>[,<desert s>]
 * The journey director applies loadJourneyPrefs() at boot; the journey HUD saves on every change.
 * Storage can throw (Safari private mode, sandboxed iframes, quota) — every access is guarded.
 */
export interface JourneyPrefs {
  startBiome: Biome;
  journeyMode: JourneyMode;
  trainSpeed: number;
  biomeDurationsSec: { hokkaido: number; tokyo4500: number; desert: number };
}

export const BIOME_NAMES: Record<Biome, string> = { hokkaido: 'Hokkaido Winter', desert: 'Desert Sand Sea', tokyo4500: 'Tokyo 4500' };

/** 75 → "1:15", 3725 → "1:02:05". */
export const formatClock = (s: number) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(x).padStart(2, '0')}`;
};

export const JOURNEY_PREFS_KEY = 'ns.journey.v1';
const DUR_MIN = 30, DUR_MAX = 4 * 3600;

const isBiome = (v: unknown): v is Biome => v === 'hokkaido' || v === 'tokyo4500' || v === 'desert';
const isMode = (v: unknown): v is JourneyMode => v === 'continuous' || v === 'loop';
const num = (v: unknown, lo: number, hi: number): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : undefined;
};

function readStored(): Partial<JourneyPrefs> {
  const out: Partial<JourneyPrefs> = {};
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(JOURNEY_PREFS_KEY); } catch { return out; }
  if (!raw) return out;
  let o: Record<string, unknown>;
  try { o = JSON.parse(raw) as Record<string, unknown>; } catch { return out; }
  if (!o || typeof o !== 'object') return out;
  if (isBiome(o.startBiome)) out.startBiome = o.startBiome;
  if (isMode(o.journeyMode)) out.journeyMode = o.journeyMode;
  // a stored 0 (paused) would boot a frozen train: never restore below a crawl
  const sp = num(o.trainSpeed, 0.05, 2.5);
  if (sp !== undefined) out.trainSpeed = sp;
  const d = o.biomeDurationsSec as Record<string, unknown> | undefined;
  if (d && typeof d === 'object') {
    const h = num(d.hokkaido, DUR_MIN, DUR_MAX), t = num(d.tokyo4500, DUR_MIN, DUR_MAX), ds = num(d.desert, DUR_MIN, DUR_MAX);
    if (h !== undefined && t !== undefined) out.biomeDurationsSec = { hokkaido: h, tokyo4500: t, desert: ds ?? 420 };
  }
  return out;
}

/** Stored prefs overridden by URL params. Only valid fields are present. */
export function loadJourneyPrefs(search: string = location.search): Partial<JourneyPrefs> {
  const out = readStored();
  let q: URLSearchParams;
  try { q = new URLSearchParams(search); } catch { return out; }
  const b = q.get('biome');
  if (isBiome(b)) out.startBiome = b;
  const j = q.get('journey');
  if (isMode(j)) out.journeyMode = j;
  const sp = q.get('speed');
  if (sp !== null && sp.trim() !== '') {
    const v = num(sp, 0.25, 2.5);
    if (v !== undefined) out.trainSpeed = v;
  }
  const dur = q.get('dur');
  if (dur) {
    const [a, c, e] = dur.split(',');
    const base = out.biomeDurationsSec ?? { hokkaido: 300, tokyo4500: 600, desert: 420 };
    const pick = (x?: string) => (x !== undefined && x.trim() !== '' ? num(x, DUR_MIN, DUR_MAX) : undefined);
    const h = pick(a), t = pick(c), ds = pick(e);
    if (h !== undefined || t !== undefined || ds !== undefined) {
      out.biomeDurationsSec = { hokkaido: h ?? base.hokkaido, tokyo4500: t ?? base.tokyo4500, desert: ds ?? base.desert };
    }
  }
  return out;
}

/** Persist the user-facing journey settings. A paused train (speed 0) keeps the last stored moving speed. */
export function saveJourneyPrefs(j: Pick<JourneyState, 'startBiome' | 'journeyMode' | 'trainSpeed' | 'biomeDurationsSec'>): boolean {
  try {
    const prev = readStored();
    const speed = j.trainSpeed >= 0.05 ? Math.min(2.5, j.trainSpeed) : prev.trainSpeed ?? 1;
    const data: JourneyPrefs = {
      startBiome: j.startBiome,
      journeyMode: j.journeyMode,
      trainSpeed: Math.round(speed * 100) / 100,
      biomeDurationsSec: { hokkaido: j.biomeDurationsSec.hokkaido, tokyo4500: j.biomeDurationsSec.tokyo4500, desert: j.biomeDurationsSec.desert },
    };
    window.localStorage.setItem(JOURNEY_PREFS_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
