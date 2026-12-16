import { GB, PART, pt, type V3 } from './geom';
import type { LocalSocket } from './archetypes';

/**
 * Present-day Tokyo building types (code 11; two batches — mansions, and the rest — modules collapsed per instance):
 *   0  mansion block, 10 storeys: shop floor, continuous balconies with solid balustrades, unit party walls and an
 *      AC condenser per unit, roof parapet + lift machine room.
 *   1  tall mansion, 15 storeys, five units per floor, balconies wrapping one corner.
 *   2  office, 12 storeys: projecting spandrel bands, vertical aluminium fins, recessed lobby with columns,
 *      louvred plant screen on the roof.
 *   3  kanban-kenchiku shophouse, 3 storeys: a false front rising above the roof with cornice ledges, a shop awning.
 *   4  mixed-use pencil, 9 storeys: stacked bay windows (oriel boxes) on the front, a setback crown, sign frame.
 *
 * Storey counts are baked into the geometry (rel y = i / N), so the placer sets H = N × floor height and the facade
 * shader's floor grid (aJ.y) lands on the slabs. Frontage D is split into units in rel z, so window bays align with
 * party walls (the shader derives the bay from the instance scale).
 * Local frame as archetypes.ts: +x = the face toward the line, y up, z along the line.
 */
export const TOKYO_FLOORS = [10, 15, 12, 3, 9];
export const TOKYO_UNITS = [4, 5, 10, 2, 3];
const P = PART;
/** New part ids (shaded in surface.ts): balustrade panel, aluminium fin, awning, bay-window box. */
export const PART_TK = { BALUS: 24, FIN: 25, AWNING: 26 } as const;

function mansion(g: GB, N: number, U: number, wrap: boolean, lean = false) {
  const bal = 1.3;                                               // balcony depth (m)
  g.box(pt(-0.5, 0, -0.5), pt(0.5, 1, 0.5, -bal, 0, 0), P.WALL, '-y', { '+y': P.ROOF });
  // shop floor fills out under the balconies
  g.box(pt(0.5, 0, -0.5, -bal, 0, 0), pt(0.5, 1 / N, 0.5, 0, -0.2, 0), P.WALL, '-y-x', { '+y': P.SOLID });
  for (let i = 1; i < N; i++) {
    const y = i / N;
    // slab edge (projects slightly past the balustrade) and the balustrade panel on top of it
    g.box(pt(0.5, y, -0.5, -bal, -0.2, 0), pt(0.5, y, 0.5, 0.05, 0, 0), P.SOLID, '-x');
    g.box(pt(0.5, y, -0.5, -0.1, 0, 0), pt(0.5, y, 0.5, 0, 1.15, 0), PART_TK.BALUS, '-x');
    // party walls between units (and the two ends), full storey height
    for (let k = 0; k <= U; k++) {
      if (lean && k > 0 && k < U) continue;                      // low tier: end walls only
      const z = -0.5 + k / U;
      const a = k === 0 ? 0 : k === U ? -0.16 : -0.08;
      g.box(pt(0.5, y, z, -bal, 0, a), pt(0.5, y + 1 / N, z, -0.05, -0.2, a + 0.16), P.SOLID, '-x-y+y');
    }
    // an AC condenser on each unit's balcony, against the party wall
    for (let k = 0; k < U && !lean; k++) {
      const z = -0.5 + k / U;
      if (((i * 7 + k * 3) % 5) === 0) continue;                    // a few balconies have none
      g.boxAt([0.5, y, z], [-0.55, 0.33, 0.5], [0.32, 0.31, 0.38], P.AC, '-y-x');
    }
    if (wrap) {
      // the corner unit's balcony wraps round the −z end
      g.box(pt(0.5, y, -0.5, -bal - 3.2, -0.2, -bal), pt(0.5, y, -0.5, -bal, 0, 0), P.SOLID, '+z');
      g.box(pt(0.5, y, -0.5, -bal - 3.2, 0, -bal), pt(0.5, y, -0.5, -bal, 1.15, -bal + 0.1), PART_TK.BALUS, '+z');
    }
  }
  // roof: parapet ring, lift machine room, stair hood
  g.box(pt(-0.5, 1, -0.5), pt(0.5, 1, 0.5, -bal, 1.0, 0), P.SOLID, '-y', { '+y': P.ROOF });
  g.box(pt(-0.5, 1, -0.5, 0.2, 0, 0.2), pt(0.5, 1, 0.5, -bal - 0.2, 0, -0.2), P.ROOF, '-y+x-x+z-z');
  g.boxAt([-0.1, 1, 0.25], [0, 2.0, 0], [2.2, 2.0, 2.4], P.WALL, '-y', { '+y': P.ROOF });
}

function office(g: GB, N: number, U: number) {
  // recessed lobby: the ground storey sits 2.4 m back behind a row of columns
  g.box(pt(-0.5, 0, -0.5), pt(0.5, 1 / N, 0.5, -2.4, 0, 0), P.GLASS, '-y', { '+y': P.SOLID });
  g.box(pt(-0.5, 1 / N, -0.5), pt(0.5, 1, 0.5), P.GLASS, '-y', { '+y': P.ROOF, '-y': P.SOLID });
  for (let k = 0; k <= U; k += 2) g.box(pt(0.5, 0, -0.5 + k / U, -2.4, 0, -0.35), pt(0.5, 1 / N, -0.5 + k / U, -0.3, 0, 0.35), P.STONE, '-y');
  // spandrel bands wrapping the front and both ends (stone-faced), one per storey
  for (let i = 1; i < N; i++) {
    const y = i / N;
    g.box(pt(0.5, y, -0.5, 0, -0.55, -0.06), pt(0.5, y, 0.5, 0.08, 0.35, 0.06), P.STONE, '-x');
    for (const s of [-1, 1]) g.box(pt(-0.5, y, s * 0.5, 0, -0.55, s > 0 ? 0 : -0.08), pt(0.5, y, s * 0.5, 0.08, 0.35, s > 0 ? 0.08 : 0), P.STONE, s > 0 ? '-z' : '+z');
  }
  // vertical aluminium fins on the front, one per bay
  for (let k = 0; k <= U; k++) g.box(pt(0.5, 1 / N, -0.5 + k / U, 0, 0, -0.07), pt(0.5, 1, -0.5 + k / U, 0.5, 0.6, 0.07), PART_TK.FIN, '-x-y');
  // roof: louvred plant screen and a crown edge
  g.box(pt(-0.3, 1, -0.38), pt(0.3, 1, 0.38, 0, 4.2, 0), P.GRILLE, '-y', { '+y': P.ROOF });
  g.box(pt(-0.5, 1, -0.5), pt(0.5, 1, 0.5, 0.12, 0.9, 0), P.METAL, '-y', { '+y': P.ROOF });
}

function shophouse(g: GB) {
  // body, then a false front 2.6 m above the roof with two cornice ledges, and a sloping shop awning
  g.box(pt(-0.5, 0, -0.5), pt(0.5, 1, 0.5, -0.3, 0, 0), P.WALL, '-y', { '+y': P.ROOF });
  g.box(pt(0.5, 0, -0.5, -0.3, 0, 0), pt(0.5, 1, 0.5, 0, 2.6, 0), P.WALL, '-y', { '+y': P.SOLID });
  for (const [y, a, d] of [[1, 0.6, 0.35], [1, 2.6, 0.42]] as const) {
    g.box(pt(0.5, y, -0.5, -0.3, a - 0.22, -0.12), pt(0.5, y, 0.5, d, a, 0.12), P.STONE, '');
  }
  g.box(pt(0.5, 1 / 3, -0.5, 0, -0.35, -0.08), pt(0.5, 1 / 3, 0.5, 0.25, 0, 0.08), P.STONE, '-x');
  g.box(pt(0.5, 2 / 3, -0.5, 0, -0.3, -0.06), pt(0.5, 2 / 3, 0.5, 0.18, 0, 0.06), P.STONE, '-x');
  // awning: a sloped sheet from just under the first-floor band out over the pavement
  const y0 = 1 / 3;
  g.face([pt(0.5, y0, -0.48, 0, -0.55, 0), pt(0.5, y0, 0.48, 0, -0.55, 0), pt(0.5, y0, 0.48, 1.5, -1.25, 0), pt(0.5, y0, -0.48, 1.5, -1.25, 0)], PART_TK.AWNING, [0.4, 1, 0]);
  g.face([pt(0.5, y0, -0.48, 0, -0.55, 0), pt(0.5, y0, 0.48, 0, -0.55, 0), pt(0.5, y0, 0.48, 1.5, -1.25, 0), pt(0.5, y0, -0.48, 1.5, -1.25, 0)], PART_TK.AWNING, [-0.4, -1, 0]);
  g.box(pt(0.5, y0, -0.48, 1.45, -1.55, 0), pt(0.5, y0, 0.48, 1.55, -1.25, 0), PART_TK.AWNING, '');
}

function pencil(g: GB, N: number, U: number) {
  g.box(pt(-0.5, 0, -0.5), pt(0.5, 0.86, 0.5), P.WALL, '-y', { '+y': P.ROOF });
  g.box(pt(-0.5, 0.86, -0.5), pt(0.15, 1, 0.5), P.WALL, '-y', { '+y': P.ROOF });
  // stacked bay-window boxes (oriels) on the front, storeys 2 .. N−2
  for (let i = 2; i < Math.floor(N * 0.86); i++) {
    const y = i / N;
    for (let k = 0; k < U; k++) {
      const zc = -0.5 + (k + 0.5) / U;
      g.box(pt(0.5, y, zc, 0, 0.35, -1.25), pt(0.5, y + 1 / N, zc, 0.65, -0.35, 1.25), P.WALL, '-x');
    }
  }
  // sign frame on the crown and a vertical sign spine on the front corner
  g.box(pt(0.15, 1, -0.45), pt(0.15, 1, 0.45, 0.25, 3.4, 0), P.TRUSS, '-y');
}

/** Mansions (modules 0, 1) get their own batch: they are the heavy ones, and collapsed modules still cost vertices. */
export function mansionGeo(variants = 2): ReturnType<GB['build']> {
  const g = new GB([16, 36, 22]);
  const lean = variants < 2;                                       // low tier: no party walls / condensers (−60 % tris)
  g.module = 0; mansion(g, TOKYO_FLOORS[0], TOKYO_UNITS[0], false, lean);
  g.module = 1; mansion(g, TOKYO_FLOORS[1], TOKYO_UNITS[1], true, lean);
  return g.build();
}
/** Offices, shophouses and pencils (modules 2–4). */
export function tokyoGeo(): ReturnType<GB['build']> {
  const g = new GB([16, 36, 22]);
  g.module = 2; office(g, TOKYO_FLOORS[2], TOKYO_UNITS[2]);
  g.module = 3; shophouse(g);
  g.module = 4; pencil(g, TOKYO_FLOORS[4], TOKYO_UNITS[4]);
  return g.build();
}

const F = (x: number, y: number, z: number, w: number, h: number, kind: LocalSocket['kind'] = 'facade', n: V3 = [1, 0, 0]): LocalSocket => ({ kind, c: [x, y, z], n, w, h });

/** Sign mounts: the clear wall above the shop floor where there are no balconies (mansion ends, office fin-free
 *  spandrel strip, shophouse false front, pencil crown), plus the roof for billboards. */
export function tokyoSockets(S: V3, out: LocalSocket[], module: number) {
  const [W, H, D] = S;
  const fl = H / TOKYO_FLOORS[module];
  if (module === 0 || module === 1) {
    // fascia over the shop floor, and the roof
    out.push(F(W * 0.5 + 0.02, fl * 0.75, 0, D - 1.5, fl * 0.4));
    out.push(F(W * 0.5 - 4, H, 0, D - 2, W * 0.5, 'roof', [0, 1, 0]));
    // rooftop billboard over the rear half, facing the line; the board stays under half the building height
    out.push(F(-W * 0.2, H + 1.0, 0, Math.min(D * 0.85, 18), Math.min(D * 0.3, H * 0.4, 7), 'billboard'));
  } else if (module === 2) {
    out.push(F(W * 0.5 + 0.02, fl * 0.5, 0, D * 0.5, fl * 0.5));
    out.push(F(0, H + 4.2, 0, D * 0.7, W * 0.5, 'roof', [0, 1, 0]));
    // a mid-size LED screen across the upper front (stands off the fins)
    out.push(F(W * 0.5 + 0.6, H * 0.72, 0, D * 0.62, Math.min(H * 0.3, D * 0.36), 'ledwall'));
  } else if (module === 3) {
    out.push(F(W * 0.5 + 0.02, H + 1.1, 0, D - 1, 1.6));
    out.push(F(W * 0.5 + 0.02, fl * 0.75, 0, D - 1, fl * 0.35));
  } else {
    out.push(F(W * 0.5 + 0.02, H * 0.43, D * 0.5 - 0.6, 1.0, H * 0.6));
    out.push(F(W * 0.32, H, 0, D * 0.9, W * 0.3, 'roof', [0, 1, 0]));
    out.push(F(W * 0.15 + 0.3, H + 0.2, 0, D * 0.9, Math.min(3.4, H * 0.4), 'billboard'));
  }
}
