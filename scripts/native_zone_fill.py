"""Isolated native four-layer KiCad zone fill. No Gerber or release output."""
import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from .native_four_layer_plot import check_drc, validate_manifest
from .probe_copper_plot import sha
from .zone_fill import inject_zones, audit_filled_zones, zone_specs

LIMIT = 4 * 1024 * 1024

def fill_reference(source, output):
    source, output = Path(source), Path(output)
    if output.exists() or output.is_symlink():
        raise ValueError("Refusing existing zone-fill output")
    board = source / "reference-4layer.kicad_pcb"
    rules = source / "reference-4layer.kicad_dru"
    manifest_path = source / "review-manifest.json"
    inputs = (board, rules, manifest_path)
    if any(not p.is_file() or p.is_symlink() or not 0 < p.stat().st_size <= LIMIT for p in inputs):
        raise ValueError("Invalid zone-fill input file")
    before = {p.name: sha(p) for p in inputs}
    manifest = json.loads(manifest_path.read_text(encoding="utf8"))
    if manifest.get("format") != "pcbwb-native-four-layer-zone-fill-input":
        raise ValueError("Explicit zone-fill input required")
    validate_manifest(dict(manifest, format="pcbwb-native-four-layer-review-export"))
    if manifest.get("boardSha256") != before[board.name] or manifest.get("rulesSha256") != before[rules.name]:
        raise ValueError("Zone-fill input hash mismatch")
    zones = manifest.get("expectedZones")
    zone_specs(zones, native_four_layer=True)
    text = board.read_text(encoding="utf8")
    if any(sha(p) != before[p.name] for p in inputs):
        raise ValueError("Zone-fill input changed")
    injected = inject_zones(text, zones, native_four_layer=True)
    if len(injected.encode("utf8")) > LIMIT:
        raise ValueError("Zone-fill board too large")
    with TemporaryDirectory(prefix=".native-zone-fill-", dir=output.parent) as tmp:
        # KiCad may create auxiliary project/settings files beside the board.
        # Keep its working directory separate from the strict delivery inventory.
        work, stage = Path(tmp) / "work", Path(tmp) / "review"
        work.mkdir()
        stage.mkdir()
        target = work / board.name
        target.write_text(injected, encoding="utf8")
        shutil.copyfile(rules, work / rules.name)
        if sha(work / rules.name) != before[rules.name]:
            raise ValueError("Zone-fill rules changed")
        drc = work / "drc.json"
        subprocess.run(["kicad-cli", "pcb", "drc", "--severity-all", "--format", "json",
                        "--refill-zones", "--save-board", "-o", str(drc), str(target)],
                       check=True, timeout=120, stdout=sys.stderr)
        if any(not p.is_file() or p.is_symlink() or not 0 < p.stat().st_size <= 32*1024*1024
               for p in (target, drc)):
            raise ValueError("Invalid zone-fill result file")
        check_drc(json.loads(drc.read_text(encoding="utf8")))
        parity = audit_filled_zones(target.read_text(encoding="utf8"), zones, native_four_layer=True)
        if any(sha(p) != before[p.name] for p in inputs) or sha(work / rules.name) != before[rules.name]:
            raise ValueError("Zone-fill input changed")
        # Copy only the audited result files; never publish incidental KiCad files.
        for path in (target, drc, work / rules.name):
            if not path.is_file() or path.is_symlink():
                raise ValueError("Invalid zone-fill delivery file")
            expected = sha(path)
            shutil.copyfile(path, stage / path.name)
            if sha(stage / path.name) != expected or sha(path) != expected:
                raise ValueError("Zone-fill result changed during copy")
        report = {"format": "pcbwb-native-four-layer-zone-fill-review", "version": 1,
                  "scope": "KiCad filled board and bounded polygon audit only",
                  "inputSha256": before, "filledBoardSha256": sha(target), "drcSha256": sha(drc),
                  "zoneParity": parity, "gerberVerified": False,
                  "stackupQualified": False, "orderReady": False}
        (stage / "zone-fill-review.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
        (stage / "DO_NOT_ORDER.txt").write_text("REVIEW ONLY. No Gerber polygon or assembly verification.\n", encoding="utf8")
        if output.exists() or output.is_symlink():
            raise ValueError("Refusing existing zone-fill output")
        stage.rename(output)
    return report

if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: python3 -m scripts.native_zone_fill INPUT_DIR NEW_OUTPUT_DIR")
    print(json.dumps(fill_reference(sys.argv[1], sys.argv[2]), indent=2))
