"""Explicit detached shaped plated Gerber geometry review; never fabrication approval."""
import json
from pathlib import Path
import sys
from .mixed_copper_audit import audit_mixed_copper


def audit_shaped_plated(preview, paths, board, *, four_layer=False):
    return audit_mixed_copper(preview, paths, board=board, four_layer=four_layer,
                             verify_paste=True, verify_mask=True,
                             common_mount_review=True, allow_shaped_plated=True)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 -m scripts.shaped_plated_gerber_audit PLOT_DIRECTORY < request.json")
    data = sys.stdin.read(8*1024*1024 + 1)
    if len(data) > 8*1024*1024:
        raise ValueError("Shaped review request exceeds size limit")
    request = json.loads(data)
    if (not isinstance(request, dict) or set(request) != {"board", "preview", "fourLayer"}
            or type(request["fourLayer"]) is not bool):
        raise ValueError("Explicit shaped plated request required")
    print(json.dumps(audit_shaped_plated(request["preview"], list(Path(sys.argv[1]).iterdir()),
                                         request["board"], four_layer=request["fourLayer"])))
