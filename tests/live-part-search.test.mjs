import {test} from "node:test";
import assert from "node:assert/strict";
import {searchResults,requestParts,partReviewRequest,uniqueLocalReferenceIndex} from "../site/live-part-search.js";
const cat={"parts":[{"lcsc":"C5423","manufacturerPart":"LM358DR","package":"SOIC-8"}]}, fake={"components":[{"lcsc":5423,"mfr":"LM358DR","package":"soic-8","stock":0},{"lcsc":"C5423","mfr":"LM358DR"},{"lcsc":99,"mfr":"x","package":"SOT","stock":-1},{"lcsc":"C0"}]};
test("external result identity, deduplication and exact C-number gate",()=>{
 const hit=searchResults(fake,"LM",cat);
 assert.equal(hit.length,2);assert.equal(hit[0].selectable,true);assert.equal(hit[0].stock,0);
 assert.equal(hit[1].registered,false);assert.equal(hit[1].stock,null);
 assert.equal(searchResults(fake,"C5423",cat).length,1);assert.equal(searchResults(fake,"C999",cat).length,0);
 assert.equal(searchResults({components:[{lcsc:5423,mfr:"wrong",package:"SOIC-8"}]},"x",cat)[0].selectable,false);
 assert.throws(()=>searchResults({},"x",cat));
});
test("external request encoding and failure",async()=>{
 let args;const hits=await requestParts("C5423",cat,{fetcher:async(...a)=>{args=a;return {ok:true,json:async()=>fake}}});
 assert.equal(hits.length,1);assert.match(args[0],/q=C5423&/);assert.equal(args[1].credentials,"omit");
 await assert.rejects(requestParts("x",cat,{fetcher:async()=>({ok:false,status:503})}),/503/);
});

test("review requests contain only unverified identity evidence and never qualify a part",()=>{
 const now="2026-12-01T03:40:00.000Z";
 const [known,unknown]=searchResults(fake,"LM",cat);
 const before=JSON.stringify(cat);
 const req=partReviewRequest({...unknown,geometryReviewed:true,designOnly:false,stock:1000}," LM ",now);
 assert.equal(req.format,"pcbwb-part-review-request");
 assert.equal(req.orderReady,false);
 assert.equal(req.query,"LM");
 assert.equal(req.observedAt,now);
 assert.equal(req.reason,"not-registered");
 assert.deepEqual(req.candidate,{lcsc:"C99",manufacturerPart:"x",package:"SOT",description:null,officialUrl:"https://jlcpcb.com/partdetail/C99"});
 assert.equal(req.requiredReview.length,3);
 assert.equal(JSON.stringify(cat),before);
 assert.equal(partReviewRequest({...unknown,registered:true},"LM",now).reason,"registered-identity-mismatch");
 assert.throws(()=>partReviewRequest(known,"LM",now));
 assert.throws(()=>partReviewRequest({...unknown,id:"bad"},"LM",now));
 assert.throws(()=>partReviewRequest(unknown,"LM","bad"));
 assert.throws(()=>partReviewRequest(unknown," ",now));
});


test("conflicting external identities fail closed before display limit", function conflictsRegression(){
 const catalog={parts:[{lcsc:"C5423",manufacturerPart:"LM358DR",package:"SOIC-8"}]};
 const good={lcsc:5423,mfr:"LM358DR",package:"SOIC-8",stock:5};
 const now="2026-12-25T05:33:00.000Z";
 const variants=[{...good,mfr:"LM358D"},{...good,package:"DIP-8"},{...good,manufacturerPart:"different"},{...good,mfr:"LM358DR"+"x".repeat(500)},{...good,package:123}];
 for(const bad of variants){
  for(const rows of [[good,bad],[bad,good]]){
   const h=searchResults({components:rows},"C5423",catalog)[0];
   assert.equal(h.identityConflict,true);assert.equal(h.selectable,false);assert.equal(h.mfr,null);assert.equal(h.pkg,null);assert.equal(h.stock,null);
   const req=partReviewRequest(h,"C5423",now);
   assert.equal(req.reason,"ambiguous-external-identity");assert.equal(req.candidate.manufacturerPart,null);assert.equal(req.orderReady,false);
  }
 }
 const filler=Array.from({length:40},(_,i)=>({lcsc:i+100,mfr:"other",package:"SOT"}));
 const late=searchResults({components:[good,...filler,variants[0]]},"LM",catalog);
 assert.equal(late.length,30);assert.equal(late[0].selectable,false);
 const same=searchResults({components:[{lcsc:"C5423",mfr:"LM358DR"},{...good,package:"soic-8",stock:8},good]},"LM",catalog)[0];
 assert.equal(same.selectable,true);assert.equal(same.stock,null);assert.equal(same.identityConflict,undefined);
 const partial=searchResults({components:[{lcsc:5423,mfr:"LM358DR"},{lcsc:5423,package:"SOIC-8"}]},"LM",catalog)[0];
 assert.equal(partial.selectable,false);
 const unknown=searchResults({components:[{...good,lcsc:99},{...good,lcsc:99,mfr:"wrong"}]},"LM",catalog)[0];
 assert.equal(unknown.registered,false);assert.equal(partReviewRequest(unknown,"LM",now).reason,"ambiguous-external-identity");
 assert.equal(searchResults({components:[good,{...good,package:"soic-8"}]},"LM",catalog)[0].stock,5);
 assert.equal(searchResults({components:[good,{...good,lcsc:99}]},"C5423",catalog).length,1);
 assert.equal(searchResults({components:[good,{...good,package:"DIP-8",lcsc:99}]},"C5423",catalog)[0].selectable,true);
});

test("catalog package-filtered discovery uses shared identity gate",async()=>{
 const {catalogPinEvidence}=await import("../site/catalog.js");
 const part={lcsc:"C5423",manufacturer:"TI",manufacturerPart:"LM358DR",package:"SOIC-8",pinCount:3,
 pinoutEvidence:{lcsc:"C5423",manufacturer:"TI",manufacturerPart:"LM358DR",package:"SOIC-8",datasheetUrl:"https://example.org/test.pdf",orderingUrl:"https://example.org/mpn",reference:"Table 1",pins:{"1":"A","2":"B","3":"GND"}}};
 const catalog={parts:[part]},good={lcsc:5423,mfr:"LM358DR",package:"SOIC-8",stock:3};
 let url;
 const hits=await requestParts(" LM ",catalog,{packageFilter:" SOIC-8 ",fetcher:async u=>{url=u;return {ok:true,json:async()=>({components:[good,{...good,mfr:"other"}]})}}});
 assert.match(url,/q=LM&/);assert.match(url,/&package=SOIC-8$/);
 assert.equal(hits[0].identityConflict,true);assert.equal(hits[0].selectable,false);assert.equal(hits[0].stock,null);
 await assert.rejects(requestParts("x",catalog,{packageFilter:"x".repeat(161),fetcher:()=>assert.fail("network")}),/Package filter/);
 const ev=catalogPinEvidence(part);
 assert.equal(ev.orderReady,false);assert.equal(ev.pins["3"],"GND");assert.equal(ev.reference,"Table 1");
 for(const patch of [{manufacturerPart:"other"},{pinCount:4},
 {pinoutEvidence:{...part.pinoutEvidence,datasheetUrl:"javascript:alert(1)"}},
 {pinoutEvidence:{...part.pinoutEvidence,datasheetUrl:"https://user:pass@example.org/a"}},
 {pinoutEvidence:{...part.pinoutEvidence,pins:{"1":"A"}}},
 {pinoutEvidence:{...part.pinoutEvidence,reference:"x".repeat(501)}}])assert.equal(catalogPinEvidence({...part,...patch}),null);
});

test("catalog land diagnostics cover reference-only and routable SMD without qualification",async()=>{
 const {catalogLandPattern}=await import("../site/catalog.js");
 const {readFileSync}=await import("node:fs");
 const ref=JSON.parse(readFileSync(new URL("./fixtures/ti-d0008a-land-example.json",import.meta.url),"utf8"));
 const part={lcsc:ref.lcsc,manufacturerPart:ref.manufacturerPart,package:ref.package,kind:"ic",designOnly:true,assembly:"smd",pinCount:8,footprint:"jlcpcb:"+ref.lcsc};
 const pads=ref.pads.map(p=>({...p,shape:"rect"}));
 const entry={source:"exact LCSC footprint resolver",geometryReviewed:false,pads:[],previewPads:pads};
 const wrap=e=>({version:1,parts:{[part.lcsc]:e}});
 const before=JSON.stringify([part,entry,ref]);
 for(const e of [entry,{...entry,pads,previewPads:undefined}]){
   const result=catalogLandPattern(part,wrap(e),ref);
   assert.equal(result.withinExampleTolerance,true);assert.equal(result.rows.length,8);
   assert.equal(result.orderReady,false);assert.equal(result.geometryReviewed,false);assert.equal(result.sourceAuthenticated,false);
   assert.equal(catalogLandPattern(part,wrap(e),{...ref,pads:ref.pads.map(p=>({...p,width:p.width+.2}))}).withinExampleTolerance,false);
 }
 for(const patch of [{assembly:"tht"},{pinCount:7},{footprint:"wrong"},{manufacturerPart:"wrong"}])
   assert.throws(()=>catalogLandPattern({...part,...patch},wrap(entry),ref));
 for(const e of [{...entry,pads},{...entry,source:"independent"},{...entry,geometryReviewed:true},{...entry,previewPads:pads.slice(1)},{...entry,previewPads:pads.map(p=>({...p,rotation:45}))}])
   assert.throws(()=>catalogLandPattern(part,wrap(e),ref));
 for(const patch of [{source:"javascript:foo"},{source:"https://user:pass@example.org"},{source:"https://example.org/"+"x".repeat(2050)},{drawing:"x".repeat(501)},{lcsc:"C99"},{orderReady:true}])
   assert.throws(()=>catalogLandPattern(part,wrap(entry),{...ref,...patch}));
 const passive={lcsc:"C1",manufacturerPart:"TEST",package:"0603",assembly:"smd",kind:"resistor",footprint:"jlcpcb:C1"};
 const pp=[{pin:"1",x:-.8,y:0,width:.7,height:.8,rotation:0},{pin:"2",x:.8,y:0,width:.7,height:.8,rotation:0}];
 const pref={...ref,lcsc:passive.lcsc,manufacturerPart:passive.manufacturerPart,package:passive.package,pads:pp};
 assert.equal(catalogLandPattern(passive,{version:1,parts:{C1:{source:entry.source,geometryReviewed:false,pads:pp.map(p=>({...p,shape:"rect"}))}}},pref).withinExampleTolerance,true);
 assert.equal(JSON.stringify([part,entry,ref]),before);
});

test("catalog independently authored reference round trips without source or geometry approval",async()=>{
 const {authorLandReference,catalogLandPattern}=await import("../site/catalog.js");
 const {readFileSync}=await import("node:fs");
 const ref=JSON.parse(readFileSync(new URL("./fixtures/ti-d0008a-land-example.json",import.meta.url),"utf8"));
 const part={lcsc:ref.lcsc,manufacturerPart:ref.manufacturerPart,package:ref.package,kind:"ic",designOnly:true,assembly:"smd",pinCount:8,footprint:"jlcpcb:"+ref.lcsc};
 const rows=ref.pads.map(p=>Object.fromEntries(Object.entries(p).map(([k,v])=>[k,String(v)])));
 const before=JSON.stringify([part,rows]);
 const make=(p=part,s=ref.source,d=ref.drawing,rs=rows)=>authorLandReference(p,s,d,rs);
 const out=make();assert.deepEqual(out,ref);
 const geometry={version:1,parts:{[part.lcsc]:{source:"exact LCSC footprint resolver",geometryReviewed:false,pads:[],previewPads:ref.pads.map(p=>({...p,shape:"rect"}))}}};
 const report=catalogLandPattern(part,geometry,out);
 assert.equal(report.withinExampleTolerance,true);assert.equal(report.orderReady,false);assert.equal(report.sourceAuthenticated,false);
 for(const p of [{assembly:"tht"},{pinCount:7},{lcsc:"C0"},{footprint:"bad"},{manufacturerPart:""}])assert.throws(()=>make({...part,...p}));
 for(const s of ["","http://example.org","https://user:pass@example.org","https://example.org/a b"])assert.throws(()=>make(part,s));
 for(const [k,v] of [["x",""],["y"," "],["width","0"],["height","-1"],["rotation","45"],["x","101"],["y","NaN"],["width","1e1"],["rotation","3601"],["pin","2"]])
   assert.throws(()=>make(part,ref.source,ref.drawing,rows.map((p,i)=>i===0?{...p,[k]:v}:p)));
 assert.throws(()=>make(part,ref.source,ref.drawing,rows.slice(1)));
 assert.throws(()=>make(part,ref.source,ref.drawing,rows.map((p,i)=>i===1?{...p,x:rows[0].x,y:rows[0].y}:p)));
 const passive={lcsc:"C1",manufacturerPart:"TEST",package:"0603",assembly:"smd",kind:"resistor",footprint:"jlcpcb:C1"};
 assert.equal(make(passive,ref.source,ref.drawing,rows.slice(0,2)).pads.length,2);
 assert.equal(JSON.stringify([part,rows]),before);
});


test("catalog round THT nominal comparison remains detached from supplier geometry and approval",async()=>{
 const {catalogRoundThtComparison}=await import("../site/catalog.js");
 const {registeredRoundThtReference}=await import("../site/registered-round-tht.js");

 const part=(id,n,mpn)=>({lcsc:id,manufacturer:"JST",manufacturerPart:mpn,package:"Plugin,P=2.5mm",assembly:"tht",kind:"connector",designOnly:true,footprint:"jlcpcb:"+id,pinCount:n});
 const p2=part("C158012",2,"B2B-XH-A(LF)(SN)"),p4=part("C144395",4,"B4B-XH-A(LF)(SN)");
 for(const p of [p2,p4]){
   const ref=registeredRoundThtReference(p.lcsc);
   const supplied={...ref,source:"https://example.org/fixture",drawing:"Synthetic test dimensions",datum:"Same mounting side",pads:ref.pads.map(q=>({...q,x:3-q.y,y:5+q.x}))};
   const before=JSON.stringify([p,supplied]);
   const report=catalogRoundThtComparison(p,supplied);
   assert.equal(report.withinExampleTolerance,true);
   assert.equal(report.rotationDegrees,90);
   assert.equal(report.maxPitchErrorMm,0);
   assert.equal(report.maxDrillErrorMm,0);
   assert.equal(report.maxDiameterErrorMm,0);
   assert.equal(report.pitch.length,p.pinCount*(p.pinCount-1)/2);
   for(const k of ["supplierGeometryObserved","independentSourceVerified","sourceAuthenticated","geometryReviewed","platingQualified","orderReady"])assert.equal(report[k],false);
   const change=(patch)=>({...supplied,pads:supplied.pads.map((q,i)=>i===0?{...q,...patch}:q)});
   const drill=catalogRoundThtComparison(p,change({drill:ref.pads[0].drill+.1}));
   assert.equal(drill.withinExampleTolerance,false);
   assert.ok(Math.abs(drill.maxDrillErrorMm-.1)<1e-9);
   const copper=catalogRoundThtComparison(p,change({diameter:1.6}));
   assert.equal(copper.withinExampleTolerance,false);
   assert.ok(Math.abs(copper.maxDiameterErrorMm-.2)<1e-9);
   const pitch=catalogRoundThtComparison(p,change({y:supplied.pads[0].y+.2}));
   assert.equal(pitch.withinExampleTolerance,false);
   assert.ok(Math.abs(pitch.maxPitchErrorMm-.2)<1e-9);
   assert.throws(()=>catalogRoundThtComparison(p,change({drill:1.75})));
   assert.throws(()=>catalogRoundThtComparison(p,change({shape:"oval"})));
   assert.throws(()=>catalogRoundThtComparison(p,{...supplied,manufacturerPart:"wrong"}));
   assert.throws(()=>catalogRoundThtComparison(p,{...supplied,source:"https://user:pass@example.org/"}));
   assert.throws(()=>catalogRoundThtComparison({...p,lcsc:"C99",footprint:"jlcpcb:C99"},supplied));
   assert.throws(()=>catalogRoundThtComparison({...p,assembly:"smd"},supplied));
   assert.equal(JSON.stringify([p,supplied]),before);
 }

});


test("detached round THT resolver observations compare without routing or qualification",async()=>{
 const {roundThtObservation}=await import("../site/round-tht-observation.js");
 const {catalogRoundThtObservation}=await import("../site/catalog.js");
 const {registeredRoundThtReference}=await import("../site/registered-round-tht.js");
 for(const lcsc of ["C158012","C144395"]){
   const m=registeredRoundThtReference(lcsc);
   const part={lcsc,manufacturer:"JST",manufacturerPart:m.manufacturerPart,package:m.package,assembly:"tht",kind:"connector",designOnly:true,footprint:"jlcpcb:"+lcsc,pinCount:m.pads.length};
   const raw=m.pads.map(p=>({type:"pcb_plated_hole",shape:"circle",x:3-p.y,y:5+p.x+.00000002,outer_diameter:p.diameter,hole_diameter:p.drill,port_hints:["pin"+p.pin,p.pin]}));
   const before=JSON.stringify([part,raw]);
   const o=roundThtObservation(part,raw);
   const wrap=o=>({version:1,parts:{[lcsc]:o}});
   const report=catalogRoundThtObservation(part,wrap(o));
   assert.equal(report.withinExampleTolerance,true);assert.equal(report.rotationDegrees,90);
   assert.equal(report.supplierGeometryObserved,true);
   for(const k of ["independentSourceVerified","sourceAuthenticated","geometryReviewed","platingQualified","orderReady"])assert.equal(report[k],false);
   assert.equal(catalogRoundThtObservation(part,wrap({...o,pads:o.pads.map(p=>({...p,drill:p.drill+.1}))})).withinExampleTolerance,false);
   for(const patch of [{lcsc:"C99"},{manufacturerPart:"wrong"},{package:"wrong"},{geometryReviewed:true},{sourceAuthenticated:true},{orderReady:true},{source:"other"},{units:"inch"},{pads:o.pads.slice(1)},{pads:o.pads.map(p=>({...p,drill:0}))}])
     assert.throws(()=>catalogRoundThtObservation(part,wrap({...o,...patch})));
   assert.throws(()=>catalogRoundThtObservation(part,{version:1,parts:{}}));
   for(const patch of [{shape:"oval"},{type:"pcb_hole"},{type:"pcb_smtpad"},{port_hints:["1","2"]},{port_hints:[]},{hole_diameter:0},{outer_diameter:raw[0].hole_diameter},{x:Infinity}])
     assert.throws(()=>roundThtObservation(part,raw.map((p,i)=>i===0?{...p,...patch}:p)));

   // A positive thin ring is observable but the conservative comparison refuses it.
   const thin=roundThtObservation(part,raw.map((p,i)=>i===0?{...p,outer_diameter:p.hole_diameter+.1}:p));
   assert.throws(()=>catalogRoundThtObservation(part,wrap(thin)));
   for(const extra of [{shape:"oval"},{rotation:90},{plating:"unverified"}])
     assert.throws(()=>catalogRoundThtObservation(part,wrap({...o,pads:o.pads.map((p,i)=>i===0?{...p,...extra}:p)})));
   assert.throws(()=>roundThtObservation(part,[...raw,{type:"pcb_hole"}]));
   assert.deepEqual(roundThtObservation(part,[...raw].reverse()),o);
   assert.equal(JSON.stringify([part,raw]),before);
 }
});

test("bounded shaped supplier transport is shared with browser and keeps requests private",async()=>{
 const {boundedShapedSupplierFetcher,observeShapedSuppliers}=await import("../site/shaped-supplier-observation.js");
 const id="C5423",url="https://jlcsearch.tscircuit.com/api/search?q="+id+"&limit=30&full=true";
 const row={ref:"U1",supplierLcsc:id,manufacturerPart:"LM358DR",package:"SOIC-8",mount:"SMD",supplierUrl:"https://jlcpcb.com/partdetail/"+id};
 const review={format:"pcbwb-shaped-assembly-evidence-review",version:1,userSuppliedEvidenceOnly:true,
   ...Object.fromEntries(["designSha256","boardSha256","manifestSha256","evidenceSha256"].map(k=>[k,"a".repeat(64)])),
   ...Object.fromEntries(["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady"].map(k=>[k,false])),
   placements:[row,{...row,ref:"U2"}]};
 const before=JSON.stringify(review);let calls=0;
 const ok=boundedShapedSupplierFetcher(async(u,o)=>{
   calls++;assert.equal(u,url);assert.equal(o.method,"GET");assert.equal(o.credentials,"omit");
   assert.equal(o.redirect,"error");assert.equal(o.referrerPolicy,"no-referrer");assert.equal(o.body,undefined);
   return new Response(JSON.stringify({components:[{lcsc:id,mfr:row.manufacturerPart,package:row.package,stock:999}]}));
 });
 const out=await observeShapedSuppliers(review,{fetcher:ok});
 assert.equal(calls,1);assert.equal(out.allIdentityMatches,true);assert.deepEqual(out.observations[0].refs,["U1","U2"]);
 assert.equal(out.observations[0].status,"identity-match");assert.equal(out.orderReady,false);
 assert.equal(out.stockVerified,false);assert.equal(Object.hasOwn(out.observations[0],"stock"),false);
 assert.equal(JSON.stringify(review),before);
 for(const response of [()=>new Response(new Uint8Array(1024*1024+1)),()=>new Response("{"),
    ()=>new Response("not found",{status:404}),()=>{throw Error("CORS");}]){
   const failed=await observeShapedSuppliers(review,{fetcher:boundedShapedSupplierFetcher(async()=>response())});
   assert.equal(failed.observations[0].status,"unavailable");assert.equal(failed.allIdentityMatches,false);
 }
 const controller=new AbortController();controller.abort();
 const aborted=await observeShapedSuppliers(review,{fetcher:ok,signal:controller.signal});
 assert.equal(aborted.observations[0].status,"unavailable");assert.equal(calls,1);
});

test("shared browser PDF observation hashes actual bytes, preserves review flags and sends only PDF URL",async()=>{
 const {observeShapedDatasheets}=await import("../site/shaped-datasheet-observation.js");
 const {observeShapedDatasheets:nodeObserve}=await import("../scripts/shaped-datasheet-observation.mjs");
 const {createHash}=await import("node:crypto");
 const flags=Object.fromEntries(["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady","independentSourceAuthenticated","physicalDatumAuthenticated","geometryReviewed"].map(k=>[k,false]));
 const binding=Object.fromEntries(["designSha256","boardSha256","manifestSha256","evidenceSha256","geometryEvidenceSha256"].map(k=>[k,"a".repeat(64)]));
 const url="https://datasheet.lcsc.com/datasheet/pdf/"+"b".repeat(32)+".pdf";
 const row={ref:"J1",supplierLcsc:"C123",status:"numeric-match",evidenceSource:url+"?productCode=C123"};
 const report={format:"pcbwb-shaped-assembly-evidence-review",version:1,userSuppliedEvidenceOnly:true,...flags,...binding,
   placements:[{ref:"J1",supplierLcsc:"C123"},{ref:"J2",supplierLcsc:"C456"}],
   footprintComparison:{format:"pcbwb-shaped-footprint-comparison",version:1,...flags,...binding,
     comparisons:[row,{...row,ref:"J2",supplierLcsc:"C456",evidenceSource:url}]}};
 const pdf=new TextEncoder().encode("%PDF-1.7\nsynthetic");
 const now=()=>"2026-12-29T05:00:00.000Z";let calls=0;
 const fetcher=async(u,o)=>{calls++;assert.equal(u,url);assert.equal(o.credentials,"omit");assert.equal(o.redirect,"error");
   assert.equal(o.referrerPolicy,"no-referrer");assert.equal(o.body,undefined);return new Response(pdf,{headers:{"Content-Type":"application/pdf"}});};
 const before=JSON.stringify(report);
 const a=await observeShapedDatasheets(report,{fetcher,now});
 const b=await nodeObserve(report,{fetcher,now});
 assert.deepEqual(a,b);assert.equal(calls,2);assert.equal(a.observations.length,2);
 for(const v of a.observations){assert.equal(v.status,"pdf-bytes-observed");assert.equal(v.byteLength,pdf.length);assert.equal(v.sha256,createHash("sha256").update(pdf).digest("hex"));}
 for(const k of Object.keys(flags))assert.equal(a[k],false);
 assert.equal(a.datasheetContentVerified,false);assert.equal(JSON.stringify(report),before);
 for(const src of [url+"?productCode=C999","https://example.org/file.pdf"]){
   const bad={...report,footprintComparison:{...report.footprintComparison,comparisons:[{...row,evidenceSource:src},{...row,ref:"J2",supplierLcsc:"C456",evidenceSource:src}]}};
   const result=await observeShapedDatasheets(bad,{fetcher:()=>assert.fail("unexpected request"),now});
   assert.ok(result.observations.every(o=>o.status==="unsupported-source"));
 }
 const denied=await observeShapedDatasheets(report,{fetcher:async()=>{throw Error("CORS");},now});
 assert.ok(denied.observations.every(o=>o.status==="unavailable"));
 const huge=await observeShapedDatasheets(report,{fetcher:async()=>new Response(new Uint8Array(8*1024*1024+1),{headers:{"Content-Type":"application/pdf"}}),now});
 assert.ok(huge.observations.every(o=>o.status==="size-limit"));
 await assert.rejects(observeShapedDatasheets({...report,orderReady:true},{fetcher,now}));
});


test("external discovery can select only one exact already registered local SMD reference",()=>{
 const ref={format:"pcbwb-exact-footprint-reference",lcsc:"C5423",manufacturerPart:"LM358DR",package:"SOIC-8"};
 const other={...ref,lcsc:"C99"},hit=searchResults(fake,"C5423",{parts:[]})[0];
 assert.equal(hit.selectable,false);
 assert.equal(uniqueLocalReferenceIndex(hit,[other,ref]),1);
 assert.equal(uniqueLocalReferenceIndex({...hit,stock:0},[ref]),0);
 assert.equal(uniqueLocalReferenceIndex({...hit,stock:null},[ref]),0);
 for(const h of [null,{...hit,id:"C0"},{...hit,id:"C99"},{...hit,mfr:null},{...hit,pkg:null},{...hit,mfr:"LM358D"},{...hit,pkg:"DIP-8"},{...hit,identityConflict:true}]){
   assert.equal(uniqueLocalReferenceIndex(h,[ref]),-1);
 }
 for(const refs of [[],[other],[{...ref,format:"pcbwb-round-tht-reference"}],[{...ref,lcsc:undefined}],[ref,{...ref,drawing:"alternative"}],[ref,{...ref,manufacturerPart:"other"}],null]){
   assert.equal(uniqueLocalReferenceIndex(hit,refs),-1);
 }
 const before=JSON.stringify([hit,ref]);uniqueLocalReferenceIndex(hit,[ref]);assert.equal(JSON.stringify([hit,ref]),before);
});
