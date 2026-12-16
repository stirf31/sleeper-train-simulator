import * as THREE from 'three';
import { hash2 } from '../../core/random';
import type { BuildingSocket, NeonFlicker } from '../../types/tokyoLighting';
import type { AtlasRect, NeonAtlas } from './neonAtlas';
import { FLICKER_CODE, PIECE, SIGN } from './neonShaders';
import type { BZone, NeonLights } from './neonLights';

/**
 * Socket → instance layout (CPU, only when the registry or the window changes; writes preallocated buffers).
 * Frames: socket normal n (outward), up y, tangent t = (n.z, 0, −n.x) so t × y = n (text reads from the street).
 *  facade   tall  → double-faced blade box (two sign planes ±t + steel case) on two arms, 0.35 m off the wall
 *           wide  → marquee / light box / skeleton letters on glass rails, on stand-offs 0.22 m off the wall
 *           strip → holographic telemetry (Kardashev) 0.1 m off the wall
 *  roof     → billboard on legs facing the track;  skybridge → telemetry / marquee on its side
 *  plaza    → rotating neon tesseract on a pedestal;  arch → hanging light-frames or a transit marquee
 * Sign cases are OPEN steel rims (PIECE.caseRim / caseBack) closed by the sign planes themselves: every sign plane
 * lies exactly on the open face of its case, the case is CASE_INSET smaller in width / height, so no surface lies
 * behind a sign face at any distance (rules: docs/SIGN_RENDERING_RULES.md).
 */
export const NZ_SIGN = -1; // socket normals are given along +u; train-local z = d − u

type V3 = [number, number, number];
const PAL: Record<string, V3> = {
  red: [1.0, 0.13, 0.05], cyan: [0.08, 0.8, 1.0], amber: [1.0, 0.46, 0.06], magenta: [0.78, 0.07, 1.0],
  cherenkov: [0.14, 0.36, 1.0], green: [0.2, 1.0, 0.4], pink: [1.0, 0.22, 0.5], white: [0.8, 0.88, 1.0],
};
const ERA: Record<BuildingSocket['era'], string[]> = {
  showa: ['red', 'amber', 'pink', 'green', 'red', 'cyan', 'amber'],
  heisei: ['magenta', 'cyan', 'red', 'pink', 'amber', 'cyan'],
  kardashev: ['cyan', 'cherenkov', 'white', 'magenta', 'cherenkov'],
};
const EDGES4: [number, number][] = [];
for (let i = 0; i < 16; i++) for (let a = 0; a < 4; a++) { const o = i ^ (1 << a); if (i < o) EDGES4.push([i, o]); }

export class NeonMount {
  /** Dev / QA: force every sign plane to one SIGN type (−1 = off). */
  static forceType = -1;
  /** Phase 8: the sign library renderer (signs/) owns every sign; this mounts only the kinetic installations. */
  signsOff = false;
  signs = 0; pieces = 0; kin = 0; installs = 0;
  private sR: Float32Array; private sC: Float32Array; private sC2: Float32Array; private sM: Float32Array;
  private pK: Float32Array; private pI: Float32Array;
  private k0: Float32Array; private k1: Float32Array; private k2: Float32Array; private k3: Float32Array;
  private sMat: Float32Array; private pMat: Float32Array;
  // per-socket scratch
  private signCap: number; private pieceCap: number; private kinCap: number;

  constructor(readonly sign: THREE.InstancedMesh, readonly piece: THREE.InstancedMesh, readonly kinetic: THREE.InstancedMesh,
    private atlas: NeonAtlas, private lights: NeonLights, private maxInstalls: number) {
    const a = (m: THREE.InstancedMesh, name: string) => (m.geometry.getAttribute(name) as THREE.InstancedBufferAttribute).array as Float32Array;
    this.sR = a(sign, 'aNbRect'); this.sC = a(sign, 'aNbCol'); this.sC2 = a(sign, 'aNbCol2'); this.sM = a(sign, 'aNbMeta');
    this.pK = a(piece, 'aNbPiece'); this.pI = a(piece, 'aNbPieceI');
    this.k0 = a(kinetic, 'aNbK0'); this.k1 = a(kinetic, 'aNbK1'); this.k2 = a(kinetic, 'aNbK2'); this.k3 = a(kinetic, 'aNbK3');
    this.sMat = sign.instanceMatrix.array as Float32Array; this.pMat = piece.instanceMatrix.array as Float32Array;
    this.signCap = sign.instanceMatrix.count; this.pieceCap = piece.instanceMatrix.count; this.kinCap = kinetic.instanceMatrix.count;
  }

  begin() { this.signs = 0; this.pieces = 0; this.kin = 0; this.installs = 0; this.lights.count = 0; }

  end() {
    for (const m of [this.sign, this.piece, this.kinetic]) {
      m.instanceMatrix.needsUpdate = true;
      for (const k in m.geometry.attributes) { const at = m.geometry.attributes[k]; if ((at as THREE.InstancedBufferAttribute).isInstancedBufferAttribute) at.needsUpdate = true; }
    }
    this.sign.count = this.signs; this.piece.count = this.pieces; this.kinetic.count = this.kin;
    this.sign.visible = this.signs > 0; this.piece.visible = this.pieces > 0; this.kinetic.visible = this.kin > 0;
  }

  /** Mount one socket. (x, y, z) scroll-local position; `far` = beyond the near band (one element per socket). */
  mount(s: BuildingSocket, x: number, y: number, z: number, far = false) {
    const h = (k: number) => hash2(s.buildingId, (Math.round(s.u * 4) + Math.round(s.y * 4) * 7919) | 0, 4500 + k);
    const ph = h(4);
    let nx = s.nx, nz = s.nz * NZ_SIGN;
    const nl = Math.hypot(nx, nz);
    if (s.kind === 'billboard' || s.kind === 'ledwall') return;     // megaAds.ts owns these
    if (this.signsOff && s.kind !== 'plaza' && s.kind !== 'arch') return;
    if (s.kind === 'plaza') return s.archetype === 'temple-podium' ? undefined : this.tesseract(s, x, y, z, ph, h(5));
    if (s.kind === 'arch') {
      // viaduct soffits: some carry light-frames, some a transit marquee, the rest stay dark (rhythm, not wallpaper)
      // keep clear of the central pier line when the soffit sits next to the track
      const clear = Math.abs(x) < 9 ? 2 * (Math.abs(x) - 1.9) : 99;
      const r0 = h(6);
      if (r0 < 0.22) return clear < 2.6 ? undefined : this.frames(s, x, y, z, ph, h(5), clear / 2);
      if (this.signsOff || r0 > 0.6 || far || clear < 2.6) return;
      const r = this.atlas.marquees[h(7) < 0.5 ? 1 : 5];
      const W = Math.min(s.width * 0.6, 7, clear), H = W / (r.w / r.h) * 1.3 + 0.2, drop = 0.6;
      const cy = y - drop - H / 2;
      for (const sg of [1, -1]) this.plane(SIGN.marquee, x, cy, z + sg * 0.09, sg, 0, W, H, r, PAL.cyan, PAL.amber, 1.6, 'steady', ph, s.era);
      this.box(PIECE.caseRim, x, cy, z, 1, 0, W - CASE_INSET, H - CASE_INSET, 0.18);
      for (const sx of [-0.4, 0.4]) this.box(PIECE.steel, x + sx * W, y - drop / 2, z, 1, 0, 0.04, drop, 0.04);
      this.zone(x, cy, z, W / 2, H / 2, 1, 0, PAL.cyan, 1.4, 10, 'steady', ph);
      return;
    }
    if (nl < 0.3) { nx = x > 0 ? -1 : 1; nz = 0; } else { nx /= nl; nz /= nl; }
    if (s.kind === 'roof') {
      // billboard on a frame, facing the track
      const fx = x > 0 ? -1 : 1;
      const tall = h(8) < 0.35;
      const r = tall ? this.blade(h(9), 5) : this.atlas.marquees[Math.floor(h(9) * 8)];
      const ra = r.w / r.h;
      let W = Math.min(s.width * 0.85, tall ? 4 : 18), H = tall ? W / ra * 1.15 : W / ra * 1.3;
      if (H > 14) { W *= 14 / H; H = 14; }
      const leg = 1.2 + 2.5 * h(10), cy = y + leg + H / 2;
      const ax = 0, az = -fx;                                   // tangent so that the plane faces fx
      const c = this.colours(s.era, h(1), h(2));
      const fl = flickerOf(s.era, h(3));
      this.plane(tall ? (h(19) < 0.3 ? SIGN.bladeBox : SIGN.bladeTube) : (s.era === 'showa' ? SIGN.marqueeBulbs : SIGN.marquee), x + fx * 0.12, cy, z, ax, az, W, H, r, c[0], c[1], 2.0, fl, ph, s.era);
      this.box(PIECE.caseBack, x - fx * 0.03, cy, z, ax, az, W - CASE_INSET, H - CASE_INSET, 0.3);   // front = the sign plane
      for (const sx of [-0.38, 0.38]) this.box(PIECE.steel, x - fx * 0.05, y + leg / 2, z + az * sx * W, ax, az, 0.16, leg, 0.16);
      this.zone(x + fx * 1.0, cy, z, W / 2, H / 2, ax, az, c[0], 1.5 + 0.12 * Math.sqrt(W * H), 8 + 1.6 * Math.sqrt(W * H), fl, ph);
      return;
    }
    const tx = nz, tz = -nx;                                    // tangent along the wall (t × up = n)
    const W = s.width, H = s.height, y0 = y - H / 2, top = y + H / 2;
    if (s.kind === 'skybridge' || H < 2.4) {
      // narrow band: telemetry (Kardashev) or one marquee
      if (s.era === 'kardashev') this.telemetry(x, y, z, nx, nz, tx, tz, W * 0.9, Math.min(H * 0.8, 1.4), h(11), ph);
      else this.marquee(x, y, z, nx, nz, tx, tz, Math.min(W * 0.85, 10), H * 0.9, s.era, h(16), ph);
      return;
    }
    // a whole façade: the Shinjuku rhythm — shopfront marquee at street level, columns of stacked blades along the
    // edges above it, Kardashev telemetry bands / tall light-box banners higher up
    const street = y0 < STREET + 9;
    // curved / chamfered towers: keep flat signage near the socket centre so its ends never float off the skin
    const curved = s.archetype === 'glass-monolith' || s.archetype === 'deco-arcology';
    const reach = curved ? Math.min(W / 2 - 1.0, 2.5) : W / 2 - 1.0;
    const flatW = curved ? Math.min(W * 0.75, 7) : W * 0.75;
    let k = 20;
    if (street && !far && (s.era !== 'kardashev' || h(30) < 0.5)) {
      this.marquee(x + tx * (W * 0.12 * (h(31) - 0.5)), Math.max(y0 + 1.3, STREET + 3.7), z + tz * (W * 0.12 * (h(31) - 0.5)), nx, nz, tx, tz, Math.min(flatW, 11), 2.0, s.era, h(32), h(33));
    }
    const cols = far ? 1 : s.era === 'kardashev' ? 1 : Math.max(1, Math.min(4, Math.floor(W / 6)));
    const base = street ? Math.max(y0 + 1.3, STREET + 3.7) + 2.6 : y0 + 1.5;
    const ceil = Math.min(top - 1.0, base + (s.era === 'showa' ? 34 : 26));
    for (let c = 0; c < cols; c++) {
      const along = cols === 1 ? (h(34) < 0.5 ? -1 : 1) * reach : -reach + (c * 2 * reach) / (cols - 1);
      const px = x + tx * along, pz = z + tz * along;
      if (s.era === 'kardashev') {
        // one tall light-box banner high on the tower
        const bh = Math.min(16, ceil - base);
        if (bh > 4) this.bladeAt(px, base + (ceil - base - bh) * h(35) + bh / 2, pz, nx, nz, tx, tz, bh, s.era, h(36), h(37), true);
        continue;
      }
      let yy = base;
      for (let j = 0; j < 6 && yy < ceil - 2.5; j++) {
        const hv = h(k++);
        const bh = Math.min(ceil - yy, 4.0 + 5.0 * h(k++));
        if (hv < 0.72) this.bladeAt(px, yy + bh / 2, pz, nx, nz, tx, tz, bh, s.era, h(k++), h(k++), false);
        yy += bh + 0.5 + 1.5 * h(k++);
        if (far) break;
      }
    }
    // sidewalk standing light boxes (oki-kanban) in front of street-level shops: low, strong pools on the snow
    if (street && !far) {
      const n = s.era === 'kardashev' ? (h(50) < 0.4 ? 1 : 0) : 1 + (h(51) < 0.5 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const along = (h(52 + i) - 0.5) * 2 * Math.max(0, reach - 0.5);
        this.standee(x + tx * along + nx * (1.2 + 0.8 * h(54 + i)), z + tz * along + nz * (1.2 + 0.8 * h(54 + i)), nx, nz, s.era, h(56 + i));
      }
    }
    if (s.era !== 'showa' && !far) {
      const n = s.era === 'kardashev' ? 2 : h(40) < 0.4 ? 1 : 0;
      for (let i = 0; i < n; i++) this.telemetry(x, base + (ceil - base) * (0.3 + 0.5 * h(41 + i)), z, nx, nz, tx, tz, flatW, 0.9 + 0.5 * h(43 + i), h(45 + i), h(47 + i));
    }
  }

  /** (letters, border): the letter colour is always a saturated gas colour; the border may be white. */
  private colours(era: BuildingSocket['era'], a: number, b: number): [V3, V3] {
    const pal = ERA[era] ?? ERA.heisei;
    let i = Math.floor(a * pal.length);
    if (pal[i] === 'white') i = (i + 1) % pal.length;
    let j = Math.floor(b * pal.length);
    if (pal[j] === pal[i]) j = (j + 1) % pal.length;
    return [PAL[pal[i]], PAL[pal[j]]];
  }

  /** Double-faced projecting blade sign on two arms, its wall point at (x, cy, z). */
  private bladeAt(x: number, cy: number, z: number, nx: number, nz: number, tx: number, tz: number, Hmax: number,
    era: BuildingSocket['era'], hv: number, hw: number, banner: boolean) {
    const maxN = Math.max(1, Math.min(5, Math.floor(Hmax / (banner ? 2.4 : 1.0))));
    const r = this.blade(hv, maxN);
    let W = banner ? 2.2 + 1.2 * hw : 1.0 + 0.8 * hw;
    let H = W * r.n * 0.95 + W * 0.3;
    if (H > Hmax) { W *= Hmax / H; H = Hmax; }
    const gap = banner ? 0.6 : 0.35, th = banner ? 0.4 : 0.24;
    const cx = x + nx * (gap + W / 2), cz = z + nz * (gap + W / 2);
    const [c1, c2] = this.colours(era, fract(hv * 13.7), fract(hw * 7.3));
    const fl = flickerOf(era, fract(hv * 31.1));
    const ph = fract(hv * 91.7 + hw * 3.1);
    const type = banner || fract(hw * 5.3) < (era === 'kardashev' ? 0.5 : 0.18) ? SIGN.bladeBox : SIGN.bladeTube;
    const I = banner ? 1.7 : 1.5;
    // the two faces ARE the case's sides: planes exactly on the open ±Z faces of the rim, back to back (th apart)
    this.plane(type, cx - tx * th / 2, cy, cz - tz * th / 2, nx, nz, W, H, r, c1, c2, I, fl, ph, era);
    this.plane(type, cx + tx * th / 2, cy, cz + tz * th / 2, -nx, -nz, W, H, r, c1, c2, I, fl, ph, era);
    this.box(PIECE.caseRim, cx, cy, cz, nx, nz, W - CASE_INSET, H - CASE_INSET, th);
    for (const sy of [-0.36, 0.36]) this.box(PIECE.steel, x + nx * gap / 2, cy + sy * H, z + nz * gap / 2, nx, nz, gap + 0.05, 0.06, 0.06);
    if (!banner) this.box(PIECE.transformer, x + nx * 0.13 + tx * 0.45, cy - H * 0.3, z + nz * 0.13 + tz * 0.45, tx, tz, 0.34, 0.46, 0.26);
    this.zone(cx + nx * W * 0.3, cy, cz + nz * W * 0.3, 0.15, H / 2, nx, nz, mix(c1, c2, 0.08), I * (0.75 + 0.1 * H), 6 + 1.4 * H, fl, ph);
  }

  /** Free-standing double-faced light box on short legs, standing on the street, faces along the wall. */
  private standee(x: number, z: number, nx: number, nz: number, era: BuildingSocket['era'], hv: number) {
    const r = this.blade(hv, 3);
    const W = 0.5 + 0.15 * fract(hv * 3.3), H = Math.min(1.6, W * r.n * 0.95 + W * 0.3), leg = 0.28, th = 0.16;
    const cy = STREET + leg + H / 2;
    const [c1, c2] = this.colours(era, fract(hv * 5.1), fract(hv * 9.7));
    const ph = fract(hv * 77.7);
    const tx = nz, tz = -nx;
    for (const sg of [-1, 1]) this.plane(SIGN.bladeBox, x + sg * tx * th / 2, cy, z + sg * tz * th / 2, -sg * nx, -sg * nz, W, H, r, c1, c2, 1.3, flickerOf(era, fract(hv * 13.1)), ph, era);
    this.box(PIECE.caseRim, x, cy, z, nx, nz, W - CASE_INSET, H - CASE_INSET, th);
    for (const sx of [-0.35, 0.35]) this.box(PIECE.steel, x + nx * sx * W, STREET + leg / 2, z + nz * sx * W, nx, nz, 0.04, leg, th * 0.8);
    this.zone(x, cy, z, 0.1, H / 2, nx, nz, mix(c2, c1, 0.6), 1.3, 8, 'steady', ph);
  }

  /** Horizontal marquee / light box / skeleton letters flush on the wall at (x, cy, z). */
  private marquee(x: number, cy: number, z: number, nx: number, nz: number, tx: number, tz: number, Wmax: number, Hmax: number,
    era: BuildingSocket['era'], hv: number, ph: number) {
    const r = this.atlas.marquees[Math.floor(hv * 8)];
    const ra = r.w / r.h;
    let W = Math.min(Wmax, 14), H = W / ra * 1.3 + 0.12;
    if (H > Hmax) { H = Hmax; W = Math.min(W, (H - 0.12) / 1.3 * ra); }
    const [c1, c2] = this.colours(era, fract(hv * 17.3), fract(hv * 29.9));
    const fl = flickerOf(era, fract(hv * 41.7));
    const skel = era !== 'showa' && fract(hv * 53.1) < 0.4;
    const q = fract(hv * 61.3);
    const off = 0.4;
    const px = x + nx * off, pz = z + nz * off;
    const type = skel ? SIGN.skeleton : era === 'showa' && q < 0.55 ? SIGN.marqueeBulbs : q < 0.85 ? SIGN.marquee : SIGN.bladeBox;
    this.plane(type, px, cy, pz, tx, tz, W, H, r, c1, c2, 1.5, fl, ph, era);
    if (skel) {
      // glass rails 0.17 m behind the letters (pins carry the tubes), never right under them
      const rail = off - 0.17;
      for (const sy of [-0.2, 0.2]) {
        this.box(PIECE.glassRail, x + nx * rail, cy + sy * H, z + nz * rail, tx, tz, W * 1.02, 0.045, 0.03, c1, 1.5);
        for (const sx of [-0.45, 0.45]) this.box(PIECE.steel, x + nx * rail / 2 + tx * sx * W, cy + sy * H, z + nz * rail / 2 + tz * sx * W, tx, tz, 0.04, 0.04, rail);
      }
    } else {
      // light-box case 0.15 deep whose open front is the sign plane
      this.box(PIECE.caseBack, x + nx * (off - 0.075), cy, z + nz * (off - 0.075), tx, tz, W - CASE_INSET, H - CASE_INSET, 0.15);
      for (const sx of [-0.4, 0.4]) this.box(PIECE.steel, x + nx * (off - 0.14) / 2 + tx * sx * W, cy + 0.25 * H, z + nz * (off - 0.14) / 2 + tz * sx * W, tx, tz, 0.05, 0.05, off - 0.14);
    }
    this.box(PIECE.transformer, x + nx * 0.13 + tx * (W / 2 + 0.35), cy + H * 0.2, z + nz * 0.13 + tz * (W / 2 + 0.35), tx, tz, 0.34, 0.42, 0.26);
    this.zone(px + nx * 0.6, cy, pz + nz * 0.6, W / 2, H / 2, tx, tz, mix(c1, c2, 0.08), 1.0 + 0.1 * Math.sqrt(W * H), 6 + 1.5 * Math.sqrt(W * H), fl, ph);
  }

  /** Holographic telemetry strip flush on the wall. */
  private telemetry(x: number, cy: number, z: number, nx: number, nz: number, tx: number, tz: number, W: number, H: number, hv: number, ph: number) {
    const r = this.atlas.telemetry[Math.floor(hv * 4)];
    const px = x + nx * 0.1, pz = z + nz * 0.1;
    const c1 = hv < 0.5 ? PAL.cyan : PAL.cherenkov, c2 = hv < 0.5 ? PAL.cherenkov : PAL.magenta;
    this.plane(SIGN.telemetry, px, cy, pz, tx, tz, W, H, r, c1, c2, 1.3, fract(hv * 7.7) < 0.4 ? 'pulse' : 'steady', ph, 'kardashev');
    this.box(PIECE.caseBack, x + nx * 0.055, cy, z + nz * 0.055, tx, tz, W - CASE_INSET, H - CASE_INSET, 0.09);
    this.zone(px + nx * 0.5, cy, pz + nz * 0.5, W / 2, H / 2, tx, tz, c1, 0.9, 6 + 0.4 * W, 'steady', ph);
  }

  private blade(hv: number, maxN: number): AtlasRect {
    const b = this.atlas.blades;
    for (let k = 0; k < b.length; k++) { const r = b[(Math.floor(hv * b.length) + k * 5) % b.length]; if (r.n <= maxN) return r; }
    return b[6];
  }

  private plane(type: number, x: number, y: number, z: number, ax: number, az: number, W: number, H: number, r: AtlasRect,
    c1: V3, c2: V3, I: number, fl: NeonFlicker, ph: number, era: BuildingSocket['era']) {
    const i = this.signs;
    if (i >= this.signCap) return;
    this.signs++;
    writeM(this.sMat, i, ax, az, W, H, 1, x, y, z);
    this.sR[i * 4] = r.u; this.sR[i * 4 + 1] = r.v; this.sR[i * 4 + 2] = r.w; this.sR[i * 4 + 3] = r.h;
    const eraK = era === 'kardashev' ? 1.15 : era === 'showa' ? 0.9 : 1;
    this.sC[i * 4] = c1[0]; this.sC[i * 4 + 1] = c1[1]; this.sC[i * 4 + 2] = c1[2]; this.sC[i * 4 + 3] = I * eraK;
    this.sC2[i * 4] = c2[0]; this.sC2[i * 4 + 1] = c2[1]; this.sC2[i * 4 + 2] = c2[2]; this.sC2[i * 4 + 3] = r.n;
    this.sM[i * 4] = NeonMount.forceType >= 0 ? NeonMount.forceType : type; this.sM[i * 4 + 1] = FLICKER_CODE[fl]; this.sM[i * 4 + 2] = ph; this.sM[i * 4 + 3] = (ph * 65536) | 0;
  }

  private box(kind: number, x: number, y: number, z: number, ax: number, az: number, sx: number, sy: number, sz: number, tint: V3 = PAL.white, I = 0) {
    const i = this.pieces;
    if (i >= this.pieceCap) return;
    this.pieces++;
    writeM(this.pMat, i, ax, az, sx, sy, sz, x, y, z);
    this.pK[i * 4] = kind; this.pK[i * 4 + 1] = tint[0]; this.pK[i * 4 + 2] = tint[1]; this.pK[i * 4 + 3] = tint[2];
    this.pI[i] = I;
  }

  private zone(x: number, y: number, z: number, hw: number, hh: number, tx: number, tz: number, c: V3, k: number, radius: number, fl: NeonFlicker, ph: number) {
    const zn: BZone | undefined = this.lights.next();
    if (!zn) return;
    // back to track space: u = anchor-relative z → the caller's origin (scroll-local z = anchor − u)
    zn.x = x; zn.y = y; zn.u = this.uOf(z);
    zn.r = c[0]; zn.g = c[1]; zn.b = c[2];
    zn.intensity = k; zn.radius = Math.min(22, radius);
    zn.flicker = fl; zn.flickerPhase = ph; zn.seed = (ph * 65536) | 0;
    zn.halfW = hw; zn.halfH = hh; zn.tx = tx; zn.tz = tz;
  }
  /** Set by the system before mounting: scroll-local z → track distance. */
  anchor = 0;
  private uOf(z: number) { return this.anchor - z; }

  private tesseract(s: BuildingSocket, x: number, y: number, z: number, ph: number, hv: number) {
    if (this.installs >= this.maxInstalls) return;
    const size = Math.max(2, Math.min(6.5, Math.min(s.width, s.height) * 0.32));
    const ped = 1.2 + size * 0.15, cy = y + ped + size * 1.05;
    const cols: V3[] = [PAL.cherenkov, PAL.green, PAL.magenta];
    for (let e = 0; e < 32; e++) {
      const [a, b] = EDGES4[e];
      this.bar(a, b, 0, e, x, cy, z, size, cols[(e * 5 + Math.floor(e / 8) * 3) % 3], 2.4, ph, hv * 6.28, 0.05 + size * 0.006);
    }
    this.box(PIECE.pedestal, x, y + ped / 2, z, 1, 0, 0.5, ped, 0.5);
    this.box(PIECE.steel, x, y + 0.05, z, 1, 0, size * 1.2, 0.1, size * 1.2);
    this.zone(x, cy, z, size * 0.8, size * 0.8, 1, 0, [0.45, 0.5, 1.0], 4.5, 12 + size * 2.5, 'pulse', ph);
    this.installs++;
  }

  private frames(s: BuildingSocket, x: number, y: number, z: number, ph: number, hv: number, maxHalf = 99) {
    if (this.installs >= this.maxInstalls) return;
    const size = Math.max(1.2, Math.min(5, s.width * 0.25, maxHalf / 1.42));
    const cy = y - 1.0 - size;
    const c = hv < 0.5 ? PAL.magenta : PAL.cyan, c2 = hv < 0.5 ? PAL.cyan : PAL.amber;
    for (let k = 0; k < 6; k++) for (let e = 0; e < 4; e++) {
      this.bar(k * 4 + e, k * 4 + ((e + 1) & 3), 1, k * 4 + e, x, cy, z, size, k % 2 ? c2 : c, 2.2, ph, 0, 0.045 + size * 0.005);
    }
    for (const sx of [-0.3, 0.3]) this.box(PIECE.steel, x + sx * size, y - 0.5, z, 1, 0, 0.03, 1.0, 0.03);
    this.zone(x, cy, z, size, size, 1, 0, mix(c, c2, 0.4), 4, 10 + size * 2.5, 'pulse', ph);
    this.installs++;
  }

  private bar(a: number, b: number, kind: number, e: number, x: number, y: number, z: number, size: number, c: V3, I: number, ph: number, yaw: number, rad: number) {
    const i = this.kin;
    if (i >= this.kinCap) return;
    this.kin++;
    this.k0[i * 4] = a; this.k0[i * 4 + 1] = b; this.k0[i * 4 + 2] = kind; this.k0[i * 4 + 3] = e;
    this.k1[i * 4] = x; this.k1[i * 4 + 1] = y; this.k1[i * 4 + 2] = z; this.k1[i * 4 + 3] = size;
    this.k2[i * 4] = c[0]; this.k2[i * 4 + 1] = c[1]; this.k2[i * 4 + 2] = c[2]; this.k2[i * 4 + 3] = I;
    this.k3[i * 4] = ph; this.k3[i * 4 + 1] = yaw; this.k3[i * 4 + 2] = rad; this.k3[i * 4 + 3] = this.installs;
  }
}

const STREET = -14;
/** Sign cases are this much smaller (m) than their sign plane in width and height: the plane's edge overlaps the
 * open rim, so the joint never cracks and nothing of the case lies behind the face. */
const CASE_INSET = 0.006;
const fract = (v: number) => v - Math.floor(v);
function flickerOf(era: BuildingSocket['era'], r: number): NeonFlicker {
  // only a few tired tubes in the old Showa layer stutter now and then; everything else burns steadily
  return era === 'showa' ? (r < 0.05 ? 'buzz' : r < 0.6 ? 'hum60' : 'steady') : era === 'heisei' ? (r < 0.25 ? 'hum60' : 'steady') : 'steady';
}
function mix(a: V3, b: V3, t: number): V3 { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

/** Column-major instance matrix with X = (ax, 0, az)·sx, Y = up·sy, Z = (−az, 0, ax)·sz, origin (x, y, z). */
function writeM(m: Float32Array, i: number, ax: number, az: number, sx: number, sy: number, sz: number, x: number, y: number, z: number) {
  const o = i * 16;
  m[o] = ax * sx; m[o + 1] = 0; m[o + 2] = az * sx; m[o + 3] = 0;
  m[o + 4] = 0; m[o + 5] = sy; m[o + 6] = 0; m[o + 7] = 0;
  m[o + 8] = -az * sz; m[o + 9] = 0; m[o + 10] = ax * sz; m[o + 11] = 0;
  m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
}
