# Explicit net merge (2026-12-03 JST)

PR #104 passed build/Chromium and independent manufacturing CI and merged at 1c99830. PR #103's independent mask/paste work remains separate; its branch was updated with both histories and its existing Node regression is now included in CI.

New candidate: browser selects an existing destination net and confirms the electrical intent, or AI supplies a versioned transaction edit `{type:"merge-net",name:"A",target:"B"}`. The shared validated immutable model moves all source pins and existing route/zone net labels to the destination, deletes the source net, preserves all positions, route and zone IDs, and copper/via geometry. No automatic connection is created; existing physical DRC/ERC and fabrication gates are unchanged. Missing/self targets and invalid transactions fail without committing changes. Pin-click never implicitly merges existing nets. The logical CLI admits this explicit edit without lifting its other physical-edit restrictions.

Local exact-source model test: 24 assertions passed for resistor/resistor and resistor/capacitor designs using the fetched real catalog and actual model/pin/rename code in a V8 isolate (only ESM wrappers removed). Added normal Node test, Chromium confirmation/cancel/reload, and CLI local-evidence regressions. Full CI and actual manufacture not yet verified for this candidate. DNS unavailable in local runtime; Bun and KiCad not installed. No ordering or production approval.

## CI follow-up (2026-12-03 JST)

PR #103 passed both build/Chromium (46954016686) and manufacturing (46954016607) and squash-merged at 8cb86b8. PR #105 manufacturing (46954255773) passed, but build (46954255846) failed at browser_editor.py:886: the page-wide auto-accept dialog listener competed with the new one-shot dismissal listener, so cancellation actually accepted the merge and the second listener raised `Cannot dismiss dialog which is already handled`. Replace both competing handlers with a single policy-controlled handler and restore the default accept policy in a finally block. Keep both cancel and accept assertions intact. New CI pending; do not merge until verified. No product gate changes.
