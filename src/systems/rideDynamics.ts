import { vnoise } from '../core/terrain';
import { cantAt } from '../core/track';

/**
 * Carriage ride dynamics — the body on its secondary suspension, driven by the TRACK (not the clock).
 *
 * Track input along the line (u, metres), evaluated at the two bogie centres (±7.3 m) of each carriage:
 *  - vertical profile (≈ 2.5 mm RMS, wavelengths 9–70 m) → heave and pitch
 *  - cross-level (≈ 0.6 mrad RMS) → roll; laid cant (cantAt, ramps through the transition curves) → roll
 *  - alignment (≈ 3 mm RMS) → sway and yaw
 *  - rail joints every 25 m: a short dip under each wheelset (two axles 2.5 m apart per bogie)
 * plus the train's own dynamics: unbalanced lateral acceleration in curves (v²κ − g·cant) leans the body outward on
 * its springs and shifts it sideways; braking / accelerating pitches it (nose down when braking).
 *
 * Each degree of freedom is a damped spring (natural frequency, damping ratio from typical coaching stock:
 * heave 1.0 Hz ζ 0.22, pitch 1.25 Hz ζ 0.25, roll 0.75 Hz ζ 0.2, sway 0.65 Hz ζ 0.18, yaw 0.9 Hz ζ 0.2) following
 * its input, integrated in fixed 1/240 s substeps along the distance actually travelled — so the motion is the same
 * at any frame rate, a stall never makes it jump, and its rhythm comes from speed ÷ wavelength like a real ride.
 * High-frequency rail roughness (8–25 Hz) is added unfiltered, scaled with speed.
 */
export const BOGIE_HALF = 7.3;
const AXLE_HALF = 1.25;
const H = 1 / 240;
const TAU = Math.PI * 2;

interface Dof { x: number; v: number; w: number; z: number; prevIn: number }
const dof = (hz: number, zeta: number): Dof => ({ x: 0, v: 0, w: TAU * hz, z: zeta, prevIn: Number.NaN });

/** Vertical rail profile (m) at u. */
function profile(u: number) {
  return 0.0016 * (vnoise(u / 31, 0.5, 41) - 0.5) * 2 + 0.0011 * (vnoise(u / 13, 1.5, 42) - 0.5) * 2 + 0.0007 * (vnoise(u / 7.5, 2.5, 43) - 0.5) * 2
    + 0.0022 * (vnoise(u / 67, 3.5, 44) - 0.5) * 2;
}
/** Cross-level (rad) at u. */
function crossLevel(u: number) {
  return 0.0008 * (vnoise(u / 23, 4.5, 45) - 0.5) * 2 + 0.0005 * (vnoise(u / 11, 5.5, 46) - 0.5) * 2;
}
/** Lateral alignment (m) at u. */
function alignment(u: number) {
  return 0.0035 * (vnoise(u / 37, 6.5, 47) - 0.5) * 2 + 0.0015 * (vnoise(u / 15, 7.5, 48) - 0.5) * 2;
}
/** Joint dip (m, ≤ 0) under a wheel at u: 25 m rails, a 0.6 m dip each side of the joint. */
function joint(u: number) {
  const x = ((u % 25) + 25) % 25, e = Math.min(x, 25 - x);
  return -0.0018 * Math.exp(-e * e / 0.09);
}
const wheelset = (u: number) => profile(u) + joint(u);
const bogieZ = (u: number) => 0.5 * (wheelset(u + AXLE_HALF) + wheelset(u - AXLE_HALF));

export interface BodyPose { heave: number; pitch: number; roll: number; sway: number; yaw: number; vib: number }

export class CarriageRide {
  private heave = dof(1.0, 0.22);
  private pitch = dof(1.25, 0.25);
  private roll = dof(0.75, 0.2);
  private sway = dof(0.65, 0.18);
  private yaw = dof(0.9, 0.2);
  private started = false;
  readonly pose: BodyPose = { heave: 0, pitch: 0, roll: 0, sway: 0, yaw: 0, vib: 0 };

  private step(d: Dof, input: number, h: number) {
    const vin = Number.isFinite(d.prevIn) ? (input - d.prevIn) / h : 0;
    d.prevIn = input;
    // body acceleration from spring (relative displacement) and damper (relative velocity); semi-implicit Euler
    const a = -d.w * d.w * (d.x - input) - 2 * d.z * d.w * (d.v - vin);
    d.v += a * h;
    d.x += d.v * h;
  }

  /**
   * Advance by dt. u0 → u1: the carriage centre's track coordinate at the start / end of the frame; v: speed (m/s);
   * accel: longitudinal acceleration (m/s²); curvature: κ at the carriage (1/m).
   */
  update(dt: number, u0: number, u1: number, v: number, accel: number, curvature: (u: number) => number): BodyPose {
    dt = Math.min(Math.max(dt, 0), 0.25);
    if (!this.started) {
      // settle on the track at once (no fall-in at boot or after a teleport)
      this.started = true;
      for (const d of [this.heave, this.pitch, this.roll, this.sway, this.yaw]) { d.x = 0; d.v = 0; d.prevIn = Number.NaN; }
      if (Math.abs(u1 - u0) > 50) u0 = u1;
    }
    if (Math.abs(u1 - u0) > 50) { this.started = false; return this.update(dt, u1, u1, v, accel, curvature); }
    const n = Math.max(1, Math.ceil(dt / H)), h = dt / n;
    for (let i = 1; i <= n; i++) {
      const u = u0 + (u1 - u0) * (i / n);
      const uf = u + BOGIE_HALF, ur = u - BOGIE_HALF;
      const zf = bogieZ(uf), zr = bogieZ(ur);
      const k = curvature(u), cant = cantAt(u);
      const unbal = v * v * k - 9.81 * cant;                       // m/s², + = toward the outside of the curve
      this.step(this.heave, 0.5 * (zf + zr), h);
      this.step(this.pitch, (zf - zr) / (2 * BOGIE_HALF) + 0.0028 * accel, h);
      this.step(this.roll, 0.5 * (crossLevel(uf) + crossLevel(ur)) + 0.011 * unbal, h);
      this.step(this.sway, 0.5 * (alignment(uf) + alignment(ur)) - 0.012 * unbal, h);
      this.step(this.yaw, (alignment(uf) - alignment(ur)) / (2 * BOGIE_HALF), h);
    }
    const c = cantAt(u1);
    const kv = Math.min(1.6, Math.max(0, v) / 19);
    // rail roughness felt through the floor (unfiltered, 8–25 Hz at line speed), and nothing when stopped
    const vib = kv * (0.00035 * (vnoise(u1 * 2.3, 9.5, 49) - 0.5) + 0.00025 * (vnoise(u1 * 5.1, 10.5, 50) - 0.5));
    const p = this.pose;
    p.heave = this.heave.x; p.pitch = this.pitch.x; p.sway = this.sway.x; p.yaw = this.yaw.x; p.vib = vib;
    p.roll = -c + this.roll.x;          // lean into the curve with the laid cant; the springs let it roll back out
    return p;
  }

  reset() { this.started = false; }
}
