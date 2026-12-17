# ADR 0006 — Worlds swap inside a dark portal tunnel

Status: accepted (Phase 5; desert added Dec 2026)

## Context
Hokkaido, the Desert and Tokyo are separate worlds with different terrain, sky, weather and materials. Any visible
swap would break immersion.

## Decision
Worlds change only in a 1250 m portal bore of constant curvature 1/520 (mouths invisible from the core). The swap
happens at the core (progress ≈ 0.5, tunnel factor > 0.98); blends (`biomeBlend`, `desertBlend`) run over progress
0.34–0.66, all in darkness. The portal's middle ±80 m has no lamps. Portals are planned ≥ 3000 m ahead (beyond fog).
"Next chapter" and skips dip to black and land before the portal mouth, never past it.

## Consequences
- Never place lamps or visible geometry near a portal core.
- A new world needs its own blend uniform and must be fully hidden at blend 0.
