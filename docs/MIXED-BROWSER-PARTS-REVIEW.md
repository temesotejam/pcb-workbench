# Mixed browser parts review — 2026-12-14 JST

PR #322 merged at 52ac131 after all three workflows succeeded (build 49167844123, manufacture 49167844212, container 49167844101). Real KiCad HTTP job 151251439286 logged all three generic boards, via counts 1/3/0, 14 manifest files and 2 parts each, zero DRC errors and unconnected items, two retained warnings each.

Candidate: distinct parts review button uses the existing bounded same-origin download path and shared in-flight lock, stale response rejection and stream cancellation. Optional strict ZIP verifier checks 17 entries, manifest/hashes, normalized design, review flags, anchor audit, quoted CSV reference/LCSC and model datum/angle/side, and KiCad datum/angle. Legacy 14-entry bundle and API preserved. No production BOM/CPL or centroid/rotation qualification, no stock or order claims.

Local isolated V8 syntax checks of changed JS blocks and six synthetic archive assertions on actual verifier (one success including quoted CSV and equivalent rotation, four rehashed invalid reports and one wrong scope rejection). ZIP decoding, digest and ASCII decoder were substituted, not real ZIP/SHA. Added real KiCad HTTP ZIP verifier regression and six rejection cases per board, plus real Chromium download tests for all three boards. Full CI pending. No new dependencies or edits to user designs.

Next: confirm workflows, fix any failures without weakening parity, merge only after passing. Prioritize generic mixed autorouting and normal editor integration, then silkscreen and actual production qualification. Hosted deployment separate.
