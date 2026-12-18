import test from "node:test";
import assert from "node:assert/strict";
import {validateTemplate,editTemplate,prefillTemplate,restoreCommonCorrections,collectCommonVariant,restoreCommonVariant} from "../site/assembly-evidence-model.js";
const row={"ref":"R1","lcsc":"C123","manufacturerPart":"TEST","package":"TEST-PACKAGE","side":"Top","offsetXmm":null,"offsetYmm":null,"angleOffsetDeg":null,"datumSource":null,"orientationSource":null};
const doc={"format":"pcbwb-independent-assembly-correction-input","version":1,"revisionSha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","boardSha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","reviewManifestSha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","placements":[{"ref":"R1","lcsc":"C123","manufacturerPart":"TEST","package":"TEST-PACKAGE","side":"Top","offsetXmm":null,"offsetYmm":null,"angleOffsetDeg":null,"datumSource":null,"orientationSource":null},{"ref":"R2","lcsc":"C123","manufacturerPart":"TEST","package":"TEST-PACKAGE","side":"Top","offsetXmm":null,"offsetYmm":null,"angleOffsetDeg":null,"datumSource":null,"orientationSource":null}]};
const anchor={"format":"pcbwb-independent-review-anchor-audit","version":1,"scope":"model-anchor-and-angle-only-not-jlcpcb-cpl","revisionSha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","boardSha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","reviewManifestSha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","footprintsSha256":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd","orderReady":false,"sourceAuthenticated":false,"drcRerun":false,"centroidVerified":false,"rotationVerified":false,"assemblyVerified":false,"anchorParity":true,"modelAngleParity":true,"reviewPartsPlacementParity":true};
const entry={"lcsc":"C123","manufacturerPart":"TEST","package":"TEST-PACKAGE","side":"Top","offsetXmm":0,"offsetYmm":1,"angleOffsetDeg":-90,"datumSource":"Synthetic test","orientationSource":"Synthetic test"};
const catalog={"format":"pcbwb-detached-assembly-evidence-catalog","version":1,"footprintsSha256":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd","entries":[{"lcsc":"C123","manufacturerPart":"TEST","package":"TEST-PACKAGE","side":"Top","offsetXmm":0,"offsetYmm":1,"angleOffsetDeg":-90,"datumSource":"Synthetic test","orientationSource":"Synthetic test"}]};
test("assembly evidence: partial accepted",()=>assert.ok((()=>validateTemplate(doc).placements.length===2)()));
test("assembly evidence: complete rejects blanks",()=>assert.throws(()=>validateTemplate(doc,true)));
test("assembly evidence: zero retained and no mutation",()=>assert.ok((()=>editTemplate(doc,"R1","offsetXmm",0).placements[0].offsetXmm===0&&doc.placements[0].offsetXmm===null)()));
test("assembly evidence: identity edit rejected",()=>assert.throws(()=>editTemplate(doc,"R1","lcsc","C456")));
test("assembly evidence: number string rejected",()=>assert.throws(()=>editTemplate(doc,"R1","offsetXmm","0")));
test("assembly evidence: range rejected",()=>assert.throws(()=>editTemplate(doc,"R1","angleOffsetDeg",361)));
test("assembly evidence: duplicate ref rejected",()=>assert.throws(()=>validateTemplate({...doc,placements:[row,row]})));
test("assembly evidence: extra flag rejected",()=>assert.throws(()=>validateTemplate({...doc,orderReady:true})));
test("assembly evidence: matching catalog fills both",()=>assert.ok((()=>{let v=prefillTemplate(doc,anchor,catalog);return v.filled===2&&validateTemplate(v.document,true).placements[1].angleOffsetDeg===-90&&doc.placements[0].offsetXmm===null})()));
test("assembly evidence: stale anchor rejected",()=>assert.throws(()=>prefillTemplate(doc,{...anchor,boardSha256:"e".repeat(64)},catalog)));
test("assembly evidence: snapshot mismatch rejected",()=>assert.throws(()=>prefillTemplate(doc,anchor,{...catalog,footprintsSha256:"e".repeat(64)})));
test("assembly evidence: duplicate identity rejected",()=>assert.throws(()=>prefillTemplate(doc,anchor,{...catalog,entries:[entry,entry]})));
test("assembly evidence: conflict rejected",()=>assert.throws(()=>prefillTemplate(editTemplate(doc,"R1","offsetXmm",2),anchor,catalog)));
test("assembly evidence: unmatched remains blank",()=>assert.ok((()=>prefillTemplate(doc,anchor,{...catalog,entries:[{...entry,lcsc:"C456"}]}).document.placements[0].offsetXmm===null)()));
test("assembly evidence: false approval rejected",()=>assert.throws(()=>prefillTemplate(doc,{...anchor,orderReady:true},catalog)));
test("assembly evidence: invalid unused catalog entry rejected",()=>assert.throws(()=>prefillTemplate(doc,anchor,{...catalog,entries:[entry,{...entry,lcsc:"C456",datumSource:""}]})));

const common=()=>({...structuredClone(doc),format:"pcbwb-common-artwork-assembly-correction-input"});
test("common correction restore: reordered partial input keeps zero, negative and null",()=>{
 const template=common(),saved=common();
 Object.assign(saved.placements[0],{offsetXmm:0,offsetYmm:-.25,datumSource:"Synthetic test datum"});
 saved.placements.reverse();
 const result=restoreCommonCorrections(template,saved);
 assert.deepEqual(result.placements[0],{...template.placements[0],offsetXmm:0,offsetYmm:-.25,datumSource:"Synthetic test datum"});
 assert.deepEqual(template,common());
 assert.equal(saved.placements[0].ref,"R2");
});
test("common correction restore: all three snapshot hashes must match",()=>{
 for(const key of ["revisionSha256","boardSha256","reviewManifestSha256"]){
  const saved=common();saved[key]="f".repeat(64);assert.throws(()=>restoreCommonCorrections(common(),saved));
 }
});
test("common correction restore: immutable identities and reference coverage",()=>{
 for(const [key,value] of [["ref","R3"],["lcsc","C456"],["manufacturerPart","OTHER"],["package","OTHER"],["side","Bottom"]]){
  const saved=common();saved.placements[0][key]=value;assert.throws(()=>restoreCommonCorrections(common(),saved));
 }
 const saved=common();saved.placements[1]=saved.placements[0];assert.throws(()=>restoreCommonCorrections(common(),saved));
 assert.throws(()=>restoreCommonCorrections(common(),{...common(),placements:[row]}));
});
test("common correction restore: malformed values, flags and wrong format rejected",()=>{
 for(const [key,value] of [["offsetXmm",101],["angleOffsetDeg","0"],["datumSource",""]]){
  const saved=common();saved.placements[0][key]=value;assert.throws(()=>restoreCommonCorrections(common(),saved));
 }
 assert.throws(()=>restoreCommonCorrections(common(),{...common(),orderReady:true}));
 assert.throws(()=>restoreCommonCorrections(common(),doc));
});

test("common DNP: export exact snapshot and deterministic exclusion order",()=>{
 const template=common();template.placements.push({...row,ref:"J1"});
 const original=structuredClone(template),refs=["R2","J1"];
 assert.deepEqual(collectCommonVariant(template,refs),{
  format:"pcbwb-common-artwork-assembly-variant-input",version:1,
  revisionSha256:template.revisionSha256,boardSha256:template.boardSha256,
  reviewManifestSha256:template.reviewManifestSha256,excludedRefs:["J1","R2"]});
 assert.deepEqual(template,original);assert.deepEqual(refs,["R2","J1"]);
});
test("common DNP: reject empty, all, duplicate, unknown and case mismatch",()=>{
 for(const refs of [[],["R1","R2"],["R1","R1"],["R3"],["r1"],[1],null])
  assert.throws(()=>collectCommonVariant(common(),refs));
});
test("common DNP: reject malformed or foreign templates",()=>{
 for(const template of [doc,{...common(),boardSha256:"bad"},
   {...common(),placements:[row,{...row,ref:"r1"}]},{...common(),orderReady:true}])
  assert.throws(()=>collectCommonVariant(template,["R1"]));
});

test("common DNP restore: exact snapshot canonicalizes selection and does not mutate",()=>{
 const template=common();template.placements.push({...row,ref:"J1"});
 const saved=collectCommonVariant(template,["R2","J1"]);saved.excludedRefs.reverse();
 const before=JSON.stringify([template,saved]);
 assert.deepEqual(restoreCommonVariant(template,saved),{
  selection:collectCommonVariant(template,["J1","R2"]),rebound:false});
 assert.equal(JSON.stringify([template,saved]),before);
});
test("common DNP restore: manifest rebinding needs explicit permission and identical PCB and revision",()=>{
 const template=common(),saved=collectCommonVariant(template,["R1"]);
 const fresh={...template,reviewManifestSha256:"d".repeat(64)};
 assert.throws(()=>restoreCommonVariant(fresh,saved));
 assert.deepEqual(restoreCommonVariant(fresh,saved,true),{
  selection:collectCommonVariant(fresh,["R1"]),rebound:true});
 for(const key of ["revisionSha256","boardSha256"])
  assert.throws(()=>restoreCommonVariant({...fresh,[key]:"e".repeat(64)},saved,true));
 assert.throws(()=>restoreCommonVariant(fresh,saved,"true"));
});
test("common DNP restore: malformed shape, hashes, flags and stale references rejected",()=>{
 const template=common(),saved=collectCommonVariant(template,["R1"]);
 for(const invalid of [null,{...saved,version:2},{...saved,format:"other"},
  {...saved,orderReady:true},{...saved,reviewManifestSha256:"bad"},
  ...[[],["R1","R2"],["R1","R1"],["R3"],["r1"],[1]].map(excludedRefs=>({...saved,excludedRefs}))])
  assert.throws(()=>restoreCommonVariant(template,invalid,true));
});
