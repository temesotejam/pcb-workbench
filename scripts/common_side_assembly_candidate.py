"""Common four-layer side-aware correction review; no production approval."""
import argparse
import csv
import json
import pathlib
import re
from decimal import Decimal
import subprocess

from .workspace_assembly_position import digest, read_bounded
from .workspace_assembly_candidate import (
    detached_audited_inputs, detached_template, candidate,
)

INPUT = 'pcbwb-common-side-assembly-correction-input'
OUTPUT = 'pcbwb-common-side-assembly-correction-review'
BINDINGS = ('commonDocumentSha256', 'footprintsSha256',
            'modelProvenanceSha256', 'reviewManifestSha256', 'modelGerberAuditSha256')


def binding(bundle, anchor):
    """Bind the full common document, not only the projected placement model."""
    raw = read_bounded(bundle / 'model-provenance.json')
    p = json.loads(raw)
    common = digest(read_bounded(bundle / 'common-design.json'))
    gerber = digest(read_bounded(bundle / 'model-gerber-audit.json'))
    if (p.get('format') != 'pcbwb-detached-model-review'
            or type(p.get('version')) is not int or p['version'] != 1
            or any(p.get(k) is not False for k in
                   ('orderReady', 'assemblyVerified', 'sourceModelParityVerified'))
            or any(p.get(k) is not True for k in
                   ('modelGerberGeometryVerified', 'modelDrillInventoryVerified',
                    'modelNetAssignmentsVerified'))
            or p.get('commonDocumentSha256') != common
            or p['inputs'].get('common-design.json') != common
            or p.get('modelGerberAuditSha256') != gerber
            or p['inputs'].get('footprints.json') != anchor['footprintsSha256']
            or p['inputs'].get('model.json') != anchor['revisionSha256']
            or p['inputs'].get('reference-4layer.kicad_pcb') != anchor['boardSha256']
            or p.get('reviewManifestSha256') != anchor['reviewManifestSha256']
            or digest(raw) != anchor['modelProvenanceSha256']):
        raise ValueError('Common assembly review provenance mismatch')
    return {'commonDocumentSha256': common,
            'footprintsSha256': anchor['footprintsSha256'],
            'modelProvenanceSha256': digest(raw),
            'reviewManifestSha256': anchor['reviewManifestSha256'],
            'modelGerberAuditSha256': gerber}


def audit_origin(bundle, anchor, bound):
    """Re-read the actual Gerber profile against the fresh KiCad POS frame.

    Covers only the rectangular absolute (100,-100) model frame.
    Does not repeat the full-stack audit or qualify supplier/factory placement.
    """
    from .mixed_copper_audit import audit_mixed_outline
    from .outline_audit import audit_rectangular_outline

    def checked(name, expected):
        raw = read_bounded(bundle / name)
        if digest(raw) != expected:
            raise ValueError('Origin audit input digest mismatch: ' + name)
        return raw

    manifest = json.loads(checked('manifest.json', bound['reviewManifestSha256']))
    model = json.loads(checked('model.json', anchor['revisionSha256']))
    board = checked('reference-4layer.kicad_pcb', anchor['boardSha256']).decode('utf-8')
    report = json.loads(checked('model-gerber-audit.json', bound['modelGerberAuditSha256']))
    if (manifest.get('format') != 'pcbwb-detached-four-layer-review'
            or manifest.get('orderReady') is not False
            or manifest['inputSha256']['board'] != anchor['boardSha256']
            or report.get('format') != 'pcbwb-detached-model-gerber-audit'
            or report.get('orderReady') is not False
            or report.get('modelGerberGeometryVerified') is not True
            or report.get('modelSha256') != anchor['revisionSha256']
            or report.get('boardSha256') != anchor['boardSha256']
            or report.get('footprintsSha256') != bound['footprintsSha256']
            or report.get('reviewManifestSha256') != bound['reviewManifestSha256']
            or anchor.get('anchorParity') is not True
            or anchor.get('modelAngleParity') is not True):
        raise ValueError('Origin audit provenance mismatch')
    audit = report['audit']
    identity = manifest['layers']['Edge.Cuts']
    name = identity['file']
    if (not isinstance(name, str) or not re.fullmatch(r'[A-Za-z0-9_.-]+', name)
            or pathlib.Path(name).suffix.lower() not in ('.gbr', '.gm1')
            or audit.get('outlineGeometryVerified') is not True
            or audit.get('outlineIdentity') != identity
            or manifest['files'].get(name) != identity['sha256']):
        raise ValueError('Gerber profile identity mismatch')
    plots = bundle / 'plots'
    if not plots.is_dir() or plots.is_symlink():
        raise ValueError('Missing or unsafe Gerber plot directory')
    raw = checked('plots/' + name, identity['sha256'])
    gerber = raw.decode('ascii')
    tags = re.findall(r'TF[.]FileFunction,([^*]+)[*]', gerber)
    if len(tags) != 1 or not re.fullmatch(r'Profile,(?:NP|P)', tags[0]):
        raise ValueError('Expected exactly one Gerber profile function')
    geometry = audit_mixed_outline({k: model['board'][k] for k in ('width', 'height')}, gerber)
    native = audit_rectangular_outline(board, gerber)
    if (geometry != audit['outlineGeometry'] or native != manifest['outlineParity']
            or any(Decimal(geometry[k]) != Decimal(native[k]) for k in ('widthMm', 'heightMm'))
            or geometry['segments'] != native['segments']):
        raise ValueError('Archived and fresh Gerber profile geometry disagree')
    return {'file': 'plots/' + name, 'sha256': digest(raw), 'outlineGeometry': geometry,
            'modelCenterInPosAndGerberMm': [100, -100],
            'coordinateAxes': 'X right, Y up, millimetres',
            'posAndGerberOutlineFrameVerified': True, 'factoryOriginVerified': False}


def review(bundle, evidence=None, *, verify_origin=False, preview_dir=None):
    if preview_dir is not None and (evidence is None or not verify_origin):
        raise ValueError('CSV preview requires explicit corrections and --verify-origin')
    # Reuse the actual independent KiCad POS audit and existing side-aware
    # correction engine, rather than interpreting archived placement rows alone.
    inputs = detached_audited_inputs(bundle)
    bound = binding(bundle, inputs[0])
    if evidence is None:
        if verify_origin:
            raise ValueError('Origin audit requires explicit corrections')
        return {**detached_template(*inputs), **bound, 'format': INPUT}
    if (not isinstance(evidence, dict) or evidence.get('format') != INPUT
            or any(evidence.get(k) != bound[k] for k in BINDINGS)):
        raise ValueError('Correction evidence does not match common review snapshot')
    shared = {k: v for k, v in evidence.items() if k not in BINDINGS}
    shared['format'] = 'pcbwb-detached-assembly-correction-input'
    result = candidate(*inputs, shared, detached=True)
    if verify_origin:
        origin = audit_origin(bundle, inputs[0], bound)
        result.update({'freshGerberOutlineAudit': True, 'gerberOutlineFrame': origin,
                       'coordinateFrame': 'KiCad POS absolute X right Y up; Gerber outline frame checked'})
    report = {**result, **bound, 'format': OUTPUT, 'freshIndependentPosAudit': True,
            'freshIndependentDrc': False, 'freshGerberAudit': False,
            'partIdentityVerified': False, 'stockVerified': False,
            'anchorAudit': inputs[0]}
    if preview_dir is not None:
        from .common_side_jlcpcb_preview import write_preview
        return write_preview(preview_dir, report, inputs[2], inputs[3])
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bundle', type=pathlib.Path)
    parser.add_argument('--corrections', type=pathlib.Path)
    parser.add_argument('--verify-origin', action='store_true', help='Reaudit the actual Gerber profile against model and POS frame')
    parser.add_argument('--jlcpcb-preview-dir', type=pathlib.Path, help='Write review-only BOM/CPL into a new directory; requires --verify-origin and --corrections')
    args = parser.parse_args()
    evidence = None
    if args.corrections is not None:
        evidence = json.loads(read_bounded(args.corrections))
        if not isinstance(evidence, dict):
            raise ValueError('Expected correction object')
    print(json.dumps(review(args.bundle, evidence, verify_origin=args.verify_origin, preview_dir=args.jlcpcb_preview_dir), indent=2, allow_nan=False))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, ArithmeticError,
            IndexError, csv.Error, subprocess.SubprocessError) as exc:
        raise SystemExit(str(exc))
