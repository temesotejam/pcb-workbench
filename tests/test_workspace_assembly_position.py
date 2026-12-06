import csv
import io
import unittest
from scripts.workspace_assembly_position import audit, HEADER, POS_HEADER, BOM_HEADER, audit_review_parts

REV = 'a' * 64


def data(header, rows):
    f = io.StringIO(newline='')
    csv.writer(f).writerows([header, *rows])
    return f.getvalue().encode()


class AnchorTest(unittest.TestCase):
    def setUp(self):
        self.model = [['REVIEW_ONLY_DO_NOT_ORDER', REV, 'U1', 'C5423', '-4', '5', '90', 'Top'],
                      ['REVIEW_ONLY_DO_NOT_ORDER', REV, 'R1', 'C17414', '6', '-3', '270', 'Top']]
        self.pos = [['R1', 'REFERENCE ONLY', 'ReferenceOnly', '106', '-103', '0', 'top'],
                    ['U1', 'REFERENCE ONLY', 'ReferenceOnly', '96', '-95', '0', 'top']]

    def check(self):
        return audit(data(HEADER, self.model), data(POS_HEADER, self.pos), REV, 2)

    def test_success(self):
        report = self.check()
        self.assertEqual([p['ref'] for p in report], ['R1', 'U1'])
        self.assertEqual([p['modelRotationDeg'] for p in report], [270, 90])
        self.assertEqual([p['kiCadRotationDeg'] for p in report], [0, 0])

    def test_reject_mutations(self):
        for col, value in [(0, 'U1'), (3, '105.99'), (4, '103'), (5, '90'), (6, 'bottom'), (3, 'nan')]:
            with self.subTest(col=col, value=value):
                original = self.pos[0][col]
                self.pos[0][col] = value
                with self.assertRaises(ValueError):
                    self.check()
                self.pos[0][col] = original

    def test_native_angles(self):
        self.pos[0][5], self.pos[1][5] = '-90', '90'
        report = audit(data(HEADER, self.model), data(POS_HEADER, self.pos),
                       REV, 2, 'native-footprint-v1')
        self.assertEqual([p['kiCadRotationDeg'] for p in report], [-90, 90])
        self.pos[0][5] = '90'
        with self.assertRaisesRegex(ValueError, 'angle mismatch'):
            audit(data(HEADER, self.model), data(POS_HEADER, self.pos),
                  REV, 2, 'native-footprint-v1')

    def test_detached_all_angles_and_both_sides(self):
        model, pos = [], []
        for i, side in enumerate(('Top', 'Bottom')):
            for j, angle in enumerate((0, 90, 180, 270)):
                ref = 'R' + str(i * 4 + j + 1)
                x, y = j + 1, i - 5
                model.append(['REVIEW_ONLY_DO_NOT_ORDER', REV, ref, 'C17414',
                              str(x), str(y), str(angle), side])
                pos.append([ref, 'REFERENCE ONLY', 'ReferenceOnly', str(100+x),
                            str(y-100), str(angle if angle < 180 else angle-360), side.lower()])
        def check(encoding='detached-native-footprint-v1'):
            return audit(data(HEADER, model), data(POS_HEADER, pos), REV, 8, encoding)
        report = check()
        self.assertEqual([p['side'] for p in report], ['Top']*4 + ['Bottom']*4)
        self.assertEqual([p['modelRotationDeg'] for p in report], [0,90,180,270]*2)
        with self.assertRaises(ValueError):
            check('native-footprint-v1')
        for col, value in [(3, '-101'), (4, '104'), (5, '90'), (6, 'top'), (6, 'unknown')]:
            original = pos[4][col]
            pos[4][col] = value
            with self.subTest(col=col, value=value), self.assertRaises(ValueError):
                check()
            pos[4][col] = original
        model[4][7] = 'Unknown'
        with self.assertRaises(ValueError):
            check()

    def test_unknown_encoding(self):
        with self.assertRaisesRegex(ValueError, 'encoding'):
            audit(data(HEADER, self.model), data(POS_HEADER, self.pos), REV, 2, 'other')

    def test_review_parts(self):
        bom = [['REVIEW_ONLY_DO_NOT_ORDER', REV, 'U1', 'C5423', 'IC-1', 'IC', 'SOIC', '1'],
               ['REVIEW_ONLY_DO_NOT_ORDER', REV, 'R1', 'C17414', 'R-1', '10k', '0603', '1']]
        def check():
            return audit_review_parts(data(BOM_HEADER, bom), data(HEADER, self.model), REV, 2)
        self.assertEqual(check(), 2)
        for col, value in [(0, 'ORDER_READY'), (1, 'b'*64), (2, 'U1'), (3, 'C999'),
                           (4, '=1+1'), (5, ''), (6, 'bad\x01'), (7, '2')]:
            with self.subTest(col=col, value=value):
                original = bom[1][col]
                bom[1][col] = value
                with self.assertRaises(ValueError):
                    check()
                bom[1][col] = original
        bom.pop()
        with self.assertRaises(ValueError):
            check()

    def test_missing(self):
        self.pos.pop()
        with self.assertRaises(ValueError):
            self.check()

    def test_revision(self):
        self.model[0][1] = 'b' * 64
        with self.assertRaises(ValueError):
            self.check()


if __name__ == '__main__':
    unittest.main()
