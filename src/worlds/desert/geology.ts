import { hash, vnoise } from '../../core/terrain';

/**
 * Desert geology (Dec 2026): inselbergs — isolated rock hills rising abruptly from the plain — GPU (GLSL) and CPU
 * (TS) in lockstep (same PCG hash / value noise). Desert-local metres (x lateral, u along the line).
 *  - one candidate per 1400 m cell per side, ~55 % present, clear of the line by more than its own footprint
 *    (offset 150 m + 1.9 × radius × elongation, up to +1300 m), so big ones stand further out
 *  - two kinds: granite domes (bornhardts: rounded, a steep cliffed base) and sandstone buttes (flat top,
 *    terraced cliffs), elongated along the wind like the dunes, lumpy outline
 *  - 70–230 m, full height where the sand is thin (flats stretches), 70 % in the deep erg
 *  - a gravel apron (pediment) around each foot: `apron` 0..1 for the gravel-plain shading
 * Needs NS_DW (the wind, from DUNES_GLSL) defined before it. The ground takes max(dunes, rock) so sand banks against the feet; the shader reads `nsRockW` / `nsApronW`.
 */
export const BERG_CELL = 1400;

export const GEOLOGY_GLSL = /* glsl */ `
float nsRockW = 0.0, nsApronW = 0.0, nsButte = 0.0;
// height (m above the plain) of the inselbergs at (x, u); writes apron (0..1) and butte (1 = sandstone butte)
float ns_bergs(float x, float u, float amp, out float apron, out float butte) {
  float h = 0.0; apron = 0.0; butte = 0.0;
  int c0 = int(floor(u / ${BERG_CELL.toFixed(1)}));
  vec2 W = NS_DW, C = vec2(-W.y, W.x);
  float grow = mix(0.7, 1.0, smoothstep(1.0, 0.6, amp));
  for (int dc = -1; dc <= 1; dc++) for (int s = 0; s < 2; s++) {
    ivec2 key = ivec2(c0 + dc, s);
    uint sd = uint(s) * 7u + 901u;
    if (ns_hash(key, sd) > 0.55) continue;
    float side = s == 0 ? -1.0 : 1.0;
    float cu = (float(c0 + dc) + 0.2 + 0.6 * ns_hash(key, sd + 1u)) * ${BERG_CELL.toFixed(1)};
    float R = 120.0 + 300.0 * ns_hash(key, sd + 3u);
    float H = (70.0 + 160.0 * ns_hash(key, sd + 4u)) * grow;
    float el = 1.0 + 0.8 * ns_hash(key, sd + 5u);
    float cx = side * (150.0 + 1.9 * R * el + 1300.0 * pow(ns_hash(key, sd + 2u), 1.5));
    float kind = ns_hash(key, sd + 6u);
    vec2 d = vec2(x - cx, u - cu);
    vec2 q = vec2(dot(d, C), dot(d, W) / el) / R;
    float rr = length(q) * (0.85 + 0.3 * ns_vnoise(d * 0.006 + float(s) * 17.0, sd + 7u));
    if (rr > 1.7) continue;
    float a = 1.0 - smoothstep(0.95, 1.6, rr);
    float b = 0.0, hb = 0.0;
    if (rr < 1.0) {
      if (kind < 0.55) {                                             // granite dome: rounded, a steep cliffed base
        hb = H * pow(1.0 - pow(rr, 2.2), 0.8);
        hb += H * 0.07 * (ns_vnoise(d * 0.03, sd + 8u) - 0.5) * (1.0 - rr);
      } else {                                                       // sandstone butte: flat top, terraced cliffs
        float t = smoothstep(1.0, 0.8, rr) * (0.92 + 0.08 * ns_vnoise(d * 0.02, sd + 9u));
        float tq = t * H / 9.0;
        hb = 9.0 * (floor(tq) + smoothstep(0.0, 0.4, fract(tq)));
        b = 1.0;
      }
    }
    hb += H * 0.035 * a;                                             // the pediment skirt
    if (hb > h) { h = hb; butte = b; }
    apron = max(apron, a);
  }
  return h;
}
`;

/** CPU mirror of ns_bergs (float64 vs float32: agrees to millimetres). */
export function bergHeight(x: number, u: number, amp: number, wx: number, wy: number, res?: { apron: number; butte: number }): number {
  let h = 0, apron = 0, butte = 0;
  const c0 = Math.floor(u / BERG_CELL);
  const cxw = -wy, cyw = wx;
  const sm = (e0: number, e1: number, v: number) => { const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const grow = 0.7 + 0.3 * sm(1, 0.6, amp);
  for (let dc = -1; dc <= 1; dc++) for (let s = 0; s < 2; s++) {
    const kx = c0 + dc, sd = s * 7 + 901;
    if (hash(kx, s, sd) > 0.55) continue;
    const side = s === 0 ? -1 : 1;
    const cu = (kx + 0.2 + 0.6 * hash(kx, s, sd + 1)) * BERG_CELL;
    const R = 120 + 300 * hash(kx, s, sd + 3);
    const H = (70 + 160 * hash(kx, s, sd + 4)) * grow;
    const el = 1 + 0.8 * hash(kx, s, sd + 5);
    const cx = side * (150 + 1.9 * R * el + 1300 * Math.pow(hash(kx, s, sd + 2), 1.5));
    const kind = hash(kx, s, sd + 6);
    const dx = x - cx, du = u - cu;
    const qx = (dx * cxw + du * cyw) / R, qy = (dx * wx + du * wy) / el / R;
    const rr = Math.hypot(qx, qy) * (0.85 + 0.3 * vnoise(dx * 0.006 + s * 17, du * 0.006 + s * 17, sd + 7));
    if (rr > 1.7) continue;
    const a = 1 - sm(0.95, 1.6, rr);
    let b = 0, hb = 0;
    if (rr < 1) {
      if (kind < 0.55) {
        hb = H * Math.pow(1 - Math.pow(rr, 2.2), 0.8);
        hb += H * 0.07 * (vnoise(dx * 0.03, du * 0.03, sd + 8) - 0.5) * (1 - rr);
      } else {
        const t = sm(1, 0.8, rr) * (0.92 + 0.08 * vnoise(dx * 0.02, du * 0.02, sd + 9));
        const tq = t * H / 9;
        hb = 9 * (Math.floor(tq) + sm(0, 0.4, tq - Math.floor(tq)));
        b = 1;
      }
    }
    hb += H * 0.035 * a;
    if (hb > h) { h = hb; butte = b; }
    apron = Math.max(apron, a);
  }
  if (res) { res.apron = apron; res.butte = butte; }
  return h;
}

/** Test hook: inselberg candidates present in cells c0..c1 (centre, radius, height before zone scaling, kind). */
export function bergList(c0: number, c1: number, wx: number, wy: number) {
  const out: { cx: number; cu: number; R: number; H: number; butte: boolean }[] = [];
  for (let kx = c0; kx <= c1; kx++) for (let s = 0; s < 2; s++) {
    const sd = s * 7 + 901;
    if (hash(kx, s, sd) > 0.55) continue;
    const R = 120 + 300 * hash(kx, s, sd + 3), el = 1 + 0.8 * hash(kx, s, sd + 5);
    out.push({ cx: Math.round((s === 0 ? -1 : 1) * (150 + 1.9 * R * el + 1300 * Math.pow(hash(kx, s, sd + 2), 1.5))),
      cu: Math.round((kx + 0.2 + 0.6 * hash(kx, s, sd + 1)) * BERG_CELL), R: Math.round(R), H: Math.round(70 + 160 * hash(kx, s, sd + 4)),
      butte: hash(kx, s, sd + 6) >= 0.55 });
  }
  void wx; void wy;
  return out;
}
