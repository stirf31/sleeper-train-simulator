# ADR 0005 — Exterior light in the cabin: area light + ledgered key beams

Status: accepted (Dec 2026; ledger replaces the two-slot version)

## Context
Light sweeping through the compartment from passing lamps and signs is the signature effect. Projected shapes from
many sources at once looked busy; a two-slot hand-over made lights vanish in one frame.

## Decision
- **Soft window light**: the exact form factor of the visible glass, sky radiance above the shaded point's height,
  snow/street below; signs only tint it.
- **Key beams**: a ledger (`Cabin.ledger`) of every outside source keyed to its position on the line. K beam slots
  (4 desktop, 3 low); K−1 chosen with hysteresis (×1.35), one slot always free for the light fading out.
  Fades follow distance travelled (3 m, 1 m in bores), so a stopped train holds its light.
- Brightness: soft compression 0.75·l/(l+0.35), total ≤ 0.8. Signs keep 70 % of their true colour.

## Consequences
- Nothing pops; the rhythm through tunnels is purely spatial and identical at any speed or frame rate.
- Changes must be checked with `?lightdebug` / `__NS.beamDebug()` and stepped at 30/60/120 Hz.
