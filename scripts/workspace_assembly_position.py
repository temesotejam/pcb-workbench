"""Independent anchor and model-angle parity for review-only bundles.

Legacy bundles flattened rotation. Native footprint angle parity is not a
component centroid or JLCPCB assembly rotation qualification.
"""
import csv
import hashlib
import io
import json
import math
import pathlib
import re
import subprocess
import sys
import tempfile

LIMIT = 4 * 1024 * 1024
PLACEMENT = 'REVIEW_ONLY-placement.csv'
HEADER = ['Status', 'Revision SHA-256', 'Reference', 'LCSC',
          'Model X mm (board center)', 'Model Y mm (up)',
          'Model rotation deg (NOT JLCPCB)', 'Model side']
BOM = 'REVIEW_ONLY-parts.csv'
BOM_HEADER = ['Status', 'Revision SHA-256', 'Reference', 'LCSC',
              'Manufacturer part', 'Value', 'Package', 'Quantity']
POS_HEADER = ['Ref', 'Val', 'Package', 'PosX', 'PosY', 'Rot', 'Side']


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_bounded(path):
    if not path.is_file() or path.is_symlink():
        raise ValueError('Missing or unsafe file: ' + path.name)
    with path.open('rb') as f:
        data = f.read(LIMIT + 1)
    if not 0 < len(data) <= LIMIT:
        raise ValueError('Invalid file size: ' + path.name)
    return data


def rows(data, header):
    reader = csv.reader(io.StringIO(data.decode('utf-8-sig'), newline=''), strict=True)
    if next(reader, None) != header:
        raise ValueError('Unexpected CSV header')
    result = {}
    for row in reader:
        if len(row) != len(header):
            raise ValueError('Invalid CSV row')
        value = dict(zip(header, row))
        ref = value.get('Reference', value.get('Ref'))
        if not re.fullmatch(r'[A-Za-z]+[0-9]+', ref) or ref in result:
            raise ValueError('Invalid or duplicate reference: ' + ref)
        result[ref] = value
        if len(result) > 100:
            raise ValueError('Too many placements')
    if not result:
        raise ValueError('No placements')
    return result


def number(value):
    n = float(value)
    if not math.isfinite(n) or abs(n) > 10100:
        raise ValueError('Invalid placement number')
    return n


def audit(model_data, pos_data, revision, count, rotation_encoding="flattened-v1"):
    if rotation_encoding not in ("flattened-v1", "native-footprint-v1", "detached-native-footprint-v1"):
        raise ValueError("Unsupported footprint rotation encoding")
    detached = rotation_encoding == "detached-native-footprint-v1"
    model, pos = rows(model_data, HEADER), rows(pos_data, POS_HEADER)
    if set(model) != set(pos) or type(count) is not int or len(model) != count:
        raise ValueError('Placement reference/count mismatch')
    result = []
    for ref in sorted(model):
        m, p = model[ref], pos[ref]
        side = m['Model side']
        expected_side = {'Top': ('top', 'front'), 'Bottom': ('bottom', 'back')}.get(side, ())
        if (m['Status'] != 'REVIEW_ONLY_DO_NOT_ORDER' or m['Revision SHA-256'] != revision
                or (side != 'Top' and not detached) or p['Side'].lower() not in expected_side
                or not re.fullmatch(r'C[1-9][0-9]{0,11}', m['LCSC'])):
            raise ValueError('Placement scope/side mismatch: ' + ref)
        x, y, angle = (number(m[k]) for k in HEADER[4:7])
        px, py, pa = (number(p[k]) for k in ('PosX', 'PosY', 'Rot'))
        if angle not in (0, 90, 180, 270):
            raise ValueError('Invalid model rotation: ' + ref)
        # Serializer uses x=100+x, y=100-y, KiCad pos CSV flips Y.
        if abs(px - (100+x)) > 0.000002 or abs(py - (y-100)) > 0.000002:
            raise ValueError('KiCad anchor mismatch: ' + ref)
        # CSV POS exports absolute footprint orientation on both sides; the
        # --bottom-negate-x and --use-drill-file-origin switches are not used.
        expected = 0 if rotation_encoding == 'flattened-v1' else angle
        delta = pa - expected
        if min(delta % 360, (-delta) % 360) > 0.000002:
            raise ValueError('KiCad model angle mismatch: ' + ref)
        result.append({'ref': ref, 'modelRotationDeg': angle, 'kiCadRotationDeg': pa,
                       'modelXmm': x, 'modelYmm': y, 'kiCadXmm': px, 'kiCadYmm': py,
                       **({'side': side} if detached else {})})
    return result


def audit_review_parts(bom_data, placement_data, revision, count):
    bom, placements = rows(bom_data, BOM_HEADER), rows(placement_data, HEADER)
    if type(count) is not int or len(bom) != count or set(bom) != set(placements):
        raise ValueError('Review parts/placement reference/count mismatch')
    for ref, part in bom.items():
        p = placements[ref]
        if (part['Status'] != 'REVIEW_ONLY_DO_NOT_ORDER'
                or part['Revision SHA-256'] != revision or part['Quantity'] != '1'
                or part['LCSC'] != p['LCSC']
                or not re.fullmatch(r'C[1-9][0-9]{0,11}', part['LCSC'])
                or any(not part[k].strip() or len(part[k]) > 256
                       or re.search(r'[\x00-\x1f\x7f]', part[k])
                       or re.match(r'^\s*[=+@-]', part[k])
                       for k in ('Manufacturer part', 'Value', 'Package'))):
            raise ValueError('Invalid or mismatched review part: ' + ref)
    return len(bom)


def export_positions(board):
    version = subprocess.check_output(['kicad-cli', 'version'], text=True, timeout=15).strip()
    if not re.match(r'^10\.', version):
        raise ValueError('KiCad 10 required')
    with tempfile.TemporaryDirectory(prefix='pcbwb-position-') as name:
        root = pathlib.Path(name)
        source, output = root / 'reference.kicad_pcb', root / 'positions.csv'
        source.write_bytes(board)
        subprocess.run(['kicad-cli', 'pcb', 'export', 'pos', '--format', 'csv', '--units', 'mm',
                        '--side', 'both', '--exclude-dnp', '-o', str(output), str(source)],
                       check=True, capture_output=True, timeout=60)
        actual = read_bounded(output)
    return version, actual


def audit_detached_files(board_path, bom_path, placement_path, revision, count):
    """Explicit detached model-datum audit; never a production CPL."""
    if not isinstance(revision, str) or not re.fullmatch(r'[0-9a-f]{64}', revision):
        raise ValueError('Invalid detached revision')
    board, bom, placement = (read_bounded(p) for p in (board_path, bom_path, placement_path))
    parts_count = audit_review_parts(bom, placement, revision, count)
    version, actual = export_positions(board)
    placements = audit(placement, actual, revision, count, 'detached-native-footprint-v1')
    return {'format': 'pcbwb-detached-review-anchor-audit', 'version': 1,
            'revisionSha256': revision, 'boardSha256': digest(board),
            'placementSha256': digest(placement), 'reviewPartsSha256': digest(bom),
            'kiCadPositionsSha256': digest(actual), 'kiCadVersion': version,
            'reviewPartsCount': parts_count, 'reviewPartsPlacementParity': True,
            'anchorParity': True, 'modelAngleParity': True, 'placements': placements,
            'centroidVerified': False, 'rotationVerified': False,
            'assemblyVerified': False, 'orderReady': False}


def run(bundle, filled_board=None):
    raw = read_bounded(bundle / 'review-manifest.json')
    manifest = json.loads(raw)
    assembly = manifest['assemblyReview']
    revision = assembly['revisionSha256']
    encoding = assembly.get('rotationEncoding', 'flattened-v1')
    if encoding not in ('flattened-v1', 'native-footprint-v1'):
        raise ValueError('Unsupported footprint rotation encoding')
    zoned = manifest.get('format') == 'pcbwb-native-four-layer-zone-fill-input'
    if zoned != (filled_board is not None):
        raise ValueError('Filled board required only for explicit zone assembly review')
    native = zoned or manifest.get('format') == 'pcbwb-native-four-layer-review-export'
    if native and (manifest.get('copperLayers') != ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']
                   or manifest.get('scope') != 'review-only' or encoding != 'native-footprint-v1'):
        raise ValueError('Unsupported native assembly review manifest')
    if (manifest.get('format') not in ('pcbwb-saved-workspace-review-export', 'pcbwb-native-four-layer-review-export',
                                      'pcbwb-native-four-layer-zone-fill-input')
            or manifest.get('version') != 1 or manifest.get('orderReady') is not False
            or assembly.get('scope') != 'model-datum-only-not-jlcpcb-cpl'
            or not isinstance(revision, str) or not re.fullmatch(r'[0-9a-f]{64}', revision)
            or any(assembly.get(k) is not False for k in
                   ('centroidVerified', 'rotationVerified', 'assemblyVerified'))):
        raise ValueError('Unsupported review manifest')
    board = read_bounded(bundle / ('reference-4layer.kicad_pcb' if native else 'reference.kicad_pcb'))
    placement = read_bounded(bundle / PLACEMENT)
    if digest(board) != manifest['boardSha256'] or digest(placement) != assembly['files'][PLACEMENT]:
        raise ValueError('Bundle hash mismatch')
    parts_count = None
    if native:
        bom = read_bounded(bundle / BOM)
        if digest(bom) != assembly['files'][BOM]:
            raise ValueError('Review parts hash mismatch')
        parts_count = audit_review_parts(bom, placement, revision, assembly['count'])
    position_board = read_bounded(filled_board) if zoned else board
    version, actual = export_positions(position_board)
    placements = audit(placement, actual, revision, assembly['count'], encoding)
    return {'format': 'pcbwb-review-anchor-audit', 'version': 1,
            'manifestSha256': digest(raw), 'boardSha256': digest(board),
            **({'filledBoardSha256': digest(position_board)} if zoned else {}),
            'placementSha256': digest(placement), 'kiCadPositionsSha256': digest(actual),
            'kiCadVersion': version, 'anchorParity': True, 'placements': placements,
            **({'reviewPartsCount': parts_count, 'reviewPartsPlacementParity': True,
                'reviewPartsSha256': digest(bom)} if native else {}),
            'rotationFlattened': encoding == 'flattened-v1',
            'modelAngleParity': encoding == 'native-footprint-v1',
            'centroidVerified': False, 'rotationVerified': False,
            'assemblyVerified': False, 'orderReady': False}


if __name__ == '__main__':
    try:
        if len(sys.argv) == 7 and sys.argv[1] == '--detached':
            print(json.dumps(audit_detached_files(*(pathlib.Path(p) for p in sys.argv[2:5]),
                                                sys.argv[5], int(sys.argv[6])), indent=2))
            sys.exit(0)
        if len(sys.argv) not in (2, 3):
            raise ValueError('Usage: python3 scripts/workspace_assembly_position.py REVIEW_DIRECTORY [FILLED_BOARD]')
        print(json.dumps(run(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]) if len(sys.argv) == 3 else None), indent=2))
    except (ValueError, KeyError, TypeError, OSError, csv.Error, subprocess.SubprocessError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
