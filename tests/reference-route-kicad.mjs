// CI integration: exact live-resolved pads from the normal build, not nominal geometry.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {searchResults,partReviewRequest} from "../site/live-part-search.js";
import {routeEndpoint} from "../site/route-geometry.js";
import {enableIndependentRegisteredDraft,enableRegisteredDraft,disableRegisteredDraft,workspaceDocument,resolveWorkspace} from "../site/draft-workspace.js";
import {webcrypto,createHash} from "node:crypto";
import {unzipSync,zipSync,strFromU8} from "fflate";
import {browserIndependentReviewZip,hostedIndependentDrcSummary,importHostedAssemblyEvidence} from "../library/browser-independent-review-project.js";
import {adoptWorkspaceRoutePlan} from "../site/reference-route-preview.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {savedWorkspaceReviewBoard} from "../site/saved-workspace-review.js";
import {auditWorkspaceIndependentCopper} from "../scripts/workspace-independent-copper-audit.mjs";
import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
import {auditIndependentProcessDeclarations} from "../scripts/independent-process-declarations.js";
import {createProject,applyEdit} from "../site/project-model.js";
import {inspectReferenceDrc,referenceReviewBundle,inspectReferenceReviewBundle,inspectSavedWorkspaceDrc} from "../site/reference-drc-preview.js";


import {stableStandaloneUuids} from "../scripts/verify-independent-footprint.mjs";
{
  const sample='  (uuid "12345678-1234-1234-1234-123456789abc")\n  (at 1 2)\n  (uuid "87654321-4321-4321-4321-cba987654321")\n';
  const other=sample.replace("123456789abc","abcdef123456").replace("cba987654321","123456abcdef");
  const normalized=stableStandaloneUuids(sample,"source");
  assert.equal(normalized,stableStandaloneUuids(other,"source"));
  assert.equal(normalized,stableStandaloneUuids(normalized,"source"));
  assert.notEqual(normalized,stableStandaloneUuids(sample,"other"));
  assert.equal(normalized.split("\n")[1],"  (at 1 2)");
  assert.notEqual(normalized.split("\n")[0],normalized.split("\n")[2]);
  assert.equal(stableStandaloneUuids('(descr "(uuid invalid)")',"source"),'(descr "(uuid invalid)")');
}

import {validateHostedCorrection} from "../site/assembly-evidence-model.js";
function verifyHostedCorrection(zip,requestBytes){
  const anchor=JSON.parse(strFromU8(zip["anchors/anchor-audit.json"]));
  const corrections=JSON.parse(strFromU8(zip["anchors/assembly-correction-template.json"]));
  for(const p of corrections.placements)Object.assign(p,{offsetXmm:1,offsetYmm:2,angleOffsetDeg:-90,datumSource:"Synthetic test datum",orientationSource:"Synthetic test angle"});
  const request={...JSON.parse(requestBytes.toString()),reviewManifest:strFromU8(zip["review/manifest.json"]),corrections};
  const input=Buffer.from(JSON.stringify(request));
  const result=JSON.parse(execFileSync("python3",["-c",
    "import sys; from scripts.manufacturing_server import independent_assembly_correction; sys.stdout.buffer.write(independent_assembly_correction(sys.stdin.buffer.read()))"],
    {input,timeout:240000,maxBuffer:4*1024*1024}));
  const requestHash=createHash("sha256").update(input).digest("hex");
  assert.equal(validateHostedCorrection(result,corrections,anchor,requestHash),result);
  for(const mutate of [
    p=>{p.orderReady=true},p=>{p.requestSha256="0".repeat(64)},
    p=>{p.placements[0].candidateXmm+=1},p=>{p.placements[0].correction.datumSource+=" altered"},
    p=>{p.anchorAudit.placements[0].kiCadYmm+=1},p=>{p.placements.pop()}
  ]){
    const altered=structuredClone(result);mutate(altered);
    assert.throws(()=>validateHostedCorrection(altered,corrections,anchor,requestHash),/一致しません/);
  }
  assert.equal(result.format,"pcbwb-independent-assembly-correction-review");
  assert.equal(result.requestSha256,createHash("sha256").update(input).digest("hex"));
  assert.equal(result.inputReviewManifestSha256,anchor.reviewManifestSha256);
  assert.equal(result.boardSha256,anchor.boardSha256);
  assert.equal(result.revisionSha256,anchor.revisionSha256);
  assert.equal(result.freshIndependentDrc,true);
  for(const key of ["orderReady","sourceAuthenticated","centroidVerified","rotationVerified","assemblyVerified"])assert.equal(result[key],false);
  for(const p of result.placements){
    const a=anchor.placements.find(v=>v.ref===p.ref);
    const [dx,dy]=[[1,2],[-2,1],[-1,-2],[2,-1]][a.modelRotationDeg/90];
    assert.ok(Math.abs(p.candidateXmm-(a.kiCadXmm+dx))<1e-6);
    assert.ok(Math.abs(p.candidateYmm-(a.kiCadYmm+dy))<1e-6);
    assert.equal(p.candidateRotationDeg,(a.modelRotationDeg+270)%360);
  }
  assert.equal(result.placements.length,anchor.placements.length);
  console.log(JSON.stringify({hostedIndependentCorrection:true,parts:result.placements.length,orderReady:false}));
}

async function verifyHostedEvidenceTemplate(zip,expectedParts){
  const anchor=JSON.parse(strFromU8(zip["anchors/anchor-audit.json"]));
  const template=JSON.parse(strFromU8(zip["anchors/assembly-correction-template.json"]));
  assert.deepEqual(Object.keys(template).sort(),["format","version","revisionSha256","boardSha256","reviewManifestSha256","placements"].sort());
  assert.equal(template.format,"pcbwb-independent-assembly-correction-input");
  assert.equal(template.version,1);
  for(const key of ["revisionSha256","boardSha256","reviewManifestSha256"])assert.equal(template[key],anchor[key]);
  assert.equal(template.placements.length,expectedParts);
  assert.deepEqual(template.placements.map(p=>p.ref).sort(),anchor.placements.map(p=>p.ref).sort());
  for(const row of template.placements){
    assert.equal(row.side,"Top");
    assert.match(row.lcsc,/^C[1-9][0-9]{0,11}$/);
    assert.ok(row.manufacturerPart&&row.package);
    for(const key of ["offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"])assert.equal(row[key],null);
  }
  const imported=await importHostedAssemblyEvidence(zipSync(zip));
  assert.deepEqual(imported,{template,anchor,reviewManifest:strFromU8(zip["review/manifest.json"]),workspace:JSON.parse(strFromU8(zip["source-request.json"])).workspace});
  const name="anchors/assembly-correction-template.json";
  const missing={...zip};delete missing[name];
  await assert.rejects(()=>importHostedAssemblyEvidence(zipSync(missing)),/不足/);
  for(const change of [
    t=>{t.placements[0].offsetXmm=0},
    t=>{t.placements[0].manufacturerPart+=" modified"},
    t=>{t.placements[0].package+=" modified"},
    t=>{t.boardSha256="0".repeat(64)},
    t=>{t.placements[0].lcsc="C999999999999"}
  ]){
    const t=structuredClone(template);change(t);
    await assert.rejects(()=>importHostedAssemblyEvidence(zipSync({...zip,[name]:new TextEncoder().encode(JSON.stringify(t))})),/一致しません|不正/);
  }
}
const read=p=>JSON.parse(readFileSync(p,"utf8"));
const full=read("dist/catalog.json"),fp=read("dist/footprint-preview.json");
const base={...full,parts:full.parts.filter(p=>p.lcsc!=="C5423")};
const [candidate]=read("library/candidates/lm358dr.json");
const [hit]=searchResults({components:[{lcsc:5423,mfr:"LM358DR",package:"soic-8"}]},"C5423",base);
const request=partReviewRequest(hit,"C5423","2026-12-01T04:30:00.000Z");
const preview={format:"pcbwb-draft-footprint-preview",version:1,lcsc:"C5423",
  manufacturerPart:candidate.manufacturerPart,package:candidate.package,pinCount:8,
  source:"exact LCSC footprint resolver",scope:"reference-only",geometryReviewed:false,orderReady:false,
  pads:[],previewPads:fp.parts.C5423.previewPads};
const pads=preview.previewPads;
const side=sign=>pads.filter(p=>sign*p.x>0).sort((a,b)=>a.y-b.y);
const right=side(1),left=side(-1);
assert.equal(right.length,4);assert.equal(left.length,4);
const pos=(x,y)=>({x,y,rotation:0});
const physical=new Set(["shorting_items","clearance","copper_edge_clearance","track_width","tracks_crossing","hole_clearance"]);
const dir=mkdtempSync(join(tmpdir(),"pcbwb-drc-fixtures-"));
try{
  execFileSync("node",["--test","tests/workspace-plot-integrity.test.mjs","tests/assembly-outline-frame.test.mjs","tests/four-layer-route.test.mjs"],{stdio:"inherit",timeout:30000});
  const cp=join(dir,"catalog.json"),wp=join(dir,"workspace.json"),rp=join(dir,"plan.json"),fpp=join(dir,"footprints.json");
  writeFileSync(cp,JSON.stringify(base));writeFileSync(fpp,JSON.stringify(fp));
  const invoke=(exe,args)=>JSON.parse(execFileSync(exe,args,{encoding:"utf8",timeout:150000,maxBuffer:8*1024*1024}));
  // Fresh independent POS audit feeds explicit user-evidence corrections.
  // These synthetic offsets are regression data, never supplier qualification.
  const verifyIndependentCorrections=(catalog,workspace,review,anchor,tag)=>{
    const args=["-m","scripts.independent_assembly_candidate",catalog,workspace,review,"--footprints",fpp];
    const template=invoke("python3",args);
    assert.equal(template.format,"pcbwb-independent-assembly-correction-input");
    assert.equal(template.boardSha256,anchor.boardSha256);
    assert.equal(template.revisionSha256,anchor.revisionSha256);
    assert.equal(template.reviewManifestSha256,anchor.reviewManifestSha256);
    assert.equal(template.placements.length,anchor.placements.length);
    for(const p of template.placements)for(const k of ["offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"])
      assert.equal(p[k],null);
    const evidence=join(dir,"independent-correction-"+tag+".json");
    writeFileSync(evidence,JSON.stringify(template));
    assert.throws(()=>invoke("python3",[...args,"--corrections",evidence]));
    for(const p of template.placements)Object.assign(p,{offsetXmm:.25,offsetYmm:.5,angleOffsetDeg:90,
      datumSource:"Synthetic fixture only",orientationSource:"Synthetic fixture only"});
    writeFileSync(evidence,JSON.stringify(template));
    const report=invoke("python3",[...args,"--corrections",evidence]);
    assert.equal(report.format,"pcbwb-independent-assembly-correction-review");
    assert.equal(report.boardSha256,anchor.boardSha256);
    assert.equal(report.reviewManifestSha256,anchor.reviewManifestSha256);
    for(const k of ["orderReady","assemblyVerified","centroidVerified","rotationVerified","sourceAuthenticated"])
      assert.equal(report[k],false);
    for(const p of report.placements){
      const a=anchor.placements.find(x=>x.ref===p.ref);
      const [dx,dy]=[[.25,.5],[-.5,.25],[-.25,-.5],[.5,-.25]][a.modelRotationDeg/90];
      assert.ok(Math.abs(p.candidateXmm-a.kiCadXmm-dx)<1e-6);
      assert.ok(Math.abs(p.candidateYmm-a.kiCadYmm-dy)<1e-6);
      assert.equal(p.candidateRotationDeg,(a.modelRotationDeg+90)%360);
    }
    // Reuse explicitly supplied part-level corrections only on the exact footprint snapshot.
    const entries=[...new Map(template.placements.map(({ref,...p})=>
      [JSON.stringify([p.lcsc,p.manufacturerPart,p.package,p.side]),p])).values()];
    const evidenceCatalog=join(dir,"independent-evidence-catalog-"+tag+".json");
    const catalogData={format:"pcbwb-detached-assembly-evidence-catalog",version:1,
      footprintsSha256:anchor.footprintsSha256,entries};
    const exportedCatalog=invoke("python3",[...args,"--export-evidence-catalog",evidence]);
    assert.deepEqual({...exportedCatalog,entries:[...exportedCatalog.entries].sort((a,b)=>JSON.stringify([a.lcsc,a.manufacturerPart,a.package,a.side]).localeCompare(JSON.stringify([b.lcsc,b.manufacturerPart,b.package,b.side])))},
      {...catalogData,entries:[...entries].sort((a,b)=>JSON.stringify([a.lcsc,a.manufacturerPart,a.package,a.side]).localeCompare(JSON.stringify([b.lcsc,b.manufacturerPart,b.package,b.side])))});
    writeFileSync(evidenceCatalog,JSON.stringify(exportedCatalog));
    assert.deepEqual(invoke("python3",[...args,"--evidence-catalog",evidenceCatalog]),template);
    const priorEntry={...entries[0],lcsc:"C999999999999",manufacturerPart:"Synthetic unrelated test identity"};
    writeFileSync(evidenceCatalog,JSON.stringify({...catalogData,entries:[priorEntry,...entries]}));
    const merged=invoke("python3",[...args,"--export-evidence-catalog",evidence,"--merge-evidence-catalog",evidenceCatalog]);
    assert.equal(merged.entries.length,entries.length+1);
    assert.ok(merged.entries.some(e=>JSON.stringify(e)===JSON.stringify(priorEntry)));
    writeFileSync(evidenceCatalog,JSON.stringify(merged));
    assert.deepEqual(invoke("python3",[...args,"--evidence-catalog",evidenceCatalog]),template);
    assert.deepEqual(invoke("python3",[...args,"--export-evidence-catalog",evidence,"--merge-evidence-catalog",evidenceCatalog]),merged);
    writeFileSync(evidenceCatalog,JSON.stringify({...catalogData,entries:[{...entries[0],datumSource:"Conflicting test datum"}]}));
    assert.throws(()=>invoke("python3",[...args,"--export-evidence-catalog",evidence,"--merge-evidence-catalog",evidenceCatalog]),/Conflicting evidence/);
    writeFileSync(evidenceCatalog,JSON.stringify({...catalogData,footprintsSha256:"0".repeat(64)}));
    assert.throws(()=>invoke("python3",[...args,"--evidence-catalog",evidenceCatalog]),/footprint snapshot/);
    template.reviewManifestSha256="0".repeat(64);
    writeFileSync(evidence,JSON.stringify(template));
    assert.throws(()=>invoke("python3",[...args,"--corrections",evidence]),/Correction evidence does not match/);
  };
  const verifyCopperOutline=(review,out,pads,holes,width,height)=>{
    const report=invoke("python3",["-m","scripts.independent_aperture_plots",review,out,"--copper-outline",...(holes?["--via-drills"]:[])]);
    assert.equal(report.copperOutlineParity,true);
    assert.equal(report.orderReady,false);
    assert.deepEqual(Object.keys(report.layers).sort(),["F.Cu","B.Cu","Edge.Cuts","F.Mask","B.Mask","F.Paste"].sort());
    assert.equal(report.layers["F.Cu"].padFlashes,pads);
    assert.equal(report.layers["B.Cu"].padFlashes,0);
    assert.equal(report.layers["F.Cu"].viaFlashes,holes);
    assert.equal(report.layers["B.Cu"].viaFlashes,holes);
    assert.equal(report.layers["Edge.Cuts"].segments,4);
    assert.equal(Number(report.layers["Edge.Cuts"].widthMm),width);
    assert.equal(Number(report.layers["Edge.Cuts"].heightMm),height);
    assert.equal(report.boardSha256,createHash("sha256").update(readFileSync(join(review,"reference.kicad_pcb"))).digest("hex"));
    assert.equal(report.reviewManifestSha256,createHash("sha256").update(readFileSync(join(review,"manifest.json"))).digest("hex"));
    for(const layer of Object.values(report.layers))
      assert.equal(createHash("sha256").update(readFileSync(join(out,layer.file))).digest("hex"),layer.sha256);
    assert.equal(report.drill?.platedViaHoles??0,holes);
    assert.deepEqual(read(join(out,"manifest.json")),report);
    execFileSync("python3",["-c",`
from pathlib import Path
import re, sys
from scripts.independent_aperture_plots import audit_copper_outline, COPPER_OUTLINE
board=Path(sys.argv[1]).read_text()
folder=Path(sys.argv[2])
good={k:(folder/("review"+suffix)).read_bytes() for k,(_,suffix) in COPPER_OUTLINE.items()}
assert audit_copper_outline(board,good)["Edge.Cuts"]["segments"]==4
def reject(bad):
    try:
        audit_copper_outline(board,bad)
    except ValueError:
        return
    raise AssertionError("Corrupted copper/outline accepted")
reject({k:v for k,v in good.items() if k!="B.Cu"})
reject({**good,"F.Cu":good["B.Cu"]})
for layer in ("F.Cu","Edge.Cuts")+(("B.Cu",) if int(sys.argv[3]) else ()):
    bad,n=re.subn(rb"X(-?[0-9]+)(Y-?[0-9]+D0[13][*])",lambda m:b"X"+str(int(m[1])+1000).encode()+m[2],good[layer],count=1)
    assert n==1 and bad!=good[layer]
    reject({**good,layer:bad})
`,join(review,"reference.kicad_pcb"),out,String(holes)],{timeout:30000});
    execFileSync("python3",["-c",`
import hashlib,json,re,sys,io,zipfile
from pathlib import Path
from scripts.manufacturing_server import independent_project_bundle, Rejected
review,plots=map(Path,sys.argv[1:3])
holes=int(sys.argv[3])
def bundle():
    return independent_project_bundle(review,b"source",apertures=plots,via_drills=bool(holes),copper_outline=True)
def reject():
    try:
        bundle()
    except Rejected:
        return
    raise AssertionError("Invalid copper/outline bundle accepted")
with zipfile.ZipFile(io.BytesIO(bundle())) as z:
    for name in ("review.gtl","review.gbl","review.gm1"):
        assert z.read("apertures/"+name)==(plots/name).read_bytes()
m=plots/"manifest.json"
raw=m.read_bytes()
for key in ("F.Cu","Edge.Cuts")+(("B.Cu",) if holes else ()):
    report=json.loads(raw)
    p=plots/report["layers"][key]["file"]
    original=p.read_bytes()
    bad,n=re.subn(rb"X(-?[0-9]+)(Y-?[0-9]+D0[13][*])",lambda match:b"X"+str(int(match[1])+1000).encode()+match[2],original,count=1)
    assert n==1 and bad!=original
    try:
        p.write_bytes(bad)
        report["layers"][key]["sha256"]=hashlib.sha256(bad).hexdigest()
        m.write_text(json.dumps(report))
        reject()
    finally:
        p.write_bytes(original)
        m.write_bytes(raw)
report=json.loads(raw)
report["layers"]["Edge.Cuts"]["segments"]=5
try:
    m.write_text(json.dumps(report))
    reject()
finally:
    m.write_bytes(raw)
`,review,out,String(holes)],{timeout:30000});
    console.log(JSON.stringify({independentCopperOutline:report}));
  };
  const verifySilkscreen=async(doc,catalog,tag,holes)=>{
    const silk=structuredClone(doc);
    const y=silk.project.board.height/2-2;
    silk.project.silkscreen=[
      {id:"S1",layer:"top",width:.15,from:{x:-1,y},to:{x:1,y}},
      {id:"S2",layer:"bottom",width:.2,from:{x:0,y:-y},to:{x:0,y:-y+1}}
    ];
    const input=join(dir,"independent-silk-input-"+tag+".json");
    const review=join(dir,"independent-silk-project-"+tag),out=join(dir,"independent-silk-plots-"+tag);
    writeFileSync(input,JSON.stringify(silk));
    const manifest=invoke("node",["scripts/workspace-independent-review-project.mjs",catalog,input,review,fpp]);
    assert.equal(manifest.findings,0);
    const args=["-m","scripts.independent_aperture_plots",review,out,"--copper-outline","--silkscreen",...(holes?["--via-drills"]:[])];
    const report=invoke("python3",args);
    assert.equal(report.scope,"two-layer-copper-outline-aperture-silkscreen-conditional-drill-parity-only");
    assert.equal(report.silkscreenParity,true);
    assert.equal(report.silkQualified,false);
    assert.equal(report.orderReady,false);
    assert.equal(report.boardSha256,manifest.files["reference.kicad_pcb"]);
    assert.equal(report.reviewManifestSha256,createHash("sha256").update(readFileSync(join(review,"manifest.json"))).digest("hex"));
    assert.deepEqual(Object.keys(report.layers).sort(),["F.Cu","B.Cu","Edge.Cuts","F.Mask","B.Mask","F.Paste","F.SilkS","B.SilkS"].sort());
    for(const [key,side,file] of [["F.SilkS","Top","review.gto"],["B.SilkS","Bot","review.gbo"]]){
      const entry=report.layers[key];
      assert.deepEqual(entry,{file,sha256:createHash("sha256").update(readFileSync(join(out,file))).digest("hex"),side,strokes:1,silkQualified:false,orderReady:false});
    }
    assert.equal(report.drill?.platedViaHoles??0,holes);
    assert.deepEqual(read(join(out,"manifest.json")),report);
    assert.deepEqual(read(input),silk);
    assert.throws(()=>invoke("python3",["-m","scripts.independent_aperture_plots",review,out+"-no-copper","--silkscreen"]),/requires copper\/outline/);
    assert.equal(existsSync(out+"-no-copper"),false);
    execFileSync("python3",["-c",`
from pathlib import Path
import re,sys
from scripts.independent_aperture_plots import audit_review_silkscreen,SILKSCREEN
board=Path(sys.argv[1]).read_text()
folder=Path(sys.argv[2])
good={key:(folder/("review"+suffix)).read_bytes() for key,(_,suffix) in SILKSCREEN.items()}
assert all(r["strokes"]==1 for r in audit_review_silkscreen(board,good).values())
def reject(bad):
    try:
        audit_review_silkscreen(board,bad)
    except ValueError:
        return
    raise AssertionError("Invalid legend accepted")
reject({"F.SilkS":good["F.SilkS"]})
reject({"F.SilkS":good["B.SilkS"],"B.SilkS":good["F.SilkS"]})
for layer in good:
    bad,n=re.subn(rb"X(-?[0-9]+)(Y-?[0-9]+D01[*])",lambda m:b"X"+str(int(m[1])+1000).encode()+m[2],good[layer],count=1)
    assert n==1 and bad!=good[layer]
    reject({**good,layer:bad})
    reject({**good,layer:good[layer].replace(b"FilePolarity,Positive",b"FilePolarity,Negative")})
`,join(review,"reference.kicad_pcb"),out],{timeout:30000});
    execFileSync("python3",["-c",`
import hashlib,io,json,re,sys,zipfile
from pathlib import Path
from scripts.manufacturing_server import independent_project_bundle, Rejected
review,plots=map(Path,sys.argv[1:3])
holes=int(sys.argv[3])
def bundle():
    return independent_project_bundle(review,b"source",apertures=plots,via_drills=bool(holes),copper_outline=True,silkscreen=True)
def reject():
    try:
        bundle()
    except Rejected:
        return
    raise AssertionError("Invalid legend bundle accepted")
with zipfile.ZipFile(io.BytesIO(bundle())) as z:
    for name in ("review.gto","review.gbo"):
        assert z.read("apertures/"+name)==(plots/name).read_bytes()
m=plots/"manifest.json"
raw=m.read_bytes()
for key in ("F.SilkS","B.SilkS"):
    report=json.loads(raw)
    p=plots/report["layers"][key]["file"]
    original=p.read_bytes()
    bad,n=re.subn(rb"X(-?[0-9]+)(Y-?[0-9]+D01[*])",lambda match:b"X"+str(int(match[1])+1000).encode()+match[2],original,count=1)
    assert n==1 and bad!=original
    try:
        p.write_bytes(bad)
        report["layers"][key]["sha256"]=hashlib.sha256(bad).hexdigest()
        m.write_text(json.dumps(report))
        reject()
    finally:
        p.write_bytes(original)
        m.write_bytes(raw)
    try:
        p.unlink()
        reject()
    finally:
        p.write_bytes(original)
for key,value in (("silkQualified",True),("silkscreenParity",False)):
    report=json.loads(raw)
    report[key]=value
    try:
        m.write_text(json.dumps(report))
        reject()
    finally:
        m.write_bytes(raw)
report=json.loads(raw)
report["layers"]["F.SilkS"]["strokes"]=2
try:
    m.write_text(json.dumps(report))
    reject()
finally:
    m.write_bytes(raw)
`,review,out,String(holes)],{timeout:30000});
    const request=Buffer.from(JSON.stringify({workspace:silk}));
    const bytes=execFileSync("python3",["-c",
      "import sys; from scripts.manufacturing_server import independent_review_silkscreen; sys.stdout.buffer.write(independent_review_silkscreen(sys.stdin.buffer.read()))"],
      {input:request,timeout:300000,maxBuffer:32*1024*1024});
    const zip=unzipSync(bytes);
    const hosted=JSON.parse(strFromU8(zip["apertures/manifest.json"]));
    const anchor=JSON.parse(strFromU8(zip["anchors/anchor-audit.json"]));
    assert.equal(hosted.scope,report.scope);
    await verifyHostedEvidenceTemplate(zip,anchor.reviewPartsCount);
    assert.equal(hosted.silkscreenParity,true);
    assert.equal(hosted.silkQualified,false);
    assert.equal(hosted.orderReady,false);
    assert.equal(anchor.assemblyVerified,false);
    assert.equal(hosted.boardSha256,anchor.boardSha256);
    assert.equal(hosted.reviewManifestSha256,anchor.reviewManifestSha256);
    assert.equal(hosted.boardSha256,createHash("sha256").update(zip["review/reference.kicad_pcb"]).digest("hex"));
    assert.equal(hosted.reviewManifestSha256,createHash("sha256").update(zip["review/manifest.json"]).digest("hex"));
    assert.equal(strFromU8(zip["source-request.json"]),request.toString());
    assert.deepEqual(Object.keys(hosted.layers).sort(),Object.keys(report.layers).sort());
    assert.equal("apertures/review.drl" in zip,holes>0);
    for(const layer of Object.values(hosted.layers))
      assert.equal(createHash("sha256").update(zip["apertures/"+layer.file]).digest("hex"),layer.sha256);
    for(const key of ["F.SilkS","B.SilkS"]) {
      assert.equal(hosted.layers[key].strokes,1);
      assert.equal(hosted.layers[key].silkQualified,false);
    }
    const summary=await hostedIndependentDrcSummary(bytes,request,true,holes>0,true,true,true);
    assert.deepEqual(summary.silkscreen,{topStrokes:1,bottomStrokes:1});
    assert.equal(summary.findings,0);
    await assert.rejects(hostedIndependentDrcSummary(bytes,request,true,holes>0,true,true));
    for(const key of ["F.SilkS","B.SilkS"]){
      const name="apertures/"+hosted.layers[key].file;
      const missing={...zip};delete missing[name];
      await assert.rejects(hostedIndependentDrcSummary(zipSync(missing),request,true,holes>0,true,true,true));
      const changed={...zip,[name]:new TextEncoder().encode("changed")};
      await assert.rejects(hostedIndependentDrcSummary(zipSync(changed),request,true,holes>0,true,true,true));
      for(const [field,value] of [["strokes",2],["side",key==="F.SilkS"?"Bot":"Top"],["silkQualified",true],["orderReady",true]]){
        const bad=structuredClone(hosted);bad.layers[key][field]=value;
        const tampered={...zip,"apertures/manifest.json":new TextEncoder().encode(JSON.stringify(bad))};
        await assert.rejects(hostedIndependentDrcSummary(zipSync(tampered),request,true,holes>0,true,true,true));
      }
    }
    console.log(JSON.stringify({independentSilkscreen:report,hostedSilkscreen:hosted,tag}));
  };
  const verifyHostedCopper=async(request,pads,holes,parts)=>{
    const bytes=execFileSync("python3",["-c",
      "import sys; from scripts.manufacturing_server import independent_review_copper_outline; sys.stdout.buffer.write(independent_review_copper_outline(sys.stdin.buffer.read()))"],
      {input:request,timeout:300000,maxBuffer:32*1024*1024});
    const zip=unzipSync(bytes);
    const report=JSON.parse(strFromU8(zip["apertures/manifest.json"]));
    const anchor=JSON.parse(strFromU8(zip["anchors/anchor-audit.json"]));
    assert.equal(report.copperOutlineParity,true);
    assert.equal(report.orderReady,false);
    assert.equal(anchor.orderReady,false);
    assert.equal(anchor.assemblyVerified,false);
    assert.equal(anchor.reviewPartsCount,parts);
    assert.equal(report.boardSha256,anchor.boardSha256);
    assert.equal(report.reviewManifestSha256,anchor.reviewManifestSha256);
    assert.equal(report.boardSha256,createHash("sha256").update(zip["review/reference.kicad_pcb"]).digest("hex"));
    assert.equal(report.reviewManifestSha256,createHash("sha256").update(zip["review/manifest.json"]).digest("hex"));
    assert.equal(strFromU8(zip["source-request.json"]),request.toString());
    assert.equal(report.layers["F.Cu"].padFlashes,pads);
    assert.equal(report.layers["B.Cu"].viaFlashes,holes);
    assert.equal(report.layers["Edge.Cuts"].segments,4);
    assert.equal("apertures/review.drl" in zip,holes>0);
    for(const layer of Object.values(report.layers))
      assert.equal(createHash("sha256").update(zip["apertures/"+layer.file]).digest("hex"),layer.sha256);
    const summary=await hostedIndependentDrcSummary(bytes,request,true,holes>0,true,true);
    assert.equal(summary.findings,0);
    assert.equal(summary.anchors.parts,parts);
    assert.equal(summary.apertures.topMask,pads);
    assert.equal(summary.apertures.viaHoles,holes||undefined);
    assert.equal(summary.copperOutline.topTracks,report.layers["F.Cu"].tracks);
    assert.equal(summary.copperOutline.bottomTracks,report.layers["B.Cu"].tracks);
    assert.equal(summary.copperOutline.widthMm,report.layers["Edge.Cuts"].widthMm);
    const missing={...zip};delete missing["apertures/review.gm1"];
    await assert.rejects(()=>hostedIndependentDrcSummary(zipSync(missing),request,true,holes>0,true,true),/不足/);
    const changed={...zip,"apertures/review.gtl":new Uint8Array([1,2,3])};
    await assert.rejects(()=>hostedIndependentDrcSummary(zipSync(changed),request,true,holes>0,true,true),/開口検証結果/);
    console.log(JSON.stringify({hostedIndependentCopperOutline:report,browserSummary:summary,orderReady:false}));
  };
  // Two different registered ICs plus a passive, using actual supplier
  // pad geometry. Exercise both layouts through the same generic route,
  // adoption and independent KiCad review as the browser.
  {
    const fullPath=join(dir,"mixed-ic-catalog.json"),inputPath=join(dir,"mixed-ic.json"),planPath=join(dir,"mixed-ic-plan.json");
    writeFileSync(fullPath,JSON.stringify(full));
    const ti=read("tests/fixtures/ti-independent-land-patterns.json");
    const passive=read("tests/fixtures/uniroyal-independent-land-pattern.json");
    for(const geometrySource of ["supplier","manufacturer","manufacturer-all"]){
    const all=geometrySource==="manufacturer-all",nominal=geometrySource!=="supplier";
    const refs=all?[...ti,passive]:ti;
    const refsPath=join(dir,"independent-refs-"+geometrySource+".json");
    writeFileSync(refsPath,JSON.stringify(refs));
    const geometry={parts:Object.fromEntries(["C5423","C7836","C17414"].map(id=>[id,{pads:nominal&&refs.some(r=>r.lcsc===id)?createIndependentFootprintCandidate(refs.find(r=>r.lcsc===id)).pads:id==="C17414"?fp.parts[id].pads:fp.parts[id].previewPads}]))};
    for(const rotation of [0,180]){
      const project={schemaVersion:1,name:"Mixed registered IC routing",board:{width:50,height:40},
        components:[
          {ref:"U1",lcsc:"C5423",pcb:pos(-15,0),schematic:pos(-15,0)},
          {ref:"U2",lcsc:"C7836",pcb:{...pos(0,0),rotation},schematic:pos(0,0)},
          {ref:"R1",lcsc:"C17414",pcb:pos(15,0),schematic:pos(15,0)}],nets:[]};
      const extreme=(ref,sign)=>{
        const component=project.components.find(c=>c.ref===ref);
        return geometry.parts[component.lcsc].pads.map(p=>{
          const pin={ref,pin:p.pin};return {pin,...routeEndpoint(project,geometry,pin)};
        }).sort((a,b)=>sign*(b.x-a.x)||a.y-b.y)[0];
      };
      const left=extreme("U2",-1),right=extreme("U2",1),source=extreme("U1",1),sink=extreme("R1",-1);
      assert.notEqual(left.pin.pin,right.pin.pin);
      project.components[0].pcb.y=left.y-source.y;
      project.components[2].pcb.y=right.y-sink.y;
      project.nets=[{name:"LINK_A",pins:[source.pin,left.pin]},{name:"LINK_B",pins:[right.pin,sink.pin]}];
      const evidence=nominal?refs.reduce((items,reference)=>enableIndependentRegisteredDraft(full,project,items,reference),[]):
        enableRegisteredDraft(full,project,enableRegisteredDraft(full,project,[],fp,"C5423"),fp,"C7836");
      const doc=workspaceDocument(project,evidence);
      const original=JSON.stringify(doc);
      writeFileSync(inputPath,original);
      const plan=invoke("bun",["run","scripts/workspace-reference-route.mjs",fullPath,inputPath,fpp]);
      assert.equal(plan.scope,all?"untrusted-local-preview-only":"untrusted-mixed-preview-only");
      assert.equal(plan.planned,2);
      writeFileSync(planPath,JSON.stringify(plan));
      const detached=invoke("node",["scripts/workspace-reference-drc.mjs",fullPath,inputPath,planPath,fpp]);
      const adopted=await adoptWorkspaceRoutePlan(full,doc,plan,webcrypto,fp,importReviewedPart);
      assert.deepEqual(adopted.evidence,evidence);
      assert.deepEqual(adopted.project.nets,resolveWorkspace(full,doc,importReviewedPart).project.nets);
      assert.equal(adopted.project.routes.length,2);
      assert.equal(JSON.stringify(doc),original);
      writeFileSync(inputPath,JSON.stringify(adopted));
      const saved=invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace",fullPath,inputPath,fpp]);
      assert.equal(saved.boardSha256,detached.boardSha256);
      assert.equal(saved.drc.unconnected_items.length,0,JSON.stringify(saved.drc.unconnected_items));
      assert.deepEqual(saved.drc.violations.filter(v=>physical.has(v.type)),[]);
      assert.equal(saved.orderReady,false);
      assert.deepEqual(read(inputPath),adopted);
      const independent=auditWorkspaceIndependentCopper(full,adopted,fp,refs);
      if(nominal){
        assert.equal(independent.allSelectedMatch,true,JSON.stringify(independent.instances));
        assert.equal(independent.instances.reduce((n,p)=>n+p.matched,0),all?15:13);
      }
      if(nominal){
        const destination=join(dir,"independent-project-"+geometrySource+"-"+rotation);
        const args=["scripts/workspace-independent-review-project.mjs",fullPath,inputPath,destination,fpp];
        const manifest=invoke("node",args);
        assert.equal(manifest.orderReady,false);
        assert.deepEqual(manifest.covered,[{ref:"U1",lcsc:"C5423"},{ref:"U2",lcsc:"C7836"},...(all?[{ref:"R1",lcsc:"C17414"}]:[])]);
        assert.deepEqual(manifest.uncovered,all?[]:[{ref:"R1",lcsc:"C17414"}]);
        assert.equal(manifest.independentDrcExecuted,true);
        assert.deepEqual(read(join(destination,"manifest.json")),manifest);
        assert.equal(manifest.library.parts.reduce((n,p)=>n+p.matchedPads,0),all?15:13);
        const board=readFileSync(join(destination,"reference.kicad_pcb"),"utf8");
        const modules=new Map(manifest.library.parts.map(p=>[p.lcsc,readFileSync(join(destination,"library","PCBWB_Review.pretty",p.file),"utf8")]));
        const auditProcess=(text=board,coverage=manifest.covered,files=modules)=>auditIndependentProcessDeclarations(text,refs,coverage,files);
        assert.deepEqual(auditProcess(),manifest.processDeclarations);
        assert.equal(manifest.processDeclarations.coveredPads,all?15:13);
        assert.equal(manifest.processDeclarations.allComponentsCovered,all);
        assert.equal(manifest.processDeclarations.maskPasteReviewed,false);
        assert.equal(manifest.processDeclarations.gerberGeometryVerified,false);
        assert.equal(manifest.processDeclarations.orderReady,false);
        assert.throws(()=>auditProcess(board.replace('"F.Paste" "F.Mask"','"B.Paste" "F.Mask"')),/mask\/paste layer/);
        assert.throws(()=>auditProcess(board.replace("(pad_to_mask_clearance 0)","(pad_to_mask_clearance 0.01)")),/nonzero/);
        assert.throws(()=>auditProcess(board.replace('(pad "1" smd roundrect','(pad "1" smd roundrect (solder_paste_margin -0.02)')),/nonzero/);
        const damaged=new Map(modules);
        damaged.set("C5423",modules.get("C5423").replace(/\(layers\s+[^)]+\)/,'(layers "F.Cu" "F.Mask")'));
        assert.throws(()=>auditProcess(board,manifest.covered,damaged),/mask\/paste layer/);
        assert.throws(()=>auditProcess(board,[...manifest.covered,manifest.covered[0]]),/duplicate/);
        console.log(JSON.stringify({geometrySource,rotation,processDeclarations:manifest.processDeclarations}));
        assert.ok(board.includes('(footprint "PCBWB_Review:PCBWB_REVIEW_C5423"'));
        assert.ok(board.includes('(footprint "PCBWB_Review:PCBWB_REVIEW_C7836"'));
        assert.equal(board.includes('(footprint "PCBWB:ReferenceOnly"'),!all);
        assert.equal(board.includes('(footprint "PCBWB_Review:PCBWB_REVIEW_C17414"'),all);
        assert.equal(board.replace(/PCBWB_Review:PCBWB_REVIEW_C(?:5423|7836|17414)/g,"PCBWB:ReferenceOnly"),savedWorkspaceReviewBoard(full,adopted,fp,importReviewedPart).source);
        assert.match(readFileSync(join(destination,"fp-lib-table"),"utf8"),/KIPRJMOD/);
        const browserZip=await browserIndependentReviewZip(full,adopted,fp,importReviewedPart);
        const browserFiles=unzipSync(browserZip.bytes);
        assert.equal(strFromU8(browserFiles["reference.kicad_pcb"]),board);
        assert.deepEqual(JSON.parse(strFromU8(browserFiles["manifest.json"])),browserZip.manifest);
        assert.deepEqual(browserZip.manifest.covered,manifest.covered);
        assert.deepEqual(browserZip.manifest.uncovered,manifest.uncovered);
        assert.equal(browserZip.manifest.independentDrcExecuted,false);
        assert.equal(browserZip.manifest.kicadRoundtripVerified,false);
        assert.equal(browserZip.manifest.orderReady,false);
        assert.equal(browserFiles["drc.json"],undefined);
        for(const [name,digest] of Object.entries(browserZip.manifest.files))
          assert.equal(createHash("sha256").update(browserFiles[name]).digest("hex"),digest);
        for(const reference of refs){
          const module=createIndependentFootprintCandidate(reference);
          assert.equal(strFromU8(browserFiles["library/PCBWB_Review.pretty/"+module.moduleName+".kicad_mod"]),module.moduleText);
        }
        console.log(JSON.stringify({rotation,browserIndependentProject:true,orderReady:false,files:Object.keys(browserFiles).length}));
        const drc=read(join(destination,"drc.json"));
        assert.equal(drc.unconnected_items.length,0);
        assert.deepEqual(drc.violations.filter(v=>physical.has(v.type)),[]);
        assert.equal(manifest.findings,drc.violations.length+drc.unconnected_items.length);
        if(all)assert.deepEqual(drc.violations.filter(v=>v.type==="lib_footprint_issues"),[],JSON.stringify(drc.violations));
        for(const [name,digest] of Object.entries(manifest.files))
          assert.equal(createHash("sha256").update(readFileSync(join(destination,name))).digest("hex"),digest);
        const anchorOut=join(dir,"independent-anchors-"+geometrySource+"-"+rotation);
        const anchorArgs=["scripts/independent-review-anchor-audit.mjs",fullPath,inputPath,destination,anchorOut,fpp];
        if(all){
          const anchor=invoke("node",anchorArgs);
          assert.equal(anchor.format,"pcbwb-independent-review-anchor-audit");
          assert.equal(anchor.boardSha256,manifest.files["reference.kicad_pcb"]);
          assert.equal(anchor.reviewPartsCount,3);
          assert.equal(anchor.anchorParity,true);
          assert.equal(anchor.modelAngleParity,true);
          assert.equal(anchor.drcRerun,false);
          for(const flag of ["centroidVerified","rotationVerified","assemblyVerified","orderReady"])assert.equal(anchor[flag],false);
          for(const p of anchor.placements){
            const c=adopted.project.components.find(c=>c.ref===p.ref);
            assert.equal(p.modelXmm,c.pcb.x);
            assert.equal(p.modelYmm,c.pcb.y);
            assert.equal(p.modelRotationDeg,c.pcb.rotation);
          }
          assert.deepEqual(read(join(anchorOut,"anchor-audit.json")),anchor);
          for(const [name,key] of [["REVIEW_ONLY-parts.csv","reviewPartsSha256"],["REVIEW_ONLY-placement.csv","placementSha256"]])
            assert.equal(createHash("sha256").update(readFileSync(join(anchorOut,name))).digest("hex"),anchor[key]);
          assert.throws(()=>invoke("node",anchorArgs),/EEXIST/);
          // Rehashed altered PCB must still fail against the original model.
          const boardFile=join(destination,"reference.kicad_pcb"),manifestFile=join(destination,"manifest.json");
          const originalManifest=readFileSync(manifestFile),changedBoard=board+"\n";
          const badOut=join(dir,"rejected-anchor-"+rotation);
          try{
            writeFileSync(boardFile,changedBoard);
            writeFileSync(manifestFile,JSON.stringify({...manifest,files:{...manifest.files,
              "reference.kicad_pcb":createHash("sha256").update(changedBoard).digest("hex")}}));
            assert.throws(()=>invoke("node",[...anchorArgs.slice(0,4),badOut,fpp]),/Independent review source or board mismatch/);
            assert.equal(existsSync(badOut),false);
          }finally{writeFileSync(boardFile,board);writeFileSync(manifestFile,originalManifest);}
          verifyIndependentCorrections(fullPath,inputPath,destination,anchor,"mixed-"+rotation);
          console.log(JSON.stringify({rotation,independentAnchorAudit:anchor}));
        }else{
          assert.throws(()=>invoke("node",anchorArgs),/Complete zero-finding independent review required/);
          assert.equal(existsSync(anchorOut),false);
        }
        if(all){
          const plots=join(dir,"independent-apertures-"+rotation);
          const plotArgs=["-m","scripts.independent_aperture_plots",destination,plots];
          const aperture=invoke("python3",plotArgs);
          assert.equal(aperture.orderReady,false);
          assert.equal(aperture.maskPasteReviewed,false);
          assert.equal(aperture.layers["F.Mask"].padOpenings,15);
          assert.equal(aperture.layers["B.Mask"].padOpenings,0);
          assert.equal(aperture.layers["F.Paste"].padFlashes,15);
          assert.deepEqual(read(join(plots,"manifest.json")),aperture);
          assert.equal(aperture.boardSha256,manifest.files["reference.kicad_pcb"]);
          assert.equal(aperture.reviewManifestSha256,createHash("sha256").update(readFileSync(join(destination,"manifest.json"))).digest("hex"));
          for(const layer of Object.values(aperture.layers))
            assert.equal(createHash("sha256").update(readFileSync(join(plots,layer.file))).digest("hex"),layer.sha256);
          execFileSync("python3",["-c",`
from pathlib import Path
import re, sys
from scripts.independent_aperture_plots import audit_apertures, LAYERS
board = Path(sys.argv[1]).read_text()
plots = Path(sys.argv[2])
good = {k:(plots/("review"+suffix)).read_bytes() for k,(_,suffix) in LAYERS.items()}
assert audit_apertures(board,good)["F.Paste"]["padFlashes"] == 15
def reject(bad):
    try:
        audit_apertures(board,bad)
    except ValueError:
        return
    raise AssertionError("Corrupt aperture plot accepted")
reject({**good,"F.Mask":good["B.Mask"]})
reject({**good,"F.Paste":good["F.Paste"].replace(b"FilePolarity,Positive",b"FilePolarity,Negative")})
bad, count = re.subn(rb"X(-?[0-9]+)Y(-?[0-9]+)D03[*]", b"", good["F.Paste"], count=1)
assert count == 1
reject({**good,"F.Paste":bad})
`,join(destination,"reference.kicad_pcb"),plots],{timeout:30000});
          assert.throws(()=>invoke("python3",plotArgs),/Refusing existing aperture output/);
          const tampered=join(dir,"rejected-apertures-"+rotation);
          const boardPath=join(destination,"reference.kicad_pcb");
          try{
            writeFileSync(boardPath,board+"\n");
            assert.throws(()=>invoke("python3",["-m","scripts.independent_aperture_plots",destination,tampered]),/Review file hash mismatch/);
            assert.equal(existsSync(tampered),false);
          }finally{writeFileSync(boardPath,board);}
          verifyCopperOutline(destination,join(dir,"independent-copper-outline-"+rotation),15,0,50,40);
          await verifySilkscreen(adopted,fullPath,"mixed-"+rotation,0);
          console.log(JSON.stringify({rotation,independentApertures:aperture}));
        }else{
          const plots=join(dir,"partial-apertures-"+rotation);
          assert.throws(()=>invoke("python3",["-m","scripts.independent_aperture_plots",destination,plots]),/Complete zero-finding independent review required/);
          assert.equal(existsSync(plots),false);
        }
        assert.throws(()=>invoke("node",args),/Refusing existing/);
        assert.deepEqual(read(join(destination,"manifest.json")),manifest);
        console.log(JSON.stringify({rotation,portableIndependentProject:true,findings:manifest.findings,types:drc.violations.map(v=>v.type)}));
        const requestBytes=Buffer.from(JSON.stringify({workspace:adopted}));
        const hostedBytes=execFileSync("python3",["-c",
          "import sys; from scripts.manufacturing_server import independent_review_project; sys.stdout.buffer.write(independent_review_project(sys.stdin.buffer.read()))"],
          {input:requestBytes,timeout:180000,maxBuffer:32*1024*1024});
        const hosted=unzipSync(hostedBytes), hostedManifest=JSON.parse(strFromU8(hosted["review/manifest.json"]));
        assert.equal(strFromU8(hosted["source-request.json"]),requestBytes.toString());
        assert.equal(strFromU8(hosted["review/reference.kicad_pcb"]),board);
        assert.equal(hostedManifest.independentDrcExecuted,true);
        assert.equal(hostedManifest.orderReady,false);
        assert.deepEqual(hostedManifest.covered,manifest.covered);
        assert.deepEqual(hostedManifest.uncovered,manifest.uncovered);
        assert.equal(hostedManifest.findings,manifest.findings);
        assert.deepEqual(hostedManifest.processDeclarations,manifest.processDeclarations);
        for(const [name,digest] of Object.entries(hostedManifest.files))
          assert.equal(createHash("sha256").update(hosted["review/"+name]).digest("hex"),digest);
        for(const part of hostedManifest.library.parts)
          assert.equal(createHash("sha256").update(hosted["review/library/PCBWB_Review.pretty/"+part.file]).digest("hex"),part.upgradedSha256);
        assert.equal(createHash("sha256").update(hosted["review/library/manifest.json"]).digest("hex"),hostedManifest.library.manifestSha256);
        assert.equal(Object.keys(hosted).length,10+hostedManifest.library.parts.length);
        const hostedDrc=JSON.parse(strFromU8(hosted["review/drc.json"]));
        const summary=await hostedIndependentDrcSummary(hostedBytes,requestBytes);
        assert.equal(summary.findings,hostedManifest.findings);
        assert.equal(summary.unconnected,hostedDrc.unconnected_items.length);
        assert.equal(summary.errors,hostedDrc.violations.concat(hostedDrc.unconnected_items).filter(v=>v.severity==="error").length);
        assert.equal(summary.warnings,hostedDrc.violations.concat(hostedDrc.unconnected_items).filter(v=>v.severity==="warning").length);
        assert.deepEqual(summary.details.map(v=>v.type),hostedDrc.violations.concat(hostedDrc.unconnected_items).slice(0,5).map(v=>v.type));
        await assert.rejects(()=>hostedIndependentDrcSummary(hostedBytes,Buffer.from("wrong request")),/内部入力/);
        console.log(JSON.stringify({rotation,geometrySource,hostedIndependentProject:true,...summary,orderReady:false}));
        const hostedAnchor=()=>execFileSync("python3",["-c",
          "import sys; from scripts.manufacturing_server import independent_review_anchors; sys.stdout.buffer.write(independent_review_anchors(sys.stdin.buffer.read()))"],
          {input:requestBytes,timeout:240000,maxBuffer:32*1024*1024});
        if(all){
          const anchorBytes=hostedAnchor(),anchorBundle=unzipSync(anchorBytes);
          await verifyHostedEvidenceTemplate(anchorBundle,3);
          verifyHostedCorrection(anchorBundle,requestBytes);
          assert.deepEqual((await hostedIndependentDrcSummary(anchorBytes,requestBytes,false,false,true)).anchors,{parts:3});
          const alteredAnchor=JSON.parse(strFromU8(anchorBundle["anchors/anchor-audit.json"]));
          alteredAnchor.placements[0].kiCadXmm+=1;
          await assert.rejects(()=>hostedIndependentDrcSummary(zipSync({...anchorBundle,"anchors/anchor-audit.json":new TextEncoder().encode(JSON.stringify(alteredAnchor))}),requestBytes,false,false,true),/配置原点検証結果/);
          const missingAnchor={...anchorBundle};delete missingAnchor["anchors/REVIEW_ONLY-placement.csv"];
          await assert.rejects(()=>hostedIndependentDrcSummary(zipSync(missingAnchor),requestBytes,false,false,true),/不足/);
          const report=JSON.parse(strFromU8(anchorBundle["anchors/anchor-audit.json"]));
          assert.equal(strFromU8(anchorBundle["source-request.json"]),requestBytes.toString());
          assert.equal(strFromU8(anchorBundle["review/reference.kicad_pcb"]),board);
          assert.equal(report.reviewManifestSha256,createHash("sha256").update(anchorBundle["review/manifest.json"]).digest("hex"));
          assert.equal(report.boardSha256,createHash("sha256").update(anchorBundle["review/reference.kicad_pcb"]).digest("hex"));
          assert.equal(report.reviewPartsCount,3);
          assert.equal(report.anchorParity,true);
          assert.equal(report.modelAngleParity,true);
          for(const flag of ["orderReady","assemblyVerified","centroidVerified","rotationVerified","drcRerun"])assert.equal(report[flag],false);
          for(const [name,key] of [["REVIEW_ONLY-parts.csv","reviewPartsSha256"],["REVIEW_ONLY-placement.csv","placementSha256"]]){
            assert.equal(createHash("sha256").update(anchorBundle["anchors/"+name]).digest("hex"),report[key]);
            assert.equal(strFromU8(anchorBundle["anchors/"+name]),readFileSync(join(anchorOut,name),"utf8"));
          }
          assert.deepEqual(Object.keys(anchorBundle).sort(),[...Object.keys(hosted),"anchors/REVIEW_ONLY-parts.csv","anchors/REVIEW_ONLY-placement.csv","anchors/anchor-audit.json","anchors/assembly-correction-template.json"].sort());
          console.log(JSON.stringify({rotation,hostedIndependentAnchorAudit:report}));
          const combinedBytes=execFileSync("python3",["-c",
            "import sys; from scripts.manufacturing_server import independent_review_combined; sys.stdout.buffer.write(independent_review_combined(sys.stdin.buffer.read()))"],
            {input:requestBytes,timeout:300000,maxBuffer:32*1024*1024});
          const combinedZip=unzipSync(combinedBytes);
          const combinedSummary=await hostedIndependentDrcSummary(combinedBytes,requestBytes,true,false,true);
          assert.equal(combinedSummary.findings,0);
          assert.deepEqual(combinedSummary.apertures,{topMask:15,bottomMask:0,topPaste:15});
          assert.deepEqual(combinedSummary.anchors,{parts:3});
          const combinedPlot=JSON.parse(strFromU8(combinedZip["apertures/manifest.json"]));
          const combinedAnchor=JSON.parse(strFromU8(combinedZip["anchors/anchor-audit.json"]));
          assert.equal(combinedPlot.boardSha256,combinedAnchor.boardSha256);
          assert.equal(combinedPlot.reviewManifestSha256,combinedAnchor.reviewManifestSha256);
          assert.equal(combinedPlot.orderReady,false);
          assert.equal(combinedAnchor.assemblyVerified,false);
          assert.equal("apertures/review.drl" in combinedZip,false);
          const alteredCombined={...combinedAnchor,reviewManifestSha256:"0".repeat(64)};
          await assert.rejects(()=>hostedIndependentDrcSummary(zipSync({...combinedZip,"anchors/anchor-audit.json":new TextEncoder().encode(JSON.stringify(alteredCombined))}),requestBytes,true,false,true),/配置原点検証結果/);
          const missingCombined={...combinedZip};delete missingCombined["apertures/review.gtp"];
          await assert.rejects(()=>hostedIndependentDrcSummary(zipSync(missingCombined),requestBytes,true,false,true),/不足/);
          console.log(JSON.stringify({rotation,combinedIndependentReview:combinedSummary,orderReady:false}));
          await verifyHostedCopper(requestBytes,15,0,3);
        }else{
          assert.throws(hostedAnchor,/Independent anchor parity failed/);
        }
        const hostedPlot=()=>execFileSync("python3",["-c",
          "import sys; from scripts.manufacturing_server import independent_review_apertures; sys.stdout.buffer.write(independent_review_apertures(sys.stdin.buffer.read()))"],
          {input:requestBytes,timeout:240000,maxBuffer:32*1024*1024});
        if(all){
          const apertureBytes=hostedPlot();
          const bundle=unzipSync(apertureBytes);
          const apertureSummary=await hostedIndependentDrcSummary(apertureBytes,requestBytes,true);
          assert.deepEqual(apertureSummary.apertures,{topMask:15,bottomMask:0,topPaste:15});
          assert.equal(apertureSummary.findings,0);
          const changed={...bundle,"apertures/review.gts":new Uint8Array([1,2,3])};
          await assert.rejects(()=>hostedIndependentDrcSummary(zipSync(changed),requestBytes,true),/開口検証結果/);
          const missing={...bundle};delete missing["apertures/review.gtp"];
          await assert.rejects(()=>hostedIndependentDrcSummary(zipSync(missing),requestBytes,true),/不足/);
          await assert.rejects(()=>hostedIndependentDrcSummary(hostedBytes,requestBytes,true),/不足/);
          console.log(JSON.stringify({rotation,browserApertureSummary:apertureSummary,orderReady:false}));
          const report=JSON.parse(strFromU8(bundle["apertures/manifest.json"]));
          assert.equal(strFromU8(bundle["source-request.json"]),requestBytes.toString());
          assert.equal(strFromU8(bundle["review/reference.kicad_pcb"]),board);
          assert.equal(report.boardSha256,createHash("sha256").update(bundle["review/reference.kicad_pcb"]).digest("hex"));
          assert.equal(report.reviewManifestSha256,createHash("sha256").update(bundle["review/manifest.json"]).digest("hex"));
          assert.equal(report.layers["F.Mask"].padOpenings,15);
          assert.equal(report.layers["B.Mask"].padOpenings,0);
          assert.equal(report.layers["F.Paste"].padFlashes,15);
          assert.equal(report.orderReady,false);
          assert.equal(report.maskPasteReviewed,false);
          assert.equal(report.stencilQualified,false);
          for(const layer of Object.values(report.layers))
            assert.equal(createHash("sha256").update(bundle["apertures/"+layer.file]).digest("hex"),layer.sha256);
          assert.equal(Object.keys(bundle).length,Object.keys(hosted).length+5);
          console.log(JSON.stringify({rotation,hostedIndependentApertures:report}));
        }else{
          assert.throws(hostedPlot,/Independent aperture parity failed/);
        }

      }
      assert.equal(independent.boardSha256,saved.boardSha256);
      assert.deepEqual(independent.instances.map(p=>[p.ref,p.lcsc,p.expected]),[["U1","C5423",8],["U2","C7836",5],...(all?[["R1","C17414",2]]:[])]);
      assert.deepEqual(independent.uncovered,all?[]:[{ref:"R1",lcsc:"C17414"}]);
      assert.equal(independent.allComponentsCovered,all);
      assert.equal(independent.orderReady,false);
      assert.equal(independent.allSelectedMatch,independent.instances.every(p=>p.expected===p.matched&&!p.issues.length));
      for(const instance of independent.instances){
        assert.equal(instance.padDeltas.length,instance.expected);
        assert.equal(instance.centerSummary.complete,true);
        const original=geometry.parts[instance.lcsc].pads;
        for(const row of instance.padDeltas){
          const pad=original.find(p=>p.pin===row.pin);
          assert.ok(pad);
          assert.ok(Math.abs(row.observed.x-pad.x)<1e-5);
          assert.ok(Math.abs(row.observed.y-pad.y)<1e-5);
          assert.equal(row.centerDistanceMm,Math.hypot(row.centerDeltaMm.x,row.centerDeltaMm.y));
        }
      }
      assert.throws(()=>auditWorkspaceIndependentCopper(full,adopted,fp,[{...ti[0],manufacturerPart:"wrong"}]),/identity mismatch/);
      const auditCli=execFileSync;
      const auditArgs=["scripts/workspace-independent-copper-audit.mjs",fullPath,inputPath,refsPath,fpp];
      let cliReport,exitCode=0;
      try{cliReport=JSON.parse(auditCli("node",auditArgs,{encoding:"utf8",timeout:30000}));}
      catch(e){exitCode=e.status;assert.equal(exitCode,2,String(e.stderr));cliReport=JSON.parse(e.stdout);}
      assert.equal(exitCode,independent.allSelectedMatch?0:2);
      assert.deepEqual(cliReport,independent);
      assert.equal(JSON.stringify(doc),original);
      console.log(JSON.stringify({geometrySource,rotation,independentManufacturerExampleCopper:independent}));
      console.log(JSON.stringify({mixedRegistered:true,geometrySource,rotation,routes:saved.routes,findings:saved.findings,orderReady:saved.orderReady}));
    }
    }
  }
  // A real pin-function topology: Schmitt input pull-down, output load,
  // supply bypass. External supply/signal access is at the existing pads;
  // no connector, simulation or hardware qualification is claimed.
  {
    const cp=join(dir,"buffer-catalog.json"),wp=join(dir,"buffer-workspace.json"),rp=join(dir,"buffer-plan.json");
    writeFileSync(cp,JSON.stringify(full));
    const part=full.parts.find(p=>p.lcsc==="C7836");
    assert.deepEqual(part.pinoutEvidence.pins,{"1":"NC","2":"A","3":"GND","4":"Y","5":"VCC"});
    const pin=(ref,pin)=>({ref,pin:String(pin)});
    for(const rotation of [0,180]){
      const place=(x,y)=>({x:rotation?-x:x,y:rotation?-y:y,rotation});
      const project={schemaVersion:1,name:"Schmitt buffer with bypass and loads",board:{width:50,height:40},
        components:[
          {ref:"U1",lcsc:"C7836",pcb:place(0,0),schematic:pos(0,0)},
          {ref:"R1",lcsc:"C17414",pcb:place(-10,0),schematic:pos(-10,0)},
          {ref:"R2",lcsc:"C17414",pcb:place(10,0),schematic:pos(10,0)},
          {ref:"C1",lcsc:"C14663",pcb:place(6,8),schematic:pos(6,8)}],
        nets:[
          {name:"IN",pins:[pin("U1",2),pin("R1",2)]},
          {name:"OUT",pins:[pin("U1",4),pin("R2",1)]},
          {name:"VCC",pins:[pin("U1",5),pin("C1",1)]},
          {name:"GND",pins:[pin("U1",3),pin("R1",1),pin("R2",2),pin("C1",2)]}]};
      const doc=workspaceDocument(project,enableRegisteredDraft(full,project,[],fp,"C7836"));
      const original=JSON.stringify(doc);
      writeFileSync(wp,original);
      const plan=invoke("bun",["run","scripts/workspace-reference-route.mjs",cp,wp,fpp]);
      assert.equal(plan.planned,4);
      assert.equal(plan.paths.length,6);
      assert.ok(plan.paths.every(p=>p.vias.length%2===0&&p.segments[0].layer==="top"&&p.segments.at(-1).layer==="top"));
      writeFileSync(rp,JSON.stringify(plan));
      const detached=invoke("node",["scripts/workspace-reference-drc.mjs",cp,wp,rp,fpp]);
      const adopted=await adoptWorkspaceRoutePlan(full,doc,plan,webcrypto,fp,importReviewedPart);
      assert.equal(adopted.project.routes.length,6);
      assert.deepEqual(adopted.project.nets,project.nets);
      assert.equal(JSON.stringify(doc),original);
      writeFileSync(wp,JSON.stringify(adopted));
      const saved=invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace",cp,wp,fpp]);
      assert.equal(saved.boardSha256,detached.boardSha256);
      assert.equal(saved.vias,plan.paths.reduce((sum,p)=>sum+p.vias.length,0));
      assert.equal(saved.drc.unconnected_items.length,0,JSON.stringify(saved.drc.unconnected_items));
      assert.deepEqual(saved.drc.violations.filter(v=>physical.has(v.type)),[]);
      assert.equal(saved.orderReady,false);
      console.log(JSON.stringify({schmittFunctionalTopology:true,rotation,routes:saved.routes,vias:saved.vias,findings:saved.findings,findingDetails:[...saved.drc.violations,...saved.drc.unconnected_items].map(v=>({type:v.type,severity:v.severity,description:v.description})),orderReady:saved.orderReady}));
    }
  }
  // Independent MOSFET switching topology: gate pull-down and drain load,
  // with supply and external gate/source access at existing pads. No circuit
  // simulation, assembly datum, or hardware qualification is asserted.
  {
    const cp=join(dir,"mosfet-independent-catalog.json"),wp=join(dir,"mosfet-independent-workspace.json");
    writeFileSync(cp,JSON.stringify(full));
    const mosfet=read("site/reference-c65189.json"),resistor=read("tests/fixtures/uniroyal-independent-land-pattern.json");
    assert.deepEqual(full.parts.find(p=>p.lcsc===mosfet.lcsc).pinoutEvidence.pins,{"1":"G","2":"S","3":"D"});
    const pin=(ref,pin)=>({ref,pin:String(pin)});
    for(const rotation of [0,180]){
      const place=(x,y)=>({x:(rotation?-x:x)||0,y:(rotation?-y:y)||0,rotation});
      const project={schemaVersion:1,name:"MOSFET gate pull-down and drain load",board:{width:35,height:30},
        components:[{ref:"Q1",lcsc:mosfet.lcsc,pcb:place(0,0),schematic:pos(0,0)},
          {ref:"R1",lcsc:resistor.lcsc,pcb:place(0,-6),schematic:pos(0,-6)},
          {ref:"R2",lcsc:resistor.lcsc,pcb:place(1,6),schematic:pos(1,6)}],
        nets:[{name:"GATE",pins:[pin("Q1",1),pin("R1",1)]},
          {name:"GND",pins:[pin("Q1",2),pin("R1",2)]},
          {name:"DRAIN",pins:[pin("Q1",3),pin("R2",1)]}]};
      const evidence=[mosfet,resistor].reduce((items,ref)=>enableIndependentRegisteredDraft(full,project,items,ref),[]);
      const doc=workspaceDocument(project,evidence),original=JSON.stringify(doc);
      writeFileSync(wp,original);
      const plan=invoke("bun",["run","scripts/workspace-reference-route.mjs",cp,wp,fpp]);
      assert.equal(plan.planned,3);
      const adopted=await adoptWorkspaceRoutePlan(full,doc,plan,webcrypto,fp,importReviewedPart);
      assert.equal(JSON.stringify(doc),original);
      assert.equal(adopted.project.routes.length,3);
      assert.deepEqual(adopted.project.nets,project.nets);
      writeFileSync(wp,JSON.stringify(adopted));
      const review=join(dir,"mosfet-independent-"+rotation);
      const manifest=invoke("node",["scripts/workspace-independent-review-project.mjs",cp,wp,review,fpp]);
      assert.equal(manifest.findings,0);
      assert.equal(manifest.orderReady,false);
      assert.equal(manifest.processDeclarations.coveredPads,7);
      assert.deepEqual(manifest.uncovered,[]);
      const anchor=invoke("node",["scripts/independent-review-anchor-audit.mjs",cp,wp,review,join(dir,"mosfet-anchor-"+rotation),fpp]);
      assert.equal(anchor.reviewPartsCount,3);
      assert.equal(anchor.anchorParity,true);
      assert.equal(anchor.modelAngleParity,true);
      assert.equal(anchor.orderReady,false);
      // Keep the full eight-layer plotted geometry audit in the new topology.
      await verifySilkscreen(adopted,cp,"mosfet-"+rotation,plan.paths.reduce((n,p)=>n+p.vias.length,0));
      assert.deepEqual(read(wp),adopted);
      console.log(JSON.stringify({mosfetFunctionalTopology:true,rotation,findings:manifest.findings,orderReady:false}));
    }
  }
  // Distinct tri-state buffer circuit: active-low OE pull-up, input
  // pull-down and output load. Supply and signals exposed at the pads.
  // This is a layout regression, not an electrically tested device.
  {
    const cp=join(dir,"tristate-independent-catalog.json"),wp=join(dir,"tristate-independent-workspace.json");
    writeFileSync(cp,JSON.stringify(full));
    const buffer=read("site/reference-c23654.json"),resistor=read("tests/fixtures/uniroyal-independent-land-pattern.json");
    assert.deepEqual(full.parts.find(p=>p.lcsc===buffer.lcsc).pinoutEvidence.pins,{"1":"OE_N","2":"A","3":"GND","4":"Y","5":"VCC"});
    const pin=(ref,pin)=>({ref,pin:String(pin)});
    for(const rotation of [0,180]){
      const place=(x,y)=>({x:(rotation?-x:x)||0,y:(rotation?-y:y)||0,rotation});
      const project={schemaVersion:1,name:"Tri-state buffer with enable pull-up and loads",board:{width:40,height:30},
        components:[
          {ref:"U1",lcsc:buffer.lcsc,pcb:place(0,0),schematic:pos(0,0)},
          {ref:"R1",lcsc:resistor.lcsc,pcb:place(0,6),schematic:pos(0,6)},
          {ref:"R2",lcsc:resistor.lcsc,pcb:place(-8,0),schematic:pos(-8,0)},
          {ref:"R3",lcsc:resistor.lcsc,pcb:place(8,-5),schematic:pos(8,-5)}],
        nets:[
          {name:"ENABLE_N",pins:[pin("U1",1),pin("R1",1)]},
          {name:"INPUT",pins:[pin("U1",2),pin("R2",1)]},
          {name:"GND",pins:[pin("U1",3),pin("R2",2),pin("R3",2)]},
          {name:"OUTPUT",pins:[pin("U1",4),pin("R3",1)]},
          {name:"VCC",pins:[pin("U1",5),pin("R1",2)]}]};
      const evidence=[buffer,resistor].reduce((items,ref)=>enableIndependentRegisteredDraft(full,project,items,ref),[]);
      const doc=workspaceDocument(project,evidence),original=JSON.stringify(doc);
      writeFileSync(wp,original);
      const plan=invoke("bun",["run","scripts/workspace-reference-route.mjs",cp,wp,fpp]);
      assert.equal(plan.planned,5);
      const adopted=await adoptWorkspaceRoutePlan(full,doc,plan,webcrypto,fp,importReviewedPart);
      assert.equal(JSON.stringify(doc),original);
      assert.equal(adopted.project.routes.length,6);
      assert.deepEqual(adopted.project.nets,project.nets);
      writeFileSync(wp,JSON.stringify(adopted));
      const review=join(dir,"tristate-independent-"+rotation);
      const manifest=invoke("node",["scripts/workspace-independent-review-project.mjs",cp,wp,review,fpp]);
      assert.equal(manifest.findings,0);
      assert.equal(manifest.orderReady,false);
      assert.equal(manifest.processDeclarations.coveredPads,11);
      assert.deepEqual(manifest.uncovered,[]);
      const anchor=invoke("node",["scripts/independent-review-anchor-audit.mjs",cp,wp,review,join(dir,"tristate-anchor-"+rotation),fpp]);
      assert.equal(anchor.reviewPartsCount,4);
      assert.equal(anchor.anchorParity,true);
      assert.equal(anchor.modelAngleParity,true);
      assert.equal(anchor.orderReady,false);
      await verifySilkscreen(adopted,cp,"tristate-"+rotation,plan.paths.reduce((n,p)=>n+p.vias.length,0));
      assert.deepEqual(read(wp),adopted);
      console.log(JSON.stringify({tristateFunctionalTopology:true,rotation,findings:manifest.findings,orderReady:false}));
    }
  }
  for(const scenario of ["local","mixed","multi"]){
    const mixed=scenario!=="local",multi=scenario==="multi";
    const target=mixed?[...fp.parts.C17414.pads].sort((a,b)=>a.x-b.x)[0]:left[0];
    const ref=mixed?"R1":"U2";
    const project={schemaVersion:1,name:"Reference DRC coupon",board:{width:50,height:40},
      components:[{ref:"U1",lcsc:"C5423",pcb:pos(-10,0),schematic:pos(-10,0)},
        {ref,lcsc:mixed?"C17414":"C5423",pcb:pos(10,right[0].y-target.y),schematic:pos(10,0)}],
      nets:[{name:"LINK",pins:[{ref:"U1",pin:right[0].pin},{ref,pin:target.pin}]}]};
    if(multi){
      project.components.push({ref:"R2",lcsc:"C17414",pcb:pos(10,right[0].y-target.y+5),schematic:pos(10,5)});
      project.nets[0].pins.push({ref:"R2",pin:target.pin});
    }
    if(!mixed)project.nets.push({name:"OTHER",pins:[{ref:"U1",pin:right[1].pin},{ref,pin:left[1].pin}]});
    const doc={format:"pcbwb-draft-workspace",version:1,project,evidence:[{request,candidate,preview}]};
    writeFileSync(wp,JSON.stringify(doc));
    const plan=invoke("bun",["run","scripts/workspace-reference-route.mjs",cp,wp,...(mixed?[fpp]:[])]);
    if(multi){assert.equal(plan.paths.length,2);assert.equal(plan.planned,1);assert.ok(plan.paths.every(p=>!p.vias.length));}
    writeFileSync(rp,JSON.stringify(plan));
    const run=()=>invoke("node",["scripts/workspace-reference-drc.mjs",cp,wp,rp,...(mixed?[fpp]:[])]);
    const result=run();
    if(!multi){
      // Same real supplier pad geometry, now using the ordinary registered
      // catalog directly rather than constructing historical local evidence.
      const fullPath=join(dir,"registered-catalog.json"),registeredPath=join(dir,"registered-"+scenario+".json"),registeredPlanPath=join(dir,"registered-plan-"+scenario+".json");
      writeFileSync(fullPath,JSON.stringify(full));writeFileSync(registeredPath,JSON.stringify(project));
      const registeredPlan=invoke("bun",["run","scripts/workspace-reference-route.mjs",fullPath,registeredPath,fpp]);
      assert.equal(registeredPlan.scope,"untrusted-registered-preview-only");
      assert.deepEqual(registeredPlan.paths,plan.paths);
      writeFileSync(registeredPlanPath,JSON.stringify(registeredPlan));
      const registeredDrc=invoke("node",["scripts/workspace-reference-drc.mjs",fullPath,registeredPath,registeredPlanPath,fpp]);
      assert.equal(registeredDrc.boardSha256,result.boardSha256);
      assert.equal(registeredDrc.drc.unconnected_items.length,0);
      assert.equal(registeredDrc.orderReady,false);
      await inspectReferenceDrc(full,project,registeredPlan,registeredDrc,webcrypto,fp);
      await assert.rejects(adoptWorkspaceRoutePlan(full,project,registeredPlan,webcrypto,fp,importReviewedPart),/explicitly permit/);
      const unrouted=invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace",fullPath,registeredPath,fpp]);
      assert.ok(unrouted.drc.unconnected_items.length>0);
      assert.equal(unrouted.routes,0);
      assert.deepEqual(read(registeredPath),project);
      // Explicitly pin the registered reference pads, regenerate the plan for
      // the new revision, adopt it and independently check the saved copper.
      const pinned=workspaceDocument(project,enableRegisteredDraft(full,project,[],fp,"C5423"));
      writeFileSync(registeredPath,JSON.stringify(pinned));
      const pinnedPlan=invoke("bun",["run","scripts/workspace-reference-route.mjs",fullPath,registeredPath,fpp]);
      const pinnedSaved=await adoptWorkspaceRoutePlan(full,pinned,pinnedPlan,webcrypto,fp,importReviewedPart);
      assert.equal(pinnedSaved.evidence[0].registeredDraft,true);
      assert.ok(pinnedSaved.project.routes.length>0);
      writeFileSync(registeredPath,JSON.stringify(pinnedSaved));
      const pinnedDrc=invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace",fullPath,registeredPath,fpp]);
      assert.equal(pinnedDrc.boardSha256,registeredDrc.boardSha256);
      assert.equal(pinnedDrc.drc.unconnected_items.length,0);
      assert.equal(pinnedDrc.orderReady,false);
      assert.deepEqual(read(registeredPath),pinnedSaved);
      // Explicitly revoke only after deleting all attached traces. Independent
      // KiCad must examine the ordinary, unrouted registered board again.
      assert.throws(()=>disableRegisteredDraft(pinnedSaved.project,pinnedSaved.evidence,"C5423"),/attached routes/);
      let cleared=pinnedSaved.project;
      // Remove through the existing validated model/capability, not by mutating arrays.
      const {catalog:editingCatalog}=resolveWorkspace(full,pinnedSaved,importReviewedPart);
      for(const t of pinnedSaved.project.routes)cleared=applyEdit(cleared,{type:"remove-route",id:t.id},editingCatalog);
      const revoked=workspaceDocument(cleared,disableRegisteredDraft(cleared,pinnedSaved.evidence,"C5423"));
      writeFileSync(registeredPath,JSON.stringify(revoked));
      const revokedDrc=invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace",fullPath,registeredPath,fpp]);
      assert.equal(revokedDrc.routes,0);
      assert.equal(revokedDrc.boardSha256,unrouted.boardSha256);
      assert.equal(revokedDrc.orderReady,false);
      assert.deepEqual(revoked.components,project.components);
      assert.deepEqual(revoked.nets,project.nets);
    }
    assert.equal(result.independentDrcExecuted,true);assert.equal(result.orderReady,false);
    assert.equal(result.geometryReviewed,false);
    const inspect=r=>inspectReferenceDrc(base,doc,plan,r,webcrypto,mixed?fp:undefined);
    const summary=await inspect(result);
    assert.equal(summary.violations,result.drc.violations.length);
    assert.equal(summary.unconnected,0);
    assert.equal(summary.authenticated,false);
    const sample={type:"clearance",severity:"error",description:"test",items:[
      {description:"pad",pos:{x:96.25,y:102.5}}, {description:"bad",pos:{x:"96",y:0}},
      ...Array.from({length:7},()=>null)]};
    const detailed=await inspect({...result,findings:1,status:"findings",drc:{violations:[sample],unconnected_items:[]}});
    assert.deepEqual(detailed.rows[0].items[0],{description:"pad",position:{x:-3.75,y:-2.5}});
    assert.equal(detailed.rows[0].items[1].position,null);
    assert.equal(detailed.rows[0].items.length,8);
    assert.equal(detailed.rows[0].omittedItems,1);
    assert.equal(detailed.violations,1);
    assert.equal(detailed.orderReady,false);
    assert.equal(summary.orderReady,false);
    // Actual KiCad diagnostics must survive detached save/restore without
    // converting the input design into editable copper or dropping findings.
    const before=JSON.stringify(doc);
    const dp=join(dir,"drc.json");writeFileSync(dp,JSON.stringify(result));
    const bundleArgs=["scripts/workspace-reference-review.mjs",cp,wp,rp,dp,...(mixed?[fpp]:[])];
    const bundle=invoke("node",bundleArgs);
    assert.deepEqual(bundle,referenceReviewBundle(plan,result));
    const restore=b=>inspectReferenceReviewBundle(base,doc,b,webcrypto,mixed?fp:undefined);
    assert.deepEqual((await restore(bundle)).diagnostic,summary);
    const planOnly=invoke("node",["scripts/workspace-reference-review.mjs",cp,wp,rp,"-",...(mixed?[fpp]:[])]);
    assert.equal((await restore(planOnly)).diagnostic,null);
    assert.equal(JSON.stringify(doc),before);
    for(const altered of [{...bundle,orderReady:true},{...bundle,workspace:doc},
      {...bundle,drcReport:{...result,findings:result.findings+1}},
      {...bundle,plan:{...plan,workspaceSha256:"0".repeat(64)}}])
      await assert.rejects(restore(altered));
    writeFileSync(dp,JSON.stringify({...result,planSha256:"0".repeat(64)}));
    assert.throws(()=>invoke("node",bundleArgs));
    assert.throws(()=>referenceReviewBundle(plan,{extra:"x".repeat(4*1024*1024)}),/4 MiB/);

    for(const field of ["workspaceSha256","catalogSha256","planSha256","boardSha256","rulesSha256",...(mixed?["registeredFootprintsSha256"]:[])]){
      await assert.rejects(inspect({...result,[field]:"0".repeat(64)}),/revision mismatch/);
    }
    await assert.rejects(inspect({...result,findings:result.findings+1}),/summary/);
    await assert.rejects(inspect({...result,orderReady:true}),/approval flags/);
    await assert.rejects(inspect({...result,drc:{...result.drc,unconnected_items:null}}),/arrays/);
    assert.equal(result.drc.unconnected_items.length,0,JSON.stringify(result.drc.unconnected_items));
    assert.deepEqual(result.drc.violations.filter(v=>physical.has(v.type)),[],JSON.stringify(result.drc.violations));
    console.log(JSON.stringify({mixed,multi,kicadVersion:result.kicadVersion,findings:result.findings,types:result.drc.violations.map(v=>v.type)}));
    // DRC must examine the persisted, editable geometry rather than the old plan.
    const opted={...doc,evidence:[{request,candidate,preview,editableDraft:true}]};
    writeFileSync(wp,JSON.stringify(opted));
    const optedPlan=invoke("bun",["run","scripts/workspace-reference-route.mjs",cp,wp,...(mixed?[fpp]:[])]);
    const adopted=await adoptWorkspaceRoutePlan(base,opted,optedPlan,webcrypto,mixed?fp:undefined,importReviewedPart);
    const savedPath=join(dir,"adopted.json");
    const savedRun=d=>{
      writeFileSync(savedPath,JSON.stringify(d));
      return invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace",cp,savedPath,...(mixed?[fpp]:[])]);
    };
    const saved=savedRun(adopted),sha=value=>createHash("sha256").update(value).digest("hex");
    assert.equal(saved.format,"pcbwb-saved-workspace-drc-report");
    assert.equal(saved.scope,"untrusted-saved-copper-geometry-only");
    assert.equal(saved.workspaceSha256,sha(JSON.stringify(adopted)));
    assert.equal(saved.catalogSha256,sha(JSON.stringify(base)));
    if(mixed)assert.equal(saved.registeredFootprintsSha256,sha(JSON.stringify(fp)));
    assert.equal(saved.routes,adopted.project.routes.length);
    assert.equal(saved.segments,optedPlan.paths.reduce((n,p)=>n+p.segments.length,0));
    assert.equal(saved.vias,optedPlan.paths.reduce((n,p)=>n+p.vias.length,0));
    assert.equal(saved.orderReady,false);
    assert.equal(saved.geometryReviewed,false);
    assert.equal(saved.drc.unconnected_items.length,0);
    assert.deepEqual(saved.drc.violations.filter(v=>physical.has(v.type)),[]);
    // Offline export must be byte-identical to the independent DRC input,
    // including rounded-pad geometry and the matching custom rules.
    const exportedPath=join(dir,"export-"+scenario);
    const exportArgs=["scripts/workspace-review-export.mjs",cp,savedPath,exportedPath,...(mixed?[fpp]:[])];
    const exported=invoke("node",exportArgs);
    assert.deepEqual(exported,read(join(exportedPath,"review-manifest.json")));
    assert.equal(exported.format,"pcbwb-saved-workspace-review-export");
    assert.equal(exported.independentDrcExecuted,false);
    assert.equal(exported.geometryReviewed,false);
    assert.equal(exported.orderReady,false);
    for(const field of ["workspaceSha256","catalogSha256","boardSha256","rulesSha256","routes","segments","vias",...(mixed?["registeredFootprintsSha256"]:[])])
      assert.equal(exported[field],saved[field],field);
    const exportedBoard=readFileSync(join(exportedPath,"reference.kicad_pcb"),"utf8");
    assert.equal(sha(exportedBoard),saved.boardSha256);
    assert.equal(sha(readFileSync(join(exportedPath,"reference.kicad_dru"))),saved.rulesSha256);
    assert.throws(()=>invoke("node",exportArgs));
    assert.equal(readFileSync(join(exportedPath,"reference.kicad_pcb"),"utf8"),exportedBoard);
    assert.deepEqual(read(savedPath),adopted);
    const assemblyDir=join(dir,"assembly-"+scenario);
    const assemblyArgs=["scripts/workspace-review-export.mjs","--assembly-review",cp,savedPath,assemblyDir,...(mixed?[fpp]:[])];
    const assembly=invoke("node",assemblyArgs);
    assert.equal(assembly.boardSha256,saved.boardSha256);
    assert.equal(assembly.orderReady,false);
    assert.equal(assembly.assemblyReview.centroidVerified,false);
    assert.equal(assembly.assemblyReview.rotationEncoding,"native-footprint-v1");
    assert.equal(assembly.assemblyReview.rotationVerified,false);
    assert.equal(assembly.assemblyReview.assemblyVerified,false);
    assert.equal(assembly.assemblyReview.count,adopted.project.components.length);
    for(const [name,digest] of Object.entries(assembly.assemblyReview.files)){
      const bytes=readFileSync(join(assemblyDir,name));
      assert.equal(sha(bytes),digest);
      assert.ok(bytes.toString().includes(assembly.assemblyReview.revisionSha256));
      assert.ok(bytes.toString().includes("REVIEW_ONLY_DO_NOT_ORDER"));
    }
    // KiCad itself must export the same anchors from the exact saved board.
    // Model rotation must survive native footprint serialization, but the
    // POS angle still cannot be treated as a JLCPCB placement angle.
    const auditArgs=["scripts/workspace_assembly_position.py",assemblyDir];
    const anchor=invoke("python3",auditArgs);
    assert.equal(anchor.anchorParity,true);
    assert.equal(anchor.boardSha256,saved.boardSha256);
    assert.equal(anchor.placements.length,adopted.project.components.length);
    assert.equal(anchor.modelAngleParity,true);
    assert.equal(anchor.rotationFlattened,false);
    assert.equal(anchor.rotationVerified,false);
    assert.equal(anchor.centroidVerified,false);
    assert.equal(anchor.orderReady,false);
    for(const c of adopted.project.components){
      const row=anchor.placements.find(p=>p.ref===c.ref);
      assert.equal(row.modelRotationDeg,c.pcb.rotation);
      assert.equal((row.kiCadRotationDeg%360+360)%360,c.pcb.rotation);
      assert.ok(Math.abs(row.kiCadXmm-(100+c.pcb.x))<=.000002);
      assert.ok(Math.abs(row.kiCadYmm-(c.pcb.y-100))<=.000002);
    }
    // Also exercise nonzero angles using actual IC/IC and IC/passive pads.
    // No routes are copied when rotating a part in this disposable coupon.
    if(!multi){
      const rotated=structuredClone(doc);
      rotated.project.components[0].pcb.rotation=90;
      rotated.project.components[1].pcb.rotation=270;
      const rotatedPath=join(dir,"assembly-rotated-"+scenario+".json");
      const rotatedDir=join(dir,"assembly-rotated-"+scenario);
      writeFileSync(rotatedPath,JSON.stringify(rotated));
      invoke("node",["scripts/workspace-review-export.mjs","--assembly-review",cp,rotatedPath,rotatedDir,...(mixed?[fpp]:[])]);
      const rotatedAudit=invoke("python3",["scripts/workspace_assembly_position.py",rotatedDir]);
      assert.deepEqual(rotatedAudit.placements.map(p=>p.modelRotationDeg).sort(),[270,90]);
      assert.ok(rotatedAudit.placements.every(p=>(p.kiCadRotationDeg%360+360)%360===p.modelRotationDeg));
      assert.equal(rotatedAudit.modelAngleParity,true);
      assert.equal(rotatedAudit.rotationFlattened,false);
      assert.equal(rotatedAudit.rotationVerified,false);
      // Deliberately synthetic corrections on actual KiCad POS coordinates.
      // They exercise transformation, not manufacturer or JLCPCB evidence.
      const rotatedManifest=read(join(rotatedDir,"review-manifest.json"));
      const resolved=resolveWorkspace(base,rotated,importReviewedPart);
      const correction={format:"pcbwb-assembly-correction-input",version:1,
        revisionSha256:rotatedManifest.assemblyReview.revisionSha256,
        boardSha256:rotatedManifest.boardSha256,
        placements:rotated.project.components.map(c=>{
          const part=resolved.catalog.parts.find(p=>p.lcsc===c.lcsc);
          return {ref:c.ref,lcsc:c.lcsc,manufacturerPart:part.manufacturerPart,package:part.package,
            offsetXmm:.1,offsetYmm:.2,angleOffsetDeg:-90,
            datumSource:"synthetic CI drawing, not qualified",orientationSource:"synthetic CI rotation, not qualified"};
        })};
      const correctionPath=join(dir,"assembly-corrections-"+scenario+".json");
      writeFileSync(correctionPath,JSON.stringify(correction));
      const corrected=invoke("python3",["scripts/workspace_assembly_candidate.py",rotatedDir,correctionPath]);
      assert.equal(corrected.orderReady,false);
      assert.equal(corrected.centroidVerified,false);
      assert.equal(corrected.rotationVerified,false);
      assert.equal(corrected.correctionSha256,sha(readFileSync(correctionPath)));
      assert.equal(corrected.placements.length,rotated.project.components.length);
      for(const c of rotated.project.components){
        const p=corrected.placements.find(p=>p.ref===c.ref);
        const direction=c.pcb.rotation===90?1:-1;
        assert.ok(Math.abs(p.candidateXmm-(100+c.pcb.x-direction*.2))<=.000003);
        assert.ok(Math.abs(p.candidateYmm-(c.pcb.y-100+direction*.1))<=.000003);
        assert.equal(p.candidateRotationDeg,(c.pcb.rotation-90)%360);
      }
      assert.deepEqual(read(rotatedPath),rotated);
      // Verify actual rotated pad connections with fresh KiCad DRC, not
      // just a placement CSV; the normal solver uses model pad positions.
      const rotatedPlanPath=join(dir,"assembly-rotated-plan-"+scenario+".json");
      const rotatedPlan=invoke("bun",["run","scripts/workspace-reference-route.mjs",cp,rotatedPath,...(mixed?[fpp]:[])]);
      assert.equal(rotatedPlan.planned,rotated.project.nets.length);
      writeFileSync(rotatedPlanPath,JSON.stringify(rotatedPlan));
      const rotatedDrc=invoke("node",["scripts/workspace-reference-drc.mjs",cp,rotatedPath,rotatedPlanPath,...(mixed?[fpp]:[])]);
      assert.equal(rotatedDrc.drc.unconnected_items.length,0,JSON.stringify(rotatedDrc.drc.unconnected_items));
      assert.deepEqual(rotatedDrc.drc.violations.filter(v=>physical.has(v.type)),[],JSON.stringify(rotatedDrc.drc.violations));
      assert.equal(rotatedDrc.orderReady,false);
      assert.deepEqual(read(rotatedPath),rotated);
    }
    const placementFile=join(assemblyDir,"REVIEW_ONLY-placement.csv");
    const placementBytes=readFileSync(placementFile);
    writeFileSync(placementFile,Buffer.concat([placementBytes,Buffer.from("\n")]));
    assert.throws(()=>invoke("python3",auditArgs));
    writeFileSync(placementFile,placementBytes);
    assert.throws(()=>invoke("node",assemblyArgs));
    assert.deepEqual(read(savedPath),adopted);
    // Fresh plot from the same saved routes, including zero-via Excellon.
    const plotDir=join(dir,"plot-"+scenario);
    const plotArgs=["scripts/workspace-reference-drc.mjs","--saved-workspace","--plot-copper",plotDir,cp,savedPath,...(mixed?[fpp]:[])];
    const plot=invoke("node",plotArgs);
    assert.deepEqual(plot,read(join(plotDir,"manifest.json")));
    assert.equal(plot.boardSha256,saved.boardSha256);
    assert.equal(plot.workspaceSha256,saved.workspaceSha256);
    assert.equal(plot.rulesSha256,saved.rulesSha256);
    assert.equal(plot.orderReady,false);
    assert.equal(plot.assemblyVerified,false);
    assert.equal(plot.drillParity.platedViaHoles,saved.vias);
    assert.deepEqual(Object.keys(plot.layers).sort(),["bottom","outline","top"]);
    for(const [name,digest] of Object.entries(plot.files))assert.equal(sha(readFileSync(join(plotDir,name))),digest,name);
    // Independent native POS audit and actual Gerber outline from the same saved board.
    const frameArgs=["scripts/workspace-assembly-frame.mjs",assemblyDir,plotDir];
    const frame=invoke("node",frameArgs);
    assert.equal(frame.outlineFrameParity,true);
    assert.equal(frame.edges,4);
    assert.equal(frame.boardSha256,saved.boardSha256);
    assert.equal(frame.outlineSha256,plot.layers.outline.sha256);
    assert.equal(frame.allGerberLayersVerified,false);
    assert.equal(frame.orderReady,false);
    const outlinePath=join(plotDir,plot.layers.outline.file),outlineBytes=readFileSync(outlinePath);
    writeFileSync(outlinePath,Buffer.concat([outlineBytes,Buffer.from("\n")]));
    assert.throws(()=>invoke("node",frameArgs));
    writeFileSync(outlinePath,outlineBytes);
    assert.throws(()=>invoke("node",plotArgs));
    assert.deepEqual(read(savedPath),adopted);
    const checkSaved=(doc,report)=>inspectSavedWorkspaceDrc(base,doc,report,webcrypto,mixed?fp:undefined,importReviewedPart);
    // Explicit front/back silk: KiCad must parse, old plot modes must refuse.
    const silkDoc=structuredClone(adopted);
    const silkProject=silkDoc.format==="pcbwb-draft-workspace"?silkDoc.project:silkDoc;
    silkProject.silkscreen=[
      {id:"S1",layer:"top",width:.15,from:{x:-1,y:0},to:{x:1,y:0}},
      {id:"S2",layer:"bottom",width:.2,from:{x:0,y:-1},to:{x:0,y:1}}
    ];
    const silkPath=join(dir,"silk-"+scenario+".json");writeFileSync(silkPath,JSON.stringify(silkDoc));
    const silkReview=savedWorkspaceReviewBoard(base,silkDoc,mixed?fp:undefined,importReviewedPart);
    assert.match(silkReview.source,/\(gr_line \(start 99 100\) \(end 101 100\) \(stroke \(width 0\.15\) \(type default\)\) \(layer "F\.SilkS"\)/);
    assert.match(silkReview.source,/\(gr_line \(start 100 101\) \(end 100 99\) \(stroke \(width 0\.2\) \(type default\)\) \(layer "B\.SilkS"\)/);
    const silkDrc=invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace",cp,silkPath,...(mixed?[fpp]:[])]);
    assert.equal(silkDrc.boardSha256,sha(silkReview.source));
    assert.equal(silkDrc.orderReady,false);
    assert.equal(silkDrc.segments,saved.segments);
    for(const mode of ["--plot-copper","--plot-mask-paste"])
      assert.throws(()=>invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace",mode,join(dir,"refused-"+mode+"-"+scenario),cp,silkPath,...(mixed?[fpp]:[])]));
    // Draw the actual plot regression away from pads and routes.
    silkProject.silkscreen=[
      {id:"S1",layer:"top",width:.15,from:{x:-1,y:12},to:{x:1,y:12}},
      {id:"S2",layer:"bottom",width:.2,from:{x:0,y:-12},to:{x:0,y:-10}}
    ];
    const blank=createProject("Labels",silkProject.board.width,silkProject.board.height);
    const labelEdit={type:"add-silk-label",text:"R1",height:1.2,width:.15,at:{x:-2,y:10},layer:"top"};
    const labelProject=applyEdit(applyEdit(blank,labelEdit,base),{...labelEdit,layer:"bottom",at:{x:2,y:-12}},base);
    const editedLabels=applyEdit(labelProject,{...labelEdit,type:"update-silk-label",id:"L1",text:"R2"},base);
    const remap=new Map(editedLabels.silkscreen.map((l,i)=>[l.id,"S"+(i+3)]));
    silkProject.silkscreen.push(...editedLabels.silkscreen.map(l=>({...l,id:remap.get(l.id)})));
    silkProject.silkLabels=editedLabels.silkLabels.map(l=>({...l,lineIds:l.lineIds.map(id=>remap.get(id))}));
    writeFileSync(silkPath,JSON.stringify(silkDoc));
    const silkDir=join(dir,"silk-plots-"+scenario);
    const silkPlot=invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace","--plot-silkscreen",silkDir,cp,silkPath,...(mixed?[fpp]:[])]);
    assert.equal(silkPlot.silkscreenIncluded,true);
    assert.equal(silkPlot.silkscreenGeometryVerified,false);
    assert.equal(silkPlot.orderReady,false);
    assert.deepEqual(Object.keys(silkPlot.layers).sort(),["bottom","bottomMask","bottomSilk","outline","top","topMask","topPaste","topSilk"]);
    for(const key of ["topSilk","bottomSilk"])
      assert.match(readFileSync(join(silkDir,silkPlot.layers[key].file),"ascii"),/D01\*/);
    assert.equal(invoke("node",["scripts/workspace-verify-plots.mjs",cp,silkPath,silkDir,...(mixed?[fpp]:[])]).layers,8);
    assert.deepEqual(read(silkPath),silkDoc);
    const processPlotDir=join(dir,"mask-paste-"+scenario);
    const processArgs=["scripts/workspace-reference-drc.mjs","--saved-workspace","--plot-mask-paste",processPlotDir,cp,savedPath,...(mixed?[fpp]:[])];
    const processPlot=invoke("node",processArgs);
    assert.deepEqual(processPlot,read(join(processPlotDir,"manifest.json")));
    assert.equal(processPlot.format,"pcbwb-saved-workspace-mask-paste-review");
    assert.equal(processPlot.boardSha256,saved.boardSha256);
    assert.equal(processPlot.workspaceSha256,saved.workspaceSha256);
    assert.equal(processPlot.drillParity.platedViaHoles,saved.vias);
    assert.equal(processPlot.maskPasteGeometryVerified,false);
    assert.equal(processPlot.silkscreenIncluded,false);
    assert.equal(processPlot.assemblyVerified,false);
    assert.equal(processPlot.orderReady,false);
    assert.deepEqual(Object.keys(processPlot.layers).sort(),["bottom","bottomMask","outline","top","topMask","topPaste"]);
    for(const [name,digest] of Object.entries(processPlot.files))assert.equal(sha(readFileSync(join(processPlotDir,name))),digest,name);
    assert.throws(()=>invoke("node",processArgs));
    assert.deepEqual(read(savedPath),adopted);

    for(const [out,count] of [[plotDir,3],[processPlotDir,6]]){
      const verified=invoke("node",["scripts/workspace-verify-plots.mjs",cp,savedPath,out,...(mixed?[fpp]:[])]);
      assert.equal(verified.layers,count);
      assert.equal(verified.sourceMatched,true);
      assert.equal(verified.drillParityRechecked,true);
      assert.equal(verified.vias,saved.vias);
      assert.equal(verified.freshDrcExecuted,false);
      assert.equal(verified.orderReady,false);
    }
    const settingsPath=join(dir,"process-settings-"+scenario+".json"),customDir=join(dir,"explicit-process-"+scenario);
    const settings={maskExpansionMm:.01,pasteExpansionMm:-.02};
    writeFileSync(settingsPath,JSON.stringify(settings));
    const custom=invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace","--plot-mask-paste",customDir,"--mask-paste-settings",settingsPath,cp,savedPath,...(mixed?[fpp]:[])]);
    const marginDrc=invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace","--mask-paste-settings",settingsPath,cp,savedPath,...(mixed?[fpp]:[])]);
    assert.equal(marginDrc.boardSha256,custom.boardSha256);
    assert.equal(marginDrc.orderReady,false);
    const inspectMargin=(report,process)=>inspectSavedWorkspaceDrc(base,adopted,report,webcrypto,mixed?fp:undefined,importReviewedPart,process);
    assert.equal((await inspectMargin(marginDrc,settings)).authenticated,false);
    await assert.rejects(inspectMargin(marginDrc,undefined),/revision mismatch/);
    await assert.rejects(inspectMargin(saved,settings),/revision mismatch/);
    await assert.rejects(inspectMargin(marginDrc,{...settings,pasteExpansionMm:0}),/revision mismatch/);
    assert.deepEqual(custom.maskPasteSettings,settings);
    assert.equal(custom.maskPasteSource,"explicit-reference-pad-margins");
    assert.equal(custom.orderReady,false);
    assert.notEqual(custom.boardSha256,saved.boardSha256);
    assert.deepEqual(custom.drillParity,processPlot.drillParity);
    const customBoard=readFileSync(join(customDir,"reference.kicad_pcb"),"utf8");
    assert.ok(customBoard.includes("(solder_mask_margin 0.01) (solder_paste_margin -0.02)"));
    // Compare actual exported aperture parameters, not timestamp-sensitive hashes.
    // This is a process-effect regression, not a full flash/contour geometry audit.
    const apertures=(root,manifest,layer)=>{
      const raw=readFileSync(join(root,manifest.layers[layer].file),"ascii");
      const defs=[...raw.matchAll(/%ADD\d+([^*]+)\*%/g)].map(m=>m[1]).sort();
      assert.ok(defs.length>0,"Expected apertures for "+layer);
      return defs;
    };
    assert.notDeepEqual(apertures(customDir,custom,"topMask"),apertures(processPlotDir,processPlot,"topMask"));
    assert.notDeepEqual(apertures(customDir,custom,"topPaste"),apertures(processPlotDir,processPlot,"topPaste"));
    assert.deepEqual(apertures(customDir,custom,"top"),apertures(processPlotDir,processPlot,"top"));
    const customVerify=["scripts/workspace-verify-plots.mjs","--mask-paste-settings",settingsPath,cp,savedPath,customDir,...(mixed?[fpp]:[])];
    assert.equal(invoke("node",customVerify).layers,6);
    assert.throws(()=>invoke("node",["scripts/workspace-verify-plots.mjs",cp,savedPath,customDir,...(mixed?[fpp]:[])]));
    writeFileSync(settingsPath,JSON.stringify({...settings,pasteExpansionMm:0}));
    assert.throws(()=>invoke("node",customVerify));
    assert.deepEqual(read(savedPath),adopted);
    const diagnostic=await checkSaved(adopted,saved);
    assert.equal(diagnostic.routes,saved.routes);
    assert.equal(diagnostic.unconnected,0);
    assert.equal(diagnostic.authenticated,false);
    assert.equal(diagnostic.orderReady,false);
    for(const field of ["workspaceSha256","catalogSha256","boardSha256","rulesSha256",...(mixed?["registeredFootprintsSha256"]:[])]){
      await assert.rejects(checkSaved(adopted,{...saved,[field]:"0".repeat(64)}),/revision mismatch/);
    }
    for(const field of ["routes","segments","vias"]){
      await assert.rejects(checkSaved(adopted,{...saved,[field]:saved[field]+1}),/copper count/);
    }
    await assert.rejects(checkSaved(adopted,{...saved,orderReady:true}),/approval flags/);
    await assert.rejects(checkSaved(adopted,{...saved,findings:saved.findings+1}),/summary/);
    await assert.rejects(checkSaved(adopted,result),/format/);
    const deleted=structuredClone(adopted);deleted.project.routes=[];
    await assert.rejects(checkSaved(deleted,saved),/revision mismatch/);
    const missing=savedRun(deleted);
    assert.throws(()=>invoke("node",["scripts/workspace-verify-plots.mjs",cp,savedPath,processPlotDir,...(mixed?[fpp]:[])]));
    assert.equal(missing.routes,0);
    assert.notEqual(missing.workspaceSha256,saved.workspaceSha256);
    assert.notEqual(missing.boardSha256,saved.boardSha256);
    assert.ok(missing.drc.unconnected_items.length>0,JSON.stringify(missing.drc));
    assert.equal((await checkSaved(deleted,missing)).unconnected,missing.drc.unconnected_items.length);
    const blockedPlot=join(dir,"blocked-"+scenario);
    assert.throws(()=>invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace","--plot-copper",blockedPlot,cp,savedPath,...(mixed?[fpp]:[])]));
    assert.equal(existsSync(blockedPlot),false);
    const emptyExport=invoke("node",["scripts/workspace-review-export.mjs",cp,savedPath,join(dir,"empty-"+scenario),...(mixed?[fpp]:[])]);
    assert.equal(emptyExport.routes,0);
    assert.equal(emptyExport.boardSha256,missing.boardSha256);

    assert.throws(()=>savedWorkspaceReviewBoard(base,{...adopted,project:{...adopted.project,zones:[{}]}},mixed?fp:undefined,importReviewedPart));
    console.log(JSON.stringify({scenario,savedRoutes:saved.routes,missingAfterDelete:missing.drc.unconnected_items.length}));
    writeFileSync(wp,JSON.stringify(doc));
    if(!mixed){
      const bad=structuredClone(plan),path=bad.paths.find(p=>p.net==="LINK");
      const target=routeEndpoint(project,{parts:{C5423:{pads}}},project.nets[1].pins[0]);
      path.segments=[{from:path.segments[0].from,to:target,width:path.width,layer:"top"},
        {from:target,to:path.segments.at(-1).to,width:path.width,layer:"top"}];path.vias=[];
      writeFileSync(rp,JSON.stringify(bad));
      const rejected=run();
      const badSummary=await inspectReferenceDrc(base,doc,bad,rejected,webcrypto);
      assert.ok(badSummary.rows.some(v=>["shorting_items","clearance","tracks_crossing"].includes(v.type)));
      await assert.rejects(inspect(rejected),/revision mismatch/);
      assert.ok(rejected.drc.violations.some(v=>["shorting_items","clearance","tracks_crossing"].includes(v.type)),JSON.stringify(rejected.drc));
      console.log("Independent DRC detected intentional foreign-net copper collision");
    }
  }
  // Independent manufacturer resistor via coupon, two drill diameters.
  for(const rotation of [0,180]){
    const source=read("projects/native-resistors-vias/native.json");
    // JSON has no negative-zero distinction; keep rotated fixture coordinates canonical.
    const turn=p=>{if(rotation){p.x=-p.x||0;p.y=-p.y||0;}};
    for(const c of source.components){turn(c.pcb);c.pcb.rotation=rotation;}
    for(const r of source.routes)for(const w of r.waypoints)turn(w);
    const reference=read("tests/fixtures/uniroyal-independent-land-pattern.json");
    const routes=source.routes;source.routes=[];
    const evidence=enableIndependentRegisteredDraft(full,source,[],reference);
    source.routes=routes;
    const doc=workspaceDocument(source,evidence);
    const input=join(dir,"independent-via-input-"+rotation+".json");
    const catalog=join(dir,"independent-via-catalog.json");
    writeFileSync(catalog,JSON.stringify(full));
    writeFileSync(input,JSON.stringify(doc));
    const review=join(dir,"independent-via-project-"+rotation);
    const manifest=invoke("node",["scripts/workspace-independent-review-project.mjs",catalog,input,review,fpp]);
    assert.equal(manifest.findings,0);
    assert.equal(manifest.processDeclarations.coveredPads,4);
    const anchorOut=join(dir,"independent-via-anchor-"+rotation);
    const anchor=invoke("node",["scripts/independent-review-anchor-audit.mjs",catalog,input,review,anchorOut,fpp]);
    assert.equal(anchor.reviewPartsCount,2);
    assert.equal(anchor.modelAngleParity,true);
    assert.equal(anchor.anchorParity,true);
    assert.equal(anchor.orderReady,false);
    assert.equal(anchor.boardSha256,manifest.files["reference.kicad_pcb"]);
    assert.ok(anchor.placements.every(p=>p.modelRotationDeg===rotation&&p.side==="Top"));
    console.log(JSON.stringify({rotation,independentViaAnchorAudit:anchor}));
    const plots=join(dir,"independent-via-plots-"+rotation);
    const args=["-m","scripts.independent_aperture_plots",review,plots];
    assert.throws(()=>invoke("python3",args),/via-free/);
    assert.equal(existsSync(plots),false);
    const result=invoke("python3",[...args,"--via-drills"]);
    assert.equal(result.orderReady,false);
    assert.equal(result.layers["F.Mask"].padOpenings,4);
    assert.equal(result.layers["F.Mask"].viaOpenings,0);
    assert.equal(result.layers["B.Mask"].viaOpenings,0);
    assert.equal(result.layers["F.Paste"].padFlashes,4);
    assert.equal(result.drill.platedViaHoles,2);
    assert.equal(result.drill.platingQualified,false);
    verifyIndependentCorrections(catalog,input,review,anchor,"via-"+rotation);
    verifyCopperOutline(review,join(dir,"independent-via-copper-outline-"+rotation),4,2,20,15);
    await verifySilkscreen(doc,catalog,"via-"+rotation,2);
    const drill=join(plots,"review.drl");
    assert.equal(result.drill.sha256,createHash("sha256").update(readFileSync(drill)).digest("hex"));
    const expectations=source.routes.flatMap(r=>r.waypoints.filter(w=>w.via).map(w=>({x:w.x,y:w.y,drill:w.via.drill})));
    execFileSync("python3",["-c",`import json,sys,re
from pathlib import Path
from scripts.drill_audit import audit_manual_via_drills
from scripts.independent_aperture_plots import audit_review_drills
p=Path(sys.argv[1])
board=Path(sys.argv[2]).read_text()
assert audit_manual_via_drills([p],json.loads(sys.argv[3]))["platedViaHoles"]==2
data=p.read_bytes()
bad,n=re.subn(rb"X-?[0-9.]+Y",b"X0Y",data,count=1)
assert n==1 and bad!=data
try:
    audit_review_drills(board,bad)
except ValueError:
    pass
else:
    raise AssertionError("Corrupted drill accepted")
`,drill,join(review,"reference.kicad_pcb"),JSON.stringify(expectations)],{timeout:30000});
    assert.deepEqual(read(input),doc);
    const request=Buffer.from(JSON.stringify({workspace:doc}));
    const hosted=execFileSync("python3",["-c",
      "import sys; from scripts.manufacturing_server import independent_review_via_drills; sys.stdout.buffer.write(independent_review_via_drills(sys.stdin.buffer.read()))"],
      {input:request,timeout:240000,maxBuffer:32*1024*1024});
    const bundle=unzipSync(hosted);
    assert.equal(strFromU8(bundle["source-request.json"]),request.toString());
    assert.equal(strFromU8(bundle["review/reference.kicad_pcb"]),readFileSync(join(review,"reference.kicad_pcb"),"utf8"));
    const hostedReport=JSON.parse(strFromU8(bundle["apertures/manifest.json"]));
    assert.equal(hostedReport.drill.platedViaHoles,2);
    assert.equal(hostedReport.drill.platingQualified,false);
    assert.equal(hostedReport.orderReady,false);
    assert.equal(hostedReport.drill.sha256,createHash("sha256").update(bundle["apertures/review.drl"]).digest("hex"));
    const hostedAnchorBytes=execFileSync("python3",["-c",
      "import sys; from scripts.manufacturing_server import independent_review_anchors; sys.stdout.buffer.write(independent_review_anchors(sys.stdin.buffer.read()))"],
      {input:request,timeout:240000,maxBuffer:32*1024*1024});
    const anchorBundle=unzipSync(hostedAnchorBytes);
    await verifyHostedEvidenceTemplate(anchorBundle,2);
    verifyHostedCorrection(anchorBundle,request);
    assert.deepEqual((await hostedIndependentDrcSummary(hostedAnchorBytes,request,false,false,true)).anchors,{parts:2});
    const alteredAnchor={...anchorBundle,"anchors/REVIEW_ONLY-parts.csv":new TextEncoder().encode("changed")};
    await assert.rejects(()=>hostedIndependentDrcSummary(zipSync(alteredAnchor),request,false,false,true),/配置原点検証結果/);
    const promoted=JSON.parse(strFromU8(anchorBundle["anchors/anchor-audit.json"]));promoted.assemblyVerified=true;
    await assert.rejects(()=>hostedIndependentDrcSummary(zipSync({...anchorBundle,"anchors/anchor-audit.json":new TextEncoder().encode(JSON.stringify(promoted))}),request,false,false,true),/配置原点検証結果/);
    const anchorReport=JSON.parse(strFromU8(anchorBundle["anchors/anchor-audit.json"]));
    assert.equal(strFromU8(anchorBundle["source-request.json"]),request.toString());
    assert.equal(anchorReport.boardSha256,createHash("sha256").update(anchorBundle["review/reference.kicad_pcb"]).digest("hex"));
    assert.equal(anchorReport.reviewManifestSha256,createHash("sha256").update(anchorBundle["review/manifest.json"]).digest("hex"));
    assert.equal(anchorReport.reviewPartsCount,2);
    assert.equal(anchorReport.anchorParity,true);
    assert.equal(anchorReport.modelAngleParity,true);
    assert.equal(anchorReport.orderReady,false);
    assert.deepEqual(anchorReport.placements,anchor.placements);
    for(const [name,key] of [["REVIEW_ONLY-parts.csv","reviewPartsSha256"],["REVIEW_ONLY-placement.csv","placementSha256"]])
      assert.equal(createHash("sha256").update(anchorBundle["anchors/"+name]).digest("hex"),anchorReport[key]);
    console.log(JSON.stringify({rotation,hostedIndependentViaAnchorAudit:anchorReport}));
    const combinedBytes=execFileSync("python3",["-c",
      "import sys; from scripts.manufacturing_server import independent_review_combined; sys.stdout.buffer.write(independent_review_combined(sys.stdin.buffer.read()))"],
      {input:request,timeout:300000,maxBuffer:32*1024*1024});
    const combinedZip=unzipSync(combinedBytes);
    const combinedSummary=await hostedIndependentDrcSummary(combinedBytes,request,true,true,true);
    assert.equal(combinedSummary.findings,0);
    assert.deepEqual(combinedSummary.apertures,{topMask:4,bottomMask:0,topPaste:4,viaHoles:2});
    assert.deepEqual(combinedSummary.anchors,{parts:2});
    const combinedPlot=JSON.parse(strFromU8(combinedZip["apertures/manifest.json"]));
    const combinedAnchor=JSON.parse(strFromU8(combinedZip["anchors/anchor-audit.json"]));
    assert.equal(combinedPlot.boardSha256,combinedAnchor.boardSha256);
    assert.equal(combinedPlot.reviewManifestSha256,combinedAnchor.reviewManifestSha256);
    assert.equal(combinedPlot.orderReady,false);
    assert.equal(combinedAnchor.assemblyVerified,false);
    assert.equal("apertures/review.drl" in combinedZip,true);
    const alteredCombined={...combinedAnchor,reviewManifestSha256:"0".repeat(64)};
    await assert.rejects(()=>hostedIndependentDrcSummary(zipSync({...combinedZip,"anchors/anchor-audit.json":new TextEncoder().encode(JSON.stringify(alteredCombined))}),request,true,true,true),/配置原点検証結果/);
    const missingCombined={...combinedZip};delete missingCombined["apertures/review.gtp"];
    await assert.rejects(()=>hostedIndependentDrcSummary(zipSync(missingCombined),request,true,true,true),/不足/);
    console.log(JSON.stringify({rotation,combinedIndependentReview:combinedSummary,orderReady:false}));
    await verifyHostedCopper(request,4,2,2);
    const browserSummary=await hostedIndependentDrcSummary(hosted,request,true,true);
    assert.equal(browserSummary.findings,0);
    assert.deepEqual(browserSummary.apertures,{topMask:4,bottomMask:0,topPaste:4,viaHoles:2});
    await assert.rejects(()=>hostedIndependentDrcSummary(hosted,request,true),/開口検証結果/);
    const changedDrill={...bundle,"apertures/review.drl":new TextEncoder().encode("tampered")};
    await assert.rejects(()=>hostedIndependentDrcSummary(zipSync(changedDrill),request,true,true),/ドリル検証結果/);
    const missingDrill={...bundle};delete missingDrill["apertures/review.drl"];
    await assert.rejects(()=>hostedIndependentDrcSummary(zipSync(missingDrill),request,true,true),/不足/);
    for(const patch of [{platedViaHoles:3},{platingQualified:true},{resolutionMm:0.01}]){
      const altered={...hostedReport,drill:{...hostedReport.drill,...patch}};
      await assert.rejects(()=>hostedIndependentDrcSummary(zipSync({...bundle,"apertures/manifest.json":new TextEncoder().encode(JSON.stringify(altered))}),request,true,true),/ドリル検証結果/);
    }
    // A matching hash alone must not allow altered drill geometry.
    execFileSync("python3",["-c",`import hashlib,json,re,sys
from pathlib import Path
from scripts.manufacturing_server import independent_project_bundle, Rejected
review,plots=map(Path,sys.argv[1:])
def reject(**kwargs):
    try:
        independent_project_bundle(review,b"source",apertures=plots,**kwargs)
    except Rejected:
        return
    raise AssertionError("Invalid via bundle accepted")
reject()
assert independent_project_bundle(review,b"source",apertures=plots,via_drills=True)
p=plots/"review.drl"
m=plots/"manifest.json"
original=p.read_bytes()
raw=m.read_bytes()
report=json.loads(raw)
bad,n=re.subn(rb"X-?[0-9.]+Y",b"X0Y",original,count=1)
assert n==1 and bad!=original
try:
    p.write_bytes(bad)
    report["drill"]["sha256"]=hashlib.sha256(bad).hexdigest()
    m.write_text(json.dumps(report))
    reject(via_drills=True)
    p.write_bytes(original)
    report=json.loads(raw)
    report["drill"]["platingQualified"]=True
    m.write_text(json.dumps(report))
    reject(via_drills=True)
finally:
    p.write_bytes(original)
    m.write_bytes(raw)
`,review,plots],{timeout:30000});
    console.log(JSON.stringify({rotation,hostedIndependentViaDrills:hostedReport.drill,orderReady:false}));
    console.log(JSON.stringify({rotation,independentViaDrills:result.drill,orderReady:false}));
  }
  // Separate registered two-layer manual fixture has two unequal drill sizes.
  const viaPath="projects/native-resistors-vias/native.json",viaProject=read(viaPath);
  // Two generic saved-copper boards, same through-vias and geometry, distinct inner copper layers.
  for(const [label,source,inner,kicad] of [
    ["rr",structuredClone(viaProject),"inner1","In1.Cu"],
    ["rc",read("projects/native-rc-manual/native.json"),"inner2","In2.Cu"]
  ]){
    if(label==="rc")source.routes[0].waypoints=structuredClone(viaProject.routes[0].waypoints);
    const sourcePath=join(dir,"four-"+label+".json"),mapPath=join(dir,"four-"+label+"-map.json"),out=join(dir,"four-"+label);
    writeFileSync(sourcePath,JSON.stringify(source));
    const map={format:"pcbwb-four-layer-route-map",version:1,workspaceSha256:createHash("sha256").update(JSON.stringify(source)).digest("hex"),
      routes:[{id:"T1",toLayers:[inner,"top"]}]};
    writeFileSync(mapPath,JSON.stringify(map));
    const args=["scripts/workspace-four-layer-export.mjs",cp,sourcePath,mapPath,out,fpp];
    const manifest=invoke("node",args);
    assert.deepEqual(manifest.copperLayers,["F.Cu","In1.Cu","In2.Cu","B.Cu"]);
    assert.equal(manifest.innerSegments,2);assert.equal(manifest.vias,2);
    assert.equal(manifest.orderReady,false);
    const pcb=join(out,"reference-4layer.kicad_pcb"),drc=join(out,"drc.json");
    assert.equal(createHash("sha256").update(readFileSync(pcb)).digest("hex"),manifest.boardSha256);
    assert.equal(readFileSync(pcb,"utf8").split('(layer "'+kicad+'")').length-1,2);
    execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o",drc,pcb],{timeout:60000});
    const report=read(drc);
    assert.equal(report.unconnected_items.length,0,label);
    assert.deepEqual(report.violations.filter(v=>physical.has(v.type)),[],label);
    assert.deepEqual(read(sourcePath),source);
    const digest=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
    const bundle={format:"pcbwb-four-layer-workspace",version:1,workspace:source,routeMap:map,
      catalogSha256:digest(read(cp)),footprintsSha256:digest(read(fpp))};
    const bundlePath=join(dir,"four-"+label+"-bundle.json"),bundleOut=join(dir,"four-"+label+"-bundle");
    writeFileSync(bundlePath,JSON.stringify(bundle));
    const bundleArgs=["scripts/workspace-four-layer-export.mjs","--bundle",cp,bundlePath,bundleOut,fpp];
    const bundled=invoke("node",bundleArgs);
    assert.equal(bundled.bundleSha256,digest(bundle));
    assert.equal(bundled.boardSha256,manifest.boardSha256);
    assert.deepEqual(readFileSync(join(bundleOut,"reference-4layer.kicad_pcb")),readFileSync(pcb));
    assert.equal(bundled.orderReady,false);
    assert.deepEqual(read(bundlePath),bundle);
    writeFileSync(bundlePath,JSON.stringify({...bundle,catalogSha256:"0".repeat(64)}));
    const blockedBundle=join(dir,"blocked-bundle-"+label);
    assert.throws(()=>invoke("node",["scripts/workspace-four-layer-export.mjs","--bundle",cp,bundlePath,blockedBundle,fpp]));
    assert.ok(!existsSync(blockedBundle));
    assert.throws(()=>invoke("node",args)); // never overwrite
    writeFileSync(mapPath,JSON.stringify({...map,workspaceSha256:"0".repeat(64)}));
    assert.throws(()=>invoke("node",["scripts/workspace-four-layer-export.mjs",cp,sourcePath,mapPath,join(dir,"stale-"+label),fpp]));
    assert.ok(!existsSync(join(dir,"stale-"+label)));
  }
  const viaOut=join(dir,"registered-vias");
  const viaPlot=invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace","--plot-copper",viaOut,cp,viaPath,fpp]);
  assert.equal(viaPlot.vias,2);
  assert.equal(viaPlot.drillParity.platedViaHoles,2);
  assert.equal(viaPlot.orderReady,false);
  assert.deepEqual(read(viaPath),viaProject);
  const maskViaDir=join(dir,"registered-mask-paste");
  const maskVia=invoke("node",["scripts/workspace-reference-drc.mjs","--saved-workspace","--plot-mask-paste",maskViaDir,cp,viaPath,fpp]);
  assert.deepEqual(maskVia.drillParity,viaPlot.drillParity);
  assert.equal(maskVia.boardSha256,viaPlot.boardSha256);
  assert.deepEqual(Object.keys(maskVia.layers).sort(),["bottom","bottomMask","outline","top","topMask","topPaste"]);
  assert.equal(maskVia.orderReady,false);
  const verifyArgs=["scripts/workspace-verify-plots.mjs",cp,viaPath,maskViaDir,fpp];
  const verified=invoke("node",verifyArgs);
  assert.equal(verified.vias,2);
  assert.deepEqual(verified.drillParity,maskVia.drillParity);
  const drillFile=maskVia.drillParity.file,drillPath=join(maskViaDir,drillFile);
  const original=readFileSync(drillPath,"ascii");
  const altered=original.replace(/^X([+-]?\d+(?:\.\d+)?)Y([+-]?\d+(?:\.\d+)?)/m,(_,x,y)=>"X"+(Number(x)+1).toFixed(3)+"Y"+y);
  assert.notEqual(altered,original);
  const manifestPath=join(maskViaDir,"manifest.json"),originalManifest=readFileSync(manifestPath);
  writeFileSync(drillPath,altered);
  const fake=structuredClone(maskVia);fake.files[drillFile]=createHash("sha256").update(altered).digest("hex");
  writeFileSync(manifestPath,JSON.stringify(fake));
  assert.throws(()=>invoke("node",verifyArgs));
  writeFileSync(drillPath,original);writeFileSync(manifestPath,originalManifest);
  assert.equal(invoke("node",verifyArgs).drillParityRechecked,true);
  console.log(JSON.stringify({savedCopperPlots:3,savedMaskPastePlots:4,registeredViaDrills:viaPlot.drillParity,offlineReviewRechecks:7}));
}finally{rmSync(dir,{recursive:true,force:true});}
