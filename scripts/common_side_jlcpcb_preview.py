"""JLCPCB-header CSV preview from a fresh common-side correction review.

Not a production export; the caller must run the independent POS/profile audit.
"""
import csv
import io
import json
import math
from decimal import Decimal

from .workspace_assembly_position import audit_review_parts, digest, rows, BOM_HEADER, HEADER

BOM_NAME = 'REVIEW_ONLY-JLCPCB-BOM.csv'
CPL_NAME = 'REVIEW_ONLY-JLCPCB-CPL.csv'
BOM_COLUMNS = ['Comment', 'Designator', 'Footprint', 'LCSC Part #']
CPL_COLUMNS = ['Designator', 'Mid X', 'Mid Y', 'Layer', 'Rotation']


def csv_bytes(header, data):
    stream = io.StringIO(newline='')
    writer = csv.writer(stream, lineterminator='\r\n')
    writer.writerow(header)
    writer.writerows(data)
    raw = stream.getvalue()
    if list(csv.reader(io.StringIO(raw, newline=''), strict=True)) != [header, *data]:
        raise ValueError('Preview CSV roundtrip mismatch')
    return raw.encode('utf-8')


def preview_files(report, bom, placement, *, mixed_four=False, single_four=False, zoned=False, silk=False):
    """Generate exact header previews, using the same freshly audited inputs."""
    if (type(single_four) is not bool or type(mixed_four) is not bool or type(zoned) is not bool
            or type(silk) is not bool or (silk and not zoned)
            or (single_four and mixed_four) or (zoned and not single_four)):
        raise ValueError('Invalid common four-layer preview scope')
    common_four = mixed_four or single_four
    expected_format = ('pcbwb-common-single-mount-four-layer-zoned-silk-correction-review' if silk else
                       'pcbwb-common-single-mount-four-layer-zone-correction-review' if zoned else
                       'pcbwb-common-single-mount-four-layer-correction-review' if single_four else
                       'pcbwb-common-mixed-four-layer-correction-review' if mixed_four else
                       'pcbwb-common-side-assembly-correction-review')
    if (report.get('format') != expected_format
            or (silk and (report.get('freshSilkscreenParity') is not True
                          or report.get('silkQualified') is not False))
            or (common_four and (report.get('freshIndependentFabricationReview') is not True
                               or report.get('factoryOriginVerified') is not False))
            or report.get('freshIndependentPosAudit') is not True
            or report.get('freshGerberOutlineAudit') is not True
            or any(report.get(k) is not False for k in
                   ('orderReady', 'assemblyVerified', 'centroidVerified',
                    'rotationVerified', 'partIdentityVerified', 'stockVerified',
                    'sourceAuthenticated'))
            or report.get('bomSha256') != digest(bom)
            or report.get('placementSha256') != digest(placement)):
        raise ValueError('Fresh review-only assembly evidence required')
    frame = report['gerberOutlineFrame']
    if (frame.get('posAndGerberOutlineFrameVerified') is not True
            or frame.get('factoryOriginVerified') is not False
            or frame.get('modelCenterInPosAndGerberMm') != [100, -100]):
        raise ValueError('Fresh rectangular POS/Gerber frame required')
    geometry = frame['outlineGeometry']
    width, height = (float(geometry[k]) for k in ('widthMm', 'heightMm'))
    if not all(math.isfinite(v) and v > 0 for v in (width, height)):
        raise ValueError('Invalid board bounds')
    positions = report['placements']
    audit_review_parts(bom, placement, report['revisionSha256'], len(positions))
    parts = rows(bom, BOM_HEADER)
    anchors = rows(placement, HEADER)
    by_ref = {p['ref']: p for p in positions}
    if (len(by_ref) != len(positions) or set(by_ref) != set(parts)
            or len({ref.upper() for ref in parts}) != len(parts)):
        raise ValueError('BOM/CPL reference mismatch')
    bom_rows, cpl_rows = [], []
    for ref, part in sorted(parts.items()):
        pos = by_ref[ref]
        correction = pos['correction']
        if (pos['lcsc'] != part['LCSC'] or correction['ref'] != ref
                or correction['lcsc'] != part['LCSC']
                or correction['manufacturerPart'] != part['Manufacturer part']
                or correction['package'] != part['Package']
                or pos['side'] not in ('Top', 'Bottom')
                or correction['side'] != pos['side']
                or anchors[ref]['Model side'] != pos['side']):
            raise ValueError('BOM/CPL part identity mismatch: ' + ref)
        x, y, angle = (pos[k] for k in
                       ('candidateXmm', 'candidateYmm', 'candidateRotationDeg'))
        if (not all(type(v) in (int, float) and math.isfinite(v) for v in (x, y, angle))
                or not 100 - width / 2 <= x <= 100 + width / 2
                or not -100 - height / 2 <= y <= -100 + height / 2
                or not 0 <= angle < 360):
            raise ValueError('Corrected center or angle outside preview scope: ' + ref)
        bom_rows.append([part['Value'], ref, part['Package'], part['LCSC']])
        cpl_rows.append([ref, format(Decimal(str(x)), 'f'), format(Decimal(str(y)), 'f'),
                         pos['side'], format(Decimal(str(angle)), 'f')])
    files = {BOM_NAME: csv_bytes(BOM_COLUMNS, bom_rows),
             CPL_NAME: csv_bytes(CPL_COLUMNS, cpl_rows),
             'corrections-review.json': (json.dumps(report, indent=2, allow_nan=False) + '\n').encode('utf-8')}
    manifest = {'format': ('pcbwb-common-single-mount-four-layer-zoned-silk-jlcpcb-csv-preview' if silk else
                           'pcbwb-common-single-mount-four-layer-zone-jlcpcb-csv-preview' if zoned else
                           'pcbwb-common-single-mount-four-layer-jlcpcb-csv-preview' if single_four else
                           'pcbwb-common-mixed-four-layer-jlcpcb-csv-preview' if mixed_four else
                           'pcbwb-common-side-jlcpcb-csv-preview'), 'version': 1,
                'status': 'REVIEW_ONLY_DO_NOT_ORDER', 'orderReady': False,
                'assemblyVerified': False, 'factoryOriginVerified': False,
                'partIdentityVerified': False, 'stockVerified': False,
                'referenceCount': len(parts), 'units': 'mm',
                **({'freshSilkscreenParity': True, 'silkQualified': False} if silk else {}),
                **({'commonDocumentSha256': report['revisionSha256'],
                    'catalogSha256': report['catalogSha256'],
                    'boardSha256': report['boardSha256'],
                    'outlineSha256': frame['sha256'],
                    'centroidVerified': False, 'rotationVerified': False,
                    'sourceAuthenticated': False} if common_four else
                   {'commonDocumentSha256': report['commonDocumentSha256'],
                    'footprintsSha256': report['footprintsSha256']}),
                'files': {name: digest(raw) for name, raw in files.items()}}
    files['preview-manifest.json'] = (json.dumps(manifest, indent=2) + '\n').encode('utf-8')
    return files, manifest


def write_preview(directory, report, bom, placement, *, mixed_four=False, single_four=False, zoned=False, silk=False):
    files, manifest = preview_files(report, bom, placement, mixed_four=mixed_four,
                                    single_four=single_four, zoned=zoned, silk=silk)
    # Exclusive directory and file creation: never overwrite an existing design.
    directory.mkdir()
    created = []
    try:
        for name, raw in files.items():
            path = directory / name
            with path.open('xb') as f:
                created.append(path)
                f.write(raw)
    except BaseException:
        for path in reversed(created):
            path.unlink()
        directory.rmdir()
        raise
    return manifest
