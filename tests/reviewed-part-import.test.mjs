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

import {resolveWorkspace,workspaceDocument,workspaceFootprints} from "../site/draft-workspace.js";
import {createProject,applyEdit,canDraftRoute} from "../site/project-model.js";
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
