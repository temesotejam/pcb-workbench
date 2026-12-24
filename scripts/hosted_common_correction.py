"""Single-user, bounded, transient handoff from a generated parts ZIP to correction review.

Only the server can populate this slot, under the manufacturing semaphore.
Client input is JSON evidence and the exact source ZIP SHA-256, never a PCB file.
"""
import hashlib
import io
import zipfile
import json
from pathlib import Path
import re
import tempfile
import time

MAX_ARCHIVE = 32 * 1024 * 1024
TTL_SECONDS = 3600



def package_combined(archive, tables, source, expected):
    """Package two already audited server outputs without rebuilding either."""
    files = {}
    total = 0
    manifests = {}
    for prefix, raw in (("fabrication", archive), ("assembly", tables)):
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            entries = z.infolist()
            names = [entry.filename for entry in entries]
            if (not 1 <= len(names) <= 32 or len(names) != len(set(names))
                    or any(entry.is_dir() or not 0 < entry.file_size <= MAX_ARCHIVE
                           or not re.fullmatch(r"(?:(?:plots|legend)/)?[A-Za-z0-9_.-]+", entry.filename)
                           or entry.filename.rsplit("/", 1)[-1] in (".", "..")
                           for entry in entries)):
                raise ValueError("Invalid combined archive inventory")
            total += sum(entry.file_size for entry in entries)
            if total > MAX_ARCHIVE:
                raise ValueError("Combined archive exceeds limit")
            manifest_raw = z.read("review-manifest.json")
            manifest = json.loads(manifest_raw)
            records = manifest["files"]
            if (not isinstance(records, dict) or set(records) != set(names) - {"review-manifest.json"}
                    or manifest["orderReady"] is not False or manifest["assemblyVerified"] is not False):
                raise ValueError("Invalid combined review manifest")
            for name in names:
                data = z.read(name)
                if name != "review-manifest.json":
                    record = records[name]
                    if (type(record["bytes"]) is not int or record["bytes"] != len(data)
                            or record["sha256"] != hashlib.sha256(data).hexdigest()):
                        raise ValueError("Combined member digest mismatch")
                files[prefix + "/" + name] = data
            manifests[prefix] = manifest
    fab, assembly = manifests["fabrication"], manifests["assembly"]
    sha = lambda name: hashlib.sha256(files[name]).hexdigest()
    if (fab["format"] != "pcbwb-common-mixed-four-layer-zoned-silk-parts-review"
            or fab["localEvidence"] is not False
            or assembly != expected or assembly["format"] != "pcbwb-common-jlcpcb-table-review"
            or assembly["mixedSides"] is not True
            or assembly["reviewManifestSha256"] != sha("fabrication/review-manifest.json")
            or assembly["revisionSha256"] != sha("fabrication/design.json")
            or assembly["boardSha256"] != sha("fabrication/reference.kicad_pcb")
            or assembly["sourceBomSha256"] != sha("fabrication/REVIEW_ONLY-parts.csv")
            or assembly["sourcePlacementSha256"] != sha("fabrication/REVIEW_ONLY-placement.csv")):
        raise ValueError("Combined fabrication and assembly binding mismatch")
    manifest = {"format": "pcbwb-mixed-zoned-combined-review", "version": 1,
                "status": "REVIEW_ONLY_DO_NOT_ORDER", "orderReady": False,
                "assemblyVerified": False, "manufacturingQualified": False,
                "freshIndependentDrc": False, "freshGerberAudit": False,
                "sourceRequestSha256": hashlib.sha256(source).hexdigest(),
                "partsBundleSha256": hashlib.sha256(archive).hexdigest(),
                "files": {name: {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
                          for name, data in files.items()}}
    files["combined-manifest.json"] = json.dumps(manifest, allow_nan=False, indent=2).encode("utf8")
    if sum(map(len, files.values())) > MAX_ARCHIVE:
        raise ValueError("Combined archive exceeds limit")
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as z:
        for name, data in sorted(files.items()):
            z.writestr(name, data)
    if output.tell() > MAX_ARCHIVE:
        raise ValueError("Combined archive exceeds limit")
    return output.getvalue()


class CorrectionSession:
    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.clear()

    def clear(self):
        self.snapshot = None

    def remember(self, archive, *, mixed_sides=False):
        self.clear()
        if type(mixed_sides) is not bool or type(archive) is not bytes or not 0 < len(archive) <= MAX_ARCHIVE:
            raise ValueError("Invalid generated parts archive")
        self.snapshot = (hashlib.sha256(archive).hexdigest(), archive,
                         self.clock() + TTL_SECONDS, mixed_sides)

    def admit(self, source, *, variant=False, mixed_sides=False):
        # Expiry is checked on use; no background worker or persistent storage.
        if self.snapshot is not None and self.clock() >= self.snapshot[2]:
            self.clear()
        def unique(pairs):
            result = {}
            for key, value in pairs:
                if key in result:
                    raise ValueError("Duplicate correction JSON key")
                result[key] = value
            return result
        request = json.loads(source, object_pairs_hook=unique)
        fields = {"bundleSha256", "corrections"} | ({"selection"} if variant else set())
        if (not isinstance(request, dict)
                or set(request) != fields
                or not isinstance(request["bundleSha256"], str)
                or not re.fullmatch(r"[0-9a-f]{64}", request["bundleSha256"])
                or not isinstance(request["corrections"], dict)):
            raise ValueError("Invalid correction request")
        if (type(mixed_sides) is not bool or (variant and mixed_sides)
                or self.snapshot is None or self.snapshot[0] != request["bundleSha256"]
                or self.snapshot[3] is not mixed_sides):
            raise ValueError("Parts snapshot unavailable; obtain a new parts ZIP")
        if variant:
            from .assembly_variant import BINDINGS, FORMAT
            selection, evidence = request["selection"], request["corrections"]
            if (not isinstance(selection, dict)
                    or set(selection) != {"format", "version", "excludedRefs", *BINDINGS}
                    or selection["format"] != FORMAT
                    or type(selection["version"]) is not int or selection["version"] != 1
                    or any(not isinstance(selection[k], str)
                           or not re.fullmatch(r"[0-9a-f]{64}", selection[k])
                           or selection[k] != evidence.get(k) for k in BINDINGS)
                    or not isinstance(selection["excludedRefs"], list)
                    or not 0 < len(selection["excludedRefs"]) < 100
                    or not all(isinstance(ref, str) and ref for ref in selection["excludedRefs"])
                    or len(set(selection["excludedRefs"])) != len(selection["excludedRefs"])):
                raise ValueError("Invalid variant selection or correction binding")
            return self.snapshot[1], evidence, selection
        return self.snapshot[1], request["corrections"]

    def submit(self, source, *, mixed_sides=False, combined=False):
        if type(combined) is not bool or (combined and mixed_sides is not True):
            raise ValueError("Combined review requires mixed zoned scope")
        from .common_artwork_assembly_candidate import review, FALSE_FLAGS
        archive, evidence = self.admit(source, mixed_sides=mixed_sides)
        # Exact previously generated bytes. Do not rebuild or silently rebind
        # evidence: regenerated KiCad/Gerber artifacts may differ.
        with tempfile.TemporaryDirectory(prefix="pcbwb-hosted-correction-") as name:
            root = Path(name)
            original, output = root / "parts.zip", root / "tables.zip"
            original.write_bytes(archive)
            report = review(original, evidence, verify_origin=True,
                            jlcpcb_review_zip=output, mixed_sides=mixed_sides)
            manifest = report["jlcpcbTableReview"]
            if (report.get("mixedSides", False) is not mixed_sides
                    or manifest.get("mixedSides", False) is not mixed_sides
                    or report["freshIndependentPosAudit"] is not True
                    or report["freshGerberOutlineAudit"] is not True
                    or any(report.get(k) is not False for k in FALSE_FLAGS +
                           ("sourceAuthenticated", "partIdentityVerified"))
                    or any(manifest.get(k) is not False for k in FALSE_FLAGS +
                           ("sourceAuthenticated", "partIdentityVerified",
                            "factoryOriginVerified", "stockVerified"))
                    or any(manifest[k] != evidence[k] for k in
                           ("revisionSha256", "boardSha256", "reviewManifestSha256"))
                    or output.is_symlink() or not output.is_file()
                    or not 0 < output.stat().st_size <= MAX_ARCHIVE):
                raise ValueError("Invalid correction review result")
            tables = output.read_bytes()
            return package_combined(archive, tables, source, manifest) if combined else tables

    def submit_variant(self, source):
        from .assembly_variant import BINDINGS
        from .common_artwork_variant import export_variant
        from .common_artwork_assembly_candidate import FALSE_FLAGS
        archive, evidence, selection = self.admit(source, variant=True)
        with tempfile.TemporaryDirectory(prefix="pcbwb-hosted-variant-") as name:
            root = Path(name)
            original, output = root / "parts.zip", root / "variant.zip"
            original.write_bytes(archive)
            manifest = export_variant(original, evidence, selection, output)
            if (manifest.get("format") != "pcbwb-common-jlcpcb-variant-review"
                    or manifest.get("excludedRefs") != sorted(selection["excludedRefs"])
                    or type(manifest.get("sourceCount")) is not int
                    or type(manifest.get("count")) is not int
                    or not 0 < manifest["count"] == manifest["sourceCount"] - len(selection["excludedRefs"])
                    or any(manifest.get(k) is not False for k in FALSE_FLAGS +
                           ("sourceAuthenticated", "partIdentityVerified",
                            "factoryOriginVerified", "stockVerified",
                            "physicalDesignChanged", "pasteAdjusted"))
                    or any(manifest.get(k) != selection[k] for k in BINDINGS)
                    or output.is_symlink() or not output.is_file()
                    or not 0 < output.stat().st_size <= MAX_ARCHIVE):
                raise ValueError("Invalid variant review result")
            return output.read_bytes()
