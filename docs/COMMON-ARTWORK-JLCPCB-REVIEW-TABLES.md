# Common artwork JLCPCB-header table review — 2026-12-18 JST

PR #396 final head 7d0cd40 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/50152277938), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50152277812) and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50152277769); squash merged f13506d. Actual manufacturing job 154652831938 logged successful POS/Gerber frame and explicit correction reviews for 2/4-layer SMD and mixed SMD/THT.

New opt-in:
```sh
python3 -m scripts.common_artwork_assembly_candidate REVIEW.zip --corrections corrections-input.json --verify-origin --jlcpcb-review-zip DO-NOT-ORDER-tables.zip
```

Only after fresh independent KiCad POS and archived Gerber outline parity, the same bound explicit correction evidence, and existing part/placement checks, generate a separate ZIP with JLCPCB-header BOM and CPL, correction-review JSON, DO_NOT_ORDER marker and manifest binding all four files to source revision, filled board, original review manifest, source BOM and source placement digests. One row per reference; CSV uses UTF-8, CRLF, standard quoting, mm and candidate CCW degrees (six decimals, normalized rotation). Current combined input scope remains top-side SMD and supported THT, not arbitrary bottom-side or DNP designs. No grouping, supplier authentication, stock, physical centroid, factory orientation, process, factory origin or production approval. No automatic order or existing-file replacement. The ZIP intentionally omits Gerber (source ZIP is retained separately), and is not an order package. Existing CLI default unchanged.

Official format guidance: https://jlcpcb.com/help/article/pick-place-file-for-pcb-assembly (updated 2026-09-09), https://jlcpcb.com/help/article/how-to-generate-the-bom-and-centroid-file-from-kicad .

Added four existing real fixture regressions: parse both CSVs independently with Python csv, compare each reference/value/package/LCSC and corrected coordinate/angle, bind output inventory and SHA-256, reject missing frame flag, existing output, translated/rehashed outline, and assert original ZIP unchanged. Inserted JS block parsed in V8; actual new CI pending. Local git DNS failed; Bun and KiCad CLI absent. No new dependency, existing design edits or orders.

Next: confirm final-head CI and correct failures; add authenticated hosted endpoint and browser correction entry/download with exact snapshot checks. Separate real component evidence and JLCPCB preview qualification remain mandatory; broaden generic topology and component coverage.
