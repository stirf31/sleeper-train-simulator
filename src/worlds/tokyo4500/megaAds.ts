import * as THREE from 'three';
import { ORIGIN_STEP } from '../../core/constants';
import { patchWorldMaterial } from '../../systems/patches';
import type { QualityTier, WorldState } from '../../types/world';
import type { BuildingSocket, NeonZone } from '../../types/tokyoLighting';
import { TokyoRegistry } from './registry';
import { megaCampaignOf, megaKindOf, megaRand } from './megaClaims';
import { buildMegaArt, CAMPAIGNS, CAMPAIGN_GLOW, FRAMES, type MegaArt } from './megaArt';
import { makeCatGeometry, makeCatMaterial } from './megaAnimatronic';
import { chainVertex } from './surface';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Large-format advertising of Tokyo, Year 4500 (3 draw calls):
 *  - giant LED screens on big facades: animated campaigns (crossfaded frames, visible RGB sub-pixels up close,
 *    dark bezel), each also a light zone that stains the snow below;
 *  - plaza holograms: 30–40 m translucent figures of the mascot, yaw-billboarded to the camera, scanlined;
 *  - animatronic robot maneki-neko over shopfronts (see megaAnimatronic.ts);
 *  - rooftop billboards on steel scaffolds ('billboard' sockets: pencils, mansions): ~70 % LED screens running the
 *    campaigns with slow pans / zooms and wipe transitions, ~30 % printed posters lit by floodlights; and mid-size
 *    LED walls on offices ('ledwall'). Same instanced mesh / draw as the giant screens: the scaffold and the
 *    floodlights are extra parts of the unit box, built in metres (aMgA) and collapsed on the giant screens.
 * Sockets are claimed by megaKindOf() — the neon mount skips the same sockets (and never mounts on billboard /
 * ledwall sockets).
 */
const NZ_SIGN = -1; // socket normals point along +u; train-local z = d − u
const CAP: Record<QualityTier, { screens: number; holos: number; cats: number }> = {
  high: { screens: 96, holos: 6, cats: 14 }, medium: { screens: 72, holos: 5, cats: 10 }, low: { screens: 44, holos: 0, cats: 8 },
};

const SCREEN_HEAD = /* glsl */ `
uniform sampler2D uMgAtlas;
uniform vec2 uMgTile;
attribute vec4 aMg;            // campaign + 16 × type (0 giant, 1 billboard LED, 2 printed poster, 3 LED wall), phase, width (m), height (m)
attribute vec4 aMgA;           // per vertex: abs offset in metres (xyz), part (0 board, 1 scaffold, 2 floodlight)
varying vec2 vMgUv;
flat varying vec4 vMg;
varying vec3 vMgN;
varying vec3 vMgP;
`;
const SCREEN_FRAG = /* glsl */ `
uniform sampler2D uMgAtlas;
uniform vec2 uMgTile;
varying vec2 vMgUv;
flat varying vec4 vMg;
varying vec3 vMgN;
varying vec3 vMgP;
varying float vMgPart;
vec3 mgEm = vec3(0.0);
vec3 mgAlb = vec3(0.03);
vec2 mg_tileUv(int idx, vec2 cu) {
  float col = float(idx % 4), row = float(idx / 4);
  return vec2((col + cu.x) * uMgTile.x, 1.0 - (row + 1.0 - cu.y) * uMgTile.y);
}
int mg_seq(int k) { int s = k % 8; return s == 2 ? 1 : s == 4 || s == 5 ? 2 : s == 7 ? 3 : 0; }
void mg_screen() {
  int type = int(vMg.x + 0.5) / 16;
  if (vMgPart > 0.5) {                                            // billboard scaffold (galvanised) / floodlights
    mgAlb = vec3(0.2, 0.205, 0.21);
    if (vMgPart > 1.5) { mgAlb = vec3(0.05); mgEm = vec3(1.0, 0.88, 0.7) * (vMgN.z < -0.5 ? 6.0 : 0.3); }   // lenses face the board
    return;
  }
  vec2 S = vMg.zw, m = vMgUv * S;
  float bez = type == 0 ? 0.3 : 0.14;
  vec2 inner = S - 2.0 * bez;
  vec2 su = (m - bez) / inner;
  float inside = step(0.0, su.x) * step(su.x, 1.0) * step(0.0, su.y) * step(su.y, 1.0);
  // cover-fit the 16:9 artwork
  float sa = inner.x / inner.y, ca = 16.0 / 9.0;
  vec2 cu = su;
  // portrait screens crop toward the mascot (right side of every campaign)
  float cx = sa < 1.0 ? 0.74 : 0.5;
  if (sa > ca) cu.y = 0.5 + (su.y - 0.5) * ca / sa; else cu.x = cx + (su.x - 0.5) * sa / ca;
  cu = clamp(cu, 0.004, 0.996);
  float k = uTime * (type == 0 ? 1.25 : 0.42) + vMg.y * 13.0;
  int c = int(vMg.x + 0.5) % 16;
  int f0 = mg_seq(int(floor(k))), f1 = mg_seq(int(floor(k)) + 1);
  float bl = smoothstep(0.82, 1.0, fract(k));                     // ~0.15 s crossfade, never a hard pop
  vec2 cu0 = cu, cu1 = cu;
  if (type == 1 || type == 3) {
    // smaller boards cycle slower, with a slow push-in / pan on each frame and a wipe between frames on half of them
    float fk = fract(k);
    float z0 = 1.0 - 0.1 * fk, z1 = 1.0 - 0.1 * max(fk - 0.82, 0.0);
    vec2 pan = vec2(0.04 * sin(floor(k) * 2.3), 0.03 * cos(floor(k) * 1.7));
    cu0 = clamp(0.5 + (cu - 0.5) * z0 + pan * fk, 0.004, 0.996);
    cu1 = clamp(0.5 + (cu - 0.5) * z1, 0.004, 0.996);
    if (fract(vMg.y * 7.0) > 0.5) bl = step(su.x, smoothstep(0.8, 1.0, fk) * 1.02);   // left-to-right wipe
  }
  if (type == 2) { f0 = int(vMg.y * 4.0) % 4; f1 = f0; bl = 0.0; }  // printed poster: one fixed frame
  vec3 a0 = texture2D(uMgAtlas, mg_tileUv(c * 4 + f0, cu0)).rgb;
  vec3 a1 = texture2D(uMgAtlas, mg_tileUv(c * 4 + f1, cu1)).rgb;
  vec3 img = mix(a0, a1, bl);
  // LED panel: RGB sub-pixel stripes resolve only up close (pitch 6 cm), fade out before they can alias
  vec2 cell = m / 0.06;
  float fw = length(fwidth(cell));
  float fx = fract(cell.x);
  vec3 sub = vec3(step(fx, 0.333), step(0.333, fx) * step(fx, 0.666), step(0.666, fx)) * 2.6;
  sub *= 0.55 + 0.45 * smoothstep(0.0, 0.25, fract(cell.y)) * smoothstep(1.0, 0.75, fract(cell.y));
  vec3 led = mix(vec3(1.0), sub, (1.0 - smoothstep(0.2, 0.55, fw)) * 0.75);
  // the screen sits in a deep steel case standing off the facade: only the front face is the LED panel;
  // the case sides carry a thin cool LED trim along the front edge
  float front = step(0.5, vMgN.z);
  float trim = (1.0 - front) * step(0.9, abs(vMgN.x) + abs(vMgN.y)) * smoothstep(0.96, 0.985, vMgP.z);
  if (type == 2) {                                                // vinyl print, lit from the floodlights on the catwalk
    float flood = 0.35 + 0.75 * pow(1.0 - su.y, 1.6) * (0.75 + 0.25 * cos((fract(su.x * 4.0) - 0.5) * 3.1));
    mgEm = img * flood * 0.75 * inside * front;
    mgAlb = mix(vec3(0.035, 0.036, 0.04), img * 0.5, inside * front);
    return;
  }
  mgEm = img * led * (type == 0 ? 1.9 : 1.6) * inside * front + vec3(0.5, 0.8, 1.0) * trim * (type == 0 ? 0.6 : 0.0);
  mgAlb = mix(vec3(0.035, 0.036, 0.04), vec3(0.008), inside * front);
}
`;

const HOLO_FRAG = /* glsl */ `
uniform sampler2D uMgHolo;
varying vec2 vMgUv;
flat varying vec4 vMg;
vec3 mgEm = vec3(0.0);
float mgA = 0.0;
void mg_holo() {
  int row = int(vMg.x + 0.5);
  float k = uTime * 0.9 + vMg.y * 7.0;
  int s = int(floor(k)) % 8;
  int pose = s == 2 ? 1 : s == 4 || s == 5 ? 2 : s == 6 ? 3 : 0;
  vec2 uv = vMgUv;
  // a rare, small horizontal tear (projector sync), not a flicker
  float band = step(0.985, fract(uTime * 0.13 + vMg.y)) * step(abs(uv.y - fract(uTime * 0.7 + vMg.y)), 0.03);
  uv.x += band * 0.02;
  vec4 t = texture2D(uMgHolo, vec2((float(pose) + clamp(uv.x, 0.01, 0.99)) * 0.25, 1.0 - (float(row) + 1.0 - uv.y) * 0.5));
  vec3 tint = row == 0 ? vec3(0.35, 0.95, 1.0) : vec3(1.0, 0.45, 0.9);
  float lum = dot(t.rgb, vec3(0.2126, 0.7152, 0.0722));
  float scan = 0.72 + 0.28 * smoothstep(0.3, 0.7, abs(fract(vMgUv.y * vMg.w * 2.2 - uTime * 0.6) - 0.5) * 2.0);
  float base = smoothstep(0.0, 0.12, vMgUv.y);
  mgEm = mix(tint * (0.35 + lum), t.rgb * 1.2, 0.45) * scan * t.a * base * 1.8;
  mgEm += tint * (1.0 - smoothstep(0.0, 0.08, vMgUv.y)) * 0.6 * smoothstep(0.5, 0.2, abs(vMgUv.x - 0.5));
  mgA = clamp(t.a * 0.8 + (1.0 - smoothstep(0.0, 0.08, vMgUv.y)) * 0.4, 0.0, 1.0);
}
`;

/**
 * The unit screen box plus billboard parts. Vertices are rel (unit box) + abs metres (aMgA.xyz), so a scaffold keeps
 * real member sizes on any board: three back posts down to the roof with rails, a catwalk in front of the board's
 * foot with a hand rail, and four floodlights on the catwalk (shown on printed posters only).
 */
function screenGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const part = (rLo: number[], aLo: number[], rHi: number[], aHi: number[], kind: number) => {
    const g = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5);
    const p = g.getAttribute('position');
    const abs = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) {
      const t = [p.getX(i), p.getY(i), p.getZ(i)];
      for (let a = 0; a < 3; a++) {
        const hi = t[a] > 0.5;
        p.setComponent(i, a, hi ? rHi[a] : rLo[a]);
        abs[i * 4 + a] = hi ? aHi[a] : aLo[a];
      }
      abs[i * 4 + 3] = kind;
    }
    g.setAttribute('aMgA', new THREE.BufferAttribute(abs, 4));
    parts.push(g);
  };
  part([0, 0, 0], [0, 0, 0], [1, 1, 1], [0, 0, 0], 0);                                       // the board / screen case
  for (const x of [0.06, 0.5, 0.94]) {
    part([x, 0, 0], [-0.08, -1.05, -1.15], [x, 1, 0], [0.08, 0, -1.0], 1);                    // back posts to the roof
    part([x, 0, 0], [-0.04, -0.3, -1.0], [x, 0, 0], [0.04, -0.2, 0], 1);                      // foot struts to the board
    part([x, 1, 0], [-0.04, -0.3, -1.0], [x, 1, 0], [0.04, -0.2, 0], 1);                      // head struts
  }
  for (const y of [0, 0.5, 1]) part([0, y, 0], [0.02, -0.06, -1.12], [1, y, 0], [-0.02, 0.06, -1.03], 1);  // rails
  part([0, 0, 1], [0, -0.14, 0], [1, 0, 1], [0, -0.08, 0.8], 1);                              // catwalk
  part([0, 0, 1], [0, 0.86, 0.76], [1, 0, 1], [0, 0.91, 0.8], 1);                            // hand rail
  for (const x of [0, 0.33, 0.67, 1]) part([x, 0, 1], [-0.025, -0.1, 0.76], [x, 0, 1], [0.025, 0.9, 0.8], 1);
  for (const x of [0.125, 0.375, 0.625, 0.875]) {
    part([x, 0, 1], [-0.03, -0.08, 0.55], [x, 0, 1], [0.03, 0.35, 0.62], 1);                  // lamp arm
    part([x, 0, 1], [-0.16, 0.3, 0.35], [x, 0, 1], [0.16, 0.5, 0.7], 2);                      // floodlight head
  }
  return mergeGeometries(parts);
}

function instAttr(geo: THREE.BufferGeometry, name: string, n: number, size: number) {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size);
  a.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute(name, a);
  return a;
}

export class MegaAds {
  readonly root = new THREE.Group();
  private scroll = new THREE.Group();
  private screens: THREE.InstancedMesh;
  private holos: THREE.InstancedMesh;
  private cats: THREE.InstancedMesh;
  private aScreen: THREE.InstancedBufferAttribute;
  private aHolo: THREE.InstancedBufferAttribute;
  private aCat: THREE.InstancedBufferAttribute;
  private holoPos: { x: number; y: number; z: number; h: number }[] = [];
  private zones: NeonZone[] = [];
  private version = -1;
  private anchor = Number.NaN;
  private builtD = Number.NaN;
  private cam = new THREE.Vector3();
  private m4 = new THREE.Matrix4();
  private sv = new THREE.Vector3();
  private cap: { screens: number; holos: number; cats: number };
  readonly art: MegaArt;

  constructor(tier: QualityTier) {
    this.root.name = 'tk-mega-ads';
    this.cap = CAP[tier];
    this.art = buildMegaArt(tier === 'low' ? 1024 : 2048);
    // giant LED screens
    // unit box: x ∈ [0, 1] along the wall, y ∈ [0, 1] up, z ∈ [0, 1] out of the wall (front face at z = 1)
    const sg = screenGeometry();
    this.aScreen = instAttr(sg, 'aMg', this.cap.screens, 4);
    const sm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.2 });
    patchWorldMaterial(sm, {
      spill: false, pools: true,
      vertexHead: SCREEN_HEAD + 'varying float vMgPart;', vertexBody: 'vMgUv = uv; vMg = aMg; vMgN = normal; vMgP = position; vMgPart = aMgA.w;', snowCap: 0.9,
      fragmentHead: SCREEN_FRAG, fragmentAfterMap: 'mg_screen(); diffuseColor.rgb = mgAlb;', fragmentEmissive: 'totalEmissiveRadiance += mgEm;',
      extraUniforms: { uMgAtlas: { value: this.art.screen }, uMgTile: { value: new THREE.Vector2(this.art.tileW, this.art.tileH) } },
    });
    chainVertex(sm, /* glsl */ `{
      // rel (unit box) + abs metres → unit space of this instance; scaffold / floodlights only where they belong
      vec3 mgS = max(vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)), vec3(1e-3));
      transformed = position + aMgA.xyz / mgS;
      int mgType = int(aMg.x + 0.5) / 16;
      if ((aMgA.w > 0.5 && mgType != 1 && mgType != 2) || (aMgA.w > 1.5 && mgType != 2)) transformed = vec3(0.0);
    }`, '|mg-bb1');
    this.screens = this.inst(sg, sm, this.cap.screens, 'tk-mega-screens');
    // plaza holograms (additive, unlit look)
    const hg = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    this.aHolo = instAttr(hg, 'aMg', this.cap.holos, 4);
    const hm = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 1, metalness: 0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    patchWorldMaterial(hm, {
      spill: false, pools: false,
      vertexHead: 'attribute vec4 aMg; varying vec2 vMgUv; flat varying vec4 vMg;', vertexBody: 'vMgUv = uv; vMg = aMg;',
      fragmentHead: HOLO_FRAG, fragmentAfterMap: 'mg_holo(); diffuseColor = vec4(0.0, 0.0, 0.0, mgA);', fragmentEmissive: 'totalEmissiveRadiance += mgEm;',
      extraUniforms: { uMgHolo: { value: this.art.holo } },
    });
    this.holos = this.inst(hg, hm, this.cap.holos, 'tk-mega-holos');
    this.holos.renderOrder = 4;
    if (this.cap.holos === 0) this.holos.visible = false;   // low tier: no plaza holograms (draw budget)
    // animatronic cats
    const cg = makeCatGeometry(tier === 'low' ? 10 : 14);
    this.aCat = instAttr(cg, 'aMk', this.cap.cats, 4);
    this.cats = this.inst(cg, makeCatMaterial(), this.cap.cats, 'tk-mega-cats');
    // the last camera rendered in a frame is the main view
    this.screens.onBeforeRender = (_r, _s, camera) => { camera.getWorldPosition(this.cam); };
    this.root.add(this.scroll);
  }

  private inst(g: THREE.BufferGeometry, m: THREE.Material, n: number, name: string) {
    const im = new THREE.InstancedMesh(g, m, n);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false; im.count = 0; im.visible = false; im.name = name;
    this.scroll.add(im);
    return im;
  }

  update(s: WorldState) {
    const d = s.train.trackDistance;
    const anchor = Math.floor(d / ORIGIN_STEP) * ORIGIN_STEP;
    if (TokyoRegistry.version !== this.version || anchor !== this.anchor || !(Math.abs(d - this.builtD) < 120)) this.rebuild(d, anchor);
    this.scroll.position.z = d - anchor;
    // holograms turn to face the viewer (yaw only)
    for (let i = 0; i < this.holos.count; i++) {
      const p = this.holoPos[i];
      const cx = this.cam.x - p.x, cz = this.cam.z - (p.z + this.scroll.position.z);
      const yaw = Math.atan2(cx, cz);
      this.m4.makeRotationY(yaw).scale(this.sv.set(p.h * 0.5, p.h, 1)).setPosition(p.x, p.y, p.z);
      this.holos.setMatrixAt(i, this.m4);
    }
    if (this.holos.count) this.holos.instanceMatrix.needsUpdate = true;
  }

  private rebuild(d: number, anchor: number) {
    this.anchor = anchor; this.builtD = d;
    let ns = 0, nh = 0, nc = 0;
    this.zones.length = 0;
    const lo = d - 250, hi = d + 1500;
    const screenAt = (s: BuildingSocket, z: number, nx: number, nz: number) => {
      if (ns >= this.cap.screens) return;
      const portrait = s.width < 14;
      let W: number, H: number;
      if (portrait) { W = Math.min(s.width * 0.85, 12); H = Math.min(s.height * 0.7, W * 2.2); }
      else {
        W = Math.min(s.width * 0.85, 36); H = W * 9 / 16;
        if (H > s.height * 0.8) { H = s.height * 0.8; W = Math.min(W, H * 16 / 9 * 1.15); }
      }
      if (W < 6.5) return;
      const ax = nz, az = -nx;                                  // tangent; plane normal = (nx, 0, nz)
      // case from 1 m inside the wall out to DEPTH: clears balconies, ribs and ledges (stand-off frame)
      const DEPTH = 4.5, back = -1.0;
      const ox = s.x + nx * back - ax * W / 2, oz = z + nz * back - az * W / 2, oy = s.y - H / 2;
      const e = this.m4.elements;
      e[0] = ax * W; e[1] = 0; e[2] = az * W; e[3] = 0; e[4] = 0; e[5] = H; e[6] = 0; e[7] = 0;
      e[8] = nx * (DEPTH - back); e[9] = 0; e[10] = nz * (DEPTH - back); e[11] = 0; e[12] = ox; e[13] = oy; e[14] = oz; e[15] = 1;
      this.screens.setMatrixAt(ns, this.m4);
      // campaign from the slot sequence in megaClaims (weighted to non-Hoshimi, never repeated within ~550 m)
      const camp = Math.max(0, megaCampaignOf(s)) % CAMPAIGNS;
      this.aScreen.setXYZW(ns, camp, megaRand(s, 12), W, H);   // type 0: giant screen
      const g = CAMPAIGN_GLOW[camp];
      this.zone(s.x + nx * 7, s.y, s.u - nz * 7, g,   // local z = d − u, so a +z offset is −u
                3.0, Math.max(18, W * 1.2), W / 2, H / 2, nx, nz);
      ns++;
    };
    // rooftop billboards / LED walls: own sockets (the neon layout never uses them), most of them animated
    const boardAt = (s: BuildingSocket, z: number, nx: number, nz: number) => {
      if (ns >= this.cap.screens || Math.abs(s.x) > 160) return;
      const wall = s.kind === 'ledwall';
      if (megaRand(s, 41) > (wall ? 0.75 : 0.62)) return;       // not every roof carries one
      const W = s.width * (0.78 + 0.22 * megaRand(s, 42)), H = s.height;
      if (W < 4 || H < 1.8) return;
      const ax = nz, az = -nx;
      const DEPTH = wall ? 0.6 : 0.42;
      const ox = s.x - ax * W / 2, oz = z - az * W / 2, oy = wall ? s.y - H / 2 : s.y;
      const e = this.m4.elements;
      e[0] = ax * W; e[1] = 0; e[2] = az * W; e[3] = 0; e[4] = 0; e[5] = H; e[6] = 0; e[7] = 0;
      e[8] = nx * DEPTH; e[9] = 0; e[10] = nz * DEPTH; e[11] = 0; e[12] = ox; e[13] = oy; e[14] = oz; e[15] = 1;
      this.screens.setMatrixAt(ns, this.m4);
      const type = wall ? 3 : megaRand(s, 43) < 0.7 ? 1 : 2;   // LED, printed poster, LED wall
      const camp = Math.floor(megaRand(s, 44) * CAMPAIGNS) % CAMPAIGNS;
      this.aScreen.setXYZW(ns, camp + 16 * type, megaRand(s, 45), W, H);
      const g = CAMPAIGN_GLOW[camp];
      this.zone(s.x + nx * 4, oy + H / 2, s.u - nz * 4, type === 2 ? [1, 0.9, 0.75] : g, type === 2 ? 1.2 : 1.6, Math.max(10, W), W / 2, H / 2, nx, nz);
      ns++;
    };
    for (const c of TokyoRegistry.chunks()) {
      if (c.id === 'mega-ads' || c.uEnd < lo || c.uStart > hi) continue;
      for (const s of c.sockets) {
        if (s.u < lo || s.u > hi) continue;
        if (s.kind === 'billboard' || s.kind === 'ledwall') {
          let nx = s.nx, nz = s.nz * NZ_SIGN;
          const nl = Math.hypot(nx, nz);
          if (nl < 0.3) { nx = s.x > 0 ? -1 : 1; nz = 0; } else { nx /= nl; nz /= nl; }
          boardAt(s, anchor - s.u, nx, nz);
          continue;
        }
        const kind = megaKindOf(s);
        if (!kind) continue;
        const z = anchor - s.u;
        let nx = s.nx, nz = s.nz * NZ_SIGN;
        const nl = Math.hypot(nx, nz);
        if (nl < 0.3) { nx = s.x > 0 ? -1 : 1; nz = 0; } else { nx /= nl; nz /= nl; }
        if (kind === 'screen') screenAt(s, z, nx, nz);
        else if (kind === 'holo' && nh < this.cap.holos) {
          const h = 30 + 12 * megaRand(s, 21);
          this.holoPos[nh] = { x: s.x, y: s.y, z, h };
          const row = megaRand(s, 22) < 0.5 ? 0 : 1;
          this.aHolo.setXYZW(nh, row, megaRand(s, 23), 0, h);
          this.zone(s.x, s.y + h * 0.4, s.u, row ? [1, 0.45, 0.9] : [0.35, 0.95, 1], 2.5, 26, 4, h * 0.4);
          nh++;
        } else if (kind === 'animatronic' && nc < this.cap.cats) {
          // stands on the roof, near the edge that faces the line, looking at the passing train
          const sc = 2.6 + 1.2 * megaRand(s, 31);
          const fx = s.x > 0 ? -1 : 1;
          const edge = Math.max(0, Math.min(s.width, s.height) * 0.5 - 0.75 * sc);
          const yaw = Math.atan2(fx, 0);
          this.m4.makeRotationY(yaw).scale(this.sv.set(sc, sc, sc)).setPosition(s.x + fx * edge, s.y, z);
          this.cats.setMatrixAt(nc, this.m4);
          const hue = megaRand(s, 32), glow = megaRand(s, 33);
          this.aCat.setXYZW(nc, megaRand(s, 34), hue < 0.55 ? 0 : hue < 0.8 ? 2 : 1, glow < 0.5 ? 0.2 : 1.0, glow < 0.5 ? 0.95 : 0.3);
          this.zone(s.x + (s.x > 0 ? -1 : 1) * sc, s.y + 1.4 * sc, s.u, [1, 0.75, 0.4], 1.2, 10);
          nc++;
        }
      }
    }
    for (const [m, n, a] of [[this.screens, ns, this.aScreen], [this.holos, nh, this.aHolo], [this.cats, nc, this.aCat]] as const) {
      m.count = n; m.visible = n > 0; m.instanceMatrix.needsUpdate = true; a.needsUpdate = true;
    }
    // publish the light these throw (a zones-only chunk); remember the version that includes it
    TokyoRegistry.publish({ id: 'mega-ads', uStart: lo, uEnd: hi, sockets: [], zones: this.zones.slice() });
    this.version = TokyoRegistry.version;
  }

  private zone(x: number, y: number, u: number, c: readonly number[], intensity: number, radius: number, halfW = 0, halfH = 0, nx?: number, nz?: number) {
    this.zones.push({ x, y, u, r: c[0], g: c[1], b: c[2], radius, intensity, flickerPhase: 0, flicker: 'steady', halfW, halfH, nx, nz: nz === undefined ? undefined : nz * NZ_SIGN });
  }
}

export { FRAMES };
