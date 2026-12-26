"""Independent local-identity reference tables; never factory BOM/CPL."""
import csv
import io
import json
import re

from scripts.workspace_assembly_position import digest, read_bounded, export_positions, rows, POS_HEADER, number

PARTS = ['Review scope', 'Designator', 'Identity type', 'Local part ID', 'Catalog LCSC (unverified)',
         'Manufacturer part', 'Package', 'Mount', 'Reference URL', 'Drawing', 'Datum']
PLACEMENT = ['Review scope', 'Designator', 'Model anchor X (mm)', 'Model anchor Y (mm)',
             'Model rotation (deg)', 'Board side', 'Coordinate basis', 'Reference datum']


def local_rows(data, header):
    # Adapt only the reference-column label to the shared strict CSV reader.
    reader = csv.reader(io.StringIO(data.decode('utf-8'), newline=''), strict=True)
    if next(reader, None) != header:
        raise ValueError('Unexpected local reference CSV header')
    stream = io.StringIO(newline='')
    normalized = ['Reference' if h == 'Designator' else h for h in header]
    writer = csv.writer(stream)
    writer.writerow(normalized)
    writer.writerows(reader)
    return rows(stream.getvalue().encode('utf-8'), normalized)


def audit_local_tables(design, parts_data, placement_data, pos_data, *, four_layer=False):
    parts, placements, actual = local_rows(parts_data, PARTS), local_rows(placement_data, PLACEMENT), rows(pos_data, POS_HEADER)
    if (type(four_layer) is not bool or design.get('format') != 'pcbwb-local-tht-common-review'
            or design.get('version') != (2 if four_layer else 1)):
        raise ValueError('Unexpected local design format')
    if four_layer and (design['project'].get('schemaVersion') != 4
                       or design['project'].get('board', {}).get('copperLayerCount') != 4):
        raise ValueError('Unexpected local four-layer design profile')
    components = design['project']['components']
    model = {c['ref']: c for c in components}
    if len(model) != len(components) or set(model) != set(parts) or set(model) != set(placements) or set(model) != set(actual):
        raise ValueError('Local parts/placement/board reference mismatch')
    if not any('localPartId' in c for c in components):
        raise ValueError('Missing local identity')
    result = []
    for ref, c in sorted(model.items()):
        p, m, k = parts[ref], placements[ref], actual[ref]
        local = 'localPartId' in c
        if (p['Review scope'] != 'DO_NOT_ORDER_REFERENCE_ONLY' or m['Review scope'] != 'DO_NOT_ORDER_REFERENCE_ONLY'
                or p['Identity type'] != ('local' if local else 'catalog')
                or p['Local part ID'] != c.get('localPartId', '') or p['Catalog LCSC (unverified)'] != c.get('lcsc', '')
                or (local and (not re.fullmatch(r'[A-Za-z][A-Za-z0-9_-]{0,39}', p['Local part ID']) or 'lcsc' in c))
                or (not local and not re.fullmatch(r'C[1-9][0-9]{0,11}', p['Catalog LCSC (unverified)']))
                or p['Mount'] != ('THT' if local else 'SMD') or p['Datum'] != m['Reference datum']
                or m['Coordinate basis'] != 'Board center; Y up; model datum, not centroid'
                or m['Board side'] != 'Top' or c['pcb'].get('side', 'top') != 'top' or k['Side'].lower() not in ('top', 'front')):
            raise ValueError('Local identity or scope mismatch: ' + ref)
        x, y, angle = (number(m[h]) for h in PLACEMENT[2:5])
        px, py, pa = (number(k[h]) for h in ('PosX', 'PosY', 'Rot'))
        if (angle not in (0, 90, 180, 270) or (x, y, angle) != tuple(c['pcb'][h] for h in ('x', 'y', 'rotation'))
                or abs(px - (100+x)) > 0.000002 or abs(py - (y-100)) > 0.000002
                or min((pa-angle) % 360, (angle-pa) % 360) > 0.000002):
            raise ValueError('Local board anchor or angle mismatch: ' + ref)
        result.append({'ref': ref, 'modelXmm': x, 'modelYmm': y, 'modelRotationDeg': angle,
                       'kiCadXmm': px, 'kiCadYmm': py, 'kiCadRotationDeg': pa, 'side': 'Top'})
    return result


def audit_local_files(board_path, parts_path, placement_path, design_path, revision, *, four_layer=False):
    board, parts, placement, design = (read_bounded(p) for p in (board_path, parts_path, placement_path, design_path))
    if digest(design) != revision:
        raise ValueError('Local design revision mismatch')
    version, actual = export_positions(board)
    positions = audit_local_tables(json.loads(design), parts, placement, actual, four_layer=four_layer)
    return {'format': 'pcbwb-detached-review-anchor-audit', 'version': 1, 'revisionSha256': revision,
            'boardSha256': digest(board), 'reviewPartsSha256': digest(parts), 'placementSha256': digest(placement),
            'kiCadPositionsSha256': digest(actual), 'kiCadVersion': version, 'reviewPartsCount': len(positions),
            'reviewPartsPlacementParity': True, 'anchorParity': True, 'modelAngleParity': True, 'placements': positions,
            'centroidVerified': False, 'rotationVerified': False, 'assemblyVerified': False, 'orderReady': False}
