import * as THREE from 'three';
import { Pass } from 'postprocessing';

/**
 * Late layer: the compartment window glass and everything see-through that sits in front of it (candle flame, halo,
 * smoke, lamp glass) are NOT drawn by the main RenderPass. They are drawn here, after the HDR history copy, so the
 * history holds the current frame *without* the glass — a clean, glass-free background that the water drops refract
 * and the condensation haze blurs (no feedback of the glass into itself, no lag).
 *
 * The pass copies the scene colour + depth (gl_FragDepth from the composer's stable depth texture) into the output
 * buffer, then renders the late layer on top with normal depth testing. MSAA-safe: the output buffer is fully
 * rewritten each frame (three invalidates multisampled contents after each resolve).
 */
export const LATE_LAYER = 5;

export class LateGlassPass extends Pass {
  private depthTex: THREE.Texture | null = null;

  constructor(private lateScene: THREE.Scene, private cam: THREE.Camera) {
    super('NSLateGlassPass');
    this.needsSwap = true;
    this.needsDepthTexture = true;
    this.fullscreenMaterial = new THREE.ShaderMaterial({
      uniforms: { tColor: { value: null }, tDepth: { value: null } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform sampler2D tColor, tDepth; varying vec2 vUv;
        void main() { gl_FragColor = texture2D(tColor, vUv); gl_FragDepth = texture2D(tDepth, vUv).r; }`,
      depthTest: true, depthFunc: THREE.AlwaysDepth, depthWrite: true,
    });
  }

  get sceneDepth() { return this.depthTex; }

  override setDepthTexture(t: THREE.Texture) { this.depthTex = t; }

  override render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget, outputBuffer: THREE.WebGLRenderTarget) {
    const m = this.fullscreenMaterial as THREE.ShaderMaterial;
    m.uniforms.tColor.value = inputBuffer.texture;
    m.uniforms.tDepth.value = this.depthTex;
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer);
    renderer.render(this.scene, this.camera);
    renderLate(renderer, this.lateScene, this.cam);
    renderer.autoClear = auto;
  }
}

/** Draw only the late layer of `scene` into the current target (no clear, no background). */
export function renderLate(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera) {
  const mask = cam.layers.mask, bg = scene.background, auto = renderer.autoClear;
  cam.layers.set(LATE_LAYER);
  scene.background = null;
  renderer.autoClear = false;
  renderer.render(scene, cam);
  renderer.autoClear = auto;
  scene.background = bg;
  cam.layers.mask = mask;
}
