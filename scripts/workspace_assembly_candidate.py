"""Apply explicit, board-bound placement corrections; never an order-ready CPL."""
import json
import csv
import subprocess
import math
import pathlib
import re
import sys
import tempfile

if __package__:
    from .workspace_assembly_position import run as anchor_run, read_bounded, digest, rows, PLACEMENT, HEADER
else:
    from workspace_assembly_position import run as anchor_run, read_bounded, digest, rows, PLACEMENT, HEADER

BOM = 'REVIEW_ONLY-parts.csv'
BOM_HEADER = ['Status', 'Revision SHA-256', 'Reference', 'LCSC',
              'Manufacturer part', 'Value', 'Package', 'Quantity']


def audited_identities(anchor, manifest, bom, placement, *, detached=False):
    assembly = manifest['assemblyReview']
    revision = assembly['revisionSha256']
    if (anchor.get('modelAngleParity') is not True or anchor.get('anchorParity') is not True
            or anchor.get('orderReady') is not False or manifest.get('orderReady') is not False
            or anchor.get('boardSha256') != manifest['boardSha256']
            or digest(bom) != assembly['files'][BOM]
            or digest(placement) != anchor['placementSha256']
            or digest(placement) != assembly['files'][PLACEMENT]):
        raise ValueError('Native anchor parity or BOM hash missing')
    if detached and (anchor.get('format') != 'pcbwb-detached-review-anchor-audit'
            or anchor.get('revisionSha256') != revision
            or anchor.get('reviewPartsSha256') != digest(bom)
            or anchor.get('reviewPartsPlacementParity') is not True
            or any(anchor.get(k) is not False for k in
                   ('centroidVerified', 'rotationVerified', 'assemblyVerified'))):
        raise ValueError('Missing detached anchor audit')
    parts = rows(bom, BOM_HEADER)
    positions = rows(placement, HEADER)
    by_ref = {p['ref']: p for p in anchor['placements']}
    if len(by_ref) != len(anchor['placements']) or set(parts) != set(by_ref) or set(parts) != set(positions):
        raise ValueError('Audit reference mismatch')
    identities = {}
    for ref, a in sorted(by_ref.items()):
        p, pos = parts[ref], positions[ref]
        if (p['Status'] != 'REVIEW_ONLY_DO_NOT_ORDER' or p['Revision SHA-256'] != revision
                or pos['Status'] != 'REVIEW_ONLY_DO_NOT_ORDER' or pos['Revision SHA-256'] != revision
                or p['LCSC'] != pos['LCSC'] or p['Quantity'] != '1'
                or not re.fullmatch(r'C[1-9][0-9]{0,11}', p['LCSC'])
                or not p['Manufacturer part'].strip() or not p['Package'].strip()):
            raise ValueError('Correction identity mismatch: ' + ref)
        side = pos['Model side']
        if (side not in ('Top', 'Bottom') or (not detached and side != 'Top')
                or (detached and a.get('side') != side)
                or a['modelRotationDeg'] not in (0, 90, 180, 270)):
            raise ValueError('Correction side or angle mismatch: ' + ref)
        identities[ref] = {'ref': ref, 'lcsc': p['LCSC'],
                           'manufacturerPart': p['Manufacturer part'], 'package': p['Package'],
                           **({'side': side} if detached else {})}
    return revision, by_ref, identities


def detached_template(anchor, manifest, bom, placement):
    """Return an incomplete, revision-bound evidence input; never invent offsets."""
    revision, _, identities = audited_identities(anchor, manifest, bom, placement, detached=True)
    return {'format': 'pcbwb-detached-assembly-correction-input', 'version': 1,
            'revisionSha256': revision, 'boardSha256': anchor['boardSha256'],
            'placements': [{**identity, 'offsetXmm': None, 'offsetYmm': None,
                            'angleOffsetDeg': None, 'datumSource': None,
                            'orientationSource': None} for identity in identities.values()]}


def candidate(anchor, manifest, bom, placement, evidence, *, detached=False):
    revision, by_ref, identities = audited_identities(anchor, manifest, bom, placement, detached=detached)
    expected_format = ('pcbwb-detached-assembly-correction-input' if detached
                       else 'pcbwb-assembly-correction-input')
    if (not isinstance(evidence, dict) or set(evidence) != {'format', 'version', 'revisionSha256', 'boardSha256', 'placements'}
            or evidence['format'] != expected_format or type(evidence['version']) is not int or evidence['version'] != 1
            or evidence['revisionSha256'] != revision
            or evidence['boardSha256'] != anchor['boardSha256']
            or not isinstance(evidence['placements'], list) or len(evidence['placements']) > 100):
        raise ValueError('Correction input is not bound to this board/revision')
    corrections = {}
    for e in evidence['placements']:
        if (not isinstance(e, dict) or set(e) != {'ref', 'lcsc', 'manufacturerPart', 'package',
                'offsetXmm', 'offsetYmm', 'angleOffsetDeg', 'datumSource', 'orientationSource'} | ({'side'} if detached else set())
                or not isinstance(e['ref'], str) or e['ref'] in corrections):
            raise ValueError('Invalid or duplicate correction')
        corrections[e['ref']] = e
    if set(identities) != set(corrections):
        raise ValueError('Every placed reference needs explicit correction evidence')
    result = []
    for ref, a in sorted(by_ref.items()):
        identity, e = identities[ref], corrections[ref]
        if any(e[k] != v for k, v in identity.items()):
            raise ValueError('Correction identity or side mismatch: ' + ref)
        side = identity.get('side', 'Top')
        for key in ('datumSource', 'orientationSource'):
            s = e[key]
            if not isinstance(s, str) or not 1 <= len(s.strip()) <= 500 or len(s) > 500:
                raise ValueError('Missing evidence description: ' + ref)
        dx, dy, da = (e[k] for k in ('offsetXmm', 'offsetYmm', 'angleOffsetDeg'))
        if not all(type(v) in (int, float) and math.isfinite(v) and abs(v) <= limit
                   for v, limit in ((dx, 100), (dy, 100), (da, 360))):
            raise ValueError('Invalid correction number: ' + ref)
        # Canonical unmirrored local axes: X right, Y up. Mirror X for bottom,
        # then rotate CCW, matching footprint-preview.js. The orientation delta
        # is explicitly side-specific in POS angle convention, not mirrored.
        if side == 'Bottom':
            dx = -dx
        k = a['modelRotationDeg'] // 90
        rx, ry = [(dx, dy), (-dy, dx), (-dx, -dy), (dy, -dx)][int(k)]
        result.append({'ref': ref, 'lcsc': e['lcsc'], 'side': side,
                       'candidateXmm': round(a['kiCadXmm'] + rx, 6),
                       'candidateYmm': round(a['kiCadYmm'] + ry, 6),
                       'candidateRotationDeg': (a['modelRotationDeg'] + da) % 360,
                       'correction': e})
    return {'format': ('pcbwb-detached-assembly-correction-review' if detached else
                       'pcbwb-assembly-correction-review'), 'version': 1,
            'coordinateFrame': 'KiCad POS absolute X right Y up; Gerber origin not checked',
            'boardSha256': anchor['boardSha256'], 'revisionSha256': revision,
            'bomSha256': digest(bom), 'placements': result, 'sourceAuthenticated': False,
            **({'placementSha256': digest(placement), 'sideSpecificAngleOffset': True} if detached else {}),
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


def detached_audited_inputs(bundle):
    """Re-run the existing independent audit; never trust a supplied audit JSON."""
    root = pathlib.Path(__file__).resolve().parent.parent
    with tempfile.TemporaryDirectory(prefix='pcbwb-detached-correction-') as name:
        output = pathlib.Path(name)
        raw = subprocess.check_output(
            ['node', str(root / 'scripts/detached-assembly-audit.mjs'),
             str(bundle.resolve()), str(output)], cwd=root, timeout=120)
        anchor = json.loads(raw)
        bom = read_bounded(output / 'review-parts.csv')
        placement = read_bounded(output / 'review-placement.csv')
        manifest = {'orderReady': False, 'boardSha256': anchor['boardSha256'],
                    'assemblyReview': {'revisionSha256': anchor['revisionSha256'],
                                       'files': {BOM: anchor['reviewPartsSha256'],
                                                 PLACEMENT: anchor['placementSha256']}}}
        return anchor, manifest, bom, placement


def run_detached(bundle, correction_file):
    correction = read_bounded(correction_file)
    anchor, manifest, bom, placement = detached_audited_inputs(bundle)
    report = candidate(anchor, manifest, bom, placement, json.loads(correction), detached=True)
    return {**report, 'correctionSha256': digest(correction), 'anchorAudit': anchor}


if __name__ == '__main__':
    try:
        if len(sys.argv) == 3 and sys.argv[1] == '--detached-template':
            print(json.dumps(detached_template(*detached_audited_inputs(pathlib.Path(sys.argv[2]))),
                             indent=2, allow_nan=False))
            sys.exit(0)
        if len(sys.argv) == 4 and sys.argv[1] == '--detached':
            print(json.dumps(run_detached(pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3])),
                             indent=2, allow_nan=False))
            sys.exit(0)
        if len(sys.argv) != 3:
            raise ValueError('Usage: python3 -m scripts.workspace_assembly_candidate [--detached] REVIEW_DIRECTORY CORRECTIONS.json | --detached-template REVIEW_DIRECTORY')
        print(json.dumps(run(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])), indent=2, allow_nan=False))
    except (ValueError, KeyError, TypeError, OSError, ArithmeticError, IndexError, csv.Error, subprocess.SubprocessError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
