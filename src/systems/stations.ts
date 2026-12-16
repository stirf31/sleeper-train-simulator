import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { placePieces, type Kit as KitData } from './kit';
import { windowPlane } from '../shaders/interiorWindow';
import { mulberry32 } from '../core/random';
import { terrainHeight } from '../core/terrain';

/**
 * Rural Hokkaido stations (Showa-era timber, JR Hokkaido signage), three variants built per station event:
 *  A  whistle-stop: short platform, small timber shelter, one lamp, signboard — the train runs through
 *  B  staffed rural station: clapboard station house with corrugated roof and snow overhang, gabled porch on the
 *     road side, timber canopy with knee braces over the platform, recessed lamps, vending machine, daruma stove,
 *     timetable, benches, tubular fence, icicles — the train stops
 *  C  passing loop: B plus a siding on the far side with an opposite platform, a covered footbridge and a parked
 *     cream-and-green railcar with lit windows — the train stops
 *
 * Budget: every station is 4 draws — one vertex-coloured lit mesh (world material: track bend, snow on upward
 * faces, light pools), one vertex-coloured glow mesh (HDR colours: lamps, door grids, vending machine face, stove),
 * one fake-interior window mesh, one signboard. Lights go into the shared pools (returned as `lights`).
 *
 * Local frame: track along z (train travels toward −z), our line at x = 0, platform on +x (our window side).
 */

export type StationVariant = 'A' | 'B' | 'C';

export interface StationName { kanji: string; kana: string; romaji: string }

/** Fictional Hokkaido-style names (hand-checked kanji / kana / romaji), in line order. */
export const STATION_NAMES: StationName[] = [
  { kanji: '白樺沢', kana: 'しらかばざわ', romaji: 'Shirakabazawa' },
  { kanji: '上幌内', kana: 'かみほろない', romaji: 'Kami-Horonai' },
  { kanji: '北朱鞠', kana: 'きたしゅまり', romaji: 'Kita-Shumari' },
  { kanji: '雪見台', kana: 'ゆきみだい', romaji: 'Yukimidai' },
  { kanji: '音威里', kana: 'おといり', romaji: 'Otoiri' },
  { kanji: '奥鳥沼', kana: 'おくとりぬま', romaji: 'Okutorinuma' },
  { kanji: '東仁別', kana: 'ひがしにべつ', romaji: 'Higashi-Nibetsu' },
  { kanji: '中雪別', kana: 'なかゆきべつ', romaji: 'Naka-Yukibetsu' },
  { kanji: '鶴見沢', kana: 'つるみざわ', romaji: 'Tsurumizawa' },
  { kanji: '南樽美', kana: 'みなみたるみ', romaji: 'Minami-Tarumi' },
  { kanji: '星ヶ原', kana: 'ほしがはら', romaji: 'Hoshigahara' },
  { kanji: '熊ノ沢', kana: 'くまのさわ', romaji: 'Kumanosawa' },
  { kanji: '霧立', kana: 'きりたち', romaji: 'Kiritachi' },
  { kanji: '新雪原', kana: 'しんゆきはら', romaji: 'Shin-Yukihara' },
  { kanji: '美幌沢', kana: 'びほろざわ', romaji: 'Bihorozawa' },
  { kanji: '北見台', kana: 'きたみだい', romaji: 'Kitamidai' },
];

export interface StationLight { x: number; y: number; z: number; r: number; c: THREE.Color; k: number }

export interface BuiltStation {
  group: THREE.Group;
  lights: StationLight[];
  variant: StationVariant;
  /** Lateral extent of the far-side works (poles must clear it), or 0. */
  farSide: number;
  /** Half length of the platform / works along the line (m). */
  half: number;
  dispose(): void;
}

export interface StationMaterials {
  solid: THREE.Material; glow: THREE.Material; windows: THREE.Material; board: (t: THREE.Texture) => THREE.Material;
  /** Near-track kit (public/kit/rail-near) and its triplanar material, once loaded: edge coping, tactile tiles,
   *  fence, lamps and benches are built from bevelled Blender pieces instead of boxes. */
  kit?: { kit: KitData; material: THREE.Material } | null;
}

// ---------------------------------------------------------------- geometry helpers (vertex colours)

const C = new THREE.Color();
export type Paint = THREE.ColorRepresentation | ((p: THREE.Vector3, n: THREE.Vector3) => THREE.Color);

export function colour(g: THREE.BufferGeometry, c: Paint) {
  const ng = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(ng.attributes)) if (!['position', 'normal'].includes(k)) ng.deleteAttribute(k);
  const p = ng.getAttribute('position') as THREE.BufferAttribute, n = ng.getAttribute('normal') as THREE.BufferAttribute;
  const a = new Float32Array(p.count * 3), vp = new THREE.Vector3(), vn = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    if (typeof c === 'function') { vp.fromBufferAttribute(p, i); vn.fromBufferAttribute(n, i); c(vp, vn).toArray(a, i * 3); }
    else C.set(c).toArray(a, i * 3);
  }
  ng.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return ng;
}

export class Kit {
  parts: THREE.BufferGeometry[] = [];
  /** Blender kit pieces: [name, matrix]; null when the kit isn't loaded (fall back to boxes). */
  pieces: [string, THREE.Matrix4][] | null = null;
  piece(name: string, x: number, y: number, z: number) { this.pieces?.push([name, new THREE.Matrix4().makeTranslation(x, y, z)]); }
  glow: THREE.BufferGeometry[] = [];
  wins: THREE.BufferGeometry[] = [];
  /** Axis box by its min / max corners. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: Paint) {
    this.parts.push(colour(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), c));
  }
  geo(g: THREE.BufferGeometry, c: Paint) { this.parts.push(colour(g, c)); }
  /** Emissive box (HDR linear colour). */
  lit(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: THREE.Color) {
    this.glow.push(colour(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), c));
  }
  /** A beam between two points (square section). */
  beam(a: THREE.Vector3, b: THREE.Vector3, s: number, c: Paint) {
    const d = b.clone().sub(a), L = d.length();
    const g = new THREE.BoxGeometry(s, L, s);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    this.parts.push(colour(g, c));
  }
  /** Mono-pitch or gable roof plane: a slab from the eave line (x0,y0) to (x1,y1), along z0..z1, with a snow pillow. */
  roof(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, t: number, snow: number, roofCol: Paint, rnd: () => number, icicles = true) {
    const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy), ang = Math.atan2(dy, dx);
    const zl = z1 - z0, zc = (z0 + z1) / 2;
    const slab = new THREE.BoxGeometry(L, t, zl).rotateZ(ang).translate((x0 + x1) / 2, (y0 + y1) / 2, zc);
    this.geo(slab, roofCol);
    if (snow > 0) {
      // the pillow: a thick, slightly overhanging layer with a rounded roll hanging past the eave
      let nx = -Math.sin(ang), ny = Math.cos(ang);
      if (ny < 0) { nx = -nx; ny = -ny; }                         // the pillow always sits on top
      const off = t / 2 + snow / 2;
      const pil = new THREE.BoxGeometry(L + 0.12, snow, zl - 0.15).rotateZ(ang).translate((x0 + x1) / 2 + nx * off, (y0 + y1) / 2 + ny * off, zc);
      this.geo(pil, SNOW);
      const ex = -Math.cos(ang) * 0.1, ey = -Math.sin(ang) * 0.1;   // a little past the eave (x0, y0), away from the ridge
      const roll = new THREE.CylinderGeometry(snow * 0.62, snow * 0.62, zl - 0.3, 8, 1).rotateX(Math.PI / 2)
        .translate(x0 + ex + nx * (off - snow * 0.15), y0 + ey + ny * (off - snow * 0.15) - snow * 0.25, zc);
      this.geo(roll, SNOW);
      if (icicles) this.icicles(x0 + ex * 1.2, y0 - snow * 0.4, z0 + 0.2, z1 - 0.2, rnd);
    }
  }
  /** A fringe of icicles hanging from an eave line. */
  icicles(x: number, y: number, z0: number, z1: number, rnd: () => number) {
    for (let z = z0; z < z1; z += 0.12 + rnd() * 0.35) {
      if (rnd() < 0.3) continue;
      const len = 0.06 + Math.pow(rnd(), 2.2) * 0.55;
      const cone = new THREE.ConeGeometry(0.012 + len * 0.05, len, 4, 1).rotateX(Math.PI).translate(x + (rnd() - 0.5) * 0.04, y - len / 2, z);
      this.geo(cone, ICE);
    }
  }
  window(w: number, h: number, c: THREE.Vector3, facing: 'px' | 'nx' | 'pz' | 'nz', id: number) { this.wins.push(windowPlane(w, h, c, facing, id, 3)); }
  /** Build with `fn` in a scratch kit and lift / lower everything by dy (buildings sat on the real ground). */
  shifted(dy: number, fn: (k: Kit) => void) {
    const t = new Kit();
    if (this.pieces) t.pieces = [];
    fn(t);
    if (this.pieces && t.pieces) for (const [n, m] of t.pieces) this.pieces.push([n, new THREE.Matrix4().makeTranslation(0, dy, 0).multiply(m)]);
    for (const g of t.parts) this.parts.push(g.translate(0, dy, 0));
    for (const g of t.glow) this.glow.push(g.translate(0, dy, 0));
    for (const g of t.wins) this.wins.push(g.translate(0, dy, 0));
  }
  /** Build with `fn` in a scratch kit, mirror it across x = 0 (far side of the line) and keep the winding. */
  mirrored(fn: (k: Kit) => void) {
    const t = new Kit();
    if (this.pieces) t.pieces = [];
    fn(t);
    if (this.pieces && t.pieces) for (const [n, m] of t.pieces) this.pieces.push([n, new THREE.Matrix4().makeScale(-1, 1, 1).multiply(m)]);
    const flip = (g: THREE.BufferGeometry) => {
      g.scale(-1, 1, 1);
      for (const name of Object.keys(g.attributes)) {
        const a = g.getAttribute(name) as THREE.BufferAttribute, n = a.itemSize, arr = a.array as Float32Array;
        for (let i = 0; i < a.count; i += 3) for (let c = 0; c < n; c++) {
          const j = (i + 1) * n + c, k2 = (i + 2) * n + c, tmp = arr[j]; arr[j] = arr[k2]; arr[k2] = tmp;
        }
      }
      return g;
    };
    for (const g of t.parts) this.parts.push(flip(g));
    for (const g of t.glow) this.glow.push(flip(g));
  }
}

// palette (linear-ish sRGB picks; the world material lights them)
const SNOW = '#e6ecf5';
const ICE = '#c3d4e6';
const TIMBER = '#3b2a1e';
const TIMBER_DK = '#2a1e15';
const POST = '#2c241e';
const ROOF = '#3d4247';
const STONE = '#6e6b66';
const CONCRETE = '#86827b';
const TACTILE = '#d1a733';
const FENCE = '#7f8790';

const clapboard = (base: string) => (p: THREE.Vector3) => C.set(base).multiplyScalar(0.78 + 0.22 * (0.5 + 0.5 * Math.sin(p.y * 2 * Math.PI / 0.19)) * (0.9 + 0.1 * Math.sin(p.z * 3.7 + p.x)));
const corrugated = (p: THREE.Vector3) => C.set(ROOF).multiplyScalar(0.82 + 0.18 * Math.abs(Math.sin(p.z * Math.PI / 0.09)));
const stonework = (p: THREE.Vector3) => {
  const row = Math.floor(p.y / 0.32), col = Math.floor((p.z + (row % 2) * 0.3) / 0.6);
  const h = Math.sin(row * 12.9898 + col * 78.233) * 43758.5453;
  const v = 0.75 + 0.25 * (h - Math.floor(h));
  const joint = Math.min(Math.abs(p.y / 0.32 - Math.round(p.y / 0.32)), Math.abs((p.z + (row % 2) * 0.3) / 0.6 - Math.round((p.z + (row % 2) * 0.3) / 0.6))) < 0.04;
  return C.set(STONE).multiplyScalar(joint ? 0.55 : v);
};

const WARM = new THREE.Color(1.0, 0.72, 0.42);
const LAMP_GLOW = WARM.clone().multiplyScalar(9);
const DOOR_GLOW = new THREE.Color('#ffcf86').convertSRGBToLinear().multiplyScalar(1.15);
const VEND_GLOW = new THREE.Color(0.85, 0.95, 1.0).multiplyScalar(3.2);
const VEND_LIGHT = new THREE.Color(0.75, 0.9, 1.0);

// ---------------------------------------------------------------- the pieces

/** Stone-faced platform (top at y = 0.98), snow-dusted surface, trodden path, yellow tactile strip. */
function platform(k: Kit, x0: number, x1: number, half: number, far = false) {
  const edge = far ? x1 : x0;
  k.box(x0, -1.6, -half, x1, 0.9, half, stonework);
  k.box(x0 + 0.02, 0.9, -half, x1 - 0.02, 0.98, half, CONCRETE);
  // snow on the surface, thinner along the trodden line near the edge
  const walk = far ? edge - 1.0 : edge + 1.0;
  k.box(x0 + 0.04, 0.98, -half + 0.1, x1 - 0.04, 1.02, half - 0.1, (p) => C.set(SNOW).multiplyScalar(Math.abs(p.x - walk) < 0.6 ? 0.72 : 0.92));
  const tx = far ? edge - 0.65 : edge + 0.65;
  if (k.pieces && !far) {
    // bevelled precast coping units (2.5 m) and 300 mm warning tiles (2.4 m runs) from the Blender kit
    for (let z = -half + 1.25; z <= half - 1.25 + 1e-6; z += 2.5) k.piece('coping', edge, 0, z);
    for (let z = -half + 1.6; z <= half - 1.6 + 1e-6; z += 2.4) k.piece('tactile', tx - 0.15, 0, z);
    return;
  }
  k.box(tx - 0.15, 1.02, -half + 0.4, tx + 0.15, 1.035, half - 0.4, (p) => C.set(TACTILE).multiplyScalar(0.85 + 0.15 * (Math.sin(p.z * 31) > 0 ? 1 : 0)));
  // edge coping
  k.box(far ? edge - 0.22 : edge, 0.96, -half, far ? edge : edge + 0.22, 1.03, half, '#a19c93');
}

/** Tubular steel safety fence along the back of a platform (snow caps from the world material). */
function fence(k: Kit, x: number, half: number, gapZ?: [number, number]) {
  if (k.pieces) {
    // tubular bays (post + two rails) from the kit; a closing post at each end and either side of the gap
    for (let z = -half; z + 2.4 <= half + 1e-6; z += 2.4) {
      if (gapZ && z + 2.4 > gapZ[0] && z < gapZ[1]) { k.piece('fenceEnd', x, 0, z); continue; }
      k.piece('fence', x, 0, z + 1.2);
    }
    k.piece('fenceEnd', x, 0, half);
    return;
  }
  for (let z = -half; z <= half; z += 2.4) {
    if (gapZ && z > gapZ[0] && z < gapZ[1]) continue;
    k.box(x - 0.03, 0.98, z - 0.03, x + 0.03, 2.05, z + 0.03, FENCE);
  }
  for (const y of [1.45, 2.0]) {
    if (gapZ) { k.box(x - 0.025, y - 0.025, -half, x + 0.025, y + 0.025, gapZ[0], FENCE); k.box(x - 0.025, y - 0.025, gapZ[1], x + 0.025, y + 0.025, half, FENCE); }
    else k.box(x - 0.025, y - 0.025, -half, x + 0.025, y + 0.025, half, FENCE);
  }
}

function bench(k: Kit, x: number, z: number, len = 1.8) {
  if (k.pieces && Math.abs(len - 1.8) < 0.01) { k.piece('bench', x, 0, z); return; }
  k.box(x - 0.22, 1.42, z - len / 2, x + 0.22, 1.48, z + len / 2, '#6b4a30');
  k.box(x + 0.18, 1.5, z - len / 2, x + 0.24, 1.85, z + len / 2, '#6b4a30');
  for (const dz of [-len / 2 + 0.15, len / 2 - 0.15]) k.box(x - 0.18, 1.02, z + dz - 0.03, x + 0.18, 1.42, z + dz + 0.03, '#3a2a1f');
}

/** JR Hokkaido standing signboard (two white posts), facing the track (−x). */
function signPosts(k: Kit, x: number, z: number) {
  for (const dz of [-1.2, 1.2]) k.box(x - 0.04, 1.02, z + dz - 0.04, x + 0.04, 3.1, z + dz + 0.04, '#e9e9e6');
  k.box(x + 0.01, 1.98, z - 1.25, x + 0.06, 3.08, z + 1.25, '#e9e9e6');
}

function lampPost(k: Kit, x: number, z: number, lights: StationLight[]) {
  if (k.pieces) {
    k.piece('lamp', x, 0, z);
    lights.push({ x: x - 0.72, y: 4.3, z, r: 8.5, c: WARM, k: 1.1 });
    return;
  }
  k.box(x - 0.06, 1.0, z - 0.06, x + 0.06, 4.6, z + 0.06, '#2a2c30');
  k.box(x - 0.75, 4.5, z - 0.04, x + 0.02, 4.58, z + 0.04, '#2a2c30');
  k.box(x - 0.95, 4.44, z - 0.16, x - 0.55, 4.58, z + 0.16, '#2a2c30');
  k.lit(x - 0.92, 4.4, z - 0.13, x - 0.58, 4.44, z + 0.13, LAMP_GLOW);
  lights.push({ x: x - 0.75, y: 4.3, z, r: 8.5, c: WARM, k: 1.1 });
}

function daruma(k: Kit, x: number, z: number) {
  k.geo(new THREE.CylinderGeometry(0.26, 0.3, 0.75, 12).translate(x, 1.4, z), '#1f1d1c');
  k.geo(new THREE.CylinderGeometry(0.06, 0.06, 2.4, 8).translate(x, 2.9, z), '#2c2a28');
  k.lit(x - 0.31, 1.25, z - 0.07, x - 0.29, 1.4, z + 0.07, new THREE.Color(1.0, 0.42, 0.1).multiplyScalar(4));
}

function vending(k: Kit, x: number, z: number, lights: StationLight[]) {
  // body, then the lit display face toward the track (−x) with a dark product window band and slot strip
  k.box(x, 1.0, z - 0.5, x + 0.75, 2.85, z + 0.5, '#e8ecef');
  k.lit(x - 0.012, 1.95, z - 0.42, x, 2.75, z + 0.42, VEND_GLOW);
  k.lit(x - 0.012, 1.25, z - 0.42, x, 1.85, z + 0.42, VEND_GLOW.clone().multiplyScalar(0.45));
  k.box(x - 0.02, 1.88, z - 0.42, x - 0.005, 1.93, z + 0.42, '#3a3f45');
  lights.push({ x: x - 0.6, y: 1.9, z, r: 4.2, c: VEND_LIGHT, k: 0.9 });
}

function timetable(k: Kit, x: number, y: number, z: number) {
  k.box(x - 0.03, y, z - 0.55, x, y + 0.9, z + 0.55, (p) => C.set('#ece8df').multiplyScalar(Math.abs(((p.y - y) * 9) % 1 - 0.5) < 0.06 ? 0.55 : 1));
  k.box(x - 0.05, y - 0.04, z - 0.6, x - 0.02, y + 0.94, z + 0.6, TIMBER_DK);
}

/** Timber shelter (variant A): open front toward the track, mono-pitch roof sloping back. */
function shelter(k: Kit, x0: number, z: number, rnd: () => number, lights: StationLight[]) {
  const w = 2.4, len = 3.6, x1 = x0 + w;
  k.box(x1 - 0.1, 1.0, z - len / 2, x1, 3.2, z + len / 2, clapboard(TIMBER));
  for (const dz of [-len / 2, len / 2]) k.box(x0 + 0.4, 1.0, z + dz - 0.05, x1, 3.0, z + dz + 0.05, clapboard(TIMBER));
  for (const dz of [-len / 2, len / 2]) k.box(x0 - 0.06, 1.0, z + dz - 0.06, x0 + 0.06, 3.3, z + dz + 0.06, POST);
  k.roof(x0 - 0.45, 3.45, x1 + 0.3, 3.15, z - len / 2 - 0.3, z + len / 2 + 0.3, 0.08, 0.28, corrugated, rnd);
  bench(k, x1 - 0.45, z, 2.6);
  k.lit(x0 + 0.9, 3.2, z - 0.15, x0 + 1.2, 3.24, z + 0.15, LAMP_GLOW.clone().multiplyScalar(0.7));
  lights.push({ x: x0 + 1.0, y: 3.0, z, r: 6, c: WARM, k: 0.8 });
}

/**
 * Station house + platform canopy (variants B, C). The house stands behind the platform (x ≥ hx0), its long side to
 * the track; the canopy runs from the house wall out over the platform on timber posts with knee braces.
 */
function stationHouse(k: Kit, hx0: number, z0: number, z1: number, rnd: () => number, lights: StationLight[], base: number) {
  const D = 7.2, hx1 = hx0 + D, eave = 3.55, ridge = 5.4, zc = (z0 + z1) / 2;
  // stone plinth down into the snow, walls (dark clapboard), white trim band under the eaves
  k.box(hx0 - 0.15, base - 2.5, z0 - 0.15, hx1 + 0.15, 1.02, z1 + 0.15, stonework);
  k.box(hx0, 1.02, z0, hx1, eave, z1, clapboard(TIMBER));
  k.box(hx0 - 0.02, eave - 0.35, z0 - 0.02, hx1 + 0.02, eave - 0.2, z1 + 0.02, '#d9d3c6');
  // gable ends
  for (const z of [z0, z1]) {
    const s = new THREE.Shape([new THREE.Vector2(hx0, eave), new THREE.Vector2(hx1, eave), new THREE.Vector2((hx0 + hx1) / 2, ridge)]);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: false }).translate(0, 0, z === z0 ? z0 : z1 - 0.12);
    k.geo(g, clapboard(TIMBER));
  }
  // corrugated gable roof (ridge along the line) with snow-guard rails, pillows and icicles
  const xm = (hx0 + hx1) / 2;
  k.roof(hx0 - 0.55, eave - 0.3, xm, ridge + 0.1, z0 - 0.5, z1 + 0.5, 0.1, 0.42, corrugated, rnd);
  k.roof(hx1 + 0.55, eave - 0.3, xm, ridge + 0.1, z0 - 0.5, z1 + 0.5, 0.1, 0.42, corrugated, rnd);
  for (const sx of [-1, 1]) {
    const gx = sx < 0 ? hx0 + 0.3 : hx1 - 0.3, gy = eave + 0.25;
    k.box(gx - 0.02, gy, z0 - 0.4, gx + 0.02, gy + 0.18, z1 + 0.4, '#50565c');
  }
  // chimney (stove flue), with a snow cap from the material
  k.box(xm + 1.2, ridge - 0.6, zc + 3.1, xm + 1.6, ridge + 1.0, zc + 3.5, '#4a4744');

  // track-side facade: glazed sliding doors (lit grid), multipane windows, timetable, stove, vending machine
  const fx = hx0 - 0.01;
  slidingDoors(k, fx, zc, 4, -1);
  let id = 1700 + Math.floor(rnd() * 200);
  for (const wz of [zc - 5.2, zc - 3.2, zc + 3.2, zc + 5.2]) {
    if (wz < z0 + 0.8 || wz > z1 - 0.8) continue;
    k.window(1.45, 1.25, new THREE.Vector3(fx - 0.02, 2.2, wz), 'nx', id++);
    k.box(fx - 0.07, 1.5, wz - 0.8, fx - 0.01, 1.56, wz + 0.8, '#d9d3c6');
  }
  timetable(k, fx - 0.02, 1.65, zc - 2.4);
  // road side: a projecting gabled entrance porch with a warm lamp over the door, and windows
  const px = hx1, pw = 2.6, pd = 1.9;
  k.box(px, 1.02, zc - pw / 2, px + pd, 3.1, zc + pw / 2, clapboard(TIMBER));
  k.roof(px + pd + 0.35, 2.95, px + pd + 0.35, 2.95, zc - pw / 2 - 0.35, zc, 0.08, 0, corrugated, rnd, false);
  for (const sz of [-1, 1]) {
    const z = sz < 0 ? zc - pw / 2 - 0.35 : zc + pw / 2 + 0.35;
    const g = new THREE.BoxGeometry(pd + 0.7, 0.08, Math.hypot(pw / 2 + 0.35, 0.95)).rotateX(sz * Math.atan2(0.95, pw / 2 + 0.35))
      .translate(px + pd / 2 + 0.1, 3.45, (z + zc) / 2);
    k.geo(g, corrugated);
    const sn = new THREE.BoxGeometry(pd + 0.6, 0.22, Math.hypot(pw / 2 + 0.35, 0.95) - 0.1).rotateX(sz * Math.atan2(0.95, pw / 2 + 0.35))
      .translate(px + pd / 2 + 0.1, 3.6, (z + zc) / 2);
    k.geo(sn, SNOW);
  }
  slidingDoors(k, px + pd + 0.01, zc, 2, 1);
  k.lit(px + pd + 0.05, 2.75, zc - 0.12, px + pd + 0.2, 2.85, zc + 0.12, LAMP_GLOW.clone().multiplyScalar(0.6));
  lights.push({ x: px + pd + 0.6, y: 2.6, z: zc, r: 6, c: WARM, k: 0.8 });
  for (const wz of [zc - 5, zc + 5]) if (wz > z0 + 0.8 && wz < z1 - 0.8) k.window(1.3, 1.15, new THREE.Vector3(hx1 + 0.02, 2.2, wz), 'px', id++);
}

/**
 * Glazed timber sliding doors on a wall at x (facing −x when side = −1, +x when +1): a wood kick panel, warm frosted
 * glass above divided by real mullions and transoms (geometry, so the grid stays crisp at any distance).
 */
function slidingDoors(k: Kit, x: number, zc: number, leaves: number, side: number) {
  const lw = 0.58, w = leaves * lw, z0 = zc - w / 2, y0 = 1.02, yk = 1.6, y1 = 2.9;
  const out = side * 0.012;
  k.box(Math.min(x, x + out * 2), y0, z0, Math.max(x, x + out * 2), yk, z0 + w, '#5a3c26');
  k.lit(Math.min(x, x + out), yk, z0, Math.max(x, x + out), y1, z0 + w, DOOR_GLOW);
  const bx0 = Math.min(x + out, x + out * 4), bx1 = Math.max(x + out, x + out * 4);
  for (let i = 0; i <= leaves; i++) k.box(bx0, y0, z0 + i * lw - 0.035, bx1, y1, z0 + i * lw + 0.035, '#4a3020');
  for (let i = 0; i < leaves; i++) {
    const a = z0 + i * lw, b = a + lw;
    k.box(bx0, (yk + y1) / 2 - 0.015, a, bx1, (yk + y1) / 2 + 0.015, b, '#4a3020');
    k.box(bx0, yk + (y1 - yk) * 0.25 - 0.012, a, bx1, yk + (y1 - yk) * 0.25 + 0.012, b, '#4a3020');
    k.box(bx0, yk + (y1 - yk) * 0.75 - 0.012, a, bx1, yk + (y1 - yk) * 0.75 + 0.012, b, '#4a3020');
    k.box(bx0, yk, (a + b) / 2 - 0.012, bx1, y1, (a + b) / 2 + 0.012, '#4a3020');
  }
  k.box(bx0, y1, z0 - 0.08, bx1, y1 + 0.12, z0 + w + 0.08, '#4a3020');
}

/** Freestanding gabled canopy over the platform: two rows of timber posts with knee braces, corrugated roof. */
function platformCanopy(k: Kit, pa: number, pb: number, z0: number, z1: number, rnd: () => number, lights: StationLight[]) {
  const yE = 3.25, xm = (pa + pb) / 2, yR = yE + 0.75;
  for (let z = z0 + 0.6; z <= z1 - 0.5; z += 4.2) {
    for (const px of [pa, pb]) {
      k.box(px - 0.09, 1.0, z - 0.09, px + 0.09, yE, z + 0.09, POST);
      for (const dz of [-0.85, 0.85]) k.beam(new THREE.Vector3(px, yE - 0.8, z), new THREE.Vector3(px, yE - 0.04, z + dz), 0.075, POST);
    }
    k.beam(new THREE.Vector3(pa, yE, z), new THREE.Vector3(pb, yE, z), 0.12, POST);                 // tie beam
    k.beam(new THREE.Vector3(pa, yE - 0.7, z), new THREE.Vector3(pa + 0.7, yE, z), 0.075, POST);     // knee braces
    k.beam(new THREE.Vector3(pb, yE - 0.7, z), new THREE.Vector3(pb - 0.7, yE, z), 0.075, POST);
    k.beam(new THREE.Vector3(xm, yE, z), new THREE.Vector3(xm, yR, z), 0.09, POST);                  // king post
  }
  for (const px of [pa, pb]) k.box(px - 0.11, yE - 0.05, z0, px + 0.11, yE + 0.11, z1, POST);   // eave beams
  k.roof(pa - 0.75, yE + 0.02, xm, yR + 0.1, z0 - 0.4, z1 + 0.4, 0.08, 0.32, corrugated, rnd);
  k.roof(pb + 0.75, yE + 0.02, xm, yR + 0.1, z0 - 0.4, z1 + 0.4, 0.08, 0.32, corrugated, rnd);
  for (let z = z0 + 2.7; z <= z1 - 2; z += 4.2) {
    k.lit(xm - 0.2, yE + 0.08, z - 0.18, xm + 0.2, yE + 0.12, z + 0.18, LAMP_GLOW.clone().multiplyScalar(0.8));
    if (Math.round((z - z0) / 4.2) % 2 === 0) lights.push({ x: xm, y: yE - 0.1, z, r: 7.5, c: WARM, k: 1.05 });
  }
}

/** Rails + sleepers + ballast for a siding at x (straight in station space; the world material bends it). */
function siding(k: Kit, x: number, half: number, y: number) {
  // its own ballast bank (rising out of the snow wherever the ground beside the line is higher than the main track)
  k.box(x - 1.6, y - 1.6, -half, x + 1.6, y, half, (p) => C.set('#6c6965').multiplyScalar(0.8 + 0.2 * Math.sin(p.z * 7.3 + p.x * 3.1)));
  for (let z = -half + 0.3; z < half; z += 0.65) k.box(x - 1.0, y - 0.02, z - 0.1, x + 1.0, y + 0.1, z + 0.1, '#4a3d33');
  for (const s of [-0.533, 0.533]) k.box(x + s - 0.035, y + 0.1, -half, x + s + 0.035, y + 0.23, half, '#5b5752');
  k.box(x - 0.45, y, -half, x + 0.45, y + 0.09, half, SNOW);
  // buffer stops at both ends
  for (const z of [-half + 0.4, half - 0.4]) k.box(x - 0.9, y + 0.1, z - 0.25, x + 0.9, y + 1.1, z + 0.25, (p) => C.set(Math.sin(p.x * 9) > 0 ? '#d8c23a' : '#2a2a2a'));
}

/** Covered footbridge over both tracks at z, from tower x0 (+x, behind our platform) to x1 (−x). */
function footbridge(k: Kit, x0: number, x1: number, z: number, rnd: () => number) {
  const deck = 6.4, w = 2.0;
  for (const tx of [x0, x1]) {
    // stair tower: closed timber box with a stair inside; mono roof
    const a = tx - 1.1, b = tx + 1.1;
    k.box(a, 1.0, z - w / 2 - 3.6, b, deck + 2.4, z - w / 2, clapboard('#4a4f55'));
    k.roof(a - 0.25, deck + 2.6, b + 0.25, deck + 2.6, z - w / 2 - 3.8, z - w / 2 + 0.1, 0.08, 0.3, corrugated, rnd, false);
  }
  // deck + walls + roof spanning the tracks
  k.box(x1, deck - 0.25, z - w / 2, x0, deck, z + w / 2, '#55585c');
  for (const s of [-1, 1]) k.box(x1, deck, z + s * w / 2 - 0.06, x0, deck + 2.1, z + s * w / 2 + 0.06, (p) => C.set('#d3d6d8').multiplyScalar(p.y > deck + 1.1 && p.y < deck + 1.8 && Math.abs(((p.x - x1) / 1.4) % 1 - 0.5) < 0.38 ? 0.25 : 1));
  k.roof(x1 - 0.2, deck + 2.4, x0 + 0.2, deck + 2.4, z - w / 2 - 0.25, z + w / 2 + 0.25, 0.08, 0.25, corrugated, rnd, false);
  // a warm strip of light inside the gallery
  k.lit(x1 + 0.3, deck + 1.98, z - 0.1, x0 - 0.3, deck + 2.02, z + 0.1, LAMP_GLOW.clone().multiplyScalar(0.25));
}

/** KiHa 40-style diesel railcar (cream with a green band), lit windows; on the siding at x, centred at z. */
function railcar(k: Kit, x: number, z: number, idBase: number, ry: number) {
  const L = 20.8, W = 2.9, y0 = ry + 0.25, y1 = ry + 3.85, z0 = z - L / 2, z1 = z + L / 2;
  k.box(x - W / 2, y0 + 0.9, z0, x + W / 2, y1, z1, (p) => {
    const y = p.y;
    if (y > ry + 1.95 && y < ry + 2.2) return C.set('#2f9a52');          // green band
    if (y > ry + 3.5) return C.set('#cfcfca');                            // roof
    return C.set('#e9e3d2');                                              // cream body
  });
  k.box(x - W / 2 + 0.2, y0, z0 + 1.5, x + W / 2 - 0.2, y0 + 0.95, z1 - 1.5, '#2b2b2c');   // bogies / underframe
  k.box(x - 0.5, y1, z0 + 6, x + 0.5, y1 + 0.35, z0 + 9, '#b8b8b2');                         // roof gear
  k.box(x - W / 2 + 0.1, y1 - 0.02, z0 + 0.2, x + W / 2 - 0.1, y1 + 0.12, z1 - 0.2, SNOW);    // snow on the roof
  // side windows (fake interiors) on the side facing our train (+x), and headlights at the front end (−z)
  let id = idBase;
  for (let wz = z0 + 2.2; wz < z1 - 2; wz += 1.65) k.window(1.15, 0.85, new THREE.Vector3(x + W / 2 + 0.01, ry + 2.75, wz), 'px', id++);
  for (const sx of [-0.85, 0.85]) k.lit(x + sx - 0.14, ry + 3.35, z0 - 0.02, x + sx + 0.14, ry + 3.55, z0, new THREE.Color(1.0, 0.92, 0.75).multiplyScalar(6));
  k.lit(x - 0.55, ry + 2.4, z0 - 0.015, x + 0.55, ry + 3.15, z0 - 0.005, DOOR_GLOW.clone().multiplyScalar(0.6));   // cab
  // snowplough skirt
  k.box(x - 1.3, y0, z0 - 0.35, x + 1.3, y0 + 0.9, z0, '#2d2d2e');
}

// ---------------------------------------------------------------- signboard

export function signboardTexture(name: StationName, prev: StationName, next: StationName, num: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 440;
  const x = c.getContext('2d')!;
  const jp = '"Hiragino Sans", "Noto Sans CJK JP", "Noto Sans JP", "Yu Gothic", "Meiryo", sans-serif';
  x.fillStyle = '#f7f6f1'; x.fillRect(0, 0, 1024, 440);
  x.strokeStyle = '#c9c9c4'; x.lineWidth = 10; x.strokeRect(5, 5, 1014, 430);
  x.fillStyle = '#111'; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  // hiragana (big), kanji
  x.font = `bold 128px ${jp}`;
  const kana = name.kana.split('').join(name.kana.length <= 4 ? ' ' : ' ');
  x.fillText(kana, 512, 160, 900);
  x.font = `500 58px ${jp}`;
  x.fillText(name.kanji, 512, 236);
  // station number badge
  x.beginPath(); x.arc(930, 70, 44, 0, Math.PI * 2); x.fillStyle = '#fff'; x.fill();
  x.lineWidth = 6; x.strokeStyle = '#2f9a52'; x.stroke();
  x.fillStyle = '#2f9a52'; x.font = `bold 40px Helvetica, Arial, sans-serif`;
  x.fillText(`H${String(num).padStart(2, '0')}`, 930, 85);
  // green band with arrow tips and the romaji name
  const y0 = 262, y1 = 326;
  x.fillStyle = '#2f9a52';
  x.beginPath(); x.moveTo(40, (y0 + y1) / 2); x.lineTo(90, y0); x.lineTo(934, y0); x.lineTo(984, (y0 + y1) / 2); x.lineTo(934, y1); x.lineTo(90, y1); x.closePath(); x.fill();
  x.fillStyle = '#fff'; x.font = `bold 46px Helvetica, Arial, sans-serif`;
  x.fillText(name.romaji, 512, 310);
  // neighbours: kana and romaji under the ends of the band
  x.fillStyle = '#111';
  x.textAlign = 'left'; x.font = `500 36px ${jp}`; x.fillText(prev.kana, 60, 372);
  x.font = `28px Helvetica, Arial, sans-serif`; x.fillText(prev.romaji, 60, 410);
  x.textAlign = 'right'; x.font = `500 36px ${jp}`; x.fillText(next.kana, 964, 372);
  x.font = `28px Helvetica, Arial, sans-serif`; x.fillText(next.romaji, 964, 410);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------- assembly

/** Highest terrain under a footprint (station-local x range, at track coordinate u ± half). */
function groundMax(x0: number, x1: number, u: number, half: number) {
  let m = -10;
  for (let x = x0; x <= x1; x += 1.5) for (let z = -half; z <= half; z += 3) m = Math.max(m, terrainHeight(x, u - z));
  return m;
}

export function buildHokkaidoStation(
  variant: StationVariant, seed: number, u: number,
  name: StationName, prev: StationName, next: StationName, num: number, mats: StationMaterials,
): BuiltStation {
  const rnd = mulberry32(seed | 0);
  const k = new Kit();
  if (mats.kit) k.pieces = [];
  const lights: StationLight[] = [];
  const P0 = 1.72;                                      // platform edge (same clearance as the old station)
  let half: number, farSide = 0;

  if (variant === 'A') {
    half = 19;
    platform(k, P0, P0 + 3.0, half);
    fence(k, P0 + 2.95, half, [-3.0, 3.0]);
    shelter(k, P0 + 2.2, 1.0 + rnd() * 2, rnd, lights);
    k.box(P0 + 3.0, -1.6, -2.2, P0 + 5.0, 0.98, 4.2, stonework);                     // the pad the shelter stands on
    k.box(P0 + 3.0, 0.98, -2.2, P0 + 5.0, 1.02, 4.2, SNOW);
    lampPost(k, P0 + 1.9, -9, lights);
    signPosts(k, P0 + 2.4, -12);
  } else {
    half = variant === 'C' ? 55 : 45;
    const pw = 4.1;                                     // platform width
    platform(k, P0, P0 + pw, half);
    // the station house stands back across a snowy forecourt (the Alongside camera rides at x ≈ 10), facing the line
    const hx0 = 12.4;
    const hz0 = -8 - rnd() * 4, hz1 = hz0 + 16 + rnd() * 5, hzc = (hz0 + hz1) / 2;
    const base = groundMax(hx0, hx0 + 9, u, 12);
    k.box(P0 + pw, -1.6, hzc - 1.0, hx0, Math.max(base + 0.08, -0.4), hzc + 1.0, (p) => C.set(SNOW).multiplyScalar(0.78 + 0.05 * Math.sin(p.x * 5)));   // trodden path
    // the house sits on the real ground: a low stone plinth (its floor ~35 cm up), not on a platform-high block
    const dy = base + 0.35 - 1.02;
    const houseLights: StationLight[] = [];
    k.shifted(dy, (h) => stationHouse(h, hx0, hz0, hz1, rnd, houseLights, 1.02 - 0.35));
    for (const l of houseLights) lights.push({ ...l, y: l.y + dy });
    // the canopy covers the platform; under it benches, the daruma stove, timetable and the vending machine
    const cz0 = -14 - rnd() * 4, cz1 = 12 + rnd() * 6;
    platformCanopy(k, P0 + 1.05, P0 + pw - 0.35, cz0, cz1, rnd, lights);
    fence(k, P0 + pw - 0.05, half, [hzc - 1.2, hzc + 1.2]);
    for (const bz of [cz0 + 3.5, cz1 - 5]) bench(k, P0 + pw - 0.75, bz, 1.8);
    daruma(k, P0 + pw - 0.7, cz0 + 7.5);
    timetable(k, P0 + pw - 0.4, 1.7, cz1 - 8.5);
    vending(k, P0 + pw - 1.05, cz1 - 2.2, lights);
    signPosts(k, P0 + 2.1, -4);
    lampPost(k, P0 + 2.1, -half + 7, lights);
    lampPost(k, P0 + 2.1, half - 7, lights);
    if (variant === 'C') {
      // passing loop: the siding on the far side, its own platform, the footbridge and a parked railcar
      const sx = -4.3;
      const sy = Math.max(-0.25, groundMax(sx - 1.6, sx + 1.6, u, half + 25) + 0.05);
      siding(k, sx, half + 25, sy);
      // the far platform + its shelter and lamp, built as if on our side and mirrored across the line
      const fe = -(sx - 1.72);                          // its edge, mirrored (+x)
      const farLights: StationLight[] = [];
      k.mirrored((m) => {
        platform(m, fe, fe + 3.2, half - 10);
        fence(m, fe + 3.15, half - 10, [cz1 + 1.0, cz1 + 7.5]);
        shelter(m, fe + 0.6, 8, rnd, farLights);
        lampPost(m, fe + 1.9, -12, farLights);
      });
      for (const l of farLights) lights.push({ ...l, x: -l.x });
      footbridge(k, P0 + pw + 1.4, sx - 1.72 - 1.6, cz1 + 5.5, rnd);
      railcar(k, sx, -6 - rnd() * 8, 2300 + Math.floor(rnd() * 100), sy);
      farSide = sx - 1.72 - 3.4;
    }
  }

  const group = new THREE.Group();
  group.name = `station-${variant}`;
  const solid = new THREE.Mesh(mergeGeometries(k.parts), mats.solid);
  const glow = new THREE.Mesh(mergeGeometries(k.glow), mats.glow);
  group.add(solid, glow);
  let wins: THREE.Mesh | null = null;
  if (k.wins.length) { wins = new THREE.Mesh(mergeGeometries(k.wins), mats.windows); group.add(wins); }
  let kitMesh: THREE.Mesh | null = null;
  if (mats.kit && k.pieces?.length) { kitMesh = new THREE.Mesh(placePieces(mats.kit.kit, k.pieces), mats.kit.material); kitMesh.name = 'station-kit'; group.add(kitMesh); }
  // the signboard face (the posts / frame are in the solid mesh)
  const tex = signboardTexture(name, prev, next, num);
  const sb = variant === 'A' ? { x: P0 + 2.4, z: -12 } : { x: P0 + 2.1, z: -4 };
  const boardMat = mats.board(tex);
  const board = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 1.07).rotateY(-Math.PI / 2).translate(sb.x - 0.002, 2.53, sb.z), boardMat);
  group.add(board);
  for (const m of [solid, glow, wins, board, kitMesh]) if (m) { m.geometry.computeBoundingSphere(); m.frustumCulled = false; }
  return {
    group, lights, variant, farSide, half,
    dispose() {
      for (const m of [solid, glow, wins, board, kitMesh]) m?.geometry.dispose();
      tex.dispose(); boardMat.dispose();
    },
  };
}
