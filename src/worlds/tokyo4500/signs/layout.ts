import { hash2 } from '../../../core/random';
import type { AspectClass, LayoutFn, MountKind, PaletteId, SignDesign, SignFamily, SignLibrary, SignPlacement } from '../../../types/signLibrary';
import type { BuildingSocket } from '../../../types/tokyoLighting';
import { megaCharacterOf, megaKindOf } from '../megaClaims';

/**
 * Sign layout (Agent 3): BuildingSockets → SignPlacements. Deterministic in (sockets, seed): sockets are sorted by
 * position and every random choice is a stable hash of (building, socket position, seed, element index).
 * `range.lo / range.hi / range.near` are absolute track distances (u): sockets with u ≤ near get the full
 * Shinjuku-style layout, the rest one element each (the same first element the near layout starts with).
 *
 * Per façade (near band) — the Shinjuku rhythm, everything inside the socket with ≥ 0.5 m edge clearance:
 *  - street level: a flush shopfront marquee (wide), 1–2 standing light boxes (oki-kanban, vertical, freestanding);
 *  - 1–4 columns of stacked projecting BLADES at the façade edges (vertical designs only, double-sided, face normal
 *    = wall tangent), Kardashev towers one tall light-box banner instead;
 *  - optional upper flush panel (wide artwork or a square emblem; the hero slot), Kardashev telemetry strips;
 *  roofs: one billboard (wide / tall / square by hash); plazas: some freestanding totems (others stay free for the
 *  kinetic installations); arches: some soffit marquees; skybridges: one band (telemetry or marquee).
 *
 * Design choice per slot: only designs of the slot's aspect class whose ratio fits the slot box (the face keeps the
 * design ratio exactly; fill ≥ minFill so wide slots get wide artwork, not a postage stamp), weighted by family
 * affinity × era palette target (normalised by how many candidates carry that palette, so the street mix follows
 * the target whatever the library composition) × design weight; then constraints in order:
 *  1. no identical design within DEDUP_BIG (60 m) for boards ≥ 2.5 m, DEDUP_SMALL (25 m) for small blades / standees;
 *  2. no same palette (except 'mixed') between neighbours (centre distance < 2.5 m + half sizes);
 *  relaxed in that order (palette first) only when nothing fits; counts are exposed for QA.
 * Hero / character pieces: at most one per HERO_CELL (400 m) window, only in the middle 200 m of the cell, only on a
 * hero-capable slot (upper panel, roof, plaza totem), and ≥ 150 m from any mega character piece (LED screens /
 * holograms, megaCharacterOf) → ≥ 200 m between layout heroes, ≥ 150 m to the screens.
 * Brightness: palette luminance compensation × size falloff, big boards dimmed when they sit among small signs.
 * Phases: golden-ratio stagger along each socket's elements.
 */

const STREET = -14;
const DEDUP_BIG = 60, DEDUP_SMALL = 20, BIG_AREA = 12;
const HERO_CELL = 400, HERO_LO = 0, HERO_HI = 250, HERO_P = 0.8, HERO_CHAR_GAP = 150;
const GOLDEN = 0.618034;

type Era = BuildingSocket['era'];
type SlotKind = 'blade' | 'banner' | 'marquee' | 'panel' | 'emblem' | 'telemetry' | 'band' | 'standee' | 'roof' | 'totem' | 'soffit';

/** Family affinity per slot kind (unknown families: 0, except a small default when the aspect matches). */
const AFF: Record<SlotKind, Partial<Record<SignFamily, number>>> = {
  blade: { 'kanji-column': 1, 'lightbox-blade': 1 },
  banner: { 'lightbox-blade': 1, 'kanji-column': 0.6 },
  standee: { 'lightbox-blade': 1, 'kanji-column': 0.5 },
  marquee: { marquee: 1, 'neon-script': 0.7, synthwave: 0.2 },
  panel: { synthwave: 1, 'neon-script': 0.8, marquee: 0.4, emblem: 1 },
  emblem: { emblem: 1 },
  telemetry: { telemetry: 1, marquee: 0.2 },
  band: { marquee: 1, telemetry: 0.8, 'neon-script': 0.5 },
  roof: { synthwave: 1, marquee: 0.8, 'neon-script': 0.8, 'kanji-column': 0.7, 'lightbox-blade': 0.6, emblem: 1 },
  totem: { emblem: 1, 'kanji-column': 1, 'lightbox-blade': 0.6 },
  soffit: { marquee: 1, telemetry: 0.6, 'neon-script': 0.5 },
};
/** Era tilt on families (Showa: kanji / bulbs; Kardashev: telemetry / script). */
const ERA_FAM: Record<Era, Partial<Record<SignFamily, number>>> = {
  showa: { 'kanji-column': 1.4, marquee: 1.2, telemetry: 0.3, synthwave: 0.7 },
  heisei: { 'neon-script': 1.2, synthwave: 1.1 },
  kardashev: { telemetry: 1.4, 'kanji-column': 0.7, synthwave: 1.2, marquee: 0.7 },
};
/** Target palette mix: warm lightbox base (vermilion / amber / white) like real Shinjuku, cool accents. */
const PAL_TARGET: Record<PaletteId, number> = {
  vermilion: 0.22, amber: 0.18, white: 0.14, cyan: 0.12, magenta: 0.1, violet: 0.07, blue: 0.05, green: 0.05, mixed: 0.07,
};
const WARM: PaletteId[] = ['vermilion', 'amber', 'white'];
const COOL: PaletteId[] = ['cyan', 'violet', 'magenta', 'blue'];
const ERA_PAL: Record<Era, (p: PaletteId) => number> = {
  showa: (p) => (WARM.includes(p) ? 1.3 : COOL.includes(p) ? 0.65 : 1),
  heisei: () => 1,
  kardashev: (p) => (WARM.includes(p) ? 0.65 : COOL.includes(p) ? 1.55 : 1),
};
/** Perceived-luminance compensation (white / amber / cyan read bright; blue / violet need a push). */
const PAL_LUM: Record<PaletteId, number> = {
  white: 0.8, amber: 0.9, cyan: 0.9, green: 0.9, vermilion: 1.05, magenta: 1.05, mixed: 1.0, violet: 1.2, blue: 1.25,
};

interface Slot {
  kind: SlotKind; cls: AspectClass | 'hero'; mount: MountKind;
  /** wall / anchor point (track space) and outward normal in the (x, u) plane */
  wx: number; wu: number; nx: number; nz: number;
  y: number; yMode: 'bottom' | 'center' | 'top';
  maxW: number; maxH: number; minW: number; minH: number; prefW?: number; minFill: number;
  /** flush stand-off / blade arm length */
  depth: number;
  twoSided: boolean; era: Era; key: number;
}

export interface LayoutInfo { slot: SlotKind; cls: AspectClass | 'hero'; relaxed: 0 | 1 | 2 }
export interface LayoutResult { placements: SignPlacement[]; info: LayoutInfo[]; skipped: number; relaxedPalette: number; relaxedDedup: number }

const fract = (v: number) => v - Math.floor(v);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const maxDim = (p: SignPlacement) => Math.max(p.width, p.height);
/** Same-design exclusion radius: 60 m for boards ≥ 12 m², 20 m for small blades / standees / strips. */
export const dedupR = (p: SignPlacement) => (p.width * p.height >= BIG_AREA ? DEDUP_BIG : DEDUP_SMALL);

export const layoutSigns: LayoutFn = (sockets, lib, seed, range) => layoutSignsInfo(sockets, lib, seed, range).placements;

/**
 * Window independence: the line is cut into fixed BLOCK-metre blocks; each block is laid out on its own, after a
 * CONTEXT-metre run-in over the sockets just before it (laid out but not emitted) so the de-dup / palette constraints
 * see realistic neighbours across the block boundary. A block's result therefore depends only on the sockets in
 * [start − CONTEXT, end) — moving the window (every rebuild) never re-shuffles signs already on screen.
 */
export const BLOCK = 160, CONTEXT = 80;

export function layoutSignsInfo(sockets: Iterable<BuildingSocket>, lib: SignLibrary, seed: number, range: { lo: number; hi: number; near: number }): LayoutResult {
  const all = [...sockets];
  const cmp = (a: BuildingSocket, b: BuildingSocket) => a.u - b.u || a.x - b.x || a.y - b.y || a.buildingId - b.buildingId;
  // character pieces of the mega-ad system (screens / holograms): heroes keep their distance
  const charU = all.filter((s) => megaCharacterOf(s)).map((s) => s.u).sort((a, b) => a - b);
  const free = all.filter((s) => !megaKindOf(s) && s.kind !== 'billboard' && s.kind !== 'ledwall').sort(cmp);
  const heroes = pickHeroes(free, lib, seed, charU);
  const res: LayoutResult = { placements: [], info: [], skipped: 0, relaxedPalette: 0, relaxedDedup: 0 };
  const first = (u: number) => { let a = 0, b = free.length; while (a < b) { const m = (a + b) >> 1; if (free[m].u < u) a = m + 1; else b = m; } return a; };
  for (let B = Math.floor(range.lo / BLOCK); B * BLOCK <= range.hi; B++) {
    const b0 = B * BLOCK, b1 = b0 + BLOCK;
    const L = new Layout(lib, seed, heroes);
    for (let i = first(b0 - CONTEXT); i < free.length && free[i].u < b1; i++) {
      const s = free[i];
      const emit = s.u >= b0 && s.u >= range.lo && s.u <= range.hi;
      L.emitting = emit;
      L.socket(s, s.u <= range.near);
    }
    L.balance();
    L.out.forEach((p, i) => { if (L.emitted[i]) { res.placements.push(p); res.info.push(L.info[i]); } });
    res.skipped += L.skipped; res.relaxedPalette += L.relaxP; res.relaxedDedup += L.relaxD;
  }
  return res;
}

/** One hero socket per HERO_CELL (middle part), ≥ HERO_CHAR_GAP from mega character pieces. Order-independent. */
function pickHeroes(free: BuildingSocket[], lib: SignLibrary, seed: number, charU: number[]) {
  const out = new Set<BuildingSocket>();
  if (!lib.designs.some((d) => d.hero)) return out;
  const nearChar = (u: number) => {
    let lo = 0, hi = charU.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (charU[m] < u) lo = m + 1; else hi = m; }
    return (lo < charU.length && charU[lo] - u < HERO_CHAR_GAP) || (lo > 0 && u - charU[lo - 1] < HERO_CHAR_GAP);
  };
  const best = new Map<number, [number, BuildingSocket]>();
  for (const s of free) {
    if (!heroCapable(s)) continue;
    const k = Math.floor(s.u / HERO_CELL), r = s.u - k * HERO_CELL;
    if (r < HERO_LO || r >= HERO_HI || hash2(k, 31, seed + 4801) >= HERO_P || nearChar(s.u)) continue;
    const v = sockHash(s, seed, 900);
    const b = best.get(k);
    if (!b || v < b[0] || (v === b[0] && (s.u < b[1].u || (s.u === b[1].u && s.x < b[1].x)))) best.set(k, [v, s]);
  }
  for (const [, [, s]] of best) out.add(s);
  return out;
}

const sockHash = (s: BuildingSocket, seed: number, k: number) =>
  hash2(s.buildingId, (Math.round(s.u * 4) + Math.round(s.y * 4) * 7919) | 0, (seed * 131 + 4700 + k) | 0);

interface LibIndex { byClass: Map<string, SignDesign[]>; palCount: Map<string, Map<PaletteId, number>>; heroes: SignDesign[] }
const LIB_INDEX = new WeakMap<SignLibrary, LibIndex>();
function indexOf(lib: SignLibrary): LibIndex {
  let ix = LIB_INDEX.get(lib);
  if (ix) return ix;
  ix = { byClass: new Map(), palCount: new Map(), heroes: lib.designs.filter((d) => d.hero) };
  for (const cls of ['vertical', 'wide', 'square'] as AspectClass[]) {
    const ds = lib.designs.filter((d) => d.aspect === cls && !d.hero);
    ix.byClass.set(cls, ds);
    const m = new Map<PaletteId, number>();
    for (const d of ds) m.set(d.palette, (m.get(d.palette) ?? 0) + 1);
    ix.palCount.set(cls, m);
  }
  LIB_INDEX.set(lib, ix);
  return ix;
}

class Layout {
  out: SignPlacement[] = [];
  private boxes: ReturnType<typeof boxOf>[] = [];   // boxOf(out[i]), for collides()
  info: LayoutInfo[] = [];
  emitted: boolean[] = [];
  emitting = true;
  skipped = 0; relaxP = 0; relaxD = 0;
  private ix: LibIndex;
  private lastOf = new Map<string, number[]>();     // design id → placement indices
  private grid = new Map<number, number[]>();       // 8 m cells (x, u) → placement indices
  private cur!: BuildingSocket;
  private elem = 0;
  private sockPhase = 0;

  constructor(private lib: SignLibrary, private seed: number, private heroSockets: Set<BuildingSocket>) {
    this.ix = indexOf(lib);
  }

  private hs(s: BuildingSocket, k: number) { return sockHash(s, this.seed, k); }

  // ───────────────────────────────────────── socket → slots
  socket(s: BuildingSocket, near: boolean) {
    this.cur = s; this.elem = 0; this.sockPhase = this.hs(s, 4);
    const hero = this.heroSockets.has(s);
    const h = (k: number) => this.hs(s, k);
    if (s.kind === 'plaza') {
      if (s.archetype === 'temple-podium' || (!hero && h(60) >= 0.5) || (!near && !hero)) return;
      const fx = s.x > 0 ? -1 : 1;
      const sq = hero || h(61) < 0.5;
      const ox = (h(62) - 0.5) * Math.max(0, s.width * 0.5 - 4), oz = (h(63) - 0.5) * Math.max(0, s.height * 0.5 - 4);
      const side = sq ? Math.min(s.width * 0.3, s.height * 0.3, 4.5) : 0;
      this.place({ ...this.base(s, 'totem', hero ? 'hero' : sq ? 'square' : 'vertical', 'freestanding', s.x + ox, s.u + oz, fx, 0),
        y: s.y + 0.6, yMode: 'bottom', maxW: sq ? side : 3, maxH: sq ? side : 7, minW: 0.8, minH: 1.5, prefW: sq ? undefined : 1.6 + 0.8 * h(64),
        minFill: 0.5, depth: 0, twoSided: true });
      return;
    }
    if (s.kind === 'arch') {
      const clear = Math.abs(s.x) < 9 ? 2 * (Math.abs(s.x) - 1.9) : 99;
      const r0 = h(6);
      if (r0 < 0.22 || r0 > 0.6 || !near || clear < 2.6) return;   // < 0.22: light-frames (kinetic), > 0.6: dark
      const W = Math.min(s.width * 0.6, 7, clear);
      this.place({ ...this.base(s, 'soffit', 'wide', 'soffit', s.x, s.u, 0, 1), y: s.y - 0.6, yMode: 'top',
        maxW: W, maxH: 1.6, minW: 2, minH: 0.35, minFill: 0.3, depth: 0.6, twoSided: true });
      return;
    }
    let nx = s.nx, nz = s.nz;
    const nl = Math.hypot(nx, nz);
    if (nl < 0.3) { nx = s.x > 0 ? -1 : 1; nz = 0; } else { nx /= nl; nz /= nl; }
    if (s.kind === 'roof') {
      const fx = s.x > 0 ? -1 : 1;
      const r = h(8);
      const cls: AspectClass | 'hero' = hero ? 'hero' : r < 0.3 ? 'vertical' : r < 0.45 ? 'square' : 'wide';
      const leg = 1.2 + 2.5 * h(10);
      const Wmax = s.width - 1;
      let maxW: number, maxH: number;
      if (cls === 'vertical') { maxW = Math.min(Wmax, 4.5); maxH = 14; }
      else if (cls === 'square' || cls === 'hero') { maxW = Math.min(Wmax * 0.7, 10); maxH = cls === 'hero' ? Math.min(14, maxW * 1.7) : maxW; }
      else { maxW = Math.min(Wmax * 0.9, 18); maxH = Math.min(9, maxW / (1.6 + 2.6 * h(9))); }
      this.place({ ...this.base(s, 'roof', cls, 'roof', s.x, s.u, fx, 0), y: s.y + leg, yMode: 'bottom',
        maxW, maxH, minW: 1.0, minH: 1.0, prefW: cls === 'vertical' ? Math.min(maxW, 2.4 + 1.8 * h(11)) : undefined,
        minFill: cls === 'hero' ? 0.35 : 0.5, depth: 0.3, twoSided: false });
      return;
    }
    const tx = nz, tz = -nx;                                    // wall tangent in (x, u)
    const W = s.width, H = s.height, y0 = s.y - H / 2, top = s.y + H / 2;
    const at = (along: number) => [s.x + tx * along, s.u + tz * along] as const;
    if (s.kind === 'skybridge' || H < 2.4) {
      if (H < 1.6) return;                                      // no room with 0.5 m clearance
      const tele = s.era === 'kardashev';
      this.place({ ...this.base(s, tele ? 'telemetry' : 'band', 'wide', 'flush', s.x, s.u, nx, nz), y: s.y, yMode: 'center',
        maxW: Math.min(W - 1, tele ? W * 0.9 : 10), maxH: Math.min(H - 1, 1.4), minW: 1.5, minH: 0.4, minFill: 0.35, depth: tele ? 0.1 : 0.4, twoSided: false });
      return;
    }
    const street = y0 < STREET + 9;
    const curved = s.archetype === 'glass-monolith' || s.archetype === 'deco-arcology';
    const reach = curved ? Math.min(W / 2 - 1.0, 2.5) : W / 2 - 1.0;
    const flatW = curved ? Math.min(W * 0.75, 7) : W * 0.75;
    const kard = s.era === 'kardashev';
    const shop = Math.max(y0 + 1.5, STREET + 3.7);              // shopfront marquee centre
    const base = street ? shop + 2.6 : y0 + 1.5;
    const ceil = Math.min(top - 1.0, base + (s.era === 'showa' ? 34 : 26));
    if (reach < 0.5) return;
    // upper zone (panel / emblem / hero): decided first so telemetry can keep clear of it
    let upperBottom = top;
    const wantPanel = near && W >= 10 && H >= 12 && (hero || h(70) < 0.35);
    const wantEmblem = near && !wantPanel && H >= 8 && W >= 5 && h(71) < 0.25;
    // the first element (also the only one beyond the near band): first blade column / banner
    const cols = !near ? 1 : kard ? 1 : Math.max(1, Math.min(4, Math.floor(W / 6)));
    let k = 20;
    for (let c = 0; c < cols; c++) {
      const along = cols === 1 ? (h(34) < 0.5 ? -1 : 1) * reach : -reach + (c * 2 * reach) / (cols - 1);
      const [px, pu] = at(along);
      const bladeBase = { ...this.base(s, 'blade', 'vertical', 'blade', px, pu, nx, nz), twoSided: true, depth: 0.35 };
      if (kard) {
        const bh = Math.min(16, ceil - base);
        if (bh > 4) this.place({ ...bladeBase, kind: 'banner', y: base + (ceil - base - bh) * h(35), yMode: 'bottom', maxW: 3.6, maxH: bh,
          minW: 1.2, minH: 3, prefW: 2.2 + 1.2 * h(36), minFill: 0, depth: 0.6 });
        continue;
      }
      let yy = base;
      for (let j = 0; j < 6 && yy < ceil - 2.5; j++) {
        const hv = h(k++);
        const bh = Math.min(ceil - yy, 4.0 + 5.0 * h(k++));
        const pw = 1.0 + 0.8 * h(k++);
        let used = bh;
        if (hv < 0.72) {
          const p = this.place({ ...bladeBase, y: yy, yMode: 'bottom', maxW: 2.0, maxH: bh, minW: 0.7, minH: 1.5, prefW: pw, minFill: 0 });
          if (p) used = p.height;
        }
        yy += used + 0.5 + 1.5 * h(k++);
        if (!near) break;
      }
      if (!near) break;
    }
    if (!near) return;
    if (wantPanel) {
      const pw = Math.min(2 * reach - 2.4, 16), ph = Math.min(H * 0.35, 9);
      if (pw >= 3 && ph >= 2) {
        const cls: AspectClass | 'hero' = hero ? 'hero' : h(72) < 0.3 ? 'square' : 'wide';
        const mw = cls === 'wide' ? pw : Math.min(pw, ph);
        const p = this.place({ ...this.base(s, 'panel', cls, 'flush', s.x, s.u, nx, nz), y: top - 0.6, yMode: 'top',
          maxW: mw, maxH: ph, minW: 2, minH: 1.5, minFill: cls === 'hero' ? 0.35 : 0.5, depth: 0.45, twoSided: false });
        if (p) upperBottom = p.y - p.height / 2 - 0.5;
      }
    } else if (wantEmblem) {
      const e = Math.min(1.5 + 1.2 * h(73), 2 * reach - 2.4, H * 0.3);
      if (e >= 1.2) {
        const p = this.place({ ...this.base(s, 'emblem', 'square', 'flush', s.x, s.u, nx, nz), y: top - 0.6, yMode: 'top',
          maxW: e, maxH: e, minW: 1, minH: 1, minFill: 0.6, depth: 0.3, twoSided: false });
        if (p) upperBottom = p.y - p.height / 2 - 0.5;
      }
    }
    // street-level shopfront marquee
    if (street && (!kard || h(30) < 0.5)) {
      const off = W * 0.12 * (h(31) - 0.5);
      const [px, pu] = at(off);
      this.place({ ...this.base(s, 'marquee', 'wide', 'flush', px, pu, nx, nz), y: shop, yMode: 'center',
        maxW: Math.min(flatW, 11, W - 1 - 2 * Math.abs(off)), maxH: Math.min(2.0, 2 * (shop - y0 - 0.5), 2 * (top - 0.5 - shop)), minW: 2, minH: 0.5, minFill: 0.45, depth: 0.4, twoSided: false });
    }
    // sidewalk standing light boxes (oki-kanban)
    if (street) {
      const n = kard ? (h(50) < 0.4 ? 1 : 0) : 1 + (h(51) < 0.5 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const along = (h(52 + i) - 0.5) * 2 * Math.max(0, reach - 0.5);
        const out = 1.2 + 0.8 * h(54 + i);
        const [px, pu] = at(along);
        this.place({ ...this.base(s, 'standee', 'vertical', 'freestanding', px + nx * out, pu + nz * out, tx, tz), y: STREET + 0.28, yMode: 'bottom',
          maxW: 0.8, maxH: 1.6, minW: 0.35, minH: 0.8, prefW: 0.5 + 0.15 * h(56 + i), minFill: 0, depth: 0, twoSided: true });
      }
    }
    // Kardashev / Heisei telemetry strips (clear of the upper panel and of the blade columns at the edges)
    if (s.era !== 'showa') {
      const n = kard ? 2 : h(40) < 0.4 ? 1 : 0;
      const tw = Math.min(flatW, 2 * reach - 1.6);
      let prevY = Number.NaN;
      for (let i = 0; i < n && tw >= 2; i++) {
        const th = 0.9 + 0.5 * h(43 + i);
        const cy = base + (ceil - base) * (0.3 + 0.5 * h(41 + i));
        if (cy + th / 2 > upperBottom || cy - th / 2 < y0 + 0.5) continue;
        if (Math.abs(cy - prevY) < th + 2.0) continue;          // QA: never two strips stacked on top of each other
        const tp = this.place({ ...this.base(s, 'telemetry', 'wide', 'flush', s.x, s.u, nx, nz), y: cy, yMode: 'center',
          maxW: tw, maxH: th, minW: 2, minH: 0.4, minFill: 0.3, depth: 0.1, twoSided: false });
        if (tp) prevY = tp.y;
      }
    }
  }

  private base(s: BuildingSocket, kind: SlotKind, cls: AspectClass | 'hero', mount: MountKind, wx: number, wu: number, nx: number, nz: number) {
    return { kind, cls, mount, wx, wu, nx, nz, era: s.era, key: this.elem };
  }

  // ───────────────────────────────────────── slot → design → placement
  private place(sl: Slot): SignPlacement | undefined {
    const s = this.cur;
    const idx = this.elem++;
    const cands = sl.cls === 'hero' ? this.ix.heroes : this.ix.byClass.get(sl.cls) ?? [];
    const pc = sl.cls === 'hero' ? undefined : this.ix.palCount.get(sl.cls);
    const ranked: [number, SignDesign, number, number][] = [];
    for (let i = 0; i < cands.length; i++) {
      const d = cands[i];
      if (sl.cls === 'hero' && d.aspect === 'wide') continue;  // hero slots: featured portrait / emblem formats
      const fit = fitDesign(d, sl);
      if (!fit) continue;
      const aff = sl.cls === 'hero' ? 1 : AFF[sl.kind][d.family] ?? 0.05;
      if (aff <= 0) continue;
      const w = d.weight * aff * (ERA_FAM[sl.era][d.family] ?? 1) * PAL_TARGET[d.palette] * ERA_PAL[sl.era](d.palette) / (pc?.get(d.palette) ?? 1);
      if (!(w > 0)) continue;
      const r = Math.max(1e-9, hash2(s.buildingId * 61 + idx, (Math.round(s.u * 4) + Math.round(s.y * 4) * 7919 + i * 104729) | 0, this.seed + 4900));
      ranked.push([-Math.log(r) / w, d, fit[0], fit[1]]);
    }
    if (!ranked.length) { this.skipped++; return undefined; }
    ranked.sort((a, b) => a[0] - b[0]);
    // collision test per candidate only when the slot's whole envelope (maxW × maxH) touches a placed sign
    const busy = this.collides(this.make(sl, ranked[0][1], sl.maxW, sl.maxH, idx));
    // pass 0: every constraint; pass 1: palette adjacency relaxed; then best effort: the candidate whose nearest
    // twin is farthest away (palette-clean ones first)
    for (let pass = 0; pass < 2; pass++) {
      for (const [, d, W, H] of ranked) {
        const p = this.make(sl, d, W, H, idx);
        if ((busy && this.collides(p)) || this.twinDist(p) < Infinity) continue;
        if (pass === 0 && !this.paletteOk(p, d.palette)) continue;
        if (pass === 1) this.relaxP++;
        return this.commit(p, sl, pass as 0 | 1);
      }
    }
    let bestP: SignPlacement | undefined, bestV = -1;
    for (const [, d, W, H] of ranked) {
      const p = this.make(sl, d, W, H, idx);
      if (busy && this.collides(p)) continue;
      const v = Math.min(this.twinDist(p), 999) + (this.paletteOk(p, d.palette) ? 1000 : 0);
      if (v > bestV) { bestV = v; bestP = p; }
    }
    if (!bestP) { this.skipped++; return undefined; }   // every candidate would intersect a sign already placed
    this.relaxD++;
    return this.commit(bestP, sl, 2);
  }

  private make(sl: Slot, d: SignDesign, W: number, H: number, idx: number): SignPlacement {
    const blade = sl.mount === 'blade';
    const out = blade ? sl.depth + W / 2 : sl.depth;
    const x = sl.wx + sl.nx * out, u = sl.wu + sl.nz * out;
    const y = sl.yMode === 'bottom' ? sl.y + H / 2 : sl.yMode === 'top' ? sl.y - H / 2 : sl.y;
    // blades face along the wall (perpendicular to it): face normal = wall tangent
    const fnx = blade ? sl.nz : sl.nx, fnz = blade ? -sl.nx : sl.nz;
    return {
      designId: d.id, socket: this.cur, mount: sl.mount, x, y, u, nx: fnx, nz: fnz, width: W, height: H, depth: sl.depth,
      phase: fract(this.sockPhase + idx * GOLDEN), brightness: brightnessOf(d.palette, W * H, sl.mount, sl.era), twoSided: sl.twoSided,
    };
  }

  /** QA fix: the sign's box (+ arms / legs) would interpenetrate one already placed (stacked telemetry strips,
   *  two standees, blade arms through a strip / panel, roof boards against a tower's blades) — layered faces z-fight. */
  private collides(p: SignPlacement) {
    const a = boxOf(p);
    const ci = Math.floor(p.x / 8), cu = Math.floor(p.u / 8);
    const reachC = Math.ceil((maxDim(p) / 2 + 12) / 8);
    for (let i = -reachC; i <= reachC; i++) for (let j = -reachC; j <= reachC; j++) {
      for (const k of this.grid.get(cellKey(ci + i, cu + j)) ?? []) {
        const b = this.boxes[k];
        if (Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > -0.01 && Math.min(a[3], b[3]) - Math.max(a[2], b[2]) > -0.01 &&
            Math.min(a[5], b[5]) - Math.max(a[4], b[4]) > -0.01) return true;   // ≥ 1 cm clearance
      }
    }
    return false;
  }

  /** Distance to the nearest placement of the same design (∞ if none nearby). */
  private twinDist(p: SignPlacement) {
    const list = this.lastOf.get(p.designId);
    let best = Infinity;
    if (!list) return best;
    for (let i = list.length - 1; i >= 0; i--) {
      const q = this.out[list[i]];
      if (Math.abs(q.u - p.u) > DEDUP_BIG + 40) break;
      const dd = Math.hypot(q.x - p.x, q.y - p.y, q.u - p.u);
      if (dd < best && dd < Math.max(dedupR(q), dedupR(p))) best = dd;
    }
    return best;
  }

  private paletteOk(p: SignPlacement, pal: PaletteId) {
    if (pal === 'mixed') return true;
    const ci = Math.floor(p.x / 8), cu = Math.floor(p.u / 8);
    const reachC = Math.ceil((2.5 + maxDim(p) / 2 + 9) / 8);
    for (let a = -reachC; a <= reachC; a++) for (let b = -reachC; b <= reachC; b++) {
      const cell = this.grid.get(cellKey(ci + a, cu + b));
      if (!cell) continue;
      for (const j of cell) {
        const q = this.out[j];
        if (this.lib.byId(q.designId)?.palette !== pal) continue;
        if (adjacent(p, q)) return false;
      }
    }
    return true;
  }

  private commit(p: SignPlacement, sl: Slot, relaxed: 0 | 1 | 2) {
    const i = this.out.length;
    this.out.push(p);
    this.boxes.push(boxOf(p));
    this.info.push({ slot: sl.kind, cls: sl.cls, relaxed });
    this.emitted.push(this.emitting);
    let l = this.lastOf.get(p.designId);
    if (!l) this.lastOf.set(p.designId, (l = []));
    l.push(i);
    const key = cellKey(Math.floor(p.x / 8), Math.floor(p.u / 8));
    let c = this.grid.get(key);
    if (!c) this.grid.set(key, (c = []));
    c.push(i);
    return p;
  }

  /** Big boards among many small signs are dimmed so they don't wash out their neighbours. */
  balance() {
    for (const p of this.out) {
      const A = p.width * p.height;
      if (A < 20) continue;
      let n = 0;
      const ci = Math.floor(p.x / 8), cu = Math.floor(p.u / 8);
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
        for (const j of this.grid.get(cellKey(ci + a, cu + b)) ?? []) {
          const q = this.out[j];
          if (q !== p && q.width * q.height < 6 && Math.hypot(q.x - p.x, q.y - p.y, q.u - p.u) < 14) n++;
        }
      }
      if (n >= 3) p.brightness = clamp(p.brightness * 0.85, 0.6, 1.4);
    }
  }
}

/** Conservative (x, y, u) AABB of what the renderer builds for a placement: housing box, blade arms back to the
 *  wall, roof legs / plaza-totem legs down to the socket, soffit hangers up to it (signs/renderer.ts). */
function boxOf(p: SignPlacement): [number, number, number, number, number, number] {
  let nx = p.nx, nz = p.nz;
  const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
  const tx = nz, tz = -nx;
  const blade = p.mount === 'blade', two = blade || p.twoSided;
  const a0 = two ? -0.1 : p.mount === 'roof' ? -0.6 : -Math.min(0.5, Math.max(0.08, p.depth)), a1 = two ? 0.1 : 0;
  let t0 = -p.width / 2, t1 = p.width / 2;
  let y0 = p.y - p.height / 2, y1 = p.y + p.height / 2;
  if (blade) {
    let wx = -p.socket.nx, wz = -p.socket.nz;
    const wl = Math.hypot(wx, wz) || 1; wx /= wl; wz /= wl;
    if (wx * tx + wz * tz > 0) t1 += p.depth; else t0 -= p.depth;
    y1 += 0.06;
  }
  if ((p.mount === 'roof' || p.mount === 'freestanding') && p.socket.y < y0) y0 = p.socket.y;
  if (p.mount === 'soffit' && p.socket.y > y1) y1 = p.socket.y;
  let x0 = Infinity, x1 = -Infinity, u0 = Infinity, u1 = -Infinity;
  for (const a of [a0, a1]) for (const t of [t0, t1]) {
    const x = p.x + nx * a + tx * t, u = p.u + nz * a + tz * t;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); u0 = Math.min(u0, u); u1 = Math.max(u1, u);
  }
  return [x0, x1, y0, y1, u0, u1];
}

const cellKey = (a: number, b: number) => (a + 4096) * 1048576 + (b + 524288);

/** Neighbours (for palette adjacency): centre distance < 2.5 m + half of each sign's larger side. */
export function adjacent(p: SignPlacement, q: SignPlacement) {
  return Math.hypot(q.x - p.x, q.y - p.y, q.u - p.u) < 2.5 + (maxDim(p) + maxDim(q)) / 2;
}

function heroCapable(s: BuildingSocket) {
  if (s.archetype === 'temple-podium') return false;
  if (s.kind === 'roof') return s.width >= 7;
  if (s.kind === 'plaza') return true;
  return s.kind === 'facade' && s.width >= 10 && s.height >= 12;
}

/** Face size keeping the design ratio exactly (so the ±25 % rule always holds), or undefined if it can't fit. */
export function fitDesign(d: SignDesign, sl: Pick<Slot, 'maxW' | 'maxH' | 'minW' | 'minH' | 'prefW' | 'minFill'>): [number, number] | undefined {
  const r = d.ratio;
  if (!(r > 0)) return undefined;
  let W: number, H: number;
  if (sl.prefW !== undefined) {
    W = Math.min(sl.prefW, sl.maxW); H = W / r;
    if (H > sl.maxH) { H = sl.maxH; W = H * r; }
  } else {
    W = Math.min(sl.maxW, sl.maxH * r); H = W / r;
    if ((W * H) / (sl.maxW * sl.maxH) < sl.minFill) return undefined;
  }
  if (W < sl.minW || H < sl.minH || W > sl.maxW + 1e-6 || H > sl.maxH + 1e-6) return undefined;
  return [W, H];
}

function brightnessOf(pal: PaletteId, area: number, mount: MountKind, era: Era) {
  let b = PAL_LUM[pal] * clamp(Math.pow(Math.max(area, 0.3) / 3, -0.12), 0.7, 1.15);
  if (mount === 'roof') b *= 0.92;
  if (era === 'showa') b *= 0.95;
  return clamp(b, 0.6, 1.4);
}
