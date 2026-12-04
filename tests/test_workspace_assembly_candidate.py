import copy
import csv
import io
import unittest
from scripts.workspace_assembly_candidate import candidate, BOM, BOM_HEADER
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
