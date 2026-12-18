"""Explicit review-only assembly variants: omit DNP parts from BOTH tables.

This is an assembly selection, not an edit to footprints, paste or copper.
Call only on full tables from the existing independent correction review.
"""
import csv
import io
import re

FORMAT = 'pcbwb-common-artwork-assembly-variant-input'
BOM_NAME = 'REVIEW_ONLY-JLCPCB-BOM.csv'
CPL_NAME = 'REVIEW_ONLY-JLCPCB-CPL.csv'
BINDINGS = ('revisionSha256', 'boardSha256', 'reviewManifestSha256')
HEADERS = {
    BOM_NAME: (['Comment', 'Designator', 'Footprint', 'JLCPCB Part #'], 1),
    CPL_NAME: (['Designator', 'Mid X', 'Mid Y', 'Layer', 'Rotation'], 0),
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'Duplicate variant JSON key: ' + key)
        result[key] = value
    return result


def select_variant(report, tables, selection):
    """Validate exact snapshot and reference coverage before filtering either table."""
    require(isinstance(selection, dict)
            and set(selection) == {'format', 'version', 'excludedRefs', *BINDINGS}
            and selection['format'] == FORMAT
            and type(selection['version']) is int and selection['version'] == 1,
            'Invalid assembly variant input')
    require(all(isinstance(selection[k], str)
                and re.fullmatch(r'[0-9a-f]{64}', selection[k])
                and selection[k] == report[k] for k in BINDINGS),
            'Assembly variant snapshot mismatch')
    refs = [p['ref'] for p in report['placements']]
    require(1 <= len(refs) <= 100 and len({r.upper() for r in refs}) == len(refs),
            'Invalid full placement references')
    excluded = selection['excludedRefs']
    require(isinstance(excluded, list) and 0 < len(excluded) < len(refs)
            and all(isinstance(r, str) and r in refs for r in excluded)
            and len(set(excluded)) == len(excluded),
            'DNP selection must name distinct existing references and retain at least one')
    omitted = set(excluded)
    require(set(tables) == set(HEADERS), 'Unexpected full assembly tables')
    result = {}
    for name, (header, ref_index) in HEADERS.items():
        reader = csv.reader(io.StringIO(tables[name].decode('utf-8'), newline=''), strict=True)
        require(next(reader, None) == header, 'Unexpected full assembly table header')
        rows = list(reader)
        require(all(len(row) == len(header) for row in rows)
                and len(rows) == len(refs)
                and {row[ref_index] for row in rows} == set(refs),
                'Full assembly table reference mismatch')
        output = io.StringIO(newline='')
        writer = csv.writer(output, lineterminator='\r\n')
        writer.writerow(header)
        writer.writerows(row for row in rows if row[ref_index] not in omitted)
        result[name] = output.getvalue().encode('utf-8')
    return result, sorted(omitted)
