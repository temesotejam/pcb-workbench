import assert from "node:assert/strict";
import {createRoundThtCandidate,auditRoundThtModule} from "../scripts/independent-round-tht.mjs";
import {verifyRoundTht} from "../scripts/verify-round-tht.mjs";
const ref={format:"pcbwb-round-tht-reference",version:1,units:"mm",manufacturerPart:"SYNTHETIC",
  package:"2pin",source:"https://example.invalid/drawing",drawing:"Synthetic only",
  datum:"top view, +Y up",pads:[{pin:"1",x:-1.27,y:0,diameter:1.8,drill:1},
    {pin:"2",x:1.27,y:0,diameter:1.8,drill:1}]};
const header={...ref,package:"2x3 synthetic",pads:Array.from({length:6},(_,i)=>({
  pin:String(i+1),x:i<3?-1.27:1.27,y:(i%3-1)*2.54,diameter:i===0?1.9:1.7,drill:i===0?1:.8}))};
for(const reference of [ref,header]){
  const original=JSON.stringify(reference),c=createRoundThtCandidate(reference);
  assert.equal(JSON.stringify(reference),original);
  assert.deepEqual(auditRoundThtModule(c.moduleText,reference),{
    expected:reference.pads.length,matched:reference.pads.length,issues:[],platingQualified:false,orderReady:false});
  const report=verifyRoundTht(reference);
  assert.match(report.kicadVersion,/^10\./);
  assert.equal(report.parity.matched,reference.pads.length);
  assert.deepEqual(report.parity.issues,[]);
  assert.notEqual(report.candidateSha256,report.upgradedSha256);
  assert.equal(report.orderReady,false);
  assert.equal(report.platingQualified,false);
  assert.equal(report.sourceAuthenticated,false);
  assert.equal(verifyRoundTht(reference).upgradedSha256,report.upgradedSha256);
  for(const [pattern,replacement] of [
    [/\(drill\s+1\s*\)/,"(drill 0.9)"],
    [/thru_hole\s+circle/,"np_thru_hole circle"],
    [/"\*\.Mask"/,'"F.Mask"'],
    [/\(drill\s+1\s*\)/,"(drill 1 (offset 0.1 0))"],
    [/\(pad\s+"2"/,'(pad "1"']
  ]){
    const changed=report.upgradedModuleText.replace(pattern,replacement);
    assert.notEqual(changed,report.upgradedModuleText);
    assert.ok(auditRoundThtModule(changed,reference).issues.length);
  }
  console.log(JSON.stringify({roundTht:reference.package,parity:report.parity,kicadVersion:report.kicadVersion}));
}
const candidate=createRoundThtCandidate(ref);
for(const [a,b] of [
  ["(at -1.27 0)","(at -1.28 0)"],["(size 1.8 1.8)","(size 1.7 1.8)"]
])assert.ok(auditRoundThtModule(candidate.moduleText.replace(a,b),ref).issues.length);
for(const change of [{drill:1.7},{x:1.27},{pin:"2"},{diameter:0},{drill:0},{x:NaN},{plated:true}])
  assert.throws(()=>createRoundThtCandidate({...ref,pads:[{...ref.pads[0],...change},ref.pads[1]]}));

import {registeredRoundThtReference} from "../site/registered-round-tht.js";
for(const code of ["C158012","C144395"]){
  const reference=registeredRoundThtReference(code),report=verifyRoundTht(reference);
  assert.equal(report.parity.matched,reference.pads.length);
  assert.deepEqual(report.parity.issues,[]);
  assert.equal(report.orderReady,false);
  assert.equal(report.platingQualified,false);
  console.log(JSON.stringify({registeredTht:code,parity:report.parity,kicadVersion:report.kicadVersion}));
}

import {verifyShapedTht} from "../scripts/verify-round-tht.mjs";

const shapedReference={format:"pcbwb-shaped-tht-reference",version:1,units:"mm",
  manufacturerPart:"SYNTHETIC",package:"three-pin nominal",source:"https://example.invalid/drawing",
  drawing:"Synthetic only",datum:"mounting view +Y up",pads:[
    {pin:"1",x:-3,y:1,shape:"rect",width:2,height:1.6,drill:1},
    {pin:"2",x:0,y:-1,shape:"oval",width:1.6,height:2.4,drill:.8},
    {pin:"3",x:3,y:1,shape:"circle",width:1.8,height:1.8,drill:1}]};
const shapedHeader={...shapedReference,package:"2x3 nominal",pads:Array.from({length:6},(_,i)=>({
  pin:String(i+1),x:(i<3?-1:1)*1.5,y:(i%3-1)*3,
  shape:i===0?"rect":"oval",width:i===0?2:1.6,height:2.2,drill:1}))};

for(const reference of [shapedReference,shapedHeader]){
  const report=verifyShapedTht(reference);
  assert.equal(report.format,"pcbwb-shaped-tht-roundtrip");
  assert.match(report.kicadVersion,/^10\./);
  assert.equal(report.parity.matched,reference.pads.length);
  assert.deepEqual(report.parity.issues,[]);
  assert.equal(report.orderReady,false);
  assert.equal(report.platingQualified,false);
  assert.equal(report.sourceAuthenticated,false);
  assert.notEqual(report.candidateSha256,report.upgradedSha256);
  console.log(JSON.stringify({shapedTht:reference.package,parity:report.parity,kicadVersion:report.kicadVersion}));
}

import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
import {parseKicadBoard} from "../scripts/imported-kicad-outlines.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";

function shapedBoardCases(assert,buildRoundThtReviewBoard,parseKicadBoard){
  const reference={format:"pcbwb-shaped-tht-reference",version:1,units:"mm",manufacturerPart:"SYNTHETIC",
    package:"three-pin nominal",source:"https://example.invalid/drawing",drawing:"Synthetic only",datum:"top view +Y up",pads:[
      {pin:"1",x:0,y:-3,shape:"rect",width:2,height:1.6,drill:1},
      {pin:"2",x:0,y:0,shape:"oval",width:1.6,height:2.4,drill:.8},
      {pin:"3",x:0,y:3,shape:"circle",width:1.8,height:1.8,drill:1}]};
  const child=(v,k)=>v.filter(a=>Array.isArray(a)&&a[0]===k);
  const one=(v,k)=>child(v,k)[0];
  const cases=[];
  for(const four of [false,true])for(const rotation of [0,90,180,270]){
    const vertical=rotation===90||rotation===270;
    const endpoint=(ref,pin)=>({ref,pin});
    const nets=reference.pads.map(p=>({name:"N"+p.pin,pins:[endpoint("J1",p.pin),endpoint("J2",p.pin)]}));
    const doc={format:"pcbwb-detached-round-tht-board",version:four?2:1,
      board:{width:40,height:40,...(four?{copperLayerCount:4}:{})},
      components:["J1","J2"].map((ref,i)=>({ref,reference,pcb:{x:vertical?0:(i?8:-8),y:vertical?(i?8:-8):0,rotation}})),
      nets,routes:nets.map((n,i)=>({id:"T"+(i+1),net:n.name,from:n.pins[0],to:n.pins[1],
        layer:(four?["top","inner1","bottom"]:["top","bottom","top"])[i],width:.3,waypoints:[]}))};
    const before=JSON.stringify(doc),options={allowFourLayer:true,allowShapedPlated:true,editingOnly:true,includePreview:true,includeRouteIdentity:true};
    const preview=buildRoundThtReviewBoard(doc,options);
    assert.equal(preview.board,null);
    assert.equal(preview.shapedReviewBoard,undefined);
    assert.throws(()=>buildRoundThtReviewBoard(doc,{allowFourLayer:true,includeShapedReviewBoard:true}));
    const result=buildRoundThtReviewBoard(doc,{...options,includeShapedReviewBoard:true});
    assert.equal(JSON.stringify(doc),before);
    assert.equal(result.board,null);
    assert.equal(result.orderReady,false);
    assert.equal(result.independentDrcExecuted,false);
    assert.equal(result.drillParityVerified,false);
    assert.equal(result.expectedDrills.length,6);
    assert.equal(result.preview.ratlines.length,0);
    const board=parseKicadBoard(result.shapedReviewBoard);
    const footprints=child(board,"footprint");
    assert.equal(footprints.length,2);
    assert.equal(child(board,"segment").length,3);
    for(const footprint of footprints){
      const pads=child(footprint,"pad");
      assert.equal(pads.length,3);
      for(let i=0;i<pads.length;i++){
        const p=pads[i],expected=reference.pads[i];
        assert.equal(p[1],JSON.stringify(expected.pin));
        assert.equal(p[2],"thru_hole");
        assert.equal(p[3],expected.shape);
        assert.deepEqual(one(p,"at").slice(1).map(Number),[expected.x,-expected.y,...(expected.shape==="circle"?[]:[rotation])].map(v=>v||0));
        assert.deepEqual(one(p,"size").slice(1).map(Number),[expected.width,expected.height]);
        assert.equal(Number(one(p,"drill")[1]),expected.drill);
        assert.deepEqual(one(p,"layers").slice(1),['"*.Cu"','"*.Mask"']);
        assert.equal(one(p,"net")[2],JSON.stringify("N"+expected.pin));
      }
    }
    cases.push({result,doc});
  }
  return cases;
}

for(const {result,doc} of shapedBoardCases(assert,buildRoundThtReviewBoard,parseKicadBoard)){
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-shaped-board-"));
  try{
    writeFileSync(join(dir,"reference.kicad_pcb"),result.shapedReviewBoard);
    writeFileSync(join(dir,"reference.kicad_dru"),referenceReviewRules);
    execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"],
      {cwd:dir,timeout:60000,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
    const drc=JSON.parse(readFileSync(join(dir,"drc.json"),"utf8"));
    assert.equal(drc.unconnected_items.length,0);
    assert.deepEqual(drc.violations.filter(v=>v.severity==="error"||
      ["shorting_items","clearance","copper_edge_clearance","track_width","tracks_crossing","hole_clearance","hole_to_hole","annular_width"].includes(v.type)),[]);
    const four=result.scope.startsWith("four-layer"),plot=join(dir,"plots");
    mkdirSync(plot);
    execFileSync("kicad-cli",["pcb","export","gerbers","--layers",
      four?"F.Cu,In1.Cu,In2.Cu,B.Cu,Edge.Cuts,F.Paste,F.Mask,B.Mask":"F.Cu,B.Cu,Edge.Cuts,F.Paste,F.Mask,B.Mask",
      "-o",plot+"/","reference.kicad_pcb"],{cwd:dir,timeout:60000,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
    const parity=JSON.parse(execFileSync("python3",["-m","scripts.shaped_plated_gerber_audit",plot],
      {input:JSON.stringify({board:{width:40,height:40},preview:result.preview,fourLayer:four}),encoding:"utf8",timeout:60000}));
    assert.equal(parity.orderReady,false);
    assert.equal(Object.keys(parity.layers).length,four?4:2);
    assert.ok(Object.values(parity.layers).every(layer=>layer.platedPadFlashes===6));
    assert.equal(parity.frontPasteGeometry.padFlashes,0);
    execFileSync("kicad-cli",["pcb","export","drill","--format","excellon","--drill-origin","absolute",
      "--excellon-units","mm","--excellon-zeros-format","decimal","-o",plot+"/","reference.kicad_pcb"],
      {cwd:dir,timeout:60000,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
    const request={source:result.shapedReviewBoard,model:doc,preview:result.preview,
      segmentNets:result.clearanceSegments.map(s=>s.net)};
    const audit=(req=request)=>JSON.parse(execFileSync("python3",["-m","scripts.shaped_plated_review_audit",plot],
      {input:JSON.stringify(req),encoding:"utf8",timeout:60000,stdio:["pipe","pipe","pipe"]}));
    const checked=audit();
    assert.equal(checked.orderReady,false);
    assert.equal(checked.nets.serializedNetAssignmentsVerified,true);
    assert.equal(checked.nets.gerberNetAttributesVerified,false);
    assert.equal(checked.nets.pads,6);
    assert.equal(checked.nets.tracks,3);
    assert.equal(checked.drills.platedComponentHoles,6);
    assert.equal(checked.drills.platedViaHoles,0);
    assert.deepEqual(checked.gerber,parity);
    for(const source of [
      request.source.replace('(net 1 "N1") (uuid','(net 2 "N2") (uuid'),
      request.source.replace(/(\(segment [^\n]+\(net )1\)/,(_,prefix)=>prefix+'2)'),
      request.source.replace('(drill 1)','(drill 0.9)')
    ]){
      assert.notEqual(source,request.source);
      assert.throws(()=>audit({...request,source}));
    }
    const drillPath=join(plot,checked.drills.file),original=readFileSync(drillPath,"ascii");
    for(const changed of [
      original.replace("Plated,PTH,ComponentDrill","Plated,PTH,ViaDrill"),
      original.replace(/(^X[^\r\n]+)\r?\n/m,"")
    ]){
      assert.notEqual(changed,original);
      writeFileSync(drillPath,changed);
      try{assert.throws(()=>audit());}finally{writeFileSync(drillPath,original);}
    }
    assert.deepEqual(audit(),checked);
  }finally{rmSync(dir,{recursive:true,force:true});}
}
console.log("Eight shaped plated board reference geometry, KiCad DRC, Gerber, serialized net and Excellon parity cases passed");

import {exportShapedReview,shapedPlotNames} from "../scripts/shaped-plated-review-export.mjs";
import {shapedAssemblyReference} from "../scripts/shaped-assembly-reference.mjs";
import {existsSync,readdirSync} from "node:fs";
import {createHash} from "node:crypto";
for(const {doc:original} of shapedBoardCases(assert,buildRoundThtReviewBoard,parseKicadBoard).filter(c=>c.doc.components[0].pcb.rotation===0)){
  const four=original.version===2,doc=structuredClone(original);
  // Mixed top SMD with a plated via escape: no synthetic supplier or placement approval.
  const passive=JSON.parse(readFileSync(new URL("./fixtures/uniroyal-independent-land-pattern.json",import.meta.url),"utf8"));
  doc.components.push({ref:"R1",reference:passive,pcb:{x:14,y:3,rotation:0}});
  const endpoint={ref:"R1",pin:"1"};
  doc.nets[2].pins.push(endpoint);
  doc.routes.push({id:"T4",net:"N3",from:{ref:"J2",pin:"3"},to:endpoint,layer:"top",width:.3,waypoints:[]});
  doc.routes[0].waypoints=[{x:0,y:-3,via:{diameter:.8,drill:.4,...(four?{toLayer:"bottom"}:{})}}];
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-shaped-export-test-"));
  try{
    const input=join(dir,"input.json"),output=join(dir,"review"),snapshot=JSON.stringify(doc);
    writeFileSync(input,snapshot);
    const manifest=exportShapedReview(input,output);
    assert.equal(manifest.orderReady,false);
    assert.equal(manifest.manufacturingQualified,false);
    assert.equal(manifest.independentDrcExecuted,true);
    assert.equal(manifest.drc.unconnected,0);
    assert.equal(manifest.copperLayers,four?4:2);
    assert.equal(manifest.audit.drills.platedComponentHoles,6);
    assert.equal(manifest.audit.drills.platedViaHoles,1);
    assert.equal(manifest.audit.nets.pads,8);
    assert.equal(manifest.audit.nets.vias,1);
    assert.equal(manifest.audit.gerber.mountClass,"mixed");
    assert.equal(manifest.audit.gerber.frontPasteGeometry.padFlashes,2);
    assert.equal(readdirSync(join(output,"plots")).length,four?9:7);
    assert.ok(existsSync(join(output,"DO_NOT_ORDER.txt")));
    for(const [n,r] of Object.entries(manifest.files)){
      const b=readFileSync(join(output,n));
      assert.equal(b.length,r.bytes);
      assert.equal(createHash("sha256").update(b).digest("hex"),r.sha256);
    }
    // Real KiCad output must also pass the hosted delivery boundary.
    const delivery = `import io,json,sys,zipfile
from pathlib import Path
from scripts.hosted_shaped_review import package_shaped_review
d=Path(sys.argv[1]); doc=json.loads(Path(sys.argv[2]).read_bytes())
body=package_shaped_review(d,doc,32*1024*1024)
with zipfile.ZipFile(io.BytesIO(body)) as z:
    assert z.testzip() is None
    assert json.loads(z.read("design.json")) == doc
    assert json.loads(z.read("review-manifest.json"))["orderReady"] is False
    assert len(z.namelist()) == (15 if doc["version"]==2 else 13)
p=d/"plots"/json.loads((d/"review-manifest.json").read_bytes())["audit"]["drills"]["file"]
original=p.read_bytes()
try:
    p.write_bytes(original+b"tampered")
    try:
        package_shaped_review(d,doc,32*1024*1024)
    except ValueError:
        pass
    else:
        raise AssertionError("tampered drill accepted")
finally:
    p.write_bytes(original)
# Rename a verified copper plot to an incorrect Protel layer extension and
# consistently update the manifest (bytes/hashes remain valid). Delivery
# must reject the mismatched layer, not merely the changed inventory.
mp=d/"review-manifest.json"
original_manifest=mp.read_bytes()
m=json.loads(original_manifest)
item=m["audit"]["gerber"]["layers"]["F.Cu"]
old_name=item["file"]
bad_name="reference-wrong-front.gbl"
old_path,new_path=d/"plots"/old_name,d/"plots"/bad_name
old_path.rename(new_path)
try:
    item["file"]=bad_name
    m["files"]["plots/"+bad_name]=m["files"].pop("plots/"+old_name)
    mp.write_text(json.dumps(m))
    try:
        package_shaped_review(d,doc,32*1024*1024)
    except ValueError:
        pass
    else:
        raise AssertionError("mismatched Protel layer accepted")
finally:
    new_path.rename(old_path)
    mp.write_bytes(original_manifest)
`;
    execFileSync("python3",["-c",delivery,output,input],{cwd:new URL("../",import.meta.url)});
    const archive=new Uint8Array(execFileSync("python3",["-c",
      "from pathlib import Path; import json,sys; from scripts.hosted_shaped_review import package_shaped_review; sys.stdout.buffer.write(package_shaped_review(Path(sys.argv[1]),json.loads(Path(sys.argv[2]).read_bytes()),32*1024*1024))",
      output,input],{cwd:new URL("../",import.meta.url),maxBuffer:32*1024*1024}));
    const {hostedShapedPlatedReviewSummary}=await import("../library/browser-independent-review-project.js");
    const {unzipSync,zipSync,strToU8}=await import("fflate");
    const source=strToU8(snapshot);
    const summary=await hostedShapedPlatedReviewSummary(archive,source);
    assert.deepEqual(summary,{findings:manifest.drc.findings,componentHoles:6,viaHoles:1,layers:four?4:2,orderReady:false});
    const alteredSource=structuredClone(doc);alteredSource.board.width+=1;
    await assert.rejects(()=>hostedShapedPlatedReviewSummary(archive,strToU8(JSON.stringify(alteredSource))));
    const members=unzipSync(archive);
    for(const name of ["design.json","drc.json","plots/"+manifest.audit.drills.file]){
      const changed={...members,[name]:strToU8("tampered")};
      await assert.rejects(()=>hostedShapedPlatedReviewSummary(zipSync(changed),source));
    }
    const alteredManifest=structuredClone(manifest);alteredManifest.orderReady=true;
    await assert.rejects(()=>hostedShapedPlatedReviewSummary(zipSync({...members,"review-manifest.json":strToU8(JSON.stringify(alteredManifest))}),source));
    await assert.rejects(()=>hostedShapedPlatedReviewSummary(zipSync({...members,"unexpected.txt":strToU8("extra")}),source));
    const records=Object.fromEntries(Object.entries(manifest.files).filter(([n])=>n.startsWith("plots/")).map(([n,r])=>[n.slice(6),r]));
    assert.equal(shapedPlotNames(manifest.audit,records,four).length,four?9:7);
    assert.throws(()=>shapedPlotNames(manifest.audit,{...records,"unexpected.gbr":{bytes:1,sha256:"0"}},four));
    const bad=structuredClone(records);
    bad[manifest.audit.gerber.outlineIdentity.file].sha256="bad";
    assert.throws(()=>shapedPlotNames(manifest.audit,bad,four));
    assert.throws(()=>exportShapedReview(input,output));
    const assemblyDir=join(dir,"assembly-review");
    const assembly=exportShapedReview(input,assemblyDir,{assemblyReference:true});
    const designBytes=readFileSync(join(assemblyDir,"design.json"));
    const boardText=readFileSync(join(assemblyDir,"reference.kicad_pcb"),"utf8");
    const rev=createHash("sha256").update(designBytes).digest("hex");
    const {partsCsv,placementCsv,...assemblySummary}=shapedAssemblyReference(doc,boardText,rev);
    assert.deepEqual(assembly.assemblyReference,assemblySummary);
    assert.equal(assemblySummary.components,3);
    assert.equal(assemblySummary.serializedAnchorParity,true);
    assert.equal(assemblySummary.centroidVerified,false);
    assert.equal(assemblySummary.rotationQualified,false);
    assert.equal(assemblySummary.orderReady,false);
    assert.equal(assemblySummary.designSha256,assembly.files["design.json"].sha256);
    // Independent KiCad-generated position rows, not just serialized anchor parsing.
    const independentAnchor=JSON.parse(execFileSync("node",["scripts/shaped-assembly-anchor-audit.mjs",assemblyDir],
      {cwd:new URL("../",import.meta.url),encoding:"utf8",timeout:120000}));
    assert.equal(independentAnchor.anchorParity,true);
    assert.equal(independentAnchor.modelAngleParity,true);
    assert.equal(independentAnchor.components,3);
    assert.equal(independentAnchor.designSha256,rev);
    assert.equal(independentAnchor.boardSha256,assembly.files["reference.kicad_pcb"].sha256);
    assert.equal(independentAnchor.placementSha256,assembly.files["REFERENCE_ONLY-placement.csv"].sha256);
    assert.equal(independentAnchor.orderReady,false);
    assert.equal(independentAnchor.centroidVerified,false);
    assert.equal(independentAnchor.positions.find(p=>p.ref==="R1").kiCadYmm,-97);
    const {manifestSha256,...positionEvidence}=independentAnchor;
    assert.deepEqual(assembly.independentAnchorEvidence,positionEvidence);
    assert.equal(Object.hasOwn(manifest,"independentAnchorEvidence"),false);
    assert.throws(()=>execFileSync("node",["scripts/shaped-assembly-anchor-audit.mjs",output],
      {cwd:new URL("../",import.meta.url),stdio:"pipe",timeout:120000}));
    assert.ok(partsCsv.includes('"THT"')&&partsCsv.includes('"SMD"'));
    assert.ok(placementCsv.includes('"14","3","0","114","97","0","Top"'));
    for(const [name,expected] of [["REFERENCE_ONLY-parts.csv",partsCsv],["REFERENCE_ONLY-placement.csv",placementCsv]]){
      const bytes=readFileSync(join(assemblyDir,name));
      assert.equal(bytes.toString("utf8"),expected);
      assert.equal(assembly.files[name].sha256,createHash("sha256").update(bytes).digest("hex"));
      assert.equal(assembly.files[name].bytes,bytes.length);
      assert.equal(existsSync(join(output,name)),false);
    }
    {
    // Explicit supplier/physical-offset evidence on the fresh exact review snapshot.
    const ev=JSON.parse(execFileSync("node",["scripts/shaped-assembly-evidence.mjs",assemblyDir],{cwd:new URL("../",import.meta.url),encoding:"utf8",timeout:120000}));
    assert.equal(ev.filledZone,false);
    assert.equal(ev.placements.length,doc.components.length);
    const evidencePath=join(dir,"bare-correction.json");
    const originalEvidence=JSON.stringify(ev);
    for(const [i,p] of ev.placements.entries()){
      assert.equal(p.supplierLcsc,null);
      assert.equal(p.offsetXmm,null);
      const code=p.declaredLcsc??("C999999"+(i+1));
      Object.assign(p,{supplierLcsc:code,supplierUrl:"https://jlcpcb.com/partdetail/"+code,supplierSource:"Synthetic CI fixture only",offsetXmm:.125,offsetYmm:-.25,angleOffsetDeg:15,datumSource:"Synthetic datum only",orientationSource:"Synthetic orientation only"});
    }
    writeFileSync(evidencePath,JSON.stringify(ev));
    const geometryPath=join(dir,"bare-geometry.json");
    const geometry={format:"pcbwb-shaped-footprint-comparison-input",version:1,
      ...Object.fromEntries(["designSha256","boardSha256","manifestSha256"].map(k=>[k,ev[k]])),
      evidenceSha256:createHash("sha256").update(readFileSync(evidencePath)).digest("hex"),
      entries:ev.placements.map(p=>({ref:p.ref,supplierLcsc:p.supplierLcsc,
        reference:{...doc.components.find(c=>c.ref===p.ref).reference,source:"https://example.invalid/second-transcription",drawing:"Synthetic second transcription only"}}))};
    writeFileSync(geometryPath,JSON.stringify(geometry));
    const evaluated=JSON.parse(execFileSync("node",["scripts/shaped-assembly-evidence.mjs",assemblyDir,evidencePath,"--compare-footprints",geometryPath,"--preview-jlcpcb"],{cwd:new URL("../",import.meta.url),encoding:"utf8",timeout:120000}));
    // Real KiCad review must refuse catalog parity for these synthetic contacts.
    const sidecar=join(dir,"catalog-binding.json");
    writeFileSync(sidecar,JSON.stringify({format:"pcbwb-tht-supplier-bindings",version:1,designSha256:rev,
      bindings:ev.placements.filter(p=>p.declaredLcsc===null).map(p=>({ref:p.ref,lcsc:p.supplierLcsc}))}));
    assert.throws(()=>execFileSync("node",["scripts/shaped-assembly-evidence.mjs",assemblyDir,evidencePath,"--compare-footprints",geometryPath,"--preview-jlcpcb","--match-catalog","--tht-bindings",sidecar],{cwd:new URL("../",import.meta.url),encoding:"utf8",timeout:120000,stdio:"pipe"}),e=>e.status===1&&e.stdout.length===0&&e.stderr.includes("Complete catalog identity matches required"));
    assert.equal(evaluated.freshGerberOutlineAudit,true);
    assert.equal(evaluated.gerberOutlineFrame.posAndGerberOutlineFrameVerified,true);
    assert.equal(evaluated.gerberOutlineFrame.factoryOriginVerified,false);
    const preview=evaluated.jlcpcbPreview;
    assert.equal(preview.orderReady,false);
    assert.equal(preview.referenceParity,true);
    assert.equal(preview.count,doc.components.length);
    assert.equal(preview.outlineSha256,evaluated.gerberOutlineFrame.sha256);
    assert.ok(preview.files["REVIEW_ONLY-JLCPCB-BOM.csv"].startsWith('"Comment","Designator","Footprint","LCSC Part #"'));
    assert.ok(preview.files["REVIEW_ONLY-JLCPCB-CPL.csv"].startsWith('"Designator","Mid X","Mid Y","Layer","Rotation"'));
    assert.equal(preview.files["REVIEW_ONLY-JLCPCB-CPL.csv"].trim().split("\r\n").length,doc.components.length+1);
    for(const p of evaluated.placements){
      assert.ok(preview.files["REVIEW_ONLY-JLCPCB-BOM.csv"].includes('"'+p.ref+'"'));
      assert.ok(preview.files["REVIEW_ONLY-JLCPCB-CPL.csv"].includes('"'+p.ref+'","'+Number(p.candidateXmm.toFixed(6))+'","'+Number(p.candidateYmm.toFixed(6))+'","Top","'+(Number(p.candidateRotationDeg.toFixed(6))%360)+'"'));
    }
    assert.equal(evaluated.footprintComparison.allNumericMatches,true);
    assert.equal(evaluated.footprintComparison.independentSourceAuthenticated,false);
    assert.equal(evaluated.footprintComparison.orderReady,false);
    assert.equal(evaluated.footprintComparison.geometryEvidenceSha256,createHash("sha256").update(readFileSync(geometryPath)).digest("hex"));
    assert.equal(evaluated.freshIndependentPosAudit,true);
    assert.equal(evaluated.orderReady,false);
    assert.equal(evaluated.supplierAuthenticated,false);
    assert.equal(evaluated.placements.length,doc.components.length);
    assert.equal(evaluated.freshIndependentDrc,false);
    const anchorByRef=new Map(independentAnchor.positions.map(p=>[p.ref,p]));
    for(const p of evaluated.placements){
      const a=anchorByRef.get(p.ref),[dx,dy]=[[.125,-.25],[.25,.125],[-.125,.25],[-.25,-.125]][a.modelRotationDeg/90];
      assert.ok(Math.abs(p.candidateXmm-(a.kiCadXmm+dx))<.000001);
      assert.ok(Math.abs(p.candidateYmm-(a.kiCadYmm+dy))<.000001);
      assert.equal(p.candidateRotationDeg,(a.modelRotationDeg+15)%360);
    }
    // Reuse template admission to check the same archived source without modifying it.
    assert.equal(JSON.stringify(JSON.parse(execFileSync("node",["scripts/shaped-assembly-evidence.mjs",assemblyDir],{cwd:new URL("../",import.meta.url),encoding:"utf8",timeout:120000}))),originalEvidence);

    }
    const assemblyDelivery = `import hashlib,io,json,sys,zipfile
from pathlib import Path
from scripts.hosted_shaped_review import package_shaped_review
d,ordinary,source=map(Path,sys.argv[1:]); doc=json.loads(source.read_bytes())
limit=32*1024*1024
def reject(fn):
    try:
        fn()
    except (ValueError, KeyError):
        return
    raise AssertionError("invalid assembly delivery accepted")
def package():
    return package_shaped_review(d,doc,limit,assembly_reference=True)
with zipfile.ZipFile(io.BytesIO(package())) as z:
    assert z.testzip() is None
    assert len(z.namelist()) == (17 if doc["version"]==2 else 15)
    assert z.read("REFERENCE_ONLY-parts.csv") == (d/"REFERENCE_ONLY-parts.csv").read_bytes()
    assert z.read("REFERENCE_ONLY-placement.csv") == (d/"REFERENCE_ONLY-placement.csv").read_bytes()
reject(lambda: package_shaped_review(d,doc,limit))
reject(lambda: package_shaped_review(ordinary,doc,limit,assembly_reference=True))
p=d/"REFERENCE_ONLY-parts.csv"; mp=d/"review-manifest.json"
original=p.read_bytes(); manifest=mp.read_bytes()
try:
    p.write_bytes(original+b"tampered")
    reject(package)
    changed=original.replace(b"DO_NOT_ORDER_REFERENCE_ONLY",b"ORDER_READY")
    p.write_bytes(changed)
    m=json.loads(manifest)
    m["files"][p.name]={"bytes":len(changed),"sha256":hashlib.sha256(changed).hexdigest()}
    mp.write_text(json.dumps(m))
    reject(package)
    p.write_bytes(original)
    for flag in ("orderReady","supplierAuthenticated","centroidVerified","rotationQualified"):
        m=json.loads(manifest); m["assemblyReference"][flag]=True
        mp.write_text(json.dumps(m)); reject(package)
    for change in (lambda e: e.pop("kiCadPositionsSha256"), lambda e: e.update(boardSha256="0"*64),
                   lambda e: e["positions"][0].update(kiCadXmm=999), lambda e: e.update(orderReady=True)):
        m=json.loads(manifest); change(m["independentAnchorEvidence"])
        mp.write_text(json.dumps(m)); reject(package)
    m=json.loads(manifest); m.pop("independentAnchorEvidence")
    mp.write_text(json.dumps(m)); reject(package)
finally:
    p.write_bytes(original); mp.write_bytes(manifest)
assert package()
`;
    execFileSync("python3",["-c",assemblyDelivery,assemblyDir,output,input],{cwd:new URL("../",import.meta.url)});
    const assemblyArchive=new Uint8Array(execFileSync("python3",["-c",
      "from pathlib import Path; import json,sys; from scripts.hosted_shaped_review import package_shaped_review; sys.stdout.buffer.write(package_shaped_review(Path(sys.argv[1]),json.loads(Path(sys.argv[2]).read_bytes()),32*1024*1024,assembly_reference=True))",
      assemblyDir,input],{cwd:new URL("../",import.meta.url),maxBuffer:32*1024*1024}));
    {
      const {importShapedAssemblyEvidence}=await import("../library/browser-independent-review-project.js");
      const session=await importShapedAssemblyEvidence(assemblyArchive);
      const submittedSource=source;
      assert.deepEqual((await importShapedAssemblyEvidence(assemblyArchive,submittedSource)).template,session.template);
      const changedSource=JSON.parse(new TextDecoder().decode(submittedSource));
      (changedSource.design??changedSource).board.width+=1;
      await assert.rejects(()=>importShapedAssemblyEvidence(assemblyArchive,new TextEncoder().encode(JSON.stringify(changedSource))));
      const raw=new Uint8Array(readFileSync(join(dir,"bare-correction.json"))),geometry=new Uint8Array(readFileSync(join(dir,"bare-geometry.json")));
      const expected=JSON.parse(Buffer.from(raw).toString("utf8"));
      assert.equal(session.template.designSha256,expected.designSha256);
      assert.equal(session.template.manifestSha256,expected.manifestSha256);
      const result=await session.review(raw,geometry);
      assert.equal(result.footprintComparison.allNumericMatches,true);
      assert.equal(result.jlcpcbPreview.format,"pcbwb-shaped-archived-jlcpcb-table-preview");
      assert.equal(result.jlcpcbPreview.orderReady,false);
      assert.equal(result.jlcpcbPreview.freshGerberOutlineAudit,false);
      assert.equal(result.jlcpcbPreview.count,doc.components.length);
      const {unzipSync:unzipTables}=await import("fflate");
      const tables=unzipTables(await session.previewArchive(raw,geometry));
      assert.deepEqual(Object.keys(tables).sort(),["DO_NOT_ORDER.txt","REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv","review.json"]);
      for(const [name,value] of Object.entries(result.jlcpcbPreview.files))assert.equal(Buffer.from(tables[name]).toString("utf8"),value);
      assert.equal(JSON.parse(Buffer.from(tables["review.json"]).toString("utf8")).jlcpcbPreview.freshIndependentPosAudit,false);
      await assert.rejects(()=>session.previewArchive(raw));
      const all=unzipTables(await session.previewArchive(raw,geometry,{includeFabrication:true}));
      const manifest=JSON.parse(Buffer.from(all["combined-review-manifest.json"]).toString("utf8"));
      assert.equal(manifest.orderReady,false);
      assert.equal(manifest.freshGerberAudit,false);
      assert.equal(manifest.sourceArchiveSha256,createHash("sha256").update(assemblyArchive).digest("hex"));
      for(const [name,value] of Object.entries(unzipTables(assemblyArchive)))assert.deepEqual(all["fabrication-review/"+name],value);
      assert.deepEqual(all["evidence/correction.json"],raw);
      assert.deepEqual(all["evidence/geometry.json"],geometry);
      assert.deepEqual(all["REVIEW_ONLY-JLCPCB-BOM.csv"],tables["REVIEW_ONLY-JLCPCB-BOM.csv"]);
      assert.deepEqual(all["REVIEW_ONLY-JLCPCB-CPL.csv"],tables["REVIEW_ONLY-JLCPCB-CPL.csv"]);
      assert.deepEqual(Object.keys(manifest.files).sort(),Object.keys(all).filter(k=>k!=="combined-review-manifest.json").sort());
      for(const [name,v] of Object.entries(manifest.files)){
        assert.equal(v.bytes,all[name].length);
        assert.equal(v.sha256,createHash("sha256").update(all[name]).digest("hex"));
      }
      await assert.rejects(()=>session.previewArchive(raw,undefined,{includeFabrication:true}));
      await assert.rejects(()=>session.previewArchive(raw,geometry,{includeFabrication:"yes"}));
      assert.equal(result.evidenceSha256,createHash("sha256").update(raw).digest("hex"));
      assert.equal(result.freshIndependentPosAudit,false);
      assert.equal(result.archiveAuthenticated,false);
      assert.equal(result.orderReady,false);
      const changed=structuredClone(expected);changed.boardSha256="0".repeat(64);
      await assert.rejects(()=>session.review(strToU8(JSON.stringify(changed))));
      await assert.rejects(()=>session.review(new Uint8Array(4*1024*1024+1)));
      await assert.rejects(()=>session.review(raw,new Uint8Array(4*1024*1024+1)));
      await assert.rejects(()=>session.review(raw,new Uint8Array(0)));
      await assert.rejects(()=>importShapedAssemblyEvidence(new Uint8Array(0)));
      await assert.rejects(()=>importShapedAssemblyEvidence(archive));
      const tampered=unzipSync(assemblyArchive);tampered["REFERENCE_ONLY-parts.csv"]=strToU8("invalid");
      await assert.rejects(()=>importShapedAssemblyEvidence(zipSync(tampered)));
    }
    const opt={assemblyReference:true};
    assert.deepEqual(await hostedShapedPlatedReviewSummary(assemblyArchive,source,opt),
      {findings:assembly.drc.findings,componentHoles:6,viaHoles:1,layers:four?4:2,orderReady:false,partsCount:3});
    await assert.rejects(()=>hostedShapedPlatedReviewSummary(archive,source,opt));
    await assert.rejects(()=>hostedShapedPlatedReviewSummary(assemblyArchive,source));
    const asmMembers=unzipSync(assemblyArchive);
    const rehash=async(name,content)=>{
      const changed=structuredClone(assembly),bytes=strToU8(content);
      changed.files[name]={bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};
      return zipSync({...asmMembers,[name]:bytes,"review-manifest.json":strToU8(JSON.stringify(changed))});
    };
    for(const [name,content] of [
      ["REFERENCE_ONLY-parts.csv",partsCsv.replace('"DO_NOT_ORDER_REFERENCE_ONLY"','"ORDER_READY"')],
      ["REFERENCE_ONLY-parts.csv",partsCsv.replace('"THT"','"SMD"')],
      ["REFERENCE_ONLY-placement.csv",placementCsv.replace('"114","97"','"115","97"')],
      ["REFERENCE_ONLY-placement.csv",placementCsv.replace('"Top"','"Bottom"')]]){
      await assert.rejects(async()=>hostedShapedPlatedReviewSummary(await rehash(name,content),source,opt));
    }
    for(const flag of ["orderReady","supplierAuthenticated","centroidVerified","rotationQualified"]){
      const changed=structuredClone(assembly);changed.assemblyReference[flag]=true;
      await assert.rejects(()=>hostedShapedPlatedReviewSummary(zipSync({...asmMembers,"review-manifest.json":strToU8(JSON.stringify(changed))}),source,opt));
    }
    for(const change of [m=>delete m.independentAnchorEvidence,
      m=>m.independentAnchorEvidence.boardSha256="0".repeat(64),
      m=>m.independentAnchorEvidence.positions[0].kiCadYmm+=1,
      m=>m.independentAnchorEvidence.assemblyVerified=true]){
      const changed=structuredClone(assembly);change(changed);
      await assert.rejects(()=>hostedShapedPlatedReviewSummary(zipSync({...asmMembers,"review-manifest.json":strToU8(JSON.stringify(changed))}),source,opt));
    }
    assert.throws(()=>shapedAssemblyReference(doc,boardText.replace('(at 114 97)','(at 114.1 97)'),rev),/anchor mismatch/);
    assert.throws(()=>shapedAssemblyReference(doc,boardText.replace('(attr smd)','(attr through_hole)'),rev),/mount or side mismatch/);
    assert.throws(()=>exportShapedReview(input,assemblyDir,{assemblyReference:true}));
    assert.equal(readFileSync(input,"utf8"),snapshot);
    const unrouted=structuredClone(doc);unrouted.routes.pop();
    writeFileSync(input,JSON.stringify(unrouted));
    const denied=join(dir,"denied");
    assert.throws(()=>exportShapedReview(input,denied),/Fully routed/);
    assert.equal(existsSync(denied),false);
    console.log("Shaped mixed via review export passed",four?4:2);
  }finally{rmSync(dir,{recursive:true,force:true});}
}


import {prepareShapedZoneReview,exportShapedZoneReview,checkShapedZoneDrc} from "../scripts/shaped-zone-fill-review.mjs";
assert.deepEqual(checkShapedZoneDrc({violations:[],unconnected_items:[]}),{findings:0,unconnected:0,errors:0});
assert.throws(()=>checkShapedZoneDrc({violations:[{type:"clearance",severity:"warning"}],unconnected_items:[]}),/warning:clearance=1/);
assert.throws(()=>checkShapedZoneDrc({violations:[{type:"thermal_relief_bridge",severity:"error"}],unconnected_items:[]}),/error:thermal_relief_bridge=1/);
assert.throws(()=>checkShapedZoneDrc({violations:[],unconnected_items:[{}]}),/unconnected=1/);
assert.throws(()=>checkShapedZoneDrc({violations:[{type:"bad\nprivate text",severity:"error"}],unconnected_items:[]}),
  e=>e.message.includes("error:invalid_type=1")&&!e.message.includes("private text"));
for(const {doc} of shapedBoardCases(assert,buildRoundThtReviewBoard,parseKicadBoard).filter(c=>c.doc.components[0].pcb.rotation===0)){
  const four=doc.version===2;
  const z={id:"Z1",net:four?"N2":"N1",layer:four?"inner1":"top",clearance:.2,
    // Give the inner plane room around both oval pads for thermal relief and foreign-net antipads.
    bounds:{xMin:four?-12:-10,xMax:four?12:10,yMin:four?-5:-4.4,yMax:four?5:-1.6}};
  const input={format:"pcbwb-shaped-zone-review",version:1,design:doc,zones:[z]};
  const snapshot=JSON.stringify(input);
  const candidate=prepareShapedZoneReview(input);
  assert.equal(candidate.report.board,null);
  assert.equal(candidate.report.preview.ratlines.length,0);
  assert.deepEqual(candidate.zones,[z]);
  assert.notEqual(candidate.zones,input.zones);
  assert.equal(JSON.stringify(input),snapshot);
  for(const bad of [{...z,id:1},{...z,net:"unknown"},{...z,layer:"inner9"},{...z,clearance:.01},
    {...z,bounds:{...z.bounds,xMax:21}},{...z,bounds:{...z.bounds,yMax:z.bounds.yMin}}, {...z,extra:true}])
    assert.throws(()=>prepareShapedZoneReview({...input,zones:[bad]}));
  assert.throws(()=>prepareShapedZoneReview({...input,zones:[]}));
  assert.throws(()=>prepareShapedZoneReview({...input,zones:[z,z]}));
  const gapDoc={...doc,routes:doc.routes.filter(route=>route.net!==z.net)};
  const gapInput={...input,design:gapDoc};
  const gapCandidate=prepareShapedZoneReview(gapInput);
  assert.equal(gapCandidate.report.board,null);
  assert.equal(gapCandidate.report.independentDrcExecuted,false);
  assert.equal(gapCandidate.report.preview.ratlines.length,1);
  assert.equal(gapCandidate.report.preview.ratlines[0].net,z.net);
  const missingOther={...doc,routes:doc.routes.filter(route=>route.net===z.net)};
  assert.throws(()=>prepareShapedZoneReview({...input,design:missingOther}),/Unrouted net without a matching copper zone/);
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-shaped-zone-test-"));
  try{
    const src=join(dir,"design.json"),out=join(dir,"review");
    writeFileSync(src,snapshot);
    const m=exportShapedZoneReview(src,out);
    assert.equal(m.orderReady,false);
    assert.equal(m.copperLayers,four?4:2);
    assert.equal(m.drc.errors,0);
    assert.equal(m.drc.unconnected,0);
    assert.equal(m.bareNetParity.pads,6);
    assert.equal(m.filledRouteParity.serializedRouteParityVerified,true);
    assert.equal(m.filledRouteParity.orderReady,false);
    assert.equal(m.filledRouteParity.tracks,m.bareNetParity.tracks);
    assert.equal(m.filledRouteParity.vias,m.bareNetParity.vias);
    assert.equal(m.filledRouteParity.filledBoardSha256,m.files["reference.kicad_pcb"].sha256);
    assert.equal(m.filledPadParity.serializedPadParityVerified,true);
    assert.equal(m.filledPadParity.orderReady,false);
    assert.equal(m.filledPadParity.pads,m.bareNetParity.pads);
    assert.equal(m.filledPadParity.unassignedPads,m.bareNetParity.unassignedPads);
    assert.equal(m.filledPadParity.footprints,doc.components.length);
    assert.equal(m.filledPadParity.filledBoardSha256,m.files["reference.kicad_pcb"].sha256);
    assert.equal(m.filledOutlineParity.serializedOutlineParityVerified,true);
    assert.equal(m.filledOutlineParity.orderReady,false);
    assert.equal(m.filledOutlineParity.outlineCount,1);
    assert.deepEqual(m.filledOutlineParity.boundsMm,[100-doc.board.width/2,100-doc.board.height/2,100+doc.board.width/2,100+doc.board.height/2]);
    assert.equal(m.filledOutlineParity.filledBoardSha256,m.files["reference.kicad_pcb"].sha256);
    assert.equal(m.zoneParity.length,1);
    assert.equal(m.zoneParity[0].layer,four?"In1.Cu":"F.Cu");
    assert.ok(m.zoneParity[0].polygonAreaMm2>0);
    assert.equal(existsSync(join(out,"plots")),false);
    const plotDir=join(dir,"plot-review");
    const plotted=exportShapedZoneReview(src,plotDir,{includeGerbers:true});
    assert.equal(plotted.format,"pcbwb-shaped-zone-plot-review");
    assert.equal(plotted.assemblyReference,undefined);
    assert.equal(plotted.independentAnchorEvidence,undefined);
    const zoneAssemblyDir=join(dir,"zone-assembly");
    assert.throws(()=>exportShapedZoneReview(src,zoneAssemblyDir,{assemblyReference:true}));
    assert.equal(existsSync(zoneAssemblyDir),false);
    const zoneAssembly=exportShapedZoneReview(src,zoneAssemblyDir,{includeGerbers:true,assemblyReference:true});
    assert.equal(zoneAssembly.format,"pcbwb-shaped-zone-assembly-review");
    assert.equal(zoneAssembly.drc.errors,0);
    assert.equal(zoneAssembly.drc.unconnected,0);
    assert.equal(zoneAssembly.orderReady,false);
    const anchor=zoneAssembly.independentAnchorEvidence;
    assert.equal(anchor.format,"pcbwb-shaped-filled-independent-anchor-audit");
    assert.equal(anchor.boardSha256,zoneAssembly.files["reference.kicad_pcb"].sha256);
    assert.equal(anchor.bareBoardSha256,zoneAssembly.files["bare.kicad_pcb"].sha256);
    assert.equal(anchor.designSha256,zoneAssembly.files["design.json"].sha256);
    assert.equal(anchor.components,doc.components.length);
    assert.equal(anchor.anchorParity,true);
    for(const flag of ["supplierAuthenticated","centroidVerified","rotationQualified","assemblyVerified","orderReady"])
      assert.equal(anchor[flag],false);
    for(const [name,key] of [["REFERENCE_ONLY-parts.csv","partsSha256"],["REFERENCE_ONLY-placement.csv","placementSha256"]]){
      const bytes=readFileSync(join(zoneAssemblyDir,name));
      assert.equal(createHash("sha256").update(bytes).digest("hex"),anchor[key]);
      assert.equal(anchor[key],zoneAssembly.files[name].sha256);
      assert.ok(bytes.toString("utf8").includes("DO_NOT_ORDER_REFERENCE_ONLY"));
    }
    execFileSync("python3",["-c",`
import io,json,sys,zipfile
from pathlib import Path
from scripts.hosted_shaped_review import package_shaped_review
d,p,src=map(Path,sys.argv[1:]); doc=json.loads(src.read_bytes())
limit=32*1024*1024
def package():
    return package_shaped_review(d,doc,limit,filled_zone=True,assembly_reference=True)
def reject(fn):
    try: fn()
    except (ValueError,KeyError): return
    raise AssertionError("Unexpected shaped zone assembly admission")
with zipfile.ZipFile(io.BytesIO(package())) as z:
    assert z.read("REFERENCE_ONLY-parts.csv") == (d/"REFERENCE_ONLY-parts.csv").read_bytes()
    assert z.read("REFERENCE_ONLY-placement.csv") == (d/"REFERENCE_ONLY-placement.csv").read_bytes()
reject(lambda: package_shaped_review(d,doc,limit,filled_zone=True))
reject(lambda: package_shaped_review(p,doc,limit,filled_zone=True,assembly_reference=True))
m=d/"review-manifest.json"; original=m.read_bytes()
for key,value in [("bareBoardSha256","0"*64),("designSha256","0"*64),("boardSha256","0"*64),
                  ("orderReady",True),("format","pcbwb-shaped-independent-anchor-audit")]:
    mutated=json.loads(original)
    mutated["independentAnchorEvidence"][key]=value
    m.write_text(json.dumps(mutated))
    reject(package)
m.write_bytes(original)
assert package()
`,zoneAssemblyDir,plotDir,src],{cwd:new URL("../",import.meta.url)});
    assert.equal(readFileSync(src,"utf8"),snapshot);
    assert.equal(plotted.orderReady,false);
    assert.equal(plotted.manufacturingQualified,false);
    assert.equal(plotted.drc.errors,0);
    assert.equal(plotted.drc.unconnected,0);
    assert.equal(plotted.filledRouteParity.serializedRouteParityVerified,true);
    assert.equal(plotted.filledRouteParity.filledBoardSha256,plotted.files["reference.kicad_pcb"].sha256);
    assert.equal(plotted.filledRouteParity.tracks,plotted.bareNetParity.tracks);
    assert.equal(plotted.filledRouteParity.vias,plotted.bareNetParity.vias);
    assert.equal(plotted.filledPadParity.serializedPadParityVerified,true);
    assert.equal(plotted.filledPadParity.filledBoardSha256,plotted.files["reference.kicad_pcb"].sha256);
    assert.equal(plotted.filledPadParity.pads,plotted.bareNetParity.pads);
    assert.equal(plotted.filledPadParity.footprints,doc.components.length);
    assert.equal(plotted.filledOutlineParity.serializedOutlineParityVerified,true);
    assert.deepEqual(plotted.filledOutlineParity.boundsMm,m.filledOutlineParity.boundsMm);
    assert.equal(plotted.filledOutlineParity.filledBoardSha256,plotted.files["reference.kicad_pcb"].sha256);
    assert.equal(plotted.plotEvidence.filledBoardSha256,plotted.files["reference.kicad_pcb"].sha256);
    assert.equal(plotted.plotEvidence.drill.platedComponentHoles,6);
    assert.equal(plotted.plotEvidence.drill.platedViaHoles,candidate.report.expectedVias?.length??0);
    assert.equal(Object.keys(plotted.files).filter(n=>n.startsWith("plots/")).length,four?9:7);
    for(const [layer,record] of Object.entries(plotted.plotEvidence.gerber.layers)){
      assert.equal(record.regions,plotted.zoneParity.filter(z=>z.layer===layer).reduce((n,z)=>n+z.filledPolygons,0));
      assert.equal(record.sha256,plotted.files["plots/"+record.file].sha256);
    }
    for(const [name,record] of Object.entries(plotted.files)){
      const bytes=readFileSync(join(plotDir,name));
      assert.equal(bytes.length,record.bytes);
      assert.equal(createHash("sha256").update(bytes).digest("hex"),record.sha256);
    }
    const verifyDelivery=String.raw`
import io,json,sys,zipfile
from pathlib import Path
from scripts.hosted_shaped_review import package_shaped_review
p=Path(sys.argv[1]); doc=json.loads(Path(sys.argv[2]).read_bytes())
limit=32*1024*1024
def package(): return package_shaped_review(p,doc,limit,filled_zone=True)
def reject(fn):
    try: fn()
    except ValueError: return
    raise AssertionError("invalid filled shaped delivery admitted")
with zipfile.ZipFile(io.BytesIO(package())) as z:
    assert set(z.namelist()) == set(json.loads((p/"review-manifest.json").read_bytes())["files"]) | {"review-manifest.json","DO_NOT_ORDER.txt"}
reject(lambda: package_shaped_review(p,doc["design"],limit))
mfile=p/"review-manifest.json"; original=mfile.read_bytes()
try:
    for field in ("filledRouteParity","filledPadParity","filledOutlineParity","plotEvidence"):
        m=json.loads(original); m[field]["filledBoardSha256"]="0"*64
        mfile.write_text(json.dumps(m))
        reject(package)
    m=json.loads(original); m["zoneParity"][0]["filledPolygons"]+=1
    mfile.write_text(json.dumps(m)); reject(package)
finally:
    mfile.write_bytes(original)
board=p/"reference.kicad_pcb"; raw=board.read_bytes()
try:
    board.write_bytes(raw+b" ")
    reject(package)
finally:
    board.write_bytes(raw)
assert package()
`;
    execFileSync("python3",["-c",verifyDelivery,plotDir,src],{cwd:new URL("../",import.meta.url)});
    const zoneArchive=new Uint8Array(execFileSync("python3",["-c",
      "from pathlib import Path; import json,sys; from scripts.hosted_shaped_review import package_shaped_review; sys.stdout.buffer.write(package_shaped_review(Path(sys.argv[1]),json.loads(Path(sys.argv[2]).read_bytes()),32*1024*1024,filled_zone=True))",
      plotDir,src],{cwd:new URL("../",import.meta.url),maxBuffer:32*1024*1024}));
    const {hostedShapedPlatedReviewSummary:validateZoneZip}=await import("../library/browser-independent-review-project.js");
    const {unzipSync:unzipZone,zipSync:zipZone,strToU8:zoneBytes}=await import("fflate");
    const zoneSource=new Uint8Array(readFileSync(src)),zoneOptions={filledZone:true};
    assert.deepEqual(await validateZoneZip(zoneArchive,zoneSource,zoneOptions),
      {findings:plotted.drc.findings,componentHoles:6,viaHoles:candidate.report.expectedVias?.length??0,layers:four?4:2,orderReady:false,zoneCount:1});
    const shapePreview=await validateZoneZip(zoneArchive,zoneSource,{...zoneOptions,withGeometry:true});
    assert.equal(shapePreview.filledZones.length,1);
    assert.equal(shapePreview.filledZones[0].id,z.id);
    assert.equal(shapePreview.filledZones[0].layer,z.layer);
    assert.equal(shapePreview.filledZones[0].net,z.net);
    assert.equal(shapePreview.filledZones[0].contours.length,plotted.zoneParity[0].filledPolygons);
    assert.ok(shapePreview.filledZones[0].contours.every(c=>c.length>=3&&c.every(([x,y])=>x>=z.bounds.xMin-1e-5&&x<=z.bounds.xMax+1e-5&&y>=z.bounds.yMin-1e-5&&y<=z.bounds.yMax+1e-5)));
    await assert.rejects(()=>validateZoneZip(zoneArchive,zoneSource,{withGeometry:true}));
    await assert.rejects(()=>validateZoneZip(zoneArchive,zoneSource));
    {
    // Explicit supplier/physical-offset evidence on the fresh exact review snapshot.
    const ev=JSON.parse(execFileSync("node",["scripts/shaped-assembly-evidence.mjs",zoneAssemblyDir],{cwd:new URL("../",import.meta.url),encoding:"utf8",timeout:120000}));
    assert.equal(ev.filledZone,true);
    assert.equal(ev.placements.length,doc.components.length);
    const evidencePath=join(dir,"filled-correction.json");
    const originalEvidence=JSON.stringify(ev);
    for(const [i,p] of ev.placements.entries()){
      assert.equal(p.supplierLcsc,null);
      assert.equal(p.offsetXmm,null);
      const code=p.declaredLcsc??("C999999"+(i+1));
      Object.assign(p,{supplierLcsc:code,supplierUrl:"https://jlcpcb.com/partdetail/"+code,supplierSource:"Synthetic CI fixture only",offsetXmm:.125,offsetYmm:-.25,angleOffsetDeg:15,datumSource:"Synthetic datum only",orientationSource:"Synthetic orientation only"});
    }
    writeFileSync(evidencePath,JSON.stringify(ev));
    const geometryPath=join(dir,"filled-geometry.json");
    const geometry={format:"pcbwb-shaped-footprint-comparison-input",version:1,
      ...Object.fromEntries(["designSha256","boardSha256","manifestSha256"].map(k=>[k,ev[k]])),
      evidenceSha256:createHash("sha256").update(readFileSync(evidencePath)).digest("hex"),
      entries:ev.placements.map(p=>({ref:p.ref,supplierLcsc:p.supplierLcsc,
        reference:{...doc.components.find(c=>c.ref===p.ref).reference,source:"https://example.invalid/second-transcription",drawing:"Synthetic second transcription only"}}))};
    writeFileSync(geometryPath,JSON.stringify(geometry));
    const evaluated=JSON.parse(execFileSync("node",["scripts/shaped-assembly-evidence.mjs",zoneAssemblyDir,evidencePath,"--compare-footprints",geometryPath,"--preview-jlcpcb"],{cwd:new URL("../",import.meta.url),encoding:"utf8",timeout:120000}));
    assert.equal(evaluated.freshGerberOutlineAudit,true);
    assert.equal(evaluated.gerberOutlineFrame.posAndGerberOutlineFrameVerified,true);
    assert.equal(evaluated.gerberOutlineFrame.factoryOriginVerified,false);
    const preview=evaluated.jlcpcbPreview;
    assert.equal(preview.orderReady,false);
    assert.equal(preview.referenceParity,true);
    assert.equal(preview.count,doc.components.length);
    assert.equal(preview.outlineSha256,evaluated.gerberOutlineFrame.sha256);
    assert.ok(preview.files["REVIEW_ONLY-JLCPCB-BOM.csv"].startsWith('"Comment","Designator","Footprint","LCSC Part #"'));
    assert.ok(preview.files["REVIEW_ONLY-JLCPCB-CPL.csv"].startsWith('"Designator","Mid X","Mid Y","Layer","Rotation"'));
    assert.equal(preview.files["REVIEW_ONLY-JLCPCB-CPL.csv"].trim().split("\r\n").length,doc.components.length+1);
    for(const p of evaluated.placements){
      assert.ok(preview.files["REVIEW_ONLY-JLCPCB-BOM.csv"].includes('"'+p.ref+'"'));
      assert.ok(preview.files["REVIEW_ONLY-JLCPCB-CPL.csv"].includes('"'+p.ref+'","'+Number(p.candidateXmm.toFixed(6))+'","'+Number(p.candidateYmm.toFixed(6))+'","Top","'+(Number(p.candidateRotationDeg.toFixed(6))%360)+'"'));
    }
    assert.equal(evaluated.footprintComparison.allNumericMatches,true);
    assert.equal(evaluated.footprintComparison.independentSourceAuthenticated,false);
    assert.equal(evaluated.footprintComparison.orderReady,false);
    assert.equal(evaluated.footprintComparison.geometryEvidenceSha256,createHash("sha256").update(readFileSync(geometryPath)).digest("hex"));
    assert.equal(evaluated.freshIndependentPosAudit,true);
    assert.equal(evaluated.orderReady,false);
    assert.equal(evaluated.supplierAuthenticated,false);
    assert.equal(evaluated.placements.length,doc.components.length);
    assert.equal(evaluated.freshIndependentDrc,false);
    const anchorByRef=new Map(anchor.positions.map(p=>[p.ref,p]));
    for(const p of evaluated.placements){
      const a=anchorByRef.get(p.ref),[dx,dy]=[[.125,-.25],[.25,.125],[-.125,.25],[-.25,-.125]][a.modelRotationDeg/90];
      assert.ok(Math.abs(p.candidateXmm-(a.kiCadXmm+dx))<.000001);
      assert.ok(Math.abs(p.candidateYmm-(a.kiCadYmm+dy))<.000001);
      assert.equal(p.candidateRotationDeg,(a.modelRotationDeg+15)%360);
    }
    // Reuse template admission to check the same archived source without modifying it.
    assert.equal(JSON.stringify(JSON.parse(execFileSync("node",["scripts/shaped-assembly-evidence.mjs",zoneAssemblyDir],{cwd:new URL("../",import.meta.url),encoding:"utf8",timeout:120000}))),originalEvidence);

    }
    const filledAssemblyArchive=new Uint8Array(execFileSync("python3",["-c",
      "from pathlib import Path; import json,sys; from scripts.hosted_shaped_review import package_shaped_review; sys.stdout.buffer.write(package_shaped_review(Path(sys.argv[1]),json.loads(Path(sys.argv[2]).read_bytes()),32*1024*1024,filled_zone=True,assembly_reference=True))",
      zoneAssemblyDir,src],{cwd:new URL("../",import.meta.url),maxBuffer:32*1024*1024}));
    {
      const {importShapedAssemblyEvidence}=await import("../library/browser-independent-review-project.js");
      const session=await importShapedAssemblyEvidence(filledAssemblyArchive);
      const submittedSource=new Uint8Array(readFileSync(src));
      assert.deepEqual((await importShapedAssemblyEvidence(filledAssemblyArchive,submittedSource)).template,session.template);
      const changedSource=JSON.parse(new TextDecoder().decode(submittedSource));
      (changedSource.design??changedSource).board.width+=1;
      await assert.rejects(()=>importShapedAssemblyEvidence(filledAssemblyArchive,new TextEncoder().encode(JSON.stringify(changedSource))));
      assert.equal(session.template.filledZone,true);
      const raw=new Uint8Array(readFileSync(join(dir,"filled-correction.json"))),geometry=new Uint8Array(readFileSync(join(dir,"filled-geometry.json")));
      const result=await session.review(raw,geometry);
      assert.equal(result.footprintComparison.allNumericMatches,true);
      assert.equal(result.jlcpcbPreview.format,"pcbwb-shaped-archived-jlcpcb-table-preview");
      assert.equal(result.jlcpcbPreview.orderReady,false);
      assert.equal(result.jlcpcbPreview.freshGerberOutlineAudit,false);
      assert.equal(result.jlcpcbPreview.count,doc.components.length);
      const {unzipSync:unzipTables}=await import("fflate");
      const tables=unzipTables(await session.previewArchive(raw,geometry));
      assert.deepEqual(Object.keys(tables).sort(),["DO_NOT_ORDER.txt","REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv","review.json"]);
      for(const [name,value] of Object.entries(result.jlcpcbPreview.files))assert.equal(Buffer.from(tables[name]).toString("utf8"),value);
      assert.equal(JSON.parse(Buffer.from(tables["review.json"]).toString("utf8")).jlcpcbPreview.freshIndependentPosAudit,false);
      await assert.rejects(()=>session.previewArchive(raw));
      const all=unzipTables(await session.previewArchive(raw,geometry,{includeFabrication:true}));
      const manifest=JSON.parse(Buffer.from(all["combined-review-manifest.json"]).toString("utf8"));
      assert.equal(manifest.orderReady,false);
      assert.equal(manifest.freshGerberAudit,false);
      assert.equal(manifest.sourceArchiveSha256,createHash("sha256").update(filledAssemblyArchive).digest("hex"));
      for(const [name,value] of Object.entries(unzipTables(filledAssemblyArchive)))assert.deepEqual(all["fabrication-review/"+name],value);
      assert.deepEqual(all["evidence/correction.json"],raw);
      assert.deepEqual(all["evidence/geometry.json"],geometry);
      assert.deepEqual(all["REVIEW_ONLY-JLCPCB-BOM.csv"],tables["REVIEW_ONLY-JLCPCB-BOM.csv"]);
      assert.deepEqual(all["REVIEW_ONLY-JLCPCB-CPL.csv"],tables["REVIEW_ONLY-JLCPCB-CPL.csv"]);
      assert.deepEqual(Object.keys(manifest.files).sort(),Object.keys(all).filter(k=>k!=="combined-review-manifest.json").sort());
      for(const [name,v] of Object.entries(manifest.files)){
        assert.equal(v.bytes,all[name].length);
        assert.equal(v.sha256,createHash("sha256").update(all[name]).digest("hex"));
      }
      await assert.rejects(()=>session.previewArchive(raw,undefined,{includeFabrication:true}));
      await assert.rejects(()=>session.previewArchive(raw,geometry,{includeFabrication:"yes"}));
      assert.equal(result.freshIndependentPosAudit,false);
      assert.equal(result.freshIndependentDrc,false);
      assert.equal(result.orderReady,false);
      assert.equal(result.bareBoardSha256,zoneAssembly.files["bare.kicad_pcb"].sha256);
      await assert.rejects(()=>session.review(raw,zoneBytes("{}")));
      await assert.rejects(()=>importShapedAssemblyEvidence(zoneArchive));
    }
    const combinedOptions={filledZone:true,assemblyReference:true,withGeometry:true};
    const combined=await validateZoneZip(filledAssemblyArchive,zoneSource,combinedOptions);
    assert.equal(combined.partsCount,doc.components.length);
    assert.equal(combined.zoneCount,1);
    assert.equal(combined.filledZones[0].id,z.id);
    assert.equal(combined.orderReady,false);
    await assert.rejects(()=>validateZoneZip(filledAssemblyArchive,zoneSource,zoneOptions));
    await assert.rejects(()=>validateZoneZip(zoneArchive,zoneSource,combinedOptions));
    await assert.rejects(()=>validateZoneZip(filledAssemblyArchive,zoneSource,{assemblyReference:true}));
    const combinedMembers=unzipZone(filledAssemblyArchive);
    for(const mutate of [m=>delete m.independentAnchorEvidence,
      m=>m.independentAnchorEvidence.bareBoardSha256="0".repeat(64),
      m=>m.independentAnchorEvidence.boardSha256="0".repeat(64),
      m=>m.independentAnchorEvidence.format="pcbwb-shaped-independent-anchor-audit",
      m=>m.independentAnchorEvidence.positions[0].kiCadXmm+=1,
      m=>m.assemblyReference.centroidVerified=true,
      m=>m.filledPadParity.filledBoardSha256="0".repeat(64)]){
      const changed=structuredClone(zoneAssembly);mutate(changed);
      await assert.rejects(()=>validateZoneZip(zipZone({...combinedMembers,"review-manifest.json":zoneBytes(JSON.stringify(changed))}),zoneSource,combinedOptions));
    }
    const zoneMembers=unzipZone(zoneArchive);
    for(const mutate of [m=>m.zoneParity[0].filledPolygons++,m=>m.zoneParity[0].net="wrong",
      m=>m.filledPadParity.filledBoardSha256="0".repeat(64),m=>m.plotEvidence.drill.sha256="0".repeat(64),
      m=>m.orderReady=true]){
      const changed=structuredClone(plotted);mutate(changed);
      await assert.rejects(()=>validateZoneZip(zipZone({...zoneMembers,"review-manifest.json":zoneBytes(JSON.stringify(changed))}),zoneSource,zoneOptions));
    }
    const verifyPlot=String.raw`
import json,sys
from pathlib import Path
from scripts.mixed_copper_audit import audit_mixed_copper
from scripts.detached_net_audit import audit_filled_route_parity, audit_filled_pad_parity
from scripts.filled_outline_audit import audit_filled_outline_parity
import re
p=Path(sys.argv[1]); r=json.load(sys.stdin)
paths=[x for x in (p/"plots").iterdir() if x.suffix.lower()!=".drl"]
filled=(p/"reference.kicad_pcb").read_text()
kwargs=dict(board=r["board"],verify_paste=True,verify_mask=True,common_mount_review=True,
    filled_board=filled,four_layer=r["four"],allow_shaped_plated=True)
def reject(fn):
    try: fn()
    except ValueError: return
    raise AssertionError("invalid shaped filled plot admitted")
bare=(p/"bare.kicad_pcb").read_text()
route_report=audit_filled_route_parity(bare,filled)
assert route_report["serializedRouteParityVerified"] is True
pad_report=audit_filled_pad_parity(bare,filled)
assert pad_report["serializedPadParityVerified"] is True
outline_report=audit_filled_outline_parity(bare,filled,r["board"])
assert outline_report["serializedOutlineParityVerified"] is True
bad,n=re.subn(r'(\(gr_rect\b\s*\(start\s+)([-0-9.]+)(\s+)',
    lambda m:m[1]+str(float(m[2])+0.01)+m[3],filled,count=1)
assert n==1
reject(lambda: audit_filled_outline_parity(bare,bad,r["board"]))
bad=filled.rstrip()[:-1]+' (gr_line (start 80 80) (end 81 81) (stroke (width 0.05) (type default)) (layer "Edge.Cuts")))'
reject(lambda: audit_filled_outline_parity(bare,bad,r["board"]))
reject(lambda: audit_filled_outline_parity(bare,filled,dict(r["board"],width=r["board"]["width"]+0.01)))
# Alter actual saved pad dimensions or net assignments, not the source model.
bad,n=re.subn(r'(\(pad\b.*?\(size\s+)([0-9.]+)(\s+)',
    lambda m:m[1]+str(float(m[2])+0.01)+m[3],filled,count=1,flags=re.S)
assert n==1
reject(lambda: audit_filled_pad_parity(bare,bad))
bad,n=re.subn(r'(\(pad\b.*?\(net\s+)(?:"[^"]+"|[0-9]+)(\))',
    lambda m:m[1]+'"UNKNOWN_TEST_NET"'+m[2],filled,count=1,flags=re.S)
assert n==1
reject(lambda: audit_filled_pad_parity(bare,bad))
# Modify a real saved segment, retaining syntactically valid KiCad data.
bad,n=re.subn(r'(\(segment\b.*?\(width\s+)([0-9.]+)(\))',
    lambda m:m[1]+str(float(m[2])+0.01)+m[3],filled,count=1,flags=re.S)
assert n==1
reject(lambda: audit_filled_route_parity(bare,bad))
bad,n=re.subn(r'(\(segment\b.*?\(net\s+)(?:"[^"]+"|[0-9]+)(\))',
    lambda m:m[1]+'"UNKNOWN_TEST_NET"'+m[2],filled,count=1,flags=re.S)
assert n==1
reject(lambda: audit_filled_route_parity(bare,bad))
reject(lambda: audit_mixed_copper(r["preview"],paths,**kwargs))
reject(lambda: audit_mixed_copper(dict(r["preview"],ratlines=[{"net":"N1"}]),paths,allow_shaped_filled=True,**kwargs))
report=audit_mixed_copper(r["preview"],paths,allow_shaped_filled=True,**kwargs)
layer=r["layer"]; copper=p/"plots"/report["layers"][layer]["file"]
original=copper.read_bytes()
try:
    # A filled region cannot be silently dropped or ignored.
    start=original.index(b"G36*"); end=original.index(b"G37*",start)+4
    copper.write_bytes(original[:start]+original[end:])
    reject(lambda: audit_mixed_copper(r["preview"],paths,allow_shaped_filled=True,**kwargs))
finally: copper.write_bytes(original)
`;
    execFileSync("python3",["-c",verifyPlot,plotDir],{cwd:new URL("../",import.meta.url),
      input:JSON.stringify({board:{width:doc.board.width,height:doc.board.height},preview:candidate.report.preview,four,layer:four?"In1.Cu":"F.Cu"})});
    assert.throws(()=>exportShapedZoneReview(src,plotDir,{includeGerbers:true}));
    assert.throws(()=>exportShapedZoneReview(src,join(dir,"invalid-option"),{includeGerbers:1}));
    assert.equal(existsSync(join(dir,"invalid-option")),false);
    for(const [name,record] of Object.entries(m.files)){
      const bytes=readFileSync(join(out,name));
      assert.equal(bytes.length,record.bytes);
      assert.equal(createHash("sha256").update(bytes).digest("hex"),record.sha256);
    }
    assert.throws(()=>exportShapedZoneReview(src,out));
    assert.equal(readFileSync(src,"utf8"),snapshot);
    writeFileSync(src,JSON.stringify({...input,zones:[z,{...z,id:"Z2"}]}));
    assert.throws(()=>exportShapedZoneReview(src,join(dir,"denied")));
    assert.equal(existsSync(join(dir,"denied")),false);
    // The same shaped reference and 2/4-layer fixture now uses copper rather
    // than a trace for one net. Real independent DRC must resolve that gap.
    const gapPath=join(dir,"gap-design.json"),gapOut=join(dir,"gap-plots");
    const gapSource=JSON.stringify({...gapInput,zones:[four?z:{...z,bounds:{xMin:-12,xMax:12,yMin:-5,yMax:-1.5}}]});
    writeFileSync(gapPath,gapSource);
    const connected=exportShapedZoneReview(gapPath,gapOut,{includeGerbers:true});
    assert.equal(connected.drc.unconnected,0);
    assert.equal(connected.drc.errors,0);
    assert.equal(connected.orderReady,false);
    assert.equal(connected.bareNetParity.tracks,plotted.bareNetParity.tracks-1);
    assert.equal(connected.filledRouteParity.tracks,connected.bareNetParity.tracks);
    const gapZip=new Uint8Array(execFileSync("python3",["-c",
      "from pathlib import Path; import json,sys; from scripts.hosted_shaped_review import package_shaped_review; sys.stdout.buffer.write(package_shaped_review(Path(sys.argv[1]),json.loads(Path(sys.argv[2]).read_bytes()),32*1024*1024,filled_zone=True))",
      gapOut,gapPath],{cwd:new URL("../",import.meta.url),maxBuffer:32*1024*1024}));
    const gapSummary=await validateZoneZip(gapZip,new Uint8Array(readFileSync(gapPath)),zoneOptions);
    assert.equal(gapSummary.zoneCount,1);
    assert.equal(gapSummary.orderReady,false);
    const gapPreview=await validateZoneZip(gapZip,new Uint8Array(readFileSync(gapPath)),{...zoneOptions,withGeometry:true});
    assert.equal(gapPreview.filledZones.length,1);
    assert.equal(gapPreview.filledZones[0].contours.length,connected.zoneParity[0].filledPolygons);
    const {localThtConnectivityView}=await import("../site/local-tht-command.js");
    const previewSnapshot={report:gapCandidate.report},base={};
    const review={snapshot:previewSnapshot,base,zones:gapPreview.filledZones};
    assert.equal(localThtConnectivityView(previewSnapshot,base,review).ratlines.length,0);
    assert.equal(localThtConnectivityView(previewSnapshot,base,review,true).ratlines.length,1);
    assert.equal(localThtConnectivityView({...previewSnapshot},base,review).ratlines.length,1);
    assert.equal(localThtConnectivityView(previewSnapshot,{},review).zones.length,0);
    assert.equal(readFileSync(gapPath,"utf8"),gapSource);
    // Same net label but the zone cannot touch either pad. A name match alone
    // must never admit a manufacturing archive.
    writeFileSync(gapPath,JSON.stringify({...gapInput,zones:[{...z,bounds:{xMin:-1,xMax:1,yMin:10,yMax:12}}]}));
    assert.equal(prepareShapedZoneReview(JSON.parse(readFileSync(gapPath,"utf8"))).report.preview.ratlines.length,1);
    const isolatedOut=join(dir,"isolated-zone");
    assert.throws(()=>exportShapedZoneReview(gapPath,isolatedOut,{includeGerbers:true}),/Independent shaped zone DRC rejected/);
    assert.equal(existsSync(isolatedOut),false);
    console.log("Shaped zone fill and zone-only connectivity candidate passed",four?4:2);
  }finally{rmSync(dir,{recursive:true,force:true});}
}


// Catalog-bound mixed connector/resistor coupons, with nominal shaped copper
// and synthetic placement corrections only. Both layer stacks use the real
// repository catalog; no stock, physical centroid or factory qualification.
for(const version of [1,2]){
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-paired-catalog-"));
  try{
    const catalogPath=new URL("../library/catalog.json",import.meta.url);
    const registered=registeredRoundThtReference("C158012");
    const contact={...registered,format:"pcbwb-shaped-tht-reference",
      drawing:registered.drawing+"; square pin 1 is a synthetic CI copper choice, not a JST dimension",
      pads:registered.pads.map(({diameter,...p})=>({...p,shape:p.pin==="1"?"rect":"circle",width:diameter,height:diameter}))};
    const passive=JSON.parse(readFileSync(new URL("./fixtures/uniroyal-independent-land-pattern.json",import.meta.url),"utf8"));
    const ep=(ref,pin)=>({ref,pin});
    const doc={format:"pcbwb-detached-round-tht-board",version,
      board:{width:30,height:30,...(version===2?{copperLayerCount:4}:{})},
      components:[{ref:"J1",reference:contact,pcb:{x:0,y:-8,rotation:0}},
        {ref:"J2",reference:contact,pcb:{x:0,y:8,rotation:0}},
        {ref:"R1",reference:passive,pcb:{x:0,y:0,rotation:0}}],
      nets:[{name:"A",pins:[ep("J1","1"),ep("R1","2"),ep("J2","1")]},
        {name:"B",pins:[ep("J1","2"),ep("R1","1"),ep("J2","2")]}],routes:[]};
    for(const n of doc.nets)for(let i=1;i<n.pins.length;i++)
      doc.routes.push({id:"T"+(doc.routes.length+1),net:n.name,from:n.pins[i-1],to:n.pins[i],layer:"top",width:.3,waypoints:[]});
    if(version===2)for(const c of doc.components)c.pcb={x:-c.pcb.y||0,y:c.pcb.x,rotation:90};
    const input=join(dir,"design.json"),review=join(dir,"review"),output=join(dir,"tables");
    // A shaped tag with only round plated pads is outside this export scope.
    const roundOnly=JSON.parse(JSON.stringify(doc));
    for(const c of roundOnly.components)if(c.reference.format==="pcbwb-shaped-tht-reference")
      for(const p of c.reference.pads)p.shape="circle";
    writeFileSync(input,JSON.stringify(roundOnly));
    assert.throws(()=>exportShapedReview(input,review,{assemblyReference:true}),/Expected shaped plated net inventory/);
    assert.equal(existsSync(review),false);
    writeFileSync(input,JSON.stringify(doc));
    const exported=exportShapedReview(input,review,{assemblyReference:true});
    assert.equal(exported.drc.unconnected,0);
    assert.equal(exported.drc.errors,0);
    const digest=x=>createHash("sha256").update(x).digest("hex");
    const run=(args,opts={})=>execFileSync(process.execPath,["scripts/shaped-assembly-evidence.mjs",review,...args],
      {cwd:new URL("../",import.meta.url),encoding:"utf8",timeout:120000,stdio:"pipe",...opts});
    const ev=JSON.parse(run([])),bindingPath=join(dir,"binding.json"),evidencePath=join(dir,"evidence.json"),geometryPath=join(dir,"geometry.json");
    const binding={format:"pcbwb-tht-supplier-bindings",version:1,designSha256:ev.designSha256,
      bindings:["J1","J2"].map(ref=>({ref,lcsc:"C158012"}))};
    writeFileSync(bindingPath,JSON.stringify(binding));
    for(const p of ev.placements){
      const code=p.declaredLcsc??"C158012";
      Object.assign(p,{supplierLcsc:code,supplierUrl:"https://jlcpcb.com/partdetail/"+code,
        supplierSource:"Registered catalog identity; CI only",offsetXmm:0,offsetYmm:0,angleOffsetDeg:0,
        datumSource:"Synthetic CI offset only",orientationSource:"Synthetic CI orientation only"});
    }
    writeFileSync(evidencePath,JSON.stringify(ev));
    const geometry={format:"pcbwb-shaped-footprint-comparison-input",version:1,
      ...Object.fromEntries(["designSha256","boardSha256","manifestSha256"].map(k=>[k,ev[k]])),
      evidenceSha256:digest(readFileSync(evidencePath)),
      entries:ev.placements.map(p=>({ref:p.ref,supplierLcsc:p.supplierLcsc,
        reference:{...doc.components.find(c=>c.ref===p.ref).reference,
          source:"https://example.invalid/second-transcription",drawing:"Synthetic second transcription only"}}))};
    writeFileSync(geometryPath,JSON.stringify(geometry));
    const args=[evidencePath,"--compare-footprints",geometryPath,"--preview-jlcpcb","--match-catalog","--tht-bindings",bindingPath,"--catalog-output",output];
    const report=JSON.parse(run(args)),m=JSON.parse(readFileSync(join(output,"review-manifest.json"),"utf8"));
    assert.equal(report.catalogBomParity.count,3);
    assert.equal(report.catalogBomParity.groupCount,2);
    assert.equal(m.catalogPlacementIdentityParity,true);
    assert.equal(m.orderReady,false);
    assert.equal(m.catalogFileSha256,digest(readFileSync(catalogPath)));
    assert.equal(m.bindingFileSha256,digest(readFileSync(bindingPath)));
    assert.equal(m.designSha256,digest(readFileSync(join(review,"design.json"))));
    assert.equal(m.evidenceSha256,digest(readFileSync(evidencePath)));
    assert.deepEqual(readdirSync(output).sort(),["DO_NOT_ORDER.txt","REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv","review-manifest.json"]);
    for(const [name,record] of Object.entries(m.files)){
      const bytes=readFileSync(join(output,name));
      assert.equal(bytes.length,record.bytes);
      assert.equal(digest(bytes),record.sha256);
    }
    const bom=readFileSync(join(output,"REVIEW_ONLY-JLCPCB-BOM.csv"),"utf8");
    assert.equal(bom,report.catalogBomParity.files["REVIEW_ONLY-catalog-identity-BOM.csv"]);
    assert.ok(bom.includes('"J1,J2"')&&bom.includes('"C17414"')&&bom.includes('"C158012"'));
    assert.equal(readFileSync(join(output,"REVIEW_ONLY-JLCPCB-CPL.csv"),"utf8"),report.jlcpcbPreview.files["REVIEW_ONLY-JLCPCB-CPL.csv"]);
    assert.throws(()=>run(args),e=>e.status===1&&e.stdout.length===0);
    assert.equal(readFileSync(join(output,"REVIEW_ONLY-JLCPCB-BOM.csv"),"utf8"),bom);
    const denied=join(dir,"denied"),badArgs=[...args.slice(0,-1),denied];
    writeFileSync(bindingPath,JSON.stringify({...binding,designSha256:"0".repeat(64)}));
    assert.throws(()=>run(badArgs),e=>e.status===1&&e.stdout.length===0);
    assert.equal(existsSync(denied),false);
    assert.throws(()=>run([evidencePath,"--compare-footprints",geometryPath,"--preview-jlcpcb","--catalog-output",denied]),e=>e.status===1&&e.stdout.length===0);
    assert.equal(existsSync(denied),false);
    // Browser consumer must reproduce the pair without elevating archive trust.
    const archive=new Uint8Array(execFileSync("python3",["-c",
      "from pathlib import Path; import json,sys; from scripts.hosted_shaped_review import package_shaped_review; sys.stdout.buffer.write(package_shaped_review(Path(sys.argv[1]),json.loads(Path(sys.argv[2]).read_bytes()),32*1024*1024,assembly_reference=True))",
      review,input],{cwd:new URL("../",import.meta.url),maxBuffer:32*1024*1024}));
    const {importShapedAssemblyEvidence}=await import("../library/browser-independent-review-project.js");
    const {unzipSync}=await import("fflate");
    const session=await importShapedAssemblyEvidence(archive);
    const raw=new Uint8Array(readFileSync(evidencePath)),geo=new Uint8Array(readFileSync(geometryPath));
    const sidecar=new TextEncoder().encode(JSON.stringify(binding));
    assert.equal(session.template.designSha256,binding.designSha256);
    const choices=session.catalogBindingChoices();
    assert.deepEqual(choices.map(r=>r.ref).sort(),["J1","J2"]);
    assert.ok(choices.every(r=>r.choices.includes("C158012")));
    const direct=session.catalogBindingBytes(binding.bindings);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(direct)),binding);
    assert.throws(()=>session.catalogBindingBytes([]));
    assert.throws(()=>session.catalogBindingBytes([{ref:"J1",lcsc:"C158012"}]));
    assert.throws(()=>session.catalogBindingBytes([{ref:"J1",lcsc:"C17414"},{ref:"J2",lcsc:"C158012"}]));
    const directPair=unzipSync(await session.catalogPreviewArchive(raw,geo,direct));
    const pair=unzipSync(await session.catalogPreviewArchive(raw,geo,sidecar));
    for(const name of ["REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv"])assert.deepEqual(directPair[name],pair[name]);
    const decode=x=>new TextDecoder().decode(x);
    const archived=JSON.parse(decode(pair["review-manifest.json"]));
    assert.equal(archived.format,"pcbwb-shaped-archived-catalog-placement-files");
    assert.equal(archived.count,3);assert.equal(archived.groupCount,2);
    assert.equal(archived.catalogPlacementIdentityParity,true);
    for(const k of ["freshIndependentPosAudit","freshIndependentDrc","freshGerberAudit","freshGerberOutlineAudit","archiveAuthenticated","orderReady"])
      assert.equal(archived[k],false);
    assert.equal(archived.sourceArchiveSha256,digest(archive));
    assert.equal(archived.bindingFileSha256,digest(sidecar));
    assert.equal(archived.catalogSnapshotSha256,digest(pair["evidence/catalog-snapshot.json"]));
    assert.equal(decode(pair["REVIEW_ONLY-JLCPCB-BOM.csv"]),bom);
    assert.equal(decode(pair["REVIEW_ONLY-JLCPCB-CPL.csv"]),report.jlcpcbPreview.files["REVIEW_ONLY-JLCPCB-CPL.csv"]);
    assert.equal(Object.keys(pair).length,Object.keys(archived.files).length+1);
    for(const [name,v] of Object.entries(archived.files)){
      assert.equal(pair[name].length,v.bytes);assert.equal(digest(pair[name]),v.sha256);
    }
    await assert.rejects(()=>session.catalogPreviewArchive(raw,geo));
    await assert.rejects(()=>session.catalogPreviewArchive(raw,geo,new Uint8Array(65537)));
    await assert.rejects(()=>session.catalogPreviewArchive(raw,geo,new TextEncoder().encode(JSON.stringify({...binding,designSha256:"0".repeat(64)}))));
    await assert.rejects(()=>session.catalogPreviewArchive(raw,undefined,sidecar));
    const combinedBytes=await session.catalogPreviewArchive(raw,geo,sidecar,{includeFabrication:true});
    const combined=unzipSync(combinedBytes);
    // Independently re-read the actual ZIP bytes using Python's ZIP and SHA-256
    // implementation, not the browser exporter or its in-memory manifest.
    const combinedPath=join(dir,"catalog-combined.zip"),sourceZipPath=join(dir,"catalog-source.zip");
    writeFileSync(combinedPath,combinedBytes);
    writeFileSync(sourceZipPath,archive);
    const verifyArgs=["scripts/verify_catalog_combined.py",combinedPath,sourceZipPath];
    const verifyCombined=()=>JSON.parse(execFileSync("python3",verifyArgs,{cwd:new URL("../",import.meta.url),encoding:"utf8",stdio:["ignore","pipe","pipe"]}));
    const verified=verifyCombined();
    const verifyUpload=(a,b)=>JSON.parse(execFileSync("python3",["-c","import sys; from scripts.hosted_catalog_verify import verify_upload; sys.stdout.buffer.write(verify_upload(sys.stdin.buffer.read()))"],{cwd:new URL("../",import.meta.url),input:JSON.stringify({combined:Buffer.from(a).toString("base64"),source:Buffer.from(b).toString("base64")}),encoding:"utf8",stdio:["pipe","pipe","pipe"]}));
    const uploadVerified=verifyUpload(combinedBytes,archive);
    assert.deepEqual(uploadVerified,{...verified,combinedArchiveSha256:digest(combinedBytes)});
    assert.throws(()=>verifyUpload(new Uint8Array([1,2]),archive));
    // Optional CI handoff: actual successful synthetic KiCad archive pairs only.
    if(process.env.PCBWB_CATALOG_VERIFY_FIXTURES){
      const out=join(process.env.PCBWB_CATALOG_VERIFY_FIXTURES,String(version===2?4:2));
      mkdirSync(out,{recursive:true});
      writeFileSync(join(out,"combined.zip"),combinedBytes);
      writeFileSync(join(out,"source.zip"),archive);
    }
    console.log("Hosted independent verification adapter passed",version===2?4:2);
    assert.equal(verified.archiveByteParity,true);
    assert.equal(verified.catalogIdentityParity,true);
    assert.equal(verified.placementCorrectionParity,true);
    assert.equal(verified.componentCount,3);
    assert.equal(verified.groupCount,2);
    assert.equal(verified.sourceArchiveSha256,digest(archive));
    assert.equal(verified.orderReady,false);
    assert.equal(verified.freshIndependentDrc,false);
    assert.equal(verified.fileCount,Object.keys(combined).length);
    const {zipSync}=await import("fflate");
    writeFileSync(combinedPath,zipSync({...combined,"REVIEW_ONLY-JLCPCB-BOM.csv":new TextEncoder().encode("tampered")}));
    assert.throws(verifyCombined,e=>e.status===1&&e.stdout.length===0);
    // An attacker can recompute the outer manifest hashes; still reject
    // semantically inconsistent BOM identity and CPL side.
    for(const [name,from,to] of [
      ["REVIEW_ONLY-JLCPCB-BOM.csv",'"C158012"','"C17414"'],
      ["REVIEW_ONLY-JLCPCB-CPL.csv",'"Top"','"Bottom"']
    ]){
      const tampered={...combined};
      const originalText=decode(tampered[name]),changed=originalText.replace(from,to);
      assert.notEqual(changed,originalText);
      tampered[name]=new TextEncoder().encode(changed);
      const altered=JSON.parse(decode(tampered["review-manifest.json"]));
      altered.files[name]={bytes:tampered[name].length,sha256:digest(tampered[name])};
      tampered["review-manifest.json"]=new TextEncoder().encode(JSON.stringify(altered));
      writeFileSync(combinedPath,zipSync(tampered));
      assert.throws(verifyCombined,e=>e.status===1&&e.stdout.length===0&&/BOM grouping mismatch|CPL identity or side mismatch/.test(String(e.stderr)));
    }
    writeFileSync(combinedPath,combinedBytes);
    writeFileSync(sourceZipPath,zipSync(unzipSync(archive)));
    // The source digest binds the original ZIP bytes, not just its inventory.
    if(digest(readFileSync(sourceZipPath))!==digest(archive))
      assert.throws(verifyCombined,e=>e.status===1&&e.stdout.length===0);
    writeFileSync(sourceZipPath,archive);
    console.log("Independent combined ZIP source parity passed",version===2?4:2);
    const cm=JSON.parse(decode(combined["review-manifest.json"]));
    assert.equal(cm.format,"pcbwb-shaped-archived-catalog-combined-review");
    assert.equal(cm.manufacturingQualified,false);
    for(const k of ["freshIndependentPosAudit","freshIndependentDrc","freshGerberAudit","freshGerberOutlineAudit","archiveAuthenticated","orderReady","assemblyVerified"])
      assert.equal(cm[k],false);
    assert.equal(cm.sourceArchiveSha256,digest(archive));
    for(const name of Object.keys(pair).filter(n=>n!=="review-manifest.json"))assert.deepEqual(combined[name],pair[name]);
    const original=unzipSync(archive);
    assert.deepEqual(Object.keys(combined).sort(),[...Object.keys(pair),...Object.keys(original).map(n=>"fabrication-review/"+n)].sort());
    for(const [name,value] of Object.entries(original))assert.deepEqual(combined["fabrication-review/"+name],value);
    assert.equal(Object.keys(combined).length,Object.keys(cm.files).length+1);
    for(const [name,v] of Object.entries(cm.files)){
      assert.equal(combined[name].length,v.bytes);assert.equal(digest(combined[name]),v.sha256);
    }
    await assert.rejects(()=>session.catalogPreviewArchive(raw,geo,null,{includeFabrication:true}));
    await assert.rejects(()=>session.catalogPreviewArchive(raw,geo,sidecar,{includeFabrication:"true"}));
    console.log("Archived catalog-bound fabrication and assembly ZIP passed",version===2?4:2);
    console.log("Archived catalog-bound grouped BOM/CPL ZIP passed",version===2?4:2);
    console.log("Catalog-bound grouped BOM/CPL files passed",version===2?4:2);
  }finally{rmSync(dir,{recursive:true,force:true});}
}
