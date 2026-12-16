import type { QualityTier } from '../../types/world';
import type { BuildingSocket } from '../../types/tokyoLighting';
import { Batch, type CellCtx } from '../tokyo/batch';
import { makeFxGeometry, makeFxMaterial } from '../tokyo/fx';
import { ARCH, type ArchKey, type LocalSocket } from './archetypes';
import { kitLargeGeo, kitSmallGeo, KIT_LARGE_CODE, KIT_SMALL_CODE } from './kitbash';
import { makeSurfaceMaterial } from './surface';
import type { ChunkOut } from './exports';

/** Batch indices (one InstancedMesh = one draw each). */
export const B = { deco: 0, zakkyo: 1, brutal: 2, glass: 3, pylon: 4, capsule: 5, temple: 6, infra: 7, far: 8, ks: 9, kl: 10, lat: 11, steam: 12, beam: 13, real: 14, mansion: 15 } as const;
const ARCH_KEYS: ArchKey[] = ['deco', 'zakkyo', 'brutal', 'glass', 'pylon', 'capsule', 'temple', 'infra', 'far', 'real', 'mansion'];
export const ERA = { showa: 0, heisei: 1, kardashev: 2 } as const;
const ERA_NAME: BuildingSocket['era'][] = ['showa', 'heisei', 'kardashev'];

export interface CityCfg {
  nearAhead: number; nearBehind: number; midAhead: number; pods: number; streetRows: number; viaductAhead: number;
  clouds: boolean; lattices: boolean; kitPerBlock: number; midTowers: number; farFill: number; cap: number[];
  /** zakkyo geometry variants in the atlas (1 on low: half the triangles); bands per canyon side. */
  zakVariants: number; maxBands: number; kitLarge: boolean;
  /** Low tier: fold the rare far-future accents (capsule, temple) into common types and drop the light-beam / steam
   *  batches, so the present-day batches fit the draw budget (each city batch draws twice: scene + reflections). */
  lean?: boolean;
}
//                                deco zak brut glas pyl cap tem infra far  ks   kl  lat steam beam real mans
const CAP_H = [200, 600, 200, 200, 40, 60, 60, 1400, 700, 2600, 900, 40, 220, 90, 320, 260];
const CAP_L = [110, 320, 110, 110, 26, 30, 34, 900, 380, 1100, 420, 1, 90, 50, 180, 140];
export const CITY_CFG: Record<QualityTier, CityCfg> = {
  high: { nearAhead: 1400, nearBehind: 200, midAhead: 3000, pods: 64, streetRows: 120, viaductAhead: 1400, clouds: true, lattices: true, kitPerBlock: 0.9, midTowers: 14, farFill: 16, cap: CAP_H, zakVariants: 2, maxBands: 3, kitLarge: true },
  medium: { nearAhead: 1050, nearBehind: 160, midAhead: 2300, pods: 40, streetRows: 90, viaductAhead: 1000, clouds: true, lattices: true, kitPerBlock: 0.7, midTowers: 11, farFill: 12, cap: CAP_H.map((c) => Math.ceil(c * 0.8)), zakVariants: 2, maxBands: 3, kitLarge: true },
  low: { nearAhead: 760, nearBehind: 120, midAhead: 1600, pods: 24, streetRows: 64, viaductAhead: 760, clouds: false, lattices: false, kitPerBlock: 0.45, midTowers: 7, farFill: 9, cap: CAP_L, zakVariants: 1, maxBands: 2, kitLarge: false, lean: true },
};

/** Builds every instanced batch of the city (all architecture shares one material → one program). */
export function makeBatches(cfg: CityCfg): Batch[] {
  const mat = makeSurfaceMaterial();
  const out: Batch[] = [];
  ARCH_KEYS.forEach((k) => { out[B[k]] = new Batch(ARCH[k].geo(k === 'zakkyo' ? cfg.zakVariants : k === 'mansion' ? (cfg.lean ? 1 : 2) : undefined), mat, cfg.cap[B[k]], `tk-${ARCH[k].id}`); });
  out[B.ks] = new Batch(kitSmallGeo(), mat, cfg.cap[B.ks], 'tk-kit-small');
  out[B.kl] = new Batch(kitLargeGeo(), mat, cfg.cap[B.kl], 'tk-kit-large');
  out[B.lat] = new Batch(makeFxGeometry('lattice'), makeFxMaterial('lattice'), cfg.cap[B.lat], 'tk-lattices');
  out[B.steam] = new Batch(makeFxGeometry('steam'), makeFxMaterial('steam'), cfg.cap[B.steam], 'tk-steam');
  out[B.beam] = new Batch(makeFxGeometry('beam'), makeFxMaterial('beam'), cfg.cap[B.beam], 'tk-beams');
  for (const b of [B.lat, B.steam, B.beam]) out[b].mesh.renderOrder = 3;
  if (!cfg.lattices) out[B.lat].mesh.visible = false;
  if (cfg.lean) for (const b of [B.capsule, B.temple, B.beam, B.steam]) out[b].mesh.visible = false;
  return out;
}

export interface BOpts { seed: number; light?: number; era?: number; accent?: number; fh?: number; snow?: number; module?: number; y?: number }
const tmpSock: LocalSocket[] = [];

/**
 * Placement helper bound to the cell being filled: emits the instance and its sockets (transformed to track
 * space). Local +x is the front; yaw 0 → front faces +x (track side for x < 0), yaw π → front faces −x.
 */
export class Placer {
  ctx!: CellCtx;
  out: ChunkOut | null = null;
  /** Archetype substitutions (low tier: CityCfg.lean). */
  remap: Partial<Record<ArchKey, ArchKey>> = {};

  building(key: ArchKey, x: number, u: number, W: number, H: number, D: number, yaw: number, o: BOpts, sockets = true): boolean {
    const sub = this.remap[key];
    if (sub) { key = sub; o = { ...o, module: 0 }; }
    const a = ARCH[key];
    const y = o.y ?? -14;
    const ok = this.ctx.put(B[key], x, y, u, W, H, D, yaw, o.seed & 0xffff, a.code, o.light ?? 1, o.era ?? 1,
      o.accent ?? 0, o.fh ?? 3.6, o.snow ?? 0.9, o.module ?? 0);
    if (!ok || !sockets || !this.out) return ok;
    tmpSock.length = 0;
    a.sockets([W, H, D], tmpSock, o.module ?? 0);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (const q of tmpSock) {
      const [lx, ly, lz] = q.c, [nx, ny, nz] = q.n;
      const dx = c * lx + s * lz, dz = -s * lx + c * lz;
      const wx = c * nx + s * nz, wz = -s * nx + c * nz;
      this.out.socket(q.kind, x + dx, y + ly, u - dz, round(wx), ny, round(-wz), q.w, q.h, o.seed, a.id, ERA_NAME[o.era ?? 1]);
    }
    return true;
  }

  /** Kitbash: small (vents, AC, antenna, dish) or large (cooling, tank, lift, pipe, bridge). */
  kit(large: boolean, module: number, x: number, y: number, u: number, W: number, H: number, D: number, yaw: number, seed: number, snow = 0.9, accent = 0) {
    return this.ctx.put(large ? B.kl : B.ks, x, y, u, W, H, D, yaw, seed & 0xffff, large ? KIT_LARGE_CODE : KIT_SMALL_CODE, 1, 1, accent, 3, snow, module);
  }

  /** Infrastructure atlas piece (aJ.x = flag: 1 lamp row, 2 maglev strip, 3 quay, 4 basalt foundation, 5 lit pod). */
  infra(module: number, x: number, y: number, u: number, W: number, H: number, D: number, yaw: number, seed: number, flag = 0, light = 1) {
    return this.ctx.put(B.infra, x, y, u, W, H, D, yaw, seed & 0xffff, ARCH.infra.code, light, 1, flag, 3, 0.9, module);
  }

  fx(b: number, x: number, y: number, u: number, sx: number, sy: number, sz: number, yaw: number, a0: number, a1: number, a2: number, a3: number) {
    return this.ctx.put(b, x, y, u, sx, sy, sz, yaw, a0, a1, a2, a3);
  }
}
const round = (v: number) => (Math.abs(v) < 1e-6 ? 0 : v);
