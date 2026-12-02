"""Internal re-audit of a saved workspace review's drill file, no release gate."""
import json
import sys
from pathlib import Path
from drill_audit import audit_manual_via_drills

if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Internal usage: verify_workspace_drills.py DIRECTORY DRILL_FILE")
    root, name = Path(sys.argv[1]), sys.argv[2]
    if Path(name).name != name or not name.lower().endswith(".drl"):
        raise ValueError("Invalid drill file name")
    path = root / name
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= 32 * 1024 * 1024:
        raise ValueError("Invalid drill file")
    data = sys.stdin.read(4 * 1024 * 1024 + 1)
    if len(data) > 4 * 1024 * 1024:
        raise ValueError("Too many drill expectations")
    print(json.dumps(audit_manual_via_drills([path], json.loads(data))))
