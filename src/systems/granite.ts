import * as THREE from 'three';
import { patchWorldMaterial } from './patches';
import { CARRIAGE_PITCH, TRAIN } from '../core/constants';
import type { QualityTier } from '../types/world';

/**
 * Granite stone-brick tunnel lining + dressed portals (one material, one draw with the geometry from
 * features.ts buildTunnel, which provides `uv` in metres and `aGr` = (surface kind, local y)).
 *
 * Everything is procedural and per-pixel, built on the shared integer PCG hash (no sin hashes):
 *  - Courses of staggered blocks (random course height/length per course, random stagger), voussoirs round
 *    the portal arch with a keystone, ashlar on the facades.
 *  - Height field per block: deep recessed mortar (≈3 cm) with a chamfered/chipped arris, a pitch-faced bulge
 *    and crystalline grain → analytic gradient → cotangent-frame normal perturbation in view space (exact
 *    ∇u/∇v from screen derivatives, so it agrees with three's `normal` on front and back faces).
 *  - Per-stone tone/hue (cool grey to warm pinkish granite, rare iron stain), feldspar/biotite speckle that fades
 *    with pixel footprint, dark recessed mortar with cavity AO.
 *  - Damp: wet band and seepage streaks (dark, glossy), white efflorescence at the tide line, soot on the crown.
 *  - The bore is pitch black, so the train's window spill and the light pools are shaded here with the
 *    PERTURBED normal (lambert toward the nearest lit window + a broad wet specular lobe): block arrises
 *    facing the windows catch the warm light, the ones facing away fall into shadow, as the train rushes by.
 */

const f = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

const HEAD = /* glsl */ `
varying vec2 vGrUv;
varying vec2 vGr;
vec3 grN;      // perturbed-normal source: (dh/du, dh/dv) in uv metres, z unused
float grAO;
float grRough;
float grWet;

// value noise with analytic gradient (x = value, yz = d/dp)
vec3 gr_noised(vec2 p, uint seed) {
  vec2 i = floor(p);
  vec2 fr = p - i;
  vec2 u = fr * fr * (3.0 - 2.0 * fr);
  vec2 du = 6.0 * fr * (1.0 - fr);
  ivec2 ii = ivec2(i) + 1048576;
  float a = ns_hash(ii, seed);
  float b = ns_hash(ii + ivec2(1, 0), seed);
  float c = ns_hash(ii + ivec2(0, 1), seed);
  float d = ns_hash(ii + ivec2(1, 1), seed);
  float k1 = b - a, k2 = c - a, k3 = a - b - c + d;
  return vec3(a + k1 * u.x + k2 * u.y + k3 * u.x * u.y, du * (vec2(k1, k2) + k3 * u.yx));
}

// Height of one block given local coords (from the block's corner) and its size, in metres.
// Returns (h, dh/dlocal.x, dh/dlocal.y). fw = pixel footprint (m) widens the arris to stay alias-free.
vec3 gr_block(vec2 lc, vec2 sz, float chip, float bulge, float fw) {
  vec2 e2 = min(lc, sz - lc);
  vec2 sg = vec2(lc.x < sz.x * 0.5 ? 1.0 : -1.0, lc.y < sz.y * 0.5 ? 1.0 : -1.0);
  float mortar = 0.007 + chip;              // half joint width
  float bev = max(0.055, fw * 1.6);          // chamfered arris width
  const float DEPTH = 0.032;                 // mortar recess
  bool xe = e2.x < e2.y;
  float e = xe ? e2.x : e2.y;
  float t = clamp((e - mortar) / bev, 0.0, 1.0);
  float hEdge = t * t * (3.0 - 2.0 * t);
  float dEdge = 6.0 * t * (1.0 - t) / bev * DEPTH;
  vec2 g = xe ? vec2(sg.x * dEdge, 0.0) : vec2(0.0, sg.y * dEdge);
  // pitch-faced bulge, only on the face
  vec2 q = lc / sz * 2.0 - 1.0;
  vec2 b = 1.0 - q * q;
  float hb = bulge * b.x * b.y;
  g += hEdge * bulge * vec2(-2.0 * q.x * 2.0 / sz.x * b.y, -2.0 * q.y * 2.0 / sz.y * b.x);
  return vec3(hEdge * (DEPTH + hb), g);
}

// cell id + local coords for running-bond courses along p.x (course height across p.y).
// Courses come in pairs of unequal height (period 2H, split varies per pair) and about half the cells are
// split into two shorter blocks, so the bond reads as dressed stone rather than brickwork.
void gr_courses(vec2 p, float H, float lMin, float lMax, uint seed, out ivec2 id, out vec2 lc, out vec2 sz) {
  float P = 2.0 * H;
  float pr = floor(p.y / P);
  float split = P * mix(0.4, 0.6, ns_hash(ivec2(int(pr) + 65536, 3), seed));
  float fy = p.y - pr * P;
  bool upper = fy > split;
  float row = pr * 2.0 + (upper ? 1.0 : 0.0);
  float rh = upper ? P - split : split;
  float ly = upper ? fy - split : fy;
  ivec2 rk = ivec2(int(row) + 65536, 7);
  float L = mix(lMin, lMax, ns_hash(rk, seed));
  float off = ns_hash(rk + ivec2(0, 9), seed) * L;
  float px = p.x + off;
  float col = floor(px / L);
  float lx = px - col * L;
  ivec2 cid = ivec2(int(col) + 1048576, int(row) + 65536);
  float hs = ns_hash(cid, seed + 5u);
  float bw = L;
  int sub = 0;
  if (hs < 0.5) {
    float cut = L * mix(0.32, 0.68, hs * 2.0);
    if (lx > cut) { lx -= cut; bw = L - cut; sub = 1; } else { bw = cut; }
  }
  id = ivec2(cid.x * 2 + sub, cid.y);
  lc = vec2(lx, ly);
  sz = vec2(bw, rh);
}

// granite grains: round biotite (dark) and feldspar/quartz (light) crystals, one jittered dot per cell
float gr_grain(vec2 p, uint seed, float r) {
  vec2 c = floor(p);
  ivec2 ic = ivec2(c) + 1048576;
  float h1 = ns_hash(ic, seed);
  float h2 = ns_hash(ic, seed + 1u);
  vec2 ctr = c + 0.5 + (vec2(h1, h2) - 0.5) * 0.5;
  vec2 dv = p - ctr;
  dv.x *= 0.7 + 0.6 * h2;                       // elongated, differently sized crystals
  float rr = r * (0.45 + 1.1 * fract(h1 * 13.7));
  return smoothstep(rr, rr * 0.5, length(dv)) * step(0.5, fract(h1 * 7.31 + h2));
}
float gr_grains(vec2 uv) {
  float dark = gr_grain(uv * 95.0, 47u, 0.36);
  float lite = gr_grain(uv * vec2(41.0, 47.0) + 0.5, 49u, 0.36);
  float salt = ns_vnoise(uv * 19.0, 51u);
  return (1.0 - 0.55 * dark) * (1.0 + 0.5 * lite) * (0.85 + 0.3 * salt);
}
float hEdge01(float h) { return clamp(h, 0.0, 1.0); }

// granite albedo for a block id
vec3 gr_stone(ivec2 id, uint seed) {
  float h1 = ns_hash(id, seed), h2 = ns_hash(id, seed + 1u), h3 = ns_hash(id, seed + 2u);
  vec3 cool = vec3(0.140, 0.150, 0.168);
  vec3 warm = vec3(0.180, 0.158, 0.150);
  vec3 c = mix(cool, warm, h2 * h2 * h2) * mix(0.55, 1.35, h1 * h1);
  if (h3 > 0.9) c *= vec3(1.12, 0.92, 0.74); // iron-stained block
  return c;
}

// direction (straight world space) from p toward the nearest lit carriage window
vec3 gr_windowDir(vec3 p) {
  bool scenic = p.x > 0.0;
  float k = clamp(floor(p.z / ${f(CARRIAGE_PITCH)} + 0.5), -1.0, 1.0);
  float zc = p.z - k * ${f(CARRIAGE_PITCH)};
  float P = scenic ? ${f(TRAIN.compartmentPitch)} : ${f(TRAIN.corridorPitch)};
  float zw = P * floor(zc / P + 0.5) - zc;
  zw = clamp(zw, -0.6, 0.6) * 0.5 + zw * 0.5; // a window is ~1-1.7 m wide: soften toward its nearest edge
  vec3 w = vec3(scenic ? ${f(TRAIN.halfWidth)} : -${f(TRAIN.halfWidth)}, scenic ? ${f(TRAIN.scenicWindow.centerY)} : ${f(TRAIN.corridorWindow.centerY)}, p.z + zw);
  return normalize(w - p);
}
`;

const VERT_HEAD = /* glsl */ `
// (three's vertex prefix always declares the uv attribute)
attribute vec2 aGr;
varying vec2 vGrUv;
varying vec2 vGr;
`;

const VERT_BODY = /* glsl */ `
vGrUv = uv;
vGr = aGr;
`;

/** After map_fragment: build the stone (albedo, AO, roughness, height gradient in uv space). */
const AFTER_MAP = /* glsl */ `
{
  float kind = floor(vGr.x + 0.5);
  float yl = vGr.y;
  vec2 uv = vGrUv;
  float fw = max(length(fwidth(uv)), 1e-5);
  float detail = 1.0 - smoothstep(0.004, 0.02, fw);
  vec3 alb;
  vec2 g = vec2(0.0);  // dh/duv
  float h = 1.0;
  grWet = 0.0;
  if (kind < 0.5) {
    // floor: dark wet ballast & silt with standing water
    float n = ns_vnoise(uv * 2.3, 71u);
    float grit = ns_h12(floor(uv * 40.0));
    alb = vec3(0.030, 0.029, 0.028) * (0.7 + 0.6 * n) * mix(1.0, 0.6 + 0.8 * grit, detail);
    grWet = smoothstep(0.45, 0.7, ns_vnoise(uv * vec2(0.6, 0.25), 73u));
    grAO = 1.0;
    grRough = mix(0.92, 0.3, grWet);
  } else {
    ivec2 id; vec2 lc; vec2 sz;
    vec2 p;          // pattern coords: x along the course, y across
    mat2 toUv;       // d(pattern)/d(uv) transposed: g_uv = toUv * g_p
    float bulge = 0.010;
    uint seed = 11u;
    float ring = 0.0;
    if (kind < 1.5) {
      // bore lining: courses run along the tunnel (z), stacked round the arch (arc length)
      p = vec2(uv.y, uv.x);
      toUv = mat2(0.0, 1.0, 1.0, 0.0);
      gr_courses(p, 0.42, 0.75, 1.35, seed, id, lc, sz);
    } else {
      // facades: voussoirs round the arch (+ keystone), ashlar elsewhere
      vec2 v = uv - vec2(0.0, 2.9);
      float r = length(v);
      if (kind < 2.5 && v.y > 0.0 && r > 4.38 && r < 5.58) {
        float a = atan(v.y, v.x);                 // 0 (right) .. pi (left)
        const float NV = 19.0;
        float seg = 3.14159265 / NV;
        float iv = min(floor(a / seg), NV - 1.0);
        bool key = abs(iv - floor(NV * 0.5)) < 0.5;
        float rOut = 5.55;
        lc = vec2((a - iv * seg) * r, r - 4.4);
        sz = vec2(seg * r, rOut - 4.4);
        id = ivec2(int(iv) + 300, 5);
        p = vec2(0.0);
        vec2 rd = v / max(r, 1e-3);
        vec2 td = vec2(-rd.y, rd.x);
        toUv = mat2(td, rd);
        bulge = key ? 0.03 : 0.016;
        seed = 23u;
        ring = key ? 2.0 : 1.0;
      } else {
        p = uv;
        toUv = mat2(1.0, 0.0, 0.0, 1.0);
        seed = 17u;
        gr_courses(p, 0.56, 0.95, 1.7, seed, id, lc, sz);
        bulge = 0.02;
      }
    }
    // chipped, irregular arrises (cheap: one value noise per pixel along the joints)
    float hid = ns_hash(id, 33u);
    float chip = 0.012 * ns_vnoise(lc * 7.0 + hid * 97.0, 31u);
    vec3 bh = gr_block(lc, sz, chip, bulge, fw);
    h = bh.x / 0.032; // 0 in the joint, ~1 on the face
    g = toUv * bh.yz;
    alb = gr_stone(id, seed);
    if (ring > 0.5) alb = mix(alb, vec3(0.30, 0.29, 0.28) * (0.8 + 0.4 * hid), 0.55) * (ring > 1.5 ? 1.15 : 1.0); // paler dressed ring stones
    // mottling + crystalline grain
    vec2 pm = uv * 2.1 + hid * 53.0;
    float mott = ns_vnoise(pm, 41u);
    alb *= 0.8 + 0.4 * mott;
#ifndef GR_LOW
    // uneven rock face per stone (the grazing light picks it up stone by stone) + crystalline grain
    vec3 gf = gr_noised(uv * 3.2 + hid * 17.0, 45u);
    g += gf.yz * 3.2 * 0.03 * hEdge01(h);
    vec3 gn = gr_noised(uv * 24.0, 43u);
    g += gn.yz * 24.0 * 0.0012 * detail * h;
    alb *= mix(1.0, gr_grains(uv), detail);
#endif
    // recessed lime mortar, dark and gritty
    vec3 mortar = vec3(0.072, 0.068, 0.062) * (0.8 + 0.4 * ns_vnoise(uv * 13.0, 53u));
    alb = mix(mortar, alb, smoothstep(0.02, 0.15, h));
    grAO = mix(0.3, 1.0, smoothstep(0.0, 0.3, h));
    grRough = mix(0.96, 0.82 + 0.12 * mott, smoothstep(0.02, 0.2, h));   // dry tooled stone: matte

    // damp: wet tide band near the floor, seepage streaks running down from the crown, wet joints
    float hy = yl + 0.4;
    float band = 1.0 - smoothstep(0.2, 1.25 + 0.5 * ns_vnoise(vec2(uv.y * 0.5, 1.0), 61u), hy);
    float streakAxis = kind < 1.5 ? uv.y : uv.x;      // streaks fall along the arc (bore) / down (facade)
    float streakRun = kind < 1.5 ? uv.x : uv.y;
    float st = smoothstep(0.62, 0.8, ns_vnoise(vec2(streakAxis * 1.6, streakRun * 0.09), 67u));
    st *= 0.55 + 0.45 * ns_vnoise(vec2(streakAxis * 6.0, streakRun * 0.6), 69u);
    if (kind > 1.5) st *= smoothstep(9.0, 4.0, hy) * 0.8;
    grWet = clamp(max(band, st) + (1.0 - h) * 0.4 * st, 0.0, 1.0);
    // white efflorescence crust at the tide line and along wet joints
    float eff = smoothstep(0.25, 0.0, abs(hy - 1.35 - 0.35 * mott)) * smoothstep(0.45, 0.75, ns_vnoise(uv * vec2(1.3, 3.5), 79u));
    eff = max(eff, (1.0 - h) * st * 0.7);
    if (kind > 1.5) eff *= 0.3;
    // locomotive soot on the crown of the bore
    if (kind < 1.5) alb *= mix(1.0, 0.55, smoothstep(5.2, 7.2, yl) * (0.6 + 0.4 * mott));
    alb *= mix(1.0, 0.5, grWet);
    alb = mix(alb, vec3(0.34, 0.34, 0.32), eff * 0.75);
    grRough = mix(grRough, 0.42 + 0.12 * mott, grWet * 0.85);   // damp, not glazed
    grRough = mix(grRough, 0.95, eff);
    // snow on the tops of portals (stable: keyed to the uv, not the scrolling world)
    if (kind > 2.5) {
      float cap = ns_snowCap(normalize(nsWorldNormal), uv, 0.9);
      alb = mix(alb, uSnowCapColor * 0.85, cap);
      g *= 1.0 - cap;
      grAO = mix(grAO, 1.0, cap);
      grRough = mix(grRough, 0.8, cap);
      grWet *= 1.0 - cap;
    }
  }
  grN = vec3(g, 0.0);
  diffuseColor.rgb = alb * grAO;
}
`;

const ROUGH = /* glsl */ `
roughnessFactor = grRough;
`;

/** After normal_fragment_maps: perturb the view-space normal with the height gradient (cotangent frame). */
const NORMAL = /* glsl */ `
{
  vec3 q0 = dFdx(-vViewPosition);
  vec3 q1 = dFdy(-vViewPosition);
  vec2 st0 = dFdx(vGrUv);
  vec2 st1 = dFdy(vGrUv);
  vec3 N = normal;
  vec3 q1perp = cross(q1, N);
  vec3 q0perp = cross(N, q0);
  float det = dot(q0, q1perp);
  if (abs(det) > 1e-14) {
    vec3 gu = (q1perp * st0.x + q0perp * st1.x) / det;   // ∇u on the surface (|∇u| ≈ 1: uv in metres)
    vec3 gv = (q1perp * st0.y + q0perp * st1.y) / det;
    normal = normalize(N - grN.x * gu - grN.y * gv);
  }
}
`;

/** Emissive: the only light inside the bore — window spill + pools, shaded with the perturbed normal. */
const EMISSIVE = /* glsl */ `
{
  vec3 nW = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
  vec3 vW = normalize((vec4(normalize(vViewPosition), 0.0) * viewMatrix).xyz);
  vec3 spC = ns_spill(nsWorldPos, nW, 0.06);   // window area lights on the bore, with the stone's relief normal
  float sp = dot(spC, vec3(0.2126, 0.7152, 0.0722)) * 1.6;
  if (sp > 0.0) {
    vec3 L = gr_windowDir(nsWorldPos);
    float ndl = max(dot(nW, L), 0.0);
    // grazing: the lambert term carries the relief; a little wrap keeps the joints from going pure black
    vec3 spill = uSpillColor * sp * 0.8;
    totalEmissiveRadiance += spC * diffuseColor.rgb * 0.75 * (0.85 + 0.3 * ndl);
#ifndef GR_LOW
    // broad wet glint (the window is an area light, so the lobe is never needle-sharp)
    float r = max(roughnessFactor, 0.3);
    float spw = clamp(2.0 / (r * r * r * r) - 2.0, 2.0, 160.0);
    vec3 H = normalize(L + vW);
    float nh = max(dot(nW, H), 0.0);
    float fres = 0.04 + 0.96 * pow(1.0 - max(dot(vW, H), 0.0), 5.0);
    totalEmissiveRadiance += spill * fres * (spw + 2.0) * 0.125 * pow(nh, spw) * ndl * (0.15 + 0.55 * grWet);
#endif
  }
  totalEmissiveRadiance += ns_pools(nsWorldPos, nW, 0.85) * diffuseColor.rgb;
}
`;

export function makeGraniteMaterial(tier: QualityTier): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0, side: THREE.DoubleSide });
  return patchWorldMaterial(mat, {
    spill: false, // shaded here with the stone's perturbed normal instead
    pools: false,
    defines: tier === 'low' ? { GR_LOW: '1' } : undefined,
    vertexHead: VERT_HEAD,
    vertexBody: VERT_BODY,
    fragmentHead: HEAD,
    fragmentAfterMap: AFTER_MAP,
    fragmentRoughness: ROUGH,
    fragmentNormal: NORMAL,
    fragmentEmissive: EMISSIVE,
  });
}
