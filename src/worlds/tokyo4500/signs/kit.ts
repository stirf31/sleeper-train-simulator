import { CJK_FONTS, hasCjk } from '../../tokyo/glyphs';
import { mulberry32 } from '../../../core/random';
import type { AspectClass, PaletteId, SignAnim, SignFamily } from '../../../types/signLibrary';

/**
 * Paint kit for the sign atlas (Agent 2). Every design is authored ONCE at its native aspect in "design units":
 * the SHORT side is 100 units (a 1:5 blade is 100 × 500, a 4:1 marquee is 400 × 100). Painters draw into six
 * layers that atlas.ts bakes into two RGBA8 textures:
 *   tube  — neon tube strokes (white)               → SDF  (atlas S.r)
 *   ink1  — light-box letters / shapes, colour ink[0] → SDF (S.g)
 *   ink2  — second ink layer, colour ink[1]         → SDF  (S.a)
 *   id    — tube slot (2 bits) + element (6 bits), painted dilated as rgb(id, 255, 0)  → S.b (nearest)
 *   bg    — opaque backing colour (sRGB)            → C.rgb
 *   lit   — emissive mask of the backing (white = back-lit acrylic / LED field) → C.a
 * Elements 0..47 take part in power-up / buzz; 48..63 are "steady" (frames that stay lit while letters ignite).
 */
export type V3 = [number, number, number];
export interface TubeSlot { c: V3; r: number }          // linear colour (saturated glass), radius in units
export interface InkSlot { c: V3; e: number }           // linear colour, emission (0 = opaque paint)

export interface ArtDef {
  id: string;
  family: SignFamily;
  aspect: AspectClass;
  ratio: number;
  palette: PaletteId;
  hero?: boolean;
  anims: SignAnim[];
  weight?: number;
  /** Relative atlas area (1 = normal). */
  area?: number;
  tubes: TubeSlot[];
  ink?: InkSlot[];
  /** Backing emission intensity (lit areas). */
  bgI?: number;
  /** Tube intensity multiplier. */
  tubeI?: number;
  /** Power-up cycle (s), stagger between elements (s). */
  period?: number; stagger?: number;
  /** Element that buzzes (when 'buzz' is in anims). */
  buzz?: number;
  /** Chase bulbs: inset from the edge (units) and pitch (units); colour 0 = warm 2700 K, 1 = cool. */
  bulbs?: { inset: number; pitch: number; r: number; cool?: boolean };
  /** Backing bars that fill up in sequence (gif1): count, vertical (bars stacked along y). */
  bars?: { n: number; vertical?: boolean };
  /** Synthwave perspective grid below `horizon` (0..1 from the bottom), grid colour. */
  grid?: { horizon: number; c: V3 };
  /** Scroll speed (atlas widths / s) for tickers. */
  scroll?: number;
  /** Frames packed side by side (holo portraits). */
  frames?: number;
  /** Light-box fluorescent banding / acrylic face. */
  lightbox?: boolean;
  /** Chromatic split (holo). */
  chroma?: number;
  paint(k: Kit): void;
}

export const FONT_JP = CJK_FONTS;
export const FONT_MIN = '"Noto Serif CJK JP", "Hiragino Mincho ProN", "Yu Mincho", "MS Mincho", serif';
export const FONT_DISPLAY = '"Archivo Black", "Anton", "Arial Black", "Helvetica Neue", Impact, sans-serif';
export const FONT_SCRIPT = '"TeX Gyre Chorus", "Brush Script MT", "Segoe Script", "Snell Roundhand", "URW Chancery L", cursive';
export const FONT_MONO = '"DejaVu Sans Mono", "Menlo", "Consolas", "Liberation Mono", monospace';
export const FONT_SANS = '"Inter", "Montserrat", "Helvetica Neue", Arial, sans-serif';

export type G = CanvasRenderingContext2D;
const isCjk = (ch: string) => (ch.codePointAt(0) ?? 0) >= 0x2e80;

export class Kit {
  readonly cjk: boolean;
  /** px per unit; dilation of the id layer in units */
  readonly dil: number;
  constructor(readonly W: number, readonly H: number, readonly s: number, readonly def: ArtDef,
    readonly tube: G, readonly ink1: G, readonly ink2: G, readonly id: G, readonly bg: G, readonly lit: G) {
    this.cjk = hasCjk();
    this.dil = 5 / s + 0.6;
    for (const g of [tube, ink1, ink2, id, bg, lit]) { g.lineCap = 'round'; g.lineJoin = 'round'; g.textAlign = 'center'; g.textBaseline = 'middle'; }
  }

  rad(slot: number) { return this.def.tubes[slot]?.r ?? 1.5; }
  /** id-layer strokes, replayed un-dilated at the end so a tube's own texels always carry its own id. */
  private idOps: ((narrow: boolean) => void)[] = [];
  finishIds() { for (const op of this.idOps) op(true); this.idOps.length = 0; }
  private idStyle(slot: number, elem: number) { return `rgb(${((slot & 3) << 6) | (elem & 63)},255,0)`; }

  /** Stroke a tube path (built by `build`) in slot colour, element `elem`. */
  tubePath(slot: number, elem: number, build: (g: G) => void) {
    const r = this.rad(slot);
    const t = this.tube, d = this.id;
    t.beginPath(); build(t); t.strokeStyle = '#fff'; t.lineWidth = 2 * r; t.stroke();
    const op = (narrow: boolean) => { d.beginPath(); build(d); d.strokeStyle = this.idStyle(slot, elem); d.lineWidth = 2 * r + (narrow ? 0.5 : 2 * this.dil); d.stroke(); };
    op(false); this.idOps.push(op);
  }

  /** Neon tube lettering. 'center' = one tube along each stroke (thin face + stroke), 'outline' = tube around a heavy glyph. */
  tubeText(text: string, x: number, y: number, size: number, slot: number, elem: number,
    o: { font?: string; style?: 'center' | 'outline'; align?: CanvasTextAlign; maxW?: number; weight?: number; perChar?: boolean; stroke?: number } = {}) {
    const r = this.rad(slot);
    const style = o.style ?? 'center';
    const font = o.font ?? FONT_JP;
    const weight = o.weight ?? (style === 'center' ? 100 : 900);
    const thin = style === 'center' ? (o.stroke ?? (font === FONT_SCRIPT ? 0.07 : weight <= 100 ? 0.025 : weight <= 300 ? 0.045 : 0.07)) * size : 0;
    const lw = Math.max(0.2, 2 * r - thin);
    if (!this.cjk && Array.from(text).some(isCjk)) {
      // procedural radicals (no CJK font on this platform): one glyph per cell
      const chars = Array.from(text);
      const x0 = (o.align === 'left' ? x : o.align === 'right' ? x - chars.length * size : x - chars.length * size / 2);
      chars.forEach((ch, i) => this.fallbackGlyph(x0 + i * size, y - size / 2, size, slot, o.perChar ? elem + i : elem, ch.codePointAt(0) ?? 0));
      return;
    }
    const chars = o.perChar ? Array.from(text) : [text];
    let cx = x;
    if (o.perChar) {
      this.tube.font = `${weight} ${size}px ${font}`;
      const total = this.tube.measureText(text).width;
      cx = o.align === 'left' ? x : o.align === 'right' ? x - total : x - total / 2;
    }
    chars.forEach((ch, i) => {
      const px = o.perChar ? cx : x;
      const draw = (g: G, isId: boolean, narrow: boolean) => {
        g.font = `${weight} ${size}px ${font}`;
        g.textAlign = o.perChar ? 'left' : (o.align ?? 'center');
        g.fillStyle = g.strokeStyle = isId ? this.idStyle(slot, elem + (o.perChar ? i : 0)) : '#fff';
        g.lineWidth = (style === 'center' ? lw : 2 * r) + (isId ? (narrow ? 0.5 : 2 * this.dil) : 0);
        if (style === 'center') g.fillText(ch, px, y, o.maxW);
        if (isId && style === 'outline' && !narrow) g.fillText(ch, px, y, o.maxW);
        g.strokeText(ch, px, y, o.maxW);
      };
      draw(this.tube, false, false);
      draw(this.id, true, false);
      this.idOps.push((n) => draw(this.id, true, n));
      if (o.perChar) { this.tube.font = `${weight} ${size}px ${font}`; cx += this.tube.measureText(ch).width; }
    });
  }

  /** Vertical column of characters, one element per character (top first). */
  column(text: string, cx: number, y0: number, cell: number, size: number, slot: number, elem: number,
    o: { font?: string; style?: 'center' | 'outline'; weight?: number } = {}) {
    Array.from(text).forEach((ch, i) => {
      const y = y0 + i * cell + cell / 2 + size * 0.03;
      const rot = '〜ー—-─'.includes(ch);
      if (rot) { this.tubePath(slot, elem + i, (g) => { g.moveTo(cx, y - size * 0.36); g.lineTo(cx, y + size * 0.36); }); return; }
      this.tubeText(ch, cx, y, size, slot, elem + i, o);
    });
  }

  /** Heavy ink lettering (light-box faces). layer 1 → ink[0], 2 → ink[1]. */
  inkText(layer: 1 | 2, text: string, x: number, y: number, size: number, o: { font?: string; weight?: number; align?: CanvasTextAlign; maxW?: number; vertical?: boolean; cell?: number } = {}) {
    const g = layer === 1 ? this.ink1 : this.ink2;
    g.fillStyle = '#fff';
    g.font = `${o.weight ?? 900} ${size}px ${o.font ?? FONT_JP}`;
    g.textAlign = o.align ?? 'center';
    const chars = o.vertical ? Array.from(text) : [text];
    chars.forEach((ch, i) => {
      const yy = o.vertical ? y + i * (o.cell ?? size) + (o.cell ?? size) / 2 + size * 0.03 : y + size * 0.03;
      if (!this.cjk && isCjk(ch)) { this.fallbackInk(g, x - size / 2, yy - size / 2, size, ch.codePointAt(0) ?? 0); return; }
      if (o.vertical && 'ーー—'.includes(ch)) { g.fillRect(x - size * 0.07, yy - size * 0.38, size * 0.14, size * 0.76); return; }
      g.fillText(ch, x, yy, o.maxW);
    });
  }

  /** Arbitrary ink shape (filled with white). */
  inkShape(layer: 1 | 2, build: (g: G) => void, stroke = 0) {
    const g = layer === 1 ? this.ink1 : this.ink2;
    g.beginPath(); build(g);
    g.fillStyle = g.strokeStyle = '#fff';
    if (stroke > 0) { g.lineWidth = stroke; g.stroke(); } else g.fill();
  }

  /** Fill backing colour (opaque) and its lit mask (0..1). */
  panel(build: (g: G) => void, fill: string | CanvasGradient | ((g: G) => CanvasGradient), lit = 0) {
    const b = this.bg;
    b.beginPath(); build(b); b.fillStyle = typeof fill === 'function' ? fill(b) : fill; b.fill();
    const l = this.lit;
    l.beginPath(); build(l); const v = Math.round(255 * Math.max(0, Math.min(1, lit))); l.fillStyle = `rgb(${v},${v},${v})`; l.fill();
  }
  rect(x: number, y: number, w: number, h: number, fill: string | CanvasGradient | ((g: G) => CanvasGradient), lit = 0, r = 0) {
    this.panel((g) => { if (r > 0) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); }, fill, lit);
  }

  /** Dark enamel backing with a subtle brushed texture (deterministic). */
  enamel(base = '#141218', x = 0, y = 0, w = this.W, h = this.H, r = 4) {
    this.rect(x, y, w, h, base, 0, r);
    const rnd = mulberry32(this.def.id.length * 977 + Math.round(w * 13));
    const b = this.bg;
    b.save(); b.beginPath(); b.roundRect(x, y, w, h, r); b.clip();
    for (let i = 0; i < 60; i++) {
      b.fillStyle = `rgba(255,255,255,${0.008 + 0.012 * rnd()})`;
      b.fillRect(x, y + rnd() * h, w, 0.4 + rnd() * 1.2);
    }
    b.restore();
  }

  /** Rounded tube frame inset `ins` from the edge. */
  frame(slot: number, elem: number, ins: number, rr = 6, x = 0, y = 0, w = this.W, h = this.H) {
    this.tubePath(slot, elem, (g) => g.roundRect(x + ins, y + ins, w - 2 * ins, h - 2 * ins, rr));
  }

  private fallbackGlyph(x0: number, y0: number, cell: number, slot: number, elem: number, seed: number) {
    const r = mulberry32(seed * 7919 + 13);
    const P = (i: number) => cell * (0.16 + 0.17 * i);
    const n = 4 + Math.floor(r() * 5);
    for (let s = 0; s < n; s++) {
      const t = r(), a = Math.floor(r() * 3), b = Math.floor(r() * 5), c = Math.floor(r() * 2);
      this.tubePath(slot, elem, (g) => {
        if (t < 0.45) { g.moveTo(x0 + P(a), y0 + P(b)); g.lineTo(x0 + P(Math.min(4, a + 2 + c)), y0 + P(b)); }
        else if (t < 0.85) { g.moveTo(x0 + P(b), y0 + P(c)); g.lineTo(x0 + P(b), y0 + P(Math.min(4, c + 2 + a))); }
        else { g.moveTo(x0 + P(1 + a), y0 + P(1 + c)); g.lineTo(x0 + P(1 + a) - cell * 0.3, y0 + P(1 + c) + cell * 0.36); }
      });
    }
  }
  private fallbackInk(g: G, x0: number, y0: number, cell: number, seed: number) {
    const r = mulberry32(seed * 7919 + 13);
    const P = (i: number) => cell * (0.14 + 0.18 * i);
    g.save(); g.strokeStyle = '#fff'; g.lineWidth = cell * 0.13; g.lineCap = 'square';
    for (let s = 0, n = 4 + Math.floor(r() * 5); s < n; s++) {
      const t = r(), a = Math.floor(r() * 3), b = Math.floor(r() * 5);
      g.beginPath();
      if (t < 0.5) { g.moveTo(x0 + P(a), y0 + P(b)); g.lineTo(x0 + P(Math.min(4, a + 2)), y0 + P(b)); }
      else { g.moveTo(x0 + P(b), y0 + P(a)); g.lineTo(x0 + P(b), y0 + P(Math.min(4, a + 2))); }
      g.stroke();
    }
    g.restore();
  }
}

/** sRGB hex → linear V3 (for tube / ink colours, saturated glass). */
export function lin(hex: string, k = 1): V3 {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => { v /= 255; return (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)) * k; };
  return [f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255)];
}
