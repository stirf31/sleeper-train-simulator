import { isTokyoKind, type WorldEvent } from '../../types/world';
import { STREET_Y, h01, type Sched } from '../tokyo/common';
import { waterOf, type WaterBand } from '../tokyo/layout';
import { laneCount, laneOf, type Lane } from '../tokyo/pods';
import { INFRA, type ArchKey } from './archetypes';
import { B, ERA, type Placer } from './buildings';
import { KL } from './kitbash';

/**
 * Layer 2 (300 m cells): arcology monoliths (deco / glass / brutalist at 150–900 m), Kardashev energy pylons
 * 400–1600 m out with Cherenkov conduits, skybridges between monoliths, maglev guideways, a mid band of towers
 * (150–600 m) and holographic lattices. 'arcology' events add a monolith gate with skybridges over the track.
 * Layer 3 (1200 m cells): orbital tether bases on the horizon (the pylon archetype at 4–6 km) and a far-field
 * skyline fill (non-box silhouettes from the far atlas).
 */
const wb: WaterBand = { x0: 0, x1: 0 };
const lane: Lane = { x: 0, y: 0, dir: 1, speed: 1, pods: 0 };
const MONO: ArchKey[] = ['deco', 'glass', 'brutal', 'deco', 'glass'];
const MIDMIX: ArchKey[] = ['deco', 'glass', 'glass', 'brutal', 'deco', 'capsule', 'zakkyo'];

function monolith(pl: Placer, arch: ArchKey, x: number, u: number, W: number, D: number, H: number, sd: number, r: () => number, beams: boolean) {
  const side = x < 0 ? -1 : 1;
  const yaw = side < 0 ? 0 : Math.PI;
  const neon = Math.floor(r() * 7);
  const S = arch === 'brutal' ? Math.min(H, 260) : H;
  pl.building(arch, x, u, W, S, D, yaw, { seed: sd, light: 1.1, era: arch === 'brutal' ? ERA.heisei : ERA.kardashev, accent: neon, fh: arch === 'glass' ? 4.3 : 4.0, snow: 0.9 });
  if (beams && r() < 0.6) pl.fx(B.beam, x, STREET_Y + S, u, 5, 1800, 5, 0, sd & 0xffff, 0, 0.35, r() < 0.5 ? 1 : 3);
  if (r() < 0.45) pl.fx(B.lat, x, STREET_Y + S * 0.9 - 60, u, W * 0.9, 90 + r() * 80, D * 0.9, 0, sd & 0xffff, 0, 0.3 + 0.25 * r(), (neon + 1) % 7);
  return STREET_Y + S;
}

function pylon(pl: Placer, x: number, u: number, R: number, H: number, sd: number, beam: boolean) {
  pl.building('pylon', x, u, R * 2, H, R * 2, (sd % 8) * 0.2, { seed: sd, light: 1, era: ERA.kardashev, snow: 0.95 });
  if (beam) pl.fx(B.beam, x, STREET_Y + H * 0.95, u, R * 0.06, 2400, R * 0.06, 0, sd & 0xffff, 0, 1.3, 1);
  const out = pl.out;
  if (out) {
    // Cherenkov conduits breathing blue at the base and up the shaft
    out.zone(x, STREET_Y + 30, u, 0.18, 0.55, 1.0, R * 0.9, 20, (sd % 97) / 97, 'pulse');
    out.zone(x, STREET_Y + H * 0.2, u, 0.18, 0.55, 1.0, R * 0.7, 14, (sd % 89) / 89, 'pulse');
  }
}

export function fillMid(k: number, pl: Placer, sch: Sched, seed: number, len: number, towers: number) {
  const u0 = k * len, uc = u0 + len / 2;
  const e = sch.at(uc) ?? sch.at(u0 + 1) ?? sch.at(u0 + len - 1);
  if (!e || !isTokyoKind(e.kind)) return;
  let q = 0;
  const r = () => h01(k, q++, seed + 53);
  const water = waterOf(e, wb);
  const onWater = (x: number) => water && x > wb.x0 && x < wb.x1;
  if (e.kind === 'arcology') {
    const mid = (e.start + e.end) / 2;
    if (mid >= u0 && mid < u0 + len) arcologyGate(pl, e, mid, r);
  }
  // maglev guideways on slender supports
  const nl = laneCount(e);
  const a = Math.max(u0, e.start), b = Math.min(u0 + len, e.end);
  for (let i = 0; i < nl && b > a; i++) {
    laneOf(e, i, lane);
    pl.infra(INFRA.GUIDE, lane.x, lane.y, (a + b) / 2, 1.8, 1.2, b - a + 0.05, 0, e.seed + i, 2);
    if (r() < 0.6) pl.infra(INFRA.PIER, lane.x, STREET_Y, (a + b) / 2, 6, lane.y - STREET_Y, 2.4, 0, k, 0);
  }
  // arcology monoliths
  const nArc = e.kind === 'canal' ? 1 : 1 + (r() < 0.6 ? 1 : 0);
  let prev = { x: 0, u: 0, h: 0, side: 0 };
  for (let i = 0; i < nArc; i++) {
    const side = r() < 0.5 ? -1 : 1;
    let dist = 300 + Math.pow(r(), 1.3) * 2100;
    if (onWater(side * dist)) dist = Math.max(dist, 1300 + r() * 900);
    const x = side * dist, u = u0 + len * (0.15 + 0.7 * r());
    const W = 80 + r() * 140, D = 80 + r() * 160, H = 150 + Math.pow(r(), 0.8) * 750;
    const arch = MONO[Math.floor(r() * MONO.length)];
    const top = monolith(pl, arch, x, u, W, D, H, k * 41 + i * 7, r, true);
    if (prev.side === side && Math.abs(prev.x - x) < 700) {
      const y = STREET_Y + Math.min(top, prev.h) * (0.3 + 0.4 * r());
      const dx = x - prev.x, du = u - prev.u, L = Math.hypot(dx, du);
      pl.kit(true, KL.BRIDGE, (x + prev.x) / 2, y, (u + prev.u) / 2, L, 10, 16, Math.atan2(du, dx), k + i);
    }
    prev = { x, u, h: top - STREET_Y, side };
  }
  // a Kardashev energy pylon in some cells
  if (r() < (e.kind === 'bay' ? 0.55 : 0.3)) {
    const side = r() < 0.5 ? -1 : 1;
    const x = side * (450 + r() * 1100);
    if (!onWater(x)) pylon(pl, x, u0 + len * r(), 70 + r() * 60, 900 + r() * 900, k * 17 + 3, true);
  }
  // mid band towers between the street blocks (~220 m) and the arcologies
  for (let it = 0; it < towers; it++) {
    const side = r() < 0.5 ? -1 : 1;
    const x = side * (190 + r() * 420);
    const u = u0 + r() * len;
    if (onWater(x)) continue;
    const arch = MIDMIX[Math.floor(r() * MIDMIX.length)];
    const small = arch === 'zakkyo' || arch === 'capsule';
    const W = small ? 16 + r() * 6 : 28 + r() * 40, D = small ? 12 + r() * 10 : 28 + r() * 40;
    const H = small ? 45 + r() * 20 : 60 + Math.pow(r(), 1.4) * 260;
    pl.building(arch, x, u, W, H, D, (side < 0 ? 0 : Math.PI) + (r() - 0.5) * 0.4, { seed: (k * 13 + it) & 0xffff, light: 0.9, era: arch === 'glass' ? 2 : 1, accent: Math.floor(r() * 7), fh: 3.9, snow: 0.9 }, false);
  }
  if (r() < (e.kind === 'bay' ? 0.9 : 0.5)) {
    const side = water && e.kind === 'bay' ? (wb.x0 > 0 ? 1 : -1) : r() < 0.5 ? -1 : 1;
    pl.fx(B.lat, side * (160 + r() * 500), 20 + r() * 80, u0 + r() * len, 60 + r() * 120, 40 + r() * 140, 60 + r() * 120, r(), k & 4095, 0, 0.45, Math.floor(r() * 7));
  }
}

/** The 'arcology' set piece: a monolith 75–105 m from the line, a glass tower opposite, two skybridges over the track. */
function arcologyGate(pl: Placer, e: WorldEvent, u: number, r: () => number) {
  const side = h01(e.seed, 3, 61) < 0.5 ? 1 : -1;
  const W = 110, x = side * (75 + 30 * h01(e.seed, 4, 61) + W / 2 - 55);
  const H = 520 + 330 * h01(e.seed, 5, 61);
  monolith(pl, h01(e.seed, 7, 61) < 0.5 ? 'deco' : 'glass', x, u, W, 140, H, e.seed & 0xffff, r, true);
  const xo = -side * 42;
  pl.building('glass', xo, u, 30, 180 + 120 * r(), 36, side > 0 ? 0 : Math.PI, { seed: (e.seed + 5) & 0xffff, era: ERA.kardashev, accent: 2, fh: 4.2, snow: 0.8 });
  const near = Math.abs(x) - W / 2, far = Math.abs(xo) - 15;
  const span = near + far, mid = side * (near - far) / 2;
  const out = pl.out;
  for (const [y, du, h] of [[34 + 30 * h01(e.seed, 6, 61), 0, 9], [60 + 30 * h01(e.seed, 6, 61), 22, 6]]) {
    pl.kit(true, KL.BRIDGE, mid, y, u + du, span + 2, h, 16, 0, e.seed + du);
    out?.socket('skybridge', side * near, y + h / 2, u + du, -side, 0, 0, 14, h, e.seed, 'deco-arcology', 'kardashev');
    out?.socket('skybridge', -side * far, y + h / 2, u + du, side, 0, 0, 14, h, e.seed + 1, 'glass-monolith', 'kardashev');
    out?.zone(0, y - 1, u + du, 1, 0.66, 0.36, 45, 2.0, r(), 'steady');
  }
  out?.socket('plaza', side * (near + 10), STREET_Y, u - 40, 0, 1, 0, 30, 20, e.seed + 2, 'deco-arcology', 'kardashev');
}

/** Far cell (1200 m): orbital tether bases and Dyson spires at 0.5–0.76 × fogFull, plus the far-field skyline. */
export function fillFar(k: number, pl: Placer, sch: Sched, fogFull: number, seed: number, len: number, fill: number) {
  const u = (k + 0.5) * len;
  const kind = sch.kind(u) ?? sch.kind(u - len * 0.5) ?? sch.kind(u + len * 0.5);
  const r = (i: number) => h01(k, i, seed + 101);
  const bay = kind === 'bay';
  if (!kind || kind === 'portal') { if (r(0) < 0.5) return; }
  const n = bay ? 2 : r(1) < 0.8 ? 1 : 0;
  for (let i = 0; i < n; i++) {
    const side = bay ? (i === 0 ? 1 : (r(2) < 0.6 ? 1 : -1)) : (r(3 + i) < 0.55 ? 1 : -1);
    const tether = bay || r(5 + i) < 0.55;
    const x = side * fogFull * (0.5 + 0.26 * r(7 + i));
    const uu = k * len + len * (0.15 + 0.7 * r(9 + i));
    const H = tether ? 4200 + 1800 * r(11 + i) : 3000 + 1500 * r(11 + i);
    const R = tether ? 170 + 80 * r(13 + i) : 120 + 60 * r(13 + i);
    pl.building('pylon', x, uu, R * 2, H, R * 2, r(15 + i) * 6.28, { seed: k * 31 + i, era: ERA.kardashev, snow: 0.95 }, false);
    pl.fx(B.beam, x, 200, uu, R * 0.07, H, R * 0.07, 0, k * 13 + i, 0, tether ? 1.2 : 1.6, tether ? 1 : 3);
  }
  // far-field skyline: dense non-box silhouettes 600–2600 m out
  if (!kind || !isTokyoKind(kind)) return;
  let q = 40;
  for (let i = 0; i < fill; i++) {
    const side = r(q++) < 0.5 ? -1 : 1;
    const x = side * (600 + Math.pow(r(q++), 0.8) * 2000);
    const uu = k * len + r(q++) * len;
    const mod = Math.floor(r(q++) * 4);
    const W = 40 + r(q++) * 70, H = 90 + Math.pow(r(q++), 1.5) * 420;
    pl.building('far', x, uu, W, H, W * (0.7 + 0.6 * r(q++)), r(q++) * 6.28, { seed: (k * 57 + i) & 0xffff, light: 0.9, era: 2, module: mod, fh: 4, snow: 0.9 }, false);
  }
}
