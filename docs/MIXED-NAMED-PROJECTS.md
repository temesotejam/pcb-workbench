# Named mixed review projects — 2026-12-14 JST

PR #330 final head dacb2438 passed [build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/49237407167), [manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/49237407139) and [container](https://github.com/temesotejam/pcb-workbench/actions/runs/49237407170); squash merged 8cdfff411a15baba1b50cfc54eac216ca6e4b8ee.

Reuse the existing revision-checked, origin-locked named archive implementation with an isolated schema-3 review namespace. Explicit save-copy, list, open and update of the opened revision; snapshot preserves frozen evidence, routes and logical schematic, with full model validation at browser save/open. A new or loaded document clears the association. No automatic overwrite, stale update rejected, ordinary autosave and native four-layer archive unchanged. Archive cap 20 entries / 4 MiB, existing model cap 2 MB. No cross-device storage or full unified project editor yet.

Local evidence: isolated execution unavailable or failed: TextEncoder is not defined. Node test and two-tab Chromium regression added; full new CI pending. Local git DNS failed; Bun and KiCad unavailable. Next: verify/fix all workflows, then add safe export/delete and new project creation for schema 3, and broaden silk/zones/multilayer. No user-design edits, dependencies, approval changes or orders.
