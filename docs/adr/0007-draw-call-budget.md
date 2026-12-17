# ADR 0007 — Draw-call budget of 140 on every tier

Status: accepted (Phase 2 onward)

## Context
The target includes phones. Draw calls, not triangles, dominated CPU time in early profiling.

## Decision
No camera view may exceed **140 draw calls** on any tier. Features are built as instanced or merged meshes
(e.g. 49 sign designs and ~2000 sign instances in 1 draw; a station in 4 draws). `verify/verify.py` reports calls
and triangles per view; it fails automatically only when a mobile view reaches 120 calls, so desktop views must be
checked against 140 by reading its output.

## Consequences
- New features state their draw cost; the worst cases today are Tokyo seated (≈136 desktop) and Hokkaido seated (125).
- Prefer adding parts to an existing instanced mesh over adding a mesh.
- Low tier simplifies content (lean city) rather than exceeding the budget.
