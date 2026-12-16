import * as THREE from 'three';
import { TRAIN } from '../core/constants';

/**
 * Carriage livery, applied in the body shader (no extra geometry / draw calls):
 *  - two-tone: deep forest-green lower body and roof band, ivory window belt between the gold pinstripes;
 *  - panel seams with rivet rows (resolve only up close: faded by pixel footprint, no shimmer);
 *  - louvred grilles over the bogies;
 *  - gold-leaf decals from a small canvas atlas: crest, "NORTHERN SLEEPER" / 北の寝台特急 lettering, car number.
 * The decals read correctly from outside on both sides (mirrored by side).
 */
const L = TRAIN.carriageLength;

function buildDecalAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 1024, 512);
  g.fillStyle = '#fff'; g.strokeStyle = '#fff';
  // crest (0..256 × 0..256): laurel ring, eight-point snow star, crown bar
  g.save(); g.translate(128, 128);
  g.lineWidth = 9; g.beginPath(); g.arc(0, 0, 104, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 4; g.beginPath(); g.arc(0, 0, 90, 0, Math.PI * 2); g.stroke();
  for (let i = 0; i < 28; i++) { const a = i / 28 * Math.PI * 2; g.save(); g.rotate(a); g.beginPath(); g.ellipse(0, -97, 5, 11, 0.5, 0, Math.PI * 2); g.fill(); g.restore(); }
  for (let i = 0; i < 8; i++) {
    g.save(); g.rotate(i * Math.PI / 4);
    g.beginPath(); g.moveTo(0, -66); g.lineTo(9, -14); g.lineTo(0, -4); g.lineTo(-9, -14); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(0, -46); g.lineTo(12, -58); g.moveTo(0, -46); g.lineTo(-12, -58); g.lineWidth = 4; g.stroke();
    g.restore();
  }
  g.beginPath(); g.arc(0, 0, 10, 0, Math.PI * 2); g.fill();
  g.restore();
  // lettering
  g.textAlign = 'center'; g.textBaseline = 'middle';
  // fit the spaced lettering to its 768 px cell
  g.font = '700 70px Georgia, "Times New Roman", serif';
  const en = 'N O R T H E R N   S L E E P E R';
  const k = Math.min(1, 740 / g.measureText(en).width);
  g.save(); g.translate(640, 64); g.scale(k, 1); g.fillText(en, 0, 0); g.restore();
  g.font = '700 84px "Noto Serif CJK JP", "Noto Sans CJK JP", "Hiragino Mincho ProN", serif';
  g.fillText('北の寝台特急', 640, 192);
  // car numbers 1..3 (cells of 128 × 256 at y 256)
  g.font = '700 170px Georgia, serif';
  for (let i = 0; i < 3; i++) {
    g.lineWidth = 6; g.strokeRect(i * 128 + 10, 266, 108, 236);
    g.fillText(String(i + 1), i * 128 + 64, 392);
  }
  const t = new THREE.CanvasTexture(c);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  return t;
}

const HEAD = /* glsl */ `
uniform sampler2D uTrDecal;
varying vec3 vTrP;
varying vec3 vTrN;
varying float vTrCar;
float trGold = 0.0;
float trRough = -1.0;
float tr_line(float d, float w, float px) { return 1.0 - smoothstep(w, w + px, abs(d)); }
float tr_decal(vec2 p, vec4 rect, vec4 uvr) {
  vec2 q = (p - rect.xy) / rect.zw;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return 0.0;
  return texture2D(uTrDecal, vec2(uvr.x + q.x * uvr.z, 1.0 - (uvr.y + (1.0 - q.y) * uvr.w))).a;
}
`;

const AFTER_MAP = /* glsl */ `
if (abs(vTrN.x) > 0.55 && abs(vTrP.z) < ${(L / 2).toFixed(2)} && vTrP.y > 1.0 && vTrP.y < 3.62) {
  float side = sign(vTrP.x);
  float y = vTrP.y;
  // along-car coordinate that reads left-to-right when seen from outside on either side
  float s = -vTrP.z * side;   // viewer outside on +x looks along −x: screen-right is −z
  vec3 green = diffuseColor.rgb;
  vec3 ivory = vec3(0.70, 0.55, 0.32);   // warm cream (linear)
  float belt = smoothstep(1.795, 1.805, y) * (1.0 - smoothstep(3.255, 3.265, y));
  vec3 col = mix(green, ivory, belt);
  // panel seams every 3.9 m (between compartments) + belt edges; rivets along them
  float px = max(fwidth(vTrP.z), fwidth(vTrP.y));
  float detail = 1.0 - smoothstep(0.004, 0.02, px);
  float zz = vTrP.z + 1.95;
  float seamZ = tr_line(zz - 3.9 * floor(zz / 3.9 + 0.5), 0.003, px);
  float seamY = max(tr_line(y - 1.15, 0.003, px), tr_line(y - 3.45, 0.003, px));
  float seam = max(seamZ, seamY);
  float rz = vTrP.z - 0.12 * floor(vTrP.z / 0.12 + 0.5);
  float rivet = (1.0 - smoothstep(0.008, 0.012, length(vec2(rz, y - 1.12)))) + (1.0 - smoothstep(0.008, 0.012, length(vec2(rz, y - 3.48))));
  col *= 1.0 - 0.55 * seam * (0.4 + 0.6 * detail);
  col = mix(col, col * 1.6 + 0.02, rivet * detail * 0.6);
  // louvred grilles over the bogies
  float over = step(abs(abs(vTrP.z) - 7.3), 1.1) * step(1.2, y) * step(y, 1.6);
  float slat = step(0.5, fract(y * 28.0));
  col = mix(col, col * mix(0.25, 0.7, slat), over * (0.35 + 0.65 * detail));
  // gold-leaf decals: crest at the car centre, lettering either side, car number by the doors
  float crest = tr_decal(vec2(s, y), vec4(-0.28, 1.13, 0.56, 0.56), vec4(0.0, 0.0, 0.25, 0.5));
  float en = tr_decal(vec2(s, y), vec4(0.55, 1.22, 4.2, 0.35), vec4(0.25, 0.0, 0.75, 0.25));
  float jp = tr_decal(vec2(s, y), vec4(-4.75, 1.18, 4.2, 0.42), vec4(0.25, 0.25, 0.75, 0.25));
  float carN = clamp(floor(vTrCar / ${(L + TRAIN.gap).toFixed(2)} + 1.5), 0.0, 2.0);
  float num = tr_decal(vec2(s, y), vec4(9.15, 2.3, 0.3, 0.6), vec4(carN * 0.125, 0.5, 0.125, 0.5));
  trGold = max(max(crest, max(en, jp)), num);
  col = mix(col, vec3(1.0, 0.74, 0.33), trGold);
  trRough = mix(-1.0, 0.22, trGold);
  diffuseColor.rgb = col;
}
`;

/** Chain the livery onto the (already patched) carriage body material. */
export function applyLivery(mat: THREE.Material) {
  const tex = buildDecalAtlas();
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.uniforms.uTrDecal = { value: tex };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTrP;\nvarying vec3 vTrN;\nvarying float vTrCar;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vTrP = position; vTrN = normal; vTrCar = modelMatrix[3].z;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', HEAD + '\nvoid main() {')
      .replace('#include <map_fragment>', '#include <map_fragment>\n' + AFTER_MAP)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  if (trRough > 0.0) roughnessFactor = trRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = mix(metalnessFactor, 1.0, trGold);');
  };
  mat.customProgramCacheKey = () => prevKey() + '|livery1';
}
