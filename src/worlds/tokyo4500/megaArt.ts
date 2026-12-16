import * as THREE from 'three';
import { mulberry32 } from '../../core/random';
import { CJK_FONTS, hasCjk } from '../tokyo/glyphs';
import { LOOKS, drawHoshimi, drawHoshimiFull, drawTaiyo, type MascotLook } from './megaMascot';

/**
 * Advertising art for Tokyo, Year 4500, painted once on canvases:
 *  - screen atlas: 7 campaigns × 4 animation frames, 16:9 tiles (4 per row) — orbital hotel, quantum ramen,
 *    Dyson power, lunar resort, memory travel, interstellar railway, neo-sake;
 *  - hologram sheet: 2 full-length mascot figures × 4 poses on transparent tiles (2:1 tall).
 */
export const CAMPAIGNS = 13;
export const FRAMES = 4;
const COLS = 4;

type G = CanvasRenderingContext2D;
let JP = true;
const font = (px: number, w = 900) => `${w} ${px}px ${JP ? CJK_FONTS : 'Arial Black, sans-serif'}`;

function stars(g: G, w: number, h: number, seed: number, n: number) {
  const r = mulberry32(seed);
  for (let i = 0; i < n; i++) { g.fillStyle = `rgba(255,255,255,${0.3 + r() * 0.7})`; g.fillRect(r() * w, r() * h * 0.8, 1 + r() * 1.5, 1 + r() * 1.5); }
}
function glowText(g: G, text: string, x: number, y: number, px: number, col: string, glow: string, align: CanvasTextAlign = 'left', w = 900) {
  g.font = font(px, w); g.textAlign = align; g.textBaseline = 'alphabetic';
  g.shadowColor = glow; g.shadowBlur = px * 0.35; g.fillStyle = col; g.fillText(text, x, y);
  g.shadowBlur = 0;
}
function vText(g: G, text: string, x: number, y: number, px: number, col: string, glow: string) {
  [...text].forEach((ch, i) => glowText(g, ch, x, y + i * px * 1.05, px, col, glow, 'center'));
}
function bg(g: G, w: number, h: number, a: string, b: string) {
  const gr = g.createLinearGradient(0, 0, w * 0.3, h); gr.addColorStop(0, a); gr.addColorStop(1, b);
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
}

/** Each painter draws one 512×288 frame (scaled by the context transform). */
const PAINT: ((g: G, f: number) => void)[] = [
  // 0 軌道ホテル — orbital hotel
  (g, f) => {
    bg(g, 512, 288, '#020a2a', '#0b2a6a'); stars(g, 512, 288, 11, 90);
    const e = g.createRadialGradient(170, 560, 200, 170, 560, 360);
    e.addColorStop(0, '#2a7fff'); e.addColorStop(0.82, '#0d3a8a'); e.addColorStop(0.9, '#7fe4ff'); e.addColorStop(1, 'rgba(127,228,255,0)');
    g.fillStyle = e; g.beginPath(); g.arc(170, 560, 360, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#cfe8ff'; g.lineWidth = 3;
    g.beginPath(); g.ellipse(120, 90, 70, 18, -0.2, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#e8f2ff'; g.fillRect(112, 60, 16, 60);
    drawHoshimi(g, 395, 118, 58, LOOKS.cyan, f === 3 ? 3 : f);
    glowText(g, '軌道ホテル', 24, 196, 46, '#ffffff', '#3ff6ff');
    glowText(g, 'ORBITAL HOTEL  ·  低軌道 400km', 26, 222, 15, '#9fe8ff', '#3ff6ff', 'left', 700);
    glowText(g, f === 3 ? '今すぐ予約 ›' : '¥98,000 / 泊', 26, 262, 26, f === 3 ? '#ffe14f' : '#ffffff', '#ff5fd2');
  },
  // 1 量子ラーメン — quantum ramen
  (g, f) => {
    bg(g, 512, 288, '#4a0a0a', '#c2300f');
    g.fillStyle = 'rgba(255,220,120,0.12)'; for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(256, 288); g.arc(256, 288, 600, Math.PI + i * 0.35 + f * 0.04, Math.PI + i * 0.35 + 0.17 + f * 0.04); g.fill(); }
    g.fillStyle = '#1a1010'; g.beginPath(); g.ellipse(150, 205, 110, 34, 0, 0, Math.PI); g.fill();
    g.fillStyle = '#f2e6d0'; g.beginPath(); g.ellipse(150, 205, 110, 26, 0, Math.PI, Math.PI * 2); g.fill();
    g.strokeStyle = '#5ff2ff'; g.lineWidth = 4; g.shadowColor = '#5ff2ff'; g.shadowBlur = 12;
    for (let i = 0; i < 7; i++) { g.beginPath(); g.moveTo(60 + i * 26, 205); g.bezierCurveTo(70 + i * 26, 150 - f * 6, 90 + i * 22, 120, 120 + i * 18, 100 - (i % 3) * 8); g.stroke(); }
    g.shadowBlur = 0;
    g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 5;
    for (let i = 0; i < 3; i++) { const o = (f * 9 + i * 20) % 40; g.beginPath(); g.moveTo(110 + i * 40, 90 - o); g.bezierCurveTo(95 + i * 40, 70 - o, 125 + i * 40, 50 - o, 110 + i * 40, 30 - o); g.stroke(); }
    drawHoshimi(g, 400, 120, 56, LOOKS.pink, f);
    glowText(g, '量子ラーメン', 256, 262, 40, '#fff2c8', '#ff3a1a', 'center');
    glowText(g, f % 2 ? 'うまい!' : '全宇宙で一杯', 470, 40, 22, '#ffe14f', '#ff3a1a', 'right');
  },
  // 2 ダイソン電力 — Dyson power
  (g, f) => {
    bg(g, 512, 288, '#05030c', '#1a0820'); stars(g, 512, 288, 23, 70);
    const s = g.createRadialGradient(140, 140, 5, 140, 140, 70); s.addColorStop(0, '#fffbe0'); s.addColorStop(0.4, '#ffc23f'); s.addColorStop(1, 'rgba(255,90,20,0)');
    g.fillStyle = s; g.beginPath(); g.arc(140, 140, 70, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#9ad8ff';
    for (let ring = 0; ring < 3; ring++) for (let i = 0; i < 40; i++) {
      const a = i / 40 * Math.PI * 2 + f * 0.05 * (ring + 1);
      g.fillRect(140 + Math.cos(a) * (80 + ring * 14), 140 + Math.sin(a) * (80 + ring * 14) * (0.35 + ring * 0.15), 3, 3);
    }
    drawTaiyo(g, 400, 120, 50, f, f);
    glowText(g, 'ダイソン電力', 300, 230, 38, '#ffe8a8', '#ff8a1a', 'center');
    glowText(g, '恒星まるごと、あなたの家へ。', 300, 262, 18, '#ffffff', '#ff8a1a', 'center', 700);
  },
  // 3 月面リゾート — lunar resort
  (g, f) => {
    bg(g, 512, 288, '#000004', '#10102a'); stars(g, 512, 288, 31, 80);
    const e = g.createRadialGradient(90, 70, 4, 90, 70, 38); e.addColorStop(0, '#9fe0ff'); e.addColorStop(0.7, '#2a6aff'); e.addColorStop(1, '#0a1a4a');
    g.fillStyle = e; g.beginPath(); g.arc(90, 70, 36, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#8a8a92'; g.beginPath(); g.ellipse(256, 330, 420, 130, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(200,240,255,0.8)'; g.lineWidth = 2;
    g.beginPath(); g.arc(150, 230, 60, Math.PI, Math.PI * 2); g.stroke();
    g.fillStyle = f % 2 ? '#ffd27a' : '#ffbf5a'; for (let i = 0; i < 6; i++) g.fillRect(108 + i * 14, 218, 6, 8);
    drawHoshimi(g, 390, 122, 52, LOOKS.gold, f);
    glowText(g, '月面リゾート', 24, 48, 34, '#ffffff', '#ffb13f');
    glowText(g, 'LUNAR RESORT · 重力1/6の休日', 26, 72, 14, '#ffe3a8', '#ffb13f', 'left', 700);
  },
  // 4 記憶旅行 — memory travel (neural)
  (g, f) => {
    bg(g, 512, 288, '#14002a', '#4a0a6a');
    const r = mulberry32(41 + f);
    for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(${200 + r() * 55},${120 + r() * 80},255,${0.2 + r() * 0.6})`; const a = r() * 6.28, d = 40 + r() * 140; g.beginPath(); g.arc(330 + Math.cos(a) * d, 130 + Math.sin(a) * d * 0.7, 1 + r() * 3, 0, Math.PI * 2); g.fill(); }
    drawHoshimi(g, 330, 120, 60, LOOKS.violet, f === 2 ? 1 : f === 0 ? 1 : f);
    vText(g, '夢をもう一度', 60, 52, 30, '#ffffff', '#b07bff');
    glowText(g, '記憶旅行', 140, 262, 30, '#e8d8ff', '#b07bff', 'center');
  },
  // 5 星間鉄道 — interstellar railway
  (g, f) => {
    bg(g, 512, 288, '#000010', '#06204a'); stars(g, 512, 288, 53 + f, 110);
    g.strokeStyle = 'rgba(160,220,255,0.6)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(-10, 250); g.bezierCurveTo(150, 200, 300, 120, 520, 60); g.stroke();
    const tx = 60 + f * 22;
    g.fillStyle = '#e8ecff'; for (let i = 0; i < 4; i++) { const x = tx + i * 46, y = 228 - (x + 10) * 0.33; g.save(); g.translate(x, y); g.rotate(-0.33); g.fillRect(0, -10, 42, 16); g.fillStyle = '#ffd27a'; for (let k = 0; k < 4; k++) g.fillRect(4 + k * 10, -7, 6, 5); g.fillStyle = '#e8ecff'; g.restore(); }
    drawHoshimi(g, 410, 120, 50, LOOKS.cyan, f === 1 ? 2 : f);
    glowText(g, '星間鉄道', 24, 52, 40, '#ffffff', '#3fb8ff');
    glowText(g, 'アンドロメダ行き  ·  発車まで' + (3 - f) + '分', 26, 78, 15, '#bfe6ff', '#3fb8ff', 'left', 700);
  },
  // 6 ネオ酒 — neo sake
  (g, f) => {
    bg(g, 512, 288, '#00140e', '#003a2a');
    g.fillStyle = '#0d0d0d'; g.beginPath(); g.moveTo(110, 40); g.lineTo(140, 40); g.lineTo(140, 90); g.quadraticCurveTo(180, 110, 180, 160); g.lineTo(180, 260); g.lineTo(70, 260); g.lineTo(70, 160); g.quadraticCurveTo(70, 110, 110, 90); g.closePath(); g.fill();
    const l = g.createLinearGradient(0, 150, 0, 260); l.addColorStop(0, '#5fffd2'); l.addColorStop(1, '#0a8a6a');
    g.fillStyle = l; g.shadowColor = '#5fffd2'; g.shadowBlur = 18; g.fillRect(78, 160 + f * 4, 94, 96 - f * 4); g.shadowBlur = 0;
    vText(g, '銀河の一杯', 220, 60, 34, '#ffffff', '#3fffd2');
    drawTaiyo(g, 400, 130, 46, f === 3 ? 3 : f, f);
    glowText(g, 'NEO-SAKE  宇宙醸造', 400, 262, 18, '#d8fff2', '#3fffd2', 'center', 700);
  },
  // 7 雪見温泉 — snow-view onsen (no character)
  (g, f) => {
    bg(g, 512, 288, '#0a1424', '#1c2e4a');
    const r = mulberry32(71);
    g.fillStyle = '#2a3346'; g.beginPath(); g.ellipse(170, 250, 210, 60, 0, Math.PI, 0); g.fill();
    const w = g.createRadialGradient(170, 235, 10, 170, 235, 150); w.addColorStop(0, '#7fd8ff'); w.addColorStop(1, '#1d4a6a');
    g.fillStyle = w; g.beginPath(); g.ellipse(170, 240, 150, 30, 0, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 5; i++) { g.strokeStyle = `rgba(255,255,255,${0.12 + 0.05 * ((i + f) % 3)})`; g.lineWidth = 10; const x = 90 + i * 40, o = ((f * 6 + i * 13) % 30); g.beginPath(); g.moveTo(x, 225 - o); g.bezierCurveTo(x - 15, 190 - o, x + 15, 160 - o, x, 125 - o); g.stroke(); }
    for (let i = 0; i < 6; i++) { const x = 300 + i * 34; g.fillStyle = '#ffb347'; g.shadowColor = '#ff9a2a'; g.shadowBlur = 14; g.fillRect(x, 70, 14, 22); g.shadowBlur = 0; g.fillStyle = '#5a3a20'; g.fillRect(x + 6, 58, 2, 12); }
    for (let i = 0; i < 70; i++) { g.fillStyle = 'rgba(255,255,255,0.8)'; g.beginPath(); g.arc((r() * 512 + f * 3) % 512, (r() * 288 + f * 9) % 288, 1 + r() * 1.5, 0, Math.PI * 2); g.fill(); }
    vText(g, '雪見温泉', 470, 120, 34, '#fff6e0', '#ffb347');
    glowText(g, '源泉かけ流し · 24時間', 300, 270, 18, '#ffe1b0', '#ff9a2a', 'left', 700);
  },
  // 8 北の寝台 — the Northern Sleeper line (self-ad)
  (g, f) => {
    bg(g, 512, 288, '#04060f', '#0e1430'); stars(g, 512, 288, 81, 80);
    for (let b = 0; b < 3; b++) { const a = g.createLinearGradient(0, 30, 0, 160); a.addColorStop(0, 'rgba(120,255,170,0)'); a.addColorStop(0.5, `rgba(${90 + b * 40},255,${160 + b * 30},${0.28 - b * 0.06})`); a.addColorStop(1, 'rgba(160,80,255,0)'); g.fillStyle = a; g.beginPath(); g.moveTo(0, 60 + b * 18); for (let x = 0; x <= 512; x += 16) g.lineTo(x, 60 + b * 18 + Math.sin(x * 0.02 + f * 0.6 + b) * 18); g.lineTo(512, 170); g.lineTo(0, 170); g.closePath(); g.fill(); }
    g.fillStyle = '#0a0d18'; g.fillRect(0, 210, 512, 10); for (let x = 20; x < 512; x += 46) g.fillRect(x, 220, 8, 68);
    const tx = 40 + f * 18; for (let i = 0; i < 4; i++) { g.fillStyle = '#12352e'; g.fillRect(tx + i * 74, 186, 70, 24); g.fillStyle = '#d9c9a2'; g.fillRect(tx + i * 74, 190, 70, 7); g.fillStyle = '#ffb066'; for (let k = 0; k < 4; k++) g.fillRect(tx + i * 74 + 6 + k * 16, 191, 9, 5); }
    glowText(g, '北の寝台特急', 256, 52, 34, '#ffffff', '#7affc0', 'center');
    glowText(g, 'NORTHERN SLEEPER · 北海道 ⇄ 東京4500', 256, 268, 16, '#d8ffe8', '#7affc0', 'center', 700);
  },
  // 9 量子銀行 — quantum bank
  (g, f) => {
    bg(g, 512, 288, '#050505', '#1a140a');
    g.save(); g.translate(130, 144); g.strokeStyle = '#ffcf6a'; g.lineWidth = 3; g.shadowColor = '#ffb13f'; g.shadowBlur = 10;
    const a = f * 0.35, s1 = 62, s2 = 34;
    const P = (s: number, k: number) => [Math.cos(a + k * Math.PI / 2) * s, Math.sin(a + k * Math.PI / 2) * s * 0.85];
    for (const s of [s1, s2]) { g.beginPath(); for (let k = 0; k <= 4; k++) { const [x, y] = P(s, k); k ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
    for (let k = 0; k < 4; k++) { const [x1, y1] = P(s1, k), [x2, y2] = P(s2, k); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
    g.restore(); g.shadowBlur = 0;
    glowText(g, '量子銀行', 360, 140, 50, '#ffe3a0', '#ffb13f', 'center');
    glowText(g, '利回り 0.0042% / 千年', 360, 182, 18, '#fff3d0', '#ffb13f', 'center', 700);
    g.fillStyle = '#ffcf6a'; g.fillRect(250, 210, 220, 2);
    glowText(g, 'QUANTUM BANK', 360, 240, 20, '#ffcf6a', '#ffb13f', 'center', 700);
  },
  // 10 宇宙エレベーター — orbital elevator
  (g, f) => {
    bg(g, 512, 288, '#02101e', '#2a6a9a');
    g.fillStyle = 'rgba(255,255,255,0.7)'; for (let i = 0; i < 5; i++) { g.beginPath(); g.ellipse(80 + i * 100, 200 + (i % 2) * 18, 90, 22, 0, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = '#e6f6ff'; g.lineWidth = 4; g.beginPath(); g.moveTo(330, 288); g.lineTo(330, 0); g.stroke();
    g.strokeStyle = '#bfe8ff'; g.lineWidth = 2; g.beginPath(); g.ellipse(330, 30, 150, 16, 0, 0, Math.PI * 2); g.stroke();
    const cy = 250 - f * 45; g.fillStyle = '#ffffff'; g.shadowColor = '#5ff2ff'; g.shadowBlur = 16; g.fillRect(320, cy, 20, 26); g.shadowBlur = 0;
    glowText(g, '宇宙エレベーター', 24, 60, 34, '#ffffff', '#5ff2ff');
    glowText(g, '静止軌道まで 6時間 · 毎時発', 26, 88, 16, '#d8f6ff', '#5ff2ff', 'left', 700);
  },
  // 11 天気予報 — Kardashev weather
  (g, f) => {
    bg(g, 512, 288, '#06122e', '#123a7a');
    glowText(g, '−' + (12 + (f % 2)) + '°', 40, 150, 110, '#ffffff', '#5fb8ff');
    g.strokeStyle = '#e8f4ff'; g.lineWidth = 5; g.save(); g.translate(400, 100);
    for (let i = 0; i < 6; i++) { g.rotate(Math.PI / 3); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -48); g.moveTo(0, -30); g.lineTo(10, -40); g.moveTo(0, -30); g.lineTo(-10, -40); g.stroke(); }
    g.restore();
    g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(0, 230, 512, 40);
    const tick = '明日 雪 −14° · 恒星出力 安定 · 軌道交通 平常運転 · 降雪 強 · ';
    g.font = font(20, 700); g.fillStyle = '#e8f4ff'; g.textAlign = 'left';
    g.fillText(tick + tick, 10 - f * 60, 258);
    glowText(g, '天気予報', 400, 200, 26, '#ffffff', '#5fb8ff', 'center');
  },
  // 12 寿司 — sushi bar
  (g, f) => {
    bg(g, 512, 288, '#200404', '#5a0c0c');
    g.fillStyle = '#f6efe2'; g.beginPath(); g.ellipse(170, 190, 120, 40, 0, 0, Math.PI * 2); g.fill();
    const sal = g.createLinearGradient(60, 120, 280, 170); sal.addColorStop(0, '#ff7a4a'); sal.addColorStop(1, '#ff9a6a');
    g.fillStyle = sal; g.beginPath(); g.ellipse(170, 160, 130, 42, -0.05, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 5; for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(80 + i * 42, 140); g.quadraticCurveTo(95 + i * 42, 160, 82 + i * 42, 190); g.stroke(); }
    g.fillStyle = 'rgba(255,255,255,0.6)'; g.beginPath(); g.ellipse(130 + f * 18, 140, 24, 6, -0.2, 0, Math.PI * 2); g.fill();
    vText(g, '寿司', 450, 60, 60, '#ffffff', '#ff3a2a');
    glowText(g, '一貫 ¥' + [880, 880, 980, 880][f] + '  銀河産', 24, 268, 22, '#ffe6d0', '#ff3a2a', 'left', 700);
  },
];

export interface MegaArt { screen: THREE.CanvasTexture; holo: THREE.CanvasTexture; tileW: number; tileH: number; size: number }

export function buildMegaArt(size: number): MegaArt {
  const c = document.createElement('canvas');
  c.width = size; c.height = size * 2;   // 13 campaigns × 4 frames of 16:9 tiles need 13 rows
  const g = c.getContext('2d')!;
  JP = hasCjk(g);
  g.fillStyle = '#000'; g.fillRect(0, 0, size, size * 2);
  const k = size / 2048, tw = 512 * k, th = 288 * k;
  for (let cIdx = 0; cIdx < CAMPAIGNS; cIdx++) for (let f = 0; f < FRAMES; f++) {
    const i = cIdx * FRAMES + f, x = (i % COLS) * tw, y = Math.floor(i / COLS) * th;
    g.save(); g.translate(x, y); g.scale(k, k);
    g.beginPath(); g.rect(0, 0, 512, 288); g.clip();
    PAINT[cIdx](g, f);
    g.restore();
  }
  const screen = new THREE.CanvasTexture(c);
  screen.colorSpace = THREE.SRGBColorSpace;
  screen.anisotropy = 4;
  screen.generateMipmaps = true;
  screen.minFilter = THREE.LinearMipmapLinearFilter;

  // hologram sheet: 4 columns × 2 rows of 1:2 tiles (row 0 Hoshimi cyan, row 1 Hoshimi pink)
  const hc = document.createElement('canvas');
  hc.width = size / 2; hc.height = size / 2;
  const hg = hc.getContext('2d')!;
  const hw = hc.width / 4, hh = hc.height / 2;
  const looks: MascotLook[] = [LOOKS.cyan, LOOKS.pink];
  for (let row = 0; row < 2; row++) for (let p = 0; p < 4; p++) {
    hg.save(); hg.translate(p * hw, row * hh);
    drawHoshimiFull(hg, hw / 2, hh * 0.21, hh * 0.135, looks[row], p);
    hg.restore();
  }
  const holo = new THREE.CanvasTexture(hc);
  holo.colorSpace = THREE.SRGBColorSpace;
  holo.generateMipmaps = true;
  holo.minFilter = THREE.LinearMipmapLinearFilter;
  return { screen, holo, tileW: tw / size, tileH: th / (size * 2), size };
}

/** Dominant colour of each campaign (for the light it throws on snow / streets). */
export const CAMPAIGN_GLOW: [number, number, number][] = [
  [0.25, 0.6, 1.0], [1.0, 0.35, 0.15], [1.0, 0.65, 0.2], [0.55, 0.6, 0.9], [0.7, 0.35, 1.0], [0.3, 0.6, 1.0], [0.25, 1.0, 0.75],
  [1.0, 0.72, 0.4], [0.45, 1.0, 0.7], [1.0, 0.75, 0.3], [0.45, 0.85, 1.0], [0.45, 0.7, 1.0], [1.0, 0.3, 0.25],
];
