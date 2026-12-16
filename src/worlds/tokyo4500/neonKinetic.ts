import * as THREE from 'three';
import { U } from '../../core/uniforms';
import { BEND_GLSL } from '../../core/track';
import { BEND_PROJECT } from '../../systems/patches';
import { NOISE_GLSL } from '../../shaders/chunks';

/**
 * Kinetic light installations (Nonotak-style, after codevember-2026/08): a rotating neon tesseract (16 vertices /
 * 32 bars, 4D rotation XW + coupled YW/ZW, 4 s hold + 6 s quintic moves, 45° per move) and nested square
 * light-frames turning out of phase. Endpoints are computed on the GPU; blinking uses the reference's per-edge
 * hashed envelope (integer PCG). Frosted bars: near-white core where the view meets the bar head-on, saturated
 * toward the silhouette; sub-pixel bars widened to ~1 px with conserved energy.
 */
// ---------------------------------------------------------------------------------------------------------------
// Kinetic installations (Nonotak-style): one InstancedMesh of open cylinders; every instance is one light bar whose
// endpoints are computed on the GPU from a 4D rotation (tesseract) or nested rotating light-frames.
// aNbK0 = (vertex a, vertex b, kind 0 tesseract | 1 frames, edge index), aNbK1 = (centre xyz scroll-local, size),
// aNbK2 = (rgb, intensity), aNbK3 = (phase, yaw, bar radius, seed)
const KIN_VHEAD = /* glsl */ `
attribute vec4 aNbK0;
attribute vec4 aNbK1;
attribute vec4 aNbK2;
attribute vec4 aNbK3;
uniform float uTime;
varying vec3 vNbKN;
varying vec3 vNbKW;
flat varying vec4 vNbKCol;
flat varying float vNbKBlink;
varying float vNbKE;
varying float vNbKDist;
${NOISE_GLSL}
float nb_ease(float x) { x = clamp(x, 0.0, 1.0); return x * x * x * (x * (x * 6.0 - 15.0) + 10.0); }
// 4 s hold + 6 s quintic move, 45° per move (codevember 08 'inside out' pacing)
float nb_travel(float t) { float c = floor(t / 10.0); return (c + nb_ease((t - c * 10.0 - 4.0) / 6.0)) * 0.7853982; }
vec2 nb_rot(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }
vec3 nb_kvert(float idx, int kind, float t, float ph) {
  int i = int(idx + 0.5);
  if (kind == 0) {
    vec4 p = vec4((i & 1) != 0 ? 1.0 : -1.0, (i & 2) != 0 ? 1.0 : -1.0, (i & 4) != 0 ? 1.0 : -1.0, (i & 8) != 0 ? 1.0 : -1.0);
    float a = nb_travel(t + ph * 10.0);
    p.xw = nb_rot(p.xw, a);
    p.yw = nb_rot(p.yw, sin(a * 0.5 + ph * 6.2832) * 0.48);
    p.zw = nb_rot(p.zw, sin(a) * 0.23);
    float f = (1.45 * 2.6) / (3.6 - p.w);
    return p.xyz * f * 0.42;
  }
  // nested square light-frames: square k (0..5), corner c; each frame turns about its own axis, out of phase
  int k = i / 4, c = i - k * 4;
  vec2 cr = vec2(c == 0 || c == 3 ? -1.0 : 1.0, c < 2 ? -1.0 : 1.0);
  float s = 1.0 - 0.15 * float(k);
  float a = nb_travel(t * 0.8 + float(k) * 0.9 + ph * 10.0) * (k % 2 == 0 ? 1.0 : -1.0);
  vec3 p = vec3(cr * s, 0.0);
  p.xz = nb_rot(p.xz, a);
  p.xy = nb_rot(p.xy, a * 0.25);
  return p;
}
float nb_rand(int a, int b) {
  return ns_hash(ivec2(a, b), 913u);
}
float nb_blink(int edge, float t) {
  float period = 2.1 + nb_rand(edge, 1) * 3.7;
  float clock = t + nb_rand(edge, 2) * period;
  float cyc = floor(clock / period), phs = clock - cyc * period;
  int ci = int(cyc) & 65535;
  float dur = period * (0.25 + nb_rand(edge + 64, ci) * 0.3);
  float st = 0.15 + nb_rand(edge + 128, ci) * (period - dur - 0.3);
  return 1.0 - smoothstep(st, st + 0.06, phs) * (1.0 - smoothstep(st + dur - 0.1, st + dur, phs));
}
`;
const KIN_BEGIN = /* glsl */ `
  int nbKind = int(aNbK0.z + 0.5);
  float nbT = uTime;
  vec3 nbA = nb_kvert(aNbK0.x, nbKind, nbT, aNbK3.x);
  vec3 nbB = nb_kvert(aNbK0.y, nbKind, nbT, aNbK3.x);
  float cy = cos(aNbK3.y + nbT * 0.05), sy = sin(aNbK3.y + nbT * 0.05);
  nbA.xz = mat2(cy, sy, -sy, cy) * nbA.xz; nbB.xz = mat2(cy, sy, -sy, cy) * nbB.xz;
  nbA = aNbK1.xyz + nbA * aNbK1.w; nbB = aNbK1.xyz + nbB * aNbK1.w;
  vec3 nbAx = nbB - nbA;
  float nbL = max(length(nbAx), 1e-4);
  vec3 nbY = nbAx / nbL;
  vec3 nbX = normalize(cross(nbY, abs(nbY.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 nbZ = cross(nbX, nbY);
  // widen sub-pixel bars to ~1 px (energy conserved in the fragment)
  vec3 nbMid = (modelMatrix * vec4(0.5 * (nbA + nbB), 1.0)).xyz;
  float nbDist = length(cameraPosition - nbMid);
  float nbR = aNbK3.z;
  float nbRe = max(nbR, nbDist * 0.0011);
  vNbKE = nbR / nbRe;
  float nbExt = nbRe * 1.2;                                 // bars overlap at the joints
  vec3 transformed = mix(nbA - nbY * nbExt, nbB + nbY * nbExt, position.y + 0.5) + (nbX * position.x + nbZ * position.z) * nbRe;
  vNbKN = mat3(modelMatrix) * (nbX * normal.x + nbZ * normal.z);
  vNbKCol = aNbK2;
  vNbKBlink = mix(1.0, nb_blink(int(aNbK0.w + 0.5) + int(aNbK3.w) * 32, nbT * 1.6), 0.85);
`;

export function makeKineticMaterial(): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true });
  m.name = 'nb-kinetic';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uBend: U.uBend, uTime: U.uTime });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + BEND_GLSL + KIN_VHEAD)
      .replace('#include <begin_vertex>', KIN_BEGIN)
      .replace('#include <project_vertex>', BEND_PROJECT + '\n  vNbKW = nsBW.xyz; vNbKDist = length(mvPosition.xyz);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vNbKN;
varying vec3 vNbKW;
flat varying vec4 vNbKCol;
flat varying float vNbKBlink;
varying float vNbKE;
varying float vNbKDist;
const vec3 NB_CORE = vec3(1.0, 0.98, 0.95);`)
      .replace('#include <opaque_fragment>', `{
  vec3 V = normalize(cameraPosition - vNbKW);
  float ndv = abs(dot(normalize(vNbKN), V));
  // frosted light bar: hot centre line where the view meets the bar head-on, saturated toward the silhouette
  float core = pow(ndv, 9.0);
  float F = pow(1.0 - ndv, 3.0);
  vec3 c = vNbKCol.rgb;
  float I = vNbKCol.w * vNbKBlink * vNbKE;
  vec3 lit = (mix(c, NB_CORE, 0.7 * core) * (0.9 + 4.5 * core) + c * 1.6 * F) * I;
  vec3 off = (c * 0.04 + 0.03) * (0.4 + 0.6 * ndv) * (1.0 - vNbKBlink);
  gl_FragColor = vec4(min(lit + off, vec3(80.0)), 1.0);
}`);
  };
  m.customProgramCacheKey = () => 'nb-kinetic';
  return m;
}

/** Open cylinder of radius 1 / height 1 (y ∈ [−0.5, 0.5]); positions are rebuilt per bar in the vertex shader. */
export function makeKineticGeometry(radial = 8): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(1, 1, 1, radial, 1, true);
}
