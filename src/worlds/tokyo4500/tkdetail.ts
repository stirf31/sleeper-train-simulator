/**
 * Tokyo facade realism (Dec 2026), GLSL spliced into surface.ts's tk_facade / AFTER_MAP:
 *  - weathering: a per-building age (Shōwa blocks oldest) drives dirt streaks under sills and from the roofline,
 *    rust runs under some windows, repaired tile patches, sun-faded paint and a darker splash zone at street level;
 *  - variety: per-building tone / tint, a different podium cladding on some buildings, window proportions, and
 *    occupancy from near-vacant to busy;
 *  - interiors: room types (kitchen, bare bulb, LED-lit, storage) and plant silhouettes on sills;
 *  - billboard light: the 10 board / screen zones nearest the camera light facades as one-sided rectangles
 *    (U.uBoardPos/Col/Ext, written by NeonLights.uploadBoards with a distance fade, so nothing pops).
 * U.uTkFx = (age, variety, interiors, board gain): `?tkfx=0,0,0,0` restores the previous look for A/B.
 */
export const TK_DETAIL_HEAD = /* glsl */ `
uniform vec4 uTkFx;
uniform vec4 uBoardPos[10];
uniform vec3 uBoardCol[10];
uniform vec4 uBoardExt[10];
// building age 0..1: Shōwa (era 0) old, Heisei mid, far-future new, present-day mixed
float tk_ageOf(uint seed, float era, int code) {
  float r = ns_hash(ivec2(int(seed & 4095u), 37), 5u);
  float a = code == 11 ? 0.15 + 0.75 * r : era < 0.5 ? 0.65 + 0.35 * r : era < 1.5 ? 0.3 + 0.45 * r : 0.05 + 0.2 * r;
  return a * uTkFx.x;
}
// billboards / screens as one-sided rectangular emitters (representative point on the rectangle)
vec3 tk_boardLight(vec3 p, vec3 N) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 10; i++) {
    vec4 e = uBoardExt[i];
    vec3 c = uBoardPos[i].xyz;
    vec3 n = vec3(e.x, 0.0, e.y), t = vec3(-e.y, 0.0, e.x);
    vec3 rel = p - c;
    float front = smoothstep(-1.0, 3.0, dot(rel, n));
    vec3 q = c + t * clamp(dot(rel, t), -e.z, e.z) + vec3(0.0, clamp(rel.y, -e.w, e.w), 0.0);
    vec3 d = q - p;
    float d2 = max(dot(d, d), 1.0);
    vec3 L = d * inversesqrt(d2);
    float r = uBoardPos[i].w;
    float att = max(0.0, 1.0 - d2 / (r * r));
    att *= att / (1.0 + d2 * 0.004);
    acc += uBoardCol[i] * att * max(dot(N, L), 0.0) * (0.3 + 0.7 * max(dot(-L, n), 0.0)) * front;
  }
  return acc * uTkFx.w;
}
`;

/** After the base albedo: per-building tone, sun fade with age, podium cladding. Needs seed, era, code, glassy, fh, h, v. */
export const TK_VARY = /* glsl */ `
  float tkAge = tk_ageOf(seed, era, code);
  if (glassy < 0.5 && uTkFx.y > 0.5) {
    uint sb = seed & 4095u;
    float hv = ns_hash(ivec2(int(sb), 41), 5u), ht = ns_hash(ivec2(int(sb), 43), 5u);
    alb *= (0.78 + 0.44 * hv) * vec3(1.0 + 0.1 * (ht - 0.5), 1.0, 1.0 - 0.1 * (ht - 0.5));
    float hp = ns_hash(ivec2(int(sb), 47), 5u);
    float podH = fh * (1.0 + floor(hp * 2.99));
    if (hp < 0.55 && v < podH && code != 3 && code != 7) {          // podium in stone, dark granite or light tile
      alb = hp < 0.2 ? vec3(0.06, 0.058, 0.056) : hp < 0.4 ? vec3(0.2, 0.19, 0.17) : vec3(0.13, 0.105, 0.085);
      alb *= 0.85 + 0.3 * ns_vnoise(vec2(h * 2.0, v * 2.0), seed + 9u);
    }
  }
  if (glassy < 0.5) {                                                // sun-faded paint / tile: paler, greyer
    float lum = dot(alb, vec3(0.3, 0.59, 0.11));
    alb = mix(alb, vec3(lum) * 1.12, 0.35 * tkAge);
  }
`;

/** Before the window grid: per-building window proportions. */
export const TK_WINVARY = /* glsl */ `
  if (glassy < 0.5 && uTkFx.y > 0.5) {
    uint sw = seed & 4095u;
    wx = clamp(wx * (0.75 + 0.5 * ns_hash(ivec2(int(sw), 53), 5u)), 0.02, 0.4);
    wy1 = clamp(wy1 + 0.1 * (ns_hash(ivec2(int(sw), 59), 5u) - 0.5), wy0 + 0.25, 0.97);
  }
`;

/** After the per-floor occupancy: whole buildings from near-vacant to busy. */
export const TK_OCC = /* glsl */ `
  if (uTkFx.y > 0.5) {
    float hb = ns_hash(ivec2(int(seed & 4095u), 61), 5u);
    occ *= hb < 0.08 ? 0.12 : 0.6 + 0.8 * hb;
  }
`;

/** Room type for tk_room (0 lived-in, 1 TV, 2 bare bulb, 3 kitchen, 4 storage) and its light colour. */
export const TK_ROOMTYPE = /* glsl */ `
  float rtype = tv;
  if (glassy < 0.5 && tv < 0.5 && uTkFx.z > 0.5) {
    float k2 = ns_hash(cell + ivec2(fid * 53, 0), seed + 157u);
    if (k2 < 0.05) { rtype = 2.0; rc = vec3(1.0, 0.74, 0.45) * 1.25; }
    else if (k2 < 0.12) { rtype = 3.0; rc = vec3(0.86, 0.95, 1.0) * 1.15; }
    else if (k2 < 0.16) { rtype = 4.0; }
    else if (k2 < 0.19) { rc = mix(vec3(0.78, 0.3, 1.0), vec3(0.25, 0.55, 1.0), fract(k2 * 37.0)) * 0.9; }   // LED strips
  }
`;

/** Inside tk_room, at the back wall: extra dressing per room type. Needs c, p, bmax, rc, rtype, cell, seed. */
export const TK_ROOM_BACK = /* glsl */ `
    if (tv > 1.5 && tv < 2.5) {                                // bare bulb: empty, a hot spot round the bulb
      c = rc * 0.55 * (0.6 + 0.8 * exp(-pow(p.y - fh * 0.85, 2.0) * 2.0 - pow(p.x - bmax.x * 0.5, 2.0) * 0.6));
    } else if (tv > 2.5 && tv < 3.5) {                         // kitchen: wall cabinets, a lit splashback band
      float cab = step(fh * 0.62, p.y) * step(p.y, fh * 0.92);
      float back = step(0.9, p.y) * step(p.y, fh * 0.6);
      c = rc * mix(0.42, 0.22, cab) + rc * 0.35 * back;
    } else if (tv > 3.5) {                                        // storage: stacked boxes to two thirds height
      float bx = floor(p.x / 0.55), by = floor(p.y / 0.4);
      float stack = step(p.y, (0.9 + 1.3 * ns_hash(ivec2(int(bx) + cell.x * 11, 3), seed + 159u)));
      c = mix(c, rc * vec3(0.5, 0.42, 0.32) * (0.6 + 0.4 * ns_hash(ivec2(int(bx), int(by)), seed + 161u)), stack);
    }
`;

/** After the room is dressed (curtains / blinds): plant silhouettes on some sills. */
export const TK_PLANTS = /* glsl */ `
  if (uTkFx.z > 0.5 && glassy < 0.5) {
    float ph = ns_hash(cell, seed + 151u);
    if (ph < 0.14) {
      float top = wy0 + (wy1 - wy0) * (0.18 + 0.22 * fract(ph * 31.0));
      float cx = wx + (1.0 - 2.0 * wx) * fract(ph * 17.0);
      float leaf = ns_vnoise(vec2(f.x * bw * 7.0, f.y * fh * 6.0), seed + 153u);
      float shape = (1.0 - smoothstep(top - 0.04, top + 0.02, f.y + 0.18 * (leaf - 0.5)))
                  * (1.0 - smoothstep(0.12, 0.2, abs(f.x - cx) * bw - 0.12 * leaf));
      room *= 1.0 - 0.85 * shape;
    }
  }
`;

/** Weathering on the wall around the windows. Needs f, cell, wx, wy0, wy1, fh, bw, aa, far, win, h, v, tkAge. */
export const TK_AGE = /* glsl */ `
  float tkDirt = 0.0;                                                // also dims the window-light bounce below
  if (tkAge > 0.001 && (glassy < 0.5 || code == 11)) {
    float wall = 1.0 - win;
    float dS = f.y < wy0 ? (wy0 - f.y) * fh : f.y > wy1 ? (1.0 + wy0 - f.y) * fh : 0.0;   // metres below a sill
    float inSpan = tk_box(vec2(f.x, 0.5), vec2(wx - 0.05, 0.0), vec2(1.05 - wx, 1.0), aa);
    float wh = ns_hash(cell, seed + 131u);
    float lines = smoothstep(0.45, 0.85, ns_vnoise(vec2(f.x * bw * 9.0, float(cell.y) * 0.37), seed + 133u));
    float ex0 = (f.x - wx) * bw / 0.08, ex1 = (f.x - 1.0 + wx) * bw / 0.08;
    float corner = exp(-ex0 * ex0) + exp(-ex1 * ex1);
    float drip = exp(-dS / (0.8 + 2.4 * wh)) * step(0.001, dS) * inSpan * (0.45 * lines + 0.8 * corner);
    float dTop = vTkS.y - v;
    float top = step(4.0, vTkS.y) * step(0.0, dTop) * exp(-dTop / (1.0 + 3.5 * ns_vnoise(vec2(h * 1.7, 0.5), seed + 137u)))
              * (0.35 + 0.65 * ns_vnoise(vec2(h * 6.0, 1.5), seed + 139u));
    float dirt = tkAge * (clamp(drip + top, 0.0, 1.0) * (1.0 - far) + 0.12 * far);
    tkDirt = dirt * wall;
    alb *= 1.0 - 0.55 * tkDirt;
    alb *= 1.0 - 0.3 * tkAge * (1.0 - smoothstep(0.2, 1.1, v));       // splash zone at street level
    float rx = mix(wx + 0.02, 1.0 - wx - 0.02, step(0.5, fract(wh * 7.0)));
    float rxd = (f.x - rx) * bw / 0.05;
    float rust = step(wh, 0.16 * tkAge) * exp(-rxd * rxd) * exp(-dS / (1.2 + 1.5 * wh)) * step(0.001, dS) * (1.0 - far);
    alb = mix(alb, vec3(0.2, 0.09, 0.035) * (0.6 + 0.4 * wh), 0.55 * rust * wall);
    if (code == 1 || code == 6 || tile11) {                          // repaired patches of newer tile
      ivec2 pc = ivec2(floor(vec2(h / (bw * 2.0), v / (fh * 2.0))));
      float ph = ns_hash(pc + ivec2(4096), seed + 141u);
      alb *= mix(vec3(1.0), vec3(1.1, 1.06, 1.0) * (0.92 + 0.16 * fract(ph * 13.0)), step(ph, 0.1 * tkAge) * (1.0 - far));
    }
  }
`;
