# Mixed four-layer parts and anchor review — 2026-12-21 JST

PR #451 final head 76c5697 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50684106888), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50684106900) and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50684106884); squash merged 42d2115. Manufacturing job 156396116751 confirms the real Chromium download step succeeded.

New candidate: `node scripts/detached-mixed-four-layer-review.mjs INPUT.json NEW_OUTPUT_DIR --common-frozen --parts-review`. Re-admit frozen evidence with the existing resolved catalog, reuse review table generator for explicit schema-4 mixed THT/SMD and both sides, and audit parts and anchor coordinates/angles using actual KiCad 10 POS export of the same board already subjected to DRC and Gerber/drill/net checks. Three additional manifest-bound review-only files; no change to default 16-file hosted/browser inventory or detached geometry-only path. Case-insensitive duplicate references, unknown parts, unsupported side/zone/silk and invalid scope rejected. No qualified component centroid, JLCPCB rotation, current availability, assembly/production approval or orders.

Eleven isolated V8 checks passed using actual table source and synthetic parts; changed CLI syntax parsed with ESM adaptation. Added persistent unit regressions and actual KiCad tests on the two existing edited four-layer coupons (including new THT components and bottom SMD) with same board/design hashes, exact part/placement counts, anchor angles/sides, all artifact hashes, no-overwrite and legacy compatibility. Final-head CI pending. Next: repair if necessary, merge only after three workflows pass, then integrate optional parts review in hosted/browser flow with distinct scope and exact inventory; actual JLCPCB BOM/CPL requires qualified centroid/rotation evidence separately. No dependencies or user design changes.


## Hosted parts review — 2026-12-21 JST

PR #452 final head 3659342 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50690032297), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50690032310), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50690032370); squash merged 2b3e148.

Candidate: distinct authenticated GET/HEAD/POST `/api/common-mixed-four-layer-parts-review` with existing frozen-only envelope and job slot, reuses the CLI --common-frozen --parts-review and exact 19-entry ZIP inventory. Existing 16-entry plot endpoint unchanged. Reuse mixed parts CSV and model-datum audit validator with explicit mixed-side opt-in; bind the model coordinates/angles, top/bottom sides, references, LCSC numbers, same audited board and CSV hashes, and reject approval promotion. No centroid, JLCPCB rotation, inventory, or production qualification. JLCPCB's [CPL specification](https://jlcpcb.com/help/article/pick-place-file-for-pcb-assembly) requires component centroids, mm, side and CCW rotation; model anchors are not those qualified values.

Added HTTP auth/origin/capability/dispatch regression and live authenticated HTTP tests on both existing edited Chromium/KiCad coupons, including wrong-side and false approval rejection. Local GitHub DNS failed and Bun/KiCad are not installed; no new local suite pass claimed. Final-head CI required before merging. Next: browser parts capability and independent ZIP verification with explicit scope, cancellation/stale-snapshot guards; retain old endpoint and separately qualify actual centroids/rotations. No new dependencies, existing user-design edits or orders.


## Browser parts review — 2026-12-21 JST

PR #453 final head 56ead3d passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50696124456), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50696124509), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50696124480); squash merged 4bfa096.

Candidate: explicit mixed-only parts button reuses bounded authenticated same-origin transport, cancellation and stale-design guard. The existing 16-file geometry path cannot accept parts archives. Explicit 19-file scope validates all manifest digests, both review CSVs, exact model reference/LCSC/side/position/angle, KiCad board and anchor bindings and all negative approval flags. Shared model-datum verifier defaults to top-only for previous callers; mixed side is opt-in. Real browser manufacturing test now downloads the 19-file ZIP for both edited mixed fixtures; existing geometry-only test retained. Chromium rejection/dispatch tests extended. Local git DNS failed; Node present, Bun/KiCad absent. Full new CI pending. No actual centroid/rotation/stock/assembly qualification, dependency changes, user-design edits or orders. Next: final-head CI, then evidence-based mixed centroid/rotation workflow and broader generic board coverage.

17 isolated V8 assertions passed on the actual shared model-datum verifier with synthetic CSV/audit records (mixed/top-only admission, reference/LCSC/side, coordinates, angle, flags, hashes, formula cells and count). Both modified JS modules parsed with ESM syntax adapted. This is not real ZIP/hash execution. Added real-browser regressions using the actual downloaded archives: cross-scope rejection and rehashed wrong-side / promoted-centroid rejection. Require full final-head CI; no actual KiCad/browser regression success claimed for this candidate yet.


## Mixed assembly correction evidence — 2026-12-21 JST

PR #454 final head 005c6e4 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50702702736), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50702702468), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50702702499); squash merged bbc2c63.

New explicit CLI:
```sh
python3 -m scripts.common_mixed_four_assembly_candidate DESIGN.json > correction-template.json
# Supply actual source-backed offsets and orientation descriptions for every reference.
python3 -m scripts.common_mixed_four_assembly_candidate DESIGN.json --corrections corrections.json
```
Both calls rebuild a fresh common-frozen parts review with existing KiCad DRC, plot/drill/net and POS checks in a private temporary directory. Corrections bind canonical design, actual board and catalog hashes; all entries initially null, no automatic centroid/angle assumptions. Reuse the existing detached side-aware engine (unmirrored local X/Y up, bottom mirror X before CCW model rotation; explicit side-specific rotation correction). Reject incomplete, stale, wrong-side or out-of-board corrected centers. JSON review only, no CPL or source authentication, stock, factory orientation or production qualification. No change to existing hosted endpoints or user designs.

Added real manufacturing regressions for the two edited mixed THT/bottom-SMD coupons using synthetic nonzero offsets and 0/180-degree rotations, stale catalog, missing corrections, wrong side, outside center and approval promotion rejection. Local GitHub clone DNS failed, Bun and KiCad unavailable. Modified JS syntax parsed with imports adapted; actual new integration tests not yet run. Require full final-head CI. Next: confirm CI and correct failures, then add independent same-frame JLCPCB-header review CSV using existing preview logic, followed by hosted and browser evidence inputs. Real evidence must be supplied and independently checked; no orders.


## Mixed JLCPCB-header CSV review — 2026-12-21 JST

PR #455 final head af8c003 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50709016214), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50709016221) and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50709016216); squash merged b35b9a8.

New candidate:
```sh
python3 -m scripts.common_mixed_four_assembly_candidate DESIGN.json --corrections corrections.json --jlcpcb-preview-dir NEW_DIRECTORY
```
Fresh private fabrication and POS review, then re-read and hash-check the actual Edge.Cuts Gerber, verify its profile X2 identity and exact four strokes via existing mixed outline audit in the absolute POS frame. Reuse the common-side CSV writer with explicit mixed-four scope; exact JLCPCB headers (see [BOM](https://jlcpcb.com/help/article/bill-of-materials-for-pcb-assembly), [CPL](https://jlcpcb.com/help/article/pick-place-file-for-pcb-assembly), updated 2026-09-09), matching designators, LCSC, side, corrected position and angle; exclusive new directory with two REVIEW_ONLY CSVs, correction report and hash manifest bound to design/catalog/board/outline. Old two-layer and JSON-only paths remain available. Separate fresh Gerber exports may differ in timestamps; compare geometry rather than cross-run bytes. No centroid, factory orientation, stock, actual assembly qualification, DRC gate relaxation or orders.

Five isolated Python unit tests passed locally (actual modified CSV module and test file matched Git blob hashes; relevant existing CSV dependency functions copied, not full checkout). Synthetic records only. Integration JS parsed with imports removed in async wrapper. Added tests on both existing real mixed coupon fabrication paths including output rows, hashes, no overwrite, rehashed wrong profile rejection. Full new CI pending. Git direct DNS failed; Bun and KiCad absent locally. Next: verify final-head CI and fix failures; then hosted correction/CSV review API and browser evidence input, keeping scope distinct and all production flags false. No dependencies or existing user designs changed.


## Hosted mixed four-layer combined assembly preview — 2026-12-21 JST

PR #456 final head f6d8ce6 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50715882928), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50715882880) and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50715882865); squash merged a2812a5.

Candidate: authenticated same-origin GET/HEAD/POST `/api/common-mixed-four-layer-assembly-preview`. POST JSON envelope has exactly `document` (common persistent schema-4 frozen mixed project), `localEvidence: false`, and `corrections: null` to obtain a two-entry ZIP (unfilled template and exact source request). Submit the filled template as `corrections` with the same document to request the combined review. Every call generates a fresh private review with the existing independent KiCad DRC, Gerber, drill, net and POS gates. Evidence remains bound to the exact canonical design, board and catalog; stale/missing/wrong-side evidence is rejected, not silently rebound. Corrected response is a 24-entry ZIP: the exact 19-entry fabrication/parts review plus four assembly-preview files and source-request.json. Recheck CSV manifest, approval flags and actual same-run design/catalog/board/profile hashes; bound the expanded and compressed size; reject duplicate request keys, local evidence, non-finite numbers and client archive inputs. The previous 16/19-entry endpoints and CLI are unchanged. The source request is included for review and may contain private design data; the service remains authenticated and single-user.

Seven isolated Python unit tests passed using the actual new module and test file (both Git blob hashes matched local copies), real ZIP and SHA-256 with synthetic fabrication data and mocked correction engine/bounded reader. Added HTTP GET/HEAD/auth/origin/dispatch/hash tests and two real KiCad mixed coupon integration paths comparing exact bundled outline and corrected CSVs. Full new CI pending; direct git DNS failed, Bun/KiCad CLI unavailable locally. No evidence qualification, no new dependencies, no existing user design edits and no orders. Next: confirm all three final-head workflows, repair if necessary, then expose browser template/evidence editing and exact 24-entry verification; expand generic design and part coverage, layer-aware copper zones/silkscreen and real centroid/rotation evidence. Do not treat REVIEW_ONLY output as an approved JLCPCB order.


## Browser mixed four-layer assembly review — 2026-12-21 JST

PR #457 final head 4697324 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50722990803), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50722990791), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50722990806); squash merged 4c8aa70.

Candidate: existing common-side editor now enables correction template input for routed frozen mixed four-layer designs, uses explicit same-origin combined endpoint, disallows local evidence and CSV-only mixed export, collects every reference's offsets and sources, and invalidates stale results using existing design/catalog epoch guard. A 360-second browser timeout bounds the request. Reuse existing correction/CSV verifier and 19-entry mixed fabrication verifier; enforce exact 2/24-entry inventories and request echo, preview SHA-256, same-run board/catalog/design/outline and original parts/anchor bindings, independently recompute corrected positions and compare CSV values. Separate DO-NOT-ORDER filename. Existing SMD-only paths retained. No source authenticity, real center/angle, stock or production qualification.

Ten isolated template verification checks passed on fetched JS with synthetic ZIP adapter and ASCII decoder (not real ZIP, SHA or KiCad); three changed JS files parsed in an async wrapper with imports removed. Added real hosted two-coupon KiCad archive checks including altered CPL with recomputed manifest hash and wrong catalog/request, and Chromium rejection/dispatch regression. Full new CI pending; no claim of real browser download success yet. Next: confirm final-head CI, fix failures, add successful actual Chromium mixed template/edit/download with stale rejection, then expand generic parts/topologies and unify multilayer copper zones and silk. No new dependencies, existing user-design edits, stock guesses or orders.
