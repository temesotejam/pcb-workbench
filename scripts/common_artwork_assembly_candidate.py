"""Review explicit assembly corrections on an existing common filled-board ZIP.

Fresh KiCad POS anchor audit only; no fresh DRC/Gerber, supplier authentication,
centroid qualification or production CPL. No extraction of untrusted paths.
"""
import argparse
import json
import csv
import io
import math
import pathlib
import re
import subprocess
import tempfile
import zipfile

from .workspace_assembly_position import (
    BOM, PLACEMENT, BOM_HEADER, HEADER, audit_detached_files, digest, rows, read_bounded,
)
from .workspace_assembly_candidate import detached_template, candidate

MANIFEST = 'review-manifest.json'
BOARD = 'reference.kicad_pcb'
DESIGN = 'design.json'
AUDIT = 'REVIEW_ONLY-anchor-audit.json'
INPUT = 'pcbwb-common-artwork-assembly-correction-input'
OUTPUT = 'pcbwb-common-artwork-assembly-correction-review'
MAX_TOTAL = 64 * 1024 * 1024
MAX_FILE = 32 * 1024 * 1024
BASE = {BOARD, DESIGN, 'bare.kicad_pcb', 'reference.kicad_dru', 'drc.json',
        'DO_NOT_ORDER.txt', BOM, PLACEMENT, AUDIT}
FALSE_FLAGS = ('centroidVerified', 'rotationVerified', 'assemblyVerified', 'orderReady')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def load_archive(path, *, verify_origin=False, mixed_sides=False):
    require(type(mixed_sides) is bool, 'Explicit boolean mixed-side scope required')
    require(path.is_file() and not path.is_symlink() and 0 < path.stat().st_size <= MAX_TOTAL,
            'Invalid assembly review ZIP')
    with zipfile.ZipFile(path) as z:
        infos = z.infolist()
        names = [i.filename for i in infos]
        require(len(names) == len(set(names)) and len(names) <= 32
                and BASE | {MANIFEST} <= set(names)
                and all(n in BASE | {MANIFEST} or
                        re.fullmatch(r'(plots|legend)/reference[A-Za-z0-9_.-]*', n)
                        for n in names)
                and all(not i.is_dir() and 0 < i.file_size <= MAX_FILE for i in infos)
                and sum(i.file_size for i in infos) <= MAX_TOTAL,
                'Invalid combined assembly ZIP inventory or size')
        raw = z.read(MANIFEST)
        m = json.loads(raw)
        files = m['files']
        a = m['assemblyReview']
        require(m.get('format') == ('pcbwb-common-mixed-four-layer-zoned-silk-parts-review'
                                     if mixed_sides else 'pcbwb-common-zoned-silk-review')
                and type(m.get('version')) is int and m['version'] == 1
                and m.get('scope') == ('filled-board-silk-plot-anchor-review-only'
                                       if mixed_sides else 'filled-board-silk-plot-review-only')
                and m.get('copperLayers') in ((4,) if mixed_sides else (2, 4))
                and (not mixed_sides or m.get('localEvidence') is False)
                and m.get('gerberVerified') is True
                and all(m.get(k) is False for k in
                        ('orderReady', 'assemblyVerified', 'partIdentityVerified',
                         'sourceModelParityVerified', 'silkQualified'))
                and a.get('scope') == 'model-datum-only-not-jlcpcb-cpl'
                and a.get('files') == [BOM, PLACEMENT, AUDIT]
                and all(a.get(k) is False for k in
                        FALSE_FLAGS + ('partIdentityVerified', 'sourceAuthenticityVerified'))
                and a.get('anchorParity') is True and a.get('modelAngleParity') is True
                and type(a.get('count')) is int and 1 <= a['count'] <= 100
                and sum(n.startswith('plots/') for n in names) == (10 if mixed_sides else 9 if m['copperLayers'] == 4 else 7)
                and sum(n.startswith('legend/') for n in names) == 2
                and set(files) == set(names) - {MANIFEST},
                'Unsupported combined assembly review manifest')
        outline_name = None
        if verify_origin:
            identity = m['plotEvidence']['gerber']['outlineIdentity']
            name = identity['file']
            require(isinstance(name, str) and re.fullmatch(r'reference[A-Za-z0-9_.-]*', name)
                    and pathlib.Path(name).suffix.lower() in ('.gbr', '.gm1'),
                    'Invalid Gerber outline identity')
            outline_name = 'plots/' + name
            require(outline_name in files and identity['sha256'] == files[outline_name]['sha256'],
                    'Gerber outline identity mismatch')
        data = {}
        for n, record in files.items():
            b = z.read(n)
            require(type(record.get('bytes')) is int and record['bytes'] == len(b)
                    and record.get('sha256') == digest(b), 'ZIP digest mismatch: ' + n)
            if n in BASE or n == outline_name:
                data[n] = b
    require(a['revisionSha256'] == digest(data[DESIGN])
            and a['boardSha256'] == digest(data[BOARD])
            and m['plotEvidence']['filledBoardSha256'] == a['boardSha256'],
            'Assembly board/revision binding mismatch')
    return m, digest(raw), data


def audit_origin(m, data):
    """Check the actual archived outline against the same model frame as POS.

    The existing POS verifier uses (100+x, -100+y); the existing mixed outline
    verifier independently derives the four Gerber strokes from board dimensions.
    No claim about other layers, supplier centroids or factory coordinate setup.
    """
    from .mixed_copper_audit import audit_mixed_outline
    identity = m['plotEvidence']['gerber']['outlineIdentity']
    name = 'plots/' + identity['file']
    raw = data[name]
    gerber = raw.decode('ascii')
    tags = re.findall(r'TF\.FileFunction,([^*]+)\*', gerber)
    require(len(tags) == 1 and re.fullmatch(r'Profile,(?:NP|P)', tags[0]),
            'Expected exactly one Gerber profile function')
    require(digest(raw) == identity['sha256'], 'Gerber outline digest mismatch')
    board = json.loads(data[DESIGN])['project']['board']
    geometry = audit_mixed_outline({k: board[k] for k in ('width', 'height')}, gerber)
    require(geometry == m['plotEvidence']['gerber']['outlineGeometry'],
            'Archived and fresh outline audits disagree')
    return {'file': name, 'sha256': digest(raw), 'outlineGeometry': geometry,
            'modelCenterInPosAndGerberMm': [100, -100],
            'coordinateAxes': 'X right, Y up, millimetres',
            'posAndGerberOutlineFrameVerified': True,
            'factoryOriginVerified': False}


def checked_inputs(path, *, verify_origin=False, mixed_sides=False):
    m, manifest_hash, data = load_archive(path, verify_origin=verify_origin, mixed_sides=mixed_sides)
    origin = audit_origin(m, data) if verify_origin else None
    a = m['assemblyReview']
    revision = a['revisionSha256']
    bom, placement = data[BOM], data[PLACEMENT]
    parts, positions = rows(bom, BOM_HEADER), rows(placement, HEADER)
    project = json.loads(data[DESIGN])['project']
    components = project['components']
    require(project['schemaVersion'] == (4 if m['copperLayers'] == 4 else 3)
            and len(components) == a['count'] == len(parts) == len(positions)
            and len({c['ref'].upper() for c in components}) == len(components)
            and {c['ref'] for c in components} == set(parts) == set(positions),
            'Design and review reference mismatch')
    for c in components:
        p, pos = parts[c['ref']], positions[c['ref']]
        side = c['pcb'].get('side', 'top')
        require(c['lcsc'] == p['LCSC'] == pos['LCSC']
                and side in (('top', 'bottom') if mixed_sides else ('top',))
                and pos['Model side'] == {'top': 'Top', 'bottom': 'Bottom'}[side]
                and all(float(pos[key]) == c['pcb'][k] for key, k in
                        zip(HEADER[4:7], ('x', 'y', 'rotation'))),
                'Design and review placement mismatch: ' + c['ref'])
    # Reuse existing independent POS verifier; never trust an archived report alone.
    with tempfile.TemporaryDirectory(prefix='pcbwb-common-assembly-') as name:
        root = pathlib.Path(name)
        for n in (BOARD, BOM, PLACEMENT):
            (root / n).write_bytes(data[n])
        fresh = audit_detached_files(root / BOARD, root / BOM, root / PLACEMENT,
                                     revision, a['count'])
    old = json.loads(data[AUDIT])
    keys = ('format', 'version', 'revisionSha256', 'boardSha256', 'placementSha256',
            'reviewPartsSha256', 'reviewPartsCount', 'reviewPartsPlacementParity',
            'anchorParity', 'modelAngleParity', 'placements') + FALSE_FLAGS
    require(all(k in old and old[k] == fresh[k] for k in keys),
            'Archived and fresh anchor audits disagree')
    shared = {'orderReady': False, 'boardSha256': a['boardSha256'],
              'assemblyReview': {'revisionSha256': revision,
                                 'files': {BOM: digest(bom), PLACEMENT: digest(placement)}}}
    return manifest_hash, (fresh, shared, bom, placement), origin


def jlcpcb_review_tables(report, bom, *, mixed_sides=False):
    """Format a freshly framed correction review, without qualifying it."""
    require(type(mixed_sides) is bool
            and report.get('mixedSides', False) is mixed_sides
            and report.get('freshGerberOutlineAudit') is True
            and report.get('freshIndependentPosAudit') is True
            and report['gerberOutlineFrame'].get('posAndGerberOutlineFrameVerified') is True
            and report['gerberOutlineFrame'].get('factoryOriginVerified') is False
            and all(report.get(k) is False for k in FALSE_FLAGS +
                    ('sourceAuthenticated', 'partIdentityVerified'))
            and report['bomSha256'] == digest(bom),
            'Fresh review-only POS and Gerber outline audit required')
    parts = rows(bom, BOM_HEADER)
    placements = report['placements']
    by_ref = {p['ref']: p for p in placements}
    require(len(by_ref) == len(placements) == len(parts)
            and set(by_ref) == set(parts)
            and len({r.upper() for r in parts}) == len(parts),
            'JLCPCB review reference mismatch')

    def table(header, records):
        stream = io.StringIO(newline='')
        writer = csv.writer(stream, lineterminator='\r\n')
        writer.writerow(header)
        writer.writerows(records)
        return stream.getvalue().encode('utf-8')

    def decimal(n, *, angle=False):
        require(type(n) in (int, float) and math.isfinite(n)
                and (0 <= n < 360 if angle else abs(n) <= 10200),
                'Invalid corrected placement number')
        n = round(n, 6)
        if angle:
            n %= 360
        return format(n or 0, '.6f')

    bom_records, cpl_records = [], []
    for ref in sorted(parts):
        p, loc = parts[ref], by_ref[ref]
        require(p['Status'] == 'REVIEW_ONLY_DO_NOT_ORDER'
                and p['Revision SHA-256'] == report['revisionSha256']
                and p['Quantity'] == '1' and p['LCSC'] == loc['lcsc']
                and re.fullmatch(r'C[1-9][0-9]{0,11}', p['LCSC'])
                and loc['side'] in (('Top', 'Bottom') if mixed_sides else ('Top',))
                and all(p[k].strip() and len(p[k]) <= 256
                        and not re.search(r'[\x00-\x1f\x7f]', p[k])
                        and not re.match(r'^\s*[=+@-]', p[k])
                        for k in ('Value', 'Package', 'Manufacturer part')),
                'Unsupported JLCPCB review part: ' + ref)
        bom_records.append([p['Value'], ref, p['Package'], p['LCSC']])
        cpl_records.append([ref, decimal(loc['candidateXmm']),
                            decimal(loc['candidateYmm']), loc['side'],
                            decimal(loc['candidateRotationDeg'], angle=True)])
    return {
        'REVIEW_ONLY-JLCPCB-BOM.csv': table(
            ['Comment', 'Designator', 'Footprint', 'JLCPCB Part #'], bom_records),
        'REVIEW_ONLY-JLCPCB-CPL.csv': table(
            ['Designator', 'Mid X', 'Mid Y', 'Layer', 'Rotation'], cpl_records),
    }


def write_jlcpcb_review_zip(path, report, bom, *, mixed_sides=False):
    files = jlcpcb_review_tables(report, bom, mixed_sides=mixed_sides)
    files['correction-review.json'] = json.dumps(
        report, indent=2, allow_nan=False).encode('utf-8')
    files['DO_NOT_ORDER.txt'] = (
        b'Review only. Part identity, stock, physical centroid, factory rotation, '
        b'assembly process and ordering are NOT qualified. Do not upload for ordering.\n')
    manifest = {
        'format': 'pcbwb-common-jlcpcb-table-review', 'version': 1,
        'scope': 'jlcpcb-headers-review-only',
        'reviewManifestSha256': report['reviewManifestSha256'],
        'revisionSha256': report['revisionSha256'], 'boardSha256': report['boardSha256'],
        'sourceBomSha256': report['bomSha256'],
        'sourcePlacementSha256': report['placementSha256'],
        'count': len(report['placements']), 'coordinateUnits': 'mm',
        **({'mixedSides': True} if mixed_sides else {}),
        'rotationConvention': 'counterclockwise degrees, candidate only',
        'files': {n: {'sha256': digest(b), 'bytes': len(b)} for n, b in files.items()},
        **{k: False for k in FALSE_FLAGS + ('partIdentityVerified', 'sourceAuthenticated',
                                            'factoryOriginVerified', 'stockVerified')},
    }
    files['review-manifest.json'] = json.dumps(
        manifest, indent=2, allow_nan=False).encode('utf-8')
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w', compression=zipfile.ZIP_DEFLATED) as z:
        for name, raw in files.items():
            z.writestr(name, raw)
    # Never replace an existing file (including symlinks).
    with path.open('xb') as target:
        target.write(stream.getvalue())
    return manifest


def review(path, evidence=None, *, verify_origin=False, jlcpcb_review_zip=None, mixed_sides=False):
    require(jlcpcb_review_zip is None or (verify_origin and evidence is not None),
            'JLCPCB review ZIP requires corrections and --verify-origin')
    require(not verify_origin or evidence is not None, 'Origin audit requires explicit corrections')
    manifest_hash, inputs, origin = checked_inputs(path, verify_origin=verify_origin, mixed_sides=mixed_sides)
    if evidence is None:
        return {**detached_template(*inputs), 'format': INPUT,
                'reviewManifestSha256': manifest_hash}
    require(isinstance(evidence, dict) and evidence.get('format') == INPUT
            and evidence.get('reviewManifestSha256') == manifest_hash,
            'Correction evidence is not bound to this combined review manifest')
    shared = {k: v for k, v in evidence.items() if k != 'reviewManifestSha256'}
    shared['format'] = 'pcbwb-detached-assembly-correction-input'
    result = candidate(*inputs, shared, detached=True)
    report = {**result, 'format': OUTPUT, 'reviewManifestSha256': manifest_hash,
            'freshIndependentPosAudit': True, 'freshIndependentDrc': False,
            'freshGerberAudit': False, 'partIdentityVerified': False,
            'anchorAudit': inputs[0],
            **({'mixedSides': True} if mixed_sides else {}),
            **({'coordinateFrame': 'KiCad POS absolute X right Y up; archived Gerber outline matches model frame',
                'freshGerberOutlineAudit': True, 'gerberOutlineFrame': origin} if origin else {})}
    if jlcpcb_review_zip is not None:
        report = {**report, 'jlcpcbTableReview': write_jlcpcb_review_zip(
            jlcpcb_review_zip, report, inputs[2], mixed_sides=mixed_sides)}
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=pathlib.Path)
    parser.add_argument('--corrections', type=pathlib.Path)
    parser.add_argument('--mixed-sides', action='store_true',
                        help='Admit only frozen mixed four-layer zoned silk parts review archives')
    parser.add_argument('--verify-origin', action='store_true',
                        help='Re-audit the archived Gerber outline in the absolute POS coordinate frame')
    parser.add_argument('--jlcpcb-review-zip', type=pathlib.Path,
                        help='Write new review-only JLCPCB-header BOM/CPL ZIP; requires --verify-origin')
    args = parser.parse_args()
    evidence = json.loads(read_bounded(args.corrections)) if args.corrections else None
    print(json.dumps(review(args.archive, evidence, verify_origin=args.verify_origin,
                            jlcpcb_review_zip=args.jlcpcb_review_zip, mixed_sides=args.mixed_sides), indent=2, allow_nan=False))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, ArithmeticError,
            IndexError, csv.Error, zipfile.BadZipFile, subprocess.SubprocessError) as exc:
        raise SystemExit(str(exc))
