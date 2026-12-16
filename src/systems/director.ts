import type { EventBus } from '../core/EventBus';
import { mulberry32 } from '../core/random';
import { isInteriorMode, type CameraMode, type WorldEvent, type WorldState, type WorldSystem } from '../types/world';
import type { AnchorShot, CameraSystem } from './camera';

/**
 * Auto-Cinematic: a patient camera operator. Default rhythm favours the compartment (the piece is about
 * being aboard), with exterior shots between. Set pieces get bespoke, once-per-event shots that are fired
 * ahead of time so the train arrives into frame:
 *   station  — on the platform as the train crawls in, then the window seat as it slides past
 *   crossing — from the roadside by the flashing signals
 *   gorge    — a drone-like vista from inside the canyon looking up at the bridge, then the window up-gorge
 *              up the gorge, then the rear shot into the tunnel mouth
 *   tunnel   — the window seat: black glass, the candle reflected
 * Any user camera input (drag, pinch, chip, key) switches Auto off; the HUD chip turns it back on.
 */

interface Step { mode: CameraMode; hold: number }

const ROTATION: Step[] = [
  { mode: 'seated', hold: 42 }, { mode: 'tracking', hold: 18 }, { mode: 'window', hold: 22 }, { mode: 'rear', hold: 16 },
  { mode: 'bed', hold: 30 }, { mode: 'wide', hold: 18 }, { mode: 'seated', hold: 36 }, { mode: 'front34', hold: 16 },
  { mode: 'freelook', hold: 20 }, { mode: 'orbit', hold: 24 },
];

export class DirectorSystem implements WorldSystem {
  readonly name = 'director';
  private t = 0;
  private hold = 6;
  private idx = 0;
  private used = new Set<string>();
  private busy?: { until: (s: WorldState) => boolean; then?: () => void };
  private rnd = mulberry32(99);
  private suppress = 0;

  constructor(private cam: CameraSystem, private bus: EventBus, private state: WorldState) {
    bus.on('camera:user', () => this.setAuto(false));
    bus.on('camera:auto', ({ enabled }) => {
      this.state.camera.autoCinematic = enabled;
      if (enabled) { this.t = 0; this.hold = 4; this.busy = undefined; }
    });
  }

  setAuto(on: boolean) {
    if (this.state.camera.autoCinematic === on) return;
    this.bus.emit('camera:auto', { enabled: on });
  }

  /** Called by main when a camera chip/key was used by the person (not by the director). */
  manual() {
    if (this.suppress > 0) return;
    this.setAuto(false);
  }

  private go(mode: CameraMode) {
    this.suppress++;
    this.bus.emit('camera:request', { mode });
    this.suppress--;
  }

  private shot(a: AnchorShot) {
    this.cam.cutTo(a);
  }

  private next(s: WorldState): number {
    // prefer a different domain from the current one most of the time, but keep interior dominant
    const step = ROTATION[this.idx % ROTATION.length];
    this.idx++;
    this.go(step.mode);
    void s;
    return step.hold * (0.85 + this.rnd() * 0.3);
  }

  private upcoming(s: WorldState, kind: string, within: number): WorldEvent | undefined {
    const d = s.train.trackDistance;
    return s.events.find((e) => e.kind === kind && e.start - d < within && e.end > d);
  }

  update(s: WorldState): void {
    if (!s.camera.autoCinematic) return;
    this.t += s.dt;
    const d = s.train.trackDistance;

    if (this.busy) {
      if (!this.busy.until(s)) return;
      const then = this.busy.then;
      this.busy = undefined;
      this.t = 0;
      if (then) { then(); return; }
      this.hold = this.next(s);
      return;
    }

    // ---- set pieces (fire ahead of arrival, once per event)
    const gorge = this.upcoming(s, 'gorge', 330);
    if (gorge && !this.used.has(`g${gorge.seed}`)) {
      this.used.add(`g${gorge.seed}`);
      const mid = (gorge.start + gorge.end) / 2;
      this.shot({ name: 'gorge-vista', x: 430, y: -150, u: mid, look: { x: 0, y: -55, u: mid - 40 }, hfov: 80 });
      this.busy = {
        until: (st) => st.train.trackDistance > mid - 30,
        then: () => {
          this.go('window');
          this.busy = { until: (st) => st.train.trackDistance > gorge.end - 120, then: () => { this.go('rear'); this.hold = 14; this.t = 0; } };
        },
      };
      return;
    }
    const tunnel = s.events.find((e) => e.kind === 'tunnel' && d > e.start + 30 && d < e.end - 60);
    if (tunnel && !this.used.has(`t${tunnel.seed}`)) {
      this.used.add(`t${tunnel.seed}`);
      this.go('seated');
      this.busy = { until: (st) => st.train.trackDistance > tunnel.end + 40 };
      return;
    }
    const station = this.upcoming(s, 'station', 330);
    if (station && !this.used.has(`s${station.seed}`)) {
      this.used.add(`s${station.seed}`);
      const mid = (station.start + station.end) / 2;
      this.shot({ name: 'platform', x: 4.0, y: 2.6, u: mid + 25, look: { x: 0, y: 2.0, z: -30 }, hfov: 58, clearance: 0.2 });
      this.busy = {
        until: (st) => st.train.trackDistance > mid + 10,
        then: () => { this.go('seated'); this.busy = { until: (st) => st.train.trackDistance > station.end + 30 }; },
      };
      return;
    }
    const crossing = this.upcoming(s, 'crossing', 260);
    if (crossing && !this.used.has(`c${crossing.seed}`)) {
      this.used.add(`c${crossing.seed}`);
      const mid = (crossing.start + crossing.end) / 2;
      this.shot({ name: 'crossing', x: 13, y: 2.2, u: mid + 9, look: { x: 0, y: 2.0, z: -20 }, hfov: 62 });
      this.busy = { until: (st) => st.train.trackDistance > mid + 60 };
      return;
    }

    if (this.t < this.hold) return;
    this.t = 0;
    // in the mountains, lean toward views that show the drop and the curves
    const here = s.events.find((e) => e.start <= d && e.end > d);
    if ((here?.kind === 'pass' || here?.kind === 'caldera') && this.rnd() < 0.5) {
      const m: CameraMode = this.rnd() < 0.5 ? 'window' : this.rnd() < 0.5 ? 'front34' : 'wide';
      this.go(m);
      this.hold = isInteriorMode(m) ? 26 : 16;
      return;
    }
    this.hold = this.next(s);
  }
}
