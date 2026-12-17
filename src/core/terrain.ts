// CPU mirror of TERRAIN_GLSL / NOISE_GLSL (src/shaders/chunks.ts). Keep the two in lockstep.
// The PCG hash is done in uint32 with Math.imul so it is bit-identical to the GPU version.

function pcg(v: number): number {
  const state = (Math.imul(v >>> 0, 747796405) + 2891336453) >>> 0;
  const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}

export function hash(ix: number, iz: number, seed: number): number {
  return pcg(((ix >>> 0) + pcg(((iz >>> 0) + pcg(seed)) >>> 0)) >>> 0) / 4294967295;
}

export function vnoise(x: number, z: number, seed: number): number {
  const fx0 = Math.floor(x), fz0 = Math.floor(z);
  const fx = x - fx0, fz = z - fz0;
  const ix = fx0 + 1048576, iz = fz0 + 1048576;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz, seed), b = hash(ix + 1, iz, seed), c = hash(ix, iz + 1, seed), d = hash(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm(x: number, z: number, seed: number, octaves: number): number {
  let sum = 0, amp = 0.5, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(x, z, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    x = x * 2.03 + 11.7;
    z = z * 2.03 + 11.7;
  }
  return sum / norm;
}

function grad(ix: number, iz: number, seed: number, fx: number, fz: number) {
  const a = hash(ix, iz, seed) * 6.2831853;
  return Math.cos(a) * fx + Math.sin(a) * fz;
}
/** ImprovedNoise-style gradient noise, quintic fade (mirror of ns_perlin). */
export function perlin(x: number, z: number, seed: number): number {
  const fx0 = Math.floor(x), fz0 = Math.floor(z);
  const fx = x - fx0, fz = z - fz0;
  const ix = fx0 + 1048576, iz = fz0 + 1048576;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = grad(ix, iz, seed, fx, fz), b = grad(ix + 1, iz, seed, fx - 1, fz);
  const c = grad(ix, iz + 1, seed, fx, fz - 1), d = grad(ix + 1, iz + 1, seed, fx - 1, fz - 1);
  const ab = a + (b - a) * ux, cd = c + (d - c) * ux;
  return (ab + (cd - ab) * uz) * 1.4142;
}
/** Domain-warped ridged multifractal (mirror of ns_ridged). */
export function ridged(x: number, z: number): number {
  const wx = perlin(x * 0.55 + 3.1, z * 0.55 + 3.1, 91) * 0.85, wz = perlin(x * 0.55 + 7.7, z * 0.55 + 7.7, 92) * 0.85;
  x += wx; z += wz;
  let sum = 0, amp = 0.55, w = 1;
  for (let i = 0; i < 5; i++) {
    let n = 1 - Math.abs(perlin(x, z, 93 + i));
    n *= n;
    sum += n * amp * w;
    w = Math.min(1, Math.max(0, n * 1.7));
    amp *= 0.5;
    x = x * 2.07 + 5.3; z = z * 2.07 + 5.3;
  }
  return sum;
}

const ss = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Nearest tunnel bore (track coords); mirrored into the uTunnel uniform. end < start = none. */
export const tunnel = { start: 1e9, end: -1e9 };

export function hill(x: number, u: number): number {
  const s = tunnel.start, e = tunnel.end;
  if (e < s) return 0;
  const along = ss(s - 55, s - 4, u) * (1 - ss(e + 4, e + 55, u));
  const span = ss(s + 0.5, s + 2.5, u) * (1 - ss(e - 2.5, e - 0.5, u));
  const lat = Math.max(span, ss(5.5, 15, Math.abs(x)));
  const far = 1 - ss(70, 170, Math.abs(x));
  return 18 * along * lat * far;
}

/** Mountain zones (start, end, amplitude) and the gorge (start, end, depth, active). Mirrors uMtn / uGorge. */
export const zones = {
  mtn: [[1e9, -1e9, 0, 0], [1e9, -1e9, 0, 0], [1e9, -1e9, 0, 0], [1e9, -1e9, 0, 0]] as [number, number, number, number][],
  gorge: { start: 1e9, end: -1e9, depth: 210, active: 0 },
};

function mtnW(u: number): number {
  let w = 0;
  for (const [a, b, amp] of zones.mtn) if (b > a) w = Math.max(w, amp * ss(a - 300, a + 140, u) * (1 - ss(b - 140, b + 300, u)));
  return w;
}

function plateauW(u: number): number {
  let w = 0;
  for (const [a, b, , flag] of zones.mtn) if (b > a && flag > 0.5) w = Math.max(w, ss(a - 300, a + 140, u) * (1 - ss(b - 140, b + 300, u)));
  return w;
}

function mountain(x: number, u: number, w: number): number {
  if (w <= 0) return 0;
  const p = plateauW(u);
  const rn = fbm(x * 0.004 + 31, u * 0.004 + 31, 81, 4);
  const ridge = 1 - Math.abs(fbm(x * 0.011 + 7, u * 0.011 + 7, 82, 3) * 2 - 1);
  let h: number;
  if (x < 0) h = ss(10, 190, -x) * (95 + 120 * rn) + ss(190, 650, -x) * 110 * rn + ridge * 30 * ss(30, 220, -x);
  else h = -ss(11, 170, x) * (120 + 100 * rn) * (1 - p) + p * ss(11, 260, x) * (25 + 70 * rn) + ss(380, 1400, x) * (220 + 200 * rn) * (1 - 0.85 * ss(1900, 2650, x)) + ridge * 30 * ss(60, 300, x);
  return h * w;
}

/** Caldera lake (Lake Mashū). Mirrors uCald / ns_caldera. */
export const caldera = { cu: 1e9, active: 0 };
export const CALDERA = { cx: 790, a: 660, b: 950, lake: -95 };

function calderaH(x: number, u: number): [number, number, number] {
  const qx = (x - CALDERA.cx) / CALDERA.a, qy = (u - caldera.cu) / CALDERA.b;
  const lq = Math.max(Math.hypot(qx, qy), 1e-3);
  const r = lq + (fbm(x * 0.0032 + 41, u * 0.0032 + 41, 87, 3) - 0.5) * 0.12;
  const c = qx / lq;
  const n = fbm(x * 0.006 + 13, u * 0.006 + 13, 88, 3);
  const rim = mix(-14, 115 + 95 * n, ss(-0.6, 0.25, c));
  const t = (r - 1) / 0.32;
  let h = CALDERA.lake;
  if (t > 0 && t < 1) {
    const f = 1 - Math.pow(1 - t, 1.45);
    const gully = (vnoise(x * 0.022, u * 0.022, 89) - 0.5) * 34 * t * (1 - t) * 4;
    h = CALDERA.lake + (rim - CALDERA.lake) * f + gully;
  } else if (t >= 1) h = rim - 70 * (1 - Math.exp(-(t - 1) * 1.2));
  const wgt = caldera.active * (1 - ss(1.5, 1.95, r)) * ss(12, 45, x);
  return [h, wgt, r];
}

function calderaPeaks(x: number, u: number, y: number): number {
  const px = x - (CALDERA.cx + 60), py = (u - (caldera.cu - 60)) / 1.35;
  const di = px * px + py * py;
  if (di < 9000) y = Math.max(y, CALDERA.lake - 8 + 46 * Math.exp(-di / 1700) * (0.85 + 0.3 * vnoise(x * 0.08, u * 0.08, 90)));
  const dk = Math.hypot(x - (CALDERA.cx + 1150), u - (caldera.cu + 520));
  if (dk < 760) {
    const k = 1 - dk / 760;
    const rib = 0.9 + 0.14 * fbm(x * 0.01 + 5, u * 0.01 + 5, 91, 3);
    y = Math.max(y, CALDERA.lake + 330 * (1 - Math.pow(1 - k, 2.2)) * mix(1, 0.92, ss(0.85, 1, k)) * rib);
  }
  return y;
}

/** True where the ground is the frozen caldera lake surface. */
export function onLake(x: number, u: number): boolean {
  if (!caldera.active) return false;
  return terrainHeight(x, u) < CALDERA.lake + 0.05;
}

export function gorgeBlend(x: number, u: number): number {
  const g = zones.gorge;
  if (!g.active) return 0;
  const e = Math.min(u - g.start, g.end - u);
  const narrow = 1 + 0.9 * ss(700, 1700, x);
  const far = ss(120, 700, Math.abs(x));
  const ee = e * narrow + far * ((vnoise(x * 0.0045, 1.3, 84) - 0.5) * 36 + (vnoise(x * 0.014, 2.7, 85) - 0.5) * 4);
  const wall = 95 + 40 * vnoise(x * 0.004, 4.1, 86);
  return ee < -60 ? 0 : ss(-6, wall, ee);
}

function gorgeFloor(x: number, u: number): number {
  const g = zones.gorge;
  const depth = g.depth * (1 - 0.8 * ss(650, 1750, x)) * (1 + 0.15 * ss(0, -900, x));
  const icefall = 220 * ss(1500, 2350, x) * (1 - 0.6 * ss(2350, 2700, x));
  const mid = 0.5 * (g.start + g.end);
  const channel = 4 * (1 - ss(6, 18, Math.abs(u - mid))) * (1 - ss(600, 900, x));
  const rough = (vnoise(x * 0.02, u * 0.03, 83) - 0.5) * 10;
  return -depth + icefall - channel + rough;
}

export function terrainHeight(x: number, u: number): number {
  const ax = Math.abs(x);
  let y = -0.2;
  y = mix(y, -0.62, ss(1.75, 3.1, ax));
  const bank = vnoise(x * 0.3, u * 0.075, 3);
  const r = (ax - 4.7) / 1.35;
  y += Math.exp(-r * r) * (0.5 + 0.65 * bank);
  const off = x > 0 ? 7.3 : -4.1;
  const mid = fbm(x * 0.022 + off, u * 0.022 + off, 11, 3);
  y += ss(6, 40, ax) * ((mid - 0.5) * 6 + 1.1);
  const far = fbm(x * 0.0055 + 19.1, u * 0.0055 + 19.1, 23, 4);
  if (x < 0) y += ss(14, 240, -x) * (10 + 70 * far);
  else y += ss(140, 700, x) * (14 + 110 * far) - ss(24, 160, x) * 3;
  const w = mtnW(u);
  y = y * (1 - 0.6 * w) + mountain(x, u, w);
  let cw = 0, cr = 9, ch = 0;
  if (caldera.active > 0.5) [ch, cw, cr] = calderaH(x, u);
  const ring = ss(480, 1500, ax) * (1 - 0.95 * caldera.active * (1 - ss(2.6, 5.2, cr)));
  if (ring > 0) y += ring * (ridged(x / 1300, u / 1300) * (380 + (720 - 380) * w) - 80);
  if (caldera.active > 0.5) y = calderaPeaks(x, u, y + (ch - y) * cw);
  const g = gorgeBlend(x, u);
  if (g > 0) y = y + (gorgeFloor(x, u) - y) * g;
  return y + hill(x, u);
}
