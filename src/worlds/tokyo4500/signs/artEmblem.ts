import { FONT_JP, FONT_MIN, FONT_DISPLAY, FONT_SCRIPT, FONT_SANS, lin, type ArtDef, type Kit } from './kit';
import { bowl, catFace, cocktail, cup, fish, heart, moon, note, record, rocket, star, torii } from './icons';

/**
 * Square / emblem pieces: cursive neon script (unlit glass visible between ignitions, multi-colour layering,
 * gif2/gif4 language) and iconic tube emblems. Backing: black acrylic with faint mounting rails.
 */
function acrylic(k: Kit, base = '#09090c') {
  k.enamel(base, 0, 0, k.W, k.H, 6);
  for (let y = 18; y < k.H - 6; y += 26) k.rect(5, y, k.W - 10, 1.1, '#1a1a20', 0, 0.5);
}

const yoru: ArtDef = {
  id: 'ns-yoru', family: 'neon-script', aspect: 'square', ratio: 1.5, palette: 'magenta', anims: ['powerup'], period: 16, stagger: 0.55,
  tubes: [{ c: lin('#ff3fb4'), r: 1.5 }, { c: lin('#ffe14a'), r: 2.0 }, { c: lin('#29b8ff'), r: 1.4 }, { c: lin('#ff8a1a'), r: 1.6 }],
  paint(k) {
    acrylic(k);
    k.tubeText('Yoru no Yuki', 68, 19, 22, 0, 0, { font: FONT_SCRIPT });
    k.tubePath(0, 0, (g) => { g.moveTo(120, 21); g.bezierCurveTo(134, 22, 138, 30, 132, 38); });
    k.tubeText('夜雪', 56, 48, 34, 1, 1, { font: FONT_MIN, weight: 200 });
    k.tubePath(1, 1, (g) => { g.moveTo(14, 69); g.lineTo(96, 69); });
    record(k, 122, 70, 40, 3, 2, 3);
    note(k, 24, 86, 16, 2, 6); note(k, 44, 87, 14, 2, 6); note(k, 64, 86, 12, 2, 6);
  },
};

const starlight: ArtDef = {
  id: 'ns-starlight', family: 'neon-script', aspect: 'square', ratio: 1.5, palette: 'blue', anims: ['powerup', 'chase'], period: 15, stagger: 0.5,
  tubes: [{ c: lin('#d8ff3a'), r: 1.7 }, { c: lin('#7ae8ff'), r: 1.2 }, { c: lin('#ff3a8a'), r: 1.3 }, { c: lin('#2a5bff', 0.4), r: 0.9 }],
  bulbs: { inset: 4, pitch: 4.2, r: 0.9, cool: false }, bgI: 1.0,
  paint(k) {
    acrylic(k, '#05060c');
    // blue backing tubes: horizontal ribs that ignite with the lettering (gif2)
    for (let y = 12, i = 0; y < 90; y += 5, i++) k.tubePath(3, 4, (g) => { g.moveTo(12, y); g.lineTo(138, y); });
    k.tubeText('Starlight', 72, 42, 40, 0, 0, { font: FONT_SCRIPT });
    k.tubeText('LOUNGE · 4500', 76, 72, 13, 1, 1, { font: FONT_SANS, weight: 300 });
    k.tubeText('OPEN', 126, 20, 11, 2, 2, { font: FONT_SANS, weight: 300 });
  },
};

const cafe: ArtDef = {
  id: 'ns-cafe-orbit', family: 'neon-script', aspect: 'square', ratio: 1.25, palette: 'amber', anims: ['buzz'], buzz: 1,
  tubes: [{ c: lin('#ffb43a'), r: 1.6 }, { c: lin('#fff3d8'), r: 1.6 }, { c: lin('#ff5a2a'), r: 1.2 }],
  paint(k) {
    acrylic(k, '#0c0806');
    cup(k, 62, 36, 40, 1, 2, 2);
    k.tubeText('Café Orbit', 62, 72, 26, 0, 1, { font: FONT_SCRIPT });
    k.tubePath(2, 48, (g) => { g.moveTo(22, 88); g.lineTo(103, 88); });
  },
};

const vinyl: ArtDef = {
  id: 'ns-vinyl', family: 'neon-script', aspect: 'square', ratio: 1.0, palette: 'mixed', anims: ['powerup', 'buzz'], buzz: 3, period: 18, stagger: 0.6,
  tubes: [{ c: lin('#ff3fb4'), r: 1.1 }, { c: lin('#ffe14a'), r: 1.5 }, { c: lin('#ff8a1a'), r: 1.5 }, { c: lin('#29b8ff'), r: 1.2 }],
  paint(k) {
    acrylic(k);
    k.tubeText('late night', 50, 12, 15, 0, 0, { font: FONT_SCRIPT });
    k.tubeText('VINYL', 50, 32, 24, 1, 1, { font: FONT_DISPLAY, style: 'outline' });
    record(k, 50, 70, 40, 2, 2, 2);
    note(k, 16, 66, 14, 3, 3); note(k, 84, 66, 14, 3, 3);
  },
};

function emblem(id: string, palette: ArtDef['palette'], anims: ArtDef['anims'], cols: string[], draw: (k: Kit) => void, o: Partial<ArtDef> = {}): ArtDef {
  return {
    id, family: 'emblem', aspect: 'square', ratio: 1, palette, anims, period: 14, stagger: 0.4,
    tubes: cols.map((c, i) => ({ c: lin(c), r: i === 0 ? 2.0 : 1.5 })),
    paint(k) { acrylic(k); draw(k); }, ...o,
  };
}

export const EMBLEM_ART: ArtDef[] = [
  yoru, starlight, cafe, vinyl,
  emblem('em-ramen', 'amber', ['powerup', 'pulse'], ['#ffa21c', '#fff3d8', '#ff3a1c'], (k) => {
    k.frame(2, 48, 6, 46);
    bowl(k, 50, 44, 54, 0, 0, 1);
    k.tubeText('らーめん', 50, 80, 14, 1, 5, { font: FONT_JP, weight: 300 });
  }),
  emblem('em-cat', 'magenta', ['buzz'], ['#ff3fc8', '#fff0fa', '#ffe14a'], (k) => {
    k.tubePath(2, 48, (g) => g.arc(50, 50, 44, 0, Math.PI * 2));
    catFace(k, 50, 44, 62, 0, 0, 1);
    k.tubeText('ねこ茶房', 50, 83, 12, 2, 48, { font: FONT_JP, weight: 300 });
  }, { buzz: 1 }),
  emblem('em-torii', 'vermilion', ['powerup'], ['#ff3a1c', '#29e8ff', '#fff3d8'], (k) => {
    moon(k, 70, 26, 24, 1, 0);
    torii(k, 46, 56, 60, 0, 1);
    k.tubeText('稲荷', 50, 91, 11, 2, 3, { font: FONT_MIN, weight: 300 });
  }),
  emblem('em-koi', 'cyan', ['cycle'], ['#29e8ff', '#ff8a1a', '#e8f2ff'], (k) => {
    k.tubePath(2, 48, (g) => g.roundRect(6, 6, 88, 88, 14));
    fish(k, 50, 40, 64, 0, 0, 1);
    k.tubeText('鮮魚', 50, 76, 22, 1, 3, { font: FONT_MIN, weight: 300 });
  }),
  emblem('em-rocket', 'violet', ['powerup', 'pulse'], ['#b04bff', '#29e8ff', '#ff8a1a'], (k) => {
    rocket(k, 40, 46, 60, 0, 0, 2);
    star(k, 76, 22, 16, 1, 3); star(k, 82, 52, 10, 1, 4); star(k, 18, 22, 9, 1, 5);
    k.tubeText('宇宙港', 50, 88, 14, 1, 6, { font: FONT_JP, weight: 300 });
  }),
  emblem('em-heart', 'magenta', ['buzz', 'pulse'], ['#ff2a6a', '#ff9ad8', '#ffffff'], (k) => {
    heart(k, 50, 46, 76, 0, 0);
    heart(k, 50, 47, 58, 1, 1);
    k.tubeText('恋', 50, 46, 26, 2, 2, { font: FONT_MIN, weight: 300 });
  }, { buzz: 1 }),
  emblem('em-cocktail', 'cyan', ['cycle', 'powerup'], ['#29e8ff', '#ff2bd6', '#ffe14a'], (k) => {
    cocktail(k, 50, 40, 52, 0, 0, 1);
    k.tubeText('BAR 4500', 50, 84, 14, 2, 3, { font: FONT_SANS, weight: 300 });
  }),
  // badge (gif3 language): red shield frame, white kanji, yellow outline word, blue speed lines; one letter buzzes
  emblem('em-badge', 'mixed', ['buzz', 'powerup'], ['#ffd21a', '#ff2a2a', '#ffffff', '#5a7aff'], (k) => {
    const W = k.W;
    k.tubePath(1, 48, (g) => { g.moveTo(26, 36); g.lineTo(42, 12); g.lineTo(W - 42, 12); g.lineTo(W - 26, 36); g.moveTo(34, 78); g.lineTo(W / 2, 95); g.lineTo(W - 34, 78); });
    for (const y of [22, 27, 32]) k.tubePath(3, 49, (g) => { g.moveTo(5, y); g.lineTo(28, y); g.moveTo(W - 28, y); g.lineTo(W - 5, y); });
    k.tubeText('夜', W / 2, 27, 17, 2, 0, { font: FONT_JP, weight: 200 });
    k.tubeText('SNOW', W / 2, 57, 34, 0, 1, { font: FONT_DISPLAY, style: 'outline', perChar: true, maxW: W - 30 });
  }, { ratio: 1.4, buzz: 2, period: 20, tubes: [{ c: lin('#ffd21a'), r: 1.15 }, { c: lin('#ff2a2a'), r: 1.5 }, { c: lin('#ffffff'), r: 1.4 }, { c: lin('#5a7aff'), r: 1.3 }] }),
];
