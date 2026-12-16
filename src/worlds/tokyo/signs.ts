import * as THREE from 'three';
import { patchWorldMaterial } from '../../systems/patches';
import { NEON_GLSL } from './common';
import { ATLAS_N, buildGlyphAtlas } from './glyphs';

/**
 * Neon signage: one instanced plane (base at y = 0, facing +z, double-sided; the back face un-mirrors the text).
 * aI = (seed, type, glyph count, intensity), aJ = (neon index, flicker, inverse background, -)
 * type 0 vertical kanji blade sign · 1 horizontal kanji board · 2 animated holo screen · 3 chevron/stripe neon
 */
export function makeSignGeometry(): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
}

const VERT_HEAD = /* glsl */ `
attribute vec4 aI;
attribute vec4 aJ;
varying vec2 vTkUv;
varying vec2 vTkSz;
varying vec4 vTkA;
varying vec4 vTkB;
`;
const VERT_BODY = /* glsl */ `
#ifdef USE_INSTANCING
  vTkSz = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
#else
  vTkSz = vec2(1.0);
#endif
  vTkUv = uv; vTkA = aI; vTkB = aJ;
`;
const FRAG_HEAD = /* glsl */ `
varying vec2 vTkUv;
varying vec2 vTkSz;
varying vec4 vTkA;
varying vec4 vTkB;
uniform sampler2D uTkAtlas;
vec3 tkEm = vec3(0.0);
${NEON_GLSL}
float tk_glyph(vec2 g, uint seed, int idx) {
  float gi = floor(ns_hash(ivec2(idx + 4096, 17), seed) * ${(ATLAS_N * ATLAS_N).toFixed(1)});
  float gx = mod(gi, ${ATLAS_N.toFixed(1)}), gy = floor(gi / ${ATLAS_N.toFixed(1)});
  g = (g - 0.5) / 0.86 + 0.5;
  if (any(lessThan(g, vec2(0.0))) || any(greaterThan(g, vec2(1.0)))) return 0.0;
  vec2 a = vec2((gx + g.x) / ${ATLAS_N.toFixed(1)}, 1.0 - (gy + g.y) / ${ATLAS_N.toFixed(1)});
  return texture2D(uTkAtlas, a).r;
}
void tk_sign() {
  vec2 uv = vTkUv;
  if (!gl_FrontFacing) uv.x = 1.0 - uv.x;
  uint seed = uint(vTkA.x + 0.5);
  int type = int(vTkA.y + 0.5);
  float n = max(vTkA.z, 1.0);
  float k = vTkA.w;
  vec3 c = tk_neon(int(vTkB.x));
  vec3 c2 = tk_neon(int(vTkB.x) + 2 + int(seed % 3u));
  bool inv = vTkB.z > 0.5;
  vec2 S = vTkSz;
  float edge = min(min(uv.x * S.x, (1.0 - uv.x) * S.x), min(uv.y * S.y, (1.0 - uv.y) * S.y));
  float tube = 1.0 - smoothstep(0.03, 0.07, abs(edge - 0.12));
  // flicker: a failing tube stutters, the rest breathe very slightly
  float fl = 1.0;
  if (vTkB.y > 0.5) {
    float tb = floor(uTime * 9.0);
    fl = step(0.18, ns_hash(ivec2(int(tb) & 65535, 3), seed)) * (0.6 + 0.4 * step(0.5, ns_hash(ivec2(int(floor(uTime * 0.4)) & 65535, 5), seed)));
  }
  fl *= 0.92 + 0.08 * sin(uTime * 2.0 + float(seed & 31u));
  vec3 em = vec3(0.0);
  if (type == 0 || type == 1) {
    float along = type == 0 ? (1.0 - uv.y) * n : uv.x * n;
    vec2 g = type == 0 ? vec2(uv.x, fract(along)) : vec2(fract(along), 1.0 - uv.y);
    // glyph cell aspect correction (cells are square when the sign is sized n:1)
    float gl = tk_glyph(g, seed, int(floor(along)));
    float bg = inv ? 0.45 : 0.035;
    vec3 body = inv ? mix(c * bg, vec3(0.02), gl) : c * gl * 1.2 + c * bg;
    em = body + c2 * tube * 0.9;
  } else if (type == 2) {
    // holo screen: drifting colour fields, scanlines, a big glyph pulsing in and out
    float t = uTime * 0.15 + float(seed & 255u);
    float f = ns_fbm(uv * vec2(2.0, 3.0) + vec2(t, -t * 0.7), seed, 3);
    vec3 col = mix(c, c2, smoothstep(0.35, 0.65, f));
    float scan = 0.8 + 0.2 * step(0.5, fract(uv.y * S.y * 2.5 - uTime * 0.6));
    float big = tk_glyph(vec2((uv.x - 0.5) * S.x / S.y + 0.5, 1.0 - uv.y), seed + uint(floor(uTime * 0.25)), 0);
    float wipe = smoothstep(0.0, 0.3, sin(uTime * 0.9 + float(seed & 15u)));
    em = col * (0.45 + 0.55 * f) * scan + vec3(1.0) * big * wipe * 0.8;
  } else {
    // neon chevrons / bars
    float st = step(0.5, fract(uv.x * S.x * 0.35 + abs(uv.y - 0.5) * S.y * 0.35 - uTime * 0.8));
    em = c * st * 0.9 + c2 * tube;
  }
  tkEm = em * k * fl;
}
`;

export function makeSignMaterial(): THREE.MeshStandardMaterial {
  const atlas = buildGlyphAtlas();
  const m = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.35, metalness: 0.0, side: THREE.DoubleSide });
  patchWorldMaterial(m, {
    spill: false, pools: false,
    vertexHead: VERT_HEAD,
    vertexBody: VERT_BODY,
    fragmentHead: FRAG_HEAD,
    fragmentAfterMap: 'tk_sign(); diffuseColor.rgb = vec3(0.012);',
    fragmentEmissive: 'totalEmissiveRadiance += tkEm;',
    extraUniforms: { uTkAtlas: { value: atlas } },
  });
  return m;
}
