import { FONT_JP, FONT_MIN, FONT_DISPLAY, FONT_MONO, FONT_SANS, lin, type ArtDef, type Kit } from './kit';
import { bowl, star } from './icons';

/**
 * Wide pieces: marquees (tube lettering, chasing bulb borders, gif1-style backing bars that fill up) and
 * Kardashev-era telemetry tickers (seamless horizontal scroll, smoked glass, scanlines).
 */

function marqueeBase(k: Kit, base: string, inset = 0) {
  k.enamel(base, inset, inset, k.W - 2 * inset, k.H - 2 * inset, 6);
}

const yokocho: ArtDef = {
  id: 'mq-yokocho', family: 'marquee', aspect: 'wide', ratio: 4, palette: 'amber', anims: ['chase', 'powerup'],
  tubes: [{ c: lin('#ffa21c'), r: 2.3 }, { c: lin('#ff3a1c'), r: 1.6 }, { c: lin('#fff0c8'), r: 1.3 }],
  bulbs: { inset: 5.5, pitch: 8, r: 1.9 }, period: 18, stagger: 0.3,
  paint(k) {
    marqueeBase(k, '#2a0706');
    k.frame(1, 48, 11, 6);
    bowl(k, 40, 52, 46, 2, 0, 1);
    k.tubeText('ラーメン横丁', 225, 52, 52, 0, 4, { font: FONT_JP, weight: 300, perChar: true, maxW: 320 });
  },
};

const ginga: ArtDef = {
  id: 'mq-ginga', family: 'marquee', aspect: 'wide', ratio: 3, palette: 'white', anims: ['chase', 'pulse'],
  tubes: [{ c: lin('#eef4ff'), r: 2.4 }, { c: lin('#ff2bd6'), r: 1.6 }, { c: lin('#29e8ff'), r: 1.3 }],
  ink: [{ c: lin('#ffe14a'), e: 1.2 }], bulbs: { inset: 5, pitch: 7.5, r: 1.8 }, bgI: 1.1,
  paint(k) {
    marqueeBase(k, '#0c0a14');
    k.rect(12, 64, k.W - 24, 24, '#160c22', 0.3, 3);
    k.frame(1, 48, 10.5, 7);
    k.tubeText('銀河劇場', 150, 38, 44, 0, 49, { font: FONT_MIN, weight: 300, maxW: 230 });
    k.inkText(1, '本日上演 ・ 星の舟 ・ 二十時開演', 150, 76, 13.5, { font: FONT_JP, weight: 700, maxW: 255 });
    star(k, 30, 38, 22, 2, 50); star(k, 270, 38, 22, 2, 50);
  },
};

const yukiakari: ArtDef = {
  id: 'mq-yukiakari', family: 'marquee', aspect: 'wide', ratio: 4, palette: 'mixed', anims: ['powerup'],
  tubes: [{ c: lin('#2af0e0'), r: 2.4 }, { c: lin('#ff6ad8'), r: 1.2 }],
  bars: { n: 10 }, bgI: 1.5, period: 14,
  paint(k) {
    const W = k.W, H = k.H;
    marqueeBase(k, '#101418');
    // backing bars: pink acrylic with vertical tube ribs behind the lettering (they fill up one by one)
    const bw = (W - 16) / 10;
    for (let i = 0; i < 10; i++) {
      k.rect(8 + i * bw + 0.8, 8, bw - 1.6, H - 16, '#ff8ade', 0.95, 1);
      for (let j = 1; j < 6; j++) k.rect(8 + i * bw + (j * bw) / 6 - 0.25, 9, 0.5, H - 18, '#ffd8f4', 1, 0);
    }
    k.tubeText('ユキアカリ', W / 2, H / 2 + 2, 66, 0, 48, { font: FONT_JP, weight: 100, maxW: W - 40 });
  },
};

const karaoke: ArtDef = {
  id: 'mq-karaoke24', family: 'marquee', aspect: 'wide', ratio: 3.4, palette: 'magenta', anims: ['buzz', 'pulse'], buzz: 3,
  tubes: [{ c: lin('#ff2bd6'), r: 1.6 }, { c: lin('#29e8ff'), r: 1.5 }, { c: lin('#ffffff'), r: 1.3 }, { c: lin('#ffe14a'), r: 1.5 }],
  paint(k) {
    marqueeBase(k, '#120614');
    k.tubePath(1, 48, (g) => { g.moveTo(12, 14); g.lineTo(k.W - 12, 14); g.moveTo(12, 86); g.lineTo(k.W - 12, 86); });
    for (const y of [20, 80]) k.tubePath(2, 49, (g) => { g.moveTo(20, y); g.lineTo(60, y); g.moveTo(k.W - 60, y); g.lineTo(k.W - 20, y); });
    k.tubeText('KARAOKE', 170, 46, 44, 0, 0, { font: FONT_DISPLAY, style: 'outline', perChar: true });
    k.tubeText('カラオケ ・ 24h ・ 全室防音', 170, 72, 15, 3, 10, { font: FONT_JP, weight: 300, maxW: 250 });
  },
};

const shirokuma: ArtDef = {
  id: 'mq-shirokuma', family: 'marquee', aspect: 'wide', ratio: 5, palette: 'vermilion', anims: ['powerup'], period: 19, stagger: 0.3,
  tubes: [{ c: lin('#fff3e0'), r: 2.3 }, { c: lin('#ff3a1c'), r: 1.7 }, { c: lin('#ffb02a'), r: 1.3 }],
  ink: [{ c: lin('#fff3e0'), e: 1.0 }], bgI: 1.2,
  paint(k) {
    const W = k.W;
    marqueeBase(k, '#1a0606');
    // noren curtain panel on the left: red back-lit cloth, white ink
    k.rect(10, 10, 110, 80, '#c8141a', 0.85, 3);
    for (let i = 1; i < 3; i++) k.rect(10 + i * 36.6 - 0.6, 10, 1.2, 80, '#4a0608', 0.05, 0);
    k.inkText(1, '酒', 65, 50, 58, { font: FONT_MIN, weight: 900 });
    k.frame(1, 48, 4.5, 7);
    k.tubeText('居酒屋 しろくま', 305, 46, 46, 0, 0, { font: FONT_MIN, weight: 300, perChar: true, maxW: 340 });
    k.tubePath(2, 49, (g) => { g.moveTo(150, 78); g.lineTo(W - 30, 78); });
    k.tubeText('SINCE 2189 ・ 熱燗 ・ 北の肴', 305, 88, 10, 2, 49, { font: FONT_SANS, weight: 400, maxW: 300 });
  },
};

/** Telemetry: the strip content repeats with period = W (seamless when the shader scrolls it). */
function ticker(id: string, ratio: number, palette: ArtDef['palette'], text: string, col: string, col2: string, speed: number, font = FONT_MONO): ArtDef {
  return {
    id, family: 'telemetry', aspect: 'wide', ratio, palette, anims: ['scroll'], scroll: speed,
    tubes: [{ c: lin(col2), r: 1.1 }], ink: [{ c: lin(col), e: 2.2 }, { c: lin(col2), e: 1.4 }], bgI: 0.6,
    paint(k) {
      const W = k.W, H = k.H;
      k.rect(-4, -4, W + 8, H + 8, '#04070c', 0.0);
      k.rect(-4, 10, W + 8, H - 20, '#06121c', 0.35);
      for (let x = 0; x < W; x += 12.5) k.rect(x, 10, 0.35, H - 20, '#0c2a3a', 0.6);
      const g = k.ink1;
      g.font = `700 40px ${font}`;
      const tw = g.measureText(text).width;
      const reps = Math.max(1, Math.round(W / (tw * 1.0)));
      const sc = W / reps / tw;
      g.font = `700 ${40 * Math.min(sc, 1.25)}px ${font}`;
      const w2 = g.measureText(text).width;
      g.textAlign = 'left'; g.fillStyle = '#fff';
      for (let r = 0; r < reps; r++) g.fillText(text, (r * W) / reps + (W / reps - w2) / 2, 38, W / reps);
      // sparkline bars along the bottom (period divides W)
      const n = Math.round(W / 4);
      for (let b = 0; b < n; b++) {
        const h = 6 + 16 * Math.abs(Math.sin(b * 0.61 + ratio) * Math.cos(b * 0.23 + ratio * 1.3));
        k.inkShape(2, (c) => c.rect((b * W) / n + 0.6, 80 - h, W / n - 1.4, h));
      }
      k.tubePath(0, 48, (c) => { c.moveTo(-10, 6); c.lineTo(W + 10, 6); c.moveTo(-10, H - 6); c.lineTo(W + 10, H - 6); });
    },
  };
}

export const WIDE_ART: ArtDef[] = [
  yokocho, ginga, yukiakari, karaoke, shirokuma,
  ticker('tm-kardashev', 6, 'cyan', 'K-III 3.86×10²⁶W ▲0.12% ◆ DYSON φ 98.2% ◆ ', '#29e8ff', '#ff2bd6', 0.035),
  ticker('tm-orbit', 5, 'amber', '軌道便 定刻 ◆ L5⇄新宿 04:50 ◆ 月面⇄新宿 05:12 ◆ ', '#ffb02a', '#ff3a1c', 0.03, FONT_JP),
  ticker('tm-snow', 5.5, 'white', '降雪 −4°C ◆ 視程 2.1km ◆ 北行寝台 定時運行 ◆ ', '#eef4ff', '#29e8ff', 0.028, FONT_JP),
];
