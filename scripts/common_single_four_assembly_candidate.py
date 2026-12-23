"""Fresh single-mount four-layer placement correction and CSV review only."""
import argparse
import csv
import io
import json
import pathlib
import re
import zipfile

from .manufacturing_server import common_single_four_parts_review, Rejected
from .mixed_copper_audit import audit_mixed_outline
from .workspace_assembly_candidate import detached_template, candidate
from .workspace_assembly_position import digest, read_bounded
from .common_side_jlcpcb_preview import write_preview

INPUT = 'pcbwb-common-single-mount-four-layer-correction-input'
OUTPUT = 'pcbwb-common-single-mount-four-layer-correction-review'
BOM = 'REVIEW_ONLY-parts.csv'
PLACEMENT = 'REVIEW_ONLY-placement.csv'


def _calculate_fresh_parts(body, evidence=None, *, preview_directory=None):
    """Internal only: body must come from fresh common_single_four_parts_review."""
    if preview_directory is not None and evidence is None:
        raise ValueError('CSV preview requires explicit corrections')
    with zipfile.ZipFile(io.BytesIO(body)) as archive:
        manifest = json.loads(archive.read('review-manifest.json'))
        if (manifest.get('format') != 'pcbwb-common-single-mount-four-layer-parts-review'
                or manifest.get('status') != 'review-only'
                or manifest.get('independentDrcExecuted') is not True
                or any(manifest.get(k) is not False for k in ('orderReady', 'manufacturingQualified'))
                or manifest['drc']['errors'] != 0 or manifest['drc']['unconnected'] != 0
                or manifest['netAudit']['serializedNetAssignmentsVerified'] is not True
                or manifest['gerber']['mountClass'] not in ('smd-only', 'tht-only')
                or manifest['gerber']['outlineGeometryVerified'] is not True):
            raise ValueError('Fresh single-mount four-layer parts review required')

        def checked(name):
            raw = archive.read(name)
            record = manifest['files'][name]
            if digest(raw) != record['sha256'] or len(raw) != record['bytes']:
                raise ValueError('Review digest mismatch: ' + name)
            return raw

        design, board, bom, placement, anchor_bytes = (
            checked(n) for n in ('design.json', 'reference.kicad_pcb', BOM,
                                 PLACEMENT, 'REVIEW_ONLY-anchor-audit.json'))
        revision = digest(design)
        anchor = json.loads(anchor_bytes)
        assembly = manifest['assemblyReview']
        if (manifest['documentSha256'] != revision or manifest['boardSha256'] != digest(board)
                or assembly['revisionSha256'] != revision
                or assembly['scope'] != 'model-datum-only-not-jlcpcb-cpl'
                or assembly['count'] != anchor['reviewPartsCount']
                or any(assembly.get(k) is not False for k in
                       ('orderReady', 'centroidVerified', 'rotationVerified', 'assemblyVerified'))):
            raise ValueError('Single-mount assembly binding mismatch')
        shared_manifest = {'orderReady': False, 'boardSha256': digest(board),
                           'assemblyReview': {'revisionSha256': revision,
                                              'files': {BOM: digest(bom), PLACEMENT: digest(placement)}}}
        inputs = (anchor, shared_manifest, bom, placement)
        bindings = {'catalogSha256': manifest['catalogSha256'],
                    'bomSha256': digest(bom), 'placementSha256': digest(placement)}
        if evidence is None:
            return {**detached_template(*inputs), **bindings, 'format': INPUT}
        if (not isinstance(evidence, dict) or evidence.get('format') != INPUT
                or any(evidence.get(k) != v for k, v in bindings.items())):
            raise ValueError('Correction input does not match frozen single-mount parts')
        shared = {k: v for k, v in evidence.items() if k not in bindings}
        shared['format'] = 'pcbwb-detached-assembly-correction-input'
        result = candidate(*inputs, shared, detached=True)
        dimensions = json.loads(design)['project']['board']
        width, height = dimensions['width'], dimensions['height']
        for pos in result['placements']:
            if not (100 - width / 2 <= pos['candidateXmm'] <= 100 + width / 2
                    and -100 - height / 2 <= pos['candidateYmm'] <= -100 + height / 2):
                raise ValueError('Candidate center outside board: ' + pos['ref'])
        identity = manifest['gerber']['outlineIdentity']
        name = identity['file']
        if (not isinstance(name, str) or not re.fullmatch(r'reference[A-Za-z0-9_.-]*', name)
                or pathlib.Path(name).suffix.lower() not in ('.gbr', '.gm1')):
            raise ValueError('Invalid Gerber profile identity')
        raw = checked('plots/' + name)
        gerber = raw.decode('ascii')
        tags = re.findall(r'TF[.]FileFunction,([^*]+)[*]', gerber)
        if (digest(raw) != identity['sha256'] or len(tags) != 1
                or not re.fullmatch(r'Profile,(?:NP|P)', tags[0])):
            raise ValueError('Gerber profile identity mismatch')
        geometry = audit_mixed_outline({'width': width, 'height': height}, gerber)
        if geometry != manifest['gerber']['outlineGeometry']:
            raise ValueError('Fresh Gerber profile geometry mismatch')
        report = {**result, **bindings, 'format': OUTPUT, 'freshIndependentPosAudit': True,
                  'freshIndependentFabricationReview': True, 'freshGerberOutlineAudit': True,
                  'partIdentityVerified': False, 'stockVerified': False,
                  'factoryOriginVerified': False, 'anchorAudit': anchor,
                  'coordinateFrame': 'KiCad absolute POS and Gerber outline X right Y up',
                  'gerberOutlineFrame': {'file': name, 'sha256': digest(raw),
                      'outlineGeometry': geometry, 'modelCenterInPosAndGerberMm': [100, -100],
                      'posAndGerberOutlineFrameVerified': True, 'factoryOriginVerified': False}}
        if preview_directory is not None:
            report['jlcpcbCsvPreview'] = write_preview(preview_directory, report, bom, placement,
                                                      single_four=True)
        return report


def review(design, evidence=None, *, preview_directory=None):
    """Regenerate independent fabrication and POS from the design, never an uploaded ZIP."""
    if preview_directory is not None and evidence is None:
        raise ValueError('CSV preview requires explicit corrections')
    raw = read_bounded(design)
    body = common_single_four_parts_review(raw)
    return _calculate_fresh_parts(body, evidence, preview_directory=preview_directory)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('design', type=pathlib.Path)
    parser.add_argument('--corrections', type=pathlib.Path)
    parser.add_argument('--jlcpcb-preview-dir', type=pathlib.Path)
    args = parser.parse_args()
    evidence = json.loads(read_bounded(args.corrections)) if args.corrections else None
    if args.corrections is not None and not isinstance(evidence, dict):
        raise ValueError('Expected correction object')
    print(json.dumps(review(args.design, evidence, preview_directory=args.jlcpcb_preview_dir),
                     indent=2, allow_nan=False))


if __name__ == '__main__':
    try:
        main()
    except (Rejected, ValueError, KeyError, TypeError, OSError, ArithmeticError,
            IndexError, csv.Error, zipfile.BadZipFile) as exc:
        raise SystemExit(str(exc))
