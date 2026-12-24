"""Fresh single-mount four-layer placement correction and CSV review only."""
import argparse
import csv
import io
import json
import pathlib
import re
import subprocess
import tempfile
import zipfile

from .manufacturing_server import common_single_four_parts_review, Rejected
from .mixed_copper_audit import audit_mixed_outline
from .workspace_assembly_candidate import detached_template, candidate
from .workspace_assembly_position import digest, read_bounded
from .common_side_jlcpcb_preview import write_preview

INPUT = 'pcbwb-common-single-mount-four-layer-correction-input'
OUTPUT = 'pcbwb-common-single-mount-four-layer-correction-review'
ZONE_INPUT = 'pcbwb-common-single-mount-four-layer-zone-correction-input'
ZONE_OUTPUT = 'pcbwb-common-single-mount-four-layer-zone-correction-review'
SILK_ANCHOR = 'pcbwb-common-single-mount-four-layer-zoned-silk-anchor-template'
SILK_INPUT = 'pcbwb-common-single-mount-four-layer-zoned-silk-correction-input'
SILK_OUTPUT = 'pcbwb-common-single-mount-four-layer-zoned-silk-correction-review'
BOM = 'REVIEW_ONLY-parts.csv'
PLACEMENT = 'REVIEW_ONLY-placement.csv'


def _zone_manifest(manifest, *, silk=False):
    """Adapt only the selected audited zoned parts scope, not bare plots."""
    if type(silk) is not bool:
        raise ValueError('Invalid artwork scope')
    expected = ('pcbwb-common-single-mount-four-layer-zoned-silk-parts-review' if silk
                else 'pcbwb-common-single-mount-four-layer-zone-parts-review')
    if (manifest.get('format') != expected
            or manifest.get('version') != 1
            or manifest.get('scope') != 'filled-board-plot-anchor-review-only'
            or manifest.get('gerberVerified') is not True
            or any(manifest.get(k) is not False for k in
                   ('orderReady', 'assemblyVerified', 'partIdentityVerified',
                    'sourceModelParityVerified', 'localEvidence'))
            or not isinstance(manifest.get('zoneParity'), list)
            or not manifest['zoneParity']
            or any(type(z.get('filledPolygons')) is not int or z['filledPolygons'] < 1
                   for z in manifest['zoneParity'])):
        raise ValueError('Fresh single-mount zoned parts review required')
    plot = manifest['plotEvidence']
    if silk:
        legend = plot.get('silkscreenParity')
        if (manifest.get('silkQualified') is not False
                or type(manifest.get('copperLayers')) is not int or manifest['copperLayers'] != 4
                or not isinstance(legend, dict) or set(legend) != {'Top', 'Bot'}
                or any(not isinstance(row, dict) or row.get('side') != side
                       or row.get('silkQualified') is not False or row.get('orderReady') is not False
                       or type(row.get('strokes')) is not int or row['strokes'] < 0
                       for side, row in legend.items())
                or not any(row['strokes'] for row in legend.values())):
            raise ValueError('Fresh single-mount artwork anchor review required')
    elif 'silkscreenParity' in plot or 'silkQualified' in manifest:
        raise ValueError('Unexpected artwork in zoned parts scope')
    return plot['gerber']


def _calculate_fresh_parts(body, evidence=None, *, preview_directory=None, zoned=False, silk=False,
                           silk_correction=False):
    """Internal only: body must come from the selected fresh independent builder."""
    if type(zoned) is not bool or type(silk) is not bool or (silk and not zoned):
        raise ValueError('Invalid zoned correction scope')
    if type(silk_correction) is not bool or (silk_correction and not silk):
        raise ValueError('Invalid artwork correction scope')
    if silk and not silk_correction and (evidence is not None or preview_directory is not None):
        raise ValueError('Artwork anchor delivery only; correction not enabled')
    if preview_directory is not None and evidence is None:
        raise ValueError('CSV preview requires explicit corrections')
    with zipfile.ZipFile(io.BytesIO(body)) as archive:
        manifest = json.loads(archive.read('review-manifest.json'))
        gerber_audit = _zone_manifest(manifest, silk=silk) if zoned else manifest.get('gerber', {})
        if (not zoned and (manifest.get('format') != 'pcbwb-common-single-mount-four-layer-parts-review'
                or manifest.get('status') != 'review-only'
                or manifest.get('independentDrcExecuted') is not True
                or any(manifest.get(k) is not False for k in ('orderReady', 'manufacturingQualified'))
                or manifest['netAudit']['serializedNetAssignmentsVerified'] is not True)):
            raise ValueError('Fresh single-mount four-layer parts review required')
        if (manifest['drc']['errors'] != 0 or manifest['drc']['unconnected'] != 0
                or gerber_audit['mountClass'] not in ('smd-only', 'tht-only')
                or gerber_audit['outlineGeometryVerified'] is not True):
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
        design_object = json.loads(design)
        if zoned:
            zones = design_object['project']['zones']
            if (not zones or len(zones) != len(manifest['zoneParity'])
                    or manifest['plotEvidence']['filledBoardSha256'] != digest(board)
                    or assembly['boardSha256'] != digest(board)):
                raise ValueError('Filled-board correction binding mismatch')
        elif manifest['documentSha256'] != revision or manifest['boardSha256'] != digest(board):
            raise ValueError('Single-mount assembly binding mismatch')
        if (assembly['revisionSha256'] != revision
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
        input_format = (SILK_INPUT if silk_correction else SILK_ANCHOR if silk
                        else ZONE_INPUT if zoned else INPUT)
        if evidence is None:
            return {**detached_template(*inputs), **bindings, 'format': input_format}
        if (not isinstance(evidence, dict) or evidence.get('format') != input_format
                or any(evidence.get(k) != v for k, v in bindings.items())):
            raise ValueError('Correction input does not match frozen single-mount parts')
        shared = {k: v for k, v in evidence.items() if k not in bindings}
        shared['format'] = 'pcbwb-detached-assembly-correction-input'
        result = candidate(*inputs, shared, detached=True)
        dimensions = design_object['project']['board']
        width, height = dimensions['width'], dimensions['height']
        for pos in result['placements']:
            if not (100 - width / 2 <= pos['candidateXmm'] <= 100 + width / 2
                    and -100 - height / 2 <= pos['candidateYmm'] <= -100 + height / 2):
                raise ValueError('Candidate center outside board: ' + pos['ref'])
        identity = gerber_audit['outlineIdentity']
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
        if geometry != gerber_audit['outlineGeometry']:
            raise ValueError('Fresh Gerber profile geometry mismatch')
        report = {**result, **bindings, 'format': SILK_OUTPUT if silk_correction else ZONE_OUTPUT if zoned else OUTPUT,
                  **({'freshSilkscreenParity': True, 'silkQualified': False} if silk_correction else {}),
                  'freshIndependentPosAudit': True,
                  'freshIndependentFabricationReview': True, 'freshGerberOutlineAudit': True,
                  'partIdentityVerified': False, 'stockVerified': False,
                  'factoryOriginVerified': False, 'anchorAudit': anchor,
                  'coordinateFrame': 'KiCad absolute POS and Gerber outline X right Y up',
                  'gerberOutlineFrame': {'file': name, 'sha256': digest(raw),
                      'outlineGeometry': geometry, 'modelCenterInPosAndGerberMm': [100, -100],
                      'posAndGerberOutlineFrameVerified': True, 'factoryOriginVerified': False}}
        if preview_directory is not None:
            report['jlcpcbCsvPreview'] = write_preview(preview_directory, report, bom, placement,
                                                      single_four=True, zoned=zoned, silk=silk_correction)
        return report


def review(design, evidence=None, *, preview_directory=None, zoned=False, silk=False):
    """Regenerate independent fabrication and POS from the design, never an uploaded ZIP."""
    if preview_directory is not None and evidence is None:
        raise ValueError('CSV preview requires explicit corrections')
    raw = read_bounded(design)
    if type(zoned) is not bool or type(silk) is not bool or (silk and not zoned):
        raise ValueError('Invalid zoned correction scope')
    if zoned:
        root = pathlib.Path(__file__).resolve().parent.parent
        with tempfile.TemporaryDirectory(prefix='pcbwb-single-zone-correction-') as name:
            source = pathlib.Path(name) / 'input.json'
            source.write_bytes(raw)
            output = source.with_name('review.zip')
            subprocess.run(['node', str(root / 'scripts/common-zone-review.mjs'),
                            str(source), str(output), '--four-layer', '--single-mount-four-layer',
                            '--gerbers', '--parts-review', *(['--silk'] if silk else [])], cwd=root, check=True,
                           capture_output=True, timeout=180)
            with output.open('rb') as stream:
                body = stream.read(32 * 1024 * 1024 + 1)
            if not 0 < len(body) <= 32 * 1024 * 1024:
                raise ValueError('Invalid generated zone archive size')
    else:
        body = common_single_four_parts_review(raw)
    return _calculate_fresh_parts(body, evidence, preview_directory=preview_directory, zoned=zoned,
                                  silk=silk, silk_correction=silk)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('design', type=pathlib.Path)
    parser.add_argument('--corrections', type=pathlib.Path)
    parser.add_argument('--zoned', action='store_true', help='Explicit filled single-mount four-layer scope')
    parser.add_argument('--silk', action='store_true', help='Explicit zoned artwork correction scope')
    parser.add_argument('--jlcpcb-preview-dir', type=pathlib.Path)
    args = parser.parse_args()
    evidence = json.loads(read_bounded(args.corrections)) if args.corrections else None
    if args.corrections is not None and not isinstance(evidence, dict):
        raise ValueError('Expected correction object')
    print(json.dumps(review(args.design, evidence, preview_directory=args.jlcpcb_preview_dir, zoned=args.zoned, silk=args.silk),
                     indent=2, allow_nan=False))


if __name__ == '__main__':
    try:
        main()
    except (Rejected, ValueError, KeyError, TypeError, OSError, ArithmeticError,
            IndexError, csv.Error, zipfile.BadZipFile, subprocess.SubprocessError) as exc:
        raise SystemExit(str(exc))
