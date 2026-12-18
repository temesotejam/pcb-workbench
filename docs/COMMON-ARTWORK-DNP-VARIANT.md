# Common artwork DNP assembly variant — 2026-12-18 JST

PR #404 final head adc1f2b passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50250632891), [independent manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50250632945), and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50250633044); squash merged 99310875d03ff1ead36443aa3cf2c8eca1c4af22. Manufacturing job 154984877844 logged both actual Chromium common-artwork correction/download workflows. Reviewed README, docs/ROADMAP.md, main, open PR/issues (no open issue observed), prior handoff, final-head checks/reviews. Previous review-only export and UI are preserved.

## Explicit DNP (do not populate) selection

```sh
python3 -m scripts.common_artwork_variant REVIEW.zip corrections.json variant.json NEW-DO-NOT-ORDER-variant.zip
```

The new selection JSON has exactly format (pcbwb-common-artwork-assembly-variant-input), version (1), revisionSha256, boardSha256, reviewManifestSha256 (copy exact values from the existing correction input) and excludedRefs (array of exact reference designators). At least one and fewer than all components must be selected for omission. Duplicate, unknown, differently cased references, wrong bindings, unknown fields and duplicate JSON keys reject. No inference of DNP or supplier identity.

The existing full corrected-table review performs fresh independent KiCad POS and archived Gerber outline parity before the new filter. Every retained row is unchanged; the same exclusions apply to both BOM and CPL. A distinct variant-review manifest includes full table hashes, total and populated counts, explicit excluded refs, original correction report, selection and per-file hashes. Output is created exclusively; existing files and original design/archive remain untouched. The full correction input is still required even for excluded parts. No changes to board footprint, paste, copper, Gerber, DRC or part eligibility; no board-level DNP attribute or production claim. Existing hosted API and browser verifier intentionally continue to accept only the previous full-table contract. This is a first functional variant-export step, not complete DNP or bottom-side support.

Official CPL columns and side/rotation conventions: https://jlcpcb.com/help/article/pick-place-file-for-pcb-assembly (2026-09-09). No fabricated part identities or stock.

Local Python: six persistent unittest cases passed (including subtests for missing/duplicate/unknown refs, all excluded, exact bindings, malformed CSV, duplicate keys, quoted text and source preservation). Earlier 15 isolated assertions passed. Both module and test copies matched committed Git blob hashes 3c61affe432f07f22483da951e5b0d39cd48076e and 991dff2730979a900350f4b5cacc2294ec445e2b. Git clone DNS failed; Bun and KiCad absent locally. New CLI ZIP integration not yet executed locally. Added tests in manufacturing CI and four existing generic KiCad fixtures (2/4-layer SMD/mixed), with stale selection rejection, exact filtered row comparisons, retained full report and hashes, exclusive output and source preservation. Require final-head CI before merge. No user designs, external dependencies, approval flags, orders or payments changed.

Next: verify all workflows; fix any genuine failure; then explicit model-level assembly variant/DNP editing and hosted/browser integration, paste policy verification, bottom-side physical geometry/parity, real-part eligibility and durable per-user project hosting. Do not treat the current top-only synthetic review fixtures as production qualification.
