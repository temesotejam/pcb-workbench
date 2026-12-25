import {referenceRouteReadiness,referenceRouteInput,enableRegisteredDraft,disableRegisteredDraft,needsRegisteredWorkspaceMigration} from "../site/draft-workspace.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { partReviewRequest, searchResults } from "../site/live-part-search.js";
import { importReviewedPart } from "../library/reviewed-part-import.js";
import { prepareReviewedCatalogFiles } from "../site/review-import-files.js";

const [candidate] = JSON.parse(readFileSync(new URL("../library/candidates/lm358dr.json", import.meta.url), "utf8"));
const base = {version:1, parts:[{lcsc:"C17414"}]};
const [hit] = searchResults({components:[{lcsc:5423,mfr:"LM358DR",package:"soic-8"}]}, "C5423", base);
const request = partReviewRequest(hit,"C5423","2026-12-01T04:30:00.000Z");
test("review request and documented candidate produce only a logical draft", () => {
  const before = JSON.stringify([base,request,candidate]);
  const result = importReviewedPart(base,request,candidate);
  assert.deepEqual(result.parts.slice(0,1),base.parts);
  assert.equal(result.parts.length,2);
  const draft = result.parts[1];
  assert.equal(draft.lcsc,"C5423");
  assert.equal(draft.designOnly,true);
  assert.equal(draft.geometryReviewed,false);
  assert.equal(draft.datasheetReviewed,false);
  assert.equal(draft.stock,null);
  assert.deepEqual(draft.pinoutEvidence.pins,candidate.pinoutEvidence.pins);
  assert.equal(JSON.stringify([base,request,candidate]),before);
});
test("reject stale, incomplete or conflicting identities and approval fields", () => {
  for (const patch of [
    {reason:"registered-identity-mismatch"},{orderReady:true},{version:2},
    {observedAt:"invalid"},{source:"https://example.com"},
    {candidate:{...request.candidate,officialUrl:"https://example.com"}},
    {candidate:{...request.candidate,manufacturerPart:null}},
    {candidate:{...request.candidate,package:"DIP-8"}},
    {candidate:{...request.candidate,lcsc:"C999"}}
  ]) assert.throws(()=>importReviewedPart(base,{...request,...patch},candidate));
  for (const patch of [
    {manufacturerPart:"wrong"},{pinoutEvidence:null},{pinCount:7},
    {designOnly:false},{geometryReviewed:true},{stock:100},
    {pinoutEvidence:{...candidate.pinoutEvidence,pins:{"1":"OUT"}}}
  ]) assert.throws(()=>importReviewedPart(base,request,{...candidate,...patch}));
  const once = importReviewedPart(base,request,candidate);
  assert.throws(()=>importReviewedPart(once,request,candidate),/duplicate/);
});

test("browser file preparation uses the same guarded import and bounds input", async () => {
  const file = data => new Blob([JSON.stringify(data)]);
  const before=JSON.stringify(base);
  const result=await prepareReviewedCatalogFiles(base,file(request),file(candidate),importReviewedPart);
  assert.equal(result.filename,"pcbwb-proposed-catalog-C5423.json");
  assert.deepEqual(JSON.parse(result.text),importReviewedPart(base,request,candidate));
  assert.equal(JSON.stringify(base),before);
  for(const invalid of [null,new Blob([]),new Blob(["x".repeat(131073)]),new Blob(["{"]),
    {size:1,text:async()=>"あ".repeat(45000)}])
    await assert.rejects(prepareReviewedCatalogFiles(base,invalid,file(candidate),importReviewedPart));
  await assert.rejects(prepareReviewedCatalogFiles(base,file(request),new Blob(["{"]),importReviewedPart));
  await assert.rejects(prepareReviewedCatalogFiles(base,file(request),file({...candidate,stock:100}),importReviewedPart));
  await assert.rejects(prepareReviewedCatalogFiles(JSON.parse(result.text),file(request),file(candidate),importReviewedPart),/duplicate/);
});

import {resolveWorkspace,workspaceDocument,workspaceFootprints,workspaceEditingFootprints,attachDraftPreview} from "../site/draft-workspace.js";
import {createProject,applyEdit,canDraftRoute,canEditDraftRoute,inspectProject} from "../site/project-model.js";
test("portable workspace rederives local drafts and preserves logical pins",()=>{
  const pair={request,candidate};
  const initial=resolveWorkspace(base,workspaceDocument(createProject(),[pair]),importReviewedPart);
  assert.equal(canDraftRoute(initial.catalog.parts.at(-1)),false);
  let project=applyEdit(initial.project,{type:"add-component",lcsc:"C5423"},initial.catalog);
  project=applyEdit(project,{type:"add-net",name:"OUT"},initial.catalog);
  project=applyEdit(project,{type:"assign-pin",ref:"U1",pin:"1",name:"OUT"},initial.catalog);
  const doc=JSON.parse(JSON.stringify(workspaceDocument(project,[pair])));
  assert.deepEqual(resolveWorkspace(base,doc,importReviewedPart).project,project);
  assert.throws(()=>resolveWorkspace(base,project,importReviewedPart),/unregistered/);
  assert.throws(()=>resolveWorkspace(initial.catalog,doc,importReviewedPart),/duplicate/);
  assert.equal(needsRegisteredWorkspaceMigration(base,doc),false);
  assert.equal(needsRegisteredWorkspaceMigration(initial.catalog,doc),true);
  assert.throws(()=>resolveWorkspace(base,{...doc,evidence:[{request,candidate:{...candidate,geometryReviewed:true}}]},importReviewedPart));
  assert.throws(()=>resolveWorkspace(base,{...doc,evidence:[pair,pair]},importReviewedPart),/duplicate/);
  assert.throws(()=>resolveWorkspace(base,{...doc,catalog:initial.catalog},importReviewedPart));
  assert.throws(()=>resolveWorkspace(base,{...doc,evidence:Array(17).fill(pair)},importReviewedPart));
  assert.throws(()=>resolveWorkspace(base,{...doc,evidence:[{request:{...request,extra:"x".repeat(524289)},candidate}]},importReviewedPart),/512 KiB/);
  const fp={version:1,parts:{C5423:{pads:[{}]},C17414:{pads:[]}}};
  assert.deepEqual(workspaceFootprints(fp,[pair]).parts,{C17414:{pads:[]}});
  assert.ok(fp.parts.C5423);
  assert.equal(base.parts.length,1);
});

import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
test("logical workspace CLI preserves evidence and refuses stale or physical edits",()=>{
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-workspace-"));
  try {
    const cp=join(dir,"catalog.json"),wp=join(dir,"workspace.json"),tp=join(dir,"transaction.json");
    const doc=workspaceDocument(createProject(),[{request,candidate}]);
    const original=JSON.stringify(doc);
    writeFileSync(cp,JSON.stringify(base));writeFileSync(wp,original);
    const script=fileURLToPath(new URL("../scripts/workspace-logical.mjs",import.meta.url));
    const run=(mode,...args)=>spawnSync(process.execPath,[script,mode,cp,wp,...args],{encoding:"utf8"});
    const success=r=>{assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout)};
    const failure=r=>{assert.equal(r.status,1,r.stderr);assert.equal(r.stdout,"");return r.stderr};
    const template=success(run("template"));
    assert.deepEqual(template.baseWorkspace,doc);
    const edits=[{type:"add-component",lcsc:"C5423"},{type:"add-net",name:"OUT"},{type:"assign-pin",ref:"U1",pin:"1",name:"OUT"}];
    const apply=t=>{writeFileSync(tp,JSON.stringify(t));return run("apply",tp)};
    writeFileSync(cp,JSON.stringify({...base,parts:[{lcsc:"C17414",value:"changed"}]}));
    assert.match(failure(apply({...template,edits})),/Stale/);
    writeFileSync(cp,JSON.stringify(base));
    const next=success(apply({...template,edits}));
    assert.deepEqual(next.evidence,doc.evidence);
    assert.equal(next.project.components[0].lcsc,"C5423");
    const renamed=success(apply({...template,edits:[...edits,{type:"rename-component",ref:"U1",newRef:"U8"},{type:"rename-net",name:"OUT",newName:"OUTPUT"}]}));
    assert.deepEqual(renamed.evidence,doc.evidence);
    assert.equal(renamed.project.components[0].ref,"U8");
    assert.deepEqual(renamed.project.nets,[{name:"OUTPUT",pins:[{ref:"U8",pin:"1"}]}]);
    const merged=success(apply({...template,edits:[...edits,{type:"add-net",name:"OTHER"},{type:"assign-pin",ref:"U1",pin:"2",name:"OTHER"},{type:"merge-net",name:"OTHER",target:"OUT"}]}));
    assert.deepEqual(merged.evidence,doc.evidence);
    assert.deepEqual(merged.project.nets,[{name:"OUT",pins:[{ref:"U1",pin:"1"},{ref:"U1",pin:"2"}]}]);
    assert.equal(readFileSync(wp,"utf8"),original);
    assert.match(failure(apply({...template,edits:[...edits,{type:"place",view:"pcb",ref:"U1",x:0,y:0,rotation:0}]})),/Only logical/);
    assert.match(failure(apply({...template,edits:[...edits,{type:"assign-pin",ref:"U1",pin:"99",name:"OUT"}]})),/Edit 4/);
    assert.match(failure(apply({...template,baseWorkspace:{...doc,evidence:[{request:{...request,observedAt:"2026-12-01T05:30:00.000Z"},candidate}]},edits})),/Stale/);
    writeFileSync(wp,JSON.stringify(next));
    const report=success(run("inspect"));
    assert.equal(report.orderReady,false);
    assert.deepEqual(report.localParts,["C5423"]);
    assert.equal(report.netlist.components[0].pins.length,8);
    assert.equal(report.netlist.components[0].pins[0].net,"OUT");
    assert.match(failure(apply({...template,edits})),/Stale/);
    const plain=createProject("Plain");
    writeFileSync(wp,JSON.stringify(plain));
    const legacy=success(run("template"));
    assert.deepEqual(success(apply({...legacy,edits:[{type:"rename",name:"Legacy edited"}]})),{...plain,name:"Legacy edited"});
    writeFileSync(wp,JSON.stringify({...doc,evidence:[{request,candidate:{...candidate,geometryReviewed:true}}]}));
    failure(run("inspect"));
    writeFileSync(wp,"x".repeat(4*1024*1024+1));
    assert.match(failure(run("inspect")),/4 MiB/);
  } finally {rmSync(dir,{recursive:true,force:true})}
});

test("portable reference pads roundtrip without routing or manufacturing admission",()=>{
  const pair={request,candidate};
  const preview={format:"pcbwb-draft-footprint-preview",version:1,lcsc:candidate.lcsc,manufacturerPart:candidate.manufacturerPart,
    package:candidate.package,pinCount:8,source:"exact LCSC footprint resolver",scope:"reference-only",orderReady:false,geometryReviewed:false,pads:[],
    previewPads:Array.from({length:8},(_,i)=>({pin:String(i+1),x:i<4?-2:2,y:i%4,shape:"pill",width:1,height:.5,radius:.25,rotation:0}))};
  const initial=resolveWorkspace(base,workspaceDocument(createProject(),[pair]),importReviewedPart);
  const project=applyEdit(initial.project,{type:"add-component",lcsc:"C5423"},initial.catalog);
  const attached=attachDraftPreview([pair],preview);
  assert.equal(pair.preview,undefined);
  const doc=JSON.parse(JSON.stringify(workspaceDocument(project,attached)));
  const restored=resolveWorkspace(base,doc,importReviewedPart);
  assert.deepEqual(restored.project,project);
  assert.equal(canDraftRoute(restored.catalog.parts.at(-1)),false);
  const fp={version:1,parts:{C5423:{pads:[{}]},C17414:{pads:[]}}};
  assert.deepEqual(workspaceFootprints(fp,restored.evidence).parts.C5423,{pads:[],previewPads:preview.previewPads});
  assert.deepEqual(workspaceFootprints(null,restored.evidence).parts.C5423.previewPads,preview.previewPads);
  assert.equal(fp.parts.C5423.pads.length,1);
  for(const invalid of [
    {...preview,lcsc:"C999"},{...preview,manufacturerPart:"wrong"},{...preview,package:"DIP-8"},
    {...preview,pinCount:7},{...preview,orderReady:true},{...preview,geometryReviewed:true},
    {...preview,pads:[{}]},{...preview,extra:true},{...preview,previewPads:preview.previewPads.slice(1)},
    {...preview,previewPads:preview.previewPads.map(p=>({...p,pin:"1"}))},
    {...preview,previewPads:preview.previewPads.map(p=>({...p,x:1000000}))},
    {...preview,previewPads:preview.previewPads.map(p=>({...p,layer:"bottom"}))}
  ]){
    assert.throws(()=>attachDraftPreview([pair],invalid));
    assert.throws(()=>resolveWorkspace(base,{...doc,evidence:[{...pair,preview:invalid}]},importReviewedPart));
  }
  assert.throws(()=>resolveWorkspace(base,{...doc,evidence:[{...pair,preview:null}]},importReviewedPart));
});


import {auditPinout} from "../scripts/pinout-audit.mjs";
const independentPinReference=JSON.parse(readFileSync(new URL("./fixtures/ti-lm358dr-pinout.json",import.meta.url),"utf8"));
test("independent manufacturer pin labels detect semantically swapped inputs and supplies",()=>{
  const part=importReviewedPart(base,request,candidate).parts.at(-1);
  const before=JSON.stringify(part);
  const report=auditPinout(part,independentPinReference);
  assert.equal(report.matchedCount,8);
  assert.equal(report.allMatch,true);
  assert.equal(report.orderReady,false);
  assert.equal(report.geometryReviewed,false);
  assert.equal(report.sourceAuthenticated,false);
  const bad=structuredClone(part);
  [bad.pinoutEvidence.pins["2"],bad.pinoutEvidence.pins["3"]]=[bad.pinoutEvidence.pins["3"],bad.pinoutEvidence.pins["2"]];
  [bad.pinoutEvidence.pins["4"],bad.pinoutEvidence.pins["8"]]=[bad.pinoutEvidence.pins["8"],bad.pinoutEvidence.pins["4"]];
  const diagnostic=auditPinout(bad,independentPinReference);
  assert.equal(diagnostic.matchedCount,4);
  assert.equal(diagnostic.allMatch,false);
  assert.deepEqual(diagnostic.rows.filter(r=>!r.matches).map(r=>r.pin),["2","3","4","8"]);
  assert.equal(JSON.stringify(part),before);
  for(const r of [
    {...independentPinReference,package:"DIP-8"},
    {...independentPinReference,source:"not a URL"},
    {...independentPinReference,pins:{"1":"OUT1"}},
    {...independentPinReference,orderReady:true}
  ])assert.throws(()=>auditPinout(part,r));
  assert.throws(()=>auditPinout({...part,pinoutEvidence:null},independentPinReference));
});
test("independent pinout CLI distinguishes mismatch, invalid data and exact match",()=>{
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-pinout-"));
  try{
    const cp=join(dir,"catalog.json"),rp=join(dir,"reference.json");
    const catalog=importReviewedPart(base,request,candidate);
    writeFileSync(rp,JSON.stringify(independentPinReference));
    const run=c=>{
      writeFileSync(cp,JSON.stringify(c));
      return spawnSync(process.execPath,[fileURLToPath(new URL("../scripts/pinout-audit.mjs",import.meta.url)),cp,rp],{encoding:"utf8"});
    };
    const ok=run(catalog);
    assert.equal(ok.status,0,ok.stderr);
    assert.equal(JSON.parse(ok.stdout).matchedCount,8);
    const bad=structuredClone(catalog);
    bad.parts.at(-1).pinoutEvidence.pins["2"]="IN1_P";
    const mismatch=run(bad);
    assert.equal(mismatch.status,2,mismatch.stderr);
    assert.equal(JSON.parse(mismatch.stdout).matchedCount,7);
    const dup=run({...catalog,parts:[...catalog.parts,catalog.parts.at(-1)]});
    assert.equal(dup.status,1);
    assert.equal(dup.stdout,"");
  }finally{rmSync(dir,{recursive:true,force:true})}
});

import {auditWorkspaceParts} from "../scripts/workspace-part-audit.mjs";
const landReference=JSON.parse(readFileSync(new URL("./fixtures/ti-d0008a-land-example.json",import.meta.url),"utf8"));
test("combined workspace audit binds exact evidence and reports missing and mismatched comparisons",()=>{
  const pair={request,candidate};
  const initial=resolveWorkspace(base,workspaceDocument(createProject(),[pair]),importReviewedPart);
  const project=applyEdit(initial.project,{type:"add-component",lcsc:"C5423"},initial.catalog);
  const preview={format:"pcbwb-draft-footprint-preview",version:1,lcsc:candidate.lcsc,
    manufacturerPart:candidate.manufacturerPart,package:candidate.package,pinCount:8,
    source:"exact LCSC footprint resolver",scope:"reference-only",orderReady:false,geometryReviewed:false,pads:[],
    previewPads:landReference.pads.map(p=>({...p,shape:"rect"}))};
  // Synthetic matching shape for test only; real retrieved lands need their own review.
  const doc=workspaceDocument(project,attachDraftPreview([pair],preview));
  const entry={lcsc:"C5423",pinout:independentPinReference,landPattern:landReference};
  const bundle={format:"pcbwb-independent-part-references",version:1,parts:[entry]};
  const before=JSON.stringify([base,doc,bundle]);
  const result=auditWorkspaceParts(base,doc,bundle);
  assert.equal(result.allNominalMatch,true);
  assert.equal(result.rows[0].status,"nominal-match");
  assert.deepEqual(result.rows[0].usedBy,["U1"]);
  assert.equal(result.rows[0].pinout.matchedCount,8);
  assert.equal(result.rows[0].landPattern.withinExampleTolerance,true);
  assert.equal(result.orderReady,false);
  assert.equal(result.geometryReviewed,false);
  assert.equal(result.sourceAuthenticated,false);
  assert.match(result.workspaceSha256,/^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify([base,doc,bundle]),before);
  assert.equal(canDraftRoute(resolveWorkspace(base,doc,importReviewedPart).catalog.parts.at(-1)),false);
  const terminalContact={format:"pcbwb-terminal-contact-reference",version:1,units:"mm",lcsc:entry.lcsc,
    manufacturerPart:landReference.manufacturerPart,package:landReference.package,source:"https://example.invalid/terminal",drawing:"synthetic",
    terminals:landReference.pads.map(({rotation,...p})=>({...p,width:.1,height:.1,uncertaintyX:0,uncertaintyY:0}))};
  const withContact={...bundle,parts:[{...entry,terminalContact}]};
  assert.equal(auditWorkspaceParts(base,doc,withContact).rows[0].terminalContact.allPositive,true);
  const outer=structuredClone(withContact),ot=outer.parts[0].terminalContact;
  ot.version=2;ot.terminals=ot.terminals.map(t=>({...t,maxWidth:.1,maxHeight:.1}));
  assert.deepEqual(auditWorkspaceParts(base,doc,outer).rows[0].terminalContact.isolation.possibleContacts,[]);
  const risky=structuredClone(outer);risky.parts[0].terminalContact.terminals[0].maxWidth=20;
  risky.parts[0].terminalContact.terminals[0].maxHeight=20;
  const riskReport=auditWorkspaceParts(base,doc,risky);
  assert.equal(riskReport.rows[0].terminalContact.allPositive,true);
  assert.deepEqual(riskReport.rows[0].differences,["foreign-pad-contact-possible"]);
  assert.equal(riskReport.allNominalMatch,false);assert.equal(riskReport.orderReady,false);
  const contactBad=structuredClone(withContact);
  contactBad.parts[0].terminalContact.terminals[0].uncertaintyX=10;
  assert.deepEqual(auditWorkspaceParts(base,doc,contactBad).rows[0].differences,["terminal-contact-not-established"]);
  assert.throws(()=>auditWorkspaceParts(base,doc,{...bundle,parts:[{lcsc:entry.lcsc,terminalContact}]}));
  const empty={...bundle,parts:[]};
  const missing=auditWorkspaceParts(base,doc,empty);
  assert.deepEqual(missing.rows[0].missing,["pinout-reference","land-pattern-reference"]);
  assert.equal(missing.allNominalMatch,false);
  assert.deepEqual(auditWorkspaceParts(base,workspaceDocument(project,[pair]),bundle).rows[0].missing,["footprint-preview"]);
  assert.equal(auditWorkspaceParts(base,createProject(),empty).allNominalMatch,false);
  const changed=structuredClone(doc);
  changed.evidence[0].preview.previewPads[0].width+=0.4;
  const different=auditWorkspaceParts(base,changed,bundle);
  assert.deepEqual(different.rows[0].differences,["nominal-land-pattern"]);
  assert.notEqual(different.workspaceSha256,result.workspaceSha256);
  const swapped=structuredClone(bundle);
  swapped.parts[0].pinout.pins["2"]="IN1_P";
  assert.deepEqual(auditWorkspaceParts(base,doc,swapped).rows[0].differences,["pinout"]);
  for(const invalid of [{...bundle,parts:[entry,entry]},{...bundle,parts:[{...entry,lcsc:"C999"}]},
    {...bundle,parts:[{...entry,orderReady:true}]},{...bundle,parts:[{...entry,pinout:null}]},
    {...bundle,orderReady:true}])assert.throws(()=>auditWorkspaceParts(base,doc,invalid));
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-combined-audit-"));
  try{
    const cp=join(dir,"catalog.json"),wp=join(dir,"workspace.json"),rp=join(dir,"references.json");
    writeFileSync(cp,JSON.stringify(base));writeFileSync(wp,JSON.stringify(doc));
    const run=b=>{
      writeFileSync(rp,JSON.stringify(b));
      return spawnSync(process.execPath,[fileURLToPath(new URL("../scripts/workspace-part-audit.mjs",import.meta.url)),cp,wp,rp],{encoding:"utf8"});
    };
    const ok=run(bundle);assert.equal(ok.status,0,ok.stderr);assert.deepEqual(JSON.parse(ok.stdout),result);
    const incomplete=run(empty);assert.equal(incomplete.status,2,incomplete.stderr);
    assert.equal(JSON.parse(incomplete.stdout).rows[0].status,"incomplete");
    const invalid=run({...bundle,parts:[entry,entry]});assert.equal(invalid.status,1);assert.equal(invalid.stdout,"");
  }finally{rmSync(dir,{recursive:true,force:true})}
});

import {auditTerminalContact} from "../site/part-diagnostics.js";
test("terminal contact bounds are conservative under offset and rounded copper",()=>{
  const land={format:"pcbwb-land-pattern-reference",version:1,units:"mm",lcsc:"C5423",
    manufacturerPart:"LM358DR",package:"SOIC-8",source:"https://example.invalid/land",drawing:"synthetic",
    pads:[{pin:"1",x:-2,y:0,width:2,height:1,rotation:0},{pin:"2",x:2,y:0,width:2,height:1,rotation:0}]};
  const preview={format:"pcbwb-draft-footprint-preview",version:1,lcsc:land.lcsc,manufacturerPart:land.manufacturerPart,
    package:land.package,pinCount:2,source:"exact LCSC footprint resolver",scope:"reference-only",orderReady:false,
    geometryReviewed:false,pads:[],previewPads:land.pads.map(p=>({...p,shape:"rect"}))};
  const ref={format:"pcbwb-terminal-contact-reference",version:1,units:"mm",lcsc:land.lcsc,
    manufacturerPart:land.manufacturerPart,package:land.package,source:"https://example.invalid/terminal",drawing:"synthetic",
    terminals:land.pads.map(({rotation,...p})=>({...p,width:1,height:.5,uncertaintyX:0,uncertaintyY:0}))};
  const before=JSON.stringify([land,preview,ref]);
  const run=(p=preview,t=ref)=>auditTerminalContact(p,land,t);
  assert.equal(run().minimumContactAreaLowerBoundMm2,.5);
  assert.equal(run().allPositive,true);
  assert.equal(run().orderReady,false);
  assert.equal(run().sourceAuthenticated,false);
  const uncertain={...ref,terminals:ref.terminals.map(t=>({...t,uncertaintyX:1.25}))};
  assert.equal(run(preview,uncertain).minimumContactAreaLowerBoundMm2,.125);
  assert.equal(run(preview,{...ref,terminals:ref.terminals.map(t=>({...t,uncertaintyY:1}))}).allPositive,false);
  const pill={...preview,previewPads:preview.previewPads.map(p=>({...p,shape:"pill",radius:.5}))};
  assert.equal(run(pill).minimumContactAreaLowerBoundMm2,.5);
  // A short lead near the rounded toe intersects real copper outside the
  // old centered cross rectangles. Uncertainty still cannot imply contact.
  const toe={...ref,terminals:ref.terminals.map(t=>({...t,x:t.x+.94,width:.1,height:.2}))};
  assert.ok(run(pill,toe).minimumContactAreaLowerBoundMm2>.01);
  assert.equal(run(pill,{...toe,terminals:toe.terminals.map(t=>({...t,uncertaintyX:2}))}).allPositive,false);
  const rotate={...preview,previewPads:preview.previewPads.map(p=>({...p,x:10-p.y,y:20+p.x,rotation:90}))};
  assert.equal(run(rotate).minimumContactAreaLowerBoundMm2,.5);
  assert.equal(run().isolation,null);
  const v2={...ref,version:2,terminals:ref.terminals.map(t=>({...t,maxWidth:1.5,maxHeight:.8}))};
  assert.deepEqual(run(pill,v2).isolation.possibleContacts,[]);
  assert.deepEqual(run(rotate,v2).isolation,run(pill,v2).isolation);
  const wide={...v2,terminals:v2.terminals.map((t,i)=>i===0?{...t,maxWidth:6}:t)};
  assert.deepEqual(run(pill,wide).isolation.possibleContacts,[{terminalPin:"1",padPin:"2"}]);
  assert.equal(run(pill,wide).allPositive,true);
  assert.deepEqual(run(rotate,wide).isolation,run(pill,wide).isolation);
  const small={...v2,terminals:v2.terminals.map(t=>({...t,maxWidth:.1}))};
  assert.throws(()=>run(pill,small),/invalid terminal rectangle/);
  assert.throws(()=>run(pill,{...v2,version:1}),/invalid terminal rectangle/);
  assert.throws(()=>run(pill,{...ref,version:2}),/invalid terminal rectangle/);
  assert.equal(run(pill,v2).sourceAuthenticated,false);
  assert.equal(run(pill,v2).orderReady,false);
  const displaced={...preview,previewPads:preview.previewPads.map((p,i)=>({...p,x:p.x+i*.2}))};
  assert.throws(()=>run(displaced),/datum mismatch/);
  for(const invalid of [{...ref,orderReady:true},{...ref,package:"other"},
    {...ref,terminals:[ref.terminals[0],ref.terminals[0]]},
    {...ref,terminals:ref.terminals.map(t=>({...t,uncertaintyY:-1}))}])assert.throws(()=>run(preview,invalid));
  assert.equal(JSON.stringify([land,preview,ref]),before);
});

import {planReferenceRoutes,referenceTreeEdges,planReferenceTreeBatch} from "../scripts/reference-route-plan.js";
import {inspectReferenceRoutePlan,referenceRevision,adoptRegisteredRoutePlan,adoptWorkspaceRoutePlan,canAdoptWorkspacePlan,referenceRouteMetrics} from "../site/reference-route-preview.js";
import {createHash,webcrypto} from "node:crypto";
test("reference plan metrics are per-net, layer-aware and display-only",()=>{
  const seg=(layer,x,y)=>({layer,from:{x:0,y:0},to:{x,y}});
  const report={paths:[{net:"GND",segments:[seg("top",3,4),seg("bottom",0,2)],vias:[{},{}]},
    {net:"GND",segments:[seg("top",1,0)],vias:[]},{net:"all",segments:[seg("bottom",0,3)],vias:[]}]};
  const before=JSON.stringify(report);
  assert.deepEqual(referenceRouteMetrics(report),{nets:2,branches:3,segments:4,vias:2,topMm:6,bottomMm:5});
  assert.deepEqual(referenceRouteMetrics(report,"GND"),{nets:1,branches:2,segments:3,vias:2,topMm:6,bottomMm:2});
  assert.deepEqual(referenceRouteMetrics(report,"all"),{nets:1,branches:1,segments:1,vias:0,topMm:0,bottomMm:3});
  assert.deepEqual(referenceRouteMetrics(null),{nets:0,branches:0,segments:0,vias:0,topMm:0,bottomMm:0});
  assert.deepEqual(referenceRouteMetrics(report,"missing"),referenceRouteMetrics(null));
  assert.equal(JSON.stringify(report),before);
});

test("reference-only autorouter plans detached copper on local workspace geometry",async()=>{
  const land=JSON.parse(readFileSync(new URL("./fixtures/ti-d0008a-land-example.json",import.meta.url),"utf8"));
  const preview={format:"pcbwb-draft-footprint-preview",version:1,lcsc:candidate.lcsc,manufacturerPart:candidate.manufacturerPart,
    package:candidate.package,pinCount:8,source:"exact LCSC footprint resolver",scope:"reference-only",
    geometryReviewed:false,orderReady:false,pads:[],previewPads:land.pads.map(p=>({...p,shape:"rect"}))};
  const position=(x,y,rotation=0)=>({x,y,rotation});
  const project={schemaVersion:1,name:"Reference route",board:{width:40,height:30},
    components:[{ref:"U1",lcsc:"C5423",pcb:position(-8,0),schematic:position(-8,0)},
      {ref:"U2",lcsc:"C5423",pcb:position(8,0),schematic:position(8,0)}],
    nets:[{name:"LINK",pins:[{ref:"U1",pin:"8"},{ref:"U2",pin:"1"}]}]};
  const doc=workspaceDocument(project,[{request,candidate,preview}]);
  const before=JSON.stringify([base,doc]);
  class NoSolver {constructor(){throw Error("direct path should not call external solver")}}
  const report=planReferenceRoutes(base,doc,NoSolver);
  assert.equal(report.planned,1);
  assert.equal(report.requested,1);
  assert.equal(report.paths[0].segments.length,1);
  assert.equal(report.paths[0].vias.length,0);
  assert.equal(report.paths[0].net,"LINK");
  assert.equal(report.orderReady,false);
  assert.equal(report.independentDrc,false);
  assert.equal(report.schemaVersion,undefined);
  const hash=o=>createHash("sha256").update(JSON.stringify(o)).digest("hex");
  const bound={...report,catalogSha256:hash(base),workspaceSha256:hash(doc)};
  assert.equal(await referenceRevision(doc,webcrypto),hash(doc));
  assert.equal(await inspectReferenceRoutePlan(base,doc,bound,webcrypto),bound);
  assert.equal(canAdoptWorkspacePlan(project,doc.evidence),false);
  await assert.rejects(adoptWorkspaceRoutePlan(base,doc,bound,webcrypto,undefined,importReviewedPart),/explicitly permit/);
  const opted=workspaceDocument(project,attachDraftPreview(doc.evidence,preview,true));
  const optedBefore=JSON.stringify(opted);
  const optedReport={...bound,workspaceSha256:hash(opted)};
  await assert.rejects(adoptWorkspaceRoutePlan(base,opted,bound,webcrypto,undefined,importReviewedPart),/revision mismatch/);
  const adopted=await adoptWorkspaceRoutePlan(base,opted,optedReport,webcrypto,undefined,importReviewedPart);
  assert.deepEqual(adopted.evidence,opted.evidence);
  assert.equal(adopted.project.routes.length,1);
  const resolved=resolveWorkspace(base,adopted,importReviewedPart);
  assert.equal(canDraftRoute(resolved.catalog.parts.at(-1)),false);
  assert.equal(inspectProject(resolved.project,resolved.catalog).orderReady,false);
  assert.deepEqual(routeCopper(resolved.project,workspaceEditingFootprints(null,resolved.evidence),resolved.project.routes[0]),
    {segments:report.paths[0].segments,vias:report.paths[0].vias});
  assert.equal(JSON.stringify(opted),optedBefore);
  for(const patch of [{orderReady:true},{catalogSha256:"0".repeat(64)},{planned:0},{paths:[]}])
    await assert.rejects(inspectReferenceRoutePlan(base,doc,{...bound,...patch},webcrypto));
  const moved=structuredClone(doc);moved.project.components[0].pcb.x+=1;
  await assert.rejects(inspectReferenceRoutePlan(base,moved,bound,webcrypto),/revision mismatch/);
  const bad=structuredClone(bound);bad.paths[0].segments[0].to.x+=.1;
  await assert.rejects(inspectReferenceRoutePlan(base,doc,bad,webcrypto),/terminal/);
  const wrong=structuredClone(bound);wrong.paths[0].segments[0].layer="bottom";
  await assert.rejects(inspectReferenceRoutePlan(base,doc,wrong,webcrypto),/transition/);
  const split=structuredClone(bound),path=split.paths[0],seg=path.segments[0];
  const a={x:seg.from.x+(seg.to.x-seg.from.x)/3,y:seg.from.y+(seg.to.y-seg.from.y)/3};
  const b={x:seg.from.x+2*(seg.to.x-seg.from.x)/3,y:seg.from.y+2*(seg.to.y-seg.from.y)/3};
  path.segments=[{...seg,to:a},{...seg,from:a,to:b,layer:"bottom"},{...seg,from:b}];
  path.vias=[a,b].map(q=>({...q,diameter:.6,drill:.3}));
  await inspectReferenceRoutePlan(base,doc,split,webcrypto);
  path.vias.reverse();
  await assert.rejects(inspectReferenceRoutePlan(base,doc,split,webcrypto),/transition/);
  assert.equal(JSON.stringify([base,doc]),before);
  assert.throws(()=>resolveWorkspace(base,report,importReviewedPart));
  const overlap=structuredClone(doc);overlap.project.components[1].pcb=position(-8,0);
  assert.throws(()=>planReferenceRoutes(base,overlap,NoSolver),/overlapping pad envelopes/);
  const edge=structuredClone(doc);edge.project.components[1].pcb=position(19,0);
  assert.throws(()=>planReferenceRoutes(base,edge,NoSolver),/edge clearance/);
  const missing=structuredClone(doc);delete missing.evidence[0].preview;
  assert.throws(()=>planReferenceRoutes(base,missing,NoSolver),/missing local reference/);
  const extra=structuredClone(doc);extra.project.nets[0].pins.pop();
  assert.throws(()=>planReferenceRoutes(base,extra,NoSolver),/terminals per net/);
});


test("mixed registered/local reference plans bind exact footprint revisions without admission",async()=>{
  const mixedBase={version:1,parts:[{lcsc:"C17414",kind:"resistor"}]};
  const pos=(x,y)=>({x,y,rotation:0});
  const preview={format:"pcbwb-draft-footprint-preview",version:1,lcsc:candidate.lcsc,manufacturerPart:candidate.manufacturerPart,
    package:candidate.package,pinCount:8,source:"exact LCSC footprint resolver",scope:"reference-only",
    geometryReviewed:false,orderReady:false,pads:[],previewPads:landReference.pads.map(p=>({...p,shape:"rect"}))};
  const right=preview.previewPads.filter(p=>p.x>0)[0];
  const project={schemaVersion:1,name:"Mixed reference",board:{width:40,height:30},
    components:[{ref:"U1",lcsc:"C5423",pcb:pos(-8,0),schematic:pos(-8,0)},
      {ref:"R1",lcsc:"C17414",pcb:pos(8,right.y),schematic:pos(8,0)}],
    nets:[{name:"LINK",pins:[{ref:"U1",pin:right.pin},{ref:"R1",pin:"1"}]}]};
  const doc=workspaceDocument(project,[{request,candidate,preview}]);
  const fp={version:1,parts:{C17414:{source:"exact LCSC footprint resolver",geometryReviewed:false,
    pads:[{pin:"1",x:-1,y:0,shape:"rect",rotation:0,width:1,height:1},{pin:"2",x:1,y:0,shape:"rect",rotation:0,width:1,height:1}]}}};
  class NoSolver {constructor(){throw Error("direct path should not call external solver")}}
  const before=JSON.stringify([mixedBase,doc,fp]);
  const plan=planReferenceRoutes(mixedBase,doc,NoSolver,fp);
  assert.equal(plan.version,2);
  assert.equal(plan.scope,"untrusted-mixed-preview-only");
  assert.equal(plan.paths[0].segments.length,1);
  assert.equal(plan.orderReady,false);
  const hash=o=>createHash("sha256").update(JSON.stringify(o)).digest("hex");
  const report={...plan,catalogSha256:hash(mixedBase),workspaceSha256:hash(doc),registeredFootprintsSha256:hash(fp)};
  assert.equal(await inspectReferenceRoutePlan(mixedBase,doc,report,webcrypto,fp),report);
  await assert.rejects(adoptWorkspaceRoutePlan(mixedBase,doc,report,webcrypto,fp,importReviewedPart),/explicitly permit/);
  const opted=workspaceDocument(project,attachDraftPreview(doc.evidence,preview,true));
  const optedReport={...report,workspaceSha256:hash(opted)};
  const adopted=await adoptWorkspaceRoutePlan(mixedBase,opted,optedReport,webcrypto,fp,importReviewedPart);
  const resolved=resolveWorkspace(mixedBase,adopted,importReviewedPart);
  assert.deepEqual(adopted.evidence,opted.evidence);
  assert.equal(inspectProject(resolved.project,resolved.catalog).orderReady,false);
  assert.deepEqual(routeCopper(resolved.project,workspaceEditingFootprints(fp,resolved.evidence),resolved.project.routes[0]),
    {segments:plan.paths[0].segments,vias:plan.paths[0].vias});
  assert.equal(workspaceFootprints(fp,resolved.evidence).parts.C5423.pads.length,0);
  await assert.rejects(adoptWorkspaceRoutePlan(mixedBase,opted,optedReport,webcrypto,undefined,importReviewedPart),/registered footprint/);
  const stale=structuredClone(fp);stale.parts.C17414.pads[0].width+=.01;
  await assert.rejects(inspectReferenceRoutePlan(mixedBase,doc,report,webcrypto,stale),/footprint revision mismatch/);
  await assert.rejects(inspectReferenceRoutePlan(mixedBase,doc,report,webcrypto),/registered footprint/);
  const {registeredFootprintsSha256,...old}=report;
  await assert.rejects(inspectReferenceRoutePlan(mixedBase,doc,{...old,version:1,scope:"untrusted-local-preview-only"},webcrypto,fp),/scope/);
  for(const invalid of [undefined,{version:1,parts:{}},{version:1,parts:{C17414:{...fp.parts.C17414,pads:[]}}},
    {version:1,parts:{C17414:{...fp.parts.C17414,source:"unknown"}}}])
    assert.throws(()=>planReferenceRoutes(mixedBase,doc,NoSolver,invalid),/registered footprint/);
  assert.throws(()=>resolveWorkspace(mixedBase,report,importReviewedPart));
  assert.equal(canDraftRoute(resolveWorkspace(mixedBase,doc,importReviewedPart).catalog.parts.at(-1)),false);
  assert.equal(JSON.stringify([mixedBase,doc,fp]),before);
});

test("multi-terminal reference tree retains complete net coverage and rejects cyclic imports",async()=>{
  const mixedBase={version:1,parts:[{lcsc:"C17414",kind:"resistor"}]};
  const pos=(x,y)=>({x,y,rotation:0});
  const preview={format:"pcbwb-draft-footprint-preview",version:1,lcsc:candidate.lcsc,manufacturerPart:candidate.manufacturerPart,
    package:candidate.package,pinCount:8,source:"exact LCSC footprint resolver",scope:"reference-only",
    geometryReviewed:false,orderReady:false,pads:[],previewPads:landReference.pads.map(p=>({...p,shape:"rect"}))};
  const right=preview.previewPads.find(p=>p.x>0);
  const project={schemaVersion:1,name:"Three-terminal reference",board:{width:40,height:30},
    components:[{ref:"U1",lcsc:"C5423",pcb:pos(-8,0),schematic:pos(-8,0)},
      {ref:"R1",lcsc:"C17414",pcb:pos(8,right.y),schematic:pos(8,0)},
      {ref:"R2",lcsc:"C17414",pcb:pos(8,right.y+5),schematic:pos(8,5)}],
    nets:[{name:"LINK",pins:[{ref:"U1",pin:right.pin},{ref:"R1",pin:"1"},{ref:"R2",pin:"1"}]}]};
  const doc=workspaceDocument(project,[{request,candidate,preview}]);
  const fp={version:1,parts:{C17414:{source:"exact LCSC footprint resolver",geometryReviewed:false,
    pads:[{pin:"1",x:-1,y:0,shape:"rect",rotation:0,width:1,height:1},{pin:"2",x:1,y:0,shape:"rect",rotation:0,width:1,height:1}]}}};
  class NoSolver {constructor(){throw Error("direct path should not call external solver")}}
  const before=JSON.stringify([mixedBase,doc,fp]);
  assert.deepEqual(referenceTreeEdges([{x:0,y:0},{x:10,y:0},{x:10,y:5}]),[[0,1],[1,2]]);
  assert.throws(()=>referenceTreeEdges([{x:0,y:0},{x:0,y:0}]),/Coincident/);
  const plan=planReferenceRoutes(mixedBase,doc,NoSolver,fp);
  assert.equal(plan.planned,1);
  assert.equal(plan.paths.length,2);
  assert.ok(plan.paths.every(p=>p.net==="LINK"&&p.vias.length===0&&p.segments.every(s=>s.layer==="top")));
  const hash=o=>createHash("sha256").update(JSON.stringify(o)).digest("hex");
  const report={...plan,catalogSha256:hash(mixedBase),workspaceSha256:hash(doc),registeredFootprintsSha256:hash(fp)};
  const inspect=report=>inspectReferenceRoutePlan(mixedBase,doc,report,webcrypto,fp);
  await inspect(report);
  await assert.rejects(inspect({...report,paths:[report.paths[0],report.paths[0]]}),/cyclic/);
  await assert.rejects(inspect({...report,paths:[report.paths[0]]}),/incomplete paths/);
  assert.equal(JSON.stringify([mixedBase,doc,fp]),before);
  assert.equal(canDraftRoute(resolveWorkspace(mixedBase,doc,importReviewedPart).catalog.parts.at(-1)),false);
});

import {routeCopper} from "../site/route-geometry.js";
import {savedWorkspaceReviewBoard} from "../site/saved-workspace-review.js";

test("registered route plans become atomic editable drafts without qualifying local parts",async()=>{
  const base={version:1,parts:[{lcsc:"C17414",kind:"resistor"}]};
  const pos=(x,y)=>({x,y,rotation:0});
  const fp={version:1,parts:{C17414:{source:"exact LCSC footprint resolver",
    pads:[{pin:"1",x:-1,y:0,shape:"rect",rotation:0,width:1,height:1},{pin:"2",x:1,y:0,shape:"rect",rotation:0,width:1,height:1}]}}};
  const hash=o=>createHash("sha256").update(JSON.stringify(o)).digest("hex");
  const bind=(project,plan)=>({...plan,catalogSha256:hash(base),workspaceSha256:hash(project),registeredFootprintsSha256:hash(fp)});
  class NoSolver {constructor(){throw Error("direct path should not call external solver")}}
  for(const count of [2,3]){
    const project={schemaVersion:1,name:"Registered draft",board:{width:40,height:30},
      components:Array.from({length:count},(_,i)=>({ref:"R"+(i+1),lcsc:"C17414",pcb:pos(i===0?-8:8,i===2?5:0),schematic:pos(i*5,0)})),
      nets:[{name:"LINK",pins:Array.from({length:count},(_,i)=>({ref:"R"+(i+1),pin:i===0?"2":"1"}))}]};
    const before=JSON.stringify(project),plan=planReferenceRoutes(base,project,NoSolver,fp),report=bind(project,plan);
    assert.equal(plan.scope,"untrusted-registered-preview-only");
    assert.equal(plan.paths.length,count-1);
    const next=await adoptRegisteredRoutePlan(base,project,report,webcrypto,fp);
    assert.equal(next.routes.length,count-1);
    assert.equal(JSON.stringify(project),before);
    assert.deepEqual(next.nets,project.nets);
    assert.deepEqual(next.components,project.components);
    for(let i=0;i<next.routes.length;i++){
      const path=plan.paths[i];
      assert.deepEqual(routeCopper(next,fp,next.routes[i]),{segments:path.segments,vias:path.vias});
    }
    const removed=applyEdit(next,{type:"remove-route",id:next.routes[0].id},base);
    assert.equal(removed.routes.length,count-2);
    await assert.rejects(adoptRegisteredRoutePlan(base,{...project,name:"Changed"},report,webcrypto,fp),/revision mismatch/);
    await assert.rejects(adoptRegisteredRoutePlan(base,next,bind(next,plan),webcrypto,fp),/existing|unsupported/);
    await assert.rejects(adoptRegisteredRoutePlan(base,workspaceDocument(project,[{request,candidate}]),report,webcrypto,fp),/Only registered/);
    await assert.rejects(adoptRegisteredRoutePlan(base,project,report,webcrypto,{...fp,version:2}),/registered footprint/);
    {
      const p=plan.paths[0],start=p.segments[0].from,end=p.segments.at(-1).to;
      const a={x:-3,y:0},b={x:3,y:0},width=p.width;
      const viaPlan={...plan,paths:[{...p,segments:[{from:start,to:a,layer:"top",width},{from:a,to:b,layer:"bottom",width},{from:b,to:end,layer:"top",width}],
        vias:[{...a,diameter:.8,drill:.4},{...b,diameter:.8,drill:.4}]},...plan.paths.slice(1)]};
      const two=await adoptRegisteredRoutePlan(base,project,bind(project,viaPlan),webcrypto,fp);
      assert.deepEqual(routeCopper(two,fp,two.routes[0]),{segments:viaPlan.paths[0].segments,vias:viaPlan.paths[0].vias});
      assert.equal(two.routes[0].waypoints.filter(q=>q.via).length,2);
      assert.equal(two.routes.length,count-1);
      const broken=structuredClone(viaPlan);broken.paths[0].vias.pop();
      await assert.rejects(adoptRegisteredRoutePlan(base,project,bind(project,broken),webcrypto,fp),/via/);
      assert.equal(JSON.stringify(project),before);
    }
  }
});

test("explicit local draft copper persists without catalog or fabrication promotion",()=>{
  const pair={request,candidate};
  const preview={format:"pcbwb-draft-footprint-preview",version:1,lcsc:candidate.lcsc,manufacturerPart:candidate.manufacturerPart,
    package:candidate.package,pinCount:8,source:"exact LCSC footprint resolver",scope:"reference-only",orderReady:false,geometryReviewed:false,pads:[],
    previewPads:Array.from({length:8},(_,i)=>({pin:String(i+1),x:i<4?-2:2,y:i%4,shape:"pill",width:1,height:.5,radius:.25,rotation:0}))};
  const evidence=attachDraftPreview([pair],preview,true);
  let {project,catalog}=resolveWorkspace(base,workspaceDocument(createProject(),evidence),importReviewedPart);
  const part=catalog.parts.at(-1);
  assert.equal(canDraftRoute(part),false);
  assert.equal(canEditDraftRoute(part,catalog),true);
  assert.equal(canEditDraftRoute(part,JSON.parse(JSON.stringify(catalog))),false);
  for(const edit of [{type:"add-component",lcsc:"C5423"},{type:"add-component",lcsc:"C5423"},
    {type:"place",view:"pcb",ref:"U1",x:-10,y:0,rotation:0},{type:"place",view:"pcb",ref:"U2",x:10,y:0,rotation:0},
    {type:"add-net",name:"LINK"},{type:"assign-pin",ref:"U1",pin:"5",name:"LINK"},{type:"assign-pin",ref:"U2",pin:"1",name:"LINK"},
    {type:"add-route",from:{ref:"U1",pin:"5"},to:{ref:"U2",pin:"1"},width:.2,waypoints:[]}])project=applyEdit(project,edit,catalog);
  const doc=workspaceDocument(project,evidence);
  assert.deepEqual(resolveWorkspace(base,JSON.parse(JSON.stringify(doc)),importReviewedPart).project,project);
  assert.equal(workspaceFootprints(null,evidence).parts.C5423.pads.length,0);
  assert.equal(workspaceEditingFootprints(null,evidence).parts.C5423.pads.length,8);
  assert.equal(inspectProject(project,catalog).orderReady,false);
  assert.throws(()=>resolveWorkspace(base,workspaceDocument(project,attachDraftPreview([pair],preview)),importReviewedPart));
  assert.throws(()=>resolveWorkspace(base,workspaceDocument(project,[{...pair,editableDraft:true}]),importReviewedPart));
  assert.throws(()=>attachDraftPreview(evidence,preview,false,project));
  assert.throws(()=>attachDraftPreview(evidence,{...preview,previewPads:preview.previewPads.map(p=>({...p,x:p.x+1}))},true,project));
  const updated=applyEdit(project,{type:"update-route",id:"T1",width:.3,waypoints:[{x:0,y:2}]},catalog);
  assert.equal(updated.routes[0].width,.3);
  assert.equal(applyEdit(updated,{type:"remove-route",id:"T1"},catalog).routes.length,0);
  assert.equal(project.routes[0].width,.2);
  const original=savedWorkspaceReviewBoard(base,doc,undefined,importReviewedPart);
  const changed=savedWorkspaceReviewBoard(base,workspaceDocument(updated,evidence),undefined,importReviewedPart);
  assert.equal(original.routes,1);
  assert.equal(original.segments,1);
  assert.equal(changed.segments,2);
  assert.notEqual(changed.source,original.source);
  const removed=savedWorkspaceReviewBoard(base,workspaceDocument(applyEdit(updated,{type:"remove-route",id:"T1"},catalog),evidence),undefined,importReviewedPart);
  assert.equal(removed.routes,0);
  assert.equal(removed.segments,0);
  assert.ok(!removed.source.includes("(segment "));
});

import {qualifiedWorkspaceProject} from "../scripts/qualified-workspace.js";
import {migrateRegisteredWorkspace} from "../site/draft-workspace.js";
test("qualified workspace preserves explicit copper only after current catalog and fresh pad match",async()=>{
  const catalog=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  for(const id of ["C65189","C23654"]){
    const part=catalog.parts.find(p=>p.lcsc===id);
    const candidate=Object.fromEntries(["lcsc","manufacturer","manufacturerPart","kind","value","package","tier","description","identityChecked","pinCount","pinoutEvidence"].map(k=>[k,part[k]]));
    const request={format:"pcbwb-part-review-request",version:1,orderReady:false,reason:"not-registered",
      source:"https://jlcsearch.tscircuit.com/api/search",observedAt:"2026-12-01T04:30:00.000Z",
      candidate:{lcsc:id,manufacturerPart:part.manufacturerPart,package:part.package,officialUrl:part.officialUrl}};
    const pads=Array.from({length:part.pinCount},(_,i)=>({pin:String(i+1),x:0,y:i*2,shape:"rect",rotation:0,width:1,height:.5}));
    const preview={format:"pcbwb-draft-footprint-preview",version:1,lcsc:id,manufacturerPart:part.manufacturerPart,
      package:part.package,pinCount:part.pinCount,source:"exact LCSC footprint resolver",scope:"reference-only",
      geometryReviewed:false,orderReady:false,pads:[],previewPads:pads};
    const prefix=part.kind==="ic"?"U":"Q",pos=x=>({x,y:0,rotation:0});
    const project={schemaVersion:1,name:"Workspace qualification",board:{width:40,height:40},
      components:[-8,8].map((x,i)=>({ref:prefix+(i+1),lcsc:id,pcb:pos(x),schematic:pos(x)})),
      nets:pads.map(p=>({name:"N"+p.pin,pins:[{ref:prefix+"1",pin:p.pin},{ref:prefix+"2",pin:p.pin}]}))};
    project.routes=project.nets.map((n,i)=>({id:"T"+(i+1),net:n.name,layer:"top",width:.2,from:n.pins[0],to:n.pins[1],waypoints:[]}));
    const doc=workspaceDocument(project,[{request,candidate,preview,editableDraft:true}]);
    const before=JSON.stringify(doc),resolve=async (i,count)=>{assert.equal(i,id);assert.equal(count,part.pinCount);return pads.slice().reverse()};
    const fp={version:1,parts:{[id]:{source:"exact LCSC footprint resolver",pads:pads.slice().reverse()}}};
    const migrated=migrateRegisteredWorkspace(catalog,doc,importReviewedPart,fp);
    assert.deepEqual(migrated.project,project);
    assert.notEqual(migrated.project,project);
    assert.deepEqual(migrated.evidence,[]);
    assert.equal(migrated.catalog,catalog);
    assert.equal(JSON.stringify(doc),before);
    const incomplete=structuredClone(doc);incomplete.project.routes.pop();
    assert.deepEqual(migrateRegisteredWorkspace(catalog,incomplete,importReviewedPart,fp).project,incomplete.project);
    const logicalOnly=structuredClone(doc);logicalOnly.project.routes=[];delete logicalOnly.evidence[0].editableDraft;
    assert.deepEqual(migrateRegisteredWorkspace(catalog,logicalOnly,importReviewedPart,fp).project,logicalOnly.project);
    for(const mutate of [
      d=>{delete d.evidence[0].editableDraft},
      d=>{d.evidence[0].candidate.pinoutEvidence.pins["1"]="WRONG"},
      d=>{d.evidence[0].preview.previewPads[0].x+=.1},
      d=>{d.evidence.push(structuredClone(d.evidence[0]))}
    ]){
      const bad=structuredClone(doc);mutate(bad);
      assert.throws(()=>migrateRegisteredWorkspace(catalog,bad,importReviewedPart,fp));
    }
    assert.throws(()=>migrateRegisteredWorkspace(catalog,doc,importReviewedPart,null),/snapshot unavailable/);
    assert.throws(()=>migrateRegisteredWorkspace(catalog,doc,importReviewedPart,{...fp,parts:{}}),/footprint differs/);
    assert.throws(()=>migrateRegisteredWorkspace({...catalog,parts:catalog.parts.filter(p=>p.lcsc!==id)},doc,importReviewedPart,fp));
    const restored=await qualifiedWorkspaceProject(catalog,doc,resolve);
    assert.deepEqual(restored,project);assert.notEqual(restored,project);
    assert.equal(JSON.stringify(doc),before);
    for(const mutate of [
      d=>{d.evidence[0].editableDraft=false},
      d=>{d.evidence[0].candidate.pinoutEvidence.pins["1"]="WRONG"},
      d=>{d.evidence[0].preview.previewPads[0].x+=.1},
      d=>{d.project.routes.pop()},
      d=>{d.evidence[0].candidate.orderReady=true},
      d=>{d.evidence.push(structuredClone(d.evidence[0]))}
    ]){
      const bad=structuredClone(doc);mutate(bad);
      await assert.rejects(qualifiedWorkspaceProject(catalog,bad,resolve));
    }
    await assert.rejects(qualifiedWorkspaceProject(catalog,doc,async()=>[]),/live footprint differs/);
    await assert.rejects(qualifiedWorkspaceProject({...catalog,parts:catalog.parts.filter(p=>p.lcsc!==id)},doc,resolve));
  }
});

import {roundedContactLowerBound} from "../site/rounded-contact.js";
test("rounded contact partitions give bounded nonzero overlap outside the old cross",()=>{
  const f=roundedContactLowerBound;
  assert.equal(f(2,1,0,1,.5,0,0,0,0),.5);
  assert.equal(f(2,1,0,1,.5,0,0,1.25,0),.125);
  assert.equal(f(2,1,.5,1,.5,0,0,0,0),.5);
  assert.ok(f(1,1,.5,.2,.2,0,0,0,0)>.03999);
  assert.ok(f(2,1,.5,.1,.2,.94,0,0,0)>.01);
  assert.equal(f(1,1,.5,.05,.05,.45,.45,0,0),0);
  assert.equal(f(1,1,.5,.2,.2,0,0,2,0),0);
  for(const [w,h,r,tw,th,dx,dy,ux,uy] of [[2,1,.5,.4,.3,.65,.12,.08,.06],[1,1,.5,.4,.4,.2,.2,.1,.1],[.6,2,.3,.2,.4,.12,.65,.05,.1],[1.2,.8,.2,.5,.3,.3,.2,.1,.03]]){
    const bound=f(w,h,r,tw,th,dx,dy,ux,uy);
    assert.ok(Math.abs(bound-f(h,w,r,th,tw,dy,dx,uy,ux))<1e-12);
    assert.ok(f(w,h,r,tw,th,dx,dy,ux+.1,uy+.1)<=bound+1e-12);
    for(const i of [-1,0,1])for(const j of [-1,0,1]){
      let inside=0;const N=180;
      for(let a=0;a<N;a++)for(let b=0;b<N;b++){
        const x=dx+i*ux+tw*((a+.5)/N-.5),y=dy+j*uy+th*((b+.5)/N-.5);
        const qx=Math.max(0,Math.abs(x)-(w/2-r)),qy=Math.max(0,Math.abs(y)-(h/2-r));
        if(qx*qx+qy*qy<=r*r)inside++;
      }
      assert.ok(bound<=inside*tw*th/(N*N)+.002);
    }
  }
  for(const args of [[1,1,.6,1,1,0,0,0,0],[1,1,0,1,1,0,0,-1,0],[0,1,0,1,1,0,0,0,0]])
    assert.throws(()=>f(...args),/Invalid rounded contact geometry/);
});


test("registered documented preview pads support detached routing but never editable adoption",async()=>{
  const full=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  const pos=(x,y)=>({x,y,rotation:0});
  const previewPads=landReference.pads.map(p=>({...p,shape:"pill",radius:.2}));
  const entry={source:"exact LCSC footprint resolver",geometryReviewed:false,pads:[],previewPads};
  const passive={source:"exact LCSC footprint resolver",pads:[
    {pin:"1",x:-1,y:0,shape:"rect",rotation:0,width:1,height:1},
    {pin:"2",x:1,y:0,shape:"rect",rotation:0,width:1,height:1}]};
  const fp={version:1,parts:{C5423:entry,C17414:passive}};
  const right=previewPads.find(p=>p.x>0),left=previewPads.find(p=>p.x<0&&p.y===right.y);
  const hash=o=>createHash("sha256").update(JSON.stringify(o)).digest("hex");
  class NoSolver {constructor(){throw Error("direct path should not call external solver")}}
  for(const second of ["C5423","C17414"]){
    const ref=second==="C5423"?"U2":"R1",target=second==="C5423"?left:passive.pads[0];
    const project={schemaVersion:1,name:"Registered reference",board:{width:40,height:30},
      components:[{ref:"U1",lcsc:"C5423",pcb:pos(-8,0),schematic:pos(-8,0)},
        {ref,lcsc:second,pcb:pos(8,right.y-target.y),schematic:pos(8,0)}],
      nets:[{name:"LINK",pins:[{ref:"U1",pin:right.pin},{ref,pin:target.pin}]}]};
    const before=JSON.stringify([full,project,fp]);
    const prepared=referenceRouteInput(full,project,[],fp);
    assert.equal(prepared.input.obstacles.length,second==="C5423"?16:10);
    assert.equal(prepared.input.connections.length,1);
    assert.equal(prepared.registeredCount,2);
    assert.throws(()=>referenceRouteInput(full,{...project,routes:[{}]},[],fp),/existing copper/);
    assert.throws(()=>referenceRouteInput(full,{...project,nets:[]},[],fp),/requires 2/);
    const outside={...project,components:project.components.map((c,i)=>i?c:{...c,pcb:pos(-20,0)})};
    assert.throws(()=>referenceRouteInput(full,outside,[],fp),/pad outside edge clearance/);
    assert.throws(()=>planReferenceRoutes(full,outside,NoSolver,fp),/pad outside edge clearance/);
    // Force the two selected pad centers to coincide, independent of package pitch.
    const overlap={...project,components:project.components.map((c,i)=>i?{...c,pcb:pos(-8+right.x-target.x,right.y-target.y)}:c)};
    assert.throws(()=>referenceRouteInput(full,overlap,[],fp),/overlapping pad envelopes|foreign pad clearance/);
    const plan=planReferenceRoutes(full,project,NoSolver,fp);
    assert.equal(plan.version,2);
    assert.equal(plan.scope,"untrusted-registered-preview-only");
    assert.equal(plan.paths[0].segments.length,1);
    const report={...plan,catalogSha256:hash(full),workspaceSha256:hash(project),registeredFootprintsSha256:hash(fp)};
    await inspectReferenceRoutePlan(full,project,report,webcrypto,fp);
    assert.equal(canAdoptWorkspacePlan(project,[],full),false);
    assert.deepEqual(referenceRouteReadiness(full,project,[],fp),{ready:["U1",ref],blocked:[]});
    const broken={...fp,parts:{...fp.parts,C5423:{...entry,previewPads:[]}}};
    assert.deepEqual(referenceRouteReadiness(full,project,[],broken),second==="C5423"?{ready:[],blocked:["U1","U2"]}:{ready:["R1"],blocked:["U1"]});
    await assert.rejects(adoptRegisteredRoutePlan(full,project,report,webcrypto,fp),/explicitly permit/);
    assert.equal(savedWorkspaceReviewBoard(full,project,fp,importReviewedPart).routes,0);
    assert.equal(canDraftRoute(full.parts.find(p=>p.lcsc==="C5423")),false);
    for(const patch of [{source:"unknown"},{geometryReviewed:true},{pads:[previewPads[0]]},
      {previewPads:previewPads.slice(1)},{previewPads:previewPads.map(p=>({...p,radius:10}))}]){
      assert.throws(()=>planReferenceRoutes(full,project,NoSolver,{...fp,parts:{...fp.parts,C5423:{...entry,...patch}}}));
    }
    const undocumented={...full,parts:full.parts.map(p=>p.lcsc==="C5423"?{...p,pinoutEvidence:undefined}:p)};
    assert.throws(()=>planReferenceRoutes(undocumented,project,NoSolver,fp),/registered footprint/);
    assert.equal(JSON.stringify([full,project,fp]),before);
  }
});

test("registered preview-only IC audit uses published geometry without permitting copper",()=>{
  const catalog=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  const part=catalog.parts.find(p=>p.lcsc==="C5423");
  const pos=(x,y)=>({x,y,rotation:0});
  const pads=landReference.pads.map(p=>({...p,shape:"pill",radius:.15}));
  const entry={pads:[],previewPads:pads,geometryReviewed:false,source:"exact LCSC footprint resolver"};
  const fp={version:1,parts:{C5423:entry}};
  const bundle={format:"pcbwb-independent-part-references",version:1,parts:[{lcsc:"C5423",pinout:independentPinReference,landPattern:landReference}]};
  for(const second of ["C5423","C17414"]){
    const ref=second==="C5423"?"U2":"R1";
    const project={schemaVersion:1,name:"Registered audit",board:{width:50,height:40},components:[
      {ref:"U1",lcsc:part.lcsc,pcb:pos(-10,0),schematic:pos(-10,0)},
      {ref,lcsc:second,pcb:pos(10,0),schematic:pos(10,0)}],
      nets:[{name:"LINK",pins:[{ref:"U1",pin:"1"},{ref,pin:"1"}]}]};
    const before=JSON.stringify([catalog,project,fp,bundle]);
    const report=auditWorkspaceParts(catalog,project,bundle,fp);
    assert.equal(report.allNominalMatch,true);
    assert.equal(report.rows[0].pinout.matchedCount,8);
    assert.deepEqual(report.rows[0].usedBy,second==="C5423"?["U1","U2"]:["U1"]);
    assert.equal(report.rows[0].orderReady,false);
    assert.match(report.registeredFootprintsSha256,/^[a-f0-9]{64}$/);
    assert.equal(auditWorkspaceParts(catalog,project,bundle).rows[0].status,"incomplete");
    assert.equal(auditWorkspaceParts(catalog,project,bundle,{version:1,parts:{C5423:{...entry,previewPads:pads.map(p=>({...p,width:p.width+.1}))}}}).rows[0].status,"differences");
    for(const patch of [{geometryReviewed:true},{pads},{source:"wrong"},{previewPads:pads.slice(1)}])
      assert.throws(()=>auditWorkspaceParts(catalog,project,bundle,{version:1,parts:{C5423:{...entry,...patch}}}));
    assert.equal(canDraftRoute(part),false);
    assert.throws(()=>applyEdit(project,{type:"add-route",from:{ref:"U1",pin:"1"},to:{ref,pin:"1"},width:.2,waypoints:[]},catalog));
    assert.equal(JSON.stringify([catalog,project,fp,bundle]),before);
  }
  assert.throws(()=>auditWorkspaceParts(catalog,createProject(),bundle,fp),/Unknown/);
});

test("explicit registered preview opt-in freezes draft copper without catalog promotion",()=>{
  const base=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  const part=base.parts.find(p=>p.lcsc==="C5423");
  const pads=landReference.pads.map(p=>({...p,shape:"pill",radius:.15}));
  const entry={source:"exact LCSC footprint resolver",geometryReviewed:false,pads:[],previewPads:pads};
  const fp={version:1,parts:{C5423:entry,C17414:{source:"exact LCSC footprint resolver",pads:[
    {pin:"1",x:-1,y:0,shape:"rect",rotation:0,width:1,height:1},
    {pin:"2",x:1,y:0,shape:"rect",rotation:0,width:1,height:1}]}}};
  const pos=(x,y)=>({x,y,rotation:0});
  for(const second of ["C5423","C17414"]){
    const ref=second==="C5423"?"U2":"R1";
    const project={schemaVersion:1,name:"Registered editable",board:{width:50,height:40},
      components:[{ref:"U1",lcsc:"C5423",pcb:pos(-10,0),schematic:pos(-10,0)},
        {ref,lcsc:second,pcb:pos(10,0),schematic:pos(10,0)}],
      nets:[{name:"LINK",pins:[{ref:"U1",pin:"1"},{ref,pin:"1"}]}]};
    const edit={type:"add-route",from:{ref:"U1",pin:"1"},to:{ref,pin:"1"},width:.2,waypoints:[]};
    const before=JSON.stringify([base,project,fp]);
    assert.throws(()=>applyEdit(project,edit,base));
    const evidence=enableRegisteredDraft(base,project,[],fp,"C5423");
    const resolved=resolveWorkspace(base,workspaceDocument(project,evidence),importReviewedPart);
    assert.equal(canDraftRoute(part),false);
    assert.equal(canEditDraftRoute(part,resolved.catalog),true);
    assert.equal(canEditDraftRoute(part,base),false);
    assert.equal(evidence[0].preview.geometryReviewed,false);
    assert.equal(evidence[0].preview.orderReady,false);
    const routed=applyEdit(resolved.project,edit,resolved.catalog);
    const saved=JSON.parse(JSON.stringify(workspaceDocument(routed,evidence)));
    assert.equal(needsRegisteredWorkspaceMigration(base,saved),false);
    assert.equal(needsRegisteredWorkspaceMigration(base,{...saved,evidence:[{...evidence[0],registeredDraft:false}]}),false);
    assert.throws(()=>resolveWorkspace(base,{...saved,evidence:[{...evidence[0],registeredDraft:false}]},importReviewedPart));
    assert.throws(()=>resolveWorkspace(base,{...saved,evidence:[...evidence,...evidence]},importReviewedPart),/duplicate/);
    const reload=resolveWorkspace(base,saved,importReviewedPart);
    assert.deepEqual(reload.project,routed);
    const frozen=workspaceEditingFootprints({version:1,parts:{...fp.parts,C5423:{...entry,previewPads:[]}}},reload.evidence);
    assert.deepEqual(frozen.parts.C5423.pads,pads);
    assert.deepEqual(workspaceFootprints(fp,evidence).parts.C5423.pads,[]);
    const review=savedWorkspaceReviewBoard(base,saved,fp,importReviewedPart);
    assert.equal(review.routes,1);
    assert.match(review.source,/roundrect/);
    assert.throws(()=>resolveWorkspace(base,routed,importReviewedPart));
    assert.throws(()=>enableRegisteredDraft(base,project,evidence,fp,"C5423"));
    assert.throws(()=>enableRegisteredDraft(base,project,[],{version:1,parts:{C5423:{...entry,geometryReviewed:true}}},"C5423"));
    assert.throws(()=>resolveWorkspace(base,{...saved,evidence:[{...evidence[0],candidate:{...evidence[0].candidate,manufacturerPart:"wrong"}}]},importReviewedPart));
    assert.throws(()=>resolveWorkspace(base,{...saved,evidence:[{...evidence[0],preview:{...evidence[0].preview,orderReady:true}}]},importReviewedPart));
    assert.throws(()=>attachDraftPreview(evidence,evidence[0].preview,true,routed),/frozen/);
    assert.throws(()=>disableRegisteredDraft(routed,evidence,"C5423"),/attached routes/);
    assert.throws(()=>disableRegisteredDraft({...project,zones:[{}]},evidence,"C5423"),/copper zones/);
    const unrouted=applyEdit(reload.project,{type:"remove-route",id:routed.routes[0].id},reload.catalog);
    assert.equal(unrouted.routes.length,0);
    const revoked=disableRegisteredDraft(unrouted,evidence,"C5423");
    assert.deepEqual(revoked,[]);
    const plain=resolveWorkspace(base,workspaceDocument(unrouted,revoked),importReviewedPart);
    assert.deepEqual(plain.project,unrouted);
    assert.equal(canEditDraftRoute(part,plain.catalog),false);
    assert.deepEqual(workspaceEditingFootprints(fp,plain.evidence).parts.C5423.pads,[]);
    assert.throws(()=>applyEdit(plain.project,edit,plain.catalog));
    assert.deepEqual(enableRegisteredDraft(base,plain.project,[],fp,"C5423"),evidence);
    assert.throws(()=>disableRegisteredDraft(project,revoked,"C5423"),/No registered/);
    const other={candidate:{lcsc:"C99999"},editableDraft:true};
    assert.deepEqual(disableRegisteredDraft({components:[],zones:[{}]},[other,...evidence],"C5423"),[other]);
    assert.throws(()=>disableRegisteredDraft(project,[other],"C99999"),/No registered/);
    assert.equal(evidence.length,1);
    assert.equal(JSON.stringify([base,project,fp]),before);
  }
});

test("retained unused registered opt-in does not block a passive-only review or route adoption",async()=>{
  const catalog=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  const pads=landReference.pads.map(p=>({...p,shape:"pill",radius:.15}));
  const fp={version:1,parts:{
    C5423:{source:"exact LCSC footprint resolver",geometryReviewed:false,pads:[],previewPads:pads},
    C17414:{source:"exact LCSC footprint resolver",pads:[
      {pin:"1",x:-1,y:0,shape:"rect",rotation:0,width:1,height:1},
      {pin:"2",x:1,y:0,shape:"rect",rotation:0,width:1,height:1}]}}};
  const pos=(x,y)=>({x,y,rotation:0});
  const original={schemaVersion:1,name:"Retained snapshot",board:{width:50,height:40},
    components:[{ref:"U1",lcsc:"C5423",pcb:pos(0,10),schematic:pos(0,10)},
      {ref:"R1",lcsc:"C17414",pcb:pos(-10,0),schematic:pos(-10,0)},
      {ref:"R2",lcsc:"C17414",pcb:pos(10,0),schematic:pos(10,0)}],
    nets:[{name:"LINK",pins:[{ref:"R1",pin:"2"},{ref:"R2",pin:"1"}]}]};
  const evidence=enableRegisteredDraft(catalog,original,[],fp,"C5423");
  const project={...original,components:original.components.filter(c=>c.ref!=="U1")};
  const doc=workspaceDocument(project,evidence);
  const before=JSON.stringify([catalog,doc,fp]);
  class NoSolver {constructor(){throw Error("direct path should not call external solver")}}
  const plan=planReferenceRoutes(catalog,doc,NoSolver,fp);
  assert.equal(plan.version,2);
  assert.equal(plan.scope,"untrusted-registered-preview-only");
  assert.equal(plan.orderReady,false);
  assert.deepEqual(plan.paths,planReferenceRoutes(catalog,project,NoSolver,fp).paths);
  const hash=o=>createHash("sha256").update(JSON.stringify(o)).digest("hex");
  const report={...plan,catalogSha256:hash(catalog),workspaceSha256:hash(doc),registeredFootprintsSha256:hash(fp)};
  assert.equal(await inspectReferenceRoutePlan(catalog,doc,report,webcrypto,fp),report);
  await assert.rejects(inspectReferenceRoutePlan(catalog,doc,{...report,scope:"untrusted-mixed-preview-only"},webcrypto,fp),/scope/);
  await assert.rejects(inspectReferenceRoutePlan(catalog,project,report,webcrypto,fp),/revision mismatch/);
  const adopted=await adoptWorkspaceRoutePlan(catalog,doc,report,webcrypto,fp,importReviewedPart);
  assert.deepEqual(adopted.evidence,evidence);
  assert.equal(adopted.project.routes.length,1);
  const review=savedWorkspaceReviewBoard(catalog,adopted,fp,importReviewedPart);
  assert.equal(review.registeredCount,2);
  assert.equal(review.routes,1);
  assert.doesNotMatch(review.source,/U1/);
  assert.equal(JSON.stringify([catalog,doc,fp]),before);
});


test("reference tree retries a failed net from original copper and preserves report order",()=>{
  const position=(x,y=0)=>({x,y,rotation:0});
  const pin=i=>({ref:"R"+i,pin:"1"});
  const project={schemaVersion:1,name:"Tree retry",board:{width:40,height:30},
    components:Array.from({length:5},(_,i)=>({ref:"R"+(i+1),lcsc:"C17414",pcb:position(i*4-8),schematic:position(i*4-8)})),
    nets:[{name:"A",pins:[pin(1),pin(2),pin(3)]},{name:"B",pins:[pin(4),pin(5)]}]};
  const footprints={parts:{C17414:{pads:[{pin:"1",x:0,y:0,shape:"rect",width:1,height:1,rotation:0}]}}};
  const points=new Map(project.components.map(c=>[c.ref+":1",{x:c.pcb.x,y:c.pcb.y,layer:"top"}]));
  const input={connections:project.nets.map(n=>({name:n.name,pointsToConnect:n.pins.map(p=>points.get(p.ref+":"+p.pin))})),
    obstacles:[],experimentalFastPaths:true};
  const before=JSON.stringify([project,input,footprints]),calls=[];
  const paths=planReferenceTreeBatch(project,input,points,footprints,null,(request,solver,deadline)=>{
    const {name}=request.connections[0];
    const prior=[...new Set(request.obstacles.flatMap(o=>o.connectedTo))];
    calls.push({name,prior,deadline});
    if(name==="B"&&prior.includes("A"))throw Error("Obstacle router: solver failed: synthetic blocked net");
    return {width:.2,waypoints:[]};
  });
  assert.deepEqual(calls.map(({name,prior})=>[name,prior]),[["A",[]],["A",["A"]],["B",["A"]],["B",[]],["A",["B"]],["A",["B","A"]]]);
  assert.deepEqual(paths.map(p=>p.net),["A","A","B"]);
  assert.ok(paths.every(p=>p.segments.length===1&&p.vias.length===0));
  assert.ok(calls.every(c=>Number.isFinite(c.deadline)));
  assert.equal(JSON.stringify([project,input,footprints]),before);
  let count=0;
  assert.throws(()=>planReferenceTreeBatch(project,input,points,footprints,null,()=>{
    count++;throw Error("invalid terminal identity");
  }),/invalid terminal identity/);
  assert.equal(count,1);
  count=0;
  assert.throws(()=>planReferenceTreeBatch(project,input,points,footprints,null,()=>{
    count++;throw Error("Obstacle router: solver failed: impossible");
  }),/routing orders failed/);
  assert.equal(count,2);
  assert.equal(JSON.stringify([project,input,footprints]),before);
});

test("reference tree crosses a top-only reservation with audited two-via escape",()=>{
  const position=(x,y)=>({x,y,rotation:0}),pin=i=>({ref:"R"+i,pin:"1"});
  const project={schemaVersion:1,name:"Tree crossing",board:{width:40,height:30},
    components:[[-12,0],[12,0],[-12,4]].map(([x,y],i)=>({ref:"R"+(i+1),lcsc:"C17414",pcb:position(x,y),schematic:position(x,y)})),
    nets:[{name:"A",pins:[pin(1),pin(2),pin(3)]}]};
  const fp={parts:{C17414:{pads:[{pin:"1",x:0,y:0,shape:"rect",width:1,height:1,rotation:0}]}}};
  const points=new Map(project.components.map(c=>[c.ref+":1",{x:c.pcb.x,y:c.pcb.y,layer:"top"}]));
  const obstacle=(x,y,w,h,connectedTo)=>({type:"rect",layers:["top"],center:{x,y},width:w,height:h,ccwRotationDegrees:0,connectedTo});
  const input={layerCount:2,minTraceWidth:.2,minCopperClearance:.22,experimentalFastPaths:true,
    bounds:{minX:-20,maxX:20,minY:-15,maxY:15},
    connections:project.nets.map(n=>({name:n.name,pointsToConnect:n.pins.map(p=>points.get(p.ref+":"+p.pin))})),
    obstacles:[obstacle(0,0,2,30,[]),...project.components.map(c=>obstacle(c.pcb.x,c.pcb.y,1,1,["A"]))]};
  const before=JSON.stringify([project,input,fp]);
  class NoSolver {constructor(){throw Error("unexpected external solver")}}
  const paths=planReferenceTreeBatch(project,input,points,fp,NoSolver);
  assert.equal(paths.length,2);
  assert.equal(paths.reduce((n,p)=>n+p.vias.length,0),2);
  assert.ok(paths.some(p=>p.segments.some(s=>s.layer==="bottom")));
  assert.ok(paths.every(p=>p.segments[0].layer==="top"&&p.segments.at(-1).layer==="top"));
  assert.equal(JSON.stringify([project,input,fp]),before);
});


import {c7836Reference} from "../site/part-reference-c7836.js";
test("all placed registered reference ICs are audited and saved pad datum drift is visible",()=>{
  const base=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  const lmPads=landReference.pads.map(p=>({...p,shape:"pill",radius:.15}));
  const schmittPads=c7836Reference.parts[0].landPattern.pads.map(p=>({...p,shape:"rect"}));
  const entry=previewPads=>({source:"exact LCSC footprint resolver",geometryReviewed:false,pads:[],previewPads});
  const fp={version:1,parts:{C5423:entry(lmPads),C7836:entry(schmittPads)}};
  const pos=(x,y)=>({x,y,rotation:0});
  const project={schemaVersion:1,name:"Mixed audit",board:{width:50,height:40},
    components:[{ref:"U1",lcsc:"C5423",pcb:pos(-10,0),schematic:pos(-10,0)},
      {ref:"U2",lcsc:"C7836",pcb:pos(10,0),schematic:pos(10,0)}],nets:[]};
  const partial={format:"pcbwb-independent-part-references",version:1,parts:[{lcsc:"C5423",pinout:independentPinReference,landPattern:landReference}]};
  const full={...partial,parts:[...partial.parts,...c7836Reference.parts]};
  const a=auditWorkspaceParts(base,project,partial,fp);
  assert.equal(a.rows.length,2);
  assert.equal(a.allNominalMatch,false);
  assert.equal(a.rows.find(r=>r.lcsc==="C7836").status,"incomplete");
  assert.deepEqual(a.rows.find(r=>r.lcsc==="C7836").missing,["pinout-reference","land-pattern-reference"]);
  assert.equal(auditWorkspaceParts(base,project,full,fp).allNominalMatch,true);
  const doc=workspaceDocument(project,enableRegisteredDraft(base,project,[],fp,"C5423"));
  const before=JSON.stringify([base,doc,full,fp]);
  const audit=footprints=>auditWorkspaceParts(base,doc,full,footprints);
  const row=r=>r.rows.find(x=>x.lcsc==="C5423");
  assert.equal(audit(fp).allNominalMatch,true);
  assert.equal(row(audit(fp)).geometrySource,"frozen-registered");
  assert.equal(row(audit(fp)).snapshotComparison,"identical");
  const shifted={...fp,parts:{...fp.parts,C5423:entry(lmPads.map(p=>({...p,x:p.x+1})))}};
  const drift=audit(shifted);
  assert.equal(row(drift).landPattern.withinExampleTolerance,true);
  assert.deepEqual(row(drift).differences,["registered-footprint-changed"]);
  assert.equal(row(drift).snapshotComparison,"different");
  assert.equal(drift.allNominalMatch,false);
  const absent=audit({version:1,parts:{C7836:fp.parts.C7836}});
  assert.equal(row(absent).snapshotComparison,"unavailable");
  assert.ok(row(absent).missing.includes("current-registered-footprint"));
  assert.equal(row(audit({...fp,parts:{...fp.parts,C5423:entry([...lmPads].reverse())}})).snapshotComparison,"identical");
  assert.equal(row(audit({...fp,parts:{...fp.parts,C5423:entry(lmPads.map(p=>({...p,radius:.1})))} })).snapshotComparison,"different");
  assert.equal(drift.orderReady,false);
  assert.equal(JSON.stringify([base,doc,full,fp]),before);
});


import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
const exactSyntheticReference={
  format:"pcbwb-exact-footprint-reference",version:1,units:"mm",lcsc:"C999999999",
  manufacturerPart:"SYNTHETIC",package:"SYNTHETIC-3",source:"https://example.invalid/drawing",
  drawing:"Synthetic geometry for regression only",datum:"body center, top view, +Y up",
  pads:[{pin:"3",x:1.2,y:0,width:1,height:.5,rotation:90,shape:"pill",radius:.2},
    {pin:"1",x:-1.2,y:.5,width:.9,height:.6,rotation:0,shape:"rect"},
    {pin:"2",x:-1.2,y:-.5,width:.9,height:.6,rotation:0,shape:"rect"}]
};
const exactSyntheticPreview=(r=exactSyntheticReference)=>({
  format:"pcbwb-draft-footprint-preview",version:1,scope:"reference-only",orderReady:false,geometryReviewed:false,
  source:"exact LCSC footprint resolver",lcsc:r.lcsc,manufacturerPart:r.manufacturerPart,package:r.package,
  pinCount:r.pads.length,pads:[],previewPads:r.pads.map(p=>({...p}))
});
test("independent exact footprint: source-only, ordered pads and KiCad coordinates",()=>{
  const before=JSON.stringify(exactSyntheticReference);
  const c=createIndependentFootprintCandidate(exactSyntheticReference);
  assert.equal(c.moduleName,"PCBWB_REVIEW_C999999999");
  assert.deepEqual(c.pads.map(p=>p.pin),["1","2","3"]);
  assert.ok(c.moduleText.includes('(pad "1" smd rect (at -1.2 -0.5 0)'));
  assert.ok(c.moduleText.includes('(pad "3" smd roundrect (at 1.2 0 90)'));
  assert.ok(c.moduleText.includes("(roundrect_rratio 0.4)"));
  assert.equal(c.comparison,null);
  assert.equal(c.orderReady,false);
  assert.equal(c.sourceAuthenticated,false);
  assert.equal(c.geometryReviewed,false);
  assert.equal(c.maskPasteReviewed,false);
  assert.equal(JSON.stringify(exactSyntheticReference),before);
});
test("independent exact footprint: comparison does not align or infer shape",()=>{
  const preview=exactSyntheticPreview();
  preview.previewPads.reverse();
  assert.equal(createIndependentFootprintCandidate(exactSyntheticReference,preview).comparison.exactGeometryMatch,true);
  preview.previewPads.find(p=>p.pin==="1").x=-1.1;
  const p=preview.previewPads.find(p=>p.pin==="3");p.radius=.15;p.rotation=0;
  const c=createIndependentFootprintCandidate(exactSyntheticReference,preview);
  assert.equal(c.comparison.exactGeometryMatch,false);
  assert.deepEqual(c.comparison.differences,[{pin:"1",fields:["x"]},{pin:"3",fields:["rotation","radius"]}]);
  assert.equal(c.comparison.physicalDatumAuthenticated,false);
});
test("independent exact footprint: fail closed on missing provenance or ambiguous geometry",()=>{
  for(const patch of [{datum:""},{source:"http://example.invalid"},{orderReady:true},{lcsc:"../bad"},
    {pads:exactSyntheticReference.pads.map(({shape,...p})=>p)},
    {pads:[exactSyntheticReference.pads[0],exactSyntheticReference.pads[0]]},
    {pads:exactSyntheticReference.pads.map(p=>({...p,x:0,y:0}))},
    {pads:exactSyntheticReference.pads.map(p=>({...p,width:0}))},
    {pads:exactSyntheticReference.pads.map(p=>({...p,rotation:0.0000001}))},
    {pads:exactSyntheticReference.pads.map(p=>p.shape==="pill"?{...p,radius:.4}:p)}])
    assert.throws(()=>createIndependentFootprintCandidate({...exactSyntheticReference,...patch}),/Independent footprint candidate/);
  for(const patch of [{lcsc:"C123"},{pinCount:4},{geometryReviewed:true},{previewPads:exactSyntheticReference.pads.slice(1)}])
    assert.throws(()=>createIndependentFootprintCandidate(exactSyntheticReference,{...exactSyntheticPreview(),...patch}),/Independent footprint candidate/);
});
test("independent exact footprint: 8-pin arbitrary datum and normalized rectangle rotation",()=>{
  const r={...exactSyntheticReference,lcsc:"C999999998",pads:Array.from({length:8},(_,i)=>({
    pin:String(i+1),x:i<4?-2:2,y:Number(((i%4)*1.27+.5).toFixed(6)),width:1.4,height:.6,rotation:-90,shape:"rotated_rect"
  }))};
  const preview=exactSyntheticPreview(r);preview.previewPads.forEach(p=>{p.shape="rect";p.rotation=270;});
  const c=createIndependentFootprintCandidate(r,preview);
  assert.equal(c.pads.length,8);
  assert.equal(c.comparison.exactGeometryMatch,true);
  assert.ok(c.moduleText.includes('(pad "8" smd rect (at 2 -4.31 270)'));
});

import {enableIndependentRegisteredDraft,enableIndependentRegisteredDraftBatch,INDEPENDENT_PREVIEW_SOURCE} from "../site/draft-workspace.js";

test("independent manufacturer reference selection survives routed workspace reload without promotion",()=>{
  const base=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  const refs=JSON.parse(readFileSync(new URL("./fixtures/ti-independent-land-patterns.json",import.meta.url),"utf8"));
  const pos=(x,y)=>({x,y,rotation:0});
  for(const reference of refs){
    const id=reference.lcsc,part=base.parts.find(p=>p.lcsc===id);
    const project={schemaVersion:1,name:"Independent reference",board:{width:50,height:40},
      components:[{ref:"U1",lcsc:id,pcb:pos(-10,0),schematic:pos(-10,0)},
        {ref:"U2",lcsc:id,pcb:pos(10,0),schematic:pos(10,0)}],
      nets:[{name:"LINK",pins:[{ref:"U1",pin:"1"},{ref:"U2",pin:"1"}]}]};
    const before=JSON.stringify([base,project,reference]);
    const evidence=enableIndependentRegisteredDraft(base,project,[],reference);
    const resolved=resolveWorkspace(base,workspaceDocument(project,evidence),importReviewedPart);
    const preview=evidence[0].preview;
    assert.equal(preview.source,INDEPENDENT_PREVIEW_SOURCE);
    assert.deepEqual(preview.independentReference,reference);
    assert.equal(canDraftRoute(part),false);
    assert.equal(canEditDraftRoute(part,resolved.catalog),true);
    assert.equal(canEditDraftRoute(part,base),false);
    const fp=workspaceEditingFootprints(null,evidence);
    assert.deepEqual(fp.parts[id].pads,createIndependentFootprintCandidate(reference).pads);
    assert.deepEqual(workspaceFootprints(null,evidence).parts[id].pads,[]);
    const edit={type:"add-route",from:{ref:"U1",pin:"1"},to:{ref:"U2",pin:"1"},width:.2,waypoints:[]};
    const routed=applyEdit(resolved.project,edit,resolved.catalog);
    const saved=JSON.parse(JSON.stringify(workspaceDocument(routed,evidence)));
    const reload=resolveWorkspace(base,saved,importReviewedPart);
    assert.deepEqual(reload.project,routed);
    const copper=routeCopper(reload.project,workspaceEditingFootprints(null,reload.evidence),routed.routes[0]);
    assert.equal(copper.segments[0].from.x,-10+preview.previewPads[0].x);
    assert.equal(copper.segments[0].from.y,preview.previewPads[0].y);
    const review=savedWorkspaceReviewBoard(base,saved,null,importReviewedPart);
    assert.equal(review.routes,1);
    assert.match(review.source,/roundrect/);
    assert.equal(inspectProject(routed,resolved.catalog).orderReady,false);
    assert.throws(()=>resolveWorkspace(base,routed,importReviewedPart));
    assert.throws(()=>enableIndependentRegisteredDraft(base,routed,[],reference),/copper-free/);
    assert.throws(()=>enableIndependentRegisteredDraft(base,{...project,zones:[{}]},[],reference),/copper-free/);
    assert.throws(()=>enableIndependentRegisteredDraft(base,project,evidence,reference),/already enabled/);
    assert.throws(()=>enableIndependentRegisteredDraft(base,project,[],{...reference,package:"wrong"}),/identity/);
    assert.throws(()=>disableRegisteredDraft(routed,evidence,id),/Delete copper/);
    assert.deepEqual(disableRegisteredDraft(project,evidence,id),[]);
    const tampered=structuredClone(saved);
    tampered.evidence[0].preview.previewPads[0].x+=.1;
    assert.throws(()=>resolveWorkspace(base,tampered,importReviewedPart),/Invalid reference-only/);
    const audit=auditWorkspaceParts(base,saved,{format:"pcbwb-independent-part-references",version:1,parts:[]});
    assert.equal(audit.rows[0].geometrySource,"independent-review");
    assert.ok(audit.rows[0].missing.includes("independent-geometry-qualification"));
    assert.equal(audit.allNominalMatch,false);
    assert.equal(JSON.stringify([base,project,reference]),before);
  }
});

test("independent reference batch is atomic and reloads both manufacturer geometries",()=>{
  const base=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  const refs=JSON.parse(readFileSync(new URL("./fixtures/ti-independent-land-patterns.json",import.meta.url),"utf8"));
  const pos=(x,y)=>({x,y,rotation:0});
  const project={schemaVersion:1,name:"Independent batch",board:{width:50,height:40},
    components:refs.map((r,i)=>({ref:"U"+(i+1),lcsc:r.lcsc,pcb:pos(-10+i*20,0),schematic:pos(-10+i*20,0)})),nets:[]};
  const evidence=[],before=JSON.stringify([base,project,evidence,refs]);
  const selected=enableIndependentRegisteredDraftBatch(base,project,evidence,refs);
  assert.deepEqual(selected,refs.reduce((e,r)=>enableIndependentRegisteredDraft(base,project,e,r),[]));
  assert.deepEqual(resolveWorkspace(base,workspaceDocument(project,selected),importReviewedPart).evidence,selected);
  assert.deepEqual(selected.map(e=>e.preview.previewPads.length),refs.map(r=>r.pads.length));
  for(const bad of [[],[refs[0],refs[0]],[refs[0],{...refs[1],package:"wrong"}],[refs[0],null]])
    assert.throws(()=>enableIndependentRegisteredDraftBatch(base,project,evidence,bad));
  assert.equal(JSON.stringify([base,project,evidence,refs]),before);
});

test("explicit nonpolar passive manufacturer reference preserves review-only evidence",()=>{
  const base=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  const reference=JSON.parse(readFileSync(new URL("./fixtures/uniroyal-independent-land-pattern.json",import.meta.url),"utf8"));
  const part=base.parts.find(p=>p.lcsc===reference.lcsc);
  const pos=(x,y)=>({x,y,rotation:0});
  const project={schemaVersion:1,name:"Independent passive",board:{width:40,height:20},
    components:[{ref:"R1",lcsc:part.lcsc,pcb:pos(-5,0),schematic:pos(-5,0)},
      {ref:"R2",lcsc:part.lcsc,pcb:pos(5,0),schematic:pos(5,0)}],
    nets:[{name:"LINK",pins:[{ref:"R1",pin:"2"},{ref:"R2",pin:"1"}]}]};
  const original=JSON.stringify([base,project,reference]);
  const evidence=enableIndependentRegisteredDraft(base,project,[],reference);
  assert.equal(evidence[0].candidate.pinCount,2);
  assert.equal(evidence[0].candidate.pins,null);
  assert.equal(evidence[0].preview.source,INDEPENDENT_PREVIEW_SOURCE);
  const resolved=resolveWorkspace(base,workspaceDocument(project,evidence),importReviewedPart);
  const routed=applyEdit(resolved.project,{type:"add-route",from:{ref:"R1",pin:"2"},to:{ref:"R2",pin:"1"},width:.2,waypoints:[]},resolved.catalog);
  const saved=JSON.parse(JSON.stringify(workspaceDocument(routed,evidence)));
  assert.deepEqual(resolveWorkspace(base,saved,importReviewedPart).project,routed);
  assert.deepEqual(workspaceFootprints(null,evidence).parts[part.lcsc].pads,[]);
  assert.deepEqual(workspaceEditingFootprints(null,evidence).parts[part.lcsc].pads,createIndependentFootprintCandidate(reference).pads);
  assert.equal(inspectProject(routed,resolved.catalog).orderReady,false);
  assert.throws(()=>enableIndependentRegisteredDraft(base,routed,[],reference),/copper-free/);
  assert.throws(()=>disableRegisteredDraft(routed,evidence,part.lcsc),/Delete copper/);
  assert.throws(()=>enableRegisteredDraft(base,project,[],null,part.lcsc),/not eligible/);
  const forged=structuredClone(saved);forged.evidence[0].preview.source="exact LCSC footprint resolver";delete forged.evidence[0].preview.independentReference;
  assert.throws(()=>resolveWorkspace(base,forged,importReviewedPart),/not eligible/);
  const changed=structuredClone(saved);changed.evidence[0].preview.previewPads[0].x+=.1;
  assert.throws(()=>resolveWorkspace(base,changed,importReviewedPart));
  assert.deepEqual(disableRegisteredDraft(project,evidence,part.lcsc),[]);
  assert.equal(JSON.stringify([base,project,reference]),original);
});

test("already routable MOSFET can freeze independent review geometry without fabrication admission",async()=>{
  const base=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  const reference=JSON.parse(readFileSync(new URL("../site/reference-c65189.json",import.meta.url),"utf8"));
  const part=base.parts.find(p=>p.lcsc===reference.lcsc);
  const pos=(x,y)=>({x,y,rotation:0});
  const project={schemaVersion:1,name:"Independent MOSFET",board:{width:40,height:20},
    components:[{ref:"Q1",lcsc:part.lcsc,pcb:pos(-5,0),schematic:pos(-5,0)},
      {ref:"Q2",lcsc:part.lcsc,pcb:pos(5,0),schematic:pos(5,0)}],
    nets:[{name:"LINK",pins:[{ref:"Q1",pin:"2"},{ref:"Q2",pin:"1"}]}]};
  const before=JSON.stringify([base,project,reference]);
  assert.equal(canDraftRoute(part),true);
  const evidence=enableIndependentRegisteredDraft(base,project,[],reference);
  assert.deepEqual(evidence[0].candidate.pins,{"1":"G","2":"S","3":"D"});
  assert.equal(evidence[0].preview.source,INDEPENDENT_PREVIEW_SOURCE);
  assert.equal(evidence[0].preview.orderReady,false);
  assert.equal(evidence[0].preview.geometryReviewed,false);
  const resolved=resolveWorkspace(base,workspaceDocument(project,evidence),importReviewedPart);
  const routed=applyEdit(resolved.project,{type:"add-route",from:{ref:"Q1",pin:"2"},to:{ref:"Q2",pin:"1"},width:.2,waypoints:[]},resolved.catalog);
  const saved=JSON.parse(JSON.stringify(workspaceDocument(routed,evidence)));
  assert.deepEqual(resolveWorkspace(base,saved,importReviewedPart).project,routed);
  assert.deepEqual(workspaceFootprints(null,evidence).parts[part.lcsc].pads,[]);
  assert.equal(workspaceEditingFootprints(null,evidence).parts[part.lcsc].localDraftOnly,true);
  assert.equal(inspectProject(routed,resolved.catalog).orderReady,false);
  assert.throws(()=>enableRegisteredDraft(base,project,[],null,part.lcsc),/not eligible/);
  assert.throws(()=>enableIndependentRegisteredDraft(base,routed,[],reference),/copper-free/);
  assert.throws(()=>enableIndependentRegisteredDraft(base,project,[],{...reference,package:"wrong"}),/identity/);
  const promoted={...base,parts:base.parts.map(p=>p===part?{...p,geometryReviewed:true}:p)};
  assert.throws(()=>enableIndependentRegisteredDraft(promoted,project,[],reference),/not eligible/);
  const forged=structuredClone(saved);forged.evidence[0].preview.source="exact LCSC footprint resolver";delete forged.evidence[0].preview.independentReference;
  assert.throws(()=>resolveWorkspace(base,forged,importReviewedPart),/not eligible/);
  const changed=structuredClone(saved);changed.evidence[0].preview.previewPads[0].x+=.1;
  assert.throws(()=>resolveWorkspace(base,changed,importReviewedPart));
  await assert.rejects(()=>qualifiedWorkspaceProject(base,saved,()=>{throw Error("must not fetch live pads")}),/explicit editable reference evidence required/);
  assert.equal(JSON.stringify([base,project,reference]),before);
});

test("ambiguous external observation cannot become a local draft even with a valid candidate",()=>{
 const before=JSON.stringify([base,candidate]);
 const [conflict]=searchResults({components:[
   {lcsc:5423,mfr:"LM358DR",package:"SOIC-8"},
   {lcsc:"C5423",mfr:"LM358DR",package:"DIP-8"}
 ]},"C5423",base);
 const rejected=partReviewRequest(conflict,"C5423","2026-12-25T05:33:00.000Z");
 assert.equal(rejected.reason,"ambiguous-external-identity");
 assert.throws(()=>importReviewedPart(base,rejected,candidate),/unregistered review request/);
 assert.equal(JSON.stringify([base,candidate]),before);
});
