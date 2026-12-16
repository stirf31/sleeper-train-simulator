import type { BuildingSocket } from '../../types/tokyoLighting';
import { hash2, mulberry32 } from '../../core/random';
import { TokyoRegistry } from './registry';

/**
 * Which sockets carry the large-format advertising (giant LED screens, plaza holograms, animatronics), and which
 * campaign each screen runs. Deterministic and ORDER-INDEPENDENT: the line is cut into fixed slots (a global
 * lattice in u), each slot picks at most one socket from a short u-window by a stable hash. So the neon mount / sign
 * layout (which skip claimed sockets) and the mega-ad system always agree, and a claim never depends on which other
 * chunks happen to be streamed (only on the sockets inside its own ≤ 60 m window).
 *
 * Distribution rules (all along the line, both sides counted together):
 *  - LED screens: ≤ 1 per 240 m slot, only from the first 80 m of the slot → ≥ 160 m between two screens.
 *    ~80 % of slots carry one when a big enough wall faces the line ⇒ ≈ 3 screens / km (was ≈ 40 / km).
 *  - Campaigns: a fixed weighted sequence over slots; a campaign never repeats within 3 consecutive slots
 *    (⇒ ≥ 640 m between two showings). Non-Hoshimi campaigns are weighted up (see CAMPAIGN_INFO).
 *  - Plaza holograms of the mascot: only in every 4th slot (≤ 1 / 960 m), and that slot then has no screen.
 *  - Animatronic maneki-neko: last 80 m of each 240 m slot ⇒ ≥ 160 m apart, ≈ 3 / km.
 *  - Every mega character piece (screen or hologram) is ≥ 150 m from the next; layoutSigns keeps its own hero
 *    boards ≥ 150 m from these (megaCharacterOf()).
 */
export type MegaKind = 'screen' | 'holo' | 'animatronic';

export interface MegaClaim { kind: MegaKind; campaign: number; slot: number }

/** Per-campaign info (index = campaign tile row in megaArt). `character`: which mascot appears on it. */
export interface CampaignInfo { name: string; character: 'hoshimi' | 'taiyo' | null; weight: number }
export const CAMPAIGN_INFO: CampaignInfo[] = [
  { name: '軌道ホテル orbital hotel', character: 'hoshimi', weight: 0.7 },
  { name: '量子ラーメン quantum ramen', character: 'hoshimi', weight: 0.8 },
  { name: 'ダイソン電力 Dyson power', character: 'taiyo', weight: 1.2 },
  { name: '月面リゾート lunar resort', character: 'hoshimi', weight: 0.7 },
  { name: '記憶旅行 memory travel', character: 'hoshimi', weight: 0.6 },
  { name: '星間鉄道 interstellar railway', character: 'hoshimi', weight: 0.8 },
  { name: 'ネオ酒 neo sake', character: 'taiyo', weight: 1.2 },
  { name: '雪見温泉 snow-view onsen', character: null, weight: 2.5 },
  { name: '北の寝台特急 Northern Sleeper line', character: null, weight: 2.5 },
  { name: '量子銀行 quantum bank', character: null, weight: 2.5 },
  { name: '宇宙エレベーター orbital elevator', character: null, weight: 2.5 },
  { name: '天気予報 Kardashev weather', character: null, weight: 2.5 },
  { name: '寿司 sushi bar', character: null, weight: 2.5 },
];

// Windows are aligned to the 80 m city chunks, so a slot's candidates always stream in together (no flip when a
// neighbouring chunk arrives at the far end of the streamed range).
export const SCREEN_SLOT = 240;   // m
export const SCREEN_WINDOW = 80;  // m (first chunk of each slot may host the screen / hologram)
export const HOLO_EVERY = 4;      // slots (≤ 1 hologram per 960 m)
export const CAT_SLOT = 240;
export const CAT_OFFSET = 160;    // cats use the third chunk of each slot
export const CAT_WINDOW = 80;
const SCREEN_P = 0.8, HOLO_P = 0.85, CAT_P = 0.7;
const MAX_X = 170;               // screens / holograms only where the line can see them

const h = (s: BuildingSocket, k: number) => hash2(s.buildingId, (Math.round(s.u * 2) + Math.round(s.y * 2) * 7919) | 0, 9100 + k);
/** Stable per-socket random in [0, 1). */
export const megaRand = h;

/** Campaign sequence over screen slots: weighted, no repeat within the previous 2 slots (also across the wrap). */
const SEQ_N = 128;
const SEQ: number[] = (() => {
  const n = CAMPAIGN_INFO.length, r = mulberry32(45000);
  const out: number[] = [];
  for (let i = 0; i < SEQ_N; i++) {
    const ban = new Set<number>([out[i - 1], out[i - 2]]);
    if (i >= SEQ_N - 2) { ban.add(out[0]); if (i === SEQ_N - 1) ban.add(out[1]); }
    let tot = 0;
    for (let c = 0; c < n; c++) if (!ban.has(c)) tot += CAMPAIGN_INFO[c].weight;
    let x = r() * tot, pick = -1;
    for (let c = 0; c < n; c++) { if (ban.has(c)) continue; pick = c; x -= CAMPAIGN_INFO[c].weight; if (x <= 0) break; }
    out.push(pick);
  }
  return out;
})();
export function campaignOfSlot(k: number): number { return SEQ[((k % SEQ_N) + SEQ_N) % SEQ_N]; }

function screenOk(s: BuildingSocket) {
  if (s.kind !== 'facade' || s.archetype === 'temple-podium' || s.y < -2 || Math.abs(s.x) > MAX_X) return false;
  return (s.width >= 14 && s.height >= 16) || (s.width >= 8 && s.height >= 18 && s.y > 2);
}
const holoOk = (s: BuildingSocket) => s.kind === 'plaza' && s.archetype !== 'temple-podium' && s.width >= 18 && Math.abs(s.x) < MAX_X;
const catOk = (s: BuildingSocket) => s.kind === 'roof' && s.y < 32 && s.width >= 6 && s.archetype !== 'temple-podium' && Math.abs(s.x) < MAX_X;
const slotHash = (k: number, salt: number) => hash2(k, 77, 9200 + salt);

/** Pure: compute the claims for a set of sockets (order-independent). */
export function computeMegaClaims(sockets: Iterable<BuildingSocket>): Map<BuildingSocket, MegaClaim> {
  const scr = new Map<number, BuildingSocket>(), hol = new Map<number, BuildingSocket>(), cat = new Map<number, BuildingSocket>();
  // per slot keep the candidate with the smallest stable hash (ties broken by position, so order never matters)
  const better = (a: BuildingSocket, b: BuildingSocket | undefined, k: number) => {
    if (!b) return true;
    const ha = h(a, k), hb = h(b, k);
    return ha !== hb ? ha < hb : a.u !== b.u ? a.u < b.u : a.x !== b.x ? a.x < b.x : a.y < b.y;
  };
  for (const s of sockets) {
    const k = Math.floor(s.u / SCREEN_SLOT);
    if (s.u - k * SCREEN_SLOT < SCREEN_WINDOW) {
      if (screenOk(s) && better(s, scr.get(k), 1)) scr.set(k, s);
      if (holoOk(s) && better(s, hol.get(k), 3)) hol.set(k, s);
    }
    const kc = Math.floor((s.u - CAT_OFFSET) / CAT_SLOT), rc = s.u - CAT_OFFSET - kc * CAT_SLOT;
    if (rc < CAT_WINDOW && catOk(s) && better(s, cat.get(kc), 2)) cat.set(kc, s);
  }
  const out = new Map<BuildingSocket, MegaClaim>();
  const holoSlot = (k: number) => ((k % HOLO_EVERY) + HOLO_EVERY) % HOLO_EVERY === 2 && slotHash(k, 3) < HOLO_P;
  for (const [k, s] of hol) if (holoSlot(k)) out.set(s, { kind: 'holo', campaign: -1, slot: k });
  for (const [k, s] of scr) {
    if (holoSlot(k) && hol.has(k)) continue;
    if (slotHash(k, 1) < SCREEN_P) out.set(s, { kind: 'screen', campaign: campaignOfSlot(k), slot: k });
  }
  for (const [k, s] of cat) if (slotHash(k, 2) < CAT_P && !out.has(s)) out.set(s, { kind: 'animatronic', campaign: -1, slot: k });
  return out;
}

// Registry-backed cache (recomputed when the set of streamed chunks changes). Tests may override the source.
let cacheVersion = -1;
let cache = new Map<BuildingSocket, MegaClaim>();
let override: Map<BuildingSocket, MegaClaim> | null = null;
/** Tests / offline tools: claim from this socket set instead of TokyoRegistry (null = back to the registry). */
export function setMegaClaimSource(sockets: Iterable<BuildingSocket> | null) { override = sockets ? computeMegaClaims(sockets) : null; }

export function megaClaimOf(s: BuildingSocket): MegaClaim | undefined {
  if (override) return override.get(s);
  if (TokyoRegistry.version !== cacheVersion) { cache = computeMegaClaims(TokyoRegistry.sockets()); cacheVersion = TokyoRegistry.version; }
  return cache.get(s);
}

export function megaKindOf(s: BuildingSocket): MegaKind | undefined { return megaClaimOf(s)?.kind; }

/** Campaign shown by a claimed screen (−1 when the socket is not a screen). */
export function megaCampaignOf(s: BuildingSocket): number { const c = megaClaimOf(s); return c && c.kind === 'screen' ? c.campaign : -1; }

/** True when the claimed piece shows a mascot character (screens: every current campaign; holograms: Hoshimi). */
export function megaCharacterOf(s: BuildingSocket): boolean {
  const c = megaClaimOf(s);
  if (!c) return false;
  if (c.kind === 'holo') return true;
  return c.kind === 'screen' && !!CAMPAIGN_INFO[c.campaign]?.character;
}
