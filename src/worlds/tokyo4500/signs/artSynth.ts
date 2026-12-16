import { mulberry32 } from '../../../core/random';
import { FONT_JP, FONT_SCRIPT, lin, type ArtDef, type Kit } from './kit';

/**
 * Synthwave billboards: gradient sky, stars, striped sun, skyline with lit windows, palms / volcano, a vehicle
 * silhouette (ink2, occludes the analytic scrolling perspective grid drawn by the shader below `horizon`).
 */

function sky(k: Kit, hz: number, stops: [number, string][], seed: number) {
  k.panel((g) => g.rect(-4, -4, k.W + 8, hz + 4), (g) => {
    const gr = g.createLinearGradient(0, 0, 0, hz);
    for (const [o, c] of stops) gr.addColorStop(o, c);
    return gr;
  }, 0.75);
  const r = mulberry32(seed);
  for (let i = 0; i < k.W * 0.6; i++) {
    const x = r() * k.W, y = r() * hz * 0.7, s = 0.25 + r() * 0.5;
    k.rect(x, y, s, s, '#ffffff', 0.6 + 0.4 * r());
  }
}
function ground(k: Kit, hz: number, c = '#1a0626') {
  k.panel((g) => g.rect(-4, hz, k.W + 8, k.H - hz + 4), (g) => {
    const gr = g.createLinearGradient(0, hz, 0, k.H);
    gr.addColorStop(0, '#5a1050'); gr.addColorStop(0.15, c); gr.addColorStop(1, '#07020c');
    return gr;
  }, 0.5);
}
function sun(k: Kit, cx: number, cy: number, r: number, hz: number, top: string, bot: string, gap: string) {
  k.panel((g) => { g.arc(cx, cy, r, 0, Math.PI * 2); }, (g) => {
    const gr = g.createLinearGradient(0, cy - r, 0, cy + r);
    gr.addColorStop(0, top); gr.addColorStop(1, bot); return gr;
  }, 1);
  // stripe cuts thickening towards the horizon
  for (let i = 0; i < 7; i++) {
    const y = cy + r * (0.05 + i * 0.14), h = 0.6 + i * 0.75;
    if (y > hz) break;
    k.rect(cx - r - 1, y, 2 * r + 2, h, gap, 0.7);
  }
}
function skyline(k: Kit, x0: number, x1: number, hz: number, hMax: number, seed: number, col = '#12061c', snow = false) {
  const r = mulberry32(seed);
  let x = x0;
  while (x < x1) {
    const w = 6 + r() * 14, h = hMax * (0.25 + 0.75 * r() * r() + 0.1);
    k.rect(x, hz - h, w, h + 1, col, 0.04);
    if (snow) k.rect(x - 0.3, hz - h - 0.9, w + 0.6, 1.3, '#cfe0ff', 0.35, 0.5);
    if (r() < 0.35) k.rect(x + w / 2 - 0.3, hz - h - 5, 0.6, 5, col, 0.04);
    for (let wy = hz - h + 3; wy < hz - 2; wy += 3.2) for (let wx = x + 1.5; wx < x + w - 1.5; wx += 2.6) {
      if (r() < 0.3) k.rect(wx, wy, 1.1, 1.3, r() < 0.7 ? '#ffc870' : '#ff6ad8', 1);
    }
    x += w + r() * 2;
  }
}
function palm(k: Kit, x: number, base: number, h: number, lean: number, col = '#0a0410') {
  k.panel((g) => {
    g.moveTo(x - 1.6, base); g.quadraticCurveTo(x + lean * 0.5, base - h * 0.6, x + lean, base - h);
    g.lineTo(x + lean + 1.2, base - h); g.quadraticCurveTo(x + lean * 0.5 + 2, base - h * 0.6, x + 1.6, base); g.closePath();
  }, col, 0);
  const tx = x + lean, ty = base - h;
  for (let i = 0; i < 7; i++) {
    const a = -Math.PI + (i / 6) * Math.PI + (i % 2 ? 0.15 : -0.1), L = h * (0.42 + 0.1 * (i % 3));
    const ex = tx + Math.cos(a) * L, ey = ty + Math.sin(a) * L * 0.55 + L * 0.35;
    k.panel((g) => {
      g.moveTo(tx, ty);
      g.quadraticCurveTo(tx + Math.cos(a) * L * 0.5, ty + Math.sin(a) * L * 0.6 - 3, ex, ey);
      g.quadraticCurveTo(tx + Math.cos(a) * L * 0.45, ty + Math.sin(a) * L * 0.45 + 2, tx, ty + 1.5);
    }, col, 0);
  }
}

const sunset: ArtDef = {
  id: 'sw-sunset', family: 'synthwave', aspect: 'wide', ratio: 2, palette: 'magenta', anims: ['scroll', 'pulse'], area: 1.5,
  tubes: [{ c: lin('#ff2bd6'), r: 1.3 }, { c: lin('#29e8ff'), r: 1.5 }, { c: lin('#ff3a1c'), r: 1.1 }],
  ink: [{ c: lin('#0a0410'), e: 0 }, { c: lin('#06020a'), e: 0 }], grid: { horizon: 0.4, c: lin('#ff3ad8', 1.6) }, bgI: 1.2,
  paint(k) {
    const hz = 60;
    sky(k, hz, [[0, '#12042a'], [0.55, '#5a0c6a'], [0.85, '#d0306a'], [1, '#ff8a4a']], 11);
    sun(k, 100, 34, 24, hz, '#fff27a', '#ff2a8a', '#7a1462');
    skyline(k, 0, 200, hz, 26, 5);
    ground(k, hz);
    palm(k, 22, hz + 2, 40, 6); palm(k, 176, hz + 2, 34, -5); palm(k, 186, hz + 2, 26, 4);
    // hover car (ink2 silhouette) with neon underglow and tail light tubes
    k.inkShape(2, (g) => {
      g.moveTo(62, 84); g.lineTo(66, 76); g.lineTo(84, 72); g.lineTo(98, 66); g.lineTo(118, 66); g.lineTo(132, 73);
      g.lineTo(142, 75); g.lineTo(141, 84); g.closePath();
    });
    k.tubePath(1, 48, (g) => { g.moveTo(66, 88); g.lineTo(138, 88); });
    k.tubePath(2, 49, (g) => { g.moveTo(138, 77.5); g.lineTo(141.5, 77.5); });
    k.tubePath(0, 50, (g) => { g.moveTo(64, 77); g.lineTo(84, 73); g.lineTo(98, 67); g.lineTo(118, 67); g.lineTo(132, 74); g.lineTo(141, 76); });
    k.tubeText('Neo Shinjuku', 40, 13, 13, 0, 51, { font: FONT_SCRIPT, weight: 100, align: 'center' });
  },
};

const maglev: ArtDef = {
  id: 'sw-maglev', family: 'synthwave', aspect: 'wide', ratio: 3, palette: 'cyan', anims: ['scroll', 'powerup'], area: 1.5, period: 22,
  tubes: [{ c: lin('#29e8ff'), r: 2.0 }, { c: lin('#ff2bd6'), r: 1.2 }, { c: lin('#fff3d0'), r: 1.0 }],
  ink: [{ c: lin('#0a0614'), e: 0 }, { c: lin('#05030a'), e: 0 }], grid: { horizon: 0.3, c: lin('#29c8ff', 1.4) }, bgI: 1.2,
  paint(k) {
    const W = k.W, hz = 70;
    sky(k, hz, [[0, '#06041e'], [0.5, '#2a0c5a'], [0.8, '#a01e7a'], [1, '#ff6a6a']], 23);
    sun(k, 210, 44, 30, hz, '#ffe46a', '#ff3a8a', '#4a0e5a');
    // snow-capped volcano silhouette
    k.panel((g) => { g.moveTo(120, hz); g.lineTo(196, 30); g.lineTo(214, 30); g.lineTo(296, hz); g.closePath(); }, '#1a0830', 0.05);
    k.panel((g) => { g.moveTo(186, 36); g.lineTo(196, 30); g.lineTo(214, 30); g.lineTo(226, 37); g.lineTo(216, 35); g.lineTo(209, 39); g.lineTo(201, 35); g.lineTo(194, 38); g.closePath(); }, '#d8c8ff', 0.6);
    skyline(k, 0, 130, hz, 30, 9);
    ground(k, hz, '#140428');
    // viaduct + maglev (ink1), window strip tube
    k.inkShape(1, (g) => { g.rect(-4, 62, W + 8, 3); for (let x = 10; x < W; x += 28) g.rect(x, 62, 3, hz - 62); });
    k.inkShape(1, (g) => { g.moveTo(30, 61); g.lineTo(150, 61); g.lineTo(162, 57); g.quadraticCurveTo(160, 51, 146, 50); g.lineTo(30, 50); g.closePath(); });
    k.tubePath(2, 48, (g) => { g.moveTo(34, 54.5); g.lineTo(146, 54.5); });
    k.tubeText('北行寝台', 62, 21, 24, 0, 0, { font: FONT_JP, weight: 100, perChar: true });
    k.tubeText('NORTHERN SLEEPER', 62, 39, 7.5, 1, 4, { font: FONT_JP, weight: 300 });
  },
};

const aurora: ArtDef = {
  id: 'sw-aurora', family: 'synthwave', aspect: 'wide', ratio: 2.2, palette: 'green', anims: ['scroll', 'cycle'], area: 1.4,
  tubes: [{ c: lin('#3dff9a'), r: 1.6 }, { c: lin('#b04bff'), r: 1.2 }, { c: lin('#e8f2ff'), r: 1.0 }],
  grid: { horizon: 0.36, c: lin('#3dff9a', 1.2) }, bgI: 1.1,
  paint(k) {
    const W = k.W, hz = 64;
    sky(k, hz, [[0, '#020818'], [0.6, '#08244a'], [1, '#1a5a7a']], 37);
    // aurora curtains: soft vertical streaks along two sine ribbons
    for (const [g, isLit] of [[k.bg, false], [k.lit, true]] as const) {
      g.save();
      for (let x = -2; x < W + 2; x += 0.7) {
        const y = 20 + 7 * Math.sin(x * 0.045) + 3 * Math.sin(x * 0.13 + 1), h = 10 + 9 * Math.abs(Math.sin(x * 0.031 + 0.4)) + 4 * Math.sin(x * 0.4) ** 2;
        const gr = g.createLinearGradient(0, y - h, 0, y + 3);
        const a = 0.18 + 0.12 * Math.sin(x * 0.9) ** 2;
        gr.addColorStop(0, isLit ? 'rgba(255,255,255,0)' : 'rgba(150,90,255,0)');
        gr.addColorStop(0.55, isLit ? `rgba(255,255,255,${a})` : `rgba(80,255,170,${a})`);
        gr.addColorStop(1, isLit ? 'rgba(255,255,255,0)' : 'rgba(40,220,150,0)');
        g.fillStyle = gr; g.fillRect(x, y - h, 0.8, h + 3);
      }
      g.restore();
    }
    k.panel((g) => { g.arc(170, 16, 7, 0.3 * Math.PI, 1.7 * Math.PI); g.arc(173, 14, 6, 1.6 * Math.PI, 0.4 * Math.PI, true); }, '#f0f4ff', 1);
    skyline(k, 0, W, hz, 24, 41, '#0a1424', true);
    ground(k, hz, '#06162a');
    k.tubeText('雪の街', 40, 38, 18, 0, 48, { font: FONT_JP, weight: 100 });
    k.tubeText('Snow City 4500', 40, 52, 9, 1, 49, { font: FONT_SCRIPT, weight: 100 });
  },
};

export const SYNTH_ART: ArtDef[] = [sunset, maglev, aurora];
