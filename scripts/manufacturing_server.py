"""Single-user same-origin review-only manufacturing service; not a public API."""
import argparse
import base64
import hmac
import csv
from contextlib import contextmanager
import hashlib
import io
import json
import os
import re
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import threading
from socketserver import ThreadingMixIn
from http.server import HTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlsplit
import zipfile

ROOT = Path(__file__).resolve().parents[1]
# The container also starts this file directly, not only via python -m.
if not __package__:
    sys.path.insert(0, str(ROOT))
    __package__ = "scripts"
from .hosted_common_correction import CorrectionSession
from .hosted_shaped_review import package_shaped_review
from .hosted_catalog_verify import verify_upload, MAX_PAIR_BYTES
API = "/api/manufacture"
CAPABILITIES_API = "/api/manufacturing-capabilities"
CATALOG_VERIFY_API = "/api/catalog-combined-verify"
CATALOG_VERIFY_INFO = json.dumps({"service":"pcbwb-catalog-combined-verify-v1","orderReady":False,"maxPairBytes":MAX_PAIR_BYTES}).encode("utf8")
SHAPED_DIAGNOSTIC_API = "/api/shaped-combined-diagnostic"
SHAPED_DIAGNOSTIC_INFO = b'{"service":"pcbwb-shaped-combined-diagnostic-v1","orderReady":false,"copperLayers":[2,4],"diagnosticOnly":true,"serverCatalog":true,"filledZones":false}'
SHAPED_REVIEW_API = "/api/shaped-plated-review"
SHAPED_REVIEW_INFO = b'{"service":"pcbwb-shaped-plated-review-v1","orderReady":false,"copperLayers":[2,4],"shapedPlated":true,"assemblyVerified":false}'
SHAPED_REVIEW_FILENAME = "PCBWB-SHAPED-PLATED-DO-NOT-ORDER.zip"
SHAPED_ASSEMBLY_API = "/api/shaped-plated-assembly-reference"
SHAPED_ASSEMBLY_INFO = b'{"service":"pcbwb-shaped-plated-assembly-reference-v1","orderReady":false,"copperLayers":[2,4],"shapedPlated":true,"assemblyVerified":false,"assemblyReference":true}'
SHAPED_ASSEMBLY_FILENAME = "PCBWB-SHAPED-ASSEMBLY-REFERENCE-DO-NOT-ORDER.zip"
SHAPED_ELECTRICAL_EXPORT_API = "/api/shaped-plated-electrical-export"
SHAPED_ELECTRICAL_EXPORT_INFO = b'{"service":"pcbwb-shaped-plated-electrical-export-v1","orderReady":false,"copperLayers":[2,4],"shapedPlated":true,"assemblyVerified":false,"assemblyReference":true,"singleExportExecution":true,"serverCatalog":true,"filledZones":false}'
SHAPED_ELECTRICAL_EXPORT_FILENAME = "PCBWB-SHAPED-ELECTRICAL-REFERENCE-DO-NOT-ORDER.zip"
SHAPED_THT_EXPORT_API = "/api/shaped-plated-tht-export"
SHAPED_THT_EXPORT_INFO = b'{"service":"pcbwb-shaped-plated-tht-export-v1","orderReady":false,"copperLayers":[2,4],"shapedPlated":true,"assemblyVerified":false,"assemblyReference":true,"singleExportExecution":true,"serverCatalog":true,"filledZones":false,"explicitThtBindings":true}'
SHAPED_THT_EXPORT_FILENAME = "PCBWB-SHAPED-THT-REFERENCE-DO-NOT-ORDER.zip"
SHAPED_ZONE_API = "/api/shaped-plated-zone-plots"
SHAPED_ZONE_INFO = b'{"service":"pcbwb-shaped-plated-zone-plots-v1","orderReady":false,"copperLayers":[2,4],"shapedPlated":true,"filledZones":true,"assemblyVerified":false}'
SHAPED_ZONE_FILENAME = "PCBWB-SHAPED-ZONE-PLOTS-DO-NOT-ORDER.zip"
SHAPED_ZONE_ASSEMBLY_API = "/api/shaped-plated-zone-assembly-reference"
SHAPED_ZONE_ASSEMBLY_INFO = b'{"service":"pcbwb-shaped-plated-zone-assembly-reference-v1","orderReady":false,"copperLayers":[2,4],"shapedPlated":true,"filledZones":true,"assemblyReference":true,"assemblyVerified":false}'
SHAPED_ZONE_ASSEMBLY_FILENAME = "PCBWB-SHAPED-ZONE-ASSEMBLY-REFERENCE-DO-NOT-ORDER.zip"
MIXED_API = "/api/mixed-review-fabrication"
COMMON_API = "/api/common-review-fabrication"
COMMON_SINGLE_FOUR_API = "/api/common-single-mount-four-layer-plots"
COMMON_SINGLE_FOUR_ZONE_PLOT_API = "/api/common-single-mount-four-layer-zone-plots"
COMMON_SINGLE_FOUR_ZONE_PLOT_INFO = b'{"service":"pcbwb-common-single-mount-four-layer-zone-plots-v1","orderReady":false,"copperLayers":4,"gerberLayers":9,"localEvidenceOptIn":false,"assemblyVerified":false,"manifestFiles":16}'
COMMON_SINGLE_FOUR_ZONE_PLOT_FILENAME = "PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-DO-NOT-ORDER.zip"
COMMON_SINGLE_FOUR_ZONED_SILK_API = "/api/common-single-mount-four-layer-zoned-silk-plots"
COMMON_SINGLE_FOUR_ZONED_SILK_INFO = b'{"service":"pcbwb-common-single-mount-four-layer-zoned-silk-plots-v1","orderReady":false,"copperLayers":4,"gerberLayers":11,"localEvidenceOptIn":false,"assemblyVerified":false,"silkQualified":false,"manifestFiles":18}'
COMMON_SINGLE_FOUR_ZONED_SILK_FILENAME = "PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-SILK-DO-NOT-ORDER.zip"
COMMON_SINGLE_FOUR_ZONED_SILK_PARTS_API = "/api/common-single-mount-four-layer-zoned-silk-parts-review"
COMMON_SINGLE_FOUR_ZONED_SILK_PARTS_INFO = b'{"service":"pcbwb-common-single-mount-four-layer-zoned-silk-parts-review-v1","orderReady":false,"copperLayers":4,"gerberLayers":11,"localEvidenceOptIn":false,"assemblyVerified":false,"silkQualified":false,"manifestFiles":21}'
COMMON_SINGLE_FOUR_ZONED_SILK_PARTS_FILENAME = "PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-SILK-PARTS-DO-NOT-ORDER.zip"
COMMON_SINGLE_FOUR_PARTS_API = "/api/common-single-mount-four-layer-parts"
COMMON_SINGLE_FOUR_CORRECTION_API = "/api/common-single-mount-four-layer-correction"
COMMON_SINGLE_FOUR_COMBINED_API = "/api/common-single-mount-four-layer-combined-review"
COMMON_SINGLE_FOUR_COMBINED_FILENAME = "PCBWB-COMMON-SINGLE-FOUR-LAYER-COMBINED-DO-NOT-ORDER.zip"
COMMON_SINGLE_FOUR_COMBINED_INFO = b'{"service":"pcbwb-common-single-mount-four-layer-combined-review-v1","orderReady":false,"copperLayers":4,"assemblyVerified":false,"localEvidenceOptIn":false,"freshReviewRequired":true,"correctionsRequired":true}'
COMMON_SINGLE_FOUR_CORRECTION_FILENAME = "PCBWB-COMMON-SINGLE-FOUR-LAYER-JLCPCB-TABLES-DO-NOT-ORDER.zip"
COMMON_SINGLE_FOUR_CORRECTION_INFO = b'{"service":"pcbwb-common-single-mount-four-layer-correction-v1","orderReady":false,"copperLayers":4,"assemblyVerified":false,"localEvidenceOptIn":false,"freshReviewRequired":true,"correctionsRequired":true}'
COMMON_SINGLE_FOUR_PARTS_FILENAME = "PCBWB-COMMON-SINGLE-FOUR-LAYER-PARTS-DO-NOT-ORDER.zip"
COMMON_SINGLE_FOUR_PARTS_INFO = b'{"service":"pcbwb-common-single-mount-four-layer-parts-v1","orderReady":false,"copperLayers":4,"gerberLayers":9,"assemblyVerified":false,"localEvidenceOptIn":false,"manifestFiles":17}'
COMMON_SINGLE_FOUR_FILENAME = "PCBWB-COMMON-SINGLE-FOUR-LAYER-DO-NOT-ORDER.zip"
COMMON_SINGLE_FOUR_INFO = b'{"service":"pcbwb-common-single-mount-four-layer-plots-v1","orderReady":false,"copperLayers":4,"gerberLayers":9,"assemblyVerified":false,"localEvidenceOptIn":false,"manifestFiles":14}'
COMMON_FILENAME = "PCBWB-COMMON-REVIEW-DO-NOT-ORDER.zip"
COMMON_ZONE_PLOT_API = "/api/common-zone-plots"
COMMON_ZONE_PLOT_FILENAME = "PCBWB-COMMON-ZONED-DO-NOT-ORDER.zip"
COMMON_ZONE_PLOT_INFO = b'{"service":"pcbwb-common-zone-plots-v1","orderReady":false,"copperLayers":2,"gerberLayers":6,"localEvidenceOptIn":true,"assemblyVerified":false,"manifestFiles":13}'
COMMON_ZONE_API = "/api/common-zone-preview"
COMMON_ZONE_INFO = b'{"service":"pcbwb-common-zone-preview-v1","orderReady":false,"copperLayers":2,"previewOnly":true,"localEvidenceOptIn":true}'
COMMON_MIXED_FOUR_ZONED_SILK_PREVIEW_API = "/api/common-mixed-four-layer-zoned-silk-preview"
COMMON_MIXED_FOUR_ZONED_SILK_PREVIEW_INFO = b'{"service":"pcbwb-common-mixed-four-layer-zoned-silk-preview-v1","orderReady":false,"copperLayers":4,"previewOnly":true,"localEvidenceOptIn":false,"silkQualified":false}'
COMMON_MIXED_FOUR_ZONE_API = "/api/common-mixed-four-layer-zone-preview"
COMMON_MIXED_FOUR_ZONE_INFO = b'{"service":"pcbwb-common-mixed-four-layer-zone-preview-v1","orderReady":false,"copperLayers":4,"previewOnly":true,"localEvidenceOptIn":false}'
COMMON_FOUR_ZONE_API = "/api/common-four-layer-zone-preview"
COMMON_FOUR_ZONE_INFO = b'{"service":"pcbwb-common-four-layer-zone-preview-v1","orderReady":false,"copperLayers":4,"previewOnly":true,"localEvidenceOptIn":true}'
COMMON_MIXED_FOUR_ZONE_PLOT_API = "/api/common-mixed-four-layer-zone-plots"
COMMON_MIXED_FOUR_ZONE_PLOT_INFO = b'{"service":"pcbwb-common-mixed-four-layer-zone-plots-v1","orderReady":false,"copperLayers":4,"gerberLayers":9,"localEvidenceOptIn":false,"assemblyVerified":false,"manifestFiles":16}'
COMMON_MIXED_FOUR_ZONE_PLOT_FILENAME = "PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-DO-NOT-ORDER.zip"
COMMON_MIXED_FOUR_ZONED_SILK_API = "/api/common-mixed-four-layer-zoned-silk-plots"
COMMON_MIXED_FOUR_ZONED_SILK_INFO = b'{"service":"pcbwb-common-mixed-four-layer-zoned-silk-plots-v1","orderReady":false,"copperLayers":4,"gerberLayers":11,"localEvidenceOptIn":false,"assemblyVerified":false,"silkQualified":false,"manifestFiles":18}'
COMMON_MIXED_FOUR_ZONED_SILK_FILENAME = "PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-SILK-DO-NOT-ORDER.zip"
COMMON_MIXED_FOUR_ZONED_SILK_PARTS_API = "/api/common-mixed-four-layer-zoned-silk-parts-review"
COMMON_MIXED_FOUR_ZONED_SILK_PARTS_INFO = b'{"service":"pcbwb-common-mixed-four-layer-zoned-silk-parts-review-v1","orderReady":false,"copperLayers":4,"gerberLayers":11,"localEvidenceOptIn":false,"assemblyVerified":false,"silkQualified":false,"manifestFiles":21,"anchorReviewOnly":true}'
COMMON_MIXED_FOUR_ZONED_SILK_PARTS_FILENAME = "PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-SILK-PARTS-DO-NOT-ORDER.zip"
COMMON_FOUR_ZONE_PLOT_API = "/api/common-four-layer-zone-plots"
COMMON_FOUR_ZONE_PLOT_INFO = b'{"service":"pcbwb-common-four-layer-zone-plots-v1","orderReady":false,"copperLayers":4,"gerberLayers":8,"localEvidenceOptIn":true,"assemblyVerified":false,"manifestFiles":15}'
COMMON_FOUR_ZONE_PLOT_FILENAME = "PCBWB-COMMON-FOUR-LAYER-ZONED-DO-NOT-ORDER.zip"
COMMON_ARTWORK_EDIT_API = "/api/common-artwork-edit"
COMMON_ARTWORK_EDIT_INFO = b'{"service":"pcbwb-common-artwork-edit-v1","orderReady":false,"independentDrcExecuted":false,"copperLayers":[2,4],"candidateOnly":true,"localEvidenceOptIn":true}'
COMMON_ZONED_SILK_API = "/api/common-zoned-silk-plots"
COMMON_ZONED_SILK_INFO = b'{"service":"pcbwb-common-zoned-silk-plots-v1","orderReady":false,"copperLayers":[2,4],"localEvidenceOptIn":true,"assemblyVerified":false,"silkQualified":false}'
COMMON_ZONED_SILK_FILENAME = "PCBWB-COMMON-ZONED-SILK-DO-NOT-ORDER.zip"
COMMON_ARTWORK_PARTS_API = "/api/common-artwork-parts-review"
COMMON_ARTWORK_PARTS_INFO = b'{"service":"pcbwb-common-artwork-parts-review-v1","orderReady":false,"copperLayers":[2,4],"localEvidenceOptIn":true,"partsReview":true,"assemblyVerified":false,"correctionsRequired":true}'
COMMON_ARTWORK_PARTS_FILENAME = "PCBWB-COMMON-ARTWORK-PARTS-DO-NOT-ORDER.zip"
COMMON_MIXED_FOUR_ZONED_SILK_CORRECTION_API = "/api/common-mixed-four-layer-zoned-silk-correction"
COMMON_MIXED_FOUR_ZONED_SILK_CORRECTION_INFO = b'{"service":"pcbwb-common-mixed-four-layer-zoned-silk-correction-v1","orderReady":false,"assemblyVerified":false,"mixedSides":true,"requiresLatestPartsSnapshot":true,"snapshotTtlSeconds":3600}'
COMMON_MIXED_FOUR_ZONED_SILK_CORRECTION_FILENAME = "PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-SILK-JLCPCB-TABLES-DO-NOT-ORDER.zip"
COMMON_MIXED_FOUR_ZONED_COMBINED_API = "/api/common-mixed-four-layer-zoned-combined-review"
COMMON_MIXED_FOUR_ZONED_COMBINED_INFO = b'{"service":"pcbwb-common-mixed-four-layer-zoned-combined-review-v1","orderReady":false,"assemblyVerified":false,"mixedSides":true,"requiresLatestPartsSnapshot":true,"snapshotTtlSeconds":3600}'
COMMON_MIXED_FOUR_ZONED_COMBINED_FILENAME = "PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-COMBINED-DO-NOT-ORDER.zip"
COMMON_ARTWORK_CORRECTION_API = "/api/common-artwork-correction"
COMMON_ARTWORK_CORRECTION_INFO = b'{"service":"pcbwb-common-artwork-correction-v1","orderReady":false,"assemblyVerified":false,"requiresLatestPartsSnapshot":true,"snapshotTtlSeconds":3600}'
COMMON_ARTWORK_CORRECTION_FILENAME = "PCBWB-COMMON-JLCPCB-TABLES-DO-NOT-ORDER.zip"
COMMON_ARTWORK_VARIANT_API = "/api/common-artwork-variant"
COMMON_ARTWORK_VARIANT_INFO = b'{"service":"pcbwb-common-artwork-variant-v1","orderReady":false,"assemblyVerified":false,"requiresLatestPartsSnapshot":true,"snapshotTtlSeconds":3600,"pasteAdjusted":false}'
COMMON_ARTWORK_VARIANT_FILENAME = "PCBWB-COMMON-JLCPCB-VARIANT-DO-NOT-ORDER.zip"
LOCAL_THT_API = "/api/local-tht-fabrication-review"
LOCAL_THT_FILENAME = "PCBWB-LOCAL-THT-REVIEW-DO-NOT-ORDER.zip"
LOCAL_THT_INFO = b'{"service":"pcbwb-local-tht-fabrication-review-v1","orderReady":false,"independentDrc":true,"copperLayers":2,"gerberLayers":6,"partsReview":false,"assemblyVerified":false,"sourceAuthenticityVerified":false,"partIdentityVerified":false,"manifestFiles":11}'
LOCAL_THT_FOUR_API = "/api/local-tht-four-layer-fabrication-review"
LOCAL_THT_FOUR_FILENAME = "PCBWB-LOCAL-THT-FOUR-LAYER-REVIEW-DO-NOT-ORDER.zip"
LOCAL_THT_FOUR_INFO = b'{"service":"pcbwb-local-tht-four-layer-fabrication-review-v1","orderReady":false,"independentDrc":true,"copperLayers":4,"gerberLayers":8,"partsReview":false,"assemblyVerified":false,"sourceAuthenticityVerified":false,"partIdentityVerified":false,"manifestFiles":13}'
LOCAL_THT_FOUR_PARTS_API = "/api/local-tht-four-layer-parts-review"
LOCAL_THT_FOUR_PARTS_FILENAME = "PCBWB-LOCAL-THT-FOUR-LAYER-PARTS-DO-NOT-ORDER.zip"
LOCAL_THT_FOUR_PARTS_INFO = b'{"service":"pcbwb-local-tht-four-layer-parts-review-v1","orderReady":false,"independentDrc":true,"copperLayers":4,"gerberLayers":8,"partsReview":true,"assemblyVerified":false,"sourceAuthenticityVerified":false,"partIdentityVerified":false,"manifestFiles":16}'
LOCAL_THT_ZONE_API = "/api/local-tht-zone-plots"
LOCAL_THT_ZONE_FILENAME = "PCBWB-LOCAL-THT-ZONED-DO-NOT-ORDER.zip"
LOCAL_THT_ZONE_INFO = b'{"service":"pcbwb-local-tht-zone-plots-v1","orderReady":false,"copperLayers":2,"gerberLayers":6,"zoneFill":true,"localEvidenceOptIn":false,"partIdentityVerified":false,"assemblyVerified":false,"manifestFiles":13}'
LOCAL_THT_FOUR_ZONE_API = "/api/local-tht-four-layer-zone-plots"
LOCAL_THT_FOUR_ZONE_FILENAME = "PCBWB-LOCAL-THT-FOUR-LAYER-ZONED-DO-NOT-ORDER.zip"
LOCAL_THT_FOUR_ZONE_INFO = b'{"service":"pcbwb-local-tht-four-layer-zone-plots-v1","orderReady":false,"copperLayers":4,"gerberLayers":8,"zoneFill":true,"localEvidenceOptIn":false,"partIdentityVerified":false,"assemblyVerified":false,"manifestFiles":15}'
LOCAL_THT_PARTS_API = "/api/local-tht-parts-review"
LOCAL_THT_PARTS_FILENAME = "PCBWB-LOCAL-THT-PARTS-DO-NOT-ORDER.zip"
LOCAL_THT_PARTS_INFO = b'{"service":"pcbwb-local-tht-parts-review-v1","orderReady":false,"independentDrc":true,"copperLayers":2,"gerberLayers":6,"partsReview":true,"assemblyVerified":false,"sourceAuthenticityVerified":false,"partIdentityVerified":false,"manifestFiles":14}'
COMMON_LOCAL_API = "/api/common-local-evidence-review"
COMMON_LOCAL_FILENAME = "PCBWB-LOCAL-EVIDENCE-REVIEW-DO-NOT-ORDER.zip"
COMMON_LOCAL_INFO = b'{"service":"pcbwb-common-local-evidence-review-v1","orderReady":false,"independentDrc":true,"gerberLayers":6,"partsReview":true,"assemblyVerified":false,"sourceAuthenticityVerified":false,"partIdentityVerified":false,"manifestFiles":14}'
COMMON_INFO = b'{"service":"pcbwb-common-review-fabrication-v1","orderReady":false,"independentDrc":true,"gerberLayers":6,"partsReview":true,"assemblyVerified":false,"manifestFiles":14}'
COMMON_FOUR_ROUTE_API = "/api/common-four-layer-route"
COMMON_FOUR_ROUTE_INFO = b'{"service":"pcbwb-common-four-layer-route-v1","orderReady":false,"independentDrc":false,"copperLayers":4,"candidateOnly":true,"localEvidenceOptIn":true}'
MIXED_ROUTE_API = "/api/mixed-review-route"
MIXED_ROUTE_INFO = b'{"service":"pcbwb-mixed-review-route-v1","orderReady":false,"independentDrc":false,"copperLayers":2,"candidateOnly":true}'
MIXED_PARTS_API = "/api/mixed-review-parts"
MIXED_PARTS_INFO = b'{"service":"pcbwb-mixed-review-parts-v1","orderReady":false,"independentDrc":true,"gerberLayers":6,"assemblyVerified":false,"partsReview":true,"manifestFiles":14}'
MIXED_PARTS_FILENAME = "PCBWB-MIXED-PARTS-REVIEW-DO-NOT-ORDER.zip"
MIXED_PARTS_FILES = {"REVIEW_ONLY-parts.csv", "REVIEW_ONLY-placement.csv", "REVIEW_ONLY-anchor-audit.json"}
MIXED_FILENAME = "PCBWB-MIXED-REVIEW-DO-NOT-ORDER.zip"
MIXED_INFO = b'{"service":"pcbwb-mixed-review-fabrication-v1","orderReady":false,"independentDrc":true,"gerberLayers":6,"assemblyVerified":false}'
REFERENCE_API = "/api/reference-drc"
PLOT_API = "/api/reference-plots"
INDEPENDENT_PROJECT_API = "/api/independent-review-project"
INDEPENDENT_APERTURE_API = "/api/independent-review-apertures"
INDEPENDENT_VIA_API = "/api/independent-review-via-drills"
INDEPENDENT_ANCHOR_API = "/api/independent-review-anchors"
INDEPENDENT_CORRECTION_API = "/api/independent-assembly-correction"
INDEPENDENT_CORRECTION_INFO = b'{"service":"pcbwb-independent-assembly-correction-v1","orderReady":false,"independentDrc":true,"assemblyVerified":false}'
INDEPENDENT_SILK_API = "/api/independent-review-silkscreen"
INDEPENDENT_SILK_FILENAME = "PCBWB-INDEPENDENT-SILKSCREEN-DO-NOT-ORDER.zip"
INDEPENDENT_SILK_INFO = b'{"service":"pcbwb-independent-review-silkscreen-v1","orderReady":false,"independentDrc":true,"apertureParity":true,"conditionalViaDrillParity":true,"assemblyAnchorAudit":true,"assemblyVerified":false,"copperOutlineParity":true,"silkscreenParity":true,"silkQualified":false}'
INDEPENDENT_COPPER_API = "/api/independent-review-copper-outline"
INDEPENDENT_COPPER_FILENAME = "PCBWB-INDEPENDENT-COPPER-OUTLINE-DO-NOT-ORDER.zip"
INDEPENDENT_COPPER_INFO = b'{"service":"pcbwb-independent-review-copper-outline-v1","orderReady":false,"independentDrc":true,"apertureParity":true,"conditionalViaDrillParity":true,"assemblyAnchorAudit":true,"assemblyVerified":false,"copperOutlineParity":true}'
INDEPENDENT_COMBINED_API = "/api/independent-review-combined"
INDEPENDENT_COMBINED_FILENAME = "PCBWB-INDEPENDENT-COMBINED-DO-NOT-ORDER.zip"
INDEPENDENT_COMBINED_INFO = b'{"service":"pcbwb-independent-review-combined-v1","orderReady":false,"independentDrc":true,"apertureParity":true,"conditionalViaDrillParity":true,"assemblyAnchorAudit":true,"assemblyVerified":false}'
INDEPENDENT_ANCHOR_FILENAME = "PCBWB-INDEPENDENT-ANCHORS-DO-NOT-ORDER.zip"
INDEPENDENT_ANCHOR_INFO = b'{"service":"pcbwb-independent-review-anchors-v1","orderReady":false,"independentDrc":true,"assemblyAnchorAudit":true,"assemblyVerified":false}'
INDEPENDENT_VIA_FILENAME = "PCBWB-INDEPENDENT-VIA-DRILLS-DO-NOT-ORDER.zip"
INDEPENDENT_VIA_INFO = b'{"service":"pcbwb-independent-review-via-drills-v1","orderReady":false,"independentDrc":true,"apertureParity":true,"viaDrillParity":true}'
INDEPENDENT_APERTURE_FILENAME = "PCBWB-INDEPENDENT-APERTURES-DO-NOT-ORDER.zip"
INDEPENDENT_APERTURE_INFO = b'{"service":"pcbwb-independent-review-apertures-v1","orderReady":false,"independentDrc":true,"apertureParity":true}'
INDEPENDENT_PROJECT_FILENAME = "PCBWB-INDEPENDENT-VERIFIED-REVIEW-DO-NOT-ORDER.zip"
INDEPENDENT_PROJECT_INFO = b'{"service":"pcbwb-independent-review-project-v1","orderReady":false,"independentDrc":true}'
ROUTE_API = "/api/reference-route"
NATIVE_ROUTE_API = "/api/native-four-layer-route"
NATIVE_PLOT_API = "/api/native-four-layer-plots"
DETACHED_ROUTE_API = "/api/detached-four-layer-route"
DETACHED_ROUTE_INFO = b'{"service":"pcbwb-detached-four-layer-route-v1","orderReady":false,"copperLayers":4,"zoneReservation":false}'
DETACHED_ZONE_API = "/api/detached-zone-preview"
DETACHED_ZONE_INFO = b'{"service":"pcbwb-detached-zone-preview-v1","orderReady":false,"copperLayers":4,"previewOnly":true}'
DETACHED_ZONED_PLOT_API = "/api/detached-zoned-plots"
DETACHED_ZONED_PLOT_FILENAME = "PCBWB-DETACHED-ZONED-DO-NOT-ORDER.zip"
DETACHED_ZONED_PLOT_INFO = b'{"service":"pcbwb-detached-zoned-plots-v1","orderReady":false,"copperLayers":4,"zoneFill":true,"assemblyVerified":false,"assemblyAnchorAudit":true}'
DETACHED_PLOT_API = "/api/detached-side-plots"
DETACHED_PLOT_FILENAME = "PCBWB-DETACHED-SIDE-DO-NOT-ORDER.zip"
COMMON_SIDE_COMBINED_API = "/api/common-side-combined-review"
COMMON_SIDE_COMBINED_FILENAME = "PCBWB-COMMON-SIDE-COMBINED-DO-NOT-ORDER.zip"
COMMON_SIDE_COMBINED_INFO = b'{"service":"pcbwb-common-side-combined-review-v1","orderReady":false,"assemblyVerified":false,"copperLayers":4,"localEvidenceOptIn":true,"templateRequired":true}'
COMMON_SIDE_ASSEMBLY_API = "/api/common-side-assembly-preview"
COMMON_SIDE_ASSEMBLY_FILENAME = "PCBWB-COMMON-SIDE-ASSEMBLY-DO-NOT-ORDER.zip"
COMMON_SIDE_ASSEMBLY_INFO = b'{"service":"pcbwb-common-side-assembly-preview-v1","orderReady":false,"assemblyVerified":false,"copperLayers":4,"localEvidenceOptIn":true,"templateRequired":true}'
COMMON_MIXED_FOUR_API = "/api/common-mixed-four-layer-plots"
COMMON_MIXED_FOUR_ASSEMBLY_API = "/api/common-mixed-four-layer-assembly-preview"
COMMON_MIXED_FOUR_ASSEMBLY_FILENAME = "PCBWB-COMMON-MIXED-FOUR-LAYER-ASSEMBLY-DO-NOT-ORDER.zip"
COMMON_MIXED_FOUR_ASSEMBLY_INFO = b'{"service":"pcbwb-common-mixed-four-layer-assembly-preview-v1","orderReady":false,"assemblyVerified":false,"copperLayers":4,"localEvidenceOptIn":false,"templateRequired":true,"combinedFabrication":true}'
COMMON_MIXED_FOUR_PARTS_API = "/api/common-mixed-four-layer-parts-review"
COMMON_MIXED_FOUR_PARTS_FILENAME = "PCBWB-COMMON-MIXED-FOUR-LAYER-PARTS-DO-NOT-ORDER.zip"
COMMON_MIXED_FOUR_PARTS_INFO = b'{"service":"pcbwb-common-mixed-four-layer-parts-review-v1","orderReady":false,"copperLayers":4,"gerberLayers":9,"partsReview":true,"assemblyVerified":false,"localEvidenceOptIn":false,"manifestFiles":18}'
COMMON_MIXED_FOUR_FILENAME = "PCBWB-COMMON-MIXED-FOUR-LAYER-DO-NOT-ORDER.zip"
COMMON_MIXED_FOUR_INFO = b'{"service":"pcbwb-common-mixed-four-layer-plots-v1","orderReady":false,"copperLayers":4,"gerberLayers":9,"assemblyVerified":false,"localEvidenceOptIn":false}'
COMMON_SIDE_MODEL_PLOT_API = "/api/common-side-model-plots"
COMMON_SIDE_MODEL_PLOT_FILENAME = "PCBWB-COMMON-SIDE-MODEL-DO-NOT-ORDER.zip"
COMMON_SIDE_MODEL_PLOT_INFO = b'{"service":"pcbwb-common-side-model-plots-v1","orderReady":false,"copperLayers":4,"assemblyVerified":false,"modelGerberAudit":true,"localEvidenceOptIn":true}'
DETACHED_MODEL_PLOT_API = "/api/detached-model-plots"
DETACHED_MODEL_PLOT_FILENAME = "PCBWB-DETACHED-MODEL-DO-NOT-ORDER.zip"
DETACHED_MODEL_PLOT_INFO = b'{"service":"pcbwb-detached-model-plots-v1","orderReady":false,"copperLayers":4,"assemblyVerified":false,"assemblyAnchorAudit":true,"modelGerberAudit":true}'
DETACHED_PLOT_INFO = b'{"service":"pcbwb-detached-side-plots-v1","orderReady":false,"copperLayers":4,"assemblyVerified":false,"assemblyAnchorAudit":true}'
NATIVE_PLOT_FILENAME = "PCBWB-FOUR-LAYER-DO-NOT-ORDER.zip"
PLOT_FILENAME = "PCBWB-REFERENCE-PLOTS-DO-NOT-ORDER.zip"
MAX_REPORT = 4 * 1024 * 1024
MAX_INPUT = 2_000_000
MAX_RESULT = 32 * 1024 * 1024
MAX_CONNECTIONS = 8
# deploy/Caddyfile allows 400s until response headers. Reserve time for
# bounded ZIP processing, cleanup and response transport; this is not a hard
# wall-clock guarantee for in-process filesystem or compression operations.
COMMON_SIDE_ASSEMBLY_BUDGET = 330.0
FILES = ("Gerber.zip", "BOM.csv", "CPL.csv", "DO_NOT_ORDER.txt",
         "validation.json", "erc.json", "drc.json")


class BoundedHTTPServer(ThreadingMixIn, HTTPServer):
    """Bound concurrent request threads; never queue unbounded work in Python."""
    request_queue_size = MAX_CONNECTIONS
    daemon_threads = False
    block_on_close = True

    def __init__(self, *args, max_connections=MAX_CONNECTIONS, **kwargs):
        if max_connections < 1:
            raise ValueError("max_connections must be positive")
        self._slots = threading.BoundedSemaphore(max_connections)
        super().__init__(*args, **kwargs)

    def process_request(self, request, client_address):
        if not self._slots.acquire(blocking=False):
            # A trusted proxy should apply connection/rate limits before this.
            # Do not allocate another thread or parse an overloaded connection.
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self._slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._slots.release()


class Rejected(Exception):
    pass


def remaining_budget(deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise Rejected("Manufacturing review deadline exceeded")
    return remaining


def run_stage(command, cwd, env, stdout=subprocess.DEVNULL, *, deadline=None):
    if deadline is not None:
        remaining_budget(deadline)  # Do not start work after expiry.
    with subprocess.Popen(command, cwd=cwd, env=env, stdout=stdout,
                          stderr=subprocess.DEVNULL, start_new_session=True) as proc:
        try:
            # Recalculate after spawn so process startup consumes the budget.
            timeout = 180 if deadline is None else min(180, remaining_budget(deadline))
            result = proc.wait(timeout=timeout)
        except (subprocess.TimeoutExpired, Rejected) as exc:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            proc.wait()
            raise Rejected("Manufacturing stage timed out") from exc
        if deadline is not None:
            remaining_budget(deadline)
        return result


def read_json(path):
    if path.stat().st_size > MAX_RESULT:
        raise Rejected("Diagnostic exceeds size limit")
    return json.loads(path.read_text(encoding="utf-8"))


def audit_gerber_archive(path):
    """Check the delivery archive, not the physical design (KiCad does that)."""
    try:
        with zipfile.ZipFile(path) as archive:
            entries = archive.infolist()
            names = [entry.filename for entry in entries]
            if (not entries or len(names) != len(set(names))
                    or any(entry.is_dir() or '/' in entry.filename or '\\' in entry.filename
                           or entry.filename in ('.', '..') or not entry.file_size for entry in entries)
                    or sum(entry.file_size for entry in entries) > MAX_RESULT):
                raise Rejected("Invalid Gerber archive contents")
            # KiCad can use Protel extensions instead of .gbr. Identify top
            # copper using the X2 file-function attribute.
            top = False
            outline = False
            for name in names:
                lower = name.lower()
                suffix = Path(lower).suffix
                if suffix in ('.gtl', '.gbr'):
                    data = archive.read(name)
                    top |= b'TF.FileFunction,Copper,L1,Top' in data
                if suffix == '.gko' or 'edge_cuts' in lower or 'edge.cuts' in lower:
                    outline = True
            if not top or not outline or archive.testzip() is not None:
                raise Rejected("Missing or corrupt top copper/outline Gerber output")
    except (zipfile.BadZipFile, RuntimeError, NotImplementedError) as exc:
        raise Rejected("Invalid Gerber ZIP") from exc


def manufacturing_input(source):
    """Select a fixed CLI mode; the JS engine still validates all evidence."""
    try:
        doc = json.loads(source)
        if not isinstance(doc, dict):
            raise ValueError()
        if doc.get("format") == "pcbwb-draft-workspace":
            if (set(doc) != {"format", "version", "project", "evidence"}
                    or type(doc["version"]) is not int or doc["version"] != 1
                    or not isinstance(doc["evidence"], list)
                    or not 1 <= len(doc["evidence"]) <= 16):
                raise ValueError()
            mode, project = "--qualified-workspace-json", doc["project"]
        else:
            if "format" in doc or "evidence" in doc or "project" in doc:
                raise ValueError()
            mode, project = "--qualified-project-json", doc
        if (not isinstance(project, dict) or type(project.get("schemaVersion")) is not int
                or project["schemaVersion"] != 1):
            raise ValueError()
        return mode, project
    except (ValueError, UnicodeError, RecursionError):
        raise Rejected("Invalid schema-v1 project or workspace JSON")


def audit_assembly_delivery(draft, source):
    """Require exact source reference parity in each delivered assembly CSV."""
    _, project = manufacturing_input(source)
    parts = project.get("components")
    if not isinstance(parts, list) or not parts:
        raise Rejected("Missing source components")
    refs = [part.get("ref") for part in parts if isinstance(part, dict)]
    if (len(refs) != len(parts) or any(not isinstance(ref, str) or not ref for ref in refs)
            or len(set(refs)) != len(refs)):
        raise Rejected("Invalid source component references")
    for name in ("BOM.csv", "CPL.csv"):
        try:
            with (draft / name).open(encoding="utf-8-sig", newline="") as stream:
                rows = csv.DictReader(stream)
                if not rows.fieldnames or rows.fieldnames.count("Designator") != 1:
                    raise Rejected(name + " missing unique Designator column")
                actual = [row.get("Designator") for row in rows]
        except (UnicodeError, csv.Error) as exc:
            raise Rejected(name + " invalid CSV") from exc
        if len(actual) != len(refs) or set(actual) != set(refs):
            raise Rejected(name + " source reference mismatch")


def stage_diagnostic(path, key, work):
    """Expose bounded, job-local diagnostics, never arbitrary process logs."""
    try:
        values = read_json(path).get(key, [])
        if not isinstance(values, list):
            return ""
        return "; ".join(str(value) for value in values[:10]).replace(str(work), "[job]")[:1500]
    except (OSError, ValueError, TypeError, AttributeError):
        return ""


def bundle(board, source):
    summary = read_json(board / "project.json")
    validation = read_json(board / "validation.json")
    if (summary.get("status") != "draft" or summary.get("orderReady") is not False
            or validation.get("orderReady") is not False):
        raise Rejected("No independently checked draft")
    paths = [board / "draft" / name for name in FILES]
    if any(not p.is_file() or p.is_symlink() or not p.stat().st_size for p in paths):
        raise Rejected("Incomplete draft")
    mode, project = manufacturing_input(source)
    workspace = mode == "--qualified-workspace-json"
    project_source = (json.dumps(project, ensure_ascii=True, separators=(",", ":")).encode("utf-8")
                      if workspace else source)
    if workspace and read_json(board / "imported-project.json") != project:
        raise Rejected("Converted project differs from submitted workspace")
    if sum(p.stat().st_size for p in paths) + len(source) + (len(project_source) if workspace else 0) > MAX_RESULT:
        raise Rejected("Draft exceeds size limit")
    audit_gerber_archive(board / "draft" / "Gerber.zip")
    audit_assembly_delivery(board / "draft", source)
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in paths:
            archive.write(path, path.name)
        archive.writestr("source-project.json", project_source)
        if workspace:
            archive.writestr("source-workspace.json", source)
        archive.writestr("source-sha256.txt", hashlib.sha256(source).hexdigest() + "\n")
    return output.getvalue()


def manufacture(source):
    mode, _ = manufacturing_input(source)
    with tempfile.TemporaryDirectory(prefix="pcbwb-job-") as directory:
        work = Path(directory)
        input_path = work / "input.json"
        input_path.write_bytes(source)
        out = work / "output"
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env.update(PCBWB_PRIVATE_OUTPUT=str(out), PCBWB_ZONE_FILL="1", QT_QPA_PLATFORM="offscreen")
        board = out / "projects" / "native"
        # A browser request explicitly asks for a review-only build. The same
        # exact catalog allowlist, manual two-layer and audited automatic mixed checks as the qualified CLI apply;
        # ordinary passive/manual/zone builds retain the existing routing policy.
        if run_stage(["bun", "run", str(ROOT / "scripts/build.tsx"), mode, str(input_path)],
                     ROOT, env):
            detail = stage_diagnostic(board / "project.json", "errors", work)
            raise Rejected("Design conversion failed (unsupported or incomplete design)" + (": " + detail if detail else ""))
        if run_stage([sys.executable, str(ROOT / "scripts/fabricate.py"), str(out), str(out / "input-projects")],
                     work, env):
            detail = "Independent manufacturing checks failed"
            blockers = stage_diagnostic(board / "validation.json", "blockers", work)
            if blockers:
                detail += ": " + blockers
            raise Rejected(detail)
        return bundle(board, source)


def reference_request(source):
    """Accept only a saved snapshot and optional experimental aperture settings."""
    try:
        request = json.loads(source)
        if not isinstance(request, dict) or set(request) not in (
                {"workspace"}, {"workspace", "settings"}):
            raise ValueError()
        workspace = request["workspace"]
        manufacturing_input(json.dumps(workspace))
        if "settings" in request and not isinstance(request["settings"], dict):
            raise ValueError()
    except (ValueError, UnicodeError, RecursionError):
        raise Rejected("Invalid reference DRC request")
    return request


def reference_inputs(request, work):
    input_path = work / "workspace.json"
    input_path.write_text(json.dumps(request["workspace"], ensure_ascii=True), encoding="utf-8")
    settings_args = []
    if "settings" in request:
        settings = work / "settings.json"
        settings.write_text(json.dumps(request["settings"], ensure_ascii=True), encoding="utf-8")
        settings_args = ["--mask-paste-settings", str(settings)]
    catalog = str(ROOT / "dist/catalog.json")
    footprints = str(ROOT / "dist/footprint-preview.json")
    env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
    env["QT_QPA_PLATFORM"] = "offscreen"
    return settings_args, catalog, str(input_path), footprints, env


def reference_drc(source):
    """Run the existing saved-workspace CLI, with server-owned library inputs."""
    request = reference_request(source)
    with tempfile.TemporaryDirectory(prefix="pcbwb-reference-job-") as directory:
        work = Path(directory)
        settings, catalog, snapshot, footprints, env = reference_inputs(request, work)
        command = ["node", str(ROOT / "scripts/workspace-reference-drc.mjs"), "--saved-workspace",
                   *settings, catalog, snapshot, footprints]
        report_path = work / "report.json"
        with report_path.open("wb") as output:
            if run_stage(command, work, env, stdout=output):
                raise Rejected("Reference DRC failed (unsupported or invalid saved geometry)")
        if not 0 < report_path.stat().st_size <= MAX_REPORT:
            raise Rejected("Reference DRC report outside size limit")
        result = report_path.read_bytes()
        report = json.loads(result)
        if (not isinstance(report, dict)
                or report.get("format") != "pcbwb-saved-workspace-drc-report"
                or report.get("version") != 1
                or report.get("independentDrcExecuted") is not True
                or report.get("geometryReviewed") is not False
                or report.get("orderReady") is not False):
            raise Rejected("Invalid reference DRC report")
        return result


def validate_independent_anchor_delivery(report, manifest, review_bytes, board_bytes, parts, placement):
    """Cross-check the fresh CLI report and the exact delivered review-only tables."""
    from .workspace_assembly_position import audit_review_parts, rows, HEADER, number
    sha = lambda data: hashlib.sha256(data).hexdigest()
    count = report.get("reviewPartsCount") if isinstance(report, dict) else None
    if (not isinstance(report, dict) or report.get("format") != "pcbwb-independent-review-anchor-audit"
            or type(report.get("version")) is not int or report["version"] != 1
            or report.get("scope") != "model-anchor-and-angle-only-not-jlcpcb-cpl"
            or any(report.get(k) is not True for k in ("anchorParity", "modelAngleParity", "reviewPartsPlacementParity"))
            or any(report.get(k) is not False for k in ("sourceAuthenticated", "drcRerun", "centroidVerified",
                                                        "rotationVerified", "assemblyVerified", "orderReady"))
            or manifest.get("findings") != 0 or manifest.get("uncovered") != []
            or manifest.get("processDeclarations", {}).get("allComponentsCovered") is not True
            or report.get("reviewManifestSha256") != sha(review_bytes)
            or report.get("boardSha256") != sha(board_bytes)
            or any(report.get(k) != manifest.get(k) or not isinstance(report.get(k), str)
                   for k in ("workspaceSha256", "catalogSha256", "footprintsSha256"))
            or report.get("reviewPartsSha256") != sha(parts) or report.get("placementSha256") != sha(placement)
            or type(count) is not int or not 1 <= count <= 100
            or not isinstance(report.get("placements"), list) or len(report["placements"]) != count):
        raise Rejected("Invalid independent anchor manifest or hash binding")
    revision = report.get("revisionSha256")
    if not isinstance(revision, str) or len(revision) != 64 or any(c not in "0123456789abcdef" for c in revision):
        raise Rejected("Invalid independent anchor revision")
    try:
        audit_review_parts(parts, placement, revision, count)
        model = rows(placement, HEADER)
        covered = manifest["covered"]
        if (not isinstance(covered, list) or len(covered) != count
                or {p["ref"]: p["lcsc"] for p in covered} != {ref: row["LCSC"] for ref, row in model.items()}):
            raise ValueError("Coverage mismatch")
        seen = set()
        for p in report["placements"]:
            ref = p["ref"]
            row = model[ref]
            if ref in seen or p["side"] != "Top" or row["Model side"] != "Top":
                raise ValueError("Reference or side mismatch")
            seen.add(ref)
            x, y, angle = (number(row[k]) for k in HEADER[4:7])
            keys = ("modelXmm", "modelYmm", "modelRotationDeg", "kiCadXmm", "kiCadYmm", "kiCadRotationDeg")
            if any(type(p[k]) not in (int, float) for k in keys):
                raise ValueError("Non-numeric report position")
            mx, my, ma, kx, ky, ka = (number(p[k]) for k in keys)
            if ((mx, my, ma) != (x, y, angle) or angle not in (0, 90, 180, 270)
                    or abs(kx - (100+x)) > 0.000002 or abs(ky - (y-100)) > 0.000002
                    or min((ka-angle) % 360, (angle-ka) % 360) > 0.000002):
                raise ValueError("Position mismatch")
        if seen != set(model):
            raise ValueError("Missing placement")
    except (ValueError, TypeError, KeyError, UnicodeError, csv.Error) as exc:
        raise Rejected("Independent anchor table or report position mismatch") from exc


def independent_evidence_template(report, manifest, review_bytes, board_bytes, parts, placement):
    """Generate incomplete input from the same validated review, not client evidence."""
    from .independent_assembly_candidate import evidence_template
    validate_independent_anchor_delivery(report, manifest, review_bytes, board_bytes, parts, placement)
    try:
        template = evidence_template(report, parts, placement)
        data = (json.dumps(template, indent=2, allow_nan=False) + "\n").encode("utf8")
    except (ValueError, TypeError, KeyError, UnicodeError, csv.Error) as exc:
        raise Rejected("Independent assembly correction template mismatch") from exc
    if not 0 < len(data) <= 2 * 1024 * 1024:
        raise Rejected("Independent assembly correction template exceeds size limit")
    return data

def independent_project_bundle(review, source, *, apertures=None, via_drills=False, anchors=None, copper_outline=False, silkscreen=False):
    """Package only the fresh CLI's exact reviewed files, with no approval promotion."""
    if silkscreen and not copper_outline:
        raise Rejected("Silkscreen bundle requires copper/outline parity")
    root_names = {"reference.kicad_pcb", "reference.kicad_dru", "reference.kicad_pro",
                  "fp-lib-table", "references.json", "DO_NOT_ORDER.txt", "drc.json"}
    flags = ("sourceAuthenticated", "geometryReviewed", "maskPasteReviewed", "orderReady")
    def inventory(directory, names):
        if directory.is_symlink() or not directory.is_dir() or {p.name for p in directory.iterdir()} != names:
            raise Rejected("Unexpected independent project inventory")
    total = len(source)
    def take(path):
        nonlocal total
        if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= MAX_REPORT:
            raise Rejected("Invalid independent project file")
        data = path.read_bytes()
        total += len(data)
        if total > MAX_RESULT:
            raise Rejected("Independent project exceeds size limit")
        return data
    def review_only(doc):
        return isinstance(doc, dict) and all(doc.get(k) is False for k in flags)
    def sha(data):
        return hashlib.sha256(data).hexdigest()
    inventory(review, root_names | {"manifest.json", "library"})
    payload = {"manifest.json": take(review / "manifest.json")}
    manifest = json.loads(payload["manifest.json"])
    if (not review_only(manifest) or manifest.get("format") != "pcbwb-independent-review-project"
            or type(manifest.get("version")) is not int or manifest["version"] != 1
            or manifest.get("scope") != "portable-review-only"
            or manifest.get("independentDrcExecuted") is not True
            or not isinstance(manifest.get("files"), dict) or set(manifest["files"]) != root_names):
        raise Rejected("Invalid independent project manifest")
    for name in sorted(root_names):
        payload[name] = take(review / name)
        if sha(payload[name]) != manifest["files"][name]:
            raise Rejected("Independent project file hash mismatch")
    drc = json.loads(payload["drc.json"])
    if (not isinstance(drc, dict) or not isinstance(drc.get("violations"), list)
            or not isinstance(drc.get("unconnected_items"), list)
            or type(manifest.get("findings")) is not int
            or manifest["findings"] != len(drc["violations"]) + len(drc["unconnected_items"])):
        raise Rejected("Independent project DRC count mismatch")
    audit = manifest.get("library")
    if (not review_only(audit) or audit.get("format") != "pcbwb-independent-review-library-audit"
            or type(audit.get("version")) is not int or audit["version"] != 1
            or not isinstance(audit.get("parts"), list) or not 1 <= len(audit["parts"]) <= 16):
        raise Rejected("Invalid independent library audit")
    library = review / "library"
    pretty = "PCBWB_Review.pretty"
    inventory(library, {"manifest.json", pretty})
    payload["library/manifest.json"] = take(library / "manifest.json")
    if sha(payload["library/manifest.json"]) != audit.get("manifestSha256"):
        raise Rejected("Independent library manifest hash mismatch")
    names = set()
    for part in audit["parts"]:
        if not isinstance(part, dict):
            raise Rejected("Invalid independent library module")
        name, lcsc = part.get("file"), part.get("lcsc")
        if (not isinstance(lcsc, str) or not lcsc.startswith("C") or not lcsc[1:].isascii()
                or not lcsc[1:].isdigit() or len(lcsc) > 32
                or name != "PCBWB_REVIEW_" + lcsc + ".kicad_mod" or name in names):
            raise Rejected("Invalid independent library module name")
        names.add(name)
    inventory(library / pretty, names)
    for part in audit["parts"]:
        name = part["file"]
        key = "library/" + pretty + "/" + name
        payload[key] = take(library / pretty / name)
        if sha(payload[key]) != part.get("upgradedSha256"):
            raise Rejected("Independent library module hash mismatch")
    aperture_payload = {}
    if (via_drills or copper_outline) and apertures is None:
        raise Rejected("Drill or copper bundle requires aperture plots")
    if apertures is not None:
        layer_names = {"F.Mask": "review.gts", "B.Mask": "review.gbs", "F.Paste": "review.gtp"}
        if copper_outline:
            from .independent_aperture_plots import COPPER_OUTLINE
            layer_names.update({key: "review" + suffix for key, (_, suffix) in COPPER_OUTLINE.items()})
        if silkscreen:
            from .independent_aperture_plots import SILKSCREEN
            layer_names.update({key: "review" + suffix for key, (_, suffix) in SILKSCREEN.items()})
        plot_names = set(layer_names.values()) | {"manifest.json", "DO_NOT_ORDER.txt"}
        if via_drills:
            plot_names.add("review.drl")
        inventory(apertures, plot_names)
        aperture_payload = {name: take(apertures / name) for name in sorted(plot_names)}
        report = json.loads(aperture_payload["manifest.json"])
        declarations = manifest.get("processDeclarations", {})
        pads = declarations.get("coveredPads")
        scope = ("through-via-top-smd-zero-margin-plot-and-drill-parity-only" if via_drills
                 else "via-free-top-smd-zero-margin-plot-parity-only")
        if copper_outline:
            scope = "two-layer-copper-outline-aperture-conditional-drill-parity-only"
        if silkscreen:
            scope = "two-layer-copper-outline-aperture-silkscreen-conditional-drill-parity-only"
        if (not isinstance(report, dict) or
                (report.get("silkscreenParity") is not True or report.get("silkQualified") is not False
                 if silkscreen else "silkscreenParity" in report or "silkQualified" in report) or
                (report.get("copperOutlineParity") is not True if copper_outline else "copperOutlineParity" in report) or
                report.get("scope") != scope or ("drill" in report) != via_drills or
                any(report.get(k) is not False for k in ("maskPasteReviewed", "stencilQualified", "orderReady")) or
                report.get("boardSha256") != sha(payload["reference.kicad_pcb"]) or
                report.get("reviewManifestSha256") != sha(payload["manifest.json"]) or
                manifest["findings"] != 0 or manifest.get("uncovered") != [] or
                declarations.get("allComponentsCovered") is not True or
                type(pads) is not int or pads < 1 or
                not isinstance(report.get("layers"), dict) or set(report["layers"]) != set(layer_names)):
            raise Rejected("Invalid or mismatched independent aperture manifest")
        for key, name in layer_names.items():
            layer = report["layers"][key]
            if (not isinstance(layer, dict) or layer.get("file") != name or
                    layer.get("sha256") != sha(aperture_payload[name]) or
                    (key in ("F.Mask", "B.Mask", "F.Paste") and layer.get("orderReady") is not False)):
                raise Rejected("Independent aperture file hash or metadata mismatch")
            if (copper_outline and key in COPPER_OUTLINE) or (silkscreen and key in SILKSCREEN):
                continue
            if key == "F.Paste":
                if (layer.get("padFlashes") != pads or layer.get("pasteExpansionMm") != 0 or
                        layer.get("stencilQualified") is not False):
                    raise Rejected("Unexpected paste aperture coverage")
            elif (layer.get("side") != ("Top" if key == "F.Mask" else "Bot") or
                    layer.get("padOpenings") != (pads if key == "F.Mask" else 0) or
                    layer.get("viaOpenings") != 0 or layer.get("viaPolicy") != "tented" or
                    layer.get("maskExpansionMm") != 0 or layer.get("maskQualified") is not False):
                raise Rejected("Unexpected mask aperture coverage")
        if via_drills:
            from .independent_aperture_plots import audit_review_drills
            drill = aperture_payload["review.drl"]
            try:
                actual = audit_review_drills(payload["reference.kicad_pcb"].decode("utf8"), drill)
            except (ValueError, UnicodeError) as exc:
                raise Rejected("Independent via drill geometry mismatch") from exc
            expected = {"file": "review.drl", "sha256": sha(drill), **actual}
            record = report.get("drill")
            if (not isinstance(record, dict) or type(record.get("platedViaHoles")) is not int
                    or record.get("platingQualified") is not False or record.get("orderReady") is not False
                    or record != expected):
                raise Rejected("Independent via drill manifest mismatch")
        if copper_outline:
            from .independent_aperture_plots import audit_copper_outline
            try:
                actual = audit_copper_outline(payload["reference.kicad_pcb"].decode("utf8"),
                    {key: aperture_payload[layer_names[key]] for key in COPPER_OUTLINE})
            except (ValueError, UnicodeError) as exc:
                raise Rejected("Independent copper/outline geometry mismatch") from exc
            holes = report["drill"]["platedViaHoles"] if via_drills else 0
            for key, geometry in actual.items():
                name = layer_names[key]
                expected = {"file": name, "sha256": sha(aperture_payload[name]), **geometry}
                if report["layers"][key] != expected:
                    raise Rejected("Independent copper/outline manifest mismatch")
            if (actual["F.Cu"]["padFlashes"] != pads or actual["B.Cu"]["padFlashes"] != 0
                    or any(actual[key]["viaFlashes"] != holes for key in ("F.Cu", "B.Cu"))):
                raise Rejected("Independent copper/outline coverage mismatch")
        if silkscreen:
            from .independent_aperture_plots import audit_review_silkscreen
            try:
                actual = audit_review_silkscreen(payload["reference.kicad_pcb"].decode("utf8"),
                    {key: aperture_payload[layer_names[key]] for key in SILKSCREEN})
            except (ValueError, UnicodeError) as exc:
                raise Rejected("Independent silkscreen geometry mismatch") from exc
            for key, geometry in actual.items():
                name = layer_names[key]
                expected = {"file": name, "sha256": sha(aperture_payload[name]), **geometry}
                record = report["layers"][key]
                if (type(record.get("strokes")) is not int or record.get("silkQualified") is not False
                        or record.get("orderReady") is not False or record != expected):
                    raise Rejected("Independent silkscreen manifest mismatch")
    anchor_payload = {}
    if anchors is not None:
        inventory(anchors, {"REVIEW_ONLY-parts.csv", "REVIEW_ONLY-placement.csv", "anchor-audit.json"})
        anchor_payload = {name: take(anchors / name) for name in
                          ("REVIEW_ONLY-parts.csv", "REVIEW_ONLY-placement.csv", "anchor-audit.json")}
        anchor_payload["assembly-correction-template.json"] = independent_evidence_template(
            json.loads(anchor_payload["anchor-audit.json"]), manifest,
            payload["manifest.json"], payload["reference.kicad_pcb"],
            anchor_payload["REVIEW_ONLY-parts.csv"], anchor_payload["REVIEW_ONLY-placement.csv"])
        total += len(anchor_payload["assembly-correction-template.json"])
        if total > MAX_RESULT:
            raise Rejected("Independent project exceeds size limit")
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in payload.items():
            archive.writestr("review/" + name, data)
        for name, data in aperture_payload.items():
            archive.writestr("apertures/" + name, data)
        for name, data in anchor_payload.items():
            archive.writestr("anchors/" + name, data)
        archive.writestr("source-request.json", source)
    if output.tell() > MAX_RESULT:
        raise Rejected("Independent project ZIP exceeds size limit")
    return output.getvalue()


def independent_review_project(source, *, with_apertures=False, via_drills=False, with_anchors=False, combined=False, copper_outline=False, silkscreen=False):
    """Use server-owned catalog/pads and a new private directory for every request."""
    if silkscreen and not copper_outline:
        raise Rejected("Silkscreen review requires copper/outline parity")
    request = reference_request(source)
    if set(request) != {"workspace"} or request["workspace"].get("format") != "pcbwb-draft-workspace":
        raise Rejected("Independent project requires a saved workspace without custom settings")
    with tempfile.TemporaryDirectory(prefix="pcbwb-independent-hosted-") as directory:
        work = Path(directory)
        _, catalog, snapshot, footprints, env = reference_inputs(request, work)
        review = work / "review"
        command = ["node", str(ROOT / "scripts/workspace-independent-review-project.mjs"),
                   catalog, snapshot, str(review), footprints]
        if run_stage(command, work, env):
            raise Rejected("Independent project generation or DRC failed")
        if combined or copper_outline:
            # Choose the drill branch from the exact generated board, not client hints.
            from .independent_aperture_plots import read_bounded
            from .top_copper_audit import expected_top
            try:
                _, vias, _ = expected_top(read_bounded(review / "reference.kicad_pcb").decode("utf8"))
            except (ValueError, UnicodeError) as exc:
                raise Rejected("Unsupported combined review board geometry") from exc
            via_drills = bool(vias)
            with_apertures = with_anchors = True
        anchors = None
        if with_anchors:
            anchors = work / "anchors"
            command = ["node", str(ROOT / "scripts/independent-review-anchor-audit.mjs"),
                       catalog, snapshot, str(review), str(anchors), footprints]
            # The Node CLI invokes a Python module relative to the repository.
            if run_stage(command, ROOT, env):
                raise Rejected("Independent anchor parity failed (complete zero-finding review required)")
        if with_apertures or via_drills:
            apertures = work / "apertures"
            command = [sys.executable, "-m", "scripts.independent_aperture_plots",
                       str(review), str(apertures)]
            if via_drills:
                command.append("--via-drills")
            if copper_outline:
                command.append("--copper-outline")
            if silkscreen:
                command.append("--silkscreen")
            if run_stage(command, ROOT, env):
                scope = "two-layer tented through-via" if via_drills else "via-free"
                raise Rejected("Independent aperture parity failed (complete " + scope + " zero-finding review required)")
            return independent_project_bundle(review, source, apertures=apertures, via_drills=via_drills, anchors=anchors, copper_outline=copper_outline, silkscreen=silkscreen)
        return independent_project_bundle(review, source, anchors=anchors)


def independent_assembly_correction(source):
    """Rebuild from server-owned inputs; never trust a client-supplied anchor.
    
    KiCad DRC reports can change between runs (e.g. timestamps). Bind the
    submitted evidence to its exact original manifest, compare all other
    manifest fields, and rebind only the manifest hash to the fresh audit.
    The original manifest is not authenticated; the fresh DRC is authoritative.
    """
    from .independent_assembly_candidate import correction_review
    try:
        request = json.loads(source)
        if not isinstance(request, dict) or set(request) != {"workspace", "reviewManifest", "corrections"}:
            raise ValueError("Invalid correction request fields")
        original_text = request["reviewManifest"]
        evidence = request["corrections"]
        if not isinstance(original_text, str) or not isinstance(evidence, dict):
            raise ValueError("Invalid correction request types")
        original_bytes = original_text.encode("utf-8")
        original = json.loads(original_bytes)
        if not isinstance(original, dict) or not isinstance(original.get("files"), dict):
            raise ValueError("Invalid original manifest")
        original_sha = hashlib.sha256(original_bytes).hexdigest()
        if evidence.get("reviewManifestSha256") != original_sha:
            raise ValueError("Correction input manifest hash mismatch")
        drc_sha = original["files"].get("drc.json")
        if (not isinstance(drc_sha, str) or len(drc_sha) != 64
                or any(c not in "0123456789abcdef" for c in drc_sha)):
            raise ValueError("Invalid original DRC digest")
        workspace_source = json.dumps({"workspace": request["workspace"]}, ensure_ascii=True,
                                      allow_nan=False).encode()
        reference_request(workspace_source)
    except (ValueError, TypeError, UnicodeError, RecursionError) as exc:
        raise Rejected("Invalid independent assembly correction request") from exc
    # The ZIP is produced within this call by the existing isolated service,
    # not uploaded by the client. It already validates the fresh anchor tables.
    fresh_bundle = independent_review_anchors(workspace_source)
    try:
        with zipfile.ZipFile(io.BytesIO(fresh_bundle)) as archive:
            fresh = json.loads(archive.read("review/manifest.json"))
            anchor = json.loads(archive.read("anchors/anchor-audit.json"))
            bom = archive.read("anchors/REVIEW_ONLY-parts.csv")
            placement = archive.read("anchors/REVIEW_ONLY-placement.csv")
        def stable_manifest(doc):
            return {**doc, "files": {k: v for k, v in doc["files"].items() if k != "drc.json"}}
        # JSON canonical comparison preserves boolean versus numeric types.
        def canonical(doc):
            return json.dumps(doc, sort_keys=True, separators=(",", ":"), allow_nan=False)
        old_stable, new_stable = stable_manifest(original), stable_manifest(fresh)
        if canonical(old_stable) != canonical(new_stable):
            # Report field names from the trusted fresh manifest, not client values.
            fields = [key for key in sorted(new_stable)
                      if key not in old_stable or canonical(old_stable[key]) != canonical(new_stable[key])]
            if set(old_stable) - set(new_stable):
                fields.append("unexpected fields")
            raise ValueError("Original review differs from fresh design/catalog or board: " + ", ".join(fields))
        rebound = {**evidence, "reviewManifestSha256": anchor["reviewManifestSha256"]}
        report = correction_review(anchor, bom, placement, rebound)
        report.update(inputReviewManifestSha256=original_sha,
                      requestSha256=hashlib.sha256(source).hexdigest(),
                      freshIndependentDrc=True)
        result = json.dumps(report, allow_nan=False).encode()
        if len(result) > MAX_REPORT:
            raise ValueError("Correction review exceeds size limit")
        return result
    except (ValueError, KeyError, TypeError, ArithmeticError, csv.Error, zipfile.BadZipFile,
            RecursionError) as exc:
        raise Rejected("Independent assembly correction mismatch: " + str(exc)) from exc


def independent_review_silkscreen(source):
    """Opt-in combined review including exact front/back legend strokes."""
    return independent_review_project(source, copper_outline=True, silkscreen=True)


def independent_review_copper_outline(source):
    """Opt-in combined review with independently checked outer copper and profile."""
    return independent_review_project(source, copper_outline=True)


def independent_review_combined(source):
    """One fresh DRC board; apertures, conditional drills and anchor review only."""
    return independent_review_project(source, combined=True)


def independent_review_anchors(source):
    return independent_review_project(source, with_anchors=True)


def independent_review_apertures(source):
    return independent_review_project(source, with_apertures=True)


def independent_review_via_drills(source):
    return independent_review_project(source, via_drills=True)


def reference_route(source):
    """Generate detached candidates only, using server-owned catalog and pads."""
    request = reference_request(source)
    if set(request) != {"workspace"}:
        raise Rejected("Reference routing accepts only a workspace")
    with tempfile.TemporaryDirectory(prefix="pcbwb-route-job-") as directory:
        work = Path(directory)
        _, catalog, snapshot, footprints, env = reference_inputs(request, work)
        command = ["bun", "run", str(ROOT / "scripts/workspace-reference-route.mjs"),
                   catalog, snapshot, footprints]
        report_path = work / "route.json"
        with report_path.open("wb") as output:
            if run_stage(command, ROOT, env, stdout=output):
                raise Rejected("Reference routing failed (unsupported geometry or no complete candidate)")
        if not 0 < report_path.stat().st_size <= MAX_REPORT:
            raise Rejected("Reference route report outside size limit")
        result = report_path.read_bytes()
        report = json.loads(result)
        if (not isinstance(report, dict)
                or report.get("format") != "pcbwb-reference-route-plan"
                or type(report.get("version")) is not int
                or report["version"] not in (1, 2)
                or report.get("scope") not in ("untrusted-local-preview-only",
                                               "untrusted-mixed-preview-only",
                                               "untrusted-registered-preview-only")
                or report.get("geometryReviewed") is not False
                or report.get("independentDrc") is not False
                or report.get("orderReady") is not False):
            raise Rejected("Invalid reference route report")
        return result


def detached_four_layer_route(source):
    return native_four_layer_route(source, side_aware=True)


def native_four_layer_route(source, *, side_aware=False):
    """Detached candidate only; never modify the submitted design or claim DRC."""
    try:
        doc = json.loads(source)
        if (not isinstance(doc, dict) or type(doc.get("schemaVersion")) is not int
                or doc["schemaVersion"] != 2 or not isinstance(doc.get("board"), dict)
                or type(doc["board"].get("copperLayerCount")) is not int
                or doc["board"]["copperLayerCount"] != 4
                or not isinstance(doc.get("routes", []), list)
                or not isinstance(doc.get("zones", []), list)
                or (side_aware and doc.get("zones", []) != [])):
            raise ValueError()
    except (ValueError, UnicodeError, RecursionError):
        raise Rejected("Native schema-v2 four-layer project required")
    with tempfile.TemporaryDirectory(prefix="pcbwb-native-route-") as directory:
        work = Path(directory)
        snapshot, result_path = work / "source.json", work / "candidate.json"
        snapshot.write_bytes(source)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        command = ["bun", "run", str(ROOT / ("scripts/workspace-detached-four-layer-route.mjs" if side_aware else "scripts/workspace-native-four-layer-route.mjs")),
                   str(ROOT / "dist/catalog.json"), str(snapshot),
                   str(ROOT / "dist/footprint-preview.json")]
        with result_path.open("wb") as output:
            if run_stage(command, ROOT, env, stdout=output):
                raise Rejected("Native routing failed (unsupported geometry or no complete candidate)")
        if not 0 < result_path.stat().st_size <= MAX_REPORT:
            raise Rejected("Native route result outside size limit")
        candidate = read_json(result_path)
        old_routes = doc.get("routes", [])
        routes = candidate.get("routes") if isinstance(candidate, dict) else None
        if (not isinstance(routes, list) or not len(old_routes) < len(routes) <= len(old_routes) + 16
                or routes[:len(old_routes)] != old_routes
                or {k: v for k, v in candidate.items() if k != "routes"}
                != {k: v for k, v in doc.items() if k != "routes"}):
            raise Rejected("Native route modified the original design")
        result = json.dumps({"format": "pcbwb-detached-four-layer-route-v1" if side_aware else "pcbwb-native-four-layer-route-v1",
                             "sourceSha256": hashlib.sha256(source).hexdigest(),
                             "project": candidate, "independentDrc": False,
                             "orderReady": False}, ensure_ascii=True).encode()
        if len(result) > MAX_REPORT:
            raise Rejected("Native route response outside size limit")
        return result


def reference_plots(source):
    """Generate eight review layers, then re-audit the exact saved-model output."""
    request = reference_request(source)
    with tempfile.TemporaryDirectory(prefix="pcbwb-plot-job-") as directory:
        work = Path(directory)
        settings, catalog, snapshot, footprints, env = reference_inputs(request, work)
        review = work / "review"
        generate = ["node", str(ROOT / "scripts/workspace-reference-drc.mjs"), "--saved-workspace",
                    "--plot-silkscreen", str(review), *settings, catalog, snapshot, footprints]
        if run_stage(generate, work, env):
            raise Rejected("Reference plot rejected (unsupported geometry or blocking DRC)")
        verify = ["node", str(ROOT / "scripts/workspace-verify-plots.mjs"),
                  *settings, catalog, snapshot, str(review), footprints]
        verification = work / "verification.json"
        with verification.open("wb") as output:
            if run_stage(verify, work, env, stdout=output):
                raise Rejected("Independent plot re-audit failed")
        if not 0 < verification.stat().st_size <= MAX_REPORT:
            raise Rejected("Invalid plot re-audit size")
        result = read_json(verification)
        manifest_path = review / "manifest.json"
        if not 0 < manifest_path.stat().st_size <= MAX_REPORT:
            raise Rejected("Invalid plot manifest size")
        manifest = read_json(manifest_path)
        if (not isinstance(result, dict) or not isinstance(manifest, dict)
                or result.get("format") != "pcbwb-saved-workspace-silkscreen-review"
                or result.get("layers") != 8 or result.get("orderReady") is not False
                or result.get("sourceMatched") is not True or result.get("hashesMatched") is not True
                or result.get("drillParityRechecked") is not True
                or result.get("gerberGeometryVerified") is not False
                or manifest.get("orderReady") is not False
                or manifest.get("assemblyVerified") is not False):
            raise Rejected("Unexpected or unsafe plot re-audit")
        # Preserve the verifier's exact flat review directory inside the ZIP.
        # The original request and audit result are outside it so offline CLI
        # verification still rejects extra files within review/.
        names = manifest.get("files")
        if not isinstance(names, dict) or not 12 <= len(names) <= 14:
            raise Rejected("Invalid plot file table")
        expected = set(names) | {"manifest.json", "DO_NOT_ORDER.txt"}
        if (review.is_symlink() or {p.name for p in review.iterdir()} != expected
                or any(not name.isascii() or not name[0:1].isalnum()
                       or any(not (c.isalnum() or c in "_.-") for c in name)
                       or len(name) > 180 for name in expected)):
            raise Rejected("Unexpected plot files")
        paths = [review / name for name in sorted(expected)]
        if (any(not p.is_file() or p.is_symlink() or not p.stat().st_size for p in paths)
                or sum(p.stat().st_size for p in paths) + len(source)
                   + verification.stat().st_size > MAX_RESULT):
            raise Rejected("Invalid or oversized plot bundle")
        output = io.BytesIO()
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
            for path in paths:
                archive.write(path, "review/" + path.name)
            archive.writestr("source-request.json", source)
            archive.write(verification, "verification.json")
        if output.tell() > MAX_RESULT:
            raise Rejected("Plot ZIP exceeds size limit")
        return output.getvalue()


def valid_native_mask_parity(masks, pads):
    if not isinstance(masks, dict) or set(masks) != {"Top", "Bot"}:
        return False
    for side in ("Top", "Bot"):
        m = masks[side]
        if (not isinstance(m, dict) or set(m) != {"side", "padOpenings", "viaOpenings", "viaPolicy",
                                                  "maskExpansionMm", "maskQualified", "orderReady"}
                or m["side"] != side or m["viaPolicy"] != "tented"
                or type(m["padOpenings"]) is not int or m["padOpenings"] != (pads if side == "Top" else 0)
                or type(m["viaOpenings"]) is not int or m["viaOpenings"] != 0
                or type(m["maskExpansionMm"]) is not int or m["maskExpansionMm"] != 0
                or m["maskQualified"] is not False or m["orderReady"] is not False):
            return False
    return True


def valid_native_silk_parity(silk, doc):
    if not isinstance(silk, dict) or set(silk) != {"Top", "Bot"}:
        return False
    lines = doc.get("silkscreen", [])
    if not isinstance(lines, list) or any(not isinstance(line, dict) or line.get("layer") not in ("top", "bottom") for line in lines):
        return False
    for side, layer in (("Top", "top"), ("Bot", "bottom")):
        entry = silk[side]
        if (not isinstance(entry, dict) or set(entry) != {"side", "strokes", "silkQualified", "orderReady"}
                or entry["side"] != side or type(entry["strokes"]) is not int
                or entry["strokes"] != sum(line["layer"] == layer for line in lines)
                or entry["silkQualified"] is not False or entry["orderReady"] is not False):
            return False
    return True


NATIVE_ASSEMBLY_TABLES = {"REVIEW_ONLY-parts.csv", "REVIEW_ONLY-placement.csv"}
NATIVE_REFERENCE_FILES = {"reference-4layer.kicad_pcb", "reference-4layer.kicad_dru", "review-manifest.json"}


def validate_native_assembly_delivery(reference, audit, doc, filled_board=None):
    """Bind the independent position report to the exact delivered source and tables."""
    digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
    manifest = read_json(reference / "review-manifest.json")
    assembly = manifest.get("assemblyReview", {})
    parts = doc.get("components")
    zoned = manifest.get("format") == "pcbwb-native-four-layer-zone-fill-input"
    if (zoned != (filled_board is not None) or not isinstance(audit, dict)
            or (zoned and audit.get("filledBoardSha256") != digest(filled_board))
            or (not zoned and "filledBoardSha256" in audit)):
        raise Rejected("Four-layer assembly filled board mismatch")
    if (not isinstance(parts, list) or not 1 <= len(parts) <= 100
            or not isinstance(assembly, dict) or type(assembly.get("count")) is not int
            or assembly["count"] != len(parts)
            or assembly.get("scope") != "model-datum-only-not-jlcpcb-cpl"
            or assembly.get("rotationEncoding") != "native-footprint-v1"
            or any(assembly.get(k) is not False for k in
                   ("centroidVerified", "rotationVerified", "assemblyVerified"))
            or assembly.get("files") != {n: digest(reference / n) for n in NATIVE_ASSEMBLY_TABLES}
            or not isinstance(audit, dict) or audit.get("format") != "pcbwb-review-anchor-audit"
            or audit.get("version") != 1
            or any(audit.get(k) is not True for k in
                   ("anchorParity", "modelAngleParity", "reviewPartsPlacementParity"))
            or any(audit.get(k) is not False for k in
                   ("rotationFlattened", "centroidVerified", "rotationVerified", "assemblyVerified", "orderReady"))
            or type(audit.get("reviewPartsCount")) is not int or audit["reviewPartsCount"] != len(parts)
            or audit.get("manifestSha256") != digest(reference / "review-manifest.json")
            or audit.get("boardSha256") != digest(reference / "reference-4layer.kicad_pcb")
            or audit.get("placementSha256") != assembly["files"]["REVIEW_ONLY-placement.csv"]
            or audit.get("reviewPartsSha256") != assembly["files"]["REVIEW_ONLY-parts.csv"]):
        raise Rejected("Invalid four-layer assembly audit or hash binding")
    expected = {c["ref"]: c for c in parts}
    placements = audit.get("placements")
    if (len(expected) != len(parts) or not isinstance(placements, list)
            or len(placements) != len(parts) or any(not isinstance(p, dict) for p in placements)
            or {p.get("ref") for p in placements} != set(expected)):
        raise Rejected("Four-layer assembly source reference mismatch")
    with (reference / "REVIEW_ONLY-parts.csv").open(encoding="utf-8", newline="") as f:
        bom = list(csv.DictReader(f))
    if (len(bom) != len(parts) or {r.get("Reference") for r in bom} != set(expected)
            or any(r.get("LCSC") != expected[r["Reference"]]["lcsc"] for r in bom)):
        raise Rejected("Four-layer assembly source part mismatch")
    for p in placements:
        pcb = expected[p["ref"]]["pcb"]
        if any(p.get(k) != pcb[v] for k, v in
               (("modelXmm", "x"), ("modelYmm", "y"), ("modelRotationDeg", "rotation"))):
            raise Rejected("Four-layer assembly source placement mismatch")


NATIVE_ZONE_FILES = {"filled-4layer.kicad_pcb", "zone-fill-review.json", "zone-fill-drc.json"}


def validate_native_zone_delivery(reference, review, report, doc):
    """Bind delivered fill evidence to the original source and plot counts."""
    from .zone_fill import audit_filled_zones
    from .native_four_layer_plot import check_drc, LAYERS
    digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
    manifest = read_json(reference / "review-manifest.json")
    fill = read_json(review / "zone-fill-review.json")
    hashes = {n: digest(review / n) for n in NATIVE_ZONE_FILES}
    if (manifest.get("format") != "pcbwb-native-four-layer-zone-fill-input"
            or manifest.get("expectedZones") != doc.get("zones")
            or report.get("zoneFiles") != hashes
            or not isinstance(fill, dict)
            or fill.get("format") != "pcbwb-native-four-layer-zone-fill-review"
            or fill.get("version") != 1
            or any(fill.get(k) is not False for k in ("orderReady", "stackupQualified", "gerberVerified"))
            or fill.get("inputSha256") != report.get("inputSha256")
            or fill.get("filledBoardSha256") != hashes["filled-4layer.kicad_pcb"]
            or fill.get("drcSha256") != hashes["zone-fill-drc.json"]):
        raise Rejected("Invalid four-layer zone evidence or hash binding")
    try:
        check_drc(read_json(review / "zone-fill-drc.json"))
        actual = audit_filled_zones((review / "filled-4layer.kicad_pcb").read_text(encoding="utf8"),
                                    doc["zones"], native_four_layer=True)
    except (ValueError, KeyError, TypeError, UnicodeError) as exc:
        raise Rejected("Invalid four-layer filled geometry") from exc
    if actual != fill.get("zoneParity") or actual != report.get("zoneParity"):
        raise Rejected("Four-layer zone source parity mismatch")
    copper = report.get("zoneCopperParity")
    if not isinstance(copper, dict) or set(copper) != set(LAYERS):
        raise Rejected("Missing four-layer zone copper parity")
    base = {"F.Cu": report["topCopperParity"], "B.Cu": report["bottomCopperParity"],
            **report["innerCopperParity"]}
    for layer in LAYERS:
        entry = copper[layer]
        if (not isinstance(entry, dict) or entry.get("layer") != layer
                or entry.get("orderReady") is not False
                or type(entry.get("regions")) is not int
                or entry["regions"] != sum(z["filledPolygons"] for z in actual if z["layer"] == layer)
                or any(type(entry.get(k)) is not int or entry[k] != v for k, v in base[layer].items())
                or entry.get("viaFlashes") != report["drillParity"]["platedViaHoles"]):
            raise Rejected("Four-layer zone region or copper count mismatch")


def native_four_layer_plots(source):
    """Run the existing native exporter and independent plot gate in a private job."""
    try:
        doc = json.loads(source)
        if (not isinstance(doc, dict) or type(doc.get("schemaVersion")) is not int
                or doc["schemaVersion"] != 2 or not isinstance(doc.get("board"), dict)
                or type(doc["board"].get("copperLayerCount")) is not int
                or doc["board"]["copperLayerCount"] != 4):
            raise ValueError()
    except (ValueError, UnicodeError, RecursionError):
        raise Rejected("Native schema-v2 four-layer project required")
    with tempfile.TemporaryDirectory(prefix="pcbwb-native-plot-") as directory:
        work = Path(directory)
        snapshot, reference, review = work / "source.json", work / "reference", work / "review"
        snapshot.write_bytes(source)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env["QT_QPA_PLATFORM"] = "offscreen"
        zones = doc.get("zones", [])
        if not isinstance(zones, list):
            raise Rejected("Invalid four-layer zone list")
        has_zones = bool(zones)
        command = ["node", str(ROOT / "scripts/workspace-native-four-layer-export.mjs"),
                   "--zone-fill-assembly-review" if has_zones else "--assembly-review",
                   str(ROOT / "dist/catalog.json"), str(snapshot), str(reference),
                   str(ROOT / "dist/footprint-preview.json")]
        if run_stage(command, ROOT, env):
            raise Rejected("Native four-layer conversion rejected")
        if run_stage([sys.executable, "-m", "scripts.native_four_layer_plot",
                      *(["--zones"] if has_zones else []), str(reference), str(review)], ROOT, env):
            raise Rejected("Independent four-layer DRC or plot audit rejected")
        report = read_json(review / "manifest.json")
        if (not isinstance(report, dict) or report.get("orderReady") is not False
                or report.get("assemblyVerified") is not False
                or report.get("stackupQualified") is not False
                or set(report.get("layers", {})) != {"F.Cu", "In1.Cu", "In2.Cu", "B.Cu", "Edge.Cuts", "F.Paste", "F.Mask", "B.Mask", "F.SilkS", "B.SilkS"}
                or set(report.get("innerCopperParity", {})) != {"In1.Cu", "In2.Cu"}
                or not isinstance(report.get("bottomCopperParity"), dict)
                or set(report["bottomCopperParity"]) != {"tracks", "viaFlashes"}
                or any(type(v) is not int or v < 0 for v in report["bottomCopperParity"].values())
                or report["bottomCopperParity"]["viaFlashes"] != report.get("drillParity", {}).get("platedViaHoles")
                or not isinstance(report.get("topCopperParity"), dict)
                or set(report["topCopperParity"]) != {"tracks", "viaFlashes", "padFlashes"}
                or any(type(v) is not int or v < 0 for v in report["topCopperParity"].values())
                or report["topCopperParity"]["viaFlashes"] != report.get("drillParity", {}).get("platedViaHoles")
                or not isinstance(report.get("frontPasteParity"), dict)
                or set(report["frontPasteParity"]) != {"padFlashes", "pasteExpansionMm", "stencilQualified", "orderReady"}
                or type(report["frontPasteParity"]["padFlashes"]) is not int
                or report["frontPasteParity"]["padFlashes"] <= 0
                or report["frontPasteParity"]["padFlashes"] != report["topCopperParity"]["padFlashes"]
                or type(report["frontPasteParity"]["pasteExpansionMm"]) is not int
                or report["frontPasteParity"]["pasteExpansionMm"] != 0
                or report["frontPasteParity"]["stencilQualified"] is not False
                or report["frontPasteParity"]["orderReady"] is not False
                or not valid_native_mask_parity(report.get("solderMaskParity"), report["topCopperParity"]["padFlashes"])
                or not valid_native_silk_parity(report.get("silkscreenParity"), doc)
                or not isinstance(report.get("outlineParity"), dict)
                or report["outlineParity"].get("segments") != 4):
            raise Rejected("Unexpected four-layer review manifest")
        names = report.get("files")
        if not isinstance(names, dict) or not 11 <= len(names) <= 16:
            raise Rejected("Invalid four-layer plot file table")
        if any(not isinstance(n, str) or not n.isascii() or not n[0:1].isalnum()
               or len(n) > 180 or any(not (c.isalnum() or c in "_.-") for c in n)
               for n in names):
            raise Rejected("Unsafe four-layer plot filename")
        refnames = NATIVE_REFERENCE_FILES | NATIVE_ASSEMBLY_TABLES
        review_names = {"manifest.json", "drc.json", "DO_NOT_ORDER.txt"}
        if has_zones:
            review_names |= NATIVE_ZONE_FILES
        elif any(k in report for k in ("zoneFiles", "zoneParity", "zoneCopperParity")):
            raise Rejected("Unexpected zone evidence for zone-free design")
        if (reference.is_symlink() or review.is_symlink() or (review / "plots").is_symlink()
                or {p.name for p in reference.iterdir()} != refnames
                or {p.name for p in review.iterdir()} != review_names | {"plots"}
                or {p.name for p in (review / "plots").iterdir()} != set(names)):
            raise Rejected("Unexpected four-layer output files")
        paths = ([reference / n for n in sorted(refnames)]
                 + [review / n for n in sorted(review_names)]
                 + [review / "plots" / n for n in sorted(names)])
        if (any(not p.is_file() or p.is_symlink() or not p.stat().st_size for p in paths)
                or sum(p.stat().st_size for p in paths) + len(source) > MAX_RESULT):
            raise Rejected("Invalid or oversized four-layer output")
        digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
        if (report.get("inputSha256") != {n: digest(reference / n) for n in NATIVE_REFERENCE_FILES}
                or report.get("drcSha256") != digest(review / "drc.json")
                or names != {n: digest(review / "plots" / n) for n in names}
                or snapshot.read_bytes() != source):
            raise Rejected("Four-layer review hash mismatch")
        if has_zones:
            validate_native_zone_delivery(reference, review, report, doc)
        filled_board = review / "filled-4layer.kicad_pcb" if has_zones else None
        assembly_path = review / "assembly-audit.json"
        with assembly_path.open("xb") as stdout:
            if run_stage([sys.executable, "-m", "scripts.workspace_assembly_position", str(reference),
                          *([str(filled_board)] if has_zones else [])], ROOT, env, stdout=stdout):
                raise Rejected("Independent four-layer assembly review rejected")
        if not 0 < assembly_path.stat().st_size <= MAX_REPORT:
            raise Rejected("Invalid four-layer assembly report size")
        validate_native_assembly_delivery(reference, read_json(assembly_path), doc, filled_board)
        if (report.get("inputSha256") != {n: digest(reference / n) for n in NATIVE_REFERENCE_FILES}
                or snapshot.read_bytes() != source
                or (has_zones and report["zoneFiles"] != {n: digest(review / n) for n in NATIVE_ZONE_FILES})):
            raise Rejected("Four-layer source changed during assembly audit")
        paths.append(assembly_path)
        if sum(p.stat().st_size for p in paths) + len(source) > MAX_RESULT:
            raise Rejected("Four-layer output exceeds size limit")
        output = io.BytesIO()
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("source-project.json", source)
            for path in paths:
                archive.write(path, path.relative_to(work).as_posix())
        if output.tell() > MAX_RESULT:
            raise Rejected("Four-layer ZIP exceeds size limit")
        return output.getvalue()


def detached_zone_preview(source):
    """Fresh isolated zone fill, returning only revision-bound display geometry."""
    try:
        doc = json.loads(source)
        if (not isinstance(doc, dict) or type(doc.get("schemaVersion")) is not int
                or doc["schemaVersion"] != 2 or not isinstance(doc.get("board"), dict)
                or type(doc["board"].get("copperLayerCount")) is not int
                or doc["board"]["copperLayerCount"] != 4
                or not isinstance(doc.get("zones"), list) or not 1 <= len(doc["zones"]) <= 16):
            raise ValueError()
    except (ValueError, UnicodeError, RecursionError):
        raise Rejected("Native schema-v2 four-layer project with 1–16 zones required")
    with tempfile.TemporaryDirectory(prefix="pcbwb-detached-zone-preview-") as directory:
        work = Path(directory)
        snapshot, fill, output = work / "source.json", work / "fill", work / "preview.json"
        snapshot.write_bytes(source)
        catalog, pads = ROOT / "dist/catalog.json", ROOT / "dist/footprint-preview.json"
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env["QT_QPA_PLATFORM"] = "offscreen"
        command = ["node", str(ROOT / "scripts/detached-zone-fill.mjs"),
                   str(catalog), str(snapshot), str(pads), str(fill)]
        if run_stage(command, ROOT, env):
            raise Rejected("Detached zone conversion, fill or independent DRC rejected")
        with output.open("wb") as stream:
            if run_stage([sys.executable, "-m", "scripts.detached_zone_preview", str(fill)],
                         ROOT, env, stdout=stream):
                raise Rejected("Detached zone preview audit rejected")
        if not 0 < output.stat().st_size <= MAX_REPORT:
            raise Rejected("Detached zone preview exceeds size limit")
        result = output.read_bytes()
        preview = json.loads(result)
        if (not isinstance(preview, dict) or preview.get("format") != "pcbwb-detached-zone-preview"
                or type(preview.get("version")) is not int or preview["version"] != 1
                or preview.get("orderReady") is not False
                or not isinstance(preview.get("zones"), list)
                or len(preview["zones"]) != len(doc["zones"])
                or json.loads((fill / "model.json").read_bytes()) != doc):
            raise Rejected("Detached zone preview identity mismatch")
        for key, name in (("modelSha256", "model.json"), ("catalogSha256", "catalog.json"),
                          ("footprintsSha256", "footprints.json"),
                          ("filledBoardSha256", "reference-4layer.kicad_pcb")):
            if preview.get(key) != hashlib.sha256((fill / name).read_bytes()).hexdigest():
                raise Rejected("Detached zone preview hash mismatch")
        return result


def detached_side_plots(source, *, audit_model=False):
    """Separate review-only endpoint; never admit detached models to ordinary manufacture."""
    try:
        doc = json.loads(source)
        if (not isinstance(doc, dict) or type(doc.get("schemaVersion")) is not int
                or doc["schemaVersion"] != 2 or not isinstance(doc.get("board"), dict)
                or type(doc["board"].get("copperLayerCount")) is not int
                or doc["board"]["copperLayerCount"] != 4 or doc.get("zones", []) != []):
            raise ValueError()
    except (ValueError, UnicodeError, RecursionError):
        raise Rejected("Zone-free native schema-v2 four-layer project required")
    with tempfile.TemporaryDirectory(prefix="pcbwb-detached-side-") as directory:
        work = Path(directory)
        snapshot, review = work / "source.json", work / "review"
        snapshot.write_bytes(source)
        catalog, pads = ROOT / "dist/catalog.json", ROOT / "dist/footprint-preview.json"
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env["QT_QPA_PLATFORM"] = "offscreen"
        command = ["node", str(ROOT / "scripts/detached-model-review.mjs"),
                   str(catalog), str(snapshot), str(pads), str(review)]
        if audit_model:
            command.append("--audit-model-gerbers")
        if run_stage(command, ROOT, env):
            raise Rejected("Detached design conversion, independent DRC or plot audit rejected")
        assembly = work / "assembly"
        assembly.mkdir()
        audit = ["node", str(ROOT / "scripts/detached-assembly-audit.mjs"),
                 str(review), str(assembly)]
        if run_stage(audit, ROOT, env):
            raise Rejected("Independent detached assembly anchor audit rejected")
        return detached_side_bundle(source, review, catalog, pads, assembly, audit_model=audit_model)


def detached_model_plots(source):
    return detached_side_plots(source, audit_model=True)


def common_side_model_request(source):
    """Explicit envelope; the existing JS admission remains authoritative."""
    try:
        request = json.loads(source)
        if (not isinstance(request, dict) or set(request) != {"document", "localEvidence"}
                or type(request["localEvidence"]) is not bool):
            raise ValueError()
        doc = request["document"]
        if (not isinstance(doc, dict) or set(doc) != {"format", "version", "project", "evidence"}
                or doc["format"] != "pcbwb-persistent-mixed-review"
                or type(doc["version"]) is not int or doc["version"] != 1
                or not isinstance(doc["evidence"], list) or not isinstance(doc["project"], dict)):
            raise ValueError()
        p = doc["project"]
        if (type(p.get("schemaVersion")) is not int or p["schemaVersion"] != 4
                or not isinstance(p.get("board"), dict)
                or type(p["board"].get("copperLayerCount")) is not int or p["board"]["copperLayerCount"] != 4
                or any(p.get(k, []) != [] for k in ("zones", "silkscreen", "silkLabels"))):
            raise ValueError()
        snapshot = json.dumps(doc, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf8")
        if len(snapshot) > MAX_INPUT:
            raise ValueError()
    except (ValueError, TypeError, UnicodeError, RecursionError):
        raise Rejected("Zone-free common schema-4 SMD document and explicit localEvidence boolean required")
    return request, doc, snapshot


def common_side_model_plots(source):
    """Fresh independent plots from frozen evidence; never use detached supplier pads."""
    request, doc, snapshot = common_side_model_request(source)
    with tempfile.TemporaryDirectory(prefix="pcbwb-common-side-model-") as directory:
        work = Path(directory)
        input_path, review = work / "source.json", work / "review"
        input_path.write_bytes(snapshot)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env["QT_QPA_PLATFORM"] = "offscreen"
        command = ["node", str(ROOT / "scripts/common-side-model-review.mjs"),
                   str(input_path), str(review)]
        if request["localEvidence"]:
            command.append("--local-evidence")
        if run_stage(command, ROOT, env):
            raise Rejected("Common side model conversion, independent DRC or plot audit rejected")
        return detached_side_bundle(source, review, None, None, None,
                                    audit_model=True, common_document=doc)


def common_mixed_four_delivery(review, doc, *, parts_review=False):
    """Package only fresh, hash-bound mixed CLI output; no approval promotion."""
    try:
        manifest_path = review / "review-manifest.json"
        if manifest_path.is_symlink() or not manifest_path.is_file() or not 0 < manifest_path.stat().st_size <= MAX_RESULT:
            raise ValueError()
        raw = manifest_path.read_bytes()
        manifest = json.loads(raw)
        files = manifest["files"]
        fixed = {"design.json", "catalog.json", "reference.kicad_pcb", "reference.kicad_dru", "drc.json"}
        if parts_review:
            fixed |= MIXED_PARTS_FILES
        if ("assemblyReview" in manifest) != parts_review:
            raise ValueError()
        plots = set(files) - fixed
        if (manifest["format"] != "pcbwb-common-mixed-four-layer-fabrication-review"
                or type(manifest["version"]) is not int or manifest["version"] != 1
                or manifest["status"] != "review-only"
                or manifest["orderReady"] is not False or manifest["manufacturingQualified"] is not False
                or not isinstance(files, dict) or not fixed <= set(files) or len(plots) != 10
                or any(not re.fullmatch(r"plots/reference[A-Za-z0-9_.-]*", name) for name in plots)):
            raise ValueError()
        if (review.is_symlink() or (review / "plots").is_symlink()
                or {p.relative_to(review).as_posix() for p in review.iterdir()} != fixed | {"plots", "review-manifest.json"}
                or {"plots/" + p.name for p in (review / "plots").iterdir()} != plots):
            raise ValueError()
        payload, total = {}, len(raw)
        for name, record in files.items():
            path = review / name
            if path.is_symlink() or not path.is_file():
                raise ValueError()
            size = path.stat().st_size
            total += size
            if not 0 < size <= MAX_RESULT or total > MAX_RESULT:
                raise ValueError()
            data = path.read_bytes()
            if (type(record["bytes"]) is not int or record["bytes"] != len(data) or size != len(data)
                    or record["sha256"] != hashlib.sha256(data).hexdigest()):
                raise ValueError()
            payload[name] = data
        if (json.loads(payload["design.json"]) != doc
                or json.loads(payload["catalog.json"]) != json.loads((ROOT / "library/catalog.json").read_bytes())
                or manifest["commonDocumentSha256"] != files["design.json"]["sha256"]
                or manifest["catalogSha256"] != files["catalog.json"]["sha256"]):
            raise ValueError()
        drc, report = manifest["drc"], json.loads(payload["drc.json"])
        if (type(drc["errors"]) is not int or drc["errors"] != 0
                or type(drc["unconnected"]) is not int or drc["unconnected"] != 0
                or report["unconnected_items"] != [] or not isinstance(report["violations"], list)
                or type(drc["findings"]) is not int or drc["findings"] != len(report["violations"])
                or any(v["severity"] != "warning" for v in report["violations"])):
            raise ValueError()
        drill, gerber, net = manifest["drill"], manifest["gerber"], manifest["netAudit"]
        tht, vias = drill["platedComponentHoles"], drill["platedViaHoles"]
        if (type(tht) is not int or tht <= 0 or type(vias) is not int or vias < 0
                or drill["holeClass"] != ("mixed" if vias else "component-only")
                or drill["file"] != "reference.drl" or drill["orderReady"] is not False
                or drill["platingQualified"] is not False or gerber["mountClass"] != "mixed"
                or gerber["orderReady"] is not False or gerber["outlineGeometryVerified"] is not True
                or set(gerber["layers"]) != {"F.Cu", "In1.Cu", "In2.Cu", "B.Cu"}
                or set(gerber["maskGeometry"]) != {"F.Mask", "B.Mask"}
                or any(type(c["regions"]) is not int or c["regions"] != 0 for c in gerber["layers"].values())
                or net["serializedNetAssignmentsVerified"] is not True or net["gerberNetAttributesVerified"] is not False
                or net["orderReady"] is not False or net["nets"] != len(doc["project"]["nets"])
                or net["vias"] != vias):
            raise ValueError()
        front, back = gerber["frontPasteGeometry"], gerber["backPasteGeometry"]
        if (any(type(p["padFlashes"]) is not int or p["padFlashes"] < 0
                or p["stencilQualified"] is not False or p["orderReady"] is not False for p in (front, back))
                or front["padFlashes"] + back["padFlashes"] <= 0
                or net["pads"] != tht + front["padFlashes"] + back["padFlashes"]):
            raise ValueError()
        audits = [drill, gerber["outlineIdentity"], front, back,
                  *gerber["layers"].values(), *gerber["maskGeometry"].values()]
        identities = ["plots/" + a["file"] for a in audits]
        if (len(set(identities)) != 10 or set(identities) != plots
                or any(a["sha256"] != files[n]["sha256"] for a, n in zip(audits, identities))):
            raise ValueError()
        if parts_review:
            validate_mixed_parts_delivery(manifest, payload, allow_mixed_sides=True)
        output = io.BytesIO()
        with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, data in sorted(payload.items()):
                archive.writestr(name, data)
            archive.writestr("review-manifest.json", raw)
        if output.tell() > MAX_RESULT:
            raise ValueError()
        return output.getvalue()
    except (ValueError, TypeError, KeyError, AttributeError, UnicodeError, RecursionError, OSError) as exc:
        raise Rejected("Invalid mixed four-layer review output or snapshot binding") from exc


def common_mixed_four_parts_review(source):
    return common_mixed_four_plots(source, parts_review=True)


def common_mixed_four_assembly_preview(source):
    from .hosted_mixed_four_assembly import parse_request
    try:
        envelope = parse_request(source)
        frozen = json.dumps({k: envelope[k] for k in ("document", "localEvidence")},
                            ensure_ascii=False, allow_nan=False).encode("utf8")
        return common_mixed_four_plots(frozen, parts_review=True,
                                       assembly_source=source, corrections=envelope["corrections"])
    except (ValueError, TypeError, KeyError, AttributeError, OSError, ArithmeticError,
            RecursionError, IndexError, csv.Error, zipfile.BadZipFile) as exc:
        raise Rejected("Mixed four-layer assembly evidence or snapshot rejected") from exc


def common_mixed_four_plots(source, *, parts_review=False, assembly_source=None, corrections=None):
    request, doc, snapshot = common_side_model_request(source)
    if request["localEvidence"]:
        raise Rejected("Mixed four-layer review requires registered frozen evidence")
    with tempfile.TemporaryDirectory(prefix="pcbwb-common-mixed-four-") as directory:
        work = Path(directory)
        input_path, review = work / "source.json", work / "review"
        input_path.write_bytes(snapshot)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env["QT_QPA_PLATFORM"] = "offscreen"
        command = ["node", str(ROOT / "scripts/detached-mixed-four-layer-review.mjs"),
                   str(input_path), str(review), "--common-frozen"]
        if parts_review:
            command.append("--parts-review")
        if run_stage(command, ROOT, env):
            raise Rejected("Mixed four-layer conversion, independent DRC or plot audit rejected")
        base_zip = common_mixed_four_delivery(review, doc, parts_review=parts_review)
        if assembly_source is not None:
            from .hosted_mixed_four_assembly import package_review
            return package_review(assembly_source, review, base_zip, corrections, MAX_RESULT)
        return base_zip


class CommonSideTiming:
    """Per-request monotonic timings; never store document, paths or credentials."""

    def __init__(self, combined):
        self.started = time.monotonic()
        self.mode = "combined" if combined else "assembly-preview"
        self.phases = {}

    @contextmanager
    def phase(self, name):
        started = time.monotonic()
        try:
            yield
        finally:
            self.phases[name] = round((time.monotonic() - started) * 1000)

    def report(self, outcome):
        return {"event": "common-side-review-timing", "mode": self.mode,
                "outcome": outcome, "totalMs": round((time.monotonic() - self.started) * 1000),
                "phaseMs": dict(self.phases)}


def emit_common_side_timing(report):
    # Operational diagnostics only. Do not include request contents, command
    # arguments, exception text, file names, hashes or client identity.
    try:
        sys.stderr.write(json.dumps(report, separators=(",", ":")) + "\n")
        sys.stderr.flush()
    except (OSError, ValueError):
        # Unavailable log sink must not change the manufacturing result.
        pass


def common_side_assembly_preview(source, *, combined=False):
    """Stateless two-phase template/CSV preview; rebuild and audit on each call."""
    timing = CommonSideTiming(combined)
    deadline = timing.started + COMMON_SIDE_ASSEMBLY_BUDGET
    outcome = "error"
    try:
        result = _common_side_assembly_preview(source, combined, deadline, timing)
        # Include temporary-directory cleanup in the final completion check.
        remaining_budget(deadline)
        outcome = "ok"
        return result
    except Rejected:
        outcome = "rejected"
        raise
    finally:
        emit_common_side_timing(timing.report(outcome))


def _common_side_assembly_preview(source, combined, deadline, timing):
    from .common_side_jlcpcb_preview import BOM_NAME, CPL_NAME
    from .workspace_assembly_position import read_bounded

    try:
        envelope = json.loads(source)
        if not isinstance(envelope, dict) or set(envelope) != {"document", "localEvidence", "corrections"}:
            raise ValueError("Invalid assembly preview envelope")
        supplied = envelope["corrections"]
        if combined and supplied is None:
            raise ValueError("Combined review requires completed corrections")
        request, doc, snapshot = common_side_model_request(json.dumps(
            {k: envelope[k] for k in ("document", "localEvidence")},
            ensure_ascii=False, allow_nan=False).encode("utf8"))
        input_digest = hashlib.sha256(snapshot).hexdigest()
        if supplied is not None and (not isinstance(supplied, dict)
                or supplied.get("inputDocumentSha256") != input_digest
                or supplied.get("localEvidence") is not request["localEvidence"]):
            raise ValueError("Stale or invalid correction template")
        with tempfile.TemporaryDirectory(prefix="pcbwb-common-side-assembly-") as directory:
            work = Path(directory)
            input_path, review_dir = work / "source.json", work / "review"
            input_path.write_bytes(snapshot)
            env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
            env["QT_QPA_PLATFORM"] = "offscreen"
            command = ["node", str(ROOT / "scripts/common-side-model-review.mjs"),
                       str(input_path), str(review_dir), "--parts-review"]
            if request["localEvidence"]:
                command.append("--local-evidence")
            with timing.phase("model"):
                if run_stage(command, ROOT, env, deadline=deadline):
                    raise Rejected("Common side model or independent manufacturing/parts audit rejected")
            if json.loads(read_bounded(review_dir / "common-design.json")) != doc:
                raise ValueError("Common document changed during review")
            correction_command = ["python3", "-m", "scripts.common_side_assembly_candidate", str(review_dir)]
            template_path = work / "template.json"
            with timing.phase("template"), template_path.open("xb") as stream:
                if run_stage(correction_command, ROOT, env, stdout=stream, deadline=deadline):
                    raise Rejected("Fresh independent placement template audit rejected")
            bound = json.loads(read_bounded(template_path))
            # Bind stable design/evidence identities, not transient plot or board digests.
            # Transient digests are regenerated and checked inside correction_review.
            template = {"format": "pcbwb-hosted-common-side-correction-input", "version": 1,
                        "orderReady": False, "localEvidence": request["localEvidence"],
                        "inputDocumentSha256": input_digest,
                        "commonDocumentSha256": bound["commonDocumentSha256"],
                        "footprintsSha256": bound["footprintsSha256"],
                        "placements": bound["placements"]}
            if supplied is None:
                files = {"corrections-template.json": json.dumps(
                    template, allow_nan=False, ensure_ascii=False).encode("utf8")}
            else:
                if (set(supplied) != set(template) or type(supplied["version"]) is not int
                        or supplied["orderReady"] is not False
                        or type(supplied["localEvidence"]) is not bool
                        or any(supplied[k] != v for k, v in template.items() if k != "placements")):
                    raise ValueError("Stale or invalid correction template")
                bound["placements"] = supplied["placements"]
                preview = work / "preview"
                corrections_path = work / "corrections.json"
                corrections_path.write_text(json.dumps(bound, allow_nan=False), encoding="utf8")
                with timing.phase("correction"):
                    if run_stage(correction_command + ["--corrections", str(corrections_path),
                            "--verify-origin", "--jlcpcb-preview-dir", str(preview)], ROOT, env, deadline=deadline):
                        raise Rejected("Fresh independent origin or CSV correction audit rejected")
                files = {name: read_bounded(preview / name) for name in
                         (BOM_NAME, CPL_NAME, "corrections-review.json", "preview-manifest.json")}
                if combined:
                    with timing.phase("package"):
                        plots = detached_side_bundle(source, review_dir, None, None,
                            review_dir / "assembly-review", audit_model=True, common_document=doc,
                            common_parts=True)
                        remaining_budget(deadline)
                        result = combine_common_side_review(source, plots, files)
                        remaining_budget(deadline)
                        return result
            with timing.phase("package"):
                files["source-request.json"] = source
                if sum(map(len, files.values())) > MAX_RESULT:
                    raise ValueError("Assembly preview exceeds limit")
                output = io.BytesIO()
                with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                    for name, data in files.items():
                        archive.writestr(name, data)
                if output.tell() > MAX_RESULT:
                    raise ValueError("Assembly ZIP exceeds limit")
                result = output.getvalue()
                remaining_budget(deadline)
                return result
    except (ValueError, TypeError, KeyError, AttributeError, OSError, ArithmeticError,
            RecursionError, IndexError, csv.Error, subprocess.SubprocessError) as exc:
        raise Rejected("Common side assembly correction evidence or snapshot rejected") from exc


def common_side_combined_review(source):
    """One fresh build, one immutable review ZIP; never an order-ready export."""
    return common_side_assembly_preview(source, combined=True)


def combine_common_side_review(source, plots, preview):
    """Join already audited private outputs, checking the actual cross-bindings."""
    from .common_side_jlcpcb_preview import BOM_NAME, CPL_NAME

    def sha(data):
        return hashlib.sha256(data).hexdigest()

    expected = {BOM_NAME, CPL_NAME, "corrections-review.json", "preview-manifest.json"}
    if set(preview) != expected:
        raise ValueError("Unexpected assembly preview inventory")
    with zipfile.ZipFile(io.BytesIO(plots)) as archive:
        entries = archive.infolist()
        if (len(entries) > 40 or len({e.filename for e in entries}) != len(entries)
                or any(e.is_dir() or not 0 < e.file_size <= MAX_RESULT for e in entries)
                or sum(e.file_size for e in entries) + sum(map(len, preview.values())) > MAX_RESULT):
            raise ValueError("Combined review exceeds inventory or size limits")
        files = {e.filename: archive.read(e) for e in entries}
    if files.get("source-request.json") != source:
        raise ValueError("Combined request identity mismatch")
    if any(n != "source-request.json" and not n.startswith(("review/", "assembly-review/"))
           for n in files):
        raise ValueError("Unexpected audited plot inventory")

    report = json.loads(preview["corrections-review.json"])
    manifest = json.loads(preview["preview-manifest.json"])
    bindings = {
        "commonDocumentSha256": "review/common-design.json",
        "footprintsSha256": "review/footprints.json",
        "modelProvenanceSha256": "review/model-provenance.json",
        "reviewManifestSha256": "review/manifest.json",
        "modelGerberAuditSha256": "review/model-gerber-audit.json",
        "boardSha256": "review/reference-4layer.kicad_pcb",
        "revisionSha256": "review/model.json",
        "bomSha256": "assembly-review/review-parts.csv",
        "placementSha256": "assembly-review/review-placement.csv",
    }
    if (report.get("format") != "pcbwb-common-side-assembly-correction-review"
            or manifest.get("format") != "pcbwb-common-side-jlcpcb-csv-preview"
            or manifest.get("status") != "REVIEW_ONLY_DO_NOT_ORDER"
            or any(x.get(k) is not False for x in (manifest, report)
                   for k in ("orderReady", "assemblyVerified", "partIdentityVerified", "stockVerified"))
            or report.get("freshIndependentPosAudit") is not True
            or report.get("freshGerberOutlineAudit") is not True
            or any(report.get(k) != sha(files[n]) for k, n in bindings.items())
            or any(manifest.get(k) != report[k] for k in ("commonDocumentSha256", "footprintsSha256"))
            or manifest.get("files") != {n: sha(v) for n, v in preview.items()
                                         if n != "preview-manifest.json"}):
        raise ValueError("Combined plot and assembly review provenance mismatch")
    frame = report["gerberOutlineFrame"]
    profile = "review/" + frame["file"]
    if (not profile.startswith("review/plots/") or frame.get("sha256") != sha(files[profile])
            or frame.get("posAndGerberOutlineFrameVerified") is not True
            or frame.get("factoryOriginVerified") is not False):
        raise ValueError("Combined review Gerber frame mismatch")
    files.update({"assembly-preview/" + n: v for n, v in preview.items()})
    summary = {"format": "pcbwb-common-side-combined-review", "version": 1,
               "status": "REVIEW_ONLY_DO_NOT_ORDER", "orderReady": False,
               "assemblyVerified": False, "factoryOriginVerified": False,
               "partIdentityVerified": False, "stockVerified": False,
               "files": {n: sha(v) for n, v in sorted(files.items())}}
    files["combined-manifest.json"] = json.dumps(summary, indent=2).encode("utf8")
    if sum(map(len, files.values())) > MAX_RESULT:
        raise ValueError("Combined review exceeds size limit")
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    if output.tell() > MAX_RESULT:
        raise ValueError("Combined ZIP exceeds limit")
    return output.getvalue()


def detached_assembly_files(review, assembly, *, zoned=None):
    """Only deliver the exact model-datum tables independently audited by KiCad."""
    names = {"review-parts.csv", "review-placement.csv", "anchor-audit.json"}
    if (assembly.is_symlink() or not assembly.is_dir()
            or {p.name for p in assembly.iterdir()} != names):
        raise Rejected("Unexpected detached assembly audit output")
    paths = [assembly / name for name in sorted(names)]
    if any(p.is_symlink() or not p.is_file() or not 0 < p.stat().st_size <= MAX_REPORT
           for p in paths):
        raise Rejected("Invalid detached assembly audit file")
    report = read_json(assembly / "anchor-audit.json")
    digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
    bindings = {
        "revisionSha256": review / "model.json",
        "boardSha256": review / "reference-4layer.kicad_pcb",
        "catalogSha256": review / "catalog.json",
        "footprintsSha256": review / "footprints.json",
        "modelProvenanceSha256": review / "model-provenance.json",
        "reviewManifestSha256": review / "manifest.json",
        "reviewPartsSha256": assembly / "review-parts.csv",
        "placementSha256": assembly / "review-placement.csv",
    }
    expected_format = "pcbwb-detached-review-anchor-audit"
    if zoned is not None:
        expected_format = "pcbwb-detached-zoned-review-anchor-audit"
        bindings = {**bindings, "revisionSha256": zoned / "fill/model.json",
                    "boardSha256": review / "filled-4layer.kicad_pcb",
                    "catalogSha256": zoned / "fill/catalog.json",
                    "footprintsSha256": zoned / "fill/footprints.json",
                    "zoneModelReviewSha256": zoned / "zone-model-review.json"}
        del bindings["modelProvenanceSha256"]
    if (not isinstance(report, dict)
            or report.get("format") != expected_format
            or type(report.get("version")) is not int or report["version"] != 1
            or any(report.get(k) is not True for k in
                   ("anchorParity", "modelAngleParity", "reviewPartsPlacementParity"))
            or any(report.get(k) is not False for k in
                   ("orderReady", "assemblyVerified", "centroidVerified",
                    "rotationVerified", "sourceModelParityVerified"))
            or any(report.get(k) != digest(p) for k, p in bindings.items())):
        raise Rejected("Detached assembly audit provenance or approval mismatch")
    return paths


def validate_detached_model_audit(review, provenance):
    """Require the explicit model audit and bind it to the delivered input bytes."""
    path = review / "model-gerber-audit.json"
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= MAX_REPORT:
        raise Rejected("Missing or oversized detached model audit")
    report = read_json(path)
    digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
    positive = ("modelGerberGeometryVerified", "modelDrillInventoryVerified", "modelNetAssignmentsVerified")
    negative = ("sourceModelParityVerified", "assemblyVerified", "orderReady")
    if (not isinstance(report, dict)
            or report.get("format") != "pcbwb-detached-model-gerber-audit"
            or type(report.get("version")) is not int or report["version"] != 1
            or any(report.get(k) is not True or provenance.get(k) is not True for k in positive)
            or any(report.get(k) is not False for k in negative)
            or provenance.get("modelGerberAuditSha256") != digest(path)
            or any(report.get(k) != digest(review / name) for k, name in
                   (("modelSha256", "model.json"), ("footprintsSha256", "footprints.json"),
                    ("boardSha256", "reference-4layer.kicad_pcb"), ("reviewManifestSha256", "manifest.json")))):
        raise Rejected("Detached model audit provenance or approval mismatch")
    audit = report.get("audit")
    if not isinstance(audit, dict) or audit.get("orderReady") is not False:
        raise Rejected("Invalid detached model audit result")
    net, drill = audit.get("modelNetParity"), audit.get("modelDrillParity")
    if (not isinstance(net, dict) or net.get("serializedNetAssignmentsVerified") is not True
            or net.get("gerberNetAttributesVerified") is not False or net.get("orderReady") is not False
            or not isinstance(drill, dict) or drill.get("orderReady") is not False):
        raise Rejected("Invalid detached model net or drill audit result")


def detached_side_bundle(source, review, catalog, pads, assembly, *, audit_model=False, common_document=None,
                         common_parts=False):
    """Recheck private CLI output inventory, provenance and hashes before delivery."""
    inputs = {"model.json", "catalog.json", "footprints.json",
              "reference-4layer.kicad_pcb", "reference-4layer.kicad_dru"}
    if common_parts and (common_document is None or assembly != review / "assembly-review"):
        raise Rejected("Common parts delivery requires the same private review directory")
    if common_document is not None:
        if not audit_model or (assembly is not None and not common_parts):
            raise Rejected("Common side delivery requires model audit and no assembly promotion")
        inputs.add("common-design.json")
    fixed = inputs | {"manifest.json", "model-provenance.json", "drc.json", "DO_NOT_ORDER.txt"}
    if audit_model:
        fixed.add("model-gerber-audit.json")
    plots = review / "plots"
    if (review.is_symlink() or plots.is_symlink()
            or {p.name for p in review.iterdir()} != fixed | {"plots"} | ({"assembly-review"} if common_parts else set())):
        raise Rejected("Unexpected detached review output")
    paths = [review / n for n in sorted(fixed)] + sorted(plots.iterdir())
    if (not 11 <= len(paths) - len(fixed) <= 16
            or any(not p.is_file() or p.is_symlink() or not p.stat().st_size for p in paths)
            or any(not p.name.isascii() or not p.name[0:1].isalnum() or len(p.name) > 180
                   or any(not (c.isalnum() or c in "_.-") for c in p.name) for p in plots.iterdir())
            or sum(p.stat().st_size for p in paths) + len(source) > MAX_RESULT):
        raise Rejected("Invalid or oversized detached review output")
    report = read_json(review / "manifest.json")
    provenance = read_json(review / "model-provenance.json")
    if (report.get("format") != "pcbwb-detached-four-layer-review"
            or provenance.get("format") != "pcbwb-detached-model-review"
            or report.get("independentDrcExecuted") is not True
            or any(report.get(k) is not False for k in
                   ("orderReady", "sourceModelParityVerified", "assemblyVerified", "stackupQualified"))
            or any(provenance.get(k) is not False for k in
                   ("orderReady", "sourceModelParityVerified", "assemblyVerified"))):
        raise Rejected("Invalid detached review approval flags")
    layers, names = report.get("layers"), report.get("files")
    required = {"F.Cu", "In1.Cu", "In2.Cu", "B.Cu", "F.Mask", "B.Mask",
                "F.Paste", "B.Paste", "F.SilkS", "B.SilkS", "Edge.Cuts"}
    digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
    actual = {p.name: digest(p) for p in plots.iterdir()}
    if (not isinstance(layers, dict) or set(layers) != required
            or not isinstance(names, dict) or names != actual
            or any(not isinstance(v, dict) or v.get("file") not in names
                   or v.get("sha256") != names[v["file"]] for v in layers.values())
            or len({v["file"] for v in layers.values()}) != len(required)
            or report.get("inputSha256") != {"board": digest(review / "reference-4layer.kicad_pcb"),
                                             "rules": digest(review / "reference-4layer.kicad_dru")}
            or report.get("drcSha256") != digest(review / "drc.json")
            or provenance.get("inputs") != {n: digest(review / n) for n in inputs}
            or provenance.get("reviewManifestSha256") != digest(review / "manifest.json")
            ):
        raise Rejected("Detached review provenance or file hash mismatch")
    if audit_model:
        validate_detached_model_audit(review, provenance)
    if common_document is None:
        if (read_json(review / "model.json") != json.loads(source)
                or read_json(review / "catalog.json") != read_json(catalog)
                or read_json(review / "footprints.json") != read_json(pads)):
            raise Rejected("Detached review provenance or file hash mismatch")
        assembly_paths = detached_assembly_files(review, assembly)
    else:
        if (json.loads(source).get("document") != common_document
                or read_json(review / "common-design.json") != common_document
                or provenance.get("commonDocumentSha256") != digest(review / "common-design.json")
                or read_json(review / "model.json") != {**common_document["project"], "schemaVersion": 2}):
            raise Rejected("Common side review document or model identity mismatch")
        assembly_paths = detached_assembly_files(review, assembly) if common_parts else []
    if sum(p.stat().st_size for p in paths + assembly_paths) + len(source) > MAX_RESULT:
        raise Rejected("Detached review and assembly output exceeds size limit")
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("source-project.json" if common_document is None else "source-request.json", source)
        for p in paths:
            archive.write(p, "review/" + p.relative_to(review).as_posix())
        for p in assembly_paths:
            archive.write(p, "assembly-review/" + p.name)
    if output.tell() > MAX_RESULT:
        raise Rejected("Detached review ZIP exceeds size limit")
    return output.getvalue()


def detached_zoned_plots(source):
    """Run a fresh private fill, plot and assembly audit; review-only ZIP."""
    try:
        doc = json.loads(source)
        if (not isinstance(doc, dict) or type(doc.get("schemaVersion")) is not int
                or doc["schemaVersion"] != 2 or not isinstance(doc.get("board"), dict)
                or type(doc["board"].get("copperLayerCount")) is not int
                or doc["board"]["copperLayerCount"] != 4
                or not isinstance(doc.get("zones"), list) or not 1 <= len(doc["zones"]) <= 16):
            raise ValueError()
    except (ValueError, UnicodeError, RecursionError):
        raise Rejected("Native schema-v2 four-layer project with 1–16 zones required")
    with tempfile.TemporaryDirectory(prefix="pcbwb-detached-zoned-") as directory:
        work = Path(directory)
        snapshot, combined, assembly = work / "source.json", work / "combined", work / "assembly"
        snapshot.write_bytes(source)
        catalog, pads = ROOT / "dist/catalog.json", ROOT / "dist/footprint-preview.json"
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env["QT_QPA_PLATFORM"] = "offscreen"
        command = ["node", str(ROOT / "scripts/detached-zone-review.mjs"),
                   str(catalog), str(snapshot), str(pads), str(combined)]
        if run_stage(command, ROOT, env):
            raise Rejected("Detached zoned fill, DRC or plot audit rejected")
        assembly.mkdir()
        audit = ["node", str(ROOT / "scripts/detached-assembly-audit.mjs"),
                 "--zoned", str(combined), str(assembly)]
        if run_stage(audit, ROOT, env):
            raise Rejected("Independent detached zoned assembly anchor audit rejected")
        return detached_zoned_bundle(source, combined, catalog, pads, assembly)


def detached_zoned_bundle(source, combined, catalog, pads, assembly):
    """Recheck exact bounded inventory and evidence of the private combined run."""
    inputs = {"model.json", "catalog.json", "footprints.json", "unfilled-4layer.kicad_pcb",
              "reference-4layer.kicad_dru", "review-manifest.json"}
    fill_names = inputs | {"reference-4layer.kicad_pcb", "drc.json", "zone-fill-review.json",
                           "zone-provenance.json", "DO_NOT_ORDER.txt"}
    review_names = {"filled-4layer.kicad_pcb", "manifest.json", "drc.json", "DO_NOT_ORDER.txt"}
    fill, review = combined / "fill", combined / "review"
    plots = review / "plots"
    def inventory(directory, expected):
        if (directory.is_symlink() or not directory.is_dir()
                or {p.name for p in directory.iterdir()} != expected):
            raise Rejected("Unexpected detached zoned review inventory")
    inventory(combined, {"fill", "review", "zone-model-review.json"})
    inventory(fill, fill_names)
    inventory(review, review_names | {"plots"})
    if plots.is_symlink() or not plots.is_dir():
        raise Rejected("Invalid detached zoned plot directory")
    plot_paths = sorted(plots.iterdir())
    if (not 11 <= len(plot_paths) <= 16
            or any(not p.name.isascii() or not p.name[:1].isalnum() or len(p.name) > 180
                   or any(not (c.isalnum() or c in "_.-") for c in p.name) for p in plot_paths)):
        raise Rejected("Invalid detached zoned plot inventory")
    paths = [combined / "zone-model-review.json"] + [fill / n for n in sorted(fill_names)] + [
        review / n for n in sorted(review_names)] + plot_paths
    if (any(p.is_symlink() or not p.is_file() or not 0 < p.stat().st_size <= MAX_RESULT for p in paths)
            or sum(p.stat().st_size for p in paths) + len(source) > MAX_RESULT):
        raise Rejected("Invalid or oversized detached zoned review output")
    digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
    e, f, m = [read_json(p) for p in (combined / "zone-model-review.json",
                                     fill / "zone-provenance.json", review / "manifest.json")]
    flags = ("orderReady", "sourceModelParityVerified", "assemblyVerified", "stackupQualified")
    for obj, fmt in ((e, "pcbwb-detached-zone-model-review"), (f, "pcbwb-detached-zone-fill-review"),
                     (m, "pcbwb-detached-filled-four-layer-review")):
        if (not isinstance(obj, dict) or obj.get("format") != fmt
                or type(obj.get("version")) is not int or obj["version"] != 1
                or any(obj.get(k) is not False for k in flags)):
            raise Rejected("Invalid detached zoned review approval flags")
    required = {"F.Cu", "In1.Cu", "In2.Cu", "B.Cu", "F.Mask", "B.Mask",
                "F.Paste", "B.Paste", "F.SilkS", "B.SilkS", "Edge.Cuts"}
    copper = {"F.Cu", "In1.Cu", "In2.Cu", "B.Cu"}
    layers, names = m.get("layers"), m.get("files")
    actual = {p.name: digest(p) for p in plot_paths}
    hashes = {n: digest(fill / n) for n in inputs}
    filled_hash = digest(fill / "reference-4layer.kicad_pcb")
    if (e.get("gerberVerified") is not True or f.get("gerberVerified") is not False
            or m.get("independentDrcExecuted") is not True
            or e.get("inputs") != hashes or f.get("inputs") != hashes
            or e.get("fillProvenanceSha256") != digest(fill / "zone-provenance.json")
            or e.get("reviewManifestSha256") != digest(review / "manifest.json")
            or any(obj.get("filledBoardSha256") != filled_hash for obj in (e, f, m))
            or digest(review / "filled-4layer.kicad_pcb") != filled_hash
            or m.get("inputSha256") != {"board": hashes["unfilled-4layer.kicad_pcb"],
                                       "rules": hashes["reference-4layer.kicad_dru"], "filledBoard": filled_hash}
            or f.get("drcSha256") != digest(fill / "drc.json")
            or f.get("fillReportSha256") != digest(fill / "zone-fill-review.json")
            or m.get("drcSha256") != digest(review / "drc.json")
            or not isinstance(layers, dict) or set(layers) != required or names != actual
            or any(not isinstance(v, dict) or not isinstance(v.get("file"), str)
                   or v["file"] not in actual or v.get("sha256") != actual[v["file"]] for v in layers.values())
            or len({v["file"] for v in layers.values()}) != len(required)
            or read_json(fill / "model.json") != json.loads(source)
            or read_json(fill / "catalog.json") != read_json(catalog)
            or read_json(fill / "footprints.json") != read_json(pads)):
        raise Rejected("Detached zoned review provenance or file hash mismatch")
    zones = f.get("zoneParity")
    zone_plot = m.get("stackParity", {}).get("zoneCopperParity")
    if (not isinstance(zones, list) or not 1 <= len(zones) <= 16 or e.get("zoneParity") != zones
            or not isinstance(zone_plot, dict) or set(zone_plot) != copper):
        raise Rejected("Invalid detached zone parity")
    totals = dict.fromkeys(copper, 0)
    for zone in zones:
        if (not isinstance(zone, dict) or not isinstance(zone.get("layer"), str) or zone["layer"] not in copper
                or type(zone.get("filledPolygons")) is not int or zone["filledPolygons"] <= 0):
            raise Rejected("Invalid detached zone contour count")
        totals[zone["layer"]] += zone["filledPolygons"]
    if any(not isinstance(zone_plot[layer], dict) or type(zone_plot[layer].get("regions")) is not int
           or zone_plot[layer]["regions"] != total for layer, total in totals.items()):
        raise Rejected("Detached zone fill/plot contour mismatch")
    assembly_paths = detached_assembly_files(review, assembly, zoned=combined)
    if sum(p.stat().st_size for p in paths + assembly_paths) + len(source) > MAX_RESULT:
        raise Rejected("Detached zoned review and assembly output exceeds size limit")
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("source-project.json", source)
        for p in paths:
            archive.write(p, p.relative_to(combined).as_posix())
        for p in assembly_paths:
            archive.write(p, "assembly-review/" + p.name)
    if output.tell() > MAX_RESULT:
        raise Rejected("Detached zoned ZIP exceeds size limit")
    return output.getvalue()


def mixed_review_input(source, *, four_layer=False):
    """Accept the persistent mixed document, never a client-selected path."""
    try:
        doc = json.loads(source)
        if (not isinstance(doc, dict) or set(doc) != {"format", "version", "project", "evidence"}
                or doc["format"] != "pcbwb-persistent-mixed-review"
                or type(doc["version"]) is not int or doc["version"] != 1
                or not isinstance(doc["project"], dict)
                or type(doc["project"].get("schemaVersion")) is not int
                or doc["project"]["schemaVersion"] != (4 if four_layer else 3)
                or not isinstance(doc["evidence"], list)):
            raise ValueError()
        return doc
    except (ValueError, UnicodeError, RecursionError):
        raise Rejected("Invalid persistent mixed review document")


def validate_mixed_parts_delivery(manifest, payload, *, local_evidence=False, allow_mixed_sides=False):
    """Bind optional parts and model anchors to this exact normalized design."""
    from .workspace_assembly_position import audit_review_parts, rows, HEADER, BOM_HEADER, number
    try:
        review = manifest["assemblyReview"]
        anchor = json.loads(payload["REVIEW_ONLY-anchor-audit.json"])
        design = json.loads(payload["design.json"])
        components = design["project"]["components"]
        revision = hashlib.sha256(payload["design.json"]).hexdigest()
        count = review["count"]
        if (type(count) is not int or not 1 <= count <= 100 or len(components) != count
                or review["scope"] != ("local-evidence-model-datum-only-not-jlcpcb-cpl" if local_evidence else "model-datum-only-not-jlcpcb-cpl")
                or (local_evidence and any(review.get(k) is not False for k in ("sourceAuthenticityVerified", "partIdentityVerified")))
                or review["revisionSha256"] != revision
                or not isinstance(review["files"], list) or len(review["files"]) != 3
                or set(review["files"]) != MIXED_PARTS_FILES
                or anchor["format"] != "pcbwb-detached-review-anchor-audit"
                or type(anchor["version"]) is not int or anchor["version"] != 1
                or anchor["revisionSha256"] != revision
                or type(anchor["reviewPartsCount"]) is not int or anchor["reviewPartsCount"] != count
                or anchor["reviewPartsPlacementParity"] is not True
                or any(v.get(k) is not True for v in (review, anchor) for k in ("anchorParity", "modelAngleParity"))
                or any(v.get(k) is not False for v in (review, anchor)
                       for k in ("centroidVerified", "rotationVerified", "assemblyVerified", "orderReady"))
                or any(anchor[k] != hashlib.sha256(payload[n]).hexdigest() for k, n in (
                    ("boardSha256", "reference.kicad_pcb"), ("reviewPartsSha256", "REVIEW_ONLY-parts.csv"),
                    ("placementSha256", "REVIEW_ONLY-placement.csv")))):
            raise ValueError()
        bom, placement = payload["REVIEW_ONLY-parts.csv"], payload["REVIEW_ONLY-placement.csv"]
        audit_review_parts(bom, placement, revision, count)
        model = rows(placement, HEADER)
        parts = rows(bom, BOM_HEADER)
        expected = {c["ref"]: c for c in components}
        positions = anchor["placements"]
        if (len(expected) != count or not isinstance(positions, list) or len(positions) != count
                or set(expected) != set(model) or set(expected) != {p["ref"] for p in positions}):
            raise ValueError()
        for p in positions:
            ref = p["ref"]
            c, m = expected[ref], model[ref]
            pcb = c["pcb"]
            x, y, angle = (number(m[k]) for k in HEADER[4:7])
            side = {"top": "Top", "bottom": "Bottom"}.get(pcb.get("side", "top"))
            if (side is None or (not allow_mixed_sides and side != "Top")
                    or parts[ref]["LCSC"] != c["lcsc"] or m["Status"] != "REVIEW_ONLY_DO_NOT_ORDER"
                    or m["Revision SHA-256"] != revision or m["Model side"] != side
                    or p["side"] != side
                    or angle not in (0, 90, 180, 270)
                    or (x, y, angle) != (pcb["x"], pcb["y"], pcb["rotation"])
                    or (x, y, angle) != (p["modelXmm"], p["modelYmm"], p["modelRotationDeg"])
                    or abs(number(p["kiCadXmm"]) - (100+x)) > 0.000002
                    or abs(number(p["kiCadYmm"]) - (y-100)) > 0.000002
                    or min((number(p["kiCadRotationDeg"])-angle) % 360,
                           (angle-number(p["kiCadRotationDeg"])) % 360) > 0.000002):
                raise ValueError()
    except (KeyError, TypeError, ValueError, AttributeError, UnicodeError, csv.Error):
        raise Rejected("Mixed parts/anchor identity mismatch")


def mixed_review_bundle(output, source, *, parts_review=False):
    """Recheck exact fresh output inventory, hashes and review-only flags before delivery."""
    def take(path):
        if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= MAX_REPORT:
            raise Rejected("Invalid mixed review output file")
        return path.read_bytes()

    fixed = {"design.json", "reference.kicad_pcb", "reference.kicad_dru", "drc.json"}
    if parts_review:
        fixed |= MIXED_PARTS_FILES
    if output.is_symlink() or not output.is_dir() or {p.name for p in output.iterdir()} != fixed | {"plots", "review-manifest.json"}:
        raise Rejected("Unexpected mixed review inventory")
    raw = take(output / "review-manifest.json")
    manifest = json.loads(raw)
    if (not isinstance(manifest, dict) or manifest.get("format") != "pcbwb-mixed-fabrication-review"
            or type(manifest.get("version")) is not int or manifest["version"] != 1
            or manifest.get("status") != "review-only"
            or any(manifest.get(k) is not False for k in ("orderReady", "manufacturingQualified"))
            or not isinstance(manifest.get("files"), dict)):
        raise Rejected("Invalid mixed review manifest")
    if ("assemblyReview" in manifest) != parts_review:
        raise Rejected("Unexpected mixed assembly review scope")
    files = manifest["files"]
    names = set(files) - fixed
    if (not fixed <= set(files) or len(names) != 7
            or any(not re.fullmatch(r"plots/reference[\w.-]*", n, re.ASCII) for n in names)):
        raise Rejected("Invalid mixed review plot names")
    plots = output / "plots"
    if plots.is_symlink() or not plots.is_dir() or {p.name for p in plots.iterdir()} != {Path(n).name for n in names}:
        raise Rejected("Unexpected mixed review plots")
    gerber, drill = manifest.get("gerber"), manifest.get("drill")
    try:
        if set(gerber["layers"]) != {"F.Cu", "B.Cu"} or set(gerber["maskGeometry"]) != {"F.Mask", "B.Mask"}:
            raise ValueError()
        audited = [gerber["outlineIdentity"], gerber["frontPasteGeometry"],
                   *gerber["layers"].values(), *gerber["maskGeometry"].values()]
        identities = [drill["file"], *[v["file"] for v in audited]]
        if (gerber.get("outlineGeometryVerified") is not True or gerber.get("orderReady") is not False
                or drill.get("orderReady") is not False or drill.get("platingQualified") is not False
                or drill["sha256"] != files["plots/" + drill["file"]]["sha256"]
                or type(drill.get("platedComponentHoles")) is not int or drill["platedComponentHoles"] < 1
                or type(drill.get("platedViaHoles")) is not int or drill["platedViaHoles"] < 0
                or any(v["platedPadFlashes"] != drill["platedComponentHoles"] or
                       v["viaFlashes"] != drill["platedViaHoles"] for v in gerber["layers"].values())
                or any(v["platedPadOpenings"] != drill["platedComponentHoles"] or v["viaOpenings"] != 0
                       for v in gerber["maskGeometry"].values())
                or any(v["sha256"] != files["plots/" + v["file"]]["sha256"] for v in audited)):
            raise ValueError()
        if len(set(identities)) != 7 or {"plots/" + n for n in identities} != names:
            raise ValueError()
    except (KeyError, TypeError, ValueError, AttributeError):
        raise Rejected("Mixed review layer identity mismatch")
    payload = {"review-manifest.json": raw, "submitted-design.json": source}
    total = len(raw) + len(source)
    for name, record in files.items():
        data = take(output / name)
        total += len(data)
        if (total > MAX_RESULT or not isinstance(record, dict)
                or type(record.get("bytes")) is not int or record["bytes"] != len(data)
                or record.get("sha256") != hashlib.sha256(data).hexdigest()):
            raise Rejected("Mixed review file hash or size mismatch")
        payload[name] = data
    if json.loads(payload["design.json"]) != mixed_review_input(source):
        raise Rejected("Mixed review source mismatch")
    report = json.loads(payload["drc.json"])
    drc = manifest.get("drc")
    if (not isinstance(report, dict) or not isinstance(report.get("violations"), list)
            or report.get("unconnected_items") != [] or not isinstance(drc, dict)
            or drc != {"findings": len(report["violations"]), "errors": 0, "unconnected": 0}
            or any(not isinstance(v, dict) or v.get("severity") != "warning" for v in report["violations"])):
        raise Rejected("Mixed review DRC mismatch")
    if parts_review:
        validate_mixed_parts_delivery(manifest, payload)
        payload["DO_NOT_ORDER.txt"] = b"REVIEW ONLY. Model anchors, not component centroids or JLCPCB CPL. No manufacturing or assembly qualification. No production BOM/CPL or silkscreen.\n"
    else:
        payload["DO_NOT_ORDER.txt"] = b"REVIEW ONLY. No manufacturing or assembly qualification. No BOM/CPL or silkscreen.\n"
    result = io.BytesIO()
    with zipfile.ZipFile(result, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in sorted(payload.items()):
            archive.writestr(name, data)
    if result.tell() > MAX_RESULT:
        raise Rejected("Mixed review ZIP exceeds size limit")
    return result.getvalue()


def mixed_route_candidate(source, candidate, *, four_layer=False):
    """Check that a trusted solver returned an append-only candidate, not a new design."""
    original = mixed_review_input(source, four_layer=four_layer)
    result = mixed_review_input(candidate, four_layer=four_layer)
    old, new = original["project"], result["project"]
    before, after = old.get("routes"), new.get("routes")
    nets = old.get("nets")
    if (not isinstance(before, list) or not isinstance(after, list)
            or not isinstance(nets, list)
            or original["evidence"] != result["evidence"]
            or {k: v for k, v in old.items() if k != "routes"}
            != {k: v for k, v in new.items() if k != "routes"}
            or after[:len(before)] != before
            or not len(before) < len(after) <= len(before) + 8):
        raise Rejected("Mixed route modified the original design")
    try:
        def pin_key(pin):
            if (set(pin) != {"ref", "pin"} or not isinstance(pin["ref"], str)
                    or not isinstance(pin["pin"], str)):
                raise ValueError()
            return pin["ref"], pin["pin"]

        groups = {}
        for net in nets:
            parents = {pin_key(pin): pin_key(pin) for pin in net["pins"]}
            if net["name"] in groups or len(parents) != len(net["pins"]):
                raise ValueError()
            groups[net["name"]] = parents

        def root(parents, pin):
            while parents[pin] != pin:
                pin = parents[pin]
            return pin

        def join(route):
            parents = groups[route["net"]]
            a = root(parents, pin_key(route["from"]))
            b = root(parents, pin_key(route["to"]))
            if a == b:
                return False
            parents[b] = a
            return True

        for route in before:
            join(route)
        if len({route["id"] for route in after}) != len(after):
            raise ValueError()
        for route in after[len(before):]:
            if (set(route) != {"id", "net", "from", "to", "layer", "width", "waypoints"}
                    or route["layer"] != "top" or route["width"] != .25
                    or not isinstance(route["waypoints"], list)
                    or len(route["waypoints"]) > 100 or not join(route)):
                raise ValueError()
        if any(len({root(parents, pin) for pin in parents}) > 1
               for parents in groups.values()):
            raise ValueError()
    except (KeyError, TypeError, ValueError):
        raise Rejected("Mixed route returned incomplete or unexpected connections")
    return {
        "format": "pcbwb-mixed-route-candidate", "version": 1,
        "sourceSha256": hashlib.sha256(source).hexdigest(),
        "candidate": result, "addedRoutes": len(after) - len(before),
        "independentDrc": False, "orderReady": False,
    }


def common_four_layer_route(source):
    """Isolated append-only draft routing; no independent DRC or approval."""
    try:
        request = json.loads(source)
        if (not isinstance(request, dict) or set(request) != {"document", "localEvidence"}
                or type(request["localEvidence"]) is not bool):
            raise ValueError()
        snapshot_bytes = json.dumps(request["document"], ensure_ascii=False,
                                    allow_nan=False, separators=(",", ":")).encode("utf8")
        doc = mixed_review_input(snapshot_bytes, four_layer=True)
        board = doc["project"].get("board")
        if (not isinstance(board, dict) or type(board.get("copperLayerCount")) is not int
                or board["copperLayerCount"] != 4 or not 0 < len(snapshot_bytes) <= MAX_INPUT):
            raise ValueError()
    except (ValueError, TypeError, UnicodeError, RecursionError):
        raise Rejected("Common four-layer document and explicit localEvidence boolean required")
    with tempfile.TemporaryDirectory(prefix="pcbwb-common-four-route-") as directory:
        work = Path(directory)
        snapshot, result_path = work / "source.json", work / "candidate.json"
        snapshot.write_bytes(snapshot_bytes)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        command = ["bun", "run", str(ROOT / "scripts/workspace-common-four-layer-route.mjs"), str(snapshot)]
        if request["localEvidence"]:
            command.append("--local-evidence")
        with result_path.open("wb") as output:
            if run_stage(command, ROOT, env, stdout=output):
                raise Rejected("Common four-layer routing failed (unsupported geometry or no complete candidate)")
        if not 0 < result_path.stat().st_size <= MAX_INPUT:
            raise Rejected("Common four-layer route candidate outside size limit")
        report = mixed_route_candidate(snapshot_bytes, result_path.read_bytes(), four_layer=True)
        report.update(format="pcbwb-common-four-layer-route-candidate",
                      sourceSha256=hashlib.sha256(source).hexdigest(),
                      localEvidence=request["localEvidence"])
        data = json.dumps(report, allow_nan=False, separators=(",", ":")).encode()
        if len(data) > MAX_REPORT:
            raise Rejected("Common four-layer route report outside size limit")
        return data


def mixed_review_route(source):
    """Return a detached, revision-bound candidate; adoption and DRC are separate."""
    mixed_review_input(source)
    with tempfile.TemporaryDirectory(prefix="pcbwb-mixed-route-") as directory:
        work = Path(directory)
        snapshot, result_path = work / "source.json", work / "candidate.json"
        snapshot.write_bytes(source)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        command = ["bun", "run", str(ROOT / "scripts/workspace-mixed-route.mjs"), str(snapshot)]
        with result_path.open("wb") as output:
            if run_stage(command, ROOT, env, stdout=output):
                raise Rejected("Mixed routing failed (unsupported geometry or no complete candidate)")
        if not 0 < result_path.stat().st_size <= MAX_INPUT:
            raise Rejected("Mixed route candidate outside size limit")
        report = mixed_route_candidate(source, result_path.read_bytes())
        data = json.dumps(report, allow_nan=False, separators=(",", ":")).encode()
        if len(data) > MAX_REPORT:
            raise Rejected("Mixed route report outside size limit")
        return data


def mixed_parts_review_fabrication(source):
    return mixed_review_fabrication(source, parts_review=True)


def mixed_review_fabrication(source, *, parts_review=False):
    mixed_review_input(source)
    with tempfile.TemporaryDirectory(prefix="pcbwb-mixed-hosted-") as directory:
        work = Path(directory)
        input_path, output = work / "submitted.json", work / "review"
        input_path.write_bytes(source)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env["QT_QPA_PLATFORM"] = "offscreen"
        command = ["node", str(ROOT / "scripts/mixed-review-export.mjs"), str(input_path), str(output)]
        if parts_review:
            command.append("--parts-review")
        if run_stage(command, work, env):
            raise Rejected("Mixed review fabrication failed (unsupported, unrouted or invalid geometry)")
        return mixed_review_bundle(output, source, parts_review=parts_review)


def validate_common_local_scope(manifest, design, *, local_evidence=False):
    """Bind the explicitly selected trust scope to the actual used evidence."""
    used = {c["lcsc"] for c in design["project"]["components"]}
    local_ids = sorted({e["candidate"]["lcsc"] for e in design["evidence"]
                        if e.get("registeredDraft") is not True and e["candidate"]["lcsc"] in used})
    if local_evidence:
        expected = {"partIds": local_ids, "sourceAuthenticityVerified": False,
                    "partIdentityVerified": False, "assemblyVerified": False, "orderReady": False}
        report = manifest.get("localEvidenceReview")
        if (not local_ids or not isinstance(report, dict) or set(report) != set(expected)
                or report["partIds"] != local_ids
                or any(report[k] is not False for k in expected if k != "partIds")):
            raise ValueError("Local evidence review scope mismatch")
    elif local_ids or "localEvidenceReview" in manifest:
        raise ValueError("Local evidence cannot use registered delivery")


def local_tht_review_input(source, *, four_layer=False, zoned=False):
    """Bound the explicit local identity envelope before invoking the full CLI validator."""
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("duplicate key")
            result[key] = value
        return result

    def nonfinite(value):
        raise ValueError("nonfinite number")

    try:
        if not 0 < len(source) <= MAX_INPUT:
            raise ValueError()
        doc = json.loads(source.decode("utf8"), object_pairs_hook=unique, parse_constant=nonfinite)
        if (not isinstance(doc, dict) or set(doc) != {"format", "version", "project", "evidence", "localParts"}
                or doc["format"] != "pcbwb-local-tht-common-review"
                or type(doc["version"]) is not int or doc["version"] != (2 if four_layer else 1)
                or not isinstance(doc["project"], dict)
                or set(doc["project"]) != ({"board", "components", "name", "nets", "routes", "schemaVersion"} | ({"zones"} if zoned else set()))
                or (zoned and (not isinstance(doc["project"]["zones"], list) or not 1 <= len(doc["project"]["zones"]) <= 16))
                or type(doc["project"]["schemaVersion"]) is not int or doc["project"]["schemaVersion"] != (4 if four_layer else 3)
                or (four_layer and (not isinstance(doc["project"]["board"], dict)
                    or type(doc["project"]["board"].get("copperLayerCount")) is not int
                    or doc["project"]["board"]["copperLayerCount"] != 4))
                or not isinstance(doc["localParts"], list) or not 1 <= len(doc["localParts"]) <= 16
                or not isinstance(doc["evidence"], list)
                or not isinstance(doc["project"]["components"], list)):
            raise ValueError()
        ids = []
        for part in doc["localParts"]:
            if (not isinstance(part, dict) or set(part) != {"id", "reference"}
                    or not isinstance(part["id"], str)
                    or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,39}", part["id"])):
                raise ValueError()
            ids.append(part["id"])
        if len(set(ids)) != len(ids):
            raise ValueError()
        used = set()
        for component in doc["project"]["components"]:
            if not isinstance(component, dict):
                raise ValueError()
            if "localPartId" in component:
                if component["localPartId"] not in ids or "lcsc" in component:
                    raise ValueError()
                used.add(component["localPartId"])
        if not used:
            raise ValueError()
        return doc
    except (ValueError, TypeError, KeyError, UnicodeError, RecursionError) as exc:
        raise Rejected("Invalid explicit local THT review document") from exc


def validate_local_tht_delivery(manifest, design, *, parts_review=False):
    """Check the local-only scope without treating design-local IDs as supplier IDs."""
    expected = sorted({c["localPartId"] for c in design["project"]["components"] if "localPartId" in c})
    scope = manifest["localThtReview"]
    net = manifest["netAudit"]
    drill = manifest["drill"]
    gerber = manifest["gerber"]
    if (scope["partIds"] != expected or not expected
            or any(scope.get(k) is not False for k in ("sourceAuthenticityVerified", "partIdentityVerified",
                                                       "assemblyVerified", "orderReady"))
            or ("assemblyReview" in manifest) != parts_review or "localEvidenceReview" in manifest
            or drill["platedComponentHoles"] <= 0
            or net["serializedNetAssignmentsVerified"] is not True
            or net["gerberNetAttributesVerified"] is not False or net["orderReady"] is not False
            or any(type(net[k]) is not int or net[k] < 0 for k in ("pads", "tracks", "vias"))
            or net["pads"] != drill["platedComponentHoles"] + gerber["frontPasteGeometry"]["padFlashes"]
            or net["vias"] != drill["platedViaHoles"]
            or net["tracks"] != sum(c["tracks"] for c in gerber["layers"].values())
            or any(type(c.get("regions")) is not int or c["regions"] != 0 for c in gerber["layers"].values())):
        raise ValueError("Invalid local THT delivery scope")


def validate_local_tht_parts_delivery(manifest, payload, design, *, four_layer=False):
    """Recheck the CLI's exact report/CSV bindings, not supplier qualification."""
    from .local_tht_assembly_position import audit_local_tables, POS_HEADER
    a = manifest["assemblyReview"]
    p = json.loads(payload["REVIEW_ONLY-anchor-audit.json"])
    files = manifest["files"]
    revision = files["design.json"]["sha256"]
    count = len(design["project"]["components"])
    if (a["scope"] != "local-tht-model-datum-only-not-jlcpcb-cpl"
            or a["revisionSha256"] != revision
            or type(a["count"]) is not int or a["count"] != count
            or not isinstance(a["files"], list) or len(a["files"]) != 3
            or set(a["files"]) != MIXED_PARTS_FILES
            or any(a.get(k) is not False for k in ("sourceAuthenticityVerified", "partIdentityVerified"))
            or p["format"] != "pcbwb-detached-review-anchor-audit"
            or type(p["version"]) is not int or p["version"] != 1
            or p["revisionSha256"] != revision
            or type(p["reviewPartsCount"]) is not int or p["reviewPartsCount"] != count
            or p["reviewPartsPlacementParity"] is not True
            or p["boardSha256"] != files["reference.kicad_pcb"]["sha256"]
            or p["reviewPartsSha256"] != files["REVIEW_ONLY-parts.csv"]["sha256"]
            or p["placementSha256"] != files["REVIEW_ONLY-placement.csv"]["sha256"]
            or not re.fullmatch(r"[0-9a-f]{64}", p["kiCadPositionsSha256"])
            or any(v.get(k) is not True for v in (a, p) for k in ("anchorParity", "modelAngleParity"))
            or any(v.get(k) is not False for v in (a, p)
                   for k in ("centroidVerified", "rotationVerified", "assemblyVerified", "orderReady"))
            or not isinstance(p["placements"], list) or len(p["placements"]) != count):
        raise ValueError("Invalid local THT parts review scope")
    # The real KiCad position export has already been run by the CLI. Replay
    # the strict table audit using the reported board anchors, not new geometry.
    stream = io.StringIO(newline="")
    writer = csv.writer(stream)
    writer.writerow(POS_HEADER)
    for v in p["placements"]:
        if v["side"] != "Top" or any(type(v[k]) not in (int, float) for k in
                ("modelXmm", "modelYmm", "modelRotationDeg", "kiCadXmm", "kiCadYmm", "kiCadRotationDeg")):
            raise ValueError("Invalid local THT anchor report")
        writer.writerow([v["ref"], "REFERENCE ONLY", "ReferenceOnly", v["kiCadXmm"],
                         v["kiCadYmm"], v["kiCadRotationDeg"], "top"])
    expected = audit_local_tables(design, payload["REVIEW_ONLY-parts.csv"],
                                  payload["REVIEW_ONLY-placement.csv"], stream.getvalue().encode(),
                                  four_layer=four_layer)
    if expected != p["placements"]:
        raise ValueError("Local THT anchor report mismatch")


def common_review_delivery(output, source, *, local_evidence=False, local_tht=False, local_tht_parts=False, local_tht_four=False):
    """Validate the fresh CLI archive against the exact submitted design before delivery."""
    if (local_tht_four or local_tht_parts) and (not local_tht or local_evidence):
        raise Rejected("Invalid local four-layer delivery scope")
    plot_count = 9 if local_tht_four else 7
    try:
        if output.is_symlink() or not output.is_file() or not 0 < output.stat().st_size <= MAX_RESULT:
            raise ValueError()
        body = output.read_bytes()
        with zipfile.ZipFile(io.BytesIO(body)) as archive:
            entries = archive.infolist()
            names = [entry.filename for entry in entries]
            if (len(names) != (plot_count + (5 if local_tht and not local_tht_parts else 8)) or len(set(names)) != len(names)
                    or any(e.is_dir() or not 0 < e.file_size <= MAX_RESULT for e in entries)
                    or sum(e.file_size for e in entries) > MAX_RESULT
                    or "review-manifest.json" not in names):
                raise ValueError()
            manifest = json.loads(archive.read("review-manifest.json"))
            fixed = {"design.json", "reference.kicad_pcb", "reference.kicad_dru", "drc.json"}
            if not local_tht or local_tht_parts:
                fixed |= MIXED_PARTS_FILES
            files = manifest["files"]
            plots = set(files) - fixed
            if (manifest["format"] != (("pcbwb-local-tht-four-layer-parts-review" if local_tht_parts else "pcbwb-local-tht-four-layer-fabrication-review") if local_tht_four else "pcbwb-local-tht-parts-review" if local_tht_parts else "pcbwb-local-tht-fabrication-review" if local_tht else "pcbwb-common-fabrication-review")
                    or type(manifest["version"]) is not int or manifest["version"] != 1
                    or manifest["status"] != "review-only"
                    or manifest["independentDrcExecuted"] is not True
                    or any(manifest[k] is not False for k in ("orderReady", "manufacturingQualified"))
                    or not isinstance(files, dict) or not fixed <= set(files) or len(plots) != plot_count
                    or any(not re.fullmatch(r"plots/reference[A-Za-z0-9_.-]*", n) for n in plots)
                    or set(names) != set(files) | {"review-manifest.json"}):
                raise ValueError()
            payload = {}
            for name, record in files.items():
                data = archive.read(name)
                if (type(record["bytes"]) is not int or record["bytes"] != len(data)
                        or record["sha256"] != hashlib.sha256(data).hexdigest()):
                    raise ValueError()
                payload[name] = data
            if archive.testzip() is not None:
                raise ValueError()
        design = json.loads(payload["design.json"])
        if (design != (local_tht_review_input(source, four_layer=local_tht_four) if local_tht else mixed_review_input(source))
                or manifest["documentSha256"] != files["design.json"]["sha256"]
                or manifest["boardSha256"] != files["reference.kicad_pcb"]["sha256"]):
            raise ValueError()
        drc, report = manifest["drc"], json.loads(payload["drc.json"])
        if (drc["sha256"] != files["drc.json"]["sha256"]
                or drc["rulesSha256"] != files["reference.kicad_dru"]["sha256"]
                or type(drc["errors"]) is not int or drc["errors"] != 0
                or type(drc["unconnected"]) is not int or drc["unconnected"] != 0
                or report["unconnected_items"] != [] or not isinstance(report["violations"], list)
                or type(drc["findings"]) is not int or drc["findings"] != len(report["violations"])
                or any(v["severity"] != "warning" for v in report["violations"])):
            raise ValueError()
        drill, gerber = manifest["drill"], manifest["gerber"]
        tht, vias = drill["platedComponentHoles"], drill["platedViaHoles"]
        if type(tht) is not int or type(vias) is not int or min(tht, vias) < 0:
            raise ValueError()
        hole_class = ("mixed" if vias else "component-only") if tht else ("via-only" if vias else "drill-free")
        if (drill["holeClass"] != hole_class or drill["file"] != "reference.drl"
                or drill["orderReady"] is not False or drill["platingQualified"] is not False
                or gerber["orderReady"] is not False or gerber["outlineGeometryVerified"] is not True
                or set(gerber["layers"]) != ({"F.Cu", "B.Cu", "In1.Cu", "In2.Cu"} if local_tht_four else {"F.Cu", "B.Cu"})
                or set(gerber["maskGeometry"]) != {"F.Mask", "B.Mask"}):
            raise ValueError()
        smd = gerber["frontPasteGeometry"]["padFlashes"]
        if (type(smd) is not int or smd < 0 or smd + tht == 0
                or gerber["mountClass"] != (("mixed" if smd else "tht-only") if tht else "smd-only")
                or gerber["frontPasteGeometry"]["stencilQualified"] is not False
                or gerber["frontPasteGeometry"]["orderReady"] is not False):
            raise ValueError()
        for copper, mask, count in (("F.Cu", "F.Mask", smd), ("B.Cu", "B.Mask", 0)):
            c, m = gerber["layers"][copper], gerber["maskGeometry"][mask]
            if (c["smdPadFlashes"] != count or c["platedPadFlashes"] != tht or c["viaFlashes"] != vias
                    or m["smdPadOpenings"] != count or m["platedPadOpenings"] != tht or m["viaOpenings"] != 0
                    or m["maskQualified"] is not False or m["orderReady"] is not False):
                raise ValueError()
        if local_tht_four:
            for layer in ("In1.Cu", "In2.Cu"):
                c = gerber["layers"][layer]
                if (c["smdPadFlashes"] != 0 or c["platedPadFlashes"] != tht or c["viaFlashes"] != vias
                        or type(c["tracks"]) is not int or c["tracks"] < 0):
                    raise ValueError()
        audits = [drill, gerber["outlineIdentity"], gerber["frontPasteGeometry"],
                  *gerber["layers"].values(), *gerber["maskGeometry"].values()]
        identities = ["plots/" + a["file"] for a in audits]
        if (len(set(identities)) != plot_count or set(identities) != plots
                or any(a["sha256"] != files[n]["sha256"] for a, n in zip(audits, identities))):
            raise ValueError()
        if local_tht:
            validate_local_tht_delivery(manifest, design, parts_review=local_tht_parts)
            if local_tht_parts:
                validate_local_tht_parts_delivery(manifest, payload, design, four_layer=local_tht_four)
        else:
            validate_common_local_scope(manifest, design, local_evidence=local_evidence)
            validate_mixed_parts_delivery(manifest, payload, local_evidence=local_evidence)
        return body
    except (ValueError, TypeError, KeyError, AttributeError, UnicodeError, RecursionError,
            OSError, csv.Error, zipfile.BadZipFile, RuntimeError, NotImplementedError) as exc:
        raise Rejected("Invalid common review ZIP or snapshot binding") from exc


def common_review_fabrication(source, *, local_evidence=False):
    mixed_review_input(source)
    with tempfile.TemporaryDirectory(prefix="pcbwb-common-hosted-") as directory:
        work = Path(directory)
        input_path, output = work / "submitted.json", work / "review.zip"
        input_path.write_bytes(source)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env["QT_QPA_PLATFORM"] = "offscreen"
        command = ["node", str(ROOT / "scripts/common-drill-review.mjs"), str(input_path),
                   "--gerbers", "--drc", "--parts-review"]
        if local_evidence:
            command.append("--local-evidence")
        # The common CLI requires --zip NEW.zip to be the final option pair.
        command.extend(["--zip", str(output)])
        if run_stage(command, work, env):
            raise Rejected("Common review fabrication failed (unsupported, unrouted or invalid geometry)")
        return common_review_delivery(output, source, local_evidence=local_evidence)


def local_tht_review_fabrication(source, *, parts_review=False, four_layer=False):
    local_tht_review_input(source, four_layer=four_layer)
    with tempfile.TemporaryDirectory(prefix="pcbwb-local-tht-hosted-") as directory:
        work = Path(directory)
        input_path, output = work / "submitted.json", work / "review.zip"
        input_path.write_bytes(source)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env["QT_QPA_PLATFORM"] = "offscreen"
        command = ["node", str(ROOT / "scripts/common-drill-review.mjs"), str(input_path),
                   "--local-tht-four-layer" if four_layer else "--local-tht", "--gerbers", "--drc"]
        if parts_review:
            command.append("--parts-review")
        command.extend(["--zip", str(output)])
        if run_stage(command, work, env):
            raise Rejected("Local THT fabrication review failed (unsupported, unrouted or invalid geometry)")
        return common_review_delivery(output, source, local_tht=True, local_tht_parts=parts_review, local_tht_four=four_layer)


def common_single_four_delivery(output, source, *, parts_review=False):
    """Fail closed on inventory, scope, hash, DRC and net-summary inconsistencies."""
    try:
        if output.is_symlink() or not output.is_file() or not 0 < output.stat().st_size <= MAX_RESULT:
            raise ValueError()
        body = output.read_bytes()
        with zipfile.ZipFile(io.BytesIO(body)) as archive:
            entries = archive.infolist()
            names = [e.filename for e in entries]
            expected_count = 18 if parts_review else 15
            if (len(names) != expected_count or len(set(names)) != expected_count
                    or any(e.is_dir() or not 0 < e.file_size <= MAX_RESULT for e in entries)
                    or sum(e.file_size for e in entries) > MAX_RESULT):
                raise ValueError()
            m = json.loads(archive.read("review-manifest.json"))
            files = m["files"]
            fixed = {"design.json", "reference.kicad_pcb", "reference.kicad_dru", "drc.json"}
            if parts_review:
                fixed |= MIXED_PARTS_FILES
            expected_format = ("pcbwb-common-single-mount-four-layer-parts-review" if parts_review
                               else "pcbwb-common-single-mount-four-layer-fabrication-review")
            plots = set(files) - fixed
            if (m["format"] != expected_format
                    or type(m["version"]) is not int or m["version"] != 1
                    or m["status"] != "review-only" or m["independentDrcExecuted"] is not True
                    or any(m[k] is not False for k in ("orderReady", "manufacturingQualified"))
                    or ("assemblyReview" in m) != parts_review or "localEvidenceReview" in m
                    or not fixed <= set(files) or len(plots) != 10
                    or any(not re.fullmatch(r"plots/reference[A-Za-z0-9_.-]*", n) for n in plots)
                    or set(names) != set(files) | {"review-manifest.json"}):
                raise ValueError()
            payload = {}
            for name, record in files.items():
                data = archive.read(name)
                if (type(record["bytes"]) is not int or record["bytes"] != len(data)
                        or record["sha256"] != hashlib.sha256(data).hexdigest()):
                    raise ValueError()
                payload[name] = data
            if archive.testzip() is not None:
                raise ValueError()
        doc = json.loads(payload["design.json"])
        if (doc != mixed_review_input(source, four_layer=True)
                or m["documentSha256"] != files["design.json"]["sha256"]
                or m["boardSha256"] != files["reference.kicad_pcb"]["sha256"]
                or m["catalogSha256"] != hashlib.sha256((ROOT / "library/catalog.json").read_bytes()).hexdigest()):
            raise ValueError()
        validate_common_local_scope(m, doc)
        drc, report = m["drc"], json.loads(payload["drc.json"])
        if (drc["sha256"] != files["drc.json"]["sha256"]
                or drc["rulesSha256"] != files["reference.kicad_dru"]["sha256"]
                or type(drc["errors"]) is not int or drc["errors"] != 0
                or type(drc["unconnected"]) is not int or drc["unconnected"] != 0
                or report["unconnected_items"] != [] or not isinstance(report["violations"], list)
                or type(drc["findings"]) is not int or drc["findings"] != len(report["violations"])
                or any(v["severity"] != "warning" for v in report["violations"])):
            raise ValueError()
        drill, g, net = m["drill"], m["gerber"], m["netAudit"]
        tht, vias = drill["platedComponentHoles"], drill["platedViaHoles"]
        top, bottom = g["frontPasteGeometry"]["padFlashes"], g["backPasteGeometry"]["padFlashes"]
        if (any(type(n) is not int or n < 0 for n in (tht, vias, top, bottom))
                or bool(tht) == bool(top + bottom)
                or drill["holeClass"] != (("mixed" if vias else "component-only") if tht else ("via-only" if vias else "drill-free"))
                or drill["file"] != "reference.drl"
                or drill["orderReady"] is not False or drill["platingQualified"] is not False
                or g["mountClass"] != ("tht-only" if tht else "smd-only")
                or g["orderReady"] is not False or g["outlineGeometryVerified"] is not True
                or set(g["layers"]) != {"F.Cu", "In1.Cu", "In2.Cu", "B.Cu"}
                or set(g["maskGeometry"]) != {"F.Mask", "B.Mask"}):
            raise ValueError()
        for layer, count in (("F.Cu", top), ("B.Cu", bottom), ("In1.Cu", 0), ("In2.Cu", 0)):
            c = g["layers"][layer]
            if (c["smdPadFlashes"] != count or c["platedPadFlashes"] != tht
                    or c["viaFlashes"] != vias or c["regions"] != 0
                    or type(c["tracks"]) is not int or c["tracks"] < 0):
                raise ValueError()
        for mask, paste, side, count in (("F.Mask", "frontPasteGeometry", "Top", top),
                                         ("B.Mask", "backPasteGeometry", "Bot", bottom)):
            p, a = g[paste], g["maskGeometry"][mask]
            if (p["side"] != side or p["stencilQualified"] is not False or p["orderReady"] is not False
                    or a["side"] != side or a["viaPolicy"] != "tented"
                    or a["smdPadOpenings"] != count or a["platedPadOpenings"] != tht or a["viaOpenings"] != 0
                    or a["maskQualified"] is not False or a["orderReady"] is not False):
                raise ValueError()
        if (net["serializedNetAssignmentsVerified"] is not True
                or net["gerberNetAttributesVerified"] is not False or net["orderReady"] is not False
                or any(type(net[k]) is not int or net[k] < 0 for k in ("nets", "pads", "tracks", "vias", "unassignedPads"))
                or net["pads"] != tht + top + bottom or net["vias"] != vias
                or net["tracks"] != sum(c["tracks"] for c in g["layers"].values())
                or net["unassignedPads"] > net["pads"]):
            raise ValueError()
        audits = [drill, g["outlineIdentity"], g["frontPasteGeometry"], g["backPasteGeometry"],
                  *g["layers"].values(), *g["maskGeometry"].values()]
        identities = ["plots/" + a["file"] for a in audits]
        if (len(set(identities)) != 10 or set(identities) != plots
                or any(a["sha256"] != files[n]["sha256"] for a, n in zip(audits, identities))):
            raise ValueError()
        if parts_review:
            validate_mixed_parts_delivery(m, payload, allow_mixed_sides=True)
        return body
    except (ValueError, TypeError, KeyError, AttributeError, UnicodeError, RecursionError,
            OSError, zipfile.BadZipFile, RuntimeError, NotImplementedError) as exc:
        raise Rejected("Invalid single-mount four-layer review ZIP or snapshot binding") from exc


def common_single_four_parts_review(source):
    return common_single_four_plots(source, parts_review=True)


def common_single_four_plots(source, *, parts_review=False):
    mixed_review_input(source, four_layer=True)
    with tempfile.TemporaryDirectory(prefix="pcbwb-single-four-hosted-") as directory:
        work = Path(directory)
        input_path, output = work / "submitted.json", work / "review.zip"
        input_path.write_bytes(source)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env["QT_QPA_PLATFORM"] = "offscreen"
        command = ["node", str(ROOT / "scripts/common-drill-review.mjs"), str(input_path),
                   "--single-mount-four-layer", "--gerbers", "--drc"]
        if parts_review:
            command.append("--parts-review")
        # The common CLI requires --zip and its path to be the final option.
        command.extend(["--zip", str(output)])
        if run_stage(command, work, env):
            raise Rejected("Single-mount four-layer fabrication failed (unsupported, unrouted or invalid geometry)")
        return common_single_four_delivery(output, source, parts_review=parts_review)


def common_single_four_combined_files(body, files, source_sha, *, zoned=False, silk=False):
    """Join only outputs of the same fresh, independently audited build.

    This is an internal packaging boundary, not an uploaded ZIP validator.
    """
    with zipfile.ZipFile(io.BytesIO(body)) as archive:
        entries = archive.infolist()
        names = [entry.filename for entry in entries]
        expected_count = 22 if silk else 20 if zoned else 18
        if (type(zoned) is not bool or type(silk) is not bool or (silk and not zoned)
                or len(names) != expected_count or len(set(names)) != expected_count
                or any(entry.is_dir() or not 0 < entry.file_size <= MAX_RESULT for entry in entries)
                or sum(entry.file_size for entry in entries) + sum(map(len, files.values())) > MAX_RESULT):
            raise ValueError("Combined review size or inventory mismatch")
        fabrication = json.loads(archive.read("review-manifest.json"))
        preview = json.loads(files["preview-manifest.json"])
        if zoned:
            expected_format = ("pcbwb-common-single-mount-four-layer-zoned-silk-parts-review" if silk
                               else "pcbwb-common-single-mount-four-layer-zone-parts-review")
            if (fabrication["format"] != expected_format
                    or fabrication["scope"] != "filled-board-plot-anchor-review-only"
                    or fabrication["gerberVerified"] is not True
                    or fabrication["localEvidence"] is not False):
                raise ValueError("Combined zoned scope mismatch")
            document_sha = fabrication["files"]["design.json"]["sha256"]
            board_sha = fabrication["plotEvidence"]["filledBoardSha256"]
            if board_sha != fabrication["files"]["reference.kicad_pcb"]["sha256"]:
                raise ValueError("Combined filled board mismatch")
            gerber = fabrication["plotEvidence"]["gerber"]
        else:
            if (fabrication["format"] != "pcbwb-common-single-mount-four-layer-parts-review"
                    or fabrication["independentDrcExecuted"] is not True):
                raise ValueError("Combined fabrication scope mismatch")
            document_sha = fabrication["documentSha256"]
            board_sha = fabrication["boardSha256"]
            gerber = fabrication["gerber"]
        preview_format = ("pcbwb-common-single-mount-four-layer-zoned-silk-jlcpcb-csv-preview" if silk
                          else "pcbwb-common-single-mount-four-layer-zone-jlcpcb-csv-preview" if zoned
                          else "pcbwb-common-single-mount-four-layer-jlcpcb-csv-preview")
        if (fabrication["drc"]["errors"] != 0 or fabrication["drc"]["unconnected"] != 0
                or preview["format"] != preview_format
                or (silk and (fabrication.get("silkQualified") is not False
                              or preview.get("freshSilkscreenParity") is not True
                              or preview.get("silkQualified") is not False))
                or any(m["orderReady"] is not False for m in (fabrication, preview))
                or preview["assemblyVerified"] is not False
                or preview["commonDocumentSha256"] != document_sha
                or preview["boardSha256"] != board_sha
                or preview["catalogSha256"] != fabrication["catalogSha256"]
                or preview["outlineSha256"] != gerber["outlineIdentity"]["sha256"]
                or set(names) != set(fabrication["files"]) | {"review-manifest.json"}
                or set(files) != set(preview["files"]) | {"preview-manifest.json", "source-request.json"}
                or set(names) & set(files)):
            raise ValueError("Combined review binding mismatch")
        combined = {name: archive.read(name) for name in names}
        for name, record in fabrication["files"].items():
            data = combined[name]
            if len(data) != record["bytes"] or hashlib.sha256(data).hexdigest() != record["sha256"]:
                raise ValueError("Combined fabrication digest mismatch")
        for name, sha in preview["files"].items():
            if hashlib.sha256(files[name]).hexdigest() != sha:
                raise ValueError("Combined correction digest mismatch")
        combined.update(files)
        manifest = {"format": ("pcbwb-common-single-mount-four-layer-zoned-silk-combined-review" if silk
                               else "pcbwb-common-single-mount-four-layer-zone-combined-review" if zoned
                               else "pcbwb-common-single-mount-four-layer-combined-review"),
                    "version": 1, "status": "REVIEW_ONLY_DO_NOT_ORDER",
                    "orderReady": False, "manufacturingQualified": False,
                    "assemblyVerified": False, "independentDrcExecuted": True,
                    **({"freshSilkscreenParity": True, "silkQualified": False} if silk else {}),
                    "inputDocumentSha256": source_sha,
                    "documentSha256": document_sha,
                    "boardSha256": board_sha,
                    "catalogSha256": fabrication["catalogSha256"],
                    "files": {name: {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
                              for name, data in combined.items()}}
        combined["combined-manifest.json"] = json.dumps(manifest, allow_nan=False, indent=2).encode("utf8")
        return combined


def common_single_four_combined_review(source):
    return common_single_four_correction_preview(source, combined=True)


def common_single_four_correction_preview(source, *, combined=False):
    """Generate a fresh audited template or corrected review-only tables.
    
    The request contains the current design and either null or a completed
    template; an optional literal zoned=true selects the filled-board scope.
    An additional literal silk=true selects the explicit artwork scope.
    Never accept an uploaded archive or a client-selected path.
    """
    from .common_single_four_assembly_candidate import _calculate_fresh_parts
    from .common_side_jlcpcb_preview import BOM_NAME, CPL_NAME
    from .workspace_assembly_position import read_bounded

    try:
        if not 0 < len(source) <= MAX_INPUT:
            raise ValueError("Invalid correction request size")
        envelope = json.loads(source)
        if not isinstance(envelope, dict) or (set(envelope) != {"document", "corrections"}
                and not (set(envelope) == {"document", "corrections", "zoned"}
                         and envelope["zoned"] is True)
                and not (set(envelope) == {"document", "corrections", "zoned", "silk"}
                         and envelope["zoned"] is True and envelope["silk"] is True)):
            raise ValueError("Invalid correction envelope")
        zoned = envelope.get("zoned") is True
        silk = envelope.get("silk") is True
        # Keep the submitted member order for the existing JS frozen-evidence
        # validator (which compares registered identities and pads by stringify).
        # Canonical ordering is only for the correction request digest.
        document = envelope["document"]
        snapshot = json.dumps(document, ensure_ascii=False,
                              allow_nan=False, separators=(",", ":")).encode("utf8")
        mixed_review_input(snapshot, four_layer=True)
        supplied = envelope["corrections"]
        if combined and supplied is None:
            raise ValueError("Combined review requires completed corrections")
        canonical = json.dumps(document, ensure_ascii=False, allow_nan=False,
                               sort_keys=True, separators=(",", ":")).encode("utf8")
        source_sha = hashlib.sha256(canonical).hexdigest()
        if supplied is not None and (not isinstance(supplied, dict)
                or supplied.get("inputDocumentSha256") != source_sha):
            raise ValueError("Stale or invalid correction template")
        if silk:
            # The public artwork builder accepts the explicit zone request envelope,
            # not the bare persistent design used by the legacy internal builders.
            zone_request = json.dumps({"document": document, "localEvidence": False},
                                      ensure_ascii=False, allow_nan=False).encode("utf8")
            body = common_single_four_zoned_silk_parts_review(zone_request)
        elif zoned:
            body = common_single_four_zone_parts_review(snapshot)
        else:
            body = common_single_four_parts_review(snapshot)
        template = _calculate_fresh_parts(body, zoned=zoned, silk=silk, silk_correction=silk)
        if supplied is None:
            files = {"corrections-template.json": json.dumps(
                {**template, "inputDocumentSha256": source_sha}, ensure_ascii=False,
                allow_nan=False).encode("utf8")}
        else:
            evidence = {k: v for k, v in supplied.items() if k != "inputDocumentSha256"}
            with tempfile.TemporaryDirectory(prefix="pcbwb-single-four-correction-") as directory:
                preview = Path(directory) / "preview"
                _calculate_fresh_parts(body, evidence, preview_directory=preview, zoned=zoned,
                                       silk=silk, silk_correction=silk)
                files = {name: read_bounded(preview / name) for name in
                         (BOM_NAME, CPL_NAME, "corrections-review.json", "preview-manifest.json")}
        files["source-request.json"] = source
        if combined:
            files = common_single_four_combined_files(body, files, source_sha, zoned=zoned, silk=silk)
        if sum(map(len, files.values())) > MAX_RESULT:
            raise ValueError("Correction preview exceeds limit")
        output = io.BytesIO()
        with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, data in files.items():
                archive.writestr(name, data)
        if output.tell() > MAX_RESULT:
            raise ValueError("Correction preview ZIP exceeds limit")
        return output.getvalue()
    except (ValueError, TypeError, KeyError, AttributeError, OSError, ArithmeticError,
            RecursionError, IndexError, csv.Error, zipfile.BadZipFile) as exc:
        raise Rejected("Single-mount four-layer correction evidence or snapshot rejected") from exc


def common_local_review_fabrication(source):
    return common_review_fabrication(source, local_evidence=True)


def common_zone_request(source, *, four_layer=False):
    """Validate the explicit request envelope shared by both zone operations."""
    try:
        request = json.loads(source)
        if (not isinstance(request, dict) or set(request) != {"document", "localEvidence"}
                or type(request["localEvidence"]) is not bool):
            raise ValueError()
        document = request["document"]
        document_bytes = json.dumps(document, ensure_ascii=False, allow_nan=False).encode("utf8")
        if four_layer:
            if (not isinstance(document, dict) or set(document) != {"format", "version", "project", "evidence"}
                    or document["format"] != "pcbwb-persistent-mixed-review"
                    or type(document["version"]) is not int or document["version"] != 1
                    or not isinstance(document["project"], dict)
                    or type(document["project"].get("schemaVersion")) is not int
                    or document["project"]["schemaVersion"] != 4
                    or not isinstance(document["evidence"], list)):
                raise ValueError()
        else:
            mixed_review_input(document_bytes)
        zones = document["project"].get("zones")
        if not isinstance(zones, list) or not 1 <= len(zones) <= 16:
            raise ValueError()
    except (ValueError, TypeError, UnicodeError, RecursionError):
        raise Rejected("Common zone document and explicit localEvidence boolean required")
    return request, document, document_bytes, zones


def common_zone_plot_delivery(output, document, local_evidence, *, four_layer=False, include_silk=False, include_parts=False, mixed_sides=False, single_mount=False, local_tht=False):
    """Check bounded fresh plot archive and exact design binding before delivery.

    The CLI independently audits plot geometry; this boundary checks inventory,
    integrity and review scope, not a second independent geometry calculation.
    """
    try:
        if type(four_layer) is not bool or document["project"]["schemaVersion"] != (4 if four_layer else 3):
            raise ValueError()
        if type(mixed_sides) is not bool or (mixed_sides and (not four_layer or local_evidence is not False)):
            raise ValueError()
        if type(single_mount) is not bool or (single_mount and (not four_layer or mixed_sides
                or local_evidence is not False)):
            raise ValueError()
        plot_count = 10 if mixed_sides or single_mount else 9 if four_layer else 7
        format_name = ("pcbwb-common-mixed-four-layer-zone-fill-review" if mixed_sides else
                       "pcbwb-common-four-layer-zone-fill-review" if four_layer else "pcbwb-common-zone-fill-review")
        if (type(include_silk) is not bool or type(include_parts) is not bool
                or (include_parts and not (include_silk or single_mount))):
            raise ValueError()
        if single_mount:
            format_name = ("pcbwb-common-single-mount-four-layer-zone-parts-review" if include_parts
                           else "pcbwb-common-single-mount-four-layer-zone-plot-review")
        if single_mount and include_silk:
            format_name = ("pcbwb-common-single-mount-four-layer-zoned-silk-parts-review" if include_parts
                           else "pcbwb-common-single-mount-four-layer-zoned-silk-review")
        elif include_silk:
            format_name = (("pcbwb-common-mixed-four-layer-zoned-silk-parts-review" if include_parts else
                            "pcbwb-common-mixed-four-layer-zoned-silk-review") if mixed_sides
                           else "pcbwb-common-zoned-silk-review")
        if type(local_tht) is not bool or (local_tht and (local_evidence is not False or mixed_sides or single_mount or include_silk or include_parts)):
            raise ValueError()
        if local_tht:
            format_name = ("pcbwb-local-tht-four-layer-zone-plot-review" if four_layer
                           else "pcbwb-local-tht-zone-plot-review")
        legend_count = 2 if include_silk else 0
        part_count = 3 if include_parts else 0
        if output.is_symlink() or not output.is_file() or not 0 < output.stat().st_size <= MAX_RESULT:
            raise ValueError()
        body = output.read_bytes()
        fixed = {"design.json", "bare.kicad_pcb", "reference.kicad_pcb",
                 "reference.kicad_dru", "drc.json", "DO_NOT_ORDER.txt"}
        if include_parts:
            fixed.update({"REVIEW_ONLY-parts.csv", "REVIEW_ONLY-placement.csv",
                          "REVIEW_ONLY-anchor-audit.json"})
        with zipfile.ZipFile(io.BytesIO(body)) as archive:
            entries = archive.infolist()
            names = {e.filename for e in entries}
            if (len(entries) != plot_count + legend_count + part_count + 7 or len(names) != plot_count + legend_count + part_count + 7
                    or not fixed | {"review-manifest.json"} <= names
                    or any(e.is_dir() or not 0 < e.file_size <= MAX_RESULT for e in entries)
                    or sum(e.file_size for e in entries) > MAX_RESULT):
                raise ValueError()
            manifest_bytes = archive.read("review-manifest.json")
            manifest = json.loads(manifest_bytes)
            files = manifest["files"]
            legends = {n for n in files if n.startswith("legend/")}
            plots = set(files) - fixed - legends
            if (manifest["format"] != format_name
                    or type(manifest["version"]) is not int or manifest["version"] != 1
                    or manifest["scope"] != ("filled-board-plot-anchor-review-only" if single_mount and include_parts else
                                             "filled-board-silk-plot-anchor-review-only" if mixed_sides and include_parts else
                                             "filled-board-silk-plot-review-only" if include_silk else "filled-board-plot-review-only")
                    or manifest["localEvidence"] is not local_evidence
                    or (local_tht and (manifest["localTht"] is not True
                        or type(manifest["copperLayers"]) is not int
                        or manifest["copperLayers"] != (4 if four_layer else 2)))
                    or (not local_tht and "localTht" in manifest)
                    or manifest["gerberVerified"] is not True
                    or any(manifest[k] is not False for k in
                           ("sourceModelParityVerified", "partIdentityVerified", "assemblyVerified", "orderReady"))
                    or not isinstance(files, dict) or not fixed <= set(files) or len(plots) != plot_count
                    or any(not re.fullmatch(r"plots/reference[A-Za-z0-9_.-]*", n) for n in plots)
                    or len(legends) != legend_count
                    or any(not re.fullmatch(r"legend/reference[A-Za-z0-9_.-]*", n) for n in legends)
                    or names != set(files) | {"review-manifest.json"}):
                raise ValueError()
            payload = {}
            for name, record in files.items():
                data = archive.read(name)
                if (type(record["bytes"]) is not int or record["bytes"] != len(data)
                        or record["sha256"] != hashlib.sha256(data).hexdigest()):
                    raise ValueError()
                payload[name] = data
        if json.loads(payload["design.json"]) != document:
            raise ValueError()
        drc, report = manifest["drc"], json.loads(payload["drc.json"])
        if (type(drc["errors"]) is not int or drc["errors"] != 0
                or type(drc["unconnected"]) is not int or drc["unconnected"] != 0
                or report["unconnected_items"] != [] or not isinstance(report["violations"], list)
                or any(v["severity"] != "warning" for v in report["violations"])):
            raise ValueError()
        parity = manifest["zoneParity"]
        layers = {"top": "F.Cu", "bottom": "B.Cu"}
        if four_layer:
            layers.update({"inner1": "In1.Cu", "inner2": "In2.Cu"})
        if (not isinstance(parity, list)
                or sorted((z["id"], z["net"], z["layer"]) for z in parity)
                != sorted((z["id"], z["net"], layers[z["layer"]]) for z in document["project"]["zones"])
                or any(type(z["filledPolygons"]) is not int or z["filledPolygons"] < 1 for z in parity)):
            raise ValueError()
        evidence = manifest["plotEvidence"]
        drill, gerber = evidence["drill"], evidence["gerber"]
        if (evidence["filledBoardSha256"] != files["reference.kicad_pcb"]["sha256"]
                or drill["orderReady"] is not False or drill["platingQualified"] is not False
                or gerber["orderReady"] is not False or gerber["outlineGeometryVerified"] is not True
                or set(gerber["layers"]) != set(layers.values())
                or set(gerber["maskGeometry"]) != {"F.Mask", "B.Mask"}):
            raise ValueError()
        for layer, row in gerber["layers"].items():
            if (type(row["regions"]) is not int or row["regions"] !=
                    sum(z["filledPolygons"] for z in parity if z["layer"] == layer)):
                raise ValueError()
        audits = [drill, gerber["outlineIdentity"], gerber["frontPasteGeometry"],
                  *gerber["layers"].values(), *gerber["maskGeometry"].values()]
        if single_mount and gerber["mountClass"] not in ("smd-only", "tht-only"):
            raise ValueError()
        if mixed_sides or single_mount:
            for key, side in (("frontPasteGeometry", "Top"), ("backPasteGeometry", "Bot")):
                paste = gerber[key]
                if (paste["side"] != side or paste["orderReady"] is not False
                        or paste["stencilQualified"] is not False):
                    raise ValueError()
            audits.append(gerber["backPasteGeometry"])
        identities = ["plots/" + a["file"] for a in audits]
        if (len(set(identities)) != plot_count or set(identities) != plots
                or any(a["sha256"] != files[n]["sha256"] for a, n in zip(audits, identities))):
            raise ValueError()
        if include_silk:
            silk = document["project"]["silkscreen"]
            if (manifest["silkQualified"] is not False
                    or type(manifest["copperLayers"]) is not int
                    or manifest["copperLayers"] != (4 if four_layer else 2)
                    or not isinstance(silk, list) or not silk
                    or any(row["layer"] not in ("top", "bottom") for row in silk)):
                raise ValueError()
            records = evidence["silkscreenParity"]
            if set(records) != {"Top", "Bot"}:
                raise ValueError()
            seen = set()
            for side, layer in (("Top", "top"), ("Bot", "bottom")):
                row = records[side]
                name = row["file"]
                if (name not in legends or name in seen or row["side"] != side
                        or type(row["strokes"]) is not int
                        or row["strokes"] != sum(stroke["layer"] == layer for stroke in silk)
                        or row["silkQualified"] is not False or row["orderReady"] is not False
                        or row["sha256"] != files[name]["sha256"]):
                    raise ValueError()
                seen.add(name)
            if seen != legends:
                raise ValueError()
        elif "silkscreenParity" in evidence or "silkQualified" in manifest:
            raise ValueError()
        if include_parts and single_mount:
            from .common_single_four_assembly_candidate import _calculate_fresh_parts
            template = (_calculate_fresh_parts(body, zoned=True, silk=True) if include_silk
                        else _calculate_fresh_parts(body, zoned=True))
            if (len(template["placements"]) != len(document["project"]["components"])
                    or template["boardSha256"] != files["reference.kicad_pcb"]["sha256"]
                    or template["revisionSha256"] != files["design.json"]["sha256"]):
                raise ValueError()
        elif include_parts:
            # Reuse the independent correction admission rather than maintaining
            # another POS/parts/outline verifier. No corrections are inferred.
            from .common_artwork_assembly_candidate import checked_inputs
            manifest_hash, inputs, frame = checked_inputs(output, verify_origin=True, mixed_sides=mixed_sides)
            anchor = inputs[0]
            if (manifest_hash != hashlib.sha256(manifest_bytes).hexdigest()):
                raise ValueError()
            if (anchor["reviewPartsCount"] != len(document["project"]["components"])
                    or anchor["boardSha256"] != files["reference.kicad_pcb"]["sha256"]
                    or anchor["revisionSha256"] != files["design.json"]["sha256"]
                    or frame["posAndGerberOutlineFrameVerified"] is not True
                    or frame["factoryOriginVerified"] is not False):
                raise ValueError()
        elif "assemblyReview" in manifest:
            raise ValueError()
        return body
    except (ValueError, TypeError, KeyError, AttributeError, UnicodeError, RecursionError,
            OSError, zipfile.BadZipFile, RuntimeError, NotImplementedError,
            subprocess.SubprocessError, csv.Error) as exc:
        raise Rejected("Invalid common zone plot ZIP or snapshot binding") from exc


def common_zone_plots(source, *, four_layer=False, include_silk=False, include_parts=False, mixed_sides=False, single_mount=False):
    request, document, document_bytes, _ = common_zone_request(source, four_layer=four_layer)
    if type(mixed_sides) is not bool or (mixed_sides and (not four_layer or request["localEvidence"])):
        raise Rejected("Mixed four-layer zone plots require frozen registered evidence")
    if type(single_mount) is not bool or (single_mount and (not four_layer or mixed_sides
            or request["localEvidence"])):
        raise Rejected("Single-mount four-layer zone plots require frozen registered evidence and supported explicit scope")
    if single_mount and not include_silk and document["project"].get("silkscreen"):
        raise Rejected("Single-mount zone plots do not support silkscreen")
    if type(include_parts) is not bool or type(include_silk) is not bool or (include_parts and not (include_silk or single_mount)):
        raise Rejected("Parts review requires explicit silk scope")
    if include_silk and (not isinstance(document["project"].get("silkscreen"), list)
                         or not document["project"]["silkscreen"]):
        raise Rejected("Nonempty common silkscreen required")
    with tempfile.TemporaryDirectory(prefix="pcbwb-common-zone-plots-") as directory:
        work = Path(directory)
        snapshot, archive = work / "source.json", work / "review.zip"
        snapshot.write_bytes(document_bytes)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env["QT_QPA_PLATFORM"] = "offscreen"
        command = ["node", str(ROOT / "scripts/common-zone-review.mjs"), str(snapshot),
                   str(archive), "--gerbers"]
        if include_silk:
            command.append("--silk")
        if include_parts:
            command.append("--parts-review")
        if four_layer:
            command.append("--four-layer")
        if mixed_sides:
            command.append("--mixed-sides")
        if request["localEvidence"]:
            command.append("--local-evidence")
        if single_mount:
            command.append("--single-mount-four-layer")
        if run_stage(command, work, env):
            raise Rejected("Common zone fill, DRC or plot audit rejected")
        return common_zone_plot_delivery(archive, document, request["localEvidence"], four_layer=four_layer, include_silk=include_silk, include_parts=include_parts, mixed_sides=mixed_sides, single_mount=single_mount)


def shaped_combined_diagnostic(source):
    """Run fresh read-only ERC/DRC on a bare shaped board with server catalog."""
    try:
        document = json.loads(source)
        if (not isinstance(document, dict)
                or document.get("format") != "pcbwb-detached-round-tht-board"
                or type(document.get("version")) is not int
                or document["version"] not in (1, 2)):
            raise ValueError()
        with tempfile.TemporaryDirectory(prefix="pcbwb-hosted-shaped-diagnostic-") as directory:
            work = Path(directory)
            snapshot, catalog, report_path = (work / name for name in
                                              ("design.json", "catalog.json", "diagnostic.json"))
            snapshot.write_bytes(source)
            with (ROOT / "library/catalog.json").open("rb") as handle:
                catalog_bytes = handle.read(MAX_REPORT + 1)
            if not 0 < len(catalog_bytes) <= MAX_REPORT:
                raise Rejected("Server catalog outside size limit")
            catalog.write_bytes(catalog_bytes)
            env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
            env["QT_QPA_PLATFORM"] = "offscreen"
            with report_path.open("wb") as output:
                if run_stage(["node", str(ROOT / "scripts/shaped-combined-diagnostic.mjs"),
                              str(snapshot), str(catalog)], work, env, stdout=output):
                    raise Rejected("Independent shaped diagnostic rejected")
            if not 0 < report_path.stat().st_size <= 12 * 1024 * 1024 + 1:
                raise Rejected("Combined diagnostic outside size limit")
            report = json.loads(report_path.read_bytes())
            if (not isinstance(report, dict)
                    or report.get("format") != "pcbwb-shaped-combined-diagnostic"
                    or type(report.get("version")) is not int or report["version"] != 1
                    or report.get("copperLayers") != (4 if document["version"] == 2 else 2)
                    or any(report.get(k) is not False for k in
                           ("ercPassed", "drcPassed", "physicalContinuityVerified",
                            "manufacturingQualified", "orderReady"))):
                raise Rejected("Invalid combined diagnostic output")
            cross, drc = report["schematicPcb"], report["drc"]
            if (cross.get("schematicPcbParity") is not True
                    or cross["erc"].get("ercExecuted") is not True
                    or drc.get("executed") is not True
                    or not isinstance(cross.get("boardSha256"), str)
                    or not re.fullmatch(r"[0-9a-f]{64}", cross["boardSha256"])
                    or drc.get("boardSha256") != cross["boardSha256"]):
                raise Rejected("Invalid combined diagnostic binding")
            if snapshot.read_bytes() != source or catalog.read_bytes() != catalog_bytes:
                raise Rejected("Diagnostic input changed")
            report["requestSha256"] = hashlib.sha256(source).hexdigest()
            report["serverCatalogFileSha256"] = hashlib.sha256(catalog_bytes).hexdigest()
            result = json.dumps(report, ensure_ascii=True, separators=(",", ":"),
                                allow_nan=False).encode("utf-8")
            if len(result) > MAX_RESULT:
                raise Rejected("Combined diagnostic response outside size limit")
            return result
    except (ValueError, TypeError, KeyError, AttributeError, OSError, RecursionError,
            ArithmeticError, IndexError, subprocess.SubprocessError) as exc:
        raise Rejected("Shaped diagnostic input or output rejected") from exc


def shaped_tht_export(source):
    """Explicit request envelope preserves the original UTF-8 JSON bytes."""
    try:
        request = json.loads(source.decode("utf-8"))
        if (not isinstance(request, dict) or set(request) != {"designJson", "bindingsJson"}
                or not all(isinstance(request[k], str) for k in request)):
            raise ValueError()
        design = request["designJson"].encode("utf-8")
        bindings = request["bindingsJson"].encode("utf-8")
        if not (0 < len(design) <= MAX_INPUT and 0 < len(bindings) <= 65536):
            raise ValueError()
        return shaped_plated_review(design, assembly_reference=True, electrical_export=True,
                                    binding_source=bindings)
    except (ValueError, TypeError, UnicodeError, RecursionError) as exc:
        raise Rejected("Invalid explicit THT export request") from exc


def shaped_plated_review(source, *, assembly_reference=False, electrical_export=False, binding_source=None):
    """Fresh explicit detached shaped review, not ordinary manufacturing."""
    try:
        document = json.loads(source)
        if (not isinstance(document, dict)
                or document.get("format") != "pcbwb-detached-round-tht-board"
                or type(document.get("version")) is not int
                or document["version"] not in (1, 2)):
            raise ValueError()
        with tempfile.TemporaryDirectory(prefix="pcbwb-hosted-shaped-review-") as directory:
            work = Path(directory)
            snapshot, output = work / "input.json", work / "review"
            snapshot.write_bytes(source)
            env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
            env["QT_QPA_PLATFORM"] = "offscreen"
            command = ["node", str(ROOT / "scripts/shaped-plated-review-export.mjs"),
                       str(snapshot), str(output)]
            if assembly_reference:
                command.append("--assembly-reference")
            catalog_sha = None
            if electrical_export:
                if not assembly_reference:
                    raise Rejected("Electrical export requires assembly reference scope")
                catalog = work / "catalog.json"
                with (ROOT / "library/catalog.json").open("rb") as handle:
                    catalog_bytes = handle.read(MAX_REPORT + 1)
                if not 0 < len(catalog_bytes) <= MAX_REPORT:
                    raise Rejected("Server catalog outside size limit")
                catalog.write_bytes(catalog_bytes)
                catalog_sha = hashlib.sha256(catalog_bytes).hexdigest()
                command += ["--electrical-catalog", str(catalog)]
            if binding_source is not None:
                if not electrical_export or not assembly_reference:
                    raise Rejected("Explicit THT requires electrical assembly scope")
                bindings = work / "bindings.json"
                bindings.write_bytes(binding_source)
                command += ["--tht-bindings", str(bindings)]
            if run_stage(command, work, env):
                raise Rejected("Shaped plated geometry, DRC or plot audit rejected")
            if electrical_export and (snapshot.read_bytes() != source or catalog.read_bytes() != catalog_bytes):
                raise Rejected("Electrical export input changed")
            if binding_source is not None and bindings.read_bytes() != binding_source:
                raise Rejected("Explicit THT input changed")
            return package_shaped_review(output, document, MAX_RESULT, assembly_reference=assembly_reference,
                                         electrical_catalog_sha256=catalog_sha,
                                         explicit_tht_inputs=(source, binding_source) if binding_source is not None else None)
    except (ValueError, TypeError, KeyError, AttributeError, OSError, RecursionError,
            ArithmeticError, IndexError, zipfile.BadZipFile) as exc:
        raise Rejected("Shaped plated review input or delivery rejected") from exc


def shaped_zone_plots(source, *, assembly_reference=False):
    """Fresh detached shaped filled review; optional reference CSVs, never production."""
    try:
        document = json.loads(source)
        if (not isinstance(document, dict)
                or document.get("format") != "pcbwb-shaped-zone-review"
                or type(document.get("version")) is not int or document["version"] != 1):
            raise ValueError()
        with tempfile.TemporaryDirectory(prefix="pcbwb-hosted-shaped-zone-") as directory:
            work = Path(directory)
            snapshot, output = work / "input.json", work / "review"
            snapshot.write_bytes(source)
            env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
            env["QT_QPA_PLATFORM"] = "offscreen"
            command = ["node", str(ROOT / "scripts/shaped-zone-fill-review.mjs"),
                       str(snapshot), str(output), "--assembly-reference" if assembly_reference else "--gerbers"]
            if run_stage(command, work, env):
                raise Rejected("Shaped zone geometry, DRC or plot audit rejected")
            return package_shaped_review(output, document, MAX_RESULT, filled_zone=True,
                                         assembly_reference=assembly_reference)
    except (ValueError, TypeError, KeyError, AttributeError, OSError, RecursionError,
            ArithmeticError, IndexError, zipfile.BadZipFile) as exc:
        raise Rejected("Shaped zone review input or delivery rejected") from exc


def local_tht_zone_plots(source, *, four_layer=False):
    """Explicit local-identity zoned input; no supplier or assembly approval."""
    document = local_tht_review_input(source, four_layer=four_layer, zoned=True)
    with tempfile.TemporaryDirectory(prefix="pcbwb-local-tht-zone-plots-") as directory:
        work = Path(directory)
        snapshot, archive = work / "source.json", work / "review.zip"
        snapshot.write_bytes(source)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env["QT_QPA_PLATFORM"] = "offscreen"
        command = ["node", str(ROOT / "scripts/common-zone-review.mjs"), str(snapshot),
                   str(archive), "--local-tht", "--gerbers"]
        if four_layer:
            command.append("--four-layer")
        if run_stage(command, work, env):
            raise Rejected("Local THT zone fill, DRC or plot audit rejected")
        return common_zone_plot_delivery(archive, document, False, four_layer=four_layer, local_tht=True)


def common_zoned_silk_plots(source, *, include_parts=False):
    """Explicit combined endpoint; infer stack only from validated schema."""
    try:
        schema = json.loads(source)["document"]["project"]["schemaVersion"]
        if type(schema) is not int or schema not in (3, 4):
            raise ValueError()
    except (ValueError, TypeError, KeyError, UnicodeError, RecursionError) as exc:
        raise Rejected("Common 2/4-layer design required") from exc
    return common_zone_plots(source, four_layer=schema == 4, include_silk=True, include_parts=include_parts)


def common_artwork_parts_review(source):
    """Fresh server-generated archive for explicit assembly correction review."""
    return common_zoned_silk_plots(source, include_parts=True)


def common_zone_preview(source, *, four_layer=False, mixed_sides=False, silk_preview=False):
    """Fresh isolated fill and audited contours, bound to an exact request."""
    request, document, document_bytes, zones = common_zone_request(source, four_layer=four_layer)
    if mixed_sides and (not four_layer or request["localEvidence"]):
        raise Rejected("Mixed four-layer zone preview requires frozen registered evidence")
    if type(silk_preview) is not bool or (silk_preview and (not mixed_sides or not four_layer)):
        raise Rejected("Explicit mixed four-layer silk preview required")
    project = document["project"]
    if silk_preview and (not isinstance(project.get("silkscreen"), list) or not project["silkscreen"]):
        raise Rejected("Nonempty common silkscreen required")
    if not silk_preview and ("silkscreen" in project or "silkLabels" in project):
        raise Rejected("Artwork requires explicit mixed silk preview scope")
    with tempfile.TemporaryDirectory(prefix="pcbwb-common-zone-preview-") as directory:
        work = Path(directory)
        snapshot, archive, output = work / "source.json", work / "review.zip", work / "preview.json"
        snapshot.write_bytes(document_bytes)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        env["QT_QPA_PLATFORM"] = "offscreen"
        command = ["node", str(ROOT / "scripts/common-zone-review.mjs"), str(snapshot), str(archive)]
        if four_layer:
            command.append("--four-layer")
        if mixed_sides:
            command.append("--mixed-sides")
        if silk_preview:
            command.append("--silk-preview")
        if request["localEvidence"]:
            command.append("--local-evidence")
        if run_stage(command, work, env):
            raise Rejected("Common zone conversion, fill or independent DRC rejected")
        with output.open("wb") as stream:
            if run_stage([sys.executable, "-m", "scripts.common_zone_preview", str(archive)]
                         + (["--four-layer"] if four_layer else []) + (["--mixed-sides"] if mixed_sides else [])
                         + (["--silk-preview"] if silk_preview else []), ROOT, env, stdout=stream):
                raise Rejected("Common zone preview audit rejected")
        if not 0 < output.stat().st_size <= MAX_REPORT:
            raise Rejected("Common zone preview exceeds size limit")
        preview = json.loads(output.read_bytes())
        try:
            with zipfile.ZipFile(archive) as bundle:
                names = ("design.json", "review-manifest.json", "reference.kicad_pcb")
                payload = {}
                for name in names:
                    entry = bundle.getinfo(name)
                    if not 0 < entry.file_size <= MAX_RESULT:
                        raise ValueError()
                    payload[name] = bundle.read(entry)
            manifest = json.loads(payload["review-manifest.json"])
            expected_format = ("pcbwb-common-mixed-four-layer-zoned-silk-preview" if silk_preview else
                               "pcbwb-common-mixed-four-layer-zone-preview" if mixed_sides else
                               "pcbwb-common-four-layer-zone-preview" if four_layer else "pcbwb-common-zone-preview")
            if (not isinstance(preview, dict) or preview.get("format") != expected_format
                    or (mixed_sides and manifest.get("format") != ("pcbwb-common-mixed-four-layer-zoned-silk-fill-review" if silk_preview else "pcbwb-common-mixed-four-layer-zone-fill-review"))
                    or (silk_preview and (manifest.get("scope") != "filled-board-silk-preview-only"
                                          or manifest.get("silkQualified") is not False
                                          or manifest.get("copperLayers") != 4
                                          or "plotEvidence" in manifest or "assemblyReview" in manifest))
                    or type(preview.get("version")) is not int or preview["version"] != 1
                    or preview.get("orderReady") is not False
                    or manifest.get("localEvidence") is not request["localEvidence"]
                    or json.loads(payload["design.json"]) != document
                    or not isinstance(preview.get("zones"), list)
                    or sorted((z["id"], z["net"], z["layer"]) for z in preview["zones"])
                    != sorted((z["id"], z["net"], z["layer"]) for z in zones)):
                raise ValueError()
            for key, name in (("designSha256", "design.json"),
                              ("manifestSha256", "review-manifest.json"),
                              ("filledBoardSha256", "reference.kicad_pcb")):
                if preview.get(key) != hashlib.sha256(payload[name]).hexdigest():
                    raise ValueError()
            preview["requestSha256"] = hashlib.sha256(source).hexdigest()
            preview["localEvidence"] = request["localEvidence"]
            result = json.dumps(preview, separators=(",", ":"), allow_nan=False).encode("utf8")
            if len(result) > MAX_REPORT:
                raise ValueError()
            return result
        except (ValueError, TypeError, KeyError, AttributeError, zipfile.BadZipFile, RecursionError) as exc:
            raise Rejected("Common zone preview snapshot binding failed") from exc


def common_mixed_four_zone_preview(source):
    return common_zone_preview(source, four_layer=True, mixed_sides=True)


def common_mixed_four_zoned_silk_preview(source):
    return common_zone_preview(source, four_layer=True, mixed_sides=True, silk_preview=True)


def common_four_zone_preview(source):
    return common_zone_preview(source, four_layer=True)


def common_single_four_zone_plots(source):
    return common_zone_plots(source, four_layer=True, single_mount=True)


def common_single_four_zoned_silk_plots(source):
    """Fresh registered single-mount zone and legend review, without assembly."""
    return common_zone_plots(source, four_layer=True, single_mount=True, include_silk=True)


def common_single_four_zoned_silk_parts_review(source):
    """Fresh authenticated-delivery scope; no correction or order approval."""
    return common_zone_plots(source, four_layer=True, single_mount=True, include_silk=True, include_parts=True)


def common_single_four_zone_parts_review(source):
    """Internal fresh builder: registered parts, filled zones, no silk."""
    document = mixed_review_input(source, four_layer=True)
    request = json.dumps({"document": document, "localEvidence": False},
                         ensure_ascii=False, allow_nan=False).encode("utf8")
    return common_zone_plots(request, four_layer=True, single_mount=True, include_parts=True)


def common_mixed_four_zone_plots(source):
    return common_zone_plots(source, four_layer=True, mixed_sides=True)


def common_mixed_four_zoned_silk_plots(source):
    return common_zone_plots(source, four_layer=True, mixed_sides=True, include_silk=True)


def common_mixed_four_zoned_silk_parts_review(source):
    """Fresh frozen mixed-side anchor review; no correction session or approval."""
    return common_zone_plots(source, four_layer=True, mixed_sides=True, include_silk=True, include_parts=True)


def common_four_zone_plots(source):
    return common_zone_plots(source, four_layer=True)


def common_artwork_edit(source):
    """Apply an explicit detached patch; never persist or approve a design."""
    def unique_pairs(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("Duplicate JSON key")
            result[key] = value
        return result

    try:
        if not 0 < len(source) <= MAX_INPUT:
            raise ValueError()
        request = json.loads(source.decode("utf8"), object_pairs_hook=unique_pairs)
        if (not isinstance(request, dict) or set(request) != {"document", "localEvidence", "patch"}
                or type(request["localEvidence"]) is not bool):
            raise ValueError()
        doc, patch = request["document"], request["patch"]
        schema = doc["project"]["schemaVersion"]
        if (type(schema) is not int or schema not in (3, 4)
                or not isinstance(patch, dict) or set(patch) != {"version", "baseSha256", "edits"}
                or type(patch["version"]) is not int or patch["version"] != 1
                or not isinstance(patch["baseSha256"], str)
                or not re.fullmatch(r"[a-f0-9]{64}", patch["baseSha256"])
                or not isinstance(patch["edits"], list) or not 1 <= len(patch["edits"]) <= 16):
            raise ValueError()
        # Reject non-JSON numeric values before handing bytes to Node.
        json.dumps(request, allow_nan=False)
    except (ValueError, TypeError, KeyError, UnicodeError, RecursionError) as exc:
        raise Rejected("Invalid common artwork request") from exc
    with tempfile.TemporaryDirectory(prefix="pcbwb-artwork-edit-") as directory:
        work = Path(directory)
        request_path, output_path = work / "request.json", work / "candidate.json"
        request_path.write_bytes(source)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PCBWB_")}
        command = ["node", str(ROOT / "scripts/common-artwork-http.mjs"), str(request_path)]
        with output_path.open("wb") as output:
            if run_stage(command, ROOT, env, stdout=output):
                raise Rejected("Common artwork edit rejected (stale snapshot or invalid edit)")
        if not 0 < output_path.stat().st_size <= MAX_REPORT:
            raise Rejected("Artwork candidate outside size limit")
        try:
            report = json.loads(output_path.read_text(encoding="utf8"), object_pairs_hook=unique_pairs)
            if (set(report) != {"format", "version", "baseSha256", "resultSha256", "documentJson",
                                "localEvidence", "independentDrcExecuted", "orderReady"}
                    or report["format"] != "pcbwb-common-artwork-edit-candidate"
                    or type(report["version"]) is not int or report["version"] != 1
                    or report["baseSha256"] != patch["baseSha256"]
                    or report["localEvidence"] is not request["localEvidence"]
                    or report["independentDrcExecuted"] is not False or report["orderReady"] is not False
                    or not isinstance(report["documentJson"], str)):
                raise ValueError()
            encoded = report["documentJson"].encode("utf8")
            if (not 0 < len(encoded) <= MAX_INPUT
                    or hashlib.sha256(encoded).hexdigest() != report["resultSha256"]):
                raise ValueError()
            candidate = json.loads(encoded, object_pairs_hook=unique_pairs)
            if (candidate["project"]["schemaVersion"] != schema
                    or candidate.get("format") != doc.get("format")
                    or candidate.get("version") != doc.get("version")
                    or candidate.get("evidence") != doc.get("evidence")
                    or candidate["project"].get("nets") != doc["project"].get("nets")
                    or candidate["project"].get("board") != doc["project"].get("board")):
                raise ValueError()
            report["sourceSha256"] = hashlib.sha256(source).hexdigest()
            data = json.dumps(report, allow_nan=False, ensure_ascii=False, separators=(",", ":")).encode("utf8")
            if len(data) > MAX_REPORT:
                raise ValueError()
            return data
        except (ValueError, TypeError, KeyError, AttributeError, UnicodeError, RecursionError) as exc:
            raise Rejected("Artwork candidate snapshot binding failed") from exc


def hosted_password(origin, port, password):
    """Fail closed for external origins; TLS terminates at a trusted proxy."""
    if password is not None and (len(password) < 32 or len(password) > 256
                                 or any(not 33 <= ord(c) <= 126 for c in password)):
        raise ValueError("PCBWB_HOSTED_PASSWORD must be 32-256 printable non-space ASCII characters")
    if origin != f"http://127.0.0.1:{port}":
        if urlsplit(origin).scheme != "https" or password is None:
            raise ValueError("External origin requires HTTPS and PCBWB_HOSTED_PASSWORD")
    return password


def make_handler(origin, static, runner=manufacture, password=None, reference_runner=reference_drc,
                 plot_runner=reference_plots, route_runner=reference_route, native_plot_runner=native_four_layer_plots,
                 native_route_runner=native_four_layer_route, detached_plot_runner=detached_side_plots,
                 detached_route_runner=detached_four_layer_route, detached_zone_runner=detached_zone_preview,
                 detached_zoned_plot_runner=detached_zoned_plots, independent_project_runner=independent_review_project,
                 independent_aperture_runner=independent_review_apertures,
                 independent_via_runner=independent_review_via_drills,
                 independent_anchor_runner=independent_review_anchors,
                 independent_combined_runner=independent_review_combined,
                 independent_copper_runner=independent_review_copper_outline,
                 independent_silk_runner=independent_review_silkscreen,
                 independent_correction_runner=independent_assembly_correction,
                 mixed_runner=mixed_review_fabrication, mixed_parts_runner=mixed_parts_review_fabrication,
                 mixed_route_runner=mixed_review_route, common_runner=common_review_fabrication,
                 common_local_runner=common_local_review_fabrication, common_zone_runner=common_zone_preview,
                 common_zone_plot_runner=common_zone_plots,
                 common_side_model_plot_runner=common_side_model_plots,
                 common_side_assembly_runner=common_side_assembly_preview,
                 common_four_zone_runner=common_four_zone_preview,
                 common_mixed_four_zone_runner=common_mixed_four_zone_preview,
                 common_mixed_four_zoned_silk_preview_runner=common_mixed_four_zoned_silk_preview,
                 common_four_zone_plot_runner=common_four_zone_plots,
                 common_mixed_four_zone_plot_runner=common_mixed_four_zone_plots,
                 common_mixed_four_zoned_silk_runner=common_mixed_four_zoned_silk_plots,
                 common_mixed_four_zoned_silk_parts_runner=common_mixed_four_zoned_silk_parts_review,
                 common_four_route_runner=common_four_layer_route,
                 common_zoned_silk_runner=common_zoned_silk_plots, common_artwork_edit_runner=common_artwork_edit,
                 common_artwork_parts_runner=common_artwork_parts_review,
                 common_side_combined_runner=common_side_combined_review,
                 common_mixed_four_runner=common_mixed_four_plots,
                 common_mixed_four_parts_runner=common_mixed_four_parts_review,
                 common_mixed_four_assembly_runner=common_mixed_four_assembly_preview,
                 common_single_four_runner=common_single_four_plots,
                 common_single_four_parts_runner=common_single_four_parts_review,
                 common_single_four_correction_runner=common_single_four_correction_preview,
                 common_single_four_combined_runner=common_single_four_combined_review,
                 common_single_four_zone_plot_runner=common_single_four_zone_plots,
                 common_single_four_zoned_silk_runner=common_single_four_zoned_silk_plots,
                 common_single_four_zoned_silk_parts_runner=common_single_four_zoned_silk_parts_review,
                 local_tht_runner=local_tht_review_fabrication,
                 local_tht_parts_runner=lambda source: local_tht_review_fabrication(source, parts_review=True),
                 local_tht_four_runner=lambda source: local_tht_review_fabrication(source, four_layer=True),
                 local_tht_four_parts_runner=lambda source: local_tht_review_fabrication(source, four_layer=True, parts_review=True),
                  local_tht_zone_runner=local_tht_zone_plots,
                  local_tht_four_zone_runner=lambda source: local_tht_zone_plots(source, four_layer=True),
                   shaped_diagnostic_runner=shaped_combined_diagnostic,
                   shaped_review_runner=shaped_plated_review,
                   shaped_assembly_runner=lambda source: shaped_plated_review(source, assembly_reference=True),
                   shaped_electrical_export_runner=lambda source: shaped_plated_review(
                       source, assembly_reference=True, electrical_export=True),
                   shaped_tht_export_runner=shaped_tht_export,
                   shaped_zone_runner=shaped_zone_plots,
                    shaped_zone_assembly_runner=lambda source: shaped_zone_plots(source, assembly_reference=True)):
    authority = urlsplit(origin).netloc
    manufacturing_slot = threading.BoundedSemaphore(1)
    correction_session = CorrectionSession()

    def submit_common_correction(source, *, mixed_sides=False, combined=False):
        try:
            return correction_session.submit(source, mixed_sides=mixed_sides, combined=combined)
        except (ValueError, TypeError, KeyError, AttributeError, UnicodeError,
                RecursionError, OSError, ArithmeticError, IndexError, csv.Error,
                zipfile.BadZipFile, subprocess.SubprocessError) as exc:
            raise Rejected("Correction evidence or parts snapshot rejected; obtain a new parts ZIP if expired") from exc
    def submit_common_variant(source):
        try:
            return correction_session.submit_variant(source)
        except (ValueError, TypeError, KeyError, AttributeError, UnicodeError,
                RecursionError, OSError, ArithmeticError, IndexError, csv.Error,
                zipfile.BadZipFile, subprocess.SubprocessError) as exc:
            raise Rejected("Variant evidence or parts snapshot rejected; obtain a new parts ZIP if expired") from exc
    def submit_catalog_verification(source):
        try:
            return verify_upload(source)
        except ValueError as exc:
            raise Rejected("Archive pair rejected by independent verifier") from exc

    expected = None if password is None else hashlib.sha256(
        base64.b64encode(("pcbwb:" + password).encode("ascii"))).digest()

    # One allowlist for capability discovery, execution and attachment names.
    # A None filename means JSON; each runner still owns its admission/audit.
    endpoints = {
        CATALOG_VERIFY_API: (CATALOG_VERIFY_INFO, submit_catalog_verification, None),
        SHAPED_DIAGNOSTIC_API: (SHAPED_DIAGNOSTIC_INFO, shaped_diagnostic_runner, None),
        SHAPED_REVIEW_API: (SHAPED_REVIEW_INFO, shaped_review_runner, SHAPED_REVIEW_FILENAME),
        SHAPED_ASSEMBLY_API: (SHAPED_ASSEMBLY_INFO, shaped_assembly_runner, SHAPED_ASSEMBLY_FILENAME),
        SHAPED_ELECTRICAL_EXPORT_API: (SHAPED_ELECTRICAL_EXPORT_INFO, shaped_electrical_export_runner, SHAPED_ELECTRICAL_EXPORT_FILENAME),
        SHAPED_THT_EXPORT_API: (SHAPED_THT_EXPORT_INFO, shaped_tht_export_runner, SHAPED_THT_EXPORT_FILENAME),
        SHAPED_ZONE_API: (SHAPED_ZONE_INFO, shaped_zone_runner, SHAPED_ZONE_FILENAME),
        SHAPED_ZONE_ASSEMBLY_API: (SHAPED_ZONE_ASSEMBLY_INFO, shaped_zone_assembly_runner, SHAPED_ZONE_ASSEMBLY_FILENAME),
        API: (b'{"service":"pcbwb-manufacturing-v1","orderReady":false,"qualifiedWorkspace":true}', runner, "PCBWB-DRAFT-DO-NOT-ORDER.zip"),
        COMMON_MIXED_FOUR_ZONED_SILK_PREVIEW_API: (COMMON_MIXED_FOUR_ZONED_SILK_PREVIEW_INFO, common_mixed_four_zoned_silk_preview_runner, None),
        COMMON_MIXED_FOUR_ZONE_API: (COMMON_MIXED_FOUR_ZONE_INFO, common_mixed_four_zone_runner, None),
        COMMON_FOUR_ZONE_API: (COMMON_FOUR_ZONE_INFO, common_four_zone_runner, None),
        COMMON_ARTWORK_EDIT_API: (COMMON_ARTWORK_EDIT_INFO, common_artwork_edit_runner, None),
        COMMON_ARTWORK_PARTS_API: (COMMON_ARTWORK_PARTS_INFO, common_artwork_parts_runner, COMMON_ARTWORK_PARTS_FILENAME),
        COMMON_MIXED_FOUR_ZONED_SILK_CORRECTION_API: (COMMON_MIXED_FOUR_ZONED_SILK_CORRECTION_INFO, lambda raw: submit_common_correction(raw, mixed_sides=True), COMMON_MIXED_FOUR_ZONED_SILK_CORRECTION_FILENAME),
        COMMON_MIXED_FOUR_ZONED_COMBINED_API: (COMMON_MIXED_FOUR_ZONED_COMBINED_INFO, lambda raw: submit_common_correction(raw, mixed_sides=True, combined=True), COMMON_MIXED_FOUR_ZONED_COMBINED_FILENAME),
        COMMON_ARTWORK_CORRECTION_API: (COMMON_ARTWORK_CORRECTION_INFO, submit_common_correction, COMMON_ARTWORK_CORRECTION_FILENAME),
        COMMON_ARTWORK_VARIANT_API: (COMMON_ARTWORK_VARIANT_INFO, submit_common_variant, COMMON_ARTWORK_VARIANT_FILENAME),
        COMMON_ZONED_SILK_API: (COMMON_ZONED_SILK_INFO, common_zoned_silk_runner, COMMON_ZONED_SILK_FILENAME),
        COMMON_MIXED_FOUR_ZONE_PLOT_API: (COMMON_MIXED_FOUR_ZONE_PLOT_INFO, common_mixed_four_zone_plot_runner, COMMON_MIXED_FOUR_ZONE_PLOT_FILENAME),
        COMMON_MIXED_FOUR_ZONED_SILK_PARTS_API: (COMMON_MIXED_FOUR_ZONED_SILK_PARTS_INFO, common_mixed_four_zoned_silk_parts_runner, COMMON_MIXED_FOUR_ZONED_SILK_PARTS_FILENAME),
        COMMON_MIXED_FOUR_ZONED_SILK_API: (COMMON_MIXED_FOUR_ZONED_SILK_INFO, common_mixed_four_zoned_silk_runner, COMMON_MIXED_FOUR_ZONED_SILK_FILENAME),
        COMMON_FOUR_ZONE_PLOT_API: (COMMON_FOUR_ZONE_PLOT_INFO, common_four_zone_plot_runner, COMMON_FOUR_ZONE_PLOT_FILENAME),
        COMMON_ZONE_PLOT_API: (COMMON_ZONE_PLOT_INFO, common_zone_plot_runner, COMMON_ZONE_PLOT_FILENAME),
        COMMON_ZONE_API: (COMMON_ZONE_INFO, common_zone_runner, None),
        COMMON_SINGLE_FOUR_CORRECTION_API: (COMMON_SINGLE_FOUR_CORRECTION_INFO, common_single_four_correction_runner, COMMON_SINGLE_FOUR_CORRECTION_FILENAME),
        COMMON_SINGLE_FOUR_COMBINED_API: (COMMON_SINGLE_FOUR_COMBINED_INFO, common_single_four_combined_runner, COMMON_SINGLE_FOUR_COMBINED_FILENAME),
        COMMON_SINGLE_FOUR_PARTS_API: (COMMON_SINGLE_FOUR_PARTS_INFO, common_single_four_parts_runner, COMMON_SINGLE_FOUR_PARTS_FILENAME),
        COMMON_SINGLE_FOUR_API: (COMMON_SINGLE_FOUR_INFO, common_single_four_runner, COMMON_SINGLE_FOUR_FILENAME),
        COMMON_SINGLE_FOUR_ZONE_PLOT_API: (COMMON_SINGLE_FOUR_ZONE_PLOT_INFO, common_single_four_zone_plot_runner, COMMON_SINGLE_FOUR_ZONE_PLOT_FILENAME),
        COMMON_SINGLE_FOUR_ZONED_SILK_API: (COMMON_SINGLE_FOUR_ZONED_SILK_INFO, common_single_four_zoned_silk_runner, COMMON_SINGLE_FOUR_ZONED_SILK_FILENAME),
        COMMON_SINGLE_FOUR_ZONED_SILK_PARTS_API: (COMMON_SINGLE_FOUR_ZONED_SILK_PARTS_INFO, common_single_four_zoned_silk_parts_runner, COMMON_SINGLE_FOUR_ZONED_SILK_PARTS_FILENAME),
        COMMON_API: (COMMON_INFO, common_runner, COMMON_FILENAME),
        COMMON_LOCAL_API: (COMMON_LOCAL_INFO, common_local_runner, COMMON_LOCAL_FILENAME),
        LOCAL_THT_API: (LOCAL_THT_INFO, local_tht_runner, LOCAL_THT_FILENAME),
        LOCAL_THT_PARTS_API: (LOCAL_THT_PARTS_INFO, local_tht_parts_runner, LOCAL_THT_PARTS_FILENAME),
        LOCAL_THT_FOUR_API: (LOCAL_THT_FOUR_INFO, local_tht_four_runner, LOCAL_THT_FOUR_FILENAME),
        LOCAL_THT_FOUR_PARTS_API: (LOCAL_THT_FOUR_PARTS_INFO, local_tht_four_parts_runner, LOCAL_THT_FOUR_PARTS_FILENAME),
        LOCAL_THT_ZONE_API: (LOCAL_THT_ZONE_INFO, local_tht_zone_runner, LOCAL_THT_ZONE_FILENAME),
        LOCAL_THT_FOUR_ZONE_API: (LOCAL_THT_FOUR_ZONE_INFO, local_tht_four_zone_runner, LOCAL_THT_FOUR_ZONE_FILENAME),
        MIXED_API: (MIXED_INFO, mixed_runner, MIXED_FILENAME),
        COMMON_FOUR_ROUTE_API: (COMMON_FOUR_ROUTE_INFO, common_four_route_runner, None),
        MIXED_ROUTE_API: (MIXED_ROUTE_INFO, mixed_route_runner, None),
        MIXED_PARTS_API: (MIXED_PARTS_INFO, mixed_parts_runner, MIXED_PARTS_FILENAME),
        REFERENCE_API: (b'{"service":"pcbwb-reference-drc-v1","orderReady":false}', reference_runner, None),
        INDEPENDENT_PROJECT_API: (INDEPENDENT_PROJECT_INFO, independent_project_runner, INDEPENDENT_PROJECT_FILENAME),
        INDEPENDENT_APERTURE_API: (INDEPENDENT_APERTURE_INFO, independent_aperture_runner, INDEPENDENT_APERTURE_FILENAME),
        INDEPENDENT_VIA_API: (INDEPENDENT_VIA_INFO, independent_via_runner, INDEPENDENT_VIA_FILENAME),
        INDEPENDENT_SILK_API: (INDEPENDENT_SILK_INFO, independent_silk_runner, INDEPENDENT_SILK_FILENAME),
        INDEPENDENT_COPPER_API: (INDEPENDENT_COPPER_INFO, independent_copper_runner, INDEPENDENT_COPPER_FILENAME),
        INDEPENDENT_COMBINED_API: (INDEPENDENT_COMBINED_INFO, independent_combined_runner, INDEPENDENT_COMBINED_FILENAME),
        INDEPENDENT_CORRECTION_API: (INDEPENDENT_CORRECTION_INFO, independent_correction_runner, None),
        INDEPENDENT_ANCHOR_API: (INDEPENDENT_ANCHOR_INFO, independent_anchor_runner, INDEPENDENT_ANCHOR_FILENAME),
        PLOT_API: (b'{"service":"pcbwb-reference-plots-v1","orderReady":false,"layers":8}', plot_runner, PLOT_FILENAME),
        ROUTE_API: (b'{"service":"pcbwb-reference-route-v1","orderReady":false}', route_runner, None),
        NATIVE_ROUTE_API: (b'{"service":"pcbwb-native-four-layer-route-v1","orderReady":false,"copperLayers":4,"zoneReservation":true}', native_route_runner, None),
        NATIVE_PLOT_API: (b'{"service":"pcbwb-native-four-layer-plots-v1","orderReady":false,"copperLayers":4,"zoneFill":true,"zoneAssemblyReview":true}', native_plot_runner, NATIVE_PLOT_FILENAME),
        DETACHED_ROUTE_API: (DETACHED_ROUTE_INFO, detached_route_runner, None),
        DETACHED_ZONE_API: (DETACHED_ZONE_INFO, detached_zone_runner, None),
        COMMON_SIDE_COMBINED_API: (COMMON_SIDE_COMBINED_INFO, common_side_combined_runner, COMMON_SIDE_COMBINED_FILENAME),
        COMMON_SIDE_ASSEMBLY_API: (COMMON_SIDE_ASSEMBLY_INFO, common_side_assembly_runner, COMMON_SIDE_ASSEMBLY_FILENAME),
        COMMON_MIXED_FOUR_ASSEMBLY_API: (COMMON_MIXED_FOUR_ASSEMBLY_INFO, common_mixed_four_assembly_runner, COMMON_MIXED_FOUR_ASSEMBLY_FILENAME),
        COMMON_MIXED_FOUR_PARTS_API: (COMMON_MIXED_FOUR_PARTS_INFO, common_mixed_four_parts_runner, COMMON_MIXED_FOUR_PARTS_FILENAME),
        COMMON_MIXED_FOUR_API: (COMMON_MIXED_FOUR_INFO, common_mixed_four_runner, COMMON_MIXED_FOUR_FILENAME),
        COMMON_SIDE_MODEL_PLOT_API: (COMMON_SIDE_MODEL_PLOT_INFO, common_side_model_plot_runner, COMMON_SIDE_MODEL_PLOT_FILENAME),
        DETACHED_MODEL_PLOT_API: (DETACHED_MODEL_PLOT_INFO, detached_model_plots, DETACHED_MODEL_PLOT_FILENAME),
        DETACHED_PLOT_API: (DETACHED_PLOT_INFO, detached_plot_runner, DETACHED_PLOT_FILENAME),
        DETACHED_ZONED_PLOT_API: (DETACHED_ZONED_PLOT_INFO, detached_zoned_plot_runner, DETACHED_ZONED_PLOT_FILENAME),
    }
    capability_info = json.dumps({
        "service": "pcbwb-manufacturing-capabilities-v1",
        "orderReady": False,
        "endpoints": [{"path": path, "response": "json" if filename is None else "zip",
                       "capability": json.loads(info)}
                      for path, (info, _, filename) in sorted(endpoints.items())],
    }, separators=(",", ":")).encode("utf8")

    class Handler(SimpleHTTPRequestHandler):
        timeout = 15

        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(static), **kwargs)

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            super().end_headers()

        def authorized(self):
            if self.headers.get_all("Host") != [authority]:
                self.error_json(403, "Host mismatch")
                return False
            if expected is None:
                return True
            values = self.headers.get_all("Authorization") or []
            if len(values) == 1:
                scheme, _, token = values[0].partition(" ")
                if scheme.lower() == "basic" and hmac.compare_digest(
                        hashlib.sha256(token.encode("utf-8")).digest(), expected):
                    return True
            self.send_response(401)
            self.send_header("WWW-Authenticate", 'Basic realm="PCB Workbench"')
            self.send_header("Content-Length", "0")
            self.end_headers()
            return False

        def reply(self, status, body, kind="application/json", attachment=False, source=None,
                  filename="PCBWB-DRAFT-DO-NOT-ORDER.zip"):
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            if attachment:
                self.send_header("Content-Disposition", 'attachment; filename="' + filename + '"')
                self.send_header("X-PCBWB-Source-SHA256", hashlib.sha256(source).hexdigest())
                self.send_header("X-PCBWB-Bundle-SHA256", hashlib.sha256(body).hexdigest())
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def error_json(self, status, message):
            self.reply(status, json.dumps({"error": message, "orderReady": False}).encode())

        def capability_reply(self):
            if self.path == CAPABILITIES_API:
                self.reply(200, capability_info)
                return True
            if self.path in endpoints:
                self.reply(200, endpoints[self.path][0])
                return True
            return False

        def do_GET(self):
            if self.authorized() and not self.capability_reply():
                return super().do_GET()

        def do_HEAD(self):
            if self.authorized() and not self.capability_reply():
                return super().do_HEAD()

        def do_POST(self):
            if not self.authorized():
                return
            if self.path not in endpoints:
                return self.error_json(404, "Unknown endpoint")
            if self.headers.get_all("Origin") != [origin]:
                return self.error_json(403, "Same-origin request required")
            if self.headers.get("Transfer-Encoding") or self.headers.get_content_type() != "application/json":
                return self.error_json(415, "JSON with Content-Length required")
            lengths = self.headers.get_all("Content-Length") or []
            if len(lengths) != 1 or not lengths[0].isascii() or not lengths[0].isdigit() or len(lengths[0]) > 8:
                return self.error_json(400, "Invalid Content-Length")
            size = int(lengths[0])
            if not 0 < size <= MAX_INPUT:
                return self.error_json(413, "Input size outside limit")
            try:
                source = self.rfile.read(size)
                if len(source) != size:
                    return self.error_json(400, "Incomplete request")
                if not manufacturing_slot.acquire(blocking=False):
                    return self.error_json(503, "Another manufacturing job is running; retry later")
                try:
                    if self.path in (COMMON_ARTWORK_PARTS_API, COMMON_MIXED_FOUR_ZONED_SILK_PARTS_API):
                        correction_session.clear()
                    result = endpoints[self.path][1](source)
                    if self.path in (COMMON_ARTWORK_PARTS_API, COMMON_MIXED_FOUR_ZONED_SILK_PARTS_API):
                        correction_session.remember(result, mixed_sides=self.path == COMMON_MIXED_FOUR_ZONED_SILK_PARTS_API)
                finally:
                    manufacturing_slot.release()
            except Rejected as exc:
                return self.error_json(422, str(exc))
            except (OSError, ValueError, KeyError, TypeError):
                return self.error_json(500, "Manufacturing unavailable or invalid engine output")
            filename = endpoints[self.path][2]
            if filename is None:
                return self.reply(200, result)
            return self.reply(200, result, "application/zip", attachment=True, source=source, filename=filename)

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--origin", help="Exact external HTTPS origin behind a trusted authenticated proxy")
    args = parser.parse_args()
    origin = args.origin or f"http://127.0.0.1:{args.port}"
    parsed = urlsplit(origin)
    if (parsed.scheme not in ("http", "https") or not parsed.netloc
            or parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment):
        parser.error("Use an exact HTTP(S) origin without trailing slash")
    try:
        password = hosted_password(origin, args.port, os.environ.get("PCBWB_HOSTED_PASSWORD"))
    except ValueError as exc:
        parser.error(str(exc))
    if not (ROOT / "dist" / "editor.html").is_file():
        parser.error("Run bun run build first")
    with BoundedHTTPServer(("127.0.0.1", args.port), make_handler(origin, ROOT / "dist", password=password)) as server:
        print("Review-only service: " + origin + "/editor.html", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
