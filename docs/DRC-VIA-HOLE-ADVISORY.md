# Through-via hole advisory — 2026-12-09 JST

PR #223 passed [build](https://github.com/temesotejam/pcb-workbench/actions/runs/48197734533), [container](https://github.com/temesotejam/pcb-workbench/actions/runs/48197734548), and [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/48197734544); squash merged e0fdbfb.

Candidate: opt-in checks in both editors for committed manual through-via drill diameter, radial annular width and hole-edge separation, independent of net and copper layer. Reference defaults 0.3/0.15/0.25 mm, respectively, not a JLCPCB process profile. Hole counted once per route waypoint, duplicate/coincident holes flagged, bounded comparisons and output, missing route geometry marks incomplete. No order approval or data mutation. Excludes component holes, slots, automatic copper, zones and actual drill tolerances.

54 isolated V8 assertions passed on actual footprint, route and candidate scan modules and RR/RC synthetic pad fixtures across both schemas; both editor scripts parsed with ESM adapted. Added Node regressions in project-model.test.mjs. Full Node/Chromium and KiCad CI not yet verified. Next: verify candidate CI, real browser checkbox/invalidations, evidence-backed parts, hosted independent verification and wider manufacturing rule coverage. No orders or user design edits.

## Configurable reference rules — 2026-12-09 JST

PR #224 head af5de52 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/48206549881), [container](https://github.com/temesotejam/pcb-workbench/actions/runs/48206549888) and [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/48206549784); squash merged 4cda29a.

Candidate: both editor views expose independent min drill, radial annular width and hole gap inputs (0–5 mm, defaults .3/.15/.25), only evaluated when the advisory is enabled. Ordinary editor recomputes; detached editor invalidates on input and requires explicit recheck. Empty/nonfinite or out-of-range values reject via the existing scanner. Inputs are ephemeral, no design/storage or manufacturing gate changes. Added actual Chromium interaction regression for both views and model regressions for RR/RC on both stacks. 72 isolated V8 assertions passed on existing geometry modules and synthetic pads; full browser/Node CI pending. Full editor syntax was not independently verified (ESM adaptation failed). No orders. Next: confirm CI, source-backed manufacturing rule profiles and evidence-backed part admission; component holes and hosted independent verification remain open.
