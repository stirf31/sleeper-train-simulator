import { caldera as calderaState, terrainHeight as terrainHeightFn } from './core/terrain';
import * as THREE from 'three';
import { createWorldState, isInteriorMode, type CameraMode, type WorldState } from './types/world';
import { EventBus } from './core/EventBus';
import { U } from './core/uniforms';
import { DU } from './worlds/desert/sand';
import { BERG_CELL, bergList } from './worlds/desert/geology';
import { TRAIN } from './core/constants';
import { PerformanceSystem } from './systems/performance';
import { LightingSystem } from './systems/lighting';
import { EnvironmentSystem, CHUNK_RADIUS } from './systems/environment';
import { TrainSystem } from './systems/train';
import { CabinSystem } from './systems/cabin';
import { terrainHeight, zones as terrainZones } from './core/terrain';
import { WeatherSystem } from './systems/weather';
import { CameraSystem, PRESETS } from './systems/camera';
import { Hud } from './ui/hud';
import { installAerialChunks, hookAerial } from './shaders/aerial';
import { DirectorSystem } from './systems/director';
import { RouteMap } from './ui/routeMap';
import { curvatureAt } from './core/track';
import { JourneyDirector } from './systems/journeyDirector';
import { DesertWorld } from './worlds/desert';
import { Tokyo4500World } from './worlds/tokyo4500';
import { JourneyHud } from './ui/journeyHud';
import { loadJourneyPrefs } from './ui/journeyPrefs';
import { ReflectionSystem, CITY_LAYER } from './systems/reflections';
import { LateGlassPass, LATE_LAYER, renderLate } from './systems/glassPass';
import { cabinExport } from './dev/cabinExport';
import { windowQa } from './dev/windowQa';
import { SkyDirector, TIMES, WEATHER_PHASES } from './systems/skyDirector';
import type { WeatherPhase } from './types/world';
import { STREET_Y } from './worlds/tokyo/common';

const params = new URLSearchParams(location.search);
const TEST = params.has('test');
const container = document.getElementById('app')!;

// aerial perspective replaces three's fog chunks — before anything compiles
installAerialChunks();
const state: WorldState = createWorldState(Number(params.get('seed') ?? 1729));
if (params.has('twilight')) state.atmosphere.clock = SkyDirector.clockForTwilight(Number(params.get('twilight')));
// ?time=dusk|night|predawn|dawn|morning|<0..1> freezes the clock there; ?cycle=<s> sets the day length
if (params.has('time')) {
  const tv = params.get('time')!;
  state.atmosphere.clock = TIMES[tv] ?? (Number(tv) || 0);
  state.atmosphere.twilightRate = 0;
}
if (params.has('cycle')) state.atmosphere.clockRate = 1 / Math.max(30, Number(params.get('cycle')) || 2400);
const sky = new SkyDirector(state);
if (params.has('nostop')) queueMicrotask(() => { environment.stopsEnabled = false; });
{ // ?weather=<phase> locks a phase; tests stay on 'steady' so budgets compare like for like (?weather=auto runs the schedule)
  const wv = params.get('weather');
  if (wv && wv !== 'auto' && (WEATHER_PHASES as string[]).includes(wv)) sky.setWeather(state, wv as WeatherPhase, true);
  else if (TEST && wv !== 'auto') sky.setWeather(state, 'steady', true);
  else sky.snap(state);
}
const bus = new EventBus();
const perf = new PerformanceSystem(container, state, bus);
const renderer = perf.renderer;
const scene = new THREE.Scene();

const lighting = new LightingSystem(scene);
const environment = new EnvironmentSystem(scene, state.perf.tier, state.seed);
// the route: streamed, time- & speed-aware, with portal tunnels between worlds
const journey = new JourneyDirector(bus, state, environment.schedule, state.seed);
const tokyo = new Tokyo4500World(scene, state.perf.tier, state.seed);
if (!tokyo.root.parent) scene.add(tokyo.root);
const desert = new DesertWorld(scene, state.perf.tier, state.seed);
scene.add(desert.root);
environment.extraLights = (s, add) => { if (tokyo.visible) tokyo.collectLights(s, add); if (desert.visible) desert.collectLights(s, add); };
environment.haltInfo = (e) => { const h = desert.haltOf(e, environment.schedule); return { stop: h.kind === 'oasis', name: h.name }; };
journey.onReset = () => environment.reinit();
// boot from saved / URL prefs (?biome= ?speed= ?journey= ?dur=)
{
  const pr = loadJourneyPrefs();
  const j = state.journey;
  if (pr.startBiome) { j.startBiome = pr.startBiome; j.biome = pr.startBiome; }
  if (pr.journeyMode) j.journeyMode = pr.journeyMode;
  if (pr.trainSpeed !== undefined) j.trainSpeed = pr.trainSpeed;
  if (pr.biomeDurationsSec) Object.assign(j.biomeDurationsSec, pr.biomeDurationsSec);
}
journey.reset(state.journey.biome);
const train = new TrainSystem(scene);
const ourCarriage = train.carriages[TRAIN.ourCarriage];
lighting.skyEnvTargets.push(...train.reflective, environment.railMaterial);
const cabin = new CabinSystem(ourCarriage, renderer, state.perf.tier);

const EXPOSURE = { candle: 1.0, dim: 0.95, bright: 0.9, off: 1.0, exterior: 1.2 };   // off: properly dark (no adaptation boost)
// every light must be visible to the reflection camera's layer, or the light count (and programs) would differ
scene.traverse((o) => { if ((o as THREE.Light).isLight) { o.layers.enable(CabinSystem.LAYER); o.layers.enable(LATE_LAYER); } });
const exposureFor = (interior: boolean) => (interior ? EXPOSURE[state.cabin.lighting] : EXPOSURE.exterior);
// exposure eases like an eye adapting (instant on camera cuts, ~1.5 s after blowing out the candle)
let exposureTarget = 1, exposureNow = 1;
let weather: WeatherSystem | undefined;
const onDomain = (interior: boolean) => {
  cabin.setActive(interior);
  train.setExteriorVisible(!interior);
  weather?.setExterior(!interior);
  exposureTarget = exposureNow = exposureFor(interior); // a cut: no adaptation
  perf.setExposure(exposureNow);
  perf.setInteriorBloom(interior);
};
const initialMode = (params.get('mode') as CameraMode) in PRESETS ? (params.get('mode') as CameraMode) : 'seated';
state.camera.mode = initialMode;
const camera = new CameraSystem(renderer.domElement, ourCarriage, bus, onDomain, initialMode);
weather = new WeatherSystem(scene, state.perf.tier, camera.camera);
environment.setCamera(camera.camera);
environment.headlampZ = train.headlampZ;
weather.schedule = environment.schedule;
weather.setExterior(!isInteriorMode(initialMode));

const director = new DirectorSystem(camera, bus, state);
bus.on('gyro:toggle', async () => {
  if (camera.gyroOn) camera.disableGyro();
  else await camera.enableGyro();
  bus.emit('gyro:state', { on: camera.gyroOn });
});
bus.on('camera:request', () => director.manual());
window.addEventListener('keydown', (e) => {
  if (e.key === 'a' || e.key === 'A') bus.emit('camera:auto', { enabled: !state.camera.autoCinematic });
});
// Auto-Cinematic is on by default (passive viewing); ?auto=0 or any manual camera input turns it off.
state.camera.autoCinematic = params.get('auto') !== '0' && !TEST;
queueMicrotask(() => bus.emit('camera:auto', { enabled: state.camera.autoCinematic }));
perf.initPost(scene, camera.camera);
// hybrid SSR + box-projected city cubemap for the wet streets (history copy sits right after the scene render)
const reflections = new ReflectionSystem(state.perf.tier);
reflections.attach(perf.composer, camera.camera);
// window glass + see-through cabin pieces: drawn after the (glass-free) history copy, which they refract
const glassPass = new LateGlassPass(scene, camera.camera);
perf.composer.addPass(glassPass, 2);
perf.afterPlainRender = () => renderLate(renderer, scene, camera.camera);   // post off: no background to refract
if (state.perf.tier === 'low') {
  // phones: coarse ray march + a planar mirror of the city layer (the street itself is not mirrored)
  reflections.enablePlanar(STREET_Y);
  tokyo.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && !tokyo.wetMaterials.includes((o as THREE.Mesh).material as THREE.Material)) o.layers.enable(CITY_LAYER); });
  scene.traverse((o) => { if ((o as THREE.Light).isLight) o.layers.enable(CITY_LAYER); });
}
lighting.update(state);
lighting.refreshSkyEnv(renderer, true);
const hud = TEST ? undefined : new Hud(bus, state);
const journeyHud = new JourneyHud(bus, state);
const routeMap = new RouteMap(bus, state, environment.schedule, { curvatureAt });
// headless runs have no HUD to play the dip-to-black: cut immediately
if (TEST) bus.on('fade:request', ({ midpoint }) => midpoint());
if (params.get('candle') === 'off') state.cabin.lighting = 'off';
const lightParam = params.get('light');
if (lightParam === 'candle' || lightParam === 'dim' || lightParam === 'bright') state.cabin.lighting = lightParam;
bus.on('cabin:lighting', ({ lighting }) => {
  state.cabin.lighting = lighting;
  cabin.setLighting(lighting);
  exposureTarget = exposureFor(state.camera.interior);
  if (TEST) { exposureNow = exposureTarget; perf.setExposure(exposureNow); }
});
bus.emit('cabin:lighting', { lighting: state.cabin.lighting });
// roller blind: ?blind=0..1 (or open / half / closed); the blind eases to it
{
  const bv = params.get('blind');
  if (bv !== null) state.cabin.blind = bv === 'closed' ? 1 : bv === 'half' ? 0.5 : bv === 'open' ? 0 : Math.min(1, Math.max(0, Number(bv) || 0));
}
bus.on('cabin:blind', ({ blind }) => { state.cabin.blind = Math.min(1, Math.max(0, blind)); });
queueMicrotask(() => bus.emit('cabin:blind', { blind: state.cabin.blind }));

function resize() {
  perf.resize();
  camera.setAspect(perf.aspect);
}
// also fires on adaptive DPR changes
bus.on('resize', () => {
  reflections.setSize(perf.width * state.perf.dpr, perf.height * state.perf.dpr);
  cabin.setSize(perf.width * state.perf.dpr, perf.height * state.perf.dpr);
});
window.addEventListener('resize', resize);
resize();

// Prime the world at cruise speed so the first frame is already in motion.
state.train.velocity = state.train.cruiseVelocity;

const applyBiome = () => {
  const tk = state.journey.biome === 'tokyo4500', ds = state.journey.biome === 'desert';
  environment.setBiomeVisible(!tk && !ds);
  tokyo.visible = tk;
  desert.visible = ds;
  U.uBiome.value = state.journey.biomeBlend;
  U.uDesert.value = state.journey.desertBlend;
  U.uSnowCover.value = 1 - state.journey.desertBlend;
};
const tokyoSystem = {
  name: 'tokyo4500',
  update(s: WorldState) {
    applyBiome();
    if (tokyo.visible) tokyo.update(s, environment.schedule);
    if (desert.visible) desert.update(s, environment.schedule);
  },
};
const systems = [journey, train, environment, tokyoSystem, director, sky, lighting, camera, cabin, weather, perf];
let envClock = 0;
function step(dt: number) {
  state.dt = dt;
  state.time += dt;
  U.uTime.value = state.time;
  for (const s of systems) s.update(state);
  exposureNow += (exposureTarget - exposureNow) * (1 - Math.exp(-1.6 * dt));
  perf.setExposure(exposureNow);
  envClock += dt;
  if (envClock > 8) {
    envClock = 0;
    lighting.refreshSkyEnv(renderer);
  }
}

let reflFrame = 0;
// chunk radius per tier: fog is 100 % at 0.85 R, the far plane sits just beyond R (tight draw distance on phones)
const CHUNK_R = CHUNK_RADIUS[state.perf.tier];
U.uFogFull.value = 0.85 * CHUNK_R;
camera.setFar(CHUNK_R * 1.03);
const eyeTmp = new THREE.Vector3();
let cullOn = true, cullPortal = true;
function renderFrame(dt: number) {
  hookAerial(scene);
  const vc = camera.camera;
  U.uPxAngle.value = 2 * Math.tan(THREE.MathUtils.degToRad(vc.fov) / 2) / Math.max(1, perf.height * state.perf.dpr);
  perf.beginFrame();
  // the mirror is a quiet, dark image: on the low tier refresh it every other frame
  const reflEvery = state.perf.tier === 'low' ? 2 : 1;
  const interior = state.camera.interior;
  vc.updateMatrixWorld();
  vc.matrixWorldInverse.copy(vc.matrixWorld).invert();
  environment.cullVegetation(vc, interior && cullPortal ? cabin.portalPlanes(vc.getWorldPosition(eyeTmp)) : null, !cullOn);
  if (interior && (TEST || reflFrame++ % reflEvery === 0)) cabin.renderReflection(renderer, scene, camera.camera);
  if (interior) cabin.prerender(renderer);
  // the glass needs the history copy (its glass-free background) whenever the compartment is in view
  reflections.forceHistory = interior && state.perf.postprocessing;
  glassPass.enabled = interior;
  reflections.preRender(state, camera.camera);
  cabin.uBgOn.value = reflections.historyOn && state.perf.postprocessing ? 1 : 0;
  if (tokyo.visible) reflections.renderPlanar(renderer, scene, camera.camera);
  perf.render(scene, camera.camera, dt);
  reflections.postRender(camera.camera);
}
function frame(dt: number) {
  step(dt);
  renderFrame(dt);
  hud?.update();
  journeyHud.update();
  routeMap.update(dt);
}

// Deterministic hook for headless verification (?test): no RAF loop, frames are stepped explicitly.
const api = {
  state,
  bus,
  uniforms: U,
  /** The rendered camera (QA). */
  get camera() { return camera.camera; },
  /** Journey controls for QA (same paths the HUD uses). */
  journey: {
    speed: (v: number) => bus.emit('journey:speed', { trainSpeed: v }),
    mode: (m: 'loop' | 'continuous') => bus.emit('journey:mode', { mode: m }),
    startBiome: (b: 'hokkaido' | 'tokyo4500' | 'desert') => bus.emit('journey:start-biome', { biome: b }),
    durations: (h?: number, t?: number, ds?: number) => bus.emit('journey:durations', { hokkaido: h, tokyo4500: t, desert: ds }),
    advance: (sec: number) => bus.emit('journey:advance', { seconds: sec }),
    togglePause: () => journey.togglePause(),
    schedule: () => environment.schedule.map((e) => ({ kind: e.kind, start: Math.round(e.start), end: Math.round(e.end) })),
  },
  renderer,
  scene,
  step(n = 1, dt = 1 / 60) {
    for (let i = 0; i < n; i++) step(dt);
  },
  render() {
    renderFrame(1 / 60);
    routeMap.update(0);
    return { calls: state.perf.drawCalls, triangles: state.perf.triangles, programs: renderer.info.programs?.length ?? 0 };
  },
  /** Route map overlay (tests): toggle / query. */
  toggleMap(on?: boolean) {
    routeMap.toggle(on);
    routeMap.update(0);
    return routeMap.visible;
  },
  setAuto(on: boolean) {
    bus.emit('camera:auto', { enabled: on });
  },
  /** Anchored/event shot state for tests. */
  shot() {
    return { mode: state.camera.mode, anchor: camera.anchor?.name ?? null, auto: state.camera.autoCinematic };
  },
  setMode(mode: CameraMode) {
    bus.emit('camera:request', { mode, instant: true });
  },
  /** 'candle' | 'dim' | 'bright' | 'off' (legacy 'on' / 'lamp' mean candle). */
  setLighting(l: string) {
    const m = l === 'off' || l === 'dim' || l === 'bright' ? l : 'candle';
    bus.emit('cabin:lighting', { lighting: m });
  },
  /** Window-light ledger (outside sources lighting the compartment): id, weight, slot, colour, position. */
  beamDebug() { return cabin.beamDebug(); },
  /** Caldera debug: state + a height profile across the scenic side at the train. */
  calderaInfo() {
    const d = state.train.trackDistance;
    return { ...calderaState, d, prof: [0, 10, 30, 60, 100, 150, 300, 800, 1500, 1900, 2300].map((x) => [x, Math.round(terrainHeightFn(x, d))]),
      left: [-10, -50, -150, -400].map((x) => [x, Math.round(terrainHeightFn(x, d))]) };
  },
  /** Test: pull the exterior camera back / tilt it (camera-controls; clamped by the mode's limits). */
  camDolly(dist: number, polar: number) {
    camera.controls.dollyTo(dist, false);
    camera.controls.rotatePolarTo(polar, false);
  },
  /** Debug: the train's desert-local position and the inselbergs within ±3 cells. */
  desertInfo() {
    const u = DU.uDTrain.value, c = Math.floor(u / BERG_CELL);
    return { u: Math.round(u), bergs: bergList(c - 3, c + 3, 0, 0) };
  },
  /** Test: move the train to desert-local position u (same visit, so the dunes keep their origin). */
  desertGo(u: number) {
    state.train.trackDistance += u - DU.uDTrain.value;
    return state.train.trackDistance;
  },
  /** Debug: the billboard / screen lights uploaded for Tokyo facades (pos + reach, colour, normal + extents). */
  boards() {
    return U.uBoardPos.value.map((p, i) => ({ p: p.toArray().map((x) => +x.toFixed(1)), c: U.uBoardCol.value[i].toArray().map((x) => +x.toFixed(2)),
      e: U.uBoardExt.value[i].toArray().map((x) => +x.toFixed(2)) })).filter((b) => b.p[1] > -1e3);
  },
  /** Jump forward to `offset` metres into the next event of `kind` (tests / bookmarks). */
  jumpTo(kind: string, offset = 0) {
    const d = state.train.trackDistance;
    const e = environment.schedule.find((ev) => ev.kind === kind && ev.start > d + 5);
    if (!e) return -1;
    state.train.trackDistance = e.start + offset;
    return state.train.trackDistance;
  },
  /** Debug: reflection buffer as a data URL (tone-mapped roughly for viewing). */
  dumpReflection() {
    const rt = cabin.reflRT;
    const w = rt.width, h = rt.height;
    const buf = new Uint16Array(w * h * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = ((h - 1 - y) * w + x) * 4, o = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) {
        const v = THREE.DataUtils.fromHalfFloat(buf[i + k]);
        img.data[o + k] = Math.min(255, Math.pow(v / (1 + v), 1 / 2.2) * 255);
      }
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  },
  ...windowQa(renderer, cabin, () => camera.camera),
  ...cabinExport(renderer, scene, cabin, () => camera.camera),
  /** Vegetation review: live instances / triangles / overflow per pool. */
  vegStats() { return environment.vegetationStats; },
  /** A-B for culling: cull(false) draws every live instance; portal(false) keeps only the camera frustum. */
  setCulling(on: boolean, portal = true) { cullOn = on; cullPortal = portal; },
  /** Weather: lock a phase (snap = no easing) or pass null to resume the schedule. */
  setWeather(phase: WeatherPhase | null, snap = true) { sky.setWeather(state, phase, snap); },
  /** Clock: phase 0..1 or a name (dusk / night / predawn / dawn / morning); run = keep it advancing. */
  setClock(t: number | string, run = false) {
    state.atmosphere.clock = typeof t === 'string' ? TIMES[t] ?? 0 : t;
    state.atmosphere.twilightRate = run ? 1 / 900 : 0;
    sky.snap(state);
  },
  /** Station stop state; `nextStation` is the next unserved platform's stop mark (track m) or null. */
  stopInfo() {
    const t = state.train;
    const e = environment.schedule.find((x) => (x.kind === 'station' || x.kind === 'halt') && (x.start + x.end) / 2 + 1.8 > t.trackDistance - 1);
    return { stop: t.stop, stopAt: t.stopAt, d: t.trackDistance, v: t.velocity, dwellLeft: t.dwellLeft, accelCap: t.accelCap,
      nextStation: e ? (e.start + e.end) / 2 + 1.8 : null };
  },
  setStops(on: boolean) { environment.stopsEnabled = on; },
  /** Tunnel lamp layout of the bore being drawn (QA). */
  tunnelLamps() { return environment.tunnelLamps(); },
  /** Station events in the schedule with their variant / name (QA). */
  stations() {
    return environment.schedule.filter((e) => e.kind === 'station' || e.kind === 'halt').map((e) => (e.kind === 'halt'
      ? { start: e.start, end: e.end, ...desert.haltOf(e, environment.schedule), halt: true, romaji: desert.haltOf(e, environment.schedule).name }
      : { start: e.start, end: e.end, ...environment.stationOf(e) }));
  },
  /** Every scheduled event (QA). */
  schedule() { return environment.schedule.map((e) => ({ kind: e.kind, start: Math.round(e.start), end: Math.round(e.end) })); },
  /** Exterior light entering the compartment: gain (0 = none, QA A-B). */
  setWindowLight(k: number) { cabin.winGain = k; },
  /** Roller blind 0 (up) .. 1 (down); instant = jump there (tests). */
  setBlind(v: number, instant = false) { bus.emit('cabin:blind', { blind: v }); if (instant) cabin.snapBlind(); },
  windowLight() { return cabin.windowLightInfo; },
  /** Carriage-local point → world (QA cameras inside the compartment). */
  cabinToWorld(x: number, y: number, z: number) { const v = new THREE.Vector3(x, y, z).applyMatrix4(cabin.root.matrixWorld); return [v.x, v.y, v.z]; },
  sky() {
    const a = state.atmosphere;
    return { clock: a.clock, twilight: a.twilight, dawn: a.dawn, weather: { ...a.weather }, left: sky.remaining, snowfall: a.snowfallEffective, fog: a.fogDensity };
  },
  vegFind(key: string, k = 0) { return environment.vegetationFind(key, k); },
  /** Free exterior look (tests): camera at p looking at t, instantly. */
  lookAt(px: number, py: number, pz: number, tx: number, ty: number, tz: number) {
    // free the rig for QA shots (the mode presets clamp distance / pitch)
    const c = camera.controls;
    c.minDistance = 0; c.maxDistance = Infinity; c.minPolarAngle = 0.01; c.maxPolarAngle = Math.PI - 0.01;
    c.minAzimuthAngle = -Infinity; c.maxAzimuthAngle = Infinity;
    camera.controls.setLookAt(px, py, pz, tx, ty, tz, false);
    camera.controls.update(0);
  },
  /** Terrain height probe (tests): straight-space x, track coordinate u. */
  terrain(x: number, u: number) {
    return { h: terrainHeight(x, u), zones: JSON.parse(JSON.stringify(terrainZones)) };
  },
  setReflections(on: boolean) {
    cabin.setReflections(on);
  },
  setPost(on: boolean) {
    state.perf.postprocessing = on;
  },
};
(window as unknown as { __NS: typeof api }).__NS = api;

if (TEST) {
  perf.adaptive = false;
  api.step(2);
  api.render();
  document.body.dataset.ready = '1';
} else {
  let last = performance.now();
  renderer.setAnimationLoop((now: number) => {
    const dt = Math.min(0.1, Math.max(0.0005, (now - last) / 1000));
    last = now;
    frame(dt);
  });
}
