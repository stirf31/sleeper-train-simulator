import * as THREE from 'three';
import type { QualityTier } from '../../../types/world';
import type { SignLibrary, SignPlacement, SignRenderer } from '../../../types/signLibrary';
import type { SignLibraryImpl } from './library';
import { ANIM_BIT, makeSignMaterial } from './shaders';

/**
 * Instanced sign renderer (Agent 2): ONE InstancedMesh / ONE draw call for every sign face, its housing and its
 * hardware (blade arms, roof legs, soffit hangers, posts). Each sign is a box whose front (and for two-sided
 * pieces, back) face carries the artwork — the face is the housing's own surface, so nothing is layered.
 * Coordinates: scroll-local z = anchor − u; track normals (nx, nz along +u) map to world (nx, 0, −nz).
 */
const BLADE_TH = 0.2;   // ≥ 0.16 m between the two faces of a blade (docs/SIGN_RENDERING_RULES.md §4)

export function createSignRenderer(lib: SignLibrary, tier: QualityTier): SignRenderer & { mesh: THREE.InstancedMesh; count(): number } {
  const L = lib as SignLibraryImpl;
  const cap = tier === 'low' ? 1600 : 3600;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const face = new Float32Array(24);
  for (let v = 16; v < 20; v++) face[v] = 1;
  for (let v = 20; v < 24; v++) face[v] = 2;
  geo.setAttribute('aSgFace', new THREE.BufferAttribute(face, 1));
  const aSg = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
  aSg.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aSg', aSg);
  const mat = makeSignMaterial(L.atlas.sdf, L.atlas.col, L.lut, L.atlas.size, L.atlas.rangePx);
  const mesh = new THREE.InstancedMesh(geo, mat, cap);
  mesh.name = 'sg-signs';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  const root = new THREE.Group();
  root.name = 'tk-signs';
  root.add(mesh);
  const M = mesh.instanceMatrix.array as Float32Array;
  const A = aSg.array as Float32Array;
  let n = 0, anchor = 0;
  const animBits = L.defs.map((d) => d.anims.reduce((b, a) => b | (ANIM_BIT[a] ?? 0), 0));

  /** Box with local X = (ax, 0, az) × w, Y = up × h, Z = (−az·… ) chosen as X × Y … written explicitly. */
  function put(cx: number, cy: number, cz: number, zx: number, zz: number, w: number, h: number, d: number, design: number, phase: number, bright: number, flags: number) {
    if (n >= cap) return false;
    const o = n * 16;
    // X = up × Z = (zz, 0, −zx); Y = up; Z = (zx, 0, zz)
    M[o] = zz * w; M[o + 1] = 0; M[o + 2] = -zx * w; M[o + 3] = 0;
    M[o + 4] = 0; M[o + 5] = h; M[o + 6] = 0; M[o + 7] = 0;
    M[o + 8] = zx * d; M[o + 9] = 0; M[o + 10] = zz * d; M[o + 11] = 0;
    M[o + 12] = cx; M[o + 13] = cy; M[o + 14] = cz; M[o + 15] = 1;
    A[n * 4] = design; A[n * 4 + 1] = phase; A[n * 4 + 2] = bright; A[n * 4 + 3] = flags;
    n++;
    return true;
  }

  function add(p: SignPlacement): boolean {
    const di = L.index(p.designId);
    if (di < 0 || n >= cap) return false;
    let nx = p.nx, nz = -p.nz;                        // face normal, world
    const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
    const tx = nz, tz = -nx;                          // tangent (right when facing the sign)
    const fx = p.x, fy = p.y, fz = anchor - p.u;
    const W = p.width, H = p.height;
    let wx = -p.socket.nx, wz = p.socket.nz;          // towards the wall (world)
    const wl = Math.hypot(wx, wz) || 1; wx /= wl; wz /= wl;
    const two = p.twoSided || p.mount === 'blade';
    const th = two ? BLADE_TH : Math.min(0.5, Math.max(0.08, p.mount === 'roof' ? 0.32 : p.depth));
    const back = two ? 0 : th / 2;
    const cx = fx - nx * back, cz = fz - nz * back;
    const ph = p.phase, br = p.brightness;
    // hardware needs up to 3 extra instances; never place half a sign
    if (n + 4 > cap) return false;
    put(cx, fy, cz, nx, nz, W, H, th, di, ph, br, two ? 1 : 0);
    const hw = (x: number, y: number, z: number, ax: number, az: number, w: number, h: number, d: number) => put(x, y, z, ax, az, w, h, d, di, ph, br, 2);
    if (p.mount === 'blade') {
      // two arms from the blade's wall-side edge to the wall, plus a top cap
      const len = Math.max(0.06, p.depth);
      const ex = fx + wx * W / 2, ez = fz + wz * W / 2;
      for (const sy of [-0.38, 0.38]) hw(ex + wx * len / 2, fy + sy * H, ez + wz * len / 2, wx, wz, 0.05, 0.05, len);
      hw(fx + wx * len / 2, fy + H / 2 + 0.03, fz + wz * len / 2, wx, wz, BLADE_TH * 0.7, 0.04, W + len);
    } else if (p.mount === 'roof') {
      const base = p.socket.y, legH = fy - H / 2 - base;
      if (legH > 0.05) for (const s of [-0.36, 0.36]) hw(cx + tx * s * W - nx * th, base + legH / 2, cz + tz * s * W - nz * th, nx, nz, 0.12, legH, 0.12);
    } else if (p.mount === 'soffit') {
      const top = fy + H / 2, hang = p.socket.y - top;
      if (hang > 0.05) for (const s of [-0.4, 0.4]) hw(cx + tx * s * W, top + hang / 2, cz + tz * s * W, nx, nz, 0.035, hang, 0.035);
    } else if (p.mount === 'freestanding') {
      const base = p.socket.y, legH = fy - H / 2 - base;
      if (legH > 0.05) for (const s of [-0.3, 0.3]) hw(cx + tx * s * W, base + legH / 2, cz + tz * s * W, nx, nz, 0.09, legH, 0.09);
    } else if (p.depth > th + 0.04) {
      // deep stand-off: two brackets from the case back to the wall
      const len = p.depth - th, bx = fx - nx * (th + len / 2), bz = fz - nz * (th + len / 2);
      for (const s of [-0.3, 0.3]) hw(bx + tx * s * W, fy, bz + tz * s * W, nx, nz, 0.06, Math.min(H * 0.6, 0.4), len);
    }
    return true;
  }

  return {
    root, mesh,
    count: () => n,
    begin(a: number) { anchor = a; n = 0; },
    add,
    end() {
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, n * 16);
      mesh.instanceMatrix.needsUpdate = true;
      aSg.clearUpdateRanges();
      aSg.addUpdateRange(0, n * 4);
      aSg.needsUpdate = true;
    },
    update(_time: number) { /* all animation is shader-side (U.uTime) */ },
    glow(p: SignPlacement, t: number, out: { r: number; g: number; b: number }) {
      const i = L.index(p.designId);
      if (i < 0) { out.r = out.g = out.b = 0; return; }
      const g = L.glowOf(i), d = L.defs[i];
      let k = p.brightness * 2.2;
      const bits = animBits[i];
      if (bits & 16) k *= 0.78 + 0.22 * Math.sin(t * 1.3 + p.phase * 6.2832);
      if (bits & 1) {
        const P = Math.max(1, d.period ?? 16);
        const ct = (((t / P + p.phase) % 1) + 1) % 1 * P;
        if (ct > P - 0.55 || ct < 0.35) k *= 0.15;
      }
      out.r = g[0] * k; out.g = g[1] * k; out.b = g[2] * k;
    },
  };
}
