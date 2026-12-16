import * as THREE from 'three';
import { U } from '../../core/uniforms';
import { mulberry32 } from '../../core/random';
import { patchWorldMaterial } from '../../systems/patches';

/**
 * Date palm (Phoenix dactylifera), procedural, modelled on a reference photo-model: a tall slender trunk clad in
 * the diamond-shaped bases of old fronds, and a full crown of ~24 long arching pinnate fronds — the youngest
 * rising steeply, the middle ring spreading, the oldest drooping — over a few dry brown fronds hanging against the
 * trunk (24 + 5). Each frond is a V-folded double ribbon carrying an alpha-tested leaflet texture (fine, forward-angled
 * leaflets on a pale rachis), so the crown reads dense and feathery with ~900 triangles.
 * Trunk: unit height (instance scale y = palm height); crown: built at metre scale around its base point.
 * Both sway gently in the wind (vertex shader, phase from the instance position).
 */
/** Trunk lean (x, metres per unit xz-scale) at unit height t. The crown sits at LEAN(1). */
export const trunkLean = (t: number) => 0.32 * t * t;

function leafletTexture(): THREE.CanvasTexture {
  const W = 512, H = 128, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d')!;
  x.clearRect(0, 0, W, H);
  const rnd = mulberry32(17);
  // leaflets: from the rachis (top edge, v = 0) out to the frond edge (bottom), angled toward the tip (+u)
  for (let i = 0; i < 64; i++) {
    const u0 = 14 + (i / 64) * (W - 40) + (rnd() - 0.5) * 4;
    const len = H * (0.78 + 0.22 * rnd());
    const u1 = u0 + len * (0.55 + 0.25 * rnd());
    const g = 0.75 + 0.35 * rnd();
    x.strokeStyle = `rgb(${Math.round(112 * g)},${Math.round(138 * g)},${Math.round(98 * g)})`;
    x.lineWidth = 1.8 + rnd() * 1.0;
    x.lineCap = 'round';
    x.beginPath(); x.moveTo(u0, 1); x.quadraticCurveTo(u0 + (u1 - u0) * 0.4, len * 0.55, u1, len); x.stroke();
    x.strokeStyle = `rgba(190,200,160,0.5)`;   // pale midrib on each leaflet
    x.lineWidth = 0.8;
    x.beginPath(); x.moveTo(u0, 1); x.quadraticCurveTo(u0 + (u1 - u0) * 0.4, len * 0.55, u1, len); x.stroke();
  }
  // the rachis itself along the top edge, and a few short spines near the base
  x.fillStyle = 'rgb(150,150,108)'; x.fillRect(0, 0, W, 5);
  for (let s = 0; s < 10; s++) { x.strokeStyle = 'rgb(140,130,96)'; x.lineWidth = 2; x.beginPath(); x.moveTo(4 + s * 1.5, 2); x.lineTo(10 + s * 1.5, 40 + s * 3); x.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function trunkGeometry(): THREE.BufferGeometry {
  const RS = 14, YS = 64;
  const g = new THREE.CylinderGeometry(1, 1, 1, RS, YS, true).translate(0, 0.5, 0);
  const p = g.getAttribute('position') as THREE.BufferAttribute, c = new Float32Array(p.count * 3), col = new THREE.Color();
  const dark = new THREE.Color('#33261a'), light = new THREE.Color('#8f6f4c');
  for (let v = 0; v < p.count; v++) {
    const x = p.getX(v), y = p.getY(v), z = p.getZ(v);
    const a = Math.atan2(z, x) / (Math.PI * 2);
    // diamond leaf-base pattern on two crossing spirals (~0.3 m rows on a 10 m palm)
    const P = a * 7 + y * 16, Q = a * 7 - y * 16;
    const fp = 1 - Math.abs(2 * (P - Math.floor(P)) - 1), fq = 1 - Math.abs(2 * (Q - Math.floor(Q)) - 1);
    const knob = Math.min(fp, fq);
    let r = 0.2 - 0.04 * y;
    r *= 1 + 0.22 * knob + 0.35 * Math.max(0, (y - 0.93) / 0.07);   // swollen crown shaft at the top
    p.setXYZ(v, x * r + trunkLean(y), y, z * r);
    col.copy(dark).lerp(light, Math.pow(knob, 0.7)).multiplyScalar(0.85 + 0.15 * Math.sin(v * 12.9898));
    col.toArray(c, v * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}

export function crownGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], col: number[] = [];
  const rnd = mulberry32(91);
  const S = 12;
  const frond = (az: number, rise: number, L: number, droop: number, tint: THREE.Color, fold: number) => {
    const dir = new THREE.Vector3(Math.cos(az), 0, Math.sin(az)), side = new THREE.Vector3(-dir.z, 0, dir.x);
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= S; s++) {
      const t = s / S;
      pts.push(dir.clone().multiplyScalar(L * t * Math.cos(rise * 0.5)).setY(Math.sin(rise) * L * t - droop * L * t * t));
    }
    for (const sd of [-1, 1]) {
      for (let s = 0; s < S; s++) {
        const quad: number[][] = [];
        for (const k of [s, s + 1]) {
          const t = k / S;
          const w = 0.62 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.08 + t * 1.02)), 0.6) * (t < 0.12 ? t / 0.12 : 1);
          const p = pts[k];
          const edge = p.clone().addScaledVector(side, sd * w * Math.cos(fold)).add(new THREE.Vector3(0, -w * Math.sin(fold), 0));
          quad.push([p.x, p.y, p.z, t, 0], [edge.x, edge.y, edge.z, t, 1]);
        }
        const [a, b, c, d] = quad;           // a: rachis s, b: edge s, c: rachis s+1, d: edge s+1
        for (const v of [a, b, c, c, b, d]) { pos.push(v[0], v[1], v[2]); uv.push(v[3], v[4]); col.push(tint.r, tint.g, tint.b); }
      }
    }
  };
  const green = new THREE.Color(), dry = new THREE.Color('#9c7a4c');
  const N = 24;
  for (let f = 0; f < N; f++) {
    const ring = f % 3;                                            // 0 young (rising), 1 spreading, 2 old (drooping)
    const az = (f / N) * Math.PI * 2 + (rnd() - 0.5) * 0.25;
    const rise = [1.0, 0.45, -0.1][ring] + (rnd() - 0.5) * 0.25;
    const L = [3.3, 3.9, 3.6][ring] + rnd() * 0.5;
    const droop = [0.6, 0.85, 0.95][ring] + rnd() * 0.2;
    green.set(ring === 2 ? '#9aa07a' : ring === 1 ? '#a8b496' : '#b7c4a2').multiplyScalar(0.9 + 0.2 * rnd());
    frond(az, rise, L, droop, green, 0.42 + 0.1 * rnd());
  }
  for (let f = 0; f < 5; f++) {                                     // dead fronds hanging against the trunk
    const az = (f / 5) * Math.PI * 2 + rnd();
    frond(az, -0.9 - rnd() * 0.3, 2.4 + rnd() * 0.6, 0.15, dry.clone().multiplyScalar(0.8 + 0.3 * rnd()), 0.6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Gentle wind sway: displacement grows with height (trunk) / distance from the crown base (fronds). */
function addSway(mat: THREE.MeshStandardMaterial, crown: boolean) {
  const prev = mat.onBeforeCompile.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    prev(sh, r);
    sh.uniforms.uTime = U.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          float ph = 0.0;
          #ifdef USE_INSTANCING
            ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;
          #endif
          ${crown
            ? `float k = length(position.xz) / 4.0;
               transformed.y += sin(uTime * 1.7 + ph + position.x * 0.8) * 0.06 * k * k;
               transformed.xz += vec2(sin(uTime * 0.9 + ph), cos(uTime * 0.7 + ph)) * 0.05 * (0.3 + k);`
            : `transformed.x += sin(uTime * 0.6 + ph) * 0.006 * position.y * position.y;`}
        }`);
  };
  mat.customProgramCacheKey = () => 'ns-palm-' + (crown ? 'crown' : 'trunk');
}

export function palmMaterials(): { trunk: THREE.MeshStandardMaterial; crown: THREE.MeshStandardMaterial } {
  const trunk = patchWorldMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), {
    spill: true,
    extraUniforms: { uSkyHorizon: U.uSkyHorizon, uSkyScale: U.uSkyScale },
    fragmentHead: 'uniform vec3 uSkyHorizon;\nuniform float uSkyScale;',
    fragmentEmissive: 'totalEmissiveRadiance += diffuseColor.rgb * uSkyHorizon * 0.35 * uSkyScale;',   // sky fill on the fibrous bark
  });
  const crown = patchWorldMaterial(new THREE.MeshStandardMaterial({
    vertexColors: true, map: leafletTexture(), alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.75,
  }), {
    spill: true,
    extraUniforms: { uSkyHorizon: U.uSkyHorizon, uSkyZenith: U.uSkyZenith, uMoonColor: U.uMoonColor, uMoonDir: U.uMoonDir, uSkyScale: U.uSkyScale },
    fragmentHead: 'uniform vec3 uSkyHorizon, uSkyZenith, uMoonColor, uMoonDir;\nuniform float uSkyScale;',
    // thin leaflets transmit light: a soft green glow from the sky behind, stronger toward the moon
    fragmentEmissive: `{
      vec3 Vt = normalize(cameraPosition - nsWorldPos);
      float back = pow(max(dot(-Vt, uMoonDir), 0.0), 3.0);
      totalEmissiveRadiance += diffuseColor.rgb * vec3(0.8, 1.0, 0.7) * ((uSkyHorizon * 0.9 + uSkyZenith * 0.5) + uMoonColor * back * 0.25) * uSkyScale;
    }`,
    // keep the fine leaflets from thinning to nothing in the smaller mips: lift alpha with the texel footprint
    fragmentAfterMap: `{
      #ifdef USE_MAP
        vec2 fwu = fwidth(vMapUv) * vec2(512.0, 128.0);
        diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + 0.3 * max(0.0, log2(max(max(fwu.x, fwu.y), 1.0)))));
      #endif
    }`,
  });
  addSway(trunk, false);
  addSway(crown, true);
  return { trunk, crown };
}
