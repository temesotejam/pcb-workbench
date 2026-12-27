# Shaped plated board review candidate (2026-12-27 JST)

Base f234d397, PR #574 merged after three successful workflows. Explicit --shaped-review-only CLI returns a separate shapedReviewBoard, never nominal board. Reuses validated model and serializer; native oval and rect pad geometry, exact angle/dimensions/net/plated layers and centered drill. No manufacturing admission, no user design or supplier changes.

496 isolated assertions on eight 2/4-layer cardinal-rotation synthetic boards using actual source modules and KiCad S-expression parser through a V8 named-ESM adapter. Added real KiCad DRC cases to existing manufacturing suite; pending CI. Local Git DNS fails, Bun and KiCad CLI unavailable. Next: exact independent Gerber circle/rect/obround and mask/net/drill parity (including tamper negatives), then admission through existing hosted review gate. No order approval.
