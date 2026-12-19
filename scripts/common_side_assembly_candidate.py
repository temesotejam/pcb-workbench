"""Common four-layer side-aware correction review; no production approval."""
import argparse
import csv
import json
import pathlib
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


def review(bundle, evidence=None):
    # Reuse the actual independent KiCad POS audit and existing side-aware
    # correction engine, rather than interpreting archived placement rows alone.
    inputs = detached_audited_inputs(bundle)
    bound = binding(bundle, inputs[0])
    if evidence is None:
        return {**detached_template(*inputs), **bound, 'format': INPUT}
    if (not isinstance(evidence, dict) or evidence.get('format') != INPUT
            or any(evidence.get(k) != bound[k] for k in BINDINGS)):
        raise ValueError('Correction evidence does not match common review snapshot')
    shared = {k: v for k, v in evidence.items() if k not in BINDINGS}
    shared['format'] = 'pcbwb-detached-assembly-correction-input'
    result = candidate(*inputs, shared, detached=True)
    return {**result, **bound, 'format': OUTPUT, 'freshIndependentPosAudit': True,
            'freshIndependentDrc': False, 'freshGerberAudit': False,
            'partIdentityVerified': False, 'stockVerified': False,
            'anchorAudit': inputs[0]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bundle', type=pathlib.Path)
    parser.add_argument('--corrections', type=pathlib.Path)
    args = parser.parse_args()
    evidence = None
    if args.corrections is not None:
        evidence = json.loads(read_bounded(args.corrections))
        if not isinstance(evidence, dict):
            raise ValueError('Expected correction object')
    print(json.dumps(review(args.bundle, evidence), indent=2, allow_nan=False))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, ArithmeticError,
            IndexError, csv.Error, subprocess.SubprocessError) as exc:
        raise SystemExit(str(exc))
