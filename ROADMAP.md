# Roadmap

Prioritised. Every item must keep the look described in HANDOVER.md §10 and the hard rules in AGENTS.md
(draw-call budget 140, CPU/GPU terrain lockstep, nothing pops). "Done when" lists the acceptance check.

## P1 — engineering health

1. **Split `src/systems/cabin.ts` (1443 lines) and `src/systems/environment.ts` (1145 lines)** into modules under
   300 lines, without behaviour change.
   Done when: identical bundle behaviour — `verify/verify.py` PASS, same draw calls/triangles, and
   `verify/golden.py` shots pixel-diff ≤ 2/255 against `docs/screenshots/`.
2. **Real-GPU performance capture.** All numbers so far come from SwiftShader (CPU). Measure FPS and frame time on at
   least one desktop GPU, one Android phone and one iPhone, per tier.
   Done when: a `docs/perf.md` table exists and tier thresholds are revisited.
3. **Cross-platform QA.** The Playwright scripts assume Linux + a Chrome with SwiftShader. Make them run on macOS and
   Windows (`CHROME` is already overridable) and add a single `npm run qa` entry point.

## P2 — the signature effect (window light)

4. **Occlusion inside the cabin**: curtains, bed and window mullions should block the moving beams
   (currently only the table and the window opening do).
5. **Material response**: walnut, linen, brass and paint react differently to the beams (sheen on linen, specular
   streak on brass/varnish).
6. **Close the calibration gap**: seated views are ~0.6 stop darker than the Cycles reference; the headboard
   reading-light halo and the window-side wall are too dark (see `verify/gt/`).

## P3 — worlds

7. **Tokyo skyline impostors / HLOD** for the far city (more depth at the same draw count).
8. **Desert halts**: kit coping instead of the dressed-stone placeholder.
9. **New present-day ad campaigns** for billboards (currently they rotate the 13 fictional campaigns).
10. **Tokyo catenary** detail on the viaduct.
11. **Remove or reinstate the gorge** (see KNOWN_ISSUES #3) — owner decision.

## P4 — assets and delivery

12. **KTX2 textures** for the kit materials when a working `toktx` is available (currently WebP).
13. ~~**CI**: typecheck + build + headless verify on every push~~ — done (`.github/workflows/deploy.yml`, Dec 2026).
    Next: also run `verify/golden.py` and diff against `docs/screenshots/`.
