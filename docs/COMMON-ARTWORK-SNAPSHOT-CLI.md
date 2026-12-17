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

## 2026-12-18 JST — authenticated detached HTTP edit

PR #392 initial head 8f62aeb: build/Chromium 50078425952 and independent manufacturing 50078425853 passed. Container 50078425830 failed at Compose host TCP 443 (address already in use), after isolated non-root real KiCad smoke succeeded. No merge or verification relaxation.

Candidate: GET/HEAD /api/common-artwork-edit advertises the review-only service; POST exact JSON {document,localEvidence:boolean,patch:{version:1,baseSha256,edits}}. Existing HTTP Basic authentication, exact Host/Origin, bounded request and shared single-job slot apply. A fresh temporary request file invokes the existing Node snapshot/batch engine, without PCBWB_ environment variables. Response contains format, version, baseSha256, resultSha256, sourceSha256 (exact request bytes), documentJson (exact JS serialized candidate to avoid cross-language number serialization differences), localEvidence, independentDrcExecuted:false, orderReady:false. Check response hashes and parse documentJson before explicit adoption. Stale digest, malformed input, rejected batch or failed delivery produces no candidate. No server-side project persistence, concurrent shared-project CAS, DRC/assembly claim or order approval. Existing endpoints unchanged.

Added mocked-stage and actual HTTP auth/dispatch regressions, plus actual browser-hosted patch before graphical via edits and KiCad manufacturing on the two-layer local SMD and four-layer mixed fixtures. New tests pending CI; local GitHub DNS failed, Node available but Bun/KiCad absent. No new dependencies or user design changes. Next: verify latest CI, retry environmental Compose failure if needed, independently validate assembly outputs and integrate explicit browser adoption of external candidates.
