# Common committed copper feedback — 2026-12-17 JST

PR #388 final head 8ff2f3c passed build/Chromium 50023760928, manufacturing 50023760921 and hosted container 50023762247; squash merged bea1a7409d5f54d2009444ffd8ab7ec7a3437036. README, docs/ROADMAP.md, branches and open PRs/issues reviewed; no other open issue observed.

Candidate: common two/four-layer unified editor now reports bounded advisory clearance for committed manual tracks, all-layer through-via and round plated pad copper, exact rectangular SMD copper, and rectangular board edge. Segment net and route identity come from admitted model projection. Existing scanCopperClearance reused, 0.2 mm reference threshold adjustable, refreshed after acceptance (including load, undo and redo) or threshold edit. Rounded SMD contours explicitly omitted and mark scan incomplete; unfilled zones, holes, draft candidates, full board rules and connectivity are excluded. No manufacturing qualification, dependency or gate changes. This is not a live drag/cursor DRC.

Implementation 112bd86, 70182cd, aaa8235; Node regression 7bd046a, Chromium regression 350acd5. Ran 12 isolated assertions with actual committed scan and common adapter in V8 after stripping imports/exports (synthetic geometry, no mocks of scanner); changed UI/projection parsed. Actual Node suite, Chromium and KiCad not yet executed this run. Require final head all three CI workflows before merge. No user designs or orders changed.

Next: verify CI; add actual graphical via commit-to-Gerber/drill parity on SMD and mixed fixture families (still open), then precommit route clearance, exact roundrect support, snapshot-bound external AI edit API and independent BOM/CPL. Do not treat reference clearance as independent DRC.
