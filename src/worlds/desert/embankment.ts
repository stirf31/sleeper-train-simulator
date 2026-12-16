import * as THREE from 'three';
import { patchWorldMaterial } from '../../systems/patches';
import { DU, SNAP } from './sand';
import { CORRIDOR_Y } from './dunes';

/**
 * The raised stone embankment that carries the line across the sand sea (1 draw call): a ballast bed under the
 * sleepers, sandy cess shoulders, and pitched sandstone slopes down to the interdune pan. Built as one long
 * train-local strip on the same 48 m snap as the sand, so its 3 m rows sit on an anchored lattice and bend with
 * the track. Wind-blown sand banks up against the windward (−x) foot and dusts the ballast.
 */
const PROFILE: [number, number][] = [
  [-5.6, CORRIDOR_Y - 0.25], [-4.9, CORRIDOR_Y + 0.02], [-4.55, CORRIDOR_Y + 0.12], [-2.95, -0.5], [-2.8, -0.46],
  [-2.0, -0.42], [-1.55, -0.27], [-1.3, -0.245], [0, -0.235],
];

export function buildEmbankment(ahead: number, behind: number): THREE.Mesh {
  const prof = [...PROFILE, ...PROFILE.slice(0, -1).reverse().map(([x, y]) => [-x, y] as [number, number])];
  const step = 3;
  const zs: number[] = [];
  for (let z = behind + SNAP; z >= -ahead - SNAP; z -= step) zs.push(z);
  const nx = prof.length, nz = zs.length;
  const pos = new Float32Array(nx * nz * 3), nrm = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const o = (j * nx + i) * 3;
    pos[o] = prof[i][0]; pos[o + 1] = prof[i][1]; pos[o + 2] = zs[j];
    const a = prof[Math.max(0, i - 1)], b = prof[Math.min(nx - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    nrm[o] = -dy / l; nrm[o + 1] = dx / l;
  }
  const idx: number[] = [];
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const mat = patchWorldMaterial(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), {
    spill: true,
    extraUniforms: { uDTrain: DU.uDTrain },
    fragmentHead: /* glsl */ `uniform float uDTrain;\nfloat nsBlockEdge = 0.0;\nfloat nsBal = 0.0;`,
    fragmentAfterMap: /* glsl */ `{
      float u = uDTrain - nsWorldPos.z;
      float x = nsWorldPos.x, ax = abs(x);
      vec2 p = vec2(x, u);
      // ballast: dark weathered basalt chips, dusted with sand between the rails and on the shoulders
      nsBal = 1.0 - smoothstep(1.9, 2.15, ax);
      vec3 chip = vec3(0.15, 0.13, 0.115) * (0.6 + 0.8 * ns_hash(ivec2(floor(p * vec2(11.0, 9.0))), 601u));
      float dust = smoothstep(0.3, 0.75, ns_vnoise(p * vec2(2.2, 0.7), 602u)) * 0.7 + 0.25 * (1.0 - smoothstep(0.5, 1.4, ax));
      vec3 sandC = vec3(0.52, 0.36, 0.22);
      vec3 bal = mix(chip, sandC * 0.85, dust * 0.75);
      // cess: compacted sand with grit
      vec3 cess = sandC * (0.82 + 0.2 * ns_vnoise(p * 1.7, 603u));
      // pitched sandstone slope: courses of dressed blocks (0.55 m), staggered, with sand in the joints
      float slope = smoothstep(2.85, 3.05, ax);
      float course = (nsWorldPos.y - ${(CORRIDOR_Y).toFixed(2)}) / 0.42;
      float row = floor(course);
      float bl = (u + row * 0.37) / 0.78;
      vec2 f = vec2(fract(bl), fract(course));
      float edge = 1.0 - smoothstep(0.0, 0.07, min(min(f.x, 1.0 - f.x) * 1.4, min(f.y, 1.0 - f.y)));
      ivec2 bc = ivec2(int(floor(bl)), int(row));
      vec3 stone = mix(vec3(0.58, 0.42, 0.28), vec3(0.47, 0.33, 0.22), ns_hash(bc, 604u)) * (0.85 + 0.3 * ns_vnoise(p * 3.0, 605u));
      stone = mix(stone, sandC * 0.9, edge * 0.8);
      nsBlockEdge = edge * slope;
      // sand drifted against the windward (−x) foot and swept up the slope in tongues
      float drift = slope * smoothstep(0.35, 0.9, ns_vnoise(vec2(u * 0.05, 0.5), 606u) * 0.7 + 0.3 * step(x, 0.0))
                  * (1.0 - smoothstep(-1.25, -0.6, nsWorldPos.y));
      vec3 c = mix(mix(cess, stone, slope), bal, nsBal);
      c = mix(c, sandC, clamp(drift, 0.0, 1.0));
      diffuseColor.rgb = c;
    }`,
    fragmentRoughness: 'roughnessFactor = mix(0.85, 0.97, nsBal);',
    fragmentNormal: /* glsl */ `{
      vec3 Nv = normal;
      normal = normalize(Nv - (viewMatrix * vec4(0.0, 0.25 * nsBlockEdge, 0.0, 0.0)).xyz);
    }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.name = 'desert-embankment';
  return mesh;
}
