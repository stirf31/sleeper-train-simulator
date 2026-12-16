import * as THREE from 'three';
import { patchWorldMaterial } from '../../../systems/patches';

/**
 * Sign shading (Agent 2). ONE InstancedMesh of unit boxes draws every sign AND its hardware (arms, legs, hangers):
 * the sign face IS the front (and, for blades, the back) face of its own housing box — one combined surface, so
 * there is never a second plane near the face to fight in depth. Side / top faces and hardware are painted steel
 * (snow caps on top faces); faces never get snow or wet darkening.
 *
 * Per instance  aSg = (design, phase, brightness, flags: 1 two-sided, 2 hardware).  Per vertex aSgFace = 0 side,
 * 1 front (+z), 2 back (−z). Instance scale = (width, height, depth) in metres.
 * Per design (LUT row, 16 RGBA32F texels):
 *   0..3 tube slots (linear rgb × intensity, radius in atlas texels)   4,5 ink (rgb, emission)
 *   6 (family, anim bits, period s, stagger s)   7 (buzz element, backing intensity, chase speed, glow scale)
 *   8 atlas rect (x, y-top, w, h; normalised)    9 (ratio, scroll /s, frames, chroma)
 *   10 bulbs (inset, pitch, radius [units], cool) 11 (W units, H units, lightbox, —)
 *   12 bars (n, vertical, —, —)                  13 grid (horizon, r, g, b)    14 mean glow rgb
 * Anim bits: powerup 1, buzz 2, chase 4, cycle 8, pulse 16, scroll 32, frames 64.
 */
export const LUT_W = 16;
export const ANIM_BIT: Record<string, number> = { none: 0, powerup: 1, buzz: 2, chase: 4, cycle: 8, pulse: 16, scroll: 32, frames: 64 };
export const FAMILY_CODE: Record<string, number> = {
  'kanji-column': 0, 'lightbox-blade': 1, marquee: 2, synthwave: 3, 'neon-script': 4, emblem: 5, telemetry: 6, 'holo-portrait': 7,
};

const VHEAD = /* glsl */ `
attribute vec4 aSg;
attribute float aSgFace;
varying vec2 vSgUv;
varying float vSgFace;
flat varying vec4 vSg;
flat varying vec3 vSgSize;
`;
const VBODY = /* glsl */ `
#ifdef USE_INSTANCING
  vSgSize = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
#else
  vSgSize = vec3(1.0);
#endif
  vSgUv = uv; vSgFace = aSgFace; vSg = aSg;
`;

const FHEAD = /* glsl */ `
varying vec2 vSgUv;
varying float vSgFace;
flat varying vec4 vSg;
flat varying vec3 vSgSize;
uniform sampler2D uSgSdf;
uniform sampler2D uSgCol;
uniform sampler2D uSgLut;
uniform vec2 uSgInfo;            // atlas size (texels), SDF range (texels)
vec3 sgEm = vec3(0.0);
vec3 sgAlb = vec3(0.03);
float sgRough = 0.5, sgMetal = 0.55, sgFace = 0.0;
int sgD = 0;
vec4 sgL(int k) { return texelFetch(uSgLut, ivec2(k, sgD), 0); }
vec3 sg_hue(vec3 c, float a) {
  const vec3 k = vec3(0.57735);
  float ca = cos(a), sa = sin(a);
  return max(c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca), 0.0);
}
// ignition of element e at cycle time ct: 0 = off (unlit glass), 1 = steady, > 1 = ignition flash
float sg_ign(int e, float ct, float P, float stag, uint seed) {
  if (e >= 48) return 1.0;
  float te = 0.35 + float(e) * stag + 0.05 * ns_hash(ivec2(e, 1), seed);
  if (ct < te || ct > P - 0.55) return 0.0;
  float dt = ct - te;
  if (dt < 0.28) return step(ns_hash(ivec2(e * 16 + int(dt / 0.05), 7), seed), 0.6) * 1.8;
  return 1.0 + 0.7 * exp(-(dt - 0.28) * 7.0);
}
// a tired tube: every 7–13 s (70 % of windows) it stutters, drops out for a beat, stutters back and holds
float sg_buzz(float t, float ph, uint seed) {
  float period = 7.0 + 6.0 * ns_hash(ivec2(int(ph * 977.0), 3), seed);
  float w = t / period + ph;
  float k = floor(w), lt = fract(w) * period;
  if (ns_hash(ivec2(int(k) & 65535, 5), seed) > 0.7 || lt > 0.95) return 1.0;
  if (lt > 0.25 && lt < 0.6) return 0.03;
  return mix(0.05, 1.0, step(ns_hash(ivec2(int(lt / 0.055), int(k) & 4095), seed + 11u), 0.5));
}
vec4 sg_tube(float dAxis, float rt, float px, vec3 glass, float ndv) {
  float re = max(rt, 0.9 * px);              // never thinner than ~1 px (no crawl); energy kept when widened
  float e = rt / re, x = dAxis / re;
  float aa = min(0.6, px / re);
  float cover = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, x);
  float ct = sqrt(max(1.0 - x * x, 0.0));
  float F = pow(1.0 - ct, 5.0);
  float core = exp(-x * x * 5.0);
  vec3 body = glass * (1.7 + 2.4 * F) * (1.0 + 0.6 * (1.0 - ndv));
  float gm = max(max(glass.r, glass.g), glass.b);
  vec3 hot = mix(glass, vec3(1.0, 0.98, 0.95) * gm, 0.42) * core * 2.6;
  return vec4((body + hot) * e * cover, cover);
}
float sg_tail(float dAxis, float rt, float range) {
  float t = rt * 1.4;
  return t / (max(dAxis - rt, 0.0) + 0.5 * t) * (1.0 - smoothstep(range * 0.4, range, dAxis));
}
vec4 sg_col(vec2 auv, vec2 gx, vec2 gy) { return textureGrad(uSgCol, auv, gx, gy); }

void sg_shade() {
  sgD = int(vSg.x + 0.5);
  float ph = vSg.y, br = vSg.z;
  int flags = int(vSg.w + 0.5);
  vec3 V = normalize(cameraPosition - nsWorldPos);
  float ndv = abs(dot(normalize(nsWorldNormal), V));
  bool face = (flags & 2) == 0 && vSgFace > 0.5 && (vSgFace < 1.5 || (flags & 1) != 0);
  vec4 glw = sgL(14);
  if (!face) {
    // housing sides / back / hardware: painted steel, faint bounce of the sign's own light
    sgAlb = vec3(0.035, 0.034, 0.038); sgRough = 0.5; sgMetal = 0.6;
    sgEm = (flags & 2) == 0 ? glw.rgb * br * 0.035 : vec3(0.0);
    return;
  }
  sgFace = 1.0;
  vec4 p6 = sgL(6), p7 = sgL(7), rect = sgL(8), p9 = sgL(9), p11 = sgL(11);
  int am = int(p6.y + 0.5);
  uint seed = uint(sgD * 131 + int(ph * 4096.0));
  vec2 S = vSgSize.xy;
  vec2 q = (vSgUv - 0.5) * S;
  float px = max(max(length(dFdx(q)), length(dFdy(q))), 1e-4);
  float mn = min(S.x, S.y);
  float rim = clamp(0.03 * mn, 0.025, 0.09);
  vec2 Cs = max(S - 2.0 * rim, vec2(0.02));
  float ratio = p9.x;
  vec2 fit = Cs.x / Cs.y > ratio ? vec2(Cs.y * ratio, Cs.y) : vec2(Cs.x, Cs.x / ratio);
  vec2 t = q / fit + 0.5;
  bool scroll = (am & 32) != 0;
  if (scroll) t.x += uTime * p9.y + ph * 3.0;
  float frames = max(p9.z, 1.0);
  vec2 tc = clamp(t, 0.0, 1.0);
  if (scroll) tc.x = fract(t.x);
  float sz = uSgInfo.x;
  vec2 hs = 0.5 / (rect.zw * sz);                                  // half texel in design space
  tc = clamp(tc, hs, 1.0 - hs);
  vec2 fw = vec2(rect.z / frames, rect.w);
  vec2 auv = rect.xy + vec2(tc.x, 1.0 - tc.y) * fw;
  vec2 gx = dFdx(t) * vec2(fw.x, -fw.y), gy = dFdy(t) * vec2(fw.x, -fw.y);
  float mpt = fit.y / (rect.w * sz);                               // metres per atlas texel
  vec2 o2 = (t - clamp(t, 0.0, 1.0)) * fit;
  float outside = scroll ? abs(o2.y) : length(o2);
  vec4 s = textureGrad(uSgSdf, auv, gx, gy);
  vec3 sd = (vec3(s.r, s.g, s.a) - 0.5) * 2.0 * uSgInfo.y * mpt + outside;
  int id = int(texelFetch(uSgSdf, ivec2(auv * sz), 0).b * 255.0 + 0.5);
  int slot = id >> 6, elem = id & 63;

  // ---- animation state
  float P = max(p6.z, 1.0);
  float ct = fract(uTime / P + ph) * P;
  float on = (am & 1) != 0 ? sg_ign(elem, ct, P, p6.w, seed) : 1.0;
  if ((am & 2) != 0 && elem == int(p7.x + 0.5)) on *= sg_buzz(uTime, ph, seed);
  float glob = br * ((am & 16) != 0 ? 0.78 + 0.22 * sin(uTime * 1.3 + ph * 6.2832) : 1.0);
  float bgOn = (am & 1) != 0 ? step(0.25, ct) * step(ct, P - 0.55) : 1.0;
  vec4 p12 = sgL(12);
  if (p12.x > 0.5) {                                               // backing bars fill up, then empty (gif1)
    float b = floor((p12.y > 0.5 ? 1.0 - tc.y : tc.x) * p12.x);
    float a0 = 0.2 * P + b * 0.11, a1 = 0.62 * P + b * 0.11;
    bgOn = step(a0, ct) * step(ct, a1);
  }

  // ---- backing (C): colour + emission mask; holo pieces get an RGB split and crossfaded frames
  vec4 c = sg_col(auv, gx, gy);
  float chroma = p9.w;
  if (chroma > 0.0 || frames > 1.5) {
    float fT = uTime / 3.2 + ph * frames;
    float fi = mod(floor(fT), frames), fj = mod(fi + 1.0, frames);
    float mixF = smoothstep(0.75, 1.0, fract(fT));
    float band = floor(t.y * 26.0);
    float glitch = step(0.965, ns_hash(ivec2(int(band), int(uTime * 9.0)), seed)) * 0.035;
    float off = chroma * (1.0 + 0.6 * sin(uTime * 1.7 + ph * 6.2832)) + glitch;
    vec3 acc = vec3(0.0); float aa = 0.0;
    for (int k = 0; k < 2; k++) {
      float f = k == 0 ? fi : fj;
      float wgt = k == 0 ? 1.0 - mixF : mixF;
      if (wgt < 0.001) continue;
      vec2 b0 = rect.xy + vec2(f * fw.x, 0.0);
      vec2 tr = vec2(clamp(tc.x + glitch + off, hs.x, 1.0 - hs.x), tc.y), tb = vec2(clamp(tc.x + glitch - off, hs.x, 1.0 - hs.x), tc.y);
      vec4 cg = sg_col(b0 + vec2(clamp(tc.x + glitch, hs.x, 1.0 - hs.x), 1.0 - tc.y) * fw, gx, gy);
      float r = sg_col(b0 + vec2(tr.x, 1.0 - tr.y) * fw, gx, gy).r;
      float bl = sg_col(b0 + vec2(tb.x, 1.0 - tb.y) * fw, gx, gy).b;
      acc += vec3(r, cg.g, bl) * wgt; aa += cg.a * wgt;
    }
    c = vec4(acc, aa);
  }
  vec3 bgc = c.rgb;
  if ((am & 8) != 0 && chroma > 0.0) bgc = sg_hue(bgc, sin(uTime * 0.21 + ph * 6.2832) * 0.35);
  float bgI = p7.y;
  float lb = p11.z;
  float bands = lb > 0.5 ? 0.84 + 0.16 * cos(q.x / max(S.x, 0.1) * 6.2832 * max(1.0, floor(S.x * 1.4 + 0.5))) : 1.0;
  float hot = lb > 0.5 ? 1.0 - 0.18 * dot(t - 0.5, t - 0.5) * 2.0 : 1.0;
  sgAlb = mix(bgc, bgc * 0.55 + 0.25 * lb, c.a);
  sgRough = mix(0.42, 0.22, c.a); sgMetal = mix(0.35, 0.0, c.a);
  sgEm = bgc * c.a * bgI * bands * hot * bgOn * glob;

  // ---- synthwave perspective grid (analytic, scrolling towards the viewer)
  vec4 p13 = sgL(13);
  if (p13.x > 0.0 && t.y < p13.x) {
    float yy = (p13.x - t.y) / p13.x;
    float z = 1.0 / (yy + 0.06);
    float gl = fract(z * 0.55 - uTime * 0.9 - ph * 7.0);
    float gxl = fract((t.x - 0.5) * ratio * z * 1.4 + 0.5);
    float wl = fwidth(z * 0.55) * 1.2 + 0.02, wx = fwidth((t.x - 0.5) * ratio * z * 1.4) * 1.2 + 0.02;
    float lines = max(1.0 - smoothstep(0.0, wl, min(gl, 1.0 - gl)), 1.0 - smoothstep(0.0, wx, min(gxl, 1.0 - gxl)));
    sgEm += p13.yzw * lines * (0.25 + 1.6 * yy) * glob * bgOn;
  }

  // ---- ink layers (light-box letters / painted shapes): translucent inks glow with the back-light
  vec4 i1 = sgL(4), i2 = sgL(5);
  float m1 = 1.0 - smoothstep(-px, px, sd.y), m2 = 1.0 - smoothstep(-px, px, sd.z);
  vec3 lit = vec3(bgI * bands * hot * bgOn * glob);
  sgAlb = mix(sgAlb, i1.rgb * 0.8, m1); sgEm = mix(sgEm, i1.rgb * i1.a * lit, m1);
  sgAlb = mix(sgAlb, i2.rgb * 0.8, m2); sgEm = mix(sgEm, i2.rgb * i2.a * lit, m2);

  // ---- neon tubes: plasma core → saturated glass (Fresnel) → tail on the backing; unlit glass when off
  vec4 ts = sgL(slot);
  float rt = ts.a * mpt;
  float dAxis = max(sd.x + rt, 0.0);
  vec3 gcol = ts.rgb;
  if ((am & 8) != 0 && chroma <= 0.0 && slot < 2) gcol = sg_hue(gcol, 0.75 * sin(uTime * 0.25 + ph * 6.2832));
  vec4 tb = sg_tube(dAxis, rt, px, gcol, ndv);
  float onC = clamp(on, 0.0, 2.0) * glob;
  sgEm += gcol * sg_tail(dAxis, rt, 0.16 * mn) * 0.06 * onC;
  vec3 offGlass = gcol * 0.04 + 0.012 * exp(-dAxis * dAxis / max(rt * rt, 1e-8) * 4.0);
  sgEm = mix(sgEm, tb.rgb / max(tb.a, 1e-3) * onC + offGlass * (1.0 - min(on, 1.0)), tb.a);
  sgAlb = mix(sgAlb, gcol * 0.05 + 0.04, tb.a);
  sgRough = mix(sgRough, 0.12, tb.a); sgMetal = mix(sgMetal, 0.0, tb.a);

  // ---- chasing incandescent bulbs on an inset rectangle (design units)
  vec4 p10 = sgL(10);
  if (p10.y > 0.0) {
    vec2 U = p11.xy;
    vec2 qd = (clamp(t, -0.05, 1.05) - 0.5) * U;
    vec2 hh = U * 0.5 - p10.x;
    vec2 n = max(floor(2.0 * hh / p10.y + 0.5), 1.0);
    vec2 sp = 2.0 * hh / n;
    vec2 a = abs(qd);
    float gi; vec2 cen;
    if (hh.x - a.x < hh.y - a.y) { float j = floor((qd.y + hh.y) / sp.y + 0.5); cen = vec2(sign(qd.x) * hh.x, -hh.y + j * sp.y); gi = qd.x > 0.0 ? n.x + j : 2.0 * n.x + n.y + (n.y - j); }
    else { float i = floor((qd.x + hh.x) / sp.x + 0.5); cen = vec2(-hh.x + i * sp.x, sign(qd.y) * hh.y); gi = qd.y > 0.0 ? i : n.x + n.y + (n.x - i); }
    float mpu = fit.y / U.y;
    float dd = length(qd - cen) * mpu, rb = p10.z * mpu;
    float re = max(rb, 0.8 * px);
    float cov = 1.0 - smoothstep(re - px, re + px, dd);
    float lit2 = step(mod(gi - floor(uTime * p7.z + ph * 9.0), 3.0), 0.5);
    if ((am & 4) == 0) lit2 = 1.0;
    vec3 bc = p10.w > 0.5 ? vec3(0.75, 0.85, 1.0) : vec3(1.0, 0.62, 0.3);
    float core = exp(-dd * dd / (re * re) * 2.5) * rb / re;
    sgEm = mix(sgEm, bc * (0.25 + (1.2 + 7.0 * core) * lit2 * bgOn) * glob, cov);
    sgAlb = mix(sgAlb, vec3(0.4, 0.36, 0.3), cov);
  }

  // ---- scanlines (screens / holo), faded out before they could alias
  if (chroma > 0.0 || p13.x > 0.0 || int(p6.x + 0.5) == 6) {
    float k = 1.0 - smoothstep(0.003, 0.007, px);
    sgEm *= 1.0 - 0.2 * k * step(0.5, fract(q.y / 0.012));
  }

  // ---- housing lip around the face
  vec2 e = abs(q) - (S * 0.5 - rim);
  float lip = smoothstep(-px, px, max(e.x, e.y));
  sgAlb = mix(sgAlb, vec3(0.05 + 0.2 * lb), lip); sgEm *= 1.0 - lip;
  sgRough = mix(sgRough, 0.35, lip); sgMetal = mix(sgMetal, 0.7, lip);
}
`;

export function makeSignMaterial(sdf: THREE.Texture, col: THREE.Texture, lut: THREE.Texture, size: number, rangePx: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.5 });
  m.name = 'sg-signs';
  patchWorldMaterial(m, {
    spill: true, pools: true, snowCap: 0.85,
    vertexHead: VHEAD, vertexBody: VBODY, fragmentHead: FHEAD,
    // faces: no snow, no wet darkening (the face replaces diffuseColor); housings keep the snow cap
    fragmentAfterMap: 'sg_shade(); diffuseColor.rgb = sgFace > 0.5 ? sgAlb : mix(sgAlb, uSnowCapColor, nsSnow); if (sgFace > 0.5) nsSnow = 0.0;',
    fragmentRoughness: 'roughnessFactor = sgFace > 0.5 ? sgRough : mix(sgRough, 0.9, nsSnow);',
    fragmentNormal: 'metalnessFactor = sgMetal * (1.0 - nsSnow);',
    fragmentEmissive: 'totalEmissiveRadiance += sgEm;',
    extraUniforms: {
      uSgSdf: { value: sdf }, uSgCol: { value: col }, uSgLut: { value: lut },
      uSgInfo: { value: new THREE.Vector2(size, rangePx) },
    },
    defines: { SG_SIGN: '1' },
  });
  return m;
}
