# Common silkscreen browser editor — 2026-12-17 JST

PR #378 final head fa2d2a0 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/49924173933), [independent manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/49924173833) and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/49924173815); squash merged 2e8383c716e82025b2a4ec6437632d7a8f0b6964.

## Candidate
- Explicit zone-free schema 3/4 artwork browser working copy, copied from current committed common design or loaded from JSON; no autosave or existing archive writes. Reuse the validated common silk model API, label stroke ownership and reference board serializer. Add/update/remove free strokes and ASCII labels; top-view SVG uses actual generated strokes (bottom is already mirrored), with side filtering and advisory pad/copper overlay. Save full JSON or nominal KiCad board, never send to legacy fabricators. Replacing a copy requires confirmation; pending file reads are invalidated by a newer copy or committed edit.
- Source copper, schematic, parts and frozen evidence remain intact. Four-layer copy requires clean committed JSON and no pending route/autoroute. No new dependency, network operation, approval or order.
- Deliberate limitation: an isolated artwork panel, not simultaneous zone/copper/legend editing; normal route and fabrication workflows still reject artwork. Preview is advisory (does not depict full mask/holes or prove clearance); reference board is not independently checked in the browser.

## Verification
- 12 isolated V8 assertions on the committed UI module with synthetic DOM and mocked model/download: both schemas, line/label, filtering, retained source, rejection/rollback, deletion, replacement cancellation, JSON reload and stale read. Editor and new module parsed in V8 with imports adapted. Not real Chromium or model integration.
- Added real Chromium regression using existing local-evidence SMD fixture in both stack sizes: add line/label, layer filter, save/reload, update, invalid edit, deletion, original evidence/routes/components and ordinary storage unchanged. Pending CI. Previous actual KiCad silk regression passed for both SMD and mixed SMD/THT, both stacks.
- Local git ls-remote failed DNS; Bun and KiCad CLI unavailable; no complete local execution claimed.

## Next
Check all final-head CI and correct failures before merge. Integrate copper/zone and legend geometry into one verified output on the same full design snapshot; then hosted/browser delivery and expand BOM/CPL and process checks. No actual orders or user-design changes.
