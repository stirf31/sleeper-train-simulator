# CLAUDE.md

Claude Code reads this file; the shared agent rules live in AGENTS.md and are imported here so there is one source.

@AGENTS.md

## Claude-specific notes
- Start with HANDOVER.md (§3 architecture, §5.4 window light, §10 visual identity) and ARCHITECTURE.md §3
  (coordinate spaces) before editing shaders.
- When asked for a visual change, render a before/after with `verify/golden.py`-style shots or the scripts in
  `verify/session/` from the same position, clock and lighting mode, and look at them before reporting.
- The owner usually wants options for subjective choices (colour, intensity, placement) and a short explanation of
  the cause before a fix for bugs.
- Long-running headless QA (SwiftShader) can take minutes; prefer narrow scenario runs while iterating and the full
  `python3 verify/verify.py` before finishing.
