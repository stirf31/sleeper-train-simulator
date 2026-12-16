import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { patchWorldMaterial } from '../../systems/patches';

/**
 * Animatronic storefront mascot: a giant chrome-and-lacquer robot maneki-neko (a traditional folk motif, rebuilt as
 * Kardashev-era machinery) on a cantilevered bracket, beckoning with a jointed arm. One InstancedMesh: every vertex
 * carries a part id (aMkPart); the vertex shader swings the arm about the shoulder (and nods the head) per
 * instance phase, so all cats animate in a single draw call. Authored 1 unit ≈ 1 m, base at y = 0, facing +z.
 */
const P = { plinth: 0, body: 1, arm: 2, eyes: 3, coin: 4, collar: 5, head: 6, chrome: 7 } as const;

function tag(g: THREE.BufferGeometry, part: number) {
  const n = g.attributes.position.count;
  g.setAttribute('aMkPart', new THREE.BufferAttribute(new Float32Array(n).fill(part), 1));
  g.deleteAttribute('uv');
  return g;
}

export function makeCatGeometry(seg = 14): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, p: number) => parts.push(tag(g.toNonIndexed(), p));
  // bracket + plinth with an LED band
  add(new THREE.BoxGeometry(1.3, 0.18, 1.1).translate(0, 0.09, 0), P.plinth);
  add(new THREE.BoxGeometry(1.34, 0.05, 1.14).translate(0, 0.2, 0), P.collar);
  add(new THREE.BoxGeometry(0.2, 0.9, 1.6).translate(0, -0.45, -0.7), P.chrome);
  // body: a squat lacquered egg, chrome belly plate
  add(new THREE.SphereGeometry(0.5, seg, seg).scale(1, 1.05, 0.85).translate(0, 0.72, 0), P.body);
  add(new THREE.SphereGeometry(0.32, seg, seg).scale(1, 1.1, 0.5).translate(0, 0.66, 0.26), P.chrome);
  // head with ears, eyes, muzzle
  add(new THREE.SphereGeometry(0.42, seg, seg).scale(1.12, 0.95, 0.95).translate(0, 1.48, 0.02), P.head);
  for (const s of [-1, 1]) {
    add(new THREE.ConeGeometry(0.15, 0.32, 4).rotateY(Math.PI / 4).translate(s * 0.26, 1.88, -0.02), P.head);
    add(new THREE.SphereGeometry(0.085, 10, 8).scale(1, 1.25, 0.5).translate(s * 0.17, 1.52, 0.38), P.eyes);
    add(new THREE.CylinderGeometry(0.004, 0.004, 0.36, 3).rotateZ(Math.PI / 2 + s * 0.15).translate(s * 0.33, 1.38, 0.38), P.chrome);
  }
  add(new THREE.SphereGeometry(0.07, 8, 6).translate(0, 1.38, 0.43), P.collar);
  // collar with a bell, koban coin held in the left paw
  add(new THREE.TorusGeometry(0.33, 0.045, 6, seg * 2).rotateX(Math.PI / 2).translate(0, 1.12, 0.02), P.collar);
  add(new THREE.SphereGeometry(0.08, 10, 8).translate(0, 1.04, 0.33), P.coin);
  add(new THREE.SphereGeometry(0.15, 10, 8).translate(-0.33, 0.78, 0.36), P.body);
  add(new THREE.CylinderGeometry(0.22, 0.22, 0.04, 20).scale(0.75, 1, 1.2).rotateX(Math.PI / 2).translate(-0.3, 0.72, 0.42), P.coin);
  // the beckoning arm: upper arm + forearm + paw, pivot at the right shoulder (0.38, 1.0, 0.05)
  add(new THREE.CapsuleGeometry(0.11, 0.42, 4, 10).translate(0.38, 1.25, 0.05), P.arm);
  add(new THREE.SphereGeometry(0.16, 10, 8).translate(0.38, 1.55, 0.1), P.arm);
  add(new THREE.SphereGeometry(0.06, 6, 5).translate(0.38, 1.55, 0.25), P.arm);
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}

const VHEAD = /* glsl */ `
uniform float uTime;
attribute float aMkPart;
attribute vec4 aMk;            // phase, hue (0 white / 1 black / 2 gold lacquer), glow r, glow g packed
flat varying float vMkPart;
flat varying vec4 vMk;
mat3 mk_rx(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
`;
// beckon: the forearm swings forward and back ~1.1 s; the head nods gently out of phase
const SWING = /* glsl */ `
  vMkPart = aMkPart; vMk = aMk;
  float mkT = uTime * 5.7 + aMk.x * 6.2832;
  float mkA = -0.55 + 0.55 * sin(mkT);
  vec3 mkPivot = vec3(0.38, 1.0, 0.05);
  mat3 mkR = mat3(1.0);
  if (aMkPart > 1.5 && aMkPart < 2.5) mkR = mk_rx(mkA);
  else if ((aMkPart > 5.5 && aMkPart < 6.5) || (aMkPart > 2.5 && aMkPart < 3.5)) {
    mkR = mk_rx(0.06 * sin(mkT * 0.5 + 1.0)); mkPivot = vec3(0.0, 1.15, 0.0);
  }
`;

export function makeCatMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.1 });
  m.name = 'tk-mega-cats';
  patchWorldMaterial(m, {
    spill: true, pools: true, snowCap: 0.6,
    vertexHead: VHEAD,
    fragmentHead: /* glsl */ `
flat varying float vMkPart;
flat varying vec4 vMk;
vec3 mkEm = vec3(0.0); float mkRough = 0.3, mkMetal = 0.1;`,
    fragmentAfterMap: /* glsl */ `{
  int p = int(vMkPart + 0.5);
  vec3 lac = vMk.y < 0.5 ? vec3(0.92, 0.9, 0.86) : vMk.y < 1.5 ? vec3(0.04, 0.04, 0.05) : vec3(0.85, 0.62, 0.22);
  vec3 a = lac; mkRough = 0.22; mkMetal = vMk.y > 1.5 ? 0.9 : 0.05;
  vec3 glow = vec3(vMk.z, vMk.w, 1.0 - 0.5 * (vMk.z + vMk.w));
  if (p == 0) { a = vec3(0.05); mkRough = 0.6; mkMetal = 0.5; }
  else if (p == 7) { a = vec3(0.75, 0.77, 0.8); mkRough = 0.12; mkMetal = 1.0; }
  else if (p == 3) { a = vec3(0.02); mkEm = glow * 14.0 * (0.85 + 0.15 * sin(uTime * 1.7 + vMk.x * 9.0)); }
  else if (p == 4) { a = vec3(0.9, 0.68, 0.25); mkRough = 0.18; mkMetal = 1.0; mkEm = vec3(1.0, 0.72, 0.3) * 0.9; }
  else if (p == 5) { a = vec3(0.6, 0.05, 0.08); mkRough = 0.35; mkEm = glow * 2.2; }
  diffuseColor.rgb = mix(a, uSnowCapColor, nsSnow);
  // floodlit like a real storefront animatronic: warm up-lights in the bracket + a cool rim from the street neon
  vec3 Nw = normalize(nsWorldNormal);
  vec3 V = normalize(cameraPosition - nsWorldPos);
  float up = clamp(0.55 - 0.45 * Nw.y, 0.0, 1.0);
  float rim = pow(1.0 - abs(dot(Nw, V)), 3.0);
  if (p != 3 && p != 0) mkEm += diffuseColor.rgb * (vec3(1.0, 0.86, 0.7) * 0.55 * up + glow * 0.6 * rim);
}`,
    fragmentRoughness: 'roughnessFactor = mix(mkRough, 0.9, nsSnow);',
    fragmentNormal: 'metalnessFactor = mkMetal * (1.0 - nsSnow);',
    fragmentEmissive: 'totalEmissiveRadiance += mkEm;',
  });
  // swing the arm / nod the head before anything else uses the position or normal
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    sh.vertexShader = sh.vertexShader
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + SWING + '\n  objectNormal = mkR * objectNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  transformed = mkR * (transformed - mkPivot) + mkPivot;');
  };
  m.customProgramCacheKey = () => prevKey() + '|mk-cat1';
  return m;
}
