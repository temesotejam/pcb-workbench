import hashlib
import io
import zipfile
from unittest.mock import patch
import json
import unittest

from scripts.hosted_common_correction import CorrectionSession, TTL_SECONDS, package_combined


class HostedCorrectionSessionTest(unittest.TestCase):
    def setUp(self):
        self.now = 10
        self.slot = CorrectionSession(lambda: self.now)
        self.archive = b"synthetic server-generated archive"
        self.slot.remember(self.archive)
        self.sha = hashlib.sha256(self.archive).hexdigest()

    def request(self, sha=None, **extra):
        return json.dumps({"bundleSha256": self.sha if sha is None else sha,
                           "corrections": {}, **extra}).encode()

    def test_exact_archive(self):
        self.assertEqual(self.slot.admit(self.request()), (self.archive, {}))

    def test_mixed_scope_cannot_be_reinterpreted(self):
        with self.assertRaises(ValueError):
            self.slot.admit(self.request(), mixed_sides=True)
        self.slot.remember(self.archive, mixed_sides=True)
        self.assertEqual(self.slot.admit(self.request(), mixed_sides=True),
                         (self.archive, {}))
        with self.assertRaises(ValueError):
            self.slot.admit(self.request())
        with self.assertRaises(ValueError):
            self.slot.admit(json.dumps(self.variant_request()).encode(), variant=True)
        with self.assertRaises(ValueError):
            self.slot.admit(json.dumps(self.variant_request()).encode(),
                            variant=True, mixed_sides=True)
        self.slot.remember(self.archive)
        with self.assertRaises(ValueError):
            self.slot.admit(self.request(), mixed_sides=True)

    def test_mixed_expiry_and_invalid_scope(self):
        self.slot.remember(self.archive, mixed_sides=True)
        self.now += TTL_SECONDS
        with self.assertRaises(ValueError):
            self.slot.admit(self.request(), mixed_sides=True)
        self.assertIsNone(self.slot.snapshot)
        with self.assertRaises(ValueError):
            self.slot.remember(self.archive, mixed_sides=1)

    def test_wrong_digest(self):
        with self.assertRaises(ValueError):
            self.slot.admit(self.request("0" * 64))

    def test_replaced_archive(self):
        self.slot.remember(b"new snapshot")
        with self.assertRaises(ValueError):
            self.slot.admit(self.request())

    def test_expired_archive(self):
        self.now += TTL_SECONDS
        with self.assertRaises(ValueError):
            self.slot.admit(self.request())
        self.assertIsNone(self.slot.snapshot)

    def test_clear_and_restart(self):
        self.slot.clear()
        with self.assertRaises(ValueError):
            self.slot.admit(self.request())
        with self.assertRaises(ValueError):
            CorrectionSession().admit(self.request())

    def test_untrusted_board_or_zip(self):
        for field in ("archive", "board", "document"):
            with self.assertRaises(ValueError):
                self.slot.admit(self.request(**{field: "not accepted"}))

    def test_duplicate_json(self):
        with self.assertRaises(ValueError):
            self.slot.admit(b'{"bundleSha256":"x","bundleSha256":"y","corrections":{}}')

    def test_bad_archive(self):
        with self.assertRaises(ValueError):
            self.slot.remember(bytearray(self.archive))
        self.assertIsNone(self.slot.snapshot)


    def variant_request(self):
        from scripts.assembly_variant import BINDINGS, FORMAT
        evidence = dict(zip(BINDINGS, ["a"*64, "b"*64, "c"*64]))
        selection = {**evidence, "format": FORMAT, "version": 1,
                     "excludedRefs": ["R2"]}
        return {"bundleSha256": self.sha, "corrections": evidence,
                "selection": selection}

    def test_variant_exact_archive_and_separate_contract(self):
        req = self.variant_request()
        raw = json.dumps(req).encode()
        self.assertEqual(self.slot.admit(raw, variant=True),
                         (self.archive, req["corrections"], req["selection"]))
        with self.assertRaises(ValueError):
            self.slot.admit(raw)
        with self.assertRaises(ValueError):
            self.slot.admit(self.request(), variant=True)

    def test_variant_rejects_bad_selection(self):
        for change in ({"excludedRefs": []}, {"excludedRefs": ["R2","R2"]},
                       {"excludedRefs": [1]}, {"version": True},
                       {"boardSha256": "f"*64}, {"orderReady": True}):
            req = self.variant_request()
            req["selection"].update(change)
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.slot.admit(json.dumps(req).encode(), variant=True)

    def test_variant_duplicate_key_and_client_archive(self):
        raw = json.dumps(self.variant_request()).encode()
        for invalid in (raw.replace(b'"version": 1', b'"version": 1, "version": 1'),
                        json.dumps({**self.variant_request(), "archive": "not allowed"}).encode()):
            with self.assertRaises(ValueError):
                self.slot.admit(invalid, variant=True)

    def test_variant_stale_and_expired(self):
        raw = json.dumps(self.variant_request()).encode()
        self.slot.remember(b"new")
        with self.assertRaises(ValueError):
            self.slot.admit(raw, variant=True)
        self.slot.remember(self.archive)
        self.now += TTL_SECONDS
        with self.assertRaises(ValueError):
            self.slot.admit(raw, variant=True)
        self.assertIsNone(self.slot.snapshot)



class CombinedPackageTest(unittest.TestCase):
    def setUp(self):
        self.source = b'correction request'
        self.fab = {'design.json': b'design', 'reference.kicad_pcb': b'board',
                    'REVIEW_ONLY-parts.csv': b'parts', 'REVIEW_ONLY-placement.csv': b'placement',
                    'plots/reference.drl': b'drill'}
        self.fab_manifest = self.manifest(self.fab, format='pcbwb-common-mixed-four-layer-zoned-silk-parts-review', localEvidence=False)
        self.archive = self.archive_of(self.fab, self.fab_manifest)
        self.tables = {'REVIEW_ONLY-JLCPCB-BOM.csv': b'bom', 'REVIEW_ONLY-JLCPCB-CPL.csv': b'cpl'}
        self.expected = self.manifest(self.tables, format='pcbwb-common-jlcpcb-table-review', mixedSides=True,
            reviewManifestSha256=self.sha(json.dumps(self.fab_manifest).encode()),
            revisionSha256=self.sha(self.fab['design.json']), boardSha256=self.sha(self.fab['reference.kicad_pcb']),
            sourceBomSha256=self.sha(self.fab['REVIEW_ONLY-parts.csv']),
            sourcePlacementSha256=self.sha(self.fab['REVIEW_ONLY-placement.csv']))

    @staticmethod
    def sha(data):
        return hashlib.sha256(data).hexdigest()

    def manifest(self, files, **fields):
        return {'orderReady': False, 'assemblyVerified': False,
                'files': {n: {'bytes': len(b), 'sha256': self.sha(b)} for n, b in files.items()}, **fields}

    @staticmethod
    def archive_of(files, manifest):
        out = io.BytesIO()
        with zipfile.ZipFile(out, 'w') as z:
            for n, b in files.items():
                z.writestr(n, b)
            z.writestr('review-manifest.json', json.dumps(manifest).encode())
        return out.getvalue()

    def pack(self, archive=None, tables=None, expected=None):
        expected = self.expected if expected is None else expected
        return package_combined(self.archive if archive is None else archive,
            self.archive_of(self.tables, expected) if tables is None else tables, self.source, expected)

    def test_exact_members(self):
        with zipfile.ZipFile(io.BytesIO(self.pack())) as z:
            m = json.loads(z.read('combined-manifest.json'))
            self.assertEqual(m['partsBundleSha256'], self.sha(self.archive))
            self.assertEqual(m['sourceRequestSha256'], self.sha(self.source))
            self.assertEqual(set(m['files']), set(z.namelist()) - {'combined-manifest.json'})
            for n, record in m['files'].items():
                self.assertEqual(record, {'bytes': len(z.read(n)), 'sha256': self.sha(z.read(n))})
            for n, b in self.fab.items(): self.assertEqual(z.read('fabrication/' + n), b)
            for n, b in self.tables.items(): self.assertEqual(z.read('assembly/' + n), b)
            for k in ('orderReady', 'assemblyVerified', 'manufacturingQualified', 'freshIndependentDrc', 'freshGerberAudit'):
                self.assertIs(m[k], False)

    def test_wrong_bindings(self):
        for k in ('reviewManifestSha256', 'revisionSha256', 'boardSha256', 'sourceBomSha256', 'sourcePlacementSha256'):
            with self.subTest(k=k), self.assertRaises(ValueError): self.pack(expected={**self.expected, k: '0'*64})

    def test_mutated_fabrication(self):
        with self.assertRaises(ValueError): self.pack(archive=self.archive_of({**self.fab, 'design.json': b'other'}, self.fab_manifest))

    def test_mutated_tables(self):
        with self.assertRaises(ValueError): self.pack(tables=self.archive_of({**self.tables, 'REVIEW_ONLY-JLCPCB-CPL.csv': b'other'}, self.expected))

    def test_approval_refused(self):
        with self.assertRaises(ValueError): self.pack(expected={**self.expected, 'orderReady': True})

    def test_inventory_refused(self):
        for name in ('../escape', 'plots/..', 'extra'):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.pack(tables=self.archive_of({**self.tables, name: b'x'}, self.expected))

    def test_scope_refused(self):
        with self.assertRaises(ValueError): self.pack(expected={**self.expected, 'mixedSides': False})

    def test_size_refused(self):
        with patch('scripts.hosted_common_correction.MAX_ARCHIVE', 10), self.assertRaises(ValueError): self.pack()


if __name__ == "__main__":
    unittest.main()
