import { ANCHORED_GLSL } from '../../shaders/common.glsl';

/** Private copy of ANCHORED_GLSL (patchWet also injects the shared one; GLSL forbids two bodies). */
export const TK_ANCHORED = ANCHORED_GLSL.replace(/ns_anoise/g, 'tk_anoise').replace(/ns_afbm/g, 'tk_afbm');

/**
 * Shared snow lighting for Tokyo surfaces (buildings, kitbash, street, viaduct, ice), matched to the Hokkaido
 * ground (environment.ts): blue-hour shade tint #1b3554 on faces turned from the moon, warm translucency where
 * practical light reaches the snow, neon spill with snow-like wrap, and micro-facet ice glints (ns_iceGlint) lit by
 * the moon, the 4 nearest light pools and the dominant neon zone — all zero where N·L ≤ 0.
 * Requires NOISE_GLSL, SNOW_GLSL, NEON_GLSL and the patch header (ns_pools, ns_trainSpill, uSpillColor, uSkyScale-free).
 *  p: straight-space world position, N: world normal, sp: anchored surface coords (m), off: integer cell offset.
 */
export const SNOWLIGHT_GLSL = /* glsl */ `
uniform vec3 uTkMoonDir;
uniform vec3 uTkMoonCol;
vec3 ns_snowLight(vec3 p, vec3 N, vec2 sp, ivec2 off, float sn) {
  if (sn < 0.01) return vec3(0.0);
  vec3 V = normalize(cameraPosition - p);
  float dist = length(cameraPosition - p);
  vec3 alb = vec3(0.84, 0.86, 0.9);
  vec3 neon = ns_neonLight(p, N, 0.5);
  vec3 pools = ns_pools(p, N, 0.5);
  float nlm = dot(N, uTkMoonDir);
  // the city's sodium / LED skyglow bounced off the low snow-cloud deck: a warm, dim key from above
  float upF = clamp(N.y * 0.75 + 0.25, 0.0, 1.0);
  // key from the brightest part of the cloud deck (fixed, over the city centre) so drift relief reads
  float key = max(dot(N, normalize(vec3(0.35, 0.8, -0.45))), 0.0);
  vec3 em = vec3(0.19, 0.165, 0.15) * upF * (0.45 + 0.75 * key * key);
  // blue-hour shade on faces turned from the moon and down the sides of drifts
  em += vec3(0.0116, 0.0356, 0.0887) * 0.6 * (1.0 - smoothstep(-0.1, 0.45, nlm)) * (1.25 - upF * 0.75);
  em += neon * alb * 0.7;
  em += (pools + ns_spill(p, N, 0.4)) * vec3(1.0, 0.78, 0.6) * 0.18;
  // glints: 2.5 cm crystals near, 10 cm sparkle further out (both faded before they alias)
  float g = 0.0;
  vec3 gl = vec3(0.0);
  float nearF = 1.0 - smoothstep(18.0, 70.0, dist);
  float midF = smoothstep(10.0, 30.0, dist) * (1.0 - smoothstep(90.0, 220.0, dist));
  vec3 Ld = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec3 d = uNeonPos[i].xyz - p;
    float r = uNeonPos[i].w;
    float d2 = max(dot(d, d), 1e-3);
    float att = max(0.0, 1.0 - d2 / (r * r));
    Ld += d * inversesqrt(d2) * att * dot(uNeonCol[i], vec3(0.3, 0.5, 0.2));
  }
  float lum = length(Ld);
  for (int k = 0; k < 2; k++) {
    float cells = k == 0 ? 40.0 : 10.0;
    float fade = k == 0 ? nearF : midF;
    if (fade <= 0.0) continue;
    ivec2 o = off * (k == 0 ? 40 : 10);
    float gm = ns_iceGlint(sp, o, cells, N, V, uTkMoonDir, k == 0 ? 1600.0 : 700.0) * max(nlm, 0.0);
    gl += uTkMoonCol * gm * 7.0 * fade;
    if (lum > 1e-3) {
      vec3 L = Ld / lum;
      float gn = ns_iceGlint(sp, o + ivec2(17, 3), cells, N, V, L, k == 0 ? 900.0 : 400.0) * max(dot(N, L), 0.0);
      gl += neon * gn * 12.0 * fade;
    }
    for (int i = 0; i < 4; i++) {
      vec3 Lp = uPool[i].xyz - p;
      float att = max(0.0, 1.0 - dot(Lp, Lp) / (uPool[i].w * uPool[i].w));
      if (att <= 0.0) continue;
      vec3 L = normalize(Lp);
      gl += uPoolCol[i] * ns_iceGlint(sp, o + ivec2(5 + i, 11), cells, N, V, L, 900.0) * max(dot(N, L), 0.0) * att * 8.0 * fade;
    }
  }
  return (em + gl) * sn;
}
`;
