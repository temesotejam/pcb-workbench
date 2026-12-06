import copy
import csv
import io
import unittest
from scripts.workspace_assembly_candidate import candidate, detached_template, catalog_template, BOM, BOM_HEADER
from scripts.workspace_assembly_position import HEADER, PLACEMENT, digest

REV = 'a' * 64
BOARD = 'b' * 64


def table(header, records):
    buf = io.StringIO(newline='')
    csv.writer(buf).writerows([header, *records])
    return buf.getvalue().encode()


class CandidateTest(unittest.TestCase):
    def setUp(self):
        self.ids = [('U1', 'C5423', 'LM358DR', 'SOIC-8'), ('U2', 'C5423', 'LM358DR', 'SOIC-8'),
                    ('R1', 'C17414', '0805W8F1002T5E', '0805'), ('R2', 'C17414', '0805W8F1002T5E', '0805')]
        self.bom = table(BOM_HEADER, [['REVIEW_ONLY_DO_NOT_ORDER', REV, ref, lcsc, mpn, 'value', pkg, 1]
                                      for ref, lcsc, mpn, pkg in self.ids])
        self.pos = table(HEADER, [['REVIEW_ONLY_DO_NOT_ORDER', REV, ref, lcsc, 0, 0, i*90, 'Top']
                                  for i, (ref, lcsc, _, _) in enumerate(self.ids)])
        self.manifest = {'orderReady': False, 'boardSha256': BOARD, 'assemblyReview': {
            'revisionSha256': REV, 'files': {BOM: digest(self.bom), PLACEMENT: digest(self.pos)}}}
        self.anchor = {'modelAngleParity': True, 'anchorParity': True, 'orderReady': False,
                       'boardSha256': BOARD, 'placementSha256': digest(self.pos), 'placements': [
                           {'ref': ref, 'modelRotationDeg': i*90, 'kiCadXmm': 100, 'kiCadYmm': -100}
                           for i, (ref, *_unused) in enumerate(self.ids)]}
        self.evidence = {'format': 'pcbwb-assembly-correction-input', 'version': 1, 'revisionSha256': REV,
                         'boardSha256': BOARD, 'placements': [dict(ref=ref, lcsc=lcsc, manufacturerPart=mpn,
                             package=pkg, offsetXmm=1, offsetYmm=2, angleOffsetDeg=-90,
                             datumSource='synthetic drawing', orientationSource='synthetic fixture')
                             for ref, lcsc, mpn, pkg in self.ids]}

    def check(self):
        return candidate(self.anchor, self.manifest, self.bom, self.pos, self.evidence)

    def test_four_rotations(self):
        before = copy.deepcopy((self.anchor, self.manifest, self.evidence))
        report = self.check()
        rows = {p['ref']: p for p in report['placements']}
        for (ref, *_), (x, y, angle) in zip(self.ids, [(101, -98, 270), (98, -99, 0), (99, -102, 90), (102, -101, 180)]):
            self.assertEqual((rows[ref]['candidateXmm'], rows[ref]['candidateYmm'], rows[ref]['candidateRotationDeg']), (x, y, angle))
        for key in ('orderReady', 'sourceAuthenticated', 'centroidVerified', 'rotationVerified', 'assemblyVerified'):
            self.assertIs(report[key], False)
        self.assertEqual((self.anchor, self.manifest, self.evidence), before)

    def test_missing_and_duplicate(self):
        original = copy.deepcopy(self.evidence['placements'])
        for changed in (original[:-1], original + original[:1]):
            with self.subTest(count=len(changed)):
                self.evidence['placements'] = changed
                with self.assertRaises(ValueError):
                    self.check()

    def test_invalid_evidence(self):
        for key, value in [('lcsc', 'C1'), ('manufacturerPart', 'other'), ('package', 'other'),
                           ('offsetXmm', float('nan')), ('offsetYmm', True), ('angleOffsetDeg', 361),
                           ('datumSource', ''), ('orientationSource', ' ')]:
            with self.subTest(key=key):
                original = self.evidence['placements'][0][key]
                self.evidence['placements'][0][key] = value
                with self.assertRaises(ValueError):
                    self.check()
                self.evidence['placements'][0][key] = original

    def test_stale_and_flattened(self):
        for key in ('revisionSha256', 'boardSha256'):
            original = self.evidence[key]
            self.evidence[key] = 'c' * 64
            with self.assertRaises(ValueError):
                self.check()
            self.evidence[key] = original
        self.anchor['modelAngleParity'] = False
        with self.assertRaises(ValueError):
            self.check()

    def test_tampered_bom(self):
        self.bom += b'\n'
        with self.assertRaises(ValueError):
            self.check()

    def test_identity_parity_even_if_rehashed(self):
        self.bom = self.bom.replace(b'C5423', b'C1234')
        self.manifest['assemblyReview']['files'][BOM] = digest(self.bom)
        self.evidence['placements'][0]['lcsc'] = 'C1234'
        with self.assertRaises(ValueError):
            self.check()

    def test_tampered_position(self):
        self.pos += b'\n'
        with self.assertRaises(ValueError):
            self.check()


class DetachedCandidateTest(CandidateTest):
    def setUp(self):
        super().setUp()
        self.ids += [('R' + str(i+3), 'C17414', '0805W8F1002T5E', '0805') for i in range(4)]
        self.bom = table(BOM_HEADER, [['REVIEW_ONLY_DO_NOT_ORDER', REV, ref, lcsc, mpn, 'value', pkg, 1]
                                      for ref, lcsc, mpn, pkg in self.ids])
        self.pos = table(HEADER, [['REVIEW_ONLY_DO_NOT_ORDER', REV, ref, lcsc, 0, 0, i%4*90,
                                  'Top' if i < 4 else 'Bottom']
                                 for i, (ref, lcsc, _, _) in enumerate(self.ids)])
        self.manifest['assemblyReview']['files'] = {BOM: digest(self.bom), PLACEMENT: digest(self.pos)}
        self.anchor.update(format='pcbwb-detached-review-anchor-audit', revisionSha256=REV,
                           reviewPartsSha256=digest(self.bom), reviewPartsPlacementParity=True,
                           centroidVerified=False, rotationVerified=False, assemblyVerified=False,
                           placementSha256=digest(self.pos), placements=[
                               dict(ref=ref, modelRotationDeg=i%4*90, kiCadXmm=100, kiCadYmm=-100,
                                    side='Top' if i < 4 else 'Bottom')
                               for i, (ref, *_unused) in enumerate(self.ids)])
        self.evidence['format'] = 'pcbwb-detached-assembly-correction-input'
        self.evidence['placements'] = [
            dict(ref=ref, lcsc=lcsc, manufacturerPart=mpn, package=pkg,
                 offsetXmm=1, offsetYmm=2, angleOffsetDeg=-90 if i < 4 else 45,
                 datumSource='synthetic drawing', orientationSource='synthetic fixture',
                 side='Top' if i < 4 else 'Bottom')
            for i, (ref, lcsc, mpn, pkg) in enumerate(self.ids)]

    def check(self):
        return candidate(self.anchor, self.manifest, self.bom, self.pos, self.evidence, detached=True)

    def test_four_rotations(self):
        super().test_four_rotations()
        report = self.check()
        by_ref = {p['ref']: p for p in report['placements']}
        for (ref, *_), expected in zip(self.ids[4:], [(99, -98, 45), (98, -101, 135),
                                                       (101, -102, 225), (102, -99, 315)]):
            row = by_ref[ref]
            self.assertEqual((row['candidateXmm'], row['candidateYmm'], row['candidateRotationDeg']), expected)
            self.assertEqual(row['side'], 'Bottom')
        self.assertEqual(report['format'], 'pcbwb-detached-assembly-correction-review')
        self.assertEqual(report['placementSha256'], digest(self.pos))

    def test_side_mismatch(self):
        self.evidence['placements'][4]['side'] = 'Top'
        with self.assertRaises(ValueError):
            self.check()
        self.evidence['placements'][4]['side'] = 'Bottom'
        self.anchor['placements'][4]['side'] = 'Top'
        with self.assertRaises(ValueError):
            self.check()

    def test_detached_audit_required(self):
        for key, value in [('reviewPartsSha256', 'c'*64), ('reviewPartsPlacementParity', False),
                           ('revisionSha256', 'c'*64), ('assemblyVerified', True),
                           ('format', 'pcbwb-review-anchor-audit')]:
            with self.subTest(key=key):
                original = self.anchor[key]
                self.anchor[key] = value
                with self.assertRaises(ValueError):
                    self.check()
                self.anchor[key] = original

    def test_legacy_entry_rejects_detached(self):
        self.evidence['format'] = 'pcbwb-assembly-correction-input'
        for item in self.evidence['placements']:
            del item['side']
        with self.assertRaises(ValueError):
            candidate(self.anchor, self.manifest, self.bom, self.pos, self.evidence)

    def test_template_round_trip(self):
        before = copy.deepcopy((self.anchor, self.manifest, self.evidence))
        template = detached_template(self.anchor, self.manifest, self.bom, self.pos)
        self.assertEqual((self.anchor, self.manifest, self.evidence), before)
        self.assertEqual(template['revisionSha256'], REV)
        self.assertEqual(template['boardSha256'], BOARD)
        expected = {e['ref']: e for e in self.evidence['placements']}
        self.assertEqual(set(expected), {e['ref'] for e in template['placements']})
        for row in template['placements']:
            for key in ('lcsc', 'manufacturerPart', 'package', 'side'):
                self.assertEqual(row[key], expected[row['ref']][key])
            for key in ('offsetXmm', 'offsetYmm', 'angleOffsetDeg', 'datumSource', 'orientationSource'):
                self.assertIsNone(row[key])
        with self.assertRaises(ValueError):
            candidate(self.anchor, self.manifest, self.bom, self.pos, template, detached=True)
        for row in template['placements']:
            row.update(expected[row['ref']])  # Synthetic test evidence only.
        self.assertEqual(candidate(self.anchor, self.manifest, self.bom, self.pos, template, detached=True), self.check())

    def test_template_rejects_bad_audit(self):
        for key, value in [('orderReady', True), ('anchorParity', False),
                           ('reviewPartsSha256', 'c'*64), ('assemblyVerified', True)]:
            with self.subTest(key=key):
                original = self.anchor[key]
                self.anchor[key] = value
                with self.assertRaises(ValueError):
                    detached_template(self.anchor, self.manifest, self.bom, self.pos)
                self.anchor[key] = original
        self.anchor['placements'].append(self.anchor['placements'][0])
        with self.assertRaises(ValueError):
            detached_template(self.anchor, self.manifest, self.bom, self.pos)

    def evidence_catalog(self):
        self.anchor['footprintsSha256'] = 'd' * 64
        entries = {}
        for row in self.evidence['placements']:
            entry = {k: v for k, v in row.items() if k != 'ref'}
            entries[tuple(entry[k] for k in ('lcsc', 'manufacturerPart', 'package', 'side'))] = entry
        return dict(format='pcbwb-detached-assembly-evidence-catalog', version=1,
                    footprintsSha256='d' * 64, entries=list(entries.values()))

    def fill_catalog(self, catalog):
        return catalog_template(self.anchor, self.manifest, self.bom, self.pos, catalog)

    def test_catalog_reuses_evidence_across_references(self):
        catalog = self.evidence_catalog()
        before = copy.deepcopy((catalog, self.anchor, self.manifest))
        filled = self.fill_catalog(catalog)
        self.assertEqual(candidate(self.anchor, self.manifest, self.bom, self.pos, filled,
                                   detached=True), self.check())
        self.assertEqual((catalog, self.anchor, self.manifest), before)

    def test_catalog_partial_keeps_missing_and_other_side_null(self):
        catalog = self.evidence_catalog()
        catalog['entries'] = [row for row in catalog['entries'] if row['side'] == 'Top']
        filled = self.fill_catalog(catalog)
        for row in filled['placements']:
            if row['side'] == 'Bottom':
                self.assertIsNone(row['angleOffsetDeg'])
                self.assertIsNone(row['datumSource'])
            else:
                self.assertEqual(row['angleOffsetDeg'], -90)
        with self.assertRaises(ValueError):
            candidate(self.anchor, self.manifest, self.bom, self.pos, filled, detached=True)

    def test_catalog_rejects_stale_duplicate_and_invalid_entries(self):
        catalog = self.evidence_catalog()
        for key, value in [('footprintsSha256', 'e'*64), ('version', True), ('format', 'wrong')]:
            with self.subTest(key=key):
                with self.assertRaises(ValueError):
                    self.fill_catalog({**catalog, key: value})
        with self.assertRaises(ValueError):
            self.fill_catalog({**catalog, 'entries': catalog['entries'] + catalog['entries'][:1]})
        for key, value in [('offsetXmm', True), ('angleOffsetDeg', float('inf')),
                           ('datumSource', ''), ('side', 'bottom'), ('lcsc', 'C0')]:
            with self.subTest(key=key):
                bad = copy.deepcopy(catalog)
                bad['entries'][0][key] = value
                with self.assertRaises(ValueError):
                    self.fill_catalog(bad)

    def test_catalog_no_fuzzy_identity_match(self):
        catalog = self.evidence_catalog()
        for key in ('manufacturerPart', 'package', 'lcsc'):
            with self.subTest(key=key):
                bad = copy.deepcopy(catalog)
                row = bad['entries'][0]
                original = dict(row)
                row[key] = 'C999999' if key == 'lcsc' else 'unmatched'
                filled = self.fill_catalog(bad)
                unmatched = [r for r in filled['placements']
                             if all(r[k] == original[k] for k in ('lcsc','manufacturerPart','package','side'))]
                self.assertTrue(unmatched)
                self.assertTrue(all(r['offsetXmm'] is None for r in unmatched))
