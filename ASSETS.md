# Assets and third-party code

Northern Sleeper ships **no downloaded art**: no models, photos, HDRIs, fonts or sounds from third parties. Every
texture and mesh is generated in code at runtime or by a script in this repository.

## Generated files in `public/`

| File | Made by | Notes |
|---|---|---|
| `public/kit/tokyo-viaduct.json` | `tools/blender/tokyo_viaduct.py` (+ `kitlib.py`) | Parapets, troughs, LED channels, lamp poles. Geometry base64 in JSON. |
| `public/kit/rail-near.json` | `tools/blender/rail_near.py` (+ `kitlib.py`) | Station coping, tactile tiles, fences, benches, sand fences. |
| `public/kit/kit-albedo.webp`, `kit-normal.webp` | `tools/textures/kitmaterials.py` | 14 tiling 1 m material layers. |
| `public/favicon.svg` | hand-written | |

Regenerate with the `bpy` Python module (`pip install bpy`): `python3 tools/blender/tokyo_viaduct.py`,
`python3 tools/blender/rail_near.py`, `python3 tools/textures/kitmaterials.py`.

Everything else (snow, bark, walnut burl, linen, damask, neon sign atlas, signboards, station names, ad campaigns and
their mascots Hoshimi and Taiyō-kun) is drawn procedurally in `src/`. Sign designs, campaigns, mascots and station
names are original and fictional.

Fonts: none bundled. Canvas text uses the system font stack (CJK system fonts for Japanese).

## npm packages (runtime and build)

| Package | Version | Licence |
|---|---|---|
| three | 0.187.x | MIT |
| postprocessing | 6.39.x | Zlib |
| camera-controls | 3.1.x | MIT |
| vite (dev) | 7.x | MIT |
| typescript (dev) | 5.9.x | Apache-2.0 |
| @types/three (dev) | 0.187.x | MIT |

Exact versions are pinned in `package-lock.json`.

## Code adapted from or inspired by other projects

These are credited in source comments. Only roamwright states its licence in our source; **the owner must confirm
the licence of each other project before any public release**. No licence is assumed here.

| Project | What was used | Where |
|---|---|---|
| roamwright | mulberry32 + integer-grid hash (MIT, per source comment) | `src/core/random.ts` |
| SnowSystemThreeJS | GPU snow billboards, snow accumulation on upward faces, shared-uniform pattern | `systems/weather.ts`, `systems/patches.ts`, `shaders/chunks.ts`, `core/uniforms.ts`, `systems/environment.ts` |
| three-fenestra | `imRoomBoxUV` interior-mapping idea | `shaders/interiorWindow.ts`, `systems/train.ts` |
| 0beqz/screen-space-reflections, realism-effects | SSR approach | `systems/reflections.ts` |
| 0beqz/drei-vanilla (MeshReflectorMaterial) | planar reflector idea (low tier) | `systems/planarReflector.ts` |
| demo-2023-rain-puddle | ripple normals / splash crowns | `shaders/common.glsl.ts` |
| takram three-geospatial; jeantimex precomputed_atmospheric_scattering (Bruneton model) | sky / aerial perspective | `shaders/aerial.ts` |
| codevember-2026/08 | kinetic neon tesseract pacing | `worlds/tokyo4500/neonKinetic.ts` |
| golden-line | floating-origin pattern | `core/constants.ts`, `systems/environment.ts` |

Reference images supplied by the owner (Lake Mashū, a date palm, Tokyo streets) were used only as visual reference
and are not in the repository.
