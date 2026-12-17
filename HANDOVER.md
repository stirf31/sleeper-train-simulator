# Northern Sleeper — Technical Handover

Snapshot: **v0.1.0, 2026-12-16** (bundle `dist/assets/index-DRukBwJS.js`, identical to the last live build).
Audience: a senior graphics engineer (or coding agent) with no access to the conversation that produced this code.

How to read this file: §1–§2 orient you, §3–§7 describe the systems, §8 is how to test, §9–§11 are history and
what must not be broken, §12 is what to do next. Everything here is **implemented** unless marked
**(proposed)**. Exact numbers and per-phase detail are in `STATE.md` and `docs/STATE-history.md` (the engineering
log kept during development; trust its numbers over this summary if they ever disagree).

---

## 1. What it is

A browser real-time piece: you ride a heritage sleeper compartment at night while three procedural worlds stream past —
Hokkaido winter, the Desert Sand Sea, and Tokyo in the year 4500 — joined by 1250 m granite portal tunnels in which
the world swap happens in darkness. It is primarily a **mood piece**: the warm, intimate cabin against cold, moving
exterior light is the point. Passive by default (Auto-Cinematic camera), fully controllable through the HUD.

Stack: TypeScript 5.9 (strict), three.js r187 (`three@0.187.0`), `postprocessing@6.39.6`, `camera-controls@3.1.2`,
Vite 7.3. No runtime framework, no server. ~25.7 k lines of TypeScript in 129 files under `src/`.

## 2. Directory structure

```
index.html               entry page (#app container)
src/main.ts              composition root: systems, event wiring, loop, URL params, window.__NS test API
src/core/                EventBus, uniforms (U), terrain CPU mirror, track (curvature, cant, bend table), random, constants
src/types/               world.ts (WorldState, events, systems), tokyoLighting.ts, signLibrary.ts (locked contracts)
src/shaders/             chunks.ts (noise, terrain, spill, pools, snow cap), common.glsl.ts, aerial.ts (sky + aerial
                         perspective), snowGround.glsl.ts, interiorWindow.ts (fake interiors behind lit windows)
src/systems/             one file per system (see ARCHITECTURE.md §2) + heritage/ (cabin) + vegetation/
src/worlds/desert/       Desert Sand Sea
src/worlds/tokyo*/       Tokyo 4500 (tokyo/ = shared city pieces, tokyo4500/ = archetypes, neon, signs, ads)
src/ui/                  HUD, journey drawer, route map, prefs
src/dev/                 dev-only previews and QA hooks (cabin export, window QA) — previews are not in the app bundle
public/kit/              generated kit geometry (JSON, base64) + kit material atlases (WebP)
tools/blender/           Blender (bpy) scripts that generate public/kit/*.json
tools/textures/          Python generator for public/kit/*.webp
scripts/build.mjs        production build (Vite; esbuild fallback); build-tokyo.mjs dev preview bundle
verify/                  headless QA (Python Playwright): verify.py, golden.py, per-feature folders, session/
tests/                   Node QA (tests/verify-tokyo-snow.mjs + tests/lib/harness.mjs)
docs/                    adr/, screenshots/, SIGN_RENDERING_RULES.md, STATE-history.md
STATE.md                 engineering log (compact, newest sections near the bottom)
```

## 3. Architecture summary

See ARCHITECTURE.md for the full picture. Essentials:

- **Composition root** `src/main.ts`: builds `PerformanceSystem` (renderer), `LightingSystem`, `EnvironmentSystem`,
  `JourneyDirector`, `Tokyo4500World`, `DesertWorld`, `TrainSystem`, `CabinSystem`, `CameraSystem`,
  `WeatherSystem`, `DirectorSystem`, `SkyDirector`, the HUDs; update order
  `journey → train → environment → tokyo/desert → director → sky → lighting → camera → cabin → weather → perf`.
- **State + events**: `WorldState` (`types/world.ts`, one owner per field) and `EventBus` (`core/EventBus.ts`).
- **Shared uniforms** `U` (`core/uniforms.ts`) are handed by reference to every patched material.
- **Time**: `step(dt)` with `dt` from `requestAnimationFrame` (clamped by the loop); time-based easing uses
  `1 − exp(−k·dt)` (frame-rate independent). Ride dynamics integrate in fixed 1/240 substeps **along distance**
  (`systems/rideDynamics.ts`), so motion does not depend on frame rate. With `?test` the loop does not run; tests
  call `__NS.step(frames, dt)`.
- **Coordinates**: straight track space (x lateral, u along), train fixed at the origin with the world scrolling,
  floating origin every 1024 m, curves/grades applied only at projection by a bend table (`core/track.ts`,
  `BEND_GLSL`). CPU and GPU terrain functions are bit-identical (`core/terrain.ts` ↔ `shaders/chunks.ts`).

## 4. Worlds and environment

### 4.1 Journey and biome transitions — `systems/journeyDirector.ts`
- Cycle Hokkaido → Desert → Tokyo 4500 → Hokkaido (`NEXT_BIOME`, types/world.ts). Default chapter lengths: Hokkaido
  300 s, Tokyo 600 s, Desert 420 s; speed multiplier 0–2.5 (pause = 0). Prefs persist in localStorage
  `ns.journey.v1`; URL `?biome= ?speed= ?journey=loop ?dur=h,t,d`.
- The schedule is streamed in chunks `chunk(biome, seed, epoch, index)`: deterministic, never repeating.
- **Portal** (kind `portal`, 1250 m, constant curvature 1/520 so neither mouth is visible from the core) is planned
  only ≥ 3000 m ahead (beyond 100 % fog) and ≤ 180 s before the chapter deadline. The swap happens at the core
  (progress 0.5, `tunnelFactor` > 0.98); `journey.biomeBlend` (Tokyo) / `journey.desertBlend` crossfade over portal
  progress 0.34–0.66, all in darkness. `U.uBiome`, `U.uDesert`, `U.uSnowCover = 1 − desertBlend` follow.
- Skip: `journey:skip { to: 'sight' | 'tunnel' }` lands 300 m / 200 m before the next sight or tunnel behind a 1.2 s
  dip to black, never past a portal. Loop mode re-plans portals away.

### 4.2 Hokkaido — `systems/environment.ts` (+ features, stations, bridge, granite, vegetation)
- **Ground**: one GPU-displaced corridor grid (`buildGroundGeometry`: columns dense near the track, 20 m out to
  1.9 km, 45 m beyond; 2 m rows snapped so vertices never swim) + a far ring (`buildFarGeometry`, 40 m rows, columns
  ≤ 110 m) out to the chunk radius (3400 / 2600 / 1900 m by tier). Both use `buildGroundMaterial` (MeshPhysical,
  patched): snow with drift normals, sastrugi, ripples, footprint-faded glints, velvet sheen, blue hollows
  (`shaders/snowGround.glsl.ts`); ballast; matte rock on steep faces; caldera lake ice/water; window spill; light
  pools; bowl mist.
- **Terrain** `ns_terrain` / `terrainHeight`: banks, mid/far fbm, mountain zones (`uMtn[4]`, from
  pass/foothills/gorge/Hokkaido-tunnel events), ridged far ring (|x| > 480 m, 380–720 m), tunnel hills (`uTunnel`),
  gorge (`uGorge`, currently unscheduled), **caldera** (`uCald`, see 4.3).
- **Route** in the mountains (`MOUNTAINS`): foothills 700 → caldera 1800 → forest 280 → tunnel 760 → foothills 750 →
  forest 800 (lengths × 0.85–1.2 per chunk). Lowland chunks lay out forest / open / chalet / crossing / station /
  tunnel with a station every 2.5–4 km.
- **Set pieces** (`features.ts`): chalets, crossings, tunnel portals and lamp layout (`tunnelLampLayout`), poles and
  wires. **Stations** (`stations.ts`): variants A (whistle-stop), B (staffed), C (passing loop + railcar), 16
  fictional names, JR-Hokkaido-style signboards; 4 draws each; kit pieces for coping, tactile tiles, fences, lamps,
  benches when `public/kit/rail-near.json` has loaded.
- **Granite tunnels** (`granite.ts`): stone lining and dressed portals, window spill on the bore, matte stone with
  damp streaks.
- **Vegetation** (`vegetation/*`): Ezo spruce, birch, oak (focal), rime larch, shrubs, grass; ecological placement
  (`placement.ts`, route context from `environment.ecoAt`); 15 instanced pools in near/mid/far bands; one material
  program; LOD crossfade by dither; frustum + window-portal culling.
- **Gorge + arch bridge** (`bridge.ts`): fully implemented but **no longer scheduled** (removed from `MOUNTAINS` at
  the owner's request, Dec 2026). Code, `gorge` event kind, director shot and route-map label remain.

### 4.3 The caldera lake (Lake Mashū-inspired)
- `ns_caldera` / `calderaH` (lockstep GLSL/TS): ellipse centred at x = 790 (scenic side), semi-axes 660 (x) × 950 (u),
  centre `calderaCentre(e)` = 100 m behind mid-event; flat lake at y = −95, inner walls rising to an even rim
  (far rim +115…+210, near rim −14 so the line looks down over it), gullies, outer flank; lava-dome island and a broad
  stratovolcano (`ns_calderaPeaks`). Shelf blend `smoothstep(12, 45, x)` leaves the line and the left side untouched.
  `uCald = (centre u, active)` switches on within 5.2 km of the centre.
- Lake shading (`nsCal` varying): wind-packed snow on the ice, swept grey ice (roughness 0.32), pressure ridges, thin
  new ice and a dark open lead with ripples around the island; painted snow-dusted woods and rock bands on the walls;
  mist pooled below the rim. Weather clears the air near the caldera.

### 4.4 Desert Sand Sea — `worlds/desert/*`
- Dunes `ns_duneH` / `duneHeight` (lockstep): transverse ridges λ 150 m with slip faces, crossing generation, draa on
  the horizon; banded lattice sand grid (`sand.ts`) with ripples, grain glints, rim glow; stone embankment; 132 kV
  pylon line with beacons; date palms (`palm.ts`); halts (`halt.ts`: oasis stops, whistle halts); sand fences (kit).
- No snow, no flakes, dry glass, dust haze; star field with a second faint layer and a Milky Way (lighting.ts).

### 4.5 Tokyo 4500 — `worlds/tokyo4500.ts`, `worlds/tokyo/*`, `worlds/tokyo4500/*`
- Instanced archetypes (`archetypes.ts`: deco-arcology, zakkyo-pencil, brutalist-mega, glass-monolith, energy-pylon,
  infrastructure, capsule-stack, temple-podium; `archetypesTokyo.ts`: present-day mansions, offices, shophouses,
  pencil buildings), one surface material (`surface.ts`), street-front blocks (`blocks.ts`, 80 m cells), mid/far
  layer (`midfar.ts`, 300 m cells), kitbash greebles, thermal streets with slush/black ice (`streets.ts`), the train's
  viaduct with Blender-kit parapets and lamps (`worlds/tokyo/viaduct.ts`), steam (`systems/steam.ts`).
- Neon (`neonSystem.ts`, `neonShaders.ts`, `neonAtlas.ts`, kinetic installations), sign library (`signs/*`, 49
  original designs, one draw for all signs; rules in docs/SIGN_RENDERING_RULES.md), large-format ads and billboards
  (`megaAds.ts`, `megaArt.ts`, `megaMascot.ts`; 13 fictional campaigns, mostly animated), registry hand-off
  (`registry.ts`).
- Reflections (`systems/reflections.ts`): hybrid SSR from the previous frame + box-projected cubemap (`cityEnv.ts`);
  low tier uses a planar reflector (`planarReflector.ts`) of the city layer.
- Same snow front as Hokkaido, denser; streets slushy-wet (`U.uWet`).

### 4.6 Sky, atmosphere, weather
- `skyDirector.ts`: clock 0..1 (dusk 0 → night 0.16 → pre-dawn 0.56 → dawn 0.74 → morning 0.88, default 40 min cycle);
  weather Markov walk clear/light/steady/heavy/blizzard with multipliers for snow, wind, fog, cloud.
- `lighting.ts`: palettes per biome and twilight, sky dome (`SKY_FRAG`: stars in the sky frame, moon, afterglow,
  dawn glow), hemisphere + moon lights, sky env map for exterior lacquer and rails.
- `shaders/aerial.ts`: one function for night sky and aerial perspective (Bruneton-style, simplified), replaces
  three's fog chunks. Fog density from weather (`weather.ts`), 100 % at 0.85 × chunk radius.
- Desert geology (Dec 2026, `worlds/desert/geology.ts`): inselbergs (granite domes, sandstone buttes) in the
  ground height, CPU/GPU lockstep (`tests/desert/lockstep.py`); gravel plains on flats and round each foot; rock and
  gravel use the sand shader's Journey terms with their own albedo / grain normal.
- Tokyo facade realism (Dec 2026, `worlds/tokyo4500/tkdetail.ts`): per-building age → streaks, rust, repairs,
  fading; per-building variety (tone, podium, window proportions, occupancy); more room types and sill plants;
  billboards / screens light facing facades (U.uBoardPos/Col/Ext, NeonLights.uploadBoards). `?tkfx=` toggles.
- Two-layer atmosphere (Dec 2026, ADR 0008): the haze is weighted by the mean air density along the view ray
  (exponential in height, scale 250 m, closed form) so valleys thicken and peaks clear; a ground-mist layer
  (`U.uMist`: density, ceiling y −2, 3 m fall-off above, 25 m deep) is integrated exactly and lit like the low sky
  (moon corona, dawn, city glow). Hokkaido mist = radiation fog: builds through the night, thickest pre-dawn, burns
  off after dawn, only in clear/light calm weather, none in bores, faded out near the caldera (the lake keeps its
  own bowl mist). Tokyo: thin humid street haze + in-scatter from the 4 nearest neon zones (`U.uGlowPos/Col`,
  closed-form single scattering). Desert: haze weighting only (clean air). Profiles in `weather.updateAtmosphere`.
  `?atmo=off` restores the old fog for A/B; `?mist= ?tkmist= ?hazeH= ?tone= ?neon=` tune it.
- `weather.ts`: instanced GPU snow (world, near, bokeh, slipstream/wake layers), wind gusts, clearing over the
  caldera/gorge, desert dust.

## 5. Train, cameras, cabin

### 5.1 Train — `systems/train.ts`, `rideDynamics.ts`, `core/track.ts`
- Cruise 19 m/s × journey speed; acceleration ≤ 3.0 m/s², braking ≤ 3.5 m/s², jerk-limited (J = 0.8·max(1, speed)).
- Station stops (`environment.stationStop`): braking curve √(2b(x − 0.6)) into a 60 cm proportional creep; rests on
  the mark (platform centre + 1.8 m), dwell 28 s. Variants B/C and oasis halts stop; A/whistle halts pass.
- Track shape: `curvatureAt(u)` is a smooth partition of unity over neighbouring events (220 m transitions);
  `cantAt` = 75 % of equilibrium cant at 19 m/s.
- `CarriageRide`: per-carriage spring-damper body on two bogies fed by track-fixed irregularities (heave, pitch,
  roll, sway, yaw), fixed 1/240 substeps along distance; resets on jumps > 50 m.
- Exterior carriages: lacquered teal + gold livery in the shader (`trainLivery.ts`), lit parallax-room windows
  (`shaders/interiorWindow.ts`), extra detail merged (`trainDetail.ts`).

### 5.2 Cameras — `systems/camera.ts`, `systems/director.ts`
- Interior: `seated`, `bed`, `window` (at the glass), `freelook` — rotate-in-place first person, carried by the
  carriage matrix (you feel the ride). Exterior: `tracking`, `rear`, `wide`, `front34`, `orbit`.
- Interior ↔ exterior is a cut (dip to black); exposure snaps on cuts, eases otherwise.
- Auto-Cinematic (`director.ts`) chooses modes with a calm rhythm and fires event shots (platform, crossing, tunnel).

### 5.3 Cabin geometry and materials — `systems/cabin.ts`, `systems/heritage/*`
- All constants in `heritage/layout.ts`; shell (walnut walls, burl panels, rounded window reveal with gasket),
  props (vanity, mirror, bed, table, candle), procedural textures (`heritage/textures.ts`, `systems/textures.ts`:
  burl walnut, fabrics), PBR materials (`heritage/materials.ts`: clearcoated wood, brushed brass, fabrics).
- Lighting modes candle / dim (default) / bright / off; 2000 / 2650 / 3150 K, eased ~0.6 s; analytic fixtures in
  `heritage/lights.ts` (`RE_Direct` injection), one bounce per lit fixture (`nsFixBounce`), analytic AO
  (`nsCabinAO`), candle self-shadow and table/sill occlusion.
- Roller blind (`state.cabin.blind`, key B): fabric plane + brass bar; the shader passes 6 % through the fabric.
- Window glass on the late layer (`systems/glassPass.ts`, `heritage/glassMaterial.ts`): refraction through
  simulated water beads (`heritage/windowSim.ts` CPU + `windowSimGpu.ts` GPU), haze, frost, rim, cabin mirror.

### 5.4 Exterior → interior window light (the signature effect)
Implemented in `CabinSystem.patchInterior` (GLSL) and `CabinSystem.outsideLight` (CPU):
- **Area light**: exact Lambert polygon form factor of the visible glass (`nsWinFF`), split at the shaded point's
  height: below = street/snow radiance (`uWinSnow`), above = sky (`uWinSky`), blind section = `uBlindL`; bounce floor
  `uWinBounce`. Radiance comes from the live sky, moon, cloud, dawn glow; dark-adaptation gain at night; lamps-out mode
  keeps the room genuinely dark (OFF_DARK 0.22).
- **Key beams** (moving window-shaped patches on ceiling, walls, furniture): up to 4 sources on desktop / 3 on low
  (`uKeyPos[4]`, `uKeyCol[4]`), each evaluated with `nsAperture` (rounded window opening SDF, penumbra from source
  size × distance behind the glass, frosted bottom band, blind, table occlusion), inverse-square-like falloff
  r²/(r²+d²) with a smooth window, through `RE_Direct`.
- **Light ledger** (Dec 2026, fixes popping): every candidate source — lamp pools `U.uPool` and Tokyo signs (from
  `calmNeon`, true colour softened 30 % toward a cool/warm pair) — keyed to its place on the line, kept until its
  weight is below visibility. Selection with hysteresis (incumbent ×1.35; nearest lamp in a bore), K−1 chosen so
  one slot is always free for the light fading out; fades driven by **distance travelled** (3 m; 1 m in a bore) with
  a slow 0.6 s time floor outside bores only; brightness soft-compressed `0.75·l/(l+0.35)`, total ≤ 0.8. Lamps also
  add a faint spatial glow to the window wash before/after their patch. Debug: `?lightdebug` overlay,
  `__NS.beamDebug()`.
- **Tunnels**: sodium service lamps every 52 m with a triple cluster near each end (`tunnelLampLayout`); in a bore the
  beam hands over purely by distance, so a stopped train holds its light and the rhythm scales with speed.
- **Exterior side of the same idea**: every lit compartment window of the train throws light onto snow, trees,
  platforms, flakes (`ns_spill`, `SPILL_GLSL` in shaders/chunks.ts: per-window rectangular area emitters, exact form
  factor, per-window occupancy/curtain/tint hashes matching the glass; our own window follows the cabin lighting and
  blind via `uOurSpill`, `uOurBlind`).

### 5.5 Reflections, shadows, indirect light — what exists
- No shadow maps anywhere. Shadows are analytic (candle vs table/rect/sphere occluders, window aperture, AO).
- Reflections: cabin window mirror (virtual camera on `CabinSystem.LAYER`), Tokyo SSR + cubemap (+ planar on low),
  sky env map for exterior metal/lacquer, baked cabin env map (scaled down to 6 % with all lamps off).
- Indirect: analytic (window bounce floor, fixture bounce, warm bounce, fill) — calibrated against Blender Cycles
  renders (`verify/gt/`, fitted `uTermK`).

### 5.6 Tone mapping, exposure, fog, post
- AgX tone mapping (`?tone=aces` for ACES), HalfFloat buffers, Bloom threshold 1.25 / smoothing 0.55 / intensity
  0.85 / radius 0.68 (levels 7/5/4 by tier), vignette, grain; SMAA on medium; MSAA 4× on high.
- Exposure per cabin mode (main.ts `EXPOSURE`), eased like an eye adapting; instant on camera cuts.

## 6. Performance

- **Budget**: ≤ 140 draw calls in every view (current maxima from `verify/verify.py`: desktop seated 125–136, mobile
  seated 111–112). Triangles: desktop up to ~0.7–1.0 M, mobile ~0.2–0.47 M.
- **Tiers** (`performance.ts` `TIER_CFG`): high (DPR ≤ 2, MSAA 4, bloom 7 levels), medium (DPR ≤ 1.5, SMAA, 5),
  low (DPR 1, 4 levels). Auto-detected (mobile UA / pointer / cores), `?quality=` overrides. Adaptive DPR drops and
  recovers with measured FPS.
- **Techniques**: instancing everywhere (vegetation pools, Tokyo batches, signs in one draw, ads in 3 draws, desert
  props), merged geometry per set piece, frustum + window-portal culling of vegetation, footprint-based shader LOD
  (`U.uPxAngle`), dithered LOD crossfades, low-tier lean city (`CityCfg.lean`), reflection mirror at half rate on low,
  geometry kits cached as promises, texture arrays for kit materials (512 px high / 256 px low).
- **Memory/disposal**: stations, halts, bridges and per-event set pieces are disposed when their event leaves
  `state.events`; streamed instance pools recycle slots (no growth); Tokyo cells publish/retire through the registry.
- **Bottlenecks** (as measured headless — real-GPU frame times have never been measured): fragment cost of the
  ground and interior patches (many analytic terms), Tokyo SSR on high, vegetation triangle counts in dense forest,
  the window simulation (+3 draws per tick, ~0.2 ms CPU).

## 7. Custom GLSL — where to find what

| Topic | Location |
|---|---|
| PCG hash, value noise, fbm, ridged | `shaders/chunks.ts` `NOISE_GLSL` (CPU mirror `core/terrain.ts`) |
| Terrain + caldera + gorge + tunnel hill | `shaders/chunks.ts` `TERRAIN_GLSL` |
| Window spill from the train | `shaders/chunks.ts` `SPILL_GLSL` (`ns_spill`) |
| Light pools | `shaders/chunks.ts` `POOLS_GLSL` (`ns_pools`) |
| Snow cap on up faces | `shaders/chunks.ts` (`ns_snowCap`) |
| Ground snow | `shaders/snowGround.glsl.ts` |
| Sky + aerial perspective | `shaders/aerial.ts`, `systems/lighting.ts` `SKY_FRAG` |
| Fake interiors behind windows | `shaders/interiorWindow.ts` |
| Bend at projection | `core/track.ts` `BEND_GLSL`, `systems/patches.ts` `BEND_PROJECT` |
| Interior lighting, window area light, beams | `systems/cabin.ts` `patchInterior` |
| Window glass | `systems/heritage/glassMaterial.ts` |
| Granite | `systems/granite.ts` |
| Kit materials (triplanar texture arrays) | `systems/kit.ts` |
| Tokyo surfaces / neon / signs / ads | `worlds/tokyo4500/{surface,neonShaders,megaAds}.ts`, `signs/shaders.ts` |
| Dunes and sand | `worlds/desert/{dunes,sand}.ts` |
| Vegetation | `systems/vegetation/material.ts` |

## 8. Build, run, test

```bash
npm ci && npm run typecheck && npm run build     # dist/ is static
npm run dev                                      # Vite dev server
python3 verify/verify.py                         # desktop + mobile boot, errors, shader diagnostics, budgets → PASS/FAIL
python3 verify/golden.py                         # docs/screenshots baseline
node tests/verify-tokyo-snow.mjs                 # Tokyo snow/neon/portal QA (needs `npx playwright` or a local install)
```
- QA runs Chrome headless with SwiftShader; set `$CHROME` if Chrome is not at `/usr/bin/google-chrome`, `NS_ROOT`
  to point scripts at another checkout. Python: `pip install playwright pillow numpy`.
- `?test` mode: deterministic stepping via `window.__NS` (see main.ts `api`). Useful calls: `step(n, dt)`, `render()`,
  `setMode`, `setLighting`, `setBlind`, `setClock(name|0..1)`, `setWeather(phase)`, `setStops(bool)`,
  `jumpTo(kind, offset)`, `schedule()`, `stations()`, `tunnelLamps()`, `beamDebug()`, `calderaInfo()`,
  `journey.startBiome(b)`, `vegStats()`, `setCulling(on, portal)`.
- Feature QA folders: `verify/glass`, `snow`, `veg`, `spill`, `ride`, `tk` (Tokyo), `desert`, `signs`, `gt` (Blender
  Cycles ground truth; needs `pip install bpy`), `session` (caldera, mountains, window-light ledger scripts).
- Regenerating assets: `python3 tools/blender/tokyo_viaduct.py` / `rail_near.py` (bpy) → `public/kit/*.json`;
  `python3 tools/textures/kitmaterials.py` → `public/kit/*.webp`.

## 9. Development history (decisions and their reasons)

Full chronology: CHANGELOG.md, STATE.md, docs/STATE-history.md. Load-bearing decisions (ADRs in docs/adr/):
1. **Train fixed, world scrolls, bend at projection** — float precision, trivial procedural placement in straight
   space, and the cabin stays level while the train visibly snakes (ADR 0001).
2. **Bit-identical CPU/GPU noise** — CPU-placed instances must sit exactly on GPU terrain (ADR 0002).
3. **No external assets; everything procedural** — no licensing risk, tiny download; the Blender kits are generated
   by scripts in this repo (ADR 0003).
4. **Analytic lighting instead of shadow maps / dynamic lights** — dozens of exterior lights at constant cost, and a
   cabin calibrated against Cycles (ADR 0004).
5. **Exterior light enters the cabin as soft area light + a few moving key beams with a ledger** — the signature
   effect; nothing may pop (ADR 0005).
6. **Portal swaps in darkness** — worlds change only where nothing is visible (ADR 0006).
7. **Draw-call budget 140 on every tier** (ADR 0007).
7b. **Height-aware fog in closed form, not volumetrics** — mist and layered haze at 0 draws (ADR 0008).
8. Removed at the owner's request and not to be re-added without asking: train sound module (Dec 2026), the gorge +
   bridge set piece and the second mountain pass (replaced by the caldera lake and foothills/forest), the glacier, a
   berth night light, the window sill + brass nosing.

Bugs found and fixed (selection; see CHANGELOG): sign z-fighting (open-rim cases + polygon offset), curvature steps
causing a 'clip down' in the ride, window-spill dark trapezoid at our own window, glossy plastic rock (roughness 0.38 →
0.86–0.94), saw-tooth gorge walls (55 m → 20 m columns, slower wall-foot noise), wood-grain stripes on rock (two
lookups instead of blended coordinates), window-light popping (two-slot overwrite → light ledger), Tokyo low-tier draw
calls over budget (lean city), kit textures (KTX2 tool unavailable → WebP).

## 10. Visual identity — preserve these (they are intentional, not defects)

- **Warm inside, cold outside.** Tungsten 2000–3150 K cabin against blue-hour/moonlit exterior. Never neutralise it.
- **The cabin is dark and intimate.** Lamps-out is genuinely dark (room ≈ 3–6/255); no ambient lift, no washed blacks,
  bloom only on emitters above 1.25.
- **Moving exterior light** — soft window light that follows the sky and the street, plus window-shaped patches that
  glide across ceiling, walls, bed and table, warm from sodium lamps, cool/true-coloured from signs, never popping.
- **Tunnel rhythm** — mostly single sodium lamps, a triple cluster near each end, darkness at the mouths; the beam
  pulses through the compartment purely by distance travelled.
- **Hokkaido** — crisp blue-white snow with glints, dark spruce, Shōwa-era stations, a frozen caldera lake with mist,
  matte rock. **Tokyo** — snowbound neon megacity at night, wet streets, calm (not strobing) light in the cabin.
  **Desert** — moonlit dunes, slip faces, dust haze, a dense star field and Milky Way.
- **Speed and scale** — the ride dynamics, rail joints, spill sliding over snow, parallax of near kit pieces.
- **Window glass** — beads, melt runners, frost on the bottom rail, haze; dry in the desert.

## 11. Known issues
See KNOWN_ISSUES.md (with reproduction steps).

## 12. Future development
See ROADMAP.md (prioritised). Short version: split the two oversize files (`environment.ts`, `cabin.ts`) without
behaviour change; add real-GPU performance capture; finish the window-light items (curtain/bed/mullion occlusion,
material-specific response); skyline impostors/HLOD for Tokyo; make QA tooling cross-platform.
