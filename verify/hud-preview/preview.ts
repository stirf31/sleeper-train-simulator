// Scratch preview of the journey drawer + route map with a MOCK director (HUD QA only; not shipped).
import { EventBus } from '../../src/core/EventBus';
import { createWorldState, type WorldEvent, type WorldEventKind } from '../../src/types/world';
import { Hud } from '../../src/ui/hud';
import { RouteMap } from '../../src/ui/routeMap';
import { JourneyHud } from '../../src/ui/journeyHud';
import { loadJourneyPrefs } from '../../src/ui/journeyPrefs';

const state = createWorldState();
const bus = new EventBus();
const j = state.journey;
const prefs = loadJourneyPrefs();
Object.assign(j, prefs);
if (prefs.startBiome) { j.biome = prefs.startBiome; j.biomeBlend = j.biome === 'tokyo4500' ? 1 : 0; }
const schedule: WorldEvent[] = [];
const TK: WorldEventKind[] = ['avenue', 'canyon', 'shuto', 'canyon', 'canal', 'avenue', 'arcology', 'bay'];
const HK: WorldEventKind[] = ['forest', 'open', 'station', 'forest', 'tunnel', 'chalet', 'pass', 'gorge'];
let tail = 0, idx = 0;
function fill() {
  const d = state.train.trackDistance;
  while (tail < d + 11000) {
    const ks = j.biome === 'tokyo4500' ? TK : HK;
    const k = ks[idx++ % ks.length];
    const len = 400 + ((idx * 977) % 900);
    schedule.push({ kind: k, start: tail, end: tail + len, seed: idx }); tail += len;
  }
  while (schedule.length > 1 && schedule[0].end < d - 4000) schedule.shift();
}
bus.on('journey:speed', ({ trainSpeed }) => { j.trainSpeed = trainSpeed; });
bus.on('journey:mode', ({ mode }) => { j.journeyMode = mode; });
bus.on('journey:durations', (d) => { if (d.hokkaido) j.biomeDurationsSec.hokkaido = d.hokkaido; if (d.tokyo4500) j.biomeDurationsSec.tokyo4500 = d.tokyo4500; });
bus.on('journey:advance', ({ seconds }) => { j.biomeElapsedSec += seconds; });
bus.on('journey:start-biome', ({ biome }) => { j.startBiome = biome; bus.emit('fade:request', { durationMs: 800, midpoint: () => { j.biome = biome; j.biomeElapsedSec = 0; schedule.length = 0; tail = state.train.trackDistance - 3000; fill(); bus.emit('journey:biome', { biome }); } }); });
state.camera.autoCinematic = true;
new Hud(bus, state);
const map = new RouteMap(bus, state, schedule, { curvatureAt: (u) => 0.0006 * Math.sin(u / 900) });
const jh = new JourneyHud(bus, state);
document.getElementById('app')!.addEventListener('pointerdown', () => { state.camera.autoCinematic = false; });
let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  state.dt = dt; state.time += dt;
  const tr = state.train;
  tr.velocity += (tr.cruiseVelocity * j.trainSpeed - tr.velocity) * (1 - Math.exp(-0.5 * dt));
  tr.trackDistance += tr.velocity * dt;
  if (tr.velocity > 0.5) j.biomeElapsedSec += dt;
  const left = j.biomeDurationsSec[j.biome] - j.biomeElapsedSec;
  if (j.journeyMode === 'continuous' && !Number.isFinite(j.portalStart) && left < 160) {
    const at = tr.trackDistance + 3000;
    const i = schedule.findIndex((e) => e.end > at); schedule.length = i + 1; schedule[i].end = at; tail = at;
    schedule.push({ kind: 'portal', start: at, end: at + 1250, seed: 1 }); tail = at + 1250;
    j.portalStart = at; j.portalEnd = at + 1250;
  }
  if (Number.isFinite(j.portalStart)) {
    j.portalProgress = Math.max(0, Math.min(1, (tr.trackDistance - j.portalStart) / 1250));
    if (tr.trackDistance > j.portalEnd + 50) { j.portalStart = j.portalEnd = NaN; j.portalProgress = 0; j.biome = j.biome === 'hokkaido' ? 'tokyo4500' : 'hokkaido'; j.biomeElapsedSec = 0; idx = 0; }
  }
  fill();
  jh.update(); map.update(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
(window as unknown as Record<string, unknown>).__P = { state, bus, jh, map };
