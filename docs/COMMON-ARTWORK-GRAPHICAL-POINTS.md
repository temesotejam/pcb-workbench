# Common artwork graphical point staging — 2026-12-17 JST

PR #385 final head b4923f9 passed build/Chromium 49986096266, manufacturing 49986096240 and container 49986096262; squash merged f03861121ce471ffcfa0cd27f9657ed82694bd5a. No open issues observed. README and docs/ROADMAP.md reviewed.

Candidate: explicit view/place/new-route modes in the combined artwork working copy. Transform click coordinates through the SVG screen matrix, snap to 0.25 mm, reject out-of-board points. Selected component placement and new same-net pad/waypoint choices populate existing validated forms. A dashed draft is not physical copper. Require distinct matching endpoints and explicit submit; cancellation and Escape discard staging, acceptance resets graphical mode. Existing numeric and via JSON controls remain, existing-route graphical editing, drag placement, live clearance and graphical vias are not implemented. Attached-route movement remains blocked. Existing independent manufacturing and approval gates unchanged.

Verification: 12 isolated V8 assertions against the committed coordinate and click handler with mocked DOM and transform; whole module syntax parsed (imports/export adapted). Added four-layer Chromium regression for coordinate staging, same-pad rejection, draft cancellation, unchanged design before commit, explicit valid route recreation and undo. Local git DNS failed, Bun/KiCad absent; full browser and manufacturing CI pending. No user design edits, dependency additions or orders.

Next: verify final-head CI and fix regressions, add graphical editing of existing routes/vias and two-layer browser coverage, snapshot-bound external AI API and authenticated combined ZIP integration; then BOM/CPL and process qualification.
