"""Review-only re-audit of actual KiCad component drills against detached model."""
import json
import sys
from pathlib import Path
from drill_audit import audit_component_drills

if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: verify_round_tht_drills.py PLOT_DIR < expected-drills.json")
    root = Path(sys.argv[1])
    if not root.is_dir():
        raise ValueError("Invalid plot directory")
    data = sys.stdin.read(4 * 1024 * 1024 + 1)
    if len(data) > 4 * 1024 * 1024:
        raise ValueError("Too many drill expectations")
    print(json.dumps(audit_component_drills(list(root.iterdir()), json.loads(data))))
