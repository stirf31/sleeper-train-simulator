import * as THREE from 'three';
import { U } from '../../core/uniforms';
import { patchWorldMaterial } from '../patches';

/**
 * One material (one program) for every tree species and LOD; the per-vertex aMat = (kind, snow capacity) decides the look.
 *  - Snow: world-up normal mask  smoothstep(0.18, 0.62, dot(N, up) + breakup) × capacity, broken up by world-space noise
 *    into clumps (heavier on needles); pillows (kind 4) are snow through and through. Applied AFTER vertex colours so
 *    snow is white, not tinted by the bark. Shaded snow takes a cool blue-violet sky fill.
 *  - Cards (aCard ≥ 0): atlas RGB × albedo, alpha cut-out with mip-level compensation so crowns don't thin out with
 *    distance.
 *  - Hoarfrost (kind 3): bright white / ice-blue, rim-lit sheen + sparse glitter under the moon.
 *  - Marcescent leaves (kind 2): dry golden-brown, a little warm translucency when backlit.
 *  - LOD crossfade: screen-door dither on the instance's lateral distance |x|: fades in over uFade.xy, out over uFade.zw.
 */
export function vegetationMaterial(atlas: THREE.Texture, fade: THREE.Vector4, a2c = false) {
  // a2c: alpha-to-coverage on MSAA targets (high tier) → smooth twig edges and a soft distant haze instead of dither
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide, alphaToCoverage: a2c });
  return patchWorldMaterial(mat, {
    spill: true,
    defines: a2c ? { NS_A2C: '' } : undefined,
    extraUniforms: { tAtlas: { value: atlas }, uFade: { value: fade }, uMoonDir: U.uMoonDir, uMoonColor: U.uMoonColor, uSkyScale: U.uSkyScale },
    vertexHead: /* glsl */ `attribute vec2 aMat; attribute vec2 aCard; varying vec2 vMat; varying vec2 vCard; varying float vInstX;`,
    vertexBody: /* glsl */ `
      vMat = aMat; vCard = aCard;
      #ifdef USE_INSTANCING
        vInstX = abs(instanceMatrix[3].x);
      #else
        vInstX = 0.0;
      #endif`,
    fragmentHead: /* glsl */ `
      uniform sampler2D tAtlas; uniform vec4 uFade; uniform vec3 uMoonDir, uMoonColor; uniform float uSkyScale;
      varying vec2 vMat; varying vec2 vCard; varying float vInstX;
      float nsVegSnow = 0.0; vec3 nsVegTex = vec3(1.0);`,
    fragmentAfterMap: /* glsl */ `
      {
        // alpha cards: keep coverage as mips average the fine twigs away (derivatives before any discard)
        vec2 tuv = vCard * 1024.0;
        float lod = max(0.0, 0.5 * log2(max(dot(dFdx(tuv), dFdx(tuv)), dot(dFdy(tuv), dFdy(tuv)))));
        vec4 tx = texture2D(tAtlas, max(vCard, vec2(0.0)));
        float ca = tx.a * (1.0 + 0.25 * lod);
        float caW = max(fwidth(ca), 0.02);
        // LOD crossfade (interleaved-gradient dither)
        float vis = smoothstep(uFade.x, uFade.y, vInstX) * (1.0 - smoothstep(uFade.z, uFade.w, vInstX));
        float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (vis < 0.999 && vis <= ign) discard;
        if (vCard.x >= 0.0) {
          // crisp cut-out up close; once mips average the twigs, stochastic coverage → a fine haze, not a blob
          #ifdef NS_A2C
            // coverage from alpha, sharpened to ~1 px; boosted a little as mips thin the twigs
            float cov = clamp((ca - 0.45) / caW + 0.5, 0.0, 1.0);
            if (cov < 0.02) discard;
            diffuseColor.a = cov;
          #else
            float thr = mix(0.5, 0.15 + 0.85 * fract(ign + 0.5), smoothstep(1.0, 3.0, lod));
            if (tx.a < thr) discard;
          #endif
          nsVegTex = tx.rgb;
        }
      }`,
    fragmentRoughness: /* glsl */ `
      {
        float kind = floor(vMat.x + 0.5), cap = vMat.y;
        vec3 Nw = normalize(nsWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 alb = diffuseColor.rgb * nsVegTex;
        float brk = ns_vnoise(nsWorldPos.xz * 4.5 + nsWorldPos.y * 3.1, 301u) * 0.6 + ns_vnoise(nsWorldPos.xz * 11.0 + nsWorldPos.y * 6.0, 302u) * 0.4;
        float s = smoothstep(0.18, 0.62, Nw.y + (brk - 0.5) * 0.55) * cap;
        if (kind == 1.0) {
          // needles: snow rides the bough's ridge in clumps; the needle fringe and the drooping tip stay dark
          float ridge = 1.0;
          if (vCard.x >= 0.0) {
            vec2 l = fract(vCard * 2.0);
            ridge = (1.0 - smoothstep(0.1, 0.36, abs(l.x - 0.5))) * (1.0 - smoothstep(0.7, 0.95, l.y));
          }
          s *= smoothstep(0.42, 0.7, ridge * 0.75 + brk * 0.45) * 1.15;
        }
        if (kind == 4.0) s = 0.88 + 0.12 * clamp(Nw.y, 0.0, 1.0);             // pillow: all snow
        if (kind == 3.0) { alb = nsVegTex * vec3(0.5, 0.54, 0.62); s *= 0.3; }  // rimed twigs: dark wood under a thin frost
        if (kind == 2.0) alb = nsVegTex * vec3(1.05, 0.95, 0.85);
        s = clamp(s, 0.0, 1.0);
        vec3 snowCol = vec3(0.92, 0.94, 0.985) * mix(0.8, 1.0, clamp(Nw.y, 0.0, 1.0));
        diffuseColor.rgb = mix(alb, snowCol, s);
        nsVegSnow = s;
        nsSnow = max(nsSnow, s);
        roughnessFactor = kind == 3.0 ? 0.55 : mix(0.88, 0.95, s);
      }`,
    fragmentEmissive: /* glsl */ `
      {
        float kind = floor(vMat.x + 0.5);
        vec3 Nw = normalize(nsWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 V = normalize(cameraPosition - nsWorldPos);
        float nl = dot(Nw, uMoonDir);
        // shaded snow on the trees: cool blue-violet skylight, like the hollows on the ground
        totalEmissiveRadiance += vec3(0.03, 0.028, 0.08) * nsVegSnow * (0.35 + 0.65 * (1.0 - smoothstep(-0.1, 0.5, nl))) * uSkyScale;
        if (kind == 3.0) {
          // hoarfrost: ice-blue rim sheen + glitter of individual crystals catching the moon
          // a thin frost edge, not an overall glow; the sparkle only up close
          float rim = pow(1.0 - abs(dot(Nw, V)), 3.0);
          float near = 1.0 - smoothstep(25.0, 60.0, length(cameraPosition - nsWorldPos));
          totalEmissiveRadiance += vec3(0.42, 0.55, 0.85) * (0.008 + 0.05 * rim) * uSkyScale + uMoonColor * rim * 0.03;
          ivec2 gc = ivec2(floor(nsWorldPos.xz * 22.0 + nsWorldPos.y * 9.0));
          float gl = step(0.93, ns_hash(gc, 311u)) * pow(max(dot(normalize(Nw + (vec3(ns_hash(gc, 312u), ns_hash(gc, 313u), ns_hash(gc, 314u)) - 0.5) * 1.4), normalize(uMoonDir + V)), 0.0), 300.0);
          totalEmissiveRadiance += uMoonColor * gl * 3.0 * near;
        }
        if (kind == 2.0) {
          // dry leaves glow faintly amber when the moon or a lamp is behind them
          totalEmissiveRadiance += diffuseColor.rgb * uMoonColor * max(0.0, dot(-V, uMoonDir)) * 0.25;
        }
      }`,
  });
}
