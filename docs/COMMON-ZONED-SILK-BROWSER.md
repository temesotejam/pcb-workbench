# Common zoned artwork browser working copy — 2026-12-17 JST

PR #380 head 75d6300 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/49943807250), [independent manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/49943807071), [container](https://github.com/temesotejam/pcb-workbench/actions/runs/49943807037); squash merged 1d25886d81ee327a2d6d951597dc78cd793491c7.

## Candidate
- Extend the explicit common artwork working copy to admit schema 3/4 zoned snapshots. Reuse existing common zone and artwork validation on separated projections. All route, placement, schematic and evidence data stay on the same combined copy; old zone-only and silk-only exporter gates remain unchanged.
- Create/update/delete rectangular zones using existing project-model edits, select existing net and legal layer, edit bounds and clearance. Revalidate the complete combined snapshot after every edit. Add filtered draft zone outlines and inner-layer views alongside actual artwork strokes. No fill, connectivity inference, or manufacturing approval in browser.
- Save combined JSON for the independently verified CLI from PR #380. Disable nominal KiCad board download whenever zones exist: it would otherwise omit them. Current source copy and ordinary archives are not modified. No new dependency or network access.

## Verification
- 28 isolated V8 assertions passed for both schemas, using actual committed combined adapter plus actual project-model applyEdit/validateProject, with synthetic empty-part design and mocked common admission/workspace/board serialization and JSON clone/UTF-8 length adapters. Add/update/remove, artwork/zone preservation, invalid net/bounds/layer/extra field rejection, source unchanged, legacy rejection and nominal board gate. Both browser modules syntax-parsed after import/export adaptation. Not real browser or KiCad execution.
- Extended actual model/CLI fixture regressions on SMD and mixed SMD/THT in both stack sizes: edit and restore zones, preserve artwork and routes/evidence, reject bad edits, remove/readd zones and board gate. Added Chromium regressions on registered mixed fixture: zoned copy, inner-layer preview, editing, JSON save/reload, removal and 2-layer zone addition. New CI pending.
- Local git DNS resolution failed; Node present, Bun and KiCad absent. No actual new end-to-end execution claimed. No DRC relaxation, source part/stock claims, orders or user design modifications.

## Next
Confirm final-head CI and repair failures before merge. Add explicit authenticated combined zone/silk ZIP endpoint with distinct scope, request hash, strict combined manifest and all-file digest checks in browser. Integrate route/placement edits with the combined working copy subsequently; expand BOM/CPL/process qualification and deploy hosted service. No orders.
