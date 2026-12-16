import { FONT_JP, FONT_MIN, FONT_DISPLAY, FONT_SANS, lin, type ArtDef, type Kit } from './kit';
import type { PaletteId, SignAnim } from '../../../types/signLibrary';

/**
 * Light-box blades (lightbox-blade): back-lit acrylic faces (solid colour, fluorescent banding in the shader),
 * bold Black-weight glyphs as translucent vinyl (ink1), a second ink for sub-text / floor numbers (ink2),
 * colour bands and dark floor plates painted in the backing, a thin tube outline as accent.
 */
interface LbOpt {
  id: string; ratio: number; palette: PaletteId; anims?: SignAnim[];
  face: string; text: string; ink: string; inkE?: number; font?: string;
  ink2: string; ink2E?: number; sub?: string; subTop?: string; floor?: string; latin?: string;
  band?: string; plate?: string; tube: string; tube2?: string; bulbs?: boolean;
}

function lightbox(o: LbOpt): ArtDef {
  return {
    id: o.id, family: 'lightbox-blade', aspect: 'vertical', ratio: o.ratio, palette: o.palette, anims: o.anims ?? [],
    tubes: [{ c: lin(o.tube), r: 1.5 }, { c: lin(o.tube2 ?? o.tube), r: 1.2 }],
    ink: [{ c: lin(o.ink), e: o.inkE ?? 0.9 }, { c: lin(o.ink2), e: o.ink2E ?? 0.9 }],
    bgI: 1.35, lightbox: true, bulbs: o.bulbs ? { inset: 5, pitch: 9, r: 1.9 } : undefined, period: 20, stagger: 0.18, buzz: 48,
    paint(k: Kit) {
      const W = k.W, H = k.H;
      k.rect(0, 0, W, H, o.face, 1);
      let y0 = 9, y1 = H - 9;
      if (o.band) {                                    // colour bands at head and foot (Showa blades)
        k.rect(0, 0, W, 30, o.band, 1);
        k.rect(0, H - 22, W, 22, o.band, 1);
      }
      if (o.subTop) {
        k.inkText(2, o.subTop, W / 2, o.band ? 15 : 17, 15, { font: FONT_JP, weight: 700, maxW: W - 16 });
        y0 = o.band ? 36 : 30;
      } else if (o.band) y0 = 36;
      if (o.floor) {
        const fh = 30;
        const top = y1 - fh - (o.band ? 18 : 0);
        k.rect(14, top, W - 28, fh, o.plate ?? '#101014', 0.15, 4);
        k.inkText(2, o.floor, W / 2, top + fh / 2, 22, { font: FONT_DISPLAY, weight: 900, maxW: W - 36 });
        y1 = top - 6;
      } else if (o.band) y1 = H - 28;
      if (o.latin) {
        // rotated Latin sub-line along the right edge
        const g = k.ink2;
        g.save(); g.translate(W - 11, (y0 + y1) / 2); g.rotate(Math.PI / 2);
        g.font = `700 10px ${FONT_SANS}`; g.fillStyle = '#fff'; g.textAlign = 'center'; g.fillText(o.latin, 0, 0.5, y1 - y0 - 10);
        g.restore();
      }
      if (o.sub) {
        const n = Array.from(o.sub).length, cs = 16;
        k.inkText(2, o.sub, o.latin ? 14 : W - 13, y1 - n * cs, 12.5, { font: FONT_JP, weight: 700, vertical: true, cell: cs });
      }
      const chars = Array.from(o.text);
      const cell = Math.min((y1 - y0) / chars.length, 96);
      const size = Math.min(cell * 0.86, o.sub || o.latin ? 70 : 80);
      const ys = y0 + ((y1 - y0) - cell * chars.length) / 2;
      k.inkText(1, o.text, W / 2 + (o.sub && !o.latin ? -6 : o.latin ? -4 : 0), ys, size, { font: o.font ?? FONT_JP, weight: 900, vertical: true, cell });
      if (!o.bulbs) k.frame(0, 48, 3.2, 5);
    },
  };
}

export const LIGHTBOX_ART: ArtDef[] = [
  lightbox({ id: 'lb-sakaba', ratio: 0.24, palette: 'vermilion', face: '#d8160e', text: '酒場', font: FONT_MIN, ink: '#fff6e8', inkE: 1.1,
    ink2: '#fff6e8', subTop: '本陣', floor: '4F', tube: '#ffd24a' }),
  lightbox({ id: 'lb-kusuri', ratio: 0.2, palette: 'amber', face: '#ffd21a', text: '医薬品', ink: '#d0101a', inkE: 0.8, ink2: '#ffffff', ink2E: 1.0,
    subTop: 'ドラッグ', band: '#1438b8', tube: '#ffffff', anims: ['pulse'] }),
  lightbox({ id: 'lb-pachislo', ratio: 0.17, palette: 'white', face: '#f4f4f0', text: 'パチスロ', ink: '#e0101e', inkE: 0.7, ink2: '#1a3cd0', ink2E: 0.6,
    latin: 'SLOT ZONE 4500', tube: '#2a6bff', anims: ['buzz'] }),
  lightbox({ id: 'lb-netcafe', ratio: 0.15, palette: 'amber', face: '#ffcf1a', text: 'ネットカフェ', ink: '#141414', inkE: 0, ink2: '#ffcf1a',
    floor: '6F', plate: '#141414', tube: '#ff3a1c' }),
  lightbox({ id: 'lb-sushi', ratio: 0.25, palette: 'blue', face: '#1238b8', text: '寿司', font: FONT_MIN, ink: '#ffffff', inkE: 1.1, ink2: '#ffd24a',
    subTop: '回転', sub: '産地直送', tube: '#29e8ff' }),
  lightbox({ id: 'lb-gamecenter', ratio: 0.13, palette: 'magenta', face: '#e0188e', text: 'ゲームセンター', ink: '#ffffff', inkE: 1.1, ink2: '#ffe14a',
    floor: '2F', plate: '#3a0626', tube: '#ffe14a', anims: ['chase'], bulbs: true }),
  lightbox({ id: 'lb-orbital', ratio: 0.16, palette: 'cyan', face: '#18c8e8', text: '軌道昇降機', ink: '#041820', inkE: 0, ink2: '#e8fbff',
    floor: 'B3', plate: '#041820', latin: 'ORBITAL LIFT · L5', tube: '#e8fbff' }),
  lightbox({ id: 'lb-clinic', ratio: 0.21, palette: 'green', face: '#13a84a', text: '再生医療', ink: '#ffffff', inkE: 1.0, ink2: '#ffffff',
    floor: '7F', plate: '#06301a', subTop: 'クリニック', tube: '#b8ffd0' }),
  lightbox({ id: 'lb-hotel', ratio: 0.22, palette: 'violet', face: '#5a1ab8', text: '空室', font: FONT_MIN, ink: '#ffffff', inkE: 1.1, ink2: '#ff9ae0',
    subTop: 'HOTEL', band: '#2a0a5a', sub: '休憩・宿泊', tube: '#ff4fd0', anims: ['pulse'] }),
  lightbox({ id: 'lb-tempura', ratio: 0.26, palette: 'white', face: '#f6f1e6', text: '天麩羅', font: FONT_MIN, ink: '#141414', inkE: 0, ink2: '#fff6e8',
    ink2E: 1.0, band: '#c8101a', subTop: '江戸前', tube: '#ffb02a' }),
];
