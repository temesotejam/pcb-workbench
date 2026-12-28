"""Bounded delivery of a fresh, isolated shaped plated review; never approval."""
import csv
import hashlib
import io
import json
import re
import zipfile


def package_shaped_review(directory, document, limit, *, assembly_reference=False):
    """Bind exact file inventory, design and audit records before ZIP delivery.

    The trusted exporter already ran independent DRC and geometry audits.
    This is a delivery integrity check, not a new geometry certification.
    """
    def require(condition):
        if not condition:
            raise ValueError("Invalid shaped review delivery")

    total = 0
    def take(path):
        nonlocal total
        require(not path.is_symlink() and path.is_file())
        size = path.stat().st_size
        require(0 < size <= limit - total)
        with path.open("rb") as stream:
            data = stream.read(size + 1)
        require(len(data) == size)
        total += size
        return data

    def digest(data):
        return hashlib.sha256(data).hexdigest()

    require(not directory.is_symlink() and directory.is_dir())
    manifest_bytes = take(directory / "review-manifest.json")
    m = json.loads(manifest_bytes)
    require(document["format"] == "pcbwb-detached-round-tht-board"
            and type(document["version"]) is int and document["version"] in (1, 2))
    four = document["version"] == 2
    require(m["format"] == "pcbwb-shaped-plated-fabrication-review"
            and type(m["version"]) is int and m["version"] == 1
            and m["status"] == "review-only"
            and m["orderReady"] is False and m["manufacturingQualified"] is False
            and m["independentDrcExecuted"] is True
            and m["copperLayers"] == (4 if four else 2)
            and m["drc"]["errors"] == 0 and m["drc"]["unconnected"] == 0)
    a = m["audit"]
    g = a["gerber"]
    layers = {"F.Cu", "B.Cu"} | ({"In1.Cu", "In2.Cu"} if four else set())
    require(a["format"] == "pcbwb-shaped-plated-parity" and a["version"] == 1
            and a["orderReady"] is False
            and a["nets"]["serializedNetAssignmentsVerified"] is True
            and a["nets"]["gerberNetAttributesVerified"] is False
            and a["drills"]["orderReady"] is False and a["drills"]["platingQualified"] is False
            and g["orderReady"] is False and g["outlineGeometryVerified"] is True
            and set(g["layers"]) == layers and set(g["maskGeometry"]) == {"F.Mask", "B.Mask"})
    # KiCad uses Protel extensions by default; the upstream geometry audit
    # independently checks the X2 FileFunction against the same layer mapping.
    layer_items = {**g["layers"], **g["maskGeometry"],
                   "Edge.Cuts": g["outlineIdentity"], "F.Paste": g["frontPasteGeometry"]}
    extensions = {"F.Cu": ".gtl", "B.Cu": ".gbl", "In1.Cu": ".g1",
                  "In2.Cu": ".g2", "F.Mask": ".gts", "B.Mask": ".gbs",
                  "Edge.Cuts": ".gm1", "F.Paste": ".gtp"}
    items = list(layer_items.values())
    drill = a["drills"]["file"]
    names = [drill, *(p["file"] for p in items)]
    require(len(set(names)) == (9 if four else 7)
            and all(isinstance(n, str) and re.fullmatch(r"reference[\w.-]*", n) for n in names)
            and drill.lower().endswith(".drl")
            and all(p["file"].lower().endswith((".gbr", extensions[layer]))
                    for layer, p in layer_items.items()))
    fixed = {"design.json", "reference.kicad_pcb", "reference.kicad_dru", "drc.json"}
    records = m["files"]
    assembly_names = {"REFERENCE_ONLY-parts.csv", "REFERENCE_ONLY-placement.csv"}
    if assembly_reference:
        summary = m["assemblyReference"]
        require(type(summary["version"]) is int and summary["version"] == 1
                and summary["format"] == "pcbwb-shaped-assembly-reference"
                and type(summary["components"]) is int
                and 0 < summary["components"] == len(document["components"]) <= 64
                and summary["designSha256"] == records["design.json"]["sha256"]
                and summary["serializedAnchorParity"] is True
                and all(summary[k] is False for k in ("orderReady", "supplierAuthenticated",
                    "centroidVerified", "rotationQualified")))
        fixed |= assembly_names
    else:
        require("assemblyReference" not in m)
    require(set(records) == fixed | {"plots/" + n for n in names}
            and {p.name for p in directory.iterdir()} == fixed | {"plots", "review-manifest.json", "DO_NOT_ORDER.txt"})
    plots = directory / "plots"
    require(not plots.is_symlink() and plots.is_dir()
            and {p.name for p in plots.iterdir()} == set(names))
    files = {"review-manifest.json": manifest_bytes,
             "DO_NOT_ORDER.txt": take(directory / "DO_NOT_ORDER.txt")}
    require(b"REVIEW ONLY" in files["DO_NOT_ORDER.txt"])
    for name, record in records.items():
        data = take(directory / name)
        require(type(record["bytes"]) is int and record["bytes"] == len(data)
                and record["sha256"] == digest(data))
        files[name] = data
    require(json.loads(files["design.json"]) == document
            and all(p["sha256"] == records["plots/" + p["file"]]["sha256"] for p in items))
    if assembly_reference:
        refs = [c["ref"] for c in document["components"]]
        for name, header in (
            ("REFERENCE_ONLY-parts.csv", ["Scope", "Design SHA-256", "Designator",
                "Declared LCSC (unverified)", "Manufacturer part", "Package", "Mount",
                "Reference URL", "Drawing", "Datum", "Quantity"]),
            ("REFERENCE_ONLY-placement.csv", ["Scope", "Design SHA-256", "Designator",
                "Model anchor X (mm)", "Model anchor Y (mm)", "Model rotation (deg)",
                "KiCad anchor X (mm)", "KiCad anchor Y (mm)", "KiCad rotation (deg)",
                "Side", "Datum"]),
        ):
            try:
                rows = list(csv.reader(io.StringIO(files[name].decode("utf-8"), newline=""), strict=True))
            except csv.Error as exc:
                raise ValueError("Invalid shaped assembly CSV") from exc
            require(len(rows) == len(refs) + 1 and rows[0] == header
                    and all(len(row) == len(header) for row in rows[1:])
                    and [row[2] for row in rows[1:]] == refs
                    and all(row[:2] == ["DO_NOT_ORDER_REFERENCE_ONLY", summary["designSha256"]]
                            for row in rows[1:]))
    drc = json.loads(files["drc.json"])
    require(isinstance(drc["violations"], list) and drc["unconnected_items"] == []
            and len(drc["violations"]) == m["drc"]["findings"]
            and all(v["severity"] == "warning" for v in drc["violations"]))
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in sorted(files.items()):
            archive.writestr(name, data)
    require(0 < output.tell() <= limit)
    return output.getvalue()
