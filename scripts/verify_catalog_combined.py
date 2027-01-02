"""Independently check a catalog combined review ZIP against its exact source ZIP.

This checks byte identity, recorded hashes and archived BOM/CPL model parity,
not physical design or authenticity.
"""
import argparse
import csv
import hashlib
import io
import json
import re
import sys
import zipfile
from pathlib import Path

if __package__:
    from .catalog_table_semantics import verify_tables
else:
    from catalog_table_semantics import verify_tables

MIB = 1024 * 1024
MANIFEST = 'review-manifest.json'
MARKER = 'DO_NOT_ORDER.txt'
PREFIX = 'fabrication-review/'
BASE = {'REVIEW_ONLY-JLCPCB-BOM.csv', 'REVIEW_ONLY-JLCPCB-CPL.csv',
        'review.json', MARKER, 'evidence/correction.json',
        'evidence/geometry.json', 'evidence/catalog-snapshot.json'}
SIDECAR = 'evidence/tht-supplier-bindings.json'
DENIAL = ('manufacturingQualified', 'archiveAuthenticated', 'freshIndependentPosAudit',
          'freshIndependentDrc', 'freshGerberAudit', 'freshGerberOutlineAudit',
          'supplierAuthenticated', 'stockVerified', 'centroidVerified',
          'rotationQualified', 'assemblyVerified', 'orderReady')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'duplicate JSON key')
        result[key] = value
    return result


def obj(data):
    result = json.loads(data.decode('utf-8'), object_pairs_hook=unique)
    require(isinstance(result, dict), 'expected JSON object')
    return result


def inventory(raw, limit, count):
    require(0 < len(raw) <= limit + MIB, 'archive size limit')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        entries = z.infolist()
        require(0 < len(entries) <= count, 'entry count limit')
        names = [x.filename for x in entries]
        require(len(set(names)) == len(names), 'duplicate ZIP entry')
        require(all(re.fullmatch(r'[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*', n)
                    and not {'.', '..'}.intersection(n.split('/')) for n in names), 'unsafe ZIP path')
        require(all(0 < x.file_size <= limit and not x.is_dir() for x in entries)
                and sum(x.file_size for x in entries) <= limit, 'expanded size limit')
        return {x.filename: z.read(x) for x in entries}


def check_hashes(files, records, excluded):
    require(isinstance(records, dict) and set(records) == set(files) - excluded, 'manifest inventory mismatch')
    for name, record in records.items():
        data = files[name]
        require(record == {'bytes': len(data), 'sha256': digest(data)}, 'file digest mismatch: ' + name)


def verify(combined, source):
    outer = inventory(combined, 49 * MIB, 30)
    inner = inventory(source, 32 * MIB, 18)
    m, original = obj(outer[MANIFEST]), obj(inner[MANIFEST])
    require(m.get('format') == 'pcbwb-shaped-archived-catalog-combined-review'
            and m.get('version') == 1 and m.get('scope') == 'review-only-not-for-order', 'wrong combined format')
    require(all(m.get(k) is False for k in DENIAL), 'combined approval flag')
    require(all(m.get(k) is True for k in ('archiveIntegrityChecked', 'archivedPosEvidenceOnly',
                                            'catalogPlacementIdentityParity')), 'missing review flags')
    require(original.get('format') == 'pcbwb-shaped-plated-fabrication-review'
            and original.get('version') == 1 and original.get('status') == 'review-only'
            and original.get('orderReady') is False and original.get('manufacturingQualified') is False,
            'wrong source format or approval')
    check_hashes(outer, m.get('files'), {MANIFEST})
    check_hashes(inner, original.get('files'), {MANIFEST, MARKER})
    require(b'REVIEW ONLY' in outer[MARKER] and b'REVIEW ONLY' in inner[MARKER], 'missing review marker')
    expected = BASE | {MANIFEST} | {PREFIX + n for n in inner}
    if SIDECAR in outer:
        expected.add(SIDECAR)
    require(set(outer) == expected, 'unexpected combined entry')
    require(all(outer[PREFIX + name] == data for name, data in inner.items()), 'source file byte mismatch')
    require(m.get('sourceArchiveSha256') == digest(source), 'source ZIP digest mismatch')
    for key, name in [('designSha256', 'design.json'), ('boardSha256', 'reference.kicad_pcb'),
                      ('manifestSha256', MANIFEST)]:
        require(m.get(key) == digest(inner[name]), 'source binding mismatch: ' + key)
    for key, name in [('evidenceSha256', 'evidence/correction.json'),
                      ('geometryEvidenceSha256', 'evidence/geometry.json'),
                      ('catalogSnapshotSha256', 'evidence/catalog-snapshot.json')]:
        require(m.get(key) == digest(outer[name]), 'evidence binding mismatch: ' + key)
    require('bindingFileSha256' in m and m['bindingFileSha256'] ==
            (digest(outer[SIDECAR]) if SIDECAR in outer else None), 'THT binding digest mismatch')
    if SIDECAR in outer:
        require(obj(outer[SIDECAR]).get('designSha256') == m['designSha256'], 'stale THT binding')
    outline = original['audit']['gerber']['outlineIdentity']
    require(m.get('outlineSha256') == outline['sha256'] == digest(inner['plots/' + outline['file']]),
            'outline binding mismatch')
    correction = obj(outer['evidence/correction.json'])
    require(all(correction.get(k) == m[k] for k in ('designSha256', 'boardSha256', 'manifestSha256')),
            'correction source binding mismatch')
    semantics = verify_tables(obj(inner['design.json']), obj(outer['evidence/catalog-snapshot.json']),
                              obj(outer[SIDECAR]) if SIDECAR in outer else None, correction,
                              outer['REVIEW_ONLY-JLCPCB-BOM.csv'], outer['REVIEW_ONLY-JLCPCB-CPL.csv'])
    require(m.get('count') == semantics['componentCount'] and m.get('groupCount') == semantics['groupCount'],
            'manifest component or group count mismatch')
    return {**semantics, 'archiveByteParity': True, 'sourceArchiveSha256': digest(source),
            'fileCount': len(outer), 'freshIndependentDrc': False,
            'archiveAuthenticated': False, 'orderReady': False}


def read_bounded(path, limit):
    with Path(path).open('rb') as f:
        data = f.read(limit + 1)
    require(len(data) <= limit, 'input size limit')
    return data


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('combined_zip')
    p.add_argument('source_zip')
    args = p.parse_args()
    try:
        result = verify(read_bounded(args.combined_zip, 50 * MIB), read_bounded(args.source_zip, 33 * MIB))
    except (ValueError, TypeError, KeyError, OSError, RuntimeError, AttributeError, OverflowError,
            csv.Error, zipfile.BadZipFile, NotImplementedError) as e:
        print('Review ZIP verification failed: ' + str(e), file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
