# Northern Sleeper development plan

The owner chooses the next task and approves merges. This is a plan. The original lighting remains the reference. The previous window handover experiment in PR #1 is independent.

## Foundation
Maintain shared agent guidance, reproducible builds and visual references. Expand the README and engineering handover with rendering architecture, assets, controls, art direction, known issues and performance baselines. Make Chrome paths configurable, reconcile the 120 and 140 draw-call checks and add CI for builds, shaders and repeatable camera captures.

## Priority 1 — Volumetric cabin light
Start with subtle light scattering and suspended dust inside the actual window beams. Follow the existing lamp and sign positions, aperture, blind and colours. Respect scene depth. No permanent mist, artificial pulses or extra ambient exposure. Provide an off switch and test Tokyo, tunnels, unlit stretches and a stationary train against the original. Profile before adding higher-cost integration.

## Next priorities
1. Reflection stability. Reproject with the previous projection and measured travel. Invalidate history across cuts, skips and swaps. Refresh sky reflections when biome and cloud conditions change. Test wet neon, camera zooms and portal transitions.
2. Cabin materials. Refine wood grain, brass roughness, linen, candle wax, glass and contact shadows. Compare fixed views in all lighting modes.
3. Hokkaido. Improve snow accumulation, tree variation, mountain depth and windblown snow while preserving twilight and station light.
4. Tokyo 4500. Vary occupied rooms, façades and trackside detail. Improve sign spill, steam and wet reflections. Check repetition and flicker in motion.
5. Desert Sand Sea. Refine dune silhouettes, wind ripples, distant geology and moonlit sand. Limit airborne sand and heat distortion to appropriate conditions.
6. Performance. Profile allocation pressure in cabin lighting, real frame time versus capped simulation time, GPU pass cost, streaming memory and startup size. Measure each change independently.
7. Spatial audio. Explore rail rhythm, interior damping, tunnel acoustics and biome ambience with user-controlled playback.

## Release gate
Follow AGENTS.md for every change. Preserve before/after evidence and record validation gaps. Keep experimental features isolated until the owner reviews the result.
