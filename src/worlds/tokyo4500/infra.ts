import { isTokyoKind } from '../../types/world';
import { BLOCK, CROSS, STREET_Y, WATER_Y, h01, type Sched } from '../tokyo/common';
import { waterOf, type LightRing, type WaterBand } from '../tokyo/layout';
import { PIER, VIADUCT_UNIT, lampPhases } from '../tokyo/viaduct';
import { INFRA } from './archetypes';
import type { Placer } from './buildings';

/**
 * Infrastructure archetype (own 80 m ring): the train's viaduct soffits and lamps (sockets / zones only — the
 * viaduct itself is one continuous mesh), Shuto expressways alongside and across the line on hammerhead piers with
 * sodium lamp rows, overhead sign gantries and cable trays; canal quays, bridges and lantern boats; the bay seawall.
 */
const wb: WaterBand = { x0: 0, x1: 0 };
const SEG = 110;

export function fillInfra(k: number, pl: Placer, sch: Sched, seed: number, lights: LightRing) {
  const u0 = k * BLOCK;
  const e = sch.at(u0 + BLOCK / 2);
  const out = pl.out;
  if (!e || !isTokyoKind(e.kind)) return;
  let q = 0;
  const r = () => h01(k, q++, seed + 19);
  const okU = (u: number) => sch.tokyo(u);

  // viaduct: light only where a lamp actually stands (sparse, staggered — see tokyo/viaduct.ts), soffit mounts
  if (out) {
    lampPhases().forEach((ph, i) => {
      const s = i === 0 ? -1 : 1;
      for (let u = Math.ceil((u0 - ph) / VIADUCT_UNIT) * VIADUCT_UNIT + ph; u < u0 + BLOCK; u += VIADUCT_UNIT) {
        if (okU(u)) out.zone(s * 3.95, 5.3, u, 1, 0.8, 0.6, 11, 0.6, h01(u, s, 3), 'steady');
      }
    });
    for (let u = Math.ceil(u0 / PIER) * PIER; u < u0 + BLOCK; u += PIER) {
      if (okU(u) && Math.round(u / PIER) % 2 === 0) for (const s of [-1, 1]) out.socket('arch', s * 3.6, -1.9, u + PIER / 2, 0, -1, 0, PIER - 4, 0.8, (u / PIER) | 0, 'infrastructure', 'heisei');
    }
  }

  if (e.kind === 'shuto') {
    for (const side of [-1, 1]) {
      if (h01(e.seed, side + 5, 31) >= 0.55) continue;
      const x = side * 31, y = 5.5 + 3 * h01(e.seed, side + 9, 31);
      if (!okU(u0) || !okU(u0 + BLOCK)) continue;
      pl.infra(INFRA.DECK, x, y, u0 + BLOCK / 2, 15, 2.3, BLOCK + 0.2, 0, k * 3 + side + 7, 1);
      for (const pu of [u0 + 20, u0 + 60]) {
        pl.infra(INFRA.PIER, x, STREET_Y, pu, 15, y - STREET_Y, 4, 0, k, 0);
        pl.infra(INFRA.TRAY, x - side * 2.2, STREET_Y + 2, pu - 8, 0.9, 0.5, 16, 0, k, 0);
      }
      // overhead sign gantry across the deck (B mounts route boards on its beam)
      const gu = u0 + 40 + (r() - 0.5) * 20, gy = y + 2.3;
      pl.infra(INFRA.GANTRY, x, gy, gu, 16, 7.2, 1.2, 0, k + 3, 0);
      out?.socket('facade', x, gy + 6.4, gu - 0.7, 0, 0, -1, 13, 1.5, k * 7 + side, 'infrastructure', 'heisei');
      out?.zone(x - side * 7, y + 3.5, u0 + 40, 1, 0.62, 0.3, 22, 1.4, r(), 'steady');
      lights.add(k, x - side * 7, y + 2.5, u0 + 40, 22, 7, 1.4);
    }
    // crossings over / under the line (1–3 per event)
    const len = e.end - e.start;
    const n = 2 + Math.floor(h01(e.seed, 1, 33) * 1.99);
    for (let i = 0; i < n; i++) {
      const uc = e.start + len * (i + 0.5) / n + (h01(e.seed, 10 + i, 33) - 0.5) * len * 0.2;
      if (uc < u0 || uc >= u0 + BLOCK) continue;
      const over = h01(e.seed, 20 + i, 33) < (i === 0 ? 0.92 : 0.55);
      const skew = (h01(e.seed, 30 + i, 33) - 0.5) * 0.8;
      const y = over ? 9.5 + h01(e.seed, 40 + i, 33) * 8 : -8.6;
      const c = Math.cos(skew), s = Math.sin(skew);
      const yaw = Math.atan2(c, -s);
      const w = 22 + 8 * h01(e.seed, 50 + i, 33);
      for (let j = -5; j < 5; j++) {
        const t = (j + 0.5) * SEG;
        const x = t * c, u = uc + t * s;
        pl.infra(INFRA.DECK, x, y, u, w, 2.4, SEG + 0.3, yaw, k * 11 + j + 40, 1);
        if (Math.abs(x) > 14) pl.infra(INFRA.PIER, x, STREET_Y, u, w * 0.85, y - STREET_Y, 3.5, yaw, k, 0);
      }
      // soffits between the line and the first piers (slab underside, between the two girders)
      if (over && out) for (const t of [-25, 25]) out.socket('arch', t * c, y + 0.84, uc + t * s, 0, -1, 0, 38, w * 0.5 - 2.4, e.seed + t, 'infrastructure', 'heisei');
      if (over && out) out.socket('facade', 10 * c + (w / 2 + 0.3) * s, y + 1.2, uc + 10 * s - (w / 2 + 0.3) * c, s, 0, -c, 9, 2.2, e.seed + i, 'infrastructure', 'heisei');
      out?.zone(0, y + (over ? -1 : 3), uc, 1, 0.62, 0.3, 34, 2.2, r(), 'steady');
      lights.add(k, 0, y + (over ? -1 : 3), uc, 34, 7, 2.2);
      lights.add(k, 18 * c, y + 2.5, uc + 18 * s, 24, 7, 1.2);
    }
  }

  if ((e.kind === 'canal' || e.kind === 'bay') && waterOf(e, wb)) {
    const wallH = STREET_Y - WATER_Y + 2.2;
    for (const edge of [wb.x0, wb.x1]) {
      if (Math.abs(edge) > 3000 || !okU(u0) || !okU(u0 + BLOCK)) continue;
      const o = edge === wb.x0 ? -1 : 1;
      pl.infra(INFRA.QUAY, edge + o * 1.5, WATER_Y - 2, u0 + BLOCK / 2, 3, wallH, BLOCK + 0.1, 0, k * 5, 3);
      if (e.kind === 'bay') {
        out?.zone(edge + o * 2, STREET_Y + 5, u0 + 40, 0.1, 0.85, 1, 26, 1.1, r(), 'steady');
        lights.add(k, edge + o * 2, STREET_Y + 5, u0 + 40, 26, 1, 1.1);
        out?.socket('facade', edge, STREET_Y - 0.9, u0 + 40, -o, 0, 0, 60, 0.9, k, 'infrastructure', 'kardashev');
      }
    }
    if (e.kind === 'canal') {
      const w = wb.x1 - wb.x0;
      if (okU(u0)) {
        pl.infra(INFRA.DECK, (wb.x0 + wb.x1) / 2, STREET_Y - 2.4, u0 + CROSS / 2, CROSS - 2, 2.4, w + 4, Math.PI / 2, k, 1);
        out?.socket('arch', (wb.x0 + wb.x1) / 2, STREET_Y - 2.4 + 0.84, u0 + CROSS / 2, 0, -1, 0, w * 0.8, 3.5, k, 'infrastructure', 'showa');
      }
      if (r() < 0.6) {
        const x = wb.x0 + 3 + r() * (w - 6), u = u0 + CROSS + r() * (BLOCK - CROSS);
        pl.infra(INFRA.POD, x, WATER_Y - 0.4, u, 2.6, 1.6, 8, (r() - 0.5) * 0.3, k, 5, 1.2);
        out?.zone(x, WATER_Y + 1.5, u, 1, 0.55, 0.12, 14, 1.0, r(), 'hum60');
        lights.add(k, x, WATER_Y + 1.5, u, 14, 2, 1.0);
      }
    }
  }
}
