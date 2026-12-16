# Common four-layer browser fill — 2026-12-17 JST

PR #372 final head 1d4a86c passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/49823112520), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/49823112386) and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/49823112389); squash merged 08da8bf104f5da1bf53ffe54514e50a68e92591f.

Candidate: schema-4 editor explicit same-origin fill request with strict discovery, bounded streaming JSON, SHA-256 request binding, consent for local evidence, exact accepted document guard, and existing zone connectivity preflight. Reuse contour validator with explicit fourLayer opt-in; default schema-3 profile unchanged. Draw all four layers or selected layer behind pads/tracks, suppress trace-only ratlines only on accepted service result, restore on clear/JSON input/committed edit. Draft waypoints are not submitted. No persistent approval or model edit. No dependencies, orders or existing user-design changes.

Actual candidate parser passed 13 isolated V8 assertions with synthetic data, including two-layer compatibility, cross-profile, hash, evidence opt-in, duplicate zones, wrong layer, out-of-bounds and degenerate contours. Editor/test JS parsed with imports adapted. Added Chromium synthetic transport tests and actual KiCad parser regressions for SMD and mixed coupons; not yet executed locally. GitHub clone DNS failed; Bun/KiCad unavailable. Require all three final-head workflows before merge.

Next: CI repair if necessary, explicit browser four-layer plot ZIP retrieval with bounded archive validation and stale-result guard; then common four-layer autorouting, silk, stackup and BOM/CPL. Actual hosted deployment remains unverified. No fabrication qualification.
