import * as THREE from 'three';
import { U } from '../../core/uniforms';
import { NOISE_GLSL, SPILL_GLSL, POOLS_GLSL } from '../../shaders/chunks';
import { BEND_GLSL } from '../../core/track';
import { BEND_PROJECT } from '../../systems/patches';
import type { QualityTier } from '../../types/world';
import { DUNES_GLSL } from './dunes';

/**
 * The sand sea's ground: one train-local grid whose vertices always sit on an anchored lattice (rows are banded
 * 3 / 12 / 48 m and the mesh snaps by SNAP = 48 m), so the dunes never swim or pop as the line scrolls.
 *
 * Shading — after Journey's sand (Alan Zucconi's breakdown), rebuilt for moonlight in our PBR pipeline:
 *  - sand normal: per-pixel dune normal (sharp brinks), wind ripples (two scales, warped, slope-masked: none on the
 *    slip faces or along the brink) and grain noise, each faded by its pixel footprint (uPxAngle) → no shimmer
 *  - contrast diffuse: Lambert pushed toward saturate(4 N·L), the crisp terminator on every crest
 *  - a faint warm, diffuse grazing lift on far slopes (deliberately not a wet / icy lobe)
 *  - micro-shimmer: quartz / mica grain facets (120 and 45 per metre, ~1 cell in 9, ~2° lobe), only within ~14 m,
 *    favouring grazing views; each density only lives while its cells span ≥ ~1.5 px — no snow-crystal sparkle
 *  - rim + crest scattering: velvet edge at grazing views, brinks glow when the moon is behind them
 *  - leeward slopes and troughs fall to a deep, matte, faintly velvet dark; lit crests stay warm ochre / moon-silver
 *  - geology (Dec 2026, geology.ts): inselberg rock (granite domes with desert-varnish streaks, sandstone buttes with
 *    strata) and gravel plains (reg: varnished pebbles over sand, on flats stretches and the aprons round each foot).
 *    Same Journey terms — their own albedo and grain normal (nlerp toward a noise direction), the same contrast
 *    diffuse / rim / glitter — with ripples and the ocean sheen switched off on them.
 */
export const SNAP = 48;
const BANDS = [3, 12, 48];

function rowsFor(m: number): number[] {
  // offsets ahead (+) / behind (−) of the train, in metres; each band is a lattice of its own step
  const edges = [-1800, -720, -144, 252, 984, 3360];
  const step = [BANDS[2], BANDS[1], BANDS[0], BANDS[1], BANDS[2]].map((s) => s * m);
  const zs: number[] = [];
  for (let b = 0; b < 5; b++) for (let o = edges[b]; o < edges[b + 1]; o += step[b]) zs.push(-o);
  zs.push(-edges[5]);
  return zs;
}
function colsFor(m: number): number[] {
  const bands: [number, number][] = [[9, 0.75], [30, 1.5], [120, 3], [600, 12], [3000, 48]];
  const half: number[] = [0];
  let x = 0;
  for (const [end, st] of bands) while (x < end - 1e-6) { x = Math.min(end, x + st * m); half.push(x); }
  return [...half.slice(1).reverse().map((v) => -v), ...half];
}

export function buildSandGeometry(tier: QualityTier): THREE.BufferGeometry {
  const m = tier === 'low' ? 2 : 1;
  const zs = rowsFor(m), xs = colsFor(tier === 'medium' ? 1.5 : m);
  const nx = xs.length, nz = zs.length;
  const pos = new Float32Array(nx * nz * 3), nrm = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const o = (j * nx + i) * 3;
    pos[o] = xs[i]; pos[o + 2] = zs[j]; nrm[o + 1] = 1;
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let k = 0;
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    idx[k++] = a; idx[k++] = b; idx[k++] = c; idx[k++] = b; idx[k++] = d; idx[k++] = c;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return g;
}

/** Desert-local uniforms (owner: DesertWorld). */
export const DU = {
  uDBase: { value: 0 },                                       // snapped train distance − desert origin
  uDTrain: { value: 0 },                                      // train distance − desert origin (u = uDTrain − worldZ)
  uDzone: { value: Array.from({ length: 4 }, () => new THREE.Vector4(1e9, -1e9, 1, 0)) },
  uDTunnel: { value: new THREE.Vector2(1e9, -1e9) },         // nearest bore, desert-local
};

/** The portal hill over a bore (same shape as Hokkaido's ns_hill, a little taller: the bore needs cover). */
export const HILL_GLSL = /* glsl */ `
uniform vec2 uDTunnel;
float ns_dHill(float x, float u) {
  float s = uDTunnel.x, e = uDTunnel.y;
  if (e < s) return -1e3;
  // a broad wind-rounded ridge over the bore; the approach cutting flares out instead of standing as two walls
  float along = smoothstep(s - 150.0, s - 4.0, u) * (1.0 - smoothstep(e + 4.0, e + 150.0, u));
  float span = smoothstep(s + 0.5, s + 2.5, u) * (1.0 - smoothstep(e - 2.5, e - 0.5, u));
  float lat = max(span, smoothstep(5.5, 30.0, abs(x)));
  float far = 1.0 - smoothstep(70.0, 320.0, abs(x));
  float top = 21.0 + 6.0 * ns_vnoise(vec2(x * 0.01, u * 0.004), 381u);
  float w = along * lat * far;
  return mix(-40.0, top, w * w * (3.0 - 2.0 * w));
}
float ns_dGround(float x, float u, out float crest, out float trough) {
  float h = ns_duneH(x, u, crest, trough);
  float hill = ns_dHill(x, u);
  if (hill > h) { float k = smoothstep(h, h + 6.0, hill); crest *= 1.0 - k; trough *= 1.0 - k; }
  return max(h, hill);
}
float ns_dGround(float x, float u) { float c, t; return ns_dGround(x, u, c, t); }
`;

export function makeSandMaterial(tier: QualityTier): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, DU, {
      uTime: U.uTime, uSpillColor: U.uSpillColor, uSpillStrength: U.uSpillStrength, uOurSpill: U.uOurSpill, uOurBlind: U.uOurBlind, uOtherSpill: U.uOtherSpill,
      uMoonColor: U.uMoonColor, uMoonDir: U.uMoonDir, uPxAngle: U.uPxAngle, uPool: U.uPool, uPoolCol: U.uPoolCol,
      uBend: U.uBend, uSkyScale: U.uSkyScale, uCityGlow: U.uCityGlow,
    });
    if (tier !== 'low') shader.defines = { ...(shader.defines ?? {}), NS_FRAGN: '' };
    const common = `${NOISE_GLSL}\n${DUNES_GLSL}\n${HILL_GLSL}`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uDBase;
        varying vec3 nsWorldPos;
        varying vec2 nsXU;
        varying vec2 nsCT;
        varying vec3 nsRA;
        float nsH;
        ${common}
        ${BEND_GLSL}`)
      .replace('#include <beginnormal_vertex>', `
        float nsU = uDBase - position.z;
        nsXU = vec2(position.x, nsU);
        float nsE = 0.6 + abs(position.x) * 0.012 + max(0.0, -position.z) * 0.008;
        float nsCr, nsTr;
        nsH = ns_dGround(position.x, nsU, nsCr, nsTr);
        nsCT = vec2(nsCr, nsTr);
        nsRA = vec3(nsRockW, nsApronW, nsButte);
        float nsHx = ns_dGround(position.x + nsE, nsU);
        float nsHz = ns_dGround(position.x, nsU - nsE);
        vec3 objectNormal = normalize(vec3(-(nsHx - nsH) / nsE, 1.0, -(nsHz - nsH) / nsE));`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.y += nsH;`)
      .replace('#include <project_vertex>', BEND_PROJECT)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        nsWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 nsWorldPos;
        varying vec2 nsXU;
        varying vec2 nsCT;
        varying vec3 nsRA;
        uniform float uTime, uPxAngle, uSkyScale;
        uniform vec3 uMoonColor, uMoonDir;
        float nsFw, nsFwA, nsCrest, nsTrough, nsSteep, nsLee, nsRock, nsGravel;
        vec3 nsAlbedo, nsNw;
        ${common}
        ${SPILL_GLSL}
        ${POOLS_GLSL}
        // wind ripples: an asymmetric wave across the wind (gentle stoss, steep lee), crests bent and broken up by
        // noise. Returns the height gradient in (x, u) times the footprint fade.
        // quartz / mica micro-facets: grains ~1–2.5 cm, a facet in ~1 of 9 cells, a tiny pinprick each with a very tight
        // lobe (~2°). Each density only lives while its cells are ≥ ~1.5 px: microscopic shimmer close by, nothing far.
        float ns_grainFacets(vec2 p, float cpm, vec3 Nw, vec3 V, vec3 L, uint seed) {
          vec2 q = p * cpm;
          ivec2 c = ivec2(floor(q));
          if (ns_hash(c, seed) < 0.89) return 0.0;
          vec2 o = vec2(ns_hash(c, seed + 1u), ns_hash(c, seed + 2u)) * 0.7 + 0.15;
          float px = nsFw * cpm;
          float spot = 1.0 - smoothstep(0.03, 0.06 + 0.5 * px, length(fract(q) - o));
          vec3 fn = normalize(Nw + (vec3(ns_hash(c, seed + 3u), ns_hash(c, seed + 4u), ns_hash(c, seed + 5u)) - 0.5) * 0.9);
          float g = pow(max(dot(fn, normalize(L + V)), 0.0), 2400.0);
          return spot * g * (0.4 + 0.6 * ns_hash(c, seed + 6u));
        }
        vec2 ns_ripple(vec2 p, float lam, float slope, uint seed) {
          float k = 1.0 - smoothstep(lam * 0.12, lam * 0.3, nsFwA);
          if (k <= 0.0) return vec2(0.0);
          vec2 W = NS_DW, C = vec2(-W.y, W.x);
          vec2 q = p / lam;
          // crests wander, fork (phase jumps where the warp is steep) and change strength along their length
          float ph = dot(q, W) + 1.6 * ns_vnoise(vec2(dot(q, C) * 0.11, dot(q, W) * 0.04), seed)
                   + 0.55 * ns_vnoise(q * vec2(0.35, 0.5), seed + 1u);
          float t = 6.2831853 * fract(ph);
          float g = cos(t + 0.6 * sin(t)) * (1.0 + 0.6 * cos(t));
          float amp = smoothstep(0.15, 0.75, ns_vnoise(vec2(dot(q, C) * 0.07, floor(ph) * 0.37), seed + 2u));
          float patchy = smoothstep(0.22, 0.6, ns_vnoise(p * (0.05 / lam), seed + 3u));
          return W * g * 6.2831853 * slope * k * amp * patchy;
        }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec3 tc = cameraPosition - nsWorldPos;
          float d = length(tc);
          nsFw = d * uPxAngle / sqrt(max(abs(tc.y) / d, 0.05));
          nsFwA = d * uPxAngle / max(abs(tc.y) / d, 0.02);       // along the view: grazing stretch (ripples)
          // the bore: cut the portal hill away inside it
          if (uDTunnel.y > uDTunnel.x && nsXU.y > uDTunnel.x - 0.5 && nsXU.y < uDTunnel.y + 0.5 && abs(nsXU.x) < 5.0 && nsWorldPos.y < 9.0) discard;
          nsCrest = nsCT.x; nsTrough = nsCT.y;
          float tone = ns_fbm(nsXU * 0.013, 341u, 3);
          // warm ochre sand; crests a touch paler (sorted, finer grains), troughs darker and redder (coarse lag)
          vec3 sand = mix(vec3(0.50, 0.29, 0.14), vec3(0.57, 0.35, 0.18), tone);
          sand = mix(sand, vec3(0.62, 0.42, 0.24), nsCrest * 0.6);
          sand = mix(sand, vec3(0.40, 0.25, 0.15), nsTrough * smoothstep(20.0, 60.0, abs(nsXU.x)) * 0.5);
          nsAlbedo = sand * (0.94 + 0.12 * ns_vnoise(nsXU * 0.9, 342u));
          // ---- geology: rock where an inselberg stands above the sand; gravel plain on flats and round each foot
          nsRock = nsRA.x;
          float flats = smoothstep(0.95, 0.65, ns_dzoneAmp(nsXU.y));
          float gpatch = smoothstep(0.35, 0.65, ns_fbm(nsXU * 0.004, 391u, 3));
          nsGravel = clamp(max(flats * nsTrough * gpatch, nsRA.y * (0.55 + 0.45 * gpatch)), 0.0, 1.0) * (1.0 - nsRock)
                   * smoothstep(9.0, 16.0, abs(nsXU.x));
          if (nsGravel > 0.001) {                                  // varnished pebbles over sand; far: their mean
            vec2 gq = nsXU / 0.07;
            ivec2 gc = ivec2(floor(gq));
            float ph = ns_hash(gc, 393u);
            vec2 go = vec2(ns_hash(gc, 394u), ns_hash(gc, 395u)) * 0.5 + 0.25;
            float peb = step(0.35, ph) * (1.0 - smoothstep(0.28, 0.42, length(fract(gq) - go)));
            vec3 varn = mix(vec3(0.15, 0.1, 0.07), vec3(0.34, 0.25, 0.17), ns_hash(gc, 396u));
            float near = 1.0 - smoothstep(0.03, 0.08, nsFw);
            vec3 reg = mix(mix(nsAlbedo, vec3(0.24, 0.16, 0.11), 0.6), mix(nsAlbedo * 0.95, varn, peb), near);
            nsAlbedo = mix(nsAlbedo, reg, nsGravel);
          }
          if (nsRock > 0.001) {
            float y = nsWorldPos.y;
            vec3 granite = vec3(0.44, 0.31, 0.22) * (0.85 + 0.3 * ns_fbm(nsXU * 0.05, 397u, 3));
            // desert varnish: dark manganese streaks running down the faces
            float streak = smoothstep(0.55, 0.85, ns_vnoise(vec2(dot(nsXU, vec2(0.71, 0.71)) * 0.35, y * 0.015), 398u));
            granite = mix(granite, granite * vec3(0.45, 0.4, 0.38), streak * 0.6);
            vec3 sandstone = mix(vec3(0.47, 0.27, 0.14), vec3(0.36, 0.2, 0.11), ns_vnoise(vec2(y * 0.45, 0.5), 399u));
            sandstone *= 0.85 + 0.25 * ns_vnoise(nsXU * 0.08, 400u);
            vec3 rock = mix(granite, sandstone, nsRA.z);
            nsAlbedo = mix(nsAlbedo, rock, nsRock);
          }
          diffuseColor.rgb = nsAlbedo;
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = 0.92;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 Nw = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
          #ifdef NS_FRAGN
            // per-pixel dune normal: knife-edge brinks instead of the lattice's rounded ones
            if (nsFw < 2.5) {
              float e = max(0.2, nsFw * 1.5);
              float c0, t0;
              float h0 = ns_dGround(nsXU.x, nsXU.y, c0, t0);
              float r0 = nsRockW;
              float hx = ns_dGround(nsXU.x + e, nsXU.y), hz = ns_dGround(nsXU.x, nsXU.y - e);
              vec3 Np = normalize(vec3(-(hx - h0) / e, 1.0, -(hz - h0) / e));
              float w = 1.0 - smoothstep(1.2, 2.5, nsFw);
              Nw = normalize(mix(Nw, Np, w));
              nsCrest = mix(nsCrest, c0, w); nsTrough = mix(nsTrough, t0, w);
              nsRock = mix(nsRock, r0, w);
            }
          #endif
          nsSteep = 1.0 - smoothstep(0.86, 0.95, Nw.y);           // slip faces (~30°): smooth avalanche sand
          float rip = (1.0 - nsSteep) * (1.0 - smoothstep(0.35, 0.8, nsCrest)) * smoothstep(5.0, 9.0, abs(nsXU.x))
                    * (1.0 - nsRock) * (1.0 - nsGravel);
          vec2 gr = ns_ripple(nsXU, 0.42, 0.045, 351u) * mix(0.7, 1.0, nsTrough)
                  + ns_ripple(nsXU + 13.0, 1.9, 0.007, 361u) * (1.0 - 0.5 * nsTrough);
          // fine grain: a little noisy facet tilt close to the lens
          float gk = 1.0 - smoothstep(0.01, 0.03, nsFw);
          if (gk > 0.0) {
            vec2 gq = nsXU * 38.0;
            float g0 = ns_vnoise(gq, 371u);
            gr += vec2(ns_vnoise(gq + vec2(0.3, 0.0), 371u) - g0, ns_vnoise(gq + vec2(0.0, 0.3), 371u) - g0) * 0.7 * gk;
          }
          // leeward (macro form only — ripples must not stripe it): turned from the moon — cool indigo hollows
          nsLee = 1.0 - smoothstep(-0.08, 0.32, dot(Nw, uMoonDir));
          vec3 bw = vec3(-gr.x, 0.0, gr.y) * rip;                  // u runs along −z
          Nw = normalize(Nw + bw);
          if (nsRock > 0.001) {                                    // rock: cracked, knobbly relief at 3 m and 0.6 m
            vec2 rq = nsXU / 3.0, rq2 = nsXU / 0.6;
            float k1 = 1.0 - smoothstep(0.3, 1.2, nsFw), k2 = 1.0 - smoothstep(0.06, 0.25, nsFw);
            vec3 S = vec3(ns_vnoise(rq, 401u) - 0.5, 0.0, ns_vnoise(rq + 7.0, 401u) - 0.5) * k1
                   + vec3(ns_vnoise(rq2, 402u) - 0.5, 0.0, ns_vnoise(rq2 + 7.0, 402u) - 0.5) * 0.6 * k2;
            Nw = normalize(mix(Nw, normalize(Nw + S * 1.4), nsRock));
          }
          if (nsGravel > 0.001) {                                  // pebbles: domed tops, close to the lens only
            vec2 gq = nsXU / 0.07;
            ivec2 gc = ivec2(floor(gq));
            vec2 go = vec2(ns_hash(gc, 394u), ns_hash(gc, 395u)) * 0.5 + 0.25;
            vec2 dd = fract(gq) - go;
            float pk = step(0.35, ns_hash(gc, 393u)) * (1.0 - smoothstep(0.28, 0.42, length(dd))) * (1.0 - smoothstep(0.02, 0.06, nsFw));
            Nw = normalize(Nw + vec3(dd.x, 0.0, -dd.y) * 2.2 * pk * nsGravel);
          }
          nsNw = Nw;
          normal = normalize((viewMatrix * vec4(Nw, 0.0)).xyz);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.62, 0.62, 0.72), nsLee * 0.85) * (1.0 - 0.2 * nsTrough);
          // detail filtered away by the footprint returns as roughness
          roughnessFactor = mix(mix(0.93, 1.0, smoothstep(0.05, 0.5, nsFw)), 0.96, max(nsRock, nsGravel));
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 Nw = nsNw;
          vec3 V = normalize(cameraPosition - nsWorldPos);
          float dist = length(cameraPosition - nsWorldPos);
          vec3 L = uMoonDir;
          #if NUM_DIR_LIGHTS > 0
            vec3 moonRad = directionalLights[0].color;
          #else
            vec3 moonRad = vec3(0.0);
          #endif
          float nl = dot(Nw, L), nv = clamp(dot(Nw, V), 0.0, 1.0);
          // contrast diffuse (Journey pushes N·L hard): exaggerate the relief against flat ground — faces turned to the
          // moon gain, faces turned away lose — and sharpen the terminator on every brink
          float relief = (max(nl, 0.0) - max(L.y, 0.05)) * 0.9 + (smoothstep(-0.02, 0.12, nl) - 1.0) * 0.25 * max(L.y, 0.05);
          totalEmissiveRadiance += nsAlbedo * RECIPROCAL_PI * moonRad * max(relief, -0.85 * max(nl, 0.0));
          // ocean specular: broad, grazing-weighted Blinn lobe (the far slopes shine like a calm sea)
          vec3 H = normalize(L + V);
          float graz = pow(1.0 - nv, 3.0);
          float ocean = pow(max(dot(Nw, H), 0.0), 12.0) * graz * max(nl, 0.0);
          totalEmissiveRadiance += moonRad * nsAlbedo * ocean * 0.25 * (1.0 - nsRock) * (1.0 - 0.8 * nsGravel);   // dry, warm, diffuse — no wet patch
          // rim + crest scattering: a velvet edge on silhouettes; brinks backlit by the moon glow
          float back = max(0.0, dot(-V, L));
          float rim = pow(1.0 - nv, 4.0) * (0.25 + 0.75 * back) * (1.0 - 0.6 * nsLee);
          totalEmissiveRadiance += moonRad * nsAlbedo * (rim * 0.35 * (1.0 - 0.5 * nsRock) + nsCrest * back * back * 0.5);
          // rock faces turned from the moon still catch the moonlit sand around their feet (ground bounce)
          totalEmissiveRadiance += moonRad * vec3(0.5, 0.32, 0.18) * nsAlbedo * max(L.y, 0.0) * (0.55 - 0.45 * Nw.y) * 0.55 * nsRock;
          // cool skylight pooling in the lee and the troughs
          totalEmissiveRadiance += vec3(0.005, 0.005, 0.011) * (0.4 + 0.6 * nsLee) * uSkyScale;     // a faint velvet floor in the lee
          // warm light from our windows and from halt lamps
          vec3 spC = ns_spill(nsWorldPos, Nw, 0.15);
          vec3 pools = ns_pools(nsWorldPos, Nw, 0.6);
          totalEmissiveRadiance += (spC * 1.05 + pools) * nsAlbedo;
          // micro-shimmer: pinprick grain facets, close range and grazing views only (never snow-crystal sparkle)
          float gf = (1.0 - smoothstep(4.0, 14.0, dist)) * (1.0 - nsSteep * 0.6) * (0.25 + 0.75 * pow(1.0 - nv, 2.0));
          if (gf > 0.0) {
            float w120 = 1.0 - smoothstep(0.005, 0.009, nsFw);
            float w45 = smoothstep(0.004, 0.008, nsFw) * (1.0 - smoothstep(0.016, 0.026, nsFw));
            float g = 0.0;
            if (w120 > 0.0) g += ns_grainFacets(nsXU, 120.0, Nw, V, L, 471u) * w120;
            if (w45 > 0.0) g += ns_grainFacets(nsXU, 45.0, Nw, V, L, 481u) * w45;
            if (nsGravel > 0.0) g += ns_grainFacets(nsXU, 14.0, Nw, V, L, 491u) * nsGravel * (1.0 - smoothstep(0.02, 0.05, nsFw));   // varnish glints
            vec3 gl = moonRad * g * max(nl, 0.0) * 1.4;
            for (int i = 0; i < 3; i++) {
              vec3 Lp = uPool[i].xyz - nsWorldPos;
              float att = max(0.0, 1.0 - dot(Lp, Lp) / (uPool[i].w * uPool[i].w));
              if (att > 0.0) gl += uPoolCol[i] * ns_grainFacets(nsXU, 45.0, Nw, V, normalize(Lp), 481u) * att * 1.2;
            }
            totalEmissiveRadiance += gl * gf * vec3(1.0, 0.9, 0.74);
          }
        }`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(800.0));`);
  };
  mat.customProgramCacheKey = () => 'ns-sand-v2-' + tier;
  return mat;
}
