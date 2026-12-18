"""Generate a separate DNP assembly variant after full common artwork review.

The output is NOT a production package. Physical design and paste are unchanged.
"""
import argparse
import csv
import io
import json
import pathlib
import subprocess
import tempfile
import zipfile

from .assembly_variant import select_variant, unique_object, HEADERS
from .common_artwork_assembly_candidate import review, require, FALSE_FLAGS
from .workspace_assembly_position import digest, read_bounded


def export_variant(archive, corrections, selection, output):
    # Use the unchanged verifier and exporter in a fresh private directory.
    # Do not accept a client-provided corrected table archive.
    with tempfile.TemporaryDirectory(prefix='pcbwb-dnp-') as name:
        full = pathlib.Path(name) / 'full.zip'
        result = review(archive, corrections, verify_origin=True, jlcpcb_review_zip=full)
        manifest = result['jlcpcbTableReview']
        require(all(manifest[k] is False for k in FALSE_FLAGS +
                    ('partIdentityVerified', 'sourceAuthenticated', 'factoryOriginVerified',
                     'stockVerified')), 'Expected review-only manifest')
        with zipfile.ZipFile(full) as z:
            files = {n: z.read(n) for n in manifest['files']}
        require(all(digest(raw) == manifest['files'][n]['sha256']
                    and len(raw) == manifest['files'][n]['bytes'] for n, raw in files.items()),
                'Generated full table digest mismatch')
    original = {n: files[n] for n in HEADERS}
    filtered, excluded = select_variant(result, original, selection)
    files.update(filtered)
    files['assembly-variant.json'] = json.dumps(
        selection, indent=2, allow_nan=False).encode('utf-8')
    files['DO_NOT_ORDER.txt'] += (b'DNP selection changes BOM/CPL only. Copper, footprints, '
                                  b'paste and Gerber are unchanged.\n')
    manifest = {
        **manifest,
        'format': 'pcbwb-common-jlcpcb-variant-review',
        'scope': 'jlcpcb-headers-dnp-selection-review-only',
        'sourceCount': manifest['count'],
        'count': manifest['count'] - len(excluded),
        'excludedRefs': excluded,
        'fullTableSha256': {n: digest(raw) for n, raw in original.items()},
        'physicalDesignChanged': False,
        'pasteAdjusted': False,
        'files': {n: {'sha256': digest(raw), 'bytes': len(raw)} for n, raw in files.items()},
    }
    files['review-manifest.json'] = json.dumps(
        manifest, indent=2, allow_nan=False).encode('utf-8')
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w', compression=zipfile.ZIP_DEFLATED) as z:
        for n, raw in files.items():
            z.writestr(n, raw)
    with output.open('xb') as target:
        target.write(stream.getvalue())
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=pathlib.Path)
    parser.add_argument('corrections', type=pathlib.Path)
    parser.add_argument('selection', type=pathlib.Path)
    parser.add_argument('output', type=pathlib.Path)
    args = parser.parse_args()
    corrections = json.loads(read_bounded(args.corrections), object_pairs_hook=unique_object)
    selection = json.loads(read_bounded(args.selection), object_pairs_hook=unique_object)
    print(json.dumps(export_variant(args.archive, corrections, selection, args.output),
                     indent=2, allow_nan=False))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, ArithmeticError, IndexError,
            csv.Error, zipfile.BadZipFile, subprocess.SubprocessError) as exc:
        raise SystemExit(str(exc))
