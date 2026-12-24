### Browser single-mount four-layer zone review (2026-12-24 JST)

- PR #513 passed all three final-head workflows (51529425160, 51529425188, 51529425254) and merged at 2411460a.
- Candidate: explicit single-mount rectangular-zone editing opt-in, separate hosted plot endpoint and browser archive scope, dual paste and mount-class checks. No fill-preview endpoint, BOM/CPL or silk support for single-mount zones. Existing mixed gates and review-only status retained. Added editor and real archive regressions on six generic fixtures. Local Git DNS failed and Bun/KiCad CLI absent; CI not yet verified. Next: final-head CI, live browser regression and single-mount parts/correction scope. No orders or user-design changes.
