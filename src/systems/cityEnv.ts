import * as THREE from 'three';
import { mulberry32 } from '../core/random';

/**
 * A procedural snowbound Tokyo 4500 street-canyon cubemap, painted once on 2D canvases (no render passes, no
 * per-frame cost). It is the box-projected fallback for reflection rays that leave the screen or hit nothing in the
 * history buffer: side faces are dark façades with lit floors, snow lying on every ledge, setback and cornice,
 * vertical neon blades with kanji-like tube strokes, Cherenkov conduits and kinetic light-frames; +Y the snow-cloud
 * deck lit magenta / sodium from below; −Y the street (powder banks, slush lanes carrying neon streaks).
 * Intensities are scaled to HDR in the shader (uCityEnvGain).
 */
export function makeCityEnv(size = 256, seed = 4500): THREE.CubeTexture {
  const faces: HTMLCanvasElement[] = [];
  for (let f = 0; f < 6; f++) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    const r = mulberry32(seed + f * 97);
    if (f === 2) paintSky(g, size, r);
    else if (f === 3) paintStreet(g, size, r);
    else paintFacades(g, size, r);
    faces.push(c);
  }
  const tex = new THREE.CubeTexture(faces);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// vermilion, electric cyan, sodium amber, UV magenta, Cherenkov blue, mint (era palette of the sign system)
const NEON = ['#ff3a1e', '#2ee8ff', '#ffa22a', '#c42cff', '#3d6bff', '#4dff8a'];
const SNOW = 'rgba(214,222,240,';

function paintSky(g: CanvasRenderingContext2D, s: number, r: () => number) {
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s * 0.75);
  grd.addColorStop(0, '#2b1a3c');
  grd.addColorStop(1, '#45284a');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  // snow-cloud underside, lit unevenly by magenta / sodium neon from below
  for (let i = 0; i < 110; i++) {
    const warm = r() < 0.4;
    g.fillStyle = warm ? `rgba(${170 + r() * 70 | 0},${90 + r() * 50 | 0},${70 + r() * 40 | 0},${0.04 + r() * 0.05})`
      : `rgba(${140 + r() * 80 | 0},${60 + r() * 50 | 0},${140 + r() * 80 | 0},${0.04 + r() * 0.06})`;
    g.beginPath();
    g.ellipse(r() * s, r() * s, 10 + r() * 46, 6 + r() * 22, r() * 3, 0, Math.PI * 2);
    g.fill();
  }
}

function paintStreet(g: CanvasRenderingContext2D, s: number, r: () => number) {
  // powder banks (pale, lit grey-violet) with darker trodden slush lanes carrying stretched neon
  g.fillStyle = '#4a4858';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 5; i++) {
    const x = (i + 0.3 + r() * 0.4) * s / 5;
    g.fillStyle = '#121019';
    g.fillRect(x - s * 0.035, 0, s * 0.07, s);
  }
  for (let i = 0; i < 46; i++) {
    g.fillStyle = NEON[(r() * NEON.length) | 0];
    g.globalAlpha = 0.07 + r() * 0.1;
    g.fillRect(r() * s, r() * s, 2 + r() * 6, 24 + r() * 70);
  }
  g.globalAlpha = 1;
}

function paintFacades(g: CanvasRenderingContext2D, s: number, r: () => number) {
  // upper half: distant arcologies fading into the violet snow haze; lower half: near canyon walls
  const sky = g.createLinearGradient(0, 0, 0, s);
  sky.addColorStop(0, '#3b2550');
  sky.addColorStop(0.45, '#25172f');
  sky.addColorStop(1, '#0b0910');
  g.fillStyle = sky;
  g.fillRect(0, 0, s, s);
  // Kardashev spires: thin, tall, with Cherenkov / violet-gold conduits, snow on their crowns
  for (let i = 0; i < 3; i++) {
    const x = r() * s;
    g.fillStyle = '#140e1e';
    g.fillRect(x - 3, 0, 6, s * 0.6);
    g.fillStyle = r() < 0.6 ? '#5a8bff' : '#d9a6ff';
    g.fillRect(x - 0.6, 0, 1.4, s * 0.6);
  }
  let x = -10;
  while (x < s) {
    const w = 14 + r() * 40;
    const top = s * (0.18 + r() * 0.35);
    g.fillStyle = `rgb(${11 + r() * 10 | 0},${9 + r() * 8 | 0},${17 + r() * 14 | 0})`;
    g.fillRect(x, top, w, s - top);
    // snow cap on the roof edge and on every few floors' ledges / setbacks
    g.fillStyle = SNOW + '0.85)';
    g.fillRect(x - 1, top - 1.5, w + 2, 2.2);
    for (let y = top + 10 + r() * 10; y < s; y += 14 + r() * 18) {
      g.fillStyle = SNOW + (0.25 + r() * 0.35) + ')';
      g.fillRect(x, y, w, 1.1);
    }
    // lit floors / windows
    const warm = r() < 0.5;
    for (let y = top + 3; y < s; y += 4 + (r() * 3 | 0)) {
      for (let wx = x + 2; wx < x + w - 2; wx += 3 + (r() * 2 | 0)) {
        if (r() < 0.45) continue;
        g.fillStyle = warm ? `rgba(255,${170 + r() * 60 | 0},${110 + r() * 60 | 0},${0.32 + r() * 0.5})`
          : `rgba(${140 + r() * 80 | 0},${200 + r() * 55 | 0},255,${0.28 + r() * 0.5})`;
        g.fillRect(wx, y, 1.6, 1.4);
      }
    }
    // vertical neon blade: dark case, glass border tube, kanji-like tube strokes, halo
    if (r() < 0.6) {
      const sx = x + r() * Math.max(1, w - 7), sy = top + 10 + r() * (s - top) * 0.5, h = 18 + r() * 40;
      const c = NEON[(r() * NEON.length) | 0];
      g.globalAlpha = 0.22;
      g.fillStyle = c;
      g.fillRect(sx - 3, sy - 3, 12, h + 6);
      g.globalAlpha = 1;
      g.fillStyle = '#08060b';
      g.fillRect(sx, sy, 6, h);
      g.strokeStyle = c;
      g.lineWidth = 0.9;
      g.strokeRect(sx + 0.5, sy + 0.5, 5, h - 1);
      g.fillStyle = '#fff4f0';
      for (let gy = sy + 2; gy < sy + h - 5; gy += 6) {
        g.fillRect(sx + 1.5, gy + (r() * 2 | 0), 3, 0.8);
        g.fillRect(sx + 2.5 + (r() < 0.5 ? -1 : 1), gy, 0.8, 4);
      }
      g.fillStyle = SNOW + '0.9)';
      g.fillRect(sx - 0.5, sy - 1.2, 7, 1.2);
    }
    // horizontal marquee with chasing bulbs at street level
    if (r() < 0.35) {
      const mx = x + 2, my = s * (0.78 + r() * 0.12), mw = Math.max(6, w - 4);
      g.fillStyle = NEON[(r() * NEON.length) | 0];
      g.globalAlpha = 0.85;
      g.fillRect(mx, my, mw, 3);
      g.globalAlpha = 1;
    }
    x += w + r() * 6;
  }
  // a kinetic light-frame hanging in the canyon
  const kx = s * (0.2 + r() * 0.6), ky = s * 0.55, kr = s * 0.05;
  g.strokeStyle = NEON[(r() * NEON.length) | 0];
  g.lineWidth = 1.2;
  for (let k = 0; k < 4; k++) g.strokeRect(kx - kr * (1 - k * 0.2), ky - kr * (1 - k * 0.2), 2 * kr * (1 - k * 0.2), 2 * kr * (1 - k * 0.2));
}
