import * as THREE from 'three';
import {
  BlendFunction, BloomEffect, EffectComposer, EffectPass, NoiseEffect, RenderPass, ToneMappingEffect,
  ToneMappingMode, VignetteEffect, SMAAEffect,
} from 'postprocessing';
import type { EventBus } from '../core/EventBus';
import type { QualityTier, WorldState, WorldSystem } from '../types/world';

/**
 * Renderer ownership, quality tiers, adaptive DPR and the post stack.
 * Post (pmndrs/postprocessing): HalfFloat HDR frame buffers (no banding in the dark blue-hour gradients),
 * ONE merged EffectPass = mipmap Bloom (threshold > 1 so only warm emitters bloom: "selective" by
 * luminance) + ACES filmic tone mapping + vignette + a whisper of grain (also dithers 8-bit output).
 */

/**
 * Bloom tuned for HDR neon (B): tube cores sit at 8–18, outer glass 2–5, lit snow / panels < 1.2. A soft-knee
 * threshold of 1.25 keeps snow, facades and the sky out of the bloom (no veil, no dark-sky banding), the mip chain
 * gives each tube a tight bright halo plus a long faint tail; intensity stays moderate so letters keep their shape.
 */
export const NEON_BLOOM = { luminanceThreshold: 1.25, luminanceSmoothing: 0.55, intensity: 0.85, radius: 0.68 };

const TIER_CFG: Record<QualityTier, { maxDpr: number; msaa: number; bloomLevels: number; smaa: boolean }> = {
  high: { maxDpr: 2, msaa: 4, bloomLevels: 7, smaa: false },
  medium: { maxDpr: 1.5, msaa: 0, bloomLevels: 5, smaa: true },
  low: { maxDpr: 1, msaa: 0, bloomLevels: 4, smaa: false },
};

export function detectTier(): { tier: QualityTier; isMobile: boolean } {
  const q = new URLSearchParams(location.search).get('quality') as QualityTier | null;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const small = Math.min(screen.width, screen.height) < 900;
  const ua = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const isMobile = (coarse && small) || ua;
  if (q === 'low' || q === 'medium' || q === 'high') return { tier: q, isMobile };
  const cores = navigator.hardwareConcurrency ?? 4;
  if (isMobile) return { tier: cores >= 6 ? 'medium' : 'low', isMobile };
  return { tier: 'high', isMobile };
}

export class PerformanceSystem implements WorldSystem {
  readonly name = 'performance';
  readonly renderer: THREE.WebGLRenderer;
  composer!: EffectComposer;
  private renderPass!: RenderPass;
  private bloom!: BloomEffect;
  private tone!: ToneMappingEffect;
  private frames = 0;
  private acc = 0;
  private goodStreak = 0;
  width = 1;
  height = 1;
  /** Extra draws after a plain (no-post) render, e.g. the late glass layer. */
  afterPlainRender?: () => void;
  /** Disable adaptive DPR (deterministic headless captures). */
  adaptive = true;

  constructor(private container: HTMLElement, private state: WorldState, private bus: EventBus) {
    const { tier, isMobile } = detectTier();
    state.perf.tier = tier;
    state.perf.isMobile = isMobile;
    const cfg = TIER_CFG[tier];
    state.perf.maxDpr = Math.min(window.devicePixelRatio || 1, cfg.maxDpr);
    state.perf.dpr = state.perf.maxDpr;

    this.renderer = new THREE.WebGLRenderer({
      antialias: false, // MSAA happens in the composer's HDR buffer
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      preserveDrawingBuffer: new URLSearchParams(location.search).has('test'),
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping; // done in the EffectPass
    this.renderer.info.autoReset = false;
    this.renderer.setPixelRatio(state.perf.dpr);
    container.appendChild(this.renderer.domElement);
  }

  initPost(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const cfg = TIER_CFG[this.state.perf.tier];
    this.composer = new EffectComposer(this.renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: cfg.msaa,
    });
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);
    this.bloom = new BloomEffect({
      mipmapBlur: true,
      levels: cfg.bloomLevels,
      ...NEON_BLOOM,
    });
    // AgX: highlights roll off toward white instead of skewing hue, and saturated warm light (tungsten, candle,
    // sodium) stays natural instead of turning red-orange; ?tone=aces keeps the old curve for comparison
    const aces = new URLSearchParams(location.search).get('tone') === 'aces';
    this.tone = new ToneMappingEffect({ mode: aces ? ToneMappingMode.ACES_FILMIC : ToneMappingMode.AGX });
    const vignette = new VignetteEffect({ offset: 0.28, darkness: 0.55 });
    // Grain NOT premultiplied: premultiplied noise vanishes in near-black sky, exactly where banding shows.
    const grain = new NoiseEffect({ premultiply: true, blendFunction: BlendFunction.ADD });
    grain.blendMode.opacity.value = 0.05; // premultiplied: grain scales with signal, black stays black
    const effects = cfg.smaa ? [new SMAAEffect(), this.bloom, this.tone, vignette, grain] : [this.bloom, this.tone, vignette, grain];
    const pass = new EffectPass(camera, ...effects);
    this.setInteriorBloom(this.interior);
    pass.dithering = true; // ordered dither on the final 8-bit write
    this.composer.addPass(pass);
  }

  /** Indoors the only HDR sources are flames and lamps: a higher threshold + softer bloom so brass and varnish
   *  never flare into white hotspots (the candle halo sprite carries the glow). Outdoors: the neon tuning. */
  private interior = false;
  setInteriorBloom(interior: boolean) {
    this.interior = interior;
    if (!this.bloom) return; // applied once initPost() has built the bloom
    const lm = this.bloom.luminanceMaterial;
    lm.threshold = interior ? 1.9 : NEON_BLOOM.luminanceThreshold;
    lm.smoothing = interior ? 0.7 : NEON_BLOOM.luminanceSmoothing;
    this.bloom.intensity = interior ? 0.55 : NEON_BLOOM.intensity;
  }

  setExposure(e: number) {
    this.renderer.toneMappingExposure = e;
  }

  resize() {
    this.width = this.container.clientWidth || window.innerWidth;
    this.height = this.container.clientHeight || window.innerHeight;
    this.renderer.setPixelRatio(this.state.perf.dpr);
    this.renderer.setSize(this.width, this.height, false);
    this.composer?.setSize(this.width, this.height, false);
    this.bus.emit('resize', { width: this.width, height: this.height });
  }

  get aspect() {
    return this.width / Math.max(1, this.height);
  }

  /** Reset per-frame counters (call before any pre-pass, e.g. the cabin reflection, so it is counted). */
  beginFrame() {
    this.renderer.info.reset();
  }

  render(scene: THREE.Scene, camera: THREE.Camera, dt: number) {
    if (this.state.perf.postprocessing && this.composer) this.composer.render(dt);
    else { this.renderer.render(scene, camera); this.afterPlainRender?.(); }
    this.state.perf.drawCalls = this.renderer.info.render.calls;
    this.state.perf.triangles = this.renderer.info.render.triangles;
  }

  /** FPS-triggered DPR fallback / recovery, evaluated once per second. */
  update(s: WorldState): void {
    const realDt = s.dt;
    this.frames++;
    this.acc += realDt;
    if (this.acc < 1) return;
    const fps = this.frames / this.acc;
    s.perf.fps = fps;
    s.perf.frameMs = 1000 / fps;
    this.frames = 0;
    this.acc = 0;
    if (!this.adaptive) return;
    const p = s.perf;
    if (fps < 48 && p.dpr > 0.75) {
      p.dpr = Math.max(0.75, +(p.dpr - 0.2).toFixed(2));
      this.goodStreak = 0;
      this.resize();
      this.bus.emit('quality:changed', { tier: p.tier, dpr: p.dpr });
    } else if (fps > 58.5) {
      if (++this.goodStreak >= 4 && p.dpr < p.maxDpr) {
        p.dpr = Math.min(p.maxDpr, +(p.dpr + 0.1).toFixed(2));
        this.goodStreak = 0;
        this.resize();
        this.bus.emit('quality:changed', { tier: p.tier, dpr: p.dpr });
      }
    } else this.goodStreak = 0;
  }
}
