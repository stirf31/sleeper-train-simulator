# Architecture

This describes the code as it is (implemented). Proposals live in ROADMAP.md. File paths are relative to `src/`.

## 1. Shape of the program

One page, one canvas, one `THREE.Scene`, no framework. `main.ts` builds every system, wires them through a typed
event bus and a shared mutable `WorldState`, then runs `step(dt)` + `renderFrame(dt)` from `requestAnimationFrame`
(or, with `?test`, only when a test calls `__NS.step()` / `__NS.render()`).

```
              ┌──────────── EventBus (core/EventBus.ts, typed events) ─────────────┐
 UI (ui/*) ───┤ camera:request · cabin:lighting · cabin:blind · journey:* · fade:*  ├── systems
              └──────────────────────────────────────────────────────────────────────┘
 WorldState (types/world.ts)  ← each field has ONE owner (documented inline), everyone else reads
 U (core/uniforms.ts)         ← shader uniforms shared BY REFERENCE across every patched material
```

### Contracts
- `types/world.ts` — `WorldState` (train motion, atmosphere, camera, perf tier, cabin, events, journey),
  `WorldEvent` / `WorldEventKind`, `WorldSystem { name; update(state) }`. `update` must not allocate per frame.
- `core/EventBus.ts` — the only allowed event names (no ad-hoc strings).
- `core/uniforms.ts` — `U.*`: time, sky colours, moon, fog, snow cover, biome blends, spill, pools, neon, bend
  table, tunnel, mountain zones, gorge, caldera (`uCald`), wetness, etc. Materials receive these objects in
  `onBeforeCompile`, so a write to `U.x.value` reaches every program.
- `types/tokyoLighting.ts`, `types/signLibrary.ts` — locked contracts between the Tokyo sub-modules.

## 2. Update order (main.ts `systems`)

`journey → train → environment → tokyoSystem (Tokyo + desert worlds) → director → sky → lighting → camera → cabin
→ weather → perf`. Then exposure eases toward the target (`1 − exp(−1.6 dt)`), and every 8 s the sky environment
map is refreshed (`lighting.refreshSkyEnv`).

| System | File | Owns |
|---|---|---|
| JourneyDirector | systems/journeyDirector.ts | the route: streamed schedule (9 km ahead / 3 km behind), portal planning, biome swap + crossfade, skip, loop mode |
| TrainSystem | systems/train.ts, rideDynamics.ts, trainDetail.ts, trainLivery.ts | 3 carriages, velocity/distance, jerk-limited traction, station braking, spring-damper ride |
| EnvironmentSystem | systems/environment.ts (+ features, stations, bridge, granite, kit, vegetation/*) | Hokkaido ground + far ring, schedule window, set pieces, light pools, mountain/gorge/caldera zones, tunnels, poles/wires, stations, vegetation streaming + culling |
| Tokyo4500World | worlds/tokyo4500.ts + worlds/tokyo/*, worlds/tokyo4500/* | the megacity (instanced archetypes, streets, viaduct, neon, signs, ads, steam, reflections hooks) |
| DesertWorld | worlds/desert/* | dunes/sand, embankment, props, palms, halts |
| DirectorSystem | systems/director.ts | Auto-Cinematic camera choices and event shots |
| SkyDirector | systems/skyDirector.ts | clock phase (dusk→morning), weather Markov walk |
| LightingSystem | systems/lighting.ts | sky dome, hemisphere + moon lights, fog colour, palettes per biome, sky env map |
| CameraSystem | systems/camera.ts | 9 presets on camera-controls, interior ↔ exterior cuts |
| CabinSystem | systems/cabin.ts + systems/heritage/* | the compartment, interior lighting patch, window light, beams, blind, mirror, glass |
| WeatherSystem | systems/weather.ts | GPU snow layers, wind, fog density, weather clearing over set pieces |
| PerformanceSystem | systems/performance.ts | renderer, tiers, adaptive DPR, post stack |

## 3. Coordinate spaces (read this before touching any shader)

1. **Straight track space.** The line is modelled straight: `x` lateral (+x = the scenic side our window faces),
   `u` = distance along the line, `y` up (rail head = 0). Terrain, placement, lighting and every procedural
   function work in (x, u).
2. **Train-fixed world.** The train never moves; the world scrolls. Train-local straight position is
   `(x, y, z = d − u)` where `d = state.train.trackDistance`; the train travels toward −z.
3. **Floating origin.** Scrolling instance groups are offset by `d − anchor`; `anchor` rebases every
   `ORIGIN_STEP = 1024` m (core/constants.ts) to keep float32 precise. Patterns that must not swim are keyed to
   `nsXU` (x, u) or to anchored coordinates, never to world position.
4. **Bend at projection.** Curves and grades are applied only when projecting: `core/track.ts` integrates a 64-sample
   offset table (`bend`, 110 m behind to 490 m ahead) each frame from `curvatureAt(u)` / `gradeAt(u)`, and
   `BEND_GLSL` / `BEND_PROJECT` (systems/patches.ts) displace every world vertex. Varyings such as `nsWorldPos` stay
   in straight space. Carriages, cameras and CPU-placed objects use the same table (`bendAt`).
5. **CPU/GPU lockstep.** `core/terrain.ts` mirrors `TERRAIN_GLSL` + `NOISE_GLSL` (shaders/chunks.ts) with a
   bit-identical integer PCG hash, so CPU-placed trees/poles sit exactly on GPU-displaced ground. Same pattern for
   desert dunes (`worlds/desert/dunes.ts`). **Any change to one side must be made to the other.**
6. **Carriage-local** (cabin): metres, x across (+ scenic), y up (rail head 0), z along. All cabin constants in
   `systems/heritage/layout.ts` and `core/constants.ts` (`TRAIN`).

## 4. Render pipeline (per frame, `renderFrame` in main.ts)

1. `hookAerial(scene)` — aerial perspective replaces three's fog chunks (`installAerialChunks()` at boot).
2. `U.uPxAngle` = pixel angular size (used for footprint-based shader LOD).
3. Vegetation culling: frustum, plus — when inside — the window portal (`cabin.portalPlanes(eye)`).
4. Interior only: `cabin.renderReflection` (window mirror on `CabinSystem.LAYER = 1`; every other frame on low),
   `cabin.prerender` (window simulation targets).
5. `reflections.preRender` (Tokyo SSR setup), low-tier planar reflector (`CITY_LAYER = 3`) in Tokyo.
6. `perf.render` → EffectComposer (pmndrs/postprocessing, HalfFloat buffers):
   `RenderPass` → reflection history copy (`systems/reflections.ts`) → `LateGlassPass` (`LATE_LAYER = 5`: window
   glass + see-through cabin pieces drawn over the glass-free copy they refract) → one `EffectPass`
   [SMAA on medium] + Bloom (threshold 1.25) + ToneMapping (**AgX**; `?tone=aces` for ACES) + Vignette + Noise.
   Without post (`perf.afterPlainRender`) the late layer is drawn directly.
7. `reflections.postRender`.

Exposure per lighting mode: `EXPOSURE = { candle 1.0, dim 0.95, bright 0.9, off 1.0, exterior 1.2 }` (main.ts).

## 5. Material patching

Almost every material is a stock `MeshStandardMaterial` / `MeshPhysicalMaterial` patched in `onBeforeCompile`:
- `systems/patches.ts` `patchWorldMaterial(mat, { spill, pools, snowCap, fragment*, vertex*, defines, bend })` — bend,
  window spill (`ns_spill`), light pools, snow caps on up faces, wetness. Not compatible with `USE_BATCHING`.
- Ground: `buildGroundMaterial` (environment.ts) — terrain displacement, snow, rock, caldera lake, spill, glints.
- Interior: `CabinSystem.patchInterior` — window area light, key beams, candle shadows, analytic AO, fixtures.
- Each patched program sets `customProgramCacheKey` (bump it when the GLSL changes, e.g. `ns-ground-v6-*`,
  `ns-interior-v6-*`).

Shared GLSL lives in `shaders/` (chunks.ts: noise, terrain, spill, pools, snow cap; common.glsl.ts; aerial.ts;
snowGround.glsl.ts; interiorWindow.ts) and in module-local strings.

## 6. Streaming

- Schedule: `JourneyDirector.chunk(biome, seed, epoch, index)` lays out stretches deterministically
  (mulberry32 ∘ hash2); the window keeps ~9 km ahead / 3 km behind. Events are `{ kind, start, end, seed }`.
- Hokkaido ground: one corridor grid snapped to 2 m rows (`buildGroundGeometry`) + a far ring (`buildFarGeometry`,
  40 m rows) that discards where the corridor is; both displaced on the GPU.
- Vegetation: 8 m strips per band (near/mid/far), ≤ 3 strips per frame, packed instance pools, frustum + portal cull.
- Tokyo: 80 m street cells and 300 m mid/far cells, published to `worlds/tokyo4500/registry.ts`
  (sockets + light zones) for the neon/sign/ad systems.
- Stations, halts, bridges, tunnels: built when their event enters `state.events`, disposed when it leaves.

## 7. Lights

- Exterior lamps are **not** three.js lights: they are entries in `U.uPool` (12 light pools, chosen per frame in
  `environment.writePools`) evaluated analytically by patched materials. Tokyo adds 8 neon zones (`U.uNeonPos/Col`).
- Interior practicals are analytic too (`systems/heritage/lights.ts`, injected into `RE_Direct`); the scene has a
  hemisphere light, a moon directional light and the candle point light.
- Window light into the cabin: area-light form factor (`nsWinFF`), key beams through the window opening
  (`nsAperture`, `uKeyPos/uKeyCol[4]`) chosen by the light ledger (`CabinSystem.outsideLight`). See HANDOVER §5.

## 8. Test seam

`?test` → no RAF loop, `window.__NS` with deterministic `step(n, dt)`, `render()` (returns draw calls/triangles),
camera/lighting/clock/weather setters, `jumpTo(kind, offset)`, `schedule()`, `stations()`, `tunnelLamps()`,
`beamDebug()`, `calderaInfo()`, window-glass and cabin-export hooks (`dev/windowQa.ts`, `dev/cabinExport.ts`).
`body[data-ready="1"]` signals boot complete.
