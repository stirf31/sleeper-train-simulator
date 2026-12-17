import * as THREE from 'three';
import { U } from '../../core/uniforms';
import { ORIGIN_STEP } from '../../core/constants';
import type { QualityTier, WorldState } from '../../types/world';
import type { LightSink } from '../tokyo/sink';
import { TokyoRegistry } from './registry';
import { megaKindOf } from './megaClaims';
import { R } from '../../systems/reflections';
import { buildNeonAtlas } from './neonAtlas';
import { NeonLights } from './neonLights';
import { NeonMount, NZ_SIGN } from './neonMount';
import { makeNeonPieceMaterial, makeNeonSignMaterial } from './neonShaders';
import { makeKineticGeometry, makeKineticMaterial } from './neonKinetic';
import type { BuildingSocket } from '../../types/tokyoLighting';
import type { SignPlacement } from '../../types/signLibrary';
import { createSignLibrary, type SignLibraryImpl } from './signs/library';
import { createSignRenderer } from './signs/renderer';
import { layoutSigns, BLOCK, CONTEXT } from './signs/layout';

/** `?tkfx=age,variety,interiors,boardGain` (e.g. 0,0,0,0 = the look before the Tokyo realism round), for A/B. */
const TKFX = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('tkfx');
if (TKFX) { const v = TKFX.split(',').map(Number); U.uTkFx.value.set(v[0] ?? 1, v[1] ?? 1, v[2] ?? 1, v[3] ?? 1.6); }

/**
 * Neon signage, kinetic light installations, light spill (Agent B).
 *  - constructed once by Tokyo4500World; its `root` is added under the Tokyo world's root;
 *  - update(s): mount / recycle signs on TokyoRegistry sockets (rebuilt when TokyoRegistry.version changes, the
 *    floating origin moves or the train has travelled 120 m), then upload the 8 nearest zones (A's + the signs')
 *    with flicker into U.uNeonPos / U.uNeonCol (+ area extents R.uNeonExt);
 *  - collectLights(s, add): the ~28 strongest nearby zones into the shared 12-pool light selector.
 * Draw calls: signs 1 + brackets/rails/cases 1 + kinetic bars 1 = 3 on every tier. No per-frame allocation.
 */
const CAPS: Record<QualityTier, { signs: number; pieces: number; installs: number; ahead: number; behind: number; near: number }> = {
  high: { signs: 1400, pieces: 4200, installs: 14, ahead: 1400, behind: 260, near: 520 },
  medium: { signs: 1000, pieces: 3000, installs: 10, ahead: 1100, behind: 200, near: 420 },
  low: { signs: 560, pieces: 1700, installs: 6, ahead: 800, behind: 160, near: 320 },
};

export class NeonSystem {
  readonly root = new THREE.Group();
  private scroll = new THREE.Group();
  private mount: NeonMount;
  private lights: NeonLights;
  private version = -1;
  private builtD = Number.NaN;
  private anchor = Number.NaN;
  private cam = new THREE.Vector3(0, 2.4, 0);
  private cfg: (typeof CAPS)[QualityTier];
  private lib: SignLibraryImpl;
  private signR: ReturnType<typeof createSignRenderer>;
  private seed: number;
  private sockBuf: BuildingSocket[] = [];
  private used = new Set<BuildingSocket>();
  placements: SignPlacement[] = [];

  constructor(tier: QualityTier, seed: number) {
    this.seed = seed;
    this.root.name = 'tk-neon';
    this.cfg = CAPS[tier];
    // deterministic test runs build synchronously; the app slices the distance transforms over idle tasks
    const sync = typeof location !== 'undefined' && new URLSearchParams(location.search).has('test');
    const atlas = buildNeonAtlas(tier === 'high' ? 2048 : 1024, sync);
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number, name: string, attrs: [string, number][]) => {
      for (const [a, sz] of attrs) {
        const at = new THREE.InstancedBufferAttribute(new Float32Array(n * sz), sz);
        at.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute(a, at);
      }
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.count = 0;
      m.visible = false;
      m.name = name;
      this.scroll.add(m);
      return m;
    };
    // legacy sign planes: unused since Phase 8 (the sign library renders every sign), kept tiny for the mount API
    const signs = inst(new THREE.PlaneGeometry(1, 1), makeNeonSignMaterial(atlas), 8, 'tk-neon-signs',
      [['aNbRect', 4], ['aNbCol', 4], ['aNbCol2', 4], ['aNbMeta', 4]]);
    const pieces = inst(new THREE.BoxGeometry(1, 1, 1), makeNeonPieceMaterial(), this.cfg.pieces, 'tk-neon-pieces',
      [['aNbPiece', 4], ['aNbPieceI', 1]]);
    const kinetic = inst(makeKineticGeometry(tier === 'low' ? 6 : 8), makeKineticMaterial(), this.cfg.installs * 32, 'tk-neon-kinetic',
      [['aNbK0', 4], ['aNbK1', 4], ['aNbK2', 4], ['aNbK3', 4]]);
    // the last camera rendered in a frame is the main view (cabin mirror and planar reflection render first)
    signs.onBeforeRender = (_r, _s, camera) => { camera.getWorldPosition(this.cam); };
    this.lights = new NeonLights(this.cfg.signs + this.cfg.installs);
    this.mount = new NeonMount(signs, pieces, kinetic, atlas, this.lights, this.cfg.installs);
    this.mount.signsOff = true;
    // Phase 8 sign library: one instanced mesh for faces + housings + hardware (docs/SIGN_RENDERING_RULES.md)
    this.lib = createSignLibrary(tier);
    this.signR = createSignRenderer(this.lib, tier);
    this.signR.mesh.onBeforeRender = (_r, _s, camera) => { camera.getWorldPosition(this.cam); };
    this.scroll.add(this.signR.root);
    this.root.add(this.scroll);
    // QA hook (deterministic test runs only)
    if (sync) (globalThis as unknown as { __NB: unknown }).__NB = { registry: TokyoRegistry, neon: this, mount: this.mount, lights: this.lights, R, lib: this.lib, signs: this.signR };
  }

  update(s: WorldState): void {
    const d = s.train.trackDistance;
    const anchor = Math.floor(d / ORIGIN_STEP) * ORIGIN_STEP;
    // registry bumps from zone-only chunks (e.g. mega-ads) don't change sockets: only rebuild on a socket change
    if (TokyoRegistry.version !== this.version) {
      this.version = TokyoRegistry.version;
      const sig = this.socketSig();
      if (sig !== this.sig) { this.sig = sig; this.builtD = Number.NaN; }
    }
    if (anchor !== this.anchor || !(Math.abs(d - this.builtD) < 120)) {
      this.rebuild(d, anchor);
    }
    this.scroll.position.z = d - anchor;
    this.lights.upload(d, this.cam.x, this.cam.y, this.cam.z, s.time);
    this.lights.uploadGround(d, this.cam.x, this.cam.z);
    this.lights.uploadBoards(d, this.cam.x, this.cam.y, this.cam.z);
  }

  collectLights(s: WorldState, add: LightSink): void {
    this.lights.collect(s.train.trackDistance, this.cam.x, this.cam.y, this.cam.z, add, 28);
  }

  private rebuild(d: number, anchor: number) {
    this.anchor = anchor;
    this.builtD = d;
    const lo = d - this.cfg.behind, hi = d + this.cfg.ahead, nearHi = d + this.cfg.near;
    // 1) signs: layout (aspect-matched, de-duplicated, palette-balanced) → instanced renderer + light zones
    const socks = this.sockBuf; socks.length = 0;
    const ctxLo = Math.floor(lo / BLOCK) * BLOCK - CONTEXT;
    for (const c of TokyoRegistry.chunks()) {
      if (c.uEnd < ctxLo || c.uStart > hi) continue;
      for (const sk of c.sockets) if (sk.u >= ctxLo && sk.u <= hi) socks.push(sk);
    }
    this.placements = layoutSigns(socks, this.lib, this.seed, { lo, hi, near: nearHi });
    const m = this.mount;
    m.anchor = anchor;
    m.begin();   // resets the light pool too
    const R0 = this.signR;
    R0.begin(anchor);
    this.used.clear();
    for (const p of this.placements) {
      if (!R0.add(p)) break;
      this.used.add(p.socket);
      this.signZone(p);
    }
    R0.end();
    // 2) kinetic installations (tesseracts on plazas, light-frames under arches) where no sign stands
    for (let pass = 0; pass < 2; pass++) {
      for (const c of TokyoRegistry.chunks()) {
        if (c.uEnd < lo || c.uStart > hi) continue;
        for (const sk of c.sockets) {
          if (sk.u < lo || sk.u > hi || (sk.u <= nearHi) !== (pass === 0)) continue;
          if (megaKindOf(sk) || this.used.has(sk)) continue;   // mega ads live in megaAds.ts
          if (sk.kind !== 'plaza' && sk.kind !== 'arch') continue;
          m.mount(sk, sk.x, sk.y, anchor - sk.u, pass === 1);
        }
      }
    }
    m.end();
  }

  private sig = Number.NaN;
  private socketSig(): number {
    let h = 0;
    for (const c of TokyoRegistry.chunks()) if (c.sockets.length) h = (h * 31 + c.sockets.length * 7 + Math.round(c.uStart)) % 2147483647;
    return h;
  }

  private glowTmp = { r: 0, g: 0, b: 0 };
  /** One area-light zone per sign, coloured by the design's baked average emission (no strobing in the spill). */
  private signZone(p: SignPlacement) {
    const zn = this.lights.next();
    if (!zn) return;
    const i = this.lib.index(p.designId);
    const g = this.lib.glowOf(i), o = this.glowTmp;
    o.r = g[0]; o.g = g[1]; o.b = g[2];
    const mx = Math.max(o.r, o.g, o.b, 1e-4);
    const area = p.width * p.height;
    let nx = p.nx, nz = p.nz * NZ_SIGN;
    const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
    const off = p.twoSided ? 0 : 0.6;
    zn.x = p.x + nx * off; zn.y = p.y; zn.u = p.u - nz * off;
    zn.r = o.r / mx; zn.g = o.g / mx; zn.b = o.b / mx;
    zn.intensity = Math.min(4, p.brightness * (1.1 + 0.12 * Math.sqrt(area)) * Math.min(1.4, 0.5 + mx));
    zn.radius = Math.min(22, 6 + 1.6 * Math.sqrt(area));
    const d = this.lib.defs[i];
    zn.flicker = d.anims.includes('pulse') ? 'pulse' : 'steady';
    zn.flickerPhase = p.phase; zn.seed = (p.phase * 65536) | 0;
    zn.halfW = p.width / 2; zn.halfH = p.height / 2; zn.tx = nz; zn.tz = -nx;
  }
}

export { NZ_SIGN };
