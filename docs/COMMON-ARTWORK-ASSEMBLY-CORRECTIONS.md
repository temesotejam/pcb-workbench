# Common artwork assembly corrections — 2026-12-18 JST

PR #394 final head 1aad297 passed build/Chromium (50117311202), manufacturing (50117311305), hosted container (50117311472); squash merged 6fb2b044836234221132e95968cb71149e6fbc1d. Actual manufacturing job 154529867306 logged combined filled-board assembly anchor review success on SMD-only and mixed SMD/THT, each with 2 and 4 layers. Reviewed README, docs/ROADMAP.md, open branches/PR/issues, previous handoff and Actions.

New offline consumer for the existing opt-in --parts-review archive (no change to ZIP producer or hosted contract):

```sh
python3 -m scripts.common_artwork_assembly_candidate REVIEW.zip > corrections-input.json
# Fill all per-reference offsets (local X right, Y up), angle delta and two evidence descriptions.
# Null/unknown entries must remain unknown until evidence is obtained.
python3 -m scripts.common_artwork_assembly_candidate REVIEW.zip --corrections corrections-input.json > corrections-review.json
```

The CLI checks bounded archive inventory, byte lengths and digests, review-only flags, design reference/LCSC/placement parity, and re-runs existing KiCad 10 POS anchor/angle audit on the exact filled board. Existing detached correction template and coordinate engine reused. Evidence bound to revision, filled board and exact manifest bytes; incomplete, stale or mismatched corrections rejected. The result is a candidate calculation, not a supplier centroid or factory angle approval. All currently supported top-side parts, including mixed THT, are admitted; no automatic defaults. No fresh DRC, Gerber audit, catalog authenticity or JLCPCB origin qualification is claimed. Hashes are integrity links, not signatures. Do not upload these JSON files as CPL. Use new output paths when redirecting stdout.

Added real KiCad CLI regression to the existing four SMD/mixed x 2/4-layer fixtures: null template values, synthetic explicit offset/angle calculation, stale manifest, incomplete correction, tampered ZIP and original archive nonmutation. V8 parsed inserted regression block before final cwd refinement; local git DNS failure, Bun/KiCad absent, no Python or KiCad execution of new module claimed. Final-head CI required before merge.

JLCPCB official requirements checked: https://jlcpcb.com/help/article/pick-place-file-for-pcb-assembly and https://jlcpcb.com/help/article/bill-of-materials-for-pcb-assembly . Next: finish CI, validate explicit per-part evidence and coordinate frame relative to actual Gerber origin, then provide JLCPCB-format review-only tables and browser access. No dependencies, existing user-design edits, export gate relaxation or orders.
