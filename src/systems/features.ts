import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { windowPlane } from '../shaders/interiorWindow';

/**
 * Procedural set pieces for the line. All builders return plain BufferGeometry with vertex colours so
 * each feature costs only a handful of draw calls (merged per material).
 * Local conventions: +Y up; the track runs along Z (train travels toward -Z); x is lateral.
 */

const tmp = new THREE.Color();

export function paint(g: THREE.BufferGeometry, c: THREE.ColorRepresentation | ((p: THREE.Vector3, n: THREE.Vector3) => THREE.Color)) {
  const ng = g.index ? g.toNonIndexed() : g;
  const p = ng.getAttribute('position') as THREE.BufferAttribute;
  const n = ng.getAttribute('normal') as THREE.BufferAttribute;
  const arr = new Float32Array(p.count * 3);
  const vp = new THREE.Vector3(), vn = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    if (typeof c === 'function') {
      vp.fromBufferAttribute(p, i);
      vn.fromBufferAttribute(n, i);
      c(vp, vn).toArray(arr, i * 3);
    } else tmp.set(c).toArray(arr, i * 3);
  }
  ng.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (ng.getAttribute('uv')) ng.deleteAttribute('uv');
  return ng;
}

export function merge(parts: THREE.BufferGeometry[]) {
  const g = mergeGeometries(parts.map((p) => {
    const q = p.index ? p.toNonIndexed() : p;
    for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'color'].includes(k)) q.deleteAttribute(k);
    return q;
  }));
  g.computeBoundingSphere();
  return g;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);


// ---------------------------------------------------------------- chalet (farmhouse)

export interface ChaletParts { body: THREE.BufferGeometry; windows: THREE.BufferGeometry; porch: THREE.BufferGeometry }

/** Front faces +Z. Footprint 7 x 6 m, eaves at 3.3 m, steep gable roof heavy with snow. */
export function buildChalet(): ChaletParts {
  const W = 7, D = 6, H = 3.3;
  const timber = new THREE.Color('#3a2619');
  const stone = new THREE.Color('#3b3a3a');
  const snow = new THREE.Color('#e3e9f3');
  const trim = new THREE.Color('#d8cfbf');
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(box(W + 0.2, 0.7, D + 0.2, 0, 0.1, 0), stone));
  parts.push(paint(box(W, H - 0.4, D, 0, 0.45 + (H - 0.4) / 2, 0), (p) => tmp.copy(timber).multiplyScalar(0.85 + 0.15 * Math.sin(p.y * 9.0))));
  // gable ends
  const gable = new THREE.Shape([new THREE.Vector2(-W / 2, 0), new THREE.Vector2(W / 2, 0), new THREE.Vector2(0, 3.0)]);
  for (const z of [D / 2, -D / 2]) {
    const g = new THREE.ExtrudeGeometry(gable, { depth: 0.2, bevelEnabled: false });
    g.translate(0, H, z - 0.1);
    parts.push(paint(g, timber));
  }
  // roof slopes (with eaves) + thick snow layer
  const slope = Math.atan2(3.0, W / 2);
  const len = Math.hypot(3.0, W / 2) + 0.7;
  for (const sx of [1, -1]) {
    const roof = new THREE.BoxGeometry(len, 0.18, D + 1.2);
    roof.translate(sx * len / 2 - sx * 0.35, 0, 0).rotateZ(sx * -slope).translate(0, H + 3.0 + 0.05, 0);
    parts.push(paint(roof, '#211a16'));
    const sn = new THREE.BoxGeometry(len - 0.25, 0.42, D + 1.05);
    sn.translate(sx * len / 2 - sx * 0.35, 0.28, 0).rotateZ(sx * -slope).translate(0, H + 3.0 + 0.05, 0);
    parts.push(paint(sn, snow));
  }
  parts.push(paint(box(0.7, 1.8, 0.7, 1.6, H + 2.6, -0.8), stone));
  parts.push(paint(box(0.85, 0.3, 0.85, 1.6, H + 3.6, -0.8), snow));
  // door + porch roof, trims under the eaves, snow drift against the front wall
  parts.push(paint(box(1.0, 2.0, 0.08, 0, 1.45, D / 2 + 0.04), '#1b120c'));
  parts.push(paint(box(1.8, 0.1, 1.0, 0, 2.7, D / 2 + 0.5), '#211a16'));
  parts.push(paint(box(1.8, 0.2, 0.95, 0, 2.85, D / 2 + 0.5), snow));
  for (const x of [-1.8, 1.8]) parts.push(paint(box(1.3, 0.08, 0.06, x, 1.08, D / 2 + 0.03), trim));
  parts.push(paint(box(W + 0.6, 0.5, 1.0, 0, -0.05, D / 2 + 0.55), snow));
  const body = merge(parts);

  const wins = [
    windowPlane(1.05, 1.15, new THREE.Vector3(-1.8, 1.75, D / 2 + 0.03), 'pz', 0, 2),
    windowPlane(1.05, 1.15, new THREE.Vector3(1.8, 1.75, D / 2 + 0.03), 'pz', 1, 2),
    windowPlane(0.8, 0.8, new THREE.Vector3(0, H + 1.0, D / 2 + 0.13), 'pz', 2, 2),
    windowPlane(1.05, 1.15, new THREE.Vector3(W / 2 + 0.03, 1.75, 0.6), 'px', 3, 2),
    windowPlane(1.05, 1.15, new THREE.Vector3(-W / 2 - 0.03, 1.75, -0.6), 'nx', 4, 2),
  ];
  const windows = mergeGeometries(wins);
  const porch = box(0.16, 0.22, 0.12, 0.85, 2.35, D / 2 + 0.12);
  return { body, windows, porch };
}

// ---------------------------------------------------------------- station

export interface StationParts {
  group: THREE.Group;
  lamps: THREE.Vector3[]; // lamp head positions (local)
}

function nameboardTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const x = c.getContext('2d')!;
  x.fillStyle = '#f4f1ea';
  x.fillRect(0, 0, 512, 192);
  x.fillStyle = '#1f6b4a';
  x.fillRect(0, 128, 512, 14);
  x.fillStyle = '#16181c';
  x.textAlign = 'center';
  x.font = 'bold 84px "Hiragino Mincho ProN", "Noto Serif JP", "Yu Mincho", serif';
  x.fillText('白樺', 256, 100);
  x.font = '600 30px Georgia, serif';
  x.fillText('S H I R A K A B A', 256, 178);
  x.font = '18px Georgia, serif';
  x.textAlign = 'left';
  x.fillText('← Yuki-no-Sato', 14, 120);
  x.textAlign = 'right';
  x.fillText('Kitami-Tōge →', 498, 120);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function buildStation(matSolid: THREE.Material, matLamp: THREE.Material, matWin: THREE.Material, matBoard: () => THREE.Material): StationParts {
  const L = 120;
  const parts: THREE.BufferGeometry[] = [];
  const snow = new THREE.Color('#e2e8f2');
  const concrete = new THREE.Color('#6d6a66');
  // platform (scenic side), trodden path, tactile strip
  parts.push(paint(box(3.9, 1.5, L, 3.67, 0.17, 0), concrete));
  parts.push(paint(box(3.85, 0.08, L - 0.2, 3.68, 0.96, 0), (p) => tmp.copy(snow).multiplyScalar(Math.abs(p.x - 3.9) < 0.55 ? 0.6 : 0.8)));
  parts.push(paint(box(0.3, 0.02, L - 0.4, 2.15, 1.0, 0), '#c9a43a'));
  // shelter canopy: posts + roof + snow
  for (let z = -18; z <= 18; z += 6) parts.push(paint(box(0.16, 2.9, 0.16, 5.0, 2.4, z), '#2b2724'));
  parts.push(paint(box(2.6, 0.14, 40, 4.4, 3.9, 0).rotateZ(-0.08), '#2f2a26'));
  parts.push(paint(box(2.5, 0.3, 39.6, 4.4, 4.1, 0).rotateZ(-0.08), snow));
  // benches
  for (const z of [-9, 3, 12]) {
    parts.push(paint(box(0.45, 0.06, 1.8, 5.2, 1.45, z), '#5a3b26'));
    parts.push(paint(box(0.06, 0.45, 1.8, 5.45, 1.7, z), '#5a3b26'));
  }
  // back fence
  for (let z = -L / 2; z <= L / 2; z += 3) parts.push(paint(box(0.08, 1.1, 0.08, 5.6, 1.5, z), '#2b2724'));
  parts.push(paint(box(0.06, 0.08, L, 5.6, 2.0, 0), '#2b2724'));
  // station house: plaster + timber, lit hall windows facing the track
  const bx = 17.5; // set back from the platform: room for the tracking camera and a snowy forecourt
  parts.push(paint(box(7, 4.2, 20, bx, 1.4, 6), (p) => tmp.set(p.y > 1.9 ? '#cfc6b4' : '#4a3a2c')));
  const slope = 0.62;
  for (const sx of [1, -1]) {
    const rf = new THREE.BoxGeometry(4.6, 0.2, 21.6).translate(sx * 2.0, 0, 0).rotateZ(sx * -slope).translate(bx, 4.9, 6);
    parts.push(paint(rf, '#2a2220'));
    const sn = new THREE.BoxGeometry(4.4, 0.4, 21.2).translate(sx * 2.0, 0.28, 0).rotateZ(sx * -slope).translate(bx, 4.9, 6);
    parts.push(paint(sn, snow));
  }
  parts.push(paint(box(0.1, 2.2, 1.2, bx - 3.55, 1.5, -2.0), '#1b120c'));
  // lamp posts along the platform (heads overhang the track side)
  const lamps: THREE.Vector3[] = [];
  const heads: THREE.BufferGeometry[] = [];
  for (let z = -L / 2 + 8; z <= L / 2 - 8; z += 14) {
    parts.push(paint(box(0.12, 3.9, 0.12, 5.1, 2.9, z), '#1d1f22'));
    parts.push(paint(box(0.9, 0.08, 0.08, 4.7, 4.8, z), '#1d1f22'));
    parts.push(paint(box(0.42, 0.14, 0.3, 4.3, 4.78, z), '#1d1f22'));
    heads.push(box(0.36, 0.05, 0.24, 4.3, 4.69, z));
    lamps.push(new THREE.Vector3(4.3, 4.5, z));
  }
  const group = new THREE.Group();
  group.add(new THREE.Mesh(merge(parts), matSolid));
  group.add(new THREE.Mesh(mergeGeometries(heads), matLamp));
  const wins: THREE.BufferGeometry[] = [];
  let id = 900;
  for (const z of [-0.5, 3.2, 8.8, 12.5]) wins.push(windowPlane(1.5, 1.3, new THREE.Vector3(bx - 3.53, 2.2, z), 'nx', id++, 3));
  group.add(new THREE.Mesh(mergeGeometries(wins), matWin));
  // nameboard facing the train
  const board = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.98).rotateY(-Math.PI / 2).translate(4.75, 2.55, -4), matBoard());
  group.add(board);
  group.add(new THREE.Mesh(merge([paint(box(0.08, 2.6, 0.08, 4.8, 1.9, -5.2), '#1d1f22'), paint(box(0.08, 2.6, 0.08, 4.8, 1.9, -2.8), '#1d1f22')]), matSolid));
  return { group, lamps };
}
export { nameboardTexture };

// ---------------------------------------------------------------- tunnel

/** Bore cross-section (x, y): vertical walls to 2.9 m then a semicircular crown, radius 4.4 m. */
function boreProfile(): THREE.Vector2[] {
  const R = 4.4, yW = 2.9;
  const pts = [new THREE.Vector2(-R, -0.4), new THREE.Vector2(-R, yW)];
  for (let i = 1; i < 16; i++) {
    const a = Math.PI - (i / 16) * Math.PI;
    pts.push(new THREE.Vector2(Math.cos(a) * R, yW + Math.sin(a) * R));
  }
  pts.push(new THREE.Vector2(R, yW), new THREE.Vector2(R, -0.4));
  return pts;
}

export interface TunnelParts { group: THREE.Group; lamps: THREE.Vector3[]; /** per lamp: part of a triple cluster */ cluster: boolean[] }

/**
 * Tunnel lamp rhythm (distances from the entry portal, m), deterministic from the tunnel's seed: regular service lamps
 * every 52 m for most of the bore, and a triple cluster (lamps 11–15 m apart) near each end — 60–90 m after the
 * entry (dark before it) and 60–90 m before the exit (dark after it to the mouth). Portal tunnels keep their middle
 * ±80 m unlit (the world changes there in total darkness). Bores too short for two clusters keep only the exit one.
 * The rhythm is purely spatial: the pulses come faster with speed because the lamps are where they are.
 */
export function tunnelLampLayout(length: number, seed: number, portal: boolean): { s: number; cluster: boolean }[] {
  const h = (i: number, k: number) => { const x = Math.sin((seed % 100003) * 0.0137 + i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
  const out: { s: number; cluster: boolean }[] = [];
  const clusters: number[] = [];
  const entryC = 60 + 30 * h(0, 1), exitC = length - (60 + 30 * h(1, 1));
  if (length > 140) clusters.push(exitC);
  if (exitC - entryC > 110) clusters.push(entryC);
  const dark = (s: number) => (portal && Math.abs(s - length / 2) < 80) || s > exitC + 20;
  for (const c of clusters) {
    const g = 11 + 4 * h(c, 3);
    for (const o of [-g, 0, g]) out.push({ s: c + o, cluster: true });
  }
  for (let s = 40; s < length - 30; s += 52) {
    if (dark(s) || clusters.some((c) => Math.abs(s - c) < 34) || (clusters.includes(entryC) && s < entryC)) continue;
    out.push({ s, cluster: false });
  }
  return out.sort((a, b) => a.s - b.s);
}

export function buildTunnel(length: number, matConcrete: THREE.Material, matLamp: THREE.Material, seed = 0, portal = false): TunnelParts {
  void boreProfile; // (the legacy 16-segment profile; the bore below is finer)
  const R = 4.4, yW = 2.9, yB = -0.4, W = 1.15;
  const wallH = yW - yB;
  const arcLen = Math.PI * R;
  const sTotal = 2 * wallH + arcLen;
  /** Arc length along the bore profile (left foot = 0, over the crown, right foot = sTotal). */
  const sOf = (x: number, y: number) => {
    if (y <= yW) return x < 0 ? y - yB : sTotal - (y - yB);
    const a = Math.atan2(y - yW, x); // pi (left) .. 0 (right)
    return wallH + (Math.PI - Math.max(0, Math.min(Math.PI, a))) * R;
  };

  // profile: 3 segments per wall + 28 round the arch (relief comes from the shader's normal map)
  const prof: THREE.Vector2[] = [];
  for (let i = 0; i <= 3; i++) prof.push(new THREE.Vector2(-R, yB + (wallH * i) / 3));
  for (let i = 1; i < 28; i++) {
    const a = Math.PI - (i / 28) * Math.PI;
    prof.push(new THREE.Vector2(Math.cos(a) * R, yW + Math.sin(a) * R));
  }
  for (let i = 0; i <= 3; i++) prof.push(new THREE.Vector2(R, yW - (wallH * i) / 3));
  const np = prof.length;
  const step = 4;
  const nz = Math.ceil(length / step) + 1;
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], gr: number[] = [], idx: number[] = [];
  const profS = prof.map((p) => sOf(p.x, p.y));
  for (let j = 0; j < nz; j++) {
    const z = -Math.min(length, j * step);
    for (let i = 0; i < np; i++) {
      const p = prof[i];
      pos.push(p.x, p.y, z);
      // inward normal: walls ±x, arch radial
      if (p.y <= yW + 1e-4) nrm.push(p.x < 0 ? 1 : -1, 0, 0);
      else { const dx = -p.x, dy = yW - p.y, l = Math.hypot(dx, dy); nrm.push(dx / l, dy / l, 0); }
      uv.push(profS[i], z);
      gr.push(1, p.y);
    }
  }
  // winding (a, c, b) faces inward (+x on the left wall), matching the inward normals
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < np - 1; i++) {
    const a = j * np + i, b = a + 1, c = a + np, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const bore = new THREE.BufferGeometry();
  bore.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  bore.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  bore.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  bore.setAttribute('aGr', new THREE.Float32BufferAttribute(gr, 2));
  bore.setIndex(idx);

  /** Give a builder geometry uv + aGr by its face orientation. */
  const dress = (g: THREE.BufferGeometry, kindOf?: (p: THREE.Vector3, n: THREE.Vector3) => number) => {
    const ng = g.index ? g.toNonIndexed() : g;
    const P = ng.getAttribute('position') as THREE.BufferAttribute;
    const N = ng.getAttribute('normal') as THREE.BufferAttribute;
    const u = new Float32Array(P.count * 2), k = new Float32Array(P.count * 2);
    const vp = new THREE.Vector3(), vn = new THREE.Vector3();
    for (let i = 0; i < P.count; i++) {
      vp.fromBufferAttribute(P, i);
      vn.fromBufferAttribute(N, i);
      let kind = kindOf ? kindOf(vp, vn) : 3;
      let a = vp.x, b = vp.y;
      const ax = Math.abs(vn.x), ay = Math.abs(vn.y), az = Math.abs(vn.z);
      const rr = Math.hypot(vp.x, Math.max(0, vp.y - yW));
      const onBore = Math.abs(rr - R) < 0.03 && (vp.y > yW || Math.abs(Math.abs(vp.x) - R) < 0.03);
      if (kind !== 0 && az < 0.5 && onBore) { kind = 1; a = sOf(vp.x, vp.y); b = vp.z; }
      else if (kind === 0) { a = vp.x; b = vp.z; }
      else if (az >= 0.5) { kind = 2; a = vp.x; b = vp.y; }
      else if (ay >= ax) { kind = 3; a = vp.x; b = vp.z; }
      else if (vp.y > yW && Math.abs(rr - R - W) < 0.05) { kind = 3; a = sOf(vp.x * R / rr, yW + (vp.y - yW) * R / rr) * (R + W) / R; b = vp.z; }
      else { kind = 3; a = vp.z; b = vp.y; }
      u[i * 2] = a; u[i * 2 + 1] = b;
      k[i * 2] = kind; k[i * 2 + 1] = vp.y;
    }
    for (const key of Object.keys(ng.attributes)) if (!['position', 'normal'].includes(key)) ng.deleteAttribute(key);
    ng.setAttribute('uv', new THREE.BufferAttribute(u, 2));
    ng.setAttribute('aGr', new THREE.BufferAttribute(k, 2));
    return ng;
  };

  const floor = dress(new THREE.PlaneGeometry(8.8, length, 1, Math.max(1, Math.round(length / 50))).rotateX(-Math.PI / 2).translate(0, -0.26, -length / 2), () => 0);

  // portals: dressed facade with the bore cut out, a proud arch ring of voussoirs + jambs, a coping on top
  const facade = new THREE.Shape([new THREE.Vector2(-17, -1.5), new THREE.Vector2(17, -1.5), new THREE.Vector2(17, 20), new THREE.Vector2(-17, 20)]);
  facade.holes.push(new THREE.Path([...prof.map((p) => p.clone()), new THREE.Vector2(-R, -0.4)].reverse()));
  const ringPts: THREE.Vector2[] = [new THREE.Vector2(-(R + W), yB), new THREE.Vector2(-(R + W), yW)];
  for (let i = 1; i < 28; i++) { const a = Math.PI - (i / 28) * Math.PI; ringPts.push(new THREE.Vector2(Math.cos(a) * (R + W), yW + Math.sin(a) * (R + W))); }
  ringPts.push(new THREE.Vector2(R + W, yW), new THREE.Vector2(R + W, yB), new THREE.Vector2(R, yB), new THREE.Vector2(R, yW));
  for (let i = 1; i < 28; i++) { const a = (i / 28) * Math.PI; ringPts.push(new THREE.Vector2(Math.cos(a) * R, yW + Math.sin(a) * R)); }
  ringPts.push(new THREE.Vector2(-R, yW), new THREE.Vector2(-R, yB));
  const ring = new THREE.Shape(ringPts);
  const portals: THREE.BufferGeometry[] = [];
  const DEPTH = 1.8, PROUD = 0.28;
  for (const end of [0, 1]) {
    const face = end === 0 ? 1 : -1; // facade faces +z at the entry, -z at the exit
    const z0 = end === 0 ? 0 : -length; // bore end
    const g = new THREE.ExtrudeGeometry(facade, { depth: DEPTH, bevelEnabled: false, curveSegments: 2 });
    g.translate(0, 0, end === 0 ? z0 : z0 - DEPTH);
    portals.push(dress(g));
    const rg = new THREE.ExtrudeGeometry(ring, { depth: PROUD, bevelEnabled: false, curveSegments: 2 });
    rg.translate(0, 0, end === 0 ? z0 + DEPTH : z0 - DEPTH - PROUD);
    portals.push(dress(rg));
    // coping along the top + a plinth course at the foot
    portals.push(dress(new THREE.BoxGeometry(35, 0.5, DEPTH + 0.7).translate(0, 20.2, z0 + face * (DEPTH / 2 + 0.2))));
    for (const sx of [-1, 1]) portals.push(dress(new THREE.BoxGeometry(17 - R - W, 0.9, 0.35).translate(sx * (R + W + (17 - R - W) / 2), -1.05, z0 + face * (DEPTH + 0.17))));
  }
  const geo = mergeGeometries([bore.toNonIndexed(), floor, ...portals]);
  geo.computeBoundingSphere();
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geo, matConcrete));
  // sparse sodium service lamps high on the right-hand wall (our window side): in the black bore they are the only
  // thing that passes the glass — brief amber sweeps through the compartment, one every ~1.5–3 s at line speed
  // (rhythm: tunnelLampLayout — regular lamps, a triple cluster near each end)
  const lamps: THREE.Vector3[] = [];
  const cluster: boolean[] = [];
  const heads: THREE.BufferGeometry[] = [];
  for (const l of tunnelLampLayout(length, seed, portal)) {
    heads.push(new THREE.BoxGeometry(0.1, 0.12, 0.7).translate(R - 0.08, yW + 0.35, -l.s));
    lamps.push(new THREE.Vector3(R - 0.25, yW + 0.3, -l.s));
    cluster.push(l.cluster);
  }
  if (heads.length) group.add(new THREE.Mesh(mergeGeometries(heads), matLamp));
  // (deliberately unlit: the bore is pitch black — only the train's windows light the walls)
  return { group, lamps, cluster };
}

// ---------------------------------------------------------------- level crossing

export interface CrossingParts { group: THREE.Group; road: THREE.Mesh; flashA: THREE.Mesh; flashB: THREE.Mesh; lampsA: THREE.Vector3[]; lampsB: THREE.Vector3[] }

export function buildCrossing(matSolid: THREE.Material, matRoad: THREE.Material): CrossingParts {
  // road grid (heights filled in when placed, to follow the terrain)
  const xs: number[] = [];
  for (let x = -70; x <= 70; x += 1.75) xs.push(x);
  const zs = [-3, -1, 1, 3];
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (const z of zs) for (const x of xs) {
    pos.push(x, 0, z);
    const rut = Math.abs(Math.abs(z) - 1.0) < 0.5 ? 0.72 : 1.0;
    tmp.set('#a3a9b4').multiplyScalar(rut);
    col.push(tmp.r, tmp.g, tmp.b);
  }
  for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < xs.length - 1; i++) {
    const a = j * xs.length + i, b = a + 1, c = a + xs.length, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const rg = new THREE.BufferGeometry();
  rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  rg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  rg.setIndex(idx);
  rg.computeVertexNormals();
  const road = new THREE.Mesh(rg, matRoad);
  road.frustumCulled = false;

  const parts: THREE.BufferGeometry[] = [];
  const lampsA: THREE.Vector3[] = [], lampsB: THREE.Vector3[] = [];
  const headsA: THREE.BufferGeometry[] = [], headsB: THREE.BufferGeometry[] = [];
  for (const sx of [1, -1]) {
    const zS = sx * 3.8;
    const x = sx * 3.1;
    // warning post with crossbuck and twin flashers
    parts.push(paint(box(0.14, 3.4, 0.14, x, 1.5, zS), '#e6e2da'));
    for (const r of [0.6, -0.6]) {
      parts.push(paint(new THREE.BoxGeometry(0.06, 0.2, 1.6).rotateX(r).translate(x, 3.0, zS), (p) => tmp.set(Math.sin((p.z - zS) * 8) > 0 ? '#f2efe8' : '#1a1a1a')));
    }
    parts.push(paint(box(0.08, 0.08, 1.1, x, 2.45, zS), '#1b1b1b'));
    for (const dz of [-0.42, 0.42]) {
      parts.push(paint(box(0.2, 0.32, 0.32, x, 2.45, zS + dz), '#141414'));
      const head = box(0.03, 0.2, 0.2, x - sx * 0.12, 2.45, zS + dz);
      (dz < 0 ? headsA : headsB).push(head);
      (dz < 0 ? lampsA : lampsB).push(new THREE.Vector3(x - sx * 0.5, 2.4, zS + dz));
    }
    // gate: post + lowered striped arm across the road
    parts.push(paint(box(0.25, 1.2, 0.25, sx * 3.6, 0.6, -zS), '#2a2a2a'));
    const arm = new THREE.BoxGeometry(5.5, 0.11, 0.11).translate(sx * (3.6 + 2.75), 1.0, -zS);
    parts.push(paint(arm, (p) => tmp.set(Math.sin(p.x * 3.6) > 0 ? '#f0c419' : '#151515')));
  }
  const group = new THREE.Group();
  group.add(road);
  group.add(new THREE.Mesh(merge(parts), matSolid));
  const flashA = new THREE.Mesh(mergeGeometries(headsA), new THREE.MeshBasicMaterial({ color: 0x000000 }));
  const flashB = new THREE.Mesh(mergeGeometries(headsB), new THREE.MeshBasicMaterial({ color: 0x000000 }));
  group.add(flashA, flashB);
  return { group, road, flashA, flashB, lampsA, lampsB };
}
