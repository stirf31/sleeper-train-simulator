import * as THREE from 'three';
import { CJK_FONTS, hasCjk, strokeGlyph } from '../tokyo/glyphs';

/**
 * Neon sign atlas, generated ONCE at start-up: words drawn on canvases, then converted to signed distance fields
 * (Felzenszwalb–Huttenlocher exact EDT), so tubes stay crisp at any distance and the shader can build a physical
 * tube profile (core / glass / halo) from the distance to each stroke's axis.
 *  R: signed distance to THIN strokes (Light weight = one bent glass tube per stroke) — neon tubes
 *  G: signed distance to HEAVY strokes (Black weight) — light-box letters, telemetry glyph fills
 * Encoding: 0.5 + sd / (2·RANGE) in texels, RANGE = 24 texels at 2048².
 *
 * Layout in a virtual 2048² canvas (top-left origin; v grows downwards, the shader uses the same convention):
 *  y    0..1280  32 vertical blade words (16 columns × 2 rows of 128 × 640: up to five 128-px glyph cells)
 *  y 1280..1792  8 horizontal marquees (2 × 4 strips of 1024 × 128)
 *  y 1792..2048  4 holographic telemetry strips (2 × 2 of 1024 × 128, seamless horizontally for scrolling)
 */
export interface AtlasRect { u: number; v: number; w: number; h: number; n: number }
export interface NeonAtlas {
  tex: THREE.DataTexture;
  size: number;
  rangePx: number;
  /** Half width of a thin (tube) stroke in texels — the tube radius. */
  tubePx: number;
  blades: AtlasRect[];
  marquees: AtlasRect[];
  telemetry: AtlasRect[];
}

const V = 2048;
const BLADES = [
  '居酒屋', '焼鳥', 'ラーメン', 'カラオケ', '新宿', '歌舞伎町', '薬', '寿司', 'ホテル', '麻雀', '喫茶', '映画館',
  'パチンコ', '電気街', '銀座', '酒場', '占い', '焼肉', '湯', '旅館', '中華', 'うどん', '書店', '質屋',
  '未来', '星雲', '光速', '恒星炉', '重力', '量子', '夢', '龍',
];
const MARQUEES = [
  '居酒屋 とりまる', '山手線 新宿⇄東京', 'カラオケ 24時間', 'ホテル 銀河', '炭火焼鳥 一番', '量子通信 第七区',
  'パチンコ 大当り', 'ラーメン横丁',
];
const TELEMETRY = [
  'K-III  3.86×10²⁶ W  ▲0.12%  ',
  'DYSON φ 98.2%  ◆ 04:50:00  ',
  'CHERENKOV Σ 7.71 PeV  ●  ',
  'TETHER-09  Δv 0.003c  ▼  ',
];

/**
 * Draws the atlas canvases immediately; the distance transforms (the expensive part, ~0.3–1 s on slow CPUs) run
 * either synchronously (`sync`, deterministic tests) or time-sliced in ≤ 6 ms tasks so start-up never hitches.
 * Until they finish, the texture reads "far outside every stroke" (no tubes, panels only).
 */
export function buildNeonAtlas(size: 2048 | 1024, sync = true, onReady?: () => void): NeonAtlas {
  const k = size / V;
  const tube = makeCanvas(size), heavy = makeCanvas(size);
  const cjk = hasCjk(tube);
  const blades: AtlasRect[] = [], marquees: AtlasRect[] = [], telemetry: AtlasRect[] = [];
  const cell = 128 * k;
  const thin = (px: number) => `300 ${px}px ${CJK_FONTS}`;
  const bold = (px: number) => `900 ${px}px ${CJK_FONTS}`;
  for (const g of [tube, heavy]) { g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.strokeStyle = '#fff'; }

  // vertical blade words
  BLADES.forEach((w, i) => {
    const chars = Array.from(w);
    const cx = (i % 16) * cell, cy = Math.floor(i / 16) * 640 * k;
    chars.forEach((ch, j) => {
      const x = cx + cell / 2, y = cy + j * cell + cell / 2 + cell * 0.03;
      if (cjk) {
        tube.font = thin(Math.round(cell * 0.78)); tube.fillText(ch, x, y);
        heavy.font = bold(Math.round(cell * 0.8)); heavy.fillText(ch, x, y);
      } else {
        strokeGlyph(tube, cx, cy + j * cell, i * 8 + j, cell, 0.05);
        strokeGlyph(heavy, cx, cy + j * cell, i * 8 + j, cell, 0.13);
      }
    });
    blades.push({ u: cx / size, v: cy / size, w: cell / size, h: (chars.length * cell) / size, n: chars.length });
  });

  // horizontal marquees
  MARQUEES.forEach((w, i) => {
    const x0 = (i % 2) * 1024 * k, y0 = 1280 * k + Math.floor(i / 2) * cell;
    const px = Math.round(cell * 0.72);
    tube.font = thin(px); heavy.font = bold(px);
    let tw = Math.min(1024 * k - 40 * k, Math.max(tube.measureText(w).width, heavy.measureText(w).width));
    if (!cjk) tw = Array.from(w).length * cell * 0.8;
    const width = Math.min(1024 * k, tw + 48 * k);
    const cx = x0 + width / 2, cy = y0 + cell / 2 + cell * 0.03;
    if (cjk) {
      tube.fillText(w, cx, cy, width - 40 * k);
      heavy.fillText(w, cx, cy, width - 40 * k);
    } else {
      Array.from(w).forEach((_, j) => {
        strokeGlyph(tube, x0 + 24 * k + j * cell * 0.8 - cell * 0.1, y0, i * 31 + j, cell, 0.05);
        strokeGlyph(heavy, x0 + 24 * k + j * cell * 0.8 - cell * 0.1, y0, i * 31 + j, cell, 0.13);
      });
    }
    marquees.push({ u: x0 / size, v: y0 / size, w: width / size, h: cell / size, n: Array.from(w).length });
  });

  // telemetry strips (monospace digits + bar sparkline), tiled twice so a horizontal scroll wraps seamlessly
  TELEMETRY.forEach((w, i) => {
    const x0 = (i % 2) * 1024 * k, y0 = 1792 * k + Math.floor(i / 2) * cell;
    const W = 1024 * k;
    for (const g of [tube, heavy]) {
      g.save();
      g.beginPath(); g.rect(x0, y0, W, cell); g.clip();
      // the text period divides the strip width exactly, so the scrolling strip wraps without a seam
      const mono = (px: number) => `${g === tube ? 300 : 700} ${px}px "DejaVu Sans Mono", "Menlo", "Consolas", monospace`;
      g.font = mono(cell * 0.36);
      g.textAlign = 'left';
      const reps = Math.max(1, Math.round(W / g.measureText(w).width));
      g.font = mono(cell * 0.36 * (W / reps) / Math.max(1, g.measureText(w).width));
      for (let rep = 0; rep < reps; rep++) g.fillText(w, x0 + (rep * W) / reps, y0 + cell * 0.3);
      // sparkline: bars along the lower half, period W / 64 so the strip tiles
      g.lineWidth = g === tube ? 2.2 * k : 5 * k;
      g.beginPath();
      for (let b = 0; b <= 64; b++) {
        const h = 0.18 + 0.5 * Math.abs(Math.sin(b * 0.61 + i * 1.7) * Math.cos(b * 0.23 + i));
        const bx = x0 + (b * W) / 64;
        g.moveTo(bx + 4 * k, y0 + cell * 0.93);
        g.lineTo(bx + 4 * k, y0 + cell * (0.93 - 0.42 * h));
      }
      g.moveTo(x0, y0 + cell * 0.95); g.lineTo(x0 + W, y0 + cell * 0.95);
      g.stroke();
      g.restore();
    }
    telemetry.push({ u: x0 / size, v: y0 / size, w: W / size, h: cell / size, n: 0 });
  });

  const rangePx = 24 * k;
  const data = new Uint8Array(size * size * 2).fill(255);
  const tex = new THREE.DataTexture(data, size, size, THREE.RGFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.unpackAlignment = 2;
  tex.name = 'NS.NeonAtlas';
  tex.needsUpdate = true;
  const work = (function* () {
    yield* encodeSdf(tube, size, rangePx, data, 0);
    yield* encodeSdf(heavy, size, rangePx, data, 1);
  })();
  const finish = () => { tex.needsUpdate = true; onReady?.(); };
  if (sync) { while (!work.next().done) { /* run to completion */ } finish(); }
  else {
    const slice = () => {
      const t0 = performance.now();
      while (performance.now() - t0 < 6) if (work.next().done) { finish(); return; }
      setTimeout(slice, 0);
    };
    setTimeout(slice, 0);
  }
  // the Light weight at 0.78 × cell has strokes ≈ 5.4 % of the em wide → half width ≈ 2.7 texels at 128-px cells
  return { tex, size, rangePx, tubePx: 2.8 * k, blades, marquees, telemetry };
}

function makeCanvas(size: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  return g;
}

/** Signed EDT of the canvas' coverage (inside = luminance > 50 %), sub-texel corrected by the coverage itself. */
function* encodeSdf(g: CanvasRenderingContext2D, n: number, range: number, out: Uint8Array, ch: number): Generator<void> {
  const img = g.getImageData(0, 0, n, n).data;
  const N = n * n;
  const outside = new Float32Array(N), inside = new Float32Array(N);
  const INF = 1e20;
  for (let i = 0; i < N; i++) {
    const a = img[i * 4] / 255;
    // anti-aliased edge texels seed sub-texel distances (classic AA-EDT shortcut)
    if (a >= 0.999) { outside[i] = 0; inside[i] = INF; }
    else if (a <= 0.001) { outside[i] = INF; inside[i] = 0; }
    else { const o = Math.max(0, 0.5 - a); const ii = Math.max(0, a - 0.5); outside[i] = o * o; inside[i] = ii * ii; }
  }
  const f = new Float32Array(n), d = new Float32Array(n), z = new Float32Array(n + 1);
  const v = new Uint16Array(n);
  yield;
  yield* edt(outside, n, f, d, v, z);
  yield* edt(inside, n, f, d, v, z);
  const s = 127.5 / range;
  for (let i = 0; i < N; i++) {
    const sd = Math.sqrt(outside[i]) - Math.sqrt(inside[i]);
    out[i * 2 + ch] = Math.max(0, Math.min(255, Math.round(127.5 + sd * s)));
    if ((i & 262143) === 262143) yield;
  }
}

function* edt(grid: Float32Array, n: number, f: Float32Array, d: Float32Array, v: Uint16Array, z: Float32Array): Generator<void> {
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) f[y] = grid[y * n + x];
    edt1d(f, d, v, z, n);
    for (let y = 0; y < n; y++) grid[y * n + x] = d[y];
    if ((x & 63) === 63) yield;
  }
  for (let y = 0; y < n; y++) {
    const o = y * n;
    for (let x = 0; x < n; x++) f[x] = grid[o + x];
    edt1d(f, d, v, z, n);
    for (let x = 0; x < n; x++) grid[o + x] = d[x];
    if ((y & 63) === 63) yield;
  }
}

function edt1d(f: Float32Array, d: Float32Array, v: Uint16Array, z: Float32Array, n: number) {
  let k = 0;
  v[0] = 0; z[0] = -1e20; z[1] = 1e20;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q; z[k] = s; z[k + 1] = 1e20;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dq = q - v[k];
    d[q] = dq * dq + f[v[k]];
  }
}
