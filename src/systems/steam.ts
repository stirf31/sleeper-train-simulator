import * as THREE from 'three';
import { U } from '../core/uniforms';
import { NOISE_GLSL } from '../shaders/chunks';
import { BEND_GLSL } from '../core/track';
import { AERIAL_GLSL, AERIAL_UNIFORMS } from '../shaders/aerial';
import { NEON_GLSL } from '../shaders/common.glsl';
import { TRAIN, TRAIN_HALF_EXTENT } from '../core/constants';
import { TokyoRegistry } from '../worlds/tokyo4500/registry';
import type { BuildingSocket } from '../types/tokyoLighting';
import type { QualityTier, WorldState } from '../types/world';

/**
 * Tokyo 4500 steam wisps: urban thermal vents (street manholes at y = −14 and rooftop exhausts) breathing faint
 * plumes that rise buoyantly, spread by entrainment, drift with the same wind as the snow and swirl in the same
 * curl-noise field. One InstancedMesh-style draw (camera-facing quads), lit by the nearest neon (ns_neonNear) and
 * dimmed by the aerial fog.
 *
 * Emitters live in fixed uniform slots so a plume never jumps: manholes in the street under the viaduct (|x| 5–15 m,
 * inside the first building band at 18+ m) are hashed per 80 m city block (slot = block mod STREET_SLOTS, a 1280 m
 * window), cross-street manholes (the 14 m street at each block start) per block over a 640 m window, and rooftop
 * vents take the roof socket of each block
 * from the TokyoRegistry (read-only; slot = block mod ROOF_SLOTS). A slot is recycled only once its strength has faded
 * to zero at the window's trailing edge.
 */

const STREET_SLOTS = 16;
const CROSS_SLOTS = 8;
const ROOF_SLOTS = 8;
const SLOTS = STREET_SLOTS + CROSS_SLOTS + ROOF_SLOTS;
const BLOCK = 80;
const STREET_Y = -14;
const BEHIND = 300; // metres of window behind the train (the rest is ahead)

const PER_SLOT: Record<QualityTier, number> = { high: 32, medium: 22, low: 14 };

const h01 = (a: number, b: number) => {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const VERT = /* glsl */ `
uniform float uTime, uOpacity;
uniform vec4 uVent[${SLOTS}];   // train-local straight space x, y, z (= d − u), strength (rooftop: + 2)
uniform vec3 uWind;
uniform vec3 uCityGlow;
uniform vec2 uTunnelZ;
attribute float aSlot;
attribute vec3 aSeed;
varying vec2 vQuad;
varying float vAlpha;
varying vec3 vCol;
varying float vSeed;
${AERIAL_GLSL}
${BEND_GLSL}
${NOISE_GLSL}
${NEON_GLSL}
void main() {
  vec4 vent = uVent[int(aSlot)];
  float roof = step(1.5, vent.w);
  float strength = vent.w - 2.0 * roof;
  float life = mix(7.0, 12.0, aSeed.x) * (1.0 + 0.35 * roof);
  float age = fract(uTime / life + aSeed.y * 17.0 + aSlot * 0.37);
  float tl = age * life;
  // buoyant rise that slows as the plume entrains cold air; the cross-section widens with height
  float rise = (1.1 + 1.0 * aSeed.z) * (1.0 - exp(-tl * 0.3)) / 0.3;
  vec3 o = vec3((aSeed.y - 0.5) * (0.6 + 0.75 * tl), rise, (aSeed.x - 0.5) * (0.6 + 0.75 * tl));
  // the vent is fixed in the city, so the plume rides the world wind (the same field the snow drifts in)
  o.xz += uWind.xz * tl * 0.6 * smoothstep(0.0, 2.5, tl);
  // swirl: curl of value noise anchored to the plume (vent-relative, so it never slides with the train)
  vec2 cq = vec2(o.x * 0.22 + aSlot * 3.1, o.y * 0.3 - uTime * 0.35);
  float e = 0.25;
  float n0 = ns_vnoise(cq, 111u), nx = ns_vnoise(cq + vec2(e, 0.0), 111u), ny = ns_vnoise(cq + vec2(0.0, e), 111u);
  vec2 curl = vec2(ny - n0, -(nx - n0)) / e;
  float n1 = ns_vnoise(vec2(o.z * 0.22 + aSlot * 1.7, o.y * 0.3 + uTime * 0.25), 113u);
  o += vec3(curl.x, curl.y * 0.4, n1 - 0.5) * (0.6 + 0.25 * tl);
  vec3 pos = vent.xyz + o;
  vec4 bnd = ns_bendAt(pos.z);
  vec3 vis = pos;
  vis.xy += bnd.xy;

  float inside = step(abs(pos.x), ${(TRAIN.halfWidth + 0.3).toFixed(2)}) * step(pos.y, ${(TRAIN.roofTop + 0.3).toFixed(2)})
               * step(-0.6, pos.y) * step(abs(pos.z), ${(TRAIN_HALF_EXTENT + 1.0).toFixed(2)});
  inside = max(inside, step(uTunnelZ.x, pos.z) * step(pos.z, uTunnelZ.y) * step(abs(pos.x), 5.2) * step(pos.y, 8.5));

  vec4 mv = viewMatrix * vec4(vis, 1.0);
  float size = mix(0.8, 4.2, sqrt(age)) * (0.75 + 0.5 * aSeed.z) * (1.0 + 0.5 * roof);
  float ang = aSeed.x * 6.2831853 + tl * 0.15 * (aSeed.z - 0.5);
  mat2 rot = mat2(cos(ang), sin(ang), -sin(ang), cos(ang));
  mv.xy += rot * position.xy * size * (1.0 - inside);
  gl_Position = projectionMatrix * mv;
  vQuad = position.xy * 2.0;
  vSeed = aSeed.x * 37.0 + aSlot;

  float dist = length(mv.xyz);
  float fog = ns_fogFactor(dist);
  // cold indigo ambient from the city glow + the neon it drifts through (no normal: in-scattering)
  vec3 col = (uCityGlow * 3.5 + vec3(0.05, 0.055, 0.075)) * uAerSkyScale + ns_neonNear(pos) * 0.8;
  vCol = mix(col, ns_sky(normalize(vis - cameraPosition)), fog);
  float env = smoothstep(0.0, 0.12, age) * pow(1.0 - age, 1.6);
  vAlpha = uOpacity * strength * env * 0.2 * (1.0 - inside) * (1.0 - fog * 0.92) * smoothstep(1.5, 6.0, -mv.z);
}`;

const FRAG = /* glsl */ `
varying vec2 vQuad;
varying float vAlpha;
varying vec3 vCol;
varying float vSeed;
${NOISE_GLSL}
void main() {
  float d2 = dot(vQuad, vQuad);
  if (d2 > 1.0) discard;
  float n = ns_vnoise(vQuad * 1.8 + vec2(vSeed, vSeed * 0.61), 117u);
  float a = exp(-d2 * 3.2) * (1.0 - d2) * (0.45 + 0.9 * n) * vAlpha;
  if (a < 0.002) discard;
  gl_FragColor = vec4(vCol, a);
}`;

export class SteamLayer {
  readonly mesh: THREE.Mesh;
  private readonly vents: THREE.Vector4[];
  private readonly uOpacity = { value: 0 };
  private readonly uWind = { value: new THREE.Vector3() };
  /** Roof socket chosen per city block (null = none), rebuilt when the registry changes. */
  private roofOf = new Map<number, BuildingSocket | null>();
  private regVersion = -1;

  constructor(tier: QualityTier) {
    const per = PER_SLOT[tier];
    const n = SLOTS * per;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const slot = new Float32Array(n), seed = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      slot[i] = i % SLOTS;
      seed[i * 3] = h01(i, 1); seed[i * 3 + 1] = h01(i, 2); seed[i * 3 + 2] = h01(i, 3);
    }
    g.setAttribute('aSlot', new THREE.InstancedBufferAttribute(slot, 1));
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 3));
    g.instanceCount = n;
    this.vents = Array.from({ length: SLOTS }, () => new THREE.Vector4(0, -1e4, 0, 0));
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG,
      uniforms: {
        ...AERIAL_UNIFORMS,
        uTime: U.uTime, uBend: U.uBend, uTunnelZ: U.uTunnelZ, uCityGlow: U.uCityGlow,
        uNeonPos: U.uNeonPos, uNeonCol: U.uNeonCol,
        uVent: { value: this.vents }, uWind: this.uWind, uOpacity: this.uOpacity,
      },
      transparent: true, depthWrite: false, blending: THREE.NormalBlending, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.name = 'tokyo-steam';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }

  private roofFor(k: number): BuildingSocket | null {
    let r = this.roofOf.get(k);
    if (r !== undefined) return r;
    r = null;
    let best = Infinity;
    const u0 = k * BLOCK, u1 = u0 + BLOCK;
    for (const sk of TokyoRegistry.sockets()) {
      if (sk.kind !== 'roof' || sk.u < u0 || sk.u >= u1) continue;
      const ax = Math.abs(sk.x);
      if (ax < 12 || ax > 160 || sk.y < -8 || sk.y > 160) continue;
      // prefer low, close roofs (the ones a passenger can actually see), with a hashed tie-break
      const score = ax + sk.y * 0.6 + h01(sk.buildingId, 9) * 25;
      if (score < best) { best = score; r = sk; }
    }
    if (h01(k, 41) < 0.3) r = null; // not every block has a working exhaust
    this.roofOf.set(k, r);
    return r;
  }

  update(s: WorldState, bz: number) {
    const on = bz > 0.002;
    this.mesh.visible = on;
    if (!on) return;
    this.uOpacity.value = sstep(0.0, 1.0, bz);
    this.uWind.value.set(s.atmosphere.wind.x, 0, s.atmosphere.wind.z);
    const d = s.train.trackDistance;
    if (TokyoRegistry.version !== this.regVersion) { this.regVersion = TokyoRegistry.version; this.roofOf.clear(); }
    if (this.roofOf.size > 256) this.roofOf.clear();

    // street manholes: one hashed candidate per block, some blocks dry
    const kMin = Math.floor((d - BEHIND) / BLOCK);
    for (let j = 0; j < STREET_SLOTS; j++) {
      const k = kMin + j;
      const v = this.vents[((k % STREET_SLOTS) + STREET_SLOTS) % STREET_SLOTS];
      const h1 = h01(k, 11), h2 = h01(k, 12), h3 = h01(k, 13), h4 = h01(k, 14);
      const u = k * BLOCK + 16 + h1 * 60;
      const side = h3 < 0.5 ? -1 : 1;
      const x = side * (5 + h2 * 10);
      const z = d - u;
      const fade = (1 - sstep(BEHIND - 80, BEHIND - 5, z)) * sstep(-(STREET_SLOTS * BLOCK - BEHIND), -(STREET_SLOTS * BLOCK - BEHIND) + 160, z);
      const str = h4 < 0.22 ? 0 : 0.55 + 0.45 * h01(k, 15);
      v.set(x, STREET_Y + 0.2, z, Math.min(1, str * fade));
    }
    // cross-street manholes (u = block start + 0..14 m), anywhere along the cross street
    const cMin = Math.floor((d - 150) / BLOCK);
    for (let j = 0; j < CROSS_SLOTS; j++) {
      const k = cMin + j;
      const v = this.vents[STREET_SLOTS + (((k % CROSS_SLOTS) + CROSS_SLOTS) % CROSS_SLOTS)];
      const u = k * BLOCK + 3 + h01(k, 21) * 8;
      const x = (h01(k, 22) < 0.5 ? -1 : 1) * (20 + h01(k, 23) * 80);
      const z = d - u;
      const fade = (1 - sstep(70, 145, z)) * sstep(-(CROSS_SLOTS * BLOCK - 150), -(CROSS_SLOTS * BLOCK - 150) + 120, z);
      const str = h01(k, 24) < 0.35 ? 0 : 0.5 + 0.5 * h01(k, 25);
      v.set(x, STREET_Y + 0.2, z, Math.min(1, str * fade));
    }
    // rooftop exhausts from the architecture's roof sockets
    const rMin = Math.floor((d - 150) / BLOCK);
    for (let j = 0; j < ROOF_SLOTS; j++) {
      const k = rMin + j;
      const v = this.vents[STREET_SLOTS + CROSS_SLOTS + (((k % ROOF_SLOTS) + ROOF_SLOTS) % ROOF_SLOTS)];
      const sk = this.roofFor(k);
      if (!sk) { v.set(0, -1e4, 0, 2); continue; }
      const z = d - sk.u;
      const fade = (1 - sstep(70, 145, z)) * sstep(-(ROOF_SLOTS * BLOCK - 150), -(ROOF_SLOTS * BLOCK - 150) + 120, z);
      v.set(sk.x, sk.y + 0.3, z, 2 + Math.min(0.999, (0.6 + 0.4 * h01(sk.buildingId, 5)) * fade));
    }
  }
}
