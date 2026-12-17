# Common artwork snapshot CLI — 2026-12-17 JST

PR #391 final head 82959577: all three workflows passed (build 50067878502, manufacturing 50067878421, container 50067878549). Actual manufacturing job 154355297742 logged successful live Chromium graphical via to combined fabrication for local-smd.json and local-mixed.json. Squash merged 7e975aed833f233d71a50824160d54be3ad8b635. README, docs/ROADMAP.md, branch, open PR/issue list and handoff reviewed.

External AI/human entry point (Node, no Bridge): 
```sh
node scripts/common-artwork-edit.mjs snapshot INPUT.json
node scripts/common-artwork-edit.mjs apply INPUT.json PATCH.json NEW.json
```
Use explicit --local-evidence for independently admitted design-local evidence. Patch format: {"version":1,"baseSha256":"<snapshot digest>","edits":[{"type":"add-silk-line","layer":"top","width":0.2,"from":{"x":-5,"y":8},"to":{"x":5,"y":8}}]}. Digest is SHA-256 of UTF-8 JSON.stringify of the parsed source (property order significant, whitespace insignificant), not a signature or a catalog version pin. Reuse the existing bounded 1–16 edit/64 KB batch and combined admission. Output is a detached, reloadable design JSON, created exclusively; never overwrites source or existing output. No persistent remote workspace, HTTP endpoint, DRC/assembly approval, or catalog edits. Reopen the result in the existing browser editor and independently verify before manufacture.

Local Node 22: 4/4 isolated tests and syntax passed using the committed wrapper and actual bounded JSON reader, real temporary files, real SHA-256, mocked model admission/edit and synthetic inputs. Added real model regressions for SMD/mixed x 2/4 layers plus registered THT CLI file round-trip, existing output refusal, stale and rejected batch tests in the existing CI suite. GitHub DNS fails in local container; Bun/KiCad absent. Full CI pending; no claim of new real-model or fabrication pass yet. No new dependencies, no user design changes, no DRC gate relaxation, no order.

Next: verify final-head CI; add authenticated same-origin hosted snapshot patch endpoint with explicit local evidence and request/result digest checks; add independent BOM/CPL parity and manufacturing readiness validation.
