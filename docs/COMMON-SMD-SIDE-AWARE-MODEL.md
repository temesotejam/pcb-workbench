# Common SMD side-aware model — 2026-12-19 JST

PR #418 final head 1e20e88 passed build 50427271386, manufacturing 50427271249 and container 50427271207; squash merged fa13d0c2b3deef78805c7bd59987b23b30c40d27.

New explicit common schema-4 SMD review adapter retains original frozen reference evidence and logical/schematic data. Re-admit a bounded top-only route-free skeleton using the existing common validator, then validate the actual side-aware project, exact numbered cardinal rectangular SMD pads, route endpoints and via transitions. Reuse the detached serializer. No supplier geometry substitution or approval promotion. Existing top-only common API unchanged. Reject artwork, zones, THT, unsupported geometry; conservatively require the top-only skeleton to fit as well. Output is nominal board/preview, not independently verified fabrication.

```sh
node scripts/workspace-common-side-review.mjs preview INPUT.json
node scripts/workspace-common-side-review.mjs edit INPUT.json EDIT.json > NEW.json
```

Explicit PCB placement and add/update/remove route edits; attached copper must be removed before moving/flipping components. Optional --local-evidence is explicit, never a catalog write. Synthetic RR/RC fixtures with frozen asymmetric pads, actual reference serializer, layer change and invalid cases added. Full CI pending. Local git DNS failed; Bun/KiCad unavailable. Next: verify CI, add browser controls and real KiCad DRC/Gerber/drill parity on these common documents before any hosted manufacturing route. No new dependencies, user design changes or orders.

Local isolated V8 run: 66/66 assertions from the committed RR/RC test passed using 15 fetched actual repository modules, with ESM imports/exports adapted and JSON-clone/UTF-8-length adapters for the isolated runtime. No geometry, serializer, routing or admission mocks. Both new module/CLI bodies passed syntax parsing after import adaptation (CLI import.meta replaced for parse only). This is not a Node full-suite, real KiCad, hosted or browser result. Full final-head CI required before merge. Local-evidence option and update-route path not individually exercised in this run.
