# Common artwork history and batch edits — 2026-12-17 JST

PR #384 final head a6696b3 passed build/Chromium 49977664300, manufacturing 49977664295 and container 49977664327; squash merged 7eb62395ed4449b9b35720316bbbea197df748c8. No open issues observed.

Candidate: bounded batch of 1–16 existing explicit edit operations (64 KB), every intermediate snapshot strictly admitted, no result published on any failure. Browser JSON batch applies to the currently loaded copy, not a remote AI API; single undo entry on success. Up to eight full document snapshots per undo/redo stack, revalidate on restore, reset after accepted new source, no history entry for no-op, invalidate stale manufacturing requests on restore. No new geometry rules or approval changes.

Verification: 15 isolated assertions against the actual committed batch wrapper with mocked admission, edit and UTF-8 byte counter; JS syntax check passed. Added four generic model configurations and real Chromium history/batch regressions. Local clone DNS failed; Bun and KiCad unavailable. Full new CI pending. Next: check CI, graphical pad/route and placement operations, explicit snapshot-bound AI API, actual authenticated browser/host integrated ZIP, BOM/CPL and process qualification. No user designs, orders, dependencies or manufacturing gates changed.
