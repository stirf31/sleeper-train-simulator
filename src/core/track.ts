import * as THREE from 'three';
import type { WorldEvent, WorldEventKind } from '../types/world';
import { smoothstep } from './random';

/**
 * The line's shape. The world is modelled in straight "track space" (x lateral, u along the line), which keeps
 * terrain, placement and lighting simple; the CURVES and GRADES are applied visually by bending every world
 * vertex with an offset table integrated each frame around the train (see BEND_GLSL):
 *   heading θ(s) = ∫ κ(d+s') ds',  lateral(s) = ∫ θ,  pitch φ(s) = grade(d+s) − grade(d),  vertical(s) = ∫ φ
 * where s is the distance ahead of the train (s = −z). Carriages, cameras and track-hugging snow use the same
 * table on the CPU, so the train visibly snakes through the curves while the cabin stays level.
 */

export const BEND_SAMPLES = 64;
export const BEND_S0 = -110; // metres behind the train
export const BEND_S1 = 490; // metres ahead
export const BEND_DS = (BEND_S1 - BEND_S0) / (BEND_SAMPLES - 1);

interface Shape { amp: number; wave: number; grade: number }

/** Curvature amplitude (1/m), wavelength (m) and grade for each kind of country. */
const SHAPES: Record<WorldEventKind, Shape> = {
  forest: { amp: 1 / 2600, wave: 1400, grade: 0.0 },
  open: { amp: 1 / 3200, wave: 1700, grade: 0.0 },
  chalet: { amp: 1 / 3000, wave: 1500, grade: 0.0 },
  station: { amp: 0, wave: 1000, grade: 0.0 },
  crossing: { amp: 0, wave: 1000, grade: 0.0 },
  tunnel: { amp: 1 / 1800, wave: 1600, grade: 0.004 },
  bridge: { amp: 0, wave: 1000, grade: 0.0 },
  foothills: { amp: 1 / 1100, wave: 900, grade: 0.012 },
  pass: { amp: 1 / 380, wave: 760, grade: 0.022 },
  gorge: { amp: 0, wave: 1000, grade: 0.0 },
  // along the caldera rim: long, gentle curves, nearly level
  caldera: { amp: 1 / 1500, wave: 1300, grade: 0.004 },
  // a steady bend through the portal bore: neither mouth can be seen from its dark core
  portal: { amp: 1 / 520, wave: 1e9, grade: 0.0 },
  // Tokyo 4500 runs on viaducts: long, sweeping, level curves
  avenue: { amp: 1 / 2400, wave: 1500, grade: 0.0 },
  canyon: { amp: 1 / 1600, wave: 1100, grade: 0.0 },
  shuto: { amp: 1 / 1300, wave: 1000, grade: 0.0 },
  canal: { amp: 1 / 2800, wave: 1700, grade: 0.0 },
  arcology: { amp: 1 / 1900, wave: 1300, grade: 0.0 },
  bay: { amp: 1 / 3400, wave: 2000, grade: 0.0 },
  // the Desert Sand Sea: an embanked line laid in long, lazy curves across the erg; straight through the halts
  erg: { amp: 1 / 2600, wave: 2200, grade: 0.0 },
  flats: { amp: 1 / 4200, wave: 2600, grade: 0.0 },
  pylons: { amp: 1 / 3600, wave: 2400, grade: 0.0 },
  halt: { amp: 0, wave: 1000, grade: 0.0 },
};

let schedule: WorldEvent[] = [];
export function setSchedule(s: WorldEvent[]) {
  schedule = s;
}

function eventIndex(u: number): number {
  let lo = 0, hi = schedule.length - 1;
  if (!schedule.length || u < schedule[0].start) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (schedule[mid].start <= u) lo = mid; else hi = mid - 1;
  }
  return lo;
}

const BLEND = 160;
/** Shape parameters at u, blended across segment boundaries so curvature never jumps. */
function shapeAt(u: number, out: Shape): Shape {
  const i = eventIndex(u);
  if (i < 0) { out.amp = 0; out.wave = 1000; out.grade = 0; return out; }
  const e = schedule[i];
  const a = SHAPES[e.kind];
  out.amp = a.amp; out.wave = a.wave; out.grade = a.grade;
  // straighten for the bridge approach: the gorge and its approaches are dead straight
  const toEnd = e.end - u, fromStart = u - e.start;
  if (toEnd < BLEND && i + 1 < schedule.length) {
    const b = SHAPES[schedule[i + 1].kind];
    const t = smoothstep(BLEND, 0, toEnd) * 0.5;
    out.amp += (b.amp - out.amp) * t; out.grade += (b.grade - out.grade) * t;
  }
  if (fromStart < BLEND && i > 0) {
    const b = SHAPES[schedule[i - 1].kind];
    const t = smoothstep(BLEND, 0, fromStart) * 0.5;
    out.amp += (b.amp - out.amp) * t; out.grade += (b.grade - out.grade) * t;
  }
  return out;
}

const tmpShape: Shape = { amp: 0, wave: 1, grade: 0 };
/** One kind of country's own curvature at u: two incommensurate sines give non-repeating S-curves. */
function rawCurvature(a: Shape, u: number): number {
  if (a.amp === 0) return 0;
  const w = a.wave;
  if (w >= 1e8) return a.amp; // constant-radius bend (portal)
  return a.amp * (0.75 * Math.sin((u / w) * Math.PI * 2) + 0.35 * Math.sin((u / (w * 0.61)) * Math.PI * 2 + 1.3));
}
/** Transition length (m) over which one kind's curvature hands over to the next (a railway transition curve). */
const TRANSITION = 220;
/**
 * Track curvature at u (1/m). Each kind of country has its own curvature function; across a boundary the CURVATURE
 * itself (not the shape parameters) is blended over TRANSITION metres with a smoothstep — so it never steps (a real
 * line eases in and out of curves through transition spirals; the old parameter blend let the sine's wavelength jump,
 * which jolted the carriage's cant and the camera).
 */
export function curvatureAt(u: number): number {
  if (!schedule.length) return 0;
  const i = Math.max(0, eventIndex(u));
  // partition of unity over neighbouring events: w_j = S(u − start_j) − S(u − end_j), S a smoothstep ramp of width
  // TRANSITION — the weights always sum to 1 and change smoothly, however short an event (an 80 m crossing) is
  const h = TRANSITION / 2;
  const S = (x: number) => smoothstep(-h, h, x);
  let k = 0, wsum = 0;
  for (let j = Math.max(0, i - 2); j <= Math.min(schedule.length - 1, i + 2); j++) {
    const e = schedule[j];
    const w = (j === 0 ? 1 : S(u - e.start)) - (j === schedule.length - 1 ? 0 : S(u - e.end));
    if (w <= 0) continue;
    k += w * rawCurvature(SHAPES[e.kind], u);
    wsum += w;
  }
  return wsum > 0 ? k / wsum : 0;
}

/** Design speed of the line (m/s): the track's cant is laid for it. */
export const DESIGN_SPEED = 19;
/** Track cant (rad) at u: superelevation laid for the design speed, ramping with the curvature (≤ 6°). */
export function cantAt(u: number): number {
  const c = curvatureAt(u) * DESIGN_SPEED * DESIGN_SPEED / 9.81 * 0.75;
  return Math.max(-0.1, Math.min(0.1, c));
}

/** Grade at u: climbs through the mountains, rolls gently elsewhere. */
export function gradeAt(u: number): number {
  const s = shapeAt(u, tmpShape);
  return s.grade * Math.sin(u / 900) + 0.002 * Math.sin(u / 1700);
}

/** x: lateral offset, y: vertical offset, z: heading dθ/ds, w: pitch dv/ds — indexed by s. */
export const bend = Array.from({ length: BEND_SAMPLES }, () => new THREE.Vector4());

/** Integrate the bend table around the train at distance d (2 m steps). */
export function integrateBend(d: number) {
  const step = 2;
  const g0 = gradeAt(d);
  // forward (s >= 0)
  let th = 0, x = 0, phi = 0, y = 0;
  const fwd: number[][] = [[0, 0, 0, 0]];
  for (let s = 0; s < BEND_S1 + step; s += step) {
    const k = curvatureAt(d + s + step / 2);
    const thN = th + k * step;
    x += (th + thN) / 2 * step;
    th = thN;
    const phN = gradeAt(d + s + step) - g0;
    y += (phi + phN) / 2 * step;
    phi = phN;
    fwd.push([x, y, th, phi]);
  }
  th = 0; x = 0; phi = 0; y = 0;
  const back: number[][] = [[0, 0, 0, 0]];
  for (let s = 0; s > BEND_S0 - step; s -= step) {
    const k = curvatureAt(d + s - step / 2);
    const thN = th - k * step;
    x -= (th + thN) / 2 * step;
    th = thN;
    const phN = gradeAt(d + s - step) - g0;
    y -= (phi + phN) / 2 * step;
    phi = phN;
    back.push([x, y, th, phi]);
  }
  for (let i = 0; i < BEND_SAMPLES; i++) {
    const s = BEND_S0 + i * BEND_DS;
    const tbl = s >= 0 ? fwd : back;
    const f = Math.abs(s) / step;
    const i0 = Math.min(tbl.length - 2, Math.floor(f));
    const t = f - i0;
    const a = tbl[i0], b = tbl[i0 + 1];
    bend[i].set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t);
  }
}

/** CPU sampler matching ns_bend(): offset to add to a straight-space point at train-local z. */
export function bendAt(z: number, out: THREE.Vector4): THREE.Vector4 {
  const s = -z;
  const f = (s - BEND_S0) / BEND_DS;
  if (f <= 0) {
    const b = bend[0];
    const ds = s - BEND_S0;
    const th = THREE.MathUtils.clamp(b.z, -0.6, 0.6), ph = THREE.MathUtils.clamp(b.w, -0.08, 0.08);
    return out.set(b.x + th * ds, b.y + ph * ds, b.z, b.w);
  }
  if (f >= BEND_SAMPLES - 1) {
    const b = bend[BEND_SAMPLES - 1];
    const ds = s - BEND_S1;
    const th = THREE.MathUtils.clamp(b.z, -0.6, 0.6), ph = THREE.MathUtils.clamp(b.w, -0.08, 0.08);
    return out.set(b.x + th * ds, b.y + ph * ds, b.z, b.w);
  }
  const i = Math.floor(f), t = f - i;
  return out.copy(bend[i]).lerp(bend[i + 1], t);
}

/** GLSL twin of bendAt (uniform uBend[] is the `bend` array by reference). */
export const BEND_GLSL = /* glsl */ `
uniform vec4 uBend[${BEND_SAMPLES}];
vec4 ns_bendAt(float z) {
  float s = -z;
  float f = (s - (${BEND_S0.toFixed(1)})) / ${BEND_DS.toFixed(6)};
  if (f <= 0.0) {
    vec4 b = uBend[0];
    float ds = s - (${BEND_S0.toFixed(1)});
    return vec4(b.x + clamp(b.z, -0.6, 0.6) * ds, b.y + clamp(b.w, -0.08, 0.08) * ds, b.z, b.w);
  }
  if (f >= ${(BEND_SAMPLES - 1).toFixed(1)}) {
    vec4 b = uBend[${BEND_SAMPLES - 1}];
    float ds = s - ${BEND_S1.toFixed(1)};
    return vec4(b.x + clamp(b.z, -0.6, 0.6) * ds, b.y + clamp(b.w, -0.08, 0.08) * ds, b.z, b.w);
  }
  int i = int(floor(f));
  return mix(uBend[i], uBend[i + 1], f - float(i));
}
vec3 ns_bend(vec3 p) {
  vec4 b = ns_bendAt(p.z);
  return vec3(p.x + b.x, p.y + b.y, p.z);
}
`;
