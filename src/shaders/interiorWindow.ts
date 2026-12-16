import * as THREE from 'three';
import { U } from '../core/uniforms';
import { BEND_GLSL } from '../core/track';

/**
 * Lit "fake interior" windows (three-fenestra imRoomBoxUV idea, procedural rooms instead of an atlas).
 * One material serves train compartments, chalets and the station; each window carries
 *   aWin     = (id, style, width, height)   style 0 compartment · 1 corridor · 2 chalet room · 3 station hall
 *   aTangent = direction of +uv.x in object space (window frame is built from normal + tangent)
 * Instanced use (chalets) adds aInst (per-house seed) so occupancy/curtains differ per house.
 * The view ray exits a virtual room box behind the glass; the exit face picks wall/floor/ceiling.
 */

const VERT = /* glsl */ `
#ifdef NS_BEND
${BEND_GLSL}
#endif
attribute vec4 aWin;
attribute vec3 aTangent;
#ifdef IM_INSTANCED
attribute float aInst;
#endif
varying vec2 vUv;
flat varying vec4 vWin;
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vT;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vWin = aWin;
  mat4 M = modelMatrix;
  #ifdef USE_INSTANCING
    M = modelMatrix * instanceMatrix;
  #endif
  #ifdef IM_INSTANCED
    vWin.x += aInst * 37.0;
  #endif
  vec4 wp = M * vec4(position, 1.0);
  vWorld = wp.xyz;
  vN = normalize(mat3(M) * normal);
  vT = normalize(mat3(M) * aTangent);
  vec4 bw = wp;
  #ifdef NS_BEND
    bw.xyz = ns_bend(wp.xyz);
  #endif
  vec4 mvPosition = viewMatrix * bw;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */ `
uniform vec3 uSkyHorizon;
uniform vec3 uSkyZenith;
uniform float uLampScale;
uniform float uOurId;
uniform float uTime;
varying vec2 vUv;
flat varying vec4 vWin;
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vT;
#include <fog_pars_fragment>

float wh(float id, float seed) { uint h = uint(int(id) + 65536) * 747796405u + uint(int(seed * 17.0)) * 2891336453u; h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u; h = (h >> 22u) ^ h; return float(h) / 4294967295.0; }

void main() {
  float id = floor(vWin.x + 0.5);
  float style = vWin.y;
  vec2 size = vWin.zw;
  bool comp = style < 0.5;
  bool corr = style > 0.5 && style < 1.5;
  bool house = style > 1.5 && style < 2.5;
  bool hall = style > 2.5;
  bool ours = comp && abs(id - uOurId) < 0.5;

  vec3 N = normalize(vN), T = normalize(vT), B = cross(N, T);
  vec3 V = normalize(vWorld - cameraPosition);
  vec3 r = vec3(dot(V, T), dot(V, B), -dot(V, N));
  vec3 p = vec3((vUv.x - 0.5) * size.x, (vUv.y - 0.5) * size.y, 0.0);

  float D = comp ? 1.95 : corr ? 0.78 : house ? 3.6 : 4.5;
  float RW = comp ? 3.75 : corr ? 9.0 : house ? 4.2 : 8.0;
  float bot = comp ? -1.3 : corr ? -1.35 : -1.0;
  float top = comp ? 0.95 : corr ? 0.95 : house ? 1.25 : 1.6;
  float rz = max(r.z, 1e-3);
  float tb = D / rz;
  float ts = ((r.x > 0.0 ? RW * 0.5 : -RW * 0.5) - p.x) / (abs(r.x) < 1e-4 ? 1e-4 : r.x);
  float tv = ((r.y > 0.0 ? top : bot) - p.y) / (abs(r.y) < 1e-4 ? 1e-4 : r.y);
  float t = min(tb, min(ts, tv));
  vec3 h = p + r * t;
  bool hitV = tv <= tb && tv <= ts;
  bool hitB = !hitV && tb <= ts;

  vec3 wood = house ? vec3(0.34, 0.2, 0.1) : vec3(0.30, 0.16, 0.085);
  vec3 cream = hall ? vec3(0.62, 0.58, 0.5) : vec3(0.62, 0.52, 0.40);
  vec3 floorC = comp || corr ? vec3(0.26, 0.06, 0.05) : vec3(0.22, 0.14, 0.08);
  vec3 base;
  if (hitV) {
    base = r.y > 0.0 ? cream * 0.85 : floorC;
  } else if (hitB) {
    base = house ? wood * (0.8 + 0.2 * step(0.5, fract(h.y * 3.2))) : (h.y < -0.15 ? wood : cream);
    vec2 q = abs(h.xy - vec2(comp ? 0.6 : (wh(id, 4.4) - 0.5) * 1.6, 0.25));
    float pic = step(max(q.x - 0.32, q.y - 0.22), 0.0);
    base = mix(base, wood * 0.55, pic * (comp || house ? 1.0 : 0.0));
    if (comp && h.y < -0.55 && h.x < 0.6) base = vec3(0.55, 0.5, 0.44);
    if (house && h.y < -0.45 && abs(h.x - 0.8 * (wh(id, 6.6) - 0.5)) < 0.6) base = vec3(0.28, 0.1, 0.06); // sofa / dresser
    if (hall && h.y < -0.6) base = wood * 0.7; // benches
  } else {
    base = house ? wood * 0.9 : wood;
  }

  float hL = wh(id, 3.71);
  vec3 lampPos = comp ? vec3(-1.25 + 0.5 * wh(id, 1.3), 0.35, 0.35)
               : corr ? vec3(0.0, 0.85, 0.4)
               : house ? vec3((wh(id, 2.9) - 0.5) * 2.0, 0.6, 1.2 + wh(id, 1.9))
               : vec3(0.0, 1.4, 2.0);
  float dl = length(h - lampPos);
  float lamp = 0.35 + (hall ? 3.0 : 2.4) / (1.0 + dl * dl * (house ? 0.5 : 1.6));
  float occupied = ours ? 1.0 : step(house ? 0.28 : hall ? 0.0 : 0.17, hL);
  float bright = mix(0.05, 0.85 + 0.45 * wh(id, 5.43), occupied) * uLampScale;
  vec3 tungsten = hall ? vec3(1.0, 0.72, 0.42) : vec3(1.0, 0.58, 0.28);
  // a fire's flicker in some chalets
  if (house && wh(id, 9.9) > 0.6) bright *= 0.9 + 0.1 * sin(uTime * 7.0 + id) * sin(uTime * 3.1 + id * 2.0);
  vec3 col = base * tungsten * lamp * bright;
  col *= mix(1.0, 0.65, clamp(h.z / D, 0.0, 1.0));

  float cw = comp ? 0.1 + 0.22 * wh(id, 7.1) : house ? 0.08 + 0.18 * wh(id, 7.7) : 0.0;
  float curtain = step(vUv.x, cw) + step(1.0 - cw, vUv.x);
  float blind = comp && !ours && wh(id, 8.3) > 0.72 ? step(1.0 - 0.35 - 0.4 * wh(id, 2.2), vUv.y) : 0.0;
  vec3 fabric = house ? vec3(0.75, 0.68, 0.55) : vec3(0.42, 0.09, 0.06);
  fabric *= 0.75 + 0.25 * sin(vUv.x * 120.0);
  col = mix(col, fabric * tungsten * 1.6 * bright, clamp(curtain, 0.0, 1.0));
  col = mix(col, vec3(0.9, 0.7, 0.45) * tungsten * 1.4 * bright, blind);
  // muntins on chalet windows (2x2 panes)
  if (house) {
    vec2 g = abs(fract(vUv * vec2(2.0, 2.0)) - 0.5);
    float mun = 1.0 - smoothstep(0.46, 0.49, max(g.x, g.y));
    col = mix(vec3(0.03, 0.025, 0.02), col, mun);
  }

  float fres = pow(1.0 - abs(dot(V, N)), 5.0);
  col = mix(col, mix(uSkyHorizon, uSkyZenith, 0.4) * 0.9, clamp(fres * 0.8 + 0.04, 0.0, 1.0));
  col += vec3(0.08, 0.09, 0.1) * smoothstep(0.25, 0.0, vUv.y) * bright;
  // snow crusted on the lower sill of exterior windows
  float sill = smoothstep(0.1 + 0.05 * sin(vUv.x * 40.0 + id), 0.0, vUv.y) * (house ? 1.0 : 0.5);
  col = mix(col, vec3(0.55, 0.6, 0.7) + tungsten * 0.15 * bright, sill * 0.85);
  vec2 e = min(vUv, 1.0 - vUv) * size;
  float frame = 1.0 - smoothstep(0.035, 0.05, min(e.x, e.y));
  col = mix(col, vec3(0.025, 0.022, 0.02), frame);
  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
}`;

export function makeInteriorWindowMaterial(instanced: boolean, ourId = -1, bend = true): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uLampScale: { value: 1.6 }, uOurId: { value: ourId } }]),
    defines: { ...(instanced ? { IM_INSTANCED: '' } : {}), ...(bend ? { NS_BEND: '' } : {}) },
    fog: true,
  });
  m.uniforms.uSkyHorizon = U.uSkyHorizon;
  m.uniforms.uSkyZenith = U.uSkyZenith;
  m.uniforms.uTime = U.uTime;
  m.uniforms.uBend = U.uBend;
  return m;
}

/** A window plane facing `normal` (object space), with aWin/aTangent filled. */
export function windowPlane(
  w: number, h: number, center: THREE.Vector3, facing: 'px' | 'nx' | 'pz' | 'nz', id: number, style: number,
): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  const rot = { px: Math.PI / 2, nx: -Math.PI / 2, pz: 0, nz: Math.PI }[facing];
  g.rotateY(rot);
  g.translate(center.x, center.y, center.z);
  const tangent = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), rot);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 4), t = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a.set([id, style, w, h], i * 4);
    t.set([tangent.x, tangent.y, tangent.z], i * 3);
  }
  g.setAttribute('aWin', new THREE.BufferAttribute(a, 4));
  g.setAttribute('aTangent', new THREE.BufferAttribute(t, 3));
  return g;
}
