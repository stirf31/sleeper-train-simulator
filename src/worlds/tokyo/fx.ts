import * as THREE from 'three';
import { U } from '../../core/uniforms';
import { BEND_GLSL } from '../../core/track';
import { BEND_PROJECT } from '../../systems/patches';
import { NOISE_GLSL } from '../../shaders/chunks';
import { AERIAL_GLSL, AERIAL_UNIFORMS } from '../../shaders/aerial';
import { NEON_GLSL } from './common';

/**
 * Additive light volumes (no depth write): holographic lattices, street steam, searchlight / Dyson beams.
 * Bent with the line; instead of fog-to-sky (wrong for additive light) they fade by the aerial fog factor.
 * aI = (seed, kind-specific, intensity, neon index), aJ = (-)
 */
export type FxKind = 'lattice' | 'steam' | 'beam';

const COMMON_V = /* glsl */ `
attribute vec4 aI;
attribute vec4 aJ;
varying vec3 vTkL;
varying vec3 vTkS;
varying vec4 vTkA;
varying vec3 vTkView;
varying vec3 vTkN;
varying float vTkDist;
`;

const FRAG: Record<FxKind, string> = {
  lattice: /* glsl */ `
  // a volumetric grid of light: lines every ~cell metres on each face, slow vertical pulses travelling up
  float cell = 6.0 + 6.0 * fract(vTkA.x * 0.137);
  vec3 q = vTkL / cell;
  vec3 g = abs(fract(q) - 0.5);
  vec3 w = fwidth(q) * 1.2 + 0.015;
  vec3 ln = 1.0 - smoothstep(vec3(0.0), w, 0.5 - g);
  float lines = max(max(ln.x * ln.y, ln.y * ln.z), ln.x * ln.z);
  float faceGrid = max(max(ln.x, ln.y), ln.z);
  float pulse = pow(0.5 + 0.5 * sin(vTkL.y * 0.05 - uTime * 1.2 + vTkA.x), 6.0);
  float breathe = 0.6 + 0.4 * sin(uTime * 0.5 + vTkA.x);
  vec3 c = tk_neon(int(vTkA.w));
  float a = (faceGrid * 0.06 + lines * 0.9) * breathe + pulse * 0.12 * faceGrid;
  // fade the volume out toward its base so it hovers rather than sits
  a *= smoothstep(0.0, 0.35, vTkL.y / vTkS.y);
  col = c * a * vTkA.z;
  `,
  steam: /* glsl */ `
  // soft rising plume: scrolling noise, fades at the edges and with height
  vec2 p = vec2((vTkL.x + vTkL.z) / vTkS.x - 0.5, vTkL.y / vTkS.y);
  float n = ns_fbm(vec2(p.x * 2.5, p.y * 2.0 - uTime * 0.35) + vTkA.x, uint(vTkA.x + 0.5) + 3u, 3);
  float shape = smoothstep(0.5, 0.1, abs(p.x - 0.5) * (1.3 - 0.6 * p.y)) * smoothstep(0.0, 0.15, p.y) * smoothstep(1.0, 0.45, p.y);
  float a = shape * smoothstep(0.3, 0.75, n);
  col = vec3(0.32, 0.26, 0.4) * a * vTkA.z;
  `,
  beam: /* glsl */ `
  // a light column: bright core, soft fresnel edges, fading with height (into the cloud deck)
  float edge = abs(dot(normalize(vTkN), normalize(vTkView)));
  float core = pow(edge, 2.5);
  float h = vTkL.y / vTkS.y;
  float flow = 0.75 + 0.25 * sin(vTkL.y * 0.012 - uTime * 2.0 + vTkA.x);
  vec3 c = tk_neon(int(vTkA.w));
  col = c * core * flow * vTkA.z * mix(1.0, 0.25, h) * smoothstep(0.0, 0.02, h);
  `,
};

export function makeFxMaterial(kind: FxKind): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    side: kind === 'beam' ? THREE.FrontSide : THREE.DoubleSide, fog: false,
  });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uBend: U.uBend, uTime: U.uTime, ...AERIAL_UNIFORMS });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + BEND_GLSL + COMMON_V)
      .replace('#include <project_vertex>', `${BEND_PROJECT}
  {
#ifdef USE_INSTANCING
    vTkS = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
    vTkN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
#else
    vTkS = vec3(1.0);
    vTkN = normalize(mat3(modelMatrix) * normal);
#endif
    vTkL = (position + vec3(${kind === 'beam' ? '0.0, 0.0, 0.0' : '0.5, 0.0, 0.5'})) * vTkS;
    vTkA = aI;
    vTkView = cameraPosition - nsBW.xyz;
    vTkDist = length(mvPosition.xyz);
  }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
varying vec3 vTkL;
varying vec3 vTkS;
varying vec4 vTkA;
varying vec3 vTkView;
varying vec3 vTkN;
varying float vTkDist;
${NOISE_GLSL}
${NEON_GLSL}
${AERIAL_GLSL}`)
      .replace('#include <opaque_fragment>', `{
  vec3 col = vec3(0.0);
  ${FRAG[kind]}
  col *= 1.0 - ns_fogFactor(vTkDist);
  gl_FragColor = vec4(min(col, vec3(60.0)), 1.0);
}`);
  };
  m.customProgramCacheKey = () => 'tk-fx-' + kind;
  return m;
}

/** Lattice / steam use a unit box / crossed quads with base at y = 0; beams an open cylinder of radius 1. */
export function makeFxGeometry(kind: FxKind): THREE.BufferGeometry {
  if (kind === 'lattice') return new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  if (kind === 'beam') return new THREE.CylinderGeometry(0.35, 1, 1, 14, 1, true).translate(0, 0.5, 0);
  const a = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const b = a.clone().rotateY(Math.PI / 2);
  const g = new THREE.BufferGeometry();
  const pa = a.getAttribute('position').array as Float32Array, pb = b.getAttribute('position').array as Float32Array;
  const pos = new Float32Array(pa.length + pb.length); pos.set(pa); pos.set(pb, pa.length);
  const na = a.getAttribute('normal').array as Float32Array, nb = b.getAttribute('normal').array as Float32Array;
  const nrm = new Float32Array(na.length + nb.length); nrm.set(na); nrm.set(nb, na.length);
  const ia = Array.from(a.getIndex()!.array);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setIndex([...ia, ...ia.map((i) => i + pa.length / 3)]);
  return g;
}
