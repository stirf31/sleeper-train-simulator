import { FONT_JP, FONT_MIN, FONT_SANS, lin, type ArtDef, type Kit } from './kit';
import type { PaletteId, SignAnim } from '../../../types/signLibrary';
import { cup, moon, onsen, rocket, star, planet, steam, heart } from './icons';
import type { Icon } from './icons';

/**
 * Vertical-native tube columns (kanji-column): tall Kanji / Katakana neon on enamel or tinted-acrylic backing,
 * layered tube framing (outer frame steady, inner frame + letters ignite in sequence), a crest on top and a
 * floor number / sub-text at the foot. Short side = 100 units.
 */
interface ColOpt {
  id: string; ratio: number; palette: PaletteId; anims: SignAnim[];
  text: string; font?: string; style?: 'center' | 'outline'; weight?: number;
  main: string; frame: string; frame2?: string; accent?: string;
  backing?: string; tint?: string; tintLit?: number;
  crest?: Icon; sub?: string; floor?: string; buzz?: number; period?: number; rails?: boolean; dots?: boolean;
}

function column(o: ColOpt): ArtDef {
  const slots = [
    { c: lin(o.main), r: o.style === 'outline' ? 1.7 : 2.5 },
    { c: lin(o.frame), r: 1.7 },
    { c: lin(o.frame2 ?? o.frame), r: 1.35 },
    { c: lin(o.accent ?? o.main), r: 1.6 },
  ];
  return {
    id: o.id, family: 'kanji-column', aspect: 'vertical', ratio: o.ratio, palette: o.palette, anims: o.anims,
    tubes: slots, bgI: 0.55, period: o.period ?? 17, stagger: 0.24, buzz: o.buzz,
    paint(k: Kit) {
      const W = k.W, H = k.H;
      k.enamel(o.backing ?? '#121016', 0, 0, W, H, 6);
      if (o.tint) k.rect(10, 10, W - 20, H - 20, o.tint, o.tintLit ?? 0.0, 4);
      k.frame(1, 48, 4.5, 8);
      if (o.frame2) k.frame(2, 49, 9.5, 5);
      let y0 = 14, y1 = H - 14;
      let e = 0;
      const nC = Array.from(o.text).length;
      if (o.crest) {
        const cs = 46;
        o.crest(k, W / 2, y0 + cs / 2 + 2, cs, 3, nC, 2);
        y0 += cs + 8;
        k.tubePath(2, 49, (g) => { g.moveTo(18, y0 - 3); g.lineTo(W - 18, y0 - 3); });
      }
      if (o.sub) {
        const n = Array.from(o.sub).length, sz = 17;
        k.tubeText(o.sub, W / 2, y0 + 12, sz, 3, nC + 3, { font: FONT_JP, weight: 300, maxW: W - 28 });
        y0 += 26; void n;
      }
      if (o.floor) {
        const fh = 26;
        k.tubePath(3, nC + 4, (g) => g.roundRect(22, y1 - fh, W - 44, fh - 2, 5));
        k.tubeText(o.floor, W / 2, y1 - fh / 2 - 0.5, 17, 3, nC + 4, { font: FONT_SANS, weight: 200, style: 'center', maxW: W - 52 });
        y1 -= fh + 8;
      }
      const chars = Array.from(o.text);
      const cell = Math.min((y1 - y0) / chars.length, 92);
      const size = Math.min(cell * 0.84, 70);
      const yStart = y0 + ((y1 - y0) - cell * chars.length) / 2;
      k.column(o.text, W / 2, yStart, cell, size, 0, e, { font: o.font ?? FONT_JP, style: o.style, weight: o.weight });
      e += chars.length;
      if (o.rails) for (const x of [15.5, W - 15.5]) k.tubePath(2, 49, (g) => { g.moveTo(x, yStart + 6); g.lineTo(x, yStart + cell * chars.length - 6); });
      if (o.dots) for (let i = 0; i < chars.length - 1; i++) for (const x of [16, W - 16]) k.tubePath(3, 50, (g) => g.arc(x, yStart + (i + 1) * cell, 1.2, 0, Math.PI * 2));
    },
  };
}

export const VERTICAL_ART: ArtDef[] = [
  column({ id: 'kc-izakaya', ratio: 0.2, palette: 'vermilion', anims: ['powerup', 'buzz'], buzz: 1,
    text: '居酒屋', font: FONT_MIN, weight: 300, main: '#ff3a1c', frame: '#ffb02a', frame2: '#ff3a1c', accent: '#fff3d0',
    sub: 'とり八', floor: '2F', tint: '#2a0806', rails: true }),
  column({ id: 'kc-ramen', ratio: 0.19, palette: 'amber', anims: ['powerup'], text: 'ラーメン', main: '#ffa21c', frame: '#ff3a1c',
    accent: '#fff0c8', crest: (k, x, y, s, sl, e) => steam(k, x, y, s * 0.8, sl, e), floor: 'B1', weight: 300 }),
  column({ id: 'kc-karaoke', ratio: 0.17, palette: 'magenta', anims: ['powerup', 'pulse'], text: 'カラオケ', main: '#29e8ff',
    frame: '#ff2bd6', frame2: '#9a3bff', accent: '#ff2bd6', crest: (k, x, y, s, sl, e) => star(k, x, y, s * 0.9, sl, e), floor: '5F', rails: true }),
  column({ id: 'kc-kidoubin', ratio: 0.24, palette: 'cyan', anims: ['cycle'], text: '軌道便', main: '#22e2ff', frame: '#e8f2ff',
    frame2: '#2a6bff', accent: '#e8f2ff', crest: rocket, sub: 'ORBIT', tint: '#04121c', weight: 300 }),
  column({ id: 'kc-ryoushiyu', ratio: 0.21, palette: 'violet', anims: ['powerup', 'pulse'], text: '量子湯', main: '#b04bff', frame: '#29e8ff',
    frame2: '#b04bff', accent: '#29e8ff', crest: onsen, tint: '#100620', weight: 300 }),
  column({ id: 'kc-seikan', ratio: 0.16, palette: 'green', anims: ['powerup'], text: '星間郵便', main: '#3dff7a', frame: '#e8fff0',
    accent: '#ffe14a', crest: (k, x, y, s, sl, e) => planet(k, x, y, s, sl, e, 2), frame2: '#3dff7a', floor: '7F', weight: 300 }),
  column({ id: 'kc-yumekobo', ratio: 0.24, palette: 'magenta', anims: ['cycle', 'powerup'], text: '夢工房', font: FONT_MIN, main: '#ff3fc8',
    frame: '#ffd0f4', frame2: '#7a3bff', accent: '#ffd0f4', crest: heart, weight: 300, dots: true }),
  column({ id: 'kc-hotel', ratio: 0.15, palette: 'blue', anims: ['buzz'], buzz: 3, text: 'ホテル月光', main: '#e6eeff', frame: '#2a6bff',
    frame2: '#2a6bff', accent: '#ffe08a', crest: moon, tint: '#050a1e', weight: 300 }),
  column({ id: 'kc-mahjong', ratio: 0.3, palette: 'green', anims: ['powerup'], text: '麻雀', font: FONT_MIN, main: '#3dff7a', frame: '#ff3a1c',
    frame2: '#3dff7a', accent: '#ffe14a', sub: '雀荘', floor: '3F', weight: 300, rails: true }),
  column({ id: 'kc-kissa', ratio: 0.28, palette: 'amber', anims: ['powerup', 'buzz'], buzz: 2, text: '喫茶', font: FONT_MIN, main: '#ffb43a',
    frame: '#fff0d0', accent: '#ff6a2a', crest: cup, frame2: '#ffb43a', weight: 300, tint: '#1a0c04' }),
  column({ id: 'kc-getsumen', ratio: 0.14, palette: 'white', anims: ['powerup'], text: '月面不動産', main: '#eef4ff', frame: '#29e8ff',
    frame2: '#eef4ff', accent: '#29e8ff', crest: moon, weight: 300, period: 21 }),
  column({ id: 'kc-yakitori', ratio: 0.33, palette: 'vermilion', anims: ['powerup'], text: '焼鳥', style: 'outline', main: '#ff3a1c',
    frame: '#ffd24a', frame2: '#ff3a1c', accent: '#ffd24a', sub: '炭火', floor: '1F', tint: '#240604' }),
  column({ id: 'kc-pachi', ratio: 0.17, palette: 'mixed', anims: ['powerup', 'cycle'], text: 'パチンコ', style: 'outline', main: '#ffe14a',
    frame: '#ff2bd6', frame2: '#29e8ff', accent: '#29e8ff', crest: star, rails: true }),
];
