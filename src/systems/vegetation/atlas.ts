import * as THREE from 'three';
import { rng } from './kit';

/**
 * 2 × 2 canvas atlas for alpha cards (RGB albedo multiplier, A coverage), drawn once at start-up:
 *  0 bare twig spray (dark, fine forks, a dusting of snow along the upper edges)
 *  1 hoarfrost spray (dense fine twigs furred with white / ice-blue rime)
 *  2 marcescent leaf cluster (curled, dried golden-brown oak leaves on a twig)
 *  3 conifer spray (a drooping spruce bough seen from above: ragged needle tufts along a central axis)
 * Each tile's stem enters at the bottom centre (v = 0) and grows towards v = 1.
 */
const S = 512;

type Ctx = CanvasRenderingContext2D;

function branch(c: Ctx, x: number, y: number, a: number, len: number, w: number, depth: number, r: () => number,
  stroke: (x0: number, y0: number, x1: number, y1: number, w: number, depth: number) => void, spread = 0.55) {
  if (depth <= 0 || len < 3) return;
  const segs = 3;
  let px = x, py = y, pa = a;
  for (let i = 0; i < segs; i++) {
    pa += (r() - 0.5) * 0.35;
    const nx = px + Math.cos(pa) * len / segs, ny = py + Math.sin(pa) * len / segs;
    stroke(px, py, nx, ny, w * (1 - i * 0.18), depth);
    // side shoots along the way
    if (depth > 1 && r() < 0.75) {
      const s = r() < 0.5 ? -1 : 1;
      branch(c, nx, ny, pa + s * (spread + r() * 0.4), len * (0.45 + r() * 0.2), w * 0.62, depth - 1, r, stroke, spread);
    }
    px = nx; py = ny;
  }
  branch(c, px, py, pa + (r() - 0.5) * 0.5, len * 0.62, w * 0.7, depth - 1, r, stroke, spread);
}

function line(c: Ctx, x0: number, y0: number, x1: number, y1: number, w: number, style: string) {
  c.strokeStyle = style; c.lineWidth = w; c.lineCap = 'round';
  c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
}

function twigTile(c: Ctx, r: () => number) {
  // dark twig fan, dusted: a thin pale stroke offset up along each twig's top
  const stroke = (x0: number, y0: number, x1: number, y1: number, w: number, d: number) => {
    line(c, x0, y0, x1, y1, Math.max(1, w), `rgba(${52 + d * 6},${45 + d * 5},${40 + d * 4},1)`);
    if (d <= 3 && r() < 0.7) line(c, x0, y0 - w * 0.6, x1, y1 - w * 0.6, Math.max(0.8, w * 0.45), 'rgba(236,240,248,0.9)');
  };
  for (let k = 0; k < 3; k++) branch(c, S / 2 + (k - 1) * 30, S - 4, -Math.PI / 2 + (k - 1) * 0.35, S * 0.36, 9, 5, r, stroke);
}

function rimeTile(c: Ctx, r: () => number) {
  // dense fine twigs; each furred by a soft white halo then a bright core → hoarfrost
  const segs: number[][] = [];
  const collect = (x0: number, y0: number, x1: number, y1: number, w: number) => { segs.push([x0, y0, x1, y1, w]); };
  for (let k = 0; k < 4; k++) branch(c, S / 2 + (k - 1.5) * 22, S - 4, -Math.PI / 2 + (k - 1.5) * 0.3, S * 0.34, 6, 6, r, collect, 0.7);
  for (const [x0, y0, x1, y1, w] of segs) line(c, x0, y0, x1, y1, w * 2.2 + 5, 'rgba(206,224,250,0.38)');
  for (const [x0, y0, x1, y1, w] of segs) line(c, x0, y0, x1, y1, w * 1.1 + 2, 'rgba(236,244,255,0.95)');
  for (const [x0, y0, x1, y1, w] of segs) line(c, x0, y0, x1, y1, Math.max(0.8, w * 0.35), 'rgba(96,104,118,0.9)');
}

function leafTile(c: Ctx, r: () => number) {
  const stroke = (x0: number, y0: number, x1: number, y1: number, w: number) => line(c, x0, y0, x1, y1, Math.max(1, w), 'rgba(60,48,40,1)');
  const tips: number[][] = [];
  const collect = (x0: number, y0: number, x1: number, y1: number, w: number, d: number) => { stroke(x0, y0, x1, y1, w); if (d <= 2) tips.push([x1, y1]); };
  branch(c, S / 2, S - 4, -Math.PI / 2, S * 0.3, 7, 4, r, collect);
  for (const [x, y] of tips) {
    if (r() < 0.25) continue;
    const n = 1 + Math.floor(r() * 3);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2, L = 26 + r() * 22;
      const hue = 26 + r() * 14, sat = 45 + r() * 25, lit = 30 + r() * 18;
      c.save(); c.translate(x + Math.cos(a) * 8, y + Math.sin(a) * 8); c.rotate(a + Math.PI / 2);
      c.fillStyle = `hsl(${hue},${sat}%,${lit}%)`;
      // lobed, curled oak leaf
      c.beginPath(); c.moveTo(0, 0);
      for (let k = 0; k <= 8; k++) { const t = k / 8, w = Math.sin(t * Math.PI) * L * 0.32 * (0.75 + 0.25 * Math.sin(t * 19)); c.lineTo(w, -t * L); }
      for (let k = 8; k >= 0; k--) { const t = k / 8, w = Math.sin(t * Math.PI) * L * 0.22 * (0.75 + 0.25 * Math.cos(t * 17)); c.lineTo(-w, -t * L); }
      c.fill();
      c.strokeStyle = `hsla(${hue},40%,${lit - 12}%,0.8)`; c.lineWidth = 1.2;
      c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -L * 0.9); c.stroke();
      c.restore();
    }
  }
}

function sprayTile(c: Ctx, r: () => number) {
  // bough from above: axis up the middle, ragged needle tufts both sides, shorter towards the tip
  const cx = S / 2;
  line(c, cx, S - 2, cx, 18, 7, 'rgba(46,38,32,1)');
  for (let i = 0; i < 190; i++) {
    const t = r(), y = S - 8 - t * (S - 30), side = r() < 0.5 ? -1 : 1;
    const len = (1 - t * 0.7) * (S * 0.42) * (0.6 + 0.4 * r());
    const ex = cx + side * len, ey = y - len * (0.35 + 0.3 * r());
    const g = 34 + Math.floor(r() * 22);
    line(c, cx, y, ex, ey, 2 + r() * 3, `rgba(${g - 14},${g + 8},${g - 4},1)`);
    for (let k = 0; k < 9; k++) {
      const u = 0.2 + r() * 0.8, nx = cx + (ex - cx) * u, ny = y + (ey - y) * u;
      const na = Math.atan2(ey - y, ex - cx) + (r() - 0.5) * 1.8, nl = 16 + r() * 28;
      line(c, nx, ny, nx + Math.cos(na) * nl, ny + Math.sin(na) * nl, 3.2, `rgba(${g - 18},${g + 4},${g - 8},1)`);
    }
  }
}

export function buildAtlas(seed = 7): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = S * 2;
  const c = cv.getContext('2d')!;
  const tiles = [twigTile, rimeTile, leafTile, sprayTile];
  tiles.forEach((fn, i) => {
    c.save();
    // tile i: column i % 2, row ⌊i / 2⌋ counted from the BOTTOM (uv v up; canvas y down → flipY)
    c.translate((i % 2) * S, (1 - Math.floor(i / 2)) * S);
    c.beginPath(); c.rect(0, 0, S, S); c.clip();
    fn(c, rng(seed + i * 101));
    c.restore();
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}
