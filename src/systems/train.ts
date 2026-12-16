import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TRAIN, carriageCenterZ } from '../core/constants';
import { makeInteriorWindowMaterial, windowPlane } from '../shaders/interiorWindow';
import { patchWorldMaterial } from './patches';
import { patchWet } from './reflections';
import { bellows, bogie, goldTrim, roofKit, skirts, steps, underfloor } from './trainDetail';
import { applyLivery } from './trainLivery';
import { bendAt, curvatureAt } from '../core/track';
import { CarriageRide } from './rideDynamics';
import type { WorldState, WorldSystem } from '../types/world';

/**
 * Exterior sleeper carriages + train motion (velocity, distance, sway, roll, micro-vibration, rail joints).
 * Carriage i is a Group; the cabin system parents the compartment into `carriages[TRAIN.ourCarriage]` so the
 * interior inherits exactly the same sway as the shell.
 *
 * Lit windows: one merged plane mesh per carriage with a parallax "room box" fragment shader adapted from
 * three-fenestra's imRoomBoxUV (ray from the eye exits a virtual box behind the glass; the exit face picks
 * back wall / side wall / floor / ceiling), with procedural rooms instead of a photo atlas, warm tungsten
 * lamp falloff, per-window curtains/blinds/occupancy from a hash, and a Fresnel sky sheen on the glass.
 */

const HW = TRAIN.halfWidth;


function bodyProfile(): THREE.Shape {
  const s = new THREE.Shape();
  const y0 = TRAIN.bodyBottom, ySide = 3.58, yRoof = TRAIN.roofTop;
  s.moveTo(-HW + 0.07, y0);
  s.lineTo(HW - 0.07, y0);
  s.quadraticCurveTo(HW, y0 + 0.05, HW, y0 + 0.55);
  s.lineTo(HW, ySide);
  s.bezierCurveTo(HW, ySide + 0.35, HW * 0.55, yRoof, 0, yRoof);
  s.bezierCurveTo(-HW * 0.55, yRoof, -HW, ySide + 0.35, -HW, ySide);
  s.lineTo(-HW, y0 + 0.55);
  s.quadraticCurveTo(-HW, y0 + 0.05, -HW + 0.07, y0);
  return s;
}

export class TrainSystem implements WorldSystem {
  readonly name = 'train';
  readonly root = new THREE.Group();
  readonly carriages: THREE.Group[] = [];
  /** Exterior-only meshes (hidden from inside our compartment to save draws / avoid occlusion). */
  readonly exterior: THREE.Object3D[] = [];
  readonly windowMaterial: THREE.ShaderMaterial;
  private phase: number[] = [];
  private bv = new THREE.Vector4();
  /** Materials that should reflect the sky (wired to LightingSystem.skyEnvTargets). */
  readonly reflective: THREE.Material[] = [];

  constructor(scene: THREE.Scene) {
    this.root.name = 'train';
    scene.add(this.root);

    const L = TRAIN.carriageLength;
    const body = new THREE.ExtrudeGeometry(bodyProfile(), { depth: L, bevelEnabled: false, curveSegments: 10 });
    body.translate(0, 0, -L / 2);

    // lacquered panels: in the rain they bead and mirror the city (SSR + box-projected fallback)
    const bodyMat = patchWet(patchWorldMaterial(new THREE.MeshPhysicalMaterial({
      color: '#12352e', roughness: 0.42, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 1.0,
    }), { pools: true, bend: false }), { kind: 'panel', roughness: 0.16 });
    applyLivery(bodyMat);
    const roofMat = patchWorldMaterial(new THREE.MeshStandardMaterial({ color: '#2f3236', roughness: 0.7 }), {
      snowCap: 0.95, spill: false, bend: false,
    });
    const goldMat = new THREE.MeshStandardMaterial({ color: '#c49a55', roughness: 0.3, metalness: 1, envMapIntensity: 1.4 });
    const darkMat = patchWorldMaterial(new THREE.MeshStandardMaterial({ color: '#111214', roughness: 0.8, metalness: 0.3 }), {
      snowCap: 0.35, spill: true, bend: false,
    });

    this.reflective.push(bodyMat, goldMat);
    // Roof cap (separate so it can carry snow) — a thin shell following the upper profile.
    const roofShape = new THREE.Shape();
    roofShape.moveTo(HW + 0.015, 3.6);
    roofShape.bezierCurveTo(HW + 0.015, 3.98, HW * 0.56, TRAIN.roofTop + 0.04, 0, TRAIN.roofTop + 0.04);
    roofShape.bezierCurveTo(-HW * 0.56, TRAIN.roofTop + 0.04, -HW - 0.015, 3.98, -HW - 0.015, 3.6);
    roofShape.lineTo(-HW + 0.02, 3.6);
    roofShape.bezierCurveTo(-HW, 3.95, -HW * 0.55, TRAIN.roofTop - 0.01, 0, TRAIN.roofTop - 0.01);
    roofShape.bezierCurveTo(HW * 0.55, TRAIN.roofTop - 0.01, HW, 3.95, HW - 0.02, 3.6);
    roofShape.closePath();
    const roof = new THREE.ExtrudeGeometry(roofShape, { depth: L - 0.2, bevelEnabled: false, curveSegments: 10 });
    roof.translate(0, 0, -(L - 0.2) / 2);
    // roof equipment (air-con units with fan grilles, vents, an antenna) shares the roof mesh, so it carries snow
    const roofAll = mergeGeometries([roof, ...roofKit()])!;

    // Gold lining: two pinstripes each side + window-belt.
    const stripes: THREE.BufferGeometry[] = [];
    for (const sx of [1, -1]) for (const y of [1.72, 1.78, 3.28]) {
      const b = new THREE.BoxGeometry(0.012, y === 3.28 ? 0.05 : 0.025, L - 0.3);
      b.translate(sx * (HW + 0.004), y, 0);
      stripes.push(b);
    }

    // Underframe: skirts between the bogies, detailed bogies, underfloor equipment, door steps; bellows last
    // (dropped on the last carriage). All merged into the carriage's dark running-gear mesh: no extra draws.
    const under: THREE.BufferGeometry[] = [...skirts(), ...bogie(-7.3), ...bogie(7.3), ...underfloor(), ...steps()];
    under.push(mergeGeometries(bellows())!);
    // gold window surrounds + door grab-rails (merged with the pinstripes)
    const trimWins: { side: number; z: number; w: number; h: number; cy: number }[] = [];
    for (let k = -TRAIN.compartmentsPerSide; k <= TRAIN.compartmentsPerSide; k++) {
      trimWins.push({ side: 1, z: k * TRAIN.compartmentPitch, w: TRAIN.scenicWindow.width, h: TRAIN.scenicWindow.height, cy: TRAIN.scenicWindow.centerY });
    }
    for (let k = -3; k <= 3; k++) trimWins.push({ side: -1, z: k * TRAIN.corridorPitch, w: TRAIN.corridorWindow.width, h: TRAIN.corridorWindow.height, cy: TRAIN.corridorWindow.centerY });
    stripes.push(...goldTrim(trimWins));

    // Window frames (dark surrounds slightly proud of the body) and lit glass planes.
    const frames: THREE.BufferGeometry[] = [];
    const glass: THREE.BufferGeometry[] = [];
    let id = 0;
    const ourId = TRAIN.ourCarriage * 100 + 2; // scenic window k=0 of our carriage
    const addWindow = (side: number, z: number, w: number, h: number, cy: number, wid: number) => {
      const f = new THREE.BoxGeometry(0.03, h + 0.14, w + 0.14);
      f.translate(side * (HW + 0.006), cy, z);
      frames.push(f);
      glass.push(windowPlane(w, h, new THREE.Vector3(side * (HW + 0.024), cy, z), side > 0 ? 'px' : 'nx', wid, side > 0 ? 0 : 1));
    };

    this.windowMaterial = makeInteriorWindowMaterial(false, ourId, false);

    for (let c = 0; c < TRAIN.count; c++) {
      const group = new THREE.Group();
      group.name = `carriage-${c}`;
      group.position.z = carriageCenterZ(c);
      frames.length = 0;
      glass.length = 0;
      const sc = TRAIN.scenicWindow, co = TRAIN.corridorWindow;
      for (let k = -TRAIN.compartmentsPerSide; k <= TRAIN.compartmentsPerSide; k++) {
        id = c * 100 + k + 2;
        addWindow(1, k * TRAIN.compartmentPitch, sc.width, sc.height, sc.centerY, id);
      }
      for (let k = -3; k <= 3; k++) addWindow(-1, k * TRAIN.corridorPitch, co.width, co.height, co.centerY, c * 100 + 50 + k);
      // doors at each end, both sides
      for (const sx of [1, -1]) for (const dz of [-L / 2 + 0.9, L / 2 - 0.9]) {
        const d = new THREE.BoxGeometry(0.02, 2.3, 0.92);
        d.translate(sx * (HW + 0.004), 2.2, dz);
        frames.push(d);
      }
      if (c === TRAIN.count - 1) {
        // red tail lamps on the last carriage
        const tl = mergeGeometries([-1.0, 1.0].map((x) => new THREE.CircleGeometry(0.11, 16).translate(x, 1.45, L / 2 + 0.02)))!;
        group.add(new THREE.Mesh(tl, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.05, 0.03).multiplyScalar(8) })));
      }
      if (c === 0) {
        // observation-lounge nose on the lead carriage: a lofted, rounded cap with a wraparound window band
        const nose = this.buildNose(L);
        group.add(new THREE.Mesh(nose.body, bodyMat), new THREE.Mesh(nose.glass, this.windowMaterial), new THREE.Mesh(nose.lamp, nose.lampMat));
      }
      const meshes = [
        new THREE.Mesh(body, bodyMat),
        new THREE.Mesh(roofAll, roofMat),
        new THREE.Mesh(mergeGeometries(stripes), goldMat),
        new THREE.Mesh(mergeGeometries(c < TRAIN.count - 1 ? under : under.slice(0, -1)), darkMat),
        new THREE.Mesh(mergeGeometries(frames), darkMat),
        new THREE.Mesh(mergeGeometries(glass), this.windowMaterial),
      ];
      for (const m of meshes) {
        group.add(m);
        this.exterior.push(m);
      }
      this.root.add(group);
      this.carriages.push(group);
      this.phase.push(c * 1.7);
    }
  }

  /** Loft the body profile forward, shrinking and lowering it to a rounded nose. */
  private buildNose(L: number) {
    const prof = bodyProfile().getPoints(10);
    const rings = 10, len = 3.2;
    const pos: number[] = [], idx: number[] = [];
    for (let r = 0; r <= rings; r++) {
      const t = r / rings;
      const sx = Math.sqrt(Math.max(0.0001, 1 - t * t * 0.82));
      const sy = 1 - 0.18 * t * t;
      for (const p of prof) {
        const y = TRAIN.bodyBottom + (p.y - TRAIN.bodyBottom) * sy;
        pos.push(p.x * sx, y, -L / 2 - t * len);
      }
    }
    const n = prof.length;
    for (let r = 0; r < rings; r++) for (let i = 0; i < n - 1; i++) {
      const a = r * n + i, b = a + 1, c = a + n, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
    // close the tip
    const tip = pos.length / 3;
    pos.push(0, TRAIN.bodyBottom + 1.4, -L / 2 - len - 0.05);
    for (let i = 0; i < n - 1; i++) idx.push(rings * n + i, rings * n + i + 1, tip);
    const body = new THREE.BufferGeometry();
    body.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    body.setIndex(idx);
    body.computeVertexNormals();
    // panoramic lounge glass across the front and two side panes (station-hall style warm interior)
    const glass = mergeGeometries([
      windowPlane(1.9, 0.95, new THREE.Vector3(0, 2.55, -L / 2 - len + 0.55), 'nz', 777, 3),
      windowPlane(1.6, 0.95, new THREE.Vector3(HW - 0.3, 2.55, -L / 2 - 1.3), 'px', 778, 3),
      windowPlane(1.6, 0.95, new THREE.Vector3(-HW + 0.3, 2.55, -L / 2 - 1.3), 'nx', 779, 3),
    ].map((g) => { g.rotateX(0); return g; }));
    // the side panes follow the tapering hull
    const gp = glass.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < gp.count; i++) {
      const z = gp.getZ(i);
      const t = THREE.MathUtils.clamp((-L / 2 - z) / len, 0, 1);
      const sx = Math.sqrt(Math.max(0.0001, 1 - t * t * 0.82));
      if (Math.abs(gp.getX(i)) > 0.5) gp.setX(i, Math.sign(gp.getX(i)) * (HW * sx + 0.01));
      else gp.setZ(i, -L / 2 - len * 0.83);
    }
    const lamp = new THREE.CircleGeometry(0.16, 20).rotateY(Math.PI).translate(0, 1.55, -L / 2 - len * 0.93);
    const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.92, 0.78).multiplyScalar(16), side: THREE.DoubleSide });
    return { body, glass, lamp, lampMat };
  }

  /** Train-local z of the headlamp (for the light pools it throws on the track ahead). */
  get headlampZ() {
    return carriageCenterZ(0) - TRAIN.carriageLength / 2 - 3.2;
  }

  setExteriorVisible(v: boolean) {
    for (const m of this.exterior) m.visible = v;
  }

  private rides: CarriageRide[] = [];
  private accel = 0;
  private lastD = Number.NaN;

  update(s: WorldState): void {
    const tr = s.train;
    const dt = s.dt;
    // eased, never a jump: ≤ 3.0 m/s² up / 3.5 m/s² down, exponential settle (τ ≈ 1.25 s); pause coasts to a stop
    // station stop: never faster than the constant-deceleration profile v = √(2·a·x) to the stop mark, so the train
    // comes to rest exactly there (if the stop appears too late the brake is capped at 2.5 m/s² and it runs on a bit)
    const stopping = Number.isFinite(tr.stopAt);
    const x = stopping ? tr.stopAt - tr.trackDistance : Infinity;
    const v0 = tr.velocity;
    // cruise: ease toward the set speed (τ ≈ 1.25 s), ≤ the traction cap up / 3.5 m/s² down
    let aWant = dt > 0 ? THREE.MathUtils.clamp((tr.cruiseVelocity - v0) * (1 - Math.exp(-0.8 * dt)) / dt, -3.5, tr.accelCap) : 0;
    let J = 0.8 * Math.max(1, s.journey.trainSpeed);                  // jerk limit (m/s³): traction / brake build-up
    if (stopping) {
      // station stop: track a target speed for the distance to go — the service-brake curve √(2·b·x), softened over
      // the last 6 m so the brake is eased off as a driver does (no stop lurch) — with a 0.6 s tracking lag
      const vT = x > 0.6 ? Math.sqrt(2 * tr.brake * (x - 0.6)) * (0.5 + 0.5 * THREE.MathUtils.smoothstep(x, 0.6, 6)) + 0.3 : Math.max(0, x) / 2;
      if (vT < v0 + 0.5) { aWant = Math.min(aWant, THREE.MathUtils.clamp((vT - v0) / 0.6, -1.6 * tr.brake, tr.accelCap)); J = 1.2 * Math.max(1, s.journey.trainSpeed); }
      // the last 60 cm: creep in with the speed proportional to the distance left (exponential approach, τ 2 s) —
      // the train settles onto the mark without passing it
      if (x < 0.6) { aWant = THREE.MathUtils.clamp((Math.max(0, x) / 2 - v0) / 0.3, -1.6 * tr.brake, 0.3); J = 2; }
    }
    // jerk-limited: traction and brakes build up and release over about a second, so nothing is a jolt
    this.accel += THREE.MathUtils.clamp(aWant - this.accel, -J * dt, J * dt);
    tr.velocity = Math.max(0, v0 + this.accel * dt);
    if (stopping && x < 0.012 && tr.velocity < 0.015) { tr.velocity = 0; this.accel = 0; }   // the last creep dies away
    if (tr.velocity === 0 && this.accel < 0) this.accel = 0;
    tr.trackDistance += tr.velocity * dt;
    if (stopping && tr.velocity === 0 && Math.abs(x) < 0.03) tr.trackDistance = tr.stopAt;
    const d = tr.trackDistance;
    const dPrev = Number.isFinite(this.lastD) ? this.lastD : d;
    this.lastD = d;
    const aLong = dt > 0 ? (tr.velocity - v0) / dt : 0;

    // carriage bodies on their springs, driven by the track under their bogies (rideDynamics.ts)
    while (this.rides.length < this.carriages.length) this.rides.push(new CarriageRide());
    for (let c = 0; c < this.carriages.length; c++) {
      const g = this.carriages[c];
      const zc = carriageCenterZ(c);
      const ride = this.rides[c].update(dt, dPrev - zc, d - zc, tr.velocity, aLong, curvatureAt);
      // follow the curve: offset / heading / pitch of the line at this carriage's centre, plus the body's own motion
      const b = bendAt(zc, this.bv);
      g.position.set(b.x + ride.sway, b.y + ride.heave + ride.vib, zc);
      g.rotation.set(b.w + ride.pitch, -b.z + ride.yaw, ride.roll, 'YXZ');
      if (c === 0) { tr.sway = ride.sway; tr.roll = ride.roll; tr.vibration = ride.heave + ride.vib; }
    }
  }
}
