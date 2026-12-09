"""Copper/outline and via-drill review plots, never a manufacturing bundle."""
import hashlib
import json
import math
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

if __package__:
    from .drill_audit import audit_manual_via_drills
else:
    from drill_audit import audit_manual_via_drills


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def audit_plot_files(paths, *, mask_paste=False, silkscreen=False):
    if silkscreen and not mask_paste:
        raise ValueError("Silkscreen requires mask/paste mode")
    expected = {"top": r"Copper,L1,Top(?:,[^*]*)?",
                "bottom": r"Copper,L2,Bot(?:,[^*]*)?",
                "outline": r"Profile,(?:NP|P)"}
    # KiCad defaults to Protel extensions for these three layers.
    # Still require the independent X2 function; never infer layer from suffix alone.
    protel = {".gtl": "top", ".gbl": "bottom", ".gm1": "outline"}
    if mask_paste:
        expected.update({"topMask": r"Soldermask,Top", "bottomMask": r"Soldermask,Bot",
                         "topPaste": r"Paste,Top"})
        protel.update({".gts": "topMask", ".gbs": "bottomMask", ".gtp": "topPaste"})
    if silkscreen:
        expected.update({"topSilk": r"Legend,Top", "bottomSilk": r"Legend,Bot"})
        protel.update({".gto": "topSilk", ".gbo": "bottomSilk"})
    return _audit_plot_functions(paths, expected, protel, "Incomplete copper/outline Gerber set" if not mask_paste else
                                 "Incomplete copper/outline/mask/paste Gerber set")


def audit_fabrication_plot_files(paths, layers):
    """Verify every requested layer of the supported two-copper-layer profile.
    FileFunction is independent of the filename; hashes describe plotted bytes.
    Reject unknown stackups until their layer mapping is independently verified.
    """
    spec = {
        "F.Cu": (r"Copper,L1,Top(?:,[^*]*)?", ".gtl"),
        "B.Cu": (r"Copper,L2,Bot(?:,[^*]*)?", ".gbl"),
        "F.Mask": (r"Soldermask,Top", ".gts"),
        "B.Mask": (r"Soldermask,Bot", ".gbs"),
        "F.Paste": (r"Paste,Top", ".gtp"),
        "B.Paste": (r"Paste,Bot", ".gbp"),
        "F.SilkS": (r"Legend,Top", ".gto"),
        "B.SilkS": (r"Legend,Bot", ".gbo"),
        "Edge.Cuts": (r"Profile,(?:NP|P)", ".gm1"),
    }
    if (not isinstance(layers, list) or any(not isinstance(k, str) or k not in spec for k in layers)
            or len(set(layers)) != len(layers)
            or not {"F.Cu", "B.Cu", "Edge.Cuts"}.issubset(layers)):
        raise ValueError("Unsupported fabrication plot layer profile")
    expected = {k: spec[k][0] for k in layers}
    protel = {spec[k][1]: k for k in layers}
    return _audit_plot_functions(paths, expected, protel, "Incomplete fabrication Gerber layer set")


def audit_four_layer_review_plots(paths, *, front_paste=False, back_paste=False, solder_mask=False, silkscreen=False):
    """Explicit four-copper-layer review profile; production profile unchanged."""
    expected = {
        "F.Cu": r"Copper,L1,Top(?:,[^*]*)?",
        "In1.Cu": r"Copper,L2,Inr(?:,[^*]*)?",
        "In2.Cu": r"Copper,L3,Inr(?:,[^*]*)?",
        "B.Cu": r"Copper,L4,Bot(?:,[^*]*)?",
        "Edge.Cuts": r"Profile,(?:NP|P)",
    }
    protel = {".gtl": "F.Cu", ".g1": "In1.Cu", ".g2": "In2.Cu", ".gbl": "B.Cu", ".gm1": "Edge.Cuts"}
    if front_paste:
        expected["F.Paste"] = r"Paste,Top"
        protel[".gtp"] = "F.Paste"
    if back_paste:
        expected["B.Paste"] = r"Paste,Bot"
        protel[".gbp"] = "B.Paste"
    if solder_mask:
        expected.update({"F.Mask": r"Soldermask,Top", "B.Mask": r"Soldermask,Bot"})
        protel.update({".gts": "F.Mask", ".gbs": "B.Mask"})
    if silkscreen:
        expected.update({"F.SilkS": r"Legend,Top", "B.SilkS": r"Legend,Bot"})
        protel.update({".gto": "F.SilkS", ".gbo": "B.SilkS"})
    return _audit_plot_functions(paths, expected, protel, "Incomplete four-layer review Gerber set")


def _audit_plot_functions(paths, expected, protel, incomplete_message):
    found = {}
    for p in paths:
        suffix = p.suffix.lower()
        if suffix in (".drl", ".gbrjob"):
            continue
        if suffix != ".gbr" and suffix not in protel:
            raise ValueError("Unexpected review plot output: " + p.name)
        data = p.read_text(encoding="ascii")
        tags = re.findall(r"TF\.FileFunction,([^*]+)\*", data)
        if len(tags) != 1 or not data.rstrip().endswith("M02*"):
            raise ValueError("Missing Gerber function or terminator: " + p.name)
        keys = [k for k, v in expected.items() if re.fullmatch(v, tags[0])]
        if len(keys) != 1 or keys[0] in found:
            raise ValueError("Unexpected or duplicate review Gerber: " + p.name)
        if suffix in protel and protel[suffix] != keys[0]:
            raise ValueError("Gerber suffix/function mismatch: " + p.name)
        found[keys[0]] = {"file": p.name, "sha256": sha(p)}
    if set(found) != set(expected):
        raise ValueError(incomplete_message)
    return found


def validate_vias(parity):
    vias = parity["expectedViaDrills"]
    count = parity["vias"]
    if (type(count) is not int or count < 0 or
            not isinstance(vias, list) or len(vias) != count):
        raise ValueError("Missing model via expectations")
    for v in vias:
        if (not isinstance(v, dict) or set(v) != {"x", "y", "drill"} or
                any(type(n) not in (int, float) or not math.isfinite(n) for n in v.values()) or
                v["drill"] <= 0):
            raise ValueError("Invalid model via expectation")
    return vias


def audit_probe_drills(paths, vias):
    """Allow via-free SMD probes without weakening the positive drill audit.

    Called only after successful independent KiCad drill export and the
    serialized SMD/route parity gate. No drill output is explicit evidence,
    not a claim about arbitrary PCB holes. Any emitted drill file must still
    pass the strict combined Excellon parser, including zero expected hits.
    """
    files = [p for p in paths if p.suffix.lower() == ".drl"]
    if not vias and not files:
        return {"file": None, "platedViaHoles": 0, "resolutionMm": None,
                "coordinateSystem": None, "noDrillFileEmitted": True}
    return audit_manual_via_drills(paths, vias)


def plot_review(root, layouts, *, mask_paste=False):
    """Run only after all independent DRC reports have passed the existing gate."""
    dest = root / ("MASK-PASTE-REVIEW-NOT-FOR-ORDER" if mask_paste else "COPPER-REVIEW-NOT-FOR-ORDER")
    plot_layers = "F.Cu,B.Cu,Edge.Cuts" + (",F.Mask,B.Mask,F.Paste" if mask_paste else "")
    if dest.exists():
        raise ValueError("Refusing existing review plots")
    if not layouts or any(x["blockingFindings"] for x in layouts):
        raise ValueError("Blocking DRC findings; no review plots")
    with TemporaryDirectory(prefix=".probe-plot-", dir=root) as temp:
        stage = Path(temp) / "review"
        stage.mkdir()
        reports = []
        for result in layouts:
            name = "-".join(map(str, result["rotations"]))
            source = root / name
            board = source / "board.kicad_pcb"
            parity = json.loads((source / "parity.json").read_text(encoding="utf-8"))
            vias = validate_vias(parity)
            before = sha(board)
            out = stage / name
            out.mkdir()
            for args in (["gerbers", "--layers", plot_layers],
                         ["drill", "--format", "excellon"]):
                subprocess.run(["kicad-cli", "pcb", "export", *args,
                                "-o", str(out) + "/", str(board)], check=True, timeout=120)
            paths = sorted(out.iterdir())
            if any(not p.is_file() or not p.stat().st_size for p in paths):
                raise ValueError("Empty or unexpected plot output")
            layers = audit_plot_files(paths, mask_paste=mask_paste)
            drills = audit_probe_drills(paths, vias)
            if sha(board) != before:
                raise ValueError("Source board changed during plotting")
            reports.append({"rotations": result["rotations"], "boardSha256": before,
                            "drcSha256": sha(source / "drc.json"), "layers": layers,
                            "drillParity": drills,
                            "files": {p.name: sha(p) for p in paths},
                            "orderReady": False})
        manifest = {"scope": ("PCB copper, outline, solder mask and top paste plotting review only"
                              if mask_paste else "PCB copper and outline plotting review only"),
                    "layouts": reports, "assemblyVerified": False, "orderReady": False}
        (stage / "DO_NOT_ORDER.txt").write_text(
            ("REVIEW ONLY. Mask/paste layer identity only; no aperture geometry, stencil, "
             "assembly BOM/CPL or ERC approval.\n" if mask_paste else
             "REVIEW ONLY. No solder mask, paste, assembly BOM/CPL or ERC approval.\n"),
            encoding="utf-8")
        (stage / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        stage.rename(dest)
    return manifest
