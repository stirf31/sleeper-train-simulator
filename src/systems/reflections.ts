import * as THREE from 'three';
import { Pass } from 'postprocessing';
import { U } from '../core/uniforms';
import { ORIGIN_STEP } from '../core/constants';
import { ANCHORED_GLSL, FRESNEL_GLSL } from '../shaders/common.glsl';
import { makeCityEnv } from './cityEnv';
import { PlanarReflector } from './planarReflector';
import type { QualityTier, WorldState } from '../types/world';

/**
 * Hybrid reflections for the snowbound neon city (adapted from 0beqz/screen-space-reflections + realism-effects):
 *  - Screen-space ray march, done INSIDE each reflective material (no G-buffer pass): the ray is marched in view
 *    space against a reprojected copy of the previous frame (HDR colour + linear depth in alpha, mip-mapped for
 *    roughness), refined with a 4-step binary search, faded at the screen edge / with distance.
 *    The world scrolls under the train, so the history is reprojected with the camera delta AND the scroll.
 *  - Glossy ground (slush / black ice) is anisotropic: a horizontal microfacet lobe seen at grazing angles
 *    stretches along the view, i.e. vertically on screen. The hit is resolved with several taps along screen-y
 *    (footprint ∝ roughness / N·V), so neon blades and train windows smear into long vertical streaks.
 *  - Off-screen / missed rays fall back to a box-projected procedural snowy-canyon cubemap (useBoxProjectedEnvMap),
 *    tapped along the same stretch direction.
 *  - The result replaces the material's indirect-specular radiance, so Fresnel, roughness and the energy
 *    compensation of MeshStandard/Physical weight it physically.
 *  - Mask: streets reflect ∝ nsThaw × (1 − nsSnow) (powder snow never mirrors); facades / panels (glass,
 *    brushed titanium, the train's lacquer) reflect ∝ (1 − nsSnow).
 *  - Neon stain: the 8 nearest neon zones light every patched surface as small area lights (vertical / horizontal
 *    segment emitters) with wrap lighting that turns into soft subsurface bounce on snow (wrap 0.55).
 * Quality tiers: high 28 steps / 5 stretch taps at half-res history, medium 20 / 4, low 12 / 3 at quarter res.
 */

export interface WetOptions {
  /** Legacy (rain puddles): now the gain of the default thaw pattern used when a surface sets no nsThaw. */
  puddles?: number;
  /** Base roughness of damp, unfrozen surfaces. */
  roughness?: number;
  /** street (snow / slush / black ice) | facade (glass, titanium) | panel (lacquer / metal). */
  kind?: 'street' | 'facade' | 'panel';
}

const STEPS: Record<QualityTier, number> = { high: 28, medium: 20, low: 12 };
const TAPS: Record<QualityTier, number> = { high: 5, medium: 4, low: 3 };
const RES: Record<QualityTier, number> = { high: 0.5, medium: 0.5, low: 0.25 };

/** Shared by reference into every reflective material. */
export const R = {
  uSsrHistory: { value: null as THREE.Texture | null },
  uSsrReproj: { value: new THREE.Matrix4() },
  uSsrProj: { value: new THREE.Matrix4() },
  uSsrScroll: { value: new THREE.Vector3() },
  uSsrOn: { value: 0 },
  uSsrFrame: { value: 0 },
  uCityEnv: { value: null as THREE.CubeTexture | null },
  uCityEnvGain: { value: 2.0 },
  uCityBox: { value: new THREE.Vector3(80, 220, 600) },
  uCityBoxPos: { value: new THREE.Vector3(0, 60, 0) },
  /** Track distance since the floating-origin anchor (m) and the anchor (m, multiple of 1024). */
  uLocalD: { value: 0 },
  uAnchorM: { value: 0 },
  /** Low tier: planar street mirror of the city layer (added on top of the coarse ray march). */
  uPlanar: { value: null as THREE.Texture | null },
  uPlanarMat: { value: new THREE.Matrix4() },
  uPlanarOn: { value: 0 },
  /** Area extents of the 8 uploaded neon zones: (tangent x, tangent z, half width, half height). Written by B's NeonSystem. */
  uNeonExt: { value: Array.from({ length: 8 }, () => new THREE.Vector4(1, 0, 0, 0)) },
  /** Street-level emitters (shop marquees, standing light boxes, plaza installations) nearest the camera:
   *  (x, y, z train-local, radius) + colour × intensity × flicker. They stain the snow they stand on. Written by NeonSystem. */
  uNbGround: { value: Array.from({ length: 16 }, () => new THREE.Vector4(0, -1e4, 0, 0.001)) },
  uNbGroundCol: { value: Array.from({ length: 16 }, () => new THREE.Color(0, 0, 0)) },
  /** Neon stain gain on snow / facades. */
  uNeonStain: { value: 1.0 },
  /** Debug view (0 off, 1 masks: r = powder, g = thaw, b = reflection weight, 2 reflection only). */
  uReflDebug: { value: 0 },
};
/** Objects on this layer appear in the low-tier street mirror. */
export const CITY_LAYER = 3;
let ssrSteps = 24;
let ssrTaps = 4;
let groundN = 16;

const WET_HEAD = /* glsl */ `
uniform sampler2D uSsrHistory;
uniform mat4 uSsrReproj, uSsrProj;
uniform vec3 uSsrScroll;
uniform float uSsrOn, uSsrFrame;
uniform samplerCube uCityEnv;
uniform float uCityEnvGain;
uniform vec3 uCityBox, uCityBoxPos;
uniform float uLocalD, uWetSky;
uniform sampler2D uPlanar;
uniform mat4 uPlanarMat;
uniform float uPlanarOn;
uniform int uAnchorM;
uniform vec4 uNbNeonPos[8];
uniform vec3 uNbNeonCol[8];
uniform vec4 uNeonExt[8];
uniform float uNeonStain;
uniform vec4 uNbGround[16];
uniform vec3 uNbGroundCol[16];
uniform float uReflDebug;
float nsRefl;
${FRESNEL_GLSL}
${ANCHORED_GLSL}
vec3 ns_boxProject(vec3 p, vec3 d) {
  vec3 rbmax = (0.5 * uCityBox + uCityBoxPos - p) / d;
  vec3 rbmin = (-0.5 * uCityBox + uCityBoxPos - p) / d;
  vec3 rb = vec3(d.x > 0.0 ? rbmax.x : rbmin.x, d.y > 0.0 ? rbmax.y : rbmin.y, d.z > 0.0 ? rbmax.z : rbmin.z);
  return p + d * max(min(min(rb.x, rb.y), rb.z), 0.0) - uCityBoxPos;
}
// neon zones as segment area lights (representative point on the emitter's vertical + tangential extent)
vec3 ns_neonArea(vec3 p, vec3 N, float wrap) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec3 c = uNbNeonPos[i].xyz;
    vec4 e = uNeonExt[i];
    vec3 t = vec3(e.x, 0.0, e.y);
    vec3 rel = p - c;
    vec3 q = c + t * clamp(dot(rel, t), -e.z, e.z) + vec3(0.0, clamp(rel.y, -e.w, e.w), 0.0);
    vec3 d = q - p;
    float r = uNbNeonPos[i].w;
    float d2 = dot(d, d);
    float att = max(0.0, 1.0 - d2 / (r * r));
    att *= att / (1.0 + d2 * 0.06);
    float nl = (dot(N, d * inversesqrt(max(d2, 1e-4))) + wrap) / (1.0 + wrap);
    acc += uNbNeonCol[i] * att * max(nl, 0.0);
  }
  return acc;
}
// street-level neon: coloured pools on the snow around shopfronts / standing signs (wrap = sub-surface scatter)
vec3 ns_groundNeon(vec3 p, vec3 N, float wrap) {
  vec3 s = vec3(0.0);
  for (int i = 0; i < NB_GROUND; i++) {
    vec3 d = uNbGround[i].xyz - p;
    float d2 = dot(d, d);
    float r2 = uNbGround[i].w * uNbGround[i].w;
    float f = max(0.0, 1.0 - d2 / r2);
    float nl = (dot(N, d * inversesqrt(max(d2, 1e-4))) + wrap) / (1.0 + wrap);
    s += uNbGroundCol[i] * f * f * max(nl, 0.0) / (1.0 + d2 * 0.012);
  }
  return s;
}
// the 12 shared light pools with wrap (snow scatters light under the surface → soft terminator)
vec3 ns_poolWrap(vec3 p, vec3 N, float wrap) {
  vec3 s = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    vec3 d = uPool[i].xyz - p;
    float d2 = dot(d, d);
    float f = max(0.0, 1.0 - d2 / (uPool[i].w * uPool[i].w));
    float nl = (dot(N, d * inversesqrt(max(d2, 1e-4))) + wrap) / (1.0 + wrap);
    s += uPoolCol[i] * f * f * max(nl, 0.0);
  }
  return s;
}
vec2 ns_ssrUv(vec3 p) { vec4 c = uSsrProj * vec4(p, 1.0); return c.xy / c.w * 0.5 + 0.5; }
// march in the previous frame's view space; returns hit uv in .xy, confidence in .z, march fraction in .w
vec4 ns_ssr(vec3 Pv, vec3 Rv) {
  vec3 p0 = (uSsrReproj * vec4(Pv, 1.0)).xyz - uSsrScroll;
  vec3 d = normalize(mat3(uSsrReproj) * Rv);
  float stepLen = 0.18 + 0.012 * length(Pv);
  // spatial-only jitter: without a temporal resolve, a per-frame pattern makes every reflection boil / flicker
  vec2 fc = gl_FragCoord.xy;
  float jit = fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715))));   // interleaved gradient noise
  vec3 prev = p0;
  vec3 p = p0 + d * stepLen * (0.35 + 0.65 * jit);
  for (int i = 0; i < SSR_STEPS; i++) {
    if (p.z > -0.05) break;                                   // behind the camera
    vec2 uv = ns_ssrUv(p);
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) break;
    float diff = -p.z - textureLod(uSsrHistory, uv, 0.0).a;
    if (diff > 0.0 && diff < max(0.45, stepLen * 2.2)) {
      vec3 a = prev, b = p;                                   // binary search refinement
      for (int j = 0; j < 4; j++) {
        vec3 m = 0.5 * (a + b);
        if (-m.z - textureLod(uSsrHistory, ns_ssrUv(m), 0.0).a > 0.0) b = m; else a = m;
      }
      uv = ns_ssrUv(b);
      vec2 e = smoothstep(0.0, 0.07, uv) * smoothstep(1.0, 0.93, uv);
      return vec4(uv, e.x * e.y * (1.0 - smoothstep(0.55, 1.0, float(i) / float(SSR_STEPS))), float(i) / float(SSR_STEPS));
    }
    prev = p;
    p += d * stepLen;
    stepLen *= 1.2;
  }
  return vec4(0.0);
}
// resolve a hit with an elongated (vertical) footprint: taps along screen-y, horizontal blur from the mip
vec3 ns_ssrResolve(vec2 uv, float rough, float stretch) {
  float lod = rough * 4.0;
  if (stretch < 0.002) return textureLod(uSsrHistory, uv, lod).rgb;
  // tap spacing in history texels decides the minimum mip (taps overlap instead of ghosting); IGN-jittered
  float spacing = stretch * 2.0 / float(SSR_TAPS) * float(textureSize(uSsrHistory, 0).y);
  lod = max(lod, log2(max(spacing, 1.0)) - 1.5);
  vec2 fc = gl_FragCoord.xy + 7.13;   // fixed (see above)
  float jit = fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715)))) - 0.5;
  vec3 acc = vec3(0.0); float wsum = 0.0;
  for (int k = 0; k < SSR_TAPS; k++) {
    float o = (float(k) + 0.5 + jit) / float(SSR_TAPS) * 2.0 - 1.0;   // -1..1
    float w = exp(-o * o * 2.0);
    // the lobe hangs below the mirror point on screen (streaks run from the light toward the viewer)
    vec2 tuv = clamp(uv + vec2(0.0, (o - 0.35) * stretch), vec2(0.001), vec2(0.999));
    acc += textureLod(uSsrHistory, tuv, lod).rgb * w;
    wsum += w;
  }
  return acc / wsum;
}
`;

function wetGlsl(o: Required<WetOptions>) {
  const street = o.kind === 'street';
  return {
    // runs after the surface's own map code (A sets nsSnow / nsThaw there)
    afterMap: /* glsl */ `
      vec2 nsLp = vec2(nsWorldPos.x, uLocalD - nsWorldPos.z);
      ${street ? `
      #ifndef NS_HAS_THAW
      {
        // default ground until the surface provides its own: anchored slush lanes / black ice / powder drifts
        float m = ns_afbm(nsLp / 8.0, uAnchorM / 8, 701u, 4);
        nsThaw = smoothstep(${(0.5 - 0.12 * o.puddles).toFixed(3)}, ${(0.62 - 0.12 * o.puddles).toFixed(3)}, m) * uWet;
        nsSnow = max(nsSnow, (1.0 - smoothstep(0.38, 0.5, m)) * uWet);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.74, 0.77, 0.84), nsSnow);
        diffuseColor.rgb *= 1.0 - 0.55 * nsThaw;
      }
      #endif
      nsRefl = clamp(nsThaw, 0.0, 1.0) * (1.0 - clamp(nsSnow, 0.0, 1.0));` : `
      nsRefl = 1.0 - clamp(nsSnow, 0.0, 1.0);`}`,
    rough: street ? /* glsl */ `
      // slush (rough, broken) → black ice (polished): powder keeps the surface's own roughness
      roughnessFactor = mix(roughnessFactor, mix(0.3, 0.035, smoothstep(0.35, 0.95, nsThaw)), nsRefl * uWet);` : /* glsl */ `
      roughnessFactor = mix(roughnessFactor, min(roughnessFactor, ${o.roughness.toFixed(3)}), uWet * nsRefl);`,
    normal: street ? /* glsl */ `
      {
        // slush is lumpy: a gentle anchored undulation breaks the mirror up (fades out where a pixel > 6 cm)
        float px = length(fwidth(nsLp));
        float near = (1.0 - smoothstep(0.02, 0.06, px)) * nsRefl * (1.0 - smoothstep(0.6, 0.95, nsThaw));
        if (near > 0.001) {
          float e = 0.12;
          float h0 = ns_anoise(nsLp * 2.0, ivec2(0, uAnchorM * 2), 733u);
          float hx = ns_anoise((nsLp + vec2(e, 0.0)) * 2.0, ivec2(0, uAnchorM * 2), 733u);
          float hy = ns_anoise((nsLp + vec2(0.0, e)) * 2.0, ivec2(0, uAnchorM * 2), 733u);
          vec3 nW = vec3(-(hx - h0), 0.0, (hy - h0)) * 0.6 * near;
          normal = normalize(normal + (viewMatrix * vec4(nW, 0.0)).xyz * step(0.5, nsWorldNormal.y));
        }
      }` : '',
    emissive: /* glsl */ `
      {
        // neon stain: soft wrap on snow (light diffuses inside the powder), near-Lambert on hard surfaces.
        // If the surface already lights its snow with ns_neonLight (A's snow lighting), only the hard part is added.
        float sn = clamp(nsSnow, 0.0, 1.0);
        vec3 Nw = normalize(nsWorldNormal);
        #ifdef NS_HAS_NEON
          // the surface shades its snow itself (often as emission over a dark albedo): stain with a snow albedo,
          // through the broad pools (the 8-zone point term is already in the surface's own snow lighting)
          float stainW = (1.0 - sn) * 0.6;
          totalEmissiveRadiance += ns_poolWrap(nsWorldPos, Nw, 0.55) * vec3(0.8, 0.84, 0.92) * sn * 0.45 * uNeonStain * uWet;
          ${street ? 'totalEmissiveRadiance += ns_groundNeon(nsWorldPos, Nw, 0.55) * vec3(0.8, 0.84, 0.92) * sn * 1.3 * uNeonStain * uWet;' : ''}
        #else
          float stainW = 0.35 + 0.65 * sn;
          ${street ? 'totalEmissiveRadiance += ns_groundNeon(nsWorldPos, Nw, mix(0.1, 0.55, sn)) * diffuseColor.rgb * uNeonStain * uWet;' : ''}
        #endif
        ${street ? '// hard ground (slush, ice, asphalt) also catches the street-level neon\n        totalEmissiveRadiance += ns_groundNeon(nsWorldPos, Nw, 0.1) * diffuseColor.rgb * (1.0 - sn) * 0.5 * uNeonStain * uWet;' : ''}
        totalEmissiveRadiance += ns_neonArea(nsWorldPos, Nw, mix(0.08, 0.55, sn))
          * diffuseColor.rgb * uNeonStain * stainW * uWet;
      }`,
    specular: /* glsl */ `
      if (uWet > 0.01 && nsRefl > 0.01) {
        vec3 Pv = -vViewPosition;
        vec3 nV = normalize(normal);
        vec3 Rv = reflect(normalize(Pv), nV);
        float rgh = material.roughness;
        float ndv = max(dot(nV, normalize(vViewPosition)), 0.05);
        // anisotropic stretch along the view (screen-vertical on the ground), ∝ roughness / N·V
        float stretch = ${street ? 'clamp(rgh * rgh * 0.9 / ndv + 0.022 * (1.0 - ndv), 0.0, 0.22)' : '0.0'};
        vec4 hit = vec4(0.0);
        if (uSsrOn > 0.5 && rgh < 0.6 && Rv.z < 0.6) hit = ns_ssr(Pv, Rv);
        ${street ? '' : 'hit.z *= 1.0 - smoothstep(0.08, 0.24, rgh);   // rough walls: the cubemap is steadier than noisy SSR'}
        vec3 hitCol = hit.z > 0.0 ? ns_ssrResolve(hit.xy, rgh, stretch) : vec3(0.0);
        vec3 Rw = inverseTransformDirection(Rv, viewMatrix);
        vec3 env = vec3(0.0);
        {
          vec3 B = normalize(vec3(0.0, 1.0, 0.0) - Rw * Rw.y + 1e-4);
          float s = stretch * 2.2;
          env += textureLod(uCityEnv, ns_boxProject(nsWorldPos, Rw), rgh * 6.0).rgb * 0.5;
          env += textureLod(uCityEnv, ns_boxProject(nsWorldPos, normalize(Rw + B * s)), rgh * 6.0).rgb * 0.25;
          env += textureLod(uCityEnv, ns_boxProject(nsWorldPos, normalize(Rw - B * s)), rgh * 6.0).rgb * 0.25;
        }
        env *= uCityEnvGain * uWetSky;
        vec3 refl = mix(env, hitCol, hit.z);
        ${street ? `if (uPlanarOn > 0.5 && nsWorldNormal.y > 0.5) {
          vec4 pc = uPlanarMat * vec4(Pv, 1.0);
          vec2 puv = pc.xy / pc.w + nV.xy * 0.02;
          vec3 pl = vec3(0.0);
          for (int k = 0; k < 3; k++) pl += texture2D(uPlanar, puv - vec2(0.0, (float(k) * 0.5 - 0.15) * stretch)).rgb;
          refl += pl / 3.0 * (1.0 - hit.z) * (1.0 - rgh * 0.8);
        }` : ''}
        radiance = mix(radiance, refl, uWet * nsRefl);
        if (uReflDebug > 1.5) totalEmissiveRadiance = refl * uWet * nsRefl;
      }
      if (uReflDebug > 0.5 && uReflDebug < 1.5) totalEmissiveRadiance = vec3(nsSnow, nsThaw, nsRefl) * 4.0;`,
  };
}

/** Reflective surface + SSR + neon stain. Call AFTER patchWorldMaterial (chains onBeforeCompile, needs nsWorldPos). */
export function patchWet<T extends THREE.Material>(mat: T, opts: WetOptions = {}): T {
  const o: Required<WetOptions> = { puddles: opts.puddles ?? 0.5, roughness: opts.roughness ?? 0.55, kind: opts.kind ?? 'street' };
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey.bind(mat);
  const g = wetGlsl(o);
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    Object.assign(shader.uniforms, R, { uWetSky: U.uSkyScale, uNbNeonPos: U.uNeonPos, uNbNeonCol: U.uNeonCol });
    // does the surface shader already write nsThaw (beyond the patch header's declaration)?
    const code = shader.fragmentShader.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const hasThaw = (code.match(/nsThaw\s*[+\-*]?=(?!=)/g) ?? []).length > 1;
    const hasNeon = /ns_neonLight\s*\(/.test(code.replace(/vec3 ns_neonLight\s*\(/g, ''));
    shader.defines = { ...(shader.defines ?? {}), SSR_STEPS: String(ssrSteps), SSR_TAPS: String(ssrTaps), NB_GROUND: String(groundN), ...(hasThaw ? { NS_HAS_THAW: '1' } : {}), ...(hasNeon ? { NS_HAS_NEON: '1' } : {}) };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', g.afterMap + '\n#include <color_fragment>')
      .replace('#include <normal_fragment_begin>', g.rough + '\n#include <normal_fragment_begin>')
      .replace('#include <clearcoat_normal_fragment_begin>', g.normal + '\n#include <clearcoat_normal_fragment_begin>')
      .replace('#include <lights_physical_fragment>', g.emissive + '\n#include <lights_physical_fragment>')
      .replace('#include <lights_fragment_end>', g.specular + '\n#include <lights_fragment_end>');
    // declarations must precede main(): put them right after the world patch's header (after <common>)
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', WET_HEAD + '\nvoid main() {');
  };
  mat.customProgramCacheKey = () => prevKey() + `|refl:${o.kind}:${o.puddles}:${o.roughness}:${ssrSteps}:${ssrTaps}:${groundN}`;
  return mat;
}

/** Copies the lit HDR frame + linear depth into a mip-mapped history target, right after the scene render. */
class HistoryPass extends Pass {
  private depthTex: THREE.Texture | null = null;
  constructor(readonly rt: THREE.WebGLRenderTarget, private cam: THREE.PerspectiveCamera) {
    super('NSHistoryPass');
    this.needsSwap = false;
    this.needsDepthTexture = true;
    this.fullscreenMaterial = new THREE.ShaderMaterial({
      uniforms: { tColor: { value: null }, tDepth: { value: null }, uNear: { value: 0.1 }, uFar: { value: 4000 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }',
      fragmentShader: /* glsl */ `
        #include <packing>
        uniform sampler2D tColor, tDepth; uniform float uNear, uFar; varying vec2 vUv;
        void main() {
          float z = -perspectiveDepthToViewZ(texture2D(tDepth, vUv).r, uNear, uFar);
          gl_FragColor = vec4(min(texture2D(tColor, vUv).rgb, vec3(300.0)), z);
        }`,
      depthTest: false, depthWrite: false,
    });
  }
  override setDepthTexture(t: THREE.Texture) { this.depthTex = t; }
  override render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget) {
    const m = this.fullscreenMaterial as THREE.ShaderMaterial;
    m.uniforms.tColor.value = inputBuffer.texture;
    m.uniforms.tDepth.value = this.depthTex;
    m.uniforms.uNear.value = this.cam.near;
    m.uniforms.uFar.value = this.cam.far;
    renderer.setRenderTarget(this.rt);
    renderer.render(this.scene, this.camera);
  }
}

export class ReflectionSystem {
  readonly history: THREE.WebGLRenderTarget;
  planar?: PlanarReflector;
  private pass?: HistoryPass;
  private prevView = new THREE.Matrix4();
  private invView = new THREE.Matrix4();
  private scroll = new THREE.Vector3();
  private hasPrev = false;
  private scale: number;
  /** Keep the history copy running without wet streets (the window glass refracts it). */
  forceHistory = false;
  get historyOn() { return !!this.pass?.enabled; }

  constructor(tier: QualityTier) {
    ssrSteps = STEPS[tier];
    ssrTaps = TAPS[tier];
    groundN = tier === 'low' ? 8 : 16;
    this.scale = RES[tier];
    this.history = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    });
    this.history.texture.name = 'NS.SSRHistory';
    R.uSsrHistory.value = this.history.texture;
    R.uCityEnv.value = makeCityEnv(tier === 'low' ? 128 : 256);
  }

  /** Insert the history copy right after the scene render pass. */
  attach(composer: { addPass(p: Pass, i?: number): void }, camera: THREE.PerspectiveCamera) {
    this.pass = new HistoryPass(this.history, camera);
    composer.addPass(this.pass, 1);
  }

  /** Low tier: mirror the city layer about the street plane. Lights must be enabled on CITY_LAYER too. */
  enablePlanar(streetY: number) {
    this.planar = new PlanarReflector(CITY_LAYER, streetY);
    R.uPlanar.value = this.planar.rt.texture;
  }

  /** Render the planar mirror (before the main render). */
  renderPlanar(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const on = !!this.planar && U.uWet.value > 0.01 && R.uSsrOn.value > 0.5 && this.planar.render(renderer, scene, camera);
    R.uPlanarOn.value = on ? 1 : 0;
    if (on) R.uPlanarMat.value.copy(this.planar!.texMat);
  }

  setSize(w: number, h: number) {
    this.planar?.setSize(w, h);
    this.history.setSize(Math.max(2, Math.round(w * this.scale)), Math.max(2, Math.round(h * this.scale)));
    this.hasPrev = false;
  }

  /** Before rendering: reprojection from this frame's view space into the history's. */
  preRender(s: WorldState, camera: THREE.PerspectiveCamera) {
    const on = U.uWet.value > 0.01 && s.atmosphere.tunnelFactor < 0.995;
    if (this.pass) this.pass.enabled = on || this.forceHistory;
    camera.updateMatrixWorld();
    const d = s.train.trackDistance;
    const anchor = Math.floor(d / ORIGIN_STEP) * ORIGIN_STEP;
    R.uAnchorM.value = anchor;
    R.uLocalD.value = d - anchor;
    R.uSsrFrame.value = (R.uSsrFrame.value + 1) % 1024;
    R.uSsrOn.value = on && this.hasPrev ? 1 : 0;
    if (!this.hasPrev) this.prevView.copy(camera.matrixWorldInverse);
    // history view-space = prevView · (currentWorld − scroll); the world moved +z by v·dt since the history
    this.invView.copy(camera.matrixWorld);
    R.uSsrReproj.value.multiplyMatrices(this.prevView, this.invView);
    this.scroll.set(0, 0, s.train.velocity * s.dt).transformDirection(this.prevView).multiplyScalar(s.train.velocity * s.dt);
    R.uSsrScroll.value.copy(this.scroll);
    R.uSsrProj.value.copy(camera.projectionMatrix);
  }

  /** After rendering: this frame becomes the history. */
  postRender(camera: THREE.PerspectiveCamera) {
    this.prevView.copy(camera.matrixWorldInverse);
    this.hasPrev = !!this.pass?.enabled;
  }
}
