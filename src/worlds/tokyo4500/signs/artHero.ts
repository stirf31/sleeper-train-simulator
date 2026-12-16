import { FONT_SANS, lin, type ArtDef, type G, type Kit } from './kit';

/**
 * HERO holo-portrait boards (original characters): posterised chromatic colour fields (gif7 language), RGB-split +
 * glitch slices + slow hue drift in the shader, two frames crossfaded (blink / head tilt). Lit screen face.
 */
interface Pal { bg0: string; bg1: string; skin: string; shade: string; hair: string; hairHi: string; rim: string; ink: string }

function board(k: Kit, f: number, p: Pal) {
  const x0 = f * 100;
  k.panel((g) => g.rect(x0, 0, 100, 100), (g) => {
    const gr = g.createRadialGradient(x0 + 45, 40, 5, x0 + 50, 50, 75);
    gr.addColorStop(0, p.bg0); gr.addColorStop(1, p.bg1); return gr;
  }, 1);
  // rainbow sweep in the lower-right corner
  k.panel((g) => { g.moveTo(x0 + 100, 55); g.quadraticCurveTo(x0 + 78, 82, x0 + 70, 100); g.lineTo(x0 + 100, 100); g.closePath(); }, (g) => {
    const gr = g.createLinearGradient(x0 + 72, 60, x0 + 100, 100);
    gr.addColorStop(0, '#2a3aff'); gr.addColorStop(0.35, '#18c070'); gr.addColorStop(0.65, '#ffb020'); gr.addColorStop(1, '#ff2020'); return gr;
  }, 1);
}
function withTilt(k: Kit, f: number, a: number, fn: () => void) {
  const gs = [k.bg, k.lit];
  for (const g of gs) { g.save(); g.translate(f * 100 + 50, 70); g.rotate(a); g.translate(-(f * 100 + 50), -70); }
  fn();
  for (const g of gs) g.restore();
}
function shape(k: Kit, fill: string, lit: number, build: (g: G) => void) { k.panel(build, fill, lit); }
/** Posterised gradient fill (top → bottom) for hair / skin volumes. */
function grad(k: Kit, a: string, b: string, y0: number, y1: number, lit: number, build: (g: G) => void) {
  k.panel(build, (g) => { const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, a); gr.addColorStop(1, b); return gr; }, lit);
}

function girl(k: Kit, f: number, p: Pal, blink: boolean) {
  const x = f * 100;
  grad(k, p.hairHi, p.hair, 6, 50, 1, (g) => { g.moveTo(x + 22, 70); g.bezierCurveTo(x + 14, 30, x + 30, 8, x + 52, 8); g.bezierCurveTo(x + 76, 8, x + 88, 30, x + 80, 72); g.closePath(); });
  // side ponytail
  shape(k, p.hair, 1, (g) => { g.moveTo(x + 76, 34); g.bezierCurveTo(x + 98, 36, x + 100, 60, x + 88, 78); g.bezierCurveTo(x + 92, 58, x + 86, 46, x + 74, 44); g.closePath(); });
  shape(k, p.shade, 0.85, (g) => { g.moveTo(x + 18, 100); g.bezierCurveTo(x + 24, 84, x + 40, 80, x + 44, 72); g.lineTo(x + 58, 72); g.bezierCurveTo(x + 62, 82, x + 78, 84, x + 84, 100); g.closePath(); });
  grad(k, p.skin, p.shade, 40, 95, 1, (g) => { g.moveTo(x + 32, 36); g.bezierCurveTo(x + 30, 60, x + 40, 76, x + 51, 78); g.bezierCurveTo(x + 62, 76, x + 72, 60, x + 70, 36); g.closePath(); });
  shape(k, p.shade, 0.9, (g) => { g.moveTo(x + 32, 44); g.bezierCurveTo(x + 33, 62, x + 41, 74, x + 50, 77); g.bezierCurveTo(x + 42, 66, x + 38, 56, x + 36, 44); g.closePath(); });
  // bangs: pointed strands over the forehead
  grad(k, p.hairHi, p.hair, 10, 34, 1, (g) => {
    g.moveTo(x + 26, 42); g.bezierCurveTo(x + 28, 18, x + 44, 12, x + 56, 13); g.bezierCurveTo(x + 70, 14, x + 78, 26, x + 76, 44);
    g.lineTo(x + 70, 34); g.lineTo(x + 66, 46); g.lineTo(x + 60, 30); g.lineTo(x + 54, 48); g.lineTo(x + 47, 30); g.lineTo(x + 40, 44); g.lineTo(x + 36, 32); g.closePath();
  });
  shape(k, p.hairHi, 1, (g) => { g.moveTo(x + 40, 18); g.bezierCurveTo(x + 48, 15, x + 58, 15, x + 64, 19); g.bezierCurveTo(x + 56, 18, x + 48, 19, x + 41, 22); g.closePath(); });
  shape(k, p.rim, 1, (g) => { g.moveTo(x + 22, 70); g.bezierCurveTo(x + 14, 30, x + 30, 8, x + 52, 8); g.lineTo(x + 52, 10); g.bezierCurveTo(x + 32, 11, x + 17, 30, x + 24, 70); g.closePath(); });
  for (const ex of [41, 61]) {
    if (blink) shape(k, p.ink, 0.6, (g) => { g.moveTo(x + ex - 6, 51); g.quadraticCurveTo(x + ex, 54, x + ex + 6, 51); g.lineTo(x + ex + 6, 52.2); g.quadraticCurveTo(x + ex, 55.4, x + ex - 6, 52.2); g.closePath(); });
    else {
      shape(k, '#f0fff4', 1, (g) => g.ellipse(x + ex, 52, 5.5, 2.6, 0, 0, Math.PI * 2));
      shape(k, p.ink, 0.6, (g) => g.ellipse(x + ex, 52, 2.4, 2.4, 0, 0, Math.PI * 2));
      shape(k, p.ink, 0.6, (g) => { g.moveTo(x + ex - 6.5, 50.5); g.quadraticCurveTo(x + ex, 47.6, x + ex + 6.5, 50.5); g.lineTo(x + ex + 6, 49.4); g.quadraticCurveTo(x + ex, 46.4, x + ex - 6, 49.4); g.closePath(); });
    }
  }
  shape(k, p.shade, 0.9, (g) => { g.moveTo(x + 50, 56); g.lineTo(x + 48, 63); g.lineTo(x + 51, 63.6); g.closePath(); });
  shape(k, '#ff3a8a', 1, (g) => { g.moveTo(x + 45, 69); g.quadraticCurveTo(x + 51, 72, x + 57, 69); g.quadraticCurveTo(x + 51, 70.4, x + 45, 69); });
}

function fox(k: Kit, f: number, p: Pal, lifted: boolean) {
  const x = f * 100;
  grad(k, p.hairHi, p.hair, 12, 60, 1, (g) => { g.moveTo(x + 20, 82); g.bezierCurveTo(x + 12, 40, x + 28, 14, x + 50, 14); g.bezierCurveTo(x + 74, 14, x + 90, 40, x + 82, 82); g.closePath(); });
  shape(k, p.shade, 0.85, (g) => { g.moveTo(x + 14, 100); g.bezierCurveTo(x + 22, 86, x + 40, 82, x + 44, 74); g.lineTo(x + 58, 74); g.bezierCurveTo(x + 62, 84, x + 80, 86, x + 88, 100); g.closePath(); });
  shape(k, p.skin, 1, (g) => { g.moveTo(x + 33, 40); g.bezierCurveTo(x + 31, 62, x + 41, 78, x + 51, 80); g.bezierCurveTo(x + 61, 78, x + 71, 62, x + 69, 40); g.closePath(); });
  const dy = lifted ? -22 : 0;
  // fox mask: white face plate with red markings, tall ears
  shape(k, '#f4f8ff', 1, (g) => {
    g.moveTo(x + 30, 44 + dy); g.lineTo(x + 30, 18 + dy); g.lineTo(x + 40, 30 + dy); g.lineTo(x + 62, 30 + dy); g.lineTo(x + 72, 18 + dy); g.lineTo(x + 72, 44 + dy);
    g.bezierCurveTo(x + 70, 60 + dy, x + 58, 72 + dy, x + 51, 76 + dy); g.bezierCurveTo(x + 44, 72 + dy, x + 32, 60 + dy, x + 30, 44 + dy); g.closePath();
  });
  for (const s of [-1, 1]) {
    shape(k, '#ff2a4a', 1, (g) => { g.moveTo(x + 51 + s * 6, 47 + dy); g.quadraticCurveTo(x + 51 + s * 13, 42 + dy, x + 51 + s * 17, 46 + dy); g.quadraticCurveTo(x + 51 + s * 12, 46 + dy, x + 51 + s * 6, 49 + dy); g.closePath(); });
    shape(k, '#ff2a4a', 1, (g) => { g.moveTo(x + 51 + s * 19, 22 + dy); g.lineTo(x + 51 + s * 19, 36 + dy); g.lineTo(x + 51 + s * 13, 31 + dy); g.closePath(); });
  }
  shape(k, '#ff2a4a', 1, (g) => { g.moveTo(x + 48, 34 + dy); g.lineTo(x + 54, 34 + dy); g.lineTo(x + 51, 40 + dy); g.closePath(); });
  if (lifted) for (const ex of [42, 60]) shape(k, p.ink, 0.6, (g) => g.ellipse(x + ex, 62, 4.5, 2, 0, 0, Math.PI * 2));
  shape(k, p.rim, 1, (g) => { g.moveTo(x + 20, 82); g.bezierCurveTo(x + 12, 40, x + 28, 14, x + 50, 14); g.lineTo(x + 50, 16); g.bezierCurveTo(x + 30, 17, x + 15, 40, x + 22, 82); g.closePath(); });
}

function android(k: Kit, f: number, p: Pal, scan: number) {
  const x = f * 100;
  // three-quarter profile: helmet, visor band with a scan bar, collar
  shape(k, p.shade, 0.85, (g) => { g.moveTo(x + 24, 100); g.lineTo(x + 34, 78); g.lineTo(x + 66, 78); g.lineTo(x + 80, 100); g.closePath(); });
  grad(k, p.hairHi, p.hair, 8, 60, 1, (g) => { g.moveTo(x + 28, 60); g.bezierCurveTo(x + 22, 22, x + 50, 6, x + 70, 18); g.bezierCurveTo(x + 84, 28, x + 82, 56, x + 74, 70); g.lineTo(x + 62, 82); g.lineTo(x + 40, 80); g.closePath(); });
  shape(k, p.skin, 1, (g) => { g.moveTo(x + 30, 50); g.bezierCurveTo(x + 30, 66, x + 38, 78, x + 50, 80); g.bezierCurveTo(x + 58, 78, x + 64, 70, x + 66, 58); g.lineTo(x + 30, 50); g.closePath(); });
  shape(k, p.ink, 0.5, (g) => { g.moveTo(x + 26, 40); g.lineTo(x + 78, 36); g.lineTo(x + 78, 50); g.lineTo(x + 28, 54); g.closePath(); });
  shape(k, p.rim, 1, (g) => g.rect(x + 28 + scan * 40, 39, 8, 12));
  shape(k, p.hairHi, 1, (g) => { g.moveTo(x + 40, 16); g.bezierCurveTo(x + 52, 10, x + 64, 12, x + 72, 20); g.lineTo(x + 70, 22); g.bezierCurveTo(x + 62, 15, x + 52, 14, x + 42, 19); g.closePath(); });
  for (let i = 0; i < 4; i++) shape(k, p.rim, 1, (g) => g.rect(x + 38 + i * 6, 88, 3, 1.4));
}

function hero(id: string, palette: ArtDef['palette'], p: Pal, name: string, tube: string, draw: (k: Kit, f: number) => void): ArtDef {
  return {
    id, family: 'holo-portrait', aspect: 'square', ratio: 1, palette, hero: true, anims: ['frames', 'cycle', 'pulse'],
    area: 2.2, frames: 2, chroma: 0.007, bgI: 1.7, weight: 0.4,
    tubes: [{ c: lin(tube), r: 0.9 }, { c: lin('#ffffff'), r: 0.8 }],
    paint(k) {
      for (let f = 0; f < 2; f++) {
        board(k, f, p);
        draw(k, f);
        k.frame(0, 48, 3, 4, f * 100, 0, 100, 100);
        k.tubeText(name, f * 100 + 12, 93, 6, 1, 49, { font: FONT_SANS, weight: 300, align: 'left' });
      }
    },
  };
}

const PY: Pal = { bg0: '#5a18c8', bg1: '#1a0650', skin: '#4cff2a', shade: '#16a01e', hair: '#ff2ae0', hairHi: '#ffb6ff', rim: '#4a6aff', ink: '#1a0a40' };
const PK: Pal = { bg0: '#c81a3a', bg1: '#2a0420', skin: '#ffd23a', shade: '#c87a10', hair: '#ff6a1a', hairHi: '#ffe0a0', rim: '#29e8ff', ink: '#2a0a10' };
const PA: Pal = { bg0: '#1a5aff', bg1: '#060a3a', skin: '#ff4a6a', shade: '#8a1030', hair: '#2ae8ff', hairHi: '#e0ffff', rim: '#ffe14a', ink: '#0a0620' };

export const HERO_ART: ArtDef[] = [
  hero('hp-yuki', 'magenta', PY, 'YUKI-4500', '#ff2ae0', (k, f) => girl(k, f, PY, f === 1)),
  hero('hp-kitsune', 'vermilion', PK, 'KITSUNE', '#29e8ff', (k, f) => withTilt(k, f, f === 1 ? 0.07 : 0, () => fox(k, f, PK, f === 1))),
  hero('hp-android', 'blue', PA, 'UNIT 零式', '#ffe14a', (k, f) => android(k, f, PA, f)),
];
