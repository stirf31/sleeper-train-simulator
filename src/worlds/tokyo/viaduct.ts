import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { patchWorldMaterial } from '../../systems/patches';
import { patchWet } from '../../systems/reflections';
import { TK } from './common';
import { U } from '../../core/uniforms';
import { NEON_GLSL, SNOW_GLSL } from '../../shaders/common.glsl';
import { SNOWLIGHT_GLSL, TK_ANCHORED } from '../tokyo4500/snowlight';
import { makeKitMaterial, placePieces, type Kit, type KitTextures } from '../../systems/kit';

/**
 * The train's own concrete viaduct: deck slab under the sleepers, box girder, parapets with lamp posts and an
 * LED strip, hammerhead pier caps and piers every 25 m down to the street (into the canal). A strip of
 * identical 75 m units (3 bays) that slides by (d mod 75) like the sleepers — one mesh, one draw.
 * Discards outside the Tokyo span (so it never pokes into the portal bore).
 */
export const PIER = 25;
/** The strip repeats every 3 bays: lamps are sparse (one per side per 75 m, staggered 37.5 m), each on its own post. */
export const VIADUCT_UNIT = 3 * PIER;
/** Metres of strip kept behind the train (fixes where the lamps fall on the track). */
export const VIADUCT_BEHIND = 200;
const LAMP_Z = [0, -VIADUCT_UNIT / 2];          // local z of the left (x < 0) and right lamp within a unit
/** Track coordinates of the lamps: u ≡ phase (mod VIADUCT_UNIT), for [left, right]. */
export function lampPhases(behind = VIADUCT_BEHIND): [number, number] {
  const m = (v: number) => ((v % VIADUCT_UNIT) + VIADUCT_UNIT) % VIADUCT_UNIT;
  return [m(-behind - LAMP_Z[0]), m(-behind - LAMP_Z[1])];
}

function box(w: number, h: number, l: number, x: number, y: number, z: number, emit: [number, number, number] = [0, 0, 0], tone = 1) {
  const g = new THREE.BoxGeometry(w, h, l).toNonIndexed();
  g.translate(x, y + h / 2, z);
  g.deleteAttribute('uv');
  const n = g.getAttribute('position').count;
  const e = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) e.set([emit[0], emit[1], emit[2], tone], i * 4);
  g.setAttribute('aE', new THREE.BufferAttribute(e, 4));
  return g;
}

/** Units of the strip (index i, see buildViaductGeometry) that carry the Blender kit instead of plain boxes. */
export function nearUnits(tier: 'high' | 'medium' | 'low'): number[] {
  return tier === 'low' ? [2, 3] : [1, 2, 3, 4];
}

function unitGeometry(withRail: boolean, keepTrough = false): THREE.BufferGeometry {
  const seg: THREE.BufferGeometry[] = [];
  const L = PIER + 0.02;
  for (let b = 0; b < 3; b++) {
    // bay b: z ∈ [-25(b+1), -25b], pier at its middle
    const zc = -PIER / 2 - b * PIER;
    seg.push(box(9.0, 1.45, L, 0, -1.9, zc, undefined, 1.0));             // deck slab (top at -0.45)
    seg.push(box(5.4, 1.5, L, 0, -3.4, zc, undefined, 0.85));              // box girder
    for (const s of keepTrough && !withRail ? [-1, 1] : []) {
      seg.push(box(0.04, 0.05, L, s * 4.53, 0.55, zc, [0.15, 1.6, 2.2])); // LED strip on the outer face
      seg.push(box(0.6, 0.45, L, s * 3.2, -0.45, zc, undefined, 0.7));    // cable trough
    }
    for (const s of withRail ? [-1, 1] : []) {
      seg.push(box(0.35, 1.25, L, s * 4.33, -0.45, zc, undefined, 1.1));  // parapet
      seg.push(box(0.5, 0.12, L, s * 4.33, 0.8, zc, undefined, 1.25));    // coping
      seg.push(box(0.04, 0.05, L, s * 4.53, 0.55, zc, [0.15, 1.6, 2.2])); // LED strip on the outer face
      seg.push(box(0.6, 0.45, L, s * 3.2, -0.45, zc, undefined, 0.7));    // cable trough
      seg.push(box(0.05, 0.25, 0.05, s * 4.53, 0.0, zc + PIER / 4, [4.0, 0.25, 1.2])); // magenta marker light
    }
    seg.push(box(7.6, 1.3, 2.8, 0, -4.7, zc, undefined, 0.9));             // hammerhead pier cap
    seg.push(box(2.4, 14.0, 2.4, 0, -18.7, zc, undefined, 0.95));          // pier (into the canal water)
    seg.push(box(3.2, 0.6, 3.2, 0, -14.3, zc, undefined, 0.7));            // pier plinth at street level
  }
  // sparse lamps, staggered left / right, each on its own post (no bare posts)
  if (withRail) {
    seg.push(box(0.14, 4.6, 0.14, -4.33, 0.92, LAMP_Z[0], undefined, 0.6));
    seg.push(box(0.9, 0.12, 0.3, -3.95, 5.4, LAMP_Z[0], [2.2, 1.6, 1.1]));
    seg.push(box(0.14, 4.6, 0.14, 4.33, 0.92, LAMP_Z[1], undefined, 0.6));
    seg.push(box(0.9, 0.12, 0.3, 3.95, 5.4, LAMP_Z[1], [2.2, 1.6, 1.1]));
  }
  return mergeGeometries(seg);
}

/** The strip: n identical 75 m units from +behind to −ahead (unit i at z = behind − i·75); `bare` units omit the rail furniture. */
export function buildViaductGeometry(ahead: number, behind: number, bare: number[] = [], keepTrough = false): THREE.BufferGeometry {
  const full = unitGeometry(true), plain = unitGeometry(false, keepTrough);
  const n = Math.ceil((ahead + behind) / VIADUCT_UNIT) + 1;
  const all: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) all.push((bare.includes(i) ? plain : full).clone().translate(0, 0, behind - i * VIADUCT_UNIT));
  const geo = mergeGeometries(all);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return geo;
}

/**
 * Near-field rail furniture from the Blender kit (public/kit/tokyo-viaduct): precast parapet panels with coping,
 * drip groove and chamfered joints, cable troughs with loose lids, LED channels, marker housings and lamp poles,
 * for the strip units next to the train. A child of the viaduct mesh, so it slides with it (one extra draw).
 */
export function buildViaductKit(kit: Kit, tex: KitTextures, behind: number, units: number[], lean = false): THREE.Mesh {
  const place: [string, THREE.Matrix4][] = [];
  const m = (z: number) => new THREE.Matrix4().makeTranslation(0, 0, z);
  for (const i of units) {
    const z0 = behind - i * VIADUCT_UNIT;                 // unit spans [z0 − 75, z0]
    for (let k = 0; k < VIADUCT_UNIT / 2.5; k++) {
      const z = z0 - 1.25 - k * 2.5;
      for (const side of ['L', 'R']) {
        place.push([`parapet_${side}`, m(z)]);
        // low tier keeps the plain trough / LED boxes of the strip instead (−45 % kit tris)
        if (!lean) place.push([`trough_${side}`, m(z)], [`led_${side}`, m(z)]);
      }
    }
    for (let b = 0; b < 3; b++) {
      for (const q of [0.25, 0.75]) for (const side of ['L', 'R']) place.push([`marker_${side}`, m(z0 - PIER * b - PIER * q)]);
    }
    place.push(['lamp_L', m(z0 + LAMP_Z[0])], ['lamp_R', m(z0 + LAMP_Z[1])]);
  }
  const geo = placePieces(kit, place);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const mat = makeKitMaterial(tex, {
    spill: true,
    fragmentHead: 'uniform vec2 uTkClip;\nuniform float uTkD;\nuniform float uTkLocalD;\nuniform int uTkAnchor;\nfloat tkRough = 0.8;\nvec3 tkEm = vec3(0.0);\n' + NEON_GLSL + SNOW_GLSL + TK_ANCHORED + SNOWLIGHT_GLSL,
    fragmentAfterMap: /* glsl */ `{
      if (nsWorldPos.z > uTkClip.x || nsWorldPos.z < uTkClip.y) discard;
      vec3 nn = normalize(nsWorldNormal);
      float ul = uTkLocalD - nsWorldPos.z;
      vec2 sp = vec2(nsWorldPos.x, ul);
      // frozen meltwater streaks down the outer faces, darker below the coping
      float streak = smoothstep(0.55, 0.85, ns_vnoise(vec2(vKitP.z * 3.0, vKitP.y * 0.4), 43u)) * (1.0 - abs(nn.y)) * step(kitMat, 1.5);
      vec3 alb = diffuseColor.rgb * 0.42 * (1.0 - 0.3 * streak);
      tkRough = mix(kitRough, 0.3, streak);
      // snow lodges on the coping, trough lids and lamp arms (patchy, anchored to the track)
      float brk = tk_anoise(sp, ivec2(0, uTkAnchor), 47u);
      float glow = step(3.5, kitMat) * step(kitMat, 5.5);
      float sn = ns_snowUp(nn) * smoothstep(0.25, 0.35, brk + 0.2) * (1.0 - glow);
      diffuseColor.rgb = mix(alb, vec3(0.8, 0.85, 0.93) * (0.92 + 0.08 * brk), sn);
      tkRough = mix(tkRough, 0.9, sn);
      nsSnow = max(nsSnow, sn);
      nsThaw = max(nsThaw, streak * 0.4 * (1.0 - sn));
      // LED channel cyan, marker lenses magenta (the low ones), lamp lens warm
      vec3 ledc = vKitP.y < 0.35 ? vec3(4.0, 0.25, 1.2) : vec3(0.15, 1.6, 2.2);
      tkEm = (kitMat > 4.5 ? vec3(2.2, 1.6, 1.1) : ledc) * glow + ns_snowLight(nsWorldPos, nn, sp, ivec2(0, uTkAnchor), sn);
    }`,
    fragmentRoughness: 'roughnessFactor = tkRough;',
    fragmentEmissive: 'totalEmissiveRadiance += tkEm;',
    extraUniforms: { uTkClip: TK.uTkClip, uTkD: TK.uTkD, uTkLocalD: TK.uTkLocalD, uTkAnchor: TK.uTkAnchor, uNeonPos: U.uNeonPos, uNeonCol: U.uNeonCol, uTkMoonDir: U.uMoonDir, uTkMoonCol: U.uMoonColor },
  });
  patchWet(mat, { kind: 'panel', puddles: 0.1, roughness: 0.5 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'tokyo-viaduct-kit';
  mesh.frustumCulled = false;
  return mesh;
}

export function buildViaduct(ahead: number, behind: number): THREE.Mesh {
  const geo = buildViaductGeometry(ahead, behind);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  patchWorldMaterial(mat, {
    spill: true,
    vertexHead: 'attribute vec4 aE;\nvarying vec4 vTkE;',
    vertexBody: 'vTkE = aE;',
    fragmentHead: 'varying vec4 vTkE;\nuniform vec2 uTkClip;\nuniform float uTkD;\nuniform float uTkLocalD;\nuniform int uTkAnchor;\nfloat tkRough = 0.8;\nvec3 tkEm = vec3(0.0);\n' + NEON_GLSL + SNOW_GLSL + TK_ANCHORED + SNOWLIGHT_GLSL,
    fragmentAfterMap: /* glsl */ `{
      if (nsWorldPos.z > uTkClip.x || nsWorldPos.z < uTkClip.y) discard;
      float un = uTkD - nsWorldPos.z;
      float ul = uTkLocalD - nsWorldPos.z;
      vec3 nn = normalize(nsWorldNormal);
      vec2 q = abs(nn.x) > 0.5 ? vec2(un, nsWorldPos.y) : vec2(nsWorldPos.x, nsWorldPos.y + un);
      float stain = ns_fbm(q * vec2(0.25, 0.5), 41u, 3);
      // meltwater streaks and efflorescence below the deck edge (frozen, so they don't crawl)
      float streak = smoothstep(0.55, 0.85, ns_vnoise(vec2(q.x * 3.0, q.y * 0.06), 43u)) * (1.0 - abs(nn.y));
      float form = step(0.5, fract(un / ${PIER.toFixed(1)} + 0.5)) * 0.06;  // formwork bays
      vec3 alb = vec3(0.064, 0.062, 0.066) * vTkE.w * (0.7 + 0.5 * stain - form) * (1.0 - 0.25 * streak);
      tkRough = mix(0.85, 0.3, streak);
      // snow on every ledge that faces the sky: coping, pier caps, cable troughs, plinths
      vec2 sp = vec2(nsWorldPos.x, ul);
      float brk = tk_anoise(sp, ivec2(0, uTkAnchor), 47u);
      float lit = step(0.5, max(vTkE.r, max(vTkE.g, vTkE.b)));
      float sn = ns_snowUp(nn) * smoothstep(0.25, 0.35, brk + 0.2) * (1.0 - lit);
      diffuseColor.rgb = mix(alb, vec3(0.8, 0.85, 0.93) * (0.92 + 0.08 * brk), sn);
      tkRough = mix(tkRough, 0.9, sn);
      nsSnow = max(nsSnow, sn);
      nsThaw = max(nsThaw, streak * 0.4 * (1.0 - sn));
      tkEm = vTkE.rgb + ns_snowLight(nsWorldPos, nn, sp, ivec2(0, uTkAnchor), sn);
    }`,
    fragmentRoughness: 'roughnessFactor *= tkRough;',
    fragmentEmissive: 'totalEmissiveRadiance += tkEm;',
    extraUniforms: { uTkClip: TK.uTkClip, uTkD: TK.uTkD, uTkLocalD: TK.uTkLocalD, uTkAnchor: TK.uTkAnchor, uNeonPos: U.uNeonPos, uNeonCol: U.uNeonCol, uTkMoonDir: U.uMoonDir, uTkMoonCol: U.uMoonColor },
  });
  patchWet(mat, { kind: 'panel', puddles: 0.2, roughness: 0.5 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'tokyo-viaduct';
  mesh.frustumCulled = false;
  return mesh;
}
