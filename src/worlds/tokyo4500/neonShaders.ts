import * as THREE from 'three';
import { patchWorldMaterial } from '../../systems/patches';
import type { NeonAtlas } from './neonAtlas';

/**
 * Neon tube & signage shaders (Agent B).
 *
 * Tube model (gas discharge in a glass cylinder of bore radius rt, seen in profile at distance x = d_axis / rt):
 *   core   — the plasma column: near-white vec3(1.0, 0.98, 0.95), exp(−5x²), ~7× brighter than the glass;
 *   glass  — saturated phosphor / gas colour; a Fresnel rim (1 − cosθ)⁵ with cosθ = √(1 − x²) and a longer
 *            path through the coating at grazing views (1 − |N·V|) push the silhouette to full saturation;
 *   tail   — the CodePen glowLine inverse-distance falloff I·t / (|d| + 0.5t), used ONLY for the light the tube
 *            throws onto its own backing panel / glass rails; the far halo is left to HDR bloom.
 * The bore is never narrower than 0.6 px (energy is conserved when it is widened), so distant tubes do not
 * sparkle. Flicker: 'hum60' = slow ±2 % gas drift, 'buzz' = rare short stutters (every 10–25 s, integer hashes),
 * 'pulse' breathes, 'steady' is steady.
 */

export const FLICKER_CODE = { steady: 0, hum60: 1, buzz: 2, pulse: 3 } as const;
/** Sign types (meta.x). */
export const SIGN = { bladeTube: 0, bladeBox: 1, marquee: 2, skeleton: 3, telemetry: 4, marqueeBulbs: 5 } as const;
/**
 * Bracket piece kinds. caseRim / caseBack are steel sign cases WITHOUT the faces a sign plane covers (their ±Z /
 * +Z faces are collapsed in the vertex shader): the sign plane itself closes the case, so no surface ever lies
 * behind a sign face (see docs/SIGN_RENDERING_RULES.md — a 4 mm stand-off z-fought from ~25 m on).
 *   caseRim  — double-faced blades / standees / hanging marquees: both ±Z faces open
 *   caseBack — single-faced wall / roof signs: the +Z (front) face open
 */
export const PIECE = { steel: 0, glassRail: 1, transformer: 2, pedestal: 3, caseRim: 4, caseBack: 5 } as const;

export const NB_COMMON_GLSL = /* glsl */ `
const vec3 NB_CORE = vec3(1.0, 0.98, 0.95);
float nb_flicker(int mode, float ph, uint seed, float t, float along) {
  // Real neon is steady to the eye. 'hum' = an old tube's slow gas drift (±2 %, well below the frame rate so it never
  // aliases into shimmer); 'buzz' = a tired tube that, every ~10–25 s, stutters 2–3 times in a third of a second
  // and settles again; 'pulse' = slow breathing (installations, conduits).
  if (mode == 1) return 1.0 + 0.02 * sin(t * (0.35 + 0.25 * ph) + ph * 6.2832 + along * 0.4);
  if (mode == 2) {
    float period = 10.0 + 15.0 * ns_hash(ivec2(int(ph * 997.0), 3), seed);
    float w = t / period + ph;
    float k = floor(w);
    float local = fract(w) * period;                          // seconds since this window opened
    float fires = step(ns_hash(ivec2(int(k) & 65535, 5), seed), 0.6);
    float burst = fires * (1.0 - step(0.36, local));
    int step12 = int(local / 0.06);                           // 60 ms flicker steps inside the burst
    float dip = step(ns_hash(ivec2(step12, int(k) & 4095), seed + 11u), 0.45);
    return 1.0 - 0.6 * burst * dip;
  }
  if (mode == 3) return 0.8 + 0.2 * sin(t * 0.9 + ph * 6.2832);
  return 1.0;
}
// tube radiance (×intensity) and its coverage in .a
vec4 nb_tube(float dAxis, float rt, float px, vec3 glass, float ndv) {
  float re = max(rt, 0.9 * px);   // ≥ ~1 px wide: thin distant tubes don't crawl / sparkle as the train moves
  float e = rt / re;
  float x = dAxis / re;
  float aa = min(0.6, px / re);
  float cover = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, x);
  float ct = sqrt(max(1.0 - x * x, 0.0));
  float F = pow(1.0 - ct, 5.0);
  float core = exp(-x * x * 5.0);
  float path = 1.0 + 0.6 * (1.0 - ndv);
  vec3 body = glass * (1.4 + 2.2 * F) * path;
  vec3 hot = mix(glass, NB_CORE, 0.72) * core * 4.2;
  return vec4((body + hot) * e * cover, cover);
}
// light the tube throws on what is right behind it (panel / rails): inverse-distance tail, faded to 0 at 'range'
float nb_tail(float dAxis, float rt, float range) {
  float t = rt * 1.4;
  return t / (max(dAxis - rt, 0.0) + 0.5 * t) * (1.0 - smoothstep(range * 0.4, range, dAxis));
}
float nb_rrect(vec2 p, vec2 b, float r) { vec2 d = abs(p) - b + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
`;

// ---------------------------------------------------------------------------------------------------------------
// Signs: one InstancedMesh of unit planes. aNbRect = atlas rect (u, v, w, h), aNbCol = (outer glass rgb, intensity),
// aNbCol2 = (secondary rgb, glyph count), aNbMeta = (type, flicker code, phase, seed).
const SIGN_VHEAD = /* glsl */ `
attribute vec4 aNbRect;
attribute vec4 aNbCol;
attribute vec4 aNbCol2;
attribute vec4 aNbMeta;
varying vec2 vNbUv;
flat varying vec2 vNbSize;
flat varying vec4 vNbRect;
flat varying vec4 vNbCol;
flat varying vec4 vNbCol2;
flat varying vec4 vNbMeta;
`;
const SIGN_VBODY = /* glsl */ `
#ifdef USE_INSTANCING
  vNbSize = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
#else
  vNbSize = vec2(1.0);
#endif
  vNbUv = uv; vNbRect = aNbRect; vNbCol = aNbCol; vNbCol2 = aNbCol2; vNbMeta = aNbMeta;
`;
const SIGN_FHEAD = /* glsl */ `
varying vec2 vNbUv;
flat varying vec2 vNbSize;
flat varying vec4 vNbRect;
flat varying vec4 vNbCol;
flat varying vec4 vNbCol2;
flat varying vec4 vNbMeta;
uniform sampler2D uNbAtlas;
uniform vec3 uNbAtlasInfo;   // size (texels), SDF range (texels), tube half width (texels)
vec3 nbEm = vec3(0.0);
vec3 nbAlb = vec3(0.02);
float nbRough = 0.4;
float nbMetal = 0.3;
${NB_COMMON_GLSL}
// (thin, heavy) signed distances in texels, sampled with explicit gradients (seamless when the strip scrolls)
vec2 nb_sdf(vec2 auv, vec2 gx, vec2 gy) { return (textureGrad(uNbAtlas, auv, gx, gy).rg - 0.5) * 2.0 * uNbAtlasInfo.y; }
void nb_sign() {
  vec2 S = vNbSize;
  vec2 q = (vNbUv - 0.5) * S;
  float px = max(length(fwidth(q)) * 0.7071, 1e-4);
  int type = int(vNbMeta.x + 0.5);
  int fl = int(vNbMeta.y + 0.5);
  float ph = vNbMeta.z;
  uint seed = uint(vNbMeta.w + 0.5);
  vec3 c1 = vNbCol.rgb, c2 = vNbCol2.rgb;
  float I = vNbCol.w;
  float n = max(vNbCol2.w, 1.0);
  vec3 V = normalize(cameraPosition - nsWorldPos);
  float ndv = abs(dot(normalize(nsWorldNormal), V));
  float mn = min(S.x, S.y);

  // fit the atlas rect inside the margins (keeping the glyph aspect); telemetry strips fill and scroll
  float marg = type == 4 ? 0.06 * S.y : 0.13 * mn;
  vec2 C = max(S - 2.0 * marg, vec2(0.05));
  vec2 tex = vNbRect.zw * uNbAtlasInfo.x;
  float ra = tex.x / tex.y;
  vec2 cs = type == 4 ? vec2(C.y * ra, C.y) : (C.x / C.y > ra ? vec2(C.y * ra, C.y) : vec2(C.x, C.x / ra));
  vec2 t = q / cs + 0.5;
  if (type == 4) t.x = q.x / cs.x + uTime * (0.04 + 0.05 * fract(ph * 7.0)) + ph;
  vec2 tc = clamp(t, 0.0, 1.0);
  if (type == 4) tc.x = fract(t.x);
  vec2 auv = vNbRect.xy + vec2(tc.x, 1.0 - tc.y) * vNbRect.zw;
  vec2 dt = vec2(1.0, -1.0) * vNbRect.zw;
  vec2 gx = dFdx(t) * dt, gy = dFdy(t) * dt;
  float mpt = cs.y / tex.y;                                    // metres per atlas texel
  float outside = type == 4 ? abs(t.y - tc.y) * cs.y : length((t - tc) * cs);
  vec2 sd = nb_sdf(auv, gx, gy) * mpt + outside;
  float rt = uNbAtlasInfo.z * mpt;
  float dAxis = max(sd.x + rt, 0.0);

  // which letter we are in (buzzing tubes fail one letter at a time)
  float letter = type <= 1 ? floor((1.0 - tc.y) * n) : floor(tc.x * n);
  float along = (type <= 1 ? q.y : q.x) * 9.0;
  float fk = nb_flicker(fl, ph, seed + uint(letter) * 7919u, uTime, along);
  float fb = nb_flicker(fl == 2 ? 1 : fl, ph + 0.37, seed + 99u, uTime, along);

  float panel = nb_rrect(q, S * 0.5, 0.06 * mn);
  float rB = 0.011 + 0.004 * mn;
  float dB = abs(panel + 0.05 * mn + rB);                     // border tube inset from the panel edge
  vec4 tube = nb_tube(dAxis, rt, px, c1, ndv);
  vec4 border = nb_tube(dB, rB, px, c2, ndv);
  vec3 tailCol = (c1 * nb_tail(dAxis, rt, 0.25 * mn) * fk + c2 * nb_tail(dB, rB, 0.2 * mn) * 0.6 * fb);

  vec3 glassOff = c1 * 0.05 + 0.035;                         // unlit glass tube: pale tinted glass
  if (type == 0 || type == 2 || type == 5) {
    // dark enamelled steel panel, lit by its own tubes from a few cm away
    nbAlb = vec3(0.022, 0.02, 0.024);
    nbRough = 0.45; nbMetal = 0.5;
    nbEm = tailCol * I * 0.09;
    nbEm += tube.rgb * I * fk + border.rgb * I * 0.8 * fb;
    nbAlb = mix(nbAlb, glassOff, max(tube.a, border.a));
    if (type == 5) {
      // chasing incandescent bulbs around the marquee edge (2700 K)
      float pitch = 0.16 + 0.04 * mn;
      vec2 bq = q;
      float per = 2.0 * (S.x + S.y);
      float s = (abs(bq.y) > S.y * 0.5 - 0.09 * mn ? bq.x + (bq.y > 0.0 ? 0.0 : per * 0.5) : bq.y + (bq.x > 0.0 ? per * 0.25 : per * 0.75));
      float id = floor(s / pitch);
      vec2 cell = vec2(fract(s / pitch) - 0.5, 0.0) * pitch;
      float ring = abs(panel + 0.09 * mn);
      float bulb = 1.0 - smoothstep(0.022 - px, 0.022 + px, length(vec2(cell.x, ring)));
      float on = step(mod(id - floor(uTime * 7.0), 3.0), 0.5);
      nbEm += vec3(1.0, 0.62, 0.3) * bulb * (0.4 + 9.0 * on) * I;
      nbAlb = mix(nbAlb, vec3(0.35, 0.3, 0.25), bulb);
    }
  } else if (type == 1) {
    // light box: opal acrylic lit by fluorescent tubes inside (soft bands), heavy letters painted on it
    float bands = 0.82 + 0.18 * cos(q.y / max(S.y, 0.1) * 6.2832 * floor(1.0 + S.y * 0.8));
    vec3 box = mix(c2, vec3(1.0, 0.97, 0.92), 0.12) * I * 0.4 * bands * fb;
    float letterIn = 1.0 - smoothstep(-px, px, sd.y);
    float inner = 1.0 - smoothstep(-px, px, panel + 0.09 * mn);
    nbAlb = mix(vec3(0.5), vec3(0.025), letterIn);
    nbRough = 0.3; nbMetal = 0.0;
    nbEm = box * inner * (1.0 - letterIn) + c1 * letterIn * inner * I * 0.3 * fk;
    nbEm += border.rgb * I * fk;
    nbAlb = mix(nbAlb, glassOff, border.a);
  } else if (type == 3) {
    // skeleton letters on glass rails: no panel, only the tubes exist
    if (tube.a < 0.02) discard;
    nbAlb = glassOff; nbRough = 0.15; nbMetal = 0.0;
    nbEm = tube.rgb * I * fk;
  } else {
    // holographic telemetry strip: smoked glass, glyph fills with scanlines, thin tube-like sparkline
    float fill = 1.0 - smoothstep(-px, px, sd.y);
    float scan = 0.7 + 0.3 * step(0.5, fract(q.y / max(S.y, 0.1) * 40.0 - uTime * 0.7));
    vec3 hc = mix(c1, c2, 0.5 + 0.5 * sin(ndv * 5.0 + q.x * 0.4));
    float grid = (1.0 - smoothstep(0.0, px * 1.5, abs(fract(q.x * 2.0) - 0.5) * 0.5)) * 0.03;
    nbAlb = vec3(0.012); nbRough = 0.08; nbMetal = 0.0;
    nbEm = hc * (fill * 0.9 * scan + grid + 0.03) * I * fk + tube.rgb * 0.5 * I * fk;
    nbEm += border.rgb * 0.5 * I * fb;
  }
}
`;

export function makeNeonSignMaterial(atlas: NeonAtlas): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.3 });
  m.name = 'nb-signs';
  patchWorldMaterial(m, {
    spill: true, pools: true,
    vertexHead: SIGN_VHEAD,
    vertexBody: SIGN_VBODY,
    fragmentHead: SIGN_FHEAD,
    fragmentAfterMap: 'nb_sign(); diffuseColor.rgb = nbAlb;',
    fragmentRoughness: 'roughnessFactor = nbRough;',
    fragmentNormal: 'metalnessFactor = nbMetal;',
    fragmentEmissive: 'totalEmissiveRadiance += nbEm;',
    extraUniforms: {
      uNbAtlas: { value: atlas.tex },
      uNbAtlasInfo: { value: new THREE.Vector3(atlas.size, atlas.rangePx, atlas.tubePx) },
    },
    defines: { NB_SIGN: '1' },
  });
  return m;
}

// ---------------------------------------------------------------------------------------------------------------
// Brackets, transformer housings, glass rails, pedestals: one InstancedMesh of unit boxes.
const PIECE_VHEAD = /* glsl */ `
attribute vec4 aNbPiece;   // kind, tint rgb packed in yzw
attribute float aNbPieceI;
flat varying vec4 vNbPiece;
flat varying float vNbPieceI;
varying vec2 vNbPUv;
`;
const PIECE_VBODY = /* glsl */ `
vNbPiece = aNbPiece; vNbPieceI = aNbPieceI; vNbPUv = uv;
{
  // open sign cases: the faces a sign plane covers are collapsed to one point outside the clip volume
  int nbK = int(aNbPiece.x + 0.5);
  if ((nbK == ${PIECE.caseRim} && abs(normal.z) > 0.5) || (nbK == ${PIECE.caseBack} && normal.z > 0.5)) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;
const PIECE_FHEAD = /* glsl */ `
flat varying vec4 vNbPiece;
flat varying float vNbPieceI;
varying vec2 vNbPUv;
vec3 nbPEm = vec3(0.0);
float nbPRough = 0.5, nbPMetal = 0.6;
vec3 nbPAlb = vec3(0.03);
void nb_piece() {
  int kind = int(vNbPiece.x + 0.5);
  vec3 tint = vNbPiece.yzw;
  vec3 V = normalize(cameraPosition - nsWorldPos);
  float ndv = abs(dot(normalize(nsWorldNormal), V));
  if (kind == 0 || kind >= 4) { nbPAlb = vec3(0.03, 0.03, 0.032); nbPRough = 0.55; nbPMetal = 0.65; }
  else if (kind == 1) {
    // acrylic / glass mounting rail: edge-lit by the tubes right in front of it
    nbPAlb = vec3(0.02, 0.025, 0.03); nbPRough = 0.06; nbPMetal = 0.0;
    nbPEm = tint * vNbPieceI * (0.12 + 0.5 * pow(1.0 - ndv, 3.0));
  } else if (kind == 2) {
    // neon transformer housing, grey enamel with a tiny red pilot lamp
    nbPAlb = vec3(0.07, 0.072, 0.075); nbPRough = 0.7; nbPMetal = 0.2;
    float led = 1.0 - smoothstep(0.035, 0.05, length(vNbPUv - vec2(0.8, 0.82)));
    nbPEm = vec3(1.0, 0.08, 0.03) * led * 4.0;
  } else { nbPAlb = vec3(0.06, 0.06, 0.065); nbPRough = 0.8; nbPMetal = 0.1; }
}
`;

export function makeNeonPieceMaterial(): THREE.MeshStandardMaterial {
  // depth bias: backing pieces are pushed back by a few depth-buffer ulps so that, at any distance, a tie with a
  // sign face (skeleton letters in front of their glass rails, plane edges on the case rim) goes to the sign
  const m = new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.5, metalness: 0.6,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
  m.name = 'nb-pieces';
  patchWorldMaterial(m, {
    spill: true, pools: true, snowCap: 0.85,
    vertexHead: PIECE_VHEAD,
    vertexBody: PIECE_VBODY,
    fragmentHead: PIECE_FHEAD,
    // runs before the snow cap is mixed in? No: snow cap is applied in the same block before fragmentAfterMap,
    // so re-apply the cap on top of the piece albedo here.
    fragmentAfterMap: 'nb_piece(); diffuseColor.rgb = mix(nbPAlb, uSnowCapColor, nsSnow);',
    fragmentRoughness: 'roughnessFactor = mix(nbPRough, 0.9, nsSnow);',
    fragmentNormal: 'metalnessFactor = nbPMetal * (1.0 - nsSnow);',
    fragmentEmissive: 'totalEmissiveRadiance += nbPEm;',
    defines: { NB_PIECE: '1' },
  });
  return m;
}
