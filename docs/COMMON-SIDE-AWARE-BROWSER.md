# Common side-aware browser review — 2026-12-19 JST

PR #419 final head 796c91d passed build/Chromium 50433775137, manufacturing 50433774995 and container 50433775016; squash merged cd16349da9ade84cdc15fc4625073ed0b1a04951.

Candidate: mount the existing schema-4 side-aware model as a separate working-copy panel in editor.html. Explicitly copy an accepted clean four-layer document or load bounded JSON, select a component and edit its coordinates, cardinal rotation and mounting side; render actual frozen pads, tracks, vias and logical ratlines from model preview (top-view coordinate convention). Layer display, route endpoint selection, explicit waypoint/via JSON, add/update/remove, JSON roundtrip and nominal KiCad save. Source design, evidence, logical nets and schematic remain intact; no autosave, external requests or approval promotion. Invalid edits retain the accepted copy. An asynchronous file read cannot replace a newer accepted copy. Existing two/four-layer and artwork workflows remain unchanged.

Local isolated V8 run: 30/30 assertions using 16 fetched actual source modules, real catalog and the new panel with a minimal synthetic DOM, ESM adapter, JSON-clone and UTF-8-length adapter. RR and RC asymmetric synthetic pads, copy, bottom placement, filter, invalid cross-layer route, via route, attached flip rejection, route update, evidence/net preservation, nominal board save and removal. This is not real Chromium or KiCad. Local git DNS failed; Node and Chromium exist but full repository cannot be cloned; Bun and KiCad CLI absent. Added real Chromium regressions for both fixture designs (file load, editing, JSON and board download, reload and unchanged ordinary storage); CI pending. No new dependencies, user-design edits or orders.

Scope remains rectangular cardinal SMD, four layers, through vias, no zones/artwork/THT. Manual numeric placement and JSON waypoints only, not a fully integrated graphical routing canvas. Next: final-head CI, fix genuine failures, real KiCad DRC and independent Gerber/drill/net parity on exact common evidence, then connect hosted manufacturing and broaden common model support without relaxing gates.


## Frozen common model independent manufacture review — 2026-12-19 JST

PR #420 final head 449f720 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50439172823), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50439172840), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50439172811); squash merged 4e22f0a3084e2de5a4505d065026f858ab79cd2e.

New explicit command:

```sh
node scripts/common-side-model-review.mjs INPUT.json NEW_DIRECTORY [--local-evidence]
```

Re-admit exact common schema-4 document and frozen evidence, never substitute a supplier footprint map, require a bounded nonempty fully routed model, and reuse existing independent KiCad DRC, serialized board, eleven Gerber plot, model copper/paste/mask/outline, via drill and net assignment checks. Verify admitted board matches fresh serialization. Retain complete common document (common-design.json), exact pad snapshot, model and catalog in private review output; bind common document and existing model audit to provenance via SHA-256. Publish only after all checks succeed; refuse existing destination. Legacy detached CLI and approval flags unchanged. Review-only, no schematic ERC, assembly qualification, browser delivery or order approval. Scope: rectangular cardinal SMD, four-layer, through vias, no artwork/zones/THT.

26/26 isolated V8 assertions passed using 17 actual source modules and both frozen RR/RC fixtures, with ESM adaptation, JSON clone/UTF-8 adapters and file I/O stub (intentional stop at temporary-directory creation). Real admission, pad projection, routing, serialization, incomplete-route/evidence rejection and original document preservation tested; actual KiCad/plot generation not run locally. Added real KiCad regression to manufacturing CI, including two distinct pad sizes, exact common document/board and hash binding, 11 layers, both-side paste, via drill and net audit, and refusal of existing output/incomplete or damaged evidence. Local git DNS failed; Node/Chromium available, Bun/KiCad absent. No new dependencies, existing user-design edits, orders or payments. Next: verify final-head CI and repair failures; then authenticated hosted delivery and browser snapshot-bound download using exact frozen evidence, and broaden supported design classes.


## Hosted common side model plot delivery — 2026-12-19 JST

PR #421 final head 707fd67 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50444416067), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50444416060) and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50444416086); squash merged 3c4ccd8ce49a94bc3a11a0bf282459e87f5d1668.

New authenticated GET/HEAD/POST `/api/common-side-model-plots`: explicit JSON envelope `{"document": <frozen schema-4 document>, "localEvidence": false}` (true only with explicit opt-in). Same-origin POST, existing input/output limits and single-job server, fresh private CLI execution, no PCBWB_ environment variables passed to child. Reuse detached review inventory, hash, 11-layer, DRC and model audit delivery checks; additionally bind exact original request, common document and projected model (schema 2), without substituting supplier footprint data. Return review-only ZIP with request/bundle SHA-256 headers, no assembly tables or order approval. Old endpoint behavior and approval gates retained. New actual HTTP test for both existing RR/RC KiCad coupons, including tamper with recomputed document hash, auth/origin, explicit boolean and ZIP hashes. Local git DNS failed; Node available, Bun/KiCad unavailable. New tests not yet executed locally; require full CI and fix actual failures before merge. Next: browser capability check, explicit local-evidence consent, bounded ZIP verification and stale-snapshot guard, then graphical editing and broader model classes. No dependencies, existing user-design changes or orders.
