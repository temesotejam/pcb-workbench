"""Bounded delivery of a fresh, isolated shaped plated review; never approval."""
import csv
import hashlib
import io
import json
import re
import zipfile


def validate_independent_anchor_evidence(m, components, *, filled_zone=False):
    """Check the trusted position exporter evidence against the bound design and files."""
    e = m["independentAnchorEvidence"]
    def require(condition):
        if not condition:
            raise ValueError("Invalid independent shaped anchor evidence")
    require(isinstance(e, dict) and e.get("format") == ("pcbwb-shaped-filled-independent-anchor-audit"
                                 if filled_zone else "pcbwb-shaped-independent-anchor-audit")
            and type(e.get("version")) is int and e["version"] == 1
            and type(e.get("components")) is int and e["components"] == len(components)
            and 0 < len(components) <= 64
            and all(e.get(k) is True for k in ("anchorParity", "modelAngleParity"))
            and all(e.get(k) is False for k in ("supplierAuthenticated", "centroidVerified",
                "rotationQualified", "assemblyVerified", "orderReady"))
            and isinstance(e.get("kiCadVersion"), str) and re.match(r"^10\.", e["kiCadVersion"])
            and isinstance(e.get("kiCadPositionsSha256"), str)
            and re.fullmatch(r"[a-f0-9]{64}", e["kiCadPositionsSha256"])
            and "manifestSha256" not in e)
    for key, name in (("designSha256", "design.json"), ("boardSha256", "reference.kicad_pcb"),
                      ("partsSha256", "REFERENCE_ONLY-parts.csv"), ("placementSha256", "REFERENCE_ONLY-placement.csv")):
        require(e.get(key) == m["files"][name]["sha256"])
    if filled_zone:
        require(e.get("bareBoardSha256") == m["files"]["bare.kicad_pcb"]["sha256"])
    else:
        require("bareBoardSha256" not in e)
    positions = e.get("positions")
    require(isinstance(positions, list) and len(positions) == len(components))
    def near(a, b):
        return type(a) in (int, float) and type(b) in (int, float) and abs(a-b) <= 0.000002
    seen = set()
    for c, p in zip(components, positions):
        ref, pcb = c["ref"], c["pcb"]
        require(isinstance(p, dict) and ref not in seen and p.get("ref") == ref and p.get("side") == "Top"
                and near(p.get("modelXmm"), pcb["x"]) and near(p.get("modelYmm"), pcb["y"])
                and near(p.get("modelRotationDeg"), pcb["rotation"])
                and near(p.get("kiCadXmm"), 100+pcb["x"]) and near(p.get("kiCadYmm"), pcb["y"]-100))
        angle = p.get("kiCadRotationDeg")
        require(type(angle) in (int, float) and abs(angle) <= 10100
                and min((angle-pcb["rotation"]) % 360, (pcb["rotation"]-angle) % 360) <= 0.000002)
        seen.add(ref)


def validate_catalog_bom_evidence(b, model, design_sha, catalog_sha, *, selections=None):
    """Check reference-only row/group parity; no independent supplier lookup."""
    def require(condition):
        if not condition:
            raise ValueError("Invalid catalog BOM evidence")
    components = model["components"]
    require(isinstance(b, dict) and b.get("format") == ("pcbwb-shaped-explicit-tht-bom-preflight"
                if selections is not None else "pcbwb-shaped-catalog-bom-preflight")
            and type(b.get("version")) is int and b["version"] == 1
            and b.get("designSha256") == design_sha and b.get("catalogSnapshotSha256") == catalog_sha
            and b.get("copperLayers") == (4 if model["version"] == 2 else 2)
            and all(b.get(k) is False for k in ("supplierAuthenticated", "stockVerified",
                "footprintQualified", "centroidVerified", "rotationQualified", "assemblyVerified", "orderReady"))
            and isinstance(b.get("rows"), list) and type(b.get("count")) is int
            and len(b["rows"]) == b["count"] == len(components))
    groups = {}
    matched = 0
    for row, c in zip(b["rows"], components):
        p = c["reference"]
        mount = "smd" if p["format"] == "pcbwb-exact-footprint-reference" else "tht"
        lcsc = p.get("lcsc")
        declared = lcsc if mount == "smd" and isinstance(lcsc, str) and re.fullmatch(r"C[1-9][0-9]{0,11}", lcsc) else None
        statuses = ("explicit-supplier-binding-required",) if mount == "tht" else (
            ("not-in-snapshot", "identity-mismatch", "snapshot-match") if declared else ("missing-lcsc",))
        if selections is not None and c["ref"] in selections:
            require(mount == "tht")
            declared = selections[c["ref"]]
            statuses = ("snapshot-match",)
        require(isinstance(row, dict) and row.get("ref") == c["ref"] and row.get("mount") == mount
                and row.get("manufacturerPart") == p["manufacturerPart"] and row.get("package") == p["package"]
                and "declaredLcsc" in row and row["declaredLcsc"] == declared and row.get("status") in statuses)
        checked = row.get("snapshotIdentityChecked")
        require("snapshotIdentityChecked" in row and (checked is None or (
            row["status"] == "snapshot-match" and isinstance(checked, str) and 0 < len(checked) <= 256
            and checked.strip() == checked and not re.search(r"[\x00-\x1f\x7f]", checked))))
        if row["status"] == "snapshot-match":
            matched += 1
            g = groups.setdefault(declared, {"lcsc": declared, "manufacturerPart": p["manufacturerPart"],
                "package": p["package"], "mount": mount, "designators": [], "quantity": 0})
            require(g["manufacturerPart"] == p["manufacturerPart"] and g["package"] == p["package"])
            g["designators"].append(c["ref"])
            g["quantity"] += 1
    require(type(b.get("matched")) is int and b["matched"] == matched
            and type(b.get("unresolved")) is int and b["unresolved"] == len(components) - matched
            and b.get("allSnapshotIdentitiesMatch") is (matched == len(components))
            and isinstance(b.get("matchedGroups"), list)
            and all(isinstance(g, dict) and type(g.get("quantity")) is int for g in b["matchedGroups"])
            and b["matchedGroups"] == list(groups.values()))


def validate_electrical_delivery(manifest, files, catalog_sha256):
    """Validate single-export evidence against the exact archived bytes."""
    def require(condition):
        if not condition:
            raise ValueError("Invalid shaped electrical evidence")
    def digest(name):
        return hashlib.sha256(files[name]).hexdigest()
    require(re.fullmatch(r"[a-f0-9]{64}", catalog_sha256) is not None)
    meta = manifest["electricalDiagnostic"]
    require(meta == {"file": "electrical-diagnostic.json", "singleExportExecution": True,
                     "ercPassed": False, "catalogFileSha256": catalog_sha256}
            and meta["singleExportExecution"] is True and meta["ercPassed"] is False)
    require(0 < len(files["electrical-diagnostic.json"]) <= 12 * 1024 * 1024)
    evidence = json.loads(files["electrical-diagnostic.json"])
    require(evidence["format"] == "pcbwb-shaped-electrical-fabrication-evidence"
            and type(evidence["version"]) is int and evidence["version"] == 1
            and evidence["singleExportExecution"] is True
            and evidence["copperLayers"] == manifest["copperLayers"]
            and all(evidence[k] is False for k in ("ercPassed", "manufacturingQualified", "orderReady")))
    for key, name in (("designSha256", "design.json"), ("boardSha256", "reference.kicad_pcb"),
                      ("rulesSha256", "reference.kicad_dru"), ("drcReportSha256", "drc.json")):
        require(evidence[key] == digest(name))
    cross = evidence["schematicPcb"]
    erc = cross["erc"]
    require(cross["format"] == "pcbwb-schematic-pcb-diagnostic"
            and type(cross["version"]) is int and cross["version"] == 1
            and cross["schematicPcbParity"] is True and cross["boardSha256"] == evidence["boardSha256"]
            and all(cross[k] is False for k in ("physicalContinuityVerified", "boardAuthenticated", "ercPassed", "orderReady"))
            and erc["ercExecuted"] is True and erc["netlistParity"] is True and erc["ercPassed"] is False
            and all(isinstance(erc[k], str) and re.fullmatch(r"[a-f0-9]{64}", erc[k])
                    for k in ("designSha256", "catalogSha256")))
    validate_catalog_bom_evidence(evidence.get("catalogBomPreflight"), json.loads(files["design.json"]),
                                  evidence["designSha256"], erc["catalogSha256"])
    drc = json.loads(files["drc.json"])
    require(drc["unconnected_items"] == [] and isinstance(drc["violations"], list)
            and all(v["severity"] == "warning" for v in drc["violations"]))
    n = len(drc["violations"])
    expected = {"violations": n, "error": 0, "warning": n, "other": 0, "unconnected": 0}
    counts = evidence["drcCounts"]
    require(counts == expected and all(type(v) is int for v in counts.values()))


def validate_explicit_tht_delivery(manifest, files, design_raw, binding_raw):
    """Bind the selected sidecar and the exact submitted design bytes to the archive."""
    def require(condition):
        if not condition:
            raise ValueError("Invalid explicit THT delivery")
    require(manifest.get("explicitThtBomEvidence") == {
        "file": "tht-bom-evidence.json", "bindingFile": "tht-supplier-bindings.json", "orderReady": False}
        and manifest["explicitThtBomEvidence"]["orderReady"] is False)
    require(files["design.json"] == design_raw
            and files["tht-supplier-bindings.json"] == binding_raw
            and 0 < len(binding_raw) <= 65536)
    design_sha = hashlib.sha256(design_raw).hexdigest()
    binding = json.loads(binding_raw)
    model = json.loads(design_raw)
    require(isinstance(binding, dict) and set(binding) == {"format", "version", "designSha256", "bindings"}
            and binding["format"] == "pcbwb-tht-supplier-bindings"
            and type(binding["version"]) is int and binding["version"] == 1
            and binding["designSha256"] == design_sha
            and isinstance(binding["bindings"], list)
            and 0 < len(binding["bindings"]) <= len(model["components"]) <= 64)
    tht_refs = {c["ref"] for c in model["components"] if c["reference"]["format"] in
                ("pcbwb-round-tht-reference", "pcbwb-shaped-tht-reference")}
    selected = {}
    for row in binding["bindings"]:
        require(isinstance(row, dict) and set(row) == {"ref", "lcsc"}
                and isinstance(row["ref"], str) and row["ref"] in tht_refs
                and row["ref"] not in selected and isinstance(row["lcsc"], str)
                and re.fullmatch(r"C[1-9][0-9]{0,11}", row["lcsc"]) is not None)
        selected[row["ref"]] = row["lcsc"]
    evidence = json.loads(files["tht-bom-evidence.json"])
    electrical = json.loads(files["electrical-diagnostic.json"])
    baseline = electrical["catalogBomPreflight"]
    require(isinstance(evidence, dict)
            and type(evidence.get("bindingCount")) is int and evidence["bindingCount"] == len(selected)
            and evidence.get("bindingFileSha256") == hashlib.sha256(binding_raw).hexdigest())
    validate_catalog_bom_evidence(evidence, model, design_sha,
                                  electrical["schematicPcb"]["erc"]["catalogSha256"],
                                  selections=selected)
    require(all(row == old for row, old in zip(evidence["rows"], baseline["rows"])
                if row["ref"] not in selected))


def package_shaped_review(directory, document, limit, *, assembly_reference=False, filled_zone=False,
                          electrical_catalog_sha256=None, explicit_tht_inputs=None):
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
    require(type(assembly_reference) is bool and type(filled_zone) is bool)
    if filled_zone:
        require(document["format"] == "pcbwb-shaped-zone-review"
                and type(document["version"]) is int and document["version"] == 1
                and "plotEvidence" in m)
    else:
        require("plotEvidence" not in m)
    model = document["design"] if filled_zone else document
    require(model["format"] == "pcbwb-detached-round-tht-board"
            and type(model["version"]) is int and model["version"] in (1, 2))
    four = model["version"] == 2
    expected_format = ("pcbwb-shaped-zone-assembly-review" if assembly_reference else
                       "pcbwb-shaped-zone-plot-review") if filled_zone else "pcbwb-shaped-plated-fabrication-review"
    require(m["format"] == expected_format
            and type(m["version"]) is int and m["version"] == 1
            and m["status"] == "review-only"
            and m["orderReady"] is False and m["manufacturingQualified"] is False
            and m["independentDrcExecuted"] is True
            and m["copperLayers"] == (4 if four else 2)
            and m["drc"]["errors"] == 0 and m["drc"]["unconnected"] == 0)
    if filled_zone:
        evidence = m["plotEvidence"]
        a = {"format": "pcbwb-shaped-plated-parity", "version": 1, "orderReady": False,
             "nets": m["bareNetParity"], "gerber": evidence["gerber"], "drills": evidence["drill"]}
    else:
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
    if filled_zone:
        fixed.add("bare.kicad_pcb")
        filled_hash = records["reference.kicad_pcb"]["sha256"]
        require(evidence["filledBoardSha256"] == filled_hash
                and evidence["drill"]["sha256"] == records["plots/" + drill]["sha256"])
        for key, flag in (("filledRouteParity", "serializedRouteParityVerified"),
                          ("filledPadParity", "serializedPadParityVerified"),
                          ("filledOutlineParity", "serializedOutlineParityVerified")):
            parity = m[key]
            require(parity[flag] is True and parity["orderReady"] is False
                    and parity["filledBoardSha256"] == filled_hash)
        route, pad, outline = (m[k] for k in ("filledRouteParity", "filledPadParity", "filledOutlineParity"))
        require(all(type(route[k]) is int and route[k] == a["nets"][k] for k in ("tracks", "vias"))
                and all(type(pad[k]) is int and pad[k] == a["nets"][k] for k in ("pads", "unassignedPads"))
                and pad["footprints"] == len(model["components"])
                and outline["outlineCount"] == 1)
        from .zone_fill import zone_specs
        specs = zone_specs(document["zones"], native_four_layer=True)
        zones = m["zoneParity"]
        require(isinstance(zones, list) and len(zones) == len(specs))
        seen = set()
        totals = dict.fromkeys(layers, 0)
        for z in zones:
            ident = z["id"]
            require(ident in specs)
            net, layer, _, _ = specs[ident]
            require(ident not in seen and z["net"] == net and z["layer"] == layer
                    and layer in totals and type(z["filledPolygons"]) is int and z["filledPolygons"] > 0
                    and type(z["polygonAreaMm2"]) in (int, float) and 0 < z["polygonAreaMm2"] <= 10000)
            seen.add(ident)
            totals[layer] += z["filledPolygons"]
        require(all(type(g["layers"][layer]["regions"]) is int
                    and g["layers"][layer]["regions"] == total for layer, total in totals.items()))
    assembly_names = {"REFERENCE_ONLY-parts.csv", "REFERENCE_ONLY-placement.csv"}
    if assembly_reference:
        summary = m["assemblyReference"]
        require(type(summary["version"]) is int and summary["version"] == 1
                and summary["format"] == "pcbwb-shaped-assembly-reference"
                and type(summary["components"]) is int
                and 0 < summary["components"] == len(model["components"]) <= 64
                and summary["designSha256"] == records["design.json"]["sha256"]
                and summary["serializedAnchorParity"] is True
                and all(summary[k] is False for k in ("orderReady", "supplierAuthenticated",
                    "centroidVerified", "rotationQualified")))
        validate_independent_anchor_evidence(m, model["components"], filled_zone=filled_zone)
        fixed |= assembly_names
    else:
        require("assemblyReference" not in m and "independentAnchorEvidence" not in m)
    if electrical_catalog_sha256 is not None:
        require(assembly_reference and not filled_zone)
        fixed.add("electrical-diagnostic.json")
    else:
        require("electricalDiagnostic" not in m)
    if explicit_tht_inputs is not None:
        require(electrical_catalog_sha256 is not None and assembly_reference and not filled_zone)
        fixed |= {"tht-supplier-bindings.json", "tht-bom-evidence.json"}
    else:
        require("explicitThtBomEvidence" not in m)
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
        refs = [c["ref"] for c in model["components"]]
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
    if electrical_catalog_sha256 is not None:
        validate_electrical_delivery(m, files, electrical_catalog_sha256)
    if explicit_tht_inputs is not None:
        validate_explicit_tht_delivery(m, files, *explicit_tht_inputs)
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in sorted(files.items()):
            archive.writestr(name, data)
    require(0 < output.tell() <= limit)
    return output.getvalue()
