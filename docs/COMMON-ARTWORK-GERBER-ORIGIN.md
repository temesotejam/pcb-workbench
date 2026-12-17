# Common assembly POS/Gerber outline frame — 2026-12-18 JST

PR #395 final head aa55979 passed build/Chromium (50129200449), manufacturing (50129200531), hosted container (50129200420); squash merged aa67002. Manufacturing job 154571614942 explicitly logged correction review passed for SMD-only and mixed SMD/THT, each on 2 and 4 layers.

New optional offline CLI:
```sh
python3 -m scripts.common_artwork_assembly_candidate REVIEW.zip --corrections corrections-input.json --verify-origin > framed-review.json
```

In addition to the existing exact archive/manifest and fresh KiCad POS audit, the opt-in reuses the existing strict rectangular Gerber outline auditor against dimensions taken independently from design.json. The selected archived plot must have a matching inventory digest and a unique X2 Profile file function. Absolute X-right/Y-up frame center is (100,-100) mm in the current model serializer. This checks actual archived outline strokes (including position, dimensions and stroke width), not all Gerber layers or factory origin. Correction output positions are unchanged; no full fresh Gerber/DRC, centroid, rotation, part authenticity, order or factory approval. Existing default CLI output and export gates remain unchanged.

Four real fixture regressions added: fresh POS/outline frame, unchanged corrections, mandatory explicit corrections, translated Gerber outline rejected even when manifest, outline identity and correction evidence hashes are recomputed. Inserted JS block parsed in V8; full new CI pending. Local git DNS failed; Node/Python available, Bun/KiCad absent. No local full-suite claim. No new dependencies, existing user-design edits, or orders.

Official guidance checked: https://jlcpcb.com/help/article/pick-place-file-for-pcb-assembly and https://jlcpcb.com/jp/help/article/advice-for-bom-and-cpl-files-preparation . Next: validate final-head CI, then JLCPCB-header review-only BOM/CPL tables bound to corrected report, explicit component evidence and separate factory/part qualification gates, then authenticated browser delivery. Do not treat generated review as ready for ordering.

## CI repair — 2026-12-18 JST

Initial head d3ecfb4: build/Chromium (50140925560) and hosted container (50140925588) passed; manufacturing (50140925492, job 154612837365) failed in the first four-layer SMD regression at the translated-outline negative assertion. The actual validator rejected the corrupted file with `Unsupported inner Gerber header`, not the expected geometry mismatch: the JS helper `encode` serializes JSON, so passing Gerber text added quotes and escaped line breaks. Commit 90d55bd uses raw UTF-8 bytes and checks exact round-trip text, preserving the intended strict geometry-mismatch assertion and all hash bindings. Production validation and order gates are unchanged.

Seven Node assertions executed locally on synthetic Gerber text: valid format detection, five coordinate commands shifted, raw-byte round trip, preserved header, old JSON-encoding mismatch, exact X displacement, changed hash. Not a KiCad or ZIP integration run. Local clone DNS failed and Bun/KiCad are unavailable. Require all three workflows on the final head before merge. Next: confirm four actual fixtures and implement JLCPCB-header review-only BOM/CPL conversion, with explicit evidence and separate order gates. No user-design edits, dependencies or orders.
