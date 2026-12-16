# Northern Sleeper engineering rules

Applies to ChatGPT, Codex, Claude and human contributors across this repository.
Read ROADMAP.md and the relevant sections of STATE.md before editing. Check current code and tests when historical notes disagree.

## Protect the original
- Treat commit 2cca6416a9e6f6f53687b4da708be2315f52549d as the original v0.1.0 visual reference. Keep main playable. Preserve camera controls, three biomes, streaming, weather, train dynamics and tunnel timing.
- Preserve the intimate walnut and brass cabin, restrained darkness, snow and moving window patterns. New cabin beams must derive from exterior emitters, their colour, position, attenuation, aperture and blind. Preserve genuine occlusion and dark stretches.
- Start from the latest main on a separate named branch per task. Check open PRs for overlapping edits. Never silently include another experiment. Coordinate shared shader, uniform or WorldState changes. Do not force-push shared branches.
- Keep changes focused. Submit a PR with rationale, files affected, known limitations, validation and rollback. Wait for explicit owner approval before merging. A roadmap entry alone does not authorise work or deployment.

## Before requesting a merge
- Run npm ci, npm run typecheck and npm run build. Document prerequisites and any skipped or failed tests. Check browser console, WebGL errors and shader diagnostics.
- For visuals, supply a playable comparison or matched captures against the parent. Record seed, route distance or fixed steps, camera, time, weather, lighting, tier and viewport. Include moving footage or a temporal test for transitions. Never infer visual success from compilation alone.
- Check low and high tiers, affected worlds, cabin and exterior views, tunnel entry and exit, and relevant controls. For window effects include an open and closed blind, dark track, overlapping lights, and a stopped train.
- Compare draw calls, frame times and memory with the same baseline. Track the 140-call project target and any stricter existing checks. Explain regressions. Distinguish software-renderer checks from hardware measurements.
- Keep per-frame work bounded. Reuse resources, release GPU allocations and preserve low-tier fallbacks. Keep events typed and uniforms shared by reference.
- Update the engineering log for changed behaviour and decisions. Keep proposals separate from verified results. Record deferred tests in the PR and update ROADMAP.md when work lands.
