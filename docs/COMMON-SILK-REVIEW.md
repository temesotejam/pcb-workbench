# Common two/four-layer legend review — 2026-12-17 JST

PR #377 final head 62ee24a passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/49911295353), [independent manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/49911295428) and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/49911295366); squash merged at bca5a18b58a7670b268c390dcea4bb304c9cc869. Real hosted browser autoroute regression is now part of the passing suite.

## Candidate
- Explicit zone-free schema 3/4 artwork admission and transactional add/update/remove stroke or editable ASCII label in `site/common-silk-review.js`. Reuse the ordinary model's stroke/label validation and the existing reference KiCad serializer. Preserve frozen evidence, schematic, component placement and all existing tracks/vias; never persist a stripped copper model.
- Ordinary common editors/exporters continue rejecting nonempty artwork. The explicit projection is not an approval and cannot silently omit legend geometry. It does not yet integrate copper zones, browser UI, hosted API or auto-routing of artwork-bearing documents.
- `node scripts/common-silk-review.mjs INPUT.json NEW_DIRECTORY [--local-evidence]` requires a nonempty routed board, fresh independent DRC, plots F.SilkS/B.SilkS using KiCad and reuses the existing strict independent X2 legend geometry auditor. Check both side stroke counts against the validated model, bind file hashes and source board/rules/design, publish in a new directory with manifest last and DO_NOT_ORDER notice. This is silk-only nominal geometry; not a complete fabrication package, source identity, print process or assembly qualification. No new dependencies.

## Verification
- Twenty isolated V8 assertions executed against committed model, serializer and artwork wrapper for schema 3 and 4: line coordinates, count, original design retention, stable projection, reject invalid bounds/owned stroke deletion/label corruption, label update and removal. Bare admission and workspace/evidence resolution mocked; CLI parsed with imports adapted, not executed.
- Added real KiCad integration in the existing two synthetic local-evidence mounting families (SMD-only and mixed SMD/THT), both stack sizes: edit/delete, legacy rejection, full routed board DRC, actual two silk Gerbers, per-file hashes, input unchanged and overwrite refusal. Full CI pending.
- Local git clone/ls-remote fails DNS; Bun and KiCad absent. No full local test claimed.

## Next
Check final-head CI and repair any actual failure before merge. Then extend the explicit artwork-capable design workflow into the browser and combine with verified copper/zone plot delivery on the same snapshot; preserve review-only gates. No user-design edits or orders.
