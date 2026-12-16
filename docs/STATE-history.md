# Northern Sleeper — STATE

_Last cycle: 2026-12-14 · Phase 3 (Premium Polish) + Phase 2 feedback round — **DoD PASSED**. All three phases complete._

## Phase status
- Phase 4 (six upgrades: ridged terrain, physical sky, snow, glass, granite tunnel, route map): **done**

| Phase | Status | Gate |
|---|---|---|
| 1 Visual Prototype | ✅ done | `tsc` clean · build clean · headless render: 0 console errors, 0 shader diagnostics, `gl.getError()==0` · warm/cold contrast + falling snow confirmed in screenshots |
| 2 Atmosphere Upgrade | ✅ done | window reflections verified in tunnel + forest · chalets/station/crossing/tunnel pass with lit parallax windows and light pools · banding: longest 8-bit plateau 5 px at night (was 88) · 0 errors / 0 shader diagnostics · mobile ≤ 70 calls |
| 3 Premium Polish | ✅ done | 9 presets + 4 event shots tested end-to-end on the real loop (verify/ui.py) · Auto-Cinematic verified (verify/director.py) · mobile ≤ 60 calls in every scene incl. gorge/tunnel · 0 errors / 0 shader diags · banding ≤ 7 px plateaus |

## Phase 4 — six integrated upgrades (done)
1. **Ridged 3D mountains.** Strip "cards" removed. Far-terrain ring mesh: same `ns_terrain` as the corridor, which now adds a
   domain-warped ridged multifractal (`1-|n|`, quintic Perlin with integer PCG hash, 5 octaves, gain 2.07, weight clamp 1.7)
   beyond |x|>480 m (smoothstep 480→1500), amplitude 520–1250 m. Valley carved by that smoothstep around the track.
   Ring grid: x geometric (30 m ×1.08 up to 260 m), z rows uniform **40 m**, snapped to 40 m (no swimming), sits 2.5 m under the
   corridor and discards inside it; skirt drops 600 m between 0.90 R and 1.02 R. Rock where `worldNormal.y < 0.55–0.75`
   (smoothstep): wet granite/basalt (albedo 0.045–0.085, roughness 0.38, strata + joint normal relief ×4).
   Chunk radius R = 3400 / 2600 / 1900 m (high/med/low); fog reaches 100 % at **0.85 R** (`uFogFull`), `camera.far = 1.03 R`.
2. **Sky.** `src/shaders/aerial.ts`: one `ns_sky(dir)` used by the dome AND by fog (Three's fog chunks replaced globally), so
   fully-fogged ridges equal the sky behind them. Bruneton coefficients: Rayleigh (5.802, 13.558, 33.1)e-6, ozone
   (0.650, 1.881, 0.085)e-6, Cornette–Shanks Mie g = 0.8, Kasten–Young airmass. Stars: 210-cell integer-hash field,
   p = 0.045, magnitude −1.5…6.5 via inverse CDF, blackbody colour by temperature, extinction exp(−0.3(am−1)),
   airmass-scaled scintillation, fwidth PSF. `atmosphere.tunnelFactor` (damped, rate 3/s) scales moon, hemisphere,
   `scene.environmentIntensity`, sky and fog to a 0.01 floor; other compartments' spill → 0 in a tunnel (`uOtherSpill`).
3. **Snow.** Ground is MeshPhysicalMaterial (clearcoat on crests, off on low tier). Glints: 2.5 cm integer-hash cells
   (14 % crystals), jittered facet normal, half-vector lobes for moon (exp 1600 × N·L, so 0 in shadow), our window (900) and
   4 nearest lamps (900); fade 18→70 m. SSS: #1b3554 fill on moon-averted snow, warm translucency where tungsten reaches.
   Falling snow: bokeh layer (260/160/90, soft rimmed discs, 0.2–3.4 m) + slipstream in the vertex shader (hull push 1.2 m,
   lift 0.45, curl-noise wake decaying over 45 m behind the tail, scaled by train velocity/19).
4. **Window glass.** `depthWrite:false`, `renderOrder 5` (after opaque & snow, before flame 7 / smoke 8). Two integer-hash
   layers (26 & 48 cells/m): wind-smeared impact → six-armed crystal → melt → bead that slides down-and-back leaving a wet
   streak; lens beads show an inverted sky + candle pin-point; crusted bank at the rail and corners. Everything outside is
   scaled by light actually present (open sky or candle), so it vanishes when the candle is out in a tunnel.
5. **Granite tunnel** (`src/systems/granite.ts`, `buildTunnel`): one mesh, 34-segment arch profile, coursed blocks
   (0.84 m paired courses, 0.75–1.35 m lengths, stagger, splits), 3.2 cm recessed mortar, 5.5 cm chamfer, chipped edges,
   per-stone tone/iron stain/grain, damp band + seepage streaks (roughness → 0.16), soot crown, voussoir portals.
6. **Route map** (`src/ui/routeMap.ts`): `.ns-map-btn` / `M`, hidden by default, panel is pointer-events:none so drags
   pass through. Curvature integrated every 40 m, −4 km…+10 km, biome tint, dashed tunnels, next 4 landmarks with distance.

### Benchmarks (Phase 4, headless SwiftShader — CPU rasteriser, absolute FPS not representative of a phone GPU)
| scenario | desktop calls | mobile calls |
|---|---|---|
| close window, pass / gorge | 52 / 55 | 48 / 51 |
| glacier vista / wide | ≤ 56 | 29 / 44 |
| tunnel candle on / off | 66 / 68 | 57 / 59 |
| route map open | 53 | 41 |
| max over phase-3 regression suite | 69 | 60 (< 130) |
Tunnel mean frame luma (0–255): candle ON 8.6, OFF **0.07** (desktop); 6.5 / 0.09 (mobile). Console errors 0, GLSL
diagnostics 0, glError 0. Real-loop UI test passes (all chips, Candle, Auto, drag, HUD). `verify/phase4.py` runs all of it.

### Bugs found by the loop this round
- Aerial uniforms redefined in materials that already declared `uMoonDir`/`uSkyZenith` → renamed to `uAer*`.
- Degenerate `smoothstep(0,0,x)` in the glass life-cycle filled whole cells → radii clamped and gated.
- Candle-off tunnel still lit by neighbouring compartments and self-lit frost → `uOtherSpill`, light-scaled frost.
- Film grain lifted pure black → premultiplied grain.
- Route map stayed blank in test mode (only redrawn in RAF loop) → redrawn from `api.render()`.

## Phase 2 feedback round (applied with Phase 3)

Work was split across two background agents (interior; arch-bridge module) while the lead built the curving line, the mountain biomes, the gorge and the director.

- **Interior lighting:** lantern, both sconces and the headboard candle removed. A single pillar candle in a brass chamberstick on the table is the only light (0.9 cd, flicker), with analytic shadowing by the table top, sill and teapot. **Candle chip / `L`** blows it out (smoke wisp + fading wick ember) or relights it; exposure eases like an eye adapting (on 1.0, off 1.45). `?candle=off` starts dark.
- **Interior realism:** proper pillows (domed faces, pinched seams, head dent) + velvet cushion; thick quilted duvet with turn-down that rolls over a rounded mattress; walnut wainscot with mouldings, silk damask walls, vaulted ceiling with ribs, panelled doors, refined armchair, books, a woodblock print, a yukata on a hook, slippers. New moiré-free linen weave.
- **Curving line:** bent-world rendering (`core/track.ts`): curvature + grade per biome, integrated every frame into a 64-sample offset table (lateral, vertical, heading, pitch) applied to every world vertex (`BEND_GLSL`), to carriages (yaw/pitch + superelevation), exterior cameras and track-hugging snow. The moon (and so moonlight inside the cabin) swings as the heading changes.
- **Mountain biomes, gradual transitions:** foothills → a sinuous pass on a mountainside (cliff above on the corridor side, a valley falling away below the window) → **the great gorge** → a long tunnel → pass → foothills, then lowlands again. Terrain blends over ~300 m; bare stratified rock where slopes are too steep for snow; trees avoid cliffs. The mountains recur every 5–8 lowland segments.
- **The gorge:** ~760 m wide, ~300 m deep, sheer stratified walls, a river on its floor, narrowing upstream into a **glacier** tongue (glossy ice, crevasses, moonlight glints) and an icefall under the ridges. The snow stops and the air clears over it so the far ice is visible.
- **The bridge** (`systems/bridge.ts`, agent-built): steel deck-arch with leaning lattice ribs, braced spandrel bents, tall concrete approach piers and abutments founded on the real canyon walls, red aviation lamps; ~41k tris, 3 draws.
- **Pitch-black tunnels:** no lamps anywhere; inside a bore sky, fog and lights go to zero and the body stops reflecting sky. Only the train's windows light the walls and the candle is mirrored in the black glass.

## Phase 3 — what was built

- **Auto-Cinematic director** (`systems/director.ts`, default ON, **Auto chip / `A`**): cozy interior-weighted rotation with timed holds; event shots fired ahead of arrival — *platform* (camera on the platform as the train crawls in), *crossing roadside*, *gorge vista* (drone-like, inside the canyon broadside to the arch as the train crosses) → window up-gorge → rear into the tunnel mouth, *tunnel* → window seat. Any drag/pinch/chip/key switches Auto off.
- **Anchored shots** in the camera system (fixed in the landscape, bent with the line, eased operator look, terrain clearance), interior↔exterior cuts via dip-to-black.
- **Observation-lounge nose** on the lead car (lofted rounded cap, wraparound lit glass) with a **headlamp** throwing light pools along the track.
- **Mobile:** per-mode portrait framing; optional **Tilt** chip (gyro look; iOS permission prompt; motion sensors are blocked inside the claude.ai preview frame, works self-hosted); low tier refreshes the window mirror every other frame; coarser far terrain columns on medium/low.
- **Safety:** HDR outputs clamped (a GGX highlight on the river overflowed half-float and blacked the frame through bloom); exterior cameras are kept inside a bore when in a tunnel.

### Benchmarks (Phase 3, headless SwiftShader)

| Profile | Calls (9 presets + 10 scene shots) | Triangles |
|---|---|---|
| Desktop high | 43–69 | 0.82–0.98 M |
| Mobile low | 37–60 | 0.29–0.41 M |
| Mobile medium (mountains) | 41–64 | 0.47–0.62 M (before column coarsening) |

Real-loop UI run: all chips/keys/drag work, 0 errors; adaptive DPR correctly fell to 0.75 under SwiftShader's CPU rasteriser (frame times there are not representative — measure on a phone with `?stats`).

### Bugs found by the loop this round
1. Black frame over the gorge: river GGX spike > half-float max → Inf → bloom NaN. Clamp + rougher water.
2. Headless runs never completed cuts (fade midpoint lived in the HUD) → director appeared to work but views didn't change; test-mode instant cut.
3. Tracking camera inside the mountain in tunnels → clamped to the bore.
4. Gorge read as a slot inside a bigger valley → plateau flag for gorge zones.
5. Ice shading leaked onto canyon walls; rock 'curtains' from stretched snow relief → floor-only ice, stratified rock.
6. Vista shot framed a wall: rim noise near the bridge + aiming at a distant train → regular canyon near the bridge, aim at the arch.

## Possible next steps
- Real-device profiling (mid-range Android/iPhone) and per-tier tuning from measured frame times.
- Ambient audio (rail joints, wind, the candle).
- A bespoke rear/observation tail and a dining car; lake / frozen-river biome; aurora on rare nights.

## Phase 2 next-actions (historic)

## Phase 1 feedback applied (start of Phase 2)

- **Cozier cabin → candlelight by default.** Brass hurricane lantern on the table + pillar candle on the headboard ledge, 1900 K-ish point lights with breathing/gutter/draught flicker, teardrop additive flames. Tungsten sconces are now an optional **Lamp** mode (HUD chip or `L`). Warm bounce lowered; candle exposure 1.12.
- **Moon:** thin waxing crescent with faint earthshine and a small halo; moonlight cut to ~0.3 (was 0.55–0.8).
- **Mountains:** much darker snow, ridges sit back in blue haze as silhouettes.
- **Scenery diversity:** see world events below (birch groves, chalet village, station, crossing, tunnel).

## Toolchain notes (this sandbox)

- npm registry is blocked here; GitHub is reachable. Dependencies were **vendored from source** into `node_modules/`:
  three r187 (`mrdoob/three.js` build/ + examples/jsm utils/environments), `@types/three` (three-types/three-ts-types),
  postprocessing 6.39.6 (bundled from `.refs/postprocessing/src`, workers pre-built), camera-controls (bundled from `.refs/camera-controls/src`, d.ts emitted with tsc).
- `npm run build` → `scripts/build.mjs`: uses **Vite** if installed, otherwise an **esbuild** fallback with the same entry. On a normal machine: `npm i && npm run dev`.
- `.refs/` (gitignored) holds the shallow clones. `dimartarmizi/threejs-procedural-terrain` **does not exist publicly** (GitHub asked for credentials) — chunked-terrain ideas came from roamwright + golden-line instead.

## Architecture (contract-first)

- `src/types/world.ts` — `WorldState` (train motion, atmosphere, camera, perf tier) + `WorldSystem` interface. Owner of each field documented inline.
- `src/core/EventBus.ts` — typed events (`camera:request`, `camera:changed`, `fade:request`, `quality:changed`, `world:event-*`, `resize`).
- `src/core/uniforms.ts` — shared-by-reference uniforms (SnowSystemThreeJS pattern).
- `src/core/terrain.ts` ↔ `src/shaders/chunks.ts` — **bit-identical** CPU/GPU terrain (integer PCG hash), so CPU-placed instances sit exactly on GPU-displaced ground.
- Frame of reference: **train fixed at origin, world scrolls** (+Z). Track coord `u = distance − z`. Scrolling instances live in a group offset by `distance − anchor`; anchor rebases every 1024 m (golden-line floating origin).

| System | File | Phase-1 content |
|---|---|---|
| Environment | `systems/environment.ts` | GPU-displaced ground grid snapped to 2 m rows (no vertex swim), sastrugi normals, ballast, view-dependent ice glints, analytic window spill; instanced near firs (9 tiers + irregular snow caps, baked AO) + far firs; recycled on CPU; sleepers/rails; telegraph poles + catenary wires; 3 hazed mountain ridge strips; deterministic forest/open schedule |
| Train | `systems/train.ts` | 3 extruded sleeper carriages (lacquered teal + gold lining, snow-capped roof, bogies, bellows), parallax-room window shader (1 draw/carriage), velocity/distance, sway, roll, micro-vibration, rail-joint knocks every 25 m |
| Cabin | `systems/cabin.ts` | Walnut panelling (book-matched procedural), carpet, bed + duvet + pillows + throw, tufted headboard, armchair, table with tetsubin + yunomi, velvet curtains, brass rack, 2 tungsten sconces, frosted window glass; interior lighting patch (see below) |
| Weather | `systems/weather.ts` | 3 GPU snow layers: world (around train), near (camera-proximate, exterior only), wake (powder along rails, exterior only); gusts → wind/snowfall/fog |
| Camera | `systems/camera.ts` | camera-controls on a proxy camera; 9 presets defined (4 interior, 5 exterior); interior = rotate-in-place first-person, carried by carriage matrix (sway felt); interior↔exterior = dip-to-black cut; horizontal-FOV preserving for portrait |
| Lighting | `systems/lighting.ts` | blue-hour→night palette keyed by `twilight`, dithered sky dome (afterglow, moon + halo, stars), hemi + moon lights, fog sync, sky PMREM for exterior lacquer/rails (refreshed as twilight moves) |
| Performance | `systems/performance.ts` | tier detection (`?quality=` override), DPR cap per tier, FPS-triggered DPR fallback/recovery, composer: HalfFloat + one merged EffectPass (Bloom mip, ACES, vignette, light grain; SMAA on medium) |

## Techniques harvested from `.refs/`

- **SnowSystemThreeJS** `src/snow.js`: instanced quad + mod() camera-volume wrap + figure-eight flutter → kept; added train-relative drift (per-layer modulo for float32 safety), velocity-aligned streak billboards, warm spill catch-light, fog, carriage-interior culling. `model.js` `snowAccumAt` → `SNOWCAP_GLSL` (roof, sleepers, poles); sparkle → made view-dependent on the ground.
- **three-fenestra** `src/shader/chunks.ts` `imRoomBoxUV`/`imHash`: ray exits a virtual room box behind the glass → adapted as a **procedural** room (back wall / side / floor / ceiling, tungsten falloff, curtains/blinds/occupancy by hash, Fresnel sky sheen), no atlas.
- **golden-line** `train/spill.js` (window light pools on the ballast) → done analytically in `SPILL_GLSL`, shared by ground, trees, snow; `render/origin.js` floating origin; `world/layout.js` set-piece schedule idea.
- **roamwright** `math/random.js`, `math/noise.js`: mulberry32 + grid hash + value-noise fbm → ported (hash swapped for integer PCG to make CPU/GPU bit-identical).
- **camera-controls**: damped `setLookAt` transitions, ACTION mapping for touch (1-finger look, pinch zoom/dolly), azimuth/polar clamps.
- **pmndrs/postprocessing**: `EffectComposer({frameBufferType: HalfFloatType})`, merged `EffectPass`, mipmap `BloomEffect`, `ToneMappingEffect(ACES_FILMIC)`.

## Tuned constants (current)

| Constant | Value | Where |
|---|---|---|
| Cabin lighting default | candle (lantern 1.9 cd, bedside 1.2 cd, flicker 0.78–1.1) | `cabin.ts` |
| Exposure candle / lamp / exterior | 1.12 / 0.95 / 1.2 | `main.ts` |
| Moon light | 0.26 → 0.34 (crescent) | `lighting.ts` |
| Station crawl speed | 7.5 m/s from 260 m before to 40 m after | `environment.ts` |
| Light pools | 12 nearest, station 8.5 m warm ×1.15, porch 9 m ×0.9, tunnel 7 m sodium ×1.4, crossing 6.5 m red ×1.6 | `environment.ts` |
| Glass reflectance | 0.08 + Fresnel, +0.05 × enclosure | `cabin.ts` |
| Cruise speed | 19 m/s | `world.ts` |
| Twilight start / rate | 0.18 / +1⁄900 per s | `world.ts` |
| Fog density | 0.0058 + 0.0042·snowfall (×(1+1.5·enclosure)) | `weather.ts` |
| Bloom threshold / intensity / radius | 1.0 / 1.15 / 0.72 | `performance.ts` |
| Grain opacity | 0.035 (screen) | `performance.ts` |
| Cabin hemi suppression `uInteriorAmbient` | 0.045 | `cabin.ts` |
| Warm bounce | (1.0,0.62,0.34)·0.2 | `cabin.ts` |
| Window fill (cold area light) | sky horizon ×1.4 → 25 % moon, form factor ×1.3 | `cabin.ts` |
| Sconces (lamp mode) | 3.0 cd / 1.6 cd, 2700 K-ish | `cabin.ts` |
| Spill on ground | ×1.05 albedo, strength 0.75→1.35 with night | `environment.ts`, `lighting.ts` |
| Snow world layer | 18k/9k/5k flakes, 64×19×140 m, size 2.4 cm, shutter 0.010, brightness 2.6 | `weather.ts` |
| Tree clearance | near firs ≥ 9.5 m (−X) / ≥ 16 m (+X scenic side) | `environment.ts` |

## Benchmarks (headless SwiftShader, `verify/verify.py`)

| Profile | Tier / DPR | Draw calls | Triangles |
|---|---|---|---|
| Desktop 1280×720 | high / 1 | seated 41 · bed 41 · tracking 39 | ~517 k |
| Mobile 390×844 (auto) | low / 1 | 35 · 35 · 33 | ~174 k |
| Mobile 390×844 `?quality=medium` | medium / 1.5 | 39 · 39 · 37 | ~277 k |

Budget: mobile < 120 calls ✅. SwiftShader is CPU rasterisation, so real FPS must be measured on device (`?stats` overlay shows fps / dpr / calls / tris).

## Bugs found & fixed by the verify loop

1. Snow invisible → billboard basis `(-ax.y, ax.x)` mirrored the quad ⇒ back-face culled. Now a proper rotation + DoubleSide.
2. Window rooms speckled → interpolated per-window id fed a sin-hash; now `flat varying` + rounded id, face picked by ordering not float equality.
3. Tracking camera inside a tree; firs filling the window → side-specific clearances.
4. Lamp/curtain blow-out in bed view, smudgy frost, dot-grid grain → re-placed sconce, crystalline frost, softer grain.

## Phase 2 — what was built

- **Event schedule** (`environment.ts`): hand-made opening (forest → chalet village → forest → level crossing → open birch field → Shirakaba station → forest → tunnel → …) then a seeded bag with spacing rules. `eventAt(u)` drives fir/birch densities so clearings, villages and groves follow the schedule. Fir forest stays the majority.
- **White birches** (`features.ts buildBirch`): banded bark, forked branches + twigs; instanced, 1 draw.
- **Chalets**: pooled `InstancedMesh` houses (body+roof+chimney+snow merged, 1 draw) + instanced lit windows (1 draw, per-house seed via `aInst`) + porch lamps (1 draw); sat on the CPU terrain at their lowest corner.
- **Station "白樺 Shirakaba"**: platform with tactile strip, canopy, benches, fence, lamp posts, nameboard (canvas texture), set-back station house with lit hall windows. The train eases to 7.5 m/s through it.
- **Level crossing**: terrain-fitted road, striped gate arms, crossbucks, alternating red flashers with red light pools.
- **Tunnel**: arched bore + floor + stone portals, sodium lamps on the scenic wall; terrain raises a hill over the bore with a cutting either side (`ns_hill`, CPU/GPU mirrored); ground discarded inside the bore; snow culled inside; **enclosure** follows the camera (fog/lights darken, window becomes a mirror).
- **Light pools** (`POOLS_GLSL`): the 12 strongest/nearest practical lights per frame light ground, trees, track, snowflakes and the train body; lamps passing our window feed `uWindowFlash` into the cabin's window fill.
- **Shared interior-window shader** (`shaders/interiorWindow.ts`): tangent-frame parallax rooms for compartments, corridors, chalet rooms (muntins, lace curtains, firelight flicker) and the station hall; instanced and non-instanced.
- **Window glass**: true **planar reflection** of the cabin (Reflector-style mirrored camera + oblique near plane, HalfFloat RT 640×400 / 400×250 / 256×160 by tier, cabin on layer 1, all lights on layer 1 so programs never change), double-pane ghost, Fresnel ≈ 8 % + enclosure boost; fern frost; six-armed snow crystals stuck outside, gathering low.
- **PBR cabin**: wood + linen normal maps (Sobel from the procedural height), rounded upholstery (`RoundedBoxGeometry`), tufted headboard.
- **Banding**: EffectPass `dithering = true` + non-premultiplied grain (premultiplied grain vanished in black sky).

### Benchmarks (Phase 2, headless SwiftShader)

| Profile | Calls (min–max over 12 scenarios) | Triangles |
|---|---|---|
| Desktop high | 43–74 | 0.79–0.81 M |
| Mobile low | 37–66 | 0.28–0.30 M |
| Mobile medium | 41–70 | 0.43–0.46 M |

Reflection pass adds ~20 calls in interior views; it is counted.

### Bugs found by the loop this phase
1. Mirror camera placed at `p0 − reflect(c − p0)` (sign) → reflection showed nothing; fixed to `p0 + reflect(c − p0)`.
2. Exterior camera outside a portal went black: enclosure was keyed to the train, now to the camera.
3. Birch twig cones read as black flags → replaced by forked twigs.
4. Candle mode exposure 1.5 made the outside look like daylight → light the cabin with the candles instead, exposure 1.12.
5. Night sky banding (88 px plateaus) → output dithering.
6. Tracking camera inside the station house → house set back to x≈14–21.

## Next actions (Phase 3 — Premium Polish)

- [ ] Auto-Cinematic director: event-aware shot choice (front 3/4 approaching the station, rear into the tunnel, wide over the village, window seat in forest), timed holds and eased transitions.
- [ ] Camera choreography per event; keep exterior cameras out of houses/cuttings (sample terrain + feature boxes).
- [ ] A distinct lead car (observation lounge) so the front 3/4 shot has a face.
- [ ] Procedural terrain variation: river + bridge/viaduct set piece, lakes, steeper valley sections.
- [ ] Mobile: gyro look (needs a permission prompt; the claude.ai preview frame blocks motion — works when self-hosted), portrait framing per preset, moiré on low tier (drop linen normal map there).
- [ ] Real-device profiling on a mid-range phone; tree LOD swap distance by tier; reflection RT every 2nd frame on low.
- [ ] Ambient audio (rail joints, wind, candle crackle) — optional.

## Previous next-actions (Phase 2) — status

- [ ] PBR detail: normal/roughness maps for wood + fabric, rounded upholstery, chair/headboard tufting, curtain cloth sheen.
- [ ] Window: real reflection of the cabin (mirrored low-res render or planar-ish cube) that strengthens in tunnels/forest; snow crystals sticking to the outside of the glass; condensation trickles.
- [ ] Bed mode polish (already present as a preset) + "close window" mode content.
- [ ] World events from the schedule: rural station (platform, yellow lamp pools, nameboard), amber chalets via fenestra-style parallax interiors, bridge/viaduct, tunnel (enclosure → fog/lighting/reflection), level crossing with blinking signal lamp.
- [ ] Snow light-spill from station lamps (generalise `SPILL_GLSL` to a small light list).
- [ ] Banding check on a real 8-bit display at night twilight; fine-tune dither.
- [ ] Tree look: more silhouette break-up (branch-card clusters on near LOD) within the triangle budget.
- [ ] Mobile exterior framing (portrait): raise tracking camera / reframe.

## How to verify

```bash
npm run typecheck && npm run build
python3 verify/verify.py                       # desktop + mobile, screenshots in verify/out/
python3 verify/verify.py --skip-desktop --query "&quality=medium" --out verify/out/medium
python3 verify/verify.py --scenarios "$(cat verify/phase2.json)" --out verify/out/p2   # event scenarios
python3 verify/banding.py                      # sky plateau metric (blue hour + night)
```
python3 verify/director.py                     # Auto-Cinematic shot log + frames
python3 verify/ui.py                           # end-to-end UI on the real loop (desktop + mobile)
python3 verify/verify.py --scenarios "$(cat verify/phase3.json)" --out verify/out/p3
Test hooks: `__NS.setAuto(bool)`, `__NS.shot()`, `__NS.terrain(x,u)`, `__NS.jumpTo(kind, offset)`, `__NS.setLighting('candle'|'lamp')`, `__NS.lookAt(...)`, `__NS.dumpReflection()`, `__NS.setReflections(bool)`.
URL params: `?candle=off`, `?auto=0`. Keys: `1–9` cameras, `L` candle on/off, `A` Auto-Cinematic, `H` hide UI. `NS_OUT=<dir>` builds/verifies into a separate output (parallel workers).
URL params: `?quality=low|medium|high`, `?mode=seated|bed|window|freelook|tracking|rear|wide|front34|orbit`, `?twilight=0..1`, `?stats`, `?test` (no RAF; `window.__NS.step()/render()`).

## Phase 7 — calmer neon, mega-ads, carriage livery
- Neon flicker: hum = ±2 % drift < 1 Hz (no 60 Hz aliasing), buzz = rare 0.36 s stutter every 10–25 s (Showa 5 %),
  spill/pools never strobe; tube ≥ 0.9 px; SSR jitter spatial-only (per-frame jitter boiled reflections).
  Frozen-motion test: pixels jumping > 20 levels/frame 0.52 % → 0.11 %.
- Mega-ads (`worlds/tokyo4500/mega*.ts`, 3 draws): claims via pure `megaKindOf(socket)` (neon skips them).
  LED screens in 4.5 m stand-off cases on big walls (+ portrait on tall narrow walls), 7 campaigns × 4 frames,
  0.15 s crossfades, RGB sub-pixels up close; plaza holograms 30–42 m (yaw billboards, scanlines, rare tear);
  rooftop robot maneki-neko (instanced, arm swings in the vertex shader, floodlit). Original mascots only:
  Hoshimi (orbital idol) and Taiyō-kun (sun-core robot), drawn on canvas paths. Zones published as chunk 'mega-ads'.
- Train (`trainLivery.ts`, `trainDetail.ts`, no new draws except tail lamps): green/ivory two-tone, seams + rivets
  (footprint-faded), bogie louvres, gold crest + NORTHERN SLEEPER / 北の寝台特急 + car numbers; detailed bogies,
  underfloor kit, short skirts, steps, gold window trims & grab-rails, corrugated bellows, roof AC/vents (snow).

