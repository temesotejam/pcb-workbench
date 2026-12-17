# Combined common zone and legend plots — 2026-12-17 JST

PR #379 final head 1b92ba7 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/49933564838), [independent manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/49933564926), [container](https://github.com/temesotejam/pcb-workbench/actions/runs/49933564870); squash merged d47610c6c20818af3e435c4b0748d10a191f1c20.

## Candidate
- Explicit `node scripts/common-zone-review.mjs INPUT.json NEW.zip --gerbers --silk [--four-layer] [--local-evidence]`. Admit the zone-only and artwork-only projections independently, require identical stripped design/evidence and matching reference board, restore both sets to a bounded snapshot. No silent fallback. Existing zone-only and artwork-only admission/exports unchanged.
- Append validated legend to bare reference before zone injection; KiCad refills and runs independent DRC. Plot copper/mask/paste/outline/drill and both legend layers from that same filled board. Reuse existing independent copper/zone/drill and exact legend stroke auditors. Legend is compared to the pre-fill reference because KiCad rewrites its formatting; plotted geometry comes from the filled board. Store legend in separate directory to keep existing strict copper inventory. New manifest format/scope binds full design, bare/filled board, rule/DRC and every plot hash in a fresh ZIP; old hosted/browser readers must not accept it as ordinary zoned output.
- Review only; no approval, source model/part identity/assembly qualification, process checks or production order. No dependencies added. No existing user projects modified.

## Verification
- Both changed modules syntax-parsed in isolated V8 after adapting module imports. 16 isolated assertions against the committed combined admission helper with mocked underlying zone/silk admission, board serializer, byte count and structural equality: both schemas, full data retention, source unchanged, wrong layer count/empty artwork, divergent evidence/board and combined size rejection. Not actual model or KiCad execution.
- Extended existing real KiCad fixture tests for both SMD and mixed SMD/THT mounting families in both stack sizes: full snapshot, line/label, invalid admission, explicit flags, fresh DRC, copper/legend inventories, hash bindings, no overwrite. Final-head CI pending.
- Local git DNS resolution failed; Node available, Bun and KiCad unavailable. No full local test claimed.

## Next
Verify final-head CI and repair failures before merge. Integrate explicit combined artwork/zone editing in browser; add authenticated combined ZIP delivery and browser integrity check using the new manifest, then expand BOM/CPL/process verification. No actual orders.
