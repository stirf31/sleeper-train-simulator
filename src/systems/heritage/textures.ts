import * as THREE from 'three';
import { mulberry32 } from '../../core/random';

/**
 * Procedural canvas textures for the heritage (Art Nouveau sleeper) interior. No external assets.
 * All tileable maps wrap; colour maps are sRGB, height-derived normal maps linear.
 */
function cnv(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function tex(c: HTMLCanvasElement, srgb = true, wrap = true) {
  const t = new THREE.CanvasTexture(c);
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
/** Tileable normal map from a height field (Sobel). */
function normalMap(h: Float32Array, n: number, k: number) {
  const c = cnv(n, n), g = c.getContext('2d')!, img = g.createImageData(n, n);
  const H = (x: number, y: number) => h[((y + n) % n) * n + ((x + n) % n)];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = H(x + 1, y) - H(x - 1, y), dy = H(x, y + 1) - H(x, y - 1);
    let nx = -dx * k, ny = dy * k;
    const l = Math.hypot(nx, ny, 1);
    nx /= l; ny /= l;
    const i = (y * n + x) * 4;
    img.data[i] = (nx * 0.5 + 0.5) * 255; img.data[i + 1] = (ny * 0.5 + 0.5) * 255; img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return tex(c, false);
}
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** Periodic smooth noise on the unit torus (sum of random sinusoids). */
function torusNoise(seed: number, octaves: number[]) {
  const r = mulberry32(seed);
  const waves = octaves.flatMap((f) => Array.from({ length: 4 }, () => ({ fx: Math.round((r() - 0.5) * 2 * f), fy: Math.round((r() - 0.5) * 2 * f) || 1, ph: r() * 6.283, a: 1 / f })));
  const norm = waves.reduce((s, w) => s + w.a, 0);
  return (u: number, v: number) => waves.reduce((s, w) => s + w.a * Math.sin(6.2832 * (w.fx * u + w.fy * v) + w.ph), 0) / norm;
}

/** Burl walnut: swirling figure around dark "eyes", warm golden flame; + normal (subtle pore relief). */
export function burlTextures(n = 512) {
  // Burl walnut veneer: a dense field of small knots ("eyes", often in clusters), with the grain flowing in tight
  // contour lines around them — the figure is the iso-lines of a smooth "knot potential", so lines wrap each eye and
  // meander between them. Golden-brown (not red), dark pores in the knot cores, low relief: under the satin finish
  // the figure is colour, not bumps. Tiles seamlessly (wrapped distances, torus noise).
  const r = mulberry32(17);
  const eyes: { x: number; y: number; s: number }[] = [];
  for (let c = 0; c < 70; c++) {
    const cx = r(), cy = r(), k = 1 + Math.floor(r() * 4);
    for (let i = 0; i < k; i++) eyes.push({ x: (cx + (r() - 0.5) * 0.05 + 1) % 1, y: (cy + (r() - 0.5) * 0.05 + 1) % 1, s: 0.004 + 0.007 * r() });
  }
  // bucket the knots on a 9 × 9 wrapped grid (influence radius ≈ 0.11 = one cell): each texel checks 3 × 3 cells
  const G = 9, grid: { x: number; y: number; s: number }[][] = Array.from({ length: G * G }, () => []);
  for (const e of eyes) grid[Math.floor(e.y * G) % G * G + Math.floor(e.x * G) % G].push(e);
  const warp = torusNoise(5, [3, 5, 8]), warp2 = torusNoise(9, [4, 6, 9]), fine = torusNoise(13, [24, 37, 55]), tone = torusNoise(21, [2, 3]);
  const c = cnv(n, n), g = c.getContext('2d')!, img = g.createImageData(n, n), h = new Float32Array(n * n);
  const dark = [38, 22, 12], mid = [98, 62, 33], gold = [160, 112, 62], pale = [190, 146, 92];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n, v = y / n;
    const wu = u + 0.035 * warp(u, v), wv = v + 0.035 * warp2(u, v);
    let pot = 0, core = 0;
    const gx = Math.floor((((wu % 1) + 1) % 1) * G), gy = Math.floor((((wv % 1) + 1) % 1) * G);
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) for (const e of grid[((gy + oy + G) % G) * G + (gx + ox + G) % G]) {
      let dx = wu - e.x, dy = wv - e.y;
      dx -= Math.round(dx); dy -= Math.round(dy);
      const d2 = dx * dx + dy * dy;
      if (d2 > 0.012) continue;
      pot += e.s / Math.sqrt(d2 + e.s * e.s * 0.3);
      core = Math.max(core, Math.exp(-d2 / (e.s * e.s * 0.35)));
    }
    // contour lines of the potential (plus a slow flowing component between the knots)
    const field = pot * 4.2 + (wu * 0.7 + wv * 1.3) * 17 + 2.5 * warp(v, u) + 0.6 * fine(u, v);
    const line = Math.pow(0.5 + 0.5 * Math.cos(field * Math.PI * 2), 10);
    // a second, finer and noisier figure breaks the contour regularity (real burl is chaotic at every scale)
    const f2 = Math.pow(0.5 + 0.5 * Math.cos((pot * 9 + fine(u, v) * 6 + warp2(v, u) * 4) * Math.PI * 2), 8);
    const t0 = 0.56 + 0.24 * (tone(u, v) - 0.5) * 2 + 0.12 * fine(u, v);
    let t = clamp01(t0 - 0.16 * line - 0.08 * f2 - 0.55 * core);
    const col = t < 0.35 ? mix(dark, mid, t / 0.35) : t < 0.75 ? mix(mid, gold, (t - 0.35) / 0.4) : mix(gold, pale, (t - 0.75) / 0.25);
    const i = (y * n + x) * 4;
    img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 255;
    h[y * n + x] = 0.25 * fine(u, v) - 0.6 * core - 0.08 * line;   // pores in the knots, the faintest ridge on the lines
  }
  g.putImageData(img, 0, 0);
  return { map: tex(c), normal: normalMap(h, n, 0.6) };
}

/** Holly / ebony stringing: a two-row checker band (the dotted marquetry border), tile = one 12 mm module. */
export function stringingTexture() {
  const n = 64, c = cnv(n, n), g = c.getContext('2d')!;
  g.fillStyle = '#2a160b'; g.fillRect(0, 0, n, n);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    if ((i + j) % 2) continue;
    g.fillStyle = (i * 3 + j) % 3 ? '#e3c58c' : '#d8b77a';
    g.fillRect(i * 16 + 1, j * 16 + 1, 14, 14);
  }
  return tex(c);
}

/**
 * Art Nouveau / Celtic botanical marquetry panel (honey & gold veneers on deep walnut), portrait 1:3.
 * variant 0: interlaced knot with a fan crest; 1: lily stems with roses.
 */
export function marquetryTexture(variant: number) {
  const W = 256, H = 768, c = cnv(W, H), g = c.getContext('2d')!;
  const bg = g.createLinearGradient(0, 0, W, 0);
  bg.addColorStop(0, '#2e180b'); bg.addColorStop(0.5, '#3b2010'); bg.addColorStop(1, '#2e180b');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const r = mulberry32(31 + variant);
  g.globalAlpha = 0.18;
  for (let i = 0; i < 70; i++) { g.strokeStyle = r() < 0.5 ? '#1c0d05' : '#4e2b14'; g.lineWidth = 1 + r() * 2; const x = r() * W; g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + 8, H * 0.3, x - 8, H * 0.6, x + 4, H); g.stroke(); }
  g.globalAlpha = 1;
  const honey = '#e0ad62', light = '#f3d9a0', amber = '#b97a35', line = '#5a3216';
  // dotted outer border + inner light rule
  for (let y = 14; y < H - 10; y += 10) for (const x of [12, W - 16]) { g.fillStyle = light; g.fillRect(x, y, 4, 5); }
  for (let x = 20; x < W - 16; x += 10) for (const y of [12, H - 16]) { g.fillStyle = light; g.fillRect(x, y, 5, 4); }
  g.strokeStyle = honey; g.lineWidth = 3; g.strokeRect(26, 26, W - 52, H - 52);
  const tube = (draw: () => void, w: number, col: string) => {
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = line; g.lineWidth = w + 4; g.beginPath(); draw(); g.stroke();
    g.strokeStyle = col; g.lineWidth = w; g.beginPath(); draw(); g.stroke();
  };
  const rose = (x: number, y: number, s: number) => {
    g.fillStyle = honey; g.strokeStyle = line; g.lineWidth = 2;
    g.beginPath(); g.arc(x, y, s, 0, Math.PI * 2); g.fill(); g.stroke();
    g.strokeStyle = amber; g.lineWidth = 2.5;
    g.beginPath(); for (let a = 0; a < 16; a += 0.2) { const rr = s * (1 - a / 17); g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.stroke();
  };
  const leaf = (x: number, y: number, a: number, s: number) => {
    g.save(); g.translate(x, y); g.rotate(a);
    g.fillStyle = light; g.strokeStyle = line; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(s * 0.5, -s * 0.35, s, 0); g.quadraticCurveTo(s * 0.5, s * 0.35, 0, 0); g.fill(); g.stroke();
    g.restore();
  };
  const cx = W / 2;
  // crest: a fan of rays and two roses
  g.fillStyle = honey; g.beginPath(); g.moveTo(cx, 120);
  for (let k = 0; k <= 8; k++) { const a = Math.PI + (k / 8) * Math.PI; g.lineTo(cx + Math.cos(a) * 62, 120 + Math.sin(a) * 62); }
  g.closePath(); g.fill(); g.strokeStyle = line; g.lineWidth = 2; g.stroke();
  for (let k = 1; k < 8; k++) { const a = Math.PI + (k / 8) * Math.PI; g.beginPath(); g.moveTo(cx, 120); g.lineTo(cx + Math.cos(a) * 62, 120 + Math.sin(a) * 62); g.stroke(); }
  rose(cx - 70, 70, 20); rose(cx + 70, 70, 20);
  // twin stems down the panel
  for (const s of [-1, 1]) tube(() => { g.moveTo(cx + s * 30, 130); g.bezierCurveTo(cx + s * 80, 260, cx - s * 10, 420, cx + s * 60, 640); }, 4, honey);
  if (variant === 0) {
    // Celtic interlace: a chain of figure-eight loops, over/under drawn in two passes
    const loops = 6, y0 = 230, step = 62;
    for (let pass = 0; pass < 2; pass++) for (let k = 0; k < loops; k++) {
      const y = y0 + k * step, s = (k % 2 ? 1 : -1) * (pass ? 1 : -1);
      tube(() => { g.moveTo(cx - 40 * s, y - 30); g.bezierCurveTo(cx + 60 * s, y - 10, cx + 60 * s, y + 40, cx - 40 * s, y + step - 30); }, 9, pass ? light : honey);
    }
    tube(() => { g.ellipse(cx, y0 + loops * step - 10, 34, 22, 0, 0, Math.PI * 2); }, 7, honey);
  } else {
    // lily stems with paired leaves and a tall bud
    tube(() => { g.moveTo(cx, 160); g.lineTo(cx, 610); }, 5, light);
    for (let k = 0; k < 7; k++) { const y = 210 + k * 58; leaf(cx, y, -0.7 - (k % 2) * 0.2, 52); leaf(cx, y + 20, Math.PI + 0.7 + (k % 2) * 0.2, 52); }
    g.fillStyle = light; g.beginPath(); g.ellipse(cx, 175, 16, 34, 0, 0, Math.PI * 2); g.fill(); g.strokeStyle = line; g.stroke();
  }
  rose(cx - 56, 668, 24); rose(cx + 56, 668, 24); rose(cx, 700, 16);
  // little drop pendants along the inner rule
  for (let y = 300; y < 600; y += 100) for (const s of [-1, 1]) { g.fillStyle = honey; g.beginPath(); g.arc(cx + s * 98, y, 5, 0, Math.PI * 2); g.fill(); }
  return tex(c, true, false);
}

/** Teal / green / blue tartan in a 2/2 twill (warp and weft from the same sett). */
export function tartanTexture() {
  const n = 256, c = cnv(n, n), g = c.getContext('2d')!, img = g.createImageData(n, n);
  const sett: [number[], number][] = [[[38, 78, 80], 40], [[60, 102, 150], 14], [[38, 78, 80], 10], [[104, 132, 74], 26], [[196, 150, 96], 3], [[104, 132, 74], 26], [[38, 78, 80], 10], [[60, 102, 150], 14], [[22, 48, 52], 16], [[200, 214, 190], 2], [[22, 48, 52], 16]];
  const total = sett.reduce((s, [, w]) => s + w, 0);
  const at = (p: number) => { let q = (p / n) * total; for (const [col, w] of sett) { if (q < w) return col; q -= w; } return sett[0][0]; };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const warp = ((x + y) & 3) < 2;
    const col = warp ? at(x) : at(y);
    const k = 0.88 + 0.12 * (((x * 7 + y * 13) % 5) / 4);
    const i = (y * n + x) * 4;
    img.data[i] = col[0] * k; img.data[i + 1] = col[1] * k; img.data[i + 2] = col[2] * k; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return tex(c);
}

/** Sage-green woollen weave with cream snowflake-star motifs in staggered diagonal bands (armchair). */
export function sageWeaveTexture() {
  const n = 256, c = cnv(n, n), g = c.getContext('2d')!, img = g.createImageData(n, n);
  const sage = [112, 140, 82], cream = [228, 226, 206];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const cx = x % 32 - 16, cy = y % 32 - 16, band = (Math.floor(x / 32) + Math.floor(y / 32)) % 2;
    const star = (Math.abs(cx) < 2 && Math.abs(cy) < 9) || (Math.abs(cy) < 2 && Math.abs(cx) < 9) || (Math.abs(Math.abs(cx) - Math.abs(cy)) < 1.5 && Math.abs(cx) < 6);
    const dash = band === 1 && (y % 32 === 2 || y % 32 === 3) && x % 6 < 3;
    const t = star && band === 0 ? 1 : dash ? 0.85 : 0;
    const weave = 0.9 + 0.1 * ((x + (y & 1)) & 1);
    const col = mix(sage, cream, t);
    const i = (y * n + x) * 4;
    img.data[i] = col[0] * weave; img.data[i + 1] = col[1] * weave; img.data[i + 2] = col[2] * weave; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return tex(c);
}

/** Muted sage woven carpet: small diamond lattice with a fabric tooth (map + normal). */
export function sageCarpetTextures() {
  const n = 256, c = cnv(n, n), g = c.getContext('2d')!, img = g.createImageData(n, n), h = new Float32Array(n * n);
  const base = [92, 106, 88], line = [132, 146, 120], dot = [62, 72, 60];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x % 32) - 16, v = (y % 32) - 16;
    const d = Math.abs(Math.abs(u) + Math.abs(v) - 12);
    const t = d < 1.6 ? 1 : 0;
    const ctr = Math.abs(u) + Math.abs(v) < 3 ? 1 : 0;
    const tuft = ((x * 5 + y * 3) % 4) / 3;
    let col = mix(base, line, t);
    col = mix(col, dot, ctr);
    const k = 0.9 + 0.1 * tuft;
    const i = (y * n + x) * 4;
    img.data[i] = col[0] * k; img.data[i + 1] = col[1] * k; img.data[i + 2] = col[2] * k; img.data[i + 3] = 255;
    h[y * n + x] = tuft * 0.6 + t * 0.4;
  }
  g.putImageData(img, 0, 0);
  return { map: tex(c), normal: normalMap(h, n, 2.0) };
}

/** Tan saddle leather: mottled colour + pebble grain normal. */
export function leatherTextures() {
  const n = 128, c = cnv(n, n), g = c.getContext('2d')!, img = g.createImageData(n, n), h = new Float32Array(n * n);
  const no = torusNoise(41, [2, 5]), gr = torusNoise(43, [16, 23, 31]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n, v = y / n, m = 0.5 + 0.5 * no(u, v), p = gr(u, v);
    const col = mix([128, 74, 38], [172, 110, 62], m * 0.8 + p * 0.1);
    const i = (y * n + x) * 4;
    img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 255;
    h[y * n + x] = p;
  }
  g.putImageData(img, 0, 0);
  return { map: tex(c), normal: normalMap(h, n, 1.5) };
}

/** Lampshade linen: off-white slub weave (map doubles as the emissive map so the shade glows through its weave). */
export function shadeTexture() {
  const n = 128, c = cnv(n, n), g = c.getContext('2d')!, img = g.createImageData(n, n);
  const r = mulberry32(51);
  const slub = Array.from({ length: n }, () => 0.9 + 0.1 * r());
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const w = ((x & 1) ^ (y & 1)) ? 0.94 : 1, k = w * slub[y] * (0.96 + 0.04 * slub[x]);
    const i = (y * n + x) * 4;
    img.data[i] = 236 * k; img.data[i + 1] = 222 * k; img.data[i + 2] = 196 * k; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return tex(c);
}

/** Brass diamond lattice grille (alpha cut-out), one tile = 8 × 8 cm. */
export function latticeAlpha() {
  const n = 64, c = cnv(n, n), g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, n, n);
  g.strokeStyle = '#fff'; g.lineWidth = 7;
  for (let k = -1; k <= 1; k++) {
    g.beginPath(); g.moveTo(k * n, 0); g.lineTo(k * n + n, n); g.stroke();
    g.beginPath(); g.moveTo(k * n + n, 0); g.lineTo(k * n, n); g.stroke();
  }
  g.strokeRect(0, 0, n, n);
  return tex(c, false);
}
