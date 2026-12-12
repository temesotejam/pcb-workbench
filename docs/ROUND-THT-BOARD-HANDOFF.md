# Detached round THT board review — 2026-12-12 JST

PR #287 merged at 0f21d084e8f017177832192ed2fdf3eaa668f179; three CI workflows succeeded (48942742813, 48942742814, 48942742806). The standalone plated footprint roundtrip remains unchanged.

New CLI: `node scripts/round-tht-review-board.mjs INPUT.json`. Explicit detached two-layer review format combines the round plated and SMD reference generators with existing board serializer and route endpoint geometry. Top-view quarter-turn placements, net ownership and top/bottom single-layer routes; bottom routes require plated endpoints at both ends. No vias, workspace admission, GUI, autorouting or manufacturing output. Returns KiCad board text and expected world-coordinate pad drill list, not verified plots. Ordinary workspace serializers do not opt in. THT fixtures are synthetic; SMD fixture is the existing passive reference, not a stock claim.

30 isolated V8 assertions on fetched source with adapted imports passed. Actual Node/KiCad CI tests added for all-THT top/bottom and mixed SMD/THT routing with a rotated THT. No unconnected or physical error findings expected; full CI pending. Local GitHub DNS and KiCad/Bun unavailable. Next: verify CI, audit actual component drills separately from vias, extend validated workspace model and GUI. Preserve orderReady=false; no existing design edits or orders.
