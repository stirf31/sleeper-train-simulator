import * as THREE from 'three';
import { Kit, type ArtDef } from './kit';

/**
 * Bakes every design ONCE (deterministic) into two RGBA8 atlases sharing one layout (2048² high, 1024² low):
 *   S (linear): R = tube SDF, G = ink1 SDF, B = tube id (slot << 6 | element), A = ink2 SDF
 *   C (sRGB):   RGB = backing colour, A = backing emission mask
 * SDF encoding: 0.5 + sd / (2·range) with sd in texels (negative inside). Each design is painted on its own small
 * canvas set (native aspect, short side = 100 design units) with a padding ≥ range, so the distance transform never
 * sees a neighbour and mip levels bleed only padding.
 */
export interface Rect { x: number; y: number; w: number; h: number }
export interface SignAtlas {
  sdf: THREE.DataTexture;
  col: THREE.DataTexture;
  size: number;
  rangePx: number;
  /** Per design (same order as defs): rect in texels of the content area, px per design unit, mean glow (linear rgb). */
  rects: Rect[];
  pxPerUnit: number[];
  glow: [number, number, number][];
  ms: number;
}

const V = 2048;
const PAD = 16;
const BASE_AREA = 92000;

/** Shelf packing in virtual 2048² space; shrinks uniformly until everything fits. */
export function layoutAtlas(defs: readonly ArtDef[]): Rect[] {
  let k = 1;
  for (let attempt = 0; attempt < 40; attempt++, k *= 0.965) {
    const sz = defs.map((d) => {
      const R = d.ratio * (d.frames ?? 1);
      const a = BASE_AREA * (d.area ?? 1) * (d.frames ?? 1) * k * k;
      const h = Math.round(Math.sqrt(a / R));
      return { w: Math.round(h * R), h };
    });
    const order = sz.map((_, i) => i).sort((a, b) => sz[b].h - sz[a].h || a - b);
    const out: Rect[] = new Array(defs.length);
    let x = 0, y = 0, shelf = 0, ok = true;
    for (const i of order) {
      const w = sz[i].w + 2 * PAD, h = sz[i].h + 2 * PAD;
      if (x + w > V) { x = 0; y += shelf; shelf = 0; }
      if (y + h > V || w > V) { ok = false; break; }
      out[i] = { x: x + PAD, y: y + PAD, w: sz[i].w, h: sz[i].h };
      x += w; shelf = Math.max(shelf, h);
    }
    if (ok) return out;
  }
  throw new Error('sign atlas: designs do not fit');
}

function canvas(w: number, h: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c.getContext('2d', { willReadFrequently: true })!;
}

export function bakeSignAtlas(defs: readonly ArtDef[], size: 2048 | 1024): SignAtlas {
  const t0 = performance.now();
  const kk = size / V;
  const rangePx = 12 * kk;
  const layout = layoutAtlas(defs);
  const S = new Uint8Array(size * size * 4);
  const C = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) { S[i * 4] = 255; S[i * 4 + 1] = 255; S[i * 4 + 3] = 255; C[i * 4 + 3] = 0; }
  const rects: Rect[] = [], ppu: number[] = [], glow: [number, number, number][] = [];
  defs.forEach((d, di) => {
    const L = layout[di];
    const r: Rect = { x: Math.round(L.x * kk), y: Math.round(L.y * kk), w: Math.round(L.w * kk), h: Math.round(L.h * kk) };
    const pad = Math.round(PAD * kk);
    const cw = r.w + 2 * pad, ch = r.h + 2 * pad;
    const F = d.frames ?? 1;
    const W = (d.ratio >= 1 ? 100 * d.ratio : 100) * F, H = d.ratio >= 1 ? 100 : 100 / d.ratio;
    const s = r.h / H;
    const g = [0, 1, 2, 3, 4, 5].map(() => canvas(cw, ch));
    for (const c of g) { c.fillStyle = '#000'; c.fillRect(0, 0, cw, ch); c.setTransform(s, 0, 0, s, pad, pad); }
    const k = new Kit(W, H, s, d, g[0], g[1], g[2], g[3], g[4], g[5]);
    d.paint(k);
    k.finishIds();
    const px = g.map((c) => c.getImageData(0, 0, cw, ch).data);
    const sd = [sdf(px[0], cw, ch, rangePx), sdf(px[1], cw, ch, rangePx), sdf(px[2], cw, ch, rangePx)];
    const idp = px[3], bg = px[4], lit = px[5];
    let gr = 0, gg = 0, gb = 0, n = 0;
    for (let y = 0; y < ch; y++) {
      const ay = Math.min(size - 1, Math.max(0, r.y - pad + y));
      for (let x = 0; x < cw; x++) {
        const ax = Math.min(size - 1, Math.max(0, r.x - pad + x));
        const o = (ay * size + ax) * 4, p = y * cw + x, q = p * 4;
        S[o] = sd[0][p]; S[o + 1] = sd[1][p]; S[o + 3] = sd[2][p];
        S[o + 2] = idp[q + 1] > 96 ? Math.min(255, Math.round((idp[q] * 255) / idp[q + 1])) : 0;
        // backing: clamp-extend the content edge into the padding (no dark rims in the mips)
        const ex = Math.min(cw - pad - 1, Math.max(pad, x)), ey = Math.min(ch - pad - 1, Math.max(pad, y));
        const e = (ey * cw + ex) * 4;
        C[o] = bg[e]; C[o + 1] = bg[e + 1]; C[o + 2] = bg[e + 2]; C[o + 3] = lit[e];
        // mean emitted light (for CPU glow): tubes (inside) + lit backing
        if (((x | y) & 3) === 0 && x >= pad && y >= pad && x < cw - pad && y < ch - pad) {
          n++;
          if (sd[0][p] < 128) {
            const sl = d.tubes[(S[o + 2] >> 6) & 3] ?? d.tubes[0];
            gr += sl.c[0] * 3; gg += sl.c[1] * 3; gb += sl.c[2] * 3;
          }
          const l = lit[e] / 255 * (d.bgI ?? 1) * 0.6;
          gr += l * srgb(bg[e]); gg += l * srgb(bg[e + 1]); gb += l * srgb(bg[e + 2]);
        }
      }
    }
    rects.push(r); ppu.push(s);
    glow.push([gr / Math.max(1, n), gg / Math.max(1, n), gb / Math.max(1, n)]);
  });
  const mk = (data: Uint8Array, cs: THREE.ColorSpace, name: string) => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.colorSpace = cs; t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.anisotropy = 4; t.name = name; t.needsUpdate = true;
    return t;
  };
  return {
    sdf: mk(S, THREE.NoColorSpace, 'NS.SignSdf'), col: mk(C, THREE.SRGBColorSpace, 'NS.SignCol'),
    size, rangePx, rects, pxPerUnit: ppu, glow, ms: Math.round(performance.now() - t0),
  };
}

const srgb = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };

/** Signed EDT (Felzenszwalb–Huttenlocher) of a canvas' red channel, sub-texel seeded by AA coverage. */
function sdf(img: Uint8ClampedArray, w: number, h: number, range: number): Uint8Array {
  const N = w * h, out = new Uint8Array(N);
  let any = false;
  for (let i = 0; i < N; i++) if (img[i * 4] > 0) { any = true; break; }
  if (!any) return out.fill(255);
  const o = new Float32Array(N), ins = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = img[i * 4] / 255;
    if (a >= 0.999) { o[i] = 0; ins[i] = 1e20; } else if (a <= 0.001) { o[i] = 1e20; ins[i] = 0; } else { const p = Math.max(0, 0.5 - a), q = Math.max(0, a - 0.5); o[i] = p * p; ins[i] = q * q; }
  }
  const m = Math.max(w, h);
  const f = new Float32Array(m), d = new Float32Array(m), z = new Float32Array(m + 1), v = new Uint16Array(m);
  edt(o, w, h, f, d, v, z); edt(ins, w, h, f, d, v, z);
  const s = 127.5 / range;
  for (let i = 0; i < N; i++) out[i] = Math.max(0, Math.min(255, Math.round(127.5 + (Math.sqrt(o[i]) - Math.sqrt(ins[i])) * s)));
  return out;
}
function edt(g: Float32Array, w: number, h: number, f: Float32Array, d: Float32Array, v: Uint16Array, z: Float32Array) {
  for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) f[y] = g[y * w + x]; e1(f, d, v, z, h); for (let y = 0; y < h; y++) g[y * w + x] = d[y]; }
  for (let y = 0; y < h; y++) { const o = y * w; for (let x = 0; x < w; x++) f[x] = g[o + x]; e1(f, d, v, z, w); for (let x = 0; x < w; x++) g[o + x] = d[x]; }
}
function e1(f: Float32Array, d: Float32Array, v: Uint16Array, z: Float32Array, n: number) {
  let k = 0; v[0] = 0; z[0] = -1e20; z[1] = 1e20;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) { k--; s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
    k++; v[k] = q; z[k] = s; z[k + 1] = 1e20;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; const dq = q - v[k]; d[q] = dq * dq + f[v[k]]; }
}
