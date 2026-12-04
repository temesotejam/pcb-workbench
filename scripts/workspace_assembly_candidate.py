"""Apply explicit, board-bound placement corrections; never an order-ready CPL."""
import json
import csv
import subprocess
import math
import pathlib
import re
import sys

if __package__:
    from .workspace_assembly_position import run as anchor_run, read_bounded, digest, rows, PLACEMENT, HEADER
else:
    from workspace_assembly_position import run as anchor_run, read_bounded, digest, rows, PLACEMENT, HEADER

BOM = 'REVIEW_ONLY-parts.csv'
BOM_HEADER = ['Status', 'Revision SHA-256', 'Reference', 'LCSC',
              'Manufacturer part', 'Value', 'Package', 'Quantity']


def candidate(anchor, manifest, bom, placement, evidence):
    assembly = manifest['assemblyReview']
    revision = assembly['revisionSha256']
    if (anchor.get('modelAngleParity') is not True or anchor.get('anchorParity') is not True
            or anchor.get('orderReady') is not False or manifest.get('orderReady') is not False
            or anchor.get('boardSha256') != manifest['boardSha256']
            or digest(bom) != assembly['files'][BOM]
            or digest(placement) != anchor['placementSha256']
            or digest(placement) != assembly['files'][PLACEMENT]):
        raise ValueError('Native anchor parity or BOM hash missing')
    if (not isinstance(evidence, dict) or set(evidence) != {'format', 'version', 'revisionSha256', 'boardSha256', 'placements'}
            or evidence['format'] != 'pcbwb-assembly-correction-input' or evidence['version'] != 1
            or evidence['revisionSha256'] != revision
            or evidence['boardSha256'] != anchor['boardSha256']
            or not isinstance(evidence['placements'], list) or len(evidence['placements']) > 100):
        raise ValueError('Correction input is not bound to this board/revision')
    parts = rows(bom, BOM_HEADER)
    positions = rows(placement, HEADER)
    by_ref = {p['ref']: p for p in anchor['placements']}
    corrections = {}
    for e in evidence['placements']:
        if (not isinstance(e, dict) or set(e) != {'ref', 'lcsc', 'manufacturerPart', 'package',
                'offsetXmm', 'offsetYmm', 'angleOffsetDeg', 'datumSource', 'orientationSource'}
                or not isinstance(e['ref'], str) or e['ref'] in corrections):
            raise ValueError('Invalid or duplicate correction')
        corrections[e['ref']] = e
    if set(parts) != set(by_ref) or set(parts) != set(corrections) or set(parts) != set(positions):
        raise ValueError('Every placed reference needs explicit correction evidence')
    result = []
    for ref, a in sorted(by_ref.items()):
        p, e = parts[ref], corrections[ref]
        if (p['Status'] != 'REVIEW_ONLY_DO_NOT_ORDER' or p['Revision SHA-256'] != revision
                or p['LCSC'] != positions[ref]['LCSC']
                or p['Quantity'] != '1' or not re.fullmatch(r'C[1-9][0-9]{0,11}', p['LCSC'])
                or [e['lcsc'], e['manufacturerPart'], e['package']] !=
                   [p['LCSC'], p['Manufacturer part'], p['Package']]):
            raise ValueError('Correction identity mismatch: ' + ref)
        for key in ('datumSource', 'orientationSource'):
            s = e[key]
            if not isinstance(s, str) or not 1 <= len(s.strip()) <= 500 or len(s) > 500:
                raise ValueError('Missing evidence description: ' + ref)
        dx, dy, da = (e[k] for k in ('offsetXmm', 'offsetYmm', 'angleOffsetDeg'))
        if not all(type(v) in (int, float) and math.isfinite(v) and abs(v) <= limit
                   for v, limit in ((dx, 100), (dy, 100), (da, 360))):
            raise ValueError('Invalid correction number: ' + ref)
        # Local unrotated model axes: X right, Y up. Rotate offsets CCW into
        # KiCad POS axes; orientation correction is additive, not a pad rotation.
        k = a['modelRotationDeg'] // 90
        rx, ry = [(dx, dy), (-dy, dx), (-dx, -dy), (dy, -dx)][int(k)]
        result.append({'ref': ref, 'lcsc': e['lcsc'], 'side': 'Top',
                       'candidateXmm': round(a['kiCadXmm'] + rx, 6),
                       'candidateYmm': round(a['kiCadYmm'] + ry, 6),
                       'candidateRotationDeg': (a['modelRotationDeg'] + da) % 360,
                       'correction': e})
    return {'format': 'pcbwb-assembly-correction-review', 'version': 1,
            'coordinateFrame': 'KiCad POS absolute X right Y up; Gerber origin not checked',
            'boardSha256': anchor['boardSha256'], 'revisionSha256': revision,
            'bomSha256': digest(bom), 'placements': result, 'sourceAuthenticated': False,
            'centroidVerified': False, 'rotationVerified': False, 'assemblyVerified': False, 'orderReady': False}


def run(bundle, correction_file):
    anchor = anchor_run(bundle)
    raw = read_bounded(bundle / 'review-manifest.json')
    if digest(raw) != anchor['manifestSha256']:
        raise ValueError('Manifest changed during audit')
    correction = read_bounded(correction_file)
    report = candidate(anchor, json.loads(raw), read_bounded(bundle / BOM),
                       read_bounded(bundle / PLACEMENT), json.loads(correction))
    return {**report, 'correctionSha256': digest(correction), 'anchorAudit': anchor}


if __name__ == '__main__':
    try:
        if len(sys.argv) != 3:
            raise ValueError('Usage: python3 scripts/workspace_assembly_candidate.py REVIEW_DIRECTORY CORRECTIONS.json')
        print(json.dumps(run(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])), indent=2, allow_nan=False))
    except (ValueError, KeyError, TypeError, OSError, ArithmeticError, IndexError, csv.Error, subprocess.SubprocessError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
