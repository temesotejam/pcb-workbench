# Common four-layer zone fill review — 2026-12-16 JST

PR #369 final head af231c1 passed all three workflows:
[build/Chromium](https://github.com/temesotejam/pcb-workbench/actions/runs/49787668124),
[manufacturing](https://github.com/temesotejam/pcb-workbench/actions/runs/49787667958),
[container](https://github.com/temesotejam/pcb-workbench/actions/runs/49787668074).
Squash merged as 9c6331477cfb7ee41dc9f3a6118c790d051357ab.

Candidate (6136567): `node scripts/common-zone-review.mjs INPUT.json NEW.zip --four-layer [--local-evidence]`.
The explicit schema-4 path first admits the complete zoned document through the existing four-layer common validator, then admits a zone-free copy to obtain the bare board for the existing Python injection/audit and KiCad CLI refill/DRC. Same strict DRC gate, input/hash checks, archive verification and exclusive output as schema 3. Local evidence opt-in and used-part restriction retained. Missing links only allowed as candidates on zoned nets; independent DRC remains mandatory. All four copper layers supported by existing rectangular adapter. Distinct manifest format prevents the ordinary two-layer preview/delivery from treating it as a supported bundle. Four-layer Gerber option explicitly rejects; no browser/host endpoint changes, no production or stackup qualification.

Tests (7023142): two existing synthetic common local SMD and SMD/THT fixtures now specify both inner planes anchored by a through-via; assert admission, nonmutation, invalid layer/net/outline/field rejection, local evidence opt-in, fresh real KiCad refill/DRC with positive polygons, review-only flags and existing-output rejection. Full CI pending. Twelve isolated V8 assertions passed against actual committed helper with mocked admission/connectivity and clone; adapted CLI syntax and inserted test blocks parsed. Whole test module was not syntax-checked in its original ESM environment. Local Node available; git DNS failed, Bun and KiCad absent. No local full suite or real fill success claim.

Next: confirm all three final-head workflows and repair without weakening gates; integrate the existing four-layer Gerber/drill independent audit (including regions and actual layer identity), then authenticated browser preview/download for common schema 4. Keep schema-3 behavior unchanged; no real orders or user design changes.
