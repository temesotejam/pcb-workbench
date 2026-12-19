// CI: generate native schema-v2 from two real registered-pad coupons.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {unzipSync,zipSync,strToU8} from "fflate";
import {hostedDetachedModelPlotSummary} from "../library/browser-independent-review-project.js";
import {validateProject,validateDetachedSideProject,applyDetachedSideEdit,applyDetachedSideTransaction} from "../site/project-model.js";
import {inspectNativeRouteCandidate,inspectDetachedRouteCandidate} from "../site/native-route-candidate.js";
import {upgradeFourLayerProject,editFourLayerProject} from "../site/native-four-layer.js";
import {serializeSideAwareReferenceBoard,serializeReferenceBoard,referenceReviewRules} from "../site/reference-review-board.js";
import {inspectDetachedZonePreview} from "../site/detached-zone-preview.js";
import {detachedAssemblyReviewTables} from "../site/assembly-review.js";
import {detachedGerberPreview} from "../scripts/detached-model-review.mjs";
import {routeCopper} from "../site/route-geometry.js";
const read=p=>JSON.parse(readFileSync(p,"utf8"));
const catalog=read("dist/catalog.json"),fp="dist/footprint-preview.json";
const fixture=read("projects/native-resistors-vias/native.json");
const dir=mkdtempSync(join(tmpdir(),"pcbwb-native-four-layer-"));
const physical=new Set(["shorting_items","clearance","copper_edge_clearance","track_width","tracks_crossing","hole_clearance"]);
try{
  // Fractional importer precision is not a Gerber tolerance. Quantize the
  // separate anchor/local inputs and diameter, keeping exact aperture parity.
  const precisionParts={C1:{pads:[
    {pin:"1",x:.1234567,y:-.2345678,shape:"rect",width:1.2345678,height:.7654321,rotation:90},
    {pin:"2",x:-.8,y:.3,shape:"circle",radius:.5000006,rotation:0}]}};
  const precisionProject={components:[{ref:"R1",lcsc:"C1",pcb:{x:.3456789,y:-.4567894,side:"bottom",rotation:90}}],routes:[]};
  const raw=JSON.stringify([precisionProject,precisionParts]);
  const precision=detachedGerberPreview(precisionProject,precisionParts);
  assert.deepEqual(precision.pads[0],{ref:"R1",pin:"1",x:.580247,y:-.580246,layer:"bottom",rotation:0,shape:"rect",width:1.234568,height:.765432});
  assert.equal(precision.pads[1].radius,.5000005);
  assert.equal(JSON.stringify([precisionProject,precisionParts]),raw);
  execFileSync("python3",["-c",`import json,sys
from decimal import Decimal
from scripts.mixed_copper_audit import expected_geometry
p=json.load(sys.stdin)
_,pads,_,_=expected_geometry(p,common_mount_review=True,four_layer=True,allow_bottom_smd=True)
assert sorted(size for (_,size) in pads["bottom"] if isinstance(size,Decimal))==[Decimal("1.000001")]
assert len(pads["bottom"])==2
bad=json.loads(json.dumps(p))
bad["pads"][1]["radius"]=.5000006
try: expected_geometry(bad,common_mount_review=True,four_layer=True,allow_bottom_smd=True)
except ValueError: pass
else: raise AssertionError("Accepted a sub-nanometre diameter")
`],{input:JSON.stringify(precision),timeout:30000});
  // Detached side-aware geometry only: real registered RR and RC pads,
  // independent top-view coordinates, six plotted outer layers. No delivery gate.
  for(const [label,source] of [["rr-side",fixture],["rc-side",read("projects/native-rc-manual/native.json")]]){
    const project=upgradeFourLayerProject(source,catalog);
    project.routes=[];
    project.components.forEach((c,i)=>{c.pcb={x:0,y:i===0?-4:4,rotation:i===0?90:270,side:i===0?"top":"bottom"}});
    const footprints=read(fp),parts=footprints.parts;
    const before=JSON.stringify(project);
    const pcb=serializeSideAwareReferenceBoard(project,parts);
    assert.throws(()=>serializeReferenceBoard(project,parts,{paths:[]},undefined,4),/Bottom pad placement/);
    assert.equal(JSON.stringify(project),before);
    const board=join(dir,label+".kicad_pcb"),plots=join(dir,label+"-plots");
    writeFileSync(board,pcb);
    execFileSync("kicad-cli",["pcb","export","gerbers","--layers","F.Cu,B.Cu,F.Mask,B.Mask,F.Paste,B.Paste","-o",plots+"/",board],{timeout:120000});
    // Reference the input pad dimensions/placement directly, not the serializer or its pad transform.
    const expected=project.components.map(c=>({pcb:c.pcb,pads:parts[c.lcsc].pads}));
    const report=JSON.parse(execFileSync("python3",["-c",`import sys,json
from pathlib import Path
from collections import Counter
from decimal import Decimal, ROUND_HALF_UP
from scripts.inner_copper_audit import parse_inner
from scripts.top_copper_audit import cardinal
spec=json.load(sys.stdin,parse_float=Decimal)
results={}
nm=Decimal("0.000001")
# Compare at KiCad integer nanometre resolution, not arbitrary importer float precision.
def quant(v): return Decimal(v).quantize(nm,rounding=ROUND_HALF_UP)
for item in spec:
 p=item["pcb"]; side="Top" if p["side"]=="top" else "Bot"
 mirror=1 if side=="Top" else -1
 rotation=cardinal(Decimal(p["rotation"]))
 expected=Counter()
 for pad in item["pads"]:
  x,y=mirror*quant(pad["x"]),quant(pad["y"])
  dx,dy={0:(x,y),90:(-y,x),180:(-x,-y),270:(y,-x)}[rotation]
  if pad["shape"]=="circle": aperture=quant(2*Decimal(pad["radius"]))
  else:
   assert pad["shape"] in ("rect","rotated_rect"),pad
   w,h=quant(pad["width"]),quant(pad["height"])
   angle=cardinal(Decimal(rotation)+mirror*Decimal(pad["rotation"]))
   aperture=(h,w) if angle in (90,270) else (w,h)
  expected[((quant(100+Decimal(p["x"]))+dx),(quant(-100+Decimal(p["y"]))+dy)),aperture]+=1
 for function in ("Copper","Paste","Soldermask"):
  found=[]
  for file in Path(sys.argv[1]).iterdir():
   if not file.is_file(): continue
   data=file.read_text(encoding="ascii")
   if function=="Copper":
    tag="Copper,L1,Top" if side=="Top" else "Copper,L4,Bot"
    match="TF.FileFunction,"+tag in data
   else: match="TF.FileFunction,"+function+","+side+"*" in data
   if match: found.append(data)
  assert len(found)==1,(side,function,len(found))
  data=found[0]
  if function=="Soldermask":
   assert "TF.FilePolarity,Negative*" in data
   data=data.replace("TF.FilePolarity,Negative*","TF.FilePolarity,Positive*")
  strokes,flashes=parse_inner(data,allow_rect=True)
  assert not strokes and flashes==expected,(side,function,flashes,expected)
  results[side+function]=sum(flashes.values())
print(json.dumps(results))
`,plots],{input:JSON.stringify(expected),encoding:"utf8",timeout:60000}));
    assert.deepEqual(report,{TopCopper:2,TopPaste:2,TopSoldermask:2,BotCopper:2,BotPaste:2,BotSoldermask:2});
  }
  // Real POS with nonzero X, all four rotations on both sides, independently
  // of routing/DRC (these are unconnected position-only fixtures).
  for(const [label,source] of [["rr-pos",fixture],["rc-pos",read("projects/native-rc-manual/native.json")]]){
    for(const rotation of [0,90,180,270]){
      const project=upgradeFourLayerProject(source,catalog);
      project.routes=[];
      project.components.forEach((c,i)=>{c.pcb={x:i===0?-3:3,y:i===0?-4:4,rotation,side:i===0?"top":"bottom"}});
      const raw=JSON.stringify(project),revision=createHash("sha256").update(raw).digest("hex");
      const tables=detachedAssemblyReviewTables(project,catalog,revision);
      const base=join(dir,label+"-"+rotation),board=base+".kicad_pcb",bom=base+"-parts.csv",placement=base+"-placement.csv";
      writeFileSync(board,serializeSideAwareReferenceBoard(project,read(fp).parts));
      writeFileSync(bom,tables.bom);writeFileSync(placement,tables.placement);
      const result=JSON.parse(execFileSync("python3",["-m","scripts.workspace_assembly_position","--detached",board,bom,placement,revision,String(tables.count)],{encoding:"utf8",timeout:90000}));
      assert.equal(result.placements.length,2);
      assert.equal(result.modelAngleParity,true);
      assert.equal(result.assemblyVerified,false);
      assert.deepEqual(new Set(result.placements.map(a=>a.side)),new Set(["Top","Bottom"]));
      assert.ok(result.placements.every(a=>a.modelRotationDeg===rotation));
    }
  }
  // Detached connected boards: parallel RR/RC on opposite sides and on B.Cu.
  // Bottom 180-degree rotation after X reflection preserves left/right pin order.
  // No ordinary workspace or assembly release is enabled by these tests.
  for(const [label,source] of [["rr",fixture],["rc",read("projects/native-rc-manual/native.json")]]){
    for(const mode of ["mixed","bottom","inner"]){
      const bothBottom=mode==="bottom", throughInner=mode==="inner", viaCount=bothBottom?0:throughInner?4:2;
      const original=upgradeFourLayerProject(source,catalog),parts=read(fp).parts;
      const originalSnapshot=JSON.stringify(original);
      let p=applyDetachedSideTransaction(original,{version:1,baseProject:original,edits:[
        ...(original.routes??[]).map(r=>({type:"remove-route",id:r.id})),
        ...original.components.map((c,i)=>({type:"place",ref:c.ref,view:"pcb",x:0,y:i===0?-4:4,rotation:i===1&&!bothBottom?180:0,side:i===0&&!bothBottom?"top":"bottom"}))
      ]},catalog);
      // Exercise the actual new CLI with real registered pads on both board types.
      if(mode==="mixed"||mode==="bottom"){
        const raw=join(dir,label+"-"+mode+"-auto-input.json");
        const output=join(dir,label+"-"+mode+"-auto-output.json");
        const review=join(dir,label+"-"+mode+"-auto-review");
        // The mixed-side path starts with portable connectivity, then explicitly
        // places the parts before routing. Bottom-only path retains prior coverage.
        let autoInput=p;
        if(mode==="mixed"){
          const sourcePath=join(dir,label+"-logical-source.json"),logicalPath=join(dir,label+"-logical.json");
          const sourceSnapshot=JSON.stringify(p);
          writeFileSync(sourcePath,sourceSnapshot);
          const exchange=(mode,input)=>execFileSync("node",["scripts/workspace-detached-logical.mjs",mode,"dist/catalog.json",input,fp],{encoding:"utf8",timeout:20000});
          const logical=exchange("export",sourcePath);
          writeFileSync(logicalPath,logical);
          const imported=JSON.parse(exchange("import",logicalPath));
          assert.equal(imported.schemaVersion,2);
          assert.equal((imported.routes??[]).length,0);
          assert.equal((imported.zones??[]).length,0);
          const importedPath=join(dir,label+"-logical-imported.json");
          writeFileSync(importedPath,JSON.stringify(imported));
          assert.deepEqual(JSON.parse(exchange("export",importedPath)),JSON.parse(logical));
          assert.equal(readFileSync(sourcePath,"utf8"),sourceSnapshot);
          assert.equal(readFileSync(logicalPath,"utf8"),logical);
          autoInput=applyDetachedSideTransaction(imported,{version:1,baseProject:imported,edits:[
            {type:"board",width:p.board.width,height:p.board.height},
            ...p.components.map(c=>({type:"place",ref:c.ref,view:"pcb",...c.pcb}))
          ]},catalog);
          console.log("Portable logical CLI import, placement and route input: "+label);
        }
        const snapshot=JSON.stringify(autoInput);
        writeFileSync(raw,snapshot);
        const candidate=JSON.parse(execFileSync("bun",["run","scripts/workspace-detached-four-layer-route.mjs","dist/catalog.json",raw,fp],{encoding:"utf8",timeout:60000}));
        assert.equal(readFileSync(raw,"utf8"),snapshot);
        const hosted=JSON.parse(execFileSync("python3",["-c","import sys; from scripts.manufacturing_server import detached_four_layer_route; sys.stdout.buffer.write(detached_four_layer_route(sys.stdin.buffer.read()))"],{input:snapshot,encoding:"utf8",timeout:200000}));
        const digest=createHash("sha256").update(snapshot).digest("hex");
        const delivered=inspectDetachedRouteCandidate(autoInput,hosted,digest,catalog,read(fp)).project;
        assert.deepEqual(delivered.components,autoInput.components);
        assert.deepEqual(delivered.nets,autoInput.nets);
        assert.equal(delivered.routes.length,autoInput.nets.length);
        assert.throws(()=>inspectDetachedRouteCandidate(autoInput,{...hosted,sourceSha256:"0".repeat(64)},digest,catalog,read(fp)));
        assert.throws(()=>inspectDetachedRouteCandidate(autoInput,{...hosted,project:{...hosted.project,name:"mutated"}},digest,catalog,read(fp)));
        assert.equal(validateDetachedSideProject(candidate,catalog),candidate);
        assert.deepEqual(candidate.components,autoInput.components);
        assert.deepEqual(candidate.nets,autoInput.nets);
        assert.equal(candidate.routes.length,autoInput.nets.length);
        assert.equal(candidate.routes.reduce((n,r)=>n+r.waypoints.filter(w=>w.via).length,0),bothBottom?0:autoInput.nets.length);
        writeFileSync(output,JSON.stringify(delivered));
        const provenance=JSON.parse(execFileSync("node",["scripts/detached-model-review.mjs","dist/catalog.json",output,fp,review],{encoding:"utf8",timeout:200000}));
        const manifest=read(join(review,"manifest.json"));
        assert.equal(provenance.orderReady,false);
        assert.equal(manifest.independentDrcExecuted,true);
        assert.equal(Object.keys(manifest.layers).length,11);
        assert.equal(manifest.orderReady,false);
        assert.deepEqual(read(join(review,"model.json")),delivered);
      }
      const routeEdits=p.nets.map((n,i)=>{
        const from=n.pins[0],to=n.pins[1];
        const a=p.components.find(c=>c.ref===from.ref),b=p.components.find(c=>c.ref===to.ref);
        const pa=parts[a.lcsc].pads.find(k=>k.pin===from.pin),pb=parts[b.lcsc].pads.find(k=>k.pin===to.pin);
        const x1=bothBottom?-pa.x:pa.x,x2=bothBottom?-pb.x:pb.x;
        return {type:"add-route",from,to,layer:a.pcb.side,width:.25,
          waypoints:bothBottom?[]:throughInner?[{x:(x1+x2)/2,y:-1,via:{diameter:.6,drill:.3,toLayer:"inner1"}},{x:(x1+x2)/2,y:1,via:{diameter:.6,drill:.3,toLayer:"bottom"}}]:[{x:(x1+x2)/2,y:0,via:{diameter:.6,drill:.3,toLayer:"bottom"}}]};
      });
      for(const edit of routeEdits)p=applyDetachedSideEdit(p,edit,catalog);
      // Actual mixed-side registered-pad fill through the explicit detached CLI.
      // A through-via of a connected net anchors a zone on each copper layer.
      if(mode==="mixed"){
        const via=p.routes[0].waypoints.find(w=>w.via);
        assert.ok(via);
        let zoned=p;
        for(const layer of ["top","inner1","inner2","bottom"])
          zoned=applyDetachedSideEdit(zoned,{type:"add-zone",net:p.routes[0].net,layer,clearance:.3,
            bounds:{xMin:via.x-1.5,yMin:via.y-2,xMax:via.x+1.5,yMax:via.y+2}},catalog);
        const source=join(dir,label+"-detached-zoned.json"),combined=join(dir,label+"-detached-zone-review");
        const target=join(combined,"fill"),zonePack=join(combined,"review");
        const snapshot=JSON.stringify(zoned);
        writeFileSync(source,snapshot);
        const args=["scripts/detached-zone-fill.mjs","dist/catalog.json",source,fp,target];
        const combinedArgs=["scripts/detached-zone-review.mjs","dist/catalog.json",source,fp,combined];
        const evidence=JSON.parse(execFileSync("node",combinedArgs,{encoding:"utf8",timeout:400000}));
        assert.equal(evidence.format,"pcbwb-detached-zone-model-review");
        assert.equal(evidence.orderReady,false);
        assert.equal(evidence.assemblyVerified,false);
        assert.equal(evidence.sourceModelParityVerified,false);
        assert.equal(evidence.stackupQualified,false);
        assert.equal(evidence.gerberVerified,true);
        assert.deepEqual(read(join(combined,"zone-model-review.json")),evidence);
        const result=read(join(target,"zone-provenance.json"));
        assert.deepEqual(evidence.inputs,result.inputs);
        assert.deepEqual(evidence.zoneParity,result.zoneParity);
        assert.equal(evidence.filledBoardSha256,result.filledBoardSha256);
        assert.equal(evidence.fillProvenanceSha256,createHash("sha256").update(readFileSync(join(target,"zone-provenance.json"))).digest("hex"));
        assert.equal(evidence.reviewManifestSha256,createHash("sha256").update(readFileSync(join(zonePack,"manifest.json"))).digest("hex"));
        assert.throws(()=>execFileSync("node",combinedArgs,{stdio:"pipe",timeout:60000}));
        assert.equal(result.format,"pcbwb-detached-zone-fill-review");
        assert.equal(result.orderReady,false);
        assert.equal(result.gerberVerified,false);
        assert.deepEqual(result.zoneParity.map(z=>z.layer).sort(),["F.Cu","In1.Cu","In2.Cu","B.Cu"].sort());
        assert.ok(result.zoneParity.every(z=>z.polygonAreaMm2>0&&z.net===p.routes[0].net));
        assert.equal(readFileSync(source,"utf8"),snapshot);
        assert.deepEqual(read(join(target,"model.json")),zoned);
        for(const [name,digest] of Object.entries(result.inputs))
          assert.equal(createHash("sha256").update(readFileSync(join(target,name))).digest("hex"),digest);
        assert.equal(createHash("sha256").update(readFileSync(join(target,"reference-4layer.kicad_pcb"))).digest("hex"),result.filledBoardSha256);
        assert.deepEqual(read(join(target,"zone-provenance.json")),result);
        const previewArgs=["-m","scripts.detached_zone_preview",target];
        const preview=JSON.parse(execFileSync("python3",previewArgs,{encoding:"utf8",timeout:60000,maxBuffer:5*1024*1024}));
        const rows=await inspectDetachedZonePreview(preview,zoned,catalog,read(fp));
        assert.equal(rows.length,4);
        assert.equal(preview.filledBoardSha256,result.filledBoardSha256);
        // Fresh real HTTP fill (not the saved CLI output); validate with the actual browser module.
        const hosted=JSON.parse(execFileSync("python3",["-c",`import json,sys,threading
from pathlib import Path
from http.server import HTTPServer
from urllib.request import Request,urlopen
from urllib.error import HTTPError
from scripts.manufacturing_server import ROOT,DETACHED_ZONE_API,DETACHED_ZONED_PLOT_API,make_handler
import hashlib,io,zipfile
source=Path(sys.argv[1]).read_bytes()
with HTTPServer(("127.0.0.1",0),make_handler("http://unused",ROOT/"dist")) as server:
 origin="http://127.0.0.1:"+str(server.server_port)
 server.RequestHandlerClass=make_handler(origin,ROOT/"dist")
 thread=threading.Thread(target=server.serve_forever,daemon=True)
 thread.start()
 try:
  endpoint=origin+DETACHED_ZONE_API
  with urlopen(endpoint,timeout=5) as response:
   assert json.load(response)=={"service":"pcbwb-detached-zone-preview-v1","orderReady":False,"copperLayers":4,"previewOnly":True}
  with urlopen(Request(endpoint,method="HEAD"),timeout=5) as response:
   assert response.read()==b""
  def submit(body,request_origin=origin):
   return urlopen(Request(endpoint,body,{"Origin":request_origin,"Content-Type":"application/json"}),timeout=380)
  for body,request_origin,status in [(source,"https://foreign.invalid",403),(b"{}",origin,422),(json.dumps(dict(json.loads(source),zones=[])).encode(),origin,422)]:
   try:
    submit(body,request_origin).close()
    raise AssertionError("Invalid fill request accepted")
   except HTTPError as e:
    assert e.code==status,(e.code,e.read())
  with submit(source) as response:
   assert response.headers["Content-Type"]=="application/json"
   data=response.read(4*1024*1024+1)
   assert len(data)<=4*1024*1024
   print(data.decode())
  endpoint=origin+DETACHED_ZONED_PLOT_API
  with urlopen(endpoint,timeout=5) as response:
   assert json.load(response)=={"service":"pcbwb-detached-zoned-plots-v1","orderReady":False,"copperLayers":4,"zoneFill":True,"assemblyVerified":False,"assemblyAnchorAudit":True}
  with urlopen(Request(endpoint,method="HEAD"),timeout=5) as response:
   assert response.read()==b""
  for body,request_origin,status in [(source,"https://foreign.invalid",403),(b"{}",origin,422),(json.dumps(dict(json.loads(source),zones=[])).encode(),origin,422)]:
   try:
    submit(body,request_origin).close()
    raise AssertionError("Invalid zoned plot request accepted")
   except HTTPError as e:
    assert e.code==status,(e.code,e.read())
  digest=lambda data:hashlib.sha256(data).hexdigest()
  try:
   response=submit(source)
  except HTTPError as e:
   raise AssertionError(("Zoned review ZIP request failed",e.code,e.read(4096).decode("utf-8","replace"))) from e
  with response:
   assert response.headers["Content-Type"]=="application/zip"
   assert "DO-NOT-ORDER" in response.headers["Content-Disposition"]
   blob=response.read(32*1024*1024+1)
   assert len(blob)<=32*1024*1024
   assert response.headers["X-PCBWB-Source-SHA256"]==digest(source)
   assert response.headers["X-PCBWB-Bundle-SHA256"]==digest(blob)
  with zipfile.ZipFile(io.BytesIO(blob)) as z:
   assert z.testzip() is None
   assert z.read("source-project.json")==source
   assert json.loads(z.read("fill/model.json"))==json.loads(source)
   e=json.loads(z.read("zone-model-review.json"))
   m=json.loads(z.read("review/manifest.json"))
   a=json.loads(z.read("assembly-review/anchor-audit.json"))
   assert e["gerberVerified"] is True and m["independentDrcExecuted"] is True
   assert len(m["layers"])==11 and a["anchorParity"] is True and a["modelAngleParity"] is True
   assert all(x["orderReady"] is False and x["assemblyVerified"] is False for x in (e,m,a))
   assert a["centroidVerified"] is False and a["rotationVerified"] is False
   assert a["boardSha256"]==e["filledBoardSha256"]==digest(z.read("review/filled-4layer.kicad_pcb"))
   assert a["zoneModelReviewSha256"]==digest(z.read("zone-model-review.json"))
   assert a["reviewPartsSha256"]==digest(z.read("assembly-review/review-parts.csv"))
   assert a["placementSha256"]==digest(z.read("assembly-review/review-placement.csv"))
   for name,sha in m["files"].items():
    assert digest(z.read("review/plots/"+name))==sha
 finally:
  server.shutdown()
  thread.join()
`,source],{encoding:"utf8",timeout:800000,maxBuffer:5*1024*1024}));
        const hostedRows=await inspectDetachedZonePreview(hosted,zoned,catalog,read(fp));
        assert.equal(hostedRows.length,rows.length);
        for(const row of hostedRows){
          const expected=rows.find(z=>z.id===row.id);
          assert.ok(expected);
          assert.equal(row.layer,expected.layer);
          assert.equal(row.net,expected.net);
          const area=ps=>Math.abs(ps.reduce((n,[x,y],i)=>{const [u,v]=ps[(i+1)%ps.length];return n+x*v-y*u},0))/2;
          assert.ok(Math.abs(row.contours.reduce((n,ps)=>n+area(ps),0)-expected.contours.reduce((n,ps)=>n+area(ps),0))<1e-4);
        }

        for(const row of rows){
          const z=result.zoneParity.find(z=>z.id===row.id);
          assert.equal(row.contours.length,z.filledPolygons);
          const area=ps=>Math.abs(ps.reduce((n,[x,y],i)=>{const [u,v]=ps[(i+1)%ps.length];return n+x*v-y*u},0))/2;
          assert.ok(Math.abs(row.contours.reduce((n,ps)=>n+area(ps),0)-z.polygonAreaMm2)<1e-4);
        }
        await assert.rejects(inspectDetachedZonePreview(preview,{...zoned,name:"stale"},catalog,read(fp)),/リビジョン/);
        const drcPath=join(target,"drc.json"),drcOriginal=readFileSync(drcPath);
        try{
          writeFileSync(drcPath,Buffer.concat([drcOriginal,Buffer.from(" ")]));
          assert.throws(()=>execFileSync("python3",previewArgs,{stdio:"pipe",timeout:60000}));
        }finally{writeFileSync(drcPath,drcOriginal)}
        // Plot the actual filled board, retaining the original for exact pad/track/drill parity.
        const plotArgs=["-m","scripts.detached_review_plot","--filled",
          join(target,"reference-4layer.kicad_pcb"),join(target,"unfilled-4layer.kicad_pcb"),
          join(target,"reference-4layer.kicad_dru"),zonePack];
        const plotReport=read(join(zonePack,"manifest.json"));
        assert.equal(plotReport.format,"pcbwb-detached-filled-four-layer-review");
        assert.equal(plotReport.filledBoardSha256,result.filledBoardSha256);
        assert.equal(plotReport.inputSha256.board,result.inputs["unfilled-4layer.kicad_pcb"]);
        assert.equal(plotReport.orderReady,false);
        assert.equal(plotReport.assemblyVerified,false);
        assert.equal(Object.keys(plotReport.layers).length,11);
        assert.equal(plotReport.stackParity.drill.platedViaHoles,viaCount);
        for(const z of result.zoneParity){
          const c=plotReport.stackParity.zoneCopperParity[z.layer];
          assert.equal(c.regions,z.filledPolygons);
          assert.equal(c.viaFlashes,viaCount);
        }
        for(const side of ["F","B"]){
          assert.equal(plotReport.stackParity.copper[side+".Cu"].padFlashes,2);
          assert.equal(plotReport.stackParity.paste[side+".Paste"].padFlashes,2);
        }
        // Review tables must bind to the exact FILLED board, not its unfilled projection.
        const assemblyArgs=["scripts/detached-assembly-audit.mjs","--zoned",combined];
        const assembly=JSON.parse(execFileSync("node",assemblyArgs,{encoding:"utf8",timeout:100000}));
        assert.equal(assembly.format,"pcbwb-detached-zoned-review-anchor-audit");
        assert.equal(assembly.anchorParity,true);
        assert.equal(assembly.modelAngleParity,true);
        assert.equal(assembly.reviewPartsPlacementParity,true);
        assert.equal(assembly.boardSha256,evidence.filledBoardSha256);
        assert.equal(assembly.revisionSha256,evidence.inputs["model.json"]);
        assert.equal(assembly.zoneModelReviewSha256,createHash("sha256").update(readFileSync(join(combined,"zone-model-review.json"))).digest("hex"));
        for(const key of ["orderReady","assemblyVerified","centroidVerified","rotationVerified","sourceModelParityVerified"])
          assert.equal(assembly[key],false);
        assert.equal(assembly.placements.length,zoned.components.length);
        for(const row of assembly.placements){
          const c=zoned.components.find(c=>c.ref===row.ref);
          assert.equal(row.side,c.pcb.side==="bottom"?"Bottom":"Top");
          assert.equal(row.modelRotationDeg,c.pcb.rotation);
        }
        assert.throws(()=>detachedAssemblyReviewTables(zoned,catalog,evidence.inputs["model.json"]),/zone-free/);
        const filledPath=join(zonePack,"filled-4layer.kicad_pcb"),filledOriginal=readFileSync(filledPath);
        try{
          writeFileSync(filledPath,readFileSync(join(target,"unfilled-4layer.kicad_pcb")));
          assert.throws(()=>execFileSync("node",assemblyArgs,{stdio:"pipe",timeout:100000}),/hash mismatch/);
        }finally{writeFileSync(filledPath,filledOriginal)}
        assert.throws(()=>execFileSync("python3",plotArgs,{stdio:"pipe",timeout:60000}));
        // Replacing filled board with original must fail rather than silently export no zones.
        const noFillPack=join(dir,label+"-detached-unfilled-pack");
        assert.throws(()=>execFileSync("python3",[...plotArgs.slice(0,3),plotArgs[4],...plotArgs.slice(4,-1),noFillPack],
          {stdio:"pipe",timeout:180000}));
        assert.ok(!existsSync(noFillPack));
        assert.throws(()=>execFileSync("node",args,{stdio:"pipe",timeout:60000}));
        const blank=join(dir,label+"-detached-no-zones.json"),bad=join(dir,label+"-detached-fill-rejected");
        writeFileSync(blank,JSON.stringify(p));
        assert.throws(()=>execFileSync("node",[args[0],args[1],blank,fp,bad],{stdio:"pipe",timeout:60000}));
        assert.ok(!existsSync(bad));
        assert.throws(()=>execFileSync("node",[combinedArgs[0],combinedArgs[1],blank,fp,bad],{stdio:"pipe",timeout:60000}));
        assert.ok(!existsSync(bad));
        assert.equal(readFileSync(source,"utf8"),snapshot);
        assert.deepEqual(read(join(combined,"zone-model-review.json")),evidence);
        assert.throws(()=>serializeSideAwareReferenceBoard(zoned,parts),/zone-free/);
      }
      assert.equal(JSON.stringify(original),originalSnapshot);
      const before=JSON.stringify(p),pcb=serializeSideAwareReferenceBoard(p,parts);
      assert.equal(JSON.stringify(p),before);
      for(const mutate of [
        q=>q.routes[0].net=q.nets[1].name,
        q=>q.routes[0].to.pin=q.routes[1].to.pin,
        q=>q.routes[0].to=q.routes[0].from,
        q=>q.routes.push(structuredClone(q.routes[0])),
        q=>q.routes[0].width=-1,
        q=>q.nets[1].pins.push(q.nets[0].pins[0]),
        q=>q.components.push(structuredClone(q.components[0])),
        q=>q.nets.push(structuredClone(q.nets[0])),
        q=>q.nets[0].pins[0].pin="missing"
      ]){
        const invalid=structuredClone(p);mutate(invalid);
        assert.throws(()=>serializeSideAwareReferenceBoard(invalid,parts),/side-aware/);
      }
      assert.equal((pcb.match(/^\(via /gm)??[]).length,viaCount);
      const board=join(dir,label+"-"+mode+".kicad_pcb"),drc=board+".json";
      writeFileSync(board,pcb);
      execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o",drc,board],{timeout:60000});
      const report=read(drc);
      assert.equal(report.unconnected_items.length,0,board);
      assert.deepEqual(report.violations.filter(v=>physical.has(v.type)),[],board);
      const copperPlots=board+"-outer";
      execFileSync("kicad-cli",["pcb","export","gerbers","--layers","F.Cu,B.Cu","-o",copperPlots+"/",board],{timeout:120000});
      const audited=JSON.parse(execFileSync("python3",["-c",`import sys,json
from pathlib import Path
from scripts.detached_outer_copper_audit import audit_outer_copper,TAGS
from scripts.top_copper_audit import expected_top
from scripts.inner_copper_audit import expected_copper
board=Path(sys.argv[1]).read_text()
plots={}
for layer,tag in TAGS.items():
 files=[p.read_text(encoding="ascii") for p in Path(sys.argv[2]).iterdir() if p.is_file()]
 found=[data for data in files if "TF.FileFunction,"+tag in data]
 assert len(found)==1,(layer,len(found))
 plots[layer]=found[0]
result=audit_outer_copper(board,plots)
def reject(b,p):
 try: audit_outer_copper(b,p)
 except ValueError: return
 raise AssertionError("Accepted altered outer copper")
reject(board,{"F.Cu":plots["B.Cu"],"B.Cu":plots["F.Cu"]})
reject(board,{"F.Cu":plots["F.Cu"]})
# Remove one physical bottom flash (a pad or via).
import re
bad,n=re.subn(r"(?m)^X-?[0-9]+Y-?[0-9]+D03\\*\\n","",plots["B.Cu"],count=1)
assert n==1
reject(board,dict(plots,**{"B.Cu":bad}))
reject(board.replace('(layers "B.Cu" "B.Paste" "B.Mask")','(layers "F.Cu" "F.Paste" "F.Mask")',1),plots)
for legacy in (expected_top,lambda b:expected_copper(b,("B.Cu",))):
 try: legacy(board)
 except ValueError: pass
 else: raise AssertionError("Legacy audit accepted bottom placement")
print(json.dumps(result))
`,board,copperPlots],{encoding:"utf8",timeout:60000}));
      assert.deepEqual(audited.layers["F.Cu"],{tracks:bothBottom?0:2,viaFlashes:viaCount,padFlashes:bothBottom?0:2});
      assert.deepEqual(audited.layers["B.Cu"],{tracks:2,viaFlashes:viaCount,padFlashes:bothBottom?4:2});
      assert.equal(audited.orderReady,false);
      // Audit the actual four mask/paste plots with the same connected board.
      const outerPlots=board+"-eight-plots";
      execFileSync("kicad-cli",["pcb","export","gerbers","--layers","F.Cu,In1.Cu,In2.Cu,B.Cu,F.Mask,B.Mask,F.Paste,B.Paste","-o",outerPlots+"/",board],{timeout:120000});
      if(viaCount)execFileSync("kicad-cli",["pcb","export","drill","--format","excellon","-o",outerPlots+"/",board],{timeout:120000});
      const stack=JSON.parse(execFileSync("python3",["-c",`import sys,json,re
from pathlib import Path
from scripts.detached_outer_stack_audit import audit_outer_stack
from scripts.detached_full_stack_audit import audit_full_stack
from scripts.front_paste_audit import audit_front_paste
from scripts.solder_mask_audit import audit_mask
board=Path(sys.argv[1]).read_text()
tags={"F.Cu":"Copper,L1,Top","B.Cu":"Copper,L4,Bot","F.Mask":"Soldermask,Top","B.Mask":"Soldermask,Bot","F.Paste":"Paste,Top","B.Paste":"Paste,Bot"}
files=[p.read_text(encoding="ascii") for p in Path(sys.argv[2]).iterdir() if p.is_file() and p.suffix!=".drl"]
plots={}
for layer,tag in tags.items():
 found=[data for data in files if "TF.FileFunction,"+tag in data]
 assert len(found)==1,(layer,len(found))
 plots[layer]=found[0]
result=audit_outer_stack(board,plots,via_policy="tented")
def reject(b,p,policy="tented"):
 try: audit_outer_stack(b,p,via_policy=policy)
 except ValueError: return
 raise AssertionError("Accepted invalid outer stack")
reject(board,{k:v for k,v in plots.items() if k!="F.Paste"})
for suffix in ("Mask","Paste"):
 a,b="F."+suffix,"B."+suffix
 reject(board,dict(plots,**{a:plots[b],b:plots[a]}))
 bad,n=re.subn(r"(?m)^X-?[0-9]+Y-?[0-9]+D03\\*\\n","",plots[b],count=1)
 assert n==1
 reject(board,dict(plots,**{b:bad}))
reject(board,dict(plots,**{"B.Mask":plots["B.Mask"].replace("TF.FilePolarity,Negative*","TF.FilePolarity,Positive*")}))
reject(board.replace("(setup (pad_to_mask_clearance 0))","(setup (pad_to_mask_clearance 0.01))"),plots)
if "(via " in board: reject(board,plots,"open")
for legacy in (lambda:audit_front_paste(board,plots["F.Paste"]),lambda:audit_mask(board,plots["B.Mask"],side="Bot",via_policy="tented")):
 try: legacy()
 except ValueError: pass
 else: raise AssertionError("Legacy audit accepted bottom placement")
full=dict(plots)
for index,layer in enumerate(("In1.Cu","In2.Cu"),2):
 found=[data for data in files if "TF.FileFunction,Copper,L"+str(index)+",Inr" in data]
 assert len(found)==1
 full[layer]=found[0]
drills=list(Path(sys.argv[2]).glob("*.drl"))
assert len(drills)==(1 if "(via " in board else 0),drills
drill=drills[0].read_text(encoding="ascii") if drills else None
checked=audit_full_stack(board,full,drill,via_policy="tented")
def reject_full(p,d):
 try: audit_full_stack(board,p,d,via_policy="tented")
 except ValueError: return
 raise AssertionError("Accepted invalid full stack")
reject_full(dict(plots),drill)
reject_full(dict(full,**{"In1.Cu":full["In2.Cu"],"In2.Cu":full["In1.Cu"]}),drill)
if drill is not None:
 reject_full(full,None)
 bad,n=re.subn(r"(?m)^X[^\\n]+Y[^\\n]+\\n","",drill,count=1)
 assert n==1
 reject_full(full,bad)
 bad,n=re.subn(r"(?m)^X-?[0-9]+Y-?[0-9]+D03\\*\\n","",full["In2.Cu"],count=1)
 assert n==1
 reject_full(dict(full,**{"In2.Cu":bad}),drill)
result["full"]=checked
print(json.dumps(result))
`,board,outerPlots],{encoding:"utf8",timeout:60000}));
      assert.deepEqual(stack.copper,audited.layers);
      for(const [prefix,count] of [["F",bothBottom?0:2],["B",bothBottom?4:2]]){
        assert.equal(stack.mask[prefix+".Mask"].padOpenings,count);
        assert.equal(stack.mask[prefix+".Mask"].viaOpenings,0);
        assert.equal(stack.paste[prefix+".Paste"].padFlashes,count);
      }
      assert.equal(stack.orderReady,false);
      assert.equal(stack.full.orderReady,false);
      assert.deepEqual(stack.full.innerCopper["In1.Cu"],{tracks:throughInner?2:0,viaFlashes:viaCount});
      assert.deepEqual(stack.full.innerCopper["In2.Cu"],{tracks:0,viaFlashes:viaCount});
      assert.equal(stack.full.drill.platedViaHoles,viaCount);
      // Generate a complete, atomic review package through the new CLI.
      const rules=board.replace(/\.kicad_pcb$/,".kicad_dru"),review=board+"-verified-review";
      writeFileSync(rules,referenceReviewRules);
      const boardHash=createHash("sha256").update(readFileSync(board)).digest("hex");
      const rulesHash=createHash("sha256").update(readFileSync(rules)).digest("hex");
      const args=["-m","scripts.detached_review_plot",board,rules,review];
      const bundle=JSON.parse(execFileSync("python3",args,{encoding:"utf8",timeout:180000}));
      assert.deepEqual(read(join(review,"manifest.json")),bundle);
      assert.deepEqual(bundle.stackParity,stack.full);
      assert.equal(Object.keys(bundle.layers).length,11);
      assert.equal(bundle.outlineParity.segments,4);
      assert.equal(bundle.independentDrcExecuted,true);
      assert.equal(bundle.sourceModelParityVerified,false);
      assert.equal(bundle.assemblyVerified,false);
      assert.equal(bundle.orderReady,false);
      assert.equal(bundle.inputSha256.board,boardHash);
      assert.equal(bundle.inputSha256.rules,rulesHash);
      assert.equal(createHash("sha256").update(readFileSync(board)).digest("hex"),boardHash);
      assert.equal(createHash("sha256").update(readFileSync(rules)).digest("hex"),rulesHash);
      assert.equal(createHash("sha256").update(readFileSync(join(review,"drc.json"))).digest("hex"),bundle.drcSha256);
      for(const [name,digest] of Object.entries(bundle.files))
        assert.equal(createHash("sha256").update(readFileSync(join(review,"plots",name))).digest("hex"),digest);
      assert.ok(existsSync(join(review,"DO_NOT_ORDER.txt")));
      // End-to-end native model -> registered footprints -> independent review.
      assert.equal(validateDetachedSideProject(p,catalog),p);
      assert.throws(()=>validateProject(p,catalog,true),/component side/);
      const model=board+"-model.json",modelReview=board+"-model-review";
      writeFileSync(model,JSON.stringify(p));
      const modelArgs=["scripts/detached-model-review.mjs","dist/catalog.json",model,fp,modelReview,"--audit-model-gerbers"];
      const provenance=JSON.parse(execFileSync("node",modelArgs,{encoding:"utf8",timeout:200000}));
      assert.deepEqual(read(join(modelReview,"model-provenance.json")),provenance);
      assert.equal(provenance.orderReady,false);
      assert.equal(provenance.sourceModelParityVerified,false);
      assert.equal(provenance.modelGerberGeometryVerified,true);
      const modelAuditFile=join(modelReview,"model-gerber-audit.json"),modelAudit=read(modelAuditFile);
      assert.equal(provenance.modelGerberAuditSha256,createHash("sha256").update(readFileSync(modelAuditFile)).digest("hex"));
      assert.equal(modelAudit.modelSha256,provenance.inputs["model.json"]);
      assert.equal(modelAudit.footprintsSha256,provenance.inputs["footprints.json"]);
      assert.equal(modelAudit.boardSha256,boardHash);
      assert.equal(modelAudit.reviewManifestSha256,provenance.reviewManifestSha256);
      assert.equal(modelAudit.audit.frontPasteGeometry.padFlashes,bothBottom?0:2);
      assert.equal(modelAudit.audit.backPasteGeometry.padFlashes,bothBottom?4:2);
      assert.equal(modelAudit.audit.layers["In1.Cu"].viaFlashes,viaCount);
      assert.equal(modelAudit.audit.outlineGeometryVerified,true);
      assert.equal(provenance.modelDrillInventoryVerified,true);
      assert.equal(modelAudit.modelDrillInventoryVerified,true);
      const drillParity=modelAudit.audit.modelDrillParity;
      assert.equal(drillParity.platedViaHoles,viaCount);
      assert.equal(drillParity.noDrillFileEmitted,viaCount===0);
      assert.equal(drillParity.resolutionMm,viaCount ? .001 : null);
      assert.equal(drillParity.orderReady,false);
      assert.equal(drillParity.platingQualified,false);
      // Hold actual drill bytes fixed, mutate only independent model
      // expectations. The serialized-board audit alone cannot catch this.
      const expectedVias=detachedGerberPreview(p,parts).vias;
      assert.equal(expectedVias.length,viaCount);
      execFileSync("python3",["-c",`import json,sys
from pathlib import Path
from scripts.drill_audit import audit_detached_model_via_drills as audit
vias=json.load(sys.stdin)
files=list(Path(sys.argv[1]).iterdir())
drills=[p for p in files if p.suffix.lower()==".drl"]
assert audit(files,vias)["platedViaHoles"]==len(vias)
def reject(paths,rows):
    try: audit(paths,rows)
    except ValueError: return
    raise AssertionError("Accepted invalid detached model drill inventory")
if vias:
    reject([],vias)
    reject(files,[])
    reject(files,vias[1:])
    reject(files,[dict(vias[0],x=vias[0]["x"]+.01),*vias[1:]])
    reject(files,[dict(vias[0],y=vias[0]["y"]+.01),*vias[1:]])
    reject(files,[dict(vias[0],drill=vias[0]["drill"]-.01),*vias[1:]])
    reject(files+drills,vias)
else:
    reject(files,[{"x":0,"y":0,"diameter":.6,"drill":.3,"net":"test"}])
`,join(modelReview,"plots")],{input:JSON.stringify(expectedVias),timeout:30000});
      assert.equal(provenance.modelNetAssignmentsVerified,true);
      assert.equal(modelAudit.modelNetAssignmentsVerified,true);
      const expected=detachedGerberPreview(p,parts);
      const segmentNets=(p.routes??[]).flatMap(route=>
        routeCopper(p,{parts},route,{allowBottom:true}).segments.map(()=>route.net));
      const netParity=modelAudit.audit.modelNetParity;
      assert.deepEqual(netParity,{nets:p.nets.length,pads:expected.pads.length,
        unassignedPads:expected.pads.filter(pad=>!p.nets.some(n=>n.pins.some(pin=>pin.ref===pad.ref&&pin.pin===pad.pin))).length,
        tracks:expected.segments.length,vias:expected.vias.length,
        serializedNetAssignmentsVerified:true,gerberNetAttributesVerified:false,orderReady:false});
      // Hold actual board bytes fixed while changing expected source assignments;
      // geometry-only Gerber comparison would still pass.
      execFileSync("python3",["-c",`import json,sys,copy
from pathlib import Path
from scripts.detached_net_audit import audit_detached_net_assignments as audit
data=json.load(sys.stdin)
source=Path(sys.argv[1]).read_text()
model,preview,nets=data["model"],data["preview"],data["segmentNets"]
assert audit(source,model,preview,nets)["serializedNetAssignmentsVerified"]
def reject(m,p,n):
    try: audit(source,m,p,n)
    except ValueError: return
    raise AssertionError("Accepted invalid source net inventory")
bad=copy.deepcopy(model)
owner=next(n for n in bad["nets"] if n["pins"])
owner["pins"].pop()
reject(bad,preview,nets)
bad=copy.deepcopy(preview)
bad["pads"][0]["x"]+=.01
reject(model,bad,nets)
if nets:
    reject(model,preview,nets[:-1])
    reject(model,preview,["not-a-net",*nets[1:]])
if len(model["nets"])>1 and nets:
    other=next(n["name"] for n in model["nets"] if n["name"]!=nets[0])
    reject(model,preview,[other,*nets[1:]])
if preview["vias"]:
    bad=copy.deepcopy(preview)
    bad["vias"][0]["net"]="not-a-net"
    reject(model,bad,nets)
`,join(modelReview,"reference-4layer.kicad_pcb")],{input:JSON.stringify({model:p,preview:expected,segmentNets}),timeout:30000});
      assert.equal(modelAudit.orderReady,false);
      assert.equal(modelAudit.assemblyVerified,false);
      assert.deepEqual(read(join(modelReview,"model.json")),p);
      assert.equal(provenance.inputs["reference-4layer.kicad_pcb"],boardHash);
      assert.deepEqual(read(model),p);
      for(const [name,digest] of Object.entries(provenance.inputs))
        assert.equal(createHash("sha256").update(readFileSync(join(modelReview,name))).digest("hex"),digest);
      assert.equal(provenance.reviewManifestSha256,createHash("sha256").update(readFileSync(join(modelReview,"manifest.json"))).digest("hex"));
      assert.deepEqual(read(join(modelReview,"manifest.json")).stackParity,stack.full);
      assert.throws(()=>execFileSync("node",modelArgs,{stdio:"pipe",timeout:200000}));
      // Independent KiCad POS, not a centroid or JLCPCB orientation qualification.
      const auditPositions=()=>JSON.parse(execFileSync("node",["scripts/detached-assembly-audit.mjs",modelReview],{encoding:"utf8",timeout:100000}));
      const positionAudit=auditPositions();
      assert.equal(positionAudit.anchorParity,true);
      assert.equal(positionAudit.modelAngleParity,true);
      assert.equal(positionAudit.assemblyVerified,false);
      assert.equal(positionAudit.orderReady,false);
      assert.equal(positionAudit.revisionSha256,provenance.inputs["model.json"]);
      assert.equal(positionAudit.boardSha256,boardHash);
      assert.equal(positionAudit.placements.length,p.components.length);
      for(const a of positionAudit.placements){
        const c=p.components.find(c=>c.ref===a.ref);
        assert.equal(a.side,c.pcb.side==="bottom"?"Bottom":"Top");
        assert.equal(a.modelRotationDeg,c.pcb.rotation);
        assert.equal(a.kiCadXmm,100+c.pcb.x);
        assert.equal(a.kiCadYmm,c.pcb.y-100);
      }
      if(mode==="mixed"){
        // Synthetic corrections exercise the real KiCad audit + correction CLI;
        // they are not evidence about the actual registered parts.
        const corrections={format:"pcbwb-detached-assembly-correction-input",version:1,
          revisionSha256:positionAudit.revisionSha256,boardSha256:positionAudit.boardSha256,
          placements:p.components.map(c=>{
            const part=catalog.parts.find(q=>q.lcsc===c.lcsc);
            return {ref:c.ref,lcsc:c.lcsc,manufacturerPart:part.manufacturerPart,package:part.package,
              side:c.pcb.side==="bottom"?"Bottom":"Top",offsetXmm:.1,offsetYmm:.2,
              angleOffsetDeg:c.pcb.side==="bottom"?45:-90,
              datumSource:"synthetic CI fixture only",orientationSource:"synthetic CI fixture only"};
          })};
        const correctionFile=board+"-synthetic-corrections.json";
        const templateArgs=["-m","scripts.workspace_assembly_candidate","--detached-template",modelReview];
        const template=JSON.parse(execFileSync("python3",templateArgs,{encoding:"utf8",timeout:150000}));
        assert.equal(template.format,corrections.format);
        assert.equal(template.revisionSha256,corrections.revisionSha256);
        assert.equal(template.boardSha256,corrections.boardSha256);
        assert.equal(template.placements.length,corrections.placements.length);
        for(const row of template.placements){
          const expected=corrections.placements.find(q=>q.ref===row.ref);
          for(const key of ["lcsc","manufacturerPart","package","side"])assert.equal(row[key],expected[key]);
          for(const key of ["offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"])assert.equal(row[key],null);
        }
        writeFileSync(correctionFile,JSON.stringify(template));
        assert.throws(()=>execFileSync("python3",["-m","scripts.workspace_assembly_candidate","--detached",modelReview,correctionFile],{stdio:"pipe",timeout:150000}));
        // Reuse only explicit synthetic entries for the exact audited footprint snapshot.
        const entries=new Map();
        for(const {ref,...entry} of corrections.placements)
          entries.set(JSON.stringify([entry.lcsc,entry.manufacturerPart,entry.package,entry.side]),entry);
        const evidenceCatalog={format:"pcbwb-detached-assembly-evidence-catalog",version:1,
          footprintsSha256:positionAudit.footprintsSha256,entries:[...entries.values()]};
        const catalogFile=board+"-synthetic-evidence-catalog.json";
        writeFileSync(catalogFile,JSON.stringify(evidenceCatalog));
        const catalogArgs=["-m","scripts.workspace_assembly_candidate","--detached-catalog",modelReview,catalogFile];
        const filled=JSON.parse(execFileSync("python3",catalogArgs,{encoding:"utf8",timeout:150000}));
        assert.deepEqual(filled,{...corrections,placements:[...corrections.placements].sort((a,b)=>a.ref<b.ref?-1:a.ref>b.ref?1:0)});
        writeFileSync(correctionFile,JSON.stringify(filled));
        const correctionArgs=["-m","scripts.workspace_assembly_candidate","--detached",modelReview,correctionFile];
        const candidate=JSON.parse(execFileSync("python3",correctionArgs,{encoding:"utf8",timeout:150000}));
        assert.equal(candidate.format,"pcbwb-detached-assembly-correction-review");
        for(const key of ["sourceAuthenticated","centroidVerified","rotationVerified","assemblyVerified","orderReady"])
          assert.equal(candidate[key],false);
        assert.equal(candidate.correctionSha256,createHash("sha256").update(readFileSync(correctionFile)).digest("hex"));
        assert.equal(candidate.placements.length,p.components.length);
        for(const row of candidate.placements){
          const c=p.components.find(q=>q.ref===row.ref),angle=c.pcb.rotation*Math.PI/180;
          const dx=c.pcb.side==="bottom"?-.1:.1,dy=.2;
          assert.ok(Math.abs(row.candidateXmm-(100+c.pcb.x+dx*Math.cos(angle)-dy*Math.sin(angle)))<1e-6);
          assert.ok(Math.abs(row.candidateYmm-(c.pcb.y-100+dx*Math.sin(angle)+dy*Math.cos(angle)))<1e-6);
          assert.equal(row.side,c.pcb.side==="bottom"?"Bottom":"Top");
          assert.equal(row.candidateRotationDeg,(c.pcb.rotation+(row.side==="Bottom"?45:-90)+360)%360);
        }
        for(const [name,digest] of Object.entries(provenance.inputs))
          assert.equal(createHash("sha256").update(readFileSync(join(modelReview,name))).digest("hex"),digest);
        writeFileSync(correctionFile,JSON.stringify({...corrections,revisionSha256:"0".repeat(64)}));
        assert.throws(()=>execFileSync("python3",correctionArgs,{stdio:"pipe",timeout:150000}));
        const modelPath=join(modelReview,"model.json"),original=readFileSync(modelPath);
        writeFileSync(modelPath,Buffer.concat([original,Buffer.from(" ")]));
        assert.throws(auditPositions,/Detached input hash mismatch/);
        writeFileSync(modelPath,original);
      }
      // Real HTTP path: registered RR/RC mixed-side boards, same origin and raw input binding.
      if(mode==="mixed"){
        execFileSync("python3",["-c",`import hashlib,io,json,sys,threading,zipfile
from pathlib import Path
from http.server import HTTPServer
from urllib.request import Request,urlopen
from urllib.error import HTTPError
from scripts.manufacturing_server import ROOT,DETACHED_PLOT_API,DETACHED_MODEL_PLOT_API,make_handler,validate_detached_model_audit,Rejected
from tempfile import TemporaryDirectory
source=Path(sys.argv[1]).read_bytes()
with HTTPServer(("127.0.0.1",0),make_handler("http://unused",ROOT/"dist")) as server:
 origin="http://127.0.0.1:"+str(server.server_port)
 server.RequestHandlerClass=make_handler(origin,ROOT/"dist")
 thread=threading.Thread(target=server.serve_forever,daemon=True)
 thread.start()
 try:
  endpoint=origin+DETACHED_PLOT_API
  with urlopen(endpoint,timeout=5) as response:
   info=json.load(response)
   assert info=={"service":"pcbwb-detached-side-plots-v1","orderReady":False,"copperLayers":4,"assemblyVerified":False,"assemblyAnchorAudit":True}
  def submit(body,request_origin=origin):
   return urlopen(Request(endpoint,body,{"Origin":request_origin,"Content-Type":"application/json"}),timeout=200)
  with submit(source) as response:
   data=response.read()
   assert response.headers["Content-Type"]=="application/zip"
   assert response.headers["X-PCBWB-Source-SHA256"]==hashlib.sha256(source).hexdigest()
   assert response.headers["X-PCBWB-Bundle-SHA256"]==hashlib.sha256(data).hexdigest()
  with zipfile.ZipFile(io.BytesIO(data)) as z:
   assert z.testzip() is None and z.read("source-project.json")==source
   report=json.loads(z.read("review/manifest.json"))
   assert report["independentDrcExecuted"] is True and report["orderReady"] is False
   assert report["assemblyVerified"] is False and len(report["layers"])==11
   assert json.loads(z.read("review/model.json"))==json.loads(source)
   assert "review/DO_NOT_ORDER.txt" in z.namelist()
   audit=json.loads(z.read("assembly-review/anchor-audit.json"))
   assert audit["anchorParity"] is True and audit["modelAngleParity"] is True
   assert audit["assemblyVerified"] is False and audit["orderReady"] is False
   assert audit["centroidVerified"] is False and audit["rotationVerified"] is False
   for key,name in {"revisionSha256":"review/model.json",
                    "boardSha256":"review/reference-4layer.kicad_pcb",
                    "catalogSha256":"review/catalog.json",
                    "footprintsSha256":"review/footprints.json",
                    "modelProvenanceSha256":"review/model-provenance.json",
                    "reviewManifestSha256":"review/manifest.json",
                    "reviewPartsSha256":"assembly-review/review-parts.csv",
                    "placementSha256":"assembly-review/review-placement.csv"}.items():
    assert hashlib.sha256(z.read(name)).hexdigest()==audit[key]
   assert len(audit["placements"])==len(json.loads(source)["components"])
   assert {p["side"] for p in audit["placements"]}=={"Top","Bottom"}
   for name,digest in report["files"].items():
    assert hashlib.sha256(z.read("review/plots/"+name)).hexdigest()==digest
  endpoint=origin+DETACHED_MODEL_PLOT_API
  with urlopen(endpoint,timeout=5) as response:
   info=json.load(response)
   assert info["service"]=="pcbwb-detached-model-plots-v1" and info["modelGerberAudit"] is True
  with submit(source) as response:
   data=response.read()
   assert response.headers["X-PCBWB-Source-SHA256"]==hashlib.sha256(source).hexdigest()
   assert response.headers["X-PCBWB-Bundle-SHA256"]==hashlib.sha256(data).hexdigest()
  Path(sys.argv[1]+"-hosted-model.zip").write_bytes(data)
  with zipfile.ZipFile(io.BytesIO(data)) as z, TemporaryDirectory() as temp:
   assert z.testzip() is None and z.read("source-project.json")==source
   root=Path(temp)
   for name in ("model.json","footprints.json","reference-4layer.kicad_pcb","manifest.json","model-gerber-audit.json","model-provenance.json"):
    (root/name).write_bytes(z.read("review/"+name))
   provenance=json.loads((root/"model-provenance.json").read_bytes())
   validate_detached_model_audit(root,provenance)
   report=json.loads((root/"model-gerber-audit.json").read_bytes())
   assert report["modelNetAssignmentsVerified"] is True and report["modelDrillInventoryVerified"] is True
   assert report["modelGerberGeometryVerified"] is True and report["orderReady"] is False
   report["orderReady"]=True
   (root/"model-gerber-audit.json").write_text(json.dumps(report))
   provenance["modelGerberAuditSha256"]=hashlib.sha256((root/"model-gerber-audit.json").read_bytes()).hexdigest()
   try:
    validate_detached_model_audit(root,provenance)
    raise AssertionError("Promoted audit accepted")
   except Rejected:
    pass
  for body,request_origin,status in [(source,"https://foreign.invalid",403),(b"{}",origin,422),(json.dumps(dict(json.loads(source),routes=[])).encode(),origin,422)]:
   try:
    submit(body,request_origin).close()
    raise AssertionError("Invalid request accepted")
   except HTTPError as e:
    assert e.code==status,(e.code,e.read())
 finally:
  server.shutdown()
  thread.join()
`,model],{timeout:400000,stdio:"pipe"});
        const delivered=new Uint8Array(readFileSync(model+"-hosted-model.zip"));
        const request=new Uint8Array(readFileSync(model));
        const summary=await hostedDetachedModelPlotSummary(delivered,request);
        assert.equal(summary.layers,11);
        assert.equal(summary.orderReady,false);
        await assert.rejects(()=>hostedDetachedModelPlotSummary(delivered,strToU8("{}")));
        const changed=unzipSync(delivered),plot=Object.keys(changed).find(n=>n.startsWith("review/plots/"));
        changed[plot][0]^=1;
        await assert.rejects(()=>hostedDetachedModelPlotSummary(zipSync(changed),request));
        const extra=unzipSync(delivered);extra["unexpected.txt"]=strToU8("extra");
        await assert.rejects(()=>hostedDetachedModelPlotSummary(zipSync(extra),request));
        const absent=unzipSync(delivered);delete absent["review/model-gerber-audit.json"];
        await assert.rejects(()=>hostedDetachedModelPlotSummary(zipSync(absent),request));
        const promoted=unzipSync(delivered),parse=n=>JSON.parse(new TextDecoder().decode(promoted[n]));
        const auditName="review/model-gerber-audit.json",provName="review/model-provenance.json",anchorName="assembly-review/anchor-audit.json";
        const report=parse(auditName);report.orderReady=true;
        promoted[auditName]=strToU8(JSON.stringify(report));
        const provenance=parse(provName);
        provenance.modelGerberAuditSha256=createHash("sha256").update(promoted[auditName]).digest("hex");
        promoted[provName]=strToU8(JSON.stringify(provenance));
        const anchor=parse(anchorName);
        anchor.modelProvenanceSha256=createHash("sha256").update(promoted[provName]).digest("hex");
        promoted[anchorName]=strToU8(JSON.stringify(anchor));
        await assert.rejects(()=>hostedDetachedModelPlotSummary(zipSync(promoted),request));
      }
      if(label==="rr"&&mode==="mixed"){
        const wrong=structuredClone(p);wrong.routes[0].layer="bottom";
        const invalid=board+"-invalid.json",bad=board+"-invalid-model-review";
        for(const value of [wrong,{...p,board:{...p.board,width:0}},{...p,routes:[]}]){
          writeFileSync(invalid,JSON.stringify(value));
          assert.throws(()=>execFileSync("node",["scripts/detached-model-review.mjs","dist/catalog.json",invalid,fp,bad],{stdio:"pipe",timeout:200000}));
          assert.equal(existsSync(bad),false);
        }
      }

      assert.throws(()=>execFileSync("python3",args,{stdio:"pipe",timeout:180000}));
      if(label==="rr"&&mode==="mixed"){
        const broken=board+"-broken.kicad_pcb",bad=board+"-broken-review";
        writeFileSync(broken,pcb.replace(/^\(segment .*\n/gm,""));
        assert.throws(()=>execFileSync("python3",["-m","scripts.detached_review_plot",broken,rules,bad],{stdio:"pipe",timeout:180000}));
        assert.equal(existsSync(bad),false);
      }

      console.log(JSON.stringify({label,bothBottom,unconnected:report.unconnected_items.length,physicalFindings:0}));
    }
  }
  // Actual registered pad fixtures: route untouched nets, then independently
  // serialize and check connectivity/clearance in KiCad. No release approval.
  for(const [label,path] of [["auto-rr","tests/fixtures/obstacle-two-layer.json"],["auto-rc","projects/native-rc-manual/native.json"]]){
    const original=upgradeFourLayerProject(read(path),catalog);
    if(label==="auto-rc")original.routes=original.routes.slice(0,1);
    const input=join(dir,label+"-input.json"),out=join(dir,label),routed=join(dir,label+"-routed.json");
    writeFileSync(input,JSON.stringify(original));
    const candidate=JSON.parse(execFileSync("bun",["run","scripts/workspace-native-four-layer-route.mjs","dist/catalog.json",input,fp],{encoding:"utf8",timeout:60000}));
    assert.deepEqual(candidate.routes.slice(0,original.routes.length),original.routes);
    assert.equal(candidate.routes.length,original.nets.length);
    assert.deepEqual(read(input),original);
    if(label==="auto-rr")assert.ok(candidate.routes.at(-1).waypoints.some(p=>p.via?.toLayer==="inner1"));
    const source=readFileSync(input),digest=createHash("sha256").update(source).digest("hex");
    const routeResponse=JSON.parse(execFileSync("python3",["-c","import sys; from scripts.manufacturing_server import native_four_layer_route; sys.stdout.buffer.write(native_four_layer_route(sys.stdin.buffer.read()))"],{input:source,encoding:"utf8",timeout:180000}));
    const checked=inspectNativeRouteCandidate(original,routeResponse,digest,catalog,read(fp));
    assert.equal(checked.geometry.length,original.nets.length-original.routes.length);
    assert.equal(checked.project.routes.length,original.nets.length);
    for(const mutate of [
      q=>q.sourceSha256="0".repeat(64),
      q=>q.orderReady=true,
      q=>q.project.name="different",
      q=>q.project.routes[0].width+=.1,
      q=>q.project.routes.pop()
    ]){
      const bad=structuredClone(routeResponse);mutate(bad);
      assert.throws(()=>inspectNativeRouteCandidate(original,bad,digest,catalog,read(fp)));
    }
    writeFileSync(routed,JSON.stringify(checked.project));
    const m=JSON.parse(execFileSync("node",["scripts/workspace-native-four-layer-export.mjs","dist/catalog.json",routed,out,fp],{encoding:"utf8",timeout:60000}));
    assert.equal(m.orderReady,false);
    const reportPath=join(out,"drc.json");
    execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o",reportPath,join(out,"reference-4layer.kicad_pcb")],{timeout:60000});
    const report=read(reportPath);
    assert.equal(report.unconnected_items.length,0,label);
    assert.deepEqual(report.violations.filter(v=>physical.has(v.type)),[],label);
  }
  // Route around an existing top zone reservation, then independently refill
  // and audit the actual KiCad board. The zone must survive unchanged.
  for(const [label,path,bounds] of [
    ["zone-auto-rr","tests/fixtures/obstacle-two-layer.json",{xMin:-3.8,yMin:-1.5,xMax:-2.4,yMax:1.5}],
    ["zone-auto-rc","projects/native-rc-manual/native.json",{xMin:-2,yMin:-1.5,xMax:-.2,yMax:1.5}]
  ]){
    const p=upgradeFourLayerProject(read(path),catalog);
    p.routes=p.routes.slice(0,1);
    const z=editFourLayerProject(p,{type:"add-zone",net:p.routes[0].net,layer:"top",clearance:.3,bounds},catalog);
    const raw=JSON.stringify(z),digest=createHash("sha256").update(raw).digest("hex");
    const response=JSON.parse(execFileSync("python3",["-c","import sys; from scripts.manufacturing_server import native_four_layer_route; sys.stdout.buffer.write(native_four_layer_route(sys.stdin.buffer.read()))"],{input:raw,encoding:"utf8",timeout:180000}));
    const checked=inspectNativeRouteCandidate(z,response,digest,catalog,read(fp));
    assert.deepEqual(checked.project.zones,z.zones);
    assert.deepEqual(checked.project.routes.slice(0,z.routes.length),z.routes);
    assert.equal(checked.geometry.length,1);
    assert.equal(JSON.stringify(z),raw);
    const altered=structuredClone(response);
    altered.project.zones[0].clearance+=.1;
    assert.throws(()=>inspectNativeRouteCandidate(z,altered,digest,catalog,read(fp)));
    const input=join(dir,label+".json"),out=join(dir,label),filled=join(dir,label+"-filled");
    writeFileSync(input,JSON.stringify(checked.project));
    const manifest=JSON.parse(execFileSync("node",["scripts/workspace-native-four-layer-export.mjs","--zone-fill-input","dist/catalog.json",input,out,fp],{encoding:"utf8",timeout:60000}));
    assert.deepEqual(manifest.expectedZones,z.zones);
    const fill=JSON.parse(execFileSync("python3",["-m","scripts.native_zone_fill",out,filled],{encoding:"utf8",timeout:180000}));
    assert.equal(fill.orderReady,false);
    assert.equal(fill.zoneParity.length,1);
    assert.ok(fill.zoneParity[0].polygonAreaMm2>0);
  }
  // Multi-terminal regressions through the real hosted solver and independent KiCad.
  for(const [label,path] of [["multi-rr","tests/fixtures/obstacle-two-layer.json"],["multi-rc","projects/native-rc-manual/native.json"]]){
    const p=upgradeFourLayerProject(read(path),catalog), crossing=label==="multi-rr";
    p.board.height=20;
    p.components.push({...structuredClone(p.components[0]),ref:"R3",pcb:{x:0,y:crossing?7:0,rotation:0},schematic:{x:0,y:8,rotation:0}});
    if(crossing){
      p.nets[1].pins.push({ref:"R3",pin:"2"});
    }else{
      p.routes=[];
      p.nets[0].pins.push({ref:"R3",pin:"1"});
      p.nets[1].pins.push({ref:"R3",pin:"2"});
    }
    const before=JSON.stringify(p),digest=createHash("sha256").update(before).digest("hex");
    const invoke=source=>JSON.parse(execFileSync("python3",["-c","import sys; from scripts.manufacturing_server import native_four_layer_route; sys.stdout.buffer.write(native_four_layer_route(sys.stdin.buffer.read()))"],{input:source,encoding:"utf8",timeout:180000}));
    const response=invoke(before),checked=inspectNativeRouteCandidate(p,response,digest,catalog,read(fp));
    const expected=p.nets.reduce((sum,n)=>sum+n.pins.length-1,0);
    assert.equal(checked.project.routes.length,expected);
    assert.deepEqual(checked.project.routes.slice(0,p.routes.length),p.routes);
    assert.equal(JSON.stringify(p),before);
    if(crossing)assert.ok(checked.project.routes.slice(p.routes.length).some(r=>r.waypoints.some(w=>w.via?.toLayer==="inner1")));
    const bad=structuredClone(response);bad.project.routes.pop();
    assert.throws(()=>inspectNativeRouteCandidate(p,bad,digest,catalog,read(fp)));
    const partial=structuredClone(checked.project);partial.routes.pop();
    const partialSource=JSON.stringify(partial),partialDigest=createHash("sha256").update(partialSource).digest("hex");
    const partialResponse=invoke(partialSource),completed=inspectNativeRouteCandidate(partial,partialResponse,partialDigest,catalog,read(fp));
    assert.equal(completed.geometry.length,1);
    assert.deepEqual(completed.project.routes.slice(0,partial.routes.length),partial.routes);
    assert.equal(JSON.stringify(partial),partialSource);
    assert.throws(()=>invoke(JSON.stringify(completed.project)));
    const altered=structuredClone(partialResponse);altered.project.routes[0].width+=.1;
    assert.throws(()=>inspectNativeRouteCandidate(partial,altered,partialDigest,catalog,read(fp)));
    for(const [suffix,design] of [["",checked.project],["-completed",completed.project]]){
    const routed=join(dir,label+suffix+".json"),out=join(dir,label+suffix),drc=join(out,"drc.json");
    writeFileSync(routed,JSON.stringify(design));
    const m=JSON.parse(execFileSync("node",["scripts/workspace-native-four-layer-export.mjs","dist/catalog.json",routed,out,fp],{encoding:"utf8",timeout:60000}));
    assert.equal(m.orderReady,false);
    execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o",drc,join(out,"reference-4layer.kicad_pcb")],{timeout:60000});
    const report=read(drc);
    assert.equal(report.unconnected_items.length,0,label);
    assert.deepEqual(report.violations.filter(v=>physical.has(v.type)),[],label);
    }
  }
  for(const [label,source] of [["rr",fixture],["rc",read("projects/native-rc-manual/native.json")],["rr-bottom",fixture]]){
    const p=upgradeFourLayerProject(source,catalog);
    const waypoints=structuredClone(fixture.routes[0].waypoints);
    const bottom=label==="rr-bottom";
    waypoints[0].via.toLayer=bottom?"bottom":"inner1";
    waypoints[1].via={diameter:.8,drill:.4,toLayer:"inner2"};
    waypoints[2].via.toLayer="top";
    const q=editFourLayerProject(p,{type:"update-route",id:"T1",width:.25,waypoints},catalog);
    const input=join(dir,label+".json"),out=join(dir,label);
    writeFileSync(input,JSON.stringify(q));
    const args=["scripts/workspace-native-four-layer-export.mjs","dist/catalog.json",input,out,fp];
    const invoke=a=>JSON.parse(execFileSync("node",a,{encoding:"utf8",timeout:60000}));
    const m=invoke(args);
    const assemblyDir=join(dir,label+"-assembly");
    const assembly=invoke([args[0],"--assembly-review",args[1],args[2],assemblyDir,args[4]]);
    assert.equal(assembly.assemblyReview.count,q.components.length);
    assert.equal(assembly.orderReady,false);
    assert.equal(assembly.boardSha256,m.boardSha256);
    assert.equal(readFileSync(join(assemblyDir,"reference-4layer.kicad_pcb"),"utf8"),readFileSync(join(out,"reference-4layer.kicad_pcb"),"utf8"));
    const auditAssembly=()=>JSON.parse(execFileSync("python3",["-m","scripts.workspace_assembly_position",assemblyDir],{encoding:"utf8",timeout:60000}));
    const position=auditAssembly();
    assert.equal(position.reviewPartsCount,q.components.length);
    assert.equal(position.reviewPartsPlacementParity,true);
    assert.equal(position.anchorParity,true);
    assert.equal(position.modelAngleParity,true);
    assert.equal(position.assemblyVerified,false);
    assert.equal(position.orderReady,false);
    const bomPath=join(assemblyDir,"REVIEW_ONLY-parts.csv");
    const bom=readFileSync(bomPath,"utf8");
    writeFileSync(bomPath,bom+"\n");
    assert.throws(auditAssembly);
    writeFileSync(bomPath,bom);
    assert.deepEqual(read(input),q);
    assert.equal(m.vias,3);assert.equal(m.innerSegments,bottom?1:2);assert.equal(m.orderReady,false);
    const board=join(out,"reference-4layer.kicad_pcb"),drc=join(out,"drc.json"),pcb=readFileSync(board,"utf8");
    for(const layer of ["In1.Cu","In2.Cu"])assert.equal(pcb.split('(layer "'+layer+'")').length-1,bottom&&layer==="In1.Cu"?0:1);
    execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o",drc,board],{timeout:60000});
    const report=read(drc);
    assert.equal(report.unconnected_items.length,0,label);
    assert.deepEqual(report.violations.filter(v=>physical.has(v.type)),[],label);
    assert.deepEqual(read(input),q);
    // Separate fill input, never admitted to the ordinary plot or assembly path.
    if(!bottom){
      const zoneLayer=label==="rr"?"inner1":"inner2";
      const zoneSpec={type:"add-zone",net:q.routes[0].net,layer:zoneLayer,
        clearance:.3,bounds:{xMin:-8,yMin:-5,xMax:8,yMax:5}};
      const outerLayer=label==="rr"?"top":"bottom";
      const zoned=editFourLayerProject(editFourLayerProject(q,zoneSpec,catalog),{...zoneSpec,layer:outerLayer},catalog);
      const zi=join(dir,label+"-zone.json"), zo=join(dir,label+"-zone-input"), zf=join(dir,label+"-filled");
      writeFileSync(zi,JSON.stringify(zoned));
      assert.throws(()=>invoke([args[0],args[1],zi,zo,args[4]]));
      const zm=invoke([args[0],"--zone-fill-input",args[1],zi,zo,args[4]]);
      assert.equal(zm.format,"pcbwb-native-four-layer-zone-fill-input");
      assert.deepEqual(zm.expectedZones,zoned.zones);
      assert.throws(()=>execFileSync("python3",["-m","scripts.native_four_layer_plot",zo,zf],{timeout:60000}));
      assert.equal(existsSync(zf),false);
      const fill=()=>JSON.parse(execFileSync("python3",["-m","scripts.native_zone_fill",zo,zf],{encoding:"utf8",timeout:180000}));
      const filled=fill();
      assert.equal(filled.orderReady,false);
      assert.equal(filled.gerberVerified,false);
      assert.equal(filled.zoneParity.length,2);
      assert.deepEqual(filled.zoneParity.map(z=>z.layer).sort(),[zoneLayer==="inner1"?"In1.Cu":"In2.Cu",outerLayer==="top"?"F.Cu":"B.Cu"].sort());
      assert.ok(filled.zoneParity.every(z=>z.polygonAreaMm2>0));
      assert.ok(readFileSync(join(zf,"reference-4layer.kicad_pcb"),"utf8").includes("(filled_polygon"));
      const filledBoard=join(zf,"reference-4layer.kicad_pcb"), zonePlots=join(dir,label+"-zone-plots");
      execFileSync("kicad-cli",["pcb","export","gerbers","--layers","F.Cu,In1.Cu,In2.Cu,B.Cu",
        "-o",zonePlots+"/",filledBoard],{timeout:120000});
      const regionAudit=JSON.parse(execFileSync("python3",["-c",`import sys,json
from pathlib import Path
from scripts.zone_gerber_audit import audit_zone_layer,COPPER_TAGS
original=Path(sys.argv[1]).read_text()
filled=Path(sys.argv[2]).read_text()
result={}
for layer,tag in COPPER_TAGS.items():
    candidates=[p for p in Path(sys.argv[3]).iterdir() if p.suffix.lower() in (".gbr",".g1",".g2",".gtl",".gbl") and "TF.FileFunction,"+tag in p.read_text()]
    assert len(candidates)==1,(layer,candidates)
    text=candidates[0].read_text()
    result[layer]=audit_zone_layer(original,filled,text,layer)
    if result[layer]["regions"]:
        bad=text.replace("G36*","G36*\\n%LPC*%",1)
        try:
            audit_zone_layer(original,filled,bad,layer)
        except ValueError:
            pass
        else:
            raise AssertionError("Accepted clear region")
print(json.dumps(result))`,join(zo,"reference-4layer.kicad_pcb"),filledBoard,zonePlots],
      {encoding:"utf8",timeout:60000}));
      for(const layer of ["F.Cu","In1.Cu","In2.Cu","B.Cu"]){
        assert.equal(regionAudit[layer].regions,filled.zoneParity.find(z=>z.layer===layer)?.filledPolygons??0);
        assert.equal(regionAudit[layer].tracks,layer==="F.Cu"?3:layer==="B.Cu"?0:1);
        assert.equal(regionAudit[layer].viaFlashes,3);
        assert.equal(regionAudit[layer].orderReady,false);
      }
      assert.equal(regionAudit["F.Cu"].padFlashes,4);
      // Explicit full plot review must use freshly filled copper, not the original board.
      const zonePack=join(dir,label+"-zone-pack");
      const pack=()=>JSON.parse(execFileSync("python3",["-m","scripts.native_four_layer_plot","--zones",zo,zonePack],{encoding:"utf8",timeout:300000}));
      const reviewed=pack();
      assert.deepEqual(reviewed.zoneCopperParity,regionAudit);
      assert.deepEqual(reviewed.zoneParity,filled.zoneParity);
      assert.equal(reviewed.orderReady,false);
      assert.equal(reviewed.assemblyVerified,false);
      assert.equal(reviewed.stackupQualified,false);
      assert.equal(reviewed.drillParity.platedViaHoles,3);
      assert.equal(reviewed.frontPasteParity.padFlashes,4);
      assert.equal(reviewed.solderMaskParity.Top.padOpenings,4);
      assert.equal(reviewed.solderMaskParity.Bot.padOpenings,0);
      assert.equal(Object.keys(reviewed.layers).length,10);
      assert.deepEqual(Object.keys(reviewed.zoneFiles).sort(),["filled-4layer.kicad_pcb","zone-fill-drc.json","zone-fill-review.json"]);
      const {createHash}=await import("node:crypto");
      for(const [name,digest] of Object.entries(reviewed.zoneFiles))
        assert.equal(createHash("sha256").update(readFileSync(join(zonePack,name))).digest("hex"),digest);
      assert.throws(pack); // never overwrite an existing result
      const wrongPack=join(dir,label+"-wrong-zone-pack");
      assert.throws(()=>execFileSync("python3",["-m","scripts.native_four_layer_plot","--zones",out,wrongPack],{timeout:60000}));
      assert.equal(existsSync(wrongPack),false);
      const tamperedPack=join(dir,label+"-tampered-zone-pack");
      const originalZoneManifest=readFileSync(join(zo,"review-manifest.json"),"utf8");
      writeFileSync(join(zo,"review-manifest.json"),JSON.stringify({...zm,boardSha256:"0".repeat(64)}));
      assert.throws(()=>execFileSync("python3",["-m","scripts.native_four_layer_plot","--zones",zo,tamperedPack],{timeout:60000}));
      assert.equal(existsSync(tamperedPack),false);
      writeFileSync(join(zo,"review-manifest.json"),originalZoneManifest);
      // The hosted service must deliver only the verified filled plots and their source evidence.
      const hostedZone=JSON.parse(execFileSync("python3",["-c",`import sys,io,json,zipfile,tempfile,hashlib
from pathlib import Path
from scripts.manufacturing_server import native_four_layer_plots,validate_native_zone_delivery,validate_native_assembly_delivery,Rejected,NATIVE_ZONE_FILES
source=sys.stdin.buffer.read()
doc=json.loads(source)
with zipfile.ZipFile(io.BytesIO(native_four_layer_plots(source))) as z:
 assert z.read("source-project.json")==source
 assembly=json.loads(z.read("review/assembly-audit.json"))
 assert assembly["anchorParity"] is True and assembly["modelAngleParity"] is True
 assert assembly["reviewPartsPlacementParity"] is True and assembly["reviewPartsCount"]==len(doc["components"])
 assert assembly["assemblyVerified"] is False and assembly["orderReady"] is False
 assert assembly["filledBoardSha256"]==hashlib.sha256(z.read("review/filled-4layer.kicad_pcb")).hexdigest()
 for filename,key in (("REVIEW_ONLY-parts.csv","reviewPartsSha256"),("REVIEW_ONLY-placement.csv","placementSha256")):
  assert hashlib.sha256(z.read("reference/"+filename)).hexdigest()==assembly[key]
 report=json.loads(z.read("review/manifest.json"))
 assert report["orderReady"] is False and report["assemblyVerified"] is False
 assert set(report["zoneFiles"])==NATIVE_ZONE_FILES
 for name,digest in report["zoneFiles"].items():
  assert hashlib.sha256(z.read("review/"+name)).hexdigest()==digest
 for name,digest in report["files"].items():
  assert hashlib.sha256(z.read("review/plots/"+name)).hexdigest()==digest
 with tempfile.TemporaryDirectory() as root:
  p=Path(root)
  z.extractall(p)
  validate_native_zone_delivery(p/"reference",p/"review",report,doc)
  filled=p/"review"/"filled-4layer.kicad_pcb"
  validate_native_assembly_delivery(p/"reference",assembly,doc,filled)
  def rejected_assembly(a,d):
   try: validate_native_assembly_delivery(p/"reference",a,d,filled)
   except Rejected: return
   raise AssertionError("Invalid zoned assembly accepted")
  rejected_assembly(dict(assembly,filledBoardSha256="0"*64),doc)
  rejected_assembly(dict(assembly,assemblyVerified=True),doc)
  changed=json.loads(source)
  changed["components"][0]["pcb"]["x"]+=1
  rejected_assembly(assembly,changed)
  def rejected(r,d):
   try: validate_native_zone_delivery(p/"reference",p/"review",r,d)
   except Rejected: return
   raise AssertionError("Invalid zone delivery accepted")
  for name in NATIVE_ZONE_FILES:
   rejected(dict(report,zoneFiles={**report["zoneFiles"],name:"0"*64}),doc)
  changed=json.loads(source)
  changed["zones"][0]["clearance"]+=.1
  rejected(report,changed)
  for layer in report["zoneCopperParity"]:
   bad=json.loads(json.dumps(report))
   bad["zoneCopperParity"][layer]["regions"]+=1
   rejected(bad,doc)
  rejected(dict(report,zoneParity=[]),doc)
  fill=p/"review"/"zone-fill-review.json"
  fill.write_bytes(fill.read_bytes()+b" ")
  rejected(report,doc)
 print(json.dumps(report))
`],{input:JSON.stringify(zoned),encoding:"utf8",timeout:240000}));
      assert.deepEqual(hostedZone.zoneCopperParity,reviewed.zoneCopperParity);
      assert.deepEqual(hostedZone.zoneParity,reviewed.zoneParity);
      assert.throws(fill);
      assert.deepEqual(read(zi),zoned);
    }
    // Separate native design with real model-owned silkscreen strokes on both sides.
    let silk=q;
    const silkLines=[
      {layer:"bottom",width:.3,from:{x:5,y:-3},to:{x:7,y:-2}},
      ...(bottom?[]:[
        {layer:"top",width:.2,from:{x:-7,y:-3},to:{x:-5,y:-2}},
        {layer:"top",width:.25,from:{x:-7,y:2},to:{x:-5,y:2}},
      ]),
    ];
    for(const line of silkLines)silk=editFourLayerProject(silk,{type:"add-silk-line",...line},catalog);
    const silkInput=join(dir,label+"-silk.json"),silkOut=join(dir,label+"-silk");
    writeFileSync(silkInput,JSON.stringify(silk));
    invoke([args[0],args[1],silkInput,silkOut,args[4]]);
    const silkBoard=join(silkOut,"reference-4layer.kicad_pcb"),silkPlots=join(dir,label+"-silk-plots");
    execFileSync("kicad-cli",["pcb","export","gerbers","--layers","F.SilkS,B.SilkS","--exclude-refdes","--exclude-value","-o",silkPlots+"/",silkBoard],{timeout:120000});
    const silkReport=JSON.parse(execFileSync("python3",["-c",`import sys,json
from pathlib import Path
from scripts.silkscreen_audit import audit_silkscreen
board=Path(sys.argv[1]).read_text()
result={}
for side in ("Top","Bot"):
    plots=[p for p in Path(sys.argv[2]).iterdir() if p.suffix.lower() in (".gbr",".gto",".gbo") and "TF.FileFunction,Legend,"+side+"*" in p.read_text()]
    assert len(plots)==1, side
    result[side]=audit_silkscreen(board,plots[0].read_text(),side=side)
print(json.dumps(result))`,silkBoard,silkPlots],{encoding:"utf8",timeout:60000}));
    for(const side of ["Top","Bot"])assert.deepEqual(silkReport[side],{side,strokes:side==="Top"?(bottom?0:2):1,silkQualified:false,orderReady:false});
    const silkPack=JSON.parse(execFileSync("python3",["-m","scripts.native_four_layer_plot",silkOut,join(dir,label+"-silk-pack")],{encoding:"utf8",timeout:180000}));
    assert.deepEqual(silkPack.silkscreenParity,silkReport);
    assert.deepEqual(read(silkInput),silk);
    assert.deepEqual(read(input),q);
    const plotDir=join(dir,label+"-plots");
    const plotted=JSON.parse(execFileSync("python3",["-m","scripts.native_four_layer_plot",out,plotDir],{encoding:"utf8",timeout:180000}));
    assert.deepEqual(Object.keys(plotted.layers).sort(),["B.Cu","B.Mask","B.SilkS","Edge.Cuts","F.Cu","F.Mask","F.Paste","F.SilkS","In1.Cu","In2.Cu"]);
    assert.equal(plotted.drillParity.platedViaHoles,3);
    for(const layer of ["In1.Cu","In2.Cu"])assert.deepEqual(plotted.innerCopperParity[layer],{tracks:bottom&&layer==="In1.Cu"?0:1,viaFlashes:3});
    assert.deepEqual(plotted.bottomCopperParity,{tracks:bottom?1:0,viaFlashes:3});
    // Independent CLI and mandatory export gate must agree.
    const topAudit=JSON.parse(execFileSync("python3",["-m","scripts.top_copper_audit",board,join(plotDir,"plots",plotted.layers["F.Cu"].file)],{encoding:"utf8",timeout:60000}));
    assert.equal(topAudit.viaFlashes,3);
    assert.equal(topAudit.padFlashes,4);
    assert.equal(topAudit.tracks,3);
    assert.deepEqual(plotted.topCopperParity,topAudit);
    // Zero-margin front paste is independently compared to pad geometry only.
    const verifyPaste=(sourceBoard,suffix)=>{
      const pasteDir=join(dir,label+"-"+suffix+"-paste");
      execFileSync("kicad-cli",["pcb","export","gerbers","--layers","F.Paste","-o",pasteDir+"/",sourceBoard],{timeout:120000});
      const result=JSON.parse(execFileSync("python3",["-c",`import sys,json
from pathlib import Path
from scripts.front_paste_audit import audit_front_paste
p=Path(sys.argv[2])
files=list(p.glob("*.gtp"))+list(p.glob("*.gbr"))
assert len(files)==1,files
print(json.dumps(audit_front_paste(Path(sys.argv[1]).read_text(),files[0].read_text())))`,sourceBoard,pasteDir],{encoding:"utf8",timeout:60000}));
      assert.deepEqual(result,{padFlashes:topAudit.padFlashes,pasteExpansionMm:0,stencilQualified:false,orderReady:false});
    };
    verifyPaste(board,"native");
    // Standalone mask geometry check. The native zero-margin reference
    // board has no via overrides; require KiCad's default both-side tenting.
    const verifyMask=(sourceBoard,suffix)=>{
      const maskDir=join(dir,label+"-"+suffix+"-mask");
      execFileSync("kicad-cli",["pcb","export","gerbers","--layers","F.Mask,B.Mask","-o",maskDir+"/",sourceBoard],{timeout:120000});
      const result=JSON.parse(execFileSync("python3",["-c",`import sys,json
from pathlib import Path
from scripts.solder_mask_audit import audit_mask
p=Path(sys.argv[2])
board=Path(sys.argv[1]).read_text()
out={}
for side,ext in (("Top","*.gts"),("Bot","*.gbs")):
    files=list(p.glob(ext))
    if not files:
        files=[f for f in p.glob("*.gbr") if "TF.FileFunction,Soldermask,"+side+"*" in f.read_text()]
    assert len(files)==1,(side,files)
    out[side]=audit_mask(board,files[0].read_text(),side=side,via_policy="tented")
print(json.dumps(out))`,sourceBoard,maskDir],{encoding:"utf8",timeout:60000}));
      for(const side of ["Top","Bot"])assert.deepEqual(result[side],{side,padOpenings:side==="Top"?topAudit.padFlashes:0,viaOpenings:0,viaPolicy:"tented",maskExpansionMm:0,maskQualified:false,orderReady:false});
    };
    verifyMask(board,"native");
    assert.equal(m.maskViaPolicy,"tented");
    for(const [side,layer] of [["Top","F.Mask"],["Bot","B.Mask"]]){
      const mask=JSON.parse(execFileSync("python3",["-m","scripts.solder_mask_audit",board,join(plotDir,"plots",plotted.layers[layer].file),"--side",side,"--via-policy","tented"],{encoding:"utf8",timeout:60000}));
      assert.deepEqual(mask,{side,padOpenings:side==="Top"?topAudit.padFlashes:0,viaOpenings:0,viaPolicy:"tented",maskExpansionMm:0,maskQualified:false,orderReady:false});
      assert.deepEqual(plotted.solderMaskParity[side],mask);
    }
    const packagedPaste=JSON.parse(execFileSync("python3",["-m","scripts.front_paste_audit",board,join(plotDir,"plots",plotted.layers["F.Paste"].file)],{encoding:"utf8",timeout:60000}));
    assert.deepEqual(packagedPaste,{padFlashes:topAudit.padFlashes,pasteExpansionMm:0,stencilQualified:false,orderReady:false});
    assert.deepEqual(plotted.frontPasteParity,packagedPaste);
    // Real KiCad plot of a separate rounded-pad coupon derived from RR/RC.
    if(label==="rr" || label==="rc"){
      const rounded=pcb.replace(/(\(pad "[^"]+" smd )rect(.*?\(layers "F.Cu" "F.Paste" "F.Mask"\))/,
        "$1roundrect$2 (roundrect_rratio 0.25)");
      assert.notEqual(rounded,pcb,"registered rectangular pad required");
      const roundBoard=join(dir,label+"-round.kicad_pcb"), roundPlots=join(dir,label+"-round-plots");
      writeFileSync(roundBoard,rounded);
      execFileSync("kicad-cli",["pcb","export","gerbers","--layers","F.Cu","-o",roundPlots+"/",roundBoard],{timeout:120000});
      const result=JSON.parse(execFileSync("python3",["-c",`import sys,json
from pathlib import Path
from scripts.top_copper_audit import audit_top_copper
p=Path(sys.argv[2])
files=list(p.glob("*.gtl"))+list(p.glob("*.gbr"))
assert len(files)==1,files
print(json.dumps(audit_top_copper(Path(sys.argv[1]).read_text(),files[0].read_text())))`,roundBoard,roundPlots],{encoding:"utf8",timeout:60000}));
      assert.deepEqual(result,topAudit);
      verifyPaste(roundBoard,"round");
      verifyMask(roundBoard,"round");
      // Explicit obround shape on a separate real KiCad coupon; use a
      // nonsquare size even if the registered pad happens to be square.
      const oval=pcb.replace(/(\(pad "[^"]+" smd )rect(.*?\(size )[\d.]+ [\d.]+(\) \(layers "F.Cu" "F.Paste" "F.Mask"\))/,
        (_match,a,b,c)=>a+"oval"+b+"1.2 0.6"+c);
      assert.notEqual(oval,pcb,"registered rectangular pad required");
      const ovalBoard=join(dir,label+"-oval.kicad_pcb"), ovalPlots=join(dir,label+"-oval-plots");
      writeFileSync(ovalBoard,oval);
      execFileSync("kicad-cli",["pcb","export","gerbers","--layers","F.Cu","-o",ovalPlots+"/",ovalBoard],{timeout:120000});
      const ovalResult=JSON.parse(execFileSync("python3",["-c",`import sys,json
from pathlib import Path
from scripts.top_copper_audit import audit_top_copper
files=list(Path(sys.argv[2]).glob("*.gtl"))+list(Path(sys.argv[2]).glob("*.gbr"))
assert len(files)==1,files
print(json.dumps(audit_top_copper(Path(sys.argv[1]).read_text(),files[0].read_text())))`,ovalBoard,ovalPlots],{encoding:"utf8",timeout:60000}));
      assert.deepEqual(ovalResult,topAudit);
      verifyPaste(ovalBoard,"oval");
      verifyMask(ovalBoard,"oval");
    }
    assert.equal(plotted.orderReady,false);
    assert.equal(plotted.outlineParity.segments,4);
    assert.equal(Number(plotted.outlineParity.widthMm),q.board.width);
    assert.equal(Number(plotted.outlineParity.heightMm),q.board.height);
    assert.ok(existsSync(join(plotDir,"DO_NOT_ORDER.txt")));
    assert.deepEqual(read(plotDir+"/manifest.json"),plotted);
    // Same two coupons through the hosted server's actual pipeline (no mocked engine).
    const hosted=execFileSync("python3",["-c",`import sys,io,json,zipfile
from scripts.manufacturing_server import native_four_layer_plots, Rejected
source=sys.stdin.buffer.read()
with zipfile.ZipFile(io.BytesIO(native_four_layer_plots(source))) as z:
 assert z.testzip() is None
 assert z.read("source-project.json")==source
 assert z.read("reference/reference-4layer.kicad_pcb")
 assert z.read("review/DO_NOT_ORDER.txt")
 import tempfile,pathlib
 from scripts.manufacturing_server import validate_native_assembly_delivery
 audit=json.loads(z.read("review/assembly-audit.json"))
 assert audit["anchorParity"] is True and audit["modelAngleParity"] is True
 assert audit["reviewPartsPlacementParity"] is True and audit["assemblyVerified"] is False
 assert audit["orderReady"] is False
 doc=json.loads(source)
 assert audit["reviewPartsCount"]==len(doc["components"])
 with tempfile.TemporaryDirectory() as name:
  ref=pathlib.Path(name)
  for entry in z.namelist():
   if entry.startswith("reference/"):
    (ref/pathlib.Path(entry).name).write_bytes(z.read(entry))
  validate_native_assembly_delivery(ref,audit,doc)
  def rejected(a,d):
   try: validate_native_assembly_delivery(ref,a,d)
   except Rejected: return
   raise AssertionError("Invalid assembly delivery accepted")
  for key in ("manifestSha256","boardSha256","placementSha256","reviewPartsSha256"):
   rejected(dict(audit,**{key:"0"*64}),doc)
  rejected(dict(audit,assemblyVerified=True),doc)
  rejected(dict(audit,placements=[]),doc)
  changed=json.loads(source)
  changed["components"][0]["pcb"]["x"]+=1
  rejected(audit,changed)
  changed=json.loads(source)
  changed["components"][0]["lcsc"]="C999999999"
  rejected(audit,changed)
  bom=ref/"REVIEW_ONLY-parts.csv"
  bom.write_bytes(bom.read_bytes()+bytes([10]))
  rejected(audit,doc)
 print(json.dumps(json.loads(z.read("review/manifest.json"))))
`],{input:JSON.stringify(q),encoding:"utf8",timeout:240000});
    const hostedReport=JSON.parse(hosted);
    assert.equal(hostedReport.orderReady,false);
    assert.equal(hostedReport.drillParity.platedViaHoles,3);
    assert.deepEqual(hostedReport.innerCopperParity,plotted.innerCopperParity);
    assert.deepEqual(hostedReport.outlineParity,plotted.outlineParity);
    assert.deepEqual(hostedReport.bottomCopperParity,plotted.bottomCopperParity);
    assert.deepEqual(hostedReport.topCopperParity,plotted.topCopperParity);
    assert.deepEqual(hostedReport.frontPasteParity,plotted.frontPasteParity);
    assert.deepEqual(hostedReport.solderMaskParity,plotted.solderMaskParity);
    assert.deepEqual(hostedReport.silkscreenParity,plotted.silkscreenParity);
    const hostedSilk=JSON.parse(execFileSync("python3",["-c",`import sys,io,json,zipfile\nfrom scripts.manufacturing_server import native_four_layer_plots,valid_native_silk_parity\nsource=sys.stdin.buffer.read()\nwith zipfile.ZipFile(io.BytesIO(native_four_layer_plots(source))) as z:\n r=json.loads(z.read("review/manifest.json"))\n assert valid_native_silk_parity(r["silkscreenParity"],json.loads(source))\n for side in ("Top","Bot"):\n  bad={**r["silkscreenParity"],side:{**r["silkscreenParity"][side],"strokes":999}}\n  assert not valid_native_silk_parity(bad,json.loads(source))\n print(json.dumps(r["silkscreenParity"]))`],{input:JSON.stringify(silk),encoding:"utf8",timeout:240000}));
    assert.deepEqual(hostedSilk,silkReport);
    assert.equal(hostedReport.layers["F.Paste"].file,plotted.layers["F.Paste"].file);
    assert.throws(()=>invoke(args)); // no overwrite
    const wrong=join(dir,label+"-legacy.json"),blocked=join(dir,label+"-blocked");
    writeFileSync(wrong,JSON.stringify(source));
    assert.throws(()=>invoke(["scripts/workspace-native-four-layer-export.mjs","dist/catalog.json",wrong,blocked,fp]));
    assert.ok(!existsSync(blocked));
    console.log(JSON.stringify({label,viaCount:m.vias,innerSegments:m.innerSegments,unconnected:report.unconnected_items.length}));
  }
}finally{rmSync(dir,{recursive:true,force:true})}
