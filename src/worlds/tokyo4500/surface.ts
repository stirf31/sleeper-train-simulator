import * as THREE from 'three';
import { patchWorldMaterial } from '../../systems/patches';
import { patchWet } from '../../systems/reflections';
import { U } from '../../core/uniforms';
import { NEON_GLSL, SNOW_GLSL } from '../../shaders/common.glsl';
import { PALETTE_GLSL } from '../tokyo/common';
import { SNOWLIGHT_GLSL } from './snowlight';
import { TK_AGE, TK_DETAIL_HEAD, TK_OCC, TK_PLANTS, TK_ROOMTYPE, TK_ROOM_BACK, TK_VARY, TK_WINVARY } from './tkdetail';

/**
 * ONE material for every instanced architectural mesh in Tokyo (8 archetypes, far-field atlas, infrastructure,
 * both kitbash batches) → one program. Per vertex: position = rel, aG = (abs metres, part), aM = atlas module.
 * Per instance: aI = (seed, archetype code, light level, era 0 showa · 1 heisei · 2 kardashev),
 *               aJ = (accent / flag, floor height m, snow cover 0..1, module).
 * Facade relief (bays, mullions, recessed balconies, sills) is drawn from object-space metres with integer hashes;
 * normals are flat derivative normals (exact for any rel/abs mix). Snow: world-up accumulation + sills + rime,
 * Hokkaido ice glints (moon + neon), blue-hour shadow tint, neon spill; writes nsSnow / nsThaw.
 */
const VERT_HEAD = /* glsl */ `
attribute vec4 aI;
attribute vec4 aJ;
attribute vec4 aG;
attribute float aM;
varying vec3 vTkL;
varying vec4 vTkA;
varying vec4 vTkB;
varying vec2 vTkUv;
varying float vTkP;
varying vec3 vTkS;
`;
/** Injected after <begin_vertex>: rebuild the vertex from rel × scale + abs, twist, collapse unused modules. */
const VERT_BEGIN = /* glsl */ `
{
#ifdef USE_INSTANCING
  vec3 tkS = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
#else
  vec3 tkS = vec3(1.0);
#endif
  tkS = max(tkS, vec3(1e-4));
  vec3 L = position * tkS + aG.xyz;
  int code = int(aI.y + 0.5);
  if (code == 3 || (code == 8 && abs(aJ.w - 1.0) < 0.5)) {
    // glass monoliths twist about their axis (± up to ~28°, from the seed)
    float tw = (fract(aI.x * 0.6180339) - 0.5) * 1.25 * max(position.y - 0.2, 0.0);   // the podium (≤ 0.2 H) stays straight
    float c = cos(tw), s = sin(tw);
    L.xz = mat2(c, s, -s, c) * L.xz;
  }
  vTkL = L;
  vTkS = tkS;
  vTkA = aI; vTkB = aJ; vTkUv = uv; vTkP = aG.w;
  transformed = L / tkS;
  if (abs(aM - aJ.w) > 0.5) transformed = vec3(0.0);
}
`;

const FRAG_HEAD = /* glsl */ `
varying vec3 vTkL;
varying vec4 vTkA;
varying vec4 vTkB;
varying vec2 vTkUv;
varying float vTkP;
varying vec3 vTkS;
uniform vec3 uTkSky;
vec3 tkEm = vec3(0.0);
float tkRough = 0.6;
${NEON_GLSL}
${SNOW_GLSL}
${PALETTE_GLSL}
${SNOWLIGHT_GLSL}
${TK_DETAIL_HEAD}
// lit-window colour temperatures by era: showa (tungsten, green-white tubes), heisei (mixed), kardashev (cool LED)
vec3 tk_win(float r, float era) {
  if (era < 0.5) { if (r < 0.5) return vec3(1.0, 0.6, 0.3); if (r < 0.8) return vec3(0.75, 1.0, 0.8); return vec3(1.0, 0.75, 0.5); }
  if (era < 1.5) { if (r < 0.4) return vec3(1.0, 0.64, 0.34); if (r < 0.75) return vec3(0.8, 0.88, 1.0); return vec3(1.0, 0.8, 0.55); }
  if (r < 0.6) return vec3(0.72, 0.85, 1.0); if (r < 0.85) return vec3(0.5, 0.95, 1.0); return vec3(1.0, 0.85, 0.7);
}
float tk_box(vec2 f, vec2 lo, vec2 hi, vec2 aa) {
  vec2 a = smoothstep(lo - aa, lo + aa, f) * (1.0 - smoothstep(hi - aa, hi + aa, f));
  return a.x * a.y;
}
`;

/** Facade styling: sets alb, tkRough, tkEm; returns a "sill snow" mask for near-vertical faces. */
const FACADE = /* glsl */ `
/** Interior mapping: ray from the pane into a box room (bw·rw wide, fh tall, D deep) → ceiling / walls / floor. */
vec3 tk_room(vec2 f, ivec2 cell, uint seed, float bw, float fh, float rw, vec3 rd, vec3 rc, float glassy, float tv) {
  float D = 2.6 + 2.4 * ns_hash(cell, seed + 71u);
  vec3 ro = vec3((mod(float(cell.x), rw) + f.x) * bw, f.y * fh, 0.0);
  vec3 bmax = vec3(bw * rw, fh, D);
  vec3 r = sign(rd) * max(abs(rd), vec3(1e-3));
  r.z = max(rd.z, 0.08);
  vec3 tt = (step(0.0, r) * bmax - ro) / r;
  float t = min(min(tt.x, tt.y), tt.z);
  vec3 p = ro + r * t;
  vec3 c;
  if (t == tt.z) {                                                  // back wall: furniture silhouettes, a shelf line
    c = rc * 0.5;
    float fu = ns_hash(ivec2(cell.x * 7 + int(floor(p.x / 0.9)), cell.y), seed + 73u);
    c *= mix(1.0, 0.22, step(p.y, 0.45 + 0.75 * fu) * step(0.35, fu));
    c *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.03, abs(p.y - fh * 0.62))) * step(0.6, fu);
${TK_ROOM_BACK}
    if (abs(tv - 1.0) < 0.5) {                                      // dim room lit by a TV
      c *= 0.18;
      vec2 sc = vec2(p.x - bmax.x * 0.5, p.y - 1.05);
      float scr = (1.0 - smoothstep(0.42, 0.46, abs(sc.x))) * (1.0 - smoothstep(0.26, 0.3, abs(sc.y)));
      float fl = 0.55 + 0.45 * ns_vnoise(vec2(uTime * 2.3, float(cell.x)), seed + 77u);
      c += vec3(0.35, 0.55, 1.0) * (scr * 1.6 + 0.25) * fl;
    }
  } else if (t == tt.y) {
    if (r.y > 0.0) {                                                // ceiling: lamp pool or office strip lights
      vec2 cp = vec2(p.x - bmax.x * 0.5, p.z - D * 0.45);
      c = rc * (0.75 + 1.5 * exp(-dot(cp, cp) * 0.7));
      if (glassy > 0.5) c = rc * (0.6 + 1.5 * (1.0 - smoothstep(0.04, 0.1, abs(fract(p.z / 1.2) - 0.5))));
      if (abs(tv - 1.0) < 0.5) c = vec3(0.3, 0.45, 0.9) * 0.12;
    } else c = rc * (abs(tv - 1.0) < 0.5 ? 0.04 : 0.15);            // floor
  } else c = rc * (abs(tv - 1.0) < 0.5 ? 0.08 : 0.36) * mix(1.0, 0.65, p.z / D); // side walls
  return c * mix(0.55, 1.15, clamp(p.y / fh, 0.0, 1.0));            // brighter towards the ceiling
}
float tk_facade(inout vec3 alb, vec3 Nl, vec3 Nw) {
  int part = int(vTkP + 0.5);
  int code = int(vTkA.y + 0.5);
  uint seed = uint(vTkA.x + 0.5);
  float level = vTkA.z, era = vTkA.w;
  float fh = max(vTkB.y, 2.6);
  bool vert = abs(Nl.y) < 0.35;
  float h = dot(vTkL.xz, vec2(-Nl.z, Nl.x));
  float v = vTkL.y;
  int fid = int(floor((atan(Nl.z, Nl.x) / 6.2831853 + 0.5) * 8.0 + 0.5)) & 7;
  float sill = 0.0;
  float hs = ns_hash(ivec2(int(seed & 4095u), 5), 3u);
  tkEm = vec3(0.0);
  tkRough = 0.7;
  vec3 V = normalize(cameraPosition - nsWorldPos);
  float fres = pow(1.0 - abs(dot(V, Nw)), 4.0);

  if (part == 2) { // flat roof membrane / setback deck
    alb = vec3(0.05, 0.05, 0.055); tkRough = 0.6;
    return 0.0;
  }
  if (part == 3 || part == 22) { // dark titanium / brutalist ribs
    alb = part == 22 ? vec3(0.11, 0.105, 0.1) * (0.8 + 0.4 * ns_vnoise(vec2(h, v * 0.3), seed)) : vec3(0.045, 0.048, 0.055);
    tkRough = part == 22 ? 0.85 : 0.35;
    if (part == 3 && code == 0) tkEm += vec3(1.0, 0.7, 0.35) * 0.03;
    return 0.0;
  }
  if (part == 4) { // accent trim
    vec3 c = code == 0 ? vec3(1.0, 0.72, 0.38) : tk_neon(int(vTkB.x));
    alb = vec3(0.02);
    float band = 0.75 + 0.25 * sin(h * 0.8 + uTime * 1.5);
    tkEm = c * 3.2 * band;
    return 0.0;
  }
  if (part == 20) { // aviation beacon
    float blink = step(0.55, fract(uTime * 0.6 + float(seed & 255u) * 0.137));
    alb = vec3(0.05); tkEm = vec3(1.0, 0.04, 0.02) * (2.0 + 30.0 * blink);
    return 0.0;
  }
  if (part == 5 || part == 6) { // steel fire stair / railing screen (zigzag flights + rails, cut out)
    alb = vec3(0.16, 0.15, 0.13); tkRough = 0.5;
    if (part == 6) {
      vec2 uv = vTkUv;
      float nF = 12.0;
      float fy = uv.y * nF; float fi = floor(fy); float ff = fy - fi;
      float dirx = mod(fi, 2.0) < 0.5 ? uv.x : 1.0 - uv.x;
      vec2 fw = fwidth(vec2(uv.x * 6.0, fy)) + 1e-4;
      float flight = 1.0 - smoothstep(0.0, fw.y * 2.0 + 0.04, abs(ff - dirx));
      float rail = 1.0 - smoothstep(0.0, fw.y * 1.5 + 0.03, abs(ff - min(dirx + 0.22, 1.0)));
      float bars = 1.0 - smoothstep(0.0, fw.x + 0.05, abs(fract(uv.x * 6.0 * 4.0) - 0.5) - 0.42);
      float frame = step(uv.x, 0.02) + step(0.98, uv.x);
      float m = max(max(flight, rail), max(frame, bars * step(ff, min(dirx + 0.22, 1.0)) * step(dirx, ff) * 0.0));
      if (m < 0.5) discard;
    }
    return 0.0;
  }
  if (part == 7) { // AC condenser: casing + fan grille on its outward face
    alb = vec3(0.32, 0.31, 0.29) * (0.85 + 0.3 * hs); tkRough = 0.5;
    vec2 d = vTkUv - 0.5;
    float fan = 1.0 - smoothstep(0.26, 0.3, length(d * vec2(1.0, 1.5)));
    alb *= 1.0 - 0.7 * fan * step(0.5, abs(Nl.x) + abs(Nl.z));
    return 0.0;
  }
  if (part == 8 || part == 9) { // metabolist capsule shell, porthole on the outer face
    alb = vec3(0.42, 0.42, 0.4) * (0.9 + 0.2 * hs); tkRough = 0.45;
    if (part == 9) {
      vec2 d = vTkUv - 0.5;
      float r = length(d * vec2(1.0, 1.08));
      float port = 1.0 - smoothstep(0.3, 0.32, r);
      float rim = (1.0 - smoothstep(0.32, 0.35, r)) - port;
      ivec2 cid = ivec2(floor(vTkL.xz * 0.5)) + ivec2(int(floor(v / 2.55)) * 31, 0);
      float lit = step(ns_hash(cid, seed + 9u), 0.55);
      vec3 wc = tk_win(ns_hash(cid, seed + 3u), 0.0);
      alb = mix(alb, vec3(0.02), port);
      alb = mix(alb, vec3(0.08), rim);
      tkEm += wc * port * lit * (0.6 + 0.8 * (1.0 - r * 2.5)) * 1.6 * level;
    }
    return 0.0;
  }
  if (part == 10) { // pylon shaft: dark ribbed panels + Cherenkov conduits on the chamfers + ring lights
    alb = vec3(0.03, 0.032, 0.04) * (0.8 + 0.4 * ns_vnoise(vec2(h * 0.05, v * 0.02), seed)); tkRough = 0.3;
    float chamf = step(0.2, abs(abs(Nl.x) - abs(Nl.z)));   // flat faces
    float t = uTime * 0.25 + float(seed & 63u) * 0.11;
    float packet = pow(fract(v / 700.0 + t), 8.0) * 3.0 + 0.45;
    vec3 ck = vec3(0.18, 0.55, 1.0);
    float edgeLine = 1.0 - smoothstep(0.0, max(fwidth(h) * 1.5, 0.6), abs(h));
    tkEm += ck * edgeLine * packet * (1.0 - chamf) * 3.0;
    tkEm += ck * (1.0 - chamf) * 0.12;
    float ring = 1.0 - smoothstep(1.0, 3.0, abs(fract(v / 160.0) - 0.5) * 160.0);
    tkEm += vec3(1.0, 0.85, 0.65) * ring * 1.5 * step(60.0, v);
    float blink = step(0.8, fract(uTime * 0.7 + float(seed & 31u) * 0.3));
    tkEm += vec3(1.0, 0.05, 0.03) * (1.0 - smoothstep(2.0, 5.0, abs(fract(v / 480.0) - 0.5) * 480.0)) * blink * 10.0;
    return 0.0;
  }
  if (part == 11) { // sky garden recess: green-lit interior behind clear glass
    float n = ns_vnoise(vec2(h * 0.4, v * 0.6), seed + 7u);
    alb = vec3(0.01, 0.015, 0.012); tkRough = 0.1;
    float trunk = step(0.82, fract(h / 3.7)) * step(v - floor(v / 999.0), 1e9);
    tkEm += mix(vec3(0.05, 0.16, 0.09), vec3(0.9, 0.65, 0.35), step(0.8, n)) * (0.25 + 0.5 * n) * level * (1.0 - 0.5 * trunk);
    return 0.0;
  }
  if (part == 12) { // truss: X-bracing lattice, cut out
    alb = vec3(0.06, 0.062, 0.07); tkRough = 0.4;
    float cell = code == 4 ? 14.0 : 1.6;
    vec2 q = vec2(h, v) / cell;
    vec2 f = fract(q);
    vec2 aa = fwidth(q) * 1.2 + 0.02;
    float w = 0.09;
    float d1 = abs(f.x - f.y), d2 = abs(f.x + f.y - 1.0);
    float m = max(max(1.0 - smoothstep(w, w + aa.x, d1), 1.0 - smoothstep(w, w + aa.x, d2)),
                  max(1.0 - smoothstep(w, w + aa.y, min(f.y, 1.0 - f.y)), 1.0 - smoothstep(w, w + aa.x, min(f.x, 1.0 - f.x))));
    if (max(aa.x, aa.y) < 0.45 && m < 0.5) discard;
    tkEm += vec3(0.18, 0.55, 1.0) * 0.05 * float(code == 4);
    return 0.0;
  }
  if (part == 13) { // temple roof: dark oxidised copper tiles in ribs down the slope
    float rib = abs(fract(h / 0.45) - 0.5);
    alb = vec3(0.05, 0.075, 0.07) * (0.7 + 0.6 * smoothstep(0.1, 0.3, rib)); tkRough = 0.45;
    return 0.0;
  }
  if (part == 14) { // temple hall: vermilion posts, white plaster, glowing shoji lattice
    float post = step(abs(fract(h / 3.2) - 0.5), 0.07);
    vec2 g = fract(vec2(h / 0.5, v / 0.6));
    float lat = step(0.1, g.x) * step(0.1, g.y);
    float panel = step(1.6, v) * step(v, 6.9) * (1.0 - post);
    alb = mix(vec3(0.5, 0.48, 0.44), vec3(0.32, 0.03, 0.02), post);
    alb = mix(alb, vec3(0.06), panel);
    tkEm += vec3(1.0, 0.62, 0.3) * panel * lat * 0.9 * level;
    if (Nl.y < -0.5) { alb = vec3(0.25, 0.04, 0.02); tkEm = vec3(1.0, 0.5, 0.2) * 0.05; }
    return 0.0;
  }
  if (part == 15) { alb = vec3(0.36, 0.035, 0.02); tkRough = 0.5; tkEm += vec3(1.0, 0.25, 0.1) * 0.04; return 0.0; }
  if (part == 21 || part == 1 || part == 17) { // stone plinth / concrete / infrastructure concrete
    float stain = ns_fbm(vec2(h, v) * 0.15, seed, 3);
    alb = (part == 21 ? vec3(0.1, 0.098, 0.095) : vec3(0.075, 0.073, 0.075)) * (0.75 + 0.5 * stain);
    if (code == 11) alb = (part == 21 ? vec3(0.2, 0.19, 0.17) : vec3(0.24, 0.235, 0.225)) * (0.8 + 0.4 * stain);   // painted concrete
    tkRough = 0.85;
    if (part == 21 && vert) alb *= 0.75 + 0.25 * step(0.04, fract(v / 0.8)) * step(0.03, fract(h / 1.6));
    if (Nl.y < -0.5) tkEm += vec3(1.0, 0.75, 0.5) * 0.05 * level; // lit soffits
    if (part == 17) {
      int flag = int(vTkB.x + 0.5);
      float H = vTkS.y;
      if (vert && flag == 1) { // sodium / LED lamp row along an expressway deck edge
        float lamp = (1.0 - smoothstep(0.08, 0.16, abs(fract(h / 12.0) - 0.5))) * (1.0 - smoothstep(0.15, 0.3, abs(v - (H - 0.3))));
        tkEm += vec3(1.0, 0.7, 0.36) * lamp * 9.0;
      }
      if (vert && flag == 2) tkEm += vec3(0.2, 0.9, 1.0) * (1.0 - smoothstep(0.03, 0.08, abs(v - H * 0.5))) * 2.5 * (0.75 + 0.25 * sin(h * 0.2 - uTime * 6.0));
      if (flag == 4) { // basalt foundation with cyan seams and an amber cornice band
        alb = vec3(0.033, 0.034, 0.04) * (0.75 + 0.5 * stain);
        float seam = (1.0 - smoothstep(0.06, 0.18, abs(fract(h / 37.0) - 0.5) * 37.0)) * step(0.4, ns_hash(ivec2(int(floor(h / 37.0)) + 4096, 7), seed));
        tkEm += vec3(0.15, 0.95, 1.0) * seam * 2.5 * (0.6 + 0.4 * sin(uTime * 1.3 - v * 0.08)) * float(vert);
        tkEm += vec3(1.0, 0.45, 0.12) * (1.0 - smoothstep(0.0, 0.25, abs(v - (H - 2.5)))) * 2.0 * float(vert);
      }
    }
    return 0.0;
  }
  if (part == 18) { alb = vec3(0.12, 0.11, 0.1) * (0.8 + 0.4 * ns_vnoise(vec2(h * 3.0, v), seed)); tkRough = 0.45; return 0.0; }
  if (part == 19) { // cooling-tower fan deck: warm glow through the grille
    vec2 d = vTkUv - 0.5;
    alb = vec3(0.04); tkEm += vec3(1.0, 0.5, 0.2) * 0.5 * step(0.5, fract(length(vTkL.xz) * 2.0)) * level;
    return 0.0;
  }

  if (part == 24) { // balustrade (present-day mansions): painted panel, frosted glass or aluminium slats per building
    float kind = hs;
    vec3 pc = kind < 0.4 ? vec3(0.34, 0.33, 0.31) : kind < 0.7 ? vec3(0.2, 0.22, 0.24) : vec3(0.26, 0.24, 0.21);
    alb = pc; tkRough = 0.5;
    if (vert && kind >= 0.4 && kind < 0.7) {                        // frosted glass with a top rail: the room light glows through
      float rail = smoothstep(1.0, 1.06, vTkL.y - floor(vTkL.y / fh) * fh);
      alb = mix(vec3(0.1, 0.12, 0.13), vec3(0.22), rail); tkRough = 0.2;
      tkEm += vec3(1.0, 0.8, 0.6) * 0.035 * level * (1.0 - rail) * step(0.45, ns_hash(ivec2(int(floor(h / 3.0)) + 4096, int(floor(v / fh))), seed + 19u));
    } else if (vert && kind >= 0.7) {                               // vertical aluminium slats
      float sl = abs(fract(h / 0.11) - 0.5);
      alb *= 0.75 + 0.35 * smoothstep(0.1, 0.3, sl); tkRough = 0.4;
    }
    return 0.0;
  }
  if (part == 25) { alb = vec3(0.24, 0.25, 0.27) * (0.9 + 0.2 * hs); tkRough = 0.32; return 0.0; }   // aluminium fins
  if (part == 26) { // shop awning: striped or plain canvas, glowing faintly from the shop underneath
    int ac = int(hs * 4.0);
    vec3 c0 = ac == 0 ? vec3(0.4, 0.04, 0.03) : ac == 1 ? vec3(0.04, 0.18, 0.08) : ac == 2 ? vec3(0.05, 0.08, 0.22) : vec3(0.3, 0.22, 0.05);
    float stripe = step(0.5, fract(h / 0.45)) * step(0.5, fract(hs * 7.0));
    alb = mix(c0, vec3(0.42, 0.4, 0.37), stripe); tkRough = 0.85;
    if (Nl.y < -0.2) tkEm += vec3(1.0, 0.72, 0.45) * 0.25 * level;
    return 0.0;
  }

  // ---------------- glazed walls (part 0 WALL, 16 GLASS): per-archetype window grids
  // bw bay width, wx/wy window inset within the bay (0..0.5), occ occupancy scale
  float bw = 1.7, wx = 0.14, wy0 = 0.2, wy1 = 0.86, occMul = 1.0;
  vec3 base = vec3(0.07, 0.068, 0.068);
  float glassy = 0.0;
  int kmod = int(vTkB.w + 0.5);
  if (code == 0) { bw = 1.55; wx = 0.2; wy0 = 0.18; wy1 = 0.9; base = vec3(0.13, 0.12, 0.105); }               // deco limestone
  else if (code == 1) {                                                                                        // zakkyo tile
    int ci = int(hs * 6.0);
    base = ci == 0 ? vec3(0.15, 0.135, 0.11) : ci == 1 ? vec3(0.1, 0.115, 0.11) : ci == 2 ? vec3(0.12, 0.115, 0.12) : ci == 3 ? vec3(0.13, 0.1, 0.085) : ci == 4 ? vec3(0.16, 0.155, 0.15) : vec3(0.08, 0.082, 0.088);
    float split = vTkS.z * (0.35 + 0.3 * hs);
    if (h + vTkS.z * 0.5 > split) fh *= 0.82 + 0.3 * ns_hash(ivec2(int(seed & 1023u), 9), 4u);
    bw = 1.3 + 1.2 * ns_hash(ivec2(int(floor(v / fh)), int(seed & 1023u)), 6u); wx = 0.12; wy0 = 0.24; wy1 = 0.8;
  }
  else if (code == 2) { bw = 2.6; wx = 0.05; wy0 = 0.05; wy1 = 0.68; base = vec3(0.12, 0.116, 0.11); }         // brutalist
  else if (code == 3 || part == 16) { bw = 1.5; wx = 0.025; wy0 = 0.03; wy1 = 0.97; base = vec3(0.016, 0.022, 0.03); glassy = 1.0; occMul = 0.6; }
  else if (code == 6) { bw = 1.6; base = vec3(0.12, 0.118, 0.112); }
  else if (code == 7) { bw = 1.5; wx = 0.04; wy0 = 0.08; wy1 = 0.92; base = vec3(0.02, 0.026, 0.034); glassy = 1.0; occMul = 0.7; }
  else if (code == 8) { bw = 1.8; base = kmod == 1 ? vec3(0.02, 0.026, 0.034) : vec3(0.07, 0.068, 0.07); glassy = float(kmod == 1); }
  else if (code == 9 || code == 10) { bw = 1.0; base = vec3(0.02, 0.026, 0.034); glassy = 1.0; }
  else if (code == 11) {                                                                                       // present-day Tokyo
    float units = kmod == 0 ? 4.0 : kmod == 1 ? 5.0 : kmod == 2 ? 10.0 : kmod == 3 ? 2.0 : 3.0;
    bool front = abs(Nl.x) > 0.5;
    bw = front ? vTkS.z / units : (kmod == 2 ? 3.2 : 2.6);
    int ci = int(hs * 5.0);
    vec3 tileC = ci == 0 ? vec3(0.3, 0.27, 0.23) : ci == 1 ? vec3(0.34, 0.34, 0.32) : ci == 2 ? vec3(0.19, 0.12, 0.08) : ci == 3 ? vec3(0.23, 0.23, 0.24) : vec3(0.28, 0.22, 0.17);
    if (kmod <= 1) { wx = 0.07; wy0 = 0.02; wy1 = 0.8; base = tileC; }                     // full-height balcony doors
    else if (kmod == 2) { wx = 0.02; wy0 = 0.05; wy1 = 0.97; base = vec3(0.02, 0.03, 0.045); glassy = 1.0; occMul = 0.65; }
    else if (kmod == 3) { wx = 0.16; wy0 = 0.28; wy1 = 0.84; base = mix(tileC, vec3(0.32, 0.31, 0.29), 0.5); }
    else { wx = 0.08; wy0 = 0.12; wy1 = 0.86; base = tileC; }
    if (!front && kmod <= 1) { wx = 0.3; wy0 = 0.35; wy1 = 0.7; }                         // small side windows
    if (front) h += vTkS.z * 0.5;                                                         // bays start at a party wall
  }
  if (code == 1) base = mix(base, vec3(dot(base, vec3(0.333))), 0.35);
  bool tile11 = code == 11 && kmod != 2;

  alb = base * (0.85 + 0.3 * hs);
${TK_VARY}  // dark textured concrete / tile (never pure black) with some sheen so walls pick up neon and window spill
  float conc = ns_fbm(vec2(h, v) * 0.35, seed + 5u, 3);
  alb = max(alb, vec3(0.022, 0.024, 0.03)) * (0.8 + 0.4 * conc);
  if (code == 1 || code == 6 || tile11) {
    vec2 tq = tile11 ? vec2(h / 0.233, v / 0.066) : vec2(h / 0.3, v / 0.15); vec2 ta = fwidth(tq) + 1e-4;
    vec2 tf = min(fract(tq), 1.0 - fract(tq));
    float gr = max(1.0 - smoothstep(0.0, ta.x * 1.5 + 0.05, tf.x), 1.0 - smoothstep(0.0, ta.y * 1.5 + 0.05, tf.y));
    alb *= 1.0 - 0.35 * gr * (1.0 - smoothstep(0.3, 0.8, max(ta.x, ta.y)));
  }
  tkRough = mix(0.72 - 0.15 * conc, 0.1, glassy);
  if (!vert) { alb *= 0.7; return 0.0; }

  if (code == 10 && kmod == 2) {                                   // external lift: steel frame, glass, a moving lit cab
    vec2 g = vec2(h / 1.6, v / 3.0);
    float fr = max(1.0 - smoothstep(0.0, fwidth(g.x) * 1.5 + 0.04, abs(fract(g.x) - 0.5) - 0.42), 1.0 - smoothstep(0.0, fwidth(g.y) * 1.5 + 0.04, abs(fract(g.y) - 0.5) - 0.44));
    alb = mix(vec3(0.015, 0.02, 0.025), vec3(0.2, 0.2, 0.21), fr);
    float H = vTkS.y;
    float cab = H * (0.5 + 0.5 * sin(uTime * 0.21 + float(seed & 63u)));
    float inCab = (1.0 - smoothstep(0.0, 0.4, abs(v - cab - 1.3) - 1.2));
    tkEm += vec3(1.0, 0.8, 0.55) * inCab * (1.0 - fr) * 1.2 + vec3(0.6, 0.8, 1.0) * fres * 0.1;
    return 0.0;
  }

${TK_WINVARY}
  float shopH = (code == 1 || code == 6 || code == 2 || code == 0) ? 4.2 : code == 11 ? fh : 0.0;
  vec2 cellf = vec2(h / bw, (v - shopH) / fh);
  ivec2 cell = ivec2(floor(cellf)) + ivec2(4096);
  vec2 f = fract(cellf);
  vec2 fw = fwidth(cellf);
  float far = smoothstep(0.3, 1.0, max(fw.x, fw.y));
  vec2 aa = clamp(fw, vec2(0.004), vec2(0.5));
  // occupancy: whole floors switch on and off (offices), with a per-window scatter (homes)
  float occFloor = ns_hash(ivec2(cell.y, fid), seed + 11u);
  float occ = mix(0.04, 0.7, occFloor * occFloor) * occMul;
${TK_OCC}  ivec2 grp = glassy > 0.5 ? ivec2(cell.x / 5, cell.y) : cell;      // offices light up in bays of five
  float r = ns_hash(grp + ivec2(fid * 977, 0), seed + 23u);
  float lit = step(r, occ);
  float temp = ns_hash(ivec2(cell.y / 3, fid), seed + 31u);
  vec3 wc = tk_win(fract(temp + r * 0.2), era);
  float win = tk_box(f, vec2(wx, wy0), vec2(1.0 - wx, wy1), aa);
  // thicker mullion on the wider punched bays
  float mul = bw > 1.45 && glassy < 0.5 ? smoothstep(0.0, aa.x * 1.5 + 0.004, abs(f.x - 0.5) - 0.03) : 1.0;
  // reveals: recessed jambs and a shadowed head inside the opening; the glass sits behind them
  float rvx = glassy > 0.5 ? 0.012 : 0.05, rvy = rvx * bw / fh;
  float pane = tk_box(f, vec2(wx + rvx, wy0 + rvy * 0.5), vec2(1.0 - wx - rvx, wy1 - rvy * 1.4), aa) * mul;
  float reveal = clamp(win - pane, 0.0, 1.0) * (1.0 - far);
  float head = reveal * smoothstep(wy1 - rvy * 1.6, wy1 - rvy * 1.2, f.y);
  // the glow is inset inside the frame (smoothstep) so it never meets the head / slab edge
  float glow = tk_box(f, vec2(wx + rvx + 0.015, wy0 + rvy * 0.5 + 0.02), vec2(1.0 - wx - rvx - 0.015, wy1 - rvy * 1.4 - 0.03), aa * 2.0 + 0.006) * mul;
  // room behind the glass (interior-mapped), per-window colour / intensity / dressing
  vec3 Tw = normalize(cross(vec3(0.0, 1.0, 0.0), Nw) + vec3(1e-5));
  float sgT = dot(dFdx(nsWorldPos), Tw) * dFdx(h) + dot(dFdy(nsWorldPos), Tw) * dFdy(h);
  Tw *= sgT < 0.0 ? -1.0 : 1.0;
  vec3 rd = vec3(dot(-V, Tw), -V.y, dot(V, Nw));
  float kind = ns_hash(cell + ivec2(fid * 131, 0), seed + 61u);
  float inten = 0.3 + 0.7 * ns_hash(cell, seed + 29u);
  vec3 rc = wc;
  if (glassy > 0.5) rc = mix(wc, vec3(0.8, 0.9, 1.0), 0.5);          // cool office
  else if (kind < 0.42) rc = vec3(1.0, 0.6, 0.3);                    // warm tungsten
  else if (kind < 0.68) rc = mix(wc, vec3(0.85, 0.93, 1.0), 0.55);   // cool fluorescent
  float tv = (glassy < 0.5 && kind > 0.87) ? 1.0 : 0.0;              // dim blue TV rooms
${TK_ROOMTYPE}
  vec3 room = tk_room(f, cell, seed, bw, fh, glassy > 0.5 ? 5.0 : 1.0, rd, rc, glassy, rtype);
  float cur = step(0.55, ns_hash(cell, seed + 43u)) * (1.0 - glassy) * (1.0 - tv);
  float cw = 0.12 + 0.22 * ns_hash(cell, seed + 45u);
  float ex = (f.x - wx) / max(1.0 - 2.0 * wx, 0.01);
  float sideC = max(1.0 - smoothstep(cw - 0.015, cw + 0.015, ex), smoothstep(1.0 - cw - 0.015, 1.0 - cw + 0.015, ex));
  float foldF = ex * 70.0;
  float fold = mix(0.72 + 0.28 * sin(foldF), 0.86, smoothstep(0.5, 1.5, fwidth(foldF)));
  room = mix(room, rc * vec3(1.0, 0.85, 0.7) * 0.45 * fold, cur * sideC);   // back-lit curtains
  float bl = step(0.62, ns_hash(cell, seed + 41u)) * (1.0 - cur);
  float blY = wy1 - (wy1 - wy0) * (0.25 + 0.7 * ns_hash(cell, seed + 47u));
  float slatF = f.y * fh / 0.07;
  float slat = mix(0.5 + 0.5 * smoothstep(0.1, 0.6, abs(fract(slatF) - 0.5) * 2.0), 0.75, smoothstep(0.3, 0.8, fwidth(slatF)));
  room = mix(room, rc * 0.42 * slat, bl * smoothstep(blY - aa.y, blY + aa.y, f.y));                    // blinds
${TK_PLANTS}
  room = mix(room, (room.r + room.g + room.b) * 0.333 * rc, far);    // details average out with distance
  vec3 inside = room * lit * inten;
  if (code == 0) {                                                // deco: pilasters + chevron spandrels
    float pil = 1.0 - tk_box(vec2(f.x, 0.5), vec2(0.1, 0.0), vec2(0.9, 1.0), aa);
    float pier = step(0.5, fract(cellf.x * 0.5)) * pil;
    alb *= 1.0 + 0.3 * pil + 0.25 * pier;
    float chev = step(0.5, fract((abs(f.x - 0.5) + f.y) * 4.0)) * (1.0 - step(wy0, f.y));
    alb *= 1.0 - 0.22 * chev;
  } else if (code == 2) {                                         // brutalist: slab edge band + deep dark recess
    float slab = smoothstep(0.72 - aa.y, 0.72 + aa.y, f.y);
    alb = mix(vec3(0.012, 0.012, 0.014), alb * 1.15, slab);
    inside *= 0.5;
    sill = slab * (1.0 - smoothstep(0.84, 0.86 + aa.y, f.y));
    float rail = 1.0 - smoothstep(0.0, aa.y * 1.5 + 0.02, abs(f.y - 0.42));
    alb = mix(alb, vec3(0.09), rail * (1.0 - slab));
  } else if (glassy > 0.5) {                                      // glass: diagonal titanium exo-grid + floor slabs
    float Pd = bw * 6.0;
    vec2 dg = vec2(h + v * 0.8, h - v * 0.8) / Pd;
    vec2 dgf = abs(fract(dg) - 0.5);
    vec2 daa = fwidth(dg) * 1.5 + 0.004;
    float grid = max(1.0 - smoothstep(0.03, 0.03 + daa.x, 0.5 - dgf.x), 1.0 - smoothstep(0.03, 0.03 + daa.y, 0.5 - dgf.y));
    grid *= float(code == 3 || code == 7) * (1.0 - far * 0.6);
    float slabL = 1.0 - smoothstep(0.0, aa.y * 1.5 + 0.025, min(f.y, 1.0 - f.y));
    float mullG = 1.0 - smoothstep(0.0, aa.x * 1.5 + 0.02, min(f.x, 1.0 - f.x));
    alb = mix(alb, vec3(0.17, 0.18, 0.2), max(grid, max(slabL * 0.8, mullG * 0.4)));
    tkRough = mix(tkRough, 0.35, grid);
    win *= (1.0 - grid) * (1.0 - slabL);
    pane *= (1.0 - grid) * (1.0 - slabL); glow *= (1.0 - grid) * (1.0 - slabL);
    inside *= 0.75;
  } else if (code == 1) {                                         // zakkyo: per-floor personalities, some bar floors
    float bar = step(0.85, ns_hash(ivec2(cell.y, 77), seed + 51u));
    inside = mix(inside, tk_neon(int(seed + uint(cell.y))) * 0.5 * lit, bar);
  }
  if (code != 2) sill = (1.0 - smoothstep(wy0 - aa.y, wy0, f.y)) * smoothstep(wy0 - 0.05 - aa.y, wy0 - 0.05, f.y) * (1.0 - glassy);
  sill *= tk_box(vec2(f.x, 0.5), vec2(wx - 0.03, 0.0), vec2(1.03 - wx, 1.0), aa) * (1.0 - far) * step(shopH + 0.5, v);
  // the far mean per 6-floor group so distant towers keep their sparkle without moiré
  float occG = mix(0.08, 0.5, ns_vnoise(vec2(h / 6.0, v / 5.0), seed + 13u)) * occMul;
  vec3 avg = tk_win(fract(hs * 7.0), era) * occG * 0.1;
  tkEm += mix(inside * glow, avg, far) * level;
${TK_AGE}
  // light bounce on the jambs and on the wall / sill just under a lit window
  float under = (1.0 - smoothstep(0.0, 0.14, wy0 - f.y)) * step(f.y, wy0) * tk_box(vec2(f.x, 0.5), vec2(wx, 0.0), vec2(1.0 - wx, 1.0), aa);
  tkEm += rc * lit * inten * (under * 0.07 + reveal * (1.0 - head) * 0.09) * level * (1.0 - far) * float(v > shopH + 0.5) * (1.0 - 0.7 * tkDirt);
  alb = mix(alb, alb * 0.55, reveal);                                // recessed jambs
  alb = mix(alb, alb * 0.45, head);                                  // shadowed head
  alb = mix(alb, mix(alb * 0.45, vec3(0.012, 0.016, 0.022), glassy), pane * (1.0 - far));
  tkRough = mix(tkRough, mix(0.03, 0.08, lit), pane * (1.0 - far));
  // unlit panes: glossy, a Fresnel sky gradient (neon glints come from SSR / planar reflection)
  vec3 Rf = reflect(-V, Nw);
  vec3 skyR = uTkSky * mix(1.0, 0.3, clamp(Rf.y, 0.0, 1.0)) * (0.06 + 0.9 * fres);
  tkEm += skyR * pane * (1.0 - lit) * (1.0 - far) * 0.35;

  if (shopH > 0.0 && v < shopH) {                                 // lit storefronts with sign lintels and shutters
    float bayW = code == 1 ? vTkS.z : code == 11 ? bw * (kmod == 2 ? 2.0 : 1.0) : 5.5;
    v *= 4.2 / shopH;                                             // the storefront is laid out for a 4.2 m shop floor
    float bay = floor((h + 500.0) / bayW);
    float hb = ns_hash(ivec2(int(bay) + 4096, fid), seed + 53u);
    vec3 sc = mix(vec3(1.0, 0.75, 0.5), tk_neon(int(hb * 13.0)), step(0.62, hb) * 0.6);
    float open = step(0.2, hb);
    float fx = fract((h + 500.0) / bayW);
    float frame = smoothstep(0.02, 0.05, fx) * smoothstep(0.98, 0.95, fx);
    float inner = 0.4 + 0.6 * ns_vnoise(vec2(h * 1.1, v * 1.6), seed + 59u);
    float mull = smoothstep(0.03, 0.06, abs(fract(h / 1.375) - 0.5));
    float glassZ = smoothstep(0.3, 0.45, v) * (1.0 - smoothstep(3.0, 3.1, v));
    float lintel = smoothstep(3.25, 3.35, v) * (1.0 - smoothstep(4.0, 4.1, v));
    alb = mix(vec3(0.02), vec3(0.12, 0.12, 0.13), (1.0 - open) * glassZ * step(0.5, fract(v * 6.0)));
    tkEm = (sc * inner * mull * glassZ * 0.8 + sc * lintel * 2.0) * open * frame * level;
    tkRough = 0.15;
    sill = 0.0;
  }
  tkEm += uTkSky * fres * mix(0.05, 0.3, glassy) * (1.0 - win * (1.0 - far) * 0.5);
  return sill;
}
`;

const AFTER_MAP = /* glsl */ `{
  vec3 Nw = normalize(cross(dFdx(nsWorldPos), dFdy(nsWorldPos)));
  vec3 Nl = normalize(cross(dFdx(vTkL), dFdy(vTkL)));
  vec3 alb = diffuseColor.rgb;
  float sill = tk_facade(alb, Nl, Nw);
  // ---- urban thermal snow: world-up accumulation (setbacks, roofs, ledges, pipes), sills, windward rime
  uint seed = uint(vTkA.x + 0.5);
  float cover = vTkB.z;
  int part = int(vTkP + 0.5);
  if (part == 4 || part == 11 || part == 20 || part == 19) cover = 0.0;            // heated / emissive parts stay bare
  vec2 sp = vTkL.xz;
  float brk = ns_vnoise(sp * 0.35 + float(seed & 255u), seed + 101u) * 0.6 + ns_vnoise(sp * 2.1, seed + 103u) * 0.4;
  float up = ns_snowUp(Nw);
  float warmRoof = part == 2 ? 0.25 : 0.0;                                          // waste heat thins roof snow
  float sn = up * smoothstep(0.32, 0.4, brk * cover + 0.3 * cover - warmRoof * (1.0 - brk));
  vec2 fwS = fwidth(sp);
  // windward rime: a faint, fine frosting (large-scale noise made camouflage blotches on train-facing walls)
  float rime = (1.0 - abs(Nw.y)) * smoothstep(0.1, 0.6, -Nw.x) * smoothstep(0.55, 0.8, ns_vnoise(vec2(dot(vTkL.xz, vec2(-Nl.z, Nl.x)) * 4.0, vTkL.y * 1.5), seed + 107u)) * 0.12;
  sn = max(sn, sill * cover);
  alb = mix(alb, vec3(0.62, 0.66, 0.74), rime * cover);
  // thawed melt on warm roofs (dark wet membrane, mirror-ish)
  float thaw = up * (1.0 - sn) * step(0.5, float(part == 2 || part == 17)) * 0.8;
  nsSnow = max(nsSnow, sn);
  nsThaw = max(nsThaw, thaw);
  vec3 snowAlb = vec3(0.84, 0.86, 0.9) * (0.88 + 0.12 * brk);
  diffuseColor.rgb = mix(alb, snowAlb, sn);
  tkRough = mix(mix(tkRough, 0.12, thaw), 0.88, sn);
  diffuseColor.rgb *= 1.0 - 0.35 * thaw;
  tkEm *= 1.0 - sn;
  vec3 Ns = normalize(mix(Nw, vec3(0.0, 1.0, 0.0), (1.0 - up) * 0.85));   // sills / rime lit as small ledges
  tkEm += ns_snowLight(nsWorldPos, Ns, sp + vec2(0.0, vTkL.y), ivec2(int(seed & 1023u) * 64, 0), sn);
  tkEm += tk_boardLight(nsWorldPos, Nw) * diffuseColor.rgb;          // billboards / screens light what faces them
}`;

export function makeSurfaceMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0.0, flatShading: true });
  patchWorldMaterial(m, {
    spill: true,
    vertexHead: VERT_HEAD,
    fragmentHead: FRAG_HEAD + FACADE,
    fragmentAfterMap: AFTER_MAP,
    fragmentRoughness: 'roughnessFactor *= tkRough;',
    fragmentEmissive: 'totalEmissiveRadiance += tkEm;',
    extraUniforms: { uTkSky: U.uSkyHorizon, uNeonPos: U.uNeonPos, uNeonCol: U.uNeonCol, uTkMoonDir: U.uMoonDir, uTkMoonCol: U.uMoonColor,
      uTkFx: U.uTkFx, uBoardPos: U.uBoardPos, uBoardCol: U.uBoardCol, uBoardExt: U.uBoardExt },
  });
  chainVertex(m, VERT_BEGIN, '|tk-arch2');
  // roughness 1: the reflection patch keeps each part's own roughness (min), so only glass / titanium mirror
  return patchWet(m, { kind: 'facade', roughness: 1.0 });
}

/** Chain an extra vertex injection after <begin_vertex> onto an already patched material. */
export function chainVertex(m: THREE.Material, glsl: string, key: string) {
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + glsl);
  };
  m.customProgramCacheKey = () => prevKey() + key;
}
