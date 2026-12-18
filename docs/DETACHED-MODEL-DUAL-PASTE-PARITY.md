# Detached model-to-Gerber dual-side audit — 2026-12-19 JST

PR #413 final head 0989f84e passed [build](https://github.com/temesotejam/pcb-workbench/actions/runs/50374713700), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/50374713368) and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/50374713381). Squash merged 23dc6956dc5a4f286d121d6ef96dbb3358f6aacc.

New explicit CLI:
```sh
node scripts/detached-model-review.mjs CATALOG.json MODEL.json FOOTPRINTS.json NEW_DIRECTORY --audit-model-gerbers
```

Reuse registered footprint resolution, existing detached side-aware 4-layer serializer, fresh KiCad DRC and full serialized-board plot checks, then compare the actual nine identified Gerber layers against a separate cardinal model-pad projection and existing route geometry. Verify layer and board digests; emit model-gerber-audit.json and bind its SHA-256 in model-provenance.json. Output directory stays private and is only published after success. No zones, rectangular/circular SMD only, cardinal angles; unsupported pad shapes fail closed in this opt-in. Empty front paste permitted and audited. Legacy invocation unchanged. This is nominal model-to-Gerber geometry, not full source model/net parity, drill-from-model parity, schematic ERC, assembly/centroid qualification or order approval. Existing review manifest and gates unchanged.

12 isolated V8 checks on the actual committed projection passed (both sides, all four component rotations, circle/via net projection, unsupported shape/drill/angle rejection); route kernel mocked, ESM-adapted syntax parsed. Real RR and RC coupons (mixed, bottom-only, inner-layer routes) now exercise the opt-in with actual KiCad in existing native-four-layer integration workflow. Local git DNS failed; Node available, Bun and KiCad CLI absent. Real integration pending final-head CI. Next: confirm/fix CI, then unify side-aware model admission with the common design schema and independently audit net/drill parity, browser-side placement and BOM/CPL. No new dependencies, user design edits, order or payment.
