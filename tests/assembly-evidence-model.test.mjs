import test from "node:test";
import assert from "node:assert/strict";
import {validateTemplate,editTemplate,prefillTemplate,restoreCommonCorrections,collectCommonVariant,restoreCommonVariant,commonVariantStorageKey,readCommonNamedVariants,editCommonNamedVariants,exportCommonNamedVariants,mergeCommonNamedVariants,createCommonVariantProject,readCommonVariantProject,mergeCommonVariantProject} from "../site/assembly-evidence-model.js";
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

test("named DNP archive: save two independent choices, restore and delete without mutation",()=>{
 const t=common(),before=JSON.stringify(t);
 const first=editCommonNamedVariants(t,null,"A",["R1"]);
 const both=editCommonNamedVariants(t,first,"B",["R2"]);
 assert.deepEqual(readCommonNamedVariants(t,both).map(e=>[e.name,e.selection.excludedRefs]),[["A",["R1"]],["B",["R2"]]]);
 assert.deepEqual(readCommonNamedVariants(t,first).map(e=>e.name),["A"]);
 assert.deepEqual(readCommonNamedVariants(t,editCommonNamedVariants(t,both,"A",null)).map(e=>e.name),["B"]);
 assert.equal(JSON.stringify(t),before);
});
test("named DNP archive: stable key across manifest only; explicit restore still required",()=>{
 const t=common(),fresh={...t,reviewManifestSha256:"d".repeat(64)};
 const raw=editCommonNamedVariants(t,null,"A",["R1"]);
 assert.equal(commonVariantStorageKey(t),commonVariantStorageKey(fresh));
 const saved=readCommonNamedVariants(fresh,raw)[0].selection;
 assert.equal(saved.reviewManifestSha256,t.reviewManifestSha256);
 assert.throws(()=>restoreCommonVariant(fresh,saved));
 assert.equal(restoreCommonVariant(fresh,saved,true).selection.reviewManifestSha256,fresh.reviewManifestSha256);
 for(const k of ["revisionSha256","boardSha256"]){
  const changed={...t,[k]:"e".repeat(64)};
  assert.ok(commonVariantStorageKey(changed)!==commonVariantStorageKey(t));
  assert.throws(()=>readCommonNamedVariants(changed,raw));
 }
});
test("named DNP archive: reject corrupt, duplicate and promoted entries without overwriting",()=>{
 const t=common(),raw=editCommonNamedVariants(t,null,"A",["R1"]);
 for(const name of [""," A","A ","a".repeat(81),"A\n","A"])
  assert.throws(()=>editCommonNamedVariants(t,raw,name,["R2"]));
 assert.throws(()=>editCommonNamedVariants(t,raw,"absent",null));
 for(const value of ["{","null","x".repeat(500001)])assert.throws(()=>readCommonNamedVariants(t,value));
 const d=JSON.parse(raw);
 assert.throws(()=>readCommonNamedVariants(t,JSON.stringify({...d,entries:[...d.entries,...d.entries]})));
 assert.throws(()=>readCommonNamedVariants(t,JSON.stringify({...d,orderReady:true})));
 d.entries[0].selection.orderReady=true;
 assert.throws(()=>readCommonNamedVariants(t,JSON.stringify(d)));
 assert.deepEqual(readCommonNamedVariants(t,raw).map(e=>e.name),["A"]);
});
test("named DNP archive: bounded capacity and empty archive",()=>{
 const t=common();let raw=null;
 assert.deepEqual(readCommonNamedVariants(t,raw),[]);
 for(let i=0;i<20;i++)raw=editCommonNamedVariants(t,raw,"variant "+i,["R1"]);
 assert.equal(readCommonNamedVariants(t,raw).length,20);
 assert.throws(()=>editCommonNamedVariants(t,raw,"overflow",["R2"]));
 assert.throws(()=>editCommonNamedVariants(t,raw,"all",["R1","R2"]));
});


test("portable named DNP archive: round trip and additive import preserve original manifest",()=>{
 const t=common(),fresh={...t,reviewManifestSha256:"d".repeat(64)};
 const raw=editCommonNamedVariants(t,null,"A",["R1"]);
 const exported=exportCommonNamedVariants(t,raw);
 const local=editCommonNamedVariants(fresh,null,"B",["R2"]);
 const merged=mergeCommonNamedVariants(fresh,local,exported);
 const entries=readCommonNamedVariants(fresh,merged);
 assert.deepEqual(entries.map(e=>e.name),["B","A"]);
 assert.equal(entries[1].selection.reviewManifestSha256,t.reviewManifestSha256);
 assert.throws(()=>restoreCommonVariant(fresh,entries[1].selection));
 assert.equal(restoreCommonVariant(fresh,entries[1].selection,true).rebound,true);
 assert.deepEqual(readCommonNamedVariants(fresh,local).map(e=>e.name),["B"]);
 assert.equal(mergeCommonNamedVariants(t,null,exported),exported);
});
test("portable named DNP archive: conflict or invalid entry rejects entire import",()=>{
 const t=common(),local=editCommonNamedVariants(t,null,"A",["R1"]);
 const incoming=editCommonNamedVariants(t,editCommonNamedVariants(t,null,"B",["R2"]),"A",["R2"]);
 assert.throws(()=>mergeCommonNamedVariants(t,local,incoming));
 const bad=JSON.parse(incoming);bad.entries[1].selection.orderReady=true;
 assert.throws(()=>mergeCommonNamedVariants(t,null,JSON.stringify(bad)));
 for(const key of ["boardSha256","revisionSha256"])
   assert.throws(()=>mergeCommonNamedVariants({...t,[key]:"e".repeat(64)},null,local));
 assert.deepEqual(readCommonNamedVariants(t,local).map(e=>e.name),["A"]);
});
test("portable named DNP archive: empty, malformed and aggregate limit rejected",()=>{
 const t=common();let local=null;
 const raw=editCommonNamedVariants(t,null,"A",["R1"]);
 const empty=editCommonNamedVariants(t,raw,"A",null);
 assert.throws(()=>exportCommonNamedVariants(t,empty));
 for(const bad of [null,empty,"{","x".repeat(500001)])
   assert.throws(()=>mergeCommonNamedVariants(t,null,bad));
 for(let i=0;i<20;i++)local=editCommonNamedVariants(t,local,"local "+i,["R1"]);
 assert.throws(()=>mergeCommonNamedVariants(t,local,raw));
 assert.equal(readCommonNamedVariants(t,local).length,20);
});

const projectFixture=(schemaVersion=3)=>({project:{schemaVersion,components:[{ref:"R1"},{ref:"R2"}],board:{width:30,height:20}}});
test("portable project: two and four layer round trips keep exact design and source manifest",()=>{
 for(const schemaVersion of [3,4]){
  const d=projectFixture(schemaVersion),t=common(),fresh={...t,reviewManifestSha256:"d".repeat(64)};
  const raw=editCommonNamedVariants(t,null,"A",["R1"]);
  const envelope=createCommonVariantProject(d,t,raw),p=readCommonVariantProject(envelope);
  assert.deepEqual(p.document,d);
  assert.equal(p.documentJson,JSON.stringify(d));
  assert.equal(p.archiveJson,raw);
  const merged=mergeCommonVariantProject(d,fresh,editCommonNamedVariants(fresh,null,"B",["R2"]),envelope);
  const entries=readCommonNamedVariants(fresh,merged);
  assert.deepEqual(entries.map(e=>e.name),["B","A"]);
  assert.equal(entries[1].selection.reviewManifestSha256,t.reviewManifestSha256);
  assert.throws(()=>restoreCommonVariant(fresh,entries[1].selection));
  assert.equal(restoreCommonVariant(fresh,entries[1].selection,true).rebound,true);
 }
});
test("portable project: reject changed design, revision, PCB and duplicate names",()=>{
 const d=projectFixture(),t=common(),raw=editCommonNamedVariants(t,null,"A",["R1"]);
 const envelope=createCommonVariantProject(d,t,raw);
 assert.throws(()=>mergeCommonVariantProject({...d,project:{...d.project,board:{width:31,height:20}}},t,null,envelope));
 for(const key of ["revisionSha256","boardSha256"])
  assert.throws(()=>mergeCommonVariantProject(d,{...t,[key]:"f".repeat(64)},null,envelope));
 assert.throws(()=>mergeCommonVariantProject(d,t,raw,envelope));
 assert.deepEqual(readCommonNamedVariants(t,raw).map(e=>e.name),["A"]);
});
test("portable project: malformed archives and foreign refs rejected before opening",()=>{
 const d=projectFixture(),t=common(),raw=editCommonNamedVariants(t,null,"A",["R1"]);
 const envelope=JSON.parse(createCommonVariantProject(d,t,raw));
 for(const bad of [{...envelope,orderReady:true},{...envelope,version:2},
  {...envelope,revisionSha256:"e".repeat(64)},{...envelope,documentJson:"{}"},
  {...envelope,documentJson:JSON.stringify({project:{schemaVersion:3,components:[{ref:"R2"},{ref:"R3"}]}})},
  {...envelope,archiveJson:"{}"},{...envelope,archiveJson:JSON.stringify({...JSON.parse(raw),entries:[]})}]){
  assert.throws(()=>readCommonVariantProject(JSON.stringify(bad)));
 }
 const archive=JSON.parse(raw);archive.entries[0].selection.orderReady=true;
 assert.throws(()=>readCommonVariantProject(JSON.stringify({...envelope,archiveJson:JSON.stringify(archive)})));
 assert.throws(()=>createCommonVariantProject(d,t,null));
 assert.throws(()=>readCommonVariantProject("x".repeat(4000001)));
});


import {shapedEvidenceTemplate,shapedEvidenceReview} from "../site/shaped-assembly-evidence.js";
test("shaped assembly evidence requires exact source identity and explicit supplier/offset evidence",()=>{
 for(const filledZone of [false,true])for(const angle of [0,90,180,270]){
  const binding={designSha256:"1".repeat(64),boardSha256:"2".repeat(64),manifestSha256:"3".repeat(64),
    partsSha256:"4".repeat(64),placementSha256:"5".repeat(64),bareBoardSha256:filledZone?"6".repeat(64):null,filledZone};
  const model={version:filledZone?2:1,components:[
    {ref:"J1",reference:{format:"pcbwb-shaped-tht-reference",manufacturerPart:"SYNTHETIC J",package:"TEST J"},pcb:{x:-2,y:3,rotation:angle}},
    {ref:"R1",reference:{format:"pcbwb-exact-footprint-reference",lcsc:"C123",manufacturerPart:"SYNTHETIC R",package:"TEST R"},pcb:{x:5,y:-4,rotation:angle}}
  ]};
  const positions=model.components.map(c=>({ref:c.ref,side:"Top",modelXmm:c.pcb.x,modelYmm:c.pcb.y,
    modelRotationDeg:angle,kiCadXmm:100+c.pcb.x,kiCadYmm:c.pcb.y-100,kiCadRotationDeg:angle}));
  const t=shapedEvidenceTemplate(model,binding),original=JSON.stringify(t);
  assert.equal(t.placements[0].declaredLcsc,null);
  assert.equal(t.placements[1].declaredLcsc,"C123");
  assert.ok(t.placements.every(p=>p.supplierLcsc===null&&p.offsetXmm===null&&p.datumSource===null));
  assert.throws(()=>shapedEvidenceReview(model,binding,positions,t));
  const e=JSON.parse(original);
  for(const p of e.placements){
   const code=p.ref==="J1"?"C456":"C123";
   Object.assign(p,{supplierLcsc:code,supplierUrl:"https://jlcpcb.com/partdetail/"+code,
    supplierSource:"Synthetic fixture only",offsetXmm:1,offsetYmm:2,angleOffsetDeg:-90,
    datumSource:"Synthetic datum",orientationSource:"Synthetic angle"});
  }
  const before=JSON.stringify(e),out=shapedEvidenceReview(model,binding,positions,e);
  const [dx,dy]=[[1,2],[-2,1],[-1,-2],[2,-1]][angle/90];
  assert.equal(out.placements[0].candidateXmm,98+dx);
  assert.equal(out.placements[0].candidateYmm,-97+dy);
  assert.equal(out.placements[0].candidateRotationDeg,(angle+270)%360);
  for(const f of ["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady"])assert.equal(out[f],false);
  assert.equal(JSON.stringify(t),original);
  assert.equal(JSON.stringify(e),before);
  for(const mutate of [
    q=>q.designSha256="0".repeat(64),q=>q.boardSha256="0".repeat(64),q=>q.manifestSha256="0".repeat(64),
    q=>q.partsSha256="0".repeat(64),q=>q.placementSha256="0".repeat(64),q=>q.bareBoardSha256="0".repeat(64),
    q=>q.filledZone=!q.filledZone,q=>q.placements.pop(),q=>q.placements.push(q.placements[0]),
    q=>q.placements[0].manufacturerPart="DIFFERENT",q=>q.placements[0].mount="SMD",q=>q.placements[0].side="Bottom",
    q=>q.placements[0].supplierLcsc="C123",q=>q.placements[1].supplierLcsc="C999",
    q=>q.placements[0].supplierUrl="https://example.invalid/",q=>q.placements[0].supplierSource=" ",
    q=>q.placements[0].offsetXmm=101,q=>q.placements[0].angleOffsetDeg=361,q=>q.placements[0].datumSource=null,
    q=>q.placements[0].orderReady=true]){
   const bad=JSON.parse(before);mutate(bad);assert.throws(()=>shapedEvidenceReview(model,binding,positions,bad));
  }
  const bad=JSON.parse(JSON.stringify(positions));bad[0].kiCadXmm+=.01;
  assert.throws(()=>shapedEvidenceReview(model,binding,bad,e));
 }
});

import {observeShapedSuppliers} from "../site/shaped-supplier-observation.js";
test("shaped supplier observation: exact ID only, deduplicated and review-only",async()=>{
 const hash="1".repeat(64),row=(ref,id,mpn="TEST",pkg="0603")=>({ref,supplierLcsc:id,manufacturerPart:mpn,package:pkg,mount:"SMD",supplierUrl:"https://jlcpcb.com/partdetail/"+id});
 const flags=["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady"];
 const review={format:"pcbwb-shaped-assembly-evidence-review",version:1,userSuppliedEvidenceOnly:true,
   designSha256:hash,boardSha256:hash,manifestSha256:hash,evidenceSha256:hash,
   ...Object.fromEntries(flags.map(k=>[k,false])),
   placements:[row("R1","C123"),row("R2","C123"),row("R3","C456"),row("R4","C789"),row("R5","C111"),row("R6","C222"),row("R7","C333")]};
 const original=JSON.stringify(review),requests=[];
 const fetcher=async(url,opts)=>{
   requests.push({url,opts});
   const id=new URL(url).searchParams.get("q");
   if(id==="C333")throw Error("network");
   const values={C123:[{lcsc:123,mfr:"TEST",package:"0603",stock:999}],
    C456:[{lcsc:456,mfr:"OTHER",package:"0603"}],
    C789:[{lcsc:789,mfr:"TEST",package:"0603"},{lcsc:789,mfr:"OTHER",package:"0603"}],
    C111:[{lcsc:123,mfr:"TEST",package:"0603"}],C222:[{lcsc:222,mfr:"TEST"}]};
   return {ok:true,json:async()=>({components:values[id]})};
 };
 const now=()=>"2026-12-29T00:36:00.000Z", result=await observeShapedSuppliers(review,{fetcher,now});
 assert.deepEqual(result.observations.map(o=>o.status),["identity-match","identity-mismatch","ambiguous","not-returned","incomplete","unavailable"]);
 assert.equal(requests.length,6);assert.deepEqual(result.observations[0].refs,["R1","R2"]);
 assert.equal(result.allIdentityMatches,false);assert.equal(JSON.stringify(review),original);
 assert.equal("stock" in result.observations[0],false);assert.equal(result.evidenceSha256,hash);
 for(const flag of flags)assert.equal(result[flag],false);
 for(const q of requests){
  assert.match(q.url,/^https:\/\/jlcsearch\.tscircuit\.com\/api\/search\?q=C\d+&limit=30&full=true$/);
  assert.equal(q.opts.credentials,"omit");
 }
 for(const bad of [{...review,orderReady:true},{...review,evidenceSha256:"invalid"},
   {...review,placements:[row("R1","C123"),row("r1","C456")]},
   {...review,placements:[row("R1","C123"),row("R2","C123","OTHER")]},
   {...review,placements:[{...row("R1","C123"),supplierUrl:"https://example.invalid/"}]}])
   await assert.rejects(observeShapedSuppliers(bad,{fetcher,now}));
 assert.equal(requests.length,6);
 const one={...review,placements:[row("R1","C123")]};
 assert.equal((await observeShapedSuppliers(one,{fetcher,now})).allIdentityMatches,true);
 const controller=new AbortController();controller.abort();
 const stopped=await observeShapedSuppliers(one,{fetcher,now,signal:controller.signal});
 assert.equal(stopped.observations[0].status,"unavailable");assert.equal(requests.length,7);
});

import {compareShapedFootprintEvidence} from "../site/shaped-footprint-evidence.js";
test("shaped drawing comparison: mixed mount, exact datum and numbered geometry only",()=>{
 const common={version:1,units:"mm",manufacturerPart:"SYNTHETIC",package:"TEST",source:"https://example.invalid/a",drawing:"A",datum:"top view +Y up"};
 const smd={...common,format:"pcbwb-exact-footprint-reference",lcsc:"C123",pads:[
  {pin:"1",x:-2,y:0,width:1,height:1,shape:"rect",rotation:0},
  {pin:"2",x:2,y:0,width:1,height:1,shape:"pill",radius:.5,rotation:0}]};
 const tht={...common,format:"pcbwb-shaped-tht-reference",pads:[
  {pin:"1",x:-2,y:0,shape:"rect",width:1.6,height:1.6,drill:1},
  {pin:"2",x:2,y:0,shape:"oval",width:1.6,height:2,drill:1}]};
 const round={...common,format:"pcbwb-round-tht-reference",pads:[
  {pin:"1",x:-2,y:0,diameter:1.8,drill:1},{pin:"2",x:2,y:0,diameter:1.8,drill:1}]};
 const flags=["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady"];
 for(const version of [1,2]){
  const model={version,components:[{ref:"R1",reference:smd},{ref:"J1",reference:tht},{ref:"J2",reference:round}]};
  const hashes={designSha256:"a".repeat(64),boardSha256:"b".repeat(64),manifestSha256:"c".repeat(64),evidenceSha256:"d".repeat(64)};
  const review={format:"pcbwb-shaped-assembly-evidence-review",version:1,userSuppliedEvidenceOnly:true,...hashes,
   ...Object.fromEntries(flags.map(k=>[k,false])),placements:model.components.map((c,i)=>({ref:c.ref,supplierLcsc:"C"+(123+i),manufacturerPart:common.manufacturerPart,package:common.package,mount:i?"THT":"SMD"}))};
  const e={format:"pcbwb-shaped-footprint-comparison-input",version:1,...hashes,entries:model.components.map((c,i)=>({ref:c.ref,supplierLcsc:"C"+(123+i),reference:{...structuredClone(c.reference),source:"https://example.invalid/b",drawing:"B",pads:structuredClone(c.reference.pads).reverse()}}))};
  const before=JSON.stringify([model,review,e]),run=x=>compareShapedFootprintEvidence(model,review,x);
  const good=run(e);
  assert.equal(good.allNumericMatches,true);
  for(const k of [...flags,"independentSourceAuthenticated","physicalDatumAuthenticated","geometryReviewed"])assert.equal(good[k],false);
  assert.equal(JSON.stringify([model,review,e]),before);
  assert.equal(run({...e,entries:[]}).comparisons[0].status,"missing");
  const changed=(i,fn)=>{const d=structuredClone(e);fn(d.entries[i].reference);return run(d).comparisons[i];};
  assert.equal(changed(0,r=>{r.source=common.source;r.drawing=common.drawing}).status,"same-source");
  assert.equal(changed(1,r=>{r.datum="bottom view"}).status,"datum-mismatch");
  for(const [i,key,value] of [[0,"width",1.1],[0,"radius",.4],[1,"drill",.9],[2,"diameter",1.9]]){
   const result=changed(i,r=>{r.pads[0][key]=value;});
   assert.equal(result.status,"geometry-mismatch");
   assert.ok(result.differences[0].fields.includes(key));
  }
  for(const bad of [{...e,evidenceSha256:"f".repeat(64)},{...e,entries:[e.entries[0],e.entries[0]]},
    {...e,entries:[{...e.entries[0],supplierLcsc:"C999"}]},{...e,orderReady:true}])assert.throws(()=>run(bad));
  assert.throws(()=>compareShapedFootprintEvidence(model,{...review,orderReady:true},e));
 }
});

import {observeShapedDatasheets} from "../scripts/shaped-datasheet-observation.mjs";
import {createHash as datasheetHash} from "node:crypto";
test("shaped datasheet observation: explicit direct URLs, bytes and bounded review scope",async()=>{
 const h="a".repeat(64),flags=["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady","independentSourceAuthenticated","physicalDatumAuthenticated","geometryReviewed"];
 const hashes={designSha256:h,boardSha256:h,manifestSha256:h,evidenceSha256:h};
 const url=n=>"https://datasheet.lcsc.com/datasheet/pdf/"+String(n).repeat(32)+".pdf";
 const sources=[url(1)+"?productCode=C123",url(1),url(2),url(3),url(4),url(5),url(6),url(7)+"?productCode=C999","https://datasheet.lcsc.com.evil.invalid/datasheet/pdf/"+h.slice(0,32)+".pdf",null,url(8),url(9)];
 const report={format:"pcbwb-shaped-assembly-evidence-review",version:1,userSuppliedEvidenceOnly:true,...hashes,
  ...Object.fromEntries(flags.map(k=>[k,false])),
  placements:sources.map((_,i)=>({ref:"R"+(i+1),supplierLcsc:"C"+(123+i)})),
  footprintComparison:{format:"pcbwb-shaped-footprint-comparison",version:1,...hashes,geometryEvidenceSha256:h,
   ...Object.fromEntries(flags.map(k=>[k,false])),
   comparisons:sources.map((s,i)=>({ref:"R"+(i+1),supplierLcsc:"C"+(123+i),status:s===null?"missing":"numeric-match",evidenceSource:s}))}};
 const original=JSON.stringify(report),requests=[];
 const bytes=new Uint8Array([37,80,68,70,45,49,46,55,10]);
 const fetcher=async(u,opts)=>{
   requests.push({u,opts});
   if(u===url(6))throw Error("network");
   const chunks=u===url(3)?[new Uint8Array([1,2,3])]:u===url(8)?[new Uint8Array(8*1024*1024+1)]:[bytes.slice(0,2),bytes.slice(2)];
   let i=0;
   return {ok:u!==url(5),redirected:u===url(9),url:u,
    headers:{get:k=>k==="content-type"?(u===url(2)?"text/html":"application/pdf"):u===url(4)?"9000000":null},
    body:{cancel:async()=>{},getReader:()=>({read:async()=>i<chunks.length?{done:false,value:chunks[i++]}:{done:true},cancel:async()=>{}})}};
 };
 const now=()=>"2026-12-29T02:38:00.000Z",result=await observeShapedDatasheets(report,{fetcher,now});
 assert.deepEqual(result.observations.map(o=>o.status),["pdf-bytes-observed","pdf-bytes-observed","not-pdf","not-pdf","size-limit","unavailable","unavailable","unsupported-source","unsupported-source","missing","size-limit","unavailable"]);
 assert.equal(result.observations[0].sha256,datasheetHash("sha256").update(bytes).digest("hex"));
 assert.equal(result.observations[1].sha256,result.observations[0].sha256);
 assert.equal(result.observations[0].byteLength,bytes.length);
 assert.equal(requests.length,8);
 for(const q of requests){assert.equal(q.opts.redirect,"error");assert.equal(q.opts.credentials,"omit");assert.ok(!q.u.includes("?"));}
 for(const f of [...flags,"datasheetContentVerified"])assert.equal(result[f],false);
 assert.equal(JSON.stringify(report),original);
 for(const bad of [{...report,orderReady:true},{...report,footprintComparison:{...report.footprintComparison,geometryEvidenceSha256:"bad"}},
   {...report,footprintComparison:{...report.footprintComparison,designSha256:"b".repeat(64)}},
   {...report,footprintComparison:{...report.footprintComparison,comparisons:report.footprintComparison.comparisons.map(c=>({...c,ref:"R1"}))}}])
   await assert.rejects(observeShapedDatasheets(bad,{fetcher,now}));
 assert.equal(requests.length,8);
});

import {fields as shapedFormFields,openForm as openShapedForm,fieldValue as shapedFormValue} from "../site/shaped-evidence-form-model.js";
test("shaped structured correction draft preserves identity and distinguishes blank from zero",()=>{
 const p={ref:"R1",manufacturerPart:"TEST",package:"0603",declaredLcsc:"C123",mount:"SMD",side:"Top",...Object.fromEntries(shapedFormFields.map(k=>[k,null]))};
 for(const filledZone of [false,true]){
  const t={format:"pcbwb-shaped-assembly-evidence-input",version:1,designSha256:"a".repeat(64),filledZone,placements:[p,{...p,ref:"J1",declaredLcsc:null,mount:"THT"}]};
  const draft=openShapedForm(t,t);draft.placements[0].offsetXmm=shapedFormValue("offsetXmm","0");
  assert.equal(p.offsetXmm,null);assert.equal(openShapedForm(t,draft).placements[0].offsetXmm,0);
  assert.equal(shapedFormValue("offsetXmm",""),null);
  assert.equal(openShapedForm(t,{...draft,placements:[...draft.placements].reverse()}).placements[0].ref,"J1");
  for(const k of ["ref","declaredLcsc","manufacturerPart","package","mount","side"])
   assert.throws(()=>openShapedForm(t,{...draft,placements:[{...draft.placements[0],[k]:"tamper"},draft.placements[1]]}));
  assert.throws(()=>openShapedForm(t,{...draft,designSha256:"b".repeat(64)}));
  assert.throws(()=>openShapedForm(t,{...draft,placements:[draft.placements[0],draft.placements[0]]}));
  assert.throws(()=>openShapedForm(t,{...draft,placements:[{...draft.placements[0],offsetXmm:"0"},draft.placements[1]]}));
  assert.throws(()=>openShapedForm(t,{...draft,placements:[{...draft.placements[0],extra:true},draft.placements[1]]}));
 }
 for(const raw of [" ","0x10","Infinity","NaN","101","-101","1,5","1e309"])assert.throws(()=>shapedFormValue("offsetXmm",raw));
 assert.equal(shapedFormValue("offsetYmm","-1.25"),-1.25);
 assert.equal(shapedFormValue("angleOffsetDeg","-360"),-360);assert.throws(()=>shapedFormValue("angleOffsetDeg","361"));
 assert.equal(shapedFormValue("supplierLcsc","C123"),"C123");assert.throws(()=>shapedFormValue("supplierLcsc","C0"));
 assert.throws(()=>shapedFormValue("supplierUrl","https://example.com/C123"));assert.throws(()=>shapedFormValue("datumSource","x".repeat(501)));
});

import {drawingRows,buildDrawingInput} from "../site/shaped-drawing-form.js";
test("blank second-drawing transcription feeds the existing strict mixed geometry comparison",()=>{
 const common={version:1,units:"mm",manufacturerPart:"SYNTHETIC",package:"TEST",source:"https://example.invalid/a",drawing:"A",datum:"top view +Y up"};
 const refs=[
   {...common,format:"pcbwb-exact-footprint-reference",lcsc:"C123",pads:[{pin:"1",x:-2,y:0,width:1,height:1,shape:"rect",rotation:0},{pin:"2",x:2,y:0,width:1,height:1,shape:"pill",rotation:0,radius:.5}]},
   {...common,format:"pcbwb-round-tht-reference",pads:[{pin:"1",x:-2,y:0,diameter:1.8,drill:1},{pin:"2",x:2,y:0,diameter:1.8,drill:1}]},
   {...common,format:"pcbwb-shaped-tht-reference",pads:[{pin:"1",x:-2,y:0,width:1.6,height:1.6,shape:"rect",drill:1},{pin:"2",x:2,y:0,width:1.6,height:2,shape:"oval",drill:1}]}
 ];
 for(const version of [1,2]){
  const model={version,components:refs.map((reference,i)=>({ref:"P"+i,reference}))};
  const rows=drawingRows(model);
  assert.deepEqual(rows.map(r=>r.pins),[["1","2"],["1","2"],["1","2"]]);
  assert.ok(rows.every(r=>!Object.hasOwn(r,"pads")&&!Object.hasOwn(r,"source")&&!Object.hasOwn(r,"datum")));
  const review={format:"pcbwb-shaped-assembly-evidence-review",version:1,userSuppliedEvidenceOnly:true,
   ...Object.fromEntries(["designSha256","boardSha256","manifestSha256","evidenceSha256"].map(k=>[k,"a".repeat(64)])),
   ...Object.fromEntries(["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady"].map(k=>[k,false])),
   placements:rows.map((r,i)=>({ref:r.ref,manufacturerPart:r.manufacturerPart,package:r.package,supplierLcsc:"C"+(123+i),mount:i?"THT":"SMD"}))};
  const draft=rows.map((r,i)=>({ref:r.ref,include:true,source:"https://example.invalid/b",drawing:"B",datum:common.datum,
   pads:refs[i].pads.map(p=>({radius:"",...Object.fromEntries(Object.entries(p).map(([k,v])=>[k,String(v)]))}))}));
  const run=d=>compareShapedFootprintEvidence(model,review,buildDrawingInput(review,rows,d));
  assert.equal(run(draft).allNumericMatches,true);assert.equal(run(draft).orderReady,false);
  const mutate=fn=>{const d=structuredClone(draft);fn(d);return d;};
  assert.equal(run(mutate(d=>{d[0].pads[0].width="1.1";})).comparisons[0].status,"geometry-mismatch");
  assert.equal(run(mutate(d=>{d[1].include=false;})).comparisons[1].status,"missing");
  for(const value of [""," ","0x10","NaN","Infinity","0.1234567"])assert.throws(()=>run(mutate(d=>{d[0].pads[0].x=value;})));
  assert.throws(()=>run(mutate(d=>{d[0].pads[0].pin="3";})));
  assert.throws(()=>run(mutate(d=>{d[0].pads[0].radius=".4";})));
  assert.throws(()=>run(mutate(d=>{d[2].pads[0].drill="2";})));
  assert.throws(()=>run(mutate(d=>{d[0].source="http://example.invalid";})));
  assert.throws(()=>run(mutate(d=>{d.forEach(x=>x.include=false);})));
  assert.throws(()=>buildDrawingInput({...review,evidenceSha256:"bad"},rows,draft));
 }
});

import {shapedJlcpcbPreview} from "../scripts/shaped-jlcpcb-preview.mjs";
import {archivedShapedJlcpcbPreview} from "../site/shaped-jlcpcb-preview.js";
test("shaped JLCPCB table preview: matched reference, bounded center and no approval",()=>{
 const binding=Object.fromEntries(["designSha256","boardSha256","manifestSha256","evidenceSha256"].map(k=>[k,"a".repeat(64)]));
 const flags=Object.fromEntries(["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady"].map(k=>[k,false]));
 for(const version of [1,2]){
  const model={version,board:{width:20,height:20},components:[{ref:"J1",pcb:{x:-2,y:1,rotation:0},reference:{format:"pcbwb-shaped-tht-reference",manufacturerPart:"TEST, J",package:"TEST J"}},{ref:"R1",pcb:{x:3,y:-2,rotation:0},reference:{format:"pcbwb-exact-footprint-reference",lcsc:"C123",manufacturerPart:"TEST R",package:"0603"}}]};
  const report={format:"pcbwb-shaped-assembly-evidence-review",version:1,userSuppliedEvidenceOnly:true,freshIndependentPosAudit:true,...binding,...flags,placements:[{ref:"J1",supplierLcsc:"C456",manufacturerPart:"TEST, J",package:"TEST J",mount:"THT",side:"Top",offsetXmm:0,offsetYmm:0,angleOffsetDeg:-90,candidateXmm:98,candidateYmm:-99,candidateRotationDeg:270},{ref:"R1",supplierLcsc:"C123",manufacturerPart:"TEST R",package:"0603",mount:"SMD",side:"Top",offsetXmm:0,offsetYmm:0,angleOffsetDeg:-0.0000001,candidateXmm:103,candidateYmm:-102,candidateRotationDeg:359.9999999}],footprintComparison:{format:"pcbwb-shaped-footprint-comparison",version:1,allNumericMatches:true,...binding,...flags,geometryEvidenceSha256:"b".repeat(64),independentSourceAuthenticated:false,physicalDatumAuthenticated:false,geometryReviewed:false,comparisons:[{ref:"R1",supplierLcsc:"C123",status:"numeric-match",differences:[]},{ref:"J1",supplierLcsc:"C456",status:"numeric-match",differences:[]}]}};
  const frame={...binding,sha256:"c".repeat(64),posAndGerberOutlineFrameVerified:true,factoryOriginVerified:false,modelCenterInPosAndGerberMm:[100,-100],outlineGeometry:{segments:4,widthMm:"20",heightMm:"20"}};
  const result=shapedJlcpcbPreview(report,model,frame);
  assert.equal(result.count,2);assert.equal(result.orderReady,false);assert.equal(result.referenceParity,true);
  const archived={...report,archiveIntegrityChecked:true,archivedPosEvidenceOnly:true,archiveAuthenticated:false,freshIndependentPosAudit:false,freshIndependentDrc:false,freshGerberAudit:false};
  const record={...frame,archivedOutlineRecordOnly:true,posAndGerberOutlineFrameVerified:false};
  const local=archivedShapedJlcpcbPreview(archived,model,record);
  assert.deepEqual(local.files,result.files);assert.equal(local.format,"pcbwb-shaped-archived-jlcpcb-table-preview");
  assert.equal(local.freshIndependentPosAudit,false);assert.equal(local.freshGerberOutlineAudit,false);assert.equal(local.orderReady,false);
  assert.throws(()=>shapedJlcpcbPreview(archived,model,record));assert.throws(()=>archivedShapedJlcpcbPreview(report,model,frame));
  for(const key of ["archiveIntegrityChecked","archivedPosEvidenceOnly","archiveAuthenticated","freshIndependentPosAudit","freshIndependentDrc","freshGerberAudit","orderReady"])
    assert.throws(()=>archivedShapedJlcpcbPreview({...archived,[key]:!archived[key]},model,record));
  for(const f of [{...record,archivedOutlineRecordOnly:false},{...record,posAndGerberOutlineFrameVerified:true},{...record,outlineGeometry:undefined}])
    assert.throws(()=>archivedShapedJlcpcbPreview(archived,model,f));
  assert.ok(result.files["REVIEW_ONLY-JLCPCB-BOM.csv"].includes('"TEST, J","J1","TEST J","C456"'));
  assert.ok(result.files["REVIEW_ONLY-JLCPCB-CPL.csv"].includes('"R1","103","-102","Top","0"'));
  for(const mutate of [x=>x.orderReady=true,x=>x.freshIndependentPosAudit=false,x=>x.footprintComparison.allNumericMatches=false,x=>x.footprintComparison.comparisons[0].status="missing",x=>x.footprintComparison.comparisons[0].differences=[{}],x=>x.placements[0].candidateXmm=111,x=>x.placements[0].candidateXmm=NaN,x=>Object.assign(x.placements[1],{candidateXmm:98.1,candidateYmm:-99}),x=>x.placements[1].supplierLcsc="C456",x=>x.placements[0].side="Bottom",x=>x.placements[0].manufacturerPart="=FORMULA",x=>x.placements[0].candidateRotationDeg=360]){
   const q=structuredClone(report);mutate(q);assert.throws(()=>shapedJlcpcbPreview(q,model,frame));
  }
  for(const rotation of [0,90,180,270]){
   const rotated=structuredClone(model),q=structuredClone(report);
   rotated.components[0].pcb.rotation=rotation;
   const [dx,dy]=[[.4,-.6],[.6,.4],[-.4,.6],[-.6,-.4]][rotation/90];
   Object.assign(q.placements[0],{offsetXmm:.4,offsetYmm:-.6,angleOffsetDeg:23,
     candidateXmm:98+dx,candidateYmm:-99+dy,candidateRotationDeg:(rotation+23)%360});
   assert.equal(shapedJlcpcbPreview(q,rotated,frame).count,2);
   const localReport={...q,archiveIntegrityChecked:true,archivedPosEvidenceOnly:true,archiveAuthenticated:false,freshIndependentPosAudit:false,freshIndependentDrc:false,freshGerberAudit:false};
   assert.equal(archivedShapedJlcpcbPreview(localReport,rotated,record).count,2);
   for(const mutate of [p=>p.candidateXmm+=.01,p=>p.candidateYmm-=.01,p=>p.candidateRotationDeg+=.1,p=>delete p.offsetXmm,p=>p.offsetYmm=Infinity,p=>p.angleOffsetDeg=361]){
    const bad=structuredClone(q);mutate(bad.placements[0]);
    assert.throws(()=>shapedJlcpcbPreview(bad,rotated,frame));
    assert.throws(()=>archivedShapedJlcpcbPreview({...localReport,placements:bad.placements},rotated,record));
   }
  }
  for(const f of [{...frame,factoryOriginVerified:true},{...frame,boardSha256:"0".repeat(64)},{...frame,outlineGeometry:{segments:4,widthMm:"21",heightMm:"20"}}])assert.throws(()=>shapedJlcpcbPreview(report,model,f));
 }
});

import {offerShapedReview,receiveShapedReview} from "../site/shaped-review-handoff.js";
test("one-shot shaped snapshot handoff checks both windows and origins, preserves bytes, and times out",()=>{
  function fake(href){
    const events=new Set(),timers=new Map();let id=0;
    return {location:{href,origin:new URL(href).origin},opener:null,events,timers,
      addEventListener:(_,f)=>events.add(f),removeEventListener:(_,f)=>events.delete(f),
      setTimeout:f=>{timers.set(++id,f);return id;},clearTimeout:i=>timers.delete(i),
      emit:e=>[...events].forEach(f=>f(e))};
  }
  for(const filled of [false,true]){
    const parent=fake("https://pcb.example/editor.html"),child=fake("https://pcb.example/shaped-evidence-editor.html?from-editor=1");
    const source=JSON.stringify({format:filled?"pcbwb-shaped-zone-review":"pcbwb-detached-round-tht-board",name:"基板"});
    let received=[],fail=0,sent=0;
    parent.open=()=>child;child.opener=parent;
    child.postMessage=(data,origin)=>{assert.equal(origin,parent.location.origin);sent++;child.emit({origin,source:parent,data});};
    parent.postMessage=(data,origin)=>parent.emit({origin,source:child,data});
    offerShapedReview(source,parent);
    parent.emit({origin:"https://other.example",source:child,data:{type:"pcbwb-shaped-review-ready-v1"}});
    parent.emit({origin:parent.location.origin,source:{},data:{type:"pcbwb-shaped-review-ready-v1"}});
    assert.equal(sent,0);
    assert.equal(receiveShapedReview(b=>received.push(new TextDecoder().decode(b)),()=>fail++,child),true);
    assert.deepEqual(received,[source]);assert.equal(fail,0);assert.equal(child.opener,null);
    assert.equal(parent.events.size,0);assert.equal(child.events.size,0);
    assert.equal(parent.timers.size,0);assert.equal(child.timers.size,0);
    parent.emit({origin:parent.location.origin,source:child,data:{type:"pcbwb-shaped-review-ready-v1"}});
    assert.equal(sent,1);
  }
  const child=fake("https://pcb.example/shaped-evidence-editor.html?from-editor=1");
  const parent=fake("https://pcb.example/editor.html");child.opener=parent;parent.postMessage=()=>{};
  let fail=0,received=0;
  assert.equal(receiveShapedReview(()=>received++,()=>fail++,child),true);
  for(const event of [{origin:"https://other.example",source:parent},{origin:child.location.origin,source:{}}])
    child.emit({...event,data:{type:"pcbwb-shaped-review-source-v1",source:"{}"}});
  assert.equal(received,0);
  [...child.timers.values()][0]();assert.equal(fail,1);assert.equal(child.opener,null);
  assert.equal(child.events.size,0);assert.equal(child.timers.size,0);
  assert.throws(()=>offerShapedReview("あ".repeat(666667),parent));
  assert.throws(()=>offerShapedReview("",parent));
  parent.open=()=>null;assert.throws(()=>offerShapedReview("{}",parent));
});

import {crossCheckShapedCatalogPlacement,crossCheckArchivedShapedCatalogPlacement} from "../site/shaped-catalog-bom-preflight.js";
test("fresh CPL and complete catalog BOM require the same exact identities on 2/4 layer designs",()=>{
 const digest="a".repeat(64);
 for(const version of [1,2]){
  const model={format:"pcbwb-detached-round-tht-board",version,components:[
   ...["R1","R2"].map(ref=>({ref,reference:{format:"pcbwb-exact-footprint-reference",lcsc:"C123",manufacturerPart:"TEST R",package:"0603"}})),
   {ref:"J1",reference:{format:"pcbwb-shaped-tht-reference",manufacturerPart:"TEST J",package:"XH",pads:[{pin:"1"},{pin:"2"}]}}]};
  const catalog={version:1,parts:[{lcsc:"C123",manufacturerPart:"TEST R",package:"0603",assembly:"smd"},
   ...["C456","C789"].map(lcsc=>({lcsc,manufacturerPart:"TEST J",package:"XH",assembly:"tht",pinCount:2}))]};
  const binding={format:"pcbwb-tht-supplier-bindings",version:1,designSha256:digest,bindings:[{ref:"J1",lcsc:"C456"}]};
  const report={format:"pcbwb-shaped-assembly-evidence-review",version:1,designSha256:digest,freshIndependentPosAudit:true,
   ...Object.fromEntries(["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady"].map(k=>[k,false])),
   placements:model.components.map(c=>({ref:c.ref,supplierLcsc:c.ref==="J1"?"C456":"C123",manufacturerPart:c.reference.manufacturerPart,package:c.reference.package,mount:c.ref==="J1"?"THT":"SMD",side:"Top"}))};
  const result=crossCheckShapedCatalogPlacement(model,catalog,binding,digest,report);
  assert.equal(result.count,3);assert.equal(result.groupCount,2);assert.equal(result.catalogPlacementIdentityParity,true);assert.equal(result.orderReady,false);
  const archive={...report,archiveIntegrityChecked:true,archivedPosEvidenceOnly:true,archiveAuthenticated:false,
   freshIndependentPosAudit:false,freshIndependentDrc:false,freshGerberAudit:false};
  const local=crossCheckArchivedShapedCatalogPlacement(model,catalog,binding,digest,archive);
  assert.equal(local.format,"pcbwb-shaped-archived-catalog-placement-parity");
  assert.equal(local.freshIndependentPosAudit,false);assert.equal(local.orderReady,false);
  assert.deepEqual(local.files,result.files);
  assert.throws(()=>crossCheckShapedCatalogPlacement(model,catalog,binding,digest,archive));
  assert.throws(()=>crossCheckArchivedShapedCatalogPlacement(model,catalog,binding,digest,report));
  for(const key of ["archiveIntegrityChecked","archivedPosEvidenceOnly","archiveAuthenticated","freshIndependentPosAudit","freshIndependentDrc","freshGerberAudit","orderReady"])
    assert.throws(()=>crossCheckArchivedShapedCatalogPlacement(model,catalog,binding,digest,{...archive,[key]:!archive[key]}));
  assert.throws(()=>crossCheckArchivedShapedCatalogPlacement(model,catalog,null,digest,archive));
  assert.throws(()=>crossCheckArchivedShapedCatalogPlacement(model,catalog,{...binding,designSha256:"b".repeat(64)},digest,archive));
  assert.throws(()=>crossCheckArchivedShapedCatalogPlacement(model,catalog,{...binding,bindings:[{ref:"J1",lcsc:"C789"}]},digest,archive));
  assert.ok(result.files["REVIEW_ONLY-catalog-identity-BOM.csv"].includes('"R1,R2"'));
  for(const mutate of [q=>q.placements[2].supplierLcsc="C789",q=>q.placements[2].ref="j1",q=>q.placements.pop(),q=>q.placements.push(q.placements[0]),q=>q.placements[1].package="0805",q=>q.placements[1].manufacturerPart="other",q=>q.placements[1].mount="THT",q=>q.placements[1].side="Bottom",q=>q.designSha256="b".repeat(64),q=>q.orderReady=true,q=>q.freshIndependentPosAudit=false]){
   const bad=structuredClone(report);mutate(bad);assert.throws(()=>crossCheckShapedCatalogPlacement(model,catalog,binding,digest,bad));
  }
  assert.throws(()=>crossCheckShapedCatalogPlacement(model,catalog,null,digest,report));
  assert.throws(()=>crossCheckShapedCatalogPlacement(model,catalog,{...binding,designSha256:"b".repeat(64)},digest,report));
  assert.equal(crossCheckShapedCatalogPlacement({...model,components:model.components.slice(0,2)},catalog,null,digest,{...report,placements:report.placements.slice(0,2)}).count,2);
 }
});

import {archivedShapedThtBindings} from "../site/shaped-catalog-bom-preflight.js";
test("archive direct THT selections are complete and bind exact checked bytes",()=>{
 const digest="a".repeat(64);
 for(const version of [1,2]){
  const model={format:"pcbwb-detached-round-tht-board",version,components:["J1","J2"].map(ref=>({ref,reference:{format:"pcbwb-shaped-tht-reference",manufacturerPart:"J",package:"XH",pads:[{pin:"1"},{pin:"2"}]}}))};
  const catalog={version:1,parts:[{lcsc:"C1",manufacturerPart:"J",package:"XH",assembly:"tht",pinCount:2},{lcsc:"C2",manufacturerPart:"J",package:"XH",assembly:"tht",pinCount:3}]};
  const s=[{ref:"J2",lcsc:"C1"},{ref:"J1",lcsc:"C1"}];
  assert.deepEqual(archivedShapedThtBindings(model,catalog,digest,s),{format:"pcbwb-tht-supplier-bindings",version:1,designSha256:digest,bindings:[s[1],s[0]]});
  for(const bad of [[],s.slice(1),[s[0],s[0]],[s[0],{ref:"J1",lcsc:"C2"}],[s[0],{ref:"R1",lcsc:"C1"}],[s[0],{...s[1],extra:true}]])
    assert.throws(()=>archivedShapedThtBindings(model,catalog,digest,bad));
  assert.throws(()=>archivedShapedThtBindings(model,catalog,"wrong",s));
  const smd={...model,components:[{ref:"R1",reference:{format:"pcbwb-exact-footprint-reference",manufacturerPart:"R",package:"0603",lcsc:"C3"}}]};
  assert.equal(archivedShapedThtBindings(smd,catalog,digest,[]),null);
  assert.throws(()=>archivedShapedThtBindings(smd,catalog,digest,s));
 }
});
