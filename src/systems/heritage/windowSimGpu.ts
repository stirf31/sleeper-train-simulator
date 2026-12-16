import * as THREE from 'three';
import type { QualityTier } from '../../types/world';
import { W } from './layout';

/**
 * GPU side of the window sim. Two float targets in pane UV (u → rear, v up), read by the glass shader:
 *  tDrops (cleared per tick)  R snow coverage · GB analytic surface slope ∂h/∂(u,v) of the water (spherical caps with a
 *                             per-drop contact angle, teardrops along the motion; additive, so merging drops blend into
 *                             one lens; held ~1.5 texels past the rim so bilinear filtering keeps the rim slope)
 *                             A signed distance to the water rim (mm, MAX-blended, encoded d/4·0.5+0.5): the glass
 *                             reconstructs a crisp round outline at any magnification (no faceting, no threshold halos)
 *  tTrail (persistent)        R clear: condensation wiped by sliding drops (re-fogs unevenly, slowest at the bottom
 *                             rail so runoff channels persist) · G wet film (glossy, dries within seconds)
 * Per tick: 1 instanced draw for the drops, 1 decay quad + 1 instanced draw for the trail stamps.
 */
const PW = (W.zMax - W.zMin) * 1000, PH = (W.yMax - W.yMin) * 1000;
const SEG_CAP = 6144;
const RES: Record<QualityTier, number> = { high: 2048, medium: 1536, low: 1024 };
/** signed-distance range (mm) of the alpha channel */
export const SDF_MM = 4;

const NOISE = /* glsl */ `
  float sh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float svn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(sh(i), sh(i + vec2(1, 0)), f.x), mix(sh(i + vec2(0, 1)), sh(i + vec2(1, 1)), f.x), f.y); }
  // re-fog time constants (s): uneven across the pane, much slower along the cold bottom rail
  float tauClear(vec2 uv) {
    float n = svn(uv * vec2(7.0, 4.0)) * 0.65 + svn(uv * vec2(23.0, 13.0) + 5.0) * 0.35;
    return mix(4.0, 22.0, n) * (1.0 + 2.0 * (1.0 - smoothstep(0.0, 0.14, uv.y)));
  }
  float tauWet(vec2 uv) { return mix(1.2, 4.5, svn(uv * vec2(11.0, 7.0) + 9.0)); }
`;

function instGeo(n: number, attrs: string[]) {
  const base = new THREE.PlaneGeometry(2, 2);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index; g.setAttribute('position', base.getAttribute('position'));
  const arrs: Float32Array[] = [];
  for (const a of attrs) {
    const arr = new Float32Array(n * 4);
    const at = new THREE.InstancedBufferAttribute(arr, 4); at.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute(a, at); arrs.push(arr);
  }
  g.instanceCount = 0;
  return { g, arrs };
}
// RGB add (snow, slopes), alpha MAX (signed distance: the nearest rim wins)
const addBlend = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  blendEquationAlpha: THREE.MaxEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, depthTest: false, depthWrite: false } as const;

export class WindowSimGpu {
  readonly drops: THREE.WebGLRenderTarget;
  readonly trail: THREE.WebGLRenderTarget;
  readonly texelMm: number;
  private dropScene = new THREE.Scene(); private trailScene = new THREE.Scene(); private cam = new THREE.Camera();
  private dGeo: THREE.InstancedBufferGeometry; private dA: Float32Array[]; private nd = 0;
  private sGeo: THREE.InstancedBufferGeometry; private sA: Float32Array[]; private ns = 0; private sTotal = 0;
  private uDt = { value: 0 };
  private pending = 0; private dirty = false; private cleared = false;
  private tmpC = new THREE.Color();

  constructor(tier: QualityTier, n: number) {
    const rw = RES[tier], rh = Math.round(rw * PH / PW);
    this.texelMm = PW / rw;
    const opt = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false } as const;
    this.drops = new THREE.WebGLRenderTarget(rw, rh, opt);
    this.trail = new THREE.WebGLRenderTarget(rw >> 1, rh >> 1, opt);
    this.drops.texture.name = 'NS.WindowDrops'; this.trail.texture.name = 'NS.WindowTrail';
    const uPane = { value: new THREE.Vector2(PW, PH) }, uTexel = { value: this.texelMm };

    ({ g: this.dGeo, arrs: this.dA } = instGeo(n, ['iA', 'iB', 'iC']));
    const dMesh = new THREE.Mesh(this.dGeo, new THREE.ShaderMaterial({
      ...addBlend,
      uniforms: { uPane, uTexel, uSdf: { value: SDF_MM } },
      vertexShader: /* glsl */ `
        attribute vec4 iA, iB, iC;   // (x, y, r water, r flake) mm · (water, snow, angle, stretch) · (seed, tan contact)
        uniform vec2 uPane; uniform float uTexel;
        varying vec2 vL; varying vec4 vA, vB, vC;
        void main() {
          float ext = max(iA.z * max(iB.w, 1.0) * 1.12, iA.w * 1.45) + uTexel * 1.5;
          vL = position.xy * ext; vA = iA; vB = iB; vC = iC;
          gl_Position = vec4((iA.xy + vL) / uPane * 2.0 - 1.0, 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTexel, uSdf;
        varying vec2 vL; varying vec4 vA, vB, vC;
        float h1(float n) { return fract(sin(n * 91.345) * 47453.5453); }
        void main() {
          vec4 o = vec4(0.0);
          float rw = vA.z, fr = vA.w, water = vB.x, snow = vB.y, str = vB.w;
          if (water > 0.001 && rw > 0.01) {
            float c = cos(vB.z), s = sin(vB.z);
            vec2 d = vec2(c * vL.x + s * vL.y, -s * vL.x + c * vL.y);    // x' along the motion, y' across
            float ka = d.x < 0.0 ? str : 1.0 + (str - 1.0) * 0.18;          // long tail behind, fuller head
            float kb = mix(1.0, 0.72, clamp(-d.x / (rw * str), 0.0, 1.0));  // tail narrows
            vec2 q2 = vec2(d.x / ka, d.y / kb) / rw;
            float q = length(q2);
            // signed distance to the rim (mm, ≈ in the drop frame); evaporating / emerging drops shrink their rim
            float sd = (1.0 - q) * rw * min(ka, 1.0 + kb) - (1.0 - water) * rw;
            o.a = clamp(sd / uSdf, -1.0, 1.0) * 0.5 + 0.5;
            float tc = vC.y, Rs = sqrt(1.0 + tc * tc) / tc;                  // sphere radius / footprint radius
            float qq = min(q, 0.995);
            float slope = qq / sqrt(Rs * Rs - qq * qq);                      // |dh/dr| of a spherical cap, = tan θ at the rim
            vec2 gl = -slope * q2 / max(q, 1e-4) / vec2(ka, kb);
            vec2 g = vec2(c * gl.x - s * gl.y, s * gl.x + c * gl.y);
            float hold = 1.0 - smoothstep(1.0, 1.0 + 1.6 * uTexel / rw, q);  // keep the rim slope just past the rim
            o.gb = g * hold * water;
          }
          if (snow > 0.001 && fr > 0.01) {
            // soft micro-cluster of feathered lobes (no hard cutout, no spikes), a fine crystalline grain inside
            float acc = 0.0;
            for (int k = 0; k < 6; k++) {
              float fk = float(k), a = h1(vC.x + fk * 7.13) * 6.2832;
              vec2 c0 = k == 0 ? vec2(0.0) : vec2(cos(a), sin(a)) * (0.18 + 0.42 * h1(vC.x + fk * 3.71)) * fr;
              float sg = fr * (0.26 + 0.2 * h1(vC.x + fk * 5.3));
              vec2 e = vL - c0;
              acc += exp(-dot(e, e) / (sg * sg));
            }
            float sn = 1.0 - exp(-1.5 * acc);
            vec2 gc = floor(vL / max(fr * 0.32, 0.2));
            sn *= 0.78 + 0.22 * h1(dot(gc, vec2(17.0, 31.0)) + vC.x);
            o.r = sn * snow * clamp(fr / uTexel, 0.35, 1.0);
          }
          gl_FragColor = o;
        }`,
    }));
    dMesh.frustumCulled = false;
    this.dropScene.add(dMesh);

    // trail: multiplicative decay towards dry/fogged, then MAX-blended capsule stamps (pre-decayed by their age)
    const decay = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.SrcAlphaFactor, depthTest: false, depthWrite: false,
      uniforms: { uDt: this.uDt },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `uniform float uDt; varying vec2 vUv; ${NOISE}
        void main() { gl_FragColor = vec4(exp(-uDt / tauClear(vUv)), exp(-uDt / tauWet(vUv)), 1.0, 1.0); }`,
    }));
    decay.frustumCulled = false;
    ({ g: this.sGeo, arrs: this.sA } = instGeo(SEG_CAP, ['iP', 'iQ']));
    const stamps = new THREE.Mesh(this.sGeo, new THREE.ShaderMaterial({
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendEquationAlpha: THREE.MaxEquation,
      depthTest: false, depthWrite: false,
      uniforms: { uPane },
      vertexShader: /* glsl */ `
        attribute vec4 iP, iQ;   // (x0, y0, x1, y1) mm · (half width, age s, seed, -)
        uniform vec2 uPane;
        varying vec2 vW; varying vec4 vP, vQ;
        void main() {
          vec2 a = iP.xy, b = iP.zw, d = b - a; float l = length(d);
          vec2 t = l > 1e-4 ? d / l : vec2(0.0, -1.0), nrm = vec2(-t.y, t.x);
          vW = (a + b) * 0.5 + t * position.x * (l * 0.5 + iQ.x) + nrm * position.y * iQ.x;
          vP = iP; vQ = iQ;
          gl_Position = vec4(vW / uPane * 2.0 - 1.0, 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `uniform vec2 uPane; varying vec2 vW; varying vec4 vP, vQ; ${NOISE}
        void main() {
          vec2 a = vP.xy, b = vP.zw, ab = b - a;
          float h = clamp(dot(vW - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
          float dist = length(vW - a - ab * h);
          float prof = 1.0 - smoothstep(0.35, 1.0, dist / vQ.x);
          // broken, beaded tracks: the film tears into patches along its length
          float n = svn(vW * 0.32 + vQ.z), n2 = svn(vW * 0.9 + vQ.z * 3.0);
          vec2 uv = vW / uPane;
          float clr = prof * (0.45 + 0.55 * smoothstep(0.25, 0.6, n)) * exp(-vQ.y / tauClear(uv));
          float wet = prof * smoothstep(0.3, 0.7, n2 * 0.6 + n * 0.4) * exp(-vQ.y / tauWet(uv));
          gl_FragColor = vec4(clr, wet, 0.0, 0.0);
        }`,
    }));
    stamps.frustumCulled = false; stamps.renderOrder = 1;
    this.trailScene.add(decay, stamps);
  }

  /** Start of a sim tick of length h (s). */
  begin(h: number) { this.pending += h; this.nd = 0; this.dirty = true; }

  drop(x: number, y: number, rw: number, fr: number, water: number, snow: number, ang: number, stretch: number, seed: number, tanC: number) {
    const o = this.nd++ * 4, [A, B, C] = this.dA;
    A[o] = x; A[o + 1] = y; A[o + 2] = rw; A[o + 3] = fr;
    B[o] = water; B[o + 1] = snow; B[o + 2] = ang; B[o + 3] = stretch;
    C[o] = seed; C[o + 1] = tanC; C[o + 2] = 0; C[o + 3] = 0;
  }

  /** Wet-track segment; ages are resolved at render time so stepped (headless) ticks keep their history. */
  stamp(x0: number, y0: number, x1: number, y1: number, r: number, seed: number) {
    const o = (this.sTotal++ % SEG_CAP) * 4, [P, Q] = this.sA;
    this.ns = Math.min(SEG_CAP, this.ns + 1);
    P[o] = x0; P[o + 1] = y0; P[o + 2] = x1; P[o + 3] = y1;
    Q[o] = r * 0.85; Q[o + 1] = this.pending; Q[o + 2] = seed; Q[o + 3] = 0;
  }

  /** Draw the accumulated ticks (call once per rendered frame while the cabin is visible). */
  render(renderer: THREE.WebGLRenderer) {
    if (!this.dirty && this.cleared) return;
    const prevRT = renderer.getRenderTarget(), prevAuto = renderer.autoClear, prevA = renderer.getClearAlpha();
    renderer.getClearColor(this.tmpC);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = false;
    if (!this.cleared) { renderer.setRenderTarget(this.trail); renderer.clear(true, false, false); this.cleared = true; }

    const markD = (g: THREE.InstancedBufferGeometry, n: number) => {
      g.instanceCount = n;
      for (const k in g.attributes) {
        const a = g.attributes[k];
        if ((a as THREE.InstancedBufferAttribute).isInstancedBufferAttribute) {
          (a as THREE.InstancedBufferAttribute).clearUpdateRanges();
          (a as THREE.InstancedBufferAttribute).addUpdateRange(0, Math.max(1, n) * 4);
          a.needsUpdate = true;
        }
      }
    };
    markD(this.dGeo, this.nd);
    renderer.setRenderTarget(this.drops);
    renderer.clear(true, false, false);
    if (this.nd > 0) renderer.render(this.dropScene, this.cam);

    // resolve stamp ages against the accumulated time, then decay + stamp the trail
    const Q = this.sA[1];
    for (let k = 0; k < this.ns; k++) Q[k * 4 + 1] = Math.max(0, this.pending - Q[k * 4 + 1]);
    markD(this.sGeo, this.ns);
    this.uDt.value = this.pending;
    renderer.setRenderTarget(this.trail);
    renderer.render(this.trailScene, this.cam);
    this.ns = 0; this.sTotal = 0; this.pending = 0; this.dirty = false;

    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAuto;
    renderer.setClearColor(this.tmpC, prevA);
  }
}
