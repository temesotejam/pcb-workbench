# Common zoned/silk assembly review — 2026-12-18 JST

PR #393 final head 540b57d passed build/Chromium (50105378984), independent manufacturing (50105379077) and hosted container (50105379271), squash merged 243a6a955e7f6d50b248a220d102216cda73726e. Manufacturing job 154487733222 logged successful live authenticated external artwork adoption and graphical via-to-combined fabrication for both local-smd and local-mixed. README, docs/ROADMAP.md, branches, open PR/issues and previous handoff reviewed; no open issue observed.

New explicit offline CLI option:
```sh
node scripts/common-zone-review.mjs INPUT.json NEW.zip --gerbers --silk --parts-review
```
Add --four-layer for schema 4, --local-evidence only for admitted design-local evidence. Requires nonempty zoned/silk artwork. Reuse existing model-datum tables and independent KiCad POS anchor/angle audit against the same filled board as the Gerber/drill archive. Re-admit effective catalog; case-insensitive duplicate references rejected. Includes REVIEW_ONLY-parts.csv, REVIEW_ONLY-placement.csv, REVIEW_ONLY-anchor-audit.json and manifest hash bindings. Default ZIP and existing hosted delivery contracts remain unchanged; separate opt-in archive is not a production BOM/CPL. No verified centroid, JLCPCB rotation, actual part identity/stock or assembly approval. Only currently supported top-side common footprints.

12 isolated assertions passed using the fetched committed table source in V8 (ESM exports removed, synthetic component identities); CLI parsed with imports removed/import.meta substituted. Local git DNS failed; Bun and KiCad absent. Added persistent table and actual filled-board KiCad regression paths for SMD/mixed x 2/4 layers; actual runs pending. No dependency, existing user design or order changes.

Next: verify all final-head CI; resolve failures before merging. Then bind assembly datum/centroid and rotation evidence per part, independently verify coordinate frame and JLCPCB-format candidate tables, and provide explicit hosted/browser access with separate validated archive contract. Do not promote review outputs or claim production suitability.
