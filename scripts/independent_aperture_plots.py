"""Plot and audit zero-margin apertures of a complete independent review project.

Geometry parity only; no fabrication or stencil qualification.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from .front_paste_audit import audit_front_paste
from .solder_mask_audit import audit_mask
from .top_copper_audit import expected_top

LAYERS = {"F.Mask": ("Soldermask,Top", ".gts"),
          "B.Mask": ("Soldermask,Bot", ".gbs"),
          "F.Paste": ("Paste,Top", ".gtp")}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_bounded(path, limit=8*1024*1024):
    with path.open("rb") as f:
        data = f.read(limit+1)
    if not data or len(data) > limit:
        raise ValueError("Empty or oversized review input: " + path.name)
    return data


def plot_independent_apertures(project, output):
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
    if vias or not pads or sum(pads.values()) != declarations.get("coveredPads"):
        raise ValueError("Only complete via-free top SMD review boards supported")
    # Copy the exact audited board and project defaults into isolated staging.
    # No caller-controlled filenames or output arguments reach KiCad.
    with TemporaryDirectory(prefix=".pcbwb-apertures-", dir=output.parent) as temp:
        stage = Path(temp)
        for name in ("reference.kicad_pcb", "reference.kicad_pro"):
            (stage / name).write_bytes(files[name])
        plots = stage / "plots"
        plots.mkdir()
        subprocess.run(["kicad-cli", "pcb", "export", "gerbers", "--layers",
                        ",".join(LAYERS), "-o", str(plots)+"/", "reference.kicad_pcb"],
                       cwd=stage, env={**os.environ, "QT_QPA_PLATFORM": "offscreen"},
                       check=True, timeout=120, stdout=subprocess.DEVNULL)
        found = {}
        for path in plots.iterdir():
            if not path.is_file() or path.is_symlink():
                raise ValueError("Unexpected plot entry")
            data = read_bounded(path)
            if path.suffix == ".gbrjob":
                continue
            matches = [key for key, (_, suffix) in LAYERS.items()
                       if path.suffix == suffix]
            if len(matches) != 1 or matches[0] in found:
                raise ValueError("Unexpected or duplicate aperture plot")
            found[matches[0]] = data
        if set(found) != set(LAYERS):
            raise ValueError("Incomplete aperture plots")
        # Existing strict X2 function/polarity and exact flash parsers.
        results = {
            "F.Mask": audit_mask(board, found["F.Mask"].decode("ascii"), side="Top", via_policy="tented"),
            "B.Mask": audit_mask(board, found["B.Mask"].decode("ascii"), side="Bot", via_policy="tented"),
            "F.Paste": audit_front_paste(board, found["F.Paste"].decode("ascii")),
        }
        if any((stage / name).read_bytes() != files[name]
               for name in ("reference.kicad_pcb", "reference.kicad_pro")):
            raise ValueError("Staged review input changed during plotting")
        if read_bounded(project / "manifest.json") != raw_manifest or any(
                read_bounded(project / name) != data for name, data in files.items()):
            raise ValueError("Source review changed during plotting")
        report = {"scope": "via-free-top-smd-zero-margin-plot-parity-only",
                  "boardSha256": digest(files["reference.kicad_pcb"]),
                  "reviewManifestSha256": digest(raw_manifest),
                  "layers": {key: {"file": "review"+LAYERS[key][1],
                                  "sha256": digest(data), **results[key]}
                             for key, data in found.items()},
                  "maskPasteReviewed": False, "stencilQualified": False, "orderReady": False}
        # Exclusive publication; never remove or overwrite preexisting data.
        output.mkdir()
        try:
            for key, data in found.items():
                (output / report["layers"][key]["file"]).write_bytes(data)
            (output / "DO_NOT_ORDER.txt").write_text("REVIEW ONLY. Aperture parity is not process qualification. Do not order.\n", encoding="utf8")
            (output / "manifest.json").write_text(json.dumps(report, indent=2)+"\n", encoding="utf8")
        except BaseException:
            # Leave an incomplete directory rather than deleting another user's files.
            raise
    return report


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    print(json.dumps(plot_independent_apertures(args.project, args.output)))
