import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,readFileSync,rmSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {verifyPlotIntegrity} from "../scripts/workspace-plot-integrity.mjs";
const sha=b=>createHash("sha256").update(b).digest("hex");
function fixture(mask,fn,silk=false){
  const root=mkdtempSync(join(tmpdir(),"pcbwb-verify-"));
  try{
    const files={},put=(n,v)=>{writeFileSync(join(root,n),v);files[n]=sha(v);};
    put("reference.kicad_pcb","board");put("reference.kicad_dru","rules");
    put("drc.json",JSON.stringify({violations:[],unconnected_items:[]}));
    const expected={workspaceSha256:sha("workspace"),catalogSha256:sha("catalog"),boardSha256:files["reference.kicad_pcb"],rulesSha256:files["reference.kicad_dru"],routes:2,segments:4,vias:0};
    const defs={top:["t.gtl","Copper,L1,Top"],bottom:["b.gbl","Copper,L2,Bot"],outline:["e.gm1","Profile,NP"]};
    if(mask)Object.assign(defs,{topMask:["t.gts","Soldermask,Top"],bottomMask:["b.gbs","Soldermask,Bot"],topPaste:["t.gtp","Paste,Top"]});
    if(silk)Object.assign(defs,{topSilk:["t.gto","Legend,Top"],bottomSilk:["b.gbo","Legend,Bot"]});
    const layers={};for(const [k,[n,f]] of Object.entries(defs)){put(n,`%TF.FileFunction,${f}*%\nM02*\n`);layers[k]={file:n,sha256:files[n]};}
    put("board.drl","M48\nM30\n");put("board.gbrjob","{}");
    writeFileSync(join(root,"DO_NOT_ORDER.txt"),"REVIEW ONLY.\n");
    const m={...expected,version:1,format:mask?"pcbwb-saved-workspace-mask-paste-review":"pcbwb-saved-workspace-copper-review",scope:mask?"copper-outline-drill-mask-paste-review-only":"copper-outline-drill-review-only",...(mask?{maskPasteGeometryVerified:false,maskPasteSource:"synthetic-reference-pad-defaults",silkscreenIncluded:false}:{}),drcSha256:files["drc.json"],files,layers,drillParity:{file:"board.drl",platedViaHoles:0,resolutionMm:.001},findings:0,independentDrcExecuted:true,geometryReviewed:false,assemblyVerified:false,orderReady:false};
    if(silk){Object.assign(m,{format:"pcbwb-saved-workspace-silkscreen-review",scope:"copper-outline-drill-mask-paste-silkscreen-review-only",silkscreenIncluded:true,silkscreenGeometryVerified:false});expected.hasSilkscreen=true;}
    const save=()=>writeFileSync(join(root,"manifest.json"),JSON.stringify(m));save();fn({root,m,expected,save,put});
  }finally{rmSync(root,{recursive:true,force:true});}
}
for(const mask of [false,true])test(`review integrity mode ${mask}`,()=>fixture(mask,({root,expected})=>{
  const r=verifyPlotIntegrity(root,expected);assert.equal(r.layers,mask?6:3);assert.equal(r.orderReady,false);assert.equal(r.sourceMatched,true);
}));
const cases=[
  ["source changed",({expected})=>expected.workspaceSha256=sha("other"),/source mismatch/],
  ["changed Gerber",({root})=>writeFileSync(join(root,"t.gtl"),"changed"),/hash mismatch/],
  ["rehashed wrong Gerber",({m,put,save})=>{put("t.gtl","%TF.FileFunction,Copper,L2,Bot*%\nM02*\n");m.layers.top.sha256=m.files["t.gtl"];save();},/Invalid Gerber/],
  ["extra file",({root})=>writeFileSync(join(root,"unlisted.txt"),"extra"),/Unexpected or missing/],
  ["missing file",({root})=>rmSync(join(root,"t.gtl")),/Unexpected or missing/],
  ["unsafe status",({m,save})=>{m.orderReady=true;save();},/unsafe review/],
  ["path traversal",({m,save})=>{m.files["../escape"]=sha("x");save();},/Invalid review file table/],
  ["rehashed changed board",({m,put,save})=>{put("reference.kicad_pcb","other board");m.boardSha256=m.files["reference.kicad_pcb"];save();},/source mismatch/],
  ["rehashed blocking DRC",({m,put,save})=>{put("drc.json",JSON.stringify({violations:[{severity:"error"}],unconnected_items:[]}));m.drcSha256=m.files["drc.json"];m.findings=1;save();},/Blocking/],
  ["wrong layer suffix",({m,save})=>{m.layers.top={file:"b.gbl",sha256:m.files["b.gbl"]};save();},/suffix mismatch/],
  ["symlink",({root})=>{rmSync(join(root,"t.gtl"));symlinkSync(join(root,"b.gbl"),join(root,"t.gtl"));},/ELOOP/],
  ["wrong drill count",({m,save})=>{m.drillParity.platedViaHoles=1;save();},/Invalid drill table/],
  ["mask approval claimed",({m,save})=>{m.maskPasteGeometryVerified=true;save();},/unsafe review/],
];
for(const [name,change,error] of cases)test(name,()=>fixture(true,f=>{change(f);assert.throws(()=>verifyPlotIntegrity(f.root,f.expected),error);}));

test("explicit mask/paste review requires the exact independently supplied settings",()=>fixture(true,({root,m,expected,save})=>{
  const settings={maskExpansionMm:.05,pasteExpansionMm:-.025};
  const digest=sha(JSON.stringify(settings));
  Object.assign(m,{maskPasteSource:"explicit-reference-pad-margins",maskPasteSettings:settings,maskPasteSettingsSha256:digest});save();
  assert.throws(()=>verifyPlotIntegrity(root,expected),/unsafe review/);
  const explicit={...expected,maskPasteSettings:settings,maskPasteSettingsSha256:digest};
  assert.equal(verifyPlotIntegrity(root,explicit).layers,6);
  m.maskPasteSettings={...settings,pasteExpansionMm:0};save();
  assert.throws(()=>verifyPlotIntegrity(root,explicit),/settings mismatch/);
}));

test("silkscreen review requires both legend layers, correct side and safe flags",()=>fixture(true,({root,m,expected,save,put})=>{
  assert.equal(verifyPlotIntegrity(root,expected).layers,8);
  m.silkscreenGeometryVerified=true;save();
  assert.throws(()=>verifyPlotIntegrity(root,expected),/silkscreen/);
  m.silkscreenGeometryVerified=false;save();
  put("t.gto","%TF.FileFunction,Legend,Bot*%\nM02*\n");
  m.layers.topSilk.sha256=m.files["t.gto"];save();
  assert.throws(()=>verifyPlotIntegrity(root,expected),/Invalid Gerber/);
  put("t.gto","%TF.FileFunction,Legend,Top*%\nM02*\n");
  m.layers.topSilk.sha256=m.files["t.gto"];save();
  delete m.layers.bottomSilk;save();
  assert.throws(()=>verifyPlotIntegrity(root,expected),/Incomplete review layers/);
},true));
test("silkscreen source rejects a legacy plot bundle",()=>fixture(true,({root,expected})=>{
  expected.hasSilkscreen=true;
  assert.throws(()=>verifyPlotIntegrity(root,expected),/silkscreen/);
}));

import {collectCommonCorrections,validateTemplate} from "../site/assembly-evidence-model.js";
const commonRow={ref:"R1",lcsc:"C123",manufacturerPart:"SYNTHETIC",package:"TEST",side:"Top",offsetXmm:null,offsetYmm:null,angleOffsetDeg:null,datumSource:null,orientationSource:null};
const commonTemplate={format:"pcbwb-common-artwork-assembly-correction-input",version:1,revisionSha256:"a".repeat(64),boardSha256:"b".repeat(64),reviewManifestSha256:"c".repeat(64),placements:[commonRow,{...commonRow,ref:"C1"}]};
const edits=commonTemplate.placements.map(({ref})=>({ref,offsetXmm:0,offsetYmm:-.25,angleOffsetDeg:90,datumSource:"Synthetic datum",orientationSource:"Synthetic orientation"}));
test("common correction copies immutable snapshot and preserves explicit zero",()=>{
 const result=collectCommonCorrections(commonTemplate,edits,true);
 assert.equal(result.placements[0].offsetXmm,0);
 assert.equal(result.placements[1].offsetYmm,-.25);
 assert.equal(result.placements[0].lcsc,commonRow.lcsc);
 assert.equal(result.reviewManifestSha256,commonTemplate.reviewManifestSha256);
 assert.equal(commonTemplate.placements[0].offsetXmm,null);
});
test("common correction partial accepts blanks; complete rejects them",()=>{
 const partial=edits.map(e=>({...e,datumSource:null}));
 assert.equal(collectCommonCorrections(commonTemplate,partial).placements[0].datumSource,null);
 assert.throws(()=>collectCommonCorrections(commonTemplate,partial,true));
});
for(const [name,change] of [
 ["duplicate ref",e=>[e[0],e[0]]],["missing ref",e=>[e[0]]],["unknown ref",e=>[{...e[0],ref:"Q9"},e[1]]],
 ["identity injection",e=>[{...e[0],lcsc:"C456"},e[1]]],["string number",e=>[{...e[0],offsetXmm:"0"},e[1]]],
 ["infinite number",e=>[{...e[0],offsetYmm:Infinity},e[1]]],["angle limit",e=>[{...e[0],angleOffsetDeg:361},e[1]]],
 ["empty evidence",e=>[{...e[0],orientationSource:" "},e[1]]],["oversize evidence",e=>[{...e[0],datumSource:"x".repeat(501)},e[1]]]
])test("common correction rejects "+name,()=>assert.throws(()=>collectCommonCorrections(commonTemplate,change(edits),true)));
test("common correction scope cannot cross into ordinary independent input",()=>{
 assert.throws(()=>validateTemplate(commonTemplate));
 assert.throws(()=>collectCommonCorrections({...commonTemplate,format:"pcbwb-independent-assembly-correction-input"},edits,true));
 assert.throws(()=>collectCommonCorrections({...commonTemplate,orderReady:true},edits,true));
});
