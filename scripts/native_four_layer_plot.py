"""Plot a native four-layer reference export with fresh independent KiCad DRC.
Review only: no schematic, stackup, mask, stencil/process, assembly or release approval.
"""
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from .drill_audit import audit_manual_via_drills
from .inner_copper_audit import audit_inner_copper, audit_bottom_copper
from .outline_audit import audit_rectangular_outline
from .top_copper_audit import audit_top_copper
from .front_paste_audit import audit_front_paste
from .solder_mask_audit import audit_mask
from .silkscreen_audit import audit_silkscreen
from .probe_copper_plot import audit_four_layer_review_plots, sha

LAYERS = ["F.Cu", "In1.Cu", "In2.Cu", "B.Cu"]
PLOT_LAYERS = LAYERS + ["Edge.Cuts", "F.Paste", "F.Mask", "B.Mask", "F.SilkS", "B.SilkS"]
PHYSICAL = {"shorting_items", "clearance", "copper_edge_clearance",
            "track_width", "tracks_crossing", "hole_clearance"}


def validate_manifest(manifest):
    if (manifest.get("format") != "pcbwb-native-four-layer-review-export"
            or manifest.get("version") != 1 or manifest.get("scope") != "review-only"
            or manifest.get("copperLayers") != LAYERS
            or manifest.get("orderReady") is not False):
        raise ValueError("Native four-layer reference manifest required")
    if manifest.get("maskViaPolicy") != "tented":
        raise ValueError("Explicit tented via review profile required; regenerate reference export")
    vias = manifest.get("expectedViaDrills")
    if (not isinstance(vias, list) or type(manifest.get("vias")) is not int
            or len(vias) != manifest["vias"]):
        raise ValueError("Missing model via expectations")
    for via in vias:
        if (not isinstance(via, dict) or set(via) != {"x", "y", "drill"}
                or any(type(n) not in (int, float) or not math.isfinite(n)
                       for n in via.values()) or via["drill"] <= 0):
            raise ValueError("Invalid model via expectation")
    return vias


def check_drc(report):
    if (not isinstance(report, dict) or not isinstance(report.get("violations"), list)
            or not isinstance(report.get("unconnected_items"), list)):
        raise ValueError("Incomplete independent DRC report")
    if report["unconnected_items"] or report.get("schematic_parity"):
        raise ValueError("Unconnected items or parity findings")
    for finding in report["violations"]:
        if (not isinstance(finding, dict) or finding.get("severity") != "warning"
                or finding.get("type") in PHYSICAL):
            raise ValueError("Blocking independent DRC finding")


def plot_reference(source, output, *, zones=False):
    source, output = Path(source), Path(output)
    if output.exists() or output.is_symlink():
        raise ValueError("Refusing existing review output")
    manifest_path = source / "review-manifest.json"
    board = source / "reference-4layer.kicad_pcb"
    rules = source / "reference-4layer.kicad_dru"
    inputs = (manifest_path, board, rules)
    if any(not p.is_file() or p.is_symlink() or not 0 < p.stat().st_size <= 4*1024*1024
           for p in inputs):
        raise ValueError("Invalid reference input file")
    before = {p.name: sha(p) for p in inputs}
    manifest = json.loads(manifest_path.read_text(encoding="utf8"))
    if zones:
        if manifest.get("format") != "pcbwb-native-four-layer-zone-fill-input":
            raise ValueError("Explicit zone-fill input required")
        vias = validate_manifest(dict(manifest, format="pcbwb-native-four-layer-review-export"))
    else:
        vias = validate_manifest(manifest)
    if before[board.name] != manifest.get("boardSha256") or before[rules.name] != manifest.get("rulesSha256"):
        raise ValueError("Reference input hash mismatch")
    with TemporaryDirectory(prefix=".four-layer-plot-", dir=output.parent) as tmp:
        tmp = Path(tmp)
        work, stage = tmp / "work", tmp / "review"
        work.mkdir()
        stage.mkdir()
        copied = work / board.name
        shutil.copyfile(board, copied)
        shutil.copyfile(rules, work / rules.name)
        if sha(copied) != before[board.name] or sha(work / rules.name) != before[rules.name]:
            raise ValueError("Reference inputs changed during copy")
        plot_board_hash = before[board.name]
        if zones:
            # Local import: fill_reference also uses this module's DRC gate.
            from .native_zone_fill import fill_reference
            filled = tmp / "filled"
            fill_report = fill_reference(source, filled)
            if (fill_report["inputSha256"] != before or fill_report["orderReady"] is not False
                    or fill_report["filledBoardSha256"] != sha(filled / board.name)
                    or fill_report["drcSha256"] != sha(filled / "drc.json")):
                raise ValueError("Zone-fill result hash mismatch")
            shutil.copyfile(filled / board.name, copied)
            plot_board_hash = fill_report["filledBoardSha256"]
            if sha(copied) != plot_board_hash:
                raise ValueError("Filled board changed during copy")
            shutil.copyfile(copied, stage / "filled-4layer.kicad_pcb")
            shutil.copyfile(filled / "zone-fill-review.json", stage / "zone-fill-review.json")
            shutil.copyfile(filled / "drc.json", stage / "zone-fill-drc.json")
        drc = stage / "drc.json"
        plot = stage / "plots"
        plot.mkdir()
        def run(*args):
            subprocess.run(["kicad-cli", "pcb", *args], check=True, timeout=120, stdout=sys.stderr)
        run("drc", "--severity-all", "--format", "json", "-o", str(drc), str(copied))
        check_drc(json.loads(drc.read_text(encoding="utf8")))
        run("export", "gerbers", "--layers", ",".join(PLOT_LAYERS),
            "--exclude-refdes", "--exclude-value",
            "-o", str(plot) + "/", str(copied))
        run("export", "drill", "--format", "excellon", "-o", str(plot) + "/", str(copied))
        paths = sorted(plot.iterdir())
        if any(not p.is_file() or p.is_symlink() or not 0 < p.stat().st_size <= 32*1024*1024
               for p in paths):
            raise ValueError("Invalid four-layer plot file")
        layers = audit_four_layer_review_plots(paths, front_paste=True, solder_mask=True, silkscreen=True)
        drills = audit_manual_via_drills(paths, vias, copper_layers=4)
        board_text = board.read_text(encoding='utf8') if zones else copied.read_text(encoding='utf8')
        if zones:
            from .zone_gerber_audit import audit_zone_layer
            filled_text = copied.read_text(encoding='utf8')
            zone_copper = {layer: audit_zone_layer(board_text, filled_text,
                (plot / layers[layer]['file']).read_text(encoding='ascii'), layer)
                for layer in LAYERS}
            for layer, parity in zone_copper.items():
                if (parity["regions"] != sum(z["filledPolygons"] for z in fill_report["zoneParity"] if z["layer"] == layer)
                        or parity["viaFlashes"] != drills["platedViaHoles"]):
                    raise ValueError("Zone region or via count mismatch")
            def basic(layer):
                return {k: zone_copper[layer][k] for k in ("tracks", "viaFlashes")}
            inner_copper = {layer: basic(layer) for layer in LAYERS[1:3]}
            bottom_copper = basic("B.Cu")
            top_copper = dict(basic("F.Cu"), padFlashes=zone_copper["F.Cu"]["padFlashes"])
        else:
            inner_copper = audit_inner_copper(board_text, plot, layers)
            bottom_copper = audit_bottom_copper(board_text, plot, layers)
            top_copper = audit_top_copper(board_text, (plot / layers['F.Cu']['file']).read_text(encoding='ascii'))
        paste = audit_front_paste(board_text, (plot / layers['F.Paste']['file']).read_text(encoding='ascii'))
        if paste['padFlashes'] != top_copper['padFlashes']:
            raise ValueError("Front paste and copper pad count mismatch")
        masks = {side: audit_mask(board_text, (plot / layers[layer]["file"]).read_text(encoding="ascii"),
                                  side=side, via_policy=manifest["maskViaPolicy"])
                 for side, layer in (("Top", "F.Mask"), ("Bot", "B.Mask"))}
        if masks["Top"]["padOpenings"] != top_copper["padFlashes"] or masks["Bot"]["padOpenings"] != 0:
            raise ValueError("Mask and copper pad count mismatch")
        silk = {side: audit_silkscreen(board_text, (plot / layers[layer]['file']).read_text(encoding='ascii'), side=side)
                for side, layer in (("Top", "F.SilkS"), ("Bot", "B.SilkS"))}
        outline = audit_rectangular_outline(board_text, (plot / layers['Edge.Cuts']['file']).read_text(encoding='ascii'))
        if (sha(copied) != plot_board_hash or sha(work / rules.name) != before[rules.name]
                or any(sha(p) != before[p.name] for p in inputs)):
            raise ValueError("Reference inputs changed during plotting")
        report = {"scope": "four-layer copper, through-via, zero-margin front paste, tented mask and legend stroke review only",
                  "inputSha256": before, "drcSha256": sha(drc),
                  "layers": layers, "drillParity": drills, "innerCopperParity": inner_copper,
                  "outlineParity": outline, "bottomCopperParity": bottom_copper,
                  "topCopperParity": top_copper, "frontPasteParity": paste, "solderMaskParity": masks, "silkscreenParity": silk,
                  "files": {p.name: sha(p) for p in paths},
                  "assemblyVerified": False, "stackupQualified": False, "orderReady": False}
        if zones:
            zone_files = {name: sha(stage / name) for name in ("filled-4layer.kicad_pcb", "zone-fill-review.json", "zone-fill-drc.json")}
            if (zone_files["filled-4layer.kicad_pcb"] != plot_board_hash
                    or zone_files["zone-fill-drc.json"] != fill_report["drcSha256"]):
                raise ValueError("Zone review artifact hash mismatch")
            report.update({"scope": report["scope"] + "; bounded filled zone contour review",
                           "zoneCopperParity": zone_copper, "zoneFiles": zone_files,
                           "zoneParity": fill_report["zoneParity"]})
        (stage / "manifest.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
        (stage / "DO_NOT_ORDER.txt").write_text("REVIEW ONLY. No stackup, ERC, mask process, stencil/process, silk process or assembly approval.\n", encoding="utf8")
        if output.exists() or output.is_symlink():
            raise ValueError("Refusing existing review output")
        stage.rename(output)
    return report


if __name__ == "__main__":
    args = sys.argv[1:]
    zones = args[:1] == ["--zones"]
    if zones:
        args = args[1:]
    if len(args) != 2:
        sys.exit("Usage: python3 -m scripts.native_four_layer_plot [--zones] REFERENCE_DIR NEW_OUTPUT_DIR")
    print(json.dumps(plot_reference(*args, zones=zones), indent=2))
