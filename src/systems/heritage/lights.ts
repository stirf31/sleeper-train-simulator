import * as THREE from 'three';
import type { CabinLighting } from '../../types/world';
import type { HMats } from './materials';
import { FIXTURES, type FixtureGroup } from './fixtures';

/**
 * Three-mode interior lighting (Candlelight / Dim / Bright, plus 'off' = window light only).
 * The fixtures are evaluated in the interior material patch through three.js' own RE_Direct (full PBR: GGX
 * specular, clearcoat on the varnish, sheen on fabric), so no extra scene lights are created and the light count
 * / programs of the exterior world stay untouched. Each mode sets per-group levels, a colour temperature, an
 * ambient fill and the candle; everything eases to the new target with a ~0.6 s critically damped glide.
 */
export const MAX_FIX = FIXTURES.length;
type Levels = Record<FixtureGroup, number> & { candle: number; fill: number; kelvin: number; refl: number };

/** Luminous intensity (cd) of each fixture at level 1. */
const CD: Record<FixtureGroup, number> = { pendant: 1.3, pleat: 1.6, linen: 1.3, reading: 1.4 };
const MODES: Record<CabinLighting, Levels> = {
  candle: { pendant: 0.035, pleat: 0.1, linen: 0.08, reading: 0, candle: 1, fill: 0.4, kelvin: 2000, refl: 1.0 },
  dim: { pendant: 0.3, pleat: 0.75, linen: 0.65, reading: 0.2, candle: 1, fill: 0.6, kelvin: 2650, refl: 0.8 },
  bright: { pendant: 1.15, pleat: 1, linen: 1, reading: 1, candle: 1, fill: 2.8, kelvin: 3150, refl: 0.6 },
  off: { pendant: 0, pleat: 0, linen: 0, reading: 0, candle: 0, fill: 0, kelvin: 2600, refl: 1.0 },
};
const KEYS = ['pendant', 'pleat', 'linen', 'reading', 'candle', 'fill', 'kelvin', 'refl'] as const;

/** Approximate black-body colour (Tanner Helland fit), linear-ish RGB normalised to max 1. */
export function kelvinRGB(k: number, out = new THREE.Color()) {
  const t = k / 100;
  const r = t <= 66 ? 255 : 329.7 * Math.pow(t - 60, -0.1332);
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * Math.pow(t - 60, -0.0755);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  out.setRGB(Math.min(255, r) / 255, Math.max(0, Math.min(255, g)) / 255, Math.max(0, Math.min(255, b)) / 255, THREE.SRGBColorSpace);
  return out;
}

export class HeritageLights {
  readonly uFixW = { value: FIXTURES.map(() => new THREE.Vector3()) };
  readonly uFixC = { value: FIXTURES.map(() => new THREE.Vector3()) };
  readonly uFixD = { value: FIXTURES.map(() => new THREE.Vector4()) };
  readonly uFixN = { value: MAX_FIX };
  readonly uFill = { value: new THREE.Color() };
  readonly uReflGain = { value: 1 };
  /** current (eased) state */
  readonly cur: Levels = { ...MODES.dim };
  private target: Levels = MODES.dim;
  private col = new THREE.Color();
  private v = new THREE.Vector3();
  private emissive: [THREE.MeshStandardMaterial, FixtureGroup, number][];

  constructor(H: HMats, lowTier: boolean) {
    // the shades carry the glow themselves (brighter emissive), the room light comes from their open ends
    this.emissive = [[H.pendantGlass, 'pendant', 6], [H.pleatShade, 'pleat', 2.8], [H.linenShade, 'linen', 3.2], [H.lens, 'reading', 9]];
    if (lowTier) this.uFixN.value = MAX_FIX - 2; // phones: reading lights glow (emissive) but do not light the room
  }

  set(mode: CabinLighting, instant = false) {
    this.target = MODES[mode];
    if (instant) Object.assign(this.cur, this.target);
  }

  /** Ease towards the target; returns the candle level (0..1) for the existing candle logic. */
  update(dt: number, cabinMatrix: THREE.Matrix4, flicker: number) {
    const a = 1 - Math.exp(-Math.max(0, dt) / 0.16); // ≈95 % in 0.5 s, settled by ~0.6 s
    for (const k of KEYS) this.cur[k] += (this.target[k] - this.cur[k]) * a;
    const c = this.cur;
    kelvinRGB(c.kelvin, this.col);
    // candle mode: the few lamps that stay on breathe very slightly with the flame (multi-sine, never a strobe)
    const breathe = 1 + (flicker - 1) * 0.25 * Math.max(0, 1 - c.fill);
    FIXTURES.forEach((f, i) => {
      this.uFixW.value[i].set(...f.p).applyMatrix4(cabinMatrix);
      this.v.set(...f.dir).transformDirection(cabinMatrix);
      this.uFixD.value[i].set(this.v.x, this.v.y, this.v.z, f.cone);
      const I = CD[f.group] * c[f.group] * breathe;
      this.uFixC.value[i].set(this.col.r * I, this.col.g * I, this.col.b * I);
    });
    // soft warm fill: stands in for light bounced off the cream vault and the walnut
    this.uFill.value.copy(this.col).multiplyScalar(0.022 * c.fill);   // a touch more bounce now the walls are matte
    this.uReflGain.value = c.refl;
    for (const [m, g, k] of this.emissive) {
      m.emissive.copy(this.col);
      m.emissiveIntensity = k * c[g] * breathe + (g === 'pendant' ? 0.08 * c.fill : 0);
    }
    return c.candle;
  }

  /** GLSL injected after three's lights_fragment_begin (needs material / geometry* from that chunk). */
  static readonly GLSL_UNIFORMS = /* glsl */ `
    uniform vec3 uFixW[${MAX_FIX}];
    uniform vec3 uFixC[${MAX_FIX}];
    uniform vec4 uFixD[${MAX_FIX}];
    uniform int uFixN;
    uniform vec3 uFill;
    // one bounce per fixture: what a lamp puts on the surfaces around it comes back as a broad, soft source centred
    // on the lamp (≈ room albedo × the lamp's output, spread over ~1 m), so the walls near a lit sconce glow and the
    // room opens up in Bright while far corners stay dim. p, n: cabin-local; inv: world → cabin.
    vec3 nsFixBounce(vec3 p, vec3 n, mat4 inv) {
      vec3 e = vec3(0.0);
      for (int fi = 0; fi < ${MAX_FIX}; fi++) {
        if (fi >= uFixN) break;
        vec3 fc = uFixC[fi];
        if (fc.r + fc.g + fc.b < 1e-5) continue;
        vec3 d = (inv * vec4(uFixW[fi], 1.0)).xyz - p;
        float d2 = dot(d, d);
        float w = 0.55 + 0.45 * dot(n, d * inversesqrt(max(d2, 1e-4)));
        e += fc * w / (d2 + 1.6);         // broad: bounced light comes from the lit room, not from the lamp itself
      }
      return e * 0.42;
    }`;
  static readonly GLSL_DIRECT = /* glsl */ `
    #if defined( RE_Direct )
    for (int fi = 0; fi < ${MAX_FIX}; fi++) {
      if (fi >= uFixN) break;
      vec3 fc = uFixC[fi];
      if (fc.r + fc.g + fc.b < 1e-5) continue;
      vec3 fl = (viewMatrix * vec4(uFixW[fi], 1.0)).xyz - geometryPosition;
      float fd2 = max(dot(fl, fl), 0.02);   // sphere-light floor (≈14 cm, the size of a shade): a bright halo beside it, no spike
      IncidentLight fdl;
      fdl.direction = fl * inversesqrt(fd2);
      vec3 fdir = normalize((viewMatrix * vec4(uFixD[fi].xyz, 0.0)).xyz);
      float fk = uFixD[fi].w;
      // shaded lamps: a soft downward cone plus the glow through the shade; bare / omni lamps: uniform
      float fdt = dot(-fdl.direction, fdir);
      float flobe = fk < -0.5 ? mix(0.45, 1.0, smoothstep(-0.3, 0.3, fdt))   // opal globe: its brass cap shades the upper half
        : fk > 1.5 ? mix(0.42, 1.0, smoothstep(fk - 2.3, fk - 1.85, abs(fdt)))   // cylinder: open ends + ~40 % through the linen
        : mix(0.36, 1.0, smoothstep(fk - 0.3, fk + 0.15, fdt));                 // pleated shade: the fabric glows too
      float frng = clamp(1.0 - fd2 * fd2 / 81.0, 0.0, 1.0);                     // smooth cut-off at 3 m (cabin-sized)
      fdl.color = fc * flobe * frng * frng / fd2;
      fdl.visible = true;
      RE_Direct( fdl, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    }
    #endif`;
}
