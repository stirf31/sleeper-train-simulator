/**
 * Offline metrics for layoutSigns() + the mega-ad claims (bundled with esbuild and run by node; driven by
 * verify/signs/distribution.py, which collects the real streamed sockets and the live mega-ad instances).
 *   node harness.js <data.json>   → prints a JSON report
 */
import { readFileSync } from 'node:fs';
import type { BuildingSocket } from '../../src/types/tokyoLighting';
import type { SignPlacement, SignLibrary } from '../../src/types/signLibrary';
import { layoutSignsInfo, adjacent, dedupR, BLOCK, type LayoutInfo } from '../../src/worlds/tokyo4500/signs/layout';
import { makeMockLibrary } from '../../src/worlds/tokyo4500/signs/layoutMock';
import { ART } from '../../src/worlds/tokyo4500/signs/library';
import { CAMPAIGN_INFO, computeMegaClaims, setMegaClaimSource } from '../../src/worlds/tokyo4500/megaClaims';

interface Mega { screens: { u: number; x: number; c: number }[]; holos: { u: number; x: number }[]; cats: { u: number; x: number }[] }
interface Data { sockets: BuildingSocket[]; mega: Record<string, Mega>; d0: number; d1: number }

const data: Data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
// the real catalogue (design metadata only — no atlas bake in node); SIGN_LIB=mock for the old mock library
function realLibrary(): SignLibrary {
  const designs = ART.map((d) => ({ id: d.id, family: d.family, aspect: d.aspect, ratio: d.ratio, palette: d.palette,
    hero: !!d.hero, anims: d.anims.length ? d.anims : ['none' as const], weight: d.weight ?? 1 }));
  const m = new Map(designs.map((d) => [d.id, d]));
  return { designs, byId: (id) => m.get(id) };
}
const lib: SignLibrary = process.env.SIGN_LIB === 'mock' ? makeMockLibrary() : realLibrary();
const sockets = data.sockets;
setMegaClaimSource(sockets);
const SEED = 4500, STEP = 120, BEHIND = 260, AHEAD = 1400, NEAR = 520;
const D0 = data.d0, D1 = data.d1, KM = (D1 - D0) / 1000;

const comp: SignPlacement[] = [], info: LayoutInfo[] = [];
let same = 0, cmpN = 0, relP = 0, relD = 0, skipped = 0, perWindow = 0, nWin = 0;
const keyOf = (p: SignPlacement) => `${p.designId}|${p.x.toFixed(2)}|${p.y.toFixed(2)}|${p.u.toFixed(2)}`;
let prev: SignPlacement[] | null = null;
let t0 = Date.now();
for (let d = D0; d < D1; d += STEP) {
  const r = layoutSignsInfo(sockets, lib, SEED, { lo: d - BEHIND, hi: d + AHEAD, near: d + NEAR });
  relP += r.relaxedPalette; relD += r.relaxedDedup; skipped += r.skipped; perWindow += r.placements.length; nWin++;
  r.placements.forEach((p, i) => { if (p.u >= d && p.u < d + STEP) { comp.push(p); info.push(r.info[i]); } });
  // stability: what was already laid out ahead (near band) should not change when the window moves on
  if (prev) {
    const ks = new Set(r.placements.filter((p) => p.u >= d && p.u < d - STEP + NEAR).map(keyOf));
    for (const p of prev) if (p.u >= d && p.u < d - STEP + NEAR) { cmpN++; if (ks.has(keyOf(p))) same++; }
  }
  prev = r.placements;
}
const msPerLayout = (Date.now() - t0) / nWin;

const share = (f: (p: SignPlacement, i: number) => string) => {
  const m: Record<string, number> = {};
  comp.forEach((p, i) => { const k = f(p, i); m[k] = (m[k] ?? 0) + 1; });
  return Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, +(v / comp.length * 100).toFixed(1)]));
};
const des = (p: SignPlacement) => lib.byId(p.designId)!;
const WARM = new Set(['vermilion', 'amber', 'white']), COOL = new Set(['cyan', 'violet', 'magenta', 'blue']);

// aspect mismatch: ratio off by > 25 % or design aspect not what the slot asked for
let mismatch = 0;
const VERT_ONLY = new Set(['blade', 'banner', 'standee']), WIDE_ONLY = new Set(['marquee', 'telemetry', 'band', 'soffit']);
comp.forEach((p, i) => {
  const d = des(p), r = p.width / p.height;
  if (Math.abs(r / d.ratio - 1) > 0.25) mismatch++;
  else if (info[i].cls !== 'hero' && d.aspect !== info[i].cls) mismatch++;
  else if (VERT_ONLY.has(info[i].slot) && d.aspect !== 'vertical') mismatch++;
  else if (WIDE_ONLY.has(info[i].slot) && d.aspect !== 'wide') mismatch++;
  else if (p.mount === 'blade' && d.aspect !== 'vertical') mismatch++;
});
// edge clearance on façades (flush panels / blades / banners): ≥ 0.5 m inside the socket
let clearViol = 0;
for (const p of comp) {
  const s = p.socket;
  if (s.kind !== 'facade' || (p.mount !== 'flush' && p.mount !== 'blade')) continue;
  let nx = s.nx, nz = s.nz; const nl = Math.hypot(nx, nz); nx /= nl; nz /= nl;
  const out = p.mount === 'blade' ? p.depth + p.width / 2 : p.depth;
  const wx = p.x - nx * out, wu = p.u - nz * out;
  const along = (wx - s.x) * nz + (wu - s.u) * -nx;
  const half = p.mount === 'blade' ? 0.15 : p.width / 2;
  if (Math.abs(along) + half > s.width / 2 - 0.5 + 1e-3 || p.y - p.height / 2 < s.y - s.height / 2 + 0.5 - 1e-3 || p.y + p.height / 2 > s.y + s.height / 2 - 0.5 + 1e-3) clearViol++;
}
// same-design spacing (3D), split by size; palette adjacency violations
const byId = new Map<string, SignPlacement[]>();
for (const p of comp) { const l = byId.get(p.designId) ?? []; l.push(p); byId.set(p.designId, l); }
let minBig = Infinity, minSmall = Infinity, twinViol = 0, twinViolBoundary = 0;
for (const l of byId.values()) {
  l.sort((a, b) => a.u - b.u);
  for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length && l[j].u - l[i].u < 120; j++) {
    const dd = Math.hypot(l[i].x - l[j].x, l[i].y - l[j].y, l[i].u - l[j].u);
    const big = Math.max(dedupR(l[i]), dedupR(l[j])) > 30;
    if (big) minBig = Math.min(minBig, dd); else minSmall = Math.min(minSmall, dd);
    if (dd < Math.max(dedupR(l[i]), dedupR(l[j]))) { twinViol++; if (Math.floor(l[i].socket.u / BLOCK) !== Math.floor(l[j].socket.u / BLOCK)) twinViolBoundary++; }
  }
}
const sorted = comp.slice().sort((a, b) => a.u - b.u);
let palViol = 0, adjPairs = 0;
for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length && sorted[j].u - sorted[i].u < 30; j++) {
  if (!adjacent(sorted[i], sorted[j])) continue;
  adjPairs++;
  const a = des(sorted[i]).palette, b = des(sorted[j]).palette;
  if (a === b && a !== 'mixed') palViol++;
}
// heroes (layout) + mega character pieces
const heroes = comp.filter((p) => des(p).hero).map((p) => p.u).sort((a, b) => a - b);
const minGap = (a: number[]) => { let m = Infinity; for (let i = 1; i < a.length; i++) m = Math.min(m, a[i] - a[i - 1]); return m; };
const bright = comp.map((p) => p.brightness);
const big = comp.filter((p) => p.width * p.height >= 20).map((p) => p.brightness);
const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);

function megaReport(m: Mega) {
  const inR = <T extends { u: number }>(a: T[]) => a.filter((e) => e.u >= D0 && e.u < D1).sort((a, b) => a.u - b.u);
  const sc = inR(m.screens), ho = inR(m.holos), ca = inR(m.cats);
  const hist: Record<string, number> = {};
  for (const s of sc) { const n = CAMPAIGN_INFO[s.c]?.name ?? String(s.c); hist[n] = (hist[n] ?? 0) + 1; }
  let sameCamp = Infinity;
  for (let i = 0; i < sc.length; i++) for (let j = i + 1; j < sc.length; j++) if (sc[j].c === sc[i].c) { sameCamp = Math.min(sameCamp, sc[j].u - sc[i].u); break; }
  const hoshimi = sc.filter((s) => CAMPAIGN_INFO[s.c]?.character === 'hoshimi').length;
  // character pieces only: screens whose campaign has a character (6 of 13 campaigns have none) + holograms
  const charU = [...sc.filter((s) => CAMPAIGN_INFO[s.c]?.character).map((s) => s.u), ...ho.map((h) => h.u)].sort((a, b) => a - b);
  return {
    screensPerKm: +(sc.length / KM).toFixed(2), holosPerKm: +(ho.length / KM).toFixed(2), catsPerKm: +(ca.length / KM).toFixed(2),
    campaigns: hist, hoshimiScreenShare: +(hoshimi / Math.max(1, sc.length) * 100).toFixed(1),
    characterScreens: sc.filter((s) => CAMPAIGN_INFO[s.c]?.character).length, screens: sc.length,
    minScreenGap: +minGap(sc.map((s) => s.u)).toFixed(1), minSameCampaignGap: +sameCamp.toFixed(1),
    minCharacterGap: +minGap(charU).toFixed(1), minCatGap: +minGap(ca.map((c) => c.u)).toFixed(1), minHoloGap: +minGap(ho.map((h) => h.u)).toFixed(1),
    charU,
  };
}
const mega: Record<string, ReturnType<typeof megaReport>> = {};
for (const [k, m] of Object.entries(data.mega)) mega[k] = megaReport(m);
// offline claims (what megaClaims says for the collected sockets) — cross-check with the live instances
const claims = computeMegaClaims(sockets);
const off: Mega = { screens: [], holos: [], cats: [] };
for (const [s, c] of claims) (c.kind === 'screen' ? off.screens.push({ u: s.u, x: s.x, c: c.campaign }) : c.kind === 'holo' ? off.holos.push({ u: s.u, x: s.x }) : off.cats.push({ u: s.u, x: s.x }));
mega.claimsOffline = megaReport(off);

// combined character spacing / share (layout heroes + the live mega pieces, 'after' build)
const live = mega.after ?? mega.claimsOffline;
const allChar = [...heroes, ...live.charU].sort((a, b) => a - b);
const totalBoards = comp.length + (live.screensPerKm + live.holosPerKm) * KM;
for (const m of Object.values(mega)) (m as { charU?: number[] }).charU = undefined;

console.log(JSON.stringify({
  km: KM, windows: nWin, msPerLayout: +msPerLayout.toFixed(1), placementsPerWindow: Math.round(perWindow / nWin),
  placementsPerKm: Math.round(comp.length / KM),
  family: share((p) => des(p).family), aspect: share((p) => des(p).aspect), palette: share((p) => des(p).palette),
  paletteGroups: share((p) => (WARM.has(des(p).palette) ? 'warm' : COOL.has(des(p).palette) ? 'cool' : des(p).palette)),
  mount: share((p) => p.mount), slot: share((_p, i) => info[i].slot),
  heroCount: heroes.length, heroSharePct: +(heroes.length / comp.length * 100).toFixed(2), heroMinGap: +minGap(heroes).toFixed(1),
  characterAllSharePct: +(allChar.length / totalBoards * 100).toFixed(2), characterAllMinGap: +minGap(allChar).toFixed(1),
  minSameDesignBig: +minBig.toFixed(1), minSameDesignSmall: +minSmall.toFixed(1), sameDesignWithinRadiusPairs: twinViol, sameDesignViolAtBlockBoundary: twinViolBoundary,
  aspectMismatch: mismatch, edgeClearanceViolations: clearViol,
  paletteAdjacencyViolations: palViol, adjacentPairs: adjPairs, relaxedPalette: relP, relaxedDedup: relD, skippedSlots: skipped,
  brightness: { mean: +avg(bright).toFixed(2), min: +Math.min(...bright).toFixed(2), max: +Math.max(...bright).toFixed(2), bigBoardsMean: +avg(big).toFixed(2) },
  stabilityPct: +(same / Math.max(1, cmpN) * 100).toFixed(1),
  mega,
}, null, 1));
