/**
 * Original advertising mascots for Tokyo, Year 4500, drawn with 2D canvas paths (no images, no existing characters):
 *  - "Hoshimi" (星見): an orbital-idol girl — big layered anime eyes, bangs, long twin tails, a light-band headset
 *    with ear emitters, high-collared flight suit with glowing seams.
 *  - "Taiyō-kun" (太陽くん): a round Dyson-energy robot — a little sun core with petal fins, screen eyes, stubby arms.
 * Poses: 0 neutral smile, 1 blink, 2 wave (raised hand), 3 wink + open smile.
 */
export interface MascotLook { hair: string; hairDark: string; eye: string; suit: string; glow: string; helmet?: boolean }

export const LOOKS: Record<string, MascotLook> = {
  cyan: { hair: '#7fe9ff', hairDark: '#2a8fc4', eye: '#ff4fa8', suit: '#f2f4ff', glow: '#3ff6ff' },
  pink: { hair: '#ff8fc8', hairDark: '#c2407e', eye: '#38c8ff', suit: '#1c1630', glow: '#ff5fd2' },
  violet: { hair: '#c4a2ff', hairDark: '#6b46c9', eye: '#ffc23f', suit: '#f7f2ff', glow: '#b07bff' },
  gold: { hair: '#ffe08a', hairDark: '#c98a2a', eye: '#3fd4ff', suit: '#202436', glow: '#ffb13f', helmet: true },
};

type G = CanvasRenderingContext2D;
const SKIN = '#ffe3d6', SKIN_SH = '#f4b9a6', LINE = '#3a1f2c';

function eye(g: G, x: number, y: number, r: number, look: MascotLook, closed: boolean, flip: number) {
  const w = r * 0.36, h = r * 0.46;
  if (closed) {
    g.strokeStyle = LINE; g.lineWidth = r * 0.05; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x - w * 0.9, y + h * 0.1); g.quadraticCurveTo(x, y + h * 0.45, x + w * 0.9, y + h * 0.1); g.stroke();
    return;
  }
  g.save();
  g.beginPath(); g.ellipse(x, y, w, h, 0, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();
  g.clip();
  const ir = g.createLinearGradient(x, y - h, x, y + h);
  ir.addColorStop(0, '#1a0d24'); ir.addColorStop(0.45, look.eye); ir.addColorStop(1, '#fff3c4');
  g.fillStyle = ir; g.beginPath(); g.ellipse(x, y + h * 0.08, w * 0.86, h * 0.92, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#12061c'; g.beginPath(); g.ellipse(x, y + h * 0.1, w * 0.36, h * 0.42, 0, 0, Math.PI * 2); g.fill();
  // upper lid shadow
  g.fillStyle = 'rgba(40,10,40,0.35)'; g.fillRect(x - w, y - h, w * 2, h * 0.35);
  g.restore();
  // lashes and lid line
  g.strokeStyle = LINE; g.lineWidth = r * 0.055; g.lineCap = 'round';
  g.beginPath(); g.ellipse(x, y, w * 1.02, h * 1.0, 0, Math.PI * 1.08, Math.PI * 1.92); g.stroke();
  g.beginPath(); g.moveTo(x + flip * w * 0.95, y - h * 0.55); g.lineTo(x + flip * w * 1.35, y - h * 0.85); g.stroke();
  // highlights
  g.fillStyle = '#ffffff';
  g.beginPath(); g.ellipse(x - w * 0.3, y - h * 0.35, w * 0.26, h * 0.2, -0.4, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(x + w * 0.35, y + h * 0.38, w * 0.12, 0, Math.PI * 2); g.fill();
}

function hand(g: G, x: number, y: number, r: number, look: MascotLook) {
  g.fillStyle = look.suit; g.strokeStyle = LINE; g.lineWidth = r * 0.03;
  g.beginPath(); g.ellipse(x, y + r * 0.35, r * 0.13, r * 0.32, -0.25, 0, Math.PI * 2); g.fill(); g.stroke();
  g.fillStyle = SKIN;
  g.beginPath(); g.ellipse(x - r * 0.02, y, r * 0.15, r * 0.17, 0, 0, Math.PI * 2); g.fill(); g.stroke();
  for (let i = 0; i < 4; i++) {
    const a = -1.9 + i * 0.32;
    g.beginPath(); g.ellipse(x + Math.cos(a) * r * 0.16, y + Math.sin(a) * r * 0.2, r * 0.045, r * 0.08, a + 1.57, 0, Math.PI * 2); g.fill(); g.stroke();
  }
}

/** Head-and-shoulders portrait centred at (cx, cy) with head radius r. */
export function drawHoshimi(g: G, cx: number, cy: number, r: number, look: MascotLook, pose: number, bust = true) {
  g.save();
  g.lineJoin = 'round';
  // twin tails (behind everything), swaying with the pose
  const sway = pose === 2 ? 0.12 : pose === 3 ? -0.06 : 0;
  for (const s of [-1, 1]) {
    const grd = g.createLinearGradient(cx, cy - r, cx, cy + r * 2.6);
    grd.addColorStop(0, look.hair); grd.addColorStop(1, look.hairDark);
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(cx + s * r * 0.75, cy - r * 0.55);
    g.bezierCurveTo(cx + s * r * (1.9 + sway), cy - r * 0.3, cx + s * r * (1.7 + sway), cy + r * 1.6, cx + s * r * (1.25 + sway * 2), cy + r * 2.6);
    g.bezierCurveTo(cx + s * r * (1.15 + sway), cy + r * 1.7, cx + s * r * 1.05, cy + r * 0.4, cx + s * r * 0.7, cy - r * 0.2);
    g.closePath(); g.fill();
  }
  // shoulders / flight suit with a high collar and glowing seams
  if (bust) {
  g.fillStyle = look.suit; g.strokeStyle = LINE; g.lineWidth = r * 0.035;
  g.beginPath();
  g.moveTo(cx - r * 1.45, cy + r * 2.2); g.quadraticCurveTo(cx - r * 1.3, cy + r * 1.15, cx - r * 0.42, cy + r * 1.0);
  g.lineTo(cx + r * 0.42, cy + r * 1.0); g.quadraticCurveTo(cx + r * 1.3, cy + r * 1.15, cx + r * 1.45, cy + r * 2.2);
  g.closePath(); g.fill(); g.stroke();
  g.strokeStyle = look.glow; g.lineWidth = r * 0.05; g.shadowColor = look.glow; g.shadowBlur = r * 0.25;
  g.beginPath(); g.moveTo(cx - r * 0.9, cy + r * 2.2); g.quadraticCurveTo(cx - r * 0.75, cy + r * 1.45, cx - r * 0.2, cy + r * 1.22);
  g.moveTo(cx + r * 0.9, cy + r * 2.2); g.quadraticCurveTo(cx + r * 0.75, cy + r * 1.45, cx + r * 0.2, cy + r * 1.22); g.stroke();
  g.shadowBlur = 0;
  }
  // neck + collar
  g.fillStyle = SKIN_SH; g.fillRect(cx - r * 0.2, cy + r * 0.7, r * 0.4, r * 0.4);
  g.fillStyle = look.suit; g.strokeStyle = LINE; g.lineWidth = r * 0.03;
  g.beginPath(); g.moveTo(cx - r * 0.42, cy + r * 1.02); g.lineTo(cx - r * 0.3, cy + r * 0.78); g.lineTo(cx, cy + r * 1.05);
  g.lineTo(cx + r * 0.3, cy + r * 0.78); g.lineTo(cx + r * 0.42, cy + r * 1.02); g.closePath(); g.fill(); g.stroke();
  // back hair
  g.fillStyle = look.hairDark;
  g.beginPath(); g.ellipse(cx, cy - r * 0.08, r * 1.08, r * 1.12, 0, Math.PI * 0.9, Math.PI * 2.1); g.fill();
  // face
  g.fillStyle = SKIN; g.strokeStyle = LINE; g.lineWidth = r * 0.03;
  g.beginPath();
  g.moveTo(cx - r * 0.86, cy - r * 0.15);
  g.bezierCurveTo(cx - r * 0.88, cy + r * 0.45, cx - r * 0.35, cy + r * 0.85, cx, cy + r * 0.92);
  g.bezierCurveTo(cx + r * 0.35, cy + r * 0.85, cx + r * 0.88, cy + r * 0.45, cx + r * 0.86, cy - r * 0.15);
  g.bezierCurveTo(cx + r * 0.8, cy - r * 0.95, cx - r * 0.8, cy - r * 0.95, cx - r * 0.86, cy - r * 0.15);
  g.fill(); g.stroke();
  // blush
  g.fillStyle = 'rgba(255,120,150,0.35)';
  for (const s of [-1, 1]) { g.beginPath(); g.ellipse(cx + s * r * 0.5, cy + r * 0.42, r * 0.16, r * 0.08, 0, 0, Math.PI * 2); g.fill(); }
  // eyes
  eye(g, cx - r * 0.38, cy + r * 0.12, r, look, pose === 1, -1);
  eye(g, cx + r * 0.38, cy + r * 0.12, r, look, pose === 1 || pose === 3, 1);
  // mouth
  g.strokeStyle = LINE; g.lineWidth = r * 0.04; g.lineCap = 'round';
  if (pose === 3 || pose === 2) {
    g.fillStyle = '#c23a5a';
    g.beginPath(); g.moveTo(cx - r * 0.13, cy + r * 0.56); g.quadraticCurveTo(cx, cy + r * 0.78, cx + r * 0.13, cy + r * 0.56); g.closePath(); g.fill(); g.stroke();
  } else {
    g.beginPath(); g.moveTo(cx - r * 0.1, cy + r * 0.6); g.quadraticCurveTo(cx, cy + r * 0.68, cx + r * 0.1, cy + r * 0.6); g.stroke();
  }
  // bangs: pointed locks over the forehead
  const bg = g.createLinearGradient(cx, cy - r * 1.1, cx, cy + r * 0.1);
  bg.addColorStop(0, look.hair); bg.addColorStop(1, look.hairDark);
  g.fillStyle = bg;
  g.beginPath();
  g.moveTo(cx - r * 1.0, cy + r * 0.25);
  g.bezierCurveTo(cx - r * 1.05, cy - r * 1.25, cx + r * 1.05, cy - r * 1.25, cx + r * 1.0, cy + r * 0.25);
  const tips = [0.92, 0.62, 0.3, 0.02, -0.28, -0.58, -0.9];
  for (let i = 0; i < tips.length; i++) {
    const tx = cx + tips[i] * r, ty = cy - r * (i % 2 ? 0.02 : 0.14);
    const nx = i + 1 < tips.length ? cx + tips[i + 1] * r : cx - r;
    g.quadraticCurveTo(tx - r * 0.05, ty - r * 0.25, tx - r * 0.02, ty);
    g.quadraticCurveTo((tx + nx) / 2, cy - r * 0.38, nx, cy - r * 0.32);
  }
  g.closePath(); g.fill();
  // headset: light band over the head + ear emitters + antenna
  g.strokeStyle = '#2b2f3f'; g.lineWidth = r * 0.09;
  g.beginPath(); g.ellipse(cx, cy - r * 0.15, r * 0.98, r * 0.98, 0, Math.PI * 1.08, Math.PI * 1.92); g.stroke();
  g.strokeStyle = look.glow; g.lineWidth = r * 0.03; g.shadowColor = look.glow; g.shadowBlur = r * 0.3;
  g.beginPath(); g.ellipse(cx, cy - r * 0.15, r * 0.98, r * 0.98, 0, Math.PI * 1.12, Math.PI * 1.88); g.stroke();
  for (const s of [-1, 1]) {
    g.fillStyle = '#2b2f3f'; g.beginPath(); g.ellipse(cx + s * r * 0.95, cy + r * 0.05, r * 0.16, r * 0.22, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = look.glow; g.beginPath(); g.ellipse(cx + s * r * 0.95, cy + r * 0.05, r * 0.08, r * 0.13, 0, 0, Math.PI * 2); g.fill();
  }
  g.strokeStyle = '#2b2f3f'; g.lineWidth = r * 0.04;
  g.beginPath(); g.moveTo(cx + r * 0.95, cy - r * 0.12); g.lineTo(cx + r * 1.25, cy - r * 0.85); g.stroke();
  g.fillStyle = look.glow; g.beginPath(); g.arc(cx + r * 1.25, cy - r * 0.85, r * 0.07, 0, Math.PI * 2); g.fill();
  g.shadowBlur = 0;
  if (look.helmet) {
    // lunar-resort bubble helmet
    const hg = g.createRadialGradient(cx - r * 0.5, cy - r * 0.6, r * 0.1, cx, cy, r * 1.5);
    hg.addColorStop(0, 'rgba(255,255,255,0.45)'); hg.addColorStop(0.3, 'rgba(180,230,255,0.08)'); hg.addColorStop(1, 'rgba(180,230,255,0.25)');
    g.fillStyle = hg; g.strokeStyle = 'rgba(220,245,255,0.8)'; g.lineWidth = r * 0.04;
    g.beginPath(); g.arc(cx, cy - r * 0.05, r * 1.42, 0, Math.PI * 2); g.fill(); g.stroke();
  }
  if (pose === 2 && bust) hand(g, cx + r * 1.35, cy + r * 0.35, r, look);
  g.restore();
}

/** Full-length figure (for the plaza holograms): head radius r at (cx, cy); the figure extends ~5.6 r down. */
export function drawHoshimiFull(g: G, cx: number, cy: number, r: number, look: MascotLook, pose: number) {
  g.save();
  g.strokeStyle = LINE; g.lineWidth = r * 0.04; g.lineJoin = 'round';
  // legs + boots
  for (const s of [-1, 1]) {
    g.fillStyle = SKIN_SH;
    g.beginPath(); g.moveTo(cx + s * r * 0.15, cy + r * 3.4); g.lineTo(cx + s * r * 0.45, cy + r * 3.4); g.lineTo(cx + s * r * 0.38, cy + r * 4.9); g.lineTo(cx + s * r * 0.2, cy + r * 4.9); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = look.suit;
    g.beginPath(); g.moveTo(cx + s * r * 0.16, cy + r * 4.6); g.lineTo(cx + s * r * 0.42, cy + r * 4.6); g.lineTo(cx + s * r * 0.5, cy + r * 5.5); g.lineTo(cx + s * r * 0.08, cy + r * 5.5); g.closePath(); g.fill(); g.stroke();
  }
  // flared skirt suit with glowing hem
  g.fillStyle = look.suit;
  g.beginPath(); g.moveTo(cx - r * 0.5, cy + r * 1.9); g.lineTo(cx + r * 0.5, cy + r * 1.9); g.lineTo(cx + r * 0.95, cy + r * 3.5); g.lineTo(cx - r * 0.95, cy + r * 3.5); g.closePath(); g.fill(); g.stroke();
  g.strokeStyle = look.glow; g.lineWidth = r * 0.07; g.shadowColor = look.glow; g.shadowBlur = r * 0.4;
  g.beginPath(); g.moveTo(cx - r * 0.93, cy + r * 3.42); g.lineTo(cx + r * 0.93, cy + r * 3.42); g.stroke();
  g.shadowBlur = 0;
  // torso: fitted flight suit from the collar to the waist, glowing seams
  g.strokeStyle = LINE; g.lineWidth = r * 0.04; g.fillStyle = look.suit;
  g.beginPath(); g.moveTo(cx - r * 0.42, cy + r * 1.0); g.lineTo(cx + r * 0.42, cy + r * 1.0);
  g.quadraticCurveTo(cx + r * 0.5, cy + r * 1.5, cx + r * 0.36, cy + r * 1.95); g.lineTo(cx - r * 0.36, cy + r * 1.95);
  g.quadraticCurveTo(cx - r * 0.5, cy + r * 1.5, cx - r * 0.42, cy + r * 1.0); g.closePath(); g.fill(); g.stroke();
  g.strokeStyle = look.glow; g.lineWidth = r * 0.05; g.shadowColor = look.glow; g.shadowBlur = r * 0.35;
  g.beginPath(); g.moveTo(cx, cy + r * 1.05); g.lineTo(cx, cy + r * 1.9); g.moveTo(cx - r * 0.38, cy + r * 1.88); g.lineTo(cx + r * 0.38, cy + r * 1.88); g.stroke();
  g.shadowBlur = 0;
  // arms (left down; right down or waving), sleeves + hands
  const arm = (x0: number, y0: number, x1: number, y1: number) => {
    g.strokeStyle = LINE; g.lineWidth = r * 0.24; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    g.strokeStyle = look.suit; g.lineWidth = r * 0.18;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    g.fillStyle = SKIN; g.strokeStyle = LINE; g.lineWidth = r * 0.03;
    g.beginPath(); g.arc(x1, y1, r * 0.11, 0, Math.PI * 2); g.fill(); g.stroke();
  };
  arm(cx - r * 0.45, cy + r * 1.1, cx - r * 0.72, cy + r * 2.25);
  if (pose === 2) arm(cx + r * 0.45, cy + r * 1.1, cx + r * 1.05, cy + r * 0.35);
  else arm(cx + r * 0.45, cy + r * 1.1, cx + r * 0.72, cy + r * 2.25);
  drawHoshimi(g, cx, cy, r, look, pose === 2 ? 3 : pose, false);
  g.restore();
}

/** Taiyō-kun: a round sun-core robot. */
export function drawTaiyo(g: G, cx: number, cy: number, r: number, pose: number, t = 0) {
  g.save();
  // petal fins (rotate a little per frame)
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2 + t * 0.26;
    g.fillStyle = i % 2 ? '#ffb13f' : '#ff6a2a';
    g.beginPath(); g.moveTo(cx + Math.cos(a - 0.18) * r * 0.95, cy + Math.sin(a - 0.18) * r * 0.95);
    g.lineTo(cx + Math.cos(a) * r * 1.45, cy + Math.sin(a) * r * 1.45);
    g.lineTo(cx + Math.cos(a + 0.18) * r * 0.95, cy + Math.sin(a + 0.18) * r * 0.95); g.closePath(); g.fill();
  }
  const core = g.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
  core.addColorStop(0, '#fff6c8'); core.addColorStop(0.6, '#ffc23f'); core.addColorStop(1, '#ff7a1a');
  g.fillStyle = core; g.strokeStyle = '#5a2a10'; g.lineWidth = r * 0.05;
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill(); g.stroke();
  // visor with screen eyes
  g.fillStyle = '#1a1424'; g.beginPath(); g.ellipse(cx, cy - r * 0.05, r * 0.72, r * 0.36, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#5ff2ff'; g.shadowColor = '#5ff2ff'; g.shadowBlur = r * 0.2;
  for (const s of [-1, 1]) {
    if (pose === 1 || (pose === 3 && s > 0)) g.fillRect(cx + s * r * 0.3 - r * 0.14, cy - r * 0.05, r * 0.28, r * 0.05);
    else { g.beginPath(); g.ellipse(cx + s * r * 0.3, cy - r * 0.05, r * 0.11, r * 0.17, 0, 0, Math.PI * 2); g.fill(); }
  }
  g.shadowBlur = 0;
  g.strokeStyle = '#5a2a10'; g.lineWidth = r * 0.06; g.lineCap = 'round';
  g.beginPath(); g.arc(cx, cy + r * 0.35, r * 0.22, 0.2, Math.PI - 0.2); g.stroke();
  // arms
  g.strokeStyle = '#3b3f52'; g.lineWidth = r * 0.14;
  g.beginPath(); g.moveTo(cx - r * 0.95, cy + r * 0.2); g.lineTo(cx - r * 1.4, cy + r * 0.7); g.stroke();
  g.beginPath(); g.moveTo(cx + r * 0.95, cy + r * 0.2); g.lineTo(cx + r * 1.4, cy + (pose === 2 ? -r * 0.6 : r * 0.7)); g.stroke();
  g.restore();
}
