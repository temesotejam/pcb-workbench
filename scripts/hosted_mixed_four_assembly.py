"""Package a fresh, server-generated mixed four-layer assembly review.

Never accept a client archive or promote a model correction to assembly approval.
"""
import hashlib
import io
import json
import zipfile

from .common_mixed_four_assembly_candidate import calculate
from .common_side_jlcpcb_preview import BOM_NAME, CPL_NAME
from .workspace_assembly_position import read_bounded


def parse_request(source):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("Duplicate assembly request key")
            result[key] = value
        return result

    envelope = json.loads(source, object_pairs_hook=unique)
    if (not isinstance(envelope, dict)
            or set(envelope) != {"document", "localEvidence", "corrections"}
            or envelope["localEvidence"] is not False
            or (envelope["corrections"] is not None
                and not isinstance(envelope["corrections"], dict))):
        raise ValueError("Frozen mixed assembly request required")
    # Also reject non-finite numbers in the entire submitted envelope.
    json.dumps(envelope, allow_nan=False)
    return envelope


def package_review(source, review, base_zip, corrections, max_result):
    """The base ZIP must come from common_mixed_four_delivery in this call."""
    files = {"source-request.json": source}
    if corrections is None:
        template = calculate(review)
        files["corrections-template.json"] = json.dumps(
            template, allow_nan=False, ensure_ascii=False).encode("utf8")
    else:
        preview = review.parent / "assembly-preview"
        report = calculate(review, corrections, preview_directory=preview)
        names = (BOM_NAME, CPL_NAME, "corrections-review.json", "preview-manifest.json")
        for name in names:
            files["assembly-preview/" + name] = read_bounded(preview / name)
        manifest = json.loads(files["assembly-preview/preview-manifest.json"])
        if (manifest != report["jlcpcbCsvPreview"]
                or set(manifest["files"]) != set(names) - {"preview-manifest.json"}
                or any(hashlib.sha256(files["assembly-preview/" + name]).hexdigest() != digest
                       for name, digest in manifest["files"].items())
                or any(manifest.get(flag) is not False for flag in (
                    "orderReady", "assemblyVerified", "centroidVerified", "rotationVerified",
                    "sourceAuthenticated", "partIdentityVerified", "stockVerified",
                    "factoryOriginVerified"))):
            raise ValueError("Invalid mixed assembly preview output")
        # Include the exact reviewed Gerbers, drills and board, not plots from
        # another run (even if their geometry would match).
        with zipfile.ZipFile(io.BytesIO(base_zip)) as base:
            info = base.infolist()
            if (len(info) != 19 or len({i.filename for i in info}) != 19
                    or sum(i.file_size for i in info) + sum(map(len, files.values())) > max_result
                    or set(files) & set(base.namelist())):
                raise ValueError("Invalid base review archive")
            for entry in info:
                files[entry.filename] = base.read(entry)
        sha = lambda name: hashlib.sha256(files[name]).hexdigest()
        outline = report["gerberOutlineFrame"]["file"]
        if (manifest["commonDocumentSha256"] != sha("design.json")
                or manifest["catalogSha256"] != sha("catalog.json")
                or manifest["boardSha256"] != sha("reference.kicad_pcb")
                or manifest["outlineSha256"] != sha("plots/" + outline)):
            raise ValueError("Mixed assembly preview and fabrication snapshot mismatch")
    if sum(map(len, files.values())) > max_result:
        raise ValueError("Mixed assembly review exceeds limit")
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in sorted(files.items()):
            archive.writestr(name, data)
    if output.tell() > max_result:
        raise ValueError("Mixed assembly ZIP exceeds limit")
    return output.getvalue()
