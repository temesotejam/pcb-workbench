"""Isolated JLCPCB review table tests; synthetic parts, not assembly evidence."""
import copy
import csv
import io
import tempfile
import unittest
from pathlib import Path

from scripts.common_side_jlcpcb_preview import (
    BOM_COLUMNS, CPL_COLUMNS, BOM_NAME, CPL_NAME, csv_bytes, preview_files, write_preview,
)
from scripts.workspace_assembly_position import BOM_HEADER, HEADER, digest


class MixedCsvPreviewTests(unittest.TestCase):
    def setUp(self):
        revision = "1" * 64
        parts, anchors, positions = [], [], []
        for ref, code, value, package, side, x, y, angle in (
            ("J1", "C1", "test, connector", "THT", "Top", 92.3, -98.2, 15),
            ("R1", "C2", "test resistor", "0603", "Bottom", 107.7, -102.2, 195),
        ):
            parts.append(["REVIEW_ONLY_DO_NOT_ORDER", revision, ref, code, "TEST", value, package, "1"])
            anchors.append(["REVIEW_ONLY_DO_NOT_ORDER", revision, ref, code, "0", "0", "0", side])
            positions.append(dict(ref=ref, lcsc=code, side=side, candidateXmm=x,
                                  candidateYmm=y, candidateRotationDeg=angle,
                                  correction=dict(ref=ref, lcsc=code, side=side,
                                                  manufacturerPart="TEST", package=package)))
        self.bom = csv_bytes(BOM_HEADER, parts)
        self.placement = csv_bytes(HEADER, anchors)
        self.report = dict(format="pcbwb-common-mixed-four-layer-correction-review",
                           revisionSha256=revision, boardSha256="2"*64, catalogSha256="3"*64,
                           bomSha256=digest(self.bom), placementSha256=digest(self.placement),
                           freshIndependentPosAudit=True, freshGerberOutlineAudit=True,
                           freshIndependentFabricationReview=True, placements=positions,
                           gerberOutlineFrame=dict(posAndGerberOutlineFrameVerified=True,
                              factoryOriginVerified=False, modelCenterInPosAndGerberMm=[100,-100],
                              outlineGeometry=dict(widthMm="40",heightMm="30"),sha256="4"*64))
        self.report.update(dict.fromkeys(("orderReady", "assemblyVerified", "centroidVerified",
                                          "rotationVerified", "partIdentityVerified", "stockVerified",
                                          "sourceAuthenticated", "factoryOriginVerified"), False))

    def preview(self, report=None):
        return preview_files(self.report if report is None else report, self.bom, self.placement,
                             mixed_four=True)

    def test_two_sides_and_hashes(self):
        files, manifest = self.preview()
        bom = list(csv.reader(io.StringIO(files[BOM_NAME].decode())))
        cpl = list(csv.reader(io.StringIO(files[CPL_NAME].decode())))
        self.assertEqual(bom, [BOM_COLUMNS, ["test, connector","J1","THT","C1"],
                              ["test resistor","R1","0603","C2"]])
        self.assertEqual(cpl, [CPL_COLUMNS, ["J1","92.3","-98.2","Top","15"],
                              ["R1","107.7","-102.2","Bottom","195"]])
        self.assertEqual(manifest["referenceCount"], 2)
        self.assertEqual(manifest["outlineSha256"], "4"*64)
        self.assertEqual(manifest["files"], {n:digest(b) for n,b in files.items()
                                            if n != "preview-manifest.json"})

    def test_scope_and_flags(self):
        with self.assertRaises(ValueError):
            preview_files(self.report, self.bom, self.placement)
        for key in ("freshIndependentFabricationReview","freshIndependentPosAudit","freshGerberOutlineAudit",
                    "orderReady","factoryOriginVerified","sourceAuthenticated","centroidVerified"):
            with self.subTest(key=key):
                report = copy.deepcopy(self.report)
                report[key] = not report[key]
                with self.assertRaises(ValueError):
                    self.preview(report)

    def test_bad_reference_side_and_position(self):
        for key, value in (("side","Top"),("ref","R2"),("lcsc","C3"),("candidateXmm",121),
                           ("candidateRotationDeg",360),("candidateYmm",float("nan"))):
            with self.subTest(key=key):
                report = copy.deepcopy(self.report)
                report["placements"][1][key] = value
                with self.assertRaises(ValueError):
                    self.preview(report)

    def test_write_exclusive(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)/"preview"
            manifest = write_preview(dest,self.report,self.bom,self.placement,mixed_four=True)
            snapshot = {p.name:p.read_bytes() for p in dest.iterdir()}
            with self.assertRaises(FileExistsError):
                write_preview(dest,self.report,self.bom,self.placement,mixed_four=True)
            self.assertEqual(snapshot,{p.name:p.read_bytes() for p in dest.iterdir()})
            self.assertFalse(manifest["orderReady"])

    def test_single_four_distinct_scope(self):
        report = copy.deepcopy(self.report)
        report["format"] = "pcbwb-common-single-mount-four-layer-correction-review"
        report["placements"] = report["placements"][1:]
        bom = csv_bytes(BOM_HEADER, list(csv.reader(io.StringIO(self.bom.decode())))[2:])
        placement = csv_bytes(HEADER, list(csv.reader(io.StringIO(self.placement.decode())))[2:])
        report.update(bomSha256=digest(bom), placementSha256=digest(placement))
        files, manifest = preview_files(report,bom,placement,single_four=True)
        self.assertEqual(manifest["format"],"pcbwb-common-single-mount-four-layer-jlcpcb-csv-preview")
        self.assertEqual(manifest["referenceCount"],1)
        self.assertFalse(manifest["orderReady"])
        self.assertEqual(list(csv.reader(io.StringIO(files[CPL_NAME].decode()))),
                         [CPL_COLUMNS,["R1","107.7","-102.2","Bottom","195"]])
        for opts in ({}, {"mixed_four":True}, {"mixed_four":True,"single_four":True}):
            with self.subTest(opts=opts), self.assertRaises(ValueError):
                preview_files(report,bom,placement,**opts)
        for field in ("freshIndependentFabricationReview","freshGerberOutlineAudit",
                      "factoryOriginVerified","centroidVerified","rotationVerified"):
            bad = copy.deepcopy(report)
            bad[field] = not bad[field]
            with self.subTest(field=field), self.assertRaises(ValueError):
                preview_files(bad,bom,placement,single_four=True)

    def test_original_scope_unchanged(self):
        report = copy.deepcopy(self.report)
        report.update(format="pcbwb-common-side-assembly-correction-review",
                      commonDocumentSha256="1"*64,footprintsSha256="5"*64)
        files, manifest = preview_files(report,self.bom,self.placement)
        self.assertEqual(manifest["format"],"pcbwb-common-side-jlcpcb-csv-preview")
        self.assertEqual(manifest["footprintsSha256"],"5"*64)
        self.assertEqual(files[CPL_NAME],self.preview()[0][CPL_NAME])


if __name__ == "__main__":
    unittest.main()
