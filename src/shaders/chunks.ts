import { TRAIN, CARRIAGE_PITCH } from '../core/constants';

const f = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/**
 * Integer PCG hash + value noise. The integer hash is bit-identical to src/core/terrain.ts so that
 * CPU-placed instances (trees, poles) sit exactly on the GPU-displaced ground.
 */
export const NOISE_GLSL = /* glsl */ `
uint ns_pcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
float ns_hash(ivec2 p, uint seed) {
  return float(ns_pcg(uint(p.x) + ns_pcg(uint(p.y) + ns_pcg(seed)))) * (1.0 / 4294967295.0);
}
float ns_vnoise(vec2 p, uint seed) {
  vec2 i = floor(p);
  vec2 fr = p - i;
  vec2 u = fr * fr * (3.0 - 2.0 * fr);
  ivec2 ii = ivec2(i) + 1048576; // keep grid coords positive (no int->uint sign questions)
  float a = ns_hash(ii, seed);
  float b = ns_hash(ii + ivec2(1, 0), seed);
  float c = ns_hash(ii + ivec2(0, 1), seed);
  float d = ns_hash(ii + ivec2(1, 1), seed);
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}
float ns_fbm(vec2 p, uint seed, int octaves) {
  float sum = 0.0, amp = 0.5, norm = 0.0;
  for (int o = 0; o < 5; o++) {
    if (o >= octaves) break;
    sum += amp * ns_vnoise(p, seed + uint(o) * 17u);
    norm += amp;
    amp *= 0.5;
    p = p * 2.03 + 11.7;
  }
  return sum / norm;
}
// ImprovedNoise-style gradient noise (quintic fade), integer-hashed gradients; ~[-1, 1].
vec2 ns_grad(ivec2 p, uint seed) { float a = ns_hash(p, seed) * 6.2831853; return vec2(cos(a), sin(a)); }
float ns_perlin(vec2 p, uint seed) {
  vec2 i = floor(p);
  vec2 f = p - i;
  ivec2 ii = ivec2(i) + 1048576;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(ns_grad(ii, seed), f);
  float b = dot(ns_grad(ii + ivec2(1, 0), seed), f - vec2(1.0, 0.0));
  float c = dot(ns_grad(ii + ivec2(0, 1), seed), f - vec2(0.0, 1.0));
  float d = dot(ns_grad(ii + ivec2(1, 1), seed), f - vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.4142;
}
// Domain-warped ridged multifractal (Musgrave): fold 1-|n|, square, weight each octave by the previous.
float ns_ridged(vec2 p) {
  p += vec2(ns_perlin(p * 0.55 + 3.1, 91u), ns_perlin(p * 0.55 + 7.7, 92u)) * 0.85;
  float sum = 0.0, amp = 0.55, w = 1.0;
  for (int i = 0; i < 5; i++) {
    float n = 1.0 - abs(ns_perlin(p, uint(93 + i)));
    n *= n;
    sum += n * amp * w;
    w = clamp(n * 1.7, 0.0, 1.0);
    amp *= 0.5;
    p = p * 2.07 + 5.3;
  }
  return sum;
}
// Cheap float hash for purely visual detail (sparkle, grain). Not CPU-mirrored.
float ns_h12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;

/** Terrain height h(x, u): x lateral (train-local), u track coordinate. Mirrored in core/terrain.ts.
 *  uTunnel = (start, end) track coords of the nearest tunnel (end < start = none): a hill rises over the bore,
 *  with a rock cutting either side of the portals (the track corridor stays clear outside the bore). */
export const TERRAIN_GLSL = /* glsl */ `
uniform vec2 uTunnel;
float ns_hill(float x, float u) {
  float s = uTunnel.x, e = uTunnel.y;
  if (e < s) return 0.0;
  float along = smoothstep(s - 55.0, s - 4.0, u) * (1.0 - smoothstep(e + 4.0, e + 55.0, u));
  float span = smoothstep(s + 0.5, s + 2.5, u) * (1.0 - smoothstep(e - 2.5, e - 0.5, u));
  float lat = max(span, smoothstep(5.5, 15.0, abs(x)));
  float far = 1.0 - smoothstep(70.0, 170.0, abs(x));
  return 18.0 * along * lat * far;
}
uniform vec4 uMtn[4];   // mountain zones: (start, end, amplitude, -)
uniform vec4 uGorge;    // (start, end, depth, active)
float ns_mtnW(float u) {
  float w = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 m = uMtn[i];
    if (m.y > m.x) w = max(w, m.z * smoothstep(m.x - 300.0, m.x + 140.0, u) * (1.0 - smoothstep(m.y - 140.0, m.y + 300.0, u)));
  }
  return w;
}
// plateau weight: zones flagged in .w keep high ground either side (the gorge must read as a canyon in a plateau)
float ns_plateauW(float u) {
  float w = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 m = uMtn[i];
    if (m.y > m.x && m.w > 0.5) w = max(w, smoothstep(m.x - 300.0, m.x + 140.0, u) * (1.0 - smoothstep(m.y - 140.0, m.y + 300.0, u)));
  }
  return w;
}
float ns_mountain(float x, float u, float w) {
  if (w <= 0.0) return 0.0;
  float p = ns_plateauW(u);
  float rn = ns_fbm(vec2(x * 0.004 + 31.0, u * 0.004 + 31.0), 81u, 4);
  float ridge = 1.0 - abs(ns_fbm(vec2(x * 0.011 + 7.0, u * 0.011 + 7.0), 82u, 3) * 2.0 - 1.0);
  float h;
  if (x < 0.0) {
    // a wooded slope that climbs away from the line (no wall at the glass)
    h = smoothstep(10.0, 190.0, -x) * (95.0 + 120.0 * rn) + smoothstep(190.0, 650.0, -x) * 110.0 * rn
      + ridge * 30.0 * smoothstep(30.0, 220.0, -x);
  } else {
    h = -smoothstep(11.0, 170.0, x) * (120.0 + 100.0 * rn) * (1.0 - p) + p * smoothstep(11.0, 260.0, x) * (25.0 + 70.0 * rn)
      + smoothstep(380.0, 1400.0, x) * (220.0 + 200.0 * rn) * (1.0 - 0.85 * smoothstep(1900.0, 2650.0, x))
      + ridge * 30.0 * smoothstep(60.0, 300.0, x);
  }
  return h * w;
}
// The caldera lake (after Lake Mashu): an elliptical bowl on the scenic side, a flat frozen lake at NS_LAKE,
// steep inner walls ~200 m to an even rim, the near rim low so the line runs along it looking down.
uniform vec4 uCald;     // (centre u, active, -, -)
#define NS_CX 790.0
#define NS_CA 660.0
#define NS_CB 950.0
#define NS_LAKE -95.0
float ns_caldera(float x, float u, out float wgt, out float rr) {
  vec2 q = vec2((x - NS_CX) / NS_CA, (u - uCald.x) / NS_CB);
  float lq = max(length(q), 1e-3);
  float r = lq + (ns_fbm(vec2(x, u) * 0.0032 + 41.0, 87u, 3) - 0.5) * 0.12;
  rr = r;
  float c = q.x / lq;   // +1 far side .. -1 the line's side
  float n = ns_fbm(vec2(x, u) * 0.006 + 13.0, 88u, 3);
  float rim = mix(-14.0, 115.0 + 95.0 * n, smoothstep(-0.6, 0.25, c));
  float t = (r - 1.0) / 0.32;
  float h = NS_LAKE;
  if (t > 0.0 && t < 1.0) {
    float f = 1.0 - pow(1.0 - t, 1.45);
    float gully = (ns_vnoise(vec2(x, u) * 0.022, 89u) - 0.5) * 34.0 * t * (1.0 - t) * 4.0;
    h = NS_LAKE + (rim - NS_LAKE) * f + gully;
  } else if (t >= 1.0) {
    h = rim - 70.0 * (1.0 - exp(-(t - 1.0) * 1.2));
  }
  wgt = uCald.y * (1.0 - smoothstep(1.5, 1.95, r)) * smoothstep(12.0, 45.0, x);
  return h;
}
// the lava-dome island in the lake, and the volcano on the far rim
float ns_calderaPeaks(float x, float u, float y) {
  vec2 pi = vec2(x - (NS_CX + 60.0), (u - (uCald.x - 60.0)) / 1.35);
  float di = dot(pi, pi);
  if (di < 9000.0) y = max(y, NS_LAKE - 8.0 + 46.0 * exp(-di / 1700.0) * (0.85 + 0.3 * ns_vnoise(vec2(x, u) * 0.08, 90u)));
  float dk = length(vec2(x - (NS_CX + 1150.0), u - (uCald.x + 520.0)));
  if (dk < 760.0) {
    // a broad stratovolcano: concave flanks, a blunt summit, shallow ribs down the slopes
    float k = 1.0 - dk / 760.0;
    float rib = 0.9 + 0.14 * ns_fbm(vec2(x, u) * 0.01 + 5.0, 91u, 3);
    y = max(y, NS_LAKE + 330.0 * (1.0 - pow(1.0 - k, 2.2)) * mix(1.0, 0.92, smoothstep(0.85, 1.0, k)) * rib);
  }
  return y;
}
// The great gorge crosses the line (its axis runs along x). Returns the floor blend (0 rim .. 1 floor).
float ns_gorgeBlend(float x, float u) {
  if (uGorge.w < 0.5) return 0.0;
  float e = min(u - uGorge.x, uGorge.y - u);
  float narrow = 1.0 + 0.9 * smoothstep(700.0, 1700.0, x);
  // irregular rims and buttressed walls, but the rim stays square where the bridge abuts (|x| small)
  float far = smoothstep(120.0, 700.0, abs(x));
  float ee = e * narrow + far * ((ns_vnoise(vec2(x * 0.0045, 1.3), 84u) - 0.5) * 36.0 + (ns_vnoise(vec2(x * 0.014, 2.7), 85u) - 0.5) * 4.0);
  float wall = 95.0 + 40.0 * ns_vnoise(vec2(x * 0.004, 4.1), 86u);   // slow: the wall foot must not jump rows between columns
  return smoothstep(-6.0, wall, ee) * step(-60.0, ee);
}
float ns_gorgeFloor(float x, float u) {
  float depth = uGorge.z * (1.0 - 0.8 * smoothstep(650.0, 1750.0, x)) * (1.0 + 0.15 * smoothstep(0.0, -900.0, x));
  float icefall = 220.0 * smoothstep(1500.0, 2350.0, x) * (1.0 - 0.6 * smoothstep(2350.0, 2700.0, x));   // the valley head
  float mid = 0.5 * (uGorge.x + uGorge.y);
  float channel = 4.0 * (1.0 - smoothstep(6.0, 18.0, abs(u - mid))) * (1.0 - smoothstep(600.0, 900.0, x));
  float rough = (ns_vnoise(vec2(x * 0.02, u * 0.03), 83u) - 0.5) * 10.0;
  return -depth + icefall - channel + rough;
}
float ns_terrain(float x, float u) {
  float ax = abs(x);
  float y = -0.20;
  y = mix(y, -0.62, smoothstep(1.75, 3.1, ax));
  float bank = ns_vnoise(vec2(x * 0.30, u * 0.075), 3u);
  float r = (ax - 4.7) / 1.35;
  y += exp(-r * r) * (0.5 + 0.65 * bank);
  float mid = ns_fbm(vec2(x, u) * 0.022 + (x > 0.0 ? 7.3 : -4.1), 11u, 3);
  y += smoothstep(6.0, 40.0, ax) * ((mid - 0.5) * 6.0 + 1.1);
  float far = ns_fbm(vec2(x, u) * 0.0055 + 19.1, 23u, 4);
  if (x < 0.0) {
    y += smoothstep(14.0, 240.0, -x) * (10.0 + 70.0 * far);
  } else {
    y += smoothstep(140.0, 700.0, x) * (14.0 + 110.0 * far) - smoothstep(24.0, 160.0, x) * 3.0;
  }
  float w = ns_mtnW(u);
  y = y * (1.0 - 0.6 * w) + ns_mountain(x, u, w);
  // the ring of real 3D ridged peaks around the valley (smoothly carved away from the line)
  float cw = 0.0, cr = 9.0, ch = 0.0;
  if (uCald.y > 0.5) ch = ns_caldera(x, u, cw, cr);
  float ring = smoothstep(480.0, 1500.0, ax) * (1.0 - 0.95 * uCald.y * (1.0 - smoothstep(2.6, 5.2, cr)));
  if (ring > 0.0) y += ring * (ns_ridged(vec2(x, u) / 1300.0) * mix(380.0, 720.0, w) - 80.0);
  if (uCald.y > 0.5) y = ns_calderaPeaks(x, u, mix(y, ch, cw));
  float g = ns_gorgeBlend(x, u);
  if (g > 0.0) y = mix(y, ns_gorgeFloor(x, u), g);
  return y + ns_hill(x, u);
}
`;

export const POOL_COUNT = 12;
/** Warm/red light pools from world practicals (station lamps, chalet porches, tunnel lamps, crossing
 *  flashers). The environment picks the 12 nearest each frame. xyz = train-local world pos, w = radius. */
export const POOLS_GLSL = /* glsl */ `
uniform vec4 uPool[${POOL_COUNT}];
uniform vec3 uPoolCol[${POOL_COUNT}];
vec3 ns_pools(vec3 p, vec3 n, float lambert) {
  vec3 s = vec3(0.0);
  for (int i = 0; i < ${POOL_COUNT}; i++) {
    vec4 L = uPool[i];
    vec3 d = L.xyz - p;
    float d2 = dot(d, d);
    float f = max(0.0, 1.0 - d2 / (L.w * L.w));
    f *= f;
    float lam = mix(1.0, max(dot(n, d * inversesqrt(max(d2, 1e-4))), 0.0), lambert);
    s += uPoolCol[i] * f * lam;
  }
  return s;
}
`;

/**
 * Warm light escaping through the lit carriage windows (straight track space: the train sits on x = 0).
 *
 * Every window is a rectangular area emitter on the carriage side, evaluated with the exact polygon form factor
 * (Lambert's contour integral, the LTC "edge" formulation: no acos), so the light is soft by construction —
 * strongest a metre or two out, blending between neighbouring windows within a few metres and falling off like
 * real irradiance (≈ 20 % at 10 m) instead of long projected beams. The receiver's normal enters the dot product,
 * so snowbanks, ballast shoulders and drift relief catch or turn away from the light. A mild downward-outward lobe
 * stands in for the room lamp seen through the opening (soft pools on the ground, no hard edges).
 *
 * The windows match what the glass shows (interiorWindow.ts hashes): occupied or dark compartments, brightness,
 * curtains narrowing the opening, part-drawn blinds lowering its top, a slight colour-temperature spread per
 * window. Corridor windows (−X) are smaller and dimmer. Our own compartment follows the cabin: candle / dim /
 * bright / off (uOurSpill) and our roller blind (uOurBlind; the blind fabric lets ~8 % through). Other
 * compartments draw their blinds in tunnels (uOtherSpill).
 *
 * ns_spill(p, n, wrap): RGB irradiance (already tinted) for a surface at p with world normal n; wrap 0 = pure
 * Lambert, 1 = omnidirectional (snowflakes, fog particles: |F|).
 */
export const SPILL_GLSL = /* glsl */ `
uniform vec3 uSpillColor;
uniform float uSpillStrength;
uniform float uOurSpill;   // our compartment: candle 0.27 / dim 0.75 / bright 1.4 / off 0
uniform float uOurBlind;   // our roller blind 0 (up) .. 1 (down)
uniform float uOtherSpill; // other compartments: blinds drawn in tunnels so a blown-out candle means true dark
#ifndef NS_SPILL_REACH
#define NS_SPILL_REACH 9.0
#endif
float ns_swh(float id, float seed) { uint h = uint(int(id) + 65536) * 747796405u + uint(int(seed * 17.0)) * 2891336453u; h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u; h = (h >> 22u) ^ h; return float(h) / 4294967295.0; }
vec3 ns_spillEdge(vec3 v1, vec3 v2) {
  float x = dot(v1, v2), y = abs(x);
  float a = 0.8543985 + (0.4965155 + 0.0145206 * y) * y;
  float b = 3.4175940 + (4.1616724 + y) * y;
  float v = a / b;
  float ts = x > 0.0 ? v : 0.5 * inversesqrt(max(1.0 - x * x, 1e-7)) - v;
  return cross(v1, v2) * ts;
}
// form-factor vector of the rectangle x = xw, z0..z1, y0..y1 seen from p (points toward the emitter)
vec3 ns_spillRect(vec3 p, float xw, float z0, float z1, float y0, float y1) {
  vec3 a = normalize(vec3(xw, y0, z0) - p), b = normalize(vec3(xw, y0, z1) - p);
  vec3 c = normalize(vec3(xw, y1, z1) - p), d = normalize(vec3(xw, y1, z0) - p);
  vec3 F = (ns_spillEdge(a, b) + ns_spillEdge(b, c) + ns_spillEdge(c, d) + ns_spillEdge(d, a)) * 0.15915494;
  return F.x > 0.0 ? -F : F;                                     // p is always outside: F points back at the wall
}
vec3 ns_spill(vec3 p, vec3 n, float wrap) {
  float side = sign(p.x);
  float dx = abs(p.x) - ${f(TRAIN.halfWidth)};
  if (dx <= 0.0 || dx > NS_SPILL_REACH + 4.0 || uSpillStrength <= 0.0) return vec3(0.0);
  bool scenic = side > 0.0;
  float P = scenic ? ${f(TRAIN.compartmentPitch)} : ${f(TRAIN.corridorPitch)};
  float W = scenic ? ${f(TRAIN.scenicWindow.width)} : ${f(TRAIN.corridorWindow.width)};
  float H = scenic ? ${f(TRAIN.scenicWindow.height)} : ${f(TRAIN.corridorWindow.height)};
  float cy = scenic ? ${f(TRAIN.scenicWindow.centerY)} : ${f(TRAIN.corridorWindow.centerY)};
  int kMax = scenic ? ${TRAIN.compartmentsPerSide} : 3;
  float xw = side * ${f(TRAIN.halfWidth + 0.024)};
  // mirror to the +X side so one set of formulas serves both (the emitter plane faces +x there)
  vec3 q = vec3(abs(p.x), p.y, p.z);
  vec3 nq = vec3(n.x * side, n.y, n.z);
  float xq = abs(xw);
  vec3 lobeDir = vec3(0.7509, -0.6604, 0.0);
  vec3 acc = vec3(0.0);
  float cN = clamp(floor(p.z / ${f(CARRIAGE_PITCH)} + 0.5), -1.0, 1.0);
  for (int ci = -1; ci <= 1; ci++) {
    float c = cN + float(ci);
    if (abs(c) > 1.0) continue;
    float zc = c * ${f(CARRIAGE_PITCH)};
    float rel = p.z - zc;
    if (abs(rel) > ${f(TRAIN.carriageLength / 2)} + NS_SPILL_REACH) continue;
    int kn = int(floor(rel / P + 0.5));
    for (int dk = -3; dk <= 3; dk++) {
      int k = kn + dk;
      if (k < -kMax || k > kMax) continue;
      float wz = zc + float(k) * P;
      float along = abs(p.z - wz);
      float fade = 1.0 - smoothstep(NS_SPILL_REACH - 2.5, NS_SPILL_REACH, along);
      if (fade <= 0.0) continue;
      float ci1 = c + 1.0;                                         // carriage index 0..2 (as the glass hashes it)
      float id = scenic ? ci1 * 100.0 + float(k) + 2.0 : ci1 * 100.0 + 50.0 + float(k);
      bool ours = scenic && c == 0.0 && k == 0;
      float occ = ours ? 1.0 : step(0.17, ns_swh(id, 3.71));
      float rad = ours ? uOurSpill : mix(0.05, 0.85 + 0.45 * ns_swh(id, 5.43), occ) * uOtherSpill * (scenic ? 1.0 : 0.55);
      if (rad <= 0.0) continue;
      // the opening: curtains narrow it (they glow a little themselves), a drawn blind lowers its top
      float cw = scenic ? (0.1 + 0.22 * ns_swh(id, 7.1)) * W * 0.75 : 0.0;
      float y1 = cy + 0.5 * H;
      float y0 = cy - 0.5 * H;
      if (scenic && !ours && ns_swh(id, 8.3) > 0.72) y1 -= (0.35 + 0.4 * ns_swh(id, 2.2)) * H;
      vec3 F;
      if (ours) {
        float yb = y1 - min(uOurBlind, 0.94) * H;
        F = ns_spillRect(q, xq, wz - 0.5 * W + cw, wz + 0.5 * W - cw, y0, yb)
          + 0.08 * uOurBlind * ns_spillRect(q, xq, wz - 0.5 * W + cw, wz + 0.5 * W - cw, yb, y1);
      } else {
        F = ns_spillRect(q, xq, wz - 0.5 * W + cw, wz + 0.5 * W - cw, y0, y1);
      }
      float e = mix(max(dot(nq, F), 0.0), length(F), wrap);
      vec3 toP = normalize(q - vec3(xq, 0.5 * (y0 + y1), wz));
      float lobe = 0.45 + 1.6 * pow(max(dot(toP, lobeDir), 0.0), 6.0);
      float j = ns_swh(id, 4.41) - 0.5;                              // colour temperature spread (≈ ±250 K)
      vec3 tint = vec3(1.0, 1.0 + 0.10 * j, 1.0 + 0.28 * j);
      acc += tint * (rad * e * lobe * fade);
    }
  }
  // the wall itself stops anything from reaching points level with / behind the glass plane
  // the reach limit fades out over the last few metres (the true tail there is already ≲ 20 % of the peak)
  return uSpillColor * acc * (72.0 * uSpillStrength) * smoothstep(0.0, 0.08, dx) * (1.0 - smoothstep(NS_SPILL_REACH - 3.0, NS_SPILL_REACH + 4.0, dx));
}
`;

/** Snow accumulation on upward faces (SnowSystemThreeJS model.js snowAccumAt, simplified). */
export const SNOWCAP_GLSL = /* glsl */ `
float ns_snowCap(vec3 worldNormal, vec2 worldXZ, float coverage) {
  float top = smoothstep(0.35, 0.92, worldNormal.y);
  float n = ns_vnoise(worldXZ * 1.7, 41u);
  return top * smoothstep(1.0 - coverage - 0.15, 1.0 - coverage + 0.15, n);
}
`;
