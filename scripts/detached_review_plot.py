"""Generate a detached four-layer PCB review package with fresh KiCad DRC.

No workspace admission, schematic parity, assembly or order approval.
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from .detached_full_stack_audit import ALL_LAYERS, audit_full_stack
from .native_four_layer_plot import check_drc
from .outline_audit import audit_rectangular_outline
from .probe_copper_plot import audit_four_layer_review_plots, sha
from .silkscreen_audit import audit_silkscreen

PLOT_LAYERS = (*ALL_LAYERS, "Edge.Cuts", "F.SilkS", "B.SilkS")


def plot_detached(board, rules, output, *, filled_board=None):
    board, rules, output = map(Path, (board, rules, output))
    if output.exists() or output.is_symlink():
        raise ValueError("Refusing existing detached review output")
    if any(not p.is_file() or p.is_symlink() or not 0 < p.stat().st_size <= 4*1024*1024
           for p in (board, rules)):
        raise ValueError("Invalid detached board or rules input")
    before = {"board": sha(board), "rules": sha(rules)}
    if filled_board is not None:
        filled_board = Path(filled_board)
        if (not filled_board.is_file() or filled_board.is_symlink()
                or not 0 < filled_board.stat().st_size <= 4*1024*1024):
            raise ValueError("Invalid detached filled board input")
        before["filledBoard"] = sha(filled_board)
    with TemporaryDirectory(prefix=".detached-review-", dir=output.parent) as temp:
        root = Path(temp)
        work, stage = root / "work", root / "review"
        work.mkdir()
        stage.mkdir()
        copied = work / "reference-4layer.kicad_pcb"
        copied_rules = work / "reference-4layer.kicad_dru"
        shutil.copyfile(board, copied)
        shutil.copyfile(rules, copied_rules)
        if sha(copied) != before["board"] or sha(copied_rules) != before["rules"]:
            raise ValueError("Detached input changed during copy")
        source = copied.read_text(encoding="utf8")
        if not source.startswith("(kicad_pcb (version 20240108) (generator pcbwb_reference_review)"):
            raise ValueError("Native reference board required")
        if any(line.strip().startswith("(zone ") for line in source.splitlines()):
            raise ValueError("Detached zone fill not supported")
        filled = None
        if filled_board is not None:
            shutil.copyfile(filled_board, copied)
            if sha(copied) != before["filledBoard"]:
                raise ValueError("Detached filled input changed during copy")
            filled = copied.read_text(encoding="utf8")
            shutil.copyfile(copied, stage / "filled-4layer.kicad_pcb")
        drc = stage / "drc.json"
        plots = stage / "plots"
        plots.mkdir()

        def run(*args):
            subprocess.run(["kicad-cli", "pcb", *args], check=True, timeout=120, stdout=sys.stderr)

        run("drc", "--severity-all", "--format", "json", "-o", str(drc), str(copied))
        check_drc(json.loads(drc.read_text(encoding="utf8")))
        run("export", "gerbers", "--layers", ",".join(PLOT_LAYERS),
            "--exclude-refdes", "--exclude-value", "-o", str(plots) + "/", str(copied))
        has_vias = any(line.strip().startswith("(via ") for line in source.splitlines())
        if has_vias:
            run("export", "drill", "--format", "excellon", "-o", str(plots) + "/", str(copied))
        paths = sorted(plots.iterdir())
        if any(not p.is_file() or p.is_symlink() or not 0 < p.stat().st_size <= 32*1024*1024
               for p in paths):
            raise ValueError("Invalid detached plot output")
        layers = audit_four_layer_review_plots(paths, front_paste=True, back_paste=True,
                                               solder_mask=True, silkscreen=True)
        drills = [p for p in paths if p.suffix.lower() == ".drl"]
        if len(drills) != int(has_vias):
            raise ValueError("Unexpected detached drill file count")
        def read(layer):
            return (plots / layers[layer]["file"]).read_text(encoding="ascii")
        stack = audit_full_stack(source, {layer: read(layer) for layer in ALL_LAYERS},
                                 drills[0].read_text(encoding="ascii") if drills else None,
                                 via_policy="tented", filled_board=filled)
        outline = audit_rectangular_outline(source, read("Edge.Cuts"))
        silk = {side: audit_silkscreen(source, read(layer), side=side, detached_outer=True)
                for side, layer in (("Top", "F.SilkS"), ("Bot", "B.SilkS"))}
        if (sha(copied) != before.get("filledBoard", before["board"]) or sha(copied_rules) != before["rules"]
                or sha(board) != before["board"] or sha(rules) != before["rules"]
                or (filled_board is not None and (sha(filled_board) != before["filledBoard"]
                    or sha(stage / "filled-4layer.kicad_pcb") != before["filledBoard"]))):
            raise ValueError("Detached inputs changed during plotting")
        files = {p.name: sha(p) for p in paths}
        if any(files[value["file"]] != value["sha256"] for value in layers.values()):
            raise ValueError("Detached plot changed during audit")
        report = {"format": "pcbwb-detached-four-layer-review", "version": 1,
                  "scope": "serialized PCB geometry and independent PCB DRC review only",
                  "inputSha256": before, "drcSha256": sha(drc), "layers": layers,
                  "files": files, "stackParity": stack, "outlineParity": outline,
                  "silkscreenParity": silk, "independentDrcExecuted": True,
                  "sourceModelParityVerified": False, "assemblyVerified": False,
                  "stackupQualified": False, "orderReady": False}
        if filled_board is not None:
            report.update({"format": "pcbwb-detached-filled-four-layer-review",
                           "scope": "serialized PCB geometry, filled copper contour and independent PCB DRC review only",
                           "filledBoardSha256": before["filledBoard"]})
        (stage / "manifest.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
        (stage / "DO_NOT_ORDER.txt").write_text(
            "REVIEW ONLY. No schematic parity, stackup, process, assembly or order approval.\n",
            encoding="utf8")
        if output.exists() or output.is_symlink():
            raise ValueError("Refusing existing detached review output")
        stage.rename(output)
    return report


if __name__ == "__main__":
    args = sys.argv[1:]
    if len(args) == 5 and args[0] == "--filled":
        print(json.dumps(plot_detached(*args[2:], filled_board=args[1]), indent=2))
    elif len(args) == 3:
        print(json.dumps(plot_detached(*args), indent=2))
    else:
        sys.exit("Usage: python3 -m scripts.detached_review_plot [--filled FILLED_BOARD] BOARD RULES NEW_DIRECTORY")
