import * as THREE from 'three';
import { U } from '../../core/uniforms';
import { NOISE_GLSL } from '../../shaders/chunks';
import { NEON_GLSL } from '../../shaders/common.glsl';
import { SDF_MM } from './windowSimGpu';
import { GLASS_INSET, OPEN } from './shell';

/**
 * Compartment window glass (drawn on the late layer over a glass-free copy of the frame, premultiplied alpha):
 *  - outer-pane water: clear lenses that refract the real background (spherical-cap normals from the sim, exact
 *    refraction with RGB dispersion, total internal reflection → dark meniscus that mirrors the cabin), a tight warm
 *    candle glint on the rim facing the room, a faint cool rim from outside; no diffuse fill at all
 *  - tiny matte flakes lit warm from inside / cool from behind, melting into beads (in the sim)
 *  - condensation haze: blurs the background, strongest towards the frame, wiped by sliding drops (trail map) and
 *    re-fogging unevenly
 *  - frost on the cold bottom rail: ridged crystals feathering into mist, cut by darker wet runoff channels
 *  - the seated edge: signed distance to the rounded opening (gasket inner tangent) drives a soft contact shadow
 *    by the seal, the green of the glass's own thickness at the rim, and frost / haze that follow the corners
 *  - cabin reflection: viewport-sized planar mirror, 4-tap soft (glass micro-roughness), faint outer-pane ghost
 */
export interface GlassInputs {
  uLampW: { value: THREE.Vector3[] }; uLampI: { value: number[] };
  tRefl: THREE.Texture; uTexMat: { value: THREE.Matrix4 }; uReflOn: { value: number }; uReflGain: { value: number };
  uReflTexel: { value: THREE.Vector2 }; uEnclosure: { value: number }; uWindowSky: { value: THREE.Color };
  tDrops: THREE.Texture; tTrail: THREE.Texture; uBg: { value: THREE.Texture | null }; uBgOn: { value: number };
  size: THREE.Vector2;
}

export function windowGlassMaterial(I: GlassInputs) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uLampW: I.uLampW, uLampI: I.uLampI, uSkyHorizon: U.uSkyHorizon, uTime: U.uTime,
      uSize: { value: I.size },
      uOpen: { value: new THREE.Vector3(OPEN.hw - GLASS_INSET, OPEN.hh - GLASS_INSET, OPEN.r - GLASS_INSET) }, uWarm: { value: new THREE.Color(1.0, 0.62, 0.34) },
      tRefl: { value: I.tRefl }, uTexMat: I.uTexMat, uReflOn: I.uReflOn, uReflGain: I.uReflGain, uReflTexel: I.uReflTexel,
      uEnclosure: I.uEnclosure, uWindowSky: I.uWindowSky,
      tDrops: { value: I.tDrops }, tTrail: { value: I.tTrail }, tBg: I.uBg, uBgOn: I.uBgOn,
      uBiome: U.uBiome, uDry: U.uDesert, uFlash: U.uWindowFlash, uNeonPos: U.uNeonPos, uNeonCol: U.uNeonCol,
    },
    vertexShader: /* glsl */ `
      uniform mat4 uTexMat;
      varying vec2 vUv; varying vec3 vWorld, vN, vT, vB; varying vec4 vReflUv, vClip;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);                 // into the cabin
        vT = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));    // pane u (uv.x)
        vB = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));    // pane v (uv.y)
        vReflUv = uTexMat * wp;
        gl_Position = projectionMatrix * viewMatrix * wp;
        vClip = gl_Position;
      }`,
    fragmentShader: /* glsl */ `
      uniform mat4 projectionMatrix;   // set by three for every program; declared here for the fragment stage
      uniform vec3 uLampW[4]; uniform float uLampI[4];
      uniform vec3 uSkyHorizon, uWarm, uWindowSky, uFlash;
      uniform vec2 uSize, uReflTexel;
      uniform vec3 uOpen;   // visible glass: half sizes + corner radius (m), centred on the pane
      uniform float uTime, uReflOn, uReflGain, uEnclosure, uBiome, uBgOn, uDry;
      uniform sampler2D tRefl, tDrops, tTrail, tBg;
      varying vec2 vUv; varying vec3 vWorld, vN, vT, vB; varying vec4 vReflUv, vClip;
      ${NOISE_GLSL}
      ${NEON_GLSL}
      vec3 glassNeon(vec3 p, out vec3 dir) {
        vec3 acc = vec3(0.0); dir = vec3(0.0);
        for (int i = 0; i < 8; i++) {
          vec3 d = uNeonPos[i].xyz - p; float r = uNeonPos[i].w;
          float att = max(0.0, 1.0 - dot(d, d) / (r * r));
          vec3 c = uNeonCol[i] * att * att;
          acc += c; dir += normalize(d) * dot(c, vec3(0.3, 0.55, 0.15));
        }
        float l = length(dir); dir = l > 1e-5 ? dir / l : vec3(1.0, 0.0, 0.0);
        return acc;
      }
      vec2 toScreen(vec3 p) { vec4 c = projectionMatrix * viewMatrix * vec4(p, 1.0); return c.xy / c.w * 0.5 + 0.5; }
      // glass-free HDR background (current frame), mip = blur
      vec3 bgAt(vec2 uv, float lod, vec3 fallback) {
        return uBgOn > 0.5 ? textureLod(tBg, clamp(uv, 0.001, 0.999), lod).rgb : fallback;
      }
      // soft planar reflection: 4 rotated taps ≈ glass micro-roughness (hides texel stair-steps), + outer-pane ghost
      vec3 reflAt(vec2 off) {
        vec2 r = vReflUv.xy / vReflUv.w + off, t = uReflTexel * 0.85;
        vec3 c = texture2D(tRefl, r + vec2(t.x, 0.35 * t.y)).rgb + texture2D(tRefl, r - vec2(t.x, 0.35 * t.y)).rgb
               + texture2D(tRefl, r + vec2(-0.35 * t.x, t.y)).rgb + texture2D(tRefl, r + vec2(0.35 * t.x, -t.y)).rgb;
        return c * 0.25;
      }
      float schlick(float c, float f0) { float m = 1.0 - clamp(c, 0.0, 1.0); float m2 = m * m; return f0 + (1.0 - f0) * m2 * m2 * m; }
      // premultiplied "over"
      void over(inout vec4 acc, vec3 col, float a) { acc.rgb = col * a + acc.rgb * (1.0 - a); acc.a = a + acc.a * (1.0 - a); }

      // signed distance (m) to a rounded rectangle: < 0 inside
      float sdRound(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }

      void main() {
        vec3 V = normalize(vWorld - cameraPosition);
        vec3 N = normalize(vN), T = normalize(vT), B = normalize(vB);
        float cosT = clamp(dot(-V, N), 0.0, 1.0);
        vec2 suv = vClip.xy / vClip.w * 0.5 + 0.5;
        vec2 m = vUv * uSize;                       // metres on the pane
        float out_ = 1.0 - uEnclosure;
        float lamp = uLampI[0];

        // ---- light around the pane
        vec3 nDir = vec3(1.0, 0.0, 0.0), neon = vec3(0.0);
        if (uBiome > 0.001) {
          neon = glassNeon(vWorld - N * 0.6, nDir);
          neon = neon / (1.0 + 0.2 * max(neon.r, max(neon.g, neon.b))) * uBiome * out_;
        }
        vec3 fallbackBg = uWindowSky * 0.18 + neon * 0.25;
        vec3 interior = uWarm * (0.035 + 0.3 * lamp) * (0.6 + 0.4 * uReflGain);   // cabin light reaching the glass

        // ---- cabin reflection
        vec3 refl;
        if (uReflOn > 0.5) refl = (reflAt(vec2(0.0)) + reflAt(vec2(0.004, -0.002)) * 0.3) * uReflGain;
        else {
          vec3 Rv = reflect(V, N); refl = uWarm * 0.11;
          for (int i = 0; i < 4; i++) {
            float c = max(dot(Rv, normalize(uLampW[i] - vWorld)), 0.0);
            refl += uWarm * (pow(c, 3000.0) * 10.0 + pow(c, 250.0) * 0.16) * uLampI[i];
          }
        }

        // ---- sim
        vec4 dr = texture2D(tDrops, vUv);
        vec2 tr = texture2D(tTrail, vUv).rg;
        float clearM = clamp(tr.r, 0.0, 1.0), wetM = clamp(tr.g, 0.0, 1.0);
        // water outline from the signed distance (mm): analytic AA over one screen pixel at any magnification
        float sdw = (dr.a * 2.0 - 1.0) * ${SDF_MM.toFixed(1)};
        float sdPx = max(fwidth(sdw), 1e-4);
        float w = clamp(sdw / sdPx + 0.5, 0.0, 1.0);
        float snow = clamp(dr.r, 0.0, 1.0);
        vec2 slope = dr.gb;
        float tanA = length(slope);
        if (tanA > 2.2) slope *= 2.2 / tanA;
        // minification of the lens image: how fast the refracted direction turns per screen pixel (derivatives are
        // taken here, in uniform control flow) → background mip level
        vec2 dsl = max(abs(dFdx(slope)), abs(dFdy(slope)));
        // within ~1 px of the rim (and for beads that are no bigger than that) the lens is unresolved: keep the
        // glints but neither darken nor scramble the background (otherwise tiny beads read as dark pepper)
        float resolved = clamp(sdw / sdPx * 0.7, 0.0, 1.0);
        float lensLod = log2(max((max(dsl.x, dsl.y) * 0.33 * projectionMatrix[1][1] * 0.5 + 0.5 / float(textureSize(tBg, 0).y))
                                 * float(textureSize(tBg, 0).y), 1.0));

        // edge distance (m) to the seal — follows the rounded corners, 0 at the gasket's inner tangent
        vec2 mc = m - uSize * 0.5;
        float edgeDist = -sdRound(mc, uOpen.xy, uOpen.z);
        float ex = uOpen.x - abs(mc.x), ey = uOpen.y - mc.y;    // to the side / top seal (straight parts)
        float yE = mc.y + uOpen.y;                               // height above the bottom seal
        float eAll = max(edgeDist, 0.0);
        float n1 = ns_fbm(m * 5.0, 7u, 4), n2 = ns_fbm(m * 34.0 + n1 * 2.0, 21u, 3);

        vec4 acc = vec4(0.0);   // premultiplied layers over the background (alpha = how much of it they hide)

        // ---- condensation haze (outer mist): blurs + slightly lifts, strongest at the frame, wiped by tracks
        float edgeW = 1.0 - smoothstep(0.0, 0.3, eAll + (n1 - 0.5) * 0.12);
        float haze = (0.012 + 0.24 * edgeW * edgeW) * (0.45 + 0.9 * n1) * (0.8 + 0.4 * n2);
        haze *= (1.0 - 0.94 * clearM) * (1.0 - w * (0.35 + 0.65 * resolved)) * mix(1.0, 0.7, uEnclosure);
        haze = clamp(haze, 0.0, 0.6) * (1.0 - 0.92 * uDry);   // desert: dry, warm glass — barely a film
        vec3 bgSoft = bgAt(suv, 3.5, fallbackBg);
        over(acc, bgSoft * 0.92 + interior * 0.12 + uWindowSky * 0.06 + neon * 0.1, haze);

        // ---- water: refraction through the cap (inverted, minified image), TIR rim, glints
        if (w > 0.002) {
          vec3 g3 = slope.x * T + slope.y * B;
          vec3 nIn = normalize(N + g3);                  // water–air surface normal, facing the cabin
          vec3 dR = refract(V, nIn, 1.331), dG = refract(V, nIn, 1.335), dB = refract(V, nIn, 1.341);
          float tir = 1.0 - step(1e-4, dot(dB, dB));     // beyond the critical angle: no transmission
          vec2 uvR = toScreen(vWorld + (tir > 0.5 ? V : dR) * 40.0);
          vec2 uvG = toScreen(vWorld + (tir > 0.5 ? V : dG) * 40.0);
          vec2 uvB = toScreen(vWorld + (tir > 0.5 ? V : dB) * 40.0);
          float lod = lensLod + 0.4;
          vec3 through = vec3(bgAt(uvR, lod, fallbackBg).r, bgAt(uvG, lod, fallbackBg).g, bgAt(uvB, lod, fallbackBg).b);
          float cosI = abs(dot(tir > 0.5 ? V : dG, nIn));
          float Fw = tir > 0.5 ? 1.0 : schlick(cosI, 0.02);
          float rim = smoothstep(0.55, 1.0, tanA / 1.15);
          // internal reflection of the cabin in the curved back face: the rim mirrors the room, darkly
          vec3 inner = reflAt(slope * 0.035) * uReflGain;
          inner = mix(vec3(dot(inner, vec3(0.3, 0.55, 0.15))), inner, 0.45) * 0.5;   // dim, mostly neutral mirror
          vec3 col = through * (1.0 - Fw) * vec3(0.96, 0.985, 1.0) * (1.0 - 0.4 * rim) + inner * Fw * 0.4;
          col = mix(bgAt(suv, 0.0, fallbackBg) * 0.97, col, resolved);
          // tight warm candle glint on the rim facing the room. Specular AA: the lobe widens to the normal spread
          // inside one pixel and dims to conserve energy, so beads only a few px wide still catch their spark.
          vec3 Rd = reflect(V, nIn);
          vec3 Ld = normalize(uLampW[0] - vWorld);
          float cg = max(dot(Rd, Ld), 0.0);
          float ang2 = max(2.0 * (1.0 - cg), 0.0);
          float sigL = 0.035, sigP = 2.0 * max(dsl.x, dsl.y);
          float sig2 = sigL * sigL + sigP * sigP;
          float glint = exp(-ang2 / (2.0 * sig2)) * (sigL * sigL / sig2);
          col += uWarm * (glint * 26.0 + pow(cg, 90.0) * 0.5) * lamp * (0.45 + 0.55 * rim);
          vec2 sd = vec2(dot(Ld, T), dot(Ld, B)); sd = length(sd) > 1e-4 ? normalize(sd) : vec2(0.0, 1.0);
          vec2 sn = tanA > 1e-4 ? -slope / tanA : vec2(0.0);
          float cool = pow(max(dot(sn, -sd), 0.0), 4.0) * rim;
          col += (uWindowSky * 0.5 + neon * 0.6 + uFlash * 0.2 + 0.004) * cool * out_;
          over(acc, col, w);
        }

        // ---- flakes: tiny, matte, translucent; warm cabin light in front, cool night / neon behind
        if (snow > 0.002) {
          float g = ns_h12(floor(m * 2200.0));
          vec3 fc = interior * 1.1 + uWindowSky * 0.5 + neon * 0.4 + uFlash * 0.25 + 0.006;
          fc *= 0.85 + 0.3 * g;
          over(acc, fc, snow * 0.62);
        }

        // ---- glass surface: Fresnel reflection of the cabin; wet film reads glossier and a touch darker
        float F = 0.08 + 0.92 * pow(1.0 - cosT, 5.0) + uEnclosure * 0.05;
        F *= 1.0 + 0.35 * wetM;
        acc.rgb *= 1.0 - F; acc.rgb += refl * F; acc.a = acc.a * (1.0 - F) + F;
        acc.rgb *= 1.0 - 0.12 * wetM * (1.0 - acc.a);

        // ---- frost on the cold bottom rail (inner surface): ridged crystals feathering into mist, runoff channels
        float fn = ns_fbm(vec2(m.x * 6.0, 1.7), 13u, 4);
        float h0 = 0.022 + 0.05 * fn * fn + 0.012 * ns_fbm(vec2(m.x * 31.0, 4.0), 14u, 2);
        vec2 wp = m + vec2(ns_fbm(m * 9.0, 15u, 2), ns_fbm(m * 9.0 + 3.3, 16u, 2)) * 0.03;
        float cr = 1.0 - abs(ns_fbm(wp * 70.0, 17u, 4) * 2.0 - 1.0);
        cr = cr * cr * (0.85 + 0.15 * ns_fbm(wp * 190.0, 18u, 2));
        // frost grows inward from the seal: thick on the cold bottom rail, a thin rim up the sides and top, and it
        // banks up in the rounded corners — measured along the corner-following edge distance, so no straight cut-offs
        float bottomW = 1.0 - smoothstep(0.03, 0.22, yE);
        float cornerW = (1.0 - smoothstep(0.0, 0.09, ex)) * (1.0 - smoothstep(0.0, 0.09, min(ey, yE)));
        float hE = mix(0.013 + 0.022 * n1, h0, bottomW) + 0.022 * cornerW * (0.6 + 0.8 * fn);
        float eb = edgeDist + (cr - 0.45) * 0.012;
        float dense = 1.0 - smoothstep(hE * 0.35, hE, eb);
        float mist = (1.0 - smoothstep(hE * 0.8, hE + (0.03 + 0.04 * bottomW) + 0.06 * n1 * bottomW, edgeDist)) * (0.05 + 0.14 * n1) * (0.4 + 0.6 * bottomW + 0.5 * cornerW);
        float frost = max(dense * (0.35 + 0.65 * cr) * (0.55 + 0.45 * max(bottomW, cornerW)), mist);
        // feathered into the seal: the crystals thin out over the last few mm instead of ending on a ruled line
        frost *= smoothstep(-0.003, 0.004 + 0.004 * n2, edgeDist);
        float run = clamp(clearM * 1.5 + wetM * 0.5, 0.0, 1.0) * (1.0 - smoothstep(0.0, 0.2, yE));
        frost *= 1.0 - 0.85 * run;
        frost = clamp(frost, 0.0, 0.9) * (1.0 - uDry);
        // ice facets catching the nearest neon / the candle: point glints at random spots inside ~4 mm cells
        vec2 nd2 = normalize(vec2(nDir.z, nDir.y) + 1e-4);
        vec2 fp = wp * 260.0;
        ivec2 fcI = ivec2(floor(fp));
        vec2 fo = vec2(ns_hash(fcI, 93u), ns_hash(fcI, 94u)) * 0.6 + 0.2;
        float fa = ns_hash(fcI, 91u) * 6.2831853;
        float dot_ = 1.0 - smoothstep(0.04, 0.16, length(fract(fp) - fo));
        float facet = step(0.8, ns_hash(fcI, 92u)) * dot_ * pow(max(dot(vec2(cos(fa), sin(fa)), nd2), 0.0), 6.0) * cr * frost;
        vec3 frostCol = bgAt(suv, 4.5, fallbackBg) * 0.7 + interior * 0.55 + uWindowSky * 0.35 + uSkyHorizon * 0.05 * out_ + 0.004
                      + neon * (0.12 + 1.4 * facet) + uWarm * facet * lamp * 0.25;
        over(acc, frostCol, frost * 0.78);
        // runoff: the melted channels through the frost read as darker wet glass
        acc.rgb *= 1.0 - 0.3 * run * (1.0 - frost);

        // ---- the seated edge
        // contact shadow: the frame and seal block the cabin light (and part of the sky) in the outer 1.5–3 cm, so
        // the glass, its film and the frost darken softly into the gasket. A darkening layer over everything here.
        float aoW = 0.015 + 0.015 * n1;
        float ao = (1.0 - smoothstep(0.0, aoW, edgeDist)) ;
        ao = ao * ao * (3.0 - 2.0 * ao);
        over(acc, interior * 0.04, ao * 0.42);
        // the glass's own thickness: at the rim the light runs along the pane and picks up the iron-green of the
        // edge — a 2–5 mm band, wider at grazing angles, carrying a little of whatever is behind and the cabin light
        float rimW = 0.0018 + 0.0035 * (1.0 - cosT);
        float rimG = (1.0 - smoothstep(0.0, rimW, edgeDist)) * smoothstep(-0.0015, 0.0, edgeDist);
        vec3 green = vec3(0.16, 0.34, 0.26) * (dot(bgSoft, vec3(0.3, 0.55, 0.15)) * 1.6 + 0.03) + vec3(0.1, 0.22, 0.14) * (interior + refl * 0.4);
        over(acc, green, rimG * 0.55);

        gl_FragColor = vec4(acc.rgb, clamp(acc.a, 0.0, 1.0));
      }`,
  });
}
