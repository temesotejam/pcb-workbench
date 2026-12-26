import csv
import io
import json
import pathlib
import tempfile
import unittest
from unittest.mock import patch

from scripts.local_tht_assembly_position import (PARTS, PLACEMENT, POS_HEADER,
                                                 audit_local_tables, audit_local_files, digest)


def table(header, data):
    stream = io.StringIO(newline='')
    writer = csv.writer(stream)
    writer.writerow(header)
    writer.writerows(data)
    return stream.getvalue().encode()


class LocalThtAssemblyPositionTest(unittest.TestCase):
    def setUp(self):
        self.design = {'format': 'pcbwb-local-tht-common-review', 'version': 1, 'project': {'components': [
            {'ref': 'J1', 'localPartId': 'header', 'pcb': {'x': -8, 'y': 2, 'rotation': 270}},
            {'ref': 'R1', 'lcsc': 'C17414', 'pcb': {'x': 8, 'y': 0, 'rotation': 90}}]}}
        scope = 'DO_NOT_ORDER_REFERENCE_ONLY'
        basis = 'Board center; Y up; model datum, not centroid'
        self.parts = [[scope, 'J1', 'local', 'header', '', 'connector', '2pin', 'THT', 'https://example.invalid', '1', 'pin1'],
                      [scope, 'R1', 'catalog', '', 'C17414', 'resistor', '0603', 'SMD', 'https://example.invalid', '1', 'center']]
        self.placement = [[scope, 'J1', -8, 2, 270, 'Top', basis, 'pin1'],
                          [scope, 'R1', 8, 0, 90, 'Top', basis, 'center']]
        self.pos = [['J1', 'REFERENCE ONLY', 'ReferenceOnly', 92, -98, -90, 'top'],
                    ['R1', 'REFERENCE ONLY', 'ReferenceOnly', 108, -100, 90, 'front']]

    def audit(self, **kwargs):
        return audit_local_tables(self.design, table(PARTS, self.parts), table(PLACEMENT, self.placement), table(POS_HEADER, self.pos), **kwargs)

    def test_explicit_four_layer_scope(self):
        with self.assertRaises(ValueError):
            self.audit(four_layer=True)
        self.design['version'] = 2
        self.design['project'].update(schemaVersion=4, board={'copperLayerCount': 4})
        with self.assertRaises(ValueError):
            self.audit()
        self.assertEqual([p['ref'] for p in self.audit(four_layer=True)], ['J1', 'R1'])
        self.pos[0][3] += 1
        with self.assertRaises(ValueError):
            self.audit(four_layer=True)
        self.pos[0][3] -= 1
        self.design['project']['board']['copperLayerCount'] = 2
        with self.assertRaises(ValueError):
            self.audit(four_layer=True)
        self.design['project']['board']['copperLayerCount'] = 4
        self.design['project']['schemaVersion'] = 3
        with self.assertRaises(ValueError):
            self.audit(four_layer=True)
        self.design['project']['schemaVersion'] = 4
        with self.assertRaises(ValueError):
            self.audit(four_layer=1)
        self.design['project']['components'].pop()
        self.parts.pop(); self.placement.pop(); self.pos.pop()
        self.assertEqual(self.audit(four_layer=True)[0]['modelRotationDeg'], 270)

    def test_mixed_and_tht_only(self):
        self.assertEqual([p['ref'] for p in self.audit()], ['J1', 'R1'])
        self.design['project']['components'].pop()
        self.parts.pop(); self.placement.pop(); self.pos.pop()
        self.assertEqual(self.audit()[0]['modelRotationDeg'], 270)

    def test_mutations(self):
        mutations = [(self.parts, 0, 4, 'C123'), (self.parts, 0, 3, 'other'),
                     (self.parts, 1, 4, 'C123'), (self.parts, 0, 0, 'APPROVED'),
                     (self.parts, 0, 7, 'SMD'), (self.placement, 0, 7, 'center'),
                     (self.placement, 0, 2, -7), (self.placement, 0, 4, 90),
                     (self.placement, 0, 5, 'Bottom'), (self.pos, 0, 3, 93),
                     (self.pos, 0, 4, 98), (self.pos, 0, 5, 90), (self.pos, 0, 6, 'bottom'),
                     (self.pos, 0, 3, 'NaN'), (self.parts, 1, 1, 'J1')]
        for rows, i, j, value in mutations:
            with self.subTest(value=value, column=j):
                old = rows[i][j]
                rows[i][j] = value
                try:
                    with self.assertRaises(ValueError):
                        self.audit()
                finally:
                    rows[i][j] = old
        self.pos.pop()
        with self.assertRaises(ValueError):
            self.audit()

    def test_hash_binding_and_no_approval(self):
        with tempfile.TemporaryDirectory() as directory:
            paths = [pathlib.Path(directory) / name for name in ('board', 'parts', 'placement', 'design')]
            for path, data in zip(paths, (b'board', table(PARTS, self.parts), table(PLACEMENT, self.placement), json.dumps(self.design).encode())):
                path.write_bytes(data)
            with patch('scripts.local_tht_assembly_position.export_positions', return_value=('10.0.8', table(POS_HEADER, self.pos))) as export:
                with self.assertRaises(ValueError):
                    audit_local_files(*paths, '0'*64)
                export.assert_not_called()
                report = audit_local_files(*paths, digest(paths[3].read_bytes()))
                self.assertEqual(report['boardSha256'], digest(b'board'))
                self.assertEqual(report['reviewPartsCount'], 2)
                self.assertTrue(report['modelAngleParity'])
                for key in ('centroidVerified', 'rotationVerified', 'assemblyVerified', 'orderReady'):
                    self.assertIs(report[key], False)
