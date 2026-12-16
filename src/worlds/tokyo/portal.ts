import type * as THREE from 'three';
import { isTokyoKind, type WorldEvent } from '../../types/world';
import type { Batch } from './batch';
import { STREET_Y, h01, type Sched } from './common';
import type { LightSink } from './sink';
import { ChunkOut } from '../tokyo4500/exports';

/**
 * The Tokyo end of the granite portal: the bore runs through the foot of a colossal basalt-concrete arcology
 * foundation (x ±45 m, street → 70 m). It is built from 25 m segments so it follows the bore's steady
 * 1/520 bend, and is hollow where the granite facade (±17 m, −1.5…20.4 m) sits. Its face is flush with the
 * portal end on the Tokyo side (exit: u = end, entry: u = start); a stepped arcology rises above the face.
 * Pieces are infrastructure-atlas boxes (module 0) with the basalt flag; the two giant flanking sign planes and
 * the screens above the bore are published as facade sockets (B mounts the signs).
 */
const SEG = 25, HALF = 45, CUT_X = 17.2, CUT_Y0 = -1.5, CUT_Y1 = 20.4, TOP = 70;
const PER = 44;
const CODE_INFRA = 5, CODE_DECO = 0;

interface Site { u: number; dir: number; len: number; seed: number }

export class PortalFoundation {
  private slots = new Int32Array(PER * 2);
  private nSlots = 0;
  private key = '';
  private sites: Site[] = [{ u: 0, dir: 0, len: 0, seed: 0 }, { u: 0, dir: 0, len: 0, seed: 0 }];
  private nSites = 0;
  private outs = [new ChunkOut(), new ChunkOut()];

  private deco0 = -1;

  /** Boxes come from the infrastructure pool (taken on rebuild, given back when the portal leaves). */
  constructor(private boxes: Batch, private deco: Batch) {}

  private find(ev: readonly WorldEvent[], d: number) {
    this.nSites = 0;
    for (let i = 0; i < ev.length && this.nSites < 2; i++) {
      const e = ev[i];
      if (e.kind !== 'portal' || e.end < d - 3000 || e.start > d + 4000) continue;
      const s = this.sites[this.nSites];
      if (i + 1 < ev.length && isTokyoKind(ev[i + 1].kind)) { s.u = e.end; s.dir = 1; }
      else if (i > 0 && isTokyoKind(ev[i - 1].kind)) { s.u = e.start; s.dir = -1; }
      else continue;
      s.len = e.end - e.start; s.seed = e.seed;
      this.nSites++;
    }
  }

  update(sch: Sched, d: number, anchor: number) {
    this.find(sch.ev, d);
    let key = `${anchor}`;
    for (let i = 0; i < this.nSites; i++) key += `|${this.sites[i].u}:${this.sites[i].dir}`;
    if (key === this.key) return;
    this.key = key;
    for (let i = 0; i < this.nSlots; i++) this.boxes.give(this.slots[i]);
    this.nSlots = 0;
    if (this.deco0 < 0 && this.nSites > 0) this.deco0 = this.deco.alloc(2);
    for (let p = 0; p < 2; p++) {
      const t0 = this.deco0 + p;
      this.outs[p].retire();
      if (p >= this.nSites) { if (this.deco0 >= 0) this.deco.hide(t0); continue; }
      const s = this.sites[p];
      let n = 0;
      const put = (x: number, y: number, u: number, w: number, h: number, l: number, flag = 4) => {
        const i = this.nSlots < this.slots.length ? this.boxes.take() : -1;
        if (i < 0) return;
        this.slots[this.nSlots++] = i;
        this.boxes.set(i, x, y, anchor - u, w, h, l, 0, (s.seed + n++) & 0xffff, CODE_INFRA, 1, 1, flag, 3, 0.9, 0);
      };
      const depth = 0.45 * s.len;
      // 25 m segments near the face (they follow the bore's bend), 75 m deeper inside the dark bore
      for (let a = 0, i = 0; a < depth; i++) {
        const b = Math.min(depth, a + (i < 4 ? SEG : SEG * 3));
        const uc = s.u - s.dir * (a + b) / 2, l = b - a + 0.05;
        const wSide = HALF - CUT_X;
        put(-(CUT_X + wSide / 2), STREET_Y, uc, wSide, TOP - STREET_Y, l);
        put(CUT_X + wSide / 2, STREET_Y, uc, wSide, TOP - STREET_Y, l);
        put(0, CUT_Y1, uc, CUT_X * 2 + 0.1, TOP - CUT_Y1, l);
        if (i === 0) put(0, STREET_Y, uc, CUT_X * 2 + 0.1, CUT_Y0 - STREET_Y, l);
        a = b;
      }
      put(0, CUT_Y1 + 2, s.u + s.dir * 0.6, CUT_X * 2 + 0.2, 1.2, 1.2, 1);
      // the arcology above the face: one deco-arcology tower rising out of the foundation
      const r = (j: number) => h01(s.seed, j, 211);
      const H = 420 + 260 * r(1);
      this.deco.set(t0, (r(10) - 0.5) * 10, TOP, anchor - (s.u - s.dir * 80), 84, H, 150, 0, s.seed & 0xffff, CODE_DECO, 1.1, 2, 1, 4.2, 0.95, 0);
      // sockets: two giant vertical sign planes flanking the bore, two screens above it; light zones
      const o = this.outs[p];
      o.begin(`portal:${s.u}`, s.u - 200, s.u + 200);
      const nu = s.dir > 0 ? -1 : 1;  // the face looks away from the bore (toward Tokyo)
      for (const side of [-1, 1]) {
        o.socket('facade', side * 25, 15, s.u, 0, 0, -nu, 6, 26, s.seed + side, 'infrastructure', 'kardashev');
        o.socket('facade', side * 26, 41, s.u, 0, 0, -nu, 26, 14, s.seed + side * 3, 'infrastructure', 'kardashev');
        o.zone(side * 25, 15, s.u + s.dir * 3, side < 0 ? 0.2 : 1, side < 0 ? 0.9 : 0.66, side < 0 ? 1 : 0.36, 30, 2.5, r(20 + side), 'steady');
      }
      o.zone(0, CUT_Y1 + 1, s.u + s.dir * 2, 1, 0.66, 0.36, 28, 1.5, r(30), 'steady');
      o.publish();
    }
  }

  clear() { for (const o of this.outs) o.retire(); this.key = ''; }

  collectLights(d: number, add: LightSink, warm: THREE.Color, cyan: THREE.Color) {
    for (let p = 0; p < this.nSites; p++) {
      const s = this.sites[p];
      const z = d - s.u;
      if (Math.abs(z) > 400) continue;
      add(-25, 15, z - s.dir * 3, 30, cyan, 2.5);
      add(25, 15, z - s.dir * 3, 30, warm, 2.5);
      add(0, CUT_Y1 + 1, z - s.dir * 2, 28, warm, 1.5);
    }
  }
}
