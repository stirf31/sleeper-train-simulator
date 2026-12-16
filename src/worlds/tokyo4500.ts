import * as THREE from 'three';
import type { QualityTier, WorldEvent, WorldState } from '../types/world';
import { ORIGIN_STEP } from '../core/constants';
import { CellRing, type Batch } from './tokyo/batch';
import { BLOCK, FOG_FULL, STREET_Y, TK, WATER_Y, Sched, h01 } from './tokyo/common';
import { Pods } from './tokyo/pods';
import { PortalFoundation } from './tokyo/portal';
import { LightRing, waterOf, type WaterBand } from './tokyo/layout';
import { buildViaduct, buildViaductGeometry, buildViaductKit, lampPhases, nearUnits, VIADUCT_BEHIND, VIADUCT_UNIT } from './tokyo/viaduct';
import { loadKit, loadKitTextures } from '../systems/kit';
import type { LightSink } from './tokyo/sink';
import { B, CITY_CFG, makeBatches, Placer } from './tokyo4500/buildings';
import { fillNear, firstBand } from './tokyo4500/blocks';
import { fillInfra } from './tokyo4500/infra';
import { fillFar, fillMid } from './tokyo4500/midfar';
import { ChunkRing } from './tokyo4500/exports';
import { gridGeometry, makeCloudMaterial, makeStreetMaterial, makeWaterMaterial } from './tokyo4500/streets';
import { NeonSystem } from './tokyo4500/neonSystem';
import { MegaAds } from './tokyo4500/megaAds';
import { TokyoRegistry } from './tokyo4500/registry';

export type { LightSink } from './tokyo/sink';

const MID_LEN = 300, FAR_LEN = 1200, MID_BEHIND = 600;
const C_WARM = new THREE.Color(1.0, 0.66, 0.36), C_CYAN = new THREE.Color(0.2, 0.9, 1.0), C_SKY = new THREE.Color(1.0, 0.8, 0.6);

/**
 * Tokyo, Year 4500 in snow (Type III). Owned by the architecture specialist (A).
 * Contract: `root` is NOT added to the scene here (main adds it); `visible` is toggled at the portal swap;
 * `update` once per frame while visible. Everything lives in straight track space (bent by the shared shader
 * table) and is generated deterministically from the schedule (Tokyo kinds + the Tokyo side of each 'portal').
 *
 * Draw calls: 9 architecture batches (deco, zakkyo, brutalist, glass, pylon, capsule, temple, infrastructure,
 * far-field) + 2 kitbash + beams + steam (+ lattices) + street + water + viaduct (+ clouds) = 16–18, plus the
 * NeonSystem (B). Instances come from pooled slots in fixed-capacity batches: no per-frame allocation.
 * Every streamed cell publishes its sockets + light zones to TokyoRegistry (n: near blocks, i: infrastructure,
 * m: mid ring, portal:) and retires them when it streams out.
 */
export class Tokyo4500World {
  readonly root = new THREE.Group();
  /** Materials that receive the wet-surface / SSR treatment (patchWet already applied). */
  readonly wetMaterials: THREE.Material[] = [];
  private scroll = new THREE.Group();
  private sched = new Sched();
  private batches: Batch[];
  private rings: CellRing[] = [];
  private chunkRings: ChunkRing[] = [];
  private infraLights: LightRing;
  private pods: Pods;
  private portal: PortalFoundation;
  private viaduct: THREE.Mesh;
  private neon: NeonSystem;
  private mega: MegaAds;
  private anchor = Number.NaN;
  private fogFull: number;
  private midAhead: number;
  private span = { a: 0, b: 0, ea: 0, eb: 0 };
  private wb: WaterBand = { x0: 0, x1: 0 };
  private regen = false;

  constructor(_scene: THREE.Scene, tier: QualityTier, seed: number) {
    this.root.name = 'tokyo4500';
    this.root.visible = false;
    // test / QA hook: the registry is reachable from the scene graph (no globals)
    this.root.userData.registry = TokyoRegistry;
    const cfg = CITY_CFG[tier];
    this.fogFull = FOG_FULL[tier];
    this.midAhead = cfg.midAhead;
    this.batches = makeBatches(cfg);
    for (const b of this.batches) this.scroll.add(b.mesh);

    const sch = this.sched;
    const nNear = Math.ceil((cfg.nearBehind + cfg.nearAhead) / BLOCK) + 2;
    this.infraLights = new LightRing(nNear, 6, BLOCK);
    const pl = new Placer();
    if (cfg.lean) pl.remap = { capsule: 'zakkyo', temple: 'deco' };
    const near = new ChunkRing('n', nNear), inf = new ChunkRing('i', nNear);
    const mid = new ChunkRing('m', Math.ceil((MID_BEHIND + cfg.midAhead) / MID_LEN) + 2);
    this.chunkRings.push(near, inf, mid);
    const streamed = (ring: ChunkRing | null, len: number, fill: (k: number) => void) => (k: number, ctx: Placer['ctx']) => {
      pl.ctx = ctx;
      const o = ring ? ring.of(k) : null;
      if (o) o.begin(`${ring!.prefix}:${k}`, k * len, (k + 1) * len);
      pl.out = o;
      fill(k);
      o?.publish();
      pl.out = null;
    };
    this.rings.push(new CellRing(BLOCK, cfg.nearBehind, cfg.nearAhead, this.batches, 512,
      streamed(near, BLOCK, (k) => fillNear(k, pl, sch, seed, cfg)), (k) => near.drop(k)));
    this.rings.push(new CellRing(BLOCK, cfg.nearBehind, cfg.nearAhead, this.batches, 160,
      streamed(inf, BLOCK, (k) => { this.infraLights.clear(k); fillInfra(k, pl, sch, seed, this.infraLights); }), (k) => inf.drop(k)));
    this.rings.push(new CellRing(MID_LEN, MID_BEHIND, cfg.midAhead, this.batches, 256,
      streamed(mid, MID_LEN, (k) => fillMid(k, pl, sch, seed, MID_LEN, cfg.midTowers)), (k) => mid.drop(k)));
    const farAhead = this.fogFull, farBehind = this.fogFull * 0.8;
    this.rings.push(new CellRing(FAR_LEN, farBehind, farAhead, this.batches, 256,
      streamed(null, FAR_LEN, (k) => fillFar(k, pl, sch, this.fogFull, seed, FAR_LEN, cfg.farFill))));
    this.pods = new Pods(this.batches[B.infra], cfg.pods);
    this.portal = new PortalFoundation(this.batches[B.infra], this.batches[B.deco]);
    this.root.add(this.scroll);

    // neon signage / kinetic light (specialist B), mounted on our sockets
    this.neon = new NeonSystem(tier, seed);
    this.root.add(this.neon.root);
    // giant LED screens, plaza holograms, animatronics (claims its sockets before the neon mounts the rest)
    this.mega = new MegaAds(tier);
    this.root.add(this.mega.root);

    // continuous meshes in train-local space
    const street = makeStreetMaterial(), water = makeWaterMaterial();
    const streetMesh = new THREE.Mesh(gridGeometry(this.fogFull * 0.9, 320, this.fogFull, cfg.streetRows, 72), street);
    streetMesh.position.y = STREET_Y;
    const waterMesh = new THREE.Mesh(gridGeometry(this.fogFull * 0.9, 320, this.fogFull, Math.round(cfg.streetRows * 0.6), 40), water);
    waterMesh.position.y = WATER_Y;
    for (const m of [streetMesh, waterMesh]) { m.frustumCulled = false; this.root.add(m); }
    streetMesh.name = 'tk-street'; waterMesh.name = 'tk-water';
    this.viaduct = buildViaduct(cfg.viaductAhead, VIADUCT_BEHIND);
    this.root.add(this.viaduct);
    // near-field rail furniture from the Blender kit replaces the plain boxes next to the train once it loads
    void Promise.all([loadKit('tokyo-viaduct'), loadKitTextures(tier === 'low' ? 256 : 512)]).then(([kit, tex]) => {
      if (!kit || !tex) return;
      const units = nearUnits(tier);
      const old = this.viaduct.geometry;
      this.viaduct.geometry = buildViaductGeometry(cfg.viaductAhead, VIADUCT_BEHIND, units, !!cfg.lean);
      old.dispose();
      const k = buildViaductKit(kit, tex, VIADUCT_BEHIND, units, !!cfg.lean);
      this.viaduct.add(k);
      this.wetMaterials.push(k.material as THREE.Material);
    });
    if (cfg.clouds) {
      const cg = new THREE.PlaneGeometry(this.fogFull * 2.2, this.fogFull * 2.2, 1, 1).rotateX(Math.PI / 2);
      const clouds = new THREE.Mesh(cg, makeCloudMaterial());
      clouds.position.set(0, 560, -this.fogFull * 0.3);
      clouds.renderOrder = 4; clouds.frustumCulled = false; clouds.name = 'tk-clouds';
      this.root.add(clouds);
    }
    this.wetMaterials.push(street, water, this.viaduct.material as THREE.Material);
  }

  set visible(v: boolean) {
    if (!v && this.root.visible) {
      // leaving Tokyo: withdraw every chunk so nothing lights Hokkaido, and rebuild on return
      for (const c of this.chunkRings) c.clear();
      this.portal.clear();
      TokyoRegistry.uploadNearest(0, 0, 0, 0);
      this.regen = true;
    }
    this.root.visible = v;
  }
  get visible() { return this.root.visible; }

  /** Per frame while visible: slide the cell rings, move pods, write the Tokyo uniforms, drive the neon. */
  update(s: WorldState, schedule: readonly WorldEvent[]): void {
    const d = s.train.trackDistance;
    const edited = this.sched.set(schedule) || this.regen;
    this.regen = false;
    const anchor = Math.floor(d / ORIGIN_STEP) * ORIGIN_STEP;
    if (anchor !== this.anchor) {
      if (!Number.isNaN(this.anchor)) for (const b of this.batches) b.shift(anchor - this.anchor);
      this.anchor = anchor;
    }
    this.scroll.position.z = d - anchor;
    for (const r of this.rings) r.update(d, anchor, edited);
    this.pods.update(this.sched, d, anchor, s.time, 400, this.midAhead);
    this.portal.update(this.sched, d, anchor);
    for (const b of this.batches) b.flush();

    this.viaduct.position.z = d % VIADUCT_UNIT;
    TK.uTkDMod.value = d % 4000;
    TK.uTkD.value = d % 1048576;
    TK.uTkLocalD.value = d - anchor;
    TK.uTkAnchor.value = anchor;
    if (this.sched.span(d, this.span)) {
      TK.uTkClip.value.set(d - this.span.a, d - this.span.b);
      TK.uTkClipE.value.set(d - this.span.ea, d - this.span.eb);
    } else { TK.uTkClip.value.set(-1e9, 1e9); TK.uTkClipE.value.set(-1e9, 1e9); }
    let nw = 0, nf = 0;
    for (const e of this.sched.ev) {
      if (e.end < d - 400 || e.start > d + this.fogFull) continue;
      if (nf < 4) {
        const l = firstBand(e, -1), r = firstBand(e, 1);
        if (l > 0 || r > 0) TK.uTkFront.value[nf++].set(d - e.start, d - e.end, Math.max(0, l), Math.max(0, r));
      }
      if (nw < 4 && waterOf(e, this.wb)) TK.uTkWater.value[nw++].set(d - e.start, d - e.end, this.wb.x0, this.wb.x1);
    }
    for (; nw < 4; nw++) TK.uTkWater.value[nw].set(0, 0, 0, 0);
    for (; nf < 4; nf++) TK.uTkFront.value[nf].set(0, 0, 0, 0);
    this.mega.update(s);
    this.neon.update(s);
  }

  /** Practical lights: the neon system's strongest zones, then viaduct lamps, the portal and expressway lamps. */
  collectLights(s: WorldState, add: LightSink): void {
    const phases = lampPhases(VIADUCT_BEHIND);
    this.neon.collectLights(s, add);
    const d = s.train.trackDistance;
    const inSpan = this.sched.span(d, this.span);
    if (inSpan) {
      // the sparse viaduct lamps (staggered left / right): a soft pool, not a floodlight on the snow
      phases.forEach((ph, side) => {
        const u0 = Math.ceil((d - 40 - ph) / VIADUCT_UNIT) * VIADUCT_UNIT + ph;
        for (let i = 0; i < 2; i++) {
          const u = u0 + i * VIADUCT_UNIT;
          if (u < this.span.a || u > this.span.b) continue;
          add(side ? 3.95 : -3.95, 5.3, d - u, 11, C_SKY, 0.6);
        }
      });
    }
    this.portal.collectLights(d, add, C_WARM, C_CYAN);
    this.infraLights.emit(d, 320, add, 8);
    const e = this.sched.at(d);
    if (e && e.kind === 'arcology') {
      const mid = (e.start + e.end) / 2;
      if (Math.abs(mid - d) < 500) add(0, 34 + 30 * h01(e.seed, 6, 61) - 2, d - mid, 45, C_WARM, 2.0);
    }
  }
}
