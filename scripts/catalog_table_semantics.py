"""Independent review-only identity and coordinate checks for archived tables."""
import csv
import io
import math
import re


def need(condition, message):
    if not condition:
        raise ValueError(message)


def number(value):
    need(type(value) in (int, float) and math.isfinite(value), 'invalid model number')
    return value


def safe_label(value):
    return (isinstance(value, str) and 0 < len(value) <= 256 and value.strip() == value
            and not re.search(r'[\x00-\x1f\x7f]', value)
            and not re.match(r'^[\s\ufeff]*[=+@-]', value))


def rows(raw, header):
    need(len(raw) <= 1024 * 1024, 'table too large')
    result = list(csv.reader(io.StringIO(raw.decode('utf-8'), newline=''), strict=True))
    need(2 <= len(result) <= 65 and result[0] == header
         and all(len(r) == len(header) for r in result), 'invalid table header or row count')
    return result[1:]


def numeric_cell(value):
    need(re.fullmatch(r'-?(?:0|[1-9][0-9]*)(?:\.[0-9]{1,6})?', value) is not None,
         'invalid coordinate cell')
    return number(float(value))


def by_key(items, key, limit):
    need(isinstance(items, list) and 0 < len(items) <= limit, 'invalid identity inventory')
    out = {}
    for item in items:
        need(isinstance(item, dict) and isinstance(item.get(key), str) and item[key] not in out,
             'duplicate or missing identity')
        out[item[key]] = item
    return out


def verify_tables(model, catalog, binding, correction, bom_raw, cpl_raw):
    need(model.get('format') == 'pcbwb-detached-round-tht-board' and model.get('version') in (1, 2)
         and catalog.get('version') == 1, 'unsupported model or catalog')
    parts = by_key(catalog.get('parts'), 'lcsc', 50000)
    components = by_key(model.get('components'), 'ref', 64)
    corrections = by_key(correction.get('placements'), 'ref', 64)
    need(set(corrections) == set(components), 'correction coverage mismatch')
    need(len({ref.upper() for ref in components}) == len(components), 'duplicate designator')
    bindings = {} if binding is None else by_key(binding.get('bindings'), 'ref', 64)
    if binding is not None:
        need(binding.get('format') == 'pcbwb-tht-supplier-bindings' and binding.get('version') == 1,
             'wrong THT binding format')
    expected, groups, expected_xy = {}, {}, {}
    tht = set()
    w, h = (number(model['board'][k]) for k in ('width', 'height'))
    need(5 <= w <= 100 and 5 <= h <= 100, 'invalid board dimensions')
    for ref, c in components.items():
        need(re.fullmatch(r'[A-Za-z]+[1-9][0-9]{0,5}', ref), 'invalid designator')
        p, a, q = c['reference'], c['pcb'], corrections[ref]
        fmt = p['format']
        if fmt in ('pcbwb-round-tht-reference', 'pcbwb-shaped-tht-reference'):
            tht.add(ref)
            code = bindings[ref]['lcsc']
            mount = 'tht'
        else:
            need(fmt == 'pcbwb-exact-footprint-reference', 'unsupported mount')
            code, mount = p['lcsc'], 'smd'
        need(isinstance(code, str) and re.fullmatch(r'C[1-9][0-9]{0,11}', code), 'invalid catalog code')
        part = parts[code]
        name, package = p['manufacturerPart'], p['package']
        need(safe_label(name) and safe_label(package) and part.get('manufacturerPart') == name
             and part.get('package') == package and part.get('assembly') == mount
             and q.get('supplierLcsc') == code, 'catalog or correction identity mismatch')
        if mount == 'tht':
            count, pads = part.get('pinCount'), p['pads']
            need(type(count) is int and 1 <= count <= 256 and len(pads) == count
                 and {pad['pin'] for pad in pads} == {str(i + 1) for i in range(count)}, 'THT pin mismatch')
        expected[ref] = (name, package, code)
        groups.setdefault(code, set()).add(ref)
        x, y, rotation = (number(a[k]) for k in ('x', 'y', 'rotation'))
        dx, dy, da = (number(q[k]) for k in ('offsetXmm', 'offsetYmm', 'angleOffsetDeg'))
        need(rotation in (0, 90, 180, 270) and abs(dx) <= 100 and abs(dy) <= 100 and abs(da) <= 360,
             'unsupported placement correction')
        # Cardinal rotations avoid trigonometric round-off; POS frame is (100,-100).
        ox, oy = {0: (dx, dy), 90: (-dy, dx), 180: (-dx, -dy), 270: (dy, -dx)}[rotation]
        expected_xy[ref] = (100 + x + ox, y - 100 + oy, (rotation + da) % 360)
    need(set(bindings) == tht, 'THT binding coverage mismatch')
    actual, seen_codes = set(), set()
    for name, designators, package, code in rows(bom_raw, ['Comment', 'Designator', 'Footprint', 'LCSC Part #']):
        refs = designators.split(',')
        need(code not in seen_codes and code in groups and set(refs) == groups[code]
             and len(set(refs)) == len(refs), 'BOM grouping mismatch')
        seen_codes.add(code)
        for ref in refs:
            need(ref not in actual and expected[ref] == (name, package, code), 'BOM identity mismatch')
            actual.add(ref)
    need(actual == set(expected), 'BOM coverage mismatch')
    placed, points = set(), []
    for ref, sx, sy, side, sa in rows(cpl_raw, ['Designator', 'Mid X', 'Mid Y', 'Layer', 'Rotation']):
        need(ref in expected and ref not in placed and side == 'Top', 'CPL identity or side mismatch')
        x, y, angle = map(numeric_cell, (sx, sy, sa))
        ex, ey, ea = expected_xy[ref]
        diff = abs(angle - ea)
        # Existing archived POS tolerance plus six-decimal CSV rounding.
        need(abs(x - ex) <= 0.000004 and abs(y - ey) <= 0.000004 and 0 <= angle < 360
             and min(diff, 360 - diff) <= 0.000002, 'CPL coordinate or rotation mismatch')
        need(abs(x - 100) <= w / 2 and abs(y + 100) <= h / 2
             and all(math.hypot(x - px, y - py) >= .2 - 1e-9 for px, py in points), 'CPL outside board or duplicate point')
        placed.add(ref)
        points.append((x, y))
    need(placed == set(expected), 'CPL coverage mismatch')
    return {'catalogIdentityParity': True, 'placementCorrectionParity': True,
            'componentCount': len(expected), 'groupCount': len(groups)}
