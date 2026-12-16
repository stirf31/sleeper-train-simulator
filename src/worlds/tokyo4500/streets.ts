import * as THREE from 'three';
import { patchWorldMaterial } from '../../systems/patches';
import { patchWet } from '../../systems/reflections';
import { U } from '../../core/uniforms';
import { NEON_GLSL, NOISE_GLSL, SNOW_GLSL } from '../../shaders/common.glsl';
import { BLOCK, CROSS, FOUND_X, PALETTE_GLSL, TK } from '../tokyo/common';
import { SNOWLIGHT_GLSL, TK_ANCHORED } from './snowlight';
import { VENT_GLSL } from './hash';

/**
 * Thermal street level (train-local grid, bent like everything else; every pattern in anchored track space —
 * x lateral, ul = metres since the floating-origin anchor, integer cell offsets from uTkAnchor — so nothing swims).
 *  cold:   crisp plough windrows on the kerbs, snow-covered pavements with a trodden path, pristine forecourts with
 *          wind sastrugi, drifts banked against the viaduct piers, snow on the median under the deck edge.
 *  heated: avenue lanes = wet black asphalt with slush ridges between the wheel ruts and black-ice patches;
 *          cross streets slushy; steam-vent gratings melt a wet ring; storefront frontage and the nearest neon hubs
 *          thaw the snow into mirror-wet pavers (nsThaw → 1, roughness 0.05–0.18).
 * Writes nsSnow / nsThaw for the reflection patch.
 */
export function gridGeometry(halfW: number, zBehind: number, zAhead: number, rows: number, cols: number): THREE.BufferGeometry {
  const zs: number[] = [];
  for (let j = 0; j <= rows; j++) zs.push(zBehind - (zBehind + zAhead) * Math.pow(j / rows, 1.9));
  const xs: number[] = [];
  const half = cols >> 1;
  for (let i = -half; i <= half; i++) { const t = Math.abs(i) / half; xs.push(Math.sign(i) * halfW * Math.pow(t, 2.2)); }
  const nx = xs.length, nz = zs.length;
  const pos = new Float32Array(nx * nz * 3), nrm = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const o = (j * nx + i) * 3;
    pos[o] = xs[i]; pos[o + 2] = zs[j]; nrm[o + 1] = 1;
  }
  const idx: number[] = [];
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(nx * nz * 2), 2));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return g;
}

const HEAD = /* glsl */ `
uniform vec2 uTkClip;
uniform vec2 uTkClipE;
uniform float uTkDMod;
uniform float uTkD;
uniform float uTkLocalD;
uniform int uTkAnchor;
uniform vec4 uTkWater[4];
uniform vec4 uTkFront[4];
uniform vec3 uTkSky;
${NEON_GLSL}
${SNOW_GLSL}
${TK_ANCHORED}
${PALETTE_GLSL}
${SNOWLIGHT_GLSL}
${VENT_GLSL}
float tkRough = 0.7;
vec3 tkEm = vec3(0.0);
float tkBump = 0.0;
vec2 tkGrad = vec2(0.0);
float tk_water(vec3 p) {
  float w = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 z = uTkWater[i];
    if (z.x > z.y && p.z < z.x && p.z > z.y && p.x > z.z && p.x < z.w) w = 1.0;
  }
  return w;
}
// distance (m) from p to the nearest water band edge (for shore ice); 1e3 when none
float tk_shore(vec3 p) {
  float d = 1e3;
  for (int i = 0; i < 4; i++) {
    vec4 z = uTkWater[i];
    if (z.x > z.y && p.z < z.x && p.z > z.y) d = min(d, min(abs(p.x - z.z), abs(p.x - z.w)));
  }
  return d;
}
bool tk_clipped(vec3 p) {
  if (p.z <= uTkClip.x && p.z >= uTkClip.y) return false;
  return p.z > uTkClipE.x || p.z < uTkClipE.y || abs(p.x) < ${FOUND_X.toFixed(1)};
}
float tk_front(vec3 p) {
  float f = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 z = uTkFront[i];
    if (p.z < z.x && p.z > z.y) f = p.x > 0.0 ? z.w : z.z;
  }
  return f;
}
float tk_aa(float d, float w) { return 1.0 - smoothstep(-w, w, d); }
`;

const STREET = /* glsl */ `{
  vec3 p = nsWorldPos;
  if (tk_clipped(p) || tk_water(p) > 0.5) discard;
  float x = p.x, ax = abs(x);
  float u = uTkDMod - p.z;                       // markings phase (periods divide 4000)
  float ul = uTkLocalD - p.z;                    // anchored metres
  int anc = uTkAnchor;
  vec2 lp = vec2(x, ul);
  float bu = mod(u, ${BLOCK.toFixed(1)});
  bool junction = bu < ${CROSS.toFixed(1)};
  vec2 fw = fwidth(lp);
  float aa = max(fw.x, fw.y) * 0.75 + 0.01;
  float fine = 1.0 - smoothstep(0.08, 0.5, max(fw.x, fw.y));
  float front = tk_front(p);
  // anchored noises
  float nBig = tk_afbm(lp / 16.0, anc / 16, 811u, 3);
  float nMid = tk_afbm(lp / 2.0, anc / 2, 813u, 3);
  float nFine = tk_anoise(lp * 4.0, ivec2(0, anc * 4), 815u);
  // ------------------------------------------------ base materials
  vec3 asphalt = vec3(0.03, 0.03, 0.034) * (0.8 + 0.3 * nFine) * (0.85 + 0.3 * nBig);
  vec3 alb = asphalt;
  float rough = 0.6;
  float snow = 0.0, thaw = 0.0;
  vec3 snowCol = vec3(0.8, 0.85, 0.93);
  float heat = 0.0;                                // 0 cold .. 1 heated (drives thaw)
  float mark = 0.0;
  if (!junction && ax < 3.6) {
    // median under the viaduct: dry concrete, a dusting blown under the deck, drifts banked on the piers
    alb = vec3(0.07, 0.068, 0.07) * (0.8 + 0.3 * nMid);
    rough = 0.85;
    float du = mod(u, 25.0) - 12.5;
    vec2 q = vec2(ax, abs(du));
    float pier = length(max(q - vec2(1.6), 0.0));
    float drift = 1.0 - smoothstep(0.0, 1.0 + 1.6 * nMid, pier - 0.2 * nFine);
    float dust = smoothstep(0.55, 0.7, nMid + 0.25 * smoothstep(2.0, 3.6, ax));
    snow = max(drift, dust * 0.8);
  } else if (!junction && ax < 10.6) {
    // heated lanes: wet black asphalt, slush ridges between the ruts, black-ice sheets
    heat = 1.0;
    float lc = ax < 7.2 ? 5.4 : 8.9;
    float dl = abs(ax - lc);
    float rut = tk_aa(abs(dl - 0.85) - 0.32, aa);
    float ridge = smoothstep(0.35, 0.2, dl) + smoothstep(1.35, 1.65, dl);
    float slushN = nMid * 0.7 + nFine * 0.3;
    float slush = smoothstep(0.42, 0.58, ridge * 0.8 + slushN * 0.6 - rut * 0.8);
    alb = mix(asphalt * 0.85, vec3(0.2, 0.19, 0.185) * (0.8 + 0.4 * nFine), slush);
    rough = mix(0.1, 0.32, slush);
    thaw = mix(1.0, 0.45, slush);
    snow = slush * 0.35;
    // lane lines (dashed 3 on / 5 off at 7.2, solid edge at 10.6 and the median line), half buried in slush
    float dash = step(mod(u, 8.0), 3.0);
    float ln = max(tk_aa(abs(ax - 7.2) - 0.08, aa) * dash, max(tk_aa(abs(ax - 10.45) - 0.08, aa), tk_aa(abs(ax - 3.75) - 0.08, aa)));
    mark = ln * (1.0 - slush) * (0.5 + 0.5 * nFine);
    // black ice sheets in the cold spots
    float ice = smoothstep(0.66, 0.7, nBig) * (1.0 - slush);
    rough = mix(rough, 0.05, ice); thaw = max(thaw, ice);
  } else if (junction) {
    // cross streets: ploughed, slushy, wheel ruts across the avenue, zebras peeking through
    heat = 0.8;
    float lane = bu < 7.0 ? 4.5 : 9.5;
    float dl = abs(bu - lane);
    float rut = tk_aa(abs(dl - 0.85) - 0.35, aa);
    float slush = smoothstep(0.45, 0.6, nMid * 0.8 + smoothstep(0.4, 1.5, dl) * 0.4 - rut * 0.7);
    float zeb = step(0.5, fract(x)) * ((step(0.5, bu) - step(4.0, bu)) + (step(${(CROSS - 4).toFixed(1)}, bu) - step(${(CROSS - 0.5).toFixed(1)}, bu))) * step(ax, 24.0);
    alb = mix(asphalt * 0.85, vec3(0.21, 0.2, 0.19), slush);
    mark = zeb * (1.0 - slush) * fine;
    rough = mix(0.09, 0.3, slush);
    thaw = mix(1.0, 0.5, slush);
    snow = slush * 0.4;
    // kerb windrows along the cross street edges
    float edge = min(abs(bu - 0.3), abs(bu - ${(CROSS - 0.3).toFixed(1)}));
    float berm = tk_aa(edge - 0.35 - 0.35 * nMid, aa) * step(11.0, ax);
    snow = max(snow, berm);
  } else {
    // ---- cold side: kerb windrow, pavement, forecourt, frontage thaw
    float bermW = 0.45 + 0.55 * nMid + 0.12 * nFine;
    float bermD = ax - (11.0 + bermW);
    float berm = tk_aa(bermD, aa) * step(10.45, ax);
    // pavement pavers
    vec2 t = fract(lp / 0.9);
    float joint = smoothstep(0.0, 0.06, min(min(t.x, 1.0 - t.x), min(t.y, 1.0 - t.y)));
    alb = vec3(0.08, 0.078, 0.082) * mix(0.75, 1.0, mix(1.0, joint, fine));
    rough = 0.7;
    // trodden path: compacted, greyer, glossier snow with footprints
    float path = tk_aa(abs(ax - 13.6) - (0.8 + 0.4 * nMid), aa) * step(ax, 16.0);
    float pristine = smoothstep(0.25, 0.35, nBig * 0.5 + 0.35 + 0.2 * nFine);
    snow = max(berm, pristine);
    // relief: the windrow's rounded shoulder, wind sastrugi elsewhere (finite-difference slope of anchored noise)
    float sh = (1.0 - smoothstep(0.0, 0.5, abs(bermD + 0.25))) * berm;
    tkGrad.x += -sign(x) * 0.9 * sh;
    ivec2 so = ivec2(0, anc + anc / 2);
    float s0 = tk_anoise(vec2(x * 0.7, ul * 1.5), so, 821u);
    float sx = tk_anoise(vec2((x + 0.15) * 0.7, ul * 1.5), so, 821u);
    float su = tk_anoise(vec2(x * 0.7, (ul + 0.15) * 1.5), so, 821u);
    tkGrad += vec2(sx - s0, su - s0) * (1.0 / 0.15) * 0.55 * (1.0 - path) * snow * fine;
    // plough spray: the road side of the windrow is grey with grit
    float spray = (1.0 - smoothstep(10.6, 11.8, ax)) * berm;
    snowCol = mix(snowCol, vec3(0.42, 0.41, 0.4) * (0.8 + 0.4 * nFine), spray * 0.8);
    // footprints in the trodden path
    vec2 fp = lp * vec2(2.6, 2.0);
    ivec2 fc = ivec2(floor(fp)) + ivec2(0, anc * 2);
    vec2 ff = fract(fp) - 0.5;
    float foot = step(0.55, ns_hash(fc, 851u)) * (1.0 - smoothstep(0.18, 0.26, length(ff * vec2(1.0, 1.6)))) * path * fine;
    // frontage heat: lit storefronts melt the pavement in front of them
    if (front > 0.0) {
      float df = front - ax;
      int seg = int(floor(ul / 16.0)) + anc / 16;
      float lit = step(0.25, ns_hash(ivec2(seg, x > 0.0 ? 3 : 5), 831u));
      float band = tk_aa(df - (2.6 + 1.6 * nMid) * lit, aa) * step(-0.2, df);
      heat = max(heat, band);
      if (df < 0.0) heat = 0.0;
    }
    float tread = path * (1.0 - heat);
    vec3 trodden = vec3(0.5, 0.5, 0.52) * (0.8 + 0.3 * nFine) * (1.0 - 0.3 * foot);
    snowCol = mix(snowCol, trodden, tread);
    snow = max(snow, tread * 0.85);
    rough = mix(rough, 0.5, tread);
    snow *= 1.0 - heat;
    thaw = heat * (0.75 + 0.25 * nFine);
  }
  // ------------------------------------------------ steam vents (shared with the CPU steam plumes)
  vec2 vt = tk_vent(x, ul, anc);
  if (vt.y > 0.5 && vt.x < 4.0) {
    float wet = tk_aa(vt.x - 2.7 - 0.5 * nMid, aa);
    float ring = (1.0 - wet) * tk_aa(vt.x - 3.4 - 0.4 * nMid, aa);
    snow = mix(snow, 0.0, wet); thaw = max(thaw, wet); rough = mix(rough, 0.06, wet);
    alb = mix(alb, vec3(0.2, 0.19, 0.18), ring); snow = max(snow * (1.0 - wet), ring * 0.4);
    // the grate
    float grate = step(vt.x, 0.75);
    float bars = step(0.5, fract(ul * 5.0));
    alb = mix(alb, vec3(0.02) + 0.05 * bars, grate);
    tkEm += vec3(1.0, 0.45, 0.15) * grate * (1.0 - bars) * 0.25;
  }
  // ------------------------------------------------ neon hubs thaw the snow around them (the 8 nearest zones)
  float hub = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 z = uNeonPos[i];
    if (z.y > -14.0 + 14.0) continue;
    float k = dot(uNeonCol[i], vec3(0.3, 0.5, 0.2));
    float d = length(vec2(p.x - z.x, p.z - z.z));
    hub = max(hub, (1.0 - smoothstep(z.w * 0.25, z.w * 0.45, d + 0.6 * nMid)) * smoothstep(0.2, 0.8, k));
  }
  snow *= 1.0 - hub;
  thaw = max(thaw, hub * 0.95);
  // ------------------------------------------------ compose
  alb = mix(alb, vec3(0.42, 0.42, 0.4), mark);
  alb = mix(alb, alb * 0.55, thaw);                // meltwater darkens
  rough = mix(rough, 0.08 + 0.1 * nFine, thaw * (1.0 - mark * 0.5));
  // crisp drift edges in the snow layer (no mush): snow is already a hard-edged mask above
  diffuseColor.rgb = mix(alb, snowCol * (0.93 + 0.07 * nFine), snow);
  tkRough = mix(rough, 0.9, snow);
  nsSnow = max(nsSnow, snow);
  nsThaw = max(nsThaw, thaw * (1.0 - snow));
  // cold light: snow lighting (blue-hour tint, neon spill, glints); asphalt / slush take the neon diffusely
  vec3 N = normalize(vec3(-tkGrad.x, 1.0, tkGrad.y));
  tkBump = length(tkGrad);
  tkEm += ns_snowLight(p, N, lp, ivec2(0, anc), snow);
  tkEm += ns_neonLight(p, N, 0.0) * diffuseColor.rgb * (1.0 - snow) * 0.8;
  // traffic: head / tail lights threading the avenue lanes and the cross streets
  float dotAA = clamp(1.0 - max(fw.x, fw.y) * 1.5, 0.15, 1.0);
  if (ax < 10.6 && ax > 3.6) {
    float li = ax < 7.2 ? 0.0 : 1.0;
    float lc = li < 0.5 ? 5.4 : 8.9;
    float dir = x > 0.0 ? 1.0 : -1.0;
    float pos = u + dir * uTime * (9.0 + 3.0 * li);
    float cell = floor(pos / 23.0);
    float f = pos - cell * 23.0;
    float car = step(ns_hash(ivec2(int(mod(cell, 4096.0)) + 8, int(li) + (x > 0.0 ? 0 : 7)), 71u), 0.5);
    float lat = 1.0 - smoothstep(0.1, 0.25, abs(abs(ax - lc) - 0.72));
    float head = (1.0 - smoothstep(0.0, 0.35, f)) * lat, tail = (1.0 - smoothstep(0.0, 0.2, abs(f - 4.3))) * lat;
    tkEm += car * (vec3(1.0, 0.9, 0.75) * head * 5.0 + vec3(1.0, 0.04, 0.02) * tail * 4.0) * dotAA;
  }
  if (junction && ax > 11.0) {
    float lane = bu < 7.0 ? 0.0 : 1.0;
    float lc = lane < 0.5 ? 4.5 : 9.5;
    float dir = lane < 0.5 ? 1.0 : -1.0;
    float pos = ax + dir * uTime * 8.0 + floor(u / 80.0) * 37.0;
    float cell = floor(pos / 31.0);
    float f = pos - cell * 31.0;
    float car = step(ns_hash(ivec2(int(mod(cell, 4096.0)) + 8, int(lane) + 20), 73u), 0.4);
    float lat = 1.0 - smoothstep(0.1, 0.25, abs(abs(bu - lc) - 0.72));
    tkEm += car * lat * dotAA * (vec3(1.0, 0.9, 0.75) * (1.0 - smoothstep(0.0, 0.35, f)) * 4.0 + vec3(1.0, 0.04, 0.02) * (1.0 - smoothstep(0.0, 0.2, abs(f - 4.3))) * 3.0);
  }
}`;

const tkUniforms = () => ({
  uTkClip: TK.uTkClip, uTkClipE: TK.uTkClipE, uTkDMod: TK.uTkDMod, uTkD: TK.uTkD, uTkWater: TK.uTkWater, uTkSky: U.uSkyHorizon,
  uTkLocalD: TK.uTkLocalD, uTkAnchor: TK.uTkAnchor, uTkFront: TK.uTkFront,
  uNeonPos: U.uNeonPos, uNeonCol: U.uNeonCol, uTkMoonDir: U.uMoonDir, uTkMoonCol: U.uMoonColor,
});

const BUMP = /* glsl */ `
  if (tkBump > 0.0) {
    vec3 nW = normalize(vec3(-tkGrad.x, 1.0, tkGrad.y));
    normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
  }`;

export function makeStreetMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  patchWorldMaterial(m, {
    spill: true,
    fragmentHead: HEAD,
    fragmentAfterMap: STREET,
    fragmentRoughness: 'roughnessFactor *= tkRough;',
    fragmentNormal: BUMP,
    fragmentEmissive: 'totalEmissiveRadiance += tkEm;',
    extraUniforms: tkUniforms(),
  });
  return patchWet(m, { kind: 'street', puddles: 0.0, roughness: 0.55 });
}

/** Canal / bay water: black, mirror-like open leads between pancake-ice floes; shore-fast ice with snow on it. */
export function makeWaterMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0x050608, roughness: 1, metalness: 0.1 });
  patchWorldMaterial(m, {
    spill: true,
    fragmentHead: HEAD,
    fragmentAfterMap: /* glsl */ `{
      vec3 p = nsWorldPos;
      if (tk_clipped(p) || tk_water(p) < 0.5) discard;
      float ul = uTkLocalD - p.z;
      int anc = uTkAnchor;
      vec2 lp = vec2(p.x, ul);
      vec2 fw = fwidth(lp);
      float aa = max(fw.x, fw.y) * 0.04 + 0.01;
      float n = tk_afbm(lp / 4.0, anc / 4, 841u, 3);
      // pancake floes: cellular (one per 6 m cell, jittered), drifting slowly downstream
      vec2 q = lp / 8.0 + vec2(0.0, uTime * 0.008);
      float best = 9.0;
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        ivec2 cc = ivec2(floor(q)) + ivec2(i, j);
        ivec2 hc = cc + ivec2(0, anc / 8);
        vec2 ctr = vec2(cc) + 0.2 + 0.6 * vec2(ns_hash(hc, 843u), ns_hash(hc, 844u));
        float r = 0.18 + 0.28 * ns_hash(hc, 845u);
        best = min(best, (length(q - ctr) - r) * step(0.35, ns_hash(hc, 846u)) + 9.0 * (1.0 - step(0.35, ns_hash(hc, 846u))));
      }
      float shore = tk_shore(p);
      float shoreIce = tk_aa(shore - (2.5 + 3.0 * n), aa * 3.0);
      float floe = tk_aa(best + 0.05 * n, aa) * (1.0 - smoothstep(60.0, 160.0, shore));
      float ice = max(floe, shoreIce);
      float snowOn = ice * smoothstep(0.35, 0.55, n + 0.25 * shoreIce);
      diffuseColor.rgb = mix(vec3(0.012, 0.016, 0.022) * (0.8 + 0.4 * n), vec3(0.32, 0.38, 0.44), ice);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.85, 0.93), snowOn);
      tkRough = mix(0.04, mix(0.15, 0.9, snowOn), ice);
      nsSnow = max(nsSnow, snowOn);
      nsThaw = max(nsThaw, 1.0 - snowOn);
      vec3 V = normalize(cameraPosition - p);
      tkEm = uTkSky * pow(1.0 - max(V.y, 0.0), 5.0) * 0.25 * (1.0 - ice);
      tkEm += ns_snowLight(p, vec3(0.0, 1.0, 0.0), lp, ivec2(0, anc), snowOn);
      tkBump = 1.0 - ice;
    }`,
    fragmentRoughness: 'roughnessFactor *= tkRough;',
    fragmentNormal: /* glsl */ `if (tkBump > 0.0) {
      float un = uTkD - nsWorldPos.z;
      vec2 q = vec2(nsWorldPos.x, un) * 0.35;
      float e = 0.5;
      float h0 = ns_vnoise(q + uTime * vec2(0.05, 0.1), 23u);
      float hx = ns_vnoise(q + vec2(e, 0.0) + uTime * vec2(0.05, 0.1), 23u);
      float hz = ns_vnoise(q + vec2(0.0, e) + uTime * vec2(0.05, 0.1), 23u);
      vec3 wn = normalize(vec3((h0 - hx) * 0.12, 1.0, (h0 - hz) * 0.12));
      normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
    }`,
    fragmentEmissive: 'totalEmissiveRadiance += tkEm;',
    extraUniforms: tkUniforms(),
  });
  return patchWet(m, { kind: 'street', puddles: 0.0, roughness: 0.05 });
}

/** The snow-cloud deck, lit from below by the city (sodium amber near, violet / cyan far). */
export function makeCloudMaterial(): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: U.uTime, uTkD: TK.uTkD });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTkW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTkW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vTkW;\nuniform float uTime;\nuniform float uTkD;\n${NOISE_GLSL}`)
      .replace('#include <opaque_fragment>', `{
  vec2 q = vec2(vTkW.x, uTkD - vTkW.z) * 0.0016 + vec2(uTime * 0.006, 0.0);
  float n = ns_fbm(q, 61u, 4);
  float cov = smoothstep(0.32, 0.7, n);
  float r = length(vTkW.xz);
  vec3 glow = mix(vec3(0.55, 0.32, 0.26), vec3(0.2, 0.16, 0.32), smoothstep(200.0, 2200.0, r));
  glow = mix(glow, vec3(0.16, 0.42, 0.55), 0.22 * ns_vnoise(q * 3.0, 62u));
  gl_FragColor = vec4(glow * (0.5 + 0.8 * n) * 0.3, cov * 0.8);
}`);
  };
  m.customProgramCacheKey = () => 'tk-clouds-snow';
  return m;
}
