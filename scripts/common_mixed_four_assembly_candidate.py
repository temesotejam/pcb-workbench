"""Fresh mixed four-layer placement correction review (never a production CPL)."""
import argparse
import csv
import re
import json
import pathlib
import subprocess
import tempfile

from .workspace_assembly_position import digest, read_bounded
from .workspace_assembly_candidate import detached_template, candidate
from .mixed_copper_audit import audit_mixed_outline
from .common_side_jlcpcb_preview import write_preview

INPUT = 'pcbwb-common-mixed-four-layer-correction-input'
OUTPUT = 'pcbwb-common-mixed-four-layer-correction-review'
BOM = 'REVIEW_ONLY-parts.csv'
PLACEMENT = 'REVIEW_ONLY-placement.csv'


def calculate(bundle, evidence=None, *, preview_directory=None):
    """Internal helper for a freshly generated, private review directory."""
    if preview_directory is not None and evidence is None:
        raise ValueError('JLCPCB CSV preview requires explicit corrections')
    manifest = json.loads(read_bounded(bundle / 'review-manifest.json'))
    if (manifest.get('format') != 'pcbwb-common-mixed-four-layer-fabrication-review'
            or manifest.get('version') != 1 or manifest.get('status') != 'review-only'
            or any(manifest.get(k) is not False for k in ('orderReady', 'manufacturingQualified'))
            or manifest.get('drc', {}).get('unconnected') != 0
            or manifest.get('gerber', {}).get('outlineGeometryVerified') is not True
            or manifest.get('netAudit', {}).get('serializedNetAssignmentsVerified') is not True):
        raise ValueError('Fresh mixed four-layer review required')

    def checked(name):
        raw = read_bounded(bundle / name)
        item = manifest['files'][name]
        if item['sha256'] != digest(raw) or item['bytes'] != len(raw):
            raise ValueError('Review file digest mismatch: ' + name)
        return raw

    design, catalog, board, bom, placement, anchor_raw = (
        checked(n) for n in ('design.json', 'catalog.json', 'reference.kicad_pcb',
                             BOM, PLACEMENT, 'REVIEW_ONLY-anchor-audit.json'))
    revision = digest(design)
    anchor = json.loads(anchor_raw)
    a = manifest['assemblyReview']
    if (manifest['commonDocumentSha256'] != revision or manifest['catalogSha256'] != digest(catalog)
            or a['revisionSha256'] != revision or a['scope'] != 'model-datum-only-not-jlcpcb-cpl'
            or a['count'] != anchor['reviewPartsCount']
            or any(a.get(k) is not False for k in
                   ('orderReady', 'centroidVerified', 'rotationVerified', 'assemblyVerified'))
            or anchor['boardSha256'] != digest(board)):
        raise ValueError('Mixed assembly review binding mismatch')
    shared_manifest = {'orderReady': False, 'boardSha256': digest(board),
                       'assemblyReview': {'revisionSha256': revision,
                                          'files': {BOM: digest(bom), PLACEMENT: digest(placement)}}}
    inputs = (anchor, shared_manifest, bom, placement)
    bindings = {'catalogSha256': digest(catalog)}
    if evidence is None:
        return {**detached_template(*inputs), **bindings, 'format': INPUT}
    if (not isinstance(evidence, dict) or evidence.get('format') != INPUT
            or any(evidence.get(k) != v for k, v in bindings.items())):
        raise ValueError('Correction input does not match frozen catalog')
    shared = {k: v for k, v in evidence.items() if k not in bindings}
    shared['format'] = 'pcbwb-detached-assembly-correction-input'
    result = candidate(*inputs, shared, detached=True)
    # Same rectangular frame as the independently audited mixed board.
    # Bound candidate centers, not full body/courtyard geometry.
    dimensions = json.loads(design)['project']['board']
    width, height = dimensions['width'], dimensions['height']
    for p in result['placements']:
        if not (100 - width / 2 <= p['candidateXmm'] <= 100 + width / 2
                and -100 - height / 2 <= p['candidateYmm'] <= -100 + height / 2):
            raise ValueError('Candidate center outside board: ' + p['ref'])
    report = {**result, **bindings, 'format': OUTPUT, 'freshIndependentPosAudit': True,
              'freshIndependentFabricationReview': True, 'partIdentityVerified': False,
              'stockVerified': False, 'factoryOriginVerified': False,
              'anchorAudit': anchor}
    if preview_directory is not None:
        identity = manifest['gerber']['outlineIdentity']
        name = identity['file']
        if (not isinstance(name, str) or not re.fullmatch(r'reference[A-Za-z0-9_.-]*', name)
                or pathlib.Path(name).suffix.lower() not in ('.gbr', '.gm1')):
            raise ValueError('Invalid Gerber profile identity')
        raw = checked('plots/' + name)
        gerber = raw.decode('ascii')
        tags = re.findall(r'TF\.FileFunction,([^*]+)\*', gerber)
        if (digest(raw) != identity['sha256'] or len(tags) != 1
                or not re.fullmatch(r'Profile,(?:NP|P)', tags[0])):
            raise ValueError('Gerber profile identity mismatch')
        geometry = audit_mixed_outline({'width': width, 'height': height}, gerber)
        if geometry != manifest['gerber']['outlineGeometry']:
            raise ValueError('Fresh Gerber profile geometry mismatch')
        report.update(coordinateFrame='KiCad absolute POS and Gerber outline X right Y up',
                      freshGerberOutlineAudit=True,
                      gerberOutlineFrame={'file': name, 'sha256': digest(raw),
                                          'outlineGeometry': geometry,
                                          'modelCenterInPosAndGerberMm': [100, -100],
                                          'posAndGerberOutlineFrameVerified': True,
                                          'factoryOriginVerified': False})
        report['jlcpcbCsvPreview'] = write_preview(preview_directory, report, bom, placement,
                                                  mixed_four=True)
    return report


def review(design, evidence=None, *, preview_directory=None):
    if preview_directory is not None and evidence is None:
        raise ValueError('JLCPCB CSV preview requires explicit corrections')
    # Always re-admit the design and regenerate DRC, geometry and POS in a
    # private directory; never accept an uploaded manifest as proof of checks.
    root = pathlib.Path(__file__).resolve().parent.parent
    raw = read_bounded(design)
    with tempfile.TemporaryDirectory(prefix='pcbwb-mixed-correction-') as name:
        temp = pathlib.Path(name)
        source = temp / 'input.json'
        source.write_bytes(raw)
        output = temp / 'review'
        subprocess.run(['node', str(root / 'scripts/detached-mixed-four-layer-review.mjs'),
                        str(source), str(output), '--common-frozen', '--parts-review'],
                       cwd=root, check=True, capture_output=True, timeout=180)
        return calculate(output, evidence, preview_directory=preview_directory)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('design', type=pathlib.Path)
    parser.add_argument('--corrections', type=pathlib.Path)
    parser.add_argument('--jlcpcb-preview-dir', type=pathlib.Path,
                        help='Create a new review-only BOM/CPL directory; requires corrections')
    args = parser.parse_args()
    evidence = None
    if args.corrections is not None:
        evidence = json.loads(read_bounded(args.corrections))
        if not isinstance(evidence, dict):
            raise ValueError('Expected correction object')
    print(json.dumps(review(args.design, evidence, preview_directory=args.jlcpcb_preview_dir),
                     indent=2, allow_nan=False))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, ArithmeticError,
            IndexError, csv.Error, subprocess.SubprocessError) as exc:
        raise SystemExit(str(exc))
