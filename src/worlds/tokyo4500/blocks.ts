import type { WorldEvent } from '../../types/world';
import { BLOCK, CROSS, STREET_Y, h01, type Sched } from '../tokyo/common';
import { waterOf, type WaterBand } from '../tokyo/layout';
import type { ArchKey } from './archetypes';
import { B, ERA, type CityCfg, type Placer } from './buildings';
import { KL, KS } from './kitbash';
import { ventOf, VENT_PERIOD, type Vent } from './hash';
import { TOKYO_FLOORS } from './archetypesTokyo';

/**
 * Layer 1 — the street-front city, one 80 m block per cell (a 14 m cross street at the cell start).
 * Per side 2–3 bands of lots walked along the line; each lot picks an archetype from the event's mix, so a
 * Shinjuku canyon reads as a wall of zakkyo pencils and capsule stacks under deco and glass towers, an avenue as
 * deco / brutalist / glass blocks with the odd temple podium. Kitbash, skybridges, steam, sockets and light zones
 * are emitted with each building.
 */
type Mix = [ArchKey, number][];
interface Kp { x0: number; bands: number; mix: Mix[]; hMul: number[] }
const KP: Record<string, Kp> = {
  // present-day Tokyo ('real': mansions, offices, shophouses, pencils) leads; the far-future types are accents
  canyon: { x0: 18, bands: 3, hMul: [1, 1.35, 1.7], mix: [[['zakkyo', 4.5], ['real', 6], ['capsule', 0.4], ['brutal', 0.6], ['deco', 0.2]], [['real', 4], ['deco', 1], ['glass', 1], ['brutal', 0.6], ['zakkyo', 1.2]], [['glass', 1.6], ['deco', 1.2], ['real', 2]]] },
  avenue: { x0: 36, bands: 2, hMul: [1, 1.4], mix: [[['real', 5], ['deco', 1], ['glass', 0.8], ['brutal', 0.8], ['temple', 0.6], ['zakkyo', 1.4], ['capsule', 0.2]], [['glass', 1.4], ['deco', 1.2], ['real', 2.5], ['brutal', 0.5]]] },
  shuto: { x0: 24, bands: 2, hMul: [1, 1.3], mix: [[['real', 4], ['brutal', 1.4], ['zakkyo', 2], ['capsule', 0.3], ['deco', 0.3]], [['real', 2], ['glass', 0.8], ['deco', 0.6], ['brutal', 0.8]]] },
  canal: { x0: 22, bands: 2, hMul: [0.9, 1.2], mix: [[['real', 4], ['zakkyo', 2.5], ['temple', 0.8], ['capsule', 0.5], ['brutal', 0.3]], [['real', 2], ['deco', 0.6], ['brutal', 0.6], ['glass', 0.5]]] },
  arcology: { x0: 24, bands: 2, hMul: [1.2, 1.5], mix: [[['deco', 2], ['glass', 2], ['real', 2], ['brutal', 0.6], ['temple', 0.4]], [['glass', 2], ['deco', 2], ['real', 1]]] },
  bay: { x0: 26, bands: 2, hMul: [1, 1.3], mix: [[['real', 3], ['glass', 1.6], ['brutal', 0.8], ['zakkyo', 1], ['capsule', 0.3]], [['glass', 2], ['deco', 1], ['real', 1.5]]] },
};
/** frontage D (along the line), depth W, height H ranges per archetype. */
const SIZE: Partial<Record<ArchKey, [number, number, number, number, number, number]>> = {
  zakkyo: [7, 12, 14, 22, 20, 52],
  capsule: [18, 23, 15, 19, 44, 60],
  brutal: [34, 56, 28, 42, 42, 95],
  deco: [26, 38, 26, 38, 70, 180],
  glass: [28, 44, 22, 32, 90, 250],
  temple: [32, 40, 36, 44, 90, 150],
  real: [16, 30, 12, 18, 30, 50],
};
/** Present-day modules: [weight, D min, D max, W min, W max, floor height min, max] (H = storeys × floor height). */
const REAL: [number, number, number, number, number, number, number][] = [
  [0.3, 16, 26, 12, 16, 2.95, 3.1],    // mansion 10
  [0.18, 22, 32, 14, 18, 2.95, 3.05],  // mansion 15
  [0.2, 24, 40, 20, 30, 3.8, 4.1],     // office 12
  [0.16, 7, 11, 10, 14, 3.4, 3.7],     // kanban shophouse 3
  [0.16, 8, 12, 12, 16, 3.2, 3.5],     // pencil 9
];
const ERA_OF: Partial<Record<ArchKey, number[]>> = {
  zakkyo: [ERA.showa, ERA.showa, ERA.heisei], capsule: [ERA.showa], temple: [ERA.showa, ERA.heisei], brutal: [ERA.showa, ERA.heisei],
  real: [ERA.showa, ERA.heisei, ERA.heisei], mansion: [ERA.showa, ERA.heisei, ERA.heisei],
  deco: [ERA.heisei, ERA.kardashev], glass: [ERA.kardashev],
};
const SHOP: [number, number, number][] = [[1, 0.62, 0.32], [1, 0.12, 0.45], [0.1, 0.85, 1], [1, 0.55, 0.12], [0.62, 0.25, 1], [0.75, 0.85, 1], [0.15, 1, 0.65]];
const BAND_PITCH = 64;
const wb: WaterBand = { x0: 0, x1: 0 };
const vent: Vent = { u: 0, x: 0 };
const fronts: number[] = [];

/** Lateral start of the first band on `side`, honouring water and parallel expressways. Returns −1 for none. */
export function firstBand(e: WorldEvent, side: number): number {
  const p = KP[e.kind];
  if (!p) return -1;
  let x0 = p.x0;
  if (waterOf(e, wb)) {
    if (e.kind === 'bay' && (side > 0 ? wb.x0 > 0 : wb.x1 < 0)) return -1;
    if (side > 0 && wb.x1 > 0) x0 = Math.max(x0, wb.x1 + 8);
    if (side < 0 && wb.x0 < 0) x0 = Math.max(x0, -wb.x0 + 8);
  }
  if (e.kind === 'shuto' && h01(e.seed, side + 5, 31) < 0.55) x0 = Math.max(x0, 46);
  return x0;
}

function pick(mix: Mix, r: number): ArchKey {
  let t = 0;
  for (const [, w] of mix) t += w;
  let a = r * t;
  for (const [k, w] of mix) { if ((a -= w) <= 0) return k; }
  return mix[0][0];
}

export function fillNear(k: number, pl: Placer, sch: Sched, seed: number, cfg: CityCfg) {
  const kitDensity = cfg.kitPerBlock;
  const u0 = k * BLOCK;
  const e = sch.city(u0 + BLOCK / 2) ?? sch.city(u0 + CROSS) ?? sch.city(u0 + BLOCK - 1);
  // steam from the vent gratings in the heated lanes (same positions as the street shader's wet rings)
  if (sch.tokyo(u0 + BLOCK / 2)) {
    for (let j = Math.ceil(u0 / VENT_PERIOD); j * VENT_PERIOD < u0 + BLOCK; j++) {
      if (!ventOf(j, vent) || vent.u < u0 || vent.u >= u0 + BLOCK) continue;
      const s = 5 + 3 * h01(j, 3, seed);
      pl.fx(B.steam, vent.x, STREET_Y, vent.u, s * 0.8, s * 1.3, s * 0.8, h01(j, 4, seed) * 3, j & 4095, 0, 0.55, 0);
    }
  }
  if (!e) return;
  const p = KP[e.kind];
  if (!p) return;
  let q = 0;
  const r = () => h01(k, q++, seed + 7);
  const out = pl.out;
  for (const side of [-1, 1]) {
    const x0 = firstBand(e, side);
    if (x0 < 0) continue;
    const yaw = side < 0 ? 0 : Math.PI;
    fronts.length = 0;
    const frontH: number[] = [];
    for (let b = 0; b < Math.min(p.bands, cfg.maxBands); b++) {
      const xb = x0 + b * BAND_PITCH + (b === 0 ? 0 : (r() - 0.5) * 10);
      let u = u0 + CROSS + 1 + r() * 2;
      let li = 0;
      while (u < u0 + BLOCK - 6 && li < 9) {
        let arch = pick(p.mix[Math.min(b, p.mix.length - 1)], r());
        let [dMin, dMax, wMin, wMax, hMin, hMax] = SIZE[arch]!;
        let mod = 0, fhR = 3;
        if (arch === 'real') {
          let a = r() * REAL.reduce((t, m) => t + m[0], 0);
          mod = REAL.findIndex((m) => (a -= m[0]) <= 0);
          if (mod < 0) mod = 0;
          if (mod === 3 && b > 0) mod = 0;                          // shophouses only on the street front
          [, dMin, dMax, wMin, wMax] = REAL[mod];
          fhR = REAL[mod][5] + (REAL[mod][6] - REAL[mod][5]) * r();
          hMin = hMax = TOKYO_FLOORS[mod] * fhR;
          if (mod <= 1) arch = 'mansion';
        }
        let D = dMin + (dMax - dMin) * r();
        const room = u0 + BLOCK - 1 - u;
        if (D > room) {
          arch = 'zakkyo'; [dMin, dMax, wMin, wMax, hMin, hMax] = SIZE.zakkyo!;
          D = Math.min(dMax, room);
          if (D < dMin) break;
        }
        const W = wMin + (wMax - wMin) * r();
        const H = arch === 'real' || arch === 'mansion' ? hMin : (hMin + (hMax - hMin) * Math.pow(r(), 1.3)) * p.hMul[b];
        const uc = u + D / 2;
        const inset = arch === 'zakkyo' || arch === 'real' || arch === 'mansion' ? r() * 0.8 : r() * 3;
        const xf = xb + inset;
        u += D + (arch === 'zakkyo' || (arch === 'real' && mod >= 3) ? 0.25 + r() * 0.5 : 1.0 + r() * 2.5);
        li++;
        if (!sch.lotOk(uc - D / 2, xf) || !sch.lotOk(uc + D / 2, xf)) continue;
        const xc = side * (xf + W / 2);
        const sd = (k * 131 + q * 7 + side * 3) & 0xffff;
        const eras = ERA_OF[arch]!;
        const era = eras[Math.floor(r() * eras.length)];
        const fh = arch === 'real' || arch === 'mansion' ? fhR : arch === 'zakkyo' ? 3.1 + r() * 0.8 : arch === 'brutal' ? 3.3 : arch === 'glass' ? 4.1 : 3.8 + r() * 0.4;
        const snow = arch === 'glass' ? 0.75 : 0.95;
        if (!pl.building(arch, xc, uc, W, H, D, yaw, { seed: sd, light: 0.8 + 0.45 * r(), era, accent: Math.floor(r() * 7), fh, snow, module: arch === 'zakkyo' ? (r() < 0.5 && cfg.zakVariants > 1 ? 1 : 0) : arch === 'real' || arch === 'mansion' ? mod : 0 }, b === 0 || H > (frontH[0] ?? 0) + 15)) continue;
        if (b === 0) frontH.push(H);
        // ---- light zones: storefront glow, lobbies, temple lanterns
        if (out && b === 0) {
          const c = SHOP[Math.floor(r() * SHOP.length)];
          if (arch === 'glass' || arch === 'deco') out.zone(side * (xf - 2), STREET_Y + 3.5, uc, 0.78, 0.86, 1, 16, 1.4, r(), 'steady', D * 0.35, 2.5, -side, 0);
          else if (arch === 'temple') out.zone(side * (xf - 6), STREET_Y + 2.5, uc, 1, 0.55, 0.22, 14, 1.3, r(), 'hum60', 6, 1.5);
          else out.zone(side * (xf - 1.2), STREET_Y + 2.6, uc, c[0], c[1], c[2], 9 + D * 0.25, 1.2, r(), era === ERA.showa ? 'hum60' : 'steady', D / 2, 1.6, -side, 0);
        }
        // ---- kitbash on roofs / faces
        if (r() < kitDensity) kitFor(pl, arch, side, xc, uc, W, H, D, yaw, sd, r, cfg.kitLarge);
        // ---- skybridge to the band-0 building in front of it, when both are tall enough
        if (b === 0) { fronts.push(uc, D, xf + W, H); }
        else if (b === 1 && r() < 0.5) {
          for (let i = 0; i < fronts.length; i += 4) {
            const [fu, fd, back, fH] = [fronts[i], fronts[i + 1], fronts[i + 2], fronts[i + 3]];
            if (Math.abs(fu - uc) > Math.min(fd, D) * 0.35) continue;
            const yb = Math.min(H, fH) * (0.4 + 0.3 * r());
            const span = xf - back;
            if (yb < 20 || span < 5) break;
            const mid = side * (back + span / 2), ub = (fu + uc) / 2;
            if (pl.kit(true, KL.BRIDGE, mid, STREET_Y + yb, ub, span + 0.6, 5, 7, 0, sd + 5)) {
              out?.socket('skybridge', side * back, STREET_Y + yb + 2.5, ub, side, 0, 0, 7, 5, sd, 'glass-monolith', 'kardashev');
              out?.socket('skybridge', side * xf, STREET_Y + yb + 2.5, ub, -side, 0, 0, 7, 5, sd + 1, 'glass-monolith', 'kardashev');
              out?.zone(mid, STREET_Y + yb + 2.5, ub, 1, 0.75, 0.5, 16, 1.0, r(), 'steady');
            }
            break;
          }
        }
      }
    }
  }
}

/** Rooftop / facade greebles for one building (local frame: +x front; yaw maps it to the track side). */
function kitFor(pl: Placer, arch: ArchKey, side: number, xc: number, uc: number, W: number, H: number, D: number, yaw: number, sd: number, r: () => number, large: boolean) {
  // local → track: front of the building faces the line, so local +x = −side in x
  const X = (lx: number) => xc - side * lx;
  const Y = (ly: number) => STREET_Y + ly;
  const Uc = (lz: number) => uc - (side < 0 ? lz : -lz);
  if (arch === 'zakkyo') {
    pl.kit(true, KL.TANK, X(-0.25 * W), Y(H), Uc((r() - 0.5) * D * 0.4), 3.2, 3.6, 3.2, 0, sd);
    pl.kit(false, r() < 0.5 ? KS.AC : KS.ANTENNA, X(-0.1 * W), Y(H), Uc((r() - 0.5) * D * 0.4), 2.2, r() < 0.5 ? 2.2 : 9 + 8 * r(), 2.2, yaw, sd + 1);
    // horizontal pipe along the back wall (the front stays clear for signs)
    if (large && r() < 0.4) pl.kit(true, KL.PIPE, X(-0.5 * W - 0.35), Y(5 + r() * (H * 0.6)), uc, 0.6, 0.6, D, yaw, sd + 2);
  } else if (arch === 'brutal') {
    const nc = r() < 0.5 ? 2 : 1;
    for (let i = 0; i < nc; i++) pl.kit(true, KL.COOLING, X(-0.12 * W), Y(H), Uc((i ? -1 : 1) * 0.32 * D), 7, 6.5, 7, 0, sd + i);
    pl.kit(false, KS.VENT, X(0.38 * W), Y(0.92 * H), Uc((r() - 0.5) * D * 0.6), 3, 2.5, 3, yaw, sd + 4);
    pl.kit(false, KS.VENT, X(0.38 * W), Y(0.92 * H), Uc((r() - 0.5) * D * 0.6), 3, 2.5, 3, yaw, sd + 5);
    // external lift core on a side face
    const s = r() < 0.5 ? 1 : -1;
    if (large) pl.kit(true, KL.LIFT, X(-0.1 * W), Y(0), Uc(s * (D / 2 + 1.6)), 3.2, 0.96 * H, 3.2, yaw - s * Math.PI / 2, sd + 6);
    if (large && r() < 0.6) pl.kit(true, KL.PIPE, X(0.1 * W + 0.5), Y(0.31 * H), uc, 0.9, 0.9, D * 0.85, yaw, sd + 7);
  } else if (arch === 'deco') {
    const t = 0.34 * H;
    pl.kit(false, KS.AC, X(0.45 * W), Y(t), Uc(D * 0.38), 2.4, 2.4, 2.4, yaw, sd);
    pl.kit(false, KS.VENT, X(0.45 * W), Y(t), Uc(-D * 0.38), 2.6, 2.2, 2.6, yaw, sd + 1);
    const s = r() < 0.5 ? 1 : -1;
    if (large && r() < 0.5) pl.kit(true, KL.LIFT, X(-0.15 * W), Y(0), Uc(s * ((0.5 - 0.13) * D + 1.4)), 2.8, 0.34 * H, 2.8, yaw - s * Math.PI / 2, sd + 3);
  } else if (arch === 'capsule') {
    pl.kit(false, KS.AC, X(-0.4 * W), Y(6), Uc(0), 2.6, 2.2, 2.6, yaw, sd);
    pl.kit(false, KS.ANTENNA, X(-0.05 * W), Y(H + 3.5), Uc(-0.25 * D), 1.5, 10, 1.5, yaw, sd + 1);
  } else if (arch === 'temple') {
    pl.kit(true, KL.COOLING, X(-0.12 * W), Y(H), Uc(0), 8, 7, 8, 0, sd);
    pl.kit(false, KS.DISH, X(-0.3 * W), Y(H), Uc(0.2 * D), 4, 4, 4, yaw, sd + 1);
  } else if (arch === 'glass') {
    if (r() < 0.6) pl.kit(false, KS.ANTENNA, X(0.2 * W), Y(H * 0.99), Uc(0), 2, 22 + 20 * r(), 2, yaw, sd);  } else if (arch === 'real' || arch === 'mansion') {
    // water tank / condensers on the roof, a mast on some
    if (r() < 0.6) pl.kit(true, KL.TANK, X(-0.25 * W), Y(H), Uc((r() - 0.5) * D * 0.5), 3.0, 3.4, 3.0, 0, sd);
    pl.kit(false, KS.AC, X(-0.05 * W), Y(H), Uc((r() - 0.5) * D * 0.5), 2.0, 2.0, 2.0, yaw, sd + 1);
    if (r() < 0.3) pl.kit(false, KS.ANTENNA, X(-0.2 * W), Y(H), Uc(0.3 * D), 1.4, 7 + 6 * r(), 1.4, yaw, sd + 2);
  }
}
