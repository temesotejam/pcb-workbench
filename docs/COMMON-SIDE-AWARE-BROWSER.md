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


## Browser common side manufacturing ZIP — 2026-12-19 JST

PR #422 final head d356d04 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50450505034), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50450505024), [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50450505035); squash merged f49ee628806d1f74875e06258a2d009db62074a5. Manufacturing job 155667332209 confirms actual authenticated HTTP and tamper rejection on both RR/RC. Prior main run 50450308699 failed at external footprint loading for R1 in five-pin automatic route fixture (not a common-side audit failure); final PR run passed that step, intermittent cause not conclusively resolved.

Candidate: explicit consent to send accepted side-aware working copy and frozen evidence, local evidence boolean, capability probe, same-origin only, 2 MB source and 32 MiB streamed ZIP limit, exact request and bundle hash, stale accepted-copy/epoch guard. Extend existing strict detached ZIP verifier with separate common mode: exact common document and schema-2 projection, manifest, 11 plot layers, DRC, model/footprint/board/drill/net audit bindings; no assembly entries accepted. Existing detached mode still requires its assembly evidence. No browser-side DRC replay or signature/authenticity claim. Add actual HTTP ZIP regression using fflate on both real KiCad fixtures (missing/extra/tampered files, rehashed changed design, promoted flags), Chromium unrouted gate and wrong-capability refusal. Local git DNS failed, Node available, Bun/KiCad absent; new full tests not yet executed. Require final head CI before merge. Next: graphical pad drag and multi-layer route/via clicks, common side BOM/CPL review and broader THT/zones/silk integration. No dependencies, user-design edits, orders or approval promotion.


## Graphical common side placement — 2026-12-19 JST

PR #423 final head de9f616 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50455912474), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50455912543), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50455912483); squash merged 79f4372eb3c30d34815b4e85508ab44c4ed5a077.

Candidate: opt-in graphical drag of visible frozen pads (either side) in the common schema-4 working-copy panel. Convert client pointer coordinates with inverse SVG screen CTM and model Y reversal, preserve grab offset, snap final origin to 0.25 mm, show translucent pad ghost without modifying the accepted design; commit only on release via existing common model placement edit, preserving rotation, side, schematic, nets and evidence. Reject attached components and out-of-board placements, retain accepted copy on failure, cancel on Escape, pointer cancellation/lost capture, panel close, view change or replacement. No autosave, no change to manufacturing acceptance, no dependencies. Numeric placement remains available. Graphical routing/via insertion is still outstanding.

13 isolated V8 assertions passed against the fetched new UI source with synthetic DOM/coordinate transform and placement model stubs (not a real browser or model integration test). Syntax checked again after the focus preventScroll adjustment. Added actual Chromium drag/escape/out-of-bounds/attached-route regressions for both synthetic RR and RC fixtures alongside existing save/reload/evidence checks. Local git ls-remote failed DNS; Node/Chromium available, Bun/KiCad absent. New full CI not yet confirmed. Next: final-head CI, graphical pad-to-pad routing and layer/via waypoints using same common model, then assembly BOM/CPL and broader THT/zones/artwork integration. No existing user designs, orders or payments changed.


## Graphical common side routing — 2026-12-19 JST

PR #424 head ba097689 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50461400062), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50461400055), [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50461400049); squash merged c9a40661b5442f7d36714c39f9084f3d35d75975.

Candidate: explicit mutually exclusive routing/drag mode in common side editor. Pick exact frozen pad, click snapped intermediate points, insert explicit through-via destination layer, preview layer-colored uncommitted copper with existing routeDraftCopper/appendRouteWaypoint, undo last waypoint or Escape, and finish on a different pad of the same net and correct side. Existing atomic model admission is the sole commit gate. Normal numeric editing retained; no DRC or order-approval relaxation. No automatic collision avoidance or rubber-band rerouting. Real Chromium tests on RR/RC cover wrong pad/side, undo/cancel, invalid via, top-to-bottom and bottom-to-inner1-to-top routes. JS syntax and 11 isolated geometry assertions executed on actual existing route helpers; new full browser and manufacturing CI pending. Next: verify CI; then common-side BOM/CPL review and broader THT/zones/artwork. No new dependencies, orders or user-design changes.


## Common side assembly anchor review — 2026-12-19 JST

PR #425 head e4aa0c7 passed build/Chromium 50466071615, manufacturing 50466071593 and container 50466071600; squash merged 6060d1fc65105c7fc7b86457b9f08b4ad5ae712b.

Explicit CLI: `node scripts/common-side-model-review.mjs INPUT.json NEW_DIRECTORY --parts-review [--local-evidence]`. Reuse detached independent KiCad POS anchor/angle audit and review tables, against the exact re-admitted common model and serialized board already independently checked for plots, drills, nets and DRC. Stage the two review CSVs and anchor report inside the private output; publish only after successful audit. Preserve ordinary CLI and hosted/browser plot-only inventory; no new dependencies or production gate changes. Reject nonboolean option, case-insensitive duplicate references and existing output. Added both RR/RC real KiCad fixtures checking front/back anchors, angles, hashes and false qualification flags. Syntax parsed in V8 with imports adapted; real KiCad CI pending. Model datum is not supplier centroid, model angle is not JLCPCB placement rotation. No stock, part authentication, schematic ERC, assembly or order qualification. Next: check CI, evidence-bound centroid/rotation correction and explicit hosted/browser assembly-review delivery. No existing user design edits or orders.


## Common side bound assembly corrections — 2026-12-19 JST

PR #426 head 98550bb passed build/Chromium 50471924343, manufacturing 50471924310 and hosted container 50471924280; squash merged e98819d9f4e5ddf38933238e109dd9899e77682e. Manufacturing job 155734743002 explicitly logged successful independent assembly anchor and DRC/Gerber/drill/net audits for RR and RC.

New explicit offline correction review:
```sh
python3 -m scripts.common_side_assembly_candidate REVIEW_DIRECTORY > corrections-input.json
# Fill all per-reference offsets (local X right, Y up), side-specific angle delta,
# datumSource and orientationSource from actual evidence; no default values.
python3 -m scripts.common_side_assembly_candidate REVIEW_DIRECTORY --corrections corrections-input.json > corrections-review.json
```
Reuses the existing detached fresh KiCad POS audit and mirrored local-axis correction engine; binds the full common document, exact frozen footprint snapshot, projected model/board, provenance, plot manifest and model Gerber audit digests. Rejects stale corrections and missing or altered common inputs. Existing review and hosted ZIP contracts unchanged. Hashes are integrity links, not signatures or supplier evidence. Fresh POS only; no fresh DRC or Gerber audit, no physical centroid/rotation/stock/part-identity or order qualification. Use new output paths; no production CPL emitted.

Local Python syntax compilation and 25 isolated assertions passed on the exact new module (Git blob 4e7f287a2fac16b942fa2a1b302e4117a564037a), with synthetic files, real filesystem/hash checks and mocked imported POS/template/correction-engine boundaries. Local git DNS failed and Bun/KiCad CLI unavailable. Extended real RR/RC KiCad CI with top/bottom nonzero offsets and angles, incomplete/stale/mutated document rejection and nonmutation. New full CI not yet verified. Next: finish CI, reuse independent Gerber outline audit for common side, then JLCPCB-header review-only BOM/CPL and hosted/browser integration. No dependencies, existing user designs, order or production-gate changes.


## Common side fresh POS / Gerber profile frame — 2026-12-19 JST

PR #427 original head cc0fcce passed build/Chromium 50477313821 and manufacturing 50477313826; hosted container 50477313832 initially failed on runner host port 443 already in use during Compose startup, after standalone real KiCad smoke checks. Retrying the failed workflow succeeded (attempt 2). No security or production configuration was relaxed. Original head was not merged before extending the same PR.

Optional fresh outline frame audit:
```sh
python3 -m scripts.common_side_assembly_candidate REVIEW_DIRECTORY --corrections corrections-input.json --verify-origin > corrections-frame-review.json
```

Reuse the existing exact model and native rectangular outline parsers; read the actual archived profile, verify its X2 identity and digests against the bound manifest and model report, compare actual four strokes with both model dimensions and native board, and compare independent KiCad POS in the shared absolute mm frame (100,-100). Preserve old behavior without the flag. No fresh full-stack Gerber, DRC, supplier centroid, rotation, factory datum, assembly or order qualification. Explicitly do not change order gates.

Extended existing real KiCad RR/RC integration with a successful framed correction, unchanged placement output, altered Gerber digest rejection, and translated Gerber rejection even after rebinding all affected hashes. New head CI pending; local git DNS failed, Bun and KiCad CLI unavailable. Next: verify final head CI, fix real failures, merge only after checks pass; reuse JLCPCB-header review-only table output for both sides, then browser/hosted delivery. No new dependencies, user design modifications or orders.


## Common-side JLCPCB-header CSV preview — 2026-12-19 JST

PR #427 final head 026ba74 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50483051516), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50483051547), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50483051690); squash merged 1727c9962cae2b9a8636d816fa69d539a9d555f6. Manufacturing job 155769088093 confirms real RR and RC fresh POS/Gerber frame, bound corrections, DRC, Gerber, drill and net audit success.

New explicit offline command:
```sh
python3 -m scripts.common_side_assembly_candidate REVIEW_DIRECTORY --corrections corrections-input.json --verify-origin --jlcpcb-preview-dir NEW_DIRECTORY
```
Reuse freshly audited parts/placement rows and existing side-aware correction calculation. Produce REVIEW_ONLY-JLCPCB-BOM.csv (one row per reference), REVIEW_ONLY-JLCPCB-CPL.csv (both sides, mm, decimal coordinates and angles), corrections-review.json and preview-manifest.json with exact hashes. Headers follow [JLCPCB KiCad 10 guide](https://jlcpcb.com/help/article/how-to-generate-the-bom-and-centroid-file-from-kicad) and [BOM/CPL preparation guidance](https://jlcpcb.com/help/article/advice-for-bom-and-cpl-files-preparation). Require corrections and fresh outline/POS, same part identity and side, unique matching references, finite values and rectangular center bounds; strict CSV roundtrip and exclusive new-directory/file creation. No trusted supplier or factory placement, stock, fresh full DRC/Gerber replay, signature, or production/order approval. Old CLI and hosted/browser ZIP unchanged.

Local Python compilation and 15 isolated unit tests passed using byte-identical new module (Git blob e160437de36e24400cc8c65b1f34aa54347f3ba4) and copied actual existing CSV audit helpers. Synthetic assembly reports; actual filesystem, hash, CSV escaping, both sides, identity and side mismatch, duplicate, formula, bounds, invalid angle/number, stale hash, promotion, no-overwrite and no-output-on-failure checked. No real KiCad or Gerber invocation locally (git DNS failure; Bun/KiCad absent). Real RR/RC integration now covers both CSVs, explicit flag requirement, hashes, nonoverwrite and out-of-board center refusal; new full CI pending. Next: check final head and repair genuine failures, then authenticated hosted assembly preview delivery and browser evidence editing; broaden THT/zones/silk and interactive DRC. No new dependencies, user-design edits, orders or payments.


## Hosted common-side assembly preview — 2026-12-19 JST

PR #428 final head f3fdf975 passed build/Chromium 50489118194, manufacturing 50489118187 and container 50489118222; squash merged 29a4f60314cfccf964481a10278410d9ace94f77.

New authenticated same-origin GET/HEAD/POST `/api/common-side-assembly-preview`. Submit JSON `{document,localEvidence,corrections:null}` to obtain a ZIP with the exact source request and corrections-template.json. Fill all per-reference numeric offsets and explicit datum/orientation sources; preserve identities and binding fields. Resubmit the same serialized document and localEvidence with corrections set to that completed template. The stateless service rebuilds the model and fresh independent KiCad plots/DRC/parts and POS/profile audit, verifies document and frozen footprints, and returns source-request.json plus the four existing review-only CSV preview files. Existing request/ZIP hash headers, size and single-job limits, Basic auth on hosted deployment, same-origin and subprocess environment isolation retained. No persisted server session, no supplier or factory verification, no order approval. The input digest is sensitive to JSON object key order; preserve the submitted document. Plot-only API unchanged. Browser UI and combined Gerber+assembly snapshot ZIP not yet implemented.

Real HTTP tests extended for both RR/RC fixtures, including template blanks, completed nonzero corrections, exact ZIP inventories/hashes, stale document and changed local-evidence mode, auth and origin rejection. Local git DNS resolution failed; Node available, Bun/KiCad CLI unavailable. New real tests not executed locally; require final-head CI before merge. Next: browser template editor and bounded ZIP validation, check hosted proxy timeout behavior, then common THT/zones/silk and interactive DRC. No dependency, existing user design, approval gate or order changes.


## Browser common-side assembly evidence and CSV delivery — 2026-12-19 JST

PR #429 final head f2e9299 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50494126580), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50494126620), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50494126582); squash merged 79bf588206ec6c25528da2c2bea498cf55403399.

Candidate: common schema-4 working-copy panel now has a two-phase assembly template/CSV download flow. Require fully routed accepted copy, same-origin capability probe and explicit transmission consent for each request, shared bounded streaming ZIP and SHA-256 transport checks, exact request echo, bounded ZIP inventory and no approval flags. Display immutable per-reference identity/side and five initially blank numeric/evidence inputs; reject blank/out-of-range corrections before sending. No persistence or automatic guesses. On accepted edits or file reload discard template; asynchronous results require the original epoch/copy/catalog. Reuse existing fflate and CSV parser. Compare manifest hashes, report and input identities, model-to-POS datum, mirrored bottom offsets and angle convention, board bounds and CSV parity. Template digest fields are server-issued bindings, not browser-recomputed Python JSON or authenticated supplier evidence. Output review-only separate ZIP; no unified Gerber/assembly snapshot yet.

11 isolated V8 assertions passed against the fetched actual verifier and existing CSV parser with synthetic entries and mocked unzip, text decoding and digest functions. Three changed JS files syntax parsed (imports adapted; no full module loading). Real two-phase HTTP ZIP regression extended for RR/RC, including wrong source, extra entry, wrong side, prefilled template, altered file and rehashed shifted CPL; actual Chromium interaction test uses mocked template transport and checks empty inputs, incomplete submission and edit invalidation on both fixtures. New CI not yet verified. Local git DNS still fails; Node available, Bun/KiCad absent. Next: finish CI and fix failures, then combined Gerber/assembly snapshot ZIP and hosted proxy timeout measurement/optimization; broaden THT/zones/silk and live clearance. No dependencies, existing user designs, approval promotion, orders or payments.


## Hosted unified common-side manufacturing snapshot — 2026-12-20 JST

PR #430 final head f8a30ee7 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50500637325), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50500637209), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50500637320); squash merged 899020fd065aee5d6983cd084cb6996503a7185e.

New opt-in authenticated same-origin GET/HEAD/POST `/api/common-side-combined-review`. Use the existing assembly-preview endpoint to obtain a correction template, fill explicit evidence and submit the completed envelope unchanged to the combined endpoint. No default corrections. Reuse a single fresh independent common-side build, existing model DRC/Gerber/drill/net checks and fresh POS/profile/correction validation. Exact same private review directory supplies 11 Gerber layers, drill files when present, native board and provenance, raw anchor tables, and the JLCPCB-header review-only BOM/CPL and correction report. Recheck cross-bindings against actual archived bytes (board/model/document/footprints/plot manifest/model audit, raw BOM/placement and outline). Root source-request.json and combined-manifest.json bind all member hashes; retain existing auth, origin, single-job, transport digest and 32 MiB bounds. Old plot and assembly endpoints unchanged. No order qualification, supplier authentication, stock or factory angle verification; no new dependencies. Browser combined download and client verifier not yet implemented. Same rectangular zone-free SMD four-layer scope; THT/zones/silk and real-time DRC remain separate.

Added real authenticated HTTP integration to both RR/RC KiCad fixtures (success, auth/origin, blank/stale corrections, archive and cross-hash parity, rehashed different board rejection). Local Python compiled and executed the exact new combine function (4,224 chars, matching FNV-1a 2004427872), 11/11 isolated tests passed using actual ZIP/hash processing with synthetic inputs; no real plot/POS parsing in local tests. Local git DNS resolution failed, Node/Python available, Bun/KiCad CLI absent. New full CI pending. Next: finish CI, browser combined ZIP validation/download, then bound total request runtime to proxy budget and expand common physical editing scope. No existing user designs, approval gates or orders changed.

## Browser unified common-side manufacturing download — 2026-12-20 JST

PR #431 final head 0fefddf08 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50506473320), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50506473282), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50506473248); squash merged 63ba2ffc67a472175978c29b209d4777d97f76dc. Manufacturing job 155841053448 explicitly logged authenticated combined HTTP delivery, cross-snapshot rejection, and DRC/Gerber/drill/net audit success on both RR and RC.

Candidate: add a separate combined ZIP download button to the schema-4 browser panel, reusing the same explicit correction template, consent, same-origin capability probe, request/response transport hash, streaming limit and stale-copy guard. Verify exact bounded combined inventory, all root manifest SHA-256 entries and review-only flags, existing plot/model/DRC/drill/net evidence and raw anchor table digests, common design and board/footprint provenance, actual Edge.Cuts digest and fresh correction report cross-bindings; reuse the existing assembly verifier on the already extracted preview entries to check coordinates, side, angle and BOM/CPL parity. No additional decompression or dependency. Existing plot-only and assembly-only paths remain selectable. No fresh browser DRC replay, signature, supplier/stock/factory angle verification or order approval.

11/11 isolated V8 assertions passed on the fetched actual updated verifier and CSV parser with synthetic two-sided data, mocked ZIP extraction, text decoding and deterministic noncryptographic digest adapters. Full JS module syntax parsed with imports adapted. Actual RR/RC HTTP output retained for new Node verifier tests with rehashed board and CPL modifications; Chromium regressions exercise incomplete input, wrong capability and stale-template invalidation. New full CI pending, not a local KiCad/Chromium pass. Next: confirm final-head CI, fix failures before merge, then total request timeout budget and wider THT/zones/silk and interactive clearance. No user design changes, dependency changes, orders or payment.


## Shared assembly request deadline — 2026-12-20 JST

PR #432 final head 6b0b18ee passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50549723810), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50549723842), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50549723766); squash merged 6ab2f7276b24101306688e7570b16b04c76a5e2d.

Candidate: the stateless common-side assembly and combined endpoints now share one 330-second monotonic processing budget across conversion, template audit and corrected POS/CSV audit, rather than allowing three independent 180-second subprocess waits. Keep the existing 180-second per-stage ceiling, check remaining budget before spawning, after spawning, after completion and before returning ZIP bytes. Kill the stage process group and reap the parent when its wait expires; no partial archive or order qualification. Reserve nominal 70 seconds before the actual deploy/Caddyfile 400-second response-header limit. This is a subprocess budget and completion check, not a hard deadline for all filesystem/compression/cleanup, ingress or network operations. Other endpoints retain prior behavior.

Local seven isolated Python assertions passed (three actual Python subprocess executions, four mocked timing/admission cases) on the identical helper text (1122 characters, FNV-1a 2643568553). Local git DNS failed; Bun/KiCad absent. The actual RR/RC authenticated HTTP regression now includes forced zero-budget rejection, non-order-ready JSON and successful same-request recovery after restoring budget; CI also runs the seven stage tests against the imported real server module. New full CI pending. No new dependency, DRC relaxation, existing user design changes or orders. Next: verify final-head CI, measure real per-stage latency and extend the common side-aware THT/zones/silkscreen path by reusing existing independent engines.


## Common-side manufacturing timing diagnostics — 2026-12-20 JST

PR #433 final head 7111167d passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50554684280), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50554684272), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50554684277); squash merged dbdc644a1b22e8ee7e0fa0807824fc8692be9cea. Manufacturing job 155991327699 logs seven stage-budget tests and authenticated combined HTTP delivery/cross-snapshot rejection on both RR and RC.

Candidate: record monotonic per-request model conversion, template audit, optional correction/POS audit and ZIP packaging elapsed milliseconds, plus total through temporary-directory cleanup, mode and outcome. Emit one JSON diagnostic to the service stderr without document data, file paths, hashes, credentials, error messages or client identity. No output ZIP/HTTP schema changes; failed log sink does not alter the result. Recheck shared deadline after temporary-directory cleanup, still no hard preemption of in-process work or network guarantee. Existing DRC and no-order gates unchanged.

Four isolated Python timing tests passed on copied identical new helper and wrapper (1801 characters, FNV-1a 4087297776), with mocked inner build/clock where appropriate. CI extends the imported server's test class and both real RR/RC authenticated HTTP fixtures to check phase coverage, nonnegative times, rejection and recovery. New CI pending. Local GitHub DNS lookup fails; Bun/KiCad CLI unavailable, so no local real KiCad latency claim. Next: read measured stage timings from full CI; then integrate THT, zones and silkscreen with the common side-aware model using the existing independent engines. No dependencies, user-design edits, order qualification or payment.


## Mixed four-layer graphical placement — 2026-12-21 JST

PR #458 final head 1897165 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50737790283), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50737790278), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50737790438); squash merged 610b250.

Candidate: enable the existing 0.25 mm snap, pointer-captured PCB placement gesture in the explicit mixed four-layer editor. Clone THT annuli and holes in the temporary nonselectable ghost, preserve layer, mounting side and rotation, and use the same atomic mixed model placement admission on release. Routed components still require removing attached routes before movement; Esc, pointer cancellation and rejected model edits leave the working copy unchanged. No new geometry engine or DRC/approval change. Added Chromium regressions for both connector/resistor and connector/capacitor fixtures (routed rejection, THT drag on inner layer, bottom SMD drag, cancellation, out-of-board rejection, exact saved design and reload). Full CI pending. Next: verify actual browser tests and fix failures; then integrate mixed-side four-layer zone and silk model admission with the existing fill and plot engines. No stock claims, existing user design edits or orders.

Ten isolated V8 assertions passed on the fetched candidate's actual pointer handlers, with mocked SVG DOM, coordinate transform and edit callback: mixed plated ghost, stripped identities, translation, THT datum, bottom rotation/side, cleanup, routed rejection, pointer cancel, stale epoch and click/no move. The entire fetched editor parsed with imports/exports removed. Direct git DNS failed; Node and Chromium present, Bun/KiCad CLI absent. Full new browser and manufacturing CI still required.


## Mixed placement keyboard fine adjustment and CI repair — 2026-12-21 JST

PR #459 initial head 5742b4e: [independent manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50746898935) passed; [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50746898887) failed at the stale disabled-drag expectation (browser_editor.py line 6189), after the earlier new mixed drag checks had run. [Container](https://github.com/temesotejam/pcb-workbench/actions/runs/50746898996) failed at Compose host port 443 allocation, after the isolated backend smoke passed. Keep PR open until final-head all three workflows pass.

Candidate: in PCB drag mode, focus the SVG and use unmodified arrow keys for 0.25 mm relative movement of the selected component. Reuse the same atomic PCB placement edit, keeping side, rotation, bounds and routed-endpoint guards. Ignore keys during active drag/sketch or with modifiers. Add real Chromium assertions for routed rejection, inner-layer THT, bottom SMD, disabled mode and exact saved JSON in both mixed coupons. Fix the stale disabled expectation without removing existing functional checks. Thirteen isolated checks on the exact new handler with mocked editor state/edit callback passed, and the whole fetched candidate editor parsed with imports/exports stripped; no new local Chromium pass claimed.

CI-only Compose override replaces fixed host port publications with dynamically assigned loopback ports, queries the published addresses, and passes them to the TLS smoke client. Production Compose, canonical Host/Origin, hostname verification against CI CA, HSTS, HTTP redirect, authentication and real KiCad assertions remain unchanged. Docker/Bun/KiCad not installed locally and direct git DNS failed. Final CI pending. Next: verify final-head workflows and fix failures, then integrate mixed-side four-layer zone/silk model admission and independent filled copper output using existing engines. No user design edits, dependencies, approval promotion or orders.


## Common side-aware pad contact advisory — 2026-12-21 JST

PR #459 final head c9e6fd0 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50753954048), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50753953971), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50753953966); squash merged a574f78.

Candidate: use the existing projected pads in the side-aware browser editor to highlight cross-component outer-copper contact candidates. Cardinal rectangular SMD pads are compared only on a common layer; plated circular outer envelopes apply on all four layers. Contact includes tangency, and a plated circle's hole is intentionally not subtracted (conservative). No same-component, pad-to-track, drill-clearance, net, courtyard, or minimum-clearance claim. Scan at most 100,000 pairs; retain the first 40 contacts for highlighting, show incomplete status for unsupported shapes or exhausted budget. Advisory only: no edit rejection, model mutation, dependency or DRC/approval gate change.

Thirteen isolated V8 assertions passed on the new actual geometry helper with synthetic inputs, and the edited browser module parsed with imports/exports removed. Persistent Node regressions and a real Chromium test for both mixed coupons added (move a bottom SMD pad onto the projected J1 plated pad, show warning on appropriate layers, restore placement and clear warning). Full new CI pending. Next: verify final head, fix regressions, then integrate zone and silk admission with the existing KiCad engines; extend placement feedback to minimum clearance and route obstacles. No stock claims, user-design changes or orders.


## Common side-aware reference pad clearance — 2026-12-21 JST

PR #460 final head fc3e051 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50763125836), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50763125804), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50763125917); squash merged 260b05fd.

Candidate: extend the existing bounded outer-pad scan with exact nonnegative rectangle/rectangle, circle/circle and circle/rectangle separation. Adjustable reference gap 0–5 mm (0 disables, default 0.2 mm), same-layer, same-net exemption only for known assignments, conservative unassigned pins, including same-component distinct pins. Orange highlights separate from red contact warnings; no model writes, manufacturing rule changes or DRC gate changes. 21 isolated V8 assertions on actual helper and module syntax check passed. Persistent Node regressions and Chromium checks for both mixed coupons added; full CI pending. Next: confirm CI, integrate mixed-side four-layer zone/silk with existing KiCad fill and plot engines; then route obstacles. No new dependencies, user design edits or orders.


## Common side-aware pad-to-route clearance advisory — 2026-12-21 JST

PR #461 final head 0e5a089 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50772521311), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50772521364), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50772521328); squash merged ea67d33.

Candidate: add bounded pad-to-track/via outer copper clearance feedback in the common side-aware browser, sharing the existing adjustable 0–5 mm advisory value. Rectangles use exact centerline-to-rectangle distance (slab intersection and closest vertices); circular plated pads and vias use outer disks; straight tracks are round-ended capsules. Known same-net pairs exempt, unassigned conservative, SMD only matching layer, plated pads and through vias all layers. Orange highlight for pad/segment/via candidates, prior red contact retained; maximum 100,000 pairs and first 40 results with explicit incomplete status. No model writes, routing rejection or approval gate changes. Not track-to-track/via-to-via, drill, zone or independent DRC.

33 isolated assertions passed using the actual candidate geometry module and new test block with assertion adapter; edited browser module syntax parsed with imports/exports removed. Persistent Node tests and existing two mixed coupon Chromium regressions extended, including toggle, visible segment/pad and exact saved document. Full new CI pending. Next: verify final head and fix, then prioritize mixed four-layer zone/silk integration using existing KiCad fill/plot engines. No dependencies, inventory claims, existing user design edits or orders.


## Common side-aware routed-copper advisory — 2026-12-21 JST

PR #462 final head 6e3b57f passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50782734752), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50782734856) and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50782734821); squash merged 2043b12.

Candidate: reuse the existing scanCopperClearance sweep and exact capsule/disk geometry on committed four-layer tracks and through-vias, with stable index IDs for orange highlighting. Per-layer findings (via/via may count four times), known same-net exemption, conservative unassigned IDs, 5,000 expanded primitives/100,000 comparisons/40 highlighted findings with incomplete status. Zero disables the new advisory; no model writes, manufacturing gate changes or live draft routing. 23 isolated V8 assertions on the actual shared kernel and candidate adapter; edited UI syntax parsed. Persistent Node tests and two mixed coupon browser status/toggle regressions added; full new CI pending. Next: confirm CI, add positive browser conflict fixture, then integrate mixed four-layer zone/silk using existing KiCad fill/plot engines. No dependencies, user designs or orders changed.
