import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U } from '../../core/uniforms';
import { hash2, mulberry32 } from '../../core/random';
import { BEND_GLSL } from '../../core/track';
import { AERIAL_GLSL, AERIAL_UNIFORMS } from '../../shaders/aerial';
import { patchWorldMaterial, patchBendOnly } from '../../systems/patches';
import { Kit } from '../../systems/stations';
import type { QualityTier } from '../../types/world';
import { duneHeight, type DuneZone } from './dunes';
import { crownGeometry, palmMaterials, trunkGeometry, trunkLean } from './palm';

/**
 * Desert props, instanced, placed deterministically per 200 m block of desert-local u (so a block always grows the
 * same things) on the CPU dune field:
 *  - a 132 kV line of lattice pylons beside the track through 'pylons' stretches (x ≈ +66 m), with its conductors
 *  - tall guyed telemetry masts scattered across the sea (every ~1.5 km, ±300–1800 m)
 *  - slow red obstruction beacons (#ff2a1a, ~3 s fade) on both: additive billboards that hold ~2 px at any range
 *  - saltbush / tamarisk scrub in the interdune troughs and along the embankment foot
 *  - date palms (palm.ts: leaf-base trunk + feathery alpha-tested crown) at halt sites (from the halt builder)
 *  - sand fences beside the line: runs of 3 m palm-board panels (Blender kit 'sandFence', once loaded), following
 *    the dunes, with gaps where panels have gone, half-buried in places
 * Draws: pylons, masts, wires, beacons, scrub, palm trunks, palm crowns, sand fences = 8.
 */
const BLOCK = 200;
const BEACON = new THREE.Color('#ff2a1a').multiplyScalar(14);
const steel = '#3a3a3c';

function pylonGeometry(): THREE.BufferGeometry {
  const k = new Kit();
  const H = 34, levels = 6;
  const half = (y: number) => 3.4 - 2.6 * Math.pow(y / H, 0.8);
  const P = (sx: number, sz: number, y: number) => new THREE.Vector3(sx * half(y), y, sz * half(y));
  const corners: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (const [sx, sz] of corners) k.beam(P(sx, sz, -0.5), P(sx, sz, H), 0.2, steel);
  for (let l = 0; l < levels; l++) {
    const y0 = (l / levels) * H, y1 = ((l + 1) / levels) * H;
    for (let i = 0; i < 4; i++) {
      const [ax, az] = corners[i], [bx, bz] = corners[(i + 1) % 4];
      k.beam(P(ax, az, y0), P(bx, bz, y1), 0.08, steel);
      k.beam(P(bx, bz, y0), P(ax, az, y1), 0.08, steel);
      k.beam(P(ax, az, y1), P(bx, bz, y1), 0.08, steel);
    }
  }
  // cross-arms along z (the line runs parallel to the track) with hanging insulator strings
  for (const [y, w] of [[H * 0.72, 5.2], [H * 0.86, 4.0]] as const) {
    k.beam(new THREE.Vector3(-w, y, 0), new THREE.Vector3(w, y, 0), 0.25, steel);
    for (const sx of [-1, 1]) {
      k.beam(new THREE.Vector3(sx * w, y, 0), new THREE.Vector3(sx * half(y - 2), y - 2.2, 0), 0.08, steel);
      k.box(sx * (w - 0.25) - 0.09, y - 1.6, -0.09, sx * (w - 0.25) + 0.09, y, 0.09, '#6d6f74');
    }
  }
  k.beam(new THREE.Vector3(0, H, 0), new THREE.Vector3(0, H + 2.2, 0), 0.18, steel);       // earth-wire peak
  return mergeGeometries(k.parts);
}
/** Conductor attachment points (pylon-local), for the wires. */
const ATTACH: [number, number][] = [[-4.95, 34 * 0.72 - 1.6], [4.95, 34 * 0.72 - 1.6], [-3.75, 34 * 0.86 - 1.6], [3.75, 34 * 0.86 - 1.6], [0, 36.2]];

function mastGeometry(): THREE.BufferGeometry {
  const k = new Kit();
  const H = 80;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const p = (y: number) => new THREE.Vector3(Math.cos(a) * 0.45, y, Math.sin(a) * 0.45);
    k.beam(p(0), p(H), 0.09, '#5a5552');
  }
  for (let y = 4; y < H; y += 4) k.geo(new THREE.TorusGeometry(0.45, 0.03, 3, 6).rotateX(Math.PI / 2).translate(0, y, 0), '#5a5552');
  // painted aviation bands near the top
  for (let b = 0; b < 4; b++) k.geo(new THREE.CylinderGeometry(0.5, 0.5, 2.5, 6).translate(0, H - 2 - b * 5, 0), b % 2 ? '#d9d4cc' : '#9b2b22');
  return mergeGeometries(k.parts.map((g) => (g.index ? g.toNonIndexed() : g)));
}

function scrubGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rnd = mulberry32(77);
  for (let i = 0; i < 3; i++) {
    const g = new THREE.IcosahedronGeometry(0.55, 0);   // already non-indexed
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    // lumpy, by position (shared corners move together → no torn facets)
    for (let v = 0; v < p.count; v++) {
      const x = p.getX(v), y = p.getY(v), z = p.getZ(v);
      const k = 0.78 + 0.32 * Math.sin(x * 9.1 + z * 4.3 + i) * Math.cos(z * 7.7 - y * 3.1);
      p.setXYZ(v, x * k, Math.max(-0.1, y * 0.62 * k), z * k);
    }
    g.translate((rnd() - 0.5) * 1.1, 0.18 + rnd() * 0.1, (rnd() - 0.5) * 1.1);
    g.computeVertexNormals();
    const c = new Float32Array(p.count * 3), col = new THREE.Color();
    for (let v = 0; v < p.count; v++) col.set(i % 2 ? '#6b6650' : '#7a7058').multiplyScalar(0.75 + 0.5 * Math.max(0, p.getY(v))).toArray(c, v * 3);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    g.deleteAttribute('uv');
    parts.push(g);
  }
  return mergeGeometries(parts);
}

const BEACON_VERT = /* glsl */ `
attribute vec4 aB;           // straight track-space position (desert group local) + phase
uniform float uTime, uPx;
varying float vI;
varying vec2 vQ;
varying float vFog;
${BEND_GLSL}
${AERIAL_GLSL}
void main() {
  vec4 wp = modelMatrix * vec4(aB.xyz, 1.0);
  wp.xyz = ns_bend(wp.xyz);
  vec4 mv = viewMatrix * wp;
  float dist = -mv.z;
  float size = max(0.9, dist * uPx * 3.0);          // ≥ ~3 px across at any range
  mv.xy += position.xy * size;
  gl_Position = projectionMatrix * mv;
  vQ = position.xy * 2.0;
  float ph = fract(uTime / 3.0 + aB.w);
  vI = 0.06 + 0.94 * pow(sin(3.14159 * smoothstep(0.0, 0.55, ph)), 2.0);
  vFog = ns_fogFactor(length(mv.xyz));
}`;
const BEACON_FRAG = /* glsl */ `
uniform vec3 uCol;
varying float vI;
varying vec2 vQ;
varying float vFog;
void main() {
  float r = length(vQ);
  float a = smoothstep(1.0, 0.0, r);
  a = a * a * 0.6 + smoothstep(0.35, 0.0, r);
  if (a < 0.004) discard;
  gl_FragColor = vec4(uCol * a * vI * (1.0 - 0.75 * vFog), 1.0);
}`;

export interface PalmSite { x: number; u: number; s: number }

export class DesertProps {
  readonly group = new THREE.Group();
  private pylons: THREE.InstancedMesh;
  private masts: THREE.InstancedMesh;
  private scrub: THREE.InstancedMesh;
  private trunks: THREE.InstancedMesh;
  private crowns: THREE.InstancedMesh;
  private wires: THREE.LineSegments;
  private beacons: THREE.Mesh;
  private beaconAttr: THREE.InstancedBufferAttribute;
  private key = '';
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private sc = new THREE.Vector3();
  private res = { crest: 0, trough: 0 };
  scrubCap: number;
  private fences: THREE.InstancedMesh | null = null;

  constructor(tier: QualityTier) {
    const solid = patchWorldMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.2 }), { spill: true });
    const plant = patchWorldMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }), { spill: true });
    this.pylons = new THREE.InstancedMesh(pylonGeometry(), solid, 32);
    this.masts = new THREE.InstancedMesh(mastGeometry(), solid, 8);
    this.scrubCap = tier === 'low' ? 600 : tier === 'medium' ? 1000 : 1500;
    this.scrub = new THREE.InstancedMesh(scrubGeometry(), plant, this.scrubCap);
    const palm = palmMaterials();
    this.trunks = new THREE.InstancedMesh(trunkGeometry(), palm.trunk, 48);
    this.crowns = new THREE.InstancedMesh(crownGeometry(), palm.crown, 48);
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(32 * ATTACH.length * 12 * 2 * 3), 3));
    this.wires = new THREE.LineSegments(wg, patchBendOnly(new THREE.LineBasicMaterial({ color: '#141416' })));
    const bq = new THREE.InstancedBufferGeometry();
    bq.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    bq.setIndex([0, 1, 2, 0, 2, 3]);
    this.beaconAttr = new THREE.InstancedBufferAttribute(new Float32Array(96 * 4), 4);
    bq.setAttribute('aB', this.beaconAttr);
    bq.instanceCount = 0;
    this.beacons = new THREE.Mesh(bq, new THREE.ShaderMaterial({
      vertexShader: BEACON_VERT, fragmentShader: BEACON_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { ...AERIAL_UNIFORMS, uTime: U.uTime, uPx: U.uPxAngle, uBend: U.uBend, uCol: { value: BEACON } },
    }));
    for (const o of [this.pylons, this.masts, this.scrub, this.trunks, this.crowns, this.wires, this.beacons]) { o.frustumCulled = false; this.group.add(o); }
    this.beacons.renderOrder = 3;
  }

  /** Near-track kit arrived: sand-fence panels from it (re-placed on the next update). */
  setKit(geo: THREE.BufferGeometry, mat: THREE.Material, cap: number) {
    this.fences = new THREE.InstancedMesh(geo, mat, cap);
    this.fences.name = 'desert-sand-fence';
    this.fences.frustumCulled = false;
    this.fences.count = 0;
    this.group.add(this.fences);
    this.key = '';
  }

  /** Re-place for the window around desert-local u (only when the 200 m block or the inputs change). */
  update(u: number, zones: readonly DuneZone[], pylonSpans: readonly [number, number][], palms: readonly PalmSite[], seed: number) {
    const b0 = Math.floor((u - 1400) / BLOCK), b1 = Math.floor((u + 3400) / BLOCK);
    const key = `${b0}|${palms.length}|${pylonSpans.map((s) => s.join(',')).join(';')}|${zones.map((z) => z.start).join(',')}`;
    if (key === this.key) return;
    this.key = key;
    const H = (x: number, uu: number) => duneHeight(x, uu, zones, this.res);
    let ns = 0, nb = 0, np = 0, nm = 0;
    const B = this.beaconAttr.array as Float32Array;
    const beacon = (x: number, y: number, uu: number, ph: number) => { if (nb < 96) { B.set([x, y, -uu, ph], nb * 4); nb++; } };
    const place = (mesh: THREE.InstancedMesh, i: number, x: number, y: number, uu: number, rot: number, s: number, sy = s) => {
      this.q.setFromAxisAngle(this.v.set(0, 1, 0), rot);
      mesh.setMatrixAt(i, this.m.compose(this.v.set(x, y, -uu), this.q, this.sc.set(s, sy, s)));
    };
    // pylons: fixed 260 m spans inside each pylon stretch
    const wpos = this.wires.geometry.getAttribute('position') as THREE.BufferAttribute;
    let nw = 0;
    for (const [s0, s1] of pylonSpans) {
      let prev: [number, number, number] | null = null;
      for (let pu = Math.ceil(s0 / 260) * 260; pu <= s1 && np < 32; pu += 260) {
        if (pu < u - 1400 || pu > u + 3400) { prev = null; continue; }
        const x = 66 + (hash2(pu, 3, seed) - 0.5) * 6, y = H(x, pu) - 0.3;
        place(this.pylons, np++, x, y, pu, 0, 1);
        beacon(x, y + 37.3, pu, hash2(pu, 5, seed));
        const cur: [number, number, number] = [x, y, pu];
        if (prev) for (const [ax, ay] of ATTACH) {
          for (let sgi = 0; sgi < 12; sgi++) {
            for (const t of [sgi / 12, (sgi + 1) / 12]) {
              const sag = 4.0 * 4 * t * (1 - t) * (ay > 35 ? 0.7 : 1);
              if (nw < wpos.count) wpos.setXYZ(nw++, prev[0] + ax + (cur[0] - prev[0]) * t, prev[1] + ay + (cur[1] - prev[1]) * t - sag, -(prev[2] + (cur[2] - prev[2]) * t));
            }
          }
        }
        prev = cur;
      }
    }
    this.wires.geometry.setDrawRange(0, nw);
    wpos.needsUpdate = true;
    // masts, scrub per block
    for (let b = b0; b <= b1; b++) {
      const r = mulberry32(Math.floor(hash2(b, 11, seed) * 4294967295));
      const bu = b * BLOCK;
      if (r() < 0.14 && nm < 8) {
        const side = r() < 0.65 ? 1 : -1, x = side * (300 + r() * 1500), uu = bu + r() * BLOCK, y = H(x, uu) - 0.5;
        place(this.masts, nm++, x, y, uu, r() * 6.28, 1, 0.8 + r() * 0.35);
        const top = 80 * this.sc.y;
        beacon(x, y + top + 0.4, uu, r()); beacon(x, y + top * 0.55, uu, r());
      }
      const tries = 60;
      for (let i = 0; i < tries && ns < this.scrubCap; i++) {
        const far = r() < 0.88;
        const x = (r() < 0.6 ? 1 : -1) * (far ? 14 + Math.pow(r(), 1.6) * 420 : 5.5 + r() * 8);
        const uu = bu + r() * BLOCK;
        const y = H(x, uu);
        if (far && this.res.trough < 0.55 + r() * 0.35) continue;
        const s = far ? 0.5 + r() * 1.1 : 0.3 + r() * 0.45;
        place(this.scrub, ns++, x, y - 0.08 * s, uu, r() * 6.28, s, s * (0.6 + r() * 0.6));
      }
    }
    // sand fences: per block maybe one run of 3 m panels on one side, 7–10 m out, riding the dune surface
    let nf = 0;
    const fences = this.fences;
    if (fences) {
      const cap = fences.instanceMatrix.count;
      // only near the train: a 3 m panel is a few hundred triangles and reads as a line beyond ~1 km
      for (let b = Math.floor((u - 400) / BLOCK); b <= Math.floor((u + 1200) / BLOCK); b++) {
        const r = mulberry32(Math.floor(hash2(b, 23, seed) * 4294967295));
        if (r() > 0.55) continue;
        const side = r() < 0.6 ? 1 : -1, x0 = side * (7 + r() * 3);
        const len = 30 + r() * 110, start = b * BLOCK + r() * (BLOCK - Math.min(len, BLOCK - 10));
        for (let uu = start; uu < start + len && nf < cap; uu += 3) {
          if (r() < 0.08) continue;                                   // a panel gone
          const x = x0 + (r() - 0.5) * 0.15, y = H(x, uu) - 0.05 - r() * 0.45 * (r() < 0.3 ? 1 : 0);
          // turned round on the left so the slats stay on the far side of the battens
          this.q.setFromAxisAngle(this.v.set(0, 1, 0), (side < 0 ? Math.PI : 0) + (r() - 0.5) * 0.05);
          fences.setMatrixAt(nf++, this.m.compose(this.v.set(x, y, -uu - 1.5), this.q, this.sc.set(1, 1, 1)));
        }
      }
      fences.count = nf; fences.instanceMatrix.needsUpdate = true; fences.visible = nf > 0;
    }
    // palms at the halt sites
    let nt = 0;
    for (const p of palms) {
      if (nt >= 48 || p.u < u - 1400 || p.u > u + 3400) continue;
      const y = H(p.x, p.u) - 0.25, h = 7 + 5 * p.s, rot = hash2(Math.round(p.u), Math.round(p.x), seed) * 6.28;
      const sx = 1.0 + 0.2 * p.s;
      place(this.trunks, nt, p.x, y, p.u, rot, sx, h);
      this.q.setFromAxisAngle(this.v.set(0, 1, 0), rot * 1.7);
      const tip = new THREE.Vector3(trunkLean(1) * sx, h, 0).applyAxisAngle(this.v.set(0, 1, 0), rot);
      this.crowns.setMatrixAt(nt, this.m.compose(this.v.set(p.x + tip.x, y + h - 0.15, -p.u + tip.z), this.q, this.sc.setScalar(0.9 + 0.3 * p.s)));
      nt++;
    }
    for (const [mesh, n] of [[this.pylons, np], [this.masts, nm], [this.scrub, ns], [this.trunks, nt], [this.crowns, nt]] as const) {
      mesh.count = n; mesh.instanceMatrix.needsUpdate = true; mesh.visible = n > 0;
    }
    (this.beacons.geometry as THREE.InstancedBufferGeometry).instanceCount = nb;
    this.beaconAttr.needsUpdate = true;
  }
}
