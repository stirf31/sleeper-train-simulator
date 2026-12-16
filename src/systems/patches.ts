import * as THREE from 'three';
import { U } from '../core/uniforms';
import { NOISE_GLSL, POOLS_GLSL, SNOWCAP_GLSL, SPILL_GLSL } from '../shaders/chunks';
import { BEND_GLSL } from '../core/track';

/**
 * onBeforeCompile helpers that keep MeshStandardMaterial lighting/fog intact while adding:
 *  - warm window spill (emissive add, from the shared analytic SPILL_GLSL),
 *  - world-space snow caps on upward faces (SnowSystemThreeJS snowAccumAt idea).
 */
export interface PatchOptions {
  spill?: boolean;
  /** Receive world light pools (default: same as spill). */
  pools?: boolean;
  /** Bend with the track curve (default true). Train meshes are placed by the CPU and pass false. */
  bend?: boolean;
  snowCap?: number; // coverage 0..1, omit for none
  snowColor?: THREE.ColorRepresentation;
  /** Extra GLSL injected in the fragment after map_fragment (has nsWorldPos, nsWorldNormal). */
  fragmentAfterMap?: string;
  /** Extra GLSL injected after emissivemap_fragment (can add to totalEmissiveRadiance). */
  fragmentEmissive?: string;
  extraUniforms?: Record<string, THREE.IUniform>;
  defines?: Record<string, string>;
  /** Extra vertex declarations (attributes / varyings), injected after the vertex `#include <common>`. */
  vertexHead?: string;
  /** Extra vertex GLSL inside main(), after worldpos_vertex (has `transformed`, `objectNormal`, nsWorldPos). */
  vertexBody?: string;
  /** Extra fragment declarations (varyings / functions), injected after the patch's own fragment header. */
  fragmentHead?: string;
  /** Extra GLSL after roughnessmap_fragment (can modify `roughnessFactor`). */
  fragmentRoughness?: string;
  /** Extra GLSL after normal_fragment_maps (can perturb the view-space `normal`). */
  fragmentNormal?: string;
}

/** project_vertex with the track bend applied in world space (before the view transform). */
export const BEND_PROJECT = /* glsl */ `
  vec4 mvPosition = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    mvPosition = instanceMatrix * mvPosition;
  #endif
  vec4 nsBW = modelMatrix * mvPosition;
  nsBW.xyz = ns_bend(nsBW.xyz);
  mvPosition = viewMatrix * nsBW;
  gl_Position = projectionMatrix * mvPosition;
`;

/** Bend-only patch for materials without custom shading (lines). */
export function patchBendOnly<T extends THREE.Material>(mat: T): T {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBend = U.uBend;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + BEND_GLSL)
      .replace('#include <project_vertex>', BEND_PROJECT);
  };
  mat.customProgramCacheKey = () => 'ns-bend-only';
  return mat;
}

export function patchWorldMaterial<M extends THREE.MeshStandardMaterial>(mat: M, o: PatchOptions): M {
  const snow = new THREE.Color(o.snowColor ?? 0xe8eef8);
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uSpillColor: U.uSpillColor,
      uSpillStrength: U.uSpillStrength,
      uOurSpill: U.uOurSpill, uOurBlind: U.uOurBlind, uOtherSpill: U.uOtherSpill,
      uTime: U.uTime,
      uSnowCapColor: { value: snow },
      uPool: U.uPool,
      uPoolCol: U.uPoolCol,
      uBend: U.uBend,
      uBiome: U.uBiome,
      uWet: U.uWet,
      uSnowCover: U.uSnowCover,
      ...o.extraUniforms,
    });
    if (o.defines) shader.defines = { ...(shader.defines ?? {}), ...o.defines };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 nsWorldPos;\nvarying vec3 nsWorldNormal;\n' + (o.bend !== false ? BEND_GLSL : '') + (o.vertexHead ? '\n' + o.vertexHead : ''))
      .replace('#include <project_vertex>', o.bend !== false ? BEND_PROJECT : '#include <project_vertex>')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        {
          vec4 nsWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            nsWp = instanceMatrix * nsWp;
            nsWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
          #else
            nsWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
          #endif
          nsWorldPos = (modelMatrix * nsWp).xyz;
        }` + (o.vertexBody ? '\n' + o.vertexBody : ''),
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 nsWorldPos;
        varying vec3 nsWorldNormal;
        uniform float uTime;
        uniform vec3 uSnowCapColor;
        uniform float uBiome, uWet, uSnowCover;
        // hand-off between surface shaders (Tokyo A) and the wet/reflection patch (Tokyo B):
        // nsSnow = powder cover 0..1 (reflections masked out), nsThaw = melted slush / black ice 0..1 (mirror-like)
        float nsSnow = 0.0;
        float nsThaw = 0.0;
        ${NOISE_GLSL}
        ${SPILL_GLSL}
        ${POOLS_GLSL}
        ${SNOWCAP_GLSL}${o.fragmentHead ? '\n' + o.fragmentHead : ''}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        ${o.snowCap !== undefined ? `float nsCap = ns_snowCap(normalize(nsWorldNormal), nsWorldPos.xz, ${o.snowCap.toFixed(3)}) * uSnowCover;
        diffuseColor.rgb = mix(diffuseColor.rgb, uSnowCapColor, nsCap);
        nsSnow = max(nsSnow, nsCap);` : ''}
        // Tokyo 4500 in snow: city surfaces carry a thin film of meltwater (damp, slightly darker)
        diffuseColor.rgb *= 1.0 - 0.1 * uWet;
        ${o.fragmentAfterMap ?? ''}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        ${o.spill ? 'totalEmissiveRadiance += ns_spill(nsWorldPos, normalize(nsWorldNormal), 0.2) * diffuseColor.rgb * 1.6;' : ''}
        ${(o.pools ?? o.spill) ? 'totalEmissiveRadiance += ns_pools(nsWorldPos, normalize(nsWorldNormal), 0.7) * diffuseColor.rgb;' : ''}
        ${o.fragmentEmissive ?? ''}`,
      );
    // a film of water: every surface turns glossier in the rain (the wet-surface/SSR patch refines streets & puddles)
    shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.8, uWet);\n' + (o.fragmentRoughness ?? ''));
    if (o.fragmentNormal) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + o.fragmentNormal);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n  gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(800.0));');
  };
  // Distinct program cache key per option set.
  const base: unknown[] = [o.spill, o.pools, o.bend, o.snowCap, o.fragmentAfterMap, o.fragmentEmissive, o.defines];
  // the optional injection points join the key only when used, so existing materials keep their keys
  const ext = [o.vertexHead, o.vertexBody, o.fragmentHead, o.fragmentRoughness, o.fragmentNormal];
  const key = JSON.stringify(ext.some((e) => e !== undefined) ? [...base, ext] : base);
  mat.customProgramCacheKey = () => key;
  return mat;
}
