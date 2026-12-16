import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../../core/random';
import { Kit, type StationLight } from '../../systems/stations';
import { CORRIDOR_Y } from './dunes';

/**
 * Remote desert halts (fictional, a colonial-era desert line). Two kinds:
 *  oasis   staffed halt — the train stops: sandstone-faced platform, a plastered station house whose front is an
 *          arcade of five round arches (lanterns hung in them, a lit doorway inside), flat roof with parapet and
 *          projecting beam ends, a riveted iron water tank on a braced trestle with its spout arm toward the line,
 *          lantern posts, benches, a low mud wall, enamel nameboard; date palms around it (props layer)
 *  whistle tiny halt — the train runs through: short platform, a domed one-arch shelter, one lantern, nameboard
 *
 * 3 draws each (lit vertex-coloured, glow, nameboard). Local frame as the Hokkaido stations: track along z (train
 * travels toward −z), our line at x = 0, platform on +x (our window side), platform top y = 0.9.
 */
export type HaltKind = 'oasis' | 'whistle';

export const HALT_NAMES = [
  'Bir Ghazal', 'Wadi Sahla', 'Qarat Nura', 'Ain Zahra', 'Ras al-Rimal', 'Umm Kathib', 'Hassi Zarqa', 'Nakhlat',
  'Seif Ridge', 'Erg Tawil', 'Sabkha Wells', 'Mirage Loop', 'Khabra', 'Qasr Amber', 'Bir Lumen', 'Hamada',
];

export interface BuiltHalt {
  group: THREE.Group;
  lights: StationLight[];
  /** Palm sites (halt-local x, z) and a size factor. */
  palms: { x: number; z: number; s: number }[];
  half: number;
  dispose(): void;
}
export interface HaltMaterials { solid: THREE.Material; glow: THREE.Material; board: (t: THREE.Texture) => THREE.Material }

const C = new THREE.Color();
const GY = CORRIDOR_Y;
const PLASTER = '#a9845f', MUD = '#8c6545', SANDSTONE = '#b6855a', FLAGS = '#9a8166', WOOD = '#4a3222', IRON = '#34302d';
const WARM = new THREE.Color(1.0, 0.66, 0.34);
const LANTERN = WARM.clone().multiplyScalar(6);
const DOOR = new THREE.Color(1.0, 0.6, 0.28).multiplyScalar(0.5);

const hash = (a: number, b: number) => { const h = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return h - Math.floor(h); };
const plaster = (base: string) => (p: THREE.Vector3) => C.set(base).multiplyScalar(0.84 + 0.12 * hash(Math.floor(p.y * 2.3), Math.floor(p.z * 1.7 + p.x)) + 0.06 * Math.sin(p.y * 1.3 + p.z * 0.7));
const ashlar = (p: THREE.Vector3) => {
  const row = Math.floor(p.y / 0.42), col = Math.floor((p.z + (row % 2) * 0.39) / 0.78);
  const v = 0.78 + 0.22 * hash(row, col);
  const fy = p.y / 0.42 - row, fz = (p.z + (row % 2) * 0.39) / 0.78 - col;
  const joint = Math.min(fy, 1 - fy, fz, 1 - fz) < 0.05;
  return C.set(SANDSTONE).multiplyScalar(joint ? 0.62 : v);
};
const flags = (p: THREE.Vector3) => C.set(FLAGS).multiplyScalar(0.8 + 0.2 * hash(Math.floor(p.x / 0.9), Math.floor(p.z / 1.1)));
const riveted = (p: THREE.Vector3) => C.set(IRON).multiplyScalar(Math.abs(((p.y * 1.6) % 1) - 0.5) < 0.04 ? 1.5 : 0.85 + 0.15 * hash(Math.floor(p.y * 3), Math.floor(Math.atan2(p.z, p.x) * 6)));

/** A wall in the y–z plane (facing −x, toward the line) with round-arched openings; extruded `depth` toward +x. */
function arcadeWall(z0: number, z1: number, y0: number, y1: number, arches: number, spring: number, depth: number, x: number) {
  const s = new THREE.Shape();
  s.moveTo(z0, y0); s.lineTo(z1, y0); s.lineTo(z1, y1); s.lineTo(z0, y1); s.lineTo(z0, y0);
  const pitch = (z1 - z0) / arches, w = pitch * 0.62, r = w / 2;
  for (let i = 0; i < arches; i++) {
    const zc = z0 + pitch * (i + 0.5);
    const h = new THREE.Path();
    h.moveTo(zc - r, y0 + 0.001);
    h.lineTo(zc + r, y0 + 0.001);
    h.lineTo(zc + r, spring);
    h.absarc(zc, spring, r, 0, Math.PI, false);
    h.lineTo(zc - r, y0 + 0.001);
    s.holes.push(h);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 10 });
  // shape (z, y), extruded along +Z → rotate so extrusion runs along +x and the shape's x along z
  g.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1));
  // that matrix mirrors (det −1): flip the winding back
  const idx = g.index;
  if (idx) { const a = idx.array as Uint16Array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } }
  else {
    const p = g.getAttribute('position') as THREE.BufferAttribute, arr = p.array as Float32Array;
    for (let i = 0; i < p.count; i += 3) for (let c = 0; c < 3; c++) { const t = arr[(i + 1) * 3 + c]; arr[(i + 1) * 3 + c] = arr[(i + 2) * 3 + c]; arr[(i + 2) * 3 + c] = t; }
  }
  g.computeVertexNormals();
  return g.translate(x, 0, 0);
}

function platform(k: Kit, x0: number, x1: number, half: number) {
  k.box(x0, GY - 0.3, -half, x1, 0.86, half, ashlar);
  k.box(x0 + 0.02, 0.86, -half, x1 - 0.02, 0.9, half, flags);
  k.box(x0, 0.84, -half, x0 + 0.3, 0.93, half, '#cdb28e');                     // dressed coping stones
  // drifted sand at the platform foot and ramps at the ends
  k.box(x0 - 0.4, GY - 0.3, -half, x0, GY + 0.35, half, '#8c6a49');
}

function lanternPost(k: Kit, x: number, z: number, lights: StationLight[]) {
  k.box(x - 0.07, 0.9, z - 0.07, x + 0.07, 3.6, z + 0.07, IRON);
  k.box(x - 0.45, 3.5, z - 0.05, x + 0.05, 3.58, z + 0.05, IRON);                 // bracket toward the line
  k.box(x - 0.56, 3.0, z - 0.13, x - 0.3, 3.48, z + 0.13, IRON);                  // lantern frame
  k.lit(x - 0.53, 3.06, z - 0.1, x - 0.33, 3.42, z + 0.1, LANTERN);
  lights.push({ x: x - 0.45, y: 3.2, z, r: 9, c: WARM, k: 0.7 });
}

function signPosts(k: Kit, x: number, z: number) {
  // posts behind the board (the face looks toward the line, −x)
  for (const dz of [-1.0, 1.0]) k.box(x + 0.07, 0.9, z + dz - 0.05, x + 0.17, 3.15, z + dz + 0.05, '#d8d0c0');
  k.box(x, 1.95, z - 1.3, x + 0.06, 3.1, z + 1.3, '#1d3f6e');                       // enamel back / frame
}

function stationHouse(k: Kit, z0: number, z1: number, rnd: () => number, lights: StationLight[]) {
  const xf = 6.1, xb = 13.8, top = 4.6;
  k.box(5.32, GY - 0.3, z0 - 0.6, xf, 0.9, z1 + 0.6, ashlar);                       // terrace under the arcade
  k.box(5.32, 0.86, z0 - 0.6, xb, 0.9, z1 + 0.6, flags);
  k.geo(arcadeWall(z0, z1, 0.9, top, 5, 2.85, 0.55, xf), plaster(PLASTER));
  k.box(xf, top - 0.5, z0, xf + 1.6, top, z1, plaster(PLASTER));                    // loggia ceiling
  k.box(xf + 1.6, GY - 0.3, z0, xb, top - 0.1, z1, plaster(MUD));                   // the house body
  // parapet and projecting beam ends (vigas) under it
  k.box(xf, top, z0, xb, top + 0.45, z0 + 0.3, plaster(PLASTER));
  k.box(xf, top, z1 - 0.3, xb, top + 0.45, z1, plaster(PLASTER));
  k.box(xf, top, z0, xf + 0.3, top + 0.45, z1, plaster(PLASTER));
  k.box(xb - 0.3, top, z0, xb, top + 0.45, z1, plaster(PLASTER));
  for (let z = z0 + 0.6; z < z1 - 0.3; z += 0.9 + rnd() * 0.1) k.box(xf - 0.35, top - 0.42, z - 0.08, xf, top - 0.27, z + 0.08, WOOD);
  // inside the loggia: lit door, two dim windows with wooden grilles, a bench
  k.lit(xf + 1.58, 0.9, -0.6, xf + 1.6, 3.0, 0.6, DOOR);
  k.box(xf + 1.5, 3.0, -0.75, xf + 1.6, 3.15, 0.75, WOOD);
  for (const wz of [z0 + 3.2, z1 - 3.2]) {
    k.lit(xf + 1.58, 1.6, wz - 0.5, xf + 1.6, 2.7, wz + 0.5, DOOR.clone().multiplyScalar(0.55));
    for (let g = -0.4; g <= 0.41; g += 0.2) k.box(xf + 1.52, 1.6, wz + g - 0.02, xf + 1.56, 2.7, wz + g + 0.02, WOOD);
  }
  k.box(xf + 0.9, 0.9, -3.4, xf + 1.35, 1.35, -1.6, WOOD);
  // lanterns hung in the arches, every arch; pools from every other one
  const pitch = (z1 - z0) / 5;
  for (let i = 0; i < 5; i++) {
    const zc = z0 + pitch * (i + 0.5);
    k.box(xf + 0.25, 3.3, zc - 0.015, xf + 0.29, 3.82, zc + 0.015, IRON);
    k.box(xf + 0.15, 2.95, zc - 0.12, xf + 0.39, 3.32, zc + 0.12, IRON);
    k.lit(xf + 0.17, 3.0, zc - 0.1, xf + 0.37, 3.28, zc + 0.1, LANTERN.clone().multiplyScalar(0.8));
    if (i % 2 === 0) lights.push({ x: xf - 0.2, y: 3.0, z: zc, r: 7.5, c: WARM, k: 0.55 });
  }
}

function waterTower(k: Kit, x: number, z: number) {
  const y0 = GY - 0.2, top = 6.4, r = 2.1;
  const legs: [number, number][] = [[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]];
  for (const [lx, lz] of legs) k.beam(new THREE.Vector3(x + lx * 1.12, y0, z + lz * 1.12), new THREE.Vector3(x + lx, top, z + lz), 0.22, WOOD);
  for (const yb of [1.2, 3.8]) for (let i = 0; i < 4; i++) {
    const a = legs[i], b = legs[(i + 1) % 4];
    k.beam(new THREE.Vector3(x + a[0], yb, z + a[1]), new THREE.Vector3(x + b[0], yb + 2.2, z + b[1]), 0.1, WOOD);
  }
  k.box(x - 2.0, top, z - 2.0, x + 2.0, top + 0.25, z + 2.0, WOOD);
  k.geo(new THREE.CylinderGeometry(r, r, 3.0, 20, 6).translate(x, top + 1.75, z), riveted);
  k.geo(new THREE.ConeGeometry(r + 0.12, 0.8, 20).translate(x, top + 3.65, z), IRON);
  // spout arm swung parallel to the line, and its counterweight chain
  k.beam(new THREE.Vector3(x - r, top + 0.7, z), new THREE.Vector3(x - r - 3.4, top + 0.1, z - 0.6), 0.22, IRON);
  k.box(x - r - 3.5, top - 1.4, z - 0.7, x - r - 3.3, top + 0.1, z - 0.5, IRON);
}

function domedShelter(k: Kit, lights: StationLight[]) {
  const x0 = 4.7, x1 = 8.1, z0 = -2.2, z1 = 2.2, top = 3.6;
  k.box(4.3, GY - 0.3, z0 - 0.4, x1 + 0.3, 0.9, z1 + 0.4, ashlar);
  k.geo(arcadeWall(z0, z1, 0.9, top, 1, 2.3, 0.45, x0), plaster(PLASTER));
  k.box(x0 + 0.45, 0.9, z0, x1, top, z0 + 0.4, plaster(PLASTER));
  k.box(x0 + 0.45, 0.9, z1 - 0.4, x1, top, z1, plaster(PLASTER));
  k.box(x1 - 0.4, 0.9, z0, x1, top, z1, plaster(PLASTER));
  k.box(x0, top, z0, x1, top + 0.35, z1, plaster(PLASTER));
  k.geo(new THREE.SphereGeometry(1.55, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.85, 1).translate((x0 + x1) / 2, top + 0.35, 0), plaster('#cfa983'));
  k.box(x0 + 0.9, 0.9, -1.2, x0 + 1.3, 1.35, 1.2, WOOD);                                    // bench inside
  k.box(x0 + 0.6, 2.65, -0.13, x0 + 0.85, 3.0, 0.13, IRON);
  k.lit(x0 + 0.62, 2.7, -0.1, x0 + 0.83, 2.96, 0.1, LANTERN.clone().multiplyScalar(0.7));
  lights.push({ x: x0 + 0.3, y: 2.6, z: 0, r: 7, c: WARM, k: 0.75 });
}

export function haltBoardTexture(name: string, prev: string, next: string, km: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 440;
  const x = c.getContext('2d')!;
  x.fillStyle = '#f3efe4'; x.fillRect(0, 0, 1024, 440);
  x.strokeStyle = '#1d3f6e'; x.lineWidth = 26; x.strokeRect(13, 13, 998, 414);
  x.strokeStyle = '#f3efe4'; x.lineWidth = 4; x.strokeRect(34, 34, 956, 372);
  x.fillStyle = '#16202e'; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  x.font = `bold 118px Georgia, "Times New Roman", serif`;
  x.fillText(name.toUpperCase(), 512, 200, 900);
  x.fillStyle = '#a3262a'; x.fillRect(80, 236, 864, 10);
  x.fillStyle = '#16202e'; x.font = `40px Georgia, "Times New Roman", serif`;
  x.textAlign = 'left'; x.fillText(`◂ ${prev}`, 80, 318);
  x.textAlign = 'right'; x.fillText(`${next} ▸`, 944, 318);
  x.textAlign = 'center'; x.font = `italic 34px Georgia, "Times New Roman", serif`;
  x.fillText(`km ${km}`, 512, 380);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function buildHalt(kind: HaltKind, seed: number, name: string, prev: string, next: string, km: number, mats: HaltMaterials): BuiltHalt {
  const rnd = mulberry32(seed | 0);
  const k = new Kit();
  const lights: StationLight[] = [];
  const palms: BuiltHalt['palms'] = [];
  const P0 = 1.72;
  let half: number, board: { x: number; z: number };
  if (kind === 'oasis') {
    half = 42;
    platform(k, P0, 5.32, half);
    stationHouse(k, -10, 10, rnd, lights);
    waterTower(k, 19 + rnd() * 3, 16 + rnd() * 6);
    for (const z of [-34, -20, 20, 34]) lanternPost(k, P0 + 3.0, z, lights);
    for (const z of [-26, 26]) k.box(4.6, 0.9, z - 1.0, 5.05, 1.35, z + 1.0, WOOD);
    // low mud wall along the back of the platform, beyond the house
    for (const [za, zb] of [[-half, -11], [11, half]] as const) {
      k.box(5.32, 0.9, za, 5.62, 1.75, zb, plaster(MUD));
      for (let z = za + 0.5; z < zb; z += 1.2) k.box(5.3, 1.75, z - 0.25, 5.64, 1.95, z + 0.25, plaster(MUD));
    }
    board = { x: P0 + 2.1, z: -4 };
    const n = 6 + Math.floor(rnd() * 4);
    for (let i = 0; i < n; i++) {
      const side = i % 3;
      if (side === 0) palms.push({ x: 15 + rnd() * 14, z: -26 + rnd() * 52, s: 0.85 + rnd() * 0.4 });
      else if (side === 1) palms.push({ x: 7 + rnd() * 2, z: (rnd() < 0.5 ? -1 : 1) * (14 + rnd() * 26), s: 0.75 + rnd() * 0.3 });
      else palms.push({ x: -(12 + rnd() * 16), z: -30 + rnd() * 60, s: 0.8 + rnd() * 0.4 });
    }
  } else {
    half = 13;
    platform(k, P0, 4.3, half);
    domedShelter(k, lights);
    lanternPost(k, P0 + 2.3, 8, lights);
    board = { x: P0 + 2.0, z: -8 };
    if (rnd() < 0.7) palms.push({ x: 10 + rnd() * 4, z: -6 + rnd() * 12, s: 0.8 + rnd() * 0.3 });
    if (rnd() < 0.4) palms.push({ x: 12 + rnd() * 6, z: 8 + rnd() * 8, s: 0.7 + rnd() * 0.3 });
  }
  signPosts(k, board.x, board.z);

  const group = new THREE.Group();
  group.name = `halt-${kind}`;
  const solid = new THREE.Mesh(mergeGeometries(k.parts.map((g) => (g.index ? g.toNonIndexed() : g))), mats.solid);
  const glow = new THREE.Mesh(mergeGeometries(k.glow), mats.glow);
  const tex = haltBoardTexture(name, prev, next, km);
  const boardMat = mats.board(tex);
  const boardMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 1.07).rotateY(-Math.PI / 2).translate(board.x - 0.004, 2.53, board.z), boardMat);
  group.add(solid, glow, boardMesh);
  for (const m of [solid, glow, boardMesh]) { m.geometry.computeBoundingSphere(); m.frustumCulled = false; }
  return {
    group, lights, palms, half,
    dispose() {
      for (const m of [solid, glow, boardMesh]) m.geometry.dispose();
      tex.dispose(); boardMat.dispose();
    },
  };
}

