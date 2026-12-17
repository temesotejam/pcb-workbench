# Common artwork via rule feedback — 2026-12-17 JST

PR #390 final head c8b9a7e: build/Chromium 50055017126, independent manufacturing 50055017153 and hosted container 50055017112 all succeeded. Squash merged 22876a9e30ab2e02e54bfdb292cf2e8d9661bf9f. README, docs/ROADMAP.md, open PR/issue list, recent commits and previous handoff reviewed.

Candidate: use existing bounded scanViaHoles for common schema 3/4 declared route waypoints, one physical hole per waypoint, including different-net and same-net pairs across layers. Model-only advisory for minimum drill (.3 mm), radial annulus (.15 mm) and hole-to-hole clearance (.25 mm), configurable. Committed and admitted candidate scans; stale candidate invalidated on reference setting or route changes. No component holes, hole-to-copper or manufacturing qualification. No new dependencies, DRC gate relaxation, user-design modification or orders.

15 isolated V8 assertions passed on actual scan and adapter code (synthetic model inputs, imports stripped; no mocked scan). Updated editor parsed in V8. Added unit and Chromium regressions plus actual authenticated Chromium/KiCad vertical test for SMD two-layer and mixed SMD/THT four-layer: graphical via staging, commit, undo/redo, zone and silk preservation, ZIP manifest, drill counts/hash, Gerber verification and DRC. Full CI pending. Local git DNS fails, Bun and KiCad CLI absent. Do not claim vertical test pass until CI completes.

Next: verify final-head full CI and fix genuine failures, then snapshot-bound external AI edit API and independent BOM/CPL review, remaining manufacturing readiness gates. Continue reviewing arbitrary supported generic designs, not the NUCLEO example.
