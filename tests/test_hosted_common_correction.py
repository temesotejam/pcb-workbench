import hashlib
import json
import unittest

from scripts.hosted_common_correction import CorrectionSession, TTL_SECONDS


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


if __name__ == "__main__":
    unittest.main()
