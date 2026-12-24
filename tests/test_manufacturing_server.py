import io
import base64
import json
import hashlib
from pathlib import Path
import tempfile
import threading
import unittest
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from http.server import HTTPServer
import zipfile
from scripts.manufacturing_server import API, REFERENCE_API, PLOT_API, NATIVE_ROUTE_API, DETACHED_ROUTE_API, detached_four_layer_route, native_four_layer_route, PLOT_FILENAME, reference_drc, reference_plots, FILES, Rejected, audit_gerber_archive, audit_assembly_delivery, stage_diagnostic, bundle, manufacturing_input, manufacture, make_handler, hosted_password, BoundedHTTPServer


def gerber_zip(entries):
    result = io.BytesIO()
    with zipfile.ZipFile(result, 'w') as archive:
        for name, content in entries:
            archive.writestr(name, content)
    result.seek(0)
    return result


class ManufacturingServerTests(unittest.TestCase):

    def test_mixed_zoned_silk_correction_http_snapshot(self):
        from unittest.mock import patch
        from scripts.common_artwork_assembly_candidate import FALSE_FLAGS
        from scripts.manufacturing_server import (
            COMMON_ARTWORK_PARTS_API, COMMON_ARTWORK_CORRECTION_API,
            COMMON_MIXED_FOUR_ZONED_SILK_PARTS_API,
            COMMON_MIXED_FOUR_ZONED_SILK_CORRECTION_API,
            COMMON_MIXED_FOUR_ZONED_SILK_CORRECTION_FILENAME,
            COMMON_MIXED_FOUR_ZONED_COMBINED_API, COMMON_MIXED_FOUR_ZONED_COMBINED_FILENAME)
        archive = b"synthetic mixed parts archive"
        legacy_archive = b"synthetic legacy archive"
        evidence = {k: "a"*64 for k in
                    ("revisionSha256", "boardSha256", "reviewManifestSha256")}
        source = json.dumps({"bundleSha256": hashlib.sha256(archive).hexdigest(),
                             "corrections": evidence}).encode()
        auth = "Basic " + base64.b64encode(("pcbwb:"+"x"*32).encode()).decode()
        def review(original, supplied, *, verify_origin, jlcpcb_review_zip, mixed_sides):
            self.assertEqual(original.read_bytes(), archive)
            self.assertEqual(supplied, evidence)
            self.assertIs(verify_origin, True)
            self.assertIs(mixed_sides, True)
            flags = {k: False for k in FALSE_FLAGS + (
                "sourceAuthenticated", "partIdentityVerified",
                "factoryOriginVerified", "stockVerified")}
            jlcpcb_review_zip.write_bytes(b"synthetic corrected tables")
            return {**flags, "mixedSides": True, "freshIndependentPosAudit": True,
                    "freshGerberOutlineAudit": True,
                    "jlcpcbTableReview": {**flags, **evidence, "mixedSides": True}}
        with tempfile.TemporaryDirectory() as directory:
            with HTTPServer(("127.0.0.1",0),make_handler("http://unused",directory)) as server:
                origin = "http://127.0.0.1:"+str(server.server_port)
                server.RequestHandlerClass = make_handler(origin,directory,password="x"*32,
                    common_artwork_parts_runner=lambda _: legacy_archive,
                    common_mixed_four_zoned_silk_parts_runner=lambda _: archive)
                thread = threading.Thread(target=server.serve_forever,daemon=True)
                thread.start()
                headers = {"Authorization":auth,"Origin":origin,"Content-Type":"application/json"}
                api = COMMON_MIXED_FOUR_ZONED_SILK_CORRECTION_API
                def post(path, raw=source, h=headers):
                    with urlopen(Request(origin+path,raw,h),timeout=3) as response:
                        return response.read(), response.headers
                def reject(path, code=422, h=headers):
                    with self.assertRaises(HTTPError) as error:
                        post(path,h=h)
                    self.assertEqual(error.exception.code,code)
                try:
                    with urlopen(Request(origin+api,headers=headers),timeout=3) as response:
                        info=json.load(response)
                        self.assertIs(info["mixedSides"],True)
                        self.assertIs(info["orderReady"],False)
                    with urlopen(Request(origin+api,headers=headers,method="HEAD"),timeout=3) as response:
                        self.assertEqual(response.read(),b"")
                    with patch("scripts.common_artwork_assembly_candidate.review",side_effect=review) as checked:
                        reject(api,401,{k:v for k,v in headers.items() if k!="Authorization"})
                        reject(api,403,{**headers,"Origin":"https://other.test"})
                        reject(api)
                        self.assertEqual(post(COMMON_MIXED_FOUR_ZONED_SILK_PARTS_API,b"{}")[0],archive)
                        reject(COMMON_ARTWORK_CORRECTION_API)
                        checked.assert_not_called()
                        body, result_headers = post(api)
                        self.assertEqual(body,b"synthetic corrected tables")
                        self.assertIn(COMMON_MIXED_FOUR_ZONED_SILK_CORRECTION_FILENAME,
                                      result_headers["Content-Disposition"])
                        self.assertEqual(result_headers["X-PCBWB-Source-SHA256"],hashlib.sha256(source).hexdigest())
                        self.assertEqual(result_headers["X-PCBWB-Bundle-SHA256"],hashlib.sha256(body).hexdigest())
                        self.assertEqual(post(COMMON_ARTWORK_PARTS_API,b"{}")[0],legacy_archive)
                        reject(api)
                        checked.assert_called_once()
                        reject(COMMON_MIXED_FOUR_ZONED_COMBINED_API)
                        self.assertEqual(post(COMMON_MIXED_FOUR_ZONED_SILK_PARTS_API,b"{}")[0],archive)
                        with patch("scripts.hosted_common_correction.package_combined", return_value=b"combined") as pack:
                            body, h = post(COMMON_MIXED_FOUR_ZONED_COMBINED_API)
                            self.assertEqual(body, b"combined")
                            self.assertIn(COMMON_MIXED_FOUR_ZONED_COMBINED_FILENAME, h["Content-Disposition"])
                            self.assertEqual(h["X-PCBWB-Bundle-SHA256"], hashlib.sha256(body).hexdigest())
                            self.assertEqual(pack.call_args.args[:3], (archive, b"synthetic corrected tables", source))
                finally:
                    server.shutdown()
                    thread.join(5)

    def test_common_mixed_four_assembly_host_boundary(self):
        from unittest.mock import patch
        from scripts.manufacturing_server import (COMMON_MIXED_FOUR_ASSEMBLY_API,
            COMMON_MIXED_FOUR_ASSEMBLY_FILENAME, common_mixed_four_assembly_preview)
        doc = {"format":"pcbwb-persistent-mixed-review","version":1,"evidence":[],
               "project":{"schemaVersion":4,"board":{"copperLayerCount":4},"nets":[]}}
        envelope = {"document":doc,"localEvidence":False,"corrections":None}
        source = json.dumps(envelope).encode()
        with patch("scripts.manufacturing_server.run_stage", return_value=1) as run:
            for bad in ({}, {**envelope,"localEvidence":True},
                        {**envelope,"corrections":[]}, {**envelope,"archive":"fake"},
                        {**envelope,"corrections":{"offsetXmm":float("nan")}}):
                with self.assertRaises(Rejected):
                    common_mixed_four_assembly_preview(json.dumps(bad).encode())
            with self.assertRaises(Rejected):
                common_mixed_four_assembly_preview(source.replace(b'"corrections": null', b'"corrections": null, "corrections": null'))
            run.assert_not_called()
            with self.assertRaises(Rejected):
                common_mixed_four_assembly_preview(source)
            self.assertEqual(run.call_args.args[0][-2:], ["--common-frozen","--parts-review"])
        auth = "Basic " + base64.b64encode(("pcbwb:"+"x"*32).encode()).decode()
        with tempfile.TemporaryDirectory() as directory:
            with BoundedHTTPServer(("127.0.0.1",0),make_handler("http://unused",directory)) as server:
                origin = "http://127.0.0.1:"+str(server.server_port)
                calls = []
                def runner(raw):
                    calls.append(raw)
                    return b"synthetic assembly transport"
                server.RequestHandlerClass = make_handler(origin,directory,password="x"*32,
                    common_mixed_four_assembly_runner=runner)
                thread = threading.Thread(target=server.serve_forever,daemon=True)
                thread.start()
                try:
                    url = origin+COMMON_MIXED_FOUR_ASSEMBLY_API
                    for method in ("GET","HEAD"):
                        with urlopen(Request(url,headers={"Authorization":auth},method=method),timeout=3) as response:
                            self.assertEqual(response.status,200)
                            if method=="GET":
                                info=json.load(response)
                                self.assertIs(info["orderReady"],False)
                                self.assertIs(info["combinedFabrication"],True)
                    headers={"Origin":origin,"Content-Type":"application/json","Authorization":auth}
                    for h,status in (({k:v for k,v in headers.items() if k!="Authorization"},401),
                                     ({**headers,"Origin":"https://other.test"},403)):
                        with self.assertRaises(HTTPError) as error:
                            urlopen(Request(url,source,h),timeout=3)
                        self.assertEqual(error.exception.code,status)
                    self.assertEqual(calls,[])
                    with urlopen(Request(url,source,headers),timeout=3) as response:
                        body=response.read()
                        self.assertEqual(body,b"synthetic assembly transport")
                        self.assertEqual(response.headers.get_content_type(),"application/zip")
                        self.assertIn(COMMON_MIXED_FOUR_ASSEMBLY_FILENAME,response.headers["Content-Disposition"])
                        self.assertEqual(response.headers["X-PCBWB-Source-SHA256"],hashlib.sha256(source).hexdigest())
                        self.assertEqual(response.headers["X-PCBWB-Bundle-SHA256"],hashlib.sha256(body).hexdigest())
                    self.assertEqual(calls,[source])
                finally:
                    server.shutdown()
                    thread.join(5)

    def test_common_single_four_host_boundary(self):
        from unittest.mock import patch
        from scripts.manufacturing_server import common_single_four_plots, COMMON_SINGLE_FOUR_API, COMMON_SINGLE_FOUR_FILENAME
        doc = {"format":"pcbwb-persistent-mixed-review","version":1,"evidence":[],
               "project":{"schemaVersion":4,"board":{"copperLayerCount":4},"nets":[]}}
        source = json.dumps(doc).encode()
        with patch("scripts.manufacturing_server.run_stage",return_value=1) as run:
            for bad in ({}, {**doc,"project":{"schemaVersion":3}}, {**doc,"version":True}):
                with self.assertRaises(Rejected):
                    common_single_four_plots(json.dumps(bad).encode())
                run.assert_not_called()
            with self.assertRaises(Rejected):
                common_single_four_plots(source)
            command = run.call_args.args[0]
            self.assertEqual(command[3:7],["--single-mount-four-layer","--gerbers","--drc","--zip"])
            self.assertTrue(command[1].endswith("/scripts/common-drill-review.mjs"))
        password = "x"*32
        auth = "Basic " + base64.b64encode(("pcbwb:"+password).encode()).decode()
        with tempfile.TemporaryDirectory() as directory:
            with BoundedHTTPServer(("127.0.0.1",0),make_handler("http://unused",directory)) as server:
                origin = "http://127.0.0.1:"+str(server.server_port)
                calls = []
                def runner(raw):
                    calls.append(raw)
                    return b"synthetic transport"
                server.RequestHandlerClass = make_handler(origin,directory,password=password,common_single_four_runner=runner)
                thread = threading.Thread(target=server.serve_forever,daemon=True)
                thread.start()
                try:
                    for method in ("GET","HEAD"):
                        with urlopen(Request(origin+COMMON_SINGLE_FOUR_API,headers={"Authorization":auth},method=method),timeout=3) as response:
                            self.assertEqual(response.status,200)
                            if method=="GET":
                                info=json.load(response)
                                self.assertEqual(info["service"],"pcbwb-common-single-mount-four-layer-plots-v1")
                                self.assertIs(info["orderReady"],False)
                                self.assertEqual(info["gerberLayers"],9)
                    for credential,sender,status in ((None,origin,401),(auth,"https://other.test",403)):
                        headers={"Origin":sender,"Content-Type":"application/json"}
                        if credential:
                            headers["Authorization"]=credential
                        with self.assertRaises(HTTPError) as error:
                            urlopen(Request(origin+COMMON_SINGLE_FOUR_API,source,headers),timeout=3)
                        self.assertEqual(error.exception.code,status)
                    self.assertEqual(calls,[])
                    with urlopen(Request(origin+COMMON_SINGLE_FOUR_API,source,{"Origin":origin,"Content-Type":"application/json","Authorization":auth}),timeout=3) as response:
                        self.assertEqual(response.headers.get_content_type(),"application/zip")
                        self.assertIn(COMMON_SINGLE_FOUR_FILENAME,response.headers["Content-Disposition"])
                        self.assertEqual(response.read(),b"synthetic transport")
                    self.assertEqual(calls,[source])
                finally:
                    server.shutdown()
                    thread.join()

    def test_common_single_four_parts_host_boundary(self):
        from unittest.mock import patch
        from scripts.manufacturing_server import common_single_four_parts_review, COMMON_SINGLE_FOUR_PARTS_API, COMMON_SINGLE_FOUR_PARTS_FILENAME
        doc = {"format":"pcbwb-persistent-mixed-review","version":1,"evidence":[],
               "project":{"schemaVersion":4,"board":{"copperLayerCount":4},"nets":[]}}
        source = json.dumps(doc).encode()
        with patch("scripts.manufacturing_server.run_stage",return_value=1) as run:
            for bad in ({}, {**doc,"project":{"schemaVersion":3}}, {**doc,"version":True}):
                with self.assertRaises(Rejected):
                    common_single_four_parts_review(json.dumps(bad).encode())
                run.assert_not_called()
            with self.assertRaises(Rejected):
                common_single_four_parts_review(source)
            command = run.call_args.args[0]
            self.assertEqual(command[3:-2],["--single-mount-four-layer","--gerbers","--drc","--parts-review"])
            self.assertEqual(command[-2],"--zip")
            self.assertTrue(command[-1].endswith("/review.zip"))
            self.assertTrue(command[1].endswith("/scripts/common-drill-review.mjs"))
            from scripts.manufacturing_server import common_single_four_plots
            run.reset_mock()
            with self.assertRaises(Rejected):
                common_single_four_plots(source)
            geometry = run.call_args.args[0]
            self.assertEqual(geometry[3:-2],["--single-mount-four-layer","--gerbers","--drc"])
            self.assertEqual(geometry[-2],"--zip")
            self.assertTrue(geometry[-1].endswith("/review.zip"))
        password = "x"*32
        auth = "Basic " + base64.b64encode(("pcbwb:"+password).encode()).decode()
        with tempfile.TemporaryDirectory() as directory:
            with BoundedHTTPServer(("127.0.0.1",0),make_handler("http://unused",directory)) as server:
                origin = "http://127.0.0.1:"+str(server.server_port)
                calls = []
                def runner(raw):
                    calls.append(raw)
                    return b"synthetic transport"
                server.RequestHandlerClass = make_handler(origin,directory,password=password,common_single_four_parts_runner=runner)
                thread = threading.Thread(target=server.serve_forever,daemon=True)
                thread.start()
                try:
                    for method in ("GET","HEAD"):
                        with urlopen(Request(origin+COMMON_SINGLE_FOUR_PARTS_API,headers={"Authorization":auth},method=method),timeout=3) as response:
                            self.assertEqual(response.status,200)
                            if method=="GET":
                                info=json.load(response)
                                self.assertEqual(info["service"],"pcbwb-common-single-mount-four-layer-parts-v1")
                                self.assertIs(info["orderReady"],False)
                                self.assertEqual(info["gerberLayers"],9)
                                self.assertEqual(info["manifestFiles"],17)
                                self.assertIs(info["assemblyVerified"],False)
                    for credential,sender,status in ((None,origin,401),(auth,"https://other.test",403)):
                        headers={"Origin":sender,"Content-Type":"application/json"}
                        if credential:
                            headers["Authorization"]=credential
                        with self.assertRaises(HTTPError) as error:
                            urlopen(Request(origin+COMMON_SINGLE_FOUR_PARTS_API,source,headers),timeout=3)
                        self.assertEqual(error.exception.code,status)
                    self.assertEqual(calls,[])
                    with urlopen(Request(origin+COMMON_SINGLE_FOUR_PARTS_API,source,{"Origin":origin,"Content-Type":"application/json","Authorization":auth}),timeout=3) as response:
                        self.assertEqual(response.headers.get_content_type(),"application/zip")
                        self.assertIn(COMMON_SINGLE_FOUR_PARTS_FILENAME,response.headers["Content-Disposition"])
                        self.assertEqual(response.read(),b"synthetic transport")
                    self.assertEqual(calls,[source])
                finally:
                    server.shutdown()
                    thread.join()

    def test_common_single_four_correction_host_boundary(self):
        import hashlib
        from unittest.mock import patch
        from scripts.manufacturing_server import (common_single_four_correction_preview,
            COMMON_SINGLE_FOUR_CORRECTION_API, COMMON_SINGLE_FOUR_CORRECTION_FILENAME)
        doc = {"format":"pcbwb-persistent-mixed-review","version":1,"evidence":[],
               "project":{"schemaVersion":4,"board":{"copperLayerCount":4},"nets":[]}}
        source = json.dumps({"document":doc,"corrections":None}).encode()
        with patch("scripts.manufacturing_server.common_single_four_parts_review") as build:
            for bad in ({}, {"document":doc,"corrections":None,"archive":"x"},
                        {"document":doc,"corrections":{}},
                        {"document":{**doc,"version":True},"corrections":None}):
                with self.assertRaises(Rejected):
                    common_single_four_correction_preview(json.dumps(bad).encode())
            build.assert_not_called()
            build.side_effect = Rejected("fixture build rejected")
            with self.assertRaises(Rejected):
                common_single_four_correction_preview(source)
            self.assertEqual(json.loads(build.call_args.args[0]), doc)
            # Frozen registered identities and preview pads are order-sensitive
            # in the existing JS admission path. Preserve nested key ordering.
            ordered = {**doc, "evidence":[{"candidate":{"lcsc":"fixture","manufacturer":"fixture"},
                "preview":{"previewPads":[{"pin":"1","x":0,"y":0,"shape":"rect"}]}}]}
            raw = json.dumps({"document":ordered,"corrections":None}).encode()
            with self.assertRaises(Rejected):
                common_single_four_correction_preview(raw)
            self.assertEqual(build.call_args.args[0],
                json.dumps(ordered,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode("utf8"))
            build.side_effect = None
            build.return_value = b"synthetic parts"
            with patch("scripts.common_single_four_assembly_candidate._calculate_fresh_parts",
                       return_value={"format":"fixture-template"}):
                preview = common_single_four_correction_preview(raw)
            canonical = json.dumps(ordered,ensure_ascii=False,allow_nan=False,sort_keys=True,
                                   separators=(",",":")).encode("utf8")
            with zipfile.ZipFile(io.BytesIO(preview)) as archive:
                self.assertEqual(archive.read("source-request.json"),raw)
                template = json.loads(archive.read("corrections-template.json"))
                self.assertEqual(template["inputDocumentSha256"],hashlib.sha256(canonical).hexdigest())
        password = "x"*32
        auth = "Basic " + base64.b64encode(("pcbwb:"+password).encode()).decode()
        with tempfile.TemporaryDirectory() as directory:
            with BoundedHTTPServer(("127.0.0.1",0),make_handler("http://unused",directory)) as server:
                origin = "http://127.0.0.1:"+str(server.server_port)
                calls = []
                def runner(raw):
                    calls.append(raw)
                    return b"synthetic transport"
                server.RequestHandlerClass = make_handler(origin,directory,password=password,
                    common_single_four_correction_runner=runner)
                thread = threading.Thread(target=server.serve_forever,daemon=True)
                thread.start()
                try:
                    for method in ("GET","HEAD"):
                        with urlopen(Request(origin+COMMON_SINGLE_FOUR_CORRECTION_API,
                                     headers={"Authorization":auth},method=method),timeout=3) as response:
                            self.assertEqual(response.status,200)
                            if method=="GET":
                                info=json.load(response)
                                self.assertEqual(info["service"],"pcbwb-common-single-mount-four-layer-correction-v1")
                                self.assertIs(info["orderReady"],False)
                                self.assertIs(info["assemblyVerified"],False)
                                self.assertIs(info["freshReviewRequired"],True)
                    for credential,sender,status in ((None,origin,401),(auth,"https://other.test",403)):
                        headers={"Origin":sender,"Content-Type":"application/json"}
                        if credential:
                            headers["Authorization"]=credential
                        with self.assertRaises(HTTPError) as error:
                            urlopen(Request(origin+COMMON_SINGLE_FOUR_CORRECTION_API,source,headers),timeout=3)
                        self.assertEqual(error.exception.code,status)
                    self.assertEqual(calls,[])
                    with urlopen(Request(origin+COMMON_SINGLE_FOUR_CORRECTION_API,source,
                                 {"Origin":origin,"Content-Type":"application/json","Authorization":auth}),timeout=3) as response:
                        self.assertEqual(response.headers.get_content_type(),"application/zip")
                        self.assertIn(COMMON_SINGLE_FOUR_CORRECTION_FILENAME,response.headers["Content-Disposition"])
                        self.assertEqual(response.headers["X-PCBWB-Source-SHA256"],hashlib.sha256(source).hexdigest())
                        self.assertEqual(response.headers["X-PCBWB-Bundle-SHA256"],hashlib.sha256(b"synthetic transport").hexdigest())
                        self.assertEqual(response.read(),b"synthetic transport")
                    self.assertEqual(calls,[source])
                finally:
                    server.shutdown()
                    thread.join()

    def test_common_mixed_four_host_boundary(self):
        from unittest.mock import patch
        from scripts.manufacturing_server import common_mixed_four_plots, COMMON_MIXED_FOUR_API, COMMON_MIXED_FOUR_FILENAME, common_mixed_four_parts_review, COMMON_MIXED_FOUR_PARTS_API, COMMON_MIXED_FOUR_PARTS_FILENAME
        doc = {"format":"pcbwb-persistent-mixed-review","version":1,"evidence":[],
               "project":{"schemaVersion":4,"board":{"copperLayerCount":4},"nets":[]}}
        envelope = {"document":doc,"localEvidence":False}
        source = json.dumps(envelope).encode()
        with patch("scripts.manufacturing_server.run_stage",return_value=1) as run:
            for bad in ({}, {**envelope,"localEvidence":True},
                        {**envelope,"localEvidence":1},
                        {**envelope,"document":{**doc,"project":{**doc["project"],"zones":[{}]}}}):
                with self.assertRaises(Rejected):
                    common_mixed_four_plots(json.dumps(bad).encode())
                run.assert_not_called()
            with self.assertRaises(Rejected):
                common_mixed_four_plots(source)
            self.assertEqual(run.call_args.args[0][-1],"--common-frozen")
            self.assertTrue(run.call_args.args[0][1].endswith("/scripts/detached-mixed-four-layer-review.mjs"))
            run.reset_mock()
            with self.assertRaises(Rejected):
                common_mixed_four_parts_review(json.dumps({**envelope,"localEvidence":True}).encode())
            run.assert_not_called()
            with self.assertRaises(Rejected):
                common_mixed_four_parts_review(source)
            self.assertEqual(run.call_args.args[0][-2:],["--common-frozen","--parts-review"])
        password = "x"*32
        auth = "Basic " + base64.b64encode(("pcbwb:"+password).encode()).decode()
        with tempfile.TemporaryDirectory() as directory:
            with BoundedHTTPServer(("127.0.0.1",0),make_handler("http://unused",directory)) as server:
                origin = "http://127.0.0.1:"+str(server.server_port)
                calls = []
                def runner(raw):
                    calls.append(raw)
                    return b"synthetic transport"
                def parts_runner(raw):
                    calls.append(raw)
                    return b"synthetic parts transport"
                server.RequestHandlerClass = make_handler(origin,directory,password=password,common_mixed_four_runner=runner,common_mixed_four_parts_runner=parts_runner)
                thread = threading.Thread(target=server.serve_forever,daemon=True)
                thread.start()
                try:
                    for method in ("GET","HEAD"):
                        with urlopen(Request(origin+COMMON_MIXED_FOUR_API,headers={"Authorization":auth},method=method)) as response:
                            self.assertEqual(response.status,200)
                            if method=="GET":
                                self.assertEqual(json.load(response)["service"],"pcbwb-common-mixed-four-layer-plots-v1")
                    for credential,sender,status in ((None,origin,401),(auth,"https://other.test",403)):
                        headers={"Origin":sender,"Content-Type":"application/json"}
                        if credential:
                            headers["Authorization"]=credential
                        with self.assertRaises(HTTPError) as error:
                            urlopen(Request(origin+COMMON_MIXED_FOUR_API,source,headers),timeout=3)
                        self.assertEqual(error.exception.code,status)
                    self.assertEqual(calls,[])
                    with urlopen(Request(origin+COMMON_MIXED_FOUR_API,source,{"Origin":origin,"Content-Type":"application/json","Authorization":auth}),timeout=3) as response:
                        self.assertEqual(response.headers.get_content_type(),"application/zip")
                        self.assertIn(COMMON_MIXED_FOUR_FILENAME,response.headers["Content-Disposition"])
                        self.assertEqual(response.read(),b"synthetic transport")
                    self.assertEqual(calls,[source])
                    calls.clear()
                    for method in ("GET","HEAD"):
                        with urlopen(Request(origin+COMMON_MIXED_FOUR_PARTS_API,headers={"Authorization":auth},method=method)) as response:
                            self.assertEqual(response.status,200)
                            if method=="GET":
                                info=json.load(response)
                                self.assertEqual(info["service"],"pcbwb-common-mixed-four-layer-parts-review-v1")
                                self.assertIs(info["partsReview"],True)
                                self.assertEqual(info["manifestFiles"],18)
                    for credential,sender,status in ((None,origin,401),(auth,"https://other.test",403)):
                        headers={"Origin":sender,"Content-Type":"application/json"}
                        if credential:
                            headers["Authorization"]=credential
                        with self.assertRaises(HTTPError) as error:
                            urlopen(Request(origin+COMMON_MIXED_FOUR_PARTS_API,source,headers),timeout=3)
                        self.assertEqual(error.exception.code,status)
                    self.assertEqual(calls,[])
                    with urlopen(Request(origin+COMMON_MIXED_FOUR_PARTS_API,source,{"Origin":origin,"Content-Type":"application/json","Authorization":auth}),timeout=3) as response:
                        self.assertEqual(response.headers.get_content_type(),"application/zip")
                        self.assertIn(COMMON_MIXED_FOUR_PARTS_FILENAME,response.headers["Content-Disposition"])
                        self.assertEqual(response.read(),b"synthetic parts transport")
                    self.assertEqual(calls,[source])
                finally:
                    server.shutdown()
                    thread.join()

    def test_common_artwork_edit_boundary(self):
        from copy import deepcopy
        from unittest.mock import patch
        from scripts.manufacturing_server import common_artwork_edit, COMMON_ARTWORK_EDIT_API
        doc = {"format":"pcbwb-persistent-mixed-review","version":1,"evidence":[],
               "project":{"schemaVersion":3,"board":{"width":20,"height":20},"nets":[]}}
        envelope = {"document":doc,"localEvidence":False,
                    "patch":{"version":1,"baseSha256":"a"*64,"edits":[{"type":"add-silk-line"}]}}
        candidate = deepcopy(doc)
        candidate["project"]["silkscreen"] = []
        state = {}
        def stage(command, cwd, env, stdout=None):
            self.assertEqual(command[0],"node")
            self.assertTrue(command[1].endswith("/scripts/common-artwork-http.mjs"))
            self.assertEqual(Path(command[2]).read_bytes(),source)
            self.assertNotIn("PCBWB_HOSTED_PASSWORD",env)
            if state.get("failure"):
                return 1
            stdout.write(json.dumps(state["response"]).encode())
            return 0
        def make_report(opt_in):
            serialized = json.dumps(candidate,separators=(",",":"))
            return {"format":"pcbwb-common-artwork-edit-candidate","version":1,
                    "baseSha256":"a"*64,"resultSha256":hashlib.sha256(serialized.encode()).hexdigest(),
                    "documentJson":serialized,"localEvidence":opt_in,
                    "independentDrcExecuted":False,"orderReady":False}
        with patch("scripts.manufacturing_server.run_stage",side_effect=stage) as run:
            for opt_in in (False,True):
                envelope["localEvidence"] = opt_in
                source = json.dumps(envelope).encode()
                state["response"] = make_report(opt_in)
                report = json.loads(common_artwork_edit(source))
                self.assertEqual(report,{**state["response"],"sourceSha256":hashlib.sha256(source).hexdigest()})
            for bad in ({}, {**envelope,"localEvidence":1},
                        {**envelope,"patch":{**envelope["patch"],"edits":[]}}):
                run.reset_mock()
                with self.assertRaises(Rejected):
                    common_artwork_edit(json.dumps(bad).encode())
                run.assert_not_called()
            for bad in ({"resultSha256":"b"*64},{"baseSha256":"b"*64},{"localEvidence":False},
                        {"orderReady":True},{"independentDrcExecuted":True},
                        {"documentJson":"{}","resultSha256":hashlib.sha256(b"{}").hexdigest()}):
                state["response"] = {**make_report(True),**bad}
                with self.assertRaises(Rejected):
                    common_artwork_edit(source)
            state["failure"] = True
            with self.assertRaises(Rejected):
                common_artwork_edit(source)

        password = "x"*32
        auth = "Basic " + base64.b64encode(("pcbwb:"+password).encode()).decode()
        with tempfile.TemporaryDirectory() as directory:
            with BoundedHTTPServer(("127.0.0.1",0),make_handler("http://unused",directory)) as server:
                origin = "http://127.0.0.1:"+str(server.server_port)
                calls = []
                def runner(raw):
                    calls.append(raw)
                    return b'{"orderReady":false}'
                server.RequestHandlerClass = make_handler(origin,directory,password=password,common_artwork_edit_runner=runner)
                thread = threading.Thread(target=server.serve_forever,daemon=True)
                thread.start()
                try:
                    for method in ("GET","HEAD"):
                        with urlopen(Request(origin+COMMON_ARTWORK_EDIT_API,headers={"Authorization":auth},method=method)) as response:
                            self.assertEqual(response.status,200)
                            if method=="GET":
                                self.assertEqual(json.load(response)["service"],"pcbwb-common-artwork-edit-v1")
                    for credential,sender,status in ((None,origin,401),(auth,"https://other.test",403)):
                        headers={"Origin":sender,"Content-Type":"application/json"}
                        if credential:
                            headers["Authorization"]=credential
                        with self.assertRaises(HTTPError) as error:
                            urlopen(Request(origin+COMMON_ARTWORK_EDIT_API,source,headers),timeout=3)
                        self.assertEqual(error.exception.code,status)
                    self.assertEqual(calls,[])
                    with urlopen(Request(origin+COMMON_ARTWORK_EDIT_API,source,{"Origin":origin,"Content-Type":"application/json","Authorization":auth}),timeout=3) as response:
                        self.assertEqual(response.headers.get_content_type(),"application/json")
                        self.assertEqual(json.load(response),{"orderReady":False})
                    self.assertEqual(calls,[source])
                finally:
                    server.shutdown()
                    thread.join()


    def test_common_four_layer_route_host_boundary(self):
        from copy import deepcopy
        from unittest.mock import patch
        from scripts.manufacturing_server import common_four_layer_route, COMMON_FOUR_ROUTE_API
        a, b = {"ref":"R1","pin":"1"}, {"ref":"R2","pin":"1"}
        doc = {"format":"pcbwb-persistent-mixed-review","version":1,"evidence":[],
               "project":{"schemaVersion":4,"board":{"copperLayerCount":4,"width":20,"height":20},
                          "nets":[{"name":"N","pins":[a,b]}],"routes":[]}}
        candidate = deepcopy(doc)
        candidate["project"]["routes"].append({"id":"T1","net":"N","from":a,"to":b,
                                               "layer":"top","width":.25,"waypoints":[]})
        state = {"candidate":candidate,"failure":False}
        def stage(command, cwd, env, stdout=None):
            self.assertEqual(command[:2],["bun","run"])
            self.assertTrue(command[2].endswith("/scripts/workspace-common-four-layer-route.mjs"))
            self.assertEqual(json.loads(Path(command[3]).read_bytes()),doc)
            self.assertNotIn("PCBWB_HOSTED_PASSWORD",env)
            self.assertEqual(command[4:],["--local-evidence"] if opt_in else [])
            if state["failure"]:
                return 1
            stdout.write(json.dumps(state["candidate"]).encode())
            return 0
        with patch("scripts.manufacturing_server.run_stage",side_effect=stage) as run:
            for opt_in in (False,True):
                source = json.dumps({"document":doc,"localEvidence":opt_in}).encode()
                report = json.loads(common_four_layer_route(source))
                self.assertEqual(report,{"format":"pcbwb-common-four-layer-route-candidate","version":1,
                    "sourceSha256":hashlib.sha256(source).hexdigest(),"candidate":candidate,
                    "addedRoutes":1,"independentDrc":False,"orderReady":False,"localEvidence":opt_in})
            for bad in ({},{"document":doc,"localEvidence":1},
                        {"document":dict(doc,project=dict(doc["project"],schemaVersion=3)),"localEvidence":True},
                        {"document":dict(doc,project=dict(doc["project"],board={"copperLayerCount":2})),"localEvidence":True}):
                run.reset_mock()
                with self.assertRaises(Rejected):
                    common_four_layer_route(json.dumps(bad).encode())
                run.assert_not_called()
            for bad in (doc,dict(candidate,evidence=[{}]),
                        dict(candidate,project=dict(candidate["project"],board={"copperLayerCount":4})),
                        dict(candidate,project=dict(candidate["project"],routes=candidate["project"]["routes"]*2))):
                state["candidate"]=bad
                with self.assertRaises(Rejected):
                    common_four_layer_route(source)
            state["failure"]=True
            with self.assertRaises(Rejected):
                common_four_layer_route(source)
        password = "x"*32
        auth = "Basic " + base64.b64encode(("pcbwb:"+password).encode()).decode()
        with tempfile.TemporaryDirectory() as directory:
            with BoundedHTTPServer(("127.0.0.1",0),make_handler("http://unused",directory)) as server:
                origin = "http://127.0.0.1:"+str(server.server_port)
                calls=[]
                def runner(raw):
                    calls.append(raw)
                    return b'{"orderReady":false}'
                server.RequestHandlerClass=make_handler(origin,directory,password=password,common_four_route_runner=runner)
                thread=threading.Thread(target=server.serve_forever,daemon=True)
                thread.start()
                try:
                    for method in ("GET","HEAD"):
                        with urlopen(Request(origin+COMMON_FOUR_ROUTE_API,headers={"Authorization":auth},method=method)) as response:
                            self.assertEqual(response.status,200)
                            if method=="GET":
                                self.assertEqual(json.load(response)["service"],"pcbwb-common-four-layer-route-v1")
                    for credential,sender,status in ((None,origin,401),(auth,"https://other.test",403)):
                        headers={"Origin":sender,"Content-Type":"application/json"}
                        if credential:
                            headers["Authorization"]=credential
                        with self.assertRaises(HTTPError) as error:
                            urlopen(Request(origin+COMMON_FOUR_ROUTE_API,source,headers),timeout=3)
                        self.assertEqual(error.exception.code,status)
                    self.assertEqual(calls,[])
                    with urlopen(Request(origin+COMMON_FOUR_ROUTE_API,source,{"Origin":origin,"Content-Type":"application/json","Authorization":auth}),timeout=3) as response:
                        self.assertEqual(response.headers.get_content_type(),"application/json")
                        self.assertEqual(json.load(response),{"orderReady":False})
                    self.assertEqual(calls,[source])
                finally:
                    server.shutdown()
                    thread.join()


    def test_detached_zone_preview_stages_and_identity(self):
        from unittest.mock import patch
        from scripts.manufacturing_server import detached_zone_preview
        doc = {"schemaVersion":2, "board":{"copperLayerCount":4}, "zones":[{"id":"Z1"}]}
        source = json.dumps(doc).encode()
        snapshots = {"model.json":source, "catalog.json":b"{}", "footprints.json":b"{}",
                     "reference-4layer.kicad_pcb":b"filled"}
        keys = {"modelSha256":"model.json", "catalogSha256":"catalog.json",
                "footprintsSha256":"footprints.json", "filledBoardSha256":"reference-4layer.kicad_pcb"}
        preview = {"format":"pcbwb-detached-zone-preview","version":1,"orderReady":False,
                   "zones":[{"id":"Z1"}], **{k:hashlib.sha256(snapshots[n]).hexdigest() for k,n in keys.items()}}
        state = {"response":preview, "stage1":0, "stage2":0}
        def run(command, cwd, env, stdout=None):
            self.assertNotIn("PCBWB_HOSTED_PASSWORD", env)
            if command[0] == "node":
                self.assertTrue(command[1].endswith("/scripts/detached-zone-fill.mjs"))
                self.assertEqual(Path(command[-3]).read_bytes(),source)
                fill = Path(command[-1])
                if state["stage1"]:
                    return 1
                fill.mkdir()
                for name,data in snapshots.items():
                    (fill/name).write_bytes(data)
            else:
                self.assertEqual(command[1:3],["-m","scripts.detached_zone_preview"])
                if state["stage2"]:
                    return 1
                stdout.write(json.dumps(state["response"]).encode())
            return 0
        with patch("scripts.manufacturing_server.run_stage",side_effect=run) as stage:
            self.assertEqual(json.loads(detached_zone_preview(source)),preview)
            self.assertEqual(stage.call_count,2)
            for bad in ([],{},dict(doc,zones=[]),dict(doc,zones=[{}]*17),
                        dict(doc,schemaVersion=True),dict(doc,board={"copperLayerCount":2})):
                stage.reset_mock()
                with self.assertRaises(Rejected):
                    detached_zone_preview(json.dumps(bad).encode())
                stage.assert_not_called()
            for bad in ([],dict(preview,orderReady=True),dict(preview,zones=[]),
                        dict(preview,modelSha256="0"*64),dict(preview,filledBoardSha256="0"*64)):
                state["response"]=bad
                with self.assertRaises(Rejected):
                    detached_zone_preview(source)
            state["response"]=preview
            for key in ("stage1","stage2"):
                state[key]=1
                with self.assertRaises(Rejected):
                    detached_zone_preview(source)
                state[key]=0

    def test_common_four_zone_plot_delivery_and_http(self):
        self._common_zone_plot_delivery_and_http(True)

    def test_common_zone_plot_delivery_and_http(self):
        self._common_zone_plot_delivery_and_http(False)

    def test_combined_two_layer_zone_silk_delivery_and_http(self):
        self._common_zone_plot_delivery_and_http(False, silk=True)

    def test_combined_four_layer_zone_silk_delivery_and_http(self):
        self._common_zone_plot_delivery_and_http(True, silk=True)

    def test_common_mixed_four_zone_plot_delivery_and_http(self):
        self._common_zone_plot_delivery_and_http(True, mixed=True)

    def test_combined_mixed_four_layer_zone_silk_delivery_and_http(self):
        self._common_zone_plot_delivery_and_http(True, silk=True, mixed=True)

    def test_combined_mixed_four_layer_zoned_silk_parts_delivery_and_http(self):
        self._common_zone_plot_delivery_and_http(True, silk=True, mixed=True, parts=True)

    def test_common_single_four_zone_plot_delivery_and_http(self):
        self._common_zone_plot_delivery_and_http(True, single=True)

    def test_common_single_four_zoned_silk_delivery_and_http(self):
        self._common_zone_plot_delivery_and_http(True, silk=True, single=True)

    def test_common_single_four_zoned_silk_parts_delivery_and_http(self):
        self._common_zone_plot_delivery_and_http(True, silk=True, parts=True, single=True)

    def _common_zone_plot_delivery_and_http(self, four, silk=False, mixed=False, parts=False, single=False):
        from unittest.mock import patch
        from scripts.manufacturing_server import (common_zone_plots, common_zone_plot_delivery,
            COMMON_ZONE_PLOT_API, COMMON_ZONE_PLOT_FILENAME,
            COMMON_FOUR_ZONE_PLOT_API, COMMON_FOUR_ZONE_PLOT_FILENAME, common_four_zone_plots,
            COMMON_ZONED_SILK_API, COMMON_ZONED_SILK_FILENAME, common_zoned_silk_plots,
            COMMON_MIXED_FOUR_ZONE_PLOT_API, COMMON_MIXED_FOUR_ZONE_PLOT_FILENAME, common_mixed_four_zone_plots,
            COMMON_MIXED_FOUR_ZONED_SILK_API, COMMON_MIXED_FOUR_ZONED_SILK_FILENAME, common_mixed_four_zoned_silk_plots,
            COMMON_MIXED_FOUR_ZONED_SILK_PARTS_API, COMMON_MIXED_FOUR_ZONED_SILK_PARTS_FILENAME, common_mixed_four_zoned_silk_parts_review)
        from functools import partial
        common_zone_plot_delivery = partial(common_zone_plot_delivery, four_layer=four, include_silk=silk, mixed_sides=mixed, include_parts=parts, single_mount=single)
        if four:
            common_zone_plots = common_four_zone_plots
            COMMON_ZONE_PLOT_API, COMMON_ZONE_PLOT_FILENAME = COMMON_FOUR_ZONE_PLOT_API, COMMON_FOUR_ZONE_PLOT_FILENAME
        if silk:
            common_zone_plots = common_zoned_silk_plots
            COMMON_ZONE_PLOT_API, COMMON_ZONE_PLOT_FILENAME = COMMON_ZONED_SILK_API, COMMON_ZONED_SILK_FILENAME
        if mixed:
            common_zone_plots = common_mixed_four_zone_plots
            COMMON_ZONE_PLOT_API, COMMON_ZONE_PLOT_FILENAME = COMMON_MIXED_FOUR_ZONE_PLOT_API, COMMON_MIXED_FOUR_ZONE_PLOT_FILENAME
        if mixed and silk:
            common_zone_plots = common_mixed_four_zoned_silk_plots
            COMMON_ZONE_PLOT_API, COMMON_ZONE_PLOT_FILENAME = COMMON_MIXED_FOUR_ZONED_SILK_API, COMMON_MIXED_FOUR_ZONED_SILK_FILENAME
        if parts:
            common_zone_plots = common_mixed_four_zoned_silk_parts_review
            COMMON_ZONE_PLOT_API, COMMON_ZONE_PLOT_FILENAME = COMMON_MIXED_FOUR_ZONED_SILK_PARTS_API, COMMON_MIXED_FOUR_ZONED_SILK_PARTS_FILENAME
        if single:
            from scripts.manufacturing_server import (common_single_four_zone_plots,
                COMMON_SINGLE_FOUR_ZONE_PLOT_API, COMMON_SINGLE_FOUR_ZONE_PLOT_FILENAME)
            common_zone_plots = common_single_four_zone_plots
            COMMON_ZONE_PLOT_API, COMMON_ZONE_PLOT_FILENAME = COMMON_SINGLE_FOUR_ZONE_PLOT_API, COMMON_SINGLE_FOUR_ZONE_PLOT_FILENAME
            if silk:
                from scripts.manufacturing_server import (common_single_four_zoned_silk_plots,
                    COMMON_SINGLE_FOUR_ZONED_SILK_API, COMMON_SINGLE_FOUR_ZONED_SILK_FILENAME)
                common_zone_plots = common_single_four_zoned_silk_plots
                COMMON_ZONE_PLOT_API, COMMON_ZONE_PLOT_FILENAME = COMMON_SINGLE_FOUR_ZONED_SILK_API, COMMON_SINGLE_FOUR_ZONED_SILK_FILENAME
                if parts:
                    from scripts.manufacturing_server import (common_single_four_zoned_silk_parts_review,
                        COMMON_SINGLE_FOUR_ZONED_SILK_PARTS_API, COMMON_SINGLE_FOUR_ZONED_SILK_PARTS_FILENAME)
                    common_zone_plots = common_single_four_zoned_silk_parts_review
                    COMMON_ZONE_PLOT_API, COMMON_ZONE_PLOT_FILENAME = COMMON_SINGLE_FOUR_ZONED_SILK_PARTS_API, COMMON_SINGLE_FOUR_ZONED_SILK_PARTS_FILENAME
        zone = {"id":"Z1","net":"GND","layer":"inner1" if four else "top"}
        doc = {"format":"pcbwb-persistent-mixed-review","version":1,
               "project":{"schemaVersion":4 if four else 3,"zones":[zone]},"evidence":[]}
        if silk:
            doc["project"]["silkscreen"] = [{"layer":"top"}, {"layer":"top"}, {"layer":"bottom"}]
        if parts:
            doc["project"]["components"] = [{"ref":"R1"}]
        digest = lambda value: hashlib.sha256(value).hexdigest()
        payload = {"design.json":json.dumps(doc).encode(), "bare.kicad_pcb":b"bare",
                   "reference.kicad_pcb":b"filled", "reference.kicad_dru":b"rules",
                   "drc.json":b'{"violations":[],"unconnected_items":[]}',
                   "DO_NOT_ORDER.txt":b"REVIEW ONLY"}
        def audit(suffix, **extra):
            name = "reference" + suffix
            data = name.encode()
            payload["plots/"+name] = data
            return dict(file=name,sha256=digest(data),**extra)
        drill = audit(".drl",orderReady=False,platingQualified=False)
        gerber = {"orderReady":False,"outlineGeometryVerified":True,
                  "layers":{"F.Cu":audit("-F_Cu.gbr",regions=0 if four else 1),
                            "B.Cu":audit("-B_Cu.gbr",regions=0)},
                  "maskGeometry":{"F.Mask":audit("-F_Mask.gbr"),"B.Mask":audit("-B_Mask.gbr")},
                  "frontPasteGeometry":audit("-F_Paste.gbr"),"outlineIdentity":audit("-Edge_Cuts.gbr")}
        if four:
            gerber["layers"].update({"In1.Cu":audit("-In1_Cu.gbr",regions=1),
                                      "In2.Cu":audit("-In2_Cu.gbr",regions=0)})
        if mixed or single:
            gerber["frontPasteGeometry"].update(side="Top", stencilQualified=False, orderReady=False)
            gerber["backPasteGeometry"] = audit("-B_Paste.gbr", side="Bot", stencilQualified=False, orderReady=False)
        manifest = {"format":"pcbwb-common-mixed-four-layer-zone-fill-review" if mixed else "pcbwb-common-four-layer-zone-fill-review" if four else "pcbwb-common-zone-fill-review","version":1,
                    "scope":"filled-board-plot-review-only","localEvidence":False,
                    "gerberVerified":True,"sourceModelParityVerified":False,
                    "partIdentityVerified":False,"assemblyVerified":False,"orderReady":False,
                    "drc":{"errors":0,"unconnected":0},
                    "zoneParity":[dict(zone,layer="In1.Cu" if four else "F.Cu",filledPolygons=1)],
                    "files":{n:{"bytes":len(v),"sha256":digest(v)} for n,v in payload.items()},
                    "plotEvidence":{"drill":drill,"gerber":gerber,
                                    "filledBoardSha256":digest(payload["reference.kicad_pcb"])}}
        if single:
            gerber["mountClass"] = "smd-only"
            manifest["format"] = "pcbwb-common-single-mount-four-layer-zone-plot-review"
        if silk:
            records = {}
            for side, count in (("Top", 2), ("Bot", 1)):
                name = "legend/reference-" + side + ".gbr"
                payload[name] = name.encode()
                records[side] = {"side":side, "strokes":count, "file":name,
                                 "sha256":digest(payload[name]), "silkQualified":False, "orderReady":False}
            manifest.update(format="pcbwb-common-single-mount-four-layer-zoned-silk-review" if single else "pcbwb-common-mixed-four-layer-zoned-silk-review" if mixed else "pcbwb-common-zoned-silk-review", scope="filled-board-silk-plot-review-only",
                            copperLayers=4 if four else 2, silkQualified=False)
            manifest["plotEvidence"]["silkscreenParity"] = records
            manifest["files"] = {n:{"bytes":len(v),"sha256":digest(v)} for n,v in payload.items()}
        if parts:
            payload.update({"REVIEW_ONLY-parts.csv":b"parts", "REVIEW_ONLY-placement.csv":b"placement",
                            "REVIEW_ONLY-anchor-audit.json":b"{}"})
            manifest.update(format="pcbwb-common-single-mount-four-layer-zoned-silk-parts-review" if single else "pcbwb-common-mixed-four-layer-zoned-silk-parts-review",
                            scope="filled-board-plot-anchor-review-only" if single else "filled-board-silk-plot-anchor-review-only", assemblyReview={})
            manifest["files"] = {n:{"bytes":len(v),"sha256":digest(v)} for n,v in payload.items()}
            # This fixture checks the HTTP boundary, not actual KiCad geometry.
            # The manufacturing workflow separately exercises real checked_inputs.
            def checked(output, *, verify_origin, mixed_sides):
                self.assertIs(verify_origin,True)
                self.assertIs(mixed_sides,True)
                with zipfile.ZipFile(output) as archive:
                    manifest_hash = digest(archive.read("review-manifest.json"))
                anchor = {"reviewPartsCount":1, "boardSha256":digest(payload["reference.kicad_pcb"]),
                          "revisionSha256":digest(payload["design.json"])}
                return manifest_hash, [anchor], {"posAndGerberOutlineFrameVerified":True,"factoryOriginVerified":False}
            if single:
                def single_template(body, *, zoned, silk):
                    self.assertIs(zoned, True)
                    self.assertIs(silk, True)
                    return {"placements":[{}], "boardSha256":digest(payload["reference.kicad_pcb"]),
                            "revisionSha256":digest(payload["design.json"])}
                self.enterContext(patch("scripts.common_single_four_assembly_candidate._calculate_fresh_parts",side_effect=single_template))
            else:
                self.enterContext(patch("scripts.common_artwork_assembly_candidate.checked_inputs",side_effect=checked))
        def packed(m, files=payload):
            return gerber_zip([*files.items(),("review-manifest.json",json.dumps(m).encode())]).getvalue()
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)/"review.zip"
            output.write_bytes(packed(manifest))
            self.assertEqual(common_zone_plot_delivery(output,doc,False),output.read_bytes())
            for bad in (dict(manifest,orderReady=True),dict(manifest,localEvidence=True),
                        dict(manifest,scope="filled-board-review-only"),dict(manifest,gerberVerified=False),
                        dict(manifest,zoneParity=[]),
                        dict(manifest,plotEvidence=dict(manifest["plotEvidence"],filledBoardSha256="0"*64))):
                output.write_bytes(packed(bad))
                with self.assertRaises(Rejected):
                    common_zone_plot_delivery(output,doc,False)
            output.write_bytes(packed(manifest,dict(payload,**{"plots/reference-F_Cu.gbr":b"tampered"})))
            with self.assertRaises(Rejected):
                common_zone_plot_delivery(output,doc,False)
            output.write_bytes(packed(manifest))
            with self.assertRaises(Rejected):
                common_zone_plot_delivery(output,dict(doc,evidence=[{}]),False)
            if silk:
                for bad in (dict(manifest,silkQualified=True), dict(manifest,copperLayers=2 if four else 4),
                            dict(manifest,plotEvidence=dict(manifest["plotEvidence"],silkscreenParity={})),
                            dict(manifest,plotEvidence=dict(manifest["plotEvidence"],silkscreenParity=dict(records,Top=dict(records["Top"],strokes=3)))),
                            dict(manifest,plotEvidence=dict(manifest["plotEvidence"],silkscreenParity=dict(records,Top=dict(records["Top"],file=records["Bot"]["file"]))))):
                    output.write_bytes(packed(bad))
                    with self.assertRaises(Rejected):
                        common_zone_plot_delivery(output,doc,False)
                output.write_bytes(packed(manifest,dict(payload,**{"legend/reference-Top.gbr":b"tampered"})))
                with self.assertRaises(Rejected):
                    common_zone_plot_delivery(output,doc,False)
                output.write_bytes(packed(manifest))
                from scripts.manufacturing_server import common_zone_plot_delivery as legacy_delivery
                with self.assertRaises(Rejected):
                    legacy_delivery(output,doc,False,four_layer=four)
                if parts:
                    with self.assertRaises(Rejected):
                        legacy_delivery(output,doc,False,four_layer=True,mixed_sides=True,include_silk=True)
                if single:
                    for flags in (dict(single_mount=True),dict(single_mount=True,include_silk=True,include_parts=not parts),dict(mixed_sides=True,include_silk=True)):
                        with self.assertRaises(Rejected):
                            legacy_delivery(output,doc,False,four_layer=True,**flags)
                    with patch("scripts.manufacturing_server.run_stage") as stage:
                        from scripts.manufacturing_server import common_single_four_zone_plots as bare_runner
                        with self.assertRaises(Rejected):
                            bare_runner(json.dumps({"document":doc,"localEvidence":False}).encode())
                        no_art = dict(doc,project={k:v for k,v in doc["project"].items() if k!="silkscreen"})
                        with self.assertRaises(Rejected):
                            common_zone_plots(json.dumps({"document":no_art,"localEvidence":False}).encode())
                        stage.assert_not_called()
                if mixed:
                    with self.assertRaises(Rejected):
                        legacy_delivery(output,doc,False,four_layer=True,mixed_sides=True)
                    with self.assertRaises(Rejected):
                        legacy_delivery(output,doc,False,four_layer=True,include_silk=True)
            if single:
                for bad_class in ("mixed", None):
                    bad = dict(manifest, plotEvidence=dict(manifest["plotEvidence"],
                        gerber=dict(gerber, mountClass=bad_class)))
                    output.write_bytes(packed(bad))
                    with self.assertRaises(Rejected):
                        common_zone_plot_delivery(output,doc,False)
                output.write_bytes(packed(manifest))
                from scripts.manufacturing_server import common_zone_plot_delivery as legacy_delivery
                with self.assertRaises(Rejected):
                    legacy_delivery(output,doc,False,four_layer=True,mixed_sides=True)
            if mixed or single:
                for bad_paste in ({}, dict(gerber["backPasteGeometry"], side="Top"),
                                  dict(gerber["backPasteGeometry"], orderReady=True),
                                  dict(gerber["backPasteGeometry"], sha256="0"*64),
                                  gerber["frontPasteGeometry"]):
                    bad = dict(manifest, plotEvidence=dict(manifest["plotEvidence"],
                        gerber=dict(gerber, backPasteGeometry=bad_paste)))
                    output.write_bytes(packed(bad))
                    with self.assertRaises(Rejected):
                        common_zone_plot_delivery(output,doc,False)
                output.write_bytes(packed(manifest))
                with self.assertRaises(Rejected):
                    common_zone_plot_delivery(output,doc,True)
                with patch("scripts.manufacturing_server.run_stage") as stage:
                    with self.assertRaises(Rejected):
                        common_zone_plots(json.dumps({"document":doc,"localEvidence":True}).encode())
                    stage.assert_not_called()
            for local in ((False,) if mixed or single else (False,True)):
                source = json.dumps({"document":doc,"localEvidence":local}).encode()
                bundle = packed(dict(manifest,localEvidence=local))
                def run(command,cwd,env):
                    self.assertEqual(command[4:],["--gerbers"]+(["--silk"] if silk else [])+(["--parts-review"] if parts else [])+(["--four-layer"] if four else [])+(["--mixed-sides"] if mixed else [])+(["--local-evidence"] if local else [])+(["--single-mount-four-layer"] if single else []))
                    self.assertEqual(json.loads(Path(command[2]).read_bytes()),doc)
                    self.assertNotIn("PCBWB_HOSTED_PASSWORD",env)
                    Path(command[3]).write_bytes(bundle)
                    return 0
                with patch("scripts.manufacturing_server.run_stage",side_effect=run):
                    self.assertEqual(common_zone_plots(source),bundle)
                with patch("scripts.manufacturing_server.run_stage",return_value=1):
                    with self.assertRaises(Rejected):
                        common_zone_plots(source)
            with patch("scripts.manufacturing_server.run_stage") as stage:
                for bad in (b"{}",json.dumps({"document":doc,"localEvidence":1}).encode()):
                    with self.assertRaises(Rejected):
                        common_zone_plots(bad)
                stage.assert_not_called()
            auth = "Basic "+base64.b64encode(("pcbwb:"+"x"*32).encode()).decode()
            with HTTPServer(("127.0.0.1",0),make_handler("http://unused",directory)) as server:
                origin = "http://127.0.0.1:"+str(server.server_port)
                server.RequestHandlerClass = make_handler(origin,directory,password="x"*32,
                    common_zone_plot_runner=lambda _: output.read_bytes(),
                    common_four_zone_plot_runner=lambda _: output.read_bytes(),
                    common_mixed_four_zone_plot_runner=lambda _: output.read_bytes(),
                    common_single_four_zone_plot_runner=lambda _: output.read_bytes(),
                    common_single_four_zoned_silk_runner=lambda _: output.read_bytes(),
                    common_single_four_zoned_silk_parts_runner=lambda _: output.read_bytes(),
                    common_mixed_four_zoned_silk_runner=lambda _: output.read_bytes(),
                    common_mixed_four_zoned_silk_parts_runner=lambda _: output.read_bytes(),
                    common_zoned_silk_runner=lambda _: output.read_bytes())
                thread = threading.Thread(target=server.serve_forever,daemon=True)
                thread.start()
                try:
                    url = origin+COMMON_ZONE_PLOT_API
                    with self.assertRaises(HTTPError) as error:
                        urlopen(url)
                    self.assertEqual(error.exception.code,401)
                    headers = {"Authorization":auth}
                    with urlopen(Request(url,headers=headers)) as response:
                        self.assertEqual(json.load(response)["service"],"pcbwb-common-single-mount-four-layer-zoned-silk-parts-review-v1" if single and silk and parts else "pcbwb-common-single-mount-four-layer-zoned-silk-plots-v1" if single and silk else "pcbwb-common-single-mount-four-layer-zone-plots-v1" if single else "pcbwb-common-mixed-four-layer-zoned-silk-parts-review-v1" if parts else "pcbwb-common-mixed-four-layer-zoned-silk-plots-v1" if mixed and silk else "pcbwb-common-mixed-four-layer-zone-plots-v1" if mixed else "pcbwb-common-zoned-silk-plots-v1" if silk else ("pcbwb-common-four-layer-zone-plots-v1" if four else "pcbwb-common-zone-plots-v1"))
                    with urlopen(Request(url,headers=headers,method="HEAD")) as response:
                        self.assertEqual(response.read(),b"")
                    headers["Content-Type"]="application/json"
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url,b"{}",dict(headers,Origin="https://other.test")))
                    self.assertEqual(error.exception.code,403)
                    with urlopen(Request(url,b"{}",dict(headers,Origin=origin))) as response:
                        data = response.read()
                        self.assertEqual(response.headers.get_content_type(),"application/zip")
                        self.assertIn(COMMON_ZONE_PLOT_FILENAME,response.headers["Content-Disposition"])
                        self.assertEqual(response.headers["X-PCBWB-Source-SHA256"],digest(b"{}"))
                        self.assertEqual(response.headers["X-PCBWB-Bundle-SHA256"],digest(data))
                        self.assertEqual(data,output.read_bytes())
                finally:
                    server.shutdown()
                    thread.join()

    def test_common_four_zone_preview_stages_and_snapshot(self):
        self._common_zone_preview_stages_and_snapshot(True)

    def test_common_zone_preview_stages_and_snapshot(self):
        self._common_zone_preview_stages_and_snapshot(False)

    def test_common_mixed_four_zone_preview_stages_and_snapshot(self):
        self._common_zone_preview_stages_and_snapshot(True, mixed=True)

    def test_common_mixed_four_zoned_silk_preview_stages_and_snapshot(self):
        self._common_zone_preview_stages_and_snapshot(True, mixed=True, silk=True)

    def _common_zone_preview_stages_and_snapshot(self, four, mixed=False, silk=False):
        from unittest.mock import patch
        from scripts.manufacturing_server import common_zone_preview, common_four_zone_preview, common_mixed_four_zone_preview, common_mixed_four_zoned_silk_preview
        if silk:
            common_zone_preview = common_mixed_four_zoned_silk_preview
        elif mixed:
            common_zone_preview = common_mixed_four_zone_preview
        elif four:
            common_zone_preview = common_four_zone_preview
        zone = {"id":"Z1","net":"GND","layer":"inner2" if four else "top"}
        doc = {"format":"pcbwb-persistent-mixed-review","version":1,
               "project":{"schemaVersion":4 if four else 3,"zones":[zone]},"evidence":[]}
        if silk:
            doc["project"]["silkscreen"] = [{"id":"S1"}]
        for local in ((False,) if mixed else (False, True)):
            request = {"document":doc,"localEvidence":local}
            source = json.dumps(request).encode()
            payload = {"design.json":json.dumps(doc).encode(),
                       "reference.kicad_pcb":b"filled",
                       "review-manifest.json":json.dumps({"localEvidence":local, **({"format":"pcbwb-common-mixed-four-layer-zoned-silk-fill-review","scope":"filled-board-silk-preview-only","silkQualified":False,"copperLayers":4} if silk else {"format":"pcbwb-common-mixed-four-layer-zone-fill-review"} if mixed else {})}).encode()}
            preview = {"format":("pcbwb-common-mixed-four-layer-zoned-silk-preview" if silk else "pcbwb-common-mixed-four-layer-zone-preview" if mixed else "pcbwb-common-four-layer-zone-preview" if four else "pcbwb-common-zone-preview"),"version":1,"orderReady":False,
                       "zones":[dict(zone,contours=[[[0,0],[1,0],[1,1]]])],
                       **{k:hashlib.sha256(payload[n]).hexdigest() for k,n in
                          (("designSha256","design.json"),("filledBoardSha256","reference.kicad_pcb"),
                           ("manifestSha256","review-manifest.json"))}}
            state = {"response":preview, "stage1":0,"stage2":0}
            def run(command,cwd,env,stdout=None):
                self.assertNotIn("PCBWB_HOSTED_PASSWORD",env)
                if command[0]=="node":
                    self.assertTrue(command[1].endswith("/scripts/common-zone-review.mjs"))
                    self.assertEqual(json.loads(Path(command[2]).read_bytes()),doc)
                    self.assertEqual(command[4:],(["--four-layer"] if four else [])+(["--mixed-sides"] if mixed else [])+(["--silk-preview"] if silk else [])+(["--local-evidence"] if local else []))
                    if state["stage1"]:
                        return 1
                    with zipfile.ZipFile(command[3],"w") as z:
                        for n,data in payload.items():
                            z.writestr(n,data)
                else:
                    self.assertEqual(command[1:3],["-m","scripts.common_zone_preview"])
                    self.assertEqual(command[4:], (["--four-layer"] if four else [])+(["--mixed-sides"] if mixed else [])+(["--silk-preview"] if silk else []))
                    if state["stage2"]:
                        return 1
                    stdout.write(json.dumps(state["response"]).encode())
                return 0
            with patch("scripts.manufacturing_server.run_stage",side_effect=run) as stage:
                self.assertEqual(json.loads(common_zone_preview(source)),
                    dict(preview,requestSha256=hashlib.sha256(source).hexdigest(),localEvidence=local))
                self.assertEqual(stage.call_count,2)
                if mixed:
                    stage.reset_mock()
                    with self.assertRaises(Rejected):
                        common_zone_preview(json.dumps(dict(request,localEvidence=True)).encode())
                    stage.assert_not_called()
                if silk:
                    stage.reset_mock()
                    with self.assertRaises(Rejected):
                        common_zone_preview(json.dumps(dict(request,document=dict(doc,project=dict(doc["project"],silkscreen=[])))).encode())
                    stage.assert_not_called()
                    with self.assertRaises(Rejected):
                        common_mixed_four_zone_preview(source)
                    stage.assert_not_called()
                for bad in ([],{},dict(request,localEvidence=1),dict(request,extra=True),
                            dict(request,document=dict(doc,project=dict(doc["project"],schemaVersion=3 if four else 4))),
                            dict(request,document=dict(doc,project={"schemaVersion":4 if four else 3,"zones":[]}))):
                    stage.reset_mock()
                    with self.assertRaises(Rejected):
                        common_zone_preview(json.dumps(bad).encode())
                    stage.assert_not_called()
                for bad in (dict(preview,orderReady=True),dict(preview,zones=[]),
                            dict(preview,designSha256="0"*64),dict(preview,manifestSha256="0"*64),
                            dict(preview,zones=[dict(zone,net="OTHER")])):
                    state["response"]=bad
                    with self.assertRaises(Rejected):
                        common_zone_preview(source)
                state["response"]=preview
                for key in ("stage1","stage2"):
                    state[key]=1
                    with self.assertRaises(Rejected):
                        common_zone_preview(source)
                    state[key]=0
                payload["design.json"]=b"{}"
                with self.assertRaises(Rejected):
                    common_zone_preview(source)

    def test_common_four_zone_preview_http_dispatch(self):
        self._common_zone_preview_http_dispatch(True)

    def test_common_zone_preview_http_dispatch(self):
        self._common_zone_preview_http_dispatch(False)

    def test_common_mixed_four_zone_preview_http_dispatch(self):
        self._common_zone_preview_http_dispatch(True, mixed=True)

    def test_common_mixed_four_zoned_silk_preview_http_dispatch(self):
        self._common_zone_preview_http_dispatch(True, mixed=True, silk=True)

    def _common_zone_preview_http_dispatch(self, four, mixed=False, silk=False):
        from scripts.manufacturing_server import COMMON_ZONE_API, COMMON_FOUR_ZONE_API, COMMON_MIXED_FOUR_ZONE_API, COMMON_MIXED_FOUR_ZONED_SILK_PREVIEW_API
        if silk:
            COMMON_ZONE_API = COMMON_MIXED_FOUR_ZONED_SILK_PREVIEW_API
        elif mixed:
            COMMON_ZONE_API = COMMON_MIXED_FOUR_ZONE_API
        elif four:
            COMMON_ZONE_API = COMMON_FOUR_ZONE_API
        calls = []
        password = "x"*32
        auth = "Basic " + base64.b64encode(("pcbwb:"+password).encode()).decode()
        def runner(source):
            calls.append(source)
            if source==b"bad":
                raise Rejected("Invalid zone")
            return b'{"orderReady":false}'
        with tempfile.TemporaryDirectory() as directory:
            with HTTPServer(("127.0.0.1",0),make_handler("http://unused",directory)) as server:
                origin="http://127.0.0.1:"+str(server.server_port)
                server.RequestHandlerClass=make_handler(origin,directory,password=password,common_zone_runner=runner,common_four_zone_runner=runner,common_mixed_four_zone_runner=runner,common_mixed_four_zoned_silk_preview_runner=runner)
                thread=threading.Thread(target=server.serve_forever,daemon=True)
                thread.start()
                try:
                    url=origin+COMMON_ZONE_API
                    with self.assertRaises(HTTPError) as error:
                        urlopen(url)
                    self.assertEqual(error.exception.code,401)
                    headers={"Authorization":auth}
                    with urlopen(Request(url,headers=headers)) as response:
                        info=json.load(response)
                        self.assertEqual(info["service"],"pcbwb-common-mixed-four-layer-zoned-silk-preview-v1" if silk else "pcbwb-common-mixed-four-layer-zone-preview-v1" if mixed else "pcbwb-common-four-layer-zone-preview-v1" if four else "pcbwb-common-zone-preview-v1")
                        if mixed:
                            self.assertFalse(info["localEvidenceOptIn"])
                        self.assertFalse(info["orderReady"])
                        self.assertTrue(info["previewOnly"])
                    with urlopen(Request(url,headers=headers,method="HEAD")) as response:
                        self.assertEqual(response.read(),b"")
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url,b"{}",dict(headers,Origin="https://other.test",**{"Content-Type":"application/json"})))
                    self.assertEqual(error.exception.code,403)
                    self.assertEqual(calls,[])
                    headers.update({"Origin":origin,"Content-Type":"application/json"})
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url,b"bad",headers))
                    self.assertEqual(error.exception.code,422)
                    with urlopen(Request(url,b"{}",headers)) as response:
                        self.assertEqual(response.headers.get_content_type(),"application/json")
                        self.assertFalse(json.load(response)["orderReady"])
                        self.assertIsNone(response.headers.get("Content-Disposition"))
                    self.assertEqual(calls,[b"bad",b"{}"])
                finally:
                    server.shutdown()
                    thread.join()

    def test_accepts_protel_and_standard(self):
        for top, edge in [('board.gtl','board.gko'), ('board-F_Cu.gbr','board-Edge_Cuts.gbr')]:
            with self.subTest(top=top):
                audit_gerber_archive(gerber_zip([(top,b'%TF.FileFunction,Copper,L1,Top*%'),(edge,b'outline')]))

    def test_rejects_missing_wrong_or_unsafe(self):
        top = ('board.gtl',b'%TF.FileFunction,Copper,L1,Top*%')
        edge = ('board.gko',b'outline')
        for entries in [[top], [edge], [('board.gtl',b'not copper'),edge], [top,edge,('../other',b'x')], [top,edge,('empty',b'')]]:
            with self.subTest(entries=entries), self.assertRaises(Rejected):
                audit_gerber_archive(gerber_zip(entries))
        with self.assertRaises(Rejected):
            audit_gerber_archive(io.BytesIO(b'not zip'))

    def test_bundle_exact_source_and_allowlist(self):
        source = b'{"schemaVersion":1,"components":[{"ref":"R1"},{"ref":"R2"}]}'
        with tempfile.TemporaryDirectory() as directory:
            board = Path(directory)
            draft = board / "draft"
            draft.mkdir()
            (board / "project.json").write_text('{"status":"draft","orderReady":false}')
            (board / "validation.json").write_text('{"orderReady":false}')
            for name in FILES:
                (draft / name).write_text(name)
            (draft / "Gerber.zip").write_bytes(gerber_zip([("board.gtl",b"%TF.FileFunction,Copper,L1,Top*%"),("board.gko",b"outline")]).getvalue())
            for name in ("BOM.csv", "CPL.csv"):
                (draft / name).write_text("Designator\nR2\nR1\n")
            (draft / "unexpected").write_text("not exported")
            with zipfile.ZipFile(io.BytesIO(bundle(board, source))) as archive:
                self.assertEqual(set(archive.namelist()), set(FILES) | {"source-project.json","source-sha256.txt"})
                self.assertEqual(archive.read("source-project.json"), source)
                self.assertEqual(archive.read("source-sha256.txt").decode().strip(), hashlib.sha256(source).hexdigest())
            valid = (draft / "Gerber.zip").read_bytes()
            (draft / "Gerber.zip").write_bytes(b"invalid archive")
            with self.assertRaises(Rejected):
                bundle(board, source)
            (draft / "Gerber.zip").write_bytes(valid)
            (draft / "CPL.csv").unlink()
            with self.assertRaises(Rejected):
                bundle(board, source)
            (board / "project.json").write_text('{"status":"blocked","orderReady":false}')
            with self.assertRaises(Rejected):
                bundle(board, source)

    def test_workspace_snapshot_and_fixed_cli_mode(self):
        project = {"schemaVersion":1,"components":[{"ref":"R1"}]}
        workspace = {"format":"pcbwb-draft-workspace","version":1,"project":project,"evidence":[{}]}
        source = json.dumps(workspace, indent=2).encode()
        self.assertEqual(manufacturing_input(source), ("--qualified-workspace-json",project))
        self.assertEqual(manufacturing_input(json.dumps(project)), ("--qualified-project-json",project))
        for bad in ([], dict(workspace, version=True), dict(workspace, evidence=[]),
                    dict(workspace, project=[]), dict(workspace, orderReady=True),
                    dict(project, evidence=[{}]), dict(project, schemaVersion=True)):
            with self.subTest(bad=bad), self.assertRaises(Rejected):
                manufacturing_input(json.dumps(bad))
        from unittest.mock import patch
        with patch("scripts.manufacturing_server.run_stage", return_value=1) as stage:
            with self.assertRaisesRegex(Rejected, "Design conversion failed"):
                manufacture(source)
            self.assertEqual(stage.call_args.args[0][-2], "--qualified-workspace-json")
            stage.reset_mock()
            with self.assertRaises(Rejected):
                manufacture(b'{}')
            stage.assert_not_called()
        with tempfile.TemporaryDirectory() as directory:
            board = Path(directory)
            draft = board / "draft"
            draft.mkdir()
            (board / "project.json").write_text('{"status":"draft","orderReady":false}')
            (board / "validation.json").write_text('{"orderReady":false}')
            (board / "imported-project.json").write_text(json.dumps(project))
            for name in FILES:
                (draft / name).write_text(name)
            (draft / "Gerber.zip").write_bytes(gerber_zip([
                ("board.gtl",b"%TF.FileFunction,Copper,L1,Top*%"),("board.gko",b"outline")]).getvalue())
            for name in ("BOM.csv","CPL.csv"):
                (draft / name).write_text("Designator\nR1\n")
            with zipfile.ZipFile(io.BytesIO(bundle(board, source))) as archive:
                self.assertEqual(set(archive.namelist()), set(FILES) | {
                    "source-workspace.json","source-project.json","source-sha256.txt"})
                self.assertEqual(archive.read("source-workspace.json"),source)
                self.assertEqual(json.loads(archive.read("source-project.json")),project)
                self.assertEqual(archive.read("source-sha256.txt").decode().strip(),hashlib.sha256(source).hexdigest())
            (board / "imported-project.json").write_text(json.dumps(dict(project, name="changed")))
            with self.assertRaisesRegex(Rejected, "differs"):
                bundle(board, source)
            (board / "imported-project.json").write_text(json.dumps(project))
            (draft / "CPL.csv").write_text("Designator\nR2\n")
            with self.assertRaisesRegex(Rejected, "reference mismatch"):
                bundle(board, source)

    def test_assembly_delivery_rejects_missing_extra_duplicate_refs(self):
        source = b'{"schemaVersion":1,"components":[{"ref":"R1"},{"ref":"R2"}]}'
        with tempfile.TemporaryDirectory() as directory:
            draft = Path(directory)
            for name in ("BOM.csv", "CPL.csv"):
                (draft / name).write_text("Designator,Other\nR2,x\nR1,y\n")
            audit_assembly_delivery(draft, source)
            for name in ("BOM.csv", "CPL.csv"):
                for invalid in ("Designator\nR1\n", "Designator\nR1\nR1\n",
                                "Designator\nR1\nR3\n", "Wrong\nR1\nR2\n",
                                "Designator,Designator\nR1,R1\nR2,R2\n"):
                    with self.subTest(name=name, invalid=invalid), self.assertRaises(Rejected):
                        (draft / name).write_text(invalid)
                        audit_assembly_delivery(draft, source)
                (draft / name).write_text("Designator\nR2\nR1\n")

    def test_detached_assembly_delivery_binding(self):
        from scripts.manufacturing_server import detached_assembly_files
        with tempfile.TemporaryDirectory() as directory:
            review, assembly = Path(directory, "review"), Path(directory, "assembly")
            review.mkdir()
            assembly.mkdir()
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
            report = {"format": "pcbwb-detached-review-anchor-audit", "version": 1}
            for k in ("anchorParity", "modelAngleParity", "reviewPartsPlacementParity"):
                report[k] = True
            for k in ("orderReady", "assemblyVerified", "centroidVerified",
                      "rotationVerified", "sourceModelParityVerified"):
                report[k] = False
            for key, path in bindings.items():
                path.write_text(key)
                report[key] = hashlib.sha256(path.read_bytes()).hexdigest()
            report_path = assembly / "anchor-audit.json"
            def save(data):
                report_path.write_text(json.dumps(data))
            save(report)
            self.assertEqual({p.name for p in detached_assembly_files(review, assembly)},
                             {"anchor-audit.json", "review-parts.csv", "review-placement.csv"})
            for key, path in bindings.items():
                raw = path.read_bytes()
                path.write_bytes(raw + b"x")
                with self.subTest(key=key), self.assertRaises(Rejected):
                    detached_assembly_files(review, assembly)
                path.write_bytes(raw)
            for key in ("anchorParity", "modelAngleParity", "reviewPartsPlacementParity",
                        "orderReady", "assemblyVerified", "centroidVerified",
                        "rotationVerified", "sourceModelParityVerified", "version"):
                save(dict(report, **{key: None}))
                with self.subTest(key=key), self.assertRaises(Rejected):
                    detached_assembly_files(review, assembly)
            save(report)
            extra = assembly / "BOM.csv"
            extra.write_text("not approved")
            with self.assertRaises(Rejected):
                detached_assembly_files(review, assembly)
            extra.unlink()
            target = assembly / "review-parts.csv"
            target.unlink()
            with self.assertRaises(Rejected):
                detached_assembly_files(review, assembly)
            target.symlink_to(review / "model.json")
            with self.assertRaises(Rejected):
                detached_assembly_files(review, assembly)

    def test_stage_diagnostic_is_bounded_and_redacts_job_path(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            report = work / "project.json"
            report.write_text(json.dumps({"errors":[str(work) + "/input.json", "x"*2000]}))
            detail = stage_diagnostic(report, "errors", work)
            self.assertTrue(detail.startswith("[job]/input.json"))
            self.assertNotIn(str(work), detail)
            self.assertEqual(len(detail), 1500)
            report.write_text("not json")
            self.assertEqual(stage_diagnostic(report, "errors", work), "")

    def test_http_gate_and_exact_snapshot(self):
        calls = []
        def runner(source):
            calls.append(source)
            if source == b"bad":
                raise Rejected("DRC failed")
            return b"zip"
        with tempfile.TemporaryDirectory() as directory:
            with HTTPServer(("127.0.0.1", 0), make_handler("http://unused", directory, runner)) as server:
                origin = "http://127.0.0.1:" + str(server.server_port)
                server.RequestHandlerClass = make_handler(origin, directory, runner)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    with urlopen(origin + API) as response:
                        self.assertFalse(json.load(response)["orderReady"])
                    def post(body, sender=origin, kind="application/json", host=None):
                        headers = {"Content-Type":kind}
                        if sender is not None:
                            headers["Origin"] = sender
                        if host is not None:
                            headers["Host"] = host
                        return urlopen(Request(origin+API, body, headers))
                    for sender, kind, host, status in [
                        ("https://other.test","application/json",None,403),
                        (None,"application/json",None,403),
                        (origin,"text/plain",None,415),
                        (origin,"application/json","other.test",403),
                    ]:
                        with self.assertRaises(HTTPError) as error:
                            post(b"{}",sender,kind,host)
                        self.assertEqual(error.exception.code,status)
                    self.assertEqual(calls,[])
                    with post(b'{"name":"snapshot"}') as response:
                        self.assertEqual(response.read(),b"zip")
                        self.assertEqual(response.headers["Content-Type"],"application/zip")
                        self.assertEqual(response.headers["X-PCBWB-Source-SHA256"], hashlib.sha256(b'{"name":"snapshot"}').hexdigest())
                        self.assertEqual(response.headers["X-PCBWB-Bundle-SHA256"], hashlib.sha256(b"zip").hexdigest())
                    self.assertEqual(calls,[b'{"name":"snapshot"}'])
                    with self.assertRaises(HTTPError) as error:
                        post(b"bad")
                    self.assertEqual(error.exception.code,422)
                    self.assertFalse(json.load(error.exception)["orderReady"])
                finally:
                    server.shutdown()
                    thread.join()

    def test_independent_project_http_dispatch(self):
        from scripts.manufacturing_server import INDEPENDENT_PROJECT_API, INDEPENDENT_PROJECT_FILENAME
        calls = []
        def runner(source):
            calls.append(source)
            return b"review zip"
        with tempfile.TemporaryDirectory() as directory:
            with HTTPServer(("127.0.0.1", 0), make_handler("http://unused", directory)) as server:
                origin = "http://127.0.0.1:" + str(server.server_port)
                server.RequestHandlerClass = make_handler(origin, directory, independent_project_runner=runner)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    url = origin + INDEPENDENT_PROJECT_API
                    with urlopen(url) as response:
                        self.assertFalse(json.load(response)["orderReady"])
                    with urlopen(Request(url, method="HEAD")) as response:
                        self.assertEqual(response.status, 200)
                        self.assertEqual(response.read(), b"")
                    body = b'{"workspace":{}}'
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, body, {"Content-Type":"application/json","Origin":"https://other.test"}))
                    self.assertEqual(error.exception.code, 403)
                    self.assertEqual(calls, [])
                    with urlopen(Request(url, body, {"Content-Type":"application/json","Origin":origin})) as response:
                        self.assertEqual(response.read(), b"review zip")
                        self.assertIn(INDEPENDENT_PROJECT_FILENAME, response.headers["Content-Disposition"])
                        self.assertEqual(response.headers["X-PCBWB-Source-SHA256"], hashlib.sha256(body).hexdigest())
                        self.assertEqual(response.headers["X-PCBWB-Bundle-SHA256"], hashlib.sha256(b"review zip").hexdigest())
                    self.assertEqual(calls, [body])
                finally:
                    server.shutdown()
                    thread.join()

    def test_independent_aperture_http_dispatch(self):
        from scripts.manufacturing_server import INDEPENDENT_APERTURE_API, INDEPENDENT_APERTURE_FILENAME
        calls = []
        password = "x" * 32
        auth = "Basic " + base64.b64encode(("pcbwb:" + password).encode()).decode()
        def runner(source):
            calls.append(source)
            if source == b"bad":
                raise Rejected("Independent aperture parity failed")
            return b"aperture zip"
        with tempfile.TemporaryDirectory() as directory:
            with HTTPServer(("127.0.0.1", 0), make_handler("http://unused", directory)) as server:
                origin = "http://127.0.0.1:" + str(server.server_port)
                server.RequestHandlerClass = make_handler(origin, directory, password=password, independent_aperture_runner=runner)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    url = origin + INDEPENDENT_APERTURE_API
                    with self.assertRaises(HTTPError) as error:
                        urlopen(url)
                    self.assertEqual(error.exception.code, 401)
                    headers = {"Authorization":auth}
                    with urlopen(Request(url, headers=headers)) as response:
                        info = json.load(response)
                        self.assertTrue(info["apertureParity"])
                        self.assertFalse(info["orderReady"])
                    with urlopen(Request(url, headers=headers, method="HEAD")) as response:
                        self.assertEqual(response.read(), b"")
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"{}", dict(headers, Origin="https://other.test", **{"Content-Type":"application/json"})))
                    self.assertEqual(error.exception.code, 403)
                    self.assertEqual(calls, [])
                    headers.update({"Origin":origin,"Content-Type":"application/json"})
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"bad", headers))
                    self.assertEqual(error.exception.code, 422)
                    self.assertFalse(json.load(error.exception)["orderReady"])
                    with urlopen(Request(url, b"{}", headers)) as response:
                        self.assertEqual(response.read(), b"aperture zip")
                        self.assertIn(INDEPENDENT_APERTURE_FILENAME, response.headers["Content-Disposition"])
                        self.assertEqual(response.headers["X-PCBWB-Source-SHA256"], hashlib.sha256(b"{}").hexdigest())
                        self.assertEqual(response.headers["X-PCBWB-Bundle-SHA256"], hashlib.sha256(b"aperture zip").hexdigest())
                    self.assertEqual(calls, [b"bad",b"{}"])
                finally:
                    server.shutdown()
                    thread.join()

    def test_independent_via_http_dispatch(self):
        from scripts.manufacturing_server import INDEPENDENT_VIA_API, INDEPENDENT_VIA_FILENAME
        calls = []
        password = "x" * 32
        auth = "Basic " + base64.b64encode(("pcbwb:" + password).encode()).decode()
        def runner(source):
            calls.append(source)
            if source == b"bad":
                raise Rejected("Independent aperture parity failed")
            return b"aperture zip"
        with tempfile.TemporaryDirectory() as directory:
            with HTTPServer(("127.0.0.1", 0), make_handler("http://unused", directory)) as server:
                origin = "http://127.0.0.1:" + str(server.server_port)
                server.RequestHandlerClass = make_handler(origin, directory, password=password, independent_via_runner=runner)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    url = origin + INDEPENDENT_VIA_API
                    with self.assertRaises(HTTPError) as error:
                        urlopen(url)
                    self.assertEqual(error.exception.code, 401)
                    headers = {"Authorization":auth}
                    with urlopen(Request(url, headers=headers)) as response:
                        info = json.load(response)
                        self.assertTrue(info["apertureParity"])
                        self.assertTrue(info["viaDrillParity"])
                        self.assertEqual(info["service"], "pcbwb-independent-review-via-drills-v1")
                        self.assertFalse(info["orderReady"])
                    with urlopen(Request(url, headers=headers, method="HEAD")) as response:
                        self.assertEqual(response.read(), b"")
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"{}", dict(headers, Origin="https://other.test", **{"Content-Type":"application/json"})))
                    self.assertEqual(error.exception.code, 403)
                    self.assertEqual(calls, [])
                    headers.update({"Origin":origin,"Content-Type":"application/json"})
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"bad", headers))
                    self.assertEqual(error.exception.code, 422)
                    self.assertFalse(json.load(error.exception)["orderReady"])
                    with urlopen(Request(url, b"{}", headers)) as response:
                        self.assertEqual(response.read(), b"aperture zip")
                        self.assertIn(INDEPENDENT_VIA_FILENAME, response.headers["Content-Disposition"])
                        self.assertEqual(response.headers["X-PCBWB-Source-SHA256"], hashlib.sha256(b"{}").hexdigest())
                        self.assertEqual(response.headers["X-PCBWB-Bundle-SHA256"], hashlib.sha256(b"aperture zip").hexdigest())
                    self.assertEqual(calls, [b"bad",b"{}"])
                finally:
                    server.shutdown()
                    thread.join()

    def test_independent_anchor_http_dispatch(self):
        from scripts.manufacturing_server import INDEPENDENT_ANCHOR_API, INDEPENDENT_ANCHOR_FILENAME
        calls = []
        password = "x" * 32
        auth = "Basic " + base64.b64encode(("pcbwb:" + password).encode()).decode()
        def runner(source):
            calls.append(source)
            if source == b"bad":
                raise Rejected("Independent anchor parity failed")
            return b"anchor zip"
        with tempfile.TemporaryDirectory() as directory:
            with HTTPServer(("127.0.0.1", 0), make_handler("http://unused", directory)) as server:
                origin = "http://127.0.0.1:" + str(server.server_port)
                server.RequestHandlerClass = make_handler(origin, directory, password=password, independent_anchor_runner=runner)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    url = origin + INDEPENDENT_ANCHOR_API
                    with self.assertRaises(HTTPError) as error:
                        urlopen(url)
                    self.assertEqual(error.exception.code, 401)
                    headers = {"Authorization":auth}
                    with urlopen(Request(url, headers=headers)) as response:
                        info = json.load(response)
                        self.assertTrue(info["assemblyAnchorAudit"])
                        self.assertFalse(info["assemblyVerified"])
                        self.assertEqual(info["service"], "pcbwb-independent-review-anchors-v1")
                        self.assertFalse(info["orderReady"])
                    with urlopen(Request(url, headers=headers, method="HEAD")) as response:
                        self.assertEqual(response.read(), b"")
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"{}", dict(headers, Origin="https://other.test", **{"Content-Type":"application/json"})))
                    self.assertEqual(error.exception.code, 403)
                    self.assertEqual(calls, [])
                    headers.update({"Origin":origin,"Content-Type":"application/json"})
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"bad", headers))
                    self.assertEqual(error.exception.code, 422)
                    self.assertFalse(json.load(error.exception)["orderReady"])
                    with urlopen(Request(url, b"{}", headers)) as response:
                        self.assertEqual(response.read(), b"anchor zip")
                        self.assertIn(INDEPENDENT_ANCHOR_FILENAME, response.headers["Content-Disposition"])
                        self.assertEqual(response.headers["X-PCBWB-Source-SHA256"], hashlib.sha256(b"{}").hexdigest())
                        self.assertEqual(response.headers["X-PCBWB-Bundle-SHA256"], hashlib.sha256(b"anchor zip").hexdigest())
                    self.assertEqual(calls, [b"bad",b"{}"])
                finally:
                    server.shutdown()
                    thread.join()

    def test_independent_combined_http_dispatch(self):
        from scripts.manufacturing_server import INDEPENDENT_COMBINED_API, INDEPENDENT_COMBINED_FILENAME
        calls = []
        password = "x" * 32
        auth = "Basic " + base64.b64encode(("pcbwb:" + password).encode()).decode()
        def runner(source):
            calls.append(source)
            if source == b"bad":
                raise Rejected("Independent combined parity failed")
            return b"combined zip"
        with tempfile.TemporaryDirectory() as directory:
            with HTTPServer(("127.0.0.1", 0), make_handler("http://unused", directory)) as server:
                origin = "http://127.0.0.1:" + str(server.server_port)
                server.RequestHandlerClass = make_handler(origin, directory, password=password, independent_combined_runner=runner)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    url = origin + INDEPENDENT_COMBINED_API
                    with self.assertRaises(HTTPError) as error:
                        urlopen(url)
                    self.assertEqual(error.exception.code, 401)
                    headers = {"Authorization":auth}
                    with urlopen(Request(url, headers=headers)) as response:
                        info = json.load(response)
                        self.assertTrue(info["assemblyAnchorAudit"])
                        self.assertTrue(info["apertureParity"])
                        self.assertTrue(info["conditionalViaDrillParity"])
                        self.assertFalse(info["assemblyVerified"])
                        self.assertEqual(info["service"], "pcbwb-independent-review-combined-v1")
                        self.assertFalse(info["orderReady"])
                    with urlopen(Request(url, headers=headers, method="HEAD")) as response:
                        self.assertEqual(response.read(), b"")
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"{}", dict(headers, Origin="https://other.test", **{"Content-Type":"application/json"})))
                    self.assertEqual(error.exception.code, 403)
                    self.assertEqual(calls, [])
                    headers.update({"Origin":origin,"Content-Type":"application/json"})
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"bad", headers))
                    self.assertEqual(error.exception.code, 422)
                    self.assertFalse(json.load(error.exception)["orderReady"])
                    with urlopen(Request(url, b"{}", headers)) as response:
                        self.assertEqual(response.read(), b"combined zip")
                        self.assertIn(INDEPENDENT_COMBINED_FILENAME, response.headers["Content-Disposition"])
                        self.assertEqual(response.headers["X-PCBWB-Source-SHA256"], hashlib.sha256(b"{}").hexdigest())
                        self.assertEqual(response.headers["X-PCBWB-Bundle-SHA256"], hashlib.sha256(b"combined zip").hexdigest())
                    self.assertEqual(calls, [b"bad",b"{}"])
                finally:
                    server.shutdown()
                    thread.join()

    def test_independent_copper_http_dispatch(self):
        from scripts.manufacturing_server import INDEPENDENT_COPPER_API, INDEPENDENT_COPPER_FILENAME
        calls = []
        password = "x" * 32
        auth = "Basic " + base64.b64encode(("pcbwb:" + password).encode()).decode()
        def runner(source):
            calls.append(source)
            if source == b"bad":
                raise Rejected("Independent combined parity failed")
            return b"combined zip"
        with tempfile.TemporaryDirectory() as directory:
            with HTTPServer(("127.0.0.1", 0), make_handler("http://unused", directory)) as server:
                origin = "http://127.0.0.1:" + str(server.server_port)
                server.RequestHandlerClass = make_handler(origin, directory, password=password, independent_copper_runner=runner)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    url = origin + INDEPENDENT_COPPER_API
                    with self.assertRaises(HTTPError) as error:
                        urlopen(url)
                    self.assertEqual(error.exception.code, 401)
                    headers = {"Authorization":auth}
                    with urlopen(Request(url, headers=headers)) as response:
                        info = json.load(response)
                        self.assertTrue(info["assemblyAnchorAudit"])
                        self.assertTrue(info["apertureParity"])
                        self.assertTrue(info["copperOutlineParity"])
                        self.assertTrue(info["conditionalViaDrillParity"])
                        self.assertFalse(info["assemblyVerified"])
                        self.assertEqual(info["service"], "pcbwb-independent-review-copper-outline-v1")
                        self.assertFalse(info["orderReady"])
                    with urlopen(Request(url, headers=headers, method="HEAD")) as response:
                        self.assertEqual(response.read(), b"")
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"{}", dict(headers, Origin="https://other.test", **{"Content-Type":"application/json"})))
                    self.assertEqual(error.exception.code, 403)
                    self.assertEqual(calls, [])
                    headers.update({"Origin":origin,"Content-Type":"application/json"})
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"bad", headers))
                    self.assertEqual(error.exception.code, 422)
                    self.assertFalse(json.load(error.exception)["orderReady"])
                    with urlopen(Request(url, b"{}", headers)) as response:
                        self.assertEqual(response.read(), b"combined zip")
                        self.assertIn(INDEPENDENT_COPPER_FILENAME, response.headers["Content-Disposition"])
                        self.assertEqual(response.headers["X-PCBWB-Source-SHA256"], hashlib.sha256(b"{}").hexdigest())
                        self.assertEqual(response.headers["X-PCBWB-Bundle-SHA256"], hashlib.sha256(b"combined zip").hexdigest())
                    self.assertEqual(calls, [b"bad",b"{}"])
                finally:
                    server.shutdown()
                    thread.join()

    def test_independent_silk_http_dispatch(self):
        from scripts.manufacturing_server import INDEPENDENT_SILK_API, INDEPENDENT_SILK_FILENAME
        calls = []
        password = "x" * 32
        auth = "Basic " + base64.b64encode(("pcbwb:" + password).encode()).decode()
        def runner(source):
            calls.append(source)
            if source == b"bad":
                raise Rejected("Independent combined parity failed")
            return b"combined zip"
        with tempfile.TemporaryDirectory() as directory:
            with HTTPServer(("127.0.0.1", 0), make_handler("http://unused", directory)) as server:
                origin = "http://127.0.0.1:" + str(server.server_port)
                server.RequestHandlerClass = make_handler(origin, directory, password=password, independent_silk_runner=runner)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    url = origin + INDEPENDENT_SILK_API
                    with self.assertRaises(HTTPError) as error:
                        urlopen(url)
                    self.assertEqual(error.exception.code, 401)
                    headers = {"Authorization":auth}
                    with urlopen(Request(url, headers=headers)) as response:
                        info = json.load(response)
                        self.assertTrue(info["assemblyAnchorAudit"])
                        self.assertTrue(info["apertureParity"])
                        self.assertTrue(info["copperOutlineParity"])
                        self.assertTrue(info["silkscreenParity"])
                        self.assertFalse(info["silkQualified"])
                        self.assertTrue(info["conditionalViaDrillParity"])
                        self.assertFalse(info["assemblyVerified"])
                        self.assertEqual(info["service"], "pcbwb-independent-review-silkscreen-v1")
                        self.assertFalse(info["orderReady"])
                    with urlopen(Request(url, headers=headers, method="HEAD")) as response:
                        self.assertEqual(response.read(), b"")
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"{}", dict(headers, Origin="https://other.test", **{"Content-Type":"application/json"})))
                    self.assertEqual(error.exception.code, 403)
                    self.assertEqual(calls, [])
                    headers.update({"Origin":origin,"Content-Type":"application/json"})
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"bad", headers))
                    self.assertEqual(error.exception.code, 422)
                    self.assertFalse(json.load(error.exception)["orderReady"])
                    with urlopen(Request(url, b"{}", headers)) as response:
                        self.assertEqual(response.read(), b"combined zip")
                        self.assertIn(INDEPENDENT_SILK_FILENAME, response.headers["Content-Disposition"])
                        self.assertEqual(response.headers["X-PCBWB-Source-SHA256"], hashlib.sha256(b"{}").hexdigest())
                        self.assertEqual(response.headers["X-PCBWB-Bundle-SHA256"], hashlib.sha256(b"combined zip").hexdigest())
                    self.assertEqual(calls, [b"bad",b"{}"])
                finally:
                    server.shutdown()
                    thread.join()

    def test_independent_correction_http_dispatch(self):
        from scripts.manufacturing_server import INDEPENDENT_CORRECTION_API
        calls = []
        password = "x" * 32
        auth = "Basic " + base64.b64encode(("pcbwb:" + password).encode()).decode()
        def runner(source):
            calls.append(source)
            if source == b"bad":
                raise Rejected("Correction mismatch")
            return b'{"orderReady":false}'
        with tempfile.TemporaryDirectory() as directory:
            with HTTPServer(("127.0.0.1", 0), make_handler("http://unused", directory)) as server:
                origin = "http://127.0.0.1:" + str(server.server_port)
                server.RequestHandlerClass = make_handler(origin, directory, password=password, independent_correction_runner=runner)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    url = origin + INDEPENDENT_CORRECTION_API
                    with self.assertRaises(HTTPError) as error:
                        urlopen(url)
                    self.assertEqual(error.exception.code, 401)
                    headers = {"Authorization":auth}
                    with urlopen(Request(url, headers=headers)) as response:
                        info = json.load(response)
                        self.assertTrue(info["independentDrc"])
                        self.assertFalse(info["assemblyVerified"])
                        self.assertFalse(info["orderReady"])
                    with urlopen(Request(url, headers=headers, method="HEAD")) as response:
                        self.assertEqual(response.read(), b"")
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"{}", dict(headers, Origin="https://other.test", **{"Content-Type":"application/json"})))
                    self.assertEqual(error.exception.code, 403)
                    self.assertEqual(calls, [])
                    headers.update({"Origin":origin,"Content-Type":"application/json"})
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(url, b"bad", headers))
                    self.assertEqual(error.exception.code, 422)
                    with urlopen(Request(url, b"{}", headers)) as response:
                        self.assertEqual(response.headers.get_content_type(), "application/json")
                        self.assertFalse(json.load(response)["orderReady"])
                    self.assertEqual(calls, [b"bad",b"{}"])
                finally:
                    server.shutdown()
                    thread.join()

    def test_independent_anchor_delivery(self):
        from scripts.manufacturing_server import validate_independent_anchor_delivery
        from scripts.manufacturing_server import independent_evidence_template
        from scripts.workspace_assembly_position import HEADER, BOM_HEADER
        sha = lambda data: hashlib.sha256(data).hexdigest()
        revision = "a" * 64
        def table(header, row):
            out = io.StringIO(newline="")
            import csv
            writer = csv.writer(out)
            writer.writerow(header)
            writer.writerow(row)
            return out.getvalue().encode()
        parts = table(BOM_HEADER, ["REVIEW_ONLY_DO_NOT_ORDER", revision, "R1", "C17414", "0805W8F1002T5E", "10k", "0805", "1"])
        placement = table(HEADER, ["REVIEW_ONLY_DO_NOT_ORDER", revision, "R1", "C17414", "2", "-3", "180", "Top"])
        board = b"test board"
        manifest = dict(findings=0, uncovered=[], covered=[dict(ref="R1", lcsc="C17414")],
                        processDeclarations=dict(allComponentsCovered=True),
                        workspaceSha256="b"*64, catalogSha256="c"*64, footprintsSha256="d"*64)
        raw = json.dumps(manifest).encode()
        report = dict(format="pcbwb-independent-review-anchor-audit", version=1,
                      scope="model-anchor-and-angle-only-not-jlcpcb-cpl",
                      anchorParity=True, modelAngleParity=True, reviewPartsPlacementParity=True,
                      sourceAuthenticated=False, drcRerun=False, centroidVerified=False, rotationVerified=False,
                      assemblyVerified=False, orderReady=False, reviewManifestSha256=sha(raw),
                      boardSha256=sha(board), workspaceSha256=manifest["workspaceSha256"],
                      catalogSha256=manifest["catalogSha256"], footprintsSha256=manifest["footprintsSha256"],
                      reviewPartsSha256=sha(parts), placementSha256=sha(placement), revisionSha256=revision,
                      reviewPartsCount=1, placements=[dict(ref="R1", side="Top", modelXmm=2, modelYmm=-3,
                      modelRotationDeg=180, kiCadXmm=102, kiCadYmm=-103, kiCadRotationDeg=-180)])
        def check(candidate=report, m=manifest, p=parts, pos=placement):
            return validate_independent_anchor_delivery(candidate, m, raw, board, p, pos)
        check()
        def template(candidate=report, p=parts, pos=placement):
            return json.loads(independent_evidence_template(candidate, manifest, raw, board, p, pos))
        self.assertEqual(template(), dict(
            format="pcbwb-independent-assembly-correction-input", version=1,
            revisionSha256=revision, boardSha256=sha(board), reviewManifestSha256=sha(raw),
            placements=[dict(ref="R1", lcsc="C17414", manufacturerPart="0805W8F1002T5E",
                             package="0805", side="Top", offsetXmm=None, offsetYmm=None,
                             angleOffsetDeg=None, datumSource=None, orientationSource=None)]))
        with self.assertRaises(Rejected):
            template(dict(report, orderReady=True))
        with self.assertRaises(Rejected):
            template(dict(report, revisionSha256="e"*64))
        with self.assertRaises(Rejected):
            template(p=parts+b"changed")
        for patch in (dict(orderReady=True), dict(centroidVerified=True), dict(drcRerun=True),
                      dict(boardSha256="wrong"), dict(workspaceSha256="wrong"), dict(reviewPartsCount=2),
                      dict(modelAngleParity=False), dict(placementSha256="wrong")):
            with self.subTest(patch=patch), self.assertRaises(Rejected):
                check(dict(report, **patch))
        for patch in (dict(kiCadXmm=101), dict(kiCadRotationDeg=90), dict(side="Bottom"),
                      dict(modelXmm=True), dict(ref="R2"), dict(modelYmm=float("nan"))):
            with self.subTest(patch=patch), self.assertRaises(Rejected):
                check(dict(report, placements=[dict(report["placements"][0], **patch)]))
        with self.assertRaises(Rejected):
            check(m=dict(manifest, covered=[dict(ref="R1", lcsc="C999")]))
        with self.assertRaises(Rejected):
            check(p=parts+b"changed")
        altered = placement.replace(b",2,-3,", b",3,-3,")
        self.assertNotEqual(altered, placement)
        with self.assertRaises(Rejected):
            check(dict(report, placementSha256=sha(altered)), pos=altered)

    def test_independent_project_bundle_rejects_changed_files(self):
        from scripts.manufacturing_server import independent_project_bundle, independent_review_project
        flags = dict(sourceAuthenticated=False, geometryReviewed=False, maskPasteReviewed=False, orderReady=False)
        sha = lambda data: hashlib.sha256(data).hexdigest()
        files = {name:b"fixture" for name in ("reference.kicad_pcb","reference.kicad_dru","reference.kicad_pro",
                 "fp-lib-table","references.json","DO_NOT_ORDER.txt")}
        files["drc.json"] = b'{"violations":[{}],"unconnected_items":[]}'
        module = "PCBWB_REVIEW_C5423.kicad_mod"
        with tempfile.TemporaryDirectory() as directory:
            review = Path(directory)
            pretty = review / "library/PCBWB_Review.pretty"
            pretty.mkdir(parents=True)
            (pretty / module).write_bytes(b"module")
            (review / "library/manifest.json").write_bytes(b"library manifest")
            for name, data in files.items():
                (review / name).write_bytes(data)
            audit = dict(flags, format="pcbwb-independent-review-library-audit",version=1,
                         manifestSha256=sha(b"library manifest"),parts=[dict(lcsc="C5423",file=module,upgradedSha256=sha(b"module"))])
            manifest = dict(flags,format="pcbwb-independent-review-project",version=1,scope="portable-review-only",
                            independentDrcExecuted=True,files={name:sha(data) for name,data in files.items()},findings=1,library=audit)
            manifest_path = review / "manifest.json"
            def save():
                manifest_path.write_text(json.dumps(manifest))
            save()
            with zipfile.ZipFile(io.BytesIO(independent_project_bundle(review,b"source"))) as archive:
                self.assertEqual(archive.read("source-request.json"),b"source")
                self.assertEqual(archive.read("review/library/PCBWB_Review.pretty/"+module),b"module")
                self.assertEqual(len(archive.namelist()),11)
            for path, value in ((review/"reference.kicad_pcb",b"fixture"),(pretty/module,b"module"),
                                (review/"library/manifest.json",b"library manifest")):
                path.write_bytes(b"changed")
                with self.assertRaisesRegex(Rejected,"hash mismatch"):
                    independent_project_bundle(review,b"source")
                path.write_bytes(value)
            extra = pretty / "unexpected"
            extra.write_bytes(b"extra")
            with self.assertRaisesRegex(Rejected,"inventory"):
                independent_project_bundle(review,b"source")
            extra.unlink()
            manifest["orderReady"] = True
            save()
            with self.assertRaisesRegex(Rejected,"manifest"):
                independent_project_bundle(review,b"source")
            manifest["orderReady"] = False
            manifest["findings"] = 0
            save()
            with self.assertRaisesRegex(Rejected,"count mismatch"):
                independent_project_bundle(review,b"source")
            manifest["findings"] = 1
            # Complete review aperture bundle: exact project and plot binding.
            manifest["findings"] = 0
            manifest["uncovered"] = []
            manifest["processDeclarations"] = {"allComponentsCovered":True,"coveredPads":2}
            (review/"drc.json").write_bytes(b'{"violations":[],"unconnected_items":[]}')
            manifest["files"]["drc.json"] = sha((review/"drc.json").read_bytes())
            save()
            with tempfile.TemporaryDirectory() as plot_directory:
                plots = Path(plot_directory)
                layers = {
                    "F.Mask":dict(file="review.gts",side="Top",padOpenings=2,viaOpenings=0,viaPolicy="tented",maskExpansionMm=0,maskQualified=False),
                    "B.Mask":dict(file="review.gbs",side="Bot",padOpenings=0,viaOpenings=0,viaPolicy="tented",maskExpansionMm=0,maskQualified=False),
                    "F.Paste":dict(file="review.gtp",padFlashes=2,pasteExpansionMm=0,stencilQualified=False)}
                for layer in layers.values():
                    data = layer["file"].encode()
                    (plots/layer["file"]).write_bytes(data)
                    layer.update(sha256=sha(data),orderReady=False)
                (plots/"DO_NOT_ORDER.txt").write_text("review only")
                report = dict(scope="via-free-top-smd-zero-margin-plot-parity-only",
                              boardSha256=sha(files["reference.kicad_pcb"]),
                              reviewManifestSha256=sha(manifest_path.read_bytes()),layers=layers,
                              orderReady=False,maskPasteReviewed=False,stencilQualified=False)
                def save_plot():
                    (plots/"manifest.json").write_text(json.dumps(report))
                save_plot()
                with zipfile.ZipFile(io.BytesIO(independent_project_bundle(review,b"source",apertures=plots))) as archive:
                    self.assertEqual(archive.read("apertures/review.gtp"),b"review.gtp")
                    self.assertEqual(len(archive.namelist()),16)
                for key,value in (("reviewManifestSha256","wrong"),("boardSha256","wrong"),("orderReady",True)):
                    original = report[key]
                    report[key] = value
                    save_plot()
                    with self.assertRaisesRegex(Rejected,"manifest"):
                        independent_project_bundle(review,b"source",apertures=plots)
                    report[key] = original
                    save_plot()
                layers["F.Mask"]["padOpenings"] = 1
                save_plot()
                with self.assertRaisesRegex(Rejected,"coverage"):
                    independent_project_bundle(review,b"source",apertures=plots)
                layers["F.Mask"]["padOpenings"] = 2
                save_plot()
                (plots/"review.gtp").write_bytes(b"changed")
                with self.assertRaisesRegex(Rejected,"hash"):
                    independent_project_bundle(review,b"source",apertures=plots)
                (plots/"review.gtp").write_bytes(b"review.gtp")
                (plots/"extra").write_bytes(b"extra")
                with self.assertRaisesRegex(Rejected,"inventory"):
                    independent_project_bundle(review,b"source",apertures=plots)
            audit["parts"][0]["file"] = "../outside.kicad_mod"
            save()
            with self.assertRaisesRegex(Rejected,"module name"):
                independent_project_bundle(review,b"source")
        for bad in ({"workspace":{"schemaVersion":1}},{"workspace":{"schemaVersion":1},"settings":{}},{}):
            with self.assertRaises(Rejected):
                independent_review_project(json.dumps(bad).encode())

    def test_hosted_origin_configuration(self):
        password = "x" * 32
        self.assertIsNone(hosted_password("http://127.0.0.1:8765", 8765, None))
        self.assertEqual(hosted_password("https://pcb.example.test", 8765, password), password)
        for origin, secret in (("https://pcb.example.test", None),
                               ("http://pcb.example.test", password),
                               ("https://pcb.example.test", "short"),
                               ("https://pcb.example.test", " " * 32),
                               ("http://127.0.0.1:8765", "")):
            with self.subTest(origin=origin), self.assertRaises(ValueError):
                hosted_password(origin, 8765, secret)

    def test_authenticated_static_and_manufacture(self):
        calls = []
        password = "x" * 32
        auth = "Basic " + base64.b64encode(("pcbwb:" + password).encode()).decode()
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "editor.html").write_text("editor")
            with HTTPServer(("127.0.0.1", 0), make_handler("http://unused", directory)) as server:
                origin = "http://127.0.0.1:" + str(server.server_port)
                def runner(source):
                    calls.append(source)
                    return b"zip"
                server.RequestHandlerClass = make_handler(origin, directory, runner, password=password)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    for path, method in (("/editor.html", "GET"), ("/editor.html", "HEAD"),
                                         (API, "GET"), (API, "HEAD"), (API, "POST")):
                        for credential in (None, "Basic wrong", "Bearer " + password):
                            headers = {"Origin": origin, "Content-Type": "application/json"}
                            if credential:
                                headers["Authorization"] = credential
                            with self.subTest(path=path, method=method), self.assertRaises(HTTPError) as error:
                                urlopen(Request(origin + path, b"{}" if method == "POST" else None,
                                                headers, method=method))
                            self.assertEqual(error.exception.code, 401)
                            self.assertIn("Basic", error.exception.headers["WWW-Authenticate"])
                            self.assertEqual(error.exception.headers["Cache-Control"], "no-store")
                    self.assertEqual(calls, [])
                    headers = {"Authorization": auth}
                    with urlopen(Request(origin + "/editor.html", headers=headers)) as response:
                        self.assertEqual(response.read(), b"editor")
                        self.assertEqual(response.headers["Cache-Control"], "no-store")
                    with urlopen(Request(origin + API, headers=headers, method="HEAD")) as response:
                        self.assertEqual(response.read(), b"")
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(origin + API, b"{}", dict(headers, Origin="https://other.test",
                                                                  **{"Content-Type":"application/json"})))
                    self.assertEqual(error.exception.code, 403)
                    self.assertEqual(calls, [])
                    with urlopen(Request(origin + API, b"{}", dict(headers, Origin=origin,
                                                                  **{"Content-Type":"application/json"}))) as response:
                        self.assertEqual(response.read(), b"zip")
                    self.assertEqual(calls, [b"{}"])
                finally:
                    server.shutdown()
                    thread.join()

    def test_busy_manufacturing_keeps_editor_responsive_and_recovers(self):
        from concurrent.futures import ThreadPoolExecutor
        entered, release = threading.Event(), threading.Event()
        calls = []
        def runner(source):
            calls.append(source)
            if source == b"first":
                entered.set()
                if not release.wait(10):
                    raise Rejected("Test wait expired")
            elif source == b"bad":
                raise Rejected("DRC failed")
            return b"zip"
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "editor.html").write_text("editor")
            with BoundedHTTPServer(("127.0.0.1", 0), make_handler("http://unused", directory, runner)) as server:
                origin = "http://127.0.0.1:" + str(server.server_port)
                server.RequestHandlerClass = make_handler(origin, directory, runner)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                def post(body):
                    with urlopen(Request(origin + API, body, {"Origin":origin,
                                 "Content-Type":"application/json"}), timeout=3) as response:
                        return response.read()
                with ThreadPoolExecutor(max_workers=1) as executor:
                    first = executor.submit(post, b"first")
                    try:
                        self.assertTrue(entered.wait(2))
                        with urlopen(origin + "/editor.html", timeout=2) as response:
                            self.assertEqual(response.read(), b"editor")
                        with self.assertRaises(HTTPError) as error:
                            post(b"second")
                        self.assertEqual(error.exception.code, 503)
                        self.assertFalse(json.load(error.exception)["orderReady"])
                        self.assertEqual(calls, [b"first"])
                        release.set()
                        self.assertEqual(first.result(timeout=3), b"zip")
                        with self.assertRaises(HTTPError) as error:
                            post(b"bad")
                        self.assertEqual(error.exception.code, 422)
                        self.assertEqual(post(b"third"), b"zip")
                        self.assertEqual(calls, [b"first", b"bad", b"third"])
                    finally:
                        release.set()
                        server.shutdown()
                        thread.join()

    def test_connection_limit_does_not_start_an_extra_request_thread(self):
        from concurrent.futures import ThreadPoolExecutor
        entered, release = threading.Event(), threading.Event()
        calls = []
        def runner(source):
            calls.append(source)
            entered.set()
            if not release.wait(10):
                raise Rejected("Test wait expired")
            return b"zip"
        with tempfile.TemporaryDirectory() as directory:
            with BoundedHTTPServer(("127.0.0.1", 0), make_handler("http://unused", directory, runner),
                                   max_connections=1) as server:
                origin = "http://127.0.0.1:" + str(server.server_port)
                server.RequestHandlerClass = make_handler(origin, directory, runner)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                def post():
                    with urlopen(Request(origin + API, b"{}", {"Origin":origin,
                                 "Content-Type":"application/json"}), timeout=3) as response:
                        return response.read()
                with ThreadPoolExecutor(max_workers=1) as executor:
                    first = executor.submit(post)
                    try:
                        self.assertTrue(entered.wait(2))
                        with self.assertRaises(OSError):
                            post()
                        self.assertEqual(calls, [b"{}"])
                        release.set()
                        self.assertEqual(first.result(timeout=3), b"zip")
                    finally:
                        release.set()
                        server.shutdown()
                        thread.join()

    def test_reference_drc_fixed_inputs_and_report_gate(self):
        from unittest.mock import patch
        source = b'{"workspace":{"schemaVersion":1},"settings":{"maskExpansionMm":0.01,"pasteExpansionMm":-0.02}}'
        report = {"format":"pcbwb-saved-workspace-drc-report","version":1,
                  "independentDrcExecuted":True,"geometryReviewed":False,"orderReady":False}
        def run(command, cwd, env, stdout):
            self.assertEqual(command[:3], ["node", str(Path(__file__).resolve().parents[1] / "scripts/workspace-reference-drc.mjs"), "--saved-workspace"])
            self.assertEqual(command[3], "--mask-paste-settings")
            self.assertEqual(json.loads(Path(command[4]).read_text()), {"maskExpansionMm":.01,"pasteExpansionMm":-.02})
            self.assertEqual(json.loads(Path(command[-2]).read_text()), {"schemaVersion":1})
            self.assertTrue(command[-3].endswith("/dist/catalog.json"))
            self.assertTrue(command[-1].endswith("/dist/footprint-preview.json"))
            self.assertNotIn("PCBWB_HOSTED_PASSWORD", env)
            stdout.write(json.dumps(report).encode())
            return 0
        with patch("scripts.manufacturing_server.run_stage", side_effect=run) as stage:
            self.assertEqual(json.loads(reference_drc(source)), report)
            for bad in (b'{}', b'{"workspace":{"schemaVersion":1},"catalog":"evil"}',
                        b'{"workspace":{"schemaVersion":1},"settings":null}', b'{"workspace":[]}',
                        b'{"workspace":{"schemaVersion":true}}'):
                with self.subTest(bad=bad), self.assertRaises(Rejected):
                    reference_drc(bad)
            self.assertEqual(stage.call_count, 1)
            report["orderReady"] = True
            with self.assertRaises(Rejected):
                reference_drc(source)

    def test_reference_plot_fixed_inputs_reaudit_and_zip(self):
        from unittest.mock import patch
        source = b'{"workspace":{"schemaVersion":1},"settings":{"maskExpansionMm":0.01,"pasteExpansionMm":-0.02}}'
        manifest = {"orderReady":False,"assemblyVerified":False,
                    "files":{f"file-{i}.gbr":"hash" for i in range(12)}}
        verdict = {"format":"pcbwb-saved-workspace-silkscreen-review","layers":8,
                   "orderReady":False,"sourceMatched":True,"hashesMatched":True,
                   "drillParityRechecked":True,"gerberGeometryVerified":False}
        calls = []
        def run(command, cwd, env, stdout=None):
            calls.append(command)
            self.assertNotIn("PCBWB_HOSTED_PASSWORD", env)
            if command[1].endswith("workspace-reference-drc.mjs"):
                self.assertEqual(command[2:4],["--saved-workspace","--plot-silkscreen"])
                self.assertEqual(command[5],"--mask-paste-settings")
                self.assertEqual(json.loads(Path(command[6]).read_text()),json.loads(source)["settings"])
                self.assertEqual(json.loads(Path(command[-2]).read_text()),{"schemaVersion":1})
                self.assertTrue(command[-3].endswith("/dist/catalog.json"))
                self.assertTrue(command[-1].endswith("/dist/footprint-preview.json"))
                review = Path(command[4])
                self.assertFalse(review.exists())
                review.mkdir()
                for name in manifest["files"]:
                    (review/name).write_bytes(b"data")
                (review/"manifest.json").write_text(json.dumps(manifest))
                (review/"DO_NOT_ORDER.txt").write_text("REVIEW ONLY.")
            else:
                self.assertTrue(command[1].endswith("workspace-verify-plots.mjs"))
                self.assertEqual(command[2:5],calls[-2][5:8])
                self.assertEqual(command[5],calls[-2][-2])
                self.assertEqual(command[6],calls[-2][4])
                self.assertEqual(command[7],calls[-2][-1])
                stdout.write(json.dumps(verdict).encode())
            return 0
        with patch("scripts.manufacturing_server.run_stage",side_effect=run):
            result = reference_plots(source)
            with zipfile.ZipFile(io.BytesIO(result)) as archive:
                self.assertIsNone(archive.testzip())
                self.assertEqual(archive.read("source-request.json"),source)
                self.assertEqual(json.loads(archive.read("verification.json")),verdict)
                self.assertEqual(set(archive.namelist()),{"source-request.json","verification.json",
                    "review/manifest.json","review/DO_NOT_ORDER.txt"}|{"review/"+name for name in manifest["files"]})
            self.assertEqual(len(calls),2)
            for bad in (b'{}',b'{"workspace":{"schemaVersion":1},"output":"../other"}'):
                with self.assertRaises(Rejected):
                    reference_plots(bad)
            self.assertEqual(len(calls),2)
            verdict["orderReady"] = True
            with self.assertRaises(Rejected):
                reference_plots(source)
        with patch("scripts.manufacturing_server.run_stage",return_value=1) as stage:
            with self.assertRaises(Rejected):
                reference_plots(source)
            self.assertEqual(stage.call_count,1)

    def test_reference_drc_http_auth_origin_and_shared_slot(self):
        from concurrent.futures import ThreadPoolExecutor
        entered, release = threading.Event(), threading.Event()
        calls = []
        password = "x"*32
        auth = "Basic " + base64.b64encode(("pcbwb:"+password).encode()).decode()
        def reference(source):
            calls.append(source)
            entered.set()
            if not release.wait(10):
                raise Rejected("Test wait expired")
            return b'{"orderReady":false}'
        with tempfile.TemporaryDirectory() as directory:
            with BoundedHTTPServer(("127.0.0.1",0),make_handler("http://unused", directory)) as server:
                origin = "http://127.0.0.1:" + str(server.server_port)
                server.RequestHandlerClass = make_handler(origin,directory,lambda _: b"zip",
                                                           password=password,reference_runner=reference,plot_runner=lambda _: b"plot", native_route_runner=lambda _: b'{"orderReady":false}', detached_route_runner=lambda _: b'{"orderReady":false}')
                thread = threading.Thread(target=server.serve_forever,daemon=True)
                thread.start()
                def post(path, sender=origin, credential=auth):
                    headers = {"Origin":sender,"Content-Type":"application/json"}
                    if credential:
                        headers["Authorization"] = credential
                    with urlopen(Request(origin+path,b"{}",headers),timeout=3) as response:
                        return response.read()
                with ThreadPoolExecutor(max_workers=1) as executor:
                    try:
                        for credential, sender, status in ((None,origin,401),(auth,"https://other.test",403)):
                            with self.assertRaises(HTTPError) as error:
                                post(REFERENCE_API,sender,credential)
                            self.assertEqual(error.exception.code,status)
                        with urlopen(Request(origin+REFERENCE_API,headers={"Authorization":auth})) as response:
                            self.assertEqual(json.load(response)["service"],"pcbwb-reference-drc-v1")
                        with urlopen(Request(origin+PLOT_API,headers={"Authorization":auth})) as response:
                            self.assertEqual(json.load(response),{"service":"pcbwb-reference-plots-v1","orderReady":False,"layers":8})
                        with urlopen(Request(origin+PLOT_API,b"{}",{"Authorization":auth,"Origin":origin,"Content-Type":"application/json"})) as response:
                            self.assertEqual(response.read(),b"plot")
                            self.assertEqual(response.headers["Content-Disposition"],'attachment; filename="'+PLOT_FILENAME+'"')
                            self.assertEqual(response.headers["X-PCBWB-Source-SHA256"],hashlib.sha256(b"{}").hexdigest())
                        for credential, sender, status in ((None,origin,401),(auth,"https://other.test",403)):
                            with self.assertRaises(HTTPError) as error:
                                post(NATIVE_ROUTE_API,sender,credential)
                            self.assertEqual(error.exception.code,status)
                        with urlopen(Request(origin+NATIVE_ROUTE_API,headers={"Authorization":auth})) as response:
                            info = json.load(response)
                            self.assertEqual(info["service"],"pcbwb-native-four-layer-route-v1")
                            self.assertIs(info["zoneReservation"],True)
                        self.assertEqual(json.loads(post(NATIVE_ROUTE_API)),{"orderReady":False})
                        with self.assertRaises(Rejected):
                            native_four_layer_route(b'{}')
                        for credential, sender, status in ((None,origin,401),(auth,"https://other.test",403)):
                            with self.assertRaises(HTTPError) as error:
                                post(DETACHED_ROUTE_API,sender,credential)
                            self.assertEqual(error.exception.code,status)
                        with urlopen(Request(origin+DETACHED_ROUTE_API,headers={"Authorization":auth})) as response:
                            self.assertEqual(json.load(response),{"service":"pcbwb-detached-four-layer-route-v1","orderReady":False,"copperLayers":4,"zoneReservation":False})
                        self.assertEqual(json.loads(post(DETACHED_ROUTE_API)),{"orderReady":False})
                        for invalid in (b'{}',b'{"schemaVersion":2,"board":{"copperLayerCount":4},"zones":[{}]}'):
                            with self.assertRaises(Rejected):
                                detached_four_layer_route(invalid)
                        first = executor.submit(post,REFERENCE_API)
                        self.assertTrue(entered.wait(2))
                        with self.assertRaises(HTTPError) as error:
                            post(API)
                        self.assertEqual(error.exception.code,503)
                        with self.assertRaises(HTTPError) as error:
                            post(PLOT_API)
                        self.assertEqual(error.exception.code,503)
                        with self.assertRaises(HTTPError) as error:
                            post(NATIVE_ROUTE_API)
                        self.assertEqual(error.exception.code,503)
                        with self.assertRaises(HTTPError) as error:
                            post(DETACHED_ROUTE_API)
                        self.assertEqual(error.exception.code,503)
                        release.set()
                        self.assertEqual(json.loads(first.result(timeout=3)),{"orderReady":False})
                        self.assertEqual(post(API),b"zip")
                        self.assertEqual(calls,[b"{}"])
                    finally:
                        release.set()
                        server.shutdown()
                        thread.join()
