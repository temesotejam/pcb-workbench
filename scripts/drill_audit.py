"""Fail-closed audit of KiCad's metric decimal via-only Excellon output.
Not a general Excellon reader: slots, other tools and alternate modes are rejected.
"""
from collections import Counter
from decimal import Decimal, ROUND_HALF_UP, ROUND_FLOOR, ROUND_CEILING
import re

NUM = r"[+-]?\d+(?:\.\d+)?"
MICRON = Decimal("0.001")


def micron(value):
    return Decimal(str(value)).quantize(MICRON, rounding=ROUND_HALF_UP)


def drill_coordinate_candidates(value):
    """At an exact half-micron both adjacent plot coordinates are equally near."""
    nearest = micron(value)
    if abs(value - nearest) != MICRON / 2:
        return (nearest,)
    return (value.quantize(MICRON, rounding=ROUND_FLOOR),
            value.quantize(MICRON, rounding=ROUND_CEILING))


def index_hole(centers, expected, x, y, drill, kind):
    canonical = (micron(x), micron(y), micron(drill), kind)
    for cx in drill_coordinate_candidates(x):
        for cy in drill_coordinate_candidates(y):
            if (cx, cy) in centers:
                raise ValueError("Duplicate nominal mixed drill center or ambiguous quantization")
            centers[cx, cy] = canonical[:2]
    expected[canonical] += 1


def normalize_hole_hits(actual, centers):
    normalized = Counter()
    for (x, y, diameter, kind), count in actual.items():
        cx, cy = centers.get((x, y), (x, y))
        normalized[cx, cy, diameter, kind] += count
    return normalized


def parse_via_drills(text, *, copper_layers=2):
    return _parse_round_drills(text, copper_layers=copper_layers, tool_kind="ViaDrill")


def _parse_round_drills(text, *, copper_layers, tool_kind, require_no_tools=False):
    if type(copper_layers) is not int or copper_layers not in (2, 4):
        raise ValueError("Unsupported via drill stack")
    lines = [s.strip() for s in text.splitlines() if s.strip()]
    if not lines or lines[0] != "M48" or lines[-1] != "M30":
        raise ValueError("Drill file missing header or terminator")
    header, body = True, []
    meta, tools, hits = set(), {}, []
    pending, selected = None, None
    for line in lines[1:-1]:
        if line.startswith(";"):
            if line.startswith("; FORMAT="):
                if not header or line != "; FORMAT={-:-/ absolute / metric / decimal}" or "format" in meta:
                    raise ValueError("Unsupported drill coordinate format")
                meta.add("format")
            elif line.startswith("; #@! TF.FileFunction,"):
                if not header or line != f"; #@! TF.FileFunction,MixedPlating,1,{copper_layers}" or "function" in meta:
                    raise ValueError("Unsupported drill file function")
                meta.add("function")
            elif line.startswith("; #@! TA.AperFunction,"):
                kinds = ("ViaDrill", "ComponentDrill") if tool_kind is None else (tool_kind,)
                matching = [kind for kind in kinds if line == f"; #@! TA.AperFunction,Plated,PTH,{kind}"]
                if not header or pending or not matching:
                    raise ValueError("Expected classified plated mixed drill tool" if tool_kind is None else
                                     "Expected plated through-via drill tool" if tool_kind == "ViaDrill"
                                     else "Expected plated through-hole component drill tool")
                pending = matching[0]
            continue
        if header:
            if line in ("FMAT,2", "METRIC") and not pending and line not in meta:
                meta.add(line)
            elif line == "%" and not pending:
                header = False
            else:
                m = re.fullmatch(r"T(\d+)C(" + NUM + r")", line)
                if not m or not pending or m[1] in tools or Decimal(m[2]) <= 0 or Decimal(m[2]) != micron(m[2]):
                    raise ValueError("Unsupported or unclassified drill tool: " + line)
                tools[m[1]] = (Decimal(m[2]), pending) if tool_kind is None else (Decimal(m[2]),)
                pending = None
        elif len(body) < 2:
            if line != ("G90", "G05")[len(body)]:
                raise ValueError("Expected absolute drill mode")
            body.append(line)
        elif (m := re.fullmatch(r"T(\d+)", line)) and m[1] in tools:
            selected = m[1]
        elif (m := re.fullmatch(r"X(" + NUM + r")Y(" + NUM + r")", line)) and selected is not None:
            x, y = Decimal(m[1]), Decimal(m[2])
            if x != micron(x) or y != micron(y):
                raise ValueError("Unsupported sub-micron drill coordinate")
            hits.append((x, y, *tools[selected]))
        else:
            raise ValueError("Unsupported drill command: " + line)
    if header or body != ["G90", "G05"] or meta != {"format", "function", "FMAT,2", "METRIC"}:
        raise ValueError("Incomplete drill mode or metadata")
    if require_no_tools and tools:
        raise ValueError("Unexpected tool in drill-free plot")
    return Counter(hits)


def audit_manual_via_drills(plotted, expected, *, copper_layers=2):
    """Expected values are model-mm waypoints, not extracted from KiCad copper."""
    files = [p for p in plotted if p.suffix.lower() == ".drl"]
    if len(files) != 1:
        raise ValueError("Expected exactly one combined KiCad drill file")
    # Pinned converter: board (100+x, 100-y); KiCad absolute Excellon inverts Y.
    expected_hits = Counter((micron(100 + Decimal(str(p["x"]))),
                             micron(-100 + Decimal(str(p["y"]))),
                             micron(p["drill"])) for p in expected)
    actual = parse_via_drills(files[0].read_text(encoding="ascii"), copper_layers=copper_layers)
    if actual != expected_hits:
        raise ValueError("Plated via drill parity mismatch: missing " + str(list((expected_hits-actual).elements())) +
                         "; extra " + str(list((actual-expected_hits).elements())))
    return {"file": files[0].name, "platedViaHoles": sum(actual.values()), "resolutionMm": 0.001,
            "coordinateSystem": "absolute metric; x=100+x_model, y=-100+y_model"}


def audit_detached_model_via_drills(plotted, expected):
    """Compare projected SMD-model through vias with actual four-layer drills.

    Caller must already validate model copper and verify the plot inventory and
    digests. Via-free detached SMD boards intentionally emit no drill file;
    this does not certify arbitrary hole-free boards or plating capability.
    """
    if not isinstance(expected, list) or len(expected) > 32768:
        raise ValueError("Invalid detached model via inventory")
    for via in expected:
        if (not isinstance(via, dict) or set(via) != {"x", "y", "diameter", "drill", "net"}
                or any(type(via[k]) not in (int, float) or not -100 <= via[k] <= 100
                       for k in ("x", "y", "diameter", "drill"))
                or not 0 < via["drill"] < via["diameter"]
                or not isinstance(via["net"], str) or not via["net"]):
            raise ValueError("Invalid detached model via")
    files = [p for p in plotted if p.suffix.lower() == ".drl"]
    if not expected:
        if files:
            raise ValueError("Unexpected drill file for via-free detached model")
        return {"file": None, "platedViaHoles": 0, "resolutionMm": None,
                "noDrillFileEmitted": True, "platingQualified": False, "orderReady": False}
    if len(files) != 1:
        raise ValueError("Expected one detached model drill file")
    path = files[0]
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= 32 * 1024 * 1024:
        raise ValueError("Invalid detached model drill file")
    return {**audit_manual_via_drills(files, expected, copper_layers=4),
            "noDrillFileEmitted": False, "platingQualified": False, "orderReady": False}


def audit_component_drills(plotted, expected):
    """Detached two-layer, round PTH component-only parity; never via/NPTH."""
    files = [p for p in plotted if p.suffix.lower() == ".drl"]
    if len(files) != 1:
        raise ValueError("Expected exactly one combined KiCad component drill file")
    if not isinstance(expected, list) or not 0 < len(expected) <= 16384:
        raise ValueError("Invalid component drill expectations")
    keys, expected_hits = set(), Counter()
    for p in expected:
        if (not isinstance(p, dict) or set(p) != {"ref", "pin", "x", "y", "drill"}
                or not all(isinstance(p[k], str) and p[k] for k in ("ref", "pin"))
                or any(type(p[k]) not in (int, float) or not -100 <= p[k] <= 100
                       for k in ("x", "y", "drill")) or p["drill"] <= 0):
            raise ValueError("Invalid component drill expectation")
        key = (p["ref"], p["pin"])
        if key in keys:
            raise ValueError("Duplicate component drill identity")
        keys.add(key)
        expected_hits[(micron(100 + Decimal(str(p["x"]))),
                       micron(-100 + Decimal(str(p["y"]))), micron(p["drill"]))] += 1
    path = files[0]
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= 32 * 1024 * 1024:
        raise ValueError("Invalid component drill file")
    actual = _parse_round_drills(path.read_text(encoding="ascii"), copper_layers=2,
                                 tool_kind="ComponentDrill")
    if actual != expected_hits:
        raise ValueError("Plated component drill parity mismatch: missing " +
                         str(list((expected_hits-actual).elements())[:10]) +
                         "; extra " + str(list((actual-expected_hits).elements())[:10]))
    return {"file": path.name, "platedComponentHoles": sum(actual.values()), "resolutionMm": 0.001,
            "coordinateSystem": "absolute metric; x=100+x_model, y=-100+y_model",
            "platingQualified": False, "orderReady": False}


def audit_mixed_drills(plotted, components, vias):
    """Legacy mixed-only contract; both hole classes must be present."""
    return _audit_classified_drills(plotted, components, vias, "mixed")


def audit_classified_drills(plotted, components, vias, *, hole_class, copper_layers=2):
    """Explicit two- or four-layer nominal hole class, including drill-free designs.

    Require an actual combined Excellon plot even when empty. Never interpret
    a missing plot as proof of no holes. The caller must derive expectations
    from the validated design, not from the plot.
    """
    report = _audit_classified_drills(plotted, components, vias, hole_class, copper_layers=copper_layers)
    return {**report, "holeClass": hole_class}


def _audit_classified_drills(plotted, components, vias, hole_class, *, copper_layers=2):
    files = [p for p in plotted if p.suffix.lower() == ".drl"]
    if len(files) != 1:
        raise ValueError("Expected exactly one combined KiCad mixed drill file")
    if (not isinstance(components, list) or len(components) > 16384
            or not isinstance(vias, list) or len(vias) > 32768):
        raise ValueError("Invalid mixed drill expectations")
    derived = ("mixed" if components and vias else "component-only" if components
               else "via-only" if vias else "drill-free")
    if hole_class != derived:
        raise ValueError("Invalid mixed drill expectations: hole class mismatch")
    expected, keys, centers = Counter(), set(), {}
    for kind, rows in (("ComponentDrill", components), ("ViaDrill", vias)):
        for p in rows:
            fields = {"ref", "pin", "x", "y", "drill"} if kind == "ComponentDrill" else {"x", "y", "drill", "diameter", "net"}
            if (not isinstance(p, dict) or set(p) != fields
                    or any(type(p[k]) not in (int, float) or not -100 <= p[k] <= 100
                           for k in ("x", "y", "drill")) or p["drill"] <= 0):
                raise ValueError("Invalid mixed drill expectation")
            if kind == "ComponentDrill":
                if not all(isinstance(p[k], str) and p[k] for k in ("ref", "pin")):
                    raise ValueError("Invalid component identity")
                key = (p["ref"], p["pin"])
                if key in keys:
                    raise ValueError("Duplicate component drill identity")
                keys.add(key)
            elif (not isinstance(p["net"], str) or not p["net"]
                  or type(p["diameter"]) not in (int, float)
                  or not p["drill"] < p["diameter"] <= 100):
                raise ValueError("Invalid via identity or diameter")
            # The pinned plot uses a 1 um decimal grid. Binary floating-point
            # formatting may choose either neighbor at an exact half-grid tie.
            # Never allow an adjacent coordinate away from such a tie.
            index_hole(centers, expected, 100 + Decimal(str(p["x"])),
                       -100 + Decimal(str(p["y"])), p["drill"], kind)
    path = files[0]
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= 32 * 1024 * 1024:
        raise ValueError("Invalid mixed drill file")
    actual = _parse_round_drills(path.read_text(encoding="ascii"), copper_layers=copper_layers, tool_kind=None,
                                 require_no_tools=hole_class == "drill-free")
    normalized = normalize_hole_hits(actual, centers)
    if normalized != expected:
        raise ValueError("Plated mixed drill parity mismatch: missing " +
                         str(list((expected-normalized).elements())[:10]) +
                         "; extra " + str(list((normalized-expected).elements())[:10]))
    return {"file": path.name, "platedComponentHoles": len(components), "platedViaHoles": len(vias),
            "resolutionMm": 0.001, "coordinateSystem": "absolute metric; x=100+x_model, y=-100+y_model",
            "platingQualified": False, "orderReady": False}
