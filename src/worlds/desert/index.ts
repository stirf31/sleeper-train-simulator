import * as THREE from 'three';
import { U } from '../../core/uniforms';
import { hash2 } from '../../core/random';
import { patchWorldMaterial } from '../../systems/patches';
import type { QualityTier, WorldEvent, WorldState } from '../../types/world';
import type { DuneZone } from './dunes';
import { buildSandGeometry, makeSandMaterial, DU, SNAP } from './sand';
import { buildEmbankment } from './embankment';
import { DesertProps, type PalmSite } from './props';
import { loadKit, loadKitTextures, makeKitMaterial } from '../../systems/kit';
import { buildHalt, HALT_NAMES, type BuiltHalt, type HaltKind, type HaltMaterials } from './halt';

export { DU } from './sand';

/** Same stop mark as the Hokkaido stations: our compartment comes to rest 1.8 m past the platform centre. */
export const HALT_STOP_OFFSET = 1.8;
const ZONE_AMP: Record<string, number> = { flats: 0.55, pylons: 0.75, halt: 0.12 };
const AHEAD = 3400, BEHIND = 1400;

export interface HaltInfo { ord: number; kind: HaltKind; name: string; prev: string; next: string }

/**
 * Desert Sand Sea (third world). Contract as Tokyo4500World: `root` is added to the scene by main, `visible` is
 * toggled at the portal swap, `update` runs each frame while visible, `collectLights` feeds the shared pools.
 * Everything is placed in desert-local coordinates (u − origin) so float32 detail stays exact.
 * Draws: sand 1, embankment 1, props 8, each halt in range 3 (usually one) → ~13–16.
 */
export class DesertWorld {
  readonly root = new THREE.Group();
  private sand: THREE.Mesh;
  private bank: THREE.Mesh;
  private local = new THREE.Group();          // desert-local frame: z = (d − origin) − u
  private props: DesertProps;
  private halts = new Map<number, { b: BuiltHalt; mid: number }>();
  private info = new Map<number, HaltInfo>();
  private ord = 0;
  private origin = Number.NaN;
  private zones: DuneZone[] = [];
  private mats: HaltMaterials;
  private palmSites: PalmSite[] = [];

  constructor(_scene: THREE.Scene, tier: QualityTier, private seed: number) {
    this.root.name = 'desert';
    this.sand = new THREE.Mesh(buildSandGeometry(tier), makeSandMaterial(tier));
    this.sand.frustumCulled = false;
    this.sand.name = 'desert-sand';
    this.bank = buildEmbankment(AHEAD, BEHIND);
    this.props = new DesertProps(tier);
    this.local.add(this.props.group);
    void Promise.all([loadKit('rail-near'), loadKitTextures(tier === 'low' ? 256 : 512)]).then(([kit, tex]) => {
      const g = kit?.pieces.get('sandFence');
      if (!g || !tex) return;
      this.props.setKit(g, makeKitMaterial(tex, { spill: true }), tier === 'low' ? 160 : 320);
    });
    this.root.add(this.sand, this.bank, this.local);
    this.root.visible = false;
    const glow = patchWorldMaterial(new THREE.MeshBasicMaterial({ vertexColors: true }) as unknown as THREE.MeshStandardMaterial, {});
    const prev = glow.onBeforeCompile.bind(glow);
    glow.onBeforeCompile = (sh, r) => {
      sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <beginnormal_vertex>\n#include <begin_vertex>');
      prev(sh, r);
    };
    this.mats = {
      solid: patchWorldMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), { spill: true }),
      glow: glow as unknown as THREE.Material,
      board: (t) => patchWorldMaterial(new THREE.MeshStandardMaterial({ map: t, roughness: 0.55 }), { spill: true }),
    };
  }

  get visible() { return this.root.visible; }
  set visible(v: boolean) {
    if (v && !this.root.visible) this.origin = Number.NaN;   // re-anchor on every arrival
    this.root.visible = v;
  }

  /** Halt variant / name for a schedule event (ordinals in line order; the first is always staffed). */
  haltOf(e: WorldEvent, schedule: readonly WorldEvent[]): HaltInfo {
    for (const x of schedule) {
      if (x.kind !== 'halt' || this.info.has(x.start)) continue;
      const ord = this.ord++;
      const h = hash2(ord, 29, this.seed);
      const kind: HaltKind = ord % 4 === 0 || h < 0.5 ? 'oasis' : 'whistle';
      const N = HALT_NAMES.length, base = Math.floor(hash2(7, 3, this.seed) * N);
      const n = (i: number) => HALT_NAMES[((base + i) % N + N) % N];
      this.info.set(x.start, { ord, kind, name: n(ord), prev: n(ord - 1), next: n(ord + 1) });
    }
    return this.info.get(e.start) ?? { ord: 0, kind: 'oasis', name: HALT_NAMES[0], prev: HALT_NAMES[1], next: HALT_NAMES[2] };
  }

  update(s: WorldState, schedule: readonly WorldEvent[]) {
    const d = s.train.trackDistance;
    if (!Number.isFinite(this.origin) || Math.abs(d - this.origin) > 60000) this.origin = Math.floor(d / 4096) * 4096;
    const o = this.origin, u = d - o;
    const base = Math.floor(u / SNAP) * SNAP;
    DU.uDBase.value = base;
    DU.uDTrain.value = u;
    this.sand.position.z = u - base;
    this.bank.position.z = u - base;
    this.local.position.z = u;
    const t = U.uTunnel.value;
    DU.uDTunnel.value.set(t.y > t.x ? t.x - o : 1e9, t.y > t.x ? t.y - o : -1e9);

    // zones along the line (flats / pylon corridors / halts flatten the field), nearest four
    this.zones.length = 0;
    const spans: [number, number][] = [];
    for (const e of schedule) {
      if (e.end < d - BEHIND - 300 || e.start > d + AHEAD + 300) continue;
      const a = ZONE_AMP[e.kind];
      if (a !== undefined && this.zones.length < 4) this.zones.push({ start: e.start - o, end: e.end - o, amp: a });
      if (e.kind === 'pylons') spans.push([e.start - o + 60, e.end - o - 60]);
    }
    for (let i = 0; i < 4; i++) {
      const z = this.zones[i];
      DU.uDzone.value[i].set(z ? z.start : 1e9, z ? z.end : -1e9, z ? z.amp : 1, 0);
    }

    // halts in range: build / retire, gather their palm sites
    const live = new Set<number>();
    this.palmSites.length = 0;
    for (const e of schedule) {
      if (e.kind !== 'halt' || e.end < d - BEHIND || e.start > d + AHEAD) continue;
      live.add(e.start);
      const mid = (e.start + e.end) / 2;
      let h = this.halts.get(e.start);
      if (!h) {
        const inf = this.haltOf(e, schedule);
        const b = buildHalt(inf.kind, e.seed, inf.name, inf.prev, inf.next, Math.round(mid / 1000), this.mats);
        h = { b, mid };
        this.halts.set(e.start, h);
        this.local.add(b.group);
      }
      h.b.group.position.z = -(mid - o);
      for (const p of h.b.palms) this.palmSites.push({ x: p.x, u: mid - o - p.z, s: p.s });
    }
    for (const [k, h] of this.halts) if (!live.has(k)) { this.local.remove(h.b.group); h.b.dispose(); this.halts.delete(k); }
    this.props.update(u, this.zones, spans, this.palmSites, this.seed);
  }

  /** Halt lamps into the shared light pools (train-local straight coordinates). */
  collectLights(s: WorldState, add: (x: number, y: number, z: number, r: number, c: THREE.Color, k: number) => void) {
    const d = s.train.trackDistance;
    for (const { b, mid } of this.halts.values()) {
      if (Math.abs(mid - d) > 400) continue;
      for (const l of b.lights) add(l.x, l.y, d - mid + l.z, l.r, l.c, l.k);
    }
  }

  /** QA: built halts (start, kind, name). */
  builtHalts() { return [...this.halts.entries()].map(([start, h]) => ({ start, mid: h.mid, ...this.info.get(start) })); }
}
