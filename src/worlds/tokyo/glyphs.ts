import * as THREE from 'three';
import { mulberry32 } from '../../core/random';

/** 8 × 8 glyph atlas (white on black, 128 px cells) drawn once at startup. */
export const ATLAS_N = 8;
const CELL = 128;
/** CJK font stack (Japanese forms first). */
export const CJK_FONTS = '"Noto Sans CJK JP", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "Noto Sans JP", "Meiryo", sans-serif';
const CHARS = '新宿東京有楽町駅酒電夢光渋谷池袋銀座秋葉原品川上野浅草神田中央線営業居屋焼鳥麺寿司薬映画館未来星雲雨夜龍桜愛音楽遊技場湯茶店肉魚米円入口出カラオケホテルバーゲーム';

/** True when the platform has a CJK font (two different kanji rasterise differently, not as identical tofu). */
let cjkMemo: boolean | undefined;
/** Whether the platform has a CJK font. Probed once on a private canvas (willReadFrequently: no readback warning). */
export function hasCjk(_ctx?: CanvasRenderingContext2D): boolean {
  if (cjkMemo !== undefined) return cjkMemo;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  const probe = (ch: string) => {
    ctx.clearRect(0, 0, 64, 64);
    ctx.fillText(ch, 32, 32);
    const d = ctx.getImageData(0, 0, 64, 64).data;
    let s = 0, m = 0;
    for (let i = 3; i < d.length; i += 4) { s += d[i]; m += d[i] * (i % 251); }
    return `${s}:${m}`;
  };
  ctx.font = '48px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff';
  const a = probe('一'), b = probe('鬱'), c = probe('\u{10FFFD}');
  return (cjkMemo = a !== b && b !== c);
}

/** Procedural stand-in glyph: 4–9 brush strokes on a 5×5 lattice (radical-like, deterministic). */
export function strokeGlyph(ctx: CanvasRenderingContext2D, x0: number, y0: number, seed: number, CELL = 128, weight = 0.085) {
  const r = mulberry32(seed * 7919 + 13);
  const P = (i: number) => CELL * (0.16 + 0.17 * i);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = CELL * weight;
  ctx.strokeStyle = '#fff';
  const n = 4 + Math.floor(r() * 6);
  for (let s = 0; s < n; s++) {
    const t = r();
    ctx.beginPath();
    if (t < 0.45) { // horizontal
      const y = P(Math.floor(r() * 5)), a = Math.floor(r() * 3), b = a + 2 + Math.floor(r() * (3 - a));
      ctx.moveTo(x0 + P(a), y0 + y); ctx.lineTo(x0 + P(Math.min(4, b)), y0 + y);
    } else if (t < 0.85) { // vertical
      const x = P(Math.floor(r() * 5)), a = Math.floor(r() * 2), b = a + 2 + Math.floor(r() * (3 - a));
      ctx.moveTo(x0 + x, y0 + P(a)); ctx.lineTo(x0 + x, y0 + P(Math.min(4, b)));
    } else { // sweeping diagonal
      const x = P(1 + Math.floor(r() * 3)), y = P(1 + Math.floor(r() * 2));
      ctx.moveTo(x0 + x, y0 + y); ctx.lineTo(x0 + x + (r() < 0.5 ? -1 : 1) * CELL * 0.3, y0 + y + CELL * 0.36);
    }
    ctx.stroke();
  }
}

export function buildGlyphAtlas(): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = CELL * ATLAS_N;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  const cjk = hasCjk(ctx);
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(CELL * 0.8)}px ${CJK_FONTS}`;
  const chars = Array.from(CHARS);
  for (let i = 0; i < ATLAS_N * ATLAS_N; i++) {
    const cx = (i % ATLAS_N) * CELL, cy = Math.floor(i / ATLAS_N) * CELL;
    if (cjk) ctx.fillText(chars[i % chars.length], cx + CELL / 2, cy + CELL / 2 + CELL * 0.04);
    else strokeGlyph(ctx, cx, cy, i);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  return tex;
}
