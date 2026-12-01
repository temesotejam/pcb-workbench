import unittest

from scripts.check_routed_probe import summarize_findings


def finding(severity="warning", kind="lib_footprint_issues",
            description="The current configuration does not include the footprint library 'tscircuit'"):
    return {"severity": severity, "type": kind, "description": description,
            "items": [{"description": "Footprint U1"}]}


class RoutedProbeFindingsTest(unittest.TestCase):
    def summarize(self, violations=(), unconnected=()):
        return summarize_findings({"violations": list(violations),
                                   "unconnected_items": list(unconnected)})

    def test_clean(self):
        result = self.summarize()
        self.assertTrue(result["clean"])
        self.assertEqual(result["blockingFindings"], 0)

    def test_known_warning_is_visible_not_clean(self):
        warnings = [finding(), finding()]
        result = self.summarize(warnings)
        self.assertEqual(result["missingGeneratedLibraryWarnings"], 2)
        self.assertEqual(result["blockingFindings"], 0)
        self.assertEqual(result["findingDetails"], warnings)
        self.assertFalse(result["clean"])

    def test_other_library_warning_blocks(self):
        result = self.summarize([finding(description="Footprint differs from library")])
        self.assertEqual(result["blockingFindings"], 1)

    def test_other_warning_type_blocks(self):
        self.assertEqual(self.summarize([finding(kind="clearance")])["blockingFindings"], 1)

    def test_error_and_exclusion_block_even_with_known_description(self):
        result = self.summarize([finding("error"), finding("exclusion")])
        self.assertEqual(result["blockingFindings"], 2)
        self.assertEqual(result["errors"], 1)
        self.assertEqual(result["exclusions"], 1)

    def test_unconnected_always_blocks(self):
        self.assertEqual(self.summarize(unconnected=[finding()])["blockingFindings"], 1)

    def test_missing_type_or_unknown_severity_rejected(self):
        for bad in [{"severity": "warning", "description": "x"}, finding("info")]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.summarize([bad])

    def test_mixed_findings_preserved(self):
        violations = [finding(), finding(kind="shorting_items", severity="error")]
        result = self.summarize(violations)
        self.assertEqual(result["blockingFindings"], 1)
        self.assertEqual(result["findingDetails"], violations)
