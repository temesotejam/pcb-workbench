# Shaped plated board review candidate (2026-12-27 JST)

Base f234d397, PR #574 merged after three successful workflows. Explicit --shaped-review-only CLI returns a separate shapedReviewBoard, never nominal board. Reuses validated model and serializer; native oval and rect pad geometry, exact angle/dimensions/net/plated layers and centered drill. No manufacturing admission, no user design or supplier changes.

496 isolated assertions on eight 2/4-layer cardinal-rotation synthetic boards using actual source modules and KiCad S-expression parser through a V8 named-ESM adapter. Added real KiCad DRC cases to existing manufacturing suite; pending CI. Local Git DNS fails, Bun and KiCad CLI unavailable. Next: exact independent Gerber circle/rect/obround and mask/net/drill parity (including tamper negatives), then admission through existing hosted review gate. No order approval.

## Shaped plated Gerber candidate (2026-12-27 JST)

PR #575 final head 39a6e0f1 passed build/Chromium 52097726186, manufacturing 52097726181 and hosted container 52097726185; squash merged bf921ab1. New explicit detached CLI `python3 -m scripts.shaped_plated_gerber_audit PLOT_DIRECTORY < request.json` reuses existing strict parser, independently expects circle/rect/obround flashes on all copper layers, exact nominal mask, front paste and outline; cardinal dimensions and drill/radius sanity checks. No filled zones, bottom SMD or production admission. Added synthetic tamper tests and eight actual KiCad plot tests to existing suites; CI pending. Local Git DNS failed and Bun/KiCad unavailable; no local full tests. Next: verify CI, model-to-serialized net and actual Excellon parity, then guarded hosted integration. No user design changes, dependencies, orders or payments.
