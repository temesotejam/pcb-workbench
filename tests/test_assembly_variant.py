"""Synthetic regression for explicit DNP selection (no supplier or KiCad claims)."""
import copy
import csv
import io
import json
import unittest

from scripts.assembly_variant import BINDINGS, BOM_NAME, CPL_NAME, FORMAT, select_variant, unique_object


class AssemblyVariantTests(unittest.TestCase):
    def setUp(self):
        self.report = {**dict(zip(BINDINGS, ['a'*64, 'b'*64, 'c'*64])),
                       'placements': [{'ref': ref} for ref in ['R1', 'R2', 'J1']]}
        self.selection = {**{k: self.report[k] for k in BINDINGS},
                          'format': FORMAT, 'version': 1, 'excludedRefs': ['R2']}
        self.tables = {
            BOM_NAME: b'Comment,Designator,Footprint,JLCPCB Part #\r\n"10k,1%",R1,0603,C1\r\n10k,R2,0603,C1\r\nHeader,J1,TH,C2\r\n',
            CPL_NAME: b'Designator,Mid X,Mid Y,Layer,Rotation\r\nR1,1,2,Top,0\r\nR2,2,3,Top,90\r\nJ1,3,4,Top,180\r\n',
        }

    def test_both_tables_and_source_preservation(self):
        original = copy.deepcopy((self.report, self.tables, self.selection))
        output, excluded = select_variant(self.report, self.tables, self.selection)
        self.assertEqual(excluded, ['R2'])
        rows = lambda n: list(csv.reader(io.StringIO(output[n].decode())))
        self.assertEqual(rows(BOM_NAME)[1:], [['10k,1%', 'R1', '0603', 'C1'], ['Header', 'J1', 'TH', 'C2']])
        self.assertEqual(rows(CPL_NAME)[1:], [['R1','1','2','Top','0'], ['J1','3','4','Top','180']])
        self.assertEqual((self.report, self.tables, self.selection), original)

    def test_invalid_selection(self):
        for invalid in ([], ['R2','R2'], ['r2'], ['X1'], ['R1','R2','J1'], [1]):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                select_variant(self.report, self.tables, {**self.selection, 'excludedRefs': invalid})

    def test_snapshot_binding(self):
        for key in BINDINGS:
            with self.subTest(key=key), self.assertRaises(ValueError):
                select_variant(self.report, self.tables, {**self.selection, key: 'f'*64})

    def test_incomplete_duplicate_and_header(self):
        for table, bad in (
            (CPL_NAME, self.tables[CPL_NAME].replace(b'R2,', b'R1,')),
            (BOM_NAME, self.tables[BOM_NAME].replace(b'Designator', b'BadHeader')),
            (CPL_NAME, self.tables[CPL_NAME].split(b'J1,')[0]),
        ):
            with self.subTest(table=table, bad=bad), self.assertRaises(ValueError):
                select_variant(self.report, {**self.tables, table: bad}, self.selection)

    def test_duplicate_json(self):
        with self.assertRaises(ValueError):
            json.loads('{"version":1,"version":2}', object_pairs_hook=unique_object)

    def test_no_promotion(self):
        with self.assertRaises(ValueError):
            select_variant(self.report, self.tables, {**self.selection, 'orderReady': True})


if __name__ == '__main__':
    unittest.main()
