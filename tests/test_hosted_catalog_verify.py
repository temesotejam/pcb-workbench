import base64
import hashlib
import json
import unittest
from unittest.mock import patch
from scripts.hosted_catalog_verify import verify_upload, MAX_PAIR_BYTES


def body(a=b"combined", b=b"source"):
    return json.dumps({"combined":base64.b64encode(a).decode(),
                       "source":base64.b64encode(b).decode()}).encode()


class HostedCatalogVerifyTests(unittest.TestCase):
    def test_exact_bytes_and_bound_digest(self):
        with patch("scripts.hosted_catalog_verify.verify",return_value={
                "archiveByteParity":True,"sourceArchiveSha256":hashlib.sha256(b"source").hexdigest(),
                "orderReady":False}) as verify:
            result=json.loads(verify_upload(body()))
            verify.assert_called_once_with(b"combined",b"source")
            self.assertEqual(result["combinedArchiveSha256"],hashlib.sha256(b"combined").hexdigest())
            self.assertIs(result["orderReady"],False)

    def test_invalid_request_rejected_before_verifier(self):
        cases=[b"", b" " * 2000001, b"[]", b"{}", b'{"combined":1,"source":"AA=="}',
               b'{"combined":"AA==","combined":"AA==","source":"AA=="}',
               b'{"combined":"AA==","source":"!bad"}',
               b'{"combined":"AA==","source":"AA==","extra":0}',
               body(b"",b"source"),body(b"x"*MAX_PAIR_BYTES,b"y")]
        with patch("scripts.hosted_catalog_verify.verify") as verify:
            for raw in cases:
                with self.subTest(size=len(raw)):
                    with self.assertRaises(ValueError):
                        verify_upload(raw)
            verify.assert_not_called()

    def test_invalid_zip_and_sanitized_failure(self):
        with self.assertRaisesRegex(ValueError,"^Archive pair rejected by independent verifier$"):
            verify_upload(body())
        with patch("scripts.hosted_catalog_verify.verify",side_effect=KeyError("private ref")):
            with self.assertRaisesRegex(ValueError,"^Archive pair rejected by independent verifier$"):
                verify_upload(body())
