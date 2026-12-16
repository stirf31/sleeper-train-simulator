import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U } from '../core/uniforms';
import { SNOW_GROUND_GLSL } from '../shaders/snowGround.glsl';
import { NOISE_GLSL, TERRAIN_GLSL, SPILL_GLSL, POOLS_GLSL, POOL_COUNT } from '../shaders/chunks';
import { terrainHeight, tunnel as tunnelState, zones, caldera, CALDERA } from '../core/terrain';
import { BEND_GLSL, setSchedule, integrateBend, curvatureAt, gradeAt } from '../core/track';
import { mulberry32, smoothstep } from '../core/random';
import { ORIGIN_STEP } from '../core/constants';
import { patchWorldMaterial, patchBendOnly, BEND_PROJECT } from './patches';
import type { QualityTier, WorldState, WorldSystem, WorldEvent, WorldEventKind } from '../types/world';
import { buildChalet, buildCrossing, buildTunnel, type CrossingParts, type TunnelParts } from './features';
import { loadKit, loadKitTextures, makeKitMaterial, type Kit as KitData, type KitTextures } from './kit';
import { buildHokkaidoStation, STATION_NAMES, type BuiltStation, type StationMaterials, type StationVariant } from './stations';
import { hash2 } from '../core/random';
import { makeInteriorWindowMaterial } from '../shaders/interiorWindow';
import { buildArchBridge, type BridgeParts } from './bridge';
import { makeGraniteMaterial } from './granite';
import { VegetationSystem } from './vegetation';
import type { Eco } from './vegetation/placement';

/**
 * Hokkaido-style snowy corridor streamed around a stationary train.
 *  - Ground: one grid mesh displaced on the GPU from TERRAIN_GLSL, snapped to its 2 m row step so vertices
 *    never swim (clipmap trick). Infinite and non-repeating, 1 draw call.
 *  - Instanced firs / poles / sleepers live in `scroll`, a group shifted by (distance - anchor) every frame;
 *    the anchor rebases every ORIGIN_STEP metres (golden-line floating origin) to keep float32 precise.
 *    Instances are recycled on the CPU when they pass behind, re-rolled from a seeded RNG, and sat on the
 *    ground using the CPU mirror of the terrain function (bit-identical hash).
 *  - Mountains: far ridge strips with their own aerial-perspective haze instead of scene fog.
 */

const Z_AHEAD = 470; // metres visible ahead of the train
const Z_BEHIND = 90; // metres kept behind
const SPAN = Z_AHEAD + Z_BEHIND;
const GROUND_STEP = 2;
const FAR_STEP = 40;

/** Active chunk radius per tier (m): fog is 100 % at 0.85 R; the far plane sits just beyond R. */
export const CHUNK_RADIUS: Record<QualityTier, number> = { high: 3400, medium: 2600, low: 1900 };

const TIER_COUNTS: Record<QualityTier, { houses: number; groundCols: number }> = {
  high: { houses: 18, groundCols: 1 },
  medium: { houses: 12, groundCols: 2 },
  low: { houses: 8, groundCols: 3 },
};

// ---------------------------------------------------------------- geometry builders


function buildGroundGeometry(colStride: number): THREE.BufferGeometry {
  // Columns: dense near the track, growing geometrically outward. Rows: uniform GROUND_STEP.
  const half: number[] = [0, 0.75, 1.45, 1.75, 2.2, 2.75, 3.2, 3.7, 4.2, 4.7, 5.2, 5.8, 6.5, 7.4];
  let x = 7.4, step = 1.1;
  while (x < 2700) {
    x += step;
    step = Math.min(step * 1.1, x > 300 ? (x < 1900 ? 20 : 45) : 1e9);   // gorge / caldera walls: 20 m columns (55 m left saw-teeth)
    half.push(Math.min(x, 2700));
  }
  // scenic (+x) side reaches the glacier head; corridor side reaches down-gorge
  const cols = [...half.slice(1).reverse().map((v) => -Math.min(v, 1000)), ...half].filter((c, i) => Math.abs(c) < 12 || i % colStride === 0);
  const uniqCols = Array.from(new Set(cols.map((c) => Math.round(c * 1000) / 1000))).sort((a, b) => a - b);
  const zs: number[] = [];
  for (let z = -Z_AHEAD - 10; z <= Z_BEHIND + 10; z += GROUND_STEP) zs.push(z);
  const nx = uniqCols.length, nz = zs.length;
  const pos = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const o = (j * nx + i) * 3;
    pos[o] = uniqCols[i]; pos[o + 1] = 0; pos[o + 2] = zs[j];
  }
  const idx: number[] = [];
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nx * nz * 3).fill(0), 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2000);
  return g;
}

/**
 * Snow / rock / ice ground. One material serves the detailed corridor (`far = false`) and the far mountain
 * ring (`far = true`, coarser grid snapped to FAR_STEP, discards where the corridor mesh is, skirts down at the
 * chunk edge). Snow shading (SnowSystemThreeJS + procedural-weather ideas, extended):
 *  - micro-facet ice glints: each 2.5 cm cell owns a random facet normal (integer hash); it flashes only when that
 *    normal aligns with the half-vector of the moonlight, our window spill or a nearby lamp, and N·L shadows it;
 *  - subsurface-ish blue-hour shift: drifts turned away from the moon go cyan-blue (#1b3554 fill), lit crests
 *    pick up a warm translucent glow from tungsten light;
 *  - wind-polished sheen: a clearcoat lobe along sastrugi crests;
 *  - wet granite/basalt with normal relief where worldNormal.y < ~0.65.
 */
function buildGroundMaterial(far: boolean, sheen: boolean): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.82, metalness: 0, clearcoat: sheen ? 1 : 0, clearcoatRoughness: 0.2,
    sheen: sheen ? 1 : 0, sheenRoughness: 0.55, sheenColor: new THREE.Color(0.62, 0.7, 0.86),   // velvet rim on the mounds
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uDistBase: far ? U.uFarBase : U.uDistBase, uTime: U.uTime, uSpillColor: U.uSpillColor, uSpillStrength: U.uSpillStrength, uOurSpill: U.uOurSpill, uOurBlind: U.uOurBlind, uOtherSpill: U.uOtherSpill,
      uMoonColor: U.uMoonColor, uMoonDir: U.uMoonDir, uSparkle: U.uSparkle, uPxAngle: U.uPxAngle, uTunnel: U.uTunnel, uPool: U.uPool, uPoolCol: U.uPoolCol,
      uBend: U.uBend, uMtn: U.uMtn, uGorge: U.uGorge, uCald: U.uCald, uFogColor: U.uFogColor, uChunkR: U.uChunkR, uSkyScale: U.uSkyScale,
    });
    if (far) shader.defines = { ...(shader.defines ?? {}), NS_FAR: '' };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uDistBase;
        uniform float uChunkR;
        varying vec3 nsWorldPos;
        varying vec2 nsXU;
        varying vec3 nsZone; // x: gorge floor blend, y: world-up of the surface, z: mountain weight
        varying float nsLocalZ;
        varying vec3 nsCal;  // caldera: (lake surface 0/1, ellipse coords)
        varying vec2 nsNxz;  // ground normal (x, z) for wall-aligned rock coordinates
        float nsH;
        ${NOISE_GLSL}
        ${TERRAIN_GLSL}
        ${BEND_GLSL}`)
      .replace('#include <beginnormal_vertex>', `
        float nsU = uDistBase - position.z;
        nsXU = vec2(position.x, nsU);
        #ifdef NS_FAR
          float nsE = 6.0 + abs(position.x) * 0.006;
        #else
          float nsE = 0.35 + abs(position.x) * 0.01;
        #endif
        nsH = ns_terrain(position.x, nsU);
        float nsHx = ns_terrain(position.x + nsE, nsU);
        float nsHz = ns_terrain(position.x, nsU - nsE);
        vec3 objectNormal = normalize(vec3(-(nsHx - nsH) / nsE, 1.0, -(nsHz - nsH) / nsE));
        nsZone = vec3(ns_gorgeBlend(position.x, nsU), objectNormal.y, ns_mtnW(nsU));
        nsNxz = objectNormal.xz;
        nsCal = vec3(uCald.y > 0.5 && nsH < NS_LAKE + 0.05 ? 1.0 : 0.0, (position.x - NS_CX) / NS_CA, (nsU - uCald.x) / NS_CB);
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3(1.0, 0.0, 0.0);
        #endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.y += nsH;
        nsLocalZ = position.z + modelMatrix[3].z;
        #ifdef NS_FAR
          // tuck under the corridor mesh, and skirt down at the chunk edge (fully fogged there anyway)
          transformed.y -= 2.5 + 600.0 * smoothstep(0.9 * uChunkR, 1.02 * uChunkR, length(vec2(position.x, nsLocalZ)));
        #endif`)
      .replace('#include <project_vertex>', BEND_PROJECT)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        nsWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 nsWorldPos;
        varying vec2 nsXU;
        varying float nsLocalZ;
        uniform float uTime;
        uniform vec3 uMoonColor;
        uniform vec3 uMoonDir;
        uniform float uSparkle;
        uniform float uPxAngle;
        uniform float uSkyScale;
        uniform vec2 uTunnel;
        uniform vec4 uGorge;
        uniform vec4 uCald;
        uniform vec3 uFogColor;
        #define NS_LAKE -95.0
        varying vec3 nsZone;
        varying vec3 nsCal;
        varying vec2 nsNxz;
        float nsLake;
        float nsWc;          // horizontal coordinate in the plane of a rock face (along u for faces turned to ±x)
        float nsBallast;
        float nsIce;
        float nsWater;
        float nsRock;
        float nsCrest;
        vec3 nsAlbedo;
        float nsSnowy;     // open snow (not ballast / rock / ice / water)
        float nsValley;    // hollows of the drift field
        float nsFw;        // pixel footprint (m)
        ${NOISE_GLSL}
        ${SNOW_GROUND_GLSL}
        ${SPILL_GLSL}
        ${POOLS_GLSL}
        vec3 nsHash3(ivec2 c, uint s) { return vec3(ns_hash(c, s), ns_hash(c, s + 1u), ns_hash(c, s + 2u)); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          // pixel footprint on the ground (m), from distance and grazing angle: smooth across triangles
          // (screen derivatives of the varyings jump at every terrain triangle edge and showed as creases)
          vec3 tc = cameraPosition - nsWorldPos;
          float d = length(tc);
          nsFw = d * uPxAngle / sqrt(max(abs(tc.y) / d, 0.05));
        }
        #ifdef NS_FAR
          if (nsXU.x > -1000.0 && nsXU.x < 2700.0 && nsLocalZ > ${(-Z_AHEAD - 8).toFixed(1)} && nsLocalZ < ${(Z_BEHIND + 8).toFixed(1)}) discard;
        #endif
        // the ground is lifted into a hill over a tunnel; cut it away inside the bore
        if (uTunnel.y > uTunnel.x && nsXU.y > uTunnel.x - 0.5 && nsXU.y < uTunnel.y + 0.5 && abs(nsXU.x) < 5.0 && nsWorldPos.y < 8.0) discard;
        {
          float ax = abs(nsXU.x);
          float grain = ns_vnoise(nsXU * vec2(1.3, 0.9) + nsWorldPos.y * 0.3, 51u);
          vec3 snowCol = vec3(0.93, 0.95, 0.985) * (0.94 + 0.06 * grain);   // crisp white; hollows cool later
          nsBallast = 1.0 - smoothstep(1.5, 1.95, ax);
          float dust = smoothstep(0.38, 0.7, ns_vnoise(nsXU * vec2(2.6, 1.1), 52u));
          float wheel = 1.0 - smoothstep(0.06, 0.2, abs(ax - 0.72));
          vec3 stone = vec3(0.13, 0.125, 0.12) * (0.7 + 0.6 * ns_hash(ivec2(floor(nsXU * 9.0)), 53u));
          vec3 bal = mix(stone, snowCol * 0.92, dust * (1.0 - wheel * 0.85) * 0.9);
          nsAlbedo = mix(snowCol, bal, nsBallast);
          // wet granite / basalt where worldNormal.y < ~0.65 (snow can't hold); snow lingers on ledges and cracks
          nsRock = (1.0 - smoothstep(0.55, 0.75, nsZone.y)) * (1.0 - nsBallast);
          // caldera walls: more bare rock bands, and dark snow-dusted woods on the slopes and the far rim (seen from
          // hundreds of metres, a forest is a texture on the ground; the instanced trees take over near the line)
          float calR = length(nsCal.yz);
          float inWall = uCald.y * smoothstep(0.97, 1.03, calR) * (1.0 - smoothstep(1.8, 2.3, calR)) * step(40.0, nsXU.x);
          nsRock = max(nsRock, inWall * (1.0 - smoothstep(0.6, 0.8, nsZone.y)) * (1.0 - nsBallast));
          float woods = inWall * smoothstep(0.38, 0.56, ns_fbm(nsXU * 0.009 + 21.0, 77u, 3))
            * smoothstep(0.45, 0.62, nsZone.y) * (1.0 - smoothstep(0.96, 0.995, nsZone.y) * 0.5);
          // rock is textured in the plane of each face: along u for faces turned to ±x, along x for faces turned to ±u.
          // Two lookups blended by the normal (blending the coordinates themselves smears: u is ~10⁴ m).
          vec3 rock = vec3(0.0); float crack = 0.0;
          {
            vec2 an = abs(nsNxz) + 1e-4;
            float wu = smoothstep(0.3, 0.7, an.x / (an.x + an.y));
            nsWc = wu > 0.5 ? nsXU.y : nsXU.x;           // dominant-axis coordinate for the cheaper detail terms
            for (int k = 0; k < 2; k++) {
              float wk = k == 0 ? 1.0 - wu : wu;
              if (wk < 0.01) continue;
              float wc = k == 0 ? nsXU.x : nsXU.y;
              float warp = 7.0 * ns_vnoise(vec2(wc * 0.012, nsWorldPos.y * 0.02), 58u);
              float strata = 0.82 + 0.22 * sin(nsWorldPos.y * 0.23 + warp) * ns_vnoise(vec2(wc * 0.03, nsWorldPos.y * 0.07), 59u);
              // weathered andesite / basalt: dull grey-brown, lichen-dark in places, never black glass
              rock += wk * mix(vec3(0.085, 0.083, 0.08), vec3(0.155, 0.145, 0.132), ns_vnoise(vec2(wc * 0.06, nsWorldPos.y * 0.12), 55u)) * strata;
              float ck = smoothstep(0.35, 0.75, ns_vnoise(vec2(wc * 0.2, nsWorldPos.y * 0.3), 54u));
              crack += wk * max(ck * 0.6, smoothstep(0.9, 0.98, sin(nsWorldPos.y * 0.23 + warp + 1.4)) * ns_vnoise(vec2(wc * 0.05, nsWorldPos.y), 60u) * 0.6);
            }
          }
          nsAlbedo = mix(nsAlbedo, mix(rock, snowCol * 0.8, crack * 0.32), nsRock);
          {
            float speck = ns_vnoise(nsXU * 0.45, 78u);
            vec3 canopy = mix(vec3(0.035, 0.045, 0.045), snowCol * 0.8, 0.22 + 0.3 * speck);
            nsAlbedo = mix(nsAlbedo, canopy, woods * (1.0 - nsRock) * 0.85);
          }
          // the river on the gorge floor (open water downstream, snowed over up the valley)
          float upstream = smoothstep(760.0, 1050.0, nsXU.x);
          float mid = 0.5 * (uGorge.x + uGorge.y);
          nsWater = nsZone.x * smoothstep(0.98, 1.0, nsZone.x) * (1.0 - smoothstep(5.0, 11.0, abs(nsXU.y - mid))) * (1.0 - upstream);
          nsIce = 0.0;
          // the caldera lake, frozen: wind-packed snow on the ice, swept patches of grey ice, pressure ridges,
          // a band of thin new ice and a dark open lead round the island
          nsLake = smoothstep(0.5, 0.95, nsCal.x) * uCald.y;
          if (nsLake > 0.0) {
            vec2 lq = nsCal.yz;
            float lw = (ns_fbm(nsXU * 0.004 + 3.0, 71u, 3) - 0.5) * 0.22;
            float rc = length((lq - vec2(0.1, -0.09)) * vec2(1.0, 1.2)) + lw;
            float open = 1.0 - smoothstep(0.33, 0.37, rc);
            float thin = (1.0 - smoothstep(0.37, 0.5, rc)) * (1.0 - open);
            float swept = smoothstep(0.46, 0.6, ns_fbm(nsXU * vec2(0.010, 0.004) + 9.0, 72u, 3)) * (1.0 - smoothstep(0.85, 0.97, length(lq)));
            float ridge = (1.0 - smoothstep(0.0, 0.012, abs(ns_vnoise(nsXU * 0.0045, 73u) - 0.5))) * (1.0 - open - thin);
            vec3 greyIce = vec3(0.10, 0.13, 0.16) * (0.85 + 0.3 * ns_vnoise(nsXU * 0.05, 74u));
            vec3 lakeCol = mix(snowCol * vec3(0.86, 0.9, 0.96) * (1.0 - 0.25 * ridge) + ridge * 0.12, greyIce, max(swept * 0.85 * (1.0 - ridge), thin));
            nsAlbedo = mix(nsAlbedo, lakeCol, nsLake);
            nsIce = nsLake * max(swept * 0.85 * (1.0 - ridge), thin);
            nsWater = max(nsWater, nsLake * open);
          }
          nsAlbedo = mix(nsAlbedo, vec3(0.012, 0.018, 0.026), nsWater);
          diffuseColor.rgb = nsAlbedo;
        }`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        // keep HDR finite: a GGX spike over half-float max would poison the bloom chain (black frame)
        gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(800.0));
        // mist lying in the caldera (Mashu is fog-bound a third of the year): height fog pooled below the rim
        if (uCald.y > 0.5) {
          float inBowl = 1.0 - smoothstep(1.2, 1.6, length(nsCal.yz));
          float lowY = 1.0 - smoothstep(NS_LAKE, NS_LAKE + 75.0, nsWorldPos.y);
          float far = smoothstep(150.0, 1300.0, length(cameraPosition - nsWorldPos));
          float bank = 0.55 + 0.45 * ns_vnoise(nsXU * 0.0025 + vec2(uTime * 0.004, 0.0), 75u);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, inBowl * lowY * far * bank * 0.5);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.95, nsBallast);
        {
          // dry, weathered rock is matte; only seepage streaks are damp. Relief too fine for the pixel widens the
          // lobe further (Toksvig-style), so cliffs never read as polished plastic at a distance.
          float seep = smoothstep(0.72, 0.9, ns_vnoise(vec2(nsWc * 0.15, nsWorldPos.y * 0.012), 62u));
          float rockR = mix(mix(0.86, 0.94, ns_vnoise(nsXU * 0.3, 65u)), 0.55, seep);
          rockR = mix(rockR, 1.0, smoothstep(0.08, 0.8, nsFw) * 0.6);
          roughnessFactor = mix(roughnessFactor, rockR, nsRock);
        }
        roughnessFactor = mix(roughnessFactor, 0.32, nsIce);     // wind-swept lake ice: dull, frosted
        roughnessFactor = mix(roughnessFactor, 0.06, nsWater);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // multi-scale wind drifts (drifts / sastrugi / ripples), shoulders by the ballast stay plain
          float snowy = (1.0 - nsBallast) * (1.0 - nsRock) * smoothstep(1.9, 3.6, abs(nsXU.x)) * (1.0 - nsWater) * (1.0 - 0.7 * nsIce);
          vec2 dSlope; float dCrest, dValley;
          float dRough = ns_snowDrift(nsXU, nsFw, dSlope, dCrest, dValley);
          vec3 bw = vec3(-dSlope.x, 0.0, dSlope.y) * snowy;    // world normal: u runs along −z
          // rock relief: blocky joints in the plane of the cliff (x along the wall, y up)
          vec2 rq = vec2(nsWc * 0.12, nsWorldPos.y * 0.12);
          float r0 = ns_vnoise(rq, 63u) + 0.4 * ns_vnoise(rq * 3.3, 64u);
          float rx = ns_vnoise(rq + vec2(0.1, 0.0), 63u) + 0.4 * ns_vnoise((rq + vec2(0.1, 0.0)) * 3.3, 64u);
          float ry = ns_vnoise(rq + vec2(0.0, 0.1), 63u) + 0.4 * ns_vnoise((rq + vec2(0.0, 0.1)) * 3.3, 64u);
          bw += vec3(-(rx - r0), -(ry - r0), -(rx - r0) * 0.5) * 3.2 * nsRock * (1.0 - smoothstep(0.15, 1.2, nsFw));
          // cat's-paw ripples on open water (two drifting value-noise layers)
          if (nsWater > 0.0) {
            vec2 wq = nsXU * 0.35 + vec2(uTime * 0.05, 0.0);
            float w0 = ns_vnoise(wq, 76u) + 0.5 * ns_vnoise(wq * 2.7 - vec2(0.0, uTime * 0.08), 77u);
            float wx = ns_vnoise(wq + vec2(0.05, 0.0), 76u) + 0.5 * ns_vnoise((wq + vec2(0.05, 0.0)) * 2.7 - vec2(0.0, uTime * 0.08), 77u);
            float wz = ns_vnoise(wq + vec2(0.0, 0.05), 76u) + 0.5 * ns_vnoise((wq + vec2(0.0, 0.05)) * 2.7 - vec2(0.0, uTime * 0.08), 77u);
            bw += vec3(-(wx - w0), 0.0, (wz - w0)) * 0.9 * nsWater * (1.0 - smoothstep(0.3, 3.0, nsFw));
          }
          normal = normalize(normal + (viewMatrix * vec4(bw, 0.0)).xyz);
          float flatSnow = (1.0 - nsIce) * smoothstep(0.7, 0.95, nsZone.y);
          nsCrest = dCrest * snowy * flatSnow;
          nsValley = clamp(dValley, 0.0, 1.0) * snowy * flatSnow;
          // hollows hold a faintly blue-violet snowpack; lit crests stay white
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.74, 0.76, 0.98), nsValley * 0.7);
          // detail too fine for the pixel becomes roughness (no glossy plastic at a distance, no shimmer)
          roughnessFactor = mix(roughnessFactor, min(1.0, 0.9 + dRough), (1.0 - nsBallast) * (1.0 - nsRock) * (1.0 - nsIce) * (1.0 - nsWater));
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 Nw = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
          vec3 spC = ns_spill(nsWorldPos, Nw, 0.15);   // window area lights, shaded with the snow's own normal
          float sp = dot(spC, vec3(0.2126, 0.7152, 0.0722)) * 1.6;
          vec3 pools = ns_pools(nsWorldPos, Nw, 0.5);
          totalEmissiveRadiance += spC * nsAlbedo * 1.05;
          totalEmissiveRadiance += pools * nsAlbedo;
          float snowy = (1.0 - nsBallast) * (1.0 - nsRock) * (1.0 - nsWater);
          nsSnowy = snowy * (1.0 - nsIce);
          vec3 V = normalize(cameraPosition - nsWorldPos);
          float dist = length(cameraPosition - nsWorldPos);
          ivec2 cell = ivec2(floor(nsXU * 40.0));
          // cool blue-violet skylight pooling in the hollows and on slopes turned from the moon; lit peaks stay white
          float nlm = dot(Nw, uMoonDir);
          float shade = 1.0 - smoothstep(-0.1, 0.45, nlm);
          float hollow = 0.15 + 0.85 * nsValley;
          totalEmissiveRadiance += vec3(0.034, 0.030, 0.088) * (0.35 + 1.0 * shade) * hollow * snowy * uSkyScale;
          // soft scattering in the snowpack: wrap past the terminator + a velvet rim along the mounds
          totalEmissiveRadiance += ns_snowVelvet(Nw, V, uMoonDir, uMoonColor, nsCrest) * nsSnowy;
          // warm translucency where tungsten light reaches the snow (light diffusing a few mm under the surface)
          totalEmissiveRadiance += (spC + pools) * vec3(1.0, 0.78, 0.6) * 0.18 * snowy;

          // ice-crystal glints, footprint-aware (ns_snowGlints): moon, our window light, nearby lamps
          float glintFade = (1.0 - smoothstep(60.0, 160.0, dist)) * nsSnowy * uSparkle;
          if (glintFade > 0.0) {
            vec3 gl = uMoonColor * ns_snowGlints(nsXU, Nw, V, uMoonDir, nsFw) * max(nlm, 0.0) * 30.0;
            if (sp > 0.01) {
              // our carriage windows: light leaves the nearest window on the near side of the train
              float wz = nsWorldPos.z - 3.9 * floor(nsWorldPos.z / 3.9 + 0.5);
              vec3 Lw = normalize(vec3(sign(nsWorldPos.x) * 1.5, 2.45, nsWorldPos.z - wz) - nsWorldPos);
              gl += uSpillColor * ns_snowGlints(nsXU, Nw, V, Lw, nsFw) * sp * 14.0;
            }
            for (int i = 0; i < 4; i++) {
              vec3 Lp = uPool[i].xyz - nsWorldPos;
              float att = max(0.0, 1.0 - dot(Lp, Lp) / (uPool[i].w * uPool[i].w));
              if (att > 0.0) gl += uPoolCol[i] * ns_snowGlints(nsXU, Nw, V, normalize(Lp), nsFw) * att * 10.0;
            }
            totalEmissiveRadiance += gl * glintFade;
          }
          totalEmissiveRadiance += uMoonColor * pow(max(dot(normalize(Nw + (nsHash3(cell, 86u) - 0.5) * 0.3), normalize(uMoonDir + V)), 0.0), 400.0) * nsWater * 4.0;
        }`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        // snow is a matte, scattering body: low F0 (the sparkle comes from the crystals), no clearcoat;
        // rock is dusty (a little under the clean-dielectric 4 %)
        material.specularColor *= mix(1.0, 0.3, nsSnowy) * mix(1.0, 0.7, nsRock);
        material.specularColorBlended = material.specularColor;
        #ifdef USE_CLEARCOAT
          material.clearcoat = 0.0;
        #endif
        #ifdef USE_SHEEN
          material.sheenColor = vec3(0.62, 0.7, 0.86) * (0.6 + 0.4 * nsCrest) * nsSnowy;
          material.sheenRoughness = 0.55;
        #endif`);
  };
  mat.customProgramCacheKey = () => `ns-ground-v6-${far ? 'far' : 'near'}-${sheen ? 's' : 'n'}`;
  return mat;
}

/** Far mountain ring: uniform FAR_STEP rows (no swimming), columns spanning ±chunk radius. */
function buildFarGeometry(R: number): THREE.BufferGeometry {
  const half: number[] = [0];
  let x = 0, step = 30;
  while (x < R * 1.05) {
    x += step;
    step = Math.min(step * 1.08, 110);   // fine enough that the caldera volcano and the rims are not faceted spikes
    half.push(x);
  }
  const cols = [...half.slice(1).reverse().map((v) => -v), ...half];
  const zs: number[] = [];
  for (let z = -R * 1.05; z <= R * 1.05; z += FAR_STEP) zs.push(z);
  const nx = cols.length, nz = zs.length;
  const pos = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const o = (j * nx + i) * 3;
    pos[o] = cols[i]; pos[o + 1] = 0; pos[o + 2] = zs[j];
  }
  const idx: number[] = [];
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    // skip quads wholly inside the corridor mesh (they'd be discarded anyway)
    const x0 = cols[i], x1 = cols[i + 1], z0 = zs[j], z1 = zs[j + 1];
    if (x0 > -980 && x1 < 2680 && z0 > -Z_AHEAD + 40 && z1 < Z_BEHIND - 40) continue;
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nx * nz * 3), 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), R * 2);
  return g;
}

// ---------------------------------------------------------------- instance fields

// ---------------------------------------------------------------- chalets

interface House { u: number; x: number; rot: number; s: number; seed: number; lit: boolean }

class HouseField {
  readonly body: THREE.InstancedMesh;
  readonly windows: THREE.InstancedMesh;
  readonly porch: THREE.InstancedMesh;
  private inst: THREE.InstancedBufferAttribute;
  private cache = new Map<WorldEvent, House[]>();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private sc = new THREE.Vector3();
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);
  readonly active: House[] = [];

  constructor(private max: number, bodyMat: THREE.Material, winMat: THREE.Material) {
    const parts = buildChalet();
    this.body = new THREE.InstancedMesh(parts.body, bodyMat, max);
    const wg = parts.windows;
    this.inst = new THREE.InstancedBufferAttribute(new Float32Array(max), 1);
    this.inst.setUsage(THREE.DynamicDrawUsage);
    wg.setAttribute('aInst', this.inst);
    this.windows = new THREE.InstancedMesh(wg, winMat, max);
    this.porch = new THREE.InstancedMesh(parts.porch, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.62, 0.3).multiplyScalar(7) }), max);
    for (const m of [this.body, this.windows, this.porch]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }
  }

  private housesFor(e: WorldEvent): House[] {
    let h = this.cache.get(e);
    if (h) return h;
    const r = mulberry32(e.seed);
    if (e.kind !== 'forest' && e.kind !== 'open' && e.kind !== 'chalet' && e.kind !== 'station' && e.kind !== 'crossing') { this.cache.set(e, []); return []; }
    const n = e.kind === 'chalet' ? 7 + Math.floor(r() * 4) : e.kind === 'station' ? 5 : e.kind === 'crossing' ? 2 : e.kind === 'open' ? 1 + Math.floor(r() * 3) : r() < 0.15 ? 1 : 0;
    h = [];
    for (let i = 0; i < n; i++) {
      const side = e.kind === 'station' ? (i < 3 ? 1 : -1) : r() < 0.55 ? 1 : -1;
      const near = e.kind === 'station' ? 22 + r() * 30 : e.kind === 'crossing' ? 14 + r() * 26 : e.kind === 'chalet' ? 20 + Math.pow(r(), 1.3) * 110 : 32 + r() * 160;
      const u = e.kind === 'crossing' ? (e.start + e.end) / 2 + (r() - 0.5) * 50 : e.start + 20 + r() * Math.max(10, e.end - e.start - 40);
      const x = side * near;
      h.push({ u, x, rot: (side > 0 ? -Math.PI / 2 : Math.PI / 2) + (r() - 0.5) * 0.7, s: 0.85 + r() * 0.4, seed: Math.floor(r() * 997), lit: r() < 0.85 });
    }
    this.cache.set(e, h);
    return h;
  }

  /** Forget houses of events that left the window (the schedule is a sliding window). */
  prune(keep: readonly WorldEvent[]) {
    for (const k of this.cache.keys()) if (!keep.includes(k)) this.cache.delete(k);
  }

  update(events: WorldEvent[], d: number, anchor: number) {
    if (this.cache.size > 48) this.prune(events);
    this.active.length = 0;
    for (const e of events) for (const h of this.housesFor(e)) {
      if (h.u < d - Z_BEHIND || h.u > d + Z_AHEAD) continue;
      if (this.active.length < this.max) this.active.push(h);
    }
    for (let i = 0; i < this.max; i++) {
      const h = this.active[i];
      if (!h) {
        this.body.setMatrixAt(i, this.zero);
        this.windows.setMatrixAt(i, this.zero);
        this.porch.setMatrixAt(i, this.zero);
        continue;
      }
      const c = Math.cos(h.rot), sn = Math.sin(h.rot);
      let y = Infinity;
      for (const [ox, oz] of [[-3.5, -3], [3.5, -3], [-3.5, 3], [3.5, 3]]) {
        const wx = h.x + (ox * c + oz * sn) * h.s, wz = h.u - (-ox * sn + oz * c) * h.s;
        y = Math.min(y, terrainHeight(wx, wz));
      }
      this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), h.rot);
      this.m.compose(this.v.set(h.x, y - 0.2, anchor - h.u), this.q, this.sc.setScalar(h.s));
      this.body.setMatrixAt(i, this.m);
      this.windows.setMatrixAt(i, h.lit ? this.m : this.zero);
      this.porch.setMatrixAt(i, h.lit ? this.m : this.zero);
      this.inst.setX(i, h.seed);
    }
    this.body.instanceMatrix.needsUpdate = true;
    this.windows.instanceMatrix.needsUpdate = true;
    this.porch.instanceMatrix.needsUpdate = true;
    this.inst.needsUpdate = true;
  }

  /** World-space porch light positions (train-local), for the light-pool picker. */
  porchLight(h: House, d: number, out: THREE.Vector3) {
    const c = Math.cos(h.rot), sn = Math.sin(h.rot);
    const ox = 0.85, oz = 3.6;
    return out.set(h.x + (ox * c + oz * sn) * h.s, terrainHeight(h.x, h.u) + 2.4 * h.s, d - (h.u - (-ox * sn + oz * c) * h.s));
  }
}

// ---------------------------------------------------------------- system

interface PoolCand { x: number; y: number; z: number; r: number; c: THREE.Color; k: number }

export const OPENING: [WorldEventKind, number][] = [
  ['forest', 520], ['chalet', 460], ['forest', 360], ['crossing', 90], ['open', 380], ['station', 270],
  ['forest', 420],
];
/** Centre (track u) of the caldera bowl for a caldera event: a little behind mid-event. */
export const calderaCentre = (e: WorldEvent) => 0.5 * (e.start + e.end) - 100;

/** The climb: foothills → a long run along the rim of the caldera lake → birch forest → a long, black tunnel through
 *  the ridge → foothills and forest. (The gorge and its arch bridge are no longer scheduled; the code remains.) */
export const MOUNTAINS: [WorldEventKind, number][] = [
  ['foothills', 700], ['caldera', 1800], ['forest', 280], ['tunnel', 760], ['foothills', 750], ['forest', 800],
];
export const LENGTHS: Record<WorldEventKind, [number, number]> = {
  forest: [450, 850], open: [380, 700], chalet: [420, 600], station: [250, 290], crossing: [80, 100],
  tunnel: [280, 440], bridge: [200, 300], foothills: [600, 800], pass: [900, 1400], caldera: [1700, 1900], gorge: [720, 800],
  portal: [1250, 1250],
  avenue: [500, 900], canyon: [600, 1000], shuto: [400, 700], canal: [450, 800], arcology: [700, 1100], bay: [600, 1000],
  erg: [700, 1300], flats: [500, 900], pylons: [600, 1100], halt: [250, 290],
};

/** Where our compartment stops relative to the platform centre (m along the line): nameboard just ahead. */
const STOP_OFFSET = 1.8;

export class EnvironmentSystem implements WorldSystem {
  readonly name = 'environment';
  readonly root = new THREE.Group();
  readonly scroll = new THREE.Group();
  private ground: THREE.Mesh;
  private veg: VegetationSystem;
  private houses: HouseField;
  private sleepers: THREE.InstancedMesh;
  private poles: THREE.InstancedMesh;
  private wires: THREE.LineSegments;
  private farGround: THREE.Mesh;
  private stationMats: StationMaterials;
  /** The near-track kit once loaded (bridges and halts built after that use it). */
  nearKit: { kit: KitData; tex: KitTextures } | null = null;
  /** Stations built for the events in view (one at a time in practice), keyed by event start. */
  private stations = new Map<number, BuiltStation>();
  /** Every station event seen in the schedule, in line order: ordinal → variant / name (deterministic per run). */
  private stationInfo = new Map<number, { ord: number; variant: StationVariant; name: number }>();
  private stationOrd = 0;
  private lastVariant: StationVariant | '' = '';
  private crossing: CrossingParts;
  private tunnels = new Map<number, TunnelParts>();
  private tunnelMat: THREE.Material;
  private lampMat: THREE.MeshBasicMaterial;
  private anchor = 0;
  private poleFirst = Number.NaN;
  private readonly polePitch = 46;
  private readonly poleX = -5.6;
  private readonly poleSlots = Math.ceil(SPAN / 46) + 1;
  readonly schedule: WorldEvent[] = [];
  railMaterial!: THREE.MeshStandardMaterial;
  bodyPoolTargets: THREE.Material[] = [];
  private camera?: THREE.Camera;
  private cands: PoolCand[] = [];
  private candPool: PoolCand[] = Array.from({ length: 80 }, () => ({ x: 0, y: 0, z: 0, r: 1, c: new THREE.Color(), k: 0 }));
  private tv = new THREE.Vector3();
  private warm = new THREE.Color(1.0, 0.62, 0.3);
  private red = new THREE.Color(1.0, 0.08, 0.03);
  private crossingEvent?: WorldEvent;
  gorgeEvent?: WorldEvent;
  private bridges = new Map<number, BridgeParts>();
  private bridgeMats?: { steel: THREE.MeshStandardMaterial; concrete: THREE.MeshStandardMaterial; lamp: THREE.MeshBasicMaterial; kit?: { kit: KitData; material: THREE.Material } | null };
  headlampZ?: number;
  private head = new THREE.Color(1.0, 0.9, 0.75);

  private seedBase: number;
  constructor(scene: THREE.Scene, tier: QualityTier, seed: number) {
    this.seedBase = seed | 0;
    const counts = TIER_COUNTS[tier];
    this.root.name = 'environment';
    scene.add(this.root);
    this.root.add(this.scroll);
    setSchedule(this.schedule); // filled & streamed by the JourneyDirector

    const sheen = tier !== 'low';
    this.ground = new THREE.Mesh(buildGroundGeometry(counts.groundCols), buildGroundMaterial(false, sheen));
    const R = CHUNK_RADIUS[tier];
    U.uChunkR.value = R;
    this.farGround = new THREE.Mesh(buildFarGeometry(R), buildGroundMaterial(true, sheen));
    this.farGround.name = 'far-ground';
    this.farGround.frustumCulled = false;
    this.root.add(this.farGround);
    this.ground.name = 'ground';
    this.ground.frustumCulled = false;
    this.root.add(this.ground);

    // winter vegetation (systems/vegetation): 4 tree archetypes + grass, ecologically placed, streamed in strips
    this.veg = new VegetationSystem(this.scroll, tier, (u, x) => this.ecoAt(u, x), {
      behind: Z_BEHIND, ahead: Z_AHEAD, poleX: -5.6, seed, minX: (side) => (side > 0 ? 14 : 8),
    });

    const solidMat = patchWorldMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), { spill: true, snowCap: 0.85 });
    this.houses = new HouseField(counts.houses, solidMat, makeInteriorWindowMaterial(true));
    this.scroll.add(this.houses.body, this.houses.windows, this.houses.porch);

    this.sodium = new THREE.Color(1.0, 0.52, 0.16);
    this.lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.72, 0.42).multiplyScalar(9) });
    // near-track Blender kit (coping, tactile tiles, fences, lamps, benches) for stations built after it loads
    void Promise.all([loadKit('rail-near'), loadKitTextures(tier === 'low' ? 256 : 512)]).then(([kit, tex]) => {
      if (!kit || !tex) return;
      this.stationMats.kit = { kit, material: makeKitMaterial(tex, { spill: true, snowCap: 0.85 }) };
      this.nearKit = { kit, tex };
    });
    this.stationMats = {
      solid: solidMat,
      glow: (() => {
        // unlit, vertex-coloured (HDR), but bent with the track and fogged like everything else
        const m = patchWorldMaterial(new THREE.MeshBasicMaterial({ vertexColors: true }) as unknown as THREE.MeshStandardMaterial, {});
        const prev = m.onBeforeCompile.bind(m);
        m.onBeforeCompile = (sh, r) => {
          sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <beginnormal_vertex>\n#include <begin_vertex>');
          prev(sh, r);
        };
        return m as unknown as THREE.Material;
      })(),
      windows: makeInteriorWindowMaterial(false),
      board: (t) => patchWorldMaterial(new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 }), { spill: true }),
    };
    const roadMat = patchWorldMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), { spill: true });
    this.crossing = buildCrossing(solidMat, roadMat);
    this.crossing.group.visible = false;
    this.scroll.add(this.crossing.group);
    this.tunnelMat = makeGraniteMaterial(tier);

    // Track
    const sleeperPitch = 0.65;
    const sleeperCount = Math.ceil(SPAN / sleeperPitch);
    const sleeperMat = patchWorldMaterial(new THREE.MeshStandardMaterial({ color: '#4d4a47', roughness: 0.95 }), {
      spill: true, snowCap: 0.55,
    });
    this.sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(2.5, 0.14, 0.24), sleeperMat, sleeperCount);
    const m = new THREE.Matrix4();
    for (let i = 0; i < sleeperCount; i++) {
      m.makeTranslation(0, -0.235, -Z_AHEAD + i * sleeperPitch);
      this.sleepers.setMatrixAt(i, m);
    }
    this.sleepers.frustumCulled = false;
    this.sleepers.userData.pitch = sleeperPitch;
    this.root.add(this.sleepers);

    const railGeo = mergeGeometries([0.7175, -0.7175].flatMap((x) => {
      const seg = Math.ceil((SPAN + 40) / 3);
      const head = new THREE.BoxGeometry(0.072, 0.045, SPAN + 40, 1, 1, seg);
      head.translate(x, -0.0225, -Z_AHEAD / 2 + Z_BEHIND / 2);
      const web = new THREE.BoxGeometry(0.02, 0.1, SPAN + 40, 1, 1, seg);
      web.translate(x, -0.095, -Z_AHEAD / 2 + Z_BEHIND / 2);
      const foot = new THREE.BoxGeometry(0.13, 0.02, SPAN + 40, 1, 1, seg);
      foot.translate(x, -0.155, -Z_AHEAD / 2 + Z_BEHIND / 2);
      return [head, web, foot];
    }));
    this.railMaterial = patchWorldMaterial(
      new THREE.MeshStandardMaterial({ color: '#8a8d94', roughness: 0.25, metalness: 0.9 }), { spill: true });
    const rails = new THREE.Mesh(railGeo, this.railMaterial);
    rails.name = 'rails';
    rails.frustumCulled = false;
    this.root.add(rails);

    const pole = new THREE.CylinderGeometry(0.11, 0.15, 8.5, 7, 1);
    pole.translate(0, 4.25, 0);
    const arm = new THREE.BoxGeometry(1.5, 0.1, 0.1);
    arm.translate(0, 7.9, 0);
    const arm2 = new THREE.BoxGeometry(1.1, 0.09, 0.09);
    arm2.translate(0, 7.3, 0);
    const poleMat = patchWorldMaterial(new THREE.MeshStandardMaterial({ color: '#2b2622', roughness: 0.9 }), {
      spill: true, snowCap: 0.8,
    });
    this.poles = new THREE.InstancedMesh(mergeGeometries([pole, arm, arm2]), poleMat, this.poleSlots);
    this.poles.frustumCulled = false;
    this.scroll.add(this.poles);
    const wireSegs = 10;
    const wireGeo = new THREE.BufferGeometry();
    wireGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.poleSlots * 3 * wireSegs * 2 * 3), 3));
    this.wires = new THREE.LineSegments(wireGeo, patchBendOnly(new THREE.LineBasicMaterial({ color: '#0c0f14', transparent: true, opacity: 0.85 })));
    this.wires.frustumCulled = false;
    this.wires.userData.segs = wireSegs;
    this.scroll.add(this.wires);

  }

  setCamera(c: THREE.Camera) {
    this.camera = c;
  }

  // ---- schedule

  eventAt(u: number): WorldEvent | undefined {
    const sch = this.schedule;
    let lo = 0, hi = sch.length - 1;
    if (!sch.length || u < sch[0].start) return undefined;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (sch[mid].start <= u) lo = mid; else hi = mid - 1;
    }
    return u < sch[lo].end ? sch[lo] : undefined;
  }

  /** Route context for the vegetation (placement.ts): forest capacity, open-field character, deciduous affinity. */
  private ecoAt(u: number, x: number): Eco {
    const e = this.eventAt(u), ax = Math.abs(x);
    switch (e?.kind) {
      case 'open': return { forest: ax < 90 ? 0.3 : 0.75, open: 1, decid: 0.55 };
      case 'chalet': return { forest: ax < 140 ? 0.12 : 0.7, open: 0.8, decid: 0.6 };
      case 'station': return { forest: ax < 70 ? 0 : 0.6, open: 0.5, decid: 0.4 };
      case 'crossing': return { forest: ax < 40 ? 0.15 : 0.9, open: 0.3, decid: 0.35 };
      case 'tunnel': case 'portal': return { forest: 1, open: 0, decid: 0.1 };
      case 'avenue': case 'canyon': case 'shuto': case 'canal': case 'arcology': case 'bay':
      case 'erg': case 'flats': case 'pylons': case 'halt': return { forest: 0, open: 0, decid: 0 };
      case 'foothills': return { forest: 0.9, open: 0.1, decid: 0.25 };
      case 'pass': return { forest: 0.9, open: 0, decid: 0.15 };
      case 'caldera': {
        // the rim: forest behind the line; on the lake side a thin fringe of bare birch, nothing on the ice,
        // and sparse snowy woods on the far rim
        if (x < 0) return { forest: 0.85, open: 0.1, decid: 0.35 };
        const h = terrainHeight(x, u);
        if (h < CALDERA.lake + 1.5) return { forest: 0, open: 0, decid: 0 };
        return x < 400 ? { forest: 0.22, open: 0.4, decid: 0.95 } : { forest: 0.45, open: 0.2, decid: 0.5 };
      }
      case 'gorge': return { forest: terrainHeight(x, u) < -15 ? 0 : 0.75, open: 0, decid: 0.3 };
      default: return { forest: x < 0 ? 1 : 0.9, open: 0.15, decid: 0.3 };
    }
  }

  // ---- mountains (unchanged)
  private writePoles(d: number) {
    const first = Math.floor((d - Z_BEHIND) / this.polePitch) + 1;
    if (first === this.poleFirst) return;
    this.poleFirst = first;
    const m = new THREE.Matrix4();
    const wpos = this.wires.geometry.getAttribute('position') as THREE.BufferAttribute;
    const segs = this.wires.userData.segs as number;
    const tops: THREE.Vector3[] = [];
    const hidden: boolean[] = [];
    for (let k = 0; k < this.poleSlots; k++) {
      const u = (first + k) * this.polePitch;
      const ev = this.eventAt(u);
      const loop = ev?.kind === 'station' && this.infoFor(ev).variant === 'C' && Math.abs(u - (ev.start + ev.end) / 2) < 95;
      const hide = ((ev?.kind === 'tunnel' || ev?.kind === 'portal') && u > ev.start - 30 && u < ev.end + 30) || (ev?.kind === 'gorge') || loop || terrainHeight(this.poleX, u) < -6;
      hidden.push(hide);
      const y = terrainHeight(this.poleX, u) - 0.3;
      const lean = Math.sin(u * 0.37) * 0.025;
      if (hide) m.makeScale(0, 0, 0); else m.makeRotationZ(lean).setPosition(this.poleX, y, this.anchor - u);
      this.poles.setMatrixAt(k, m);
      tops.push(new THREE.Vector3(this.poleX - lean * 7.9, y + 7.95, this.anchor - u));
    }
    this.poles.instanceMatrix.needsUpdate = true;
    let o = 0;
    const offs = [-0.65, 0.0, 0.65];
    for (let k = 0; k < this.poleSlots; k++) {
      const last = k + 1 >= this.poleSlots;
      const a = tops[k], b = tops[Math.min(k + 1, this.poleSlots - 1)];
      const cut = last || hidden[k] || hidden[k + 1];
      for (const dx of offs) for (let sgm = 0; sgm < segs; sgm++) {
        for (const t of [sgm / segs, (sgm + 1) / segs]) {
          if (cut) { wpos.setXYZ(o++, a.x, a.y, a.z); continue; }
          const sag = 4 * t * (1 - t) * 0.9;
          wpos.setXYZ(o++, a.x + dx + (b.x - a.x) * t, a.y + (b.y - a.y) * t - sag, a.z + (b.z - a.z) * t);
        }
      }
    }
    wpos.needsUpdate = true;
  }

  private initialised = false;

  private sodium!: THREE.Color;
  private cand(x: number, y: number, z: number, r: number, c: THREE.Color, k: number) {
    const i = this.cands.length;
    if (i >= this.candPool.length) return;
    const p = this.candPool[i];
    p.x = x; p.y = y; p.z = z; p.r = r; p.c.copy(c); p.k = k;
    this.cands.push(p);
  }

  update(s: WorldState): void {
    const d = s.train.trackDistance;
    const anchor = Math.floor(d / ORIGIN_STEP) * ORIGIN_STEP;

    // events in range
    s.events.length = 0;
    for (const e of this.schedule) {
      if (e.end < d - Z_BEHIND - 60) continue;
      if (e.start > d + Z_AHEAD + 60) break;
      s.events.push(e);
    }
    // mountain zones + gorge for the terrain (CPU mirror + uniforms), from a wider window than s.events
    let mi = 0;
    let gorge: WorldEvent | undefined;
    for (const e of this.schedule) {
      if (e.end < d - 900) continue;
      if (e.start > d + 1400) break;
      const ridge = e.kind === 'tunnel' && s.journey.biome === 'hokkaido';
      if (e.kind === 'pass' || e.kind === 'foothills' || e.kind === 'gorge' || ridge) {
        if (mi < 4) {
          // the Hokkaido tunnel bores through a wooded ridge (high ground both sides, like the old gorge plateau)
          const amp = e.kind === 'pass' ? 1 : e.kind === 'gorge' ? 1 : ridge ? 0.5 : 0.4;
          const plateau = e.kind === 'gorge' || ridge ? 1 : 0;
          zones.mtn[mi] = [e.start, e.end, amp, plateau];
          U.uMtn.value[mi].set(e.start, e.end, amp, plateau);
          mi++;
        }
      }
      if (e.kind === 'gorge' && !gorge) gorge = e;
    }
    for (; mi < 4; mi++) { zones.mtn[mi] = [1e9, -1e9, 0, 0]; U.uMtn.value[mi].set(1e9, -1e9, 0, 0); }
    // the caldera reaches ~2 km around its centre (the bowl and the lowered ring): switch it on well beyond the fog
    let cal: WorldEvent | undefined;
    for (const e of this.schedule) {
      if (e.kind !== 'caldera') continue;
      const cu = calderaCentre(e);
      if (Math.abs(cu - d) < 5200) { cal = e; break; }
      if (cu - d > 5200) break;
    }
    caldera.cu = cal ? calderaCentre(cal) : 1e9;
    caldera.active = cal ? 1 : 0;
    U.uCald.value.set(caldera.cu, caldera.active, 0, 0);
    const gChanged = (gorge?.start ?? 1e9) !== zones.gorge.start;
    zones.gorge.start = gorge?.start ?? 1e9;
    zones.gorge.end = gorge?.end ?? -1e9;
    zones.gorge.active = gorge ? 1 : 0;
    U.uGorge.value.set(zones.gorge.start, zones.gorge.end, zones.gorge.depth, zones.gorge.active);
    this.gorgeEvent = gorge;

    // the line's curves and grades around the train
    integrateBend(d);
    s.train.curvature = curvatureAt(d);
    s.train.grade = gradeAt(d);
    s.train.heading += s.train.curvature * s.train.velocity * s.dt;

    // nearest tunnel drives the terrain hill (CPU + GPU) and the enclosure
    let tun: WorldEvent | undefined;
    for (const e of s.events) if (e.kind === 'tunnel' || e.kind === 'portal') { tun = e; break; }
    const ts = tun ? tun.start : 1e9, te = tun ? tun.end : -1e9;
    const tunnelChanged = ts !== tunnelState.start;
    tunnelState.start = ts;
    tunnelState.end = te;
    U.uTunnel.value.set(ts, te);
    U.uTunnelZ.value.set(d - te, d - ts);
    // enclosure follows the viewer: a camera outside the portal still sees the night outside
    const uView = d - (this.camera?.position.z ?? 0);
    const depth = tun ? Math.min(uView - ts, te - uView) : -1e9;
    s.atmosphere.enclosure = smoothstep(-8, 30, depth);

    const first = !this.initialised;
    if (first) {
      this.anchor = anchor;
      this.initialised = true;
    } else if (anchor !== this.anchor || tunnelChanged || gChanged) {
      this.anchor = anchor;
      this.poleFirst = Number.NaN;
    }
    this.scroll.position.z = d - this.anchor;
    // plant the whole window at once after a (re)start, then ≤ 3 strips (24 m) per frame
    this.veg.update(d, this.anchor, tunnelChanged || gChanged, first ? 1e9 : 3);
    this.writePoles(d);
    this.houses.update(s.events, d, this.anchor);

    const base = Math.floor(d / GROUND_STEP) * GROUND_STEP;
    U.uDistBase.value = base;
    this.ground.position.z = d - base;
    this.sleepers.position.z = d % (this.sleepers.userData.pitch as number);
    const fb = Math.floor(d / FAR_STEP) * FAR_STEP;
    U.uFarBase.value = fb;
    this.farGround.position.z = d - fb;

    // ---- set pieces
    this.cands.length = 0;
    const st = s.events.find((e) => e.kind === 'station');
    this.registerStations();
    for (const [k, b] of this.stations) if (!st || st.start !== k) { this.scroll.remove(b.group); b.dispose(); this.stations.delete(k); }
    if (st) {
      const mid = (st.start + st.end) / 2;
      let b = this.stations.get(st.start);
      if (!b) {
        const info = this.infoFor(st);
        const N = STATION_NAMES.length;
        b = buildHokkaidoStation(info.variant, st.seed, mid, STATION_NAMES[info.name], STATION_NAMES[(info.name + N - 1) % N],
          STATION_NAMES[(info.name + 1) % N], info.ord + 1, this.stationMats);
        this.stations.set(st.start, b);
        this.scroll.add(b.group);
      }
      b.group.position.z = this.anchor - mid;
      for (const l of b.lights) this.cand(l.x, l.y, d - mid + l.z, l.r, l.c, l.k);
    }
    this.stationStop(s, d);

    const cr = s.events.find((e) => e.kind === 'crossing');
    this.crossing.group.visible = !!cr;
    if (cr) {
      const mid = (cr.start + cr.end) / 2;
      if (this.crossingEvent !== cr) this.fitRoad(mid);
      this.crossingEvent = cr;
      this.crossing.group.position.z = this.anchor - mid;
      const phase = Math.sin(s.time * Math.PI * 2 * 0.9) > 0;
      (this.crossing.flashA.material as THREE.MeshBasicMaterial).color.copy(this.red).multiplyScalar(phase ? 14 : 0.15);
      (this.crossing.flashB.material as THREE.MeshBasicMaterial).color.copy(this.red).multiplyScalar(phase ? 0.15 : 14);
      for (const l of this.crossing.lampsA) this.cand(l.x, l.y, d - mid + l.z, 6.5, this.red, phase ? 1.6 : 0);
      for (const l of this.crossing.lampsB) this.cand(l.x, l.y, d - mid + l.z, 6.5, this.red, phase ? 0 : 1.6);
    }

    for (const [k, t] of this.tunnels) if (!s.events.some((e) => e.seed === k)) { t.group.visible = false; }
    if (tun) {
      let t = this.tunnels.get(tun.seed);
      if (!t) {
        for (const [k, old] of this.tunnels) { this.scroll.remove(old.group); old.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); this.tunnels.delete(k); }
        t = buildTunnel(tun.end - tun.start, this.tunnelMat, this.lampMat, tun.seed, tun.kind === 'portal');
        this.tunnels.set(tun.seed, t);
        this.scroll.add(t.group);
      }
      t.group.visible = true;
      t.group.position.z = this.anchor - tun.start;
      // the bore is black but for sparse sodium service lamps on the right wall (and the train's own windows)
      // (cluster lamps throw slightly tighter pools, so the three read as three on the stone)
      t.lamps.forEach((l, i) => this.cand(l.x, l.y, d - tun.start + l.z, t!.cluster[i] ? 6.2 : 7.5, this.sodium, 1.3));
    }

    // the great arch bridge over the gorge (built once per gorge, founded on the real canyon walls)
    for (const [k, b] of this.bridges) if (k !== gorge?.seed) { this.scroll.remove(b.group); b.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); this.bridges.delete(k); }
    if (gorge) {
      let br = this.bridges.get(gorge.seed);
      if (!br) {
        br = this.buildBridge(gorge);
        this.bridges.set(gorge.seed, br);
        this.scroll.add(br.group);
      }
      br.group.position.z = this.anchor - gorge.start;
      for (const l of br.lamps) this.cand(l.x, l.y, d - gorge.start + l.z, 6, this.red, 0.9);
    }

    // the lead car's headlamp lights the line ahead (bent with the track like everything else)
    if (this.headlampZ !== undefined) {
      this.cand(0, 0.8, this.headlampZ - 10, 9, this.head, 1.1);
      this.cand(0, 0.6, this.headlampZ - 26, 13, this.head, 0.7);
    }
    for (const h of this.houses.active) if (h.lit) {
      this.houses.porchLight(h, d, this.tv);
      this.cand(this.tv.x, this.tv.y, this.tv.z, 9 * h.s, this.warm, 0.9);
    }

    this.extraLights?.(s, this.addLight);
    this.writePools(s);
  }

  /** Desert halts (owner: the desert world): whether the sleeper stops there, and the name. */
  haltInfo?: (e: WorldEvent) => { stop: boolean; name: string } | null;
  /** Other worlds (Tokyo 4500) contribute practical lights to the shared pool selector. */
  extraLights?: (s: WorldState, add: (x: number, y: number, z: number, r: number, c: THREE.Color, k: number) => void) => void;
  private addLight = (x: number, y: number, z: number, r: number, c: THREE.Color, k: number) => this.cand(x, y, z, r, c, k);

  /** Vegetation review numbers (tests). */
  /** Give every station event in the schedule an ordinal, a variant (never the same twice running) and a name. */
  private registerStations() {
    for (const e of this.schedule) {
      if (e.kind !== 'station' || this.stationInfo.has(e.start)) continue;
      const ord = this.stationOrd++;
      const h = hash2(ord, 17, this.seedBase);
      let v: StationVariant = ord === 0 ? 'B' : h < 0.35 ? 'A' : h < 0.75 ? 'B' : 'C';
      if (v === this.lastVariant) v = v === 'A' ? 'B' : v === 'B' ? (h < 0.55 ? 'A' : 'C') : 'B';
      this.lastVariant = v;
      this.stationInfo.set(e.start, { ord, variant: v, name: (ord + Math.floor(hash2(3, 5, this.seedBase) * STATION_NAMES.length)) % STATION_NAMES.length });
    }
  }
  private infoFor(e: WorldEvent) {
    this.registerStations();
    return this.stationInfo.get(e.start) ?? { ord: 0, variant: 'B' as StationVariant, name: 0 };
  }
  /** Station name (romaji) and variant for an event (HUD / tests). */
  stationOf(e: WorldEvent) { const i = this.infoFor(e); return { ...i, ...STATION_NAMES[i.name] }; }

  /**
   * Station stops: the train brakes on a constant-deceleration profile so our compartment comes to rest beside the
   * platform (nameboard just ahead of the window), dwells, then pulls out gently. Braking starts from the schedule,
   * so it works at any speed setting (the service brake scales with it); a paused journey simply waits.
   */
  stopsEnabled = true;
  dwellSeconds = 28;
  private served = -1;
  private departFrom = NaN;
  private stationStop(s: WorldState, d: number) {
    const tr = s.train, ts = s.journey.trainSpeed;
    tr.cruiseVelocity = 19 * ts;
    tr.brake = 0.55 * Math.max(1, ts);
    tr.stopAt = NaN;
    // pulling out: ~0.45 m/s² (more at higher speed settings), blending to the normal cap over 150–500 m
    if (Number.isFinite(this.departFrom)) {
      const k = smoothstep(150, 500, d - this.departFrom);
      tr.accelCap = 0.45 + 0.25 * Math.max(0, ts - 1) + (3.0 - 0.45) * k;
      if (k >= 1) this.departFrom = NaN;
    } else tr.accelCap = 3.0;
    if (!this.stopsEnabled) { tr.stop = 'run'; return; }
    let next: WorldEvent | undefined;
    for (const e of this.schedule) {
      if ((e.kind !== 'station' && e.kind !== 'halt') || e.start === this.served) continue;
      if (e.kind === 'station' && this.infoFor(e).variant === 'A') continue;   // whistle-stops: the sleeper runs through
      if (e.kind === 'halt' && !this.haltInfo?.(e)?.stop) continue;         // desert: only staffed halts
      const mark = (e.start + e.end) / 2 + STOP_OFFSET;
      if (mark > d - 1 && mark < d + 4000) { next = e; break; }
    }
    if (!next) { tr.stop = Number.isFinite(this.departFrom) ? 'departing' : 'run'; return; }
    const mark = (next.start + next.end) / 2 + STOP_OFFSET;
    tr.stopAt = mark;
    tr.stopName = next.kind === 'halt' ? this.haltInfo?.(next)?.name ?? 'Halt' : this.stationOf(next).romaji;
    const x = mark - d;
    if (x < 0.05 && tr.velocity < 0.05) {
      if (tr.stop !== 'dwell') { tr.stop = 'dwell'; tr.dwellLeft = this.dwellSeconds; }
      if (ts > 0) tr.dwellLeft -= s.dt;                         // paused: the clock on the platform stops too
      if (tr.dwellLeft <= 0) { this.served = next.start; this.departFrom = d; tr.stop = 'departing'; tr.stopAt = NaN; }
    } else {
      tr.stop = tr.velocity * tr.velocity / (2 * tr.brake) > x - 40 ? 'braking' : 'run';
    }
  }

  /** QA: the lamps of the tunnel being drawn (track positions, cluster flags). */
  tunnelLamps() {
    const out: { start: number; end: number; kind: string; lamps: { u: number; cluster: boolean }[] }[] = [];
    for (const e of this.schedule) {
      const t = (e.kind === 'tunnel' || e.kind === 'portal') && this.tunnels.get(e.seed);
      if (t) out.push({ start: e.start, end: e.end, kind: e.kind, lamps: t.lamps.map((l, i) => ({ u: e.start - l.z, cluster: t.cluster[i] })) });
    }
    return out;
  }

  get vegetationStats() { return this.veg.stats(); }
  /** Per-frame instance culling (camera frustum ∩ window portal when seated). `off` draws everything (A-B). */
  cullVegetation(camera: THREE.Camera, portal: THREE.Plane[] | null, off = false) {
    if (off) this.veg.cullAll(); else this.veg.cull(this.scroll, camera, portal);
  }
  /** QA: world position of the k-th plant in a vegetation pool. */
  vegetationFind(key: string, k = 0) {
    const f = this.veg.find(key, k);
    if (!f) return null;
    this.scroll.updateWorldMatrix(true, false);
    const w = new THREE.Vector3(f.x, f.y, f.z).applyMatrix4(this.scroll.matrixWorld);
    return { x: w.x, y: w.y, z: w.z, s: f.s, n: f.n };
  }

  /** Show / hide the Hokkaido landscape (the rails, sleepers and tunnels are shared by both worlds). */
  setBiomeVisible(hokkaido: boolean) {
    for (const o of this.hokkaidoObjects) o.visible = hokkaido;
  }
  private get hokkaidoObjects(): THREE.Object3D[] {
    return [this.ground, this.farGround, ...this.veg.meshes,
      this.houses.body, this.houses.windows, this.houses.porch, this.poles, this.wires];
  }

  /** After the route was rebuilt or the train teleported: re-seed instance fields on the next update. */
  reinit() {
    this.initialised = false;
    this.served = -1; this.departFrom = NaN;
    for (const b of this.stations.values()) { this.scroll.remove(b.group); b.dispose(); }
    this.stations.clear(); this.stationInfo.clear(); this.stationOrd = 0; this.lastVariant = '';
    this.veg.reset();
    this.poleFirst = Number.NaN;
    this.houses.prune([]);
  }

  private buildBridge(g: WorldEvent): BridgeParts {
    if (!this.bridgeMats) {
      this.bridgeMats = {
        steel: patchWorldMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.45 }), { spill: true, snowCap: 0.7 }),
        concrete: patchWorldMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), { spill: true, snowCap: 0.85 }),
        lamp: patchBendOnly(new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.08, 0.04).multiplyScalar(12) })),
      };
    }
    this.bridgeMats.kit = this.stationMats.kit ?? null;
    const len = g.end - g.start;
    const target = -0.57 * zones.gorge.depth;
    // springings where the wall rock (at the rib line x≈11) reaches ~57 % of the gorge depth below the rails
    let ua = g.start, ub = g.end;
    for (let u = g.start; u < g.start + len / 2; u += 1) if (terrainHeight(11, u) < target) { ua = u; break; }
    for (let u = g.end; u > g.start + len / 2; u -= 1) if (terrainHeight(11, u) < target) { ub = u; break; }
    const spring = (u: number) => ({ z: -(u - g.start), y: Math.max(terrainHeight(11, u), terrainHeight(-11, u)) + 2 });
    return buildArchBridge({
      length: len,
      deckY: -0.32,
      springA: spring(ua),
      springB: spring(ub),
      ground: (x, z) => terrainHeight(x, g.start - z),
    }, this.bridgeMats);
  }

  private fitRoad(uMid: number) {
    const g = this.crossing.road.geometry;
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      const ax = Math.abs(x);
      const t = terrainHeight(x, uMid - z) + 0.06;
      p.setY(i, ax < 4.5 ? -0.03 : THREE.MathUtils.lerp(-0.03, t, smoothstep(4.5, 9, ax)));
    }
    p.needsUpdate = true;
    g.computeVertexNormals();
  }

  /** Choose the POOL_COUNT strongest/nearest practical lights for the shared uniform arrays. */
  private writePools(s: WorldState) {
    const cam = this.camera?.position ?? this.tv.set(0, 2, 0);
    const cx = cam.x, cy = cam.y, cz = cam.z;
    for (const c of this.cands) {
      const dx = c.x - cx, dy = c.y - cy, dz = c.z - cz;
      (c as PoolCand & { score: number }).score = c.k <= 0 ? 1e12 : (dx * dx + dy * dy + dz * dz) / (c.k * c.r * c.r);
    }
    this.cands.sort((a, b) => (a as PoolCand & { score: number }).score - (b as PoolCand & { score: number }).score);
    const flash = U.uWindowFlash.value.setRGB(0, 0, 0);
    let b0 = -1, b1 = -1, s0 = 0, s1 = 0;
    for (let i = 0; i < POOL_COUNT; i++) {
      const c = this.cands[i];
      const P = U.uPool.value[i], C = U.uPoolCol.value[i];
      if (!c || c.k <= 0) { P.set(0, -1000, 0, 0.001); C.setRGB(0, 0, 0); continue; }
      P.set(c.x, c.y, c.z, c.r);
      C.copy(c.c).multiplyScalar(c.k);
      // light reaching our compartment window (x≈1.5, y≈2.45, z≈0)
      const wx = c.x - 1.5, wy = c.y - 2.45, wz = c.z;
      const f = Math.max(0, 1 - (wx * wx + wy * wy + wz * wz) / (c.r * c.r * 1.6));
      if (c.x > 0) flash.r += c.c.r * c.k * f * f, flash.g += c.c.g * c.k * f * f, flash.b += c.c.b * c.k * f * f;
      // the two strongest at our window become real moving beam sources in the compartment
      const sc = c.x > 0.6 ? c.k * (c.c.r + c.c.g + c.c.b) * f * f : 0;
      if (sc > s0) { b1 = b0; s1 = s0; b0 = i; s0 = sc; } else if (sc > s1) { b1 = i; s1 = sc; }
    }
    [b0, b1].forEach((bi, k) => {
      const P = U.uWinSrc.value[k], C = U.uWinSrcCol.value[k];
      const c = bi >= 0 ? this.cands[bi] : null;
      if (!c) { P.set(0, -1e4, 0, 0.001); C.setRGB(0, 0, 0); return; }
      P.set(c.x, c.y, c.z, c.r); C.copy(c.c).multiplyScalar(c.k);
    });
    void s;
  }
}

