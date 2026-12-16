import * as THREE from 'three';
import CameraControls from 'camera-controls';
import type { EventBus } from '../core/EventBus';
import { terrainHeight, tunnel as tunnelZone } from '../core/terrain';
import { STREET_Y } from '../worlds/tokyo/common';
import { U } from '../core/uniforms';
import { bendAt } from '../core/track';
import { isInteriorMode, type CameraMode, type WorldState, type WorldSystem } from '../types/world';

CameraControls.install({
  THREE: {
    Vector2: THREE.Vector2, Vector3: THREE.Vector3, Vector4: THREE.Vector4, Quaternion: THREE.Quaternion,
    Matrix4: THREE.Matrix4, Spherical: THREE.Spherical, Box3: THREE.Box3, Sphere: THREE.Sphere,
    Raycaster: THREE.Raycaster,
  },
});

/**
 * camera-controls drives a PROXY camera (damped setLookAt transitions, swipe/drag look, pinch/wheel zoom,
 * angle clamps). The rendered camera copies the proxy each frame and, for interior modes, is carried by the
 * carriage's world matrix so the compartment sway is felt (the landscape rocks, the cabin does not).
 * Interior modes rotate in place (target 3 cm ahead, inverted rotate speeds = first-person look).
 */

interface Preset {
  pos: [number, number, number];
  look: [number, number, number];
  /** Horizontal field of view in degrees (kept constant across aspect ratios). */
  hfov: number;
  yaw?: number; // ± look range (rad) for interior
  pitch?: number;
  dist?: [number, number];
}

export const PRESETS: Record<CameraMode, Preset> = {
  seated: { pos: [0.5, 2.36, 1.32], look: [1.42, 2.36, -0.2], hfov: 84, yaw: 1.25, pitch: 0.6 },
  freelook: { pos: [-0.32, 2.62, 1.6], look: [1.1, 2.05, -1.1], hfov: 90, yaw: 2.6, pitch: 0.8 },
  bed: { pos: [-0.2, 1.98, -1.42], look: [1.42, 2.5, 0.62], hfov: 80, yaw: 1.3, pitch: 0.7 },
  window: { pos: [1.06, 2.42, 0.25], look: [2.6, 2.2, -0.2], hfov: 80, yaw: 0.8, pitch: 0.45 },
  tracking: { pos: [10.5, 2.9, 5.5], look: [0, 2.4, -2.0], hfov: 66, dist: [5, 40] },
  rear: { pos: [2.6, 5.2, 50], look: [0, 2.3, 18], hfov: 58, dist: [10, 80] },
  wide: { pos: [44, 27, -10], look: [0, 1.5, -16], hfov: 62, dist: [20, 120] },
  front34: { pos: [7.5, 3.4, -50], look: [0, 2.5, -34], hfov: 60, dist: [8, 60] },
  orbit: { pos: [17, 6.5, 11], look: [0, 2.3, 0], hfov: 62, dist: [10, 50] },
};

/** A shot fixed in the landscape (straight track space: x lateral, y height, u track coordinate). */
export interface AnchorShot {
  name: string;
  x: number;
  y: number;
  u: number;
  /** Look at a point on the train (train-local, default the middle of our carriage) or a world point. */
  look?: { x: number; y: number; u?: number; z?: number };
  hfov: number;
  /** Minimum clearance above the snow. */
  clearance?: number;
}

export class CameraSystem implements WorldSystem {
  readonly name = 'camera';
  readonly camera: THREE.PerspectiveCamera;
  readonly proxy: THREE.PerspectiveCamera;
  readonly controls: CameraControls;
  private mode: CameraMode;
  private aspect = 1;
  private carriage: THREE.Object3D;
  private tmpM = new THREE.Matrix4();
  private tmpQ = new THREE.Quaternion();
  private orbitSpeed = 0.06;
  private bv = new THREE.Vector4();
  private upAxis = new THREE.Vector3(0, 1, 0);
  private tgt = new THREE.Vector3();
  anchor?: AnchorShot;
  /** Gyro look (phones): offsets relative to the pose when enabled, smoothed. */
  private gyro = { on: false, yaw0: NaN, pitch0: NaN, yaw: 0, pitch: 0, ty: 0, tp: 0 };
  private anchorLook = new THREE.Vector3();
  private anchorLookInit = false;

  constructor(
    dom: HTMLElement,
    carriage: THREE.Object3D,
    private bus: EventBus,
    private onDomainChange: (interior: boolean) => void,
    initial: CameraMode,
  ) {
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.03, 9000);
    this.proxy = new THREE.PerspectiveCamera(60, 1, 0.03, 9000);
    this.carriage = carriage;
    this.controls = new CameraControls(this.proxy, dom);
    this.controls.smoothTime = 1.1;
    this.controls.draggingSmoothTime = 0.12;
    this.controls.dollyToCursor = false;
    this.mode = initial;
    this.applyControlStyle(initial);
    this.jump(initial);
    this.onDomainChange(isInteriorMode(initial));
    bus.on('camera:request', ({ mode, instant }) => this.request(mode, !!instant));
    this.controls.addEventListener('controlstart', () => {
      if (this.anchor) this.anchorToPreset();
      bus.emit('camera:user', {});
    });
  }

  /** Enable device-orientation look. Must be called from a user gesture (iOS permission prompt). */
  async enableGyro(): Promise<boolean> {
    const DOE = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
    if (!DOE) return false;
    try {
      if (typeof DOE.requestPermission === 'function' && (await DOE.requestPermission()) !== 'granted') return false;
    } catch {
      return false;
    }
    const g = this.gyro;
    g.on = true;
    g.yaw0 = g.pitch0 = NaN;
    window.addEventListener('deviceorientation', (e) => {
      if (!g.on || e.alpha === null || e.beta === null) return;
      const portrait = window.innerHeight >= window.innerWidth;
      const yaw = THREE.MathUtils.degToRad(e.alpha);
      const pitch = THREE.MathUtils.degToRad(portrait ? e.beta : (e.gamma ?? 0));
      if (Number.isNaN(g.yaw0)) { g.yaw0 = yaw; g.pitch0 = pitch; }
      let dy = yaw - g.yaw0;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      g.ty = THREE.MathUtils.clamp(dy, -0.6, 0.6);
      g.tp = THREE.MathUtils.clamp(pitch - g.pitch0, -0.35, 0.35);
    });
    return true;
  }

  disableGyro() {
    this.gyro.on = false;
    this.gyro.ty = this.gyro.tp = 0;
  }

  get gyroOn() {
    return this.gyro.on;
  }

  /** Cut to a landscape-anchored shot (always exterior). */
  cutTo(shot: AnchorShot, instant = false) {
    const go = () => {
      this.anchor = shot;
      this.anchorLookInit = false;
      this.mode = 'wide';
      this.applyControlStyle('wide');
      this.onDomainChange(false);
      this.bus.emit('camera:changed', { mode: this.mode, interior: false });
    };
    if (instant || !isInteriorMode(this.mode)) {
      if (instant || !this.anchor) { go(); return; }
    }
    this.bus.emit('fade:request', { durationMs: 1100, midpoint: go });
  }

  /** The user grabbed the controls during an anchored shot: hand over to an orbitable preset. */
  private anchorToPreset() {
    this.anchor = undefined;
    this.jump('tracking');
    this.mode = 'tracking';
    this.bus.emit('camera:changed', { mode: 'tracking', interior: false });
  }

  setFar(far: number) {
    for (const c of [this.camera, this.proxy]) {
      c.far = far;
      c.updateProjectionMatrix();
    }
  }

  get current(): CameraMode {
    return this.mode;
  }

  private applyControlStyle(mode: CameraMode) {
    const c = this.controls;
    const A = CameraControls.ACTION;
    const p = PRESETS[mode];
    const interior = isInteriorMode(mode);
    c.minAzimuthAngle = -Infinity;
    c.maxAzimuthAngle = Infinity;
    c.minPolarAngle = 0.05;
    c.maxPolarAngle = Math.PI - 0.05;
    if (interior) {
      c.azimuthRotateSpeed = -0.32;
      c.polarRotateSpeed = -0.32;
      c.minDistance = c.maxDistance = 0.03;
      c.minZoom = 1;
      c.maxZoom = 2.2;
      c.mouseButtons.left = A.ROTATE;
      c.mouseButtons.right = A.NONE;
      c.mouseButtons.middle = A.NONE;
      c.mouseButtons.wheel = A.ZOOM;
      c.touches.one = A.TOUCH_ROTATE;
      c.touches.two = A.TOUCH_ZOOM;
      c.touches.three = A.NONE;
    } else {
      c.azimuthRotateSpeed = 0.45;
      c.polarRotateSpeed = 0.45;
      c.minDistance = p.dist![0];
      c.maxDistance = p.dist![1];
      c.minZoom = c.maxZoom = 1;
      c.maxPolarAngle = Math.PI / 2 + 0.06;
      c.mouseButtons.left = A.ROTATE;
      c.mouseButtons.right = A.NONE;
      c.mouseButtons.middle = A.DOLLY;
      c.mouseButtons.wheel = A.DOLLY;
      c.touches.one = A.TOUCH_ROTATE;
      c.touches.two = A.TOUCH_DOLLY;
      c.touches.three = A.NONE;
    }
  }

  /** Clamp look-around to a window around the preset direction (interior only). */
  private applyLimits(mode: CameraMode) {
    const p = PRESETS[mode];
    if (!isInteriorMode(mode)) return;
    const d = new THREE.Vector3(...p.look).sub(new THREE.Vector3(...p.pos)).normalize();
    const az = Math.atan2(-d.x, -d.z);
    const pol = Math.acos(THREE.MathUtils.clamp(-d.y, -1, 1));
    this.controls.normalizeRotations();
    const cur = this.controls.azimuthAngle;
    // keep the limit window on the same 2π branch as the current angle
    const k = Math.round((cur - az) / (Math.PI * 2));
    const azb = az + k * Math.PI * 2;
    this.controls.minAzimuthAngle = azb - p.yaw!;
    this.controls.maxAzimuthAngle = azb + p.yaw!;
    this.controls.minPolarAngle = Math.max(0.15, pol - p.pitch!);
    this.controls.maxPolarAngle = Math.min(Math.PI - 0.15, pol + p.pitch!);
  }

  private lookTarget(p: Preset, interior: boolean): THREE.Vector3 {
    if (!interior) return new THREE.Vector3(...p.look);
    const pos = new THREE.Vector3(...p.pos);
    const look = new THREE.Vector3(...p.look);
    // portrait phones: the tall frustum would show mostly ceiling, so tip the gaze down a little
    const tilt: Partial<Record<CameraMode, number>> = { seated: 1, bed: 1, freelook: 0.6, window: 0.25 };
    if (this.aspect < 0.8) look.y -= (0.45 * (0.8 - this.aspect) / 0.35 + 0.1) * (tilt[this.mode] ?? 1);
    return look.sub(pos).normalize().multiplyScalar(0.03).add(pos);
  }

  private jump(mode: CameraMode) {
    const p = PRESETS[mode];
    const interior = isInteriorMode(mode);
    this.applyControlStyle(mode);
    const t = this.lookTarget(p, interior);
    this.controls.setLookAt(p.pos[0], p.pos[1], p.pos[2], t.x, t.y, t.z, false);
    this.controls.zoomTo(1, false);
    this.applyLimits(mode);
    this.updateFov();
  }

  request(mode: CameraMode, instant = false) {
    const wasAnchored = !!this.anchor;
    if (mode === this.mode && !instant && !wasAnchored) return;
    this.anchor = undefined;
    const from = wasAnchored ? 'wide' : this.mode;
    this.mode = mode;
    const crossing = isInteriorMode(from) !== isInteriorMode(mode) || wasAnchored;
    if (instant) {
      this.jump(mode);
      this.onDomainChange(isInteriorMode(mode));
      this.bus.emit('camera:changed', { mode, interior: isInteriorMode(mode) });
      return;
    }
    if (crossing) {
      // You cannot dolly through the carriage wall: dip to black and cut, like a film edit.
      this.bus.emit('fade:request', {
        durationMs: 900,
        midpoint: () => {
          this.jump(mode);
          this.onDomainChange(isInteriorMode(mode));
          this.bus.emit('camera:changed', { mode, interior: isInteriorMode(mode) });
        },
      });
      return;
    }
    const p = PRESETS[mode];
    this.applyControlStyle(mode);
    const t = this.lookTarget(p, isInteriorMode(mode));
    void this.controls.setLookAt(p.pos[0], p.pos[1], p.pos[2], t.x, t.y, t.z, true);
    this.controls.zoomTo(1, true);
    this.applyLimits(mode);
    this.bus.emit('camera:changed', { mode, interior: isInteriorMode(mode) });
  }

  setAspect(aspect: number) {
    const crossed = (aspect < 0.8) !== (this.aspect < 0.8);
    this.aspect = aspect;
    this.updateFov();
    if (crossed && isInteriorMode(this.mode)) this.jump(this.mode);
  }

  private updateFov() {
    const h = THREE.MathUtils.degToRad(PRESETS[this.mode].hfov);
    let v = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(h / 2) / this.aspect));
    v = THREE.MathUtils.clamp(v, 38, isInteriorMode(this.mode) ? 96 : 80);
    for (const c of [this.camera, this.proxy]) {
      c.aspect = this.aspect;
      c.fov = v;
      c.updateProjectionMatrix();
    }
  }

  private updateAnchored(s: WorldState) {
    const a = this.anchor!;
    const d = s.train.trackDistance;
    const cam = this.camera;
    const h = THREE.MathUtils.degToRad(a.hfov);
    cam.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(h / 2) / this.aspect)), 30, 80);
    cam.zoom = 1;
    const z = d - a.u;
    const ground = (U.uBiome.value > 0.5 ? STREET_Y : terrainHeight(a.x, a.u)) + (a.clearance ?? 1.6);
    const b = bendAt(z, this.bv);
    cam.position.set(a.x + b.x, Math.max(a.y, ground) + b.y, z);
    // look target: a point on the train (bent like the train) or a fixed world point; eased like a camera operator
    const L = a.look ?? { x: 0, y: 2.3, z: 0 };
    const lz = L.u !== undefined ? d - L.u : (L.z ?? 0);
    const lb = bendAt(lz, this.bv);
    this.tgt.set(L.x + lb.x, L.y + lb.y, lz);
    if (!this.anchorLookInit) { this.anchorLook.copy(this.tgt); this.anchorLookInit = true; }
    else this.anchorLook.lerp(this.tgt, 1 - Math.exp(-2.2 * s.dt));
    cam.lookAt(this.anchorLook);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    s.camera.mode = this.mode;
    s.camera.interior = false;
    s.camera.transitioning = false;
  }

  update(s: WorldState): void {
    if (this.anchor) { this.updateAnchored(s); return; }
    const interior = isInteriorMode(this.mode);
    if (this.mode === 'orbit' && !this.controls.currentAction) {
      this.controls.rotate(this.orbitSpeed * s.dt, 0, false);
    }
    s.camera.transitioning = this.controls.update(s.dt);
    s.camera.mode = this.mode;
    s.camera.interior = interior;

    const cam = this.camera;
    cam.position.copy(this.proxy.position);
    cam.quaternion.copy(this.proxy.quaternion);
    cam.zoom = this.proxy.zoom;
    if (interior) {
      // carried by the carriage (sway, roll, micro-vibration)
      this.carriage.updateWorldMatrix(true, false);
      this.tmpM.copy(this.carriage.matrixWorld);
      cam.position.applyMatrix4(this.tmpM);
      this.tmpQ.setFromRotationMatrix(this.tmpM);
      cam.quaternion.premultiply(this.tmpQ);
      // gyro look: small head turns on top of the chosen view
      const g = this.gyro;
      const k = 1 - Math.exp(-6 * s.dt);
      g.yaw += (g.ty - g.yaw) * k;
      g.pitch += (g.tp - g.pitch) * k;
      if (Math.abs(g.yaw) + Math.abs(g.pitch) > 1e-4) {
        cam.rotateOnWorldAxis(this.upAxis, g.yaw);
        cam.rotateX(g.pitch);
      }
    } else {
      // camera car / handheld: very slight float, and never below the snow
      const t = s.time;
      cam.position.x += Math.sin(t * 0.37) * 0.025;
      cam.position.y += Math.sin(t * 0.29 + 1.2) * 0.02;
      const camU = s.train.trackDistance - cam.position.z;
      if (tunnelZone.end > tunnelZone.start && camU > tunnelZone.start - 1 && camU < tunnelZone.end + 1) {
        // inside a bore: keep the camera within the arch (it would otherwise sit in solid rock)
        cam.position.x = THREE.MathUtils.clamp(cam.position.x, -3.2, 3.2);
        cam.position.y = THREE.MathUtils.clamp(cam.position.y, 0.8, 5.8);
      } else {
        // Hokkaido: stay above the terrain; Tokyo 4500: the ground is the street 14 m below the viaduct
        const ground = (U.uBiome.value > 0.5 ? STREET_Y : terrainHeight(cam.position.x, camU)) + 0.6;
        if (cam.position.y < ground) cam.position.y = ground;
      }
      // the camera car and its target ride the curve like everything else
      this.controls.getTarget(this.tgt);
      const bt = bendAt(this.tgt.z, this.bv);
      this.tgt.x += bt.x; this.tgt.y += bt.y;
      const bc = bendAt(cam.position.z, this.bv);
      cam.position.x += bc.x; cam.position.y += bc.y;
      const roll = cam.quaternion.clone();
      cam.lookAt(this.tgt);
      void roll;
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}
