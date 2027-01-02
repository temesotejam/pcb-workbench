"""Bounded, explicit upload adapter for independent archived catalog review."""
import base64
import binascii
import csv
import hashlib
import json
import zipfile
import zlib
from .verify_catalog_combined import verify, unique

MAX_UPLOAD = 2_000_000
MAX_PAIR_BYTES = 1_450_000


def verify_upload(raw):
    if not 0 < len(raw) <= MAX_UPLOAD:
        raise ValueError("upload size limit")
    try:
        request = json.loads(raw, object_pairs_hook=unique)
        if not isinstance(request, dict) or set(request) != {"combined", "source"}:
            raise ValueError("expected two archives")
        if not all(isinstance(request[k], str) for k in ("combined", "source")):
            raise ValueError("expected base64 strings")
        combined, source = (base64.b64decode(request[k], validate=True) for k in ("combined", "source"))
        if not combined or not source or len(combined) + len(source) > MAX_PAIR_BYTES:
            raise ValueError("archive pair size limit")
        result = verify(combined, source)
        return json.dumps({**result, "combinedArchiveSha256": hashlib.sha256(combined).hexdigest()},
                          allow_nan=False, separators=(",", ":")).encode("utf8")
    except (ValueError, TypeError, KeyError, AttributeError, OSError, ArithmeticError,
            RuntimeError, IndexError, csv.Error, zipfile.BadZipFile, zlib.error, binascii.Error) as exc:
        # Never echo user file contents or identifiers in an HTTP diagnostic.
        raise ValueError("Archive pair rejected by independent verifier") from exc
