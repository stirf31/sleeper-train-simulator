import * as THREE from 'three';
import { mulberry32 } from '../core/random';
import { vnoise } from '../core/terrain';

/** Runtime-generated cabin textures (no external assets). All colour maps are sRGB. */

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finish(c: HTMLCanvasElement, repeat: [number, number], srgb = true, aniso = 4) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** Sobel a height field into a tangent-space normal map canvas. */
function normalFromHeight(h: Float32Array, size: number, strength: number): HTMLCanvasElement {
  const c = canvas(size, size);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const H = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (H(x + 1, y - 1) + 2 * H(x + 1, y) + H(x + 1, y + 1)) - (H(x - 1, y - 1) + 2 * H(x - 1, y) + H(x - 1, y + 1));
    const dy = (H(x - 1, y + 1) + 2 * H(x, y + 1) + H(x + 1, y + 1)) - (H(x - 1, y - 1) + 2 * H(x, y - 1) + H(x + 1, y - 1));
    let nx = -dx * strength, ny = dy * strength, nz = 1;
    const l = Math.hypot(nx, ny, nz);
    nx /= l; ny /= l; nz /= l;
    const i = (y * size + x) * 4;
    img.data[i] = (nx * 0.5 + 0.5) * 255;
    img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
    img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Book-matched walnut panelling with grooves every `panels` columns. */
export function woodTexture(size = 512, panels = 4, seed = 3): { map: THREE.CanvasTexture; rough: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const c = canvas(size, size);
  const r = canvas(size, size);
  const ctx = c.getContext('2d')!;
  const rctx = r.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const rim = rctx.createImageData(size, size);
  const rnd = mulberry32(seed);
  const panelTint = Array.from({ length: panels }, () => 0.85 + rnd() * 0.3);
  const pw = size / panels;
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = Math.floor(x / pw);
      const lx = (x % pw) / pw;
      const mx = p % 2 ? 1 - lx : lx; // book-match
      const warp = vnoise(mx * 3 + p * 7, y / size * 2.2, 5) * 2.4 + vnoise(mx * 9, y / size * 6, 6) * 0.6;
      const ring = Math.sin((mx * 22 + warp * 5.5) * Math.PI);
      const fine = vnoise(mx * 120, y / size * 4, 7);
      let v = 0.62 + 0.18 * ring + 0.14 * (fine - 0.5);
      v *= panelTint[p];
      const edge = Math.min(lx, 1 - lx) * pw;
      const groove = edge < 1.6 ? 0.28 : edge < 3 ? 0.75 : 1;
      v *= groove;
      height[y * size + x] = groove * (0.8 + 0.2 * fine) + 0.06 * ring;
      const i = (y * size + x) * 4;
      img.data[i] = Math.min(255, 120 * v);
      img.data[i + 1] = Math.min(255, 66 * v);
      img.data[i + 2] = Math.min(255, 36 * v);
      img.data[i + 3] = 255;
      const rr = 0.34 + 0.18 * (1 - ring * 0.5) + (groove < 1 ? 0.3 : 0);
      rim.data[i] = rim.data[i + 1] = rim.data[i + 2] = Math.min(255, rr * 255);
      rim.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  rctx.putImageData(rim, 0, 0);
  return { map: finish(c, [1, 1]), rough: finish(r, [1, 1], false), normal: finish(normalFromHeight(height, size, 2.2), [1, 1], false) };
}

/** Deep burgundy carpet with a small gold lattice. */
export function carpetTexture(size = 256): THREE.CanvasTexture {
  const c = canvas(size, size);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const du = Math.abs(((u + v) * 4) % 1 - 0.5), dv = Math.abs(((u - v + 2) * 4) % 1 - 0.5);
    const lattice = Math.min(du, dv) < 0.03 ? 1 : 0;
    const dot = Math.hypot(((u * 8) % 1) - 0.5, ((v * 8) % 1) - 0.5) < 0.08 ? 1 : 0;
    const pile = 0.85 + 0.3 * vnoise(x * 0.9, y * 0.9, 9);
    const i = (y * size + x) * 4;
    const gold = Math.max(lattice * 0.85, dot * 0.6);
    img.data[i] = (92 * (1 - gold) + 150 * gold) * pile;
    img.data[i + 1] = (22 * (1 - gold) + 110 * gold) * pile;
    img.data[i + 2] = (26 * (1 - gold) + 55 * gold) * pile;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return finish(c, [3, 6]);
}

/**
 * Linen / cotton weave: albedo modulation + a matching weave normal map. The weave period divides the tile exactly
 * (8 px) so it tiles seamlessly and does not alias in the texture itself; slubs and a soft cloud break up repetition.
 */
export function linenTexture(size = 256): { map: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const c = canvas(size, size);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const height = new Float32Array(size * size);
  const k = (Math.PI * 2) / 8;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const warp = 0.5 + 0.5 * Math.sin(x * k), weft = 0.5 + 0.5 * Math.sin(y * k);
    // plain weave: over/under alternates per thread crossing
    const over = (Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? warp : weft;
    const slubX = vnoise(x * 0.04, y * 0.5, 12), slubY = vnoise(x * 0.5, y * 0.04, 13);
    height[y * size + x] = over * 0.5 + 0.25 * (slubX + slubY) + 0.3 * vnoise(x * 0.03, y * 0.03, 14);
    const v = 0.9 + 0.04 * over + 0.06 * (slubX * 0.5 + slubY * 0.5 - 0.5) + 0.04 * (vnoise(x * 0.02, y * 0.02, 15) - 0.5);
    const i = (y * size + x) * 4;
    img.data[i] = 255 * v;
    img.data[i + 1] = 250 * v;
    img.data[i + 2] = 238 * v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { map: finish(c, [12, 12]), normal: finish(normalFromHeight(height, size, 0.35), [12, 12], false) };
}

/** Woven silk wall covering for the upper walls: muted taupe, faint diamond damask + horizontal slubs. */
export function silkTexture(size = 256): THREE.CanvasTexture {
  const c = canvas(size, size);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    // damask: soft lozenge lattice with a small four-petal motif at each node
    const du = Math.abs(((u + v) * 3) % 1 - 0.5), dv = Math.abs(((u - v + 2) * 3) % 1 - 0.5);
    const lattice = 1 - Math.min(1, Math.min(du, dv) / 0.05);
    const px = ((u * 6) % 1) - 0.5, py = ((v * 6) % 1) - 0.5;
    const ang = Math.atan2(py, px);
    const petal = Math.hypot(px, py) < 0.16 * (0.55 + 0.45 * Math.abs(Math.cos(ang * 2))) ? 1 : 0;
    const slub = vnoise(x * 0.05, y * 0.9, 21) * 0.6 + vnoise(x * 0.4, y * 1.3, 22) * 0.4;
    const v0 = 0.9 + 0.12 * (slub - 0.5) + 0.07 * lattice + 0.06 * petal;
    const i = (y * size + x) * 4;
    img.data[i] = Math.min(255, 150 * v0);
    img.data[i + 1] = Math.min(255, 126 * v0);
    img.data[i + 2] = Math.min(255, 98 * v0);
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return finish(c, [1, 1]);
}

/** Small woodblock-style print: snowy peak under a crescent moon, firs, a red seal, on a cream mat. */
export function printTexture(w = 256, h = 352): THREE.CanvasTexture {
  const c = canvas(w, h);
  const ctx = c.getContext('2d')!;
  const rnd = mulberry32(77);
  ctx.fillStyle = '#e9dfc8';
  ctx.fillRect(0, 0, w, h);
  const m = 26, iw = w - 2 * m, ih = h - 2 * m;
  ctx.save();
  ctx.beginPath();
  ctx.rect(m, m, iw, ih);
  ctx.clip();
  const sky = ctx.createLinearGradient(0, m, 0, m + ih);
  sky.addColorStop(0, '#16233d');
  sky.addColorStop(0.55, '#2f4467');
  sky.addColorStop(1, '#5b6c86');
  ctx.fillStyle = sky;
  ctx.fillRect(m, m, iw, ih);
  // crescent moon
  ctx.fillStyle = '#efe6c8';
  ctx.beginPath(); ctx.arc(m + iw * 0.72, m + ih * 0.16, 13, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#1b2944';
  ctx.beginPath(); ctx.arc(m + iw * 0.72 + 6, m + ih * 0.16 - 3, 12, 0, Math.PI * 2); ctx.fill();
  // far peak (snow)
  ctx.fillStyle = '#dfe3ea';
  ctx.beginPath();
  ctx.moveTo(m - 5, m + ih * 0.72);
  ctx.lineTo(m + iw * 0.28, m + ih * 0.42);
  ctx.lineTo(m + iw * 0.4, m + ih * 0.3);
  ctx.lineTo(m + iw * 0.52, m + ih * 0.38);
  ctx.lineTo(m + iw + 5, m + ih * 0.66);
  ctx.lineTo(m + iw + 5, m + ih + 5);
  ctx.lineTo(m - 5, m + ih + 5);
  ctx.fill();
  // blue shadow flank
  ctx.fillStyle = '#9fb0c8';
  ctx.beginPath();
  ctx.moveTo(m + iw * 0.4, m + ih * 0.3);
  ctx.lineTo(m + iw * 0.52, m + ih * 0.38);
  ctx.lineTo(m + iw + 5, m + ih * 0.66);
  ctx.lineTo(m + iw * 0.58, m + ih * 0.7);
  ctx.lineTo(m + iw * 0.46, m + ih * 0.5);
  ctx.fill();
  // snow field
  ctx.fillStyle = '#eef0f2';
  ctx.fillRect(m - 5, m + ih * 0.78, iw + 10, ih);
  // firs
  for (let k = 0; k < 9; k++) {
    const fx = m + rnd() * iw, fy = m + ih * (0.74 + rnd() * 0.18), fh = 26 + rnd() * 40;
    ctx.fillStyle = k % 2 ? '#1d2b2c' : '#243634';
    for (let t = 0; t < 4; t++) {
      const yy = fy - fh * (t / 4), ww = fh * 0.32 * (1 - t / 5);
      ctx.beginPath(); ctx.moveTo(fx - ww, yy); ctx.lineTo(fx, yy - fh * 0.38); ctx.lineTo(fx + ww, yy); ctx.fill();
    }
  }
  // falling snow dots
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (let k = 0; k < 70; k++) { ctx.beginPath(); ctx.arc(m + rnd() * iw, m + rnd() * ih, 0.8 + rnd() * 1.2, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
  // keyline + seal + paper grain
  ctx.strokeStyle = '#3b3428'; ctx.lineWidth = 1.2; ctx.strokeRect(m, m, iw, ih);
  ctx.fillStyle = '#a8332a'; ctx.fillRect(w - m - 12, h - m + 6, 10, 12);
  const g = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < g.data.length; i += 4) {
    const n = (rnd() - 0.5) * 14;
    g.data[i] += n; g.data[i + 1] += n; g.data[i + 2] += n;
  }
  ctx.putImageData(g, 0, 0);
  const t = finish(c, [1, 1]);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
