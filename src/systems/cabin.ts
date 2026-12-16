import * as THREE from 'three';
import { R } from './reflections';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CABIN } from '../core/constants';
import { U } from '../core/uniforms';
import { carpetTexture, linenTexture, printTexture, silkTexture, woodTexture } from './textures';
import { vnoise } from '../core/terrain';
import type { CabinLighting, QualityTier, WorldState, WorldSystem } from '../types/world';
import { heritageMaterials, type HMats } from './heritage/materials';
import { BLIND, buildShell, GLASS_INSET, OPEN } from './heritage/shell';
import { buildProps, COAT_HOOK_Y, COAT_HOOKS_X } from './heritage/props';
import { HeritageLights } from './heritage/lights';
import { WindowSnowSim } from './heritage/windowSim';
import { windowGlassMaterial } from './heritage/glassMaterial';
import { LATE_LAYER } from './glassPass';
import { brushedRoughness, flameGeometry, flameMaterial, haloSprite, waxMaps } from './heritage/candle';
import { FIXTURES } from './heritage/fixtures';
import { BED_XC, HEADBOARD_TOP } from './heritage/layout';

/**
 * Private luxury sleeper compartment, built procedurally in carriage-local space.
 * Lighting model (the warm-vs-cold heart of the piece):
 *  - ONE practical light: a pillar candle on the table (≈1900 K point light with breathing / gutter / draught
 *    flicker and a teardrop additive flame). It can be blown out (smoke wisp + dying ember) and relit.
 *  - The candle has cheap analytic shadows: the table top and the teapot occlude it
 *    (ray vs. rectangle / sphere in the interior patch), so the floor under the table falls into darkness.
 *  - The exterior hemisphere light is suppressed indoors (x uInteriorAmbient) so the cabin is not washed blue.
 *  - Moonlight only enters through the window: each fragment ray-casts toward the moon and is masked by the
 *    window rectangle, so a cold patch of moonlight falls across the cabin.
 *  - The window acts as a cold area light (form-factor approximation) filling surfaces that face it.
 *  - A tiny warm bounce follows the candle (zero when it is out).
 */

const W = CABIN.window;
const GLASS_X = 1.42;
/** Table under the window (carriage-local). */
/** The two hues city light is allowed in the cabin: a cool cyan-blue and a warm amber-rose. */
const NEON_COOL = new THREE.Color(0.42, 0.66, 1.0), NEON_WARM = new THREE.Color(1.0, 0.66, 0.42);
const addS = (c: THREE.Color, o: THREE.Color, k: number) => { c.r += o.r * k; c.g += o.g * k; c.b += o.b * k; return c; };
/** Lamps out: fraction of the window light that still reaches the room (the eye is not allowed to adapt it away). */
const OFF_DARK = 0.22;
const TABLE = { x0: 0.82, x1: CABIN.xOuter - 0.02, z0: -0.42, z1: 0.42, y: 1.8 };
/** Window sill (its underside occludes the candle for the wall below it). */
/** Visible glass (inside the seal) in cabin-local z/y: centre, half sizes, corner radius; corners for the form factor. */
const WCZ = (W.zMin + W.zMax) / 2, WCY = (W.yMin + W.yMax) / 2;
const WHW = OPEN.hw - GLASS_INSET, WHH = OPEN.hh - GLASS_INSET, WR = OPEN.r - GLASS_INSET;
const WZ0 = WCZ - WHW, WZ1 = WCZ + WHW;
const CANDLE = { x: 1.1, z: -0.03, stick: 0.062, h: 0.088 };
const TEAPOT = { x: 0.97, z: -0.27, r: 0.072 };

type Bucket = Map<THREE.Material, THREE.BufferGeometry[]>;
type Add = (m: THREE.Material, g: THREE.BufferGeometry) => void;
type Mats = Record<'panel' | 'darkWood' | 'tableWood' | 'carpet' | 'ceiling' | 'cloth' | 'linen' | 'duvet' | 'velvetRed' | 'velvetTeal' | 'brass' | 'iron' | 'ceramic' | 'tea' | 'print', THREE.MeshStandardMaterial>;
type V3 = THREE.Vector3;
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}
/** Box from min/max corners. */
function aabb(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  return box(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}
function cyl(r0: number, r1: number, h: number, seg = 12) {
  return new THREE.CylinderGeometry(r0, r1, h, seg);
}
/** Normalise attribute sets so geometries from different generators can merge. */
function clean(g: THREE.BufferGeometry, uvScale = 1) {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(k)) n.deleteAttribute(k);
  if (!n.getAttribute('uv')) n.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n.getAttribute('position').count * 2), 2));
  if (uvScale !== 1) {
    const uv = n.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * uvScale, uv.getY(i) * uvScale);
  }
  return n;
}
/** Rounded box from min/max corners (upholstery, mattress). */
function rbox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, seg = 3) {
  const g = new RoundedBoxGeometry(x1 - x0, y1 - y0, z1 - z0, seg, Math.min(r, (Math.min(x1 - x0, y1 - y0, z1 - z0)) / 2 - 1e-3));
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return g;
}
/** Box with UVs in metres (so wood grain / carpet scale is consistent across pieces). */
function worldUvBox(g: THREE.BufferGeometry, scale = 1) {
  g.computeBoundingBox();
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (ay > 0.5) uv.setXY(i, x * scale, z * scale);
    else if (ax > 0.5) uv.setXY(i, z * scale, y * scale);
    else uv.setXY(i, x * scale, y * scale);
  }
  return g;
}
/** Parametric surface on a (nu x nv) grid, smooth normals; winding chosen so the normal at the centre faces `hint`. */
function surf(nu: number, nv: number, f: (u: number, v: number) => V3, hint: (p: V3) => V3, uvScale: [number, number] = [1, 1]) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const p = f(i / nu, j / nv);
    pos.push(p.x, p.y, p.z);
    uv.push((i / nu) * uvScale[0], (j / nv) * uvScale[1]);
  }
  const row = nu + 1;
  const P = (k: number) => v3(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
  const ci = Math.floor(nu / 2), cj = Math.floor(nv / 2);
  const a0 = cj * row + ci;
  const nrm = P(a0 + 1).sub(P(a0)).cross(P(a0 + row + 1).sub(P(a0)));
  const flip = nrm.dot(hint(P(a0))) < 0;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
    if (flip) idx.push(a, d, b, a, c, d);
    else idx.push(a, b, d, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** Samples from a to b with roughly `step` spacing (inclusive). */
function range(a: number, b: number, step: number) {
  const n = Math.max(1, Math.round((b - a) / step));
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
}
/**
 * Thick fabric sheet: two layers + a rounded rim, from a function giving the point on each side
 * (side = +1 top, -1 bottom, 0 midplane). Orientation is derived from (side - mid), so it is always outward.
 */
function thickSheet(xs: number[], ts: number[], at: (x: number, t: number, side: number) => V3, uvScale = 1) {
  const nx = xs.length, nt = ts.length;
  const pos: number[] = [], uvs: number[] = [], idx: number[] = [];
  const mid: V3[] = [];
  for (let j = 0; j < nt; j++) for (let i = 0; i < nx; i++) mid.push(at(xs[i], ts[j], 0));
  const M = (i: number, j: number) => mid[j * nx + i];
  const V = (p: V3, u: number, v: number) => {
    pos.push(p.x, p.y, p.z);
    uvs.push(u * uvScale, v * uvScale);
    return pos.length / 3 - 1;
  };
  const P = (k: number) => v3(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
  const tri = (a: number, b: number, c: number, out: V3) => {
    const n = P(b).sub(P(a)).cross(P(c).sub(P(a)));
    if (n.dot(out) >= 0) idx.push(a, b, c);
    else idx.push(a, c, b);
  };
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    const pts: V3[] = [];
    for (let j = 0; j < nt; j++) for (let i = 0; i < nx; i++) {
      const p = at(xs[i], ts[j], side);
      pts.push(p);
      V(p, xs[i], ts[j]);
    }
    for (let j = 0; j < nt - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = base + j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      const out = pts[j * nx + i].clone().sub(M(i, j)).add(pts[(j + 1) * nx + i + 1]).sub(M(i + 1, j + 1));
      tri(a, b, d, out);
      tri(a, d, c, out);
    }
  }
  // rim: boundary loop, three rows (top, bulged middle, bottom)
  const loop: [number, number][] = [];
  for (let i = 0; i < nx; i++) loop.push([i, 0]);
  for (let j = 1; j < nt; j++) loop.push([nx - 1, j]);
  for (let i = nx - 2; i >= 0; i--) loop.push([i, nt - 1]);
  for (let j = nt - 2; j > 0; j--) loop.push([0, j]);
  loop.push(loop[0]);
  let prev: number[] | null = null;
  let prevOut: V3 | null = null;
  for (let k = 0; k < loop.length; k++) {
    const [i, j] = loop[k];
    const ii = i === 0 ? 1 : i === nx - 1 ? nx - 2 : i, jj = j === 0 ? 1 : j === nt - 1 ? nt - 2 : j;
    const out = M(i, j).clone().sub(M(ii, jj)).normalize();
    const top = at(xs[i], ts[j], 1), bot = at(xs[i], ts[j], -1);
    const th = top.distanceTo(bot);
    const bulge = M(i, j).clone().addScaledVector(out, th * 0.45);
    const u = k / (loop.length - 1);
    const cur = [V(top, u * 4, 0), V(bulge, u * 4, 0.02), V(bot, u * 4, 0.04)];
    if (prev && prevOut) {
      const o = out.clone().add(prevOut);
      for (let r = 0; r < 2; r++) {
        tri(prev[r], cur[r], cur[r + 1], o);
        tri(prev[r], cur[r + 1], prev[r + 1], o);
      }
    }
    prev = cur;
    prevOut = out;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/**
 * Pillow: two domed faces meeting at a pinched seam, mid-edges pulled in so the corners point,
 * soft wrinkles radiating from the seam and an optional head dent. Lies flat in XZ, centred at the origin.
 */
function pillowGeo(w: number, d: number, h: number, dent: number, seed: number) {
  const sm = (s: number) => Math.sin(s * Math.PI / 2); // denser sampling towards the seam
  const make = (side: number) => surf(26, 18, (a, b) => {
    const u = sm(a * 2 - 1), v = sm(b * 2 - 1);
    const ex = (1 - u * u), ez = (1 - v * v);
    const x = u * (w / 2) * (1 - 0.085 * ez);
    const z = v * (d / 2) * (1 - 0.11 * ex);
    const ang = Math.atan2(v, u);
    const edge = 1 - ex * ez;
    const wr = 1 + 0.07 * Math.sin(ang * 13 + seed) * edge * edge + 0.05 * (vnoise(u * 2.5 + seed, v * 2.5, 91) - 0.5);
    let y = (h / 2) * Math.pow(Math.max(0, ex * ez), 0.38) * wr;
    if (side > 0) {
      y -= dent * Math.exp(-((u + 0.08) ** 2) / 0.18 - ((v - 0.05) ** 2) / 0.22) * Math.pow(ex * ez, 0.3);
      y += 0.006 * (vnoise(u * 4 + seed * 3, v * 4, 92) - 0.5);
    } else y *= -0.8;
    return v3(x, y, z);
  }, () => v3(0, side, 0), [w * 1.6, d * 1.6]);
  return mergeGeometries([clean(make(1)), clean(make(-1))]);
}
/** Lay a geometry at a pose: rotate X (lean), Y (yaw), then put its min corner at (x?, y, z) / centre x. */
function place(g: THREE.BufferGeometry, leanX: number, yaw: number, cx: number, minY: number, minZ: number) {
  g.rotateX(leanX);
  g.rotateY(yaw);
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  g.translate(cx - (bb.min.x + bb.max.x) / 2, minY - bb.min.y, minZ - bb.min.z);
  return g;
}

export class CabinSystem implements WorldSystem {
  readonly name = 'cabin';
  readonly root = new THREE.Group();
  /** The single practical light: the candle on the table. */
  readonly lights: THREE.PointLight[] = [];
  private uCabinInv = { value: new THREE.Matrix4() };
  private uWindowSky = { value: new THREE.Color() };
  private uInteriorAmbient = { value: 0.045 };
  /** Multipliers of the approximate light terms, fitted against a path-traced Cycles reference of this cabin (all
   *  four lighting modes × seated / bed cameras; verify/gt): [three ambient, window bounce floor, candle bounce, fill,
   *  fixture bounce, window direct form factor]. The fit zeroes the ambient and fill constants (the other terms carry
   *  that light), cuts the window bounce floor 10× (it lit the room far from the glass), and raises the direct
   *  window light 1.5×. QA can override (__NS.setTermK). */
  readonly uTermK = { value: [0, 0.10, 11.4, 0, 0.51, 1.5] };
  /** Exterior light through the aperture: radiance of the sky / the lit snow (or street) seen through the glass, a
   *  weak bounce floor, and the gain on the Tokyo neon beams (biome × open air). */
  private uWinSky = { value: new THREE.Color() };
  private uWinSnow = { value: new THREE.Color() };
  private uWinBounce = { value: new THREE.Color() };
  private uNeonOn = { value: 0 };
  private washSky = new THREE.Color(); private washSnow = new THREE.Color();
  /** Calmed neon set for the compartment (see calmNeon) and the blind / beam uniforms. */
  private uKeyPos = { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, -1e4, 0, 0.001)) };
  private uKeyCol = { value: Array.from({ length: 4 }, () => new THREE.Color(0, 0, 0)) };
  /**
   * Light ledger: every outside source that is (or was recently) lighting the compartment, keyed to its place on the
   * line. A source is kept until its weight has faded below visibility, so nothing is dropped mid-patch; the beam slots
   * are filled from the ledger by contribution each frame. `sel` = currently chosen (with hysteresis).
   */
  private ledger = new Map<string, { p: THREE.Vector4; c: THREE.Color; w: number; sel: boolean; live: boolean; slot: number }>();
  private get beamSlots() { return this.tier === 'low' ? 3 : 4; }
  private debugEl: HTMLElement | null = null; private debugT = 0;
  private uBlindY = { value: BLIND.top - BLIND.minDrop };
  private uBlindL = { value: new THREE.Color() };
  private uBeamGain = { value: 1 };
  private blindNow = 0;
  private blindMesh!: THREE.Mesh;
  private blindBar!: THREE.Mesh;
  private adaptK = 1;
  /** Overall gain of exterior light in the compartment (QA / tuning). */
  winGain = 1;
  private tmpC = new THREE.Color();
  private tmpD = new THREE.Color();
  private darkK = 1;
  private uWarmBounce = { value: new THREE.Color(0, 0, 0) };
  private uCandleL = { value: new THREE.Vector3() };
  private uLampW = { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] };
  private uLampI = { value: [0, 0, 0, 0] };
  private glass: THREE.Mesh;
  private uSpeed = { value: 19 };
  /** Outer-pane water / snow sim (CPU physics + float targets read by the glass). */
  private snowSim: WindowSnowSim;
  /** 1 while the late glass pass has a glass-free background (the HDR history copy) to refract. */
  readonly uBgOn = { value: 0 };
  private uReflTexel = { value: new THREE.Vector2(1 / 640, 1 / 400) };
  private reflScale: number;
  private reflMax: number;
  /** Planar reflection of the cabin in the window (Reflector-style virtual camera + oblique near plane). */
  readonly reflRT: THREE.WebGLRenderTarget;
  private texMat = new THREE.Matrix4();
  private uReflOn = { value: 1 };
  private uReflGain = { value: 1 };
  private uEnclosure = { value: 0 };
  private vCam = new THREE.PerspectiveCamera();
  static readonly LAYER = 1;
  private envRT: THREE.WebGLRenderTarget;
  /** Candle intensity (cd) before flicker. */
  readonly lampBase = [0.9];
  /** Warm bounce (stand-in for GI) at full candle. */
  private bounce = new THREE.Color(1.0, 0.58, 0.3).multiplyScalar(0.02);
  private lighting: CabinLighting = 'dim';
  private H!: HMats;
  private heritage!: HeritageLights;
  private active = true;
  /** 0..1 how lit the candle is (eases up when lit, snaps down when blown out). */
  private lit = 1;
  /** Seconds since the candle was blown out (-1 = lit / no smoke). */
  private outAge = -1;
  private started = false;
  private flame!: THREE.Mesh;
  private flameBase = new THREE.Vector3();
  private wax!: THREE.MeshStandardMaterial;
  private smoke!: THREE.Mesh;
  private ember!: THREE.Mesh;
  private uSmokeAge = { value: 0 };
  private envMats: [THREE.MeshStandardMaterial, number][] = [];
  /** Fabric tessellation step multiplier (coarser on the low tier). */
  private coarse = 1;

  /** Teardrop flame (candle.ts): Fresnel-feathered blue cup / white core / amber edges, sways from the wick. */
  private flameGeo = flameGeometry();
  private flameMat = flameMaterial(U.uTime);
  private halo!: THREE.Sprite;
  private kS = 1;
  private lightBase = new THREE.Vector3();

  private tier: QualityTier;
  constructor(parent: THREE.Object3D, renderer: THREE.WebGLRenderer, tier: QualityTier) {
    this.root.name = 'cabin';
    parent.add(this.root);
    // the mirror follows the viewport (setSize): stair-stepped lampshades came from a fixed 640×400 buffer
    this.tier = tier;
    this.reflScale = tier === 'high' ? 0.7 : tier === 'medium' ? 0.55 : 0.4;
    this.reflMax = tier === 'high' ? 1920 : tier === 'medium' ? 1280 : 720;
    this.reflRT = new THREE.WebGLRenderTarget(640, 400, { type: THREE.HalfFloatType, depthBuffer: true, samples: tier === 'low' ? 0 : 4 });
    this.snowSim = new WindowSnowSim(tier);
    this.reflRT.texture.colorSpace = THREE.LinearSRGBColorSpace;
    this.vCam.layers.set(CabinSystem.LAYER);
    this.envRT = this.buildEnv(renderer);
    const env = this.envRT.texture;

    const wood = woodTexture(tier === 'low' ? 256 : 512, 4, 3);
    wood.map.repeat.set(1.1, 0.9);
    wood.rough.repeat.copy(wood.map.repeat);
    const carpet = carpetTexture();
    const linen = linenTexture();
    const silk = silkTexture();
    const print = printTexture();
    const low = tier === 'low';
    this.coarse = low ? 1.8 : tier === 'medium' ? 1.3 : 1;

    const brushed = brushedRoughness();   // satin brushed brass (roughness ≈ 0.42–0.56), not mirror chrome
    const mats = {
      panel: new THREE.MeshPhysicalMaterial({ map: wood.map, roughnessMap: wood.rough, normalMap: wood.normal, normalScale: new THREE.Vector2(0.45, 0.45), roughness: 1.7, specularIntensity: 0.65, envMap: env, envMapIntensity: 0.3 }),
      darkWood: new THREE.MeshPhysicalMaterial({ map: wood.map, normalMap: wood.normal, normalScale: new THREE.Vector2(0.3, 0.3), color: '#9a6c50', roughness: 0.76, specularIntensity: 0.65, envMap: env, envMapIntensity: 0.25 }),
      // natural oiled table top: no clearcoat, roughness 0.58–0.88 following the grain (roughnessMap × 1.7)
      tableWood: new THREE.MeshStandardMaterial({ map: wood.map, roughnessMap: wood.rough, roughness: 1.7, normalMap: wood.normal, normalScale: new THREE.Vector2(0.25, 0.25), color: '#a07254', envMap: env, envMapIntensity: 0.2 }),
      carpet: new THREE.MeshStandardMaterial({ map: carpet, roughness: 1 }),
      ceiling: new THREE.MeshStandardMaterial({ color: '#a8977c', roughness: 0.8 }),
      cloth: new THREE.MeshPhysicalMaterial({ map: silk, normalMap: low ? null : linen.normal, normalScale: new THREE.Vector2(0.12, 0.12), roughness: 0.78, sheen: 0.5, sheenColor: new THREE.Color('#d8b88a'), sheenRoughness: 0.45 }),
      linen: new THREE.MeshPhysicalMaterial({ map: linen.map, normalMap: low ? null : linen.normal, normalScale: new THREE.Vector2(0.3, 0.3), color: '#f1ebe0', roughness: 0.92, sheen: 0.6, sheenColor: new THREE.Color('#fff4e0'), sheenRoughness: 0.6 }),
      duvet: new THREE.MeshPhysicalMaterial({ map: linen.map, normalMap: low ? null : linen.normal, normalScale: new THREE.Vector2(0.22, 0.22), color: '#e6dfd0', roughness: 0.95, sheen: 0.8, sheenColor: new THREE.Color('#efe2c8'), sheenRoughness: 0.5 }),
      velvetRed: new THREE.MeshPhysicalMaterial({ color: '#5a1414', normalMap: low ? null : linen.normal, normalScale: new THREE.Vector2(0.2, 0.2), roughness: 0.9, sheen: 1, sheenColor: new THREE.Color('#c0504a'), sheenRoughness: 0.35 }),
      velvetTeal: new THREE.MeshPhysicalMaterial({ color: '#173936', normalMap: low ? null : linen.normal, normalScale: new THREE.Vector2(0.2, 0.2), roughness: 0.9, sheen: 1, sheenColor: new THREE.Color('#4f8f84'), sheenRoughness: 0.35 }),
      brass: new THREE.MeshStandardMaterial({ color: '#b8925a', metalness: 1, roughness: 1, roughnessMap: brushed, envMap: env, envMapIntensity: 0.5 }),
      iron: new THREE.MeshStandardMaterial({ color: '#1c1a19', metalness: 0.6, roughness: 0.5, envMap: env, envMapIntensity: 0.8 }),
      ceramic: new THREE.MeshPhysicalMaterial({ color: '#b7c7b2', roughness: 0.18, clearcoat: 1, envMap: env, envMapIntensity: 0.9 }),
      tea: new THREE.MeshStandardMaterial({ color: '#5c3410', roughness: 0.05, envMap: env, envMapIntensity: 1 }),
      print: new THREE.MeshStandardMaterial({ map: print, roughness: 0.85 }),
    };
    for (const m of Object.values(mats)) {
      this.patchInterior(m);
      if (m.envMap) this.envMats.push([m, m.envMapIntensity]);
    }

    const B: Bucket = new Map();
    const add = (m: THREE.Material, g: THREE.BufferGeometry) => {
      if (!B.has(m)) B.set(m, []);
      B.get(m)!.push(g);
    };
    const wood_ = (g: THREE.BufferGeometry, s = 1) => add(mats.darkWood, worldUvBox(g, s));

    const { xCorridor: X0, zMin: Z0, zMax: Z1, floorY: Y0, ceilingY: Y1 } = CABIN;
    // ---- heritage architecture + props (walnut, burl, marquetry, vault, window surround, vanity, rack, fixtures)
    const H = heritageMaterials(tier, env, wood.map, wood.normal);
    for (const hm of Object.values(H)) {
      this.patchInterior(hm);
      if (hm.envMap) this.envMats.push([hm, hm.envMapIntensity]);
    }
    this.H = H;
    this.heritage = new HeritageLights(H, low);
    buildShell(H, add);
    buildProps(H, add, TABLE, { x: 0.975, y: TABLE.y + 0.05, z: 0.235 });
    void Y1; void wood_;

    this.buildBed(mats, add, X0, Z0);
    this.buildTable(mats, add);
    this.buildChair(mats, add, Y0);
    this.buildDetails(mats, add, X0, Y0, Z0, Z1);
    this.buildCandle(mats, add);

    // merge per material
    for (const [m, list] of B) {
      const merged = mergeGeometries(list.map((g) => clean(g)));
      const mesh = new THREE.Mesh(merged, m);
      mesh.name = `cabin-${(m as THREE.Material).name || m.type}`;
      this.root.add(mesh);
    }

    this.buildBlind();

    // ---- window glass (heritage/glassMaterial.ts): clear refracting water, flakes, haze, frost, cabin reflection.
    // Drawn on the late layer (glassPass.ts) over a glass-free copy of the frame.
    const glassGeo = new THREE.PlaneGeometry(W.zMax - W.zMin, W.yMax - W.yMin, 1, 1);
    glassGeo.rotateY(-Math.PI / 2);
    glassGeo.translate(GLASS_X, (W.yMin + W.yMax) / 2, 0);
    this.glass = new THREE.Mesh(glassGeo, windowGlassMaterial({
      uLampW: this.uLampW, uLampI: this.uLampI, tRefl: this.reflRT.texture, uTexMat: { value: this.texMat },
      uReflOn: this.uReflOn, uReflGain: this.uReflGain, uReflTexel: this.uReflTexel, uEnclosure: this.uEnclosure,
      uWindowSky: this.uWindowSky, tDrops: this.snowSim.gpu.drops.texture, tTrail: this.snowSim.gpu.trail.texture,
      uBg: R.uSsrHistory, uBgOn: this.uBgOn, size: new THREE.Vector2(W.zMax - W.zMin, W.yMax - W.yMin),
    }));
    this.glass.name = 'cabin-glass';
    // drawn after every opaque & the exterior snow (renderOrder ≤ 3), before flame/smoke; never writes depth
    this.glass.renderOrder = 5;
    this.root.add(this.glass);
    this.root.traverse((o) => { if (o !== this.glass) o.layers.enable(CabinSystem.LAYER); });
    // the glass and every see-through piece in front of it move to the late layer (still mirrored in the window)
    this.glass.layers.set(LATE_LAYER);
    this.root.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (o === this.glass || !mat || Array.isArray(mat) || !mat.transparent) return;
      o.layers.set(LATE_LAYER); o.layers.enable(CabinSystem.LAYER);
      o.renderOrder = Math.max(o.renderOrder, 6);
    });
    this.applyLighting();
  }

  // ---------------------------------------------------------------- bed
  private buildBed(m: Mats, add: Add, X0: number, Z0: number) {
    const Y0 = CABIN.floorY;
    const bx0 = X0, bx1 = 0.4, bz0 = Z0, bz1 = 0.32, TOP = 1.8;
    add(m.darkWood, worldUvBox(aabb(bx0, Y0, bz0, bx1, 1.58, bz1)));
    add(m.brass, aabb(bx1 + 0.001, 1.36, -1.4, bx1 + 0.006, 1.38, -0.2));
    // mattress + fitted sheet
    add(m.linen, rbox(bx0 + 0.02, 1.58, bz0 + 0.05, bx1 - 0.02, TOP, bz1 - 0.02, 0.06));
    // headboard: walnut surround + ochre linen panel with notched top corners (front face at Z0 + 0.1, where the
    // recessed reading lights sit), both symmetric about the bed centreline
    const hb = (hw: number, y0: number, y1: number, notch: number) => {
      const sh = new THREE.Shape();
      sh.moveTo(BED_XC - hw, y0); sh.lineTo(BED_XC + hw, y0); sh.lineTo(BED_XC + hw, y1 - notch);
      sh.absarc(BED_XC + hw, y1, notch, -Math.PI / 2, -Math.PI, true);
      sh.lineTo(BED_XC - hw + notch, y1);
      sh.absarc(BED_XC - hw, y1, notch, 0, -Math.PI / 2, true);
      sh.closePath();
      return sh;
    };
    const bhw = (bx1 - bx0) / 2;
    add(this.H.walnut, worldUvBox(new THREE.ExtrudeGeometry(hb(bhw, 1.58, HEADBOARD_TOP, 0.12), { depth: 0.05, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 10 }).translate(0, 0, Z0 - 0.006)));
    add(this.H.headboard, clean(new THREE.ExtrudeGeometry(hb(bhw - 0.06, 1.7, HEADBOARD_TOP - 0.06, 0.09), { depth: 0.032, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 3, curveSegments: 10 }).translate(0, 0, Z0 + 0.056), 1.4));
    // pillows: two linen pillows leaning on the headboard (one overlapping), a velvet cushion in front
    add(m.linen, place(pillowGeo(0.58, 0.4, 0.17, 0.035, 1.3), 0.45, 0.04, -0.33, TOP - 0.014, Z0 + 0.14));
    add(m.linen, place(pillowGeo(0.56, 0.39, 0.16, 0.015, 4.1), 0.38, -0.08, 0.12, TOP - 0.006, Z0 + 0.175));
    add(this.H.sage, place(pillowGeo(0.4, 0.22, 0.12, 0.0, 7.7), 1.0, 0.0, BED_XC, TOP - 0.004, Z0 + 0.42));

    // duvet: thick quilt draped over the mattress (rounded edge, hanging folds), turned down at the head
    const cx = 0.32, cz = 0.24, r = 0.06, arc = (Math.PI / 2) * r, hang = 0.25;
    const S = (xu: number, zu: number) => {
      const ex = Math.max(0, xu - cx), ez = Math.max(0, zu - cz);
      const e = Math.hypot(ex, ez);
      const dx = e > 1e-6 ? ex / e : 0, dz = e > 1e-6 ? ez / e : 0;
      const a = Math.min(e, arc) / r, d0 = Math.max(0, e - arc), drop = Math.min(d0, hang + 0.03);
      const sa = Math.sin(a), ca = Math.cos(a);
      const flare = drop * 0.07 + (d0 - drop) * 0.6;
      const p = v3(Math.min(xu, cx) + dx * (r * sa + flare), TOP - r + r * ca - drop, Math.min(zu, cz) + dz * (r * sa + flare));
      return { p, n: v3(dx * sa, ca, dz * sa), e, drop, dx, dz };
    };
    const creases = [[-0.25, -0.72, 0.9, 0.45, 0.34], [0.08, -0.38, 0.6, -0.8, 0.28], [-0.38, -0.12, 1, 0.12, 0.4], [0.18, -0.92, 0.3, 1, 0.24], [-0.08, 0.1, 0.85, -0.5, 0.3]];
    const puff = (x: number, z: number) => {
      let h = 0.026 * (vnoise(x * 1.9 + 5, z * 1.9, 41) - 0.5) + 0.009 * (vnoise(x * 4.3, z * 4.3 + 2, 42) - 0.5);
      for (const [px, pz, ddx, ddz, L] of creases) {
        const l = Math.hypot(ddx, ddz), ux = ddx / l, uz = ddz / l;
        const rx = x - px, rz = z - pz;
        const along = rx * ux + rz * uz, across = -rx * uz + rz * ux;
        h += 0.009 * Math.exp(-(across * across) / 0.0012 - (along * along) / (L * L * 0.25));
      }
      return h;
    };
    const ripple = (xu: number, zu: number, drop: number, dx: number, dz: number) => {
      const tang = dx * zu + dz * xu;
      return sstep(0, 0.2, drop) * (0.014 * Math.sin(tang * 30 + 3 * vnoise(tang * 2.5, 1.5, 43)) + 0.005 * Math.sin(tang * 67 + 1.3));
    };
    const th0 = 0.046, rf = th0 / 2 + 0.006, zT = -1.2, flapL = 0.24;
    const xStart = bx0 + 0.012, xEnd = cx + arc + hang;
    const tStart = -(Math.PI * rf + flapL), tEnd = cz + arc + hang - zT;
    const join = (...rs: number[][]) => rs.reduce((acc, r2) => acc.concat(acc.length ? r2.slice(1) : r2), [] as number[]);
    const C = this.coarse;
    const xs = join(range(xStart, cx - 0.05, 0.03 * C), range(cx - 0.05, cx + arc + 0.02, 0.01 * C), range(cx + arc + 0.02, xEnd, 0.022 * C));
    const ts = join(range(tStart, -Math.PI * rf, 0.03 * C), range(-Math.PI * rf, 0, 0.0065 * C), range(0, cz - 0.05 - zT, 0.03 * C),
      range(cz - 0.05 - zT, cz + arc + 0.02 - zT, 0.01 * C), range(cz + arc + 0.02 - zT, tEnd, 0.022 * C));
    const fold = (t: number) => {
      if (t >= 0) return { z: zT + t, h: 0, nz: 0, nh: 1 };
      const s = -t;
      if (s <= Math.PI * rf) { const f = s / rf; return { z: zT - rf * Math.sin(f), h: rf * (1 - Math.cos(f)), nz: Math.sin(f), nh: Math.cos(f) }; }
      return { z: zT + (s - Math.PI * rf), h: 2 * rf, nz: 0, nh: -1 };
    };
    const thick = (x: number, t: number) => th0 * (0.5 + 0.5 * sstep(0, 0.09, Math.min(xEnd - x, tEnd - t, t - tStart)));
    const midH = (x: number, z: number, th: number) => {
      const b = S(x, z);
      const wTop = 1 - sstep(0, arc, b.e);
      return 0.004 + th / 2 + puff(x, z) * (0.35 + 0.65 * wTop) + ripple(x, z, b.drop, b.dx, b.dz);
    };
    add(m.duvet, thickSheet(xs, ts, (x, t, side) => {
      const f = fold(t);
      const th = thick(x, t);
      const zu = f.z + f.nz * side * th / 2;
      const b = S(x, zu);
      const h = f.h + midH(x, f.z, th) + f.nh * side * th / 2;
      return b.p.addScaledVector(b.n, h);
    }, 1.2));
    // velvet throw across the foot, riding on the duvet's folds and hanging over the side
    {
      const tth = 0.012;
      const txs = join(range(xStart, cx - 0.05, 0.03 * C), range(cx - 0.05, cx + arc + 0.02, 0.01 * C), range(cx + arc + 0.02, cx + arc + 0.15, 0.022 * C));
      const tzs = range(-0.16, 0.17, 0.02 * C);
      add(this.H.tartan, thickSheet(txs, tzs, (x, z, side) => {
        const b = S(x, z);
        const th = thick(x, z - zT);
        const h = midH(x, z, th) + th / 2 + 0.004 + tth / 2 + side * tth / 2;
        return b.p.addScaledVector(b.n, h);
      }, 2));
    }
  }

  // ---------------------------------------------------------------- table with tetsubin, yunomi, books
  private buildTable(m: Mats, add: Add) {
    const Y0 = CABIN.floorY;
    const { x0: tx0, x1: tx1, z0: tz0, z1: tz1, y: tY } = TABLE;
    add(m.tableWood, worldUvBox(aabb(tx0, tY - 0.035, tz0, tx1, tY, tz1)));
    add(m.tableWood, worldUvBox(aabb(tx0 + 0.04, tY - 0.075, tz0 + 0.04, tx1 - 0.06, tY - 0.035, tz1 - 0.04)));
    add(m.tableWood, clean(cyl(0.032, 0.045, tY - 0.075 - Y0, 16).translate(tx0 + 0.22, (tY - 0.075 + Y0) / 2, 0)));
    add(m.tableWood, rbox(tx0 + 0.02, Y0, -0.25, tx0 + 0.42, Y0 + 0.035, 0.25, 0.012));
    add(m.brass, aabb(tx0 - 0.004, tY - 0.03, tz0, tx0, tY - 0.005, tz1));
    add(m.brass, aabb(tx0, tY - 0.03, tz1, tx1, tY - 0.005, tz1 + 0.004));
    add(m.brass, aabb(tx0, tY - 0.03, tz0 - 0.004, tx1, tY - 0.005, tz0));
    // tetsubin on a small wooden trivet, spout turned across the view
    const prof = [[0, 0], [0.05, 0], [0.072, 0.012], [0.083, 0.04], [0.08, 0.072], [0.062, 0.094], [0.036, 0.101], [0.036, 0.11], [0.03, 0.118], [0.012, 0.126], [0.009, 0.14], [0, 0.142]]
      .map(([r, y]) => new THREE.Vector2(r, y));
    const pot = new THREE.LatheGeometry(prof, 28);
    const spout = cyl(0.008, 0.015, 0.09, 10).rotateZ(-0.95).translate(0.1, 0.07, 0);
    const bail = new THREE.TorusGeometry(0.068, 0.0055, 6, 24, Math.PI).translate(0, 0.1, 0);
    const potG = mergeGeometries([clean(pot), clean(spout), clean(bail)]);
    potG.rotateY(2.6).translate(TEAPOT.x, tY + 0.012, TEAPOT.z);
    add(m.iron, potG);
    add(m.tableWood, rbox(TEAPOT.x - 0.075, tY, TEAPOT.z - 0.075, TEAPOT.x + 0.075, tY + 0.012, TEAPOT.z + 0.075, 0.005, 2));
    // yunomi on a lacquered chataku saucer
    const cupX = 1.2, cupZ = 0.2;
    add(m.tableWood, clean(new THREE.LatheGeometry([[0, 0], [0.05, 0], [0.054, 0.006], [0.05, 0.01], [0.036, 0.009], [0, 0.009]].map(([r, y]) => new THREE.Vector2(r, y)), 24).translate(cupX, tY, cupZ)));
    const cupP = [[0, 0.004], [0.026, 0.0], [0.03, 0.004], [0.035, 0.072], [0.032, 0.074], [0.029, 0.07], [0.0, 0.01]].map(([r, y]) => new THREE.Vector2(r, y));
    add(m.ceramic, clean(new THREE.LatheGeometry(cupP, 24).translate(cupX, tY + 0.009, cupZ)));
    add(m.tea, clean(new THREE.CircleGeometry(0.03, 20).rotateX(-Math.PI / 2).translate(cupX, tY + 0.009 + 0.056, cupZ)));
    // two cloth-bound books, the upper one slightly askew
    const book = (w: number, d: number, t: number, cover: THREE.Material, x: number, y: number, z: number, yaw: number) => {
      const pose = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
      add(m.linen, aabb(-w / 2 + 0.006, 0.003, -d / 2 + 0.004, w / 2 - 0.004, t - 0.003, d / 2 - 0.004).applyMatrix4(pose));
      add(cover, aabb(-w / 2, 0, -d / 2, w / 2, 0.003, d / 2).applyMatrix4(pose));
      add(cover, aabb(-w / 2, t - 0.003, -d / 2, w / 2, t, d / 2).applyMatrix4(pose));
      add(cover, clean(cyl(t / 2, t / 2, d, 10, ).rotateX(Math.PI / 2).scale(0.45, 1, 1).translate(-w / 2 + 0.003, t / 2, 0).applyMatrix4(pose)));
    };
    book(0.15, 0.21, 0.03, m.velvetRed, 0.97, tY, 0.24, 0.32);
    book(0.13, 0.185, 0.02, m.velvetTeal, 0.975, tY + 0.03, 0.235, 0.12);
    // silk bookmark ribbon tail peeking out
    add(m.velvetRed, aabb(-0.004, 0, 0, 0.004, 0.0015, 0.035).applyMatrix4(new THREE.Matrix4().makeRotationY(0.12).setPosition(0.975, tY + 0.02, 0.235 + 0.09)));
  }

  // ---------------------------------------------------------------- armchair (the window seat view sits here)
  private buildChair(m: Mats, add: Add, Y0: number) {
    const cx0 = 0.16, cx1 = 0.86, cz0 = 1.0, cz1 = 1.7;
    // tapered legs with brass ferrules
    for (const [x, z] of [[cx0 + 0.07, cz0 + 0.07], [cx1 - 0.07, cz0 + 0.07], [cx0 + 0.07, cz1 - 0.07], [cx1 - 0.07, cz1 - 0.07]]) {
      const h = 1.3 - Y0;
      add(m.darkWood, clean(cyl(0.022, 0.013, h, 10).translate(x, Y0 + h / 2, z)));
      add(m.brass, clean(cyl(0.0145, 0.0145, 0.025, 10).translate(x, Y0 + 0.0125, z)));
    }
    add(m.darkWood, rbox(cx0 + 0.03, 1.28, cz0 + 0.03, cx1 - 0.03, 1.39, cz1 - 0.03, 0.015));
    // seat cushion with piping
    add(this.H.tartan, rbox(cx0 + 0.12, 1.38, cz0 + 0.01, cx1 - 0.12, 1.58, cz1 - 0.15, 0.05));
    add(this.H.leather, clean(cyl(0.006, 0.006, cx1 - cx0 - 0.3, 8).rotateZ(Math.PI / 2).translate((cx0 + cx1) / 2, 1.565, cz0 + 0.022)));
    // back, tilted
    const back = rbox(cx0 + 0.06, 0, -0.09, cx1 - 0.06, 0.92, 0.09, 0.07, 4);
    back.rotateX(0.12).translate(0, 1.38, cz1 - 0.12);
    add(this.H.tartan, back);
    add(this.H.tartan, clean(cyl(0.075, 0.075, cx1 - cx0 - 0.1, 24).rotateZ(Math.PI / 2).translate((cx0 + cx1) / 2, 1.38 + 0.92 * Math.cos(0.12), cz1 - 0.12 + 0.92 * Math.sin(0.12))));
    add(this.H.leather, clean(new THREE.TorusGeometry(0.075, 0.006, 6, 24).rotateY(Math.PI / 2).translate(cx0 + 0.05, 1.38 + 0.92 * Math.cos(0.12), cz1 - 0.12 + 0.92 * Math.sin(0.12))));
    add(this.H.leather, clean(new THREE.TorusGeometry(0.075, 0.006, 6, 24).rotateY(Math.PI / 2).translate(cx1 - 0.05, 1.38 + 0.92 * Math.cos(0.12), cz1 - 0.12 + 0.92 * Math.sin(0.12))));
    // scroll arms with piped fronts
    for (const x of [cx0, cx1 - 0.13]) {
      add(this.H.tartan, rbox(x + 0.01, 1.38, cz0 + 0.03, x + 0.12, 1.8, cz1 - 0.08, 0.04));
      add(this.H.tartan, clean(cyl(0.065, 0.065, cz1 - cz0 - 0.1, 20).rotateX(Math.PI / 2).translate(x + 0.065, 1.8, (cz0 + cz1) / 2 - 0.035)));
      add(this.H.leather, clean(new THREE.TorusGeometry(0.065, 0.006, 6, 24).translate(x + 0.065, 1.8, cz0 + 0.03)));
    }
  }

  // ---------------------------------------------------------------- print, robe, slippers
  private buildDetails(m: Mats, add: Add, X0: number, Y0: number, Z0: number, Z1: number) {
    void X0; void Z0;
    // cotton yukata robe hanging from a brass hook on the wardrobe, teal obi
    {
      // hung by its collar loop from the outer brass coat hook (props.ts)
      const xc = COAT_HOOKS_X[1], top = COAT_HOOK_Y - 0.005, L = 1.0, zw = Z1 - 0.03;
      const cinch = (v: number) => 1 - 0.14 * Math.exp(-(((v - 0.5) / 0.05) ** 2));
      // hung by the collar loop: the shoulders droop from the hook, then the body falls straight to a slightly flared hem
      const A = (v: number) => (0.03 + 0.18 * Math.min(1, v / 0.3) * (1 - 0.25 * Math.max(0, 1 - v / 0.3)) + 0.05 * Math.max(0, v - 0.3)) * cinch(v);
      const Bd = (v: number) => (0.008 + 0.04 * sstep(0.1, 0.4, v) - 0.016 * sstep(0.85, 1, v)) * cinch(v);
      const robe = (v0: number, v1: number, grow: number) => surf(40, 30, (u, vv) => {
        const v = v0 + (v1 - v0) * vv;
        const th = u * Math.PI * 2;
        const obi = Math.exp(-(((v - 0.5) / 0.07) ** 2));
        const fa = (0.09 + 0.07 * sstep(0.55, 1, v)) * (Math.abs(Math.sin(th * 3.5 + 0.9 * Math.sin(th * 2 + 1) + v * 1.8 + Math.sin(v * 6) * 0.4)) * 2 - 1) * sstep(0.0, 0.2, v) * (1 - obi * (grow > 0 ? 0.9 : 1));
        const a = A(v) + grow, bd = Bd(v) + grow;
        const s = Math.sin(th);
        const hem = sstep(0.9, 1, v) * 0.02 * Math.sin(th * 2 + 0.7);
        return v3(xc + a * Math.cos(th) * (1 + fa), top - v * L + hem, zw - 0.004 - bd - bd * s - 0.3 * (fa + 0.09) * Math.max(0, s));
      }, (p) => v3(p.x - xc, 0, 0), [1.5, 1.5]);
      add(m.linen, robe(0, 1, 0));
      add(m.velvetTeal, robe(0.45, 0.55, 0.005));
      for (const sgn of [-1, 1]) {
        add(m.linen, surf(18, 14, (u, v) => {
          const th = u * Math.PI * 2;
          const a = 0.075 * (1 - 0.15 * v), bd = (0.035 * (1 - Math.pow(v, 5)) + 0.004) * sstep(-0.25, 0.2, v);
          const fa = 0.07 * Math.sin(th * 4 + v * 3 + sgn) * v;
          return v3(xc + sgn * (0.16 + 0.08 * v) + a * Math.cos(th) * (1 + fa), top - 0.24 - v * 0.42, zw - 0.008 - bd - bd * Math.sin(th));
        }, (p) => v3(p.x - (xc + sgn * 0.2), 0, 0)));
      }
    }
    // velvet slippers set out beside the bed
    for (const [x, z, yaw] of [[0.6, -0.72, 0.08], [0.62, -0.56, -0.1]] as const) {
      const pose = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, Y0, z);
      add(m.darkWood, rbox(-0.13, 0, -0.048, 0.13, 0.018, 0.048, 0.008, 2).applyMatrix4(pose));
      add(m.velvetRed, clean(new THREE.SphereGeometry(1, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.11, 0.05, 0.05).translate(0.04, 0.016, 0).applyMatrix4(pose)));
      add(m.velvetRed, rbox(-0.13, 0.016, -0.048, 0.02, 0.03, 0.048, 0.006, 2).applyMatrix4(pose));
    }
  }

  // ---------------------------------------------------------------- the candle (the only light)
  private buildCandle(m: Mats, add: Add) {
    const { x, z } = CANDLE;
    const y = TABLE.y;
    const stick = [[0, 0], [0.056, 0], [0.059, 0.003], [0.058, 0.007], [0.05, 0.01], [0.02, 0.013], [0.011, 0.02], [0.009, 0.03], [0.013, 0.036],
      [0.009, 0.042], [0.01, 0.048], [0.022, 0.052], [0.027, 0.058], [0.026, CANDLE.stick], [0.021, CANDLE.stick], [0.021, CANDLE.stick - 0.004], [0, CANDLE.stick - 0.004]];
    add(m.brass, clean(new THREE.LatheGeometry(stick.map(([r, h]) => new THREE.Vector2(r, h)), 32).translate(x, y, z)));
    add(m.brass, clean(new THREE.TorusGeometry(0.016, 0.0035, 6, 16).translate(x + 0.07, y + 0.011, z)));
    const base = y + CANDLE.stick - 0.004, H = CANDLE.h;
    const waxP = [[0, 0], [0.021, 0], [0.0215, H * 0.6], [0.021, H], [0.0198, H + 0.003], [0.017, H - 0.001], [0.006, H - 0.005], [0, H - 0.0055]];
    const parts: THREE.BufferGeometry[] = [clean(new THREE.LatheGeometry(waxP.map(([r, h]) => new THREE.Vector2(r, h)), 24))];
    for (const [a, len] of [[0.6, 0.026], [2.4, 0.04], [4.3, 0.018]]) {
      parts.push(clean(new THREE.SphereGeometry(1, 8, 6).scale(0.0042, len / 2, 0.0042).translate(Math.cos(a) * 0.0205, H - len / 2, Math.sin(a) * 0.0205)));
    }
    // translucent wax: height-based glow (brightest at the melted rim, fading down the shaft), matte sides, glossy pool
    const wm = waxMaps(3 / 7, 5 / 7);
    this.wax = new THREE.MeshStandardMaterial({ color: '#f1e6d2', roughness: 1, roughnessMap: wm.rough, emissive: new THREE.Color(1.0, 0.62, 0.3), emissiveMap: wm.emissive, emissiveIntensity: 0.5 });
    this.patchInterior(this.wax);
    const body = new THREE.Mesh(mergeGeometries(parts).translate(x, base, z), this.wax);
    body.name = 'cabin-candle';
    this.root.add(body);
    add(m.iron, clean(cyl(0.0011, 0.0013, 0.012, 6).rotateZ(0.15).translate(x, base + H - 0.0005, z)));

    const flameY = base + H + 0.003;
    this.flame = new THREE.Mesh(this.flameGeo, this.flameMat);
    this.flame.position.set(x, flameY, z);
    this.flame.renderOrder = 7;
    this.flame.name = 'cabin-flame';
    this.root.add(this.flame);
    this.flameBase.copy(this.flame.position);
    this.halo = haloSprite();
    this.halo.position.set(x, flameY + 0.016, z);
    this.halo.name = 'cabin-halo';
    this.root.add(this.halo);
    // warm amber (≈ #ff9e42), physical inverse-square decay; position breathes by a few millimetres in update()
    const L = new THREE.PointLight(new THREE.Color(0xff9e42), this.lampBase[0], 0, 2);
    L.position.set(x, flameY + 0.016, z);
    this.lightBase.copy(L.position);
    L.name = 'cabin-candle';
    this.root.add(L);
    this.lights.push(L);
    this.uCandleL.value.copy(L.position);

    // blown out: a thin wisp of smoke for a few seconds and a dying ember on the wick
    const smokeGeo = new THREE.PlaneGeometry(1, 1, 1, 40).translate(0, 0.5, 0);
    this.smoke = new THREE.Mesh(smokeGeo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uAge: this.uSmokeAge, uTime: U.uTime, uCol: { value: new THREE.Color(0.2, 0.21, 0.24) } },
      vertexShader: /* glsl */ `uniform float uTime; varying vec2 vUv;
        void main(){
          vUv = uv;
          float h = uv.y * 0.36;
          float rise = smoothstep(0.015, 0.3, h);
          vec3 c = vec3(sin(h * 21.0 - uTime * 2.3) * 0.010 * rise + sin(h * 8.0 - uTime * 1.1 + 1.7) * 0.024 * rise * rise,
                        h, cos(h * 17.0 - uTime * 1.9) * 0.008 * rise);
          vec4 mv = modelViewMatrix * vec4(c, 1.0);
          mv.x += position.x * (0.0025 + 0.034 * rise * rise);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `uniform float uAge; uniform vec3 uCol; varying vec2 vUv;
        void main(){
          float h = vUv.y * 0.36;
          float head = uAge * 0.13 + 0.015, tail = (uAge - 1.5) * 0.13;
          float m = (1.0 - smoothstep(head - 0.05, head, h)) * smoothstep(tail - 0.01, tail + 0.08, h);
          float x = abs(vUv.x - 0.5) * 2.0;
          float a = exp(-x * x * 4.0) * m * (1.0 - smoothstep(1.0, 4.2, uAge)) * (1.0 - vUv.y * 0.8) * 0.55;
          gl_FragColor = vec4(uCol, a);
        }`,
    }));
    this.smoke.position.set(x, base + H + 0.004, z);
    this.smoke.renderOrder = 8;
    this.smoke.frustumCulled = false;
    this.smoke.visible = false;
    this.smoke.name = 'cabin-smoke';
    this.root.add(this.smoke);
    this.ember = new THREE.Mesh(new THREE.SphereGeometry(0.0022, 8, 6), new THREE.MeshBasicMaterial({ color: 0x000000 }));
    this.ember.position.set(x + 0.0009, base + H + 0.0055, z);
    this.ember.visible = false;
    this.ember.name = 'cabin-ember';
    this.root.add(this.ember);
  }

  /** Small PMREM of a dark room: candle glow on the table, cold window, so brass and varnish pick up both. */
  private buildEnv(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
    const s = new THREE.Scene();
    const room = new THREE.Mesh(new THREE.BoxGeometry(4, 2.4, 4), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.022, 0.013, 0.008), side: THREE.BackSide }));
    s.add(room);
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.06), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 1.4, 0.4) }));
    glow.position.set(0.73, -0.38, 0);
    const pool = new THREE.Mesh(new THREE.CircleGeometry(0.5, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.12, 0.05) }));
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(0.73, -0.5, 0);
    const win = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.07, 0.1, 0.18), side: THREE.DoubleSide }));
    win.position.set(1.98, 0.2, 0);
    win.rotation.y = -Math.PI / 2;
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 3.6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.06, 0.04, 0.025), side: THREE.DoubleSide }));
    ceil.rotation.x = Math.PI / 2;
    ceil.position.y = 1.18;
    (ceil.material as THREE.MeshBasicMaterial).color.setRGB(0.13, 0.095, 0.06);   // the cream vault
    s.add(glow, pool, win, ceil);
    // (no point-like lamp glints in the env: they mirror as hard dots in every varnished panel; the fixtures'
    //  real highlights come from the analytic lights, the env only carries the soft cream vault)
    void FIXTURES;
    const pm = new THREE.PMREMGenerator(renderer);
    const rt = pm.fromScene(s, 0.02);
    pm.dispose();
    return rt;
  }

  /** Roller blind inside the reveal: a fabric plane hanging from the roller, plus its brass pull bar. */
  private buildBlind() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([-1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(8), 2));
    // front face toward the room (−x, matching the normals): seen from the room the cloth must not take the
    // window's light on its face (a back face would flip the normal toward the glass)
    g.setIndex([0, 1, 2, 1, 3, 2]);
    const mat = this.H.blind;
    mat.side = THREE.DoubleSide;
    mat.emissiveMap = mat.map;
    this.blindMesh = new THREE.Mesh(g, mat);
    this.blindMesh.name = 'cabin-blind';
    this.blindMesh.frustumCulled = false;
    const len = BLIND.z1 - BLIND.z0;
    this.blindBar = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, len - 0.02, 10).rotateX(Math.PI / 2), this.H.brass);
    this.blindBar.name = 'cabin-blind-bar';
    this.root.add(this.blindMesh, this.blindBar);
    this.setBlindDrop(BLIND.minDrop);
  }

  /** Jump the blind to its requested position (tests / restoring a saved state). */
  snapBlind() { this.blindNow = -1; this.snapPending = true; }
  private snapPending = false;

  private setBlindDrop(drop: number) {
    const g = this.blindMesh.geometry, p = g.getAttribute('position') as THREE.BufferAttribute, uv = g.getAttribute('uv') as THREE.BufferAttribute;
    const x = BLIND.x, y0 = BLIND.top - drop, y1 = BLIND.top, z0 = BLIND.z0, z1 = BLIND.z1;
    p.setXYZ(0, x, y0, z0); p.setXYZ(1, x, y0, z1); p.setXYZ(2, x, y1, z0); p.setXYZ(3, x, y1, z1);
    // fabric texture in metres, anchored at the roller so it unrolls rather than stretches
    const k = 5.5;
    uv.setXY(0, 0, 0); uv.setXY(1, (z1 - z0) * k, 0); uv.setXY(2, 0, drop * k); uv.setXY(3, (z1 - z0) * k, drop * k);
    p.needsUpdate = true; uv.needsUpdate = true;
    g.computeBoundingSphere();
    this.blindBar.position.set(x, y0 - 0.002, (z0 + z1) / 2);
    this.uBlindY.value = y0;
  }

  /**
   * Tokyo light for the compartment, calmed: of the nearest neon zones, the strongest few on our side are kept, each
   * recoloured toward one of two hues (cool cyan-blue / warm amber-rose, by its own hue) and partly desaturated, with
   * sign flicker dropped, and every one cross-fades in and out over ~1.2 s keyed to its place on the line. The result
   * is a slow, repeating ebb of cool and warm washes as the street passes, not a strobe of every colour.
   */
  private neonFade = new Map<string, { k: number; seen: boolean; p: THREE.Vector4; c: THREE.Color }>();
  private calmNeon(dt: number, d: number) {
    const pos = U.uNeonPos.value, col = U.uNeonCol.value;
    for (const v of this.neonFade.values()) v.seen = false;
    const hsl = { h: 0, s: 0, l: 0 };
    for (let i = 0; i < pos.length; i++) {
      const P = pos[i], C = col[i];
      if (P.y < -1e3 || P.x < 1 || C.r + C.g + C.b < 1e-3) continue;      // only our (window) side
      const key = `${Math.round(P.x)}|${Math.round(P.y)}|${Math.round(d - P.z)}`;
      let e = this.neonFade.get(key);
      if (!e) { e = { k: 0, seen: true, p: new THREE.Vector4(), c: new THREE.Color() }; this.neonFade.set(key, e); }
      e.seen = true;
      e.p.copy(P);
      // two-hue palette: keep the brightness, move the colour most of the way to cool or warm
      C.getHSL(hsl);
      const lum = C.r * 0.3 + C.g * 0.55 + C.b * 0.15;
      const cool = hsl.h > 0.42 && hsl.h < 0.8;
      // true sign colour, softened a little toward the cool / warm pair so the cabin never strobes rainbow
      e.c.copy(cool ? NEON_COOL : NEON_WARM).multiplyScalar(lum * 2.2).lerp(this.tmpC.copy(C), 0.7);
    }
    for (const [key, e] of this.neonFade) {
      e.k += ((e.seen ? 1 : 0) - e.k) * (1 - Math.exp(-dt / 0.6));
      if (!e.seen && e.k < 0.01) this.neonFade.delete(key);
    }
  }

  /**
   * Outside light for the compartment, without hard shapes popping in and out:
   *  - every faded-in sign tints the soft window light: signs below the window add to the light rising off the street
   *    (uWinSnow), signs above to the sky (uWinSky) — returned as two colours to add before scaling
   *  - one key beam: the outside light (a light pool — lamp — or a sign) with the most light at the window, weighted by
   *    how squarely it faces the glass (grazing angle) and by how far along the line it is. The pick is sticky (a
   *    rival must be 35 % stronger) and changes cross-fade over ~0.8 s; a light that leaves the candidate lists keeps
   *    moving with the line while it fades.
   */
  private winC = new THREE.Vector3(); private winN = new THREE.Vector3(); private kv = new THREE.Vector3();
  private outsideLight(dt: number, d: number, v: number, bz: number, skyAdd: THREE.Color, snowAdd: THREE.Color, inTunnel = 0) {
    // In a bore the lamps are the rhythm: the beam hands over between them by distance travelled (not time), always
    // to the nearer lamp, and each lamp's patch falls off tightly — so a triple cluster reads as three distinct pulses
    // at any speed (faster when the train is faster, longer when it is slower).
    const tunnel = inTunnel > 0.5;
    const tight = tunnel ? 0.42 : 1;        // effective radius scale for the beam (pools on the stone keep theirs)
    const M = this.root.matrixWorld;
    this.winC.set(GLASS_X, WCY, WCZ).applyMatrix4(M);
    this.winN.set(1, 0, 0).transformDirection(M);
    const cands: { id: string; p: THREE.Vector4; c: THREE.Color; score: number }[] = [];
    const weigh = (p: THREE.Vector4, c: THREE.Color) => {
      const L = this.kv.set(p.x, p.y, p.z).sub(this.winC), dist2 = L.lengthSq(), r2 = p.w * p.w * tight * tight;
      if (dist2 > 16 * r2) return { att: 0, face: 0, axial: 0 };
      const att = r2 / (r2 + dist2) * (1 - THREE.MathUtils.smoothstep(dist2 / r2, 9, 16));
      const cosN = L.normalize().dot(this.winN);
      const face = THREE.MathUtils.smoothstep(cosN, 0.05, 0.35);
      const axial = 1 - THREE.MathUtils.smoothstep(Math.abs(p.z - this.winC.z), 18, 30);
      void c;
      return { att, face, axial };
    };
    const lum = (c: THREE.Color) => c.r * 0.3 + c.g * 0.55 + c.b * 0.15;
    // light pools (lamps): station / tunnel / signal lamps in Hokkaido, viaduct and street lamps in Tokyo
    const P = U.uPool.value, PC = U.uPoolCol.value;
    skyAdd.setRGB(0, 0, 0); snowAdd.setRGB(0, 0, 0);
    for (let i = 0; i < P.length; i++) {
      const p = P[i], c = PC[i];
      if (p.y < -500 || lum(c) < 1e-3) continue;
      const w = weigh(p, c);
      // the lamp's glow on the glass and the snow below it: a broad, faint wash that rises before its window patch
      // arrives and lingers after it has gone (spatial: it follows the lamp's distance, not a timer)
      if (w.att > 0) {
        const wash = 0.35 * w.att * THREE.MathUtils.smoothstep(w.face, 0, 0.4);
        const dst = p.y < this.winC.y ? snowAdd : skyAdd;
        dst.r += c.r * wash; dst.g += c.g * wash; dst.b += c.b * wash;
      }
      const score = lum(c) * w.att * w.face * w.axial;
      if (score <= 0) continue;
      cands.push({ id: `p${Math.round(p.x)}|${Math.round(p.y)}|${Math.round(d - p.z)}`, p, c: c.clone().multiplyScalar(w.face * w.axial), score });
    }
    // signs (colour-softened, faded): the wash, and key-beam candidates
    if (bz > 0.01) for (const [key, e] of this.neonFade) {
      const fade = e.k * e.k * (3 - 2 * e.k);
      const w = weigh(e.p, e.c);
      if (w.att <= 0) continue;
      const wash = fade * w.att * THREE.MathUtils.smoothstep(w.face, 0, 0.4);
      const dst = e.p.y < this.winC.y ? snowAdd : skyAdd;
      dst.r += e.c.r * wash; dst.g += e.c.g * wash; dst.b += e.c.b * wash;
      const score = lum(e.c) * fade * bz * w.att * w.face * w.axial;
      if (score > 0) cands.push({ id: 'n' + key, p: e.p, c: e.c.clone().multiplyScalar(fade * bz * w.face * w.axial), score });
    }
    // a sign that is also registered as a lamp pool is one source: keep whichever reaches the window more strongly
    {
      const best = new Map<string, number>();
      for (const c of cands) { const k = c.id.slice(1); best.set(k, Math.max(best.get(k) ?? 0, c.score)); }
      for (let i = cands.length - 1; i >= 0; i--) {
        const k = cands[i].id.slice(1);
        if (cands[i].score < (best.get(k) ?? 0)) cands.splice(i, 1);
        else best.set(k, Infinity);          // ties: keep the first only
      }
    }
    // ---- ledger: refresh live sources; sources that left the candidate lists keep moving with the line and dim
    const L = this.ledger;
    for (const e of L.values()) e.live = false;
    for (const c of cands) {
      let e = L.get(c.id);
      if (!e) { e = { p: c.p.clone(), c: c.c.clone(), w: 0, sel: false, live: true, slot: -1 }; L.set(c.id, e); }
      e.p.copy(c.p); e.c.copy(c.c); e.live = true;
    }
    for (const e of L.values()) if (!e.live) {
      e.p.z += v * dt;
      e.c.multiplyScalar(Math.exp(-(Math.abs(v) * dt / 4.0 + (tunnel ? 0 : dt / 1.5))));
    }
    // ---- selection with hysteresis: incumbents need a rival 35 % stronger to be displaced (exactly the nearer lamp
    // in a bore). Reserve capacity for a normal crossfade. Several beams can retire together.
    const K = this.beamSlots, pick = K - 1;
    const scoreOf = new Map(cands.map((c) => [c.id, c.score] as const));
    const ranked = [...scoreOf.entries()].map(([id, sc]) => [id, sc * (L.get(id)?.sel ? (tunnel ? 1.0 : 1.35) : 1)] as const)
      .sort((a, b) => b[1] - a[1]);
    const chosen = new Set(ranked.slice(0, pick).filter(([, sc]) => sc > 1e-5).map(([id]) => id));
    // ---- fades: driven by distance travelled (faster train, faster hand-over); a slow time floor so a light that
    // goes away while we are stopped still fades (except in a bore, where a stopped train holds its lamp)
    const rate = Math.abs(v) * dt / (tunnel ? 1.0 : 3.0) + (tunnel ? 0 : dt / 0.6);
    const a = 1 - Math.exp(-rate);
    // A weight may rise only after the beam has a shader slot. Otherwise a second
    // handover can push a still-visible patch below the top K in a single frame.
    let occupied = 0, retiring = 0;
    for (const [id, e] of L) {
      e.sel = chosen.has(id);
      if (e.slot >= 0) {
        occupied++;
        if (!e.sel) retiring++;
      }
    }
    const waiting = chosen.size + retiring > K;
    for (const [id, e] of L) {
      if (e.sel) continue;
      if (e.slot < 0) { L.delete(id); continue; }
      // Under contention finish the low-weight tail in finite travel distance.
      // The smoothstep used below eases the final approach to zero.
      e.w = Math.max(0, e.w - Math.max(e.w * a, waiting ? 0.5 * a : 0));
      if (e.w < 0.01 || lum(e.c) * e.w < 2e-4) {
        L.delete(id);
        occupied--;
      }
    }
    // Chosen is ordered by score. Waiting sources start from zero when admitted.
    for (const id of chosen) {
      const e = L.get(id)!;
      if (e.slot < 0) {
        if (occupied >= K) continue;
        occupied++;
      }
      e.w += (1 - e.w) * a;
    }
    // ---- fill the beam slots by effective contribution; brightness keeps its order (a near / bright source is
    // stronger) but is soft-compressed, and the sum is held to a gentle total so the cabin stays dark
    const out = [...L.entries()].map(([id, e]) => ({ id, e, eff: lum(e.c) * e.w * e.w * (3 - 2 * e.w) }))
      .sort((x, y) => y.eff - x.eff);
    let total = 0;
    const lv: number[] = [];
    for (let k = 0; k < K; k++) {
      const o = out[k];
      if (!o || o.eff <= 0) { lv.push(0); continue; }
      const comp = 0.75 * o.eff / (o.eff + 0.35);
      lv.push(comp); total += comp;
    }
    const norm = total > 0.8 ? 0.8 / total : 1;
    for (const e of L.values()) e.slot = -1;
    for (let k = 0; k < this.uKeyPos.value.length; k++) {
      const P0 = this.uKeyPos.value[k], C0 = this.uKeyCol.value[k];
      const o = k < K ? out[k] : undefined;
      if (!o || lv[k] <= 0) { P0.set(0, -1e4, 0, 0.001); C0.setRGB(0, 0, 0); continue; }
      o.e.slot = k;
      P0.copy(o.e.p); P0.w *= tight;          // the shader's falloff uses the same tighter radius
      C0.copy(o.e.c).multiplyScalar(lv[k] * norm / Math.max(lum(o.e.c), 1e-6));
    }
    this.updateLightDebug(dt);
  }

  /** Ledger for tests / the ?lightdebug overlay. */
  beamDebug() {
    return [...this.ledger.entries()].map(([id, e]) => ({ id, w: +e.w.toFixed(3), sel: e.sel, live: e.live, slot: e.slot,
      lum: +(e.c.r * 0.3 + e.c.g * 0.55 + e.c.b * 0.15).toFixed(4), x: +e.p.x.toFixed(1), y: +e.p.y.toFixed(1), z: +e.p.z.toFixed(1), r: +e.p.w.toFixed(1),
      col: '#' + e.c.clone().multiplyScalar(1 / Math.max(e.c.r, e.c.g, e.c.b, 1e-6)).getHexString() }));
  }
  private updateLightDebug(dt: number) {
    if (typeof location === 'undefined' || !/[?&]lightdebug\b/.test(location.search)) return;
    if (!this.debugEl) {
      const el = document.createElement('pre');
      el.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9999;margin:0;padding:8px 10px;background:rgba(0,0,0,.72);color:#dfe;font:11px/1.35 ui-monospace,monospace;pointer-events:none;max-width:60vw;white-space:pre';
      document.body.appendChild(el); this.debugEl = el;
    }
    this.debugT += dt; if (this.debugT < 0.2) return; this.debugT = 0;
    const rows = this.beamDebug().sort((a, b) => a.slot - b.slot || b.w - a.w);
    this.debugEl.textContent = 'window light ledger  (slot  w  lum  sel live  id  pos  r)\n' + rows.map((r) =>
      `${r.slot < 0 ? '-' : r.slot}  ${r.w.toFixed(2)}  ${r.lum.toFixed(3)}  ${r.sel ? 'S' : ' '}${r.live ? 'L' : ' '}  ${r.id.padEnd(16).slice(0, 16)}  ${r.x},${r.y},${r.z}  r${r.r}  ${r.col}`).join('\n');
  }

  private patchInterior(mat: THREE.MeshStandardMaterial) {
    const lightsBegin = THREE.ShaderChunk.lights_fragment_begin.replace(
      'getDirectionalLightInfo( directionalLight, directLight );',
      'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= nsMoonMask;',
    ).replace(
      'getPointLightInfo( pointLight, geometryPosition, directLight );',
      'getPointLightInfo( pointLight, geometryPosition, directLight );\n\t\tdirectLight.color *= nsCandleVis;',
    ) + HeritageLights.GLSL_DIRECT;
    const f = (n: number) => n.toFixed(4);
    // padded slightly so the brass edge strips just outside the table top are shadowed too
    const rect = (r: { x0: number; x1: number; z0: number; z1: number }, p = 0) => `vec4(${f(r.x0 - p)}, ${f(r.x1 + p)}, ${f(r.z0 - p)}, ${f(r.z1 + p)})`;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        uCabinInv: this.uCabinInv, uWindowSky: this.uWindowSky, uInteriorAmbient: this.uInteriorAmbient,
        uWarmBounce: this.uWarmBounce, uMoonDirW: U.uMoonDir, uCandleL: this.uCandleL,
        uFixW: this.heritage.uFixW, uFixC: this.heritage.uFixC, uFixD: this.heritage.uFixD, uFixN: this.heritage.uFixN, uFill: this.heritage.uFill, uTermK: this.uTermK,
        uWinSky: this.uWinSky, uWinSnow: this.uWinSnow, uWinBounce: this.uWinBounce,
        uKeyPos: this.uKeyPos, uKeyCol: this.uKeyCol,
        uBlindY: this.uBlindY, uBlindL: this.uBlindL, uBeamGain: this.uBeamGain,
      });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 nsWorldPos;')
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
          nsWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 nsWorldPos;
          uniform mat4 uCabinInv;
          uniform vec3 uWindowSky, uWarmBounce, uMoonDirW, uCandleL;
          uniform float uInteriorAmbient;
          uniform float uTermK[6];   // QA / calibration: ambient, window bounce, candle bounce, fill, fixture bounce, window FF
          ${HeritageLights.GLSL_UNIFORMS}
          // analytic candle shadows: ray (fragment -> flame) against a horizontal rectangle / a sphere
          float nsRectOcc(vec3 p, vec3 L, float py, vec4 r) {
            float a = p.y - py, b = L.y - py;
            if (a * b >= 0.0) return 1.0;
            float t = a / (a - b);
            vec2 h = mix(p.xz, L.xz, t);
            float e = min(min(h.x - r.x, r.y - h.x), min(h.y - r.z, r.w - h.y));
            float pen = 0.002 + 0.018 * t;
            return smoothstep(-pen, pen, -e);
          }
          // ---- exterior light through the window opening (cabin-local; x = GLASS_X is the pane)
          uniform vec3 uWinSky, uWinSnow, uWinBounce;
          // the key beam: at most two outside lights (current + the one fading out) cast a window patch
          uniform vec4 uKeyPos[4]; uniform vec3 uKeyCol[4];
          uniform float uBlindY, uBeamGain;   // roller blind: cabin-local y of its lower edge; gain on lamp beams
          uniform vec3 uBlindL;               // light through the blind fabric (radiance)
          float nsSdRR(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
          // Lambert form factor (cosine-weighted, 0..1) of the window glass between heights y0..y1 seen from p with
          // normal n: the exact polygon formula (sum over edges of edge angle × projected edge normal)
          float nsWinFF(vec3 p, vec3 n, float y0, float y1) {
            if (y1 - y0 < 1e-4 || p.x > ${f(GLASS_X)}) return 0.0;
            vec3 a = normalize(vec3(${f(GLASS_X)}, y0, ${f(WZ0)}) - p), b = normalize(vec3(${f(GLASS_X)}, y0, ${f(WZ1)}) - p);
            vec3 c = normalize(vec3(${f(GLASS_X)}, y1, ${f(WZ1)}) - p), d = normalize(vec3(${f(GLASS_X)}, y1, ${f(WZ0)}) - p);
            float sum = 0.0;
            sum += acos(clamp(dot(a, b), -1.0, 1.0)) * dot(normalize(cross(a, b)), n);
            sum += acos(clamp(dot(b, c), -1.0, 1.0)) * dot(normalize(cross(b, c)), n);
            sum += acos(clamp(dot(c, d), -1.0, 1.0)) * dot(normalize(cross(c, d)), n);
            sum += acos(clamp(dot(d, a), -1.0, 1.0)) * dot(normalize(cross(d, a)), n);
            return max(0.0, -sum * 0.15915494);
          }
          // Soft aperture for a ray from p along dir toward a source tSrc metres away (< 0: directional): the
          // penumbra widens with distance behind the glass in proportion to the source size; the frosted bottom band
          // passes less, more diffuse light; the table cuts the beam.
          float nsAperture(vec3 p, vec3 dir, float tSrc, float size) {
            if (dir.x < 0.02 || p.x > ${f(GLASS_X)}) return 0.0;
            float t = (${f(GLASS_X)} - p.x) / dir.x;
            vec2 hit = (p + dir * t).zy - vec2(${f(WCZ)}, ${f(WCY)});
            float e = -nsSdRR(hit, vec2(${f(WHW)}, ${f(WHH)}), ${f(WR)});
            float fy = hit.y + ${f(WHH)};
            float frost = 1.0 - smoothstep(0.015, 0.08, fy);
            float pen = (tSrc < 0.0 ? 0.006 + 0.012 * t : clamp(0.004 + size * t / max(tSrc - t, 0.4), 0.025, 0.12)) + 0.02 * frost;
            float m = smoothstep(-pen, pen, e) * (1.0 - 0.45 * frost);
            // the drawn blind: only a faint, diffuse glow gets through the fabric
            m *= mix(1.0, 0.05, smoothstep(-0.008, 0.008, hit.y + ${f(WCY)} - uBlindY));
            vec3 far = p + dir * min(tSrc < 0.0 ? 6.0 : tSrc, 6.0);
            return m * nsRectOcc(p, far, ${f(TABLE.y - 0.004)}, ${rect(TABLE, 0.008)});
          }
          // analytic ambient occlusion (the cabin never changes shape): inside corners of the room box, the shadowed
          // space under the table, and the floor / walls hugging the bed. Applied to indirect light only.
          float nsPlaneAO(vec3 n, vec3 m, float d) { return 1.0 - 0.5 * (1.0 - max(dot(n, m), 0.0)) * exp(-max(d, 0.0) / 0.16); }
          float nsBoxAO(vec3 p, vec3 n, vec3 bmin, vec3 bmax) {
            vec3 q = clamp(p, bmin, bmax), d = q - p;
            float l = length(d);
            if (l < 1e-4) return 1.0;
            return 1.0 - 0.55 * max(dot(n, d / l), 0.0) * exp(-l / 0.14);
          }
          float nsCabinAO(vec3 p, vec3 n) {
            float a = nsPlaneAO(n, vec3(0.0, 1.0, 0.0), p.y - ${f(CABIN.floorY)});
            a *= nsPlaneAO(n, vec3(1.0, 0.0, 0.0), p.x - ${f(CABIN.xCorridor)});
            a *= nsPlaneAO(n, vec3(-1.0, 0.0, 0.0), ${f(CABIN.xOuter)} - p.x);
            a *= nsPlaneAO(n, vec3(0.0, 0.0, 1.0), p.z - ${f(CABIN.zMin)});
            a *= nsPlaneAO(n, vec3(0.0, 0.0, -1.0), ${f(CABIN.zMax)} - p.z);
            a *= nsPlaneAO(n, vec3(0.0, -1.0, 0.0), ${f(CABIN.ceilingY)} - p.y);
            // under the table top: the space beneath is shielded from the room above
            if (p.y < ${f(TABLE.y)} && p.x > ${f(TABLE.x0 - 0.15)} && p.z > ${f(TABLE.z0 - 0.15)} && p.z < ${f(TABLE.z1 + 0.15)}) {
              float inX = smoothstep(${f(TABLE.x0 - 0.12)}, ${f(TABLE.x0 + 0.15)}, p.x), inZ = smoothstep(0.0, 0.2, min(p.z - ${f(TABLE.z0)}, ${f(TABLE.z1)} - p.z) + 0.1);
              a *= 1.0 - 0.45 * inX * inZ * smoothstep(${f(TABLE.y)}, ${f(TABLE.y - 0.25)}, p.y);
            }
            a *= nsBoxAO(p, n, vec3(${f(CABIN.xCorridor)}, ${f(CABIN.floorY)}, ${f(CABIN.zMin)}), vec3(0.4, 1.8, 0.32));
            return clamp(a, 0.25, 1.0);
          }
          // the candle shades its own base: the flame burns ~2 cm above the wax rim, so rays toward the table below
          // must clear the rim disc (r 21 mm); the flame's height softens the edge. A soft pool ~15–18 cm across.
          float nsCandleSelf(vec3 p, vec3 L) {
            const float rimY = ${f(TABLE.y + CANDLE.stick - 0.004 + CANDLE.h)};
            if (p.y >= rimY || L.y <= rimY) return 1.0;
            float t = (L.y - rimY) / (L.y - p.y);
            vec2 h = mix(L.xz, p.xz, t) - vec2(${f(CANDLE.x)}, ${f(CANDLE.z)});
            return smoothstep(0.016, 0.03, length(h));
          }
          float nsSphOcc(vec3 p, vec3 L, vec3 c, float r) {
            vec3 d = L - p;
            float t = clamp(dot(c - p, d) / dot(d, d), 0.0, 1.0);
            float dist = length(p + d * t - c);
            float pen = 0.006 + 0.03 * t;
            return mix(1.0, smoothstep(r - pen, r + pen, dist), step(0.02, t) * step(t, 0.98));
          }`)
        .replace('#include <lights_fragment_begin>', `
          vec3 nsLp = (uCabinInv * vec4(nsWorldPos, 1.0)).xyz;
          vec3 nsL = normalize(mat3(uCabinInv) * uMoonDirW);
          float nsMoonMask = nsAperture(nsLp, nsL, -1.0, 0.0);
          float nsCandleVis = nsCandleSelf(nsLp, uCandleL) * nsRectOcc(nsLp, uCandleL, ${f(TABLE.y - 0.004)}, ${rect(TABLE, 0.008)})
            * nsSphOcc(nsLp, uCandleL, vec3(${f(TEAPOT.x)}, ${f(TABLE.y + 0.075)}, ${f(TEAPOT.z)}), ${f(TEAPOT.r)});
          vec3 nsNl = normalize(mat3(uCabinInv) * (vec4(normal, 0.0) * viewMatrix).xyz);
          // the sky / snow through the glass as an area light: split at this point's own height — rays leaving
          // downward land on the lit snow (or street), upward ones see sky — so the vault gets cold snow bounce and
          // the floor and bed get sky, with the recesses beside the window falling off naturally
          // (the part behind the drawn blind instead glows with the light through its fabric)
          float nsYb = clamp(uBlindY, ${f(WCY - WHH)}, ${f(WCY + WHH)});
          float nsYs = clamp(nsLp.y, ${f(WCY - WHH)}, nsYb);
          // (light rising off the snow reaches the vault only weakly: the deep reveal, valance and blind roll shade the
          //  upper rays — calibrated against a path-traced reference)
          vec3 nsWinE = PI * (uWinSnow * (1.0 - 0.85 * max(0.0, -nsNl.y)) * nsWinFF(nsLp, nsNl, ${f(WCY - WHH)}, nsYs) + uWinSky * nsWinFF(nsLp, nsNl, nsYs, nsYb)
            + uBlindL * nsWinFF(nsLp, nsNl, nsYb, ${f(WCY + WHH)}));
          vec3 nsDc = uCandleL - nsLp;
          float nsNear = 0.3 + 0.7 / (1.0 + 3.0 * dot(nsDc, nsDc));
          ${lightsBegin}
          #if defined( RE_Direct )
          {
            // Active and retiring window projections share the same bounded slot budget.
            for (int bi = 0; bi < ${this.beamSlots}; bi++) {
              vec4 sp = uKeyPos[bi]; vec3 sc = uKeyCol[bi] * uBeamGain;
              if (sc.r + sc.g + sc.b < 1e-4) continue;
              vec3 sl = (uCabinInv * vec4(sp.xyz, 1.0)).xyz;
              vec3 dl = sl - nsLp; float d2 = dot(dl, dl);
              float r2 = sp.w * sp.w;
              float att = r2 / (r2 + d2) * (1.0 - smoothstep(9.0, 16.0, d2 / r2));
              if (att <= 0.0) continue;
              float dd = sqrt(d2);
              float ap = nsAperture(nsLp, dl / dd, dd, clamp(0.08 * sp.w, 0.25, 1.4));   // bigger sources: softer window edges
              if (ap <= 0.0) continue;
              IncidentLight bl;
              bl.direction = normalize((viewMatrix * vec4(sp.xyz, 1.0)).xyz - geometryPosition);
              bl.color = sc * att * ap * 0.9;
              bl.visible = true;
              RE_Direct( bl, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
            }
          }
          #endif
          #if defined( RE_IndirectDiffuse )
            float nsAO = nsCabinAO(nsLp, nsNl);
            irradiance = irradiance * uInteriorAmbient * uTermK[0] + nsWinE * uTermK[5]
              + (uWinBounce * (0.6 + 0.4 * nsNl.y) * uTermK[1] + uWarmBounce * nsNear * mix(0.4, 1.0, nsCandleVis) * uTermK[2]
              + uFill * (0.55 + 0.45 * nsNl.y) * uTermK[3]      // a little light bounced around the whole room
              + nsFixBounce(nsLp, nsNl, uCabinInv) * uTermK[4]) * nsAO;   // and much more near each lit fixture
          #endif
        `);
    };
    mat.customProgramCacheKey = () => `ns-interior-v6-${this.tier}`;
  }

  private rp = new THREE.Plane();
  private rv = new THREE.Vector3();
  private rn = new THREE.Vector3();
  private rt = new THREE.Vector3();
  private rq = new THREE.Vector4();
  private rc = new THREE.Vector4();
  private rm = new THREE.Matrix4();

  /** Render the mirrored cabin into reflRT. Call before the main render while the cabin is active. */
  renderReflection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    if (!this.active || this.uReflOn.value < 0.5) return;
    const M = this.root.matrixWorld;
    const p0 = this.rv.set(GLASS_X, (W.yMin + W.yMax) / 2, 0).applyMatrix4(M);
    const n = this.rn.set(-1, 0, 0).transformDirection(M);
    const camPos = camera.getWorldPosition(this.rt);
    const view = camPos.clone().sub(p0);
    if (view.dot(n) <= 0) return; // camera behind the mirror
    view.reflect(n).add(p0); // c' = p0 + reflect(c - p0)
    this.rm.extractRotation(camera.matrixWorld);
    const look = new THREE.Vector3(0, 0, -1).applyMatrix4(this.rm).add(camPos);
    const target = p0.clone().sub(look).reflect(n).negate().add(p0);
    const vc = this.vCam;
    vc.position.copy(view);
    vc.up.set(0, 1, 0).applyMatrix4(this.rm).reflect(n);
    vc.lookAt(target);
    vc.far = camera.far;
    vc.near = 0.02;
    vc.updateMatrixWorld();
    vc.projectionMatrix.copy(camera.projectionMatrix);
    this.texMat.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.texMat.multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
    // oblique near plane = the mirror (Lengyel), so nothing behind the glass leaks in
    this.rp.setFromNormalAndCoplanarPoint(n, p0).applyMatrix4(vc.matrixWorldInverse);
    const cp = this.rc.set(this.rp.normal.x, this.rp.normal.y, this.rp.normal.z, this.rp.constant);
    const pm = vc.projectionMatrix.elements;
    const q = this.rq.set((Math.sign(cp.x) + pm[8]) / pm[0], (Math.sign(cp.y) + pm[9]) / pm[5], -1, (1 + pm[10]) / pm[14]);
    cp.multiplyScalar(2 / cp.dot(q));
    pm[2] = cp.x; pm[6] = cp.y; pm[10] = cp.z + 1 - 0.003; pm[14] = cp.w;
    vc.projectionMatrixInverse.copy(vc.projectionMatrix).invert();

    const prevRT = renderer.getRenderTarget();
    const prevClear = renderer.getClearAlpha();
    this.glass.visible = false;
    renderer.setRenderTarget(this.reflRT);
    renderer.setClearAlpha(0);
    renderer.clear();
    renderer.render(scene, vc);
    renderer.setRenderTarget(prevRT);
    renderer.setClearAlpha(prevClear);
    this.glass.visible = true;
  }

  /** Drawing-buffer size changed: the mirror tracks it (scaled per tier, capped). */
  setSize(w: number, h: number) {
    const k = Math.min(this.reflScale, this.reflMax / Math.max(1, w));
    const rw = Math.max(64, Math.round(w * k)), rh = Math.max(64, Math.round(h * k));
    this.reflRT.setSize(rw, rh);
    this.uReflTexel.value.set(1 / rw, 1 / rh);
  }

  /** GPU part of the window sim (call each rendered frame before the main render). */
  prerender(renderer: THREE.WebGLRenderer) {
    if (this.active) this.snowSim.gpu.render(renderer);
  }

  /**
   * The window as a portal: four world planes from the eye through the (slightly enlarged, for refraction) pane
   * edges, facing inward. Everything outside can never be seen from the compartment, so exterior systems cull to
   * it. Null when the eye is not inside on the cabin side of the glass.
   */
  portalPlanes(eye: THREE.Vector3, margin = 0.18): THREE.Plane[] | null {
    if (!this.active) return null;
    this.root.updateWorldMatrix(true, false);
    const M = this.root.matrixWorld;
    const loc = this.pv[4].copy(eye).applyMatrix4(this.pinv.copy(M).invert());
    if (loc.x > GLASS_X - 0.02) return null;
    const y0 = W.yMin - margin, y1 = Math.max(W.yMin + 0.05, Math.min(W.yMax, this.uBlindY.value)) + margin, z0 = W.zMin - margin, z1 = W.zMax + margin;
    const c = this.pv;
    c[0].set(GLASS_X, y0, z0).applyMatrix4(M); c[1].set(GLASS_X, y1, z0).applyMatrix4(M);
    c[2].set(GLASS_X, y1, z1).applyMatrix4(M); c[3].set(GLASS_X, y0, z1).applyMatrix4(M);
    const mid = this.pv[5].set(GLASS_X + 1, (y0 + y1) / 2, 0).applyMatrix4(M);
    for (let i = 0; i < 4; i++) {
      const pl = this.pplanes[i].setFromCoplanarPoints(eye, c[i], c[(i + 1) % 4]);
      if (pl.distanceToPoint(mid) < 0) pl.negate();
    }
    return this.pplanes;
  }
  private pv = Array.from({ length: 6 }, () => new THREE.Vector3());
  private pinv = new THREE.Matrix4();
  private pplanes = Array.from({ length: 4 }, () => new THREE.Plane());

  /** Exterior light uniforms (QA). */
  get windowLightInfo() {
    return { sky: this.uWinSky.value.toArray(), snow: this.uWinSnow.value.toArray(), bounce: this.uWinBounce.value.toArray(), neon: this.uNeonOn.value,
      src: U.uWinSrcCol.value.map((c, i) => [...c.toArray(), ...U.uWinSrc.value[i].toArray()]),
      neonZ: U.uNeonPos.value.map((p, i) => [...p.toArray().map((v) => +v.toFixed(1)), ...U.uNeonCol.value[i].toArray().map((v) => +v.toFixed(2))]) };
  }
  /** Window sim counters (tests). */
  get windowStats() { return this.snowSim.stats; }
  /** QA: world position of a pane point (mm from the lower-front corner) and the pane normal into the cabin. */
  paneFrame(xmm: number, ymm: number) {
    this.root.updateWorldMatrix(true, false);
    const p = new THREE.Vector3(GLASS_X, W.yMin + ymm / 1000, W.zMin + xmm / 1000).applyMatrix4(this.root.matrixWorld);
    const n = new THREE.Vector3(-1, 0, 0).transformDirection(this.root.matrixWorld);
    return { p, n, sliders: this.snowSim.slidersNow() };
  }
  get windowSliders() { return this.snowSim.slidersNow(); }
  /** QA (ground-truth export): the live light rig and material roles, cabin-local where it matters. */
  qaRig() {
    const inv = this.root.matrixWorld.clone().invert();
    const roles = new Map<THREE.Material, string>();
    for (const [k, m] of Object.entries(this.H)) roles.set(m as THREE.Material, k);
    const candles = this.lights.map((L) => ({ p: L.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv).toArray(),
      c: L.color.clone().multiplyScalar(L.intensity).toArray(), visible: L.visible && L.intensity > 0 }));
    return {
      lighting: this.lighting, inv, roles, candles,
      fixW: this.heritage.uFixW.value.map((v) => v.clone().applyMatrix4(inv).toArray()),
      fixC: this.heritage.uFixC.value.map((c) => c.toArray()), fixN: this.heritage.uFixN.value,
      winSky: this.uWinSky.value.toArray(), winSnow: this.uWinSnow.value.toArray(), blindY: this.uBlindY.value,
      glassX: GLASS_X,
    };
  }

  get windowTargets() { return { drops: this.snowSim.gpu.drops, trail: this.snowSim.gpu.trail }; }

  setActive(active: boolean) {
    this.active = active;
    this.root.visible = active;
    this.applyLighting();
  }

  setReflections(on: boolean) {
    this.uReflOn.value = on ? 1 : 0;
  }

  /** Light or blow out the candle. Before the first update the change is instant (no smoke on load). */
  setLighting(l: CabinLighting) {
    if (l === this.lighting && this.started) return;
    const wasLit = this.lit > 0.5;
    this.lighting = l;
    if (!this.started) {
      this.lit = l !== 'off' ? 1 : 0;
      this.outAge = -1;
    } else if (l === 'off' && wasLit) this.outAge = 0;
    else if (l !== 'off') this.outAge = -1;
    this.heritage.set(l, !this.started);
    this.applyLighting();
  }

  private applyLighting() {
    if (!this.active) for (const L of this.lights) L.intensity = 0;
  }

  update(s: WorldState): void {
    if (s.cabin.lighting !== this.lighting) this.setLighting(s.cabin.lighting);
    this.started = true;
    if (!this.active) return;
    this.root.updateWorldMatrix(true, false);
    this.uCabinInv.value.copy(this.root.matrixWorld).invert();
    // Window as a cold area light: sky-horizon tone, a little moon.
    this.uEnclosure.value = s.atmosphere.tunnelFactor;
    this.uSpeed.value = s.train.velocity;
    this.snowSim.update(Math.max(0, s.dt), s.train.velocity, this.uEnclosure.value, s.atmosphere.snowfallEffective, s.journey.desertBlend);   // only while the cabin is in view
    this.uWindowSky.value.copy(U.uSkyHorizon.value).multiplyScalar(1.4).lerp(U.uMoonColor.value, 0.2).multiplyScalar(Math.max(0.01, 1 - s.atmosphere.tunnelFactor));
    // Exterior radiance seen through the glass (the shader integrates it over the aperture). Sky: the live horizon /
    // zenith mix plus the dawn glow (the window faces partly east). Below the horizon: snow lit by the moon and the
    // sky in Hokkaido, the snowy street under the city glow in Tokyo. Both vanish in a tunnel (its lamps arrive as
    // beams instead). Weather: thick snow cloud dims the moon on the snow.
    {
      const open = Math.max(0, 1 - s.atmosphere.tunnelFactor), bz = s.journey.biomeBlend, cloud = s.atmosphere.weather.cloud;
      const sky = this.uWinSky.value.copy(U.uSkyHorizon.value).lerp(U.uSkyZenith.value, 0.3).multiplyScalar(0.5)
        ;
      addS(sky, U.uDawnGlow.value, 0.55);
      const snow = this.uWinSnow.value.copy(U.uSkyHorizon.value).multiplyScalar(0.42);
      addS(snow, U.uMoonColor.value, 0.26 * (1 - 0.6 * cloud) * (1 - bz));
      addS(snow, U.uDawnGlow.value, 0.3);
      // Tokyo: an overcast, snow-reflected street — mostly cool grey-blue, only a hint of the city glow; the colour
      // comes from the neon beams, which then read as distinct washes instead of a flat purple cast
      if (bz > 0) snow.lerp(addS(this.tmpC.setRGB(0.042, 0.05, 0.072), U.uCityGlow.value, 0.18), bz);
      // desert: moonlit sand below the horizon — silver-indigo where the moon falls, a warm bounce off the ochre grains
      const dz = s.journey.desertBlend;
      if (dz > 0) {
        const sand = this.tmpC.copy(U.uSkyHorizon.value).multiplyScalar(0.24);
        addS(sand, U.uMoonColor.value, 0.2);
        addS(sand, U.uDawnGlow.value, 0.25);
        snow.lerp(sand.multiply(this.tmpD.setRGB(1.04, 0.88, 0.72)), dz);
      }
      // level views are mostly the snow-laden forest / lit fog band, not open sky: pull the 'sky' half toward it
      sky.lerp(this.tmpC.copy(snow).multiplyScalar(0.8), 0.3);
      // outside lights: Tokyo signs tint this soft light (no shapes); one sticky key beam is chosen for the cabin
      const dtN = Math.min(0.1, Math.max(0, s.dt));
      if (bz > 0.01) this.calmNeon(dtN, s.train.trackDistance); else this.neonFade.clear();
      this.outsideLight(dtN, s.train.trackDistance, s.train.velocity, bz, this.washSky, this.washSnow, s.atmosphere.tunnelFactor);
      // the glow of nearby lamps and signs reaches the cabin everywhere (Hokkaido station / crossing lamps too); in a
      // bore the lamp rhythm stays carried by the beams, so the wash is held low there
      const washK = 0.018 * (bz + (1 - bz) * 0.6) * (1 - 0.7 * s.atmosphere.tunnelFactor);
      addS(sky, this.washSky, washK); addS(snow, this.washSnow, washK);
      // calibrated so the light entering matches what the glass shows (snow through the window ≈ 0.3 linear at night)
      // dark-adapted eye: the darker the night outside, the more the little light that enters is worth
      // …and with the compartment lamps on the eye is adapted to them, so the window counts for much less
      const dt0 = Math.min(0.1, Math.max(0, s.dt));
      const lampK = { off: 1, candle: 0.62, dim: 0.4, bright: 0.3 }[this.lighting];
      this.adaptK += (lampK - this.adaptK) * (1 - Math.exp(-dt0 / 0.8));
      // lamps out: a genuinely dark compartment — only a thin cold spill from the window reaches the room
      this.darkK += ((this.lighting === 'off' ? OFF_DARK : 1) - this.darkK) * (1 - Math.exp(-dt0 / 0.8));
      const adapt = (1 + 1.0 * U.uTwilight.value) * this.winGain * open * this.adaptK * this.darkK;
      sky.multiplyScalar(7.0 * adapt); snow.multiplyScalar(8.0 * adapt);
      // night vision: with every lamp out and the night dark, the light loses colour and leans slate-indigo
      const scot = THREE.MathUtils.clamp((this.adaptK - 0.7) / 0.3, 0, 1) * U.uTwilight.value * 0.5;
      if (scot > 0) for (const c of [sky, snow]) {
        const l = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
        c.lerp(this.tmpC.setRGB(l * 0.66, l * 0.76, l * 1.08), scot);
      }

      // roller blind: eases toward the requested position like a hand-drawn blind (~0.4 m/s)
      const want = THREE.MathUtils.clamp(s.cabin.blind, 0, 1);
      if (this.snapPending) { this.snapPending = false; this.blindNow = want; this.setBlindDrop(BLIND.minDrop + (BLIND.maxDrop - BLIND.minDrop) * want); }
      if (Math.abs(want - this.blindNow) > 1e-4) {
        const step = (0.4 / BLIND.maxDrop) * dt0;
        this.blindNow += THREE.MathUtils.clamp(want - this.blindNow, -step, step);
        this.setBlindDrop(BLIND.minDrop + (BLIND.maxDrop - BLIND.minDrop) * this.blindNow);
      }
      const openFrac = THREE.MathUtils.clamp((this.uBlindY.value - (WCY - WHH)) / (2 * WHH), 0, 1);
      // light through the cream fabric: ~6 % of what is behind it, warmed by the cloth; the cloth itself glows with it
      this.uBlindL.value.copy(sky).add(snow).multiplyScalar(0.5 * 0.06).multiply(this.tmpC.set('#f2e2c6'));
      // (only the drawn part of the blind has light behind it: rolled up, the cloth does not glow)
      (this.H.blind as THREE.MeshStandardMaterial).emissive.copy(this.uBlindL.value).multiplyScalar(0.9 * Math.min(1, (1 - openFrac) * 3));
      // what the window throws in comes back off the walnut and linen as a weak, direction-less floor
      // (stronger with every lamp out, so the room never crushes to black)
      const bounceF = 0.11 + 0.13 * THREE.MathUtils.clamp((this.adaptK - 0.7) / 0.3, 0, 1);
      this.uWinBounce.value.copy(sky).add(snow).multiplyScalar(bounceF * (0.08 + 0.92 * openFrac));
      this.uNeonOn.value = bz * adapt;
      this.uBeamGain.value = this.adaptK;
    }
    // station / tunnel / chalet lamps sweeping past the glass
    const fl = U.uWindowFlash.value;
    this.uWindowSky.value.r += fl.r * 0.9;
    this.uWindowSky.value.g += fl.g * 0.9;
    this.uWindowSky.value.b += fl.b * 0.9;

    // candle: eases up when lit (wick catching), snaps out when blown
    const dt = Math.min(0.1, Math.max(0, s.dt));
    this.lit = this.lighting !== 'off' ? Math.min(1, this.lit + dt / 0.7) : Math.max(0, this.lit - dt / 0.07);
    const lit = this.lit * this.lit * (3 - 2 * this.lit);
    const t = s.time, j = 3.7;
    // flicker: slow breathing + quick gutter, plus a rare draught dip
    const n = vnoise(t * 2.1 + j, j, 61) * 0.6 + vnoise(t * 9.7 + j, j + 3, 62) * 0.4;
    const draught = Math.max(0, vnoise(t * 0.35 + j, 7, 63) - 0.72) * 1.2;
    // layered organic flicker (slow breathing + two faster sines + noise), never a strobe; a smoothed copy drives
    // the wax glow and the halo so they lag the flame slightly, like real light soaking into wax
    const k = 0.82 + 0.22 * n + 0.04 * Math.sin(t * 5.3) + 0.025 * Math.sin(t * 11.7 + 1.1) - draught;
    this.kS += (k - this.kS) * (1 - Math.exp(-dt / 0.09));
    // fixtures (Candlelight / Dim / Bright) ease over ~0.6 s; in candle mode the faint lamps breathe with the flame
    this.heritage.update(dt, this.root.matrixWorld, 0.9 + 0.1 * (0.8 + 0.3 * vnoise(t * 1.3 + j, 2, 65) + 0.15 * Math.sin(t * 2.7)));
    const hc = this.heritage.cur;
    // our window as a light source for the snow / tunnel wall outside, on the same scale as the other compartments
    // (≈ 0.9 on average): candle ≈ 0.27, dim ≈ 0.75, bright ≈ 1.4, off 0; the roller blind is applied in the shader
    U.uOurSpill.value = 0.15 * lit + 0.3 * hc.linen + 0.35 * hc.pleat + 0.25 * hc.pendant + 0.12 * hc.fill;
    U.uOurBlind.value = Math.max(0, Math.min(1, this.blindNow));
    const L = this.lights[0];
    L.intensity = this.lampBase[0] * k * lit;
    this.flame.visible = lit > 0.02;
    const grow = 0.55 + 0.45 * lit;
    this.flame.scale.set(grow, (0.88 + 0.25 * n - draught * 0.4) * lit, grow);
    // sway is applied in the vertex shader (anchored at the wick), so the flame bends instead of sliding
    const sx = (n - 0.5) * 0.006 + draught * 0.008, sz = (vnoise(t * 3.3 + j, 9, 64) - 0.5) * 0.004;
    (this.flameMat.uniforms.uSway.value as THREE.Vector2).set(sx, sz);
    this.flameMat.uniforms.uLevel.value = 0.9 + 0.1 * k;
    this.flame.position.copy(this.flameBase);
    // the light breathes by a few millimetres with the flame, so its soft shadows move very slightly
    L.position.set(this.lightBase.x + sx * 0.5, this.lightBase.y + (n - 0.5) * 0.003, this.lightBase.z + sz * 0.5);
    this.wax.emissiveIntensity = 0.55 * this.kS * lit;
    this.halo.visible = lit > 0.02;
    (this.halo.material as THREE.SpriteMaterial).opacity = 0.2 * this.kS * lit;
    this.uWarmBounce.value.copy(this.bounce).multiplyScalar(k * lit);
    for (const [m, base] of this.envMats) m.envMapIntensity = base * (0.06 + 0.69 * lit + 0.35 * Math.min(1, hc.fill));   // the env is a candle-lit room: no phantom candle in the varnish once it's out
    this.uReflGain.value = this.heritage.uReflGain.value;
    this.uLampI.value[0] = 0.7 * k * lit;
    L.getWorldPosition(this.uLampW.value[0]);

    // smoke wisp + dying ember after blowing out
    if (this.outAge >= 0) this.outAge += dt;
    const age = this.outAge;
    this.smoke.visible = age >= 0 && age < 4.4;
    this.uSmokeAge.value = Math.max(0, age);
    const em = age >= 0 ? Math.max(0, 1 - age / 2.4) : 0;
    this.ember.visible = em > 0.01;
    (this.ember.material as THREE.MeshBasicMaterial).color.setRGB(1, 0.3, 0.06).multiplyScalar(6 * em * em * (0.75 + 0.5 * n));
    if (age > 4.5) this.outAge = -1;
  }
}
