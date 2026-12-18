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


if __name__ == "__main__":
    unittest.main()
