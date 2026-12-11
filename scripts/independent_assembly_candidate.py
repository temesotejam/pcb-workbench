"""Board-bound assembly evidence for the independent manufacturer-reference path.

No supplier centroid, factory orientation or manufacturing approval is inferred.
Reuses the existing POS audit and correction engine; never modifies the review.
"""
import argparse
import csv
import json
import pathlib
import re
import subprocess
import tempfile

from .workspace_assembly_candidate import candidate, detached_template, catalog_template
from .workspace_assembly_position import BOM, PLACEMENT, digest, read_bounded

INPUT = 'pcbwb-independent-assembly-correction-input'
OUTPUT = 'pcbwb-independent-assembly-correction-review'


def checked_inputs(anchor, bom, placement):
    """Adapt a fresh, fully covered independent audit to the shared engine."""
    if (anchor.get('format') != 'pcbwb-independent-review-anchor-audit'
            or type(anchor.get('version')) is not int or anchor['version'] != 1
            or anchor.get('scope') != 'model-anchor-and-angle-only-not-jlcpcb-cpl'
            or any(anchor.get(k) is not False for k in
                   ('orderReady', 'sourceAuthenticated', 'drcRerun', 'centroidVerified',
                    'rotationVerified', 'assemblyVerified'))
            or any(anchor.get(k) is not True for k in
                   ('anchorParity', 'modelAngleParity', 'reviewPartsPlacementParity'))
            or any(not isinstance(anchor.get(k), str) or not re.fullmatch(r'[0-9a-f]{64}', anchor[k])
                   for k in ('boardSha256', 'revisionSha256', 'reviewManifestSha256',
                             'workspaceSha256', 'catalogSha256'))
            or anchor.get('reviewPartsSha256') != digest(bom)
            or anchor.get('placementSha256') != digest(placement)
            or not isinstance(anchor.get('placements'), list)
            or not 1 <= len(anchor['placements']) <= 100
            or type(anchor.get('reviewPartsCount')) is not int
            or anchor['reviewPartsCount'] != len(anchor['placements'])
            or any(not isinstance(p, dict) or p.get('side') != 'Top'
                   for p in anchor['placements'])):
        raise ValueError('Complete independent top-SMD anchor audit required')
    shared = {**anchor, 'format': 'pcbwb-detached-review-anchor-audit'}
    manifest = {'orderReady': False, 'boardSha256': anchor['boardSha256'],
                'assemblyReview': {'revisionSha256': anchor['revisionSha256'],
                                   'files': {BOM: digest(bom), PLACEMENT: digest(placement)}}}
    return shared, manifest, bom, placement


def evidence_template(anchor, bom, placement, evidence_catalog=None):
    inputs = checked_inputs(anchor, bom, placement)
    template = (detached_template(*inputs) if evidence_catalog is None
                else catalog_template(*inputs, evidence_catalog))
    return {**template, 'format': INPUT, 'reviewManifestSha256': anchor['reviewManifestSha256']}


def correction_review(anchor, bom, placement, evidence):
    inputs = checked_inputs(anchor, bom, placement)
    if (not isinstance(evidence, dict)
            or evidence.get('format') != INPUT
            or evidence.get('reviewManifestSha256') != anchor['reviewManifestSha256']):
        raise ValueError('Correction evidence does not match the independent review manifest')
    shared = {k: v for k, v in evidence.items() if k != 'reviewManifestSha256'}
    shared['format'] = 'pcbwb-detached-assembly-correction-input'
    report = candidate(*inputs, shared, detached=True)
    # The geometry correction is only an explicit user-evidence calculation.
    return {**report, 'format': OUTPUT,
            'reviewManifestSha256': anchor['reviewManifestSha256'],
            'workspaceSha256': anchor['workspaceSha256'],
            'catalogSha256': anchor['catalogSha256'],
            'footprintsSha256': anchor.get('footprintsSha256'),
            'anchorAudit': anchor}


def export_evidence_catalog(anchor, bom, placement, evidence, existing_catalog=None):
    """Collect explicit, fully validated evidence; reject ambiguous part defaults."""
    report = correction_review(anchor, bom, placement, evidence)
    entries = {}
    identity_keys = ('lcsc', 'manufacturerPart', 'package', 'side')
    if existing_catalog is not None:
        # Validate every existing entry, even those not used by this board.
        evidence_template(anchor, bom, placement, existing_catalog)
        for entry in existing_catalog['entries']:
            entries[tuple(entry[k] for k in identity_keys)] = dict(entry)
    for row in report['placements']:
        entry = {k: v for k, v in row['correction'].items() if k != 'ref'}
        key = tuple(entry[k] for k in identity_keys)
        if key in entries and entries[key] != entry:
            raise ValueError('Conflicting evidence for reusable part identity: ' + entry['lcsc'])
        entries[key] = entry
    catalog = {'format': 'pcbwb-detached-assembly-evidence-catalog', 'version': 1,
               'footprintsSha256': anchor.get('footprintsSha256'),
               'entries': [entries[k] for k in sorted(entries)]}
    # Reuse the consumer's strict schema, snapshot and value checks. Also
    # ensure all per-reference inputs survive the catalog round trip exactly.
    restored = evidence_template(anchor, bom, placement, catalog)
    if {p['ref']: p for p in restored['placements']} != {
            p['ref']: p for p in evidence['placements']}:
        raise ValueError('Evidence catalog round-trip mismatch')
    return catalog


def fresh_inputs(catalog, workspace, review, footprints=None):
    root = pathlib.Path(__file__).resolve().parent.parent
    with tempfile.TemporaryDirectory(prefix='pcbwb-independent-correction-') as name:
        output = pathlib.Path(name) / 'audit'
        args = ['node', str(root / 'scripts/independent-review-anchor-audit.mjs'),
                str(catalog.resolve()), str(workspace.resolve()), str(review.resolve()), str(output)]
        if footprints is not None:
            args.append(str(footprints.resolve()))
        raw = subprocess.check_output(args, cwd=root, timeout=120)
        anchor = json.loads(raw)
        bom, placement = (read_bounded(output / p) for p in (BOM, PLACEMENT))
        if json.loads(read_bounded(output / 'anchor-audit.json')) != anchor:
            raise ValueError('Fresh independent anchor report mismatch')
        return anchor, bom, placement


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('catalog', type=pathlib.Path)
    parser.add_argument('workspace', type=pathlib.Path)
    parser.add_argument('review', type=pathlib.Path)
    parser.add_argument('--footprints', type=pathlib.Path)
    evidence_args = parser.add_mutually_exclusive_group()
    evidence_args.add_argument('--corrections', type=pathlib.Path,
                               help='Explicit board-bound evidence JSON; omit to generate a template')
    evidence_args.add_argument('--evidence-catalog', type=pathlib.Path,
                               help='Prefill template from explicit evidence tied to the exact footprint snapshot')
    evidence_args.add_argument('--export-evidence-catalog', type=pathlib.Path,
                               help='Export reusable part evidence from complete board-bound corrections')
    parser.add_argument('--merge-evidence-catalog', type=pathlib.Path,
                        help='Preserve an existing exact-snapshot catalog when exporting; conflicts fail')
    args = parser.parse_args()
    if args.merge_evidence_catalog is not None and args.export_evidence_catalog is None:
        parser.error('--merge-evidence-catalog requires --export-evidence-catalog')
    try:
        raw = read_bounded(args.corrections) if args.corrections is not None else None
        evidence = json.loads(raw) if raw is not None else None
        inputs = fresh_inputs(args.catalog, args.workspace, args.review, args.footprints)
        if args.evidence_catalog is not None:
            evidence_catalog = json.loads(read_bounded(args.evidence_catalog))
            if not isinstance(evidence_catalog, dict):
                raise ValueError('Evidence catalog must be a JSON object')
            report = evidence_template(*inputs, evidence_catalog)
        elif args.export_evidence_catalog is not None:
            existing = None
            if args.merge_evidence_catalog is not None:
                existing = json.loads(read_bounded(args.merge_evidence_catalog))
                if not isinstance(existing, dict):
                    raise ValueError('Existing evidence catalog must be a JSON object')
            report = export_evidence_catalog(*inputs,
                json.loads(read_bounded(args.export_evidence_catalog)), existing)
        elif raw is None:
            report = evidence_template(*inputs)
        else:
            report = {**correction_review(*inputs, evidence), 'correctionSha256': digest(raw)}
        print(json.dumps(report, indent=2, allow_nan=False))
    except (ValueError, KeyError, TypeError, OSError, ArithmeticError, csv.Error,
            subprocess.SubprocessError) as exc:
        parser.exit(1, str(exc) + '\n')


if __name__ == '__main__':
    main()
