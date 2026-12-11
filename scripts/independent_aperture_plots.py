"""Plot and audit zero-margin apertures of a complete independent review project.

Geometry parity only; no fabrication or stencil qualification.
"""
import hashlib
import json
import os
import re
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from .front_paste_audit import audit_front_paste
from .solder_mask_audit import audit_mask
from .top_copper_audit import expected_top, audit_top_copper
from .inner_copper_audit import VIA, expected_copper, parse_inner
from .outline_audit import audit_rectangular_outline
from .silkscreen_audit import audit_silkscreen
from .drill_audit import parse_via_drills, micron
from collections import Counter
from decimal import Decimal

LAYERS = {"F.Mask": ("Soldermask,Top", ".gts"),
          "B.Mask": ("Soldermask,Bot", ".gbs"),
          "F.Paste": ("Paste,Top", ".gtp")}


COPPER_OUTLINE = {"F.Cu": (r"Copper,L1,Top(?:,[^*]*)?", ".gtl"),
                  "B.Cu": (r"Copper,L2,Bot(?:,[^*]*)?", ".gbl"),
                  "Edge.Cuts": (r"Profile,(?:NP|P)", ".gm1")}


SILKSCREEN = {"F.SilkS": ("Top", ".gto"), "B.SilkS": ("Bot", ".gbo")}


def audit_review_silkscreen(board, found):
    """Compare exact native stroke geometry on each side, not print qualification."""
    if set(found) != set(SILKSCREEN):
        raise ValueError("Incomplete silkscreen plots")
    return {key: audit_silkscreen(board, found[key].decode("ascii"), side=side)
            for key, (side, _) in SILKSCREEN.items()}


def audit_copper_outline(board, found):
    """Exact outer strokes, flashes and rectangular outline, not fabrication approval."""
    headers = [line.strip() for line in board.splitlines() if line.strip().startswith("(layers ")]
    if len(headers) != 1 or not headers[0].startswith(
            '(layers (0 "F.Cu" signal) (31 "B.Cu" signal) '):
        raise ValueError("Copper/outline mode requires native two-layer stack")
    if set(found) != set(COPPER_OUTLINE):
        raise ValueError("Incomplete copper/outline plots")
    texts = {key: data.decode("ascii") for key, data in found.items()}
    for key, (function, _) in COPPER_OUTLINE.items():
        tags = re.findall(r"TF[.]FileFunction,([^*]+)[*]", texts[key])
        if len(tags) != 1 or not re.fullmatch(function, tags[0]):
            raise ValueError("Unexpected copper/outline layer function: " + key)
    top = audit_top_copper(board, texts["F.Cu"])
    expected, vias = expected_copper(board, ("B.Cu",))
    tracks, flashes = parse_inner(texts["B.Cu"])
    if tracks != expected["B.Cu"] or flashes != vias:
        raise ValueError("Bottom copper geometry mismatch")
    return {"F.Cu": top,
            "B.Cu": {"tracks": sum(tracks.values()), "viaFlashes": sum(flashes.values()), "padFlashes": 0},
            "Edge.Cuts": audit_rectangular_outline(board, texts["Edge.Cuts"])}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_bounded(path, limit=8*1024*1024):
    with path.open("rb") as f:
        data = f.read(limit+1)
    if not data or len(data) > limit:
        raise ValueError("Empty or oversized review input: " + path.name)
    return data


def audit_apertures(board, found):
    if set(found) != set(LAYERS):
        raise ValueError("Incomplete aperture plots")
    texts = {key: data.decode("ascii") for key, data in found.items()}
    for key, (function, _) in LAYERS.items():
        if re.findall(r"TF[.]FileFunction,([^*]+)[*]", texts[key]) != [function]:
            raise ValueError("Unexpected aperture layer function: " + key)
    if re.findall(r"TF[.]FilePolarity,([^*]+)[*]", texts["F.Paste"]) != ["Positive"]:
        raise ValueError("Expected positive top paste")
    # Reuse the exact Gerber flash comparison, including rounded rectangles.
    return {
        "F.Mask": audit_mask(board, texts["F.Mask"], side="Top", via_policy="tented"),
        "B.Mask": audit_mask(board, texts["B.Mask"], side="Bot", via_policy="tented"),
        "F.Paste": audit_front_paste(board, texts["F.Paste"]),
    }


def expected_review_drills(board):
    """Board-to-Excellon parity, not plating or original model qualification."""
    hits = Counter()
    for line in map(str.strip, board.splitlines()):
        if line.startswith("(via "):
            m = VIA.fullmatch(line)
            if not m:
                raise ValueError("Unsupported review via")
            x, y, diameter, drill = map(Decimal, m.groups())
            if not diameter > drill > 0:
                raise ValueError("Invalid review via")
            hits[(micron(x), micron(-y), micron(drill))] += 1
    if not hits:
        raise ValueError("Via-drill mode requires through-vias")
    return hits


def audit_review_drills(board, data):
    expected = expected_review_drills(board)
    actual = parse_via_drills(data.decode("ascii"), copper_layers=2)
    if actual != expected:
        raise ValueError("Independent review drill geometry mismatch")
    return {"platedViaHoles": sum(actual.values()), "resolutionMm": 0.001,
            "coordinateSystem": "absolute metric; serialized board X, inverted Y",
            "platingQualified": False, "orderReady": False}


def plot_independent_apertures(project, output, *, via_drills=False, copper_outline=False, silkscreen=False):
    if silkscreen and not copper_outline:
        raise ValueError("Silkscreen mode requires copper/outline parity")
    project, output = Path(project).resolve(), Path(output).absolute()
    if output.exists() or output.is_symlink():
        raise ValueError("Refusing existing aperture output")
    raw_manifest = read_bounded(project / "manifest.json")
    manifest = json.loads(raw_manifest)
    declarations = manifest.get("processDeclarations", {})
    if (manifest.get("format") != "pcbwb-independent-review-project" or
            manifest.get("version") != 1 or manifest.get("orderReady") is not False or
            manifest.get("independentDrcExecuted") is not True or
            manifest.get("findings") != 0 or manifest.get("uncovered") != [] or
            declarations.get("allComponentsCovered") is not True or
            declarations.get("scope") != "covered-top-smd-layer-and-zero-explicit-margin-declarations-only"):
        raise ValueError("Complete zero-finding independent review required")
    names = {"reference.kicad_pcb", "reference.kicad_pro", "reference.kicad_dru",
             "fp-lib-table", "references.json", "DO_NOT_ORDER.txt", "drc.json"}
    if set(manifest["files"]) != names:
        raise ValueError("Unexpected review file inventory")
    files = {name: read_bounded(project / name) for name in names}
    if any(digest(data) != manifest["files"][name] for name, data in files.items()):
        raise ValueError("Review file hash mismatch")
    drc = json.loads(files["drc.json"])
    if drc.get("violations") != [] or drc.get("unconnected_items") != []:
        raise ValueError("Review DRC findings")
    if json.loads(files["reference.kicad_pro"]) != {}:
        raise ValueError("Unsupported project settings")
    board = files["reference.kicad_pcb"].decode("utf8")
    _, vias, pads = expected_top(board)
    if not pads or sum(pads.values()) != declarations.get("coveredPads"):
        raise ValueError("Only complete top SMD review boards supported")
    if vias and not via_drills:
        raise ValueError("Only complete via-free top SMD review boards supported")
    if via_drills:
        layer_lines = [line for line in board.splitlines() if line.startswith("(layers ")]
        if len(layer_lines) != 1 or not layer_lines[0].startswith(
                '(layers (0 "F.Cu" signal) (31 "B.Cu" signal) '):
            raise ValueError("Via-drill mode requires native two-layer stack")
        expected_review_drills(board)
    plot_layers = {**LAYERS, **COPPER_OUTLINE} if copper_outline else LAYERS
    if silkscreen:
        plot_layers = {**plot_layers, **SILKSCREEN}
    # Copy the exact audited board and project defaults into isolated staging.
    # No caller-controlled filenames or output arguments reach KiCad.
    with TemporaryDirectory(prefix=".pcbwb-apertures-", dir=output.parent) as temp:
        stage = Path(temp)
        for name in ("reference.kicad_pcb", "reference.kicad_pro"):
            (stage / name).write_bytes(files[name])
        plots = stage / "plots"
        plots.mkdir()
        subprocess.run(["kicad-cli", "pcb", "export", "gerbers", "--layers",
                        ",".join(plot_layers), "-o", str(plots)+"/", "reference.kicad_pcb"],
                       cwd=stage, env={**os.environ, "QT_QPA_PLATFORM": "offscreen"},
                       check=True, timeout=120, stdout=subprocess.DEVNULL)
        found = {}
        for path in plots.iterdir():
            if not path.is_file() or path.is_symlink():
                raise ValueError("Unexpected plot entry")
            data = read_bounded(path)
            if path.suffix == ".gbrjob":
                continue
            matches = [key for key, (_, suffix) in plot_layers.items()
                       if path.suffix == suffix]
            if len(matches) != 1 or matches[0] in found:
                raise ValueError("Unexpected or duplicate aperture plot")
            found[matches[0]] = data
        if set(found) != set(plot_layers):
            raise ValueError("Incomplete review plots")
        results = audit_apertures(board, {key: found[key] for key in LAYERS})
        if copper_outline:
            results.update(audit_copper_outline(board, {key: found[key] for key in COPPER_OUTLINE}))
            if (results["F.Cu"]["padFlashes"] != results["F.Paste"]["padFlashes"]
                    or results["F.Cu"]["padFlashes"] != results["F.Mask"]["padOpenings"]):
                raise ValueError("Copper and aperture pad count mismatch")
        if silkscreen:
            results.update(audit_review_silkscreen(board, {key: found[key] for key in SILKSCREEN}))
        drill_data = drill_report = None
        if via_drills:
            drill_dir = stage / "drills"
            drill_dir.mkdir()
            subprocess.run(["kicad-cli", "pcb", "export", "drill", "--format",
                            "excellon", "-o", str(drill_dir)+"/", "reference.kicad_pcb"],
                           cwd=stage, env={**os.environ, "QT_QPA_PLATFORM": "offscreen"},
                           check=True, timeout=120, stdout=subprocess.DEVNULL)
            entries = list(drill_dir.iterdir())
            if len(entries) != 1 or not entries[0].is_file() or entries[0].is_symlink() or entries[0].suffix.lower() != ".drl":
                raise ValueError("Expected exactly one combined KiCad drill file")
            drill_data = read_bounded(entries[0])
            drill_report = {"file": "review.drl", "sha256": digest(drill_data),
                            **audit_review_drills(board, drill_data)}
        if copper_outline:
            holes = drill_report["platedViaHoles"] if via_drills else 0
            if any(results[key]["viaFlashes"] != holes for key in ("F.Cu", "B.Cu")):
                raise ValueError("Copper and drill via count mismatch")
        if any((stage / name).read_bytes() != files[name]
               for name in ("reference.kicad_pcb", "reference.kicad_pro")):
            raise ValueError("Staged review input changed during plotting")
        if read_bounded(project / "manifest.json") != raw_manifest or any(
                read_bounded(project / name) != data for name, data in files.items()):
            raise ValueError("Source review changed during plotting")
        report = {"scope": ("through-via-top-smd-zero-margin-plot-and-drill-parity-only"
                            if via_drills else "via-free-top-smd-zero-margin-plot-parity-only"),
                  "boardSha256": digest(files["reference.kicad_pcb"]),
                  "reviewManifestSha256": digest(raw_manifest),
                  "layers": {key: {"file": "review"+plot_layers[key][1],
                                  "sha256": digest(data), **results[key]}
                             for key, data in found.items()},
                  "maskPasteReviewed": False, "stencilQualified": False, "orderReady": False}
        if via_drills:
            report["drill"] = drill_report
        if copper_outline:
            report["scope"] = "two-layer-copper-outline-aperture-conditional-drill-parity-only"
            report["copperOutlineParity"] = True
        if silkscreen:
            report["scope"] = "two-layer-copper-outline-aperture-silkscreen-conditional-drill-parity-only"
            report["silkscreenParity"] = True
            report["silkQualified"] = False
        # Exclusive publication; never remove or overwrite preexisting data.
        output.mkdir()
        for key, data in found.items():
            with (output / report["layers"][key]["file"]).open("xb") as f:
                f.write(data)
        if via_drills:
            with (output / "review.drl").open("xb") as f:
                f.write(drill_data)
        with (output / "DO_NOT_ORDER.txt").open("x", encoding="utf8") as f:
            f.write("REVIEW ONLY. Gerber geometry parity is not process qualification. Do not order.\n" if silkscreen else
                        "REVIEW ONLY. Aperture parity is not process qualification. Do not order.\n")
        # Publish the manifest last; an interrupted output is incomplete.
        with (output / "manifest.json").open("x", encoding="utf8") as f:
            f.write(json.dumps(report, indent=2)+"\n")
    return report


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--via-drills", action="store_true",
                        help="Explicit two-layer through-via review; tented mask parity and Excellon")
    parser.add_argument("--copper-outline", action="store_true",
                        help="Also verify both copper layers and rectangular board outline")
    parser.add_argument("--silkscreen", action="store_true",
                        help="With --copper-outline, verify exact front/back legend strokes")
    args = parser.parse_args()
    print(json.dumps(plot_independent_apertures(args.project, args.output, via_drills=args.via_drills,
                                                copper_outline=args.copper_outline, silkscreen=args.silkscreen)))
