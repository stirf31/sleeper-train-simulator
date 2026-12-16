import * as THREE from 'three';

/**
 * Low-tier street reflector (MeshReflectorMaterial idea, 0beqz/drei-vanilla): a Reflector-style virtual camera
 * mirrored about the street plane, oblique near plane at the street (Lengyel), rendering ONLY the city layer
 * (~10 instanced batches) into a quarter-res target every other frame. The wet street adds it on top of the
 * half-res ray march, so neon and windows stay crisp on phones where SSR runs coarse.
 */
export class PlanarReflector {
  readonly rt: THREE.WebGLRenderTarget;
  /** Maps current view-space positions to the reflection texture (bias · P' · V' · camera.matrixWorld). */
  readonly texMat = new THREE.Matrix4();
  private vc = new THREE.PerspectiveCamera();
  private n = new THREE.Vector3(0, 1, 0);
  private p0 = new THREE.Vector3();
  private c = new THREE.Vector3();
  private look = new THREE.Vector3();
  private rot = new THREE.Matrix4();
  private plane = new THREE.Plane();
  private cp = new THREE.Vector4();
  private q = new THREE.Vector4();
  private frame = 0;
  private bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

  constructor(readonly layer: number, private planeY: number, scale = 0.25) {
    this.rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: true });
    this.rt.texture.name = 'NS.PlanarStreet';
    this.scale = scale;
    this.vc.layers.set(layer);
  }
  private scale: number;

  setSize(w: number, h: number) {
    this.rt.setSize(Math.max(2, Math.round(w * this.scale)), Math.max(2, Math.round(h * this.scale)));
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): boolean {
    const cam = camera.getWorldPosition(this.c);
    if (cam.y <= this.planeY + 0.05) return false;
    if ((this.frame++ & 1) === 1) return true; // refresh every other frame; the matrix still tracks the camera
    this.p0.set(cam.x, this.planeY, cam.z);
    const vc = this.vc;
    vc.position.copy(cam).sub(this.p0).reflect(this.n).add(this.p0);
    this.rot.extractRotation(camera.matrixWorld);
    this.look.set(0, 0, -1).applyMatrix4(this.rot).add(cam);
    const target = this.p0.clone().sub(this.look).reflect(this.n).negate().add(this.p0);
    vc.up.set(0, 1, 0).applyMatrix4(this.rot).reflect(this.n);
    vc.lookAt(target);
    vc.near = camera.near; vc.far = camera.far;
    vc.updateMatrixWorld();
    vc.projectionMatrix.copy(camera.projectionMatrix);
    // oblique near plane = the street, so nothing below it leaks into the mirror
    this.plane.setFromNormalAndCoplanarPoint(this.n, this.p0).applyMatrix4(vc.matrixWorldInverse);
    const cp = this.cp.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const pm = vc.projectionMatrix.elements;
    const q = this.q.set((Math.sign(cp.x) + pm[8]) / pm[0], (Math.sign(cp.y) + pm[9]) / pm[5], -1, (1 + pm[10]) / pm[14]);
    cp.multiplyScalar(2 / cp.dot(q));
    pm[2] = cp.x; pm[6] = cp.y; pm[10] = cp.z + 1 - 0.003; pm[14] = cp.w;
    vc.projectionMatrixInverse.copy(vc.projectionMatrix).invert();
    this.texMat.copy(this.bias).multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse).multiply(camera.matrixWorld);

    const prev = renderer.getRenderTarget();
    const bg = scene.background;
    scene.background = null;
    renderer.setRenderTarget(this.rt);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(scene, vc);
    renderer.setRenderTarget(prev);
    scene.background = bg;
    return true;
  }
}
