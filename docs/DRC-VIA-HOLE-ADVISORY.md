# Through-via hole advisory — 2026-12-09 JST

PR #223 passed [build](https://github.com/temesotejam/pcb-workbench/actions/runs/48197734533), [container](https://github.com/temesotejam/pcb-workbench/actions/runs/48197734548), and [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/48197734544); squash merged e0fdbfb.

Candidate: opt-in checks in both editors for committed manual through-via drill diameter, radial annular width and hole-edge separation, independent of net and copper layer. Reference defaults 0.3/0.15/0.25 mm, respectively, not a JLCPCB process profile. Hole counted once per route waypoint, duplicate/coincident holes flagged, bounded comparisons and output, missing route geometry marks incomplete. No order approval or data mutation. Excludes component holes, slots, automatic copper, zones and actual drill tolerances.

54 isolated V8 assertions passed on actual footprint, route and candidate scan modules and RR/RC synthetic pad fixtures across both schemas; both editor scripts parsed with ESM adapted. Added Node regressions in project-model.test.mjs. Full Node/Chromium and KiCad CI not yet verified. Next: verify candidate CI, real browser checkbox/invalidations, evidence-backed parts, hosted independent verification and wider manufacturing rule coverage. No orders or user design edits.
