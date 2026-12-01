import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { partReviewRequest, searchResults } from "../site/live-part-search.js";
import { importReviewedPart } from "../library/reviewed-part-import.js";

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
