import copy
import csv
import io
import unittest

from scripts.independent_assembly_candidate import (
    INPUT, OUTPUT, evidence_template, correction_review, export_evidence_catalog)
from scripts.workspace_assembly_position import BOM_HEADER, HEADER, digest


def table(header, rows):
    buf = io.StringIO(newline='')
    csv.writer(buf).writerows([header, *rows])
    return buf.getvalue().encode()


class IndependentAssemblyCandidateTest(unittest.TestCase):
    def setUp(self):
        revision = 'a' * 64
        refs = ['R1', 'R2', 'R3', 'R4']
        self.bom = table(BOM_HEADER, [
            ['REVIEW_ONLY_DO_NOT_ORDER', revision, ref, 'C17414',
             '0805W8F1002T5E', '10k', '0805', '1'] for ref in refs])
        self.placement = table(HEADER, [
            ['REVIEW_ONLY_DO_NOT_ORDER', revision, ref, 'C17414', 0, 0, i*90, 'Top']
            for i, ref in enumerate(refs)])
        self.anchor = dict(
            format='pcbwb-independent-review-anchor-audit', version=1,
            scope='model-anchor-and-angle-only-not-jlcpcb-cpl',
            orderReady=False, sourceAuthenticated=False, drcRerun=False,
            centroidVerified=False, rotationVerified=False, assemblyVerified=False,
            anchorParity=True, modelAngleParity=True, reviewPartsPlacementParity=True,
            boardSha256='b'*64, revisionSha256=revision, reviewManifestSha256='c'*64,
            workspaceSha256='d'*64, catalogSha256='e'*64, footprintsSha256=None,
            reviewPartsSha256=digest(self.bom), placementSha256=digest(self.placement),
            reviewPartsCount=4, placements=[
                dict(ref=ref, side='Top', modelRotationDeg=i*90, kiCadXmm=100, kiCadYmm=-100)
                for i, ref in enumerate(refs)])
        self.template = evidence_template(self.anchor, self.bom, self.placement)

    def filled(self):
        evidence = copy.deepcopy(self.template)
        for item in evidence['placements']:
            item.update(offsetXmm=1, offsetYmm=2, angleOffsetDeg=-90,
                        datumSource='Synthetic datum test', orientationSource='Synthetic angle test')
        return evidence

    def apply(self, evidence):
        return correction_review(self.anchor, self.bom, self.placement, evidence)

    def test_template_and_four_rotations(self):
        self.assertEqual(self.template['format'], INPUT)
        self.assertEqual(self.template['reviewManifestSha256'], 'c'*64)
        for item in self.template['placements']:
            for field in ('offsetXmm', 'offsetYmm', 'angleOffsetDeg', 'datumSource', 'orientationSource'):
                self.assertIsNone(item[field])
        with self.assertRaises(ValueError):
            self.apply(self.template)
        evidence = self.filled()
        before = copy.deepcopy((self.anchor, evidence))
        result = self.apply(evidence)
        self.assertEqual(result['format'], OUTPUT)
        self.assertEqual([(r['candidateXmm'], r['candidateYmm'], r['candidateRotationDeg'])
                          for r in result['placements']],
                         [(101, -98, 270), (98, -99, 0), (99, -102, 90), (102, -101, 180)])
        for field in ('orderReady', 'sourceAuthenticated', 'centroidVerified',
                      'rotationVerified', 'assemblyVerified'):
            self.assertIs(result[field], False)
        self.assertEqual((self.anchor, evidence), before)

    def test_reuse_exact_footprint_evidence_catalog(self):
        anchor = {**self.anchor, 'footprintsSha256': 'f'*64}
        entry = {k: v for k, v in self.filled()['placements'][0].items() if k != 'ref'}
        catalog = dict(format='pcbwb-detached-assembly-evidence-catalog',
                       version=1, footprintsSha256='f'*64, entries=[entry])
        before = copy.deepcopy((anchor, catalog))
        template = evidence_template(anchor, self.bom, self.placement, catalog)
        self.assertEqual(template['format'], INPUT)
        self.assertEqual(template['reviewManifestSha256'], anchor['reviewManifestSha256'])
        self.assertTrue(all(p['offsetXmm'] == 1 for p in template['placements']))
        result = correction_review(anchor, self.bom, self.placement, template)
        self.assertFalse(result['orderReady'])
        self.assertFalse(result['sourceAuthenticated'])
        self.assertEqual((anchor, catalog), before)

        for field, value in [('lcsc', 'C1'), ('manufacturerPart', 'different'),
                             ('package', '0603'), ('side', 'Bottom')]:
            other = {**catalog, 'entries': [{**entry, field: value}]}
            blank = evidence_template(anchor, self.bom, self.placement, other)
            self.assertTrue(all(p['offsetXmm'] is None for p in blank['placements']))
            with self.assertRaises(ValueError):
                correction_review(anchor, self.bom, self.placement, blank)
        for bad in ({**catalog, 'footprintsSha256': '0'*64},
                    {**catalog, 'entries': [entry, entry]},
                    {**catalog, 'entries': [{**entry, 'datumSource': ''}]},
                    {**catalog, 'entries': [{**entry, 'orderReady': True}]}):
            with self.assertRaises(ValueError):
                evidence_template(anchor, self.bom, self.placement, bad)
        with self.assertRaises(ValueError):
            evidence_template(self.anchor, self.bom, self.placement, catalog)

    def test_export_catalog_roundtrip_and_no_mutation(self):
        anchor = {**self.anchor, 'footprintsSha256': 'f'*64}
        evidence = self.filled()
        before = copy.deepcopy((anchor, evidence))
        catalog = export_evidence_catalog(anchor, self.bom, self.placement, evidence)
        self.assertEqual(catalog['footprintsSha256'], 'f'*64)
        self.assertEqual(len(catalog['entries']), 1)
        self.assertNotIn('ref', catalog['entries'][0])
        self.assertEqual(evidence_template(anchor, self.bom, self.placement, catalog), evidence)
        self.assertEqual((anchor, evidence), before)
        reversed_evidence = {**evidence, 'placements': list(reversed(evidence['placements']))}
        self.assertEqual(export_evidence_catalog(anchor, self.bom, self.placement, reversed_evidence), catalog)

    def test_export_catalog_rejects_ambiguous_or_incomplete_evidence(self):
        anchor = {**self.anchor, 'footprintsSha256': 'f'*64}
        for key, value in [('offsetXmm', 2), ('angleOffsetDeg', 0),
                           ('datumSource', 'Other source')]:
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, 'Conflicting evidence'):
                evidence = self.filled()
                evidence['placements'][1][key] = value
                export_evidence_catalog(anchor, self.bom, self.placement, evidence)
        for evidence in (self.template, {**self.filled(), 'reviewManifestSha256': '0'*64}):
            with self.assertRaises(ValueError):
                export_evidence_catalog(anchor, self.bom, self.placement, evidence)
        with self.assertRaisesRegex(ValueError, 'footprint snapshot'):
            export_evidence_catalog(self.anchor, self.bom, self.placement, self.filled())

    def test_merge_catalog_preserves_other_parts_and_is_idempotent(self):
        anchor = {**self.anchor, 'footprintsSha256': 'f'*64}
        evidence = self.filled()
        fresh = export_evidence_catalog(anchor, self.bom, self.placement, evidence)
        old_entry = {**fresh['entries'][0], 'lcsc': 'C1', 'manufacturerPart': 'other'}
        existing = {**fresh, 'entries': [old_entry]}
        before = copy.deepcopy((existing, evidence, anchor))
        merged = export_evidence_catalog(anchor, self.bom, self.placement, evidence, existing)
        self.assertEqual(merged['entries'], [old_entry, fresh['entries'][0]])
        self.assertEqual(export_evidence_catalog(anchor, self.bom, self.placement, evidence, merged), merged)
        self.assertEqual(evidence_template(anchor, self.bom, self.placement, merged), evidence)
        self.assertEqual((existing, evidence, anchor), before)

    def test_merge_catalog_rejects_conflicts_and_invalid_unrelated_entries(self):
        anchor = {**self.anchor, 'footprintsSha256': 'f'*64}
        evidence = self.filled()
        fresh = export_evidence_catalog(anchor, self.bom, self.placement, evidence)
        entry = fresh['entries'][0]
        for field, value in [('offsetXmm', 2), ('angleOffsetDeg', 0), ('datumSource', 'Other source')]:
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'Conflicting evidence'):
                export_evidence_catalog(anchor, self.bom, self.placement, evidence,
                                        {**fresh, 'entries': [{**entry, field: value}]})
        for bad in ({**fresh, 'footprintsSha256': '0'*64},
                    {**fresh, 'entries': [entry, entry]},
                    {**fresh, 'entries': [{**entry, 'lcsc': 'C1', 'offsetXmm': True}]},
                    {**fresh, 'entries': [{**entry, 'lcsc': 'C1', 'datumSource': ''}]}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                export_evidence_catalog(anchor, self.bom, self.placement, evidence, bad)

    def test_hosted_fresh_correction_and_manifest_rebinding(self):
        import hashlib
        import json
        import zipfile
        from unittest.mock import patch
        from scripts.manufacturing_server import independent_assembly_correction, Rejected
        sha = lambda b: hashlib.sha256(b).hexdigest()
        original = {"format":"pcbwb-independent-review-project",
                    "files":{"reference.kicad_pcb":self.anchor["boardSha256"],
                             "drc.json":"1"*64}, "orderReady":False}
        fresh = copy.deepcopy(original)
        fresh["files"]["drc.json"] = "2"*64
        old_text = json.dumps(original)
        fresh_bytes = json.dumps(fresh).encode()
        anchor = {**self.anchor, "reviewManifestSha256":sha(fresh_bytes)}
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as z:
            z.writestr("review/manifest.json", fresh_bytes)
            z.writestr("anchors/anchor-audit.json", json.dumps(anchor))
            z.writestr("anchors/REVIEW_ONLY-parts.csv", self.bom)
            z.writestr("anchors/REVIEW_ONLY-placement.csv", self.placement)
        evidence = {**self.filled(), "reviewManifestSha256":sha(old_text.encode())}
        workspace = {"format":"pcbwb-draft-workspace","version":1,
                     "project":{"schemaVersion":1,"components":[{"ref":"R1"}]},
                     "evidence":[{}]}
        request = {"workspace":workspace, "reviewManifest":old_text, "corrections":evidence}
        raw = json.dumps(request).encode()
        with patch("scripts.manufacturing_server.independent_review_anchors",
                   return_value=buffer.getvalue()) as rebuild:
            result = json.loads(independent_assembly_correction(raw))
            self.assertEqual(json.loads(rebuild.call_args.args[0]), {"workspace":workspace})
            self.assertEqual(result["requestSha256"], sha(raw))
            self.assertEqual(result["inputReviewManifestSha256"], evidence["reviewManifestSha256"])
            self.assertEqual(result["reviewManifestSha256"], anchor["reviewManifestSha256"])
            self.assertTrue(result["freshIndependentDrc"])
            self.assertFalse(result["orderReady"])
            self.assertFalse(result["assemblyVerified"])
            self.assertEqual(result["placements"][0]["candidateXmm"], 101)
            for field, value in (("boardSha256","f"*64),("revisionSha256","f"*64),
                                 ("reviewManifestSha256","f"*64)):
                bad = {**request, "corrections":{**evidence,field:value}}
                with self.assertRaises(Rejected):
                    independent_assembly_correction(json.dumps(bad).encode())
            for bad_manifest in ({**original,"orderReady":True},
                                 {**original,"files":{**original["files"],"reference.kicad_pcb":"f"*64}}):
                altered = json.dumps(bad_manifest)
                bad = {**request,"reviewManifest":altered,
                       "corrections":{**evidence,"reviewManifestSha256":sha(altered.encode())}}
                with self.assertRaises(Rejected):
                    independent_assembly_correction(json.dumps(bad).encode())
            for bad_evidence in (self.template, {**evidence,"orderReady":True}):
                with self.assertRaises(Rejected):
                    independent_assembly_correction(json.dumps({**request,"corrections":bad_evidence}).encode())

    def test_stale_or_wrong_format(self):
        for field in ('reviewManifestSha256', 'boardSha256', 'revisionSha256', 'format'):
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.apply({**self.filled(), field: 'f'*64})

    def test_audit_gates(self):
        for field, value in [('format', 'pcbwb-detached-review-anchor-audit'),
                             ('sourceAuthenticated', True), ('orderReady', True),
                             ('reviewPartsCount', 3), ('anchorParity', False),
                             ('reviewManifestSha256', 'bad'), ('assemblyVerified', True)]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                evidence_template({**self.anchor, field: value}, self.bom, self.placement)
        bad = copy.deepcopy(self.anchor)
        bad['placements'][0]['side'] = 'Bottom'
        with self.assertRaises(ValueError):
            evidence_template(bad, self.bom, self.placement)

    def test_tables_and_evidence_identity(self):
        with self.assertRaises(ValueError):
            evidence_template(self.anchor, self.bom+b'\n', self.placement)
        with self.assertRaises(ValueError):
            evidence_template(self.anchor, self.bom, self.placement+b'\n')
        for field, value in [('lcsc', 'C1'), ('offsetXmm', True), ('datumSource', ''),
                             ('angleOffsetDeg', float('nan')), ('side', 'Bottom')]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                evidence = self.filled()
                evidence['placements'][0][field] = value
                self.apply(evidence)


if __name__ == '__main__':
    unittest.main()
