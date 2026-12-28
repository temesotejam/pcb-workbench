import {test} from "node:test";
import assert from "node:assert/strict";
import {migrateRoundThtProject,copyOrdinaryRoundThtReview,buildOrdinaryRoundThtReview} from "../site/round-tht-migration.js";
import {enableIndependentRegisteredDraftBatch,resolveWorkspace,workspaceDocument,workspaceEditingFootprints} from "../site/draft-workspace.js";
import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
const c=(ref,lcsc,x,y,rotation=0)=>({ref,lcsc,schematic:{x,y,rotation},pcb:{x,y,rotation}});
const pin=(ref,pin)=>({ref,pin});
const pad=(pin,x)=>({pin,x,y:0,width:1,height:1,shape:"rect",rotation:0});
const smd={format:"pcbwb-exact-footprint-reference",version:1,units:"mm",lcsc:"C99999999991",
  manufacturerPart:"TEST_R",package:"0805",source:"https://example.invalid/smd",drawing:"Synthetic fixture",datum:"Top view",
  pads:[pad("1",-1),pad("2",1)]};
const tht={format:"pcbwb-round-tht-reference",version:1,units:"mm",manufacturerPart:"TEST_J",package:"TEST_3",
  source:"https://example.invalid/tht",drawing:"Synthetic fixture",datum:"Top view",
  pads:[1,2,3].map((n,i)=>({pin:String(n),x:0,y:(i-1)*2.54,diameter:1.8,drill:1}))};
const catalog={version:1,parts:[
  {lcsc:smd.lcsc,kind:"resistor",manufacturerPart:smd.manufacturerPart,package:smd.package,assembly:"smd"},
  {lcsc:"C99999999992",kind:"connector",manufacturerPart:tht.manufacturerPart,package:tht.package,assembly:"tht",designOnly:true,pinCount:3}
]};
const fixture={format:"pcbwb-round-tht-import",version:1,catalog,
  project:{schemaVersion:1,name:"synthetic",board:{width:40,height:30},components:[c("R1",smd.lcsc,-7,0,90),c("R2",smd.lcsc,7,0)],
    nets:[{name:"N1",pins:[pin("R1","1"),pin("R2","2")]}]},
  references:[{ref:"R1",reference:smd},{ref:"R2",reference:smd}],
  additionalTht:[{ref:"J1",reference:tht,pcb:{x:0,y:6,rotation:90}}]};
const clone=v=>JSON.parse(JSON.stringify(v));
test("copy ordinary SMD project and append explicit unconnected THT",()=>{
  const before=JSON.stringify(fixture),doc=migrateRoundThtProject(fixture);
  assert.equal(doc.components.length,3);assert.deepEqual(doc.nets,fixture.project.nets);
  assert.deepEqual(doc.components[0].pcb,fixture.project.components[0].pcb);
  assert.deepEqual(doc.routes,[]);assert.equal(buildRoundThtReviewBoard(doc).expectedDrills.length,3);
  assert.equal(buildRoundThtReviewBoard(doc).orderReady,false);
  doc.components[0].reference.pads[0].x=9;assert.equal(JSON.stringify(fixture),before);
});
test("copy already placed explicit logical-only THT connector with net membership",()=>{
  const f=clone(fixture);f.project.components=[c("J1","C99999999992",-6,0,180),c("R1",smd.lcsc,6,0)];
  f.project.nets=[{name:"SIGNAL",pins:[pin("J1","3"),pin("R1","1")]}];
  f.references=[{ref:"J1",reference:tht},{ref:"R1",reference:smd}];f.additionalTht=[];
  const doc=migrateRoundThtProject(f);
  assert.deepEqual(doc.nets,f.project.nets);assert.equal(doc.components[0].pcb.rotation,180);
  assert.equal(buildRoundThtReviewBoard(doc).expectedDrills.length,3);
  f.catalog.parts[1].assembly="smd";assert.throws(()=>migrateRoundThtProject(f),/mounting|THT/);
});
test("unsupported or inconsistent snapshots fail closed without source changes",()=>{
  const mutations=[
    f=>f.project.routes=[{}],f=>f.project.zones=[{}],f=>f.project.silkscreen=[{}],f=>f.project.silkLabels=[{}],
    f=>f.project.schemaVersion=2,f=>f.project.board.copperLayerCount=4,
    f=>f.references.pop(),f=>f.references[1].ref="R1",f=>f.references[0].reference.lcsc="C12",
    f=>f.references[0].reference.manufacturerPart="OTHER",f=>f.references[0].reference.pads[0].pin="2",
    f=>f.project.nets[0].pins[0].pin="3",f=>f.additionalTht[0].ref="R1",
    f=>f.additionalTht[0].pcb.x=100,f=>f.additionalTht=[],f=>f.catalog.parts.push(f.catalog.parts[0]),
    f=>f.project.components[0].pcb.side="bottom",f=>f.additionalTht[0].reference=smd
  ];
  for(const mutate of mutations){const f=clone(fixture);mutate(f);const before=JSON.stringify(f);
    assert.throws(()=>migrateRoundThtProject(f));assert.equal(JSON.stringify(f),before);}
});

import {readFileSync} from "node:fs";
import {registeredRoundThtReference,addRegisteredRoundTht} from "../site/registered-round-tht.js";
const realCatalog=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
test("real registered JST references migrate ordinary catalog designs, without promotion",()=>{
  for(const [code,count,drill] of [["C158012",2,1],["C144395",4,.9]]){
    const reference=registeredRoundThtReference(code),part=realCatalog.parts.find(p=>p.lcsc===code);
    assert.equal(reference.manufacturerPart,part.manufacturerPart);
    assert.equal(reference.package,part.package);assert.equal(reference.pads.length,count);
    assert.equal(reference.pads[0].x-reference.pads[1].x,2.5);
    assert.ok(reference.pads.every(p=>p.drill===drill&&p.diameter===1.8));
    const f=clone(fixture);f.catalog=clone(realCatalog);f.catalog.parts.push(catalog.parts[0]);
    f.project.components=[c("J1",code,-6,0,180),c("R1",smd.lcsc,6,0)];
    f.project.nets=[{name:"SIGNAL",pins:[pin("J1",String(count)),pin("R1","1")]}];
    f.references=[{ref:"J1",registeredTht:code},{ref:"R1",reference:smd}];f.additionalTht=[];
    const before=JSON.stringify(f),doc=migrateRoundThtProject(f),report=buildRoundThtReviewBoard(doc);
    assert.deepEqual(doc.nets,f.project.nets);assert.equal(report.expectedDrills.length,count);
    assert.equal(report.orderReady,false);assert.equal(JSON.stringify(f),before);
    f.references[0].registeredTht=code==="C158012"?"C144395":"C158012";
    assert.throws(()=>migrateRoundThtProject(f),/code mismatch/);
    f.references[0].registeredTht=code;
    f.catalog.parts.find(p=>p.lcsc===code).manufacturerPart="wrong";
    assert.throws(()=>migrateRoundThtProject(f));
    const added=addRegisteredRoundTht(doc,code,"J2",0,8);
    assert.deepEqual(added.nets,doc.nets);assert.deepEqual(added.routes,doc.routes);
    assert.equal(buildRoundThtReviewBoard(added).expectedDrills.length,count*2);
    assert.throws(()=>addRegisteredRoundTht(doc,code,"J1",0,8));
    assert.throws(()=>buildRoundThtReviewBoard(addRegisteredRoundTht(doc,code,"J2",100,8)));
    reference.pads[0].x=99;
    assert.notEqual(registeredRoundThtReference(code).pads[0].x,99);
  }
  assert.throws(()=>registeredRoundThtReference("__proto__"));
});


function planarFixture(){
 const f=clone(fixture);
 f.version=2;
 f.footprints={parts:{[smd.lcsc]:{pads:clone(smd.pads)}}};
 f.project.routes=[{id:"T1",net:"N1",layer:"top",width:.3,
   from:pin("R1","1"),to:pin("R2","2"),waypoints:[{x:-3,y:-1},{x:3,y:-1}]}];
 return f;
}
test("version 2 preserves exact planar copper in two independent mixed board layouts",()=>{
 for(const rotation of [0,90]){
   const f=planarFixture();
   f.project.components[0].pcb.rotation=rotation;
   f.project.components[1].pcb.rotation=180;
   const before=JSON.stringify(f),doc=migrateRoundThtProject(f);
   const report=buildRoundThtReviewBoard(doc,{includePreview:true});
   assert.deepEqual(doc.routes,f.project.routes);
   assert.deepEqual(doc.nets,f.project.nets);
   assert.equal(report.expectedDrills.length,3);
   assert.equal(report.segments,3);
   assert.equal(report.preview.ratlines.length,0);
   assert.ok(report.preview.segments.every(s=>s.layer==="top"&&s.width===.3));
   assert.deepEqual(report.preview.segments[0].from,{x:rotation===0?-8:-7,y:rotation===0?0:-1});
   assert.deepEqual(report.preview.segments.at(-1).to,{x:6,y:0});
   assert.equal(report.orderReady,false);
   doc.routes[0].waypoints[0].x=8;
   assert.equal(JSON.stringify(f),before);
 }
});
test("planar migration fails closed on any unverified or changed source copper",()=>{
 for(const mutate of [
   f=>delete f.footprints,
   f=>f.footprints.parts={},
   f=>f.footprints.parts[smd.lcsc].pads.pop(),
   f=>f.footprints.parts[smd.lcsc].pads[1].width+=.1,
   f=>f.footprints.parts[smd.lcsc].pads[0].x+=.1,
   f=>f.footprints.parts[smd.lcsc].pads[0].rotation=90,
   f=>f.footprints.parts[smd.lcsc].pads[0].drill=.5,
   f=>f.project.routes[0].layer="bottom",
   f=>{f.project.routes[0].waypoints[0].via={diameter:.7,drill:.3};f.project.routes[0].waypoints[1].via={diameter:.7,drill:.3};},
   f=>f.project.routes[0].extra=true,
   f=>f.project.routes[0].waypoints[0].extra=true,
   f=>f.project.routes[0].waypoints[0]={x:-7,y:-1},
   f=>f.project.routes=[],
   f=>f.project.zones=[{}],
   f=>f.project.silkscreen=[{}],
   f=>f.version=1
 ]){
   const f=planarFixture();mutate(f);const before=JSON.stringify(f);
   assert.throws(()=>migrateRoundThtProject(f));assert.equal(JSON.stringify(f),before);
 }
});

const mosReference=JSON.parse(readFileSync(new URL("../site/reference-c65189.json",import.meta.url),"utf8"));
test("active workspace copy uses frozen independent geometry, preserves planar copper and never mutates source",()=>{
 for(const code of ["C158012","C144395"]){
   const p={schemaVersion:1,name:"mixed copy",board:{width:40,height:30},
     components:[c("Q1",mosReference.lcsc,-7,0),c("Q2",mosReference.lcsc,7,0,180),c("J1",code,0,8)],
     nets:[{name:"N1",pins:[pin("Q1","1"),pin("Q2","1")]},{name:"N2",pins:[pin("J1","1"),pin("Q1","2")]}]};
   const evidence=enableIndependentRegisteredDraftBatch(realCatalog,p,[],[mosReference]);
   p.routes=[{id:"T1",net:"N1",layer:"top",width:.3,from:pin("Q1","1"),to:pin("Q2","1"),waypoints:[{x:0,y:-4}]}];
   const active=resolveWorkspace(realCatalog,workspaceDocument(p,evidence));
   const fp=workspaceEditingFootprints(null,active.evidence);
   const before=JSON.stringify({p,evidence,fp}),doc=copyOrdinaryRoundThtReview(active.project,active.catalog,fp,evidence);
   assert.deepEqual(doc.routes,p.routes);assert.deepEqual(doc.nets,p.nets);
   const report=buildRoundThtReviewBoard(doc,{includePreview:true});
   assert.equal(report.segments,2);assert.equal(report.expectedDrills.length,code==="C158012"?2:4);
   assert.equal(report.orderReady,false);
   const direct=buildOrdinaryRoundThtReview(active.project,active.catalog,fp,evidence);
   assert.deepEqual(direct,report);
   assert.equal(direct.preview.ratlines.length,1);
   assert.equal(direct.independentDrcExecuted,false);
   assert.equal(direct.drillParityVerified,false);
   assert.equal(direct.orderReady,false);
   doc.components[0].reference.pads[0].x=99;
   assert.equal(JSON.stringify({p,evidence,fp}),before);
   for(const bad of [[],[{...evidence[0],registeredDraft:false}], [evidence[0],evidence[0]]])
     assert.throws(()=>copyOrdinaryRoundThtReview(active.project,active.catalog,fp,bad),/freeze/);
   const badFp=clone(fp);badFp.parts[mosReference.lcsc].pads[0].x+=.1;
   assert.throws(()=>copyOrdinaryRoundThtReview(active.project,active.catalog,badFp,evidence),/geometry mismatch/);
   assert.throws(()=>buildOrdinaryRoundThtReview(active.project,active.catalog,badFp,evidence),/geometry mismatch/);
   const via=clone(p);via.routes[0].waypoints=[{x:-2,y:-4,via:{diameter:.7,drill:.3}},{x:2,y:-4,via:{diameter:.7,drill:.3}}];
   assert.throws(()=>copyOrdinaryRoundThtReview(via,active.catalog,fp,evidence));
 }
});
test("all registered THT copy does not require SMD evidence",()=>{
 const p={schemaVersion:1,name:"connectors",board:{width:40,height:30},
   components:[c("J1","C158012",-8,0),c("J2","C144395",8,0)],nets:[{name:"N1",pins:[pin("J1","1"),pin("J2","4")]}]};
 const doc=copyOrdinaryRoundThtReview(p,realCatalog,null,[]);
 assert.deepEqual(doc.nets,p.nets);assert.equal(buildRoundThtReviewBoard(doc).expectedDrills.length,6);
 const before=JSON.stringify(p);
 const direct=buildOrdinaryRoundThtReview(p,realCatalog,null,[]);
 assert.deepEqual(direct,buildRoundThtReviewBoard(doc,{includePreview:true}));
 assert.equal(direct.preview.ratlines.length,1);
 assert.equal(direct.segments,0);
 assert.equal(direct.orderReady,false);
 assert.equal(JSON.stringify(p),before);
 const invalid=clone(realCatalog);invalid.parts.find(p=>p.lcsc==="C158012").manufacturer="wrong";
 assert.throws(()=>copyOrdinaryRoundThtReview(p,invalid,null,[]),/THT identity/);
 const bad=clone(p);bad.components.push(c("R1","C17414",0,-8));
 assert.throws(()=>copyOrdinaryRoundThtReview(bad,realCatalog,null,[]),/freeze/);
 assert.throws(()=>buildOrdinaryRoundThtReview(bad,realCatalog,null,[]),/freeze/);
});


import {createPersistentMixedReviewProject,buildPersistentMixedReview,applyPersistentMixedReviewRouteEdit} from "../site/round-tht-migration.js";
import {validateProject,projectHistory} from "../site/project-model.js";
test("persistent mixed ordinary model retains schematic and validates planar copper after JSON reload",()=>{
 for(const code of ["C158012","C144395"]){
   const p={schemaVersion:1,name:"mixed persistent",board:{width:40,height:30},
     components:[c("Q1",mosReference.lcsc,-7,-5),c("Q2",mosReference.lcsc,7,-5,180),c("J1",code,-7,5),c("J2",code,7,5,180)],
     nets:[{name:"N1",pins:[pin("Q1","1"),pin("Q2","1")]},{name:"N2",pins:[pin("J1","1"),pin("J2","1")]},{name:"N3",pins:[pin("J1","2"),pin("Q1","2")]}]};
   p.nets[2].schematicLabels=[pin("J1","2")];
   const evidence=enableIndependentRegisteredDraftBatch(realCatalog,p,[],[mosReference]);
   p.routes=[{id:"T1",net:"N1",layer:"top",width:.3,from:pin("Q1","1"),to:pin("Q2","1"),waypoints:[{x:0,y:-9}]}];
   const active=resolveWorkspace(realCatalog,workspaceDocument(p,evidence)),fp=workspaceEditingFootprints(null,active.evidence);
   const before=JSON.stringify({p,evidence,fp}),args=[active.catalog,fp,evidence];
   const next=createPersistentMixedReviewProject(active.project,...args);
   assert.equal(next.schemaVersion,3);
   assert.deepEqual(next.routes,p.routes);
   assert.deepEqual(next.nets,p.nets);
   assert.deepEqual(next.components,p.components);
   assert.deepEqual(buildPersistentMixedReview(next,...args),buildOrdinaryRoundThtReview(active.project,...args));
   const edit=(v,e)=>applyPersistentMixedReviewRouteEdit(v,e,...args);
   const bottom={type:"add-route",from:pin("J1","1"),to:pin("J2","1"),layer:"bottom",width:.3};
   const q=edit(next,bottom);
   assert.equal(q.routes[1].layer,"bottom");
   const z=edit(q,{type:"add-route",from:pin("J1","2"),to:pin("Q1","2"),layer:"top",width:.25});
   const w=edit(z,{type:"append-waypoint",id:"T2",point:{x:0,y:8}});
   const report=buildPersistentMixedReview(JSON.parse(JSON.stringify(w)),...args);
   assert.equal(report.expectedDrills.length,code==="C158012"?4:8);
   assert.equal(report.preview.segments.filter(s=>s.layer==="bottom").length,2);
   assert.equal(report.preview.ratlines.length,0);
   assert.equal(report.orderReady,false);
   assert.equal(report.independentDrcExecuted,false);
   assert.deepEqual(w.nets,p.nets);
   assert.deepEqual(w.components,p.components);
   assert.deepEqual(edit(w,{type:"remove-last-waypoint",id:"T2"}),z);
   assert.deepEqual(edit(q,{type:"remove-route",id:"T2"}),next);
   assert.throws(()=>validateProject(w,active.catalog),/schema/);
   assert.throws(()=>validateProject(w,active.catalog,true),/schema/);
   assert.throws(()=>resolveWorkspace(realCatalog,workspaceDocument(w,evidence)),/schema/);
   assert.throws(()=>buildOrdinaryRoundThtReview(w,...args),/schema/);
   assert.throws(()=>edit(q,{...bottom,layer:"top"}),/duplicate persistent/);
   assert.throws(()=>edit(q,{...bottom,to:pin("Q1","2")}));
   assert.throws(()=>edit(q,{type:"add-route",from:pin("J1","2"),to:pin("Q1","2"),layer:"bottom",width:.3}));
   assert.throws(()=>edit(q,{type:"append-waypoint",id:"T2",point:{x:99,y:0}}));
   assert.throws(()=>edit(q,{type:"append-waypoint",id:"T2",point:{x:0,y:0,via:{diameter:.7,drill:.3}}}));
   const changed=clone(fp);changed.parts[mosReference.lcsc].pads[0].x+=.1;
   assert.throws(()=>buildPersistentMixedReview(w,active.catalog,changed,evidence),/geometry mismatch/);
   assert.throws(()=>buildPersistentMixedReview(w,active.catalog,fp,[]),/freeze/);
   const artwork=clone(w);artwork.zones=[{}];
   assert.throws(()=>buildPersistentMixedReview(artwork,...args),/artwork|zone/i);
   assert.equal(JSON.stringify({p,evidence,fp}),before);
 }
});


import {startPersistentMixedReviewDocument,openPersistentMixedReviewDocument,editPersistentMixedReviewDocument,applyPersistentMixedReviewTransaction} from "../site/round-tht-migration.js";
test("persistent mixed review document reopens with frozen evidence and transactional edits",()=>{
 for(const code of ["C158012","C144395"]){
   const p={schemaVersion:1,name:"mixed browser",board:{width:40,height:30},
     components:[c("Q1",mosReference.lcsc,-7,-5),c("J1",code,-7,5),c("J2",code,7,5,180)],
     nets:[{name:"N1",pins:[pin("J1","1"),pin("J2","1")]},{name:"N2",pins:[pin("J1","2"),pin("Q1","2")],schematicLabels:[pin("J1","2")]}]};
   const ev=enableIndependentRegisteredDraftBatch(realCatalog,p,[],[mosReference]);
   const active=resolveWorkspace(realCatalog,workspaceDocument(p,ev)),fp=workspaceEditingFootprints(null,active.evidence);
   const before=JSON.stringify({p,ev,fp});
   const initial=startPersistentMixedReviewDocument(realCatalog,active.project,active.catalog,fp,ev);
   const add={type:"add-route",from:pin("J1","1"),to:pin("J2","1"),layer:"bottom",width:.3};
   const next=editPersistentMixedReviewDocument(realCatalog,initial.document,add);
   const top=editPersistentMixedReviewDocument(realCatalog,next.document,{type:"add-route",from:pin("J1","2"),to:pin("Q1","2"),layer:"top",width:.25});
   const loaded=openPersistentMixedReviewDocument(realCatalog,clone(top.document));
   assert.deepEqual(loaded,top);
   assert.deepEqual(loaded.document.project.nets,p.nets);
   assert.deepEqual(loaded.document.project.components,p.components);
   assert.equal(loaded.report.preview.ratlines.length,0);
   assert.equal(loaded.report.orderReady,false);
   assert.equal(loaded.report.preview.segments.filter(s=>s.layer==="bottom").length,1);
   assert.equal(initial.document.project.routes.length,0);
   const bend=editPersistentMixedReviewDocument(realCatalog,loaded.document,{type:"append-waypoint",id:"T1",point:{x:0,y:8}});
   assert.equal(bend.report.preview.segments.filter(s=>s.layer==="bottom").length,2);
   assert.deepEqual(editPersistentMixedReviewDocument(realCatalog,bend.document,{type:"remove-last-waypoint",id:"T1"}),loaded);
   assert.deepEqual(editPersistentMixedReviewDocument(realCatalog,next.document,{type:"remove-route",id:"T1"}),initial);
   assert.throws(()=>editPersistentMixedReviewDocument(realCatalog,next.document,add));
   assert.throws(()=>openPersistentMixedReviewDocument(realCatalog,{...loaded.document,evidence:[]}),/freeze/);
   assert.throws(()=>openPersistentMixedReviewDocument(realCatalog,{...loaded.document,catalog:realCatalog}));
   const tamper=clone(loaded.document);tamper.evidence[0].candidate.manufacturerPart="fake";
   assert.throws(()=>openPersistentMixedReviewDocument(realCatalog,tamper));
   assert.throws(()=>resolveWorkspace(realCatalog,loaded.document));
   assert.throws(()=>editPersistentMixedReviewDocument(realCatalog,loaded.document,{type:"append-waypoint",id:"T1",point:{x:99,y:0}}));
   assert.equal(JSON.stringify({p,ev,fp}),before);
 }
 const p={schemaVersion:1,name:"all plated",board:{width:30,height:20},
   components:[c("J1","C158012",-5,0),c("J2","C158012",5,0)],nets:[{name:"N1",pins:[pin("J1","1"),pin("J2","1")]}]};
 const doc=startPersistentMixedReviewDocument(realCatalog,p,realCatalog,null,[]).document;
 assert.deepEqual(openPersistentMixedReviewDocument(realCatalog,clone(doc)).document,doc);
});

test("mixed document component transactions keep logical and physical state together",()=>{
 for(const code of ["C158012","C144395"]){
   const p={schemaVersion:1,name:"mixed component edit",board:{width:40,height:30},
     components:[c("Q1",mosReference.lcsc,-7,-5),c("J1",code,-7,5),c("J2",code,7,5,180)],
     nets:[{name:"N1",pins:[pin("J1","1"),pin("J2","1")],schematicLabels:[pin("J1","1")]}]};
   const ev=enableIndependentRegisteredDraftBatch(realCatalog,p,[],[mosReference]);
   const active=resolveWorkspace(realCatalog,workspaceDocument(p,ev)),fp=workspaceEditingFootprints(null,active.evidence);
   const initial=startPersistentMixedReviewDocument(realCatalog,active.project,active.catalog,fp,ev);
   const edit=(v,e)=>editPersistentMixedReviewDocument(realCatalog,v.document,e);
   const routed=edit(initial,{type:"add-route",from:pin("J1","1"),to:pin("J2","1"),layer:"bottom",width:.3});
   const before=JSON.stringify(routed);
   const add=edit(routed,{type:"add-component",lcsc:code,x:0,y:-8,rotation:90});
   assert.equal(add.document.project.components.at(-1).ref,"J3");
   assert.equal(add.report.expectedDrills.length,code==="C158012"?6:12);
   const place=edit(add,{type:"place",view:"pcb",ref:"J3",x:2,y:-7,rotation:180});
   assert.deepEqual(place.document.project.components.at(-1).pcb,{x:2,y:-7,rotation:180});
   const schematic=edit(place,{type:"place",view:"schematic",ref:"J1",x:12,y:4,rotation:90});
   assert.deepEqual(schematic.document.project.components.find(c=>c.ref==="J1").schematic,{x:12,y:4,rotation:90});
   assert.deepEqual(schematic.document.project.routes,routed.document.project.routes);
   assert.deepEqual(schematic.document.project.nets,p.nets);
   assert.equal(schematic.report.board,place.report.board);
   assert.deepEqual(openPersistentMixedReviewDocument(realCatalog,clone(schematic.document)),schematic);
   const removed=edit(schematic,{type:"remove-component",ref:"J3"});
   assert.equal(removed.report.expectedDrills.length,routed.report.expectedDrills.length);
   assert.deepEqual(removed.document.project.routes,routed.document.project.routes);
   const smdAdd=edit(removed,{type:"add-component",lcsc:mosReference.lcsc,x:7,y:-5,rotation:180});
   assert.equal(smdAdd.document.project.components.at(-1).ref,"Q2");
   assert.deepEqual(edit(smdAdd,{type:"remove-component",ref:"Q2"}),removed);
   assert.equal(smdAdd.report.orderReady,false);
   for(const bad of [
      {type:"place",view:"pcb",ref:"J1",x:0,y:0,rotation:90},
      {type:"remove-component",ref:"J1"},
      {type:"remove-component",ref:"missing"},
      {type:"add-component",lcsc:"C17414",x:0,y:0,rotation:0},
      {type:"add-component",lcsc:code,x:99,y:0,rotation:0},
      {type:"add-component",lcsc:code,x:0,y:0,rotation:45},
      {type:"place",view:"pcb",ref:"Q1",x:99,y:0,rotation:0},
      {type:"place",view:"pcb",ref:"Q1",x:0,y:0,rotation:0,side:"bottom"}
   ])assert.throws(()=>edit(routed,bad));
   assert.equal(JSON.stringify(routed),before);
 }
});


test("mixed schematic edits create and detach electrical membership without changing existing copper",()=>{
 for(const code of ["C158012","C144395"]){
   const p={schemaVersion:1,name:"mixed logical edit",board:{width:40,height:30},
     components:[c("Q1",mosReference.lcsc,-7,-5),c("J1",code,-7,5),c("J2",code,7,5,180)],
     nets:[{name:"N1",pins:[pin("J1","1"),pin("J2","1")]}]};
   const ev=enableIndependentRegisteredDraftBatch(realCatalog,p,[],[mosReference]);
   const active=resolveWorkspace(realCatalog,workspaceDocument(p,ev)),fp=workspaceEditingFootprints(null,active.evidence);
   const initial=startPersistentMixedReviewDocument(realCatalog,active.project,active.catalog,fp,ev);
   const edit=(v,e)=>editPersistentMixedReviewDocument(realCatalog,v.document,e);
   const routed=edit(initial,{type:"add-route",from:pin("J1","1"),to:pin("J2","1"),layer:"bottom",width:.3});
   const before=JSON.stringify(routed);
   const connected=edit(routed,{type:"connect-pins",from:pin("J1","2"),to:pin("Q1","1"),waypoints:[]});
   const net=connected.document.project.nets.find(n=>n.name==="Net_1");
   assert.deepEqual(net.pins,[pin("J1","2"),pin("Q1","1")]);
   assert.deepEqual(net.schematicWires,[{id:"W1",from:pin("J1","2"),to:pin("Q1","1"),waypoints:[]}]);
   assert.deepEqual(connected.document.project.routes,routed.document.project.routes);
   assert.equal(connected.report.preview.ratlines.length,1);
   const labelled=edit(connected,{type:"set-schematic-label",...pin("J2","2"),name:"Net_1"});
   assert.deepEqual(labelled.document.project.nets[1].schematicLabels,[pin("J2","2")]);
   assert.equal(labelled.report.preview.ratlines.length,2);
   const unlabelled=edit(labelled,{type:"remove-schematic-label",...pin("J2","2")});
   assert.equal(unlabelled.document.project.nets[1].schematicLabels,undefined);
   assert.deepEqual(unlabelled.document.project.nets[1].pins,labelled.document.project.nets[1].pins);
   const top=edit(unlabelled,{type:"add-route",from:pin("J1","2"),to:pin("Q1","1"),layer:"top",width:.3});
   assert.equal(top.report.segments,routed.report.segments+1);
   assert.deepEqual(openPersistentMixedReviewDocument(realCatalog,clone(top.document)),top);
   const snapshot=JSON.stringify(top);
   for(const bad of [
     {type:"disconnect-schematic-pin",...pin("J1","1")},
     {type:"disconnect-schematic-pin",...pin("Q1","1")},
     {type:"connect-pins",from:pin("J1","1"),to:pin("Q1","1"),waypoints:[]},
     {type:"connect-pins",from:pin("J1","2"),to:pin("Q1","1"),waypoints:[]},
     {type:"connect-pins",from:pin("J1","2"),to:pin("Q1","9"),waypoints:[]},
     {type:"set-schematic-label",...pin("J1","1"),name:"Net_1"},
     {type:"disconnect-schematic-pin",...pin("Q1","3")},
     {type:"disconnect-schematic-pin",...pin("J2","2"),force:true}
   ])assert.throws(()=>edit(top,bad));
   assert.equal(JSON.stringify(top),snapshot);
   const remove=edit(top,{type:"remove-route",id:top.document.project.routes.at(-1).id});
   const detached=edit(remove,{type:"disconnect-schematic-pin",...pin("Q1","1")});
   assert.equal(detached.document.project.nets[1].schematicWires,undefined);
   const last=edit(edit(detached,{type:"disconnect-schematic-pin",...pin("J1","2")}),{type:"disconnect-schematic-pin",...pin("J2","2")});
   assert.deepEqual(last.document.project.nets,routed.document.project.nets);
   assert.deepEqual(last.document.project.routes,routed.document.project.routes);
   assert.equal(last.report.board,routed.report.board);
   assert.equal(last.report.orderReady,false);
   assert.equal(JSON.stringify(routed),before);
 }
});


test("mixed initial waypoint transaction commits all bends or nothing",()=>{
 for(const code of ["C158012","C144395"]){
   const p={schemaVersion:1,name:"mixed initial bends",board:{width:40,height:30},
     components:[c("Q1",mosReference.lcsc,-7,-5),c("J1",code,-7,5),c("J2",code,7,5,180)],
     nets:[{name:"N1",pins:[pin("J1","1"),pin("J2","1")]},{name:"N2",pins:[pin("J1","2"),pin("Q1","1")]}]};
   const ev=enableIndependentRegisteredDraftBatch(realCatalog,p,[],[mosReference]);
   const active=resolveWorkspace(realCatalog,workspaceDocument(p,ev)),fp=workspaceEditingFootprints(null,active.evidence);
   const initial=startPersistentMixedReviewDocument(realCatalog,active.project,active.catalog,fp,ev);
   const edit=(v,e)=>editPersistentMixedReviewDocument(realCatalog,v.document,e);
   const route={type:"add-route",from:pin("J1","1"),to:pin("J2","1"),layer:"bottom",width:.3};
   const waypoints=[{x:-2,y:8},{x:2,y:8}];
   const before=JSON.stringify(initial);
   const bent=edit(initial,{...route,waypoints});
   assert.deepEqual(bent.document.project.routes[0].waypoints,waypoints);
   assert.equal(bent.report.segments,3);
   assert.deepEqual(openPersistentMixedReviewDocument(realCatalog,clone(bent.document)),bent);
   const top=edit(bent,{type:"add-route",from:pin("J1","2"),to:pin("Q1","1"),layer:"top",width:.25,waypoints:[{x:-10,y:0}]});
   assert.equal(top.report.segments,5);
   assert.equal(top.report.preview.ratlines.length,0);
   assert.equal(top.report.orderReady,false);
   for(const bad of [null,[{x:99,y:0}],[{x:0,y:0,via:true}],Array.from({length:101},()=>({x:0,y:0})),[{x:0,y:NaN}],[{x:0,y:0},{x:0,y:0}]]){
      assert.throws(()=>edit(initial,{...route,waypoints:bad}));
      assert.equal(JSON.stringify(initial),before);
   }
   assert.deepEqual(edit(initial,{...route,waypoints:[]}),edit(initial,route));
 }
});


test("persistent mixed through vias preserve endpoints, copper, drill intent and reload",()=>{
 for(const code of ["C158012","C144395"]){
   const p={schemaVersion:1,name:"mixed via paths",board:{width:40,height:30},
     components:[c("Q1",mosReference.lcsc,-7,-5),c("Q2",mosReference.lcsc,7,-5),c("J1",code,-7,5),c("J2",code,7,5,180)],
     nets:[{name:"N1",pins:[pin("J1","1"),pin("Q1","1")]},{name:"N2",pins:[pin("Q1","2"),pin("Q2","2")]},{name:"N3",pins:[pin("J1","2"),pin("J2","2")]}]};
   const ev=enableIndependentRegisteredDraftBatch(realCatalog,p,[],[mosReference]);
   const active=resolveWorkspace(realCatalog,workspaceDocument(p,ev)),fp=workspaceEditingFootprints(null,active.evidence);
   const initial=startPersistentMixedReviewDocument(realCatalog,active.project,active.catalog,fp,ev);
   const edit=(v,e)=>editPersistentMixedReviewDocument(realCatalog,v.document,e);
   const via=(x,y)=>({x,y,via:{diameter:.7,drill:.3}});
   const one={type:"add-route",from:pin("J1","1"),to:pin("Q1","1"),layer:"bottom",width:.25,waypoints:[via(-12,0)]};
   const before=JSON.stringify(initial);
   const a=edit(initial,one);
   assert.deepEqual(a.report.preview.segments.map(s=>s.layer),["bottom","top"]);
   assert.deepEqual(a.report.expectedVias,[{x:-12,y:0,diameter:.7,drill:.3,net:"N1"}]);
   assert.deepEqual(a.report.preview.vias,a.report.expectedVias);
   assert.equal(a.report.expectedDrills.length,code==="C158012"?4:8);
   assert.match(a.report.board,/\(via \(at 88 100\) \(size 0.7\) \(drill 0.3\) \(layers "F.Cu" "B.Cu"\) \(net 1\)/);
   const two={type:"add-route",from:pin("Q1","2"),to:pin("Q2","2"),layer:"top",width:.3,waypoints:[via(-4,-10),via(4,-10)]};
   const b=edit(a,two);
   assert.deepEqual(b.report.preview.segments.map(s=>s.layer),["bottom","top","top","bottom","top"]);
   assert.equal(b.report.expectedVias.length,3);
   assert.equal(b.report.preview.ratlines.length,1);
   assert.deepEqual(openPersistentMixedReviewDocument(realCatalog,clone(b.document)),b);
   assert.equal(b.report.orderReady,false);
   assert.equal(b.report.independentDrcExecuted,false);
   assert.deepEqual(edit(b,{type:"remove-route",id:"T2"}),a);
   assert.deepEqual(edit(a,{type:"remove-route",id:"T1"}),initial);
   for(const invalid of [
     {...one,layer:"top"}, {...one,waypoints:[]}, {...one,waypoints:[via(19.9,0)]},
     {...one,waypoints:[{x:0,y:0,via:{diameter:.3,drill:.25}}]},
     {...one,waypoints:[{x:0,y:0,via:{diameter:.7,drill:.3,toLayer:"top"}}]},
     {...one,waypoints:[{x:0,y:0,via:{diameter:NaN,drill:.3}}]},
     {...two,waypoints:[via(0,-10)]}, {...two,layer:"bottom"}
   ])assert.throws(()=>edit(initial,invalid));
   assert.throws(()=>edit(a,{...two,waypoints:[via(-12,0),via(4,-10)]}),/duplicate via/);
   assert.throws(()=>edit(a,{type:"remove-last-waypoint",id:"T1"}));
   const legacy=copyOrdinaryRoundThtReview(active.project,active.catalog,fp,ev);
   legacy.routes=clone(a.document.project.routes);
   assert.throws(()=>buildRoundThtReviewBoard(legacy));
   assert.throws(()=>validateProject(b.document.project,active.catalog),/schema/);
   assert.deepEqual(b.document.project.nets,p.nets);
   assert.equal(JSON.stringify(initial),before);
 }
});

test("mixed project settings preserve copper and evidence; history restores whole documents",()=>{
 for(const code of ["C158012","C144395"]){
   const p={schemaVersion:1,name:"mixed settings",board:{width:40,height:30},
     components:[c("Q1",mosReference.lcsc,-7,-5),c("J1",code,-7,5)],
     nets:[{name:"N1",pins:[pin("J1","1"),pin("Q1","1")]}]};
   const ev=enableIndependentRegisteredDraftBatch(realCatalog,p,[],[mosReference]);
   const active=resolveWorkspace(realCatalog,workspaceDocument(p,ev)),fp=workspaceEditingFootprints(null,active.evidence);
   const initial=startPersistentMixedReviewDocument(realCatalog,active.project,active.catalog,fp,ev);
   const edit=(v,e)=>editPersistentMixedReviewDocument(realCatalog,v.document,e);
   const routed=edit(initial,{type:"add-route",from:pin("J1","1"),to:pin("Q1","1"),layer:"bottom",width:.25,waypoints:[{x:-12,y:0,via:{diameter:.7,drill:.3}}]});
   const before=JSON.stringify(routed);
   const settings={type:"board-settings",name:"enlarged",width:46,height:34};
   const enlarged=edit(routed,settings);
   assert.deepEqual(enlarged.document.project,{...routed.document.project,name:"enlarged",board:{width:46,height:34}});
   assert.deepEqual(enlarged.document.evidence,routed.document.evidence);
   assert.deepEqual(enlarged.report.preview.segments,routed.report.preview.segments);
   assert.deepEqual(enlarged.report.expectedVias,routed.report.expectedVias);
   assert.equal(enlarged.report.orderReady,false);
   assert.deepEqual(openPersistentMixedReviewDocument(realCatalog,clone(enlarged.document)),enlarged);
   for(const bad of [{...settings,width:5},{...settings,width:24},{...settings,name:" "},{...settings,height:NaN},{...settings,extra:true}]){
      assert.throws(()=>edit(routed,bad));
      assert.equal(JSON.stringify(routed),before);
   }
   let history=projectHistory(null,"reset",initial.document);
   history=projectHistory(history,"edit",routed.document);
   history=projectHistory(history,"edit",enlarged.document);
   history=projectHistory(history,"undo");
   assert.deepEqual(openPersistentMixedReviewDocument(realCatalog,history.current),routed);
   history=projectHistory(history,"undo");
   assert.deepEqual(openPersistentMixedReviewDocument(realCatalog,history.current),initial);
   history=projectHistory(history,"redo");
   assert.deepEqual(openPersistentMixedReviewDocument(realCatalog,history.current),routed);
   history=projectHistory(history,"edit",edit(routed,{...settings,name:"branch"}).document);
   assert.equal(history.future.length,0);
 }
});

test("mixed AI batch is atomic, exact-base bound and preserves evidence",()=>{
 for(const code of ["C158012","C144395"]){
   const p={schemaVersion:1,name:"mixed batch",board:{width:40,height:30},
     components:[c("Q1",mosReference.lcsc,-7,-5),c("J1",code,-7,5)],
     nets:[{name:"N1",pins:[pin("J1","1"),pin("Q1","1")]}]};
   const ev=enableIndependentRegisteredDraftBatch(realCatalog,p,[],[mosReference]);
   const active=resolveWorkspace(realCatalog,workspaceDocument(p,ev)),fp=workspaceEditingFootprints(null,active.evidence);
   const initial=startPersistentMixedReviewDocument(realCatalog,active.project,active.catalog,fp,ev);
   const before=JSON.stringify(initial);
   const route={type:"add-route",from:pin("J1","1"),to:pin("Q1","1"),layer:"bottom",width:.25,waypoints:[{x:-12,y:0,via:{diameter:.7,drill:.3}}]};
   const settings={type:"board-settings",name:"batch enlarged",width:46,height:34};
   const tx={version:1,baseDocument:clone(initial.document),edits:[route,settings]};
   const apply=t=>applyPersistentMixedReviewTransaction(realCatalog,initial.document,t);
   const next=apply(tx);
   const first=editPersistentMixedReviewDocument(realCatalog,initial.document,route);
   assert.deepEqual(next,editPersistentMixedReviewDocument(realCatalog,first.document,settings));
   assert.deepEqual(next.document.evidence,initial.document.evidence);
   assert.equal(next.report.expectedVias.length,1);
   assert.equal(next.report.orderReady,false);
   assert.equal(JSON.stringify(initial),before);
   for(const invalid of [
     {...tx,version:2},{...tx,extra:true},{...tx,edits:[]},{...tx,edits:Array(17).fill(settings)},
     {...tx,baseDocument:first.document},{...tx,edits:[route,{...settings,width:5}]},
     {...tx,edits:[route,route]},{...tx,edits:[settings,{type:"unknown"}]}
   ]){
     assert.throws(()=>apply(invalid));
     assert.equal(JSON.stringify(initial),before);
   }
   assert.throws(()=>applyPersistentMixedReviewTransaction(realCatalog,next.document,tx),/stale/);
   let history=projectHistory(null,"reset",initial.document);
   history=projectHistory(history,"edit",next.document);
   history=projectHistory(history,"undo");
   assert.deepEqual(history.current,initial.document);
   history=projectHistory(history,"redo");
   assert.deepEqual(history.current,next.document);
 }
});

import {createBlankMixedReviewDocument} from "../site/round-tht-migration.js";
test("blank mixed editing retains frozen evidence, permits SMD-first and rejects incomplete output",()=>{
 for(const code of ["C158012","C144395"]){
   const p={schemaVersion:1,name:"evidence source",board:{width:40,height:30},components:[c("Q1",mosReference.lcsc,0,0)],nets:[]};
   const ev=enableIndependentRegisteredDraftBatch(realCatalog,p,[],[mosReference]);
   const blank=createBlankMixedReviewDocument(realCatalog,"Blank "+code,40,30,ev);
   const edit=(v,e)=>editPersistentMixedReviewDocument(realCatalog,v.document,e);
   assert.deepEqual(blank.report.preview,{pads:[],segments:[],ratlines:[]});
   assert.equal(blank.report.board,null);
   assert.equal(blank.report.orderReady,false);
   assert.deepEqual(openPersistentMixedReviewDocument(realCatalog,clone(blank.document)),blank);
   assert.throws(()=>createBlankMixedReviewDocument(realCatalog,"Too small",4,30));
   const bad=clone(blank.document);bad.project.nets=[{name:"EMPTY",pins:[]}];
   assert.throws(()=>openPersistentMixedReviewDocument(realCatalog,bad));
   const smd=edit(blank,{type:"add-component",lcsc:mosReference.lcsc,x:7,y:0,rotation:0});
   assert.equal(smd.report.board,null);assert.equal(smd.report.preview.pads.length,3);
   assert.deepEqual(edit(smd,{type:"remove-component",ref:"Q1"}),blank);
   const mixed=edit(smd,{type:"add-component",lcsc:code,x:-7,y:0,rotation:0});
   assert.ok(mixed.report.board.includes("kicad_pcb"));
   const connected=edit(mixed,{type:"connect-pins",from:pin("J1","1"),to:pin("Q1","2"),waypoints:[]});
   assert.equal(connected.report.preview.ratlines.length,1);
   const routed=edit(connected,{type:"add-route",from:pin("J1","1"),to:pin("Q1","2"),layer:"top",width:.25});
   assert.equal(routed.report.preview.ratlines.length,0);
   assert.equal(routed.report.orderReady,false);
   assert.deepEqual(openPersistentMixedReviewDocument(realCatalog,clone(routed.document)),routed);
   assert.equal(blank.document.project.components.length,0);
 }
});

test("mixed workspace reserves new independent references directly and preserves routed geometry",()=>{
 const bufferReference=JSON.parse(readFileSync(new URL("../site/reference-c23654.json",import.meta.url),"utf8"));
 const add=(...references)=>({type:"add-independent-references",references});
 for(const code of ["C158012","C144395"]){
   const blank=createBlankMixedReviewDocument(realCatalog,"Independent "+code,40,30);
   const edit=(v,e)=>editPersistentMixedReviewDocument(realCatalog,v.document,e);
   const before=JSON.stringify(blank);
   const invalid=clone(bufferReference);invalid.manufacturerPart="wrong";
   assert.throws(()=>edit(blank,add(mosReference,invalid)));
   assert.throws(()=>edit(blank,add(mosReference,mosReference)));
   assert.throws(()=>edit(blank,add()));
   assert.equal(JSON.stringify(blank),before);
   const chosen=edit(blank,add(mosReference));
   assert.deepEqual(chosen.document.project,blank.document.project);
   assert.equal(chosen.document.evidence.length,1);
   assert.deepEqual(chosen.report.preview,blank.report.preview);
   assert.equal(chosen.report.board,null);
   assert.throws(()=>edit(chosen,add(mosReference)));
   let next=edit(chosen,{type:"add-component",lcsc:mosReference.lcsc,x:7,y:0,rotation:0});
   next=edit(next,{type:"add-component",lcsc:code,x:-7,y:0,rotation:0});
   next=edit(next,{type:"connect-pins",from:pin("J1","1"),to:pin("Q1","2"),waypoints:[]});
   const routed=edit(next,{type:"add-route",from:pin("J1","1"),to:pin("Q1","2"),layer:"top",width:.25});
   const extended=edit(routed,add(bufferReference));
   assert.deepEqual(extended.document.project,routed.document.project);
   assert.deepEqual(extended.report.preview,routed.report.preview);
   assert.equal(extended.document.evidence.length,2);
   assert.deepEqual(openPersistentMixedReviewDocument(realCatalog,clone(extended.document)),extended);
   assert.equal(extended.report.orderReady,false);
   const tx=applyPersistentMixedReviewTransaction(realCatalog,blank.document,{version:1,baseDocument:blank.document,edits:[add(bufferReference),{type:"add-component",lcsc:bufferReference.lcsc,x:0,y:0,rotation:0}]});
   assert.equal(tx.document.project.components[0].lcsc,bufferReference.lcsc);
   assert.equal(tx.report.board,null);
   assert.throws(()=>enableIndependentRegisteredDraftBatch(realCatalog,{...blank.document.project,schemaVersion:1},[],[mosReference]));
   assert.equal(JSON.stringify(blank),before);
 }
});

test("mixed unused reference lifecycle preserves placed geometry and supports atomic replacement",()=>{
 const bufferReference=JSON.parse(readFileSync(new URL("../site/reference-c23654.json",import.meta.url),"utf8"));
 const add=(...references)=>({type:"add-independent-references",references});
 const remove=(...ids)=>({type:"remove-unused-independent-references",ids});
 for(const code of ["C158012","C144395"]){
   const blank=createBlankMixedReviewDocument(realCatalog,"Prune "+code,40,30);
   const edit=(v,e)=>editPersistentMixedReviewDocument(realCatalog,v.document,e);
   const frozen=edit(blank,add(mosReference,bufferReference));
   assert.deepEqual(edit(frozen,remove(mosReference.lcsc,bufferReference.lcsc)),blank);
   let next=edit(frozen,{type:"add-component",lcsc:mosReference.lcsc,x:7,y:0,rotation:0});
   assert.throws(()=>edit(next,remove(mosReference.lcsc)));
   next=edit(next,{type:"add-component",lcsc:code,x:-7,y:0,rotation:0});
   next=edit(next,{type:"connect-pins",from:pin("J1","1"),to:pin("Q1","2"),waypoints:[]});
   const routed=edit(next,{type:"add-route",from:pin("J1","1"),to:pin("Q1","2"),layer:"top",width:.25});
   const before=JSON.stringify(routed);
   for(const bad of [remove(),remove("C999999999999"),remove(bufferReference.lcsc,bufferReference.lcsc),remove(bufferReference.lcsc,mosReference.lcsc),{...remove(bufferReference.lcsc),extra:true}]){
     assert.throws(()=>edit(routed,bad));
     assert.equal(JSON.stringify(routed),before);
   }
   const pruned=edit(routed,remove(bufferReference.lcsc));
   assert.deepEqual(pruned.document.project,routed.document.project);
   assert.deepEqual(pruned.report,routed.report);
   assert.equal(pruned.document.evidence.length,1);
   assert.throws(()=>edit(pruned,{type:"add-component",lcsc:bufferReference.lcsc,x:0,y:8,rotation:0}));
   assert.deepEqual(openPersistentMixedReviewDocument(realCatalog,clone(pruned.document)),pruned);
   let history=projectHistory(null,"reset",routed.document);
   history=projectHistory(history,"edit",pruned.document);
   history=projectHistory(history,"undo");
   assert.deepEqual(history.current,routed.document);
   history=projectHistory(history,"redo");
   assert.deepEqual(history.current,pruned.document);
   const replacement={...bufferReference,datum:bufferReference.datum+"; explicit replacement review"};
   const apply=edits=>applyPersistentMixedReviewTransaction(realCatalog,routed.document,{version:1,baseDocument:routed.document,edits});
   const replaced=apply([remove(bufferReference.lcsc),add(replacement)]);
   assert.deepEqual(replaced.report,routed.report);
   assert.deepEqual(replaced.document.evidence[1].preview.independentReference,replacement);
   assert.throws(()=>apply([remove(bufferReference.lcsc),add({...replacement,manufacturerPart:"wrong"})]));
   assert.equal(JSON.stringify(routed),before);
 }
});

import {routePersistentMixedDocument,mixedRoutingInput} from "../scripts/mixed-route-plan.js";
test("common two-layer autoroute admits SMD-only and THT-only designs without dummy parts",()=>{
 // The existing audited direct path should handle these separated straight rows.
 class UnexpectedSolver { constructor(){throw Error("expected audited direct path");} }
 for(const code of ["C65189","C158012"])for(const count of [2,3]){
   let state=createBlankMixedReviewDocument(realCatalog,"Single mounting family",40,30);
   const edit=e=>{state=editPersistentMixedReviewDocument(realCatalog,state.document,e)};
   if(code===mosReference.lcsc)edit({type:"add-independent-references",references:[mosReference]});
   for(let i=0;i<count;i++)edit({type:"add-component",lcsc:code,x:0,y:(i-1)*8,rotation:0});
   const refs=state.document.project.components.map(c=>c.ref);
   for(let i=1;i<count;i++)edit({type:"connect-pins",from:pin(refs[i-1],"1"),to:pin(refs[i],"1"),waypoints:[]});
   const before=JSON.stringify(state.document);
   if(count===2){
     const input=mixedRoutingInput(state.document.project,state.report);
     assert.equal(input.connections.length,1);
     assert.ok(input.obstacles.every(o=>o.layers.length===(code===mosReference.lcsc?1:2)));
   }
   const candidate=routePersistentMixedDocument(realCatalog,state.document,UnexpectedSolver);
   const reopened=openPersistentMixedReviewDocument(realCatalog,candidate);
   assert.equal(candidate.project.routes.length,count-1);
   assert.equal(reopened.report.preview.ratlines.length,0);
   assert.deepEqual(candidate.evidence,state.document.evidence);
   assert.deepEqual(candidate.project.components,state.document.project.components);
   assert.equal(reopened.report.orderReady,false);
   if(code===mosReference.lcsc)assert.equal(reopened.report.board,null);
   assert.equal(JSON.stringify(state.document),before);
 }
 const blank=createBlankMixedReviewDocument(realCatalog,"Empty",40,30);
 assert.throws(()=>routePersistentMixedDocument(realCatalog,blank.document,UnexpectedSolver),/verified pads required/);
});

test("SMD-only persistent routes use top endpoints, validate vias and retain export gate",()=>{
  let state=createBlankMixedReviewDocument(realCatalog,"SMD-only vias",40,30);
  const edit=e=>{state=editPersistentMixedReviewDocument(realCatalog,state.document,e)};
  edit({type:"add-independent-references",references:[mosReference]});
  for(const x of [-7,7])edit({type:"add-component",lcsc:mosReference.lcsc,x,y:0,rotation:0});
  const [a,b]=state.document.project.components.map(c=>pin(c.ref,"1"));
  edit({type:"connect-pins",from:a,to:b,waypoints:[]});
  const before=JSON.stringify(state.document);
  const route={type:"add-route",from:a,to:b,layer:"top",width:.25};
  const via=x=>({x,y:3,via:{diameter:.6,drill:.3}});
  const apply=e=>editPersistentMixedReviewDocument(realCatalog,state.document,e);
  assert.throws(()=>apply({...route,layer:"bottom",waypoints:[via(-3)]}),/top start layer/);
  assert.throws(()=>apply({...route,waypoints:[via(-3)]}),/even number/);
  assert.throws(()=>apply({...route,waypoints:[{x:-3,y:3,via:{diameter:.3,drill:.3}},via(3)]}),/Invalid through-via/);
  const routed=apply({...route,waypoints:[via(-3),via(3)]});
  const reopened=openPersistentMixedReviewDocument(realCatalog,routed.document);
  assert.deepEqual(reopened.report.preview.segments.map(s=>s.layer),["top","bottom","top"]);
  assert.equal(reopened.report.expectedVias.length,2);
  assert.equal(reopened.report.preview.ratlines.length,0);
  assert.equal(reopened.report.board,null);
  assert.equal(reopened.report.orderReady,false);
  assert.equal(JSON.stringify(state.document),before);
});

 
// A design-local part must be independently admitted on every open. The
// synthetic geometry here exercises model behavior, not LM358DR dimensions.
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {partReviewRequest,searchResults} from "../site/live-part-search.js";
const [localCandidate]=JSON.parse(readFileSync(new URL("../library/candidates/lm358dr.json",import.meta.url),"utf8"));
const localBase={version:1,parts:realCatalog.parts.filter(p=>p.lcsc!==localCandidate.lcsc)};
const [localHit]=searchResults({components:[{lcsc:5423,mfr:"LM358DR",package:"soic-8"}]},"C5423",localBase);
const localRequest=partReviewRequest(localHit,"C5423","2026-12-01T04:30:00.000Z");
const localReference={format:"pcbwb-exact-footprint-reference",version:1,units:"mm",
  lcsc:localCandidate.lcsc,manufacturerPart:localCandidate.manufacturerPart,package:localCandidate.package,
  source:"https://example.invalid/fixture",drawing:"Synthetic test only",datum:"Synthetic datum",
  pads:Array.from({length:8},(_,i)=>({pin:String(i+1),x:i<4?-2:2,y:(i%4-1.5)*1.27,
    width:1,height:.6,rotation:0,shape:"rect"}))};
const localOptions={localImporter:importReviewedPart};
const localAdd={type:"add-local-independent-part",request:localRequest,candidate:localCandidate,reference:localReference};
test("explicit common local library supports SMD and mixed placement, route and reload without catalog writes",()=>{
  for(const mixed of [false,true]){
    const blank=createBlankMixedReviewDocument(localBase,"Local review",40,30);
    const before=JSON.stringify([localBase,blank,localAdd]);
    const edits=[localAdd,
      {type:"add-component",lcsc:localCandidate.lcsc,x:-7,y:0,rotation:0},
      {type:"add-component",lcsc:mixed?"C158012":localCandidate.lcsc,x:7,y:0,rotation:0}];
    const a=pin("U1","5"),b=pin(mixed?"J1":"U2","1");
    edits.push({type:"connect-pins",from:a,to:b,waypoints:[]},{type:"add-route",from:a,to:b,layer:"top",width:.25});
    const next=applyPersistentMixedReviewTransaction(localBase,blank.document,
      {version:1,baseDocument:blank.document,edits},localOptions);
    assert.equal(next.document.project.components.length,2);
    assert.equal(next.document.project.routes.length,1);
    assert.equal(next.report.preview.pads.length,mixed?10:16);
    assert.equal(next.report.orderReady,false);
    assert.equal(next.report.independentDrcExecuted,false);
    assert.deepEqual(openPersistentMixedReviewDocument(localBase,clone(next.document),localOptions),next);
    assert.throws(()=>openPersistentMixedReviewDocument(localBase,next.document));
    assert.throws(()=>editPersistentMixedReviewDocument(localBase,next.document,{type:"remove-unused-local-independent-part",lcsc:localCandidate.lcsc},localOptions));
    assert.equal(JSON.stringify([localBase,blank,localAdd]),before);
  }
});
test("common local admission rejects conflicting identity, unsafe flags, duplicate parts and changed geometry",()=>{
  const blank=createBlankMixedReviewDocument(localBase,"Local negative",40,30);
  const apply=e=>editPersistentMixedReviewDocument(localBase,blank.document,e,localOptions);
  assert.throws(()=>editPersistentMixedReviewDocument(localBase,blank.document,localAdd));
  for(const e of [
    {...localAdd,candidate:{...localCandidate,geometryReviewed:true}},
    {...localAdd,request:{...localRequest,orderReady:true}},
    {...localAdd,reference:{...localReference,manufacturerPart:"WRONG"}},
    {...localAdd,reference:{...localReference,pads:localReference.pads.slice(0,-1)}}
  ])assert.throws(()=>apply(e));
  const next=apply(localAdd);
  assert.throws(()=>editPersistentMixedReviewDocument(localBase,next.document,localAdd,localOptions),/duplicate/);
  const altered=clone(next.document);
  altered.evidence[0].preview.previewPads[0].x+=.1;
  assert.throws(()=>openPersistentMixedReviewDocument(localBase,altered,localOptions));
  const removed=editPersistentMixedReviewDocument(localBase,next.document,{type:"remove-unused-local-independent-part",lcsc:localCandidate.lcsc},localOptions);
  assert.deepEqual(removed,blank);
  assert.equal(blank.document.evidence.length,0);
});

import {exportPersistentMixedLogicalBundle,importPersistentMixedLogicalBundle} from "../site/round-tht-migration.js";
test("portable local logical bundle explicitly re-admits used evidence, for SMD and mixed designs",()=>{
  for(const mixed of [false,true]){
    const blank=createBlankMixedReviewDocument(localBase,"Local portable",40,30);
    const edits=[localAdd,
      {type:"add-component",lcsc:localCandidate.lcsc,x:-7,y:0,rotation:0},
      {type:"add-component",lcsc:mixed?"C158012":localCandidate.lcsc,x:7,y:0,rotation:0},
      {type:"connect-pins",from:pin("U1","5"),to:pin(mixed?"J1":"U2","1"),waypoints:[]},
      {type:"add-route",from:pin("U1","5"),to:pin(mixed?"J1":"U2","1"),layer:"top",width:.25}];
    const state=applyPersistentMixedReviewTransaction(localBase,blank.document,
      {version:1,baseDocument:blank.document,edits},localOptions);
    const before=JSON.stringify([localBase,state]);
    assert.throws(()=>exportPersistentMixedLogicalBundle(localBase,state.document));
    const bundle=exportPersistentMixedLogicalBundle(localBase,state.document,localOptions);
    assert.equal(bundle.evidence.length,1);
    assert.equal(bundle.orderReady,false);
    assert.throws(()=>importPersistentMixedLogicalBundle(localBase,bundle));
    const next=importPersistentMixedLogicalBundle(localBase,clone(bundle),localOptions);
    assert.deepEqual(next.document.project.routes,[]);
    assert.equal(next.document.project.components.length,2);
    assert.equal(next.report.preview.pads.length,mixed?10:16);
    assert.equal(next.report.orderReady,false);
    assert.deepEqual(exportPersistentMixedLogicalBundle(localBase,next.document,localOptions),bundle);
    const altered=clone(bundle);
    altered.evidence[0].preview.previewPads[0].x+=.1;
    const wrongIdentity=clone(bundle);
    wrongIdentity.netlist.components.find(c=>c.lcsc===localCandidate.lcsc).manufacturerPart="WRONG";
    for(const bad of [altered,wrongIdentity,{...bundle,orderReady:true},{...bundle,evidence:[]},
        {...bundle,evidence:[...bundle.evidence,...bundle.evidence]}])
      assert.throws(()=>importPersistentMixedLogicalBundle(localBase,bad,localOptions));
    assert.equal(JSON.stringify([localBase,state]),before);
  }
  const empty=createBlankMixedReviewDocument(localBase,"Unused local",40,30);
  const unused=editPersistentMixedReviewDocument(localBase,empty.document,localAdd,localOptions);
  const portable=exportPersistentMixedLogicalBundle(localBase,unused.document,localOptions);
  assert.deepEqual(portable.evidence,[]);
  assert.throws(()=>importPersistentMixedLogicalBundle(localBase,{...portable,evidence:unused.document.evidence},localOptions));
});

import {openCommonFourLayerReviewDocument,upgradeCommonFourLayerReviewDocument} from "../site/round-tht-migration.js";
test("common four-layer upgrade preserves source and enables explicit inner copper for SMD and mixed fixtures",()=>{
  for(const mixed of [false,true]){
    const blank=createBlankMixedReviewDocument(localBase,"Four layer common",40,30);
    const a=pin("U1","5"),b=pin(mixed?"J1":"U2","1");
    const edits=[localAdd,{type:"add-component",lcsc:localCandidate.lcsc,x:-7,y:0,rotation:0},
      {type:"add-component",lcsc:mixed?"C158012":localCandidate.lcsc,x:7,y:0,rotation:0},
      {type:"connect-pins",from:a,to:b,waypoints:[]},
      {type:"add-route",from:a,to:b,layer:"top",width:.25,
       waypoints:[{x:-3,y:4,via:{diameter:.7,drill:.3}},{x:3,y:4,via:{diameter:.7,drill:.3}}]}];
    const state=applyPersistentMixedReviewTransaction(localBase,blank.document,
      {version:1,baseDocument:blank.document,edits},localOptions);
    const snapshot=JSON.stringify(state.document);
    const upgraded=upgradeCommonFourLayerReviewDocument(localBase,state.document,localOptions);
    assert.equal(upgraded.document.project.schemaVersion,4);
    assert.equal(upgraded.document.project.board.copperLayerCount,4);
    assert.deepEqual(upgraded.document.project.components,state.document.project.components);
    assert.deepEqual(upgraded.document.project.nets,state.document.project.nets);
    assert.deepEqual(upgraded.document.evidence,state.document.evidence);
    assert.deepEqual(upgraded.report.preview.segments,state.report.preview.segments);
    assert.throws(()=>openPersistentMixedReviewDocument(localBase,upgraded.document,localOptions));
    const inner=clone(upgraded.document);
    inner.project.routes[0].waypoints[0].via.toLayer="inner1";
    const report=openCommonFourLayerReviewDocument(localBase,inner,localOptions).report;
    assert.deepEqual(report.preview.segments.map(s=>s.layer),["top","inner1","top"]);
    // Editor-only net/route sidecar must never alter the exact plot-audit schema.
    for(const doc of [state.document,inner]){
      const normal=openCommonZonedSilkEditorDocument(localBase,doc,localOptions);
      const editor=openCommonZonedSilkEditorDocument(localBase,doc,{...localOptions,includeRouteIdentity:true});
      assert.deepEqual(editor.document,normal.document);
      assert.deepEqual(editor.report.preview,normal.report.preview);
      assert.equal(editor.report.board,normal.report.board);
      assert.equal(Object.hasOwn(normal.report,"clearanceSegments"),false);
      assert.ok(editor.report.clearanceSegments.length>0);
      assert.deepEqual(editor.report.clearanceSegments.map(({net,routeId,...geometry})=>{
        assert.equal(net,doc.project.routes[0].net);
        assert.equal(routeId,doc.project.routes[0].id);
        return geometry;
      }),normal.report.preview.segments);
      for(const segment of normal.report.preview.segments)
        assert.deepEqual(Object.keys(segment).sort(),["from","layer","to","width"]);
    }
    assert.match(report.board,/\(layer "In1.Cu"\)/);
    assert.match(report.board,/"In2.Cu" signal/);
    assert.equal(report.expectedVias.length,2);
    assert.equal(report.expectedDrills.length,mixed?2:0);
    assert.equal(report.orderReady,false);
    assert.equal(report.independentDrcExecuted,false);
    assert.equal(report.scope,"four-layer-detached-review-only");
    const zoned=clone(inner);
    zoned.project.zones=[{id:"Z1",net:inner.project.nets[0].name,layer:"inner2",
      clearance:.25,bounds:{xMin:-15,yMin:-10,xMax:15,yMax:10}}];
    const zr=openCommonFourLayerReviewDocument(localBase,zoned,localOptions);
    assert.equal(zr.report.board,null);
    assert.deepEqual(zr.document,zoned);
    for(const mutate of [
      d=>d.project.board.copperLayerCount=2,d=>d.project.board.extra=1,
      d=>delete d.project.routes[0].waypoints[0].via.toLayer,
      d=>d.project.routes[0].waypoints[0].via.toLayer="top",
      d=>d.project.routes[0].waypoints[0].via.toLayer="inner3",
      d=>d.project.routes[0].waypoints[1].via.toLayer="bottom",
      d=>d.project.routes[0].layer="inner1",
      d=>d.project.zones=[{...zoned.project.zones[0],layer:"inner3"}],
      d=>d.project.zones=[{...zoned.project.zones[0],bounds:{xMin:-30,yMin:-10,xMax:15,yMax:10}}]
    ]){
      // A plated destination is available on bottom, unlike an SMD endpoint.
      const bad=clone(inner);mutate(bad);
      if(mixed&&bad.project.routes[0].waypoints[1].via.toLayer==="bottom")
        assert.equal(openCommonFourLayerReviewDocument(localBase,bad,localOptions).report.preview.segments.at(-1).layer,"bottom");
      else assert.throws(()=>openCommonFourLayerReviewDocument(localBase,bad,localOptions));
    }
    assert.equal(JSON.stringify(state.document),snapshot);
  }
});


import {routeCommonFourLayerDocument} from "../scripts/common-four-layer-route-plan.js";
import {inspectCommonFourLayerRouteCandidate} from "../site/native-route-candidate.js";
test("common four-layer autorouting preserves existing copper, evidence and source for both mounting families",()=>{
  class UnexpectedSolver { constructor(){throw Error("expected audited fast path");} }
  for(const code of ["C65189","C158012"]){
    let state=createBlankMixedReviewDocument(realCatalog,"Four layer autoroute",40,30);
    const edit=e=>{state=editPersistentMixedReviewDocument(realCatalog,state.document,e)};
    if(code===mosReference.lcsc)edit({type:"add-independent-references",references:[mosReference]});
    for(let i=0;i<3;i++)edit({type:"add-component",lcsc:code,x:0,y:(i-1)*8,rotation:0});
    const refs=state.document.project.components.map(c=>c.ref);
    for(let i=1;i<3;i++)edit({type:"connect-pins",from:pin(refs[i-1],"1"),to:pin(refs[i],"1"),waypoints:[]});
    edit({type:"add-route",from:pin(refs[0],"1"),to:pin(refs[1],"1"),layer:"top",width:.25,waypoints:[]});
    const four=upgradeCommonFourLayerReviewDocument(realCatalog,state.document);
    const before=JSON.stringify(four.document);
    const candidate=routeCommonFourLayerDocument(realCatalog,four.document,UnexpectedSolver);
    const reopened=openCommonFourLayerReviewDocument(realCatalog,candidate);
    assert.equal(candidate.project.routes.length,2);
    assert.deepEqual(candidate.project.routes[0],four.document.project.routes[0]);
    assert.notEqual(candidate.project.routes[1].id,candidate.project.routes[0].id);
    assert.equal(reopened.report.preview.ratlines.length,0);
    assert.deepEqual(candidate.evidence,four.document.evidence);
    assert.deepEqual(candidate.project.components,four.document.project.components);
    assert.deepEqual(candidate.project.nets,four.document.project.nets);
    assert.equal(reopened.report.orderReady,false);
    assert.equal(reopened.report.independentDrcExecuted,false);
    assert.deepEqual(inspectCommonFourLayerRouteCandidate(realCatalog,four.document,candidate).document,candidate);
    const candidateBefore=JSON.stringify(candidate);
    for(const mutate of [
      d=>d.project.name+=" changed",
      d=>d.project.components[0].schematic.x+=1,
      d=>d.project.routes[0].width=.3,
      d=>d.project.routes[1].width=.3,
      d=>d.project.routes.pop(),
      d=>d.project.routes.reverse()
    ]){
      const bad=clone(candidate);mutate(bad);
      assert.throws(()=>inspectCommonFourLayerRouteCandidate(realCatalog,four.document,bad));
    }
    assert.equal(JSON.stringify(candidate),candidateBefore);
    assert.throws(()=>routeCommonFourLayerDocument(realCatalog,candidate,UnexpectedSolver),/missing terminal connections/);
    assert.throws(()=>routeCommonFourLayerDocument(realCatalog,state.document,UnexpectedSolver));
    assert.equal(JSON.stringify(four.document),before);
  }
});

test("common four-layer autoroute uses an inner layer around a foreign top zone reservation",()=>{
  class UnexpectedSolver { constructor(){throw Error("expected audited via escape");} }
  let state=createBlankMixedReviewDocument(realCatalog,"Four layer zone barrier",40,30);
  const edit=e=>{state=editPersistentMixedReviewDocument(realCatalog,state.document,e)};
  for(const x of [-8,8])edit({type:"add-component",lcsc:"C158012",x,y:0,rotation:0});
  const [a,b]=state.document.project.components.map(c=>c.ref);
  for(const p of ["1","2"])edit({type:"connect-pins",from:pin(a,p),to:pin(b,p),waypoints:[]});
  // JST pin 1 is right of pin 2. A straight pin-2 trace crosses the
  // left connector pin 1 and makes the starting terminal a foreign short.
  // Detour below both connectors so only the zone forces the inner escape.
  edit({type:"add-route",from:pin(a,"2"),to:pin(b,"2"),layer:"top",width:.25,
    waypoints:[{x:-9.25,y:-5},{x:6.75,y:-5}]});
  const {document}=upgradeCommonFourLayerReviewDocument(realCatalog,state.document);
  document.project.zones=[{id:"Z1",net:document.project.routes[0].net,layer:"top",clearance:.25,
    bounds:{xMin:-1,xMax:1,yMin:-14.4,yMax:14.4}}];
  const before=JSON.stringify(document);
  const candidate=routeCommonFourLayerDocument(realCatalog,document,UnexpectedSolver);
  const {report}=openCommonFourLayerReviewDocument(realCatalog,candidate);
  assert.equal(report.preview.ratlines.length,0);
  assert.ok(candidate.project.routes[1].waypoints.some(p=>p.via?.toLayer==="inner1"));
  assert.equal(report.board,null);
  assert.deepEqual(candidate.project.zones,document.project.zones);
  assert.deepEqual(candidate.project.routes[0],document.project.routes[0]);
  assert.equal(JSON.stringify(document),before);
});

import {openCommonZonedSilkEditorDocument} from "../site/common-silk-review.js";

import {artworkSnapshotSha256,applyCommonArtworkPatch} from "../scripts/common-artwork-edit.mjs";
import {verifyExternalArtworkCandidate} from "../site/common-silk-editor.js";
import {createHash} from "node:crypto";
import {batchCommonZonedSilkEditorDocument} from "../site/common-silk-review.js";
test("snapshot-bound external artwork edits preserve evidence and reject stale or partial batches",async()=>{
  for(const mixed of [false,true]){
    const blank=createBlankMixedReviewDocument(localBase,"External artwork patch",40,30);
    const a=pin("U1","5"),b=pin(mixed?"J1":"U2","1");
    const state=applyPersistentMixedReviewTransaction(localBase,blank.document,{version:1,baseDocument:blank.document,
      edits:[localAdd,{type:"add-component",lcsc:localCandidate.lcsc,x:-7,y:0,rotation:0},
        {type:"add-component",lcsc:mixed?"C158012":localCandidate.lcsc,x:7,y:0,rotation:0},
        {type:"connect-pins",from:a,to:b,waypoints:[]},{type:"add-route",from:a,to:b,layer:"top",width:.25,waypoints:[]}]},localOptions);
    const four=upgradeCommonFourLayerReviewDocument(localBase,state.document,localOptions);
    for(const doc of [state.document,four.document]){
      const before=JSON.stringify(doc);
      const route=doc.project.routes[0];
      const patch={version:1,baseSha256:artworkSnapshotSha256(doc),edits:[
        {type:"update-route",id:route.id,layer:route.layer,width:.3,waypoints:route.waypoints},
        {type:"add-silk-line",layer:"top",width:.2,from:{x:-5,y:8},to:{x:5,y:8}}]};
      const next=applyCommonArtworkPatch(localBase,doc,patch,localOptions);
      assert.equal(next.document.project.routes[0].width,.3);
      assert.equal(next.document.project.silkscreen.length,1);
      assert.deepEqual(next.document.evidence,doc.evidence);
      assert.deepEqual(next.document.project.nets,doc.project.nets);
      assert.equal(next.resultSha256,artworkSnapshotSha256(next.document));
      assert.notEqual(next.resultSha256,next.baseSha256);
      assert.equal(next.orderReady,false);
      assert.equal(next.independentDrcExecuted,false);
      const hash=s=>createHash("sha256").update(s,"utf8").digest("hex");
      const requestJson=JSON.stringify({document:doc,localEvidence:true,patch});
      const response={format:"pcbwb-common-artwork-edit-candidate",version:1,baseSha256:patch.baseSha256,
        resultSha256:next.resultSha256,sourceSha256:hash(requestJson),documentJson:JSON.stringify(next.document),
        localEvidence:true,orderReady:false,independentDrcExecuted:false};
      const bundle={requestJson,response};
      const replay=edits=>batchCommonZonedSilkEditorDocument(localBase,doc,edits,localOptions);
      const checked=await verifyExternalArtworkCandidate(bundle,doc,true,replay);
      assert.deepEqual(checked.next.document,next.document);
      assert.deepEqual(checked.edits,patch.edits);
      await assert.rejects(verifyExternalArtworkCandidate(bundle,next.document,true,replay),/一致しません/);
      await assert.rejects(verifyExternalArtworkCandidate(bundle,doc,false,replay),/スコープ/);
      for(const field of ["sourceSha256","resultSha256"])
        await assert.rejects(verifyExternalArtworkCandidate({...bundle,response:{...response,[field]:"0".repeat(64)}},doc,true,replay),/ハッシュ/);
      await assert.rejects(verifyExternalArtworkCandidate({...bundle,response:{...response,documentJson:before,resultSha256:hash(before)}},doc,true,replay),/ローカル再実行/);
      assert.throws(()=>applyCommonArtworkPatch(localBase,next.document,patch,localOptions),/Stale artwork snapshot/);
      assert.throws(()=>applyCommonArtworkPatch(localBase,doc,{...patch,orderReady:true},localOptions),/envelope/);
      assert.throws(()=>applyCommonArtworkPatch(localBase,doc,{...patch,edits:[...patch.edits,{type:"remove-route",id:"missing"}]},localOptions),/edit 3 rejected/);
      assert.throws(()=>applyCommonArtworkPatch(localBase,doc,patch),/./);
      assert.equal(JSON.stringify(doc),before);
    }
  }
});

import {runArtworkCli} from "../scripts/common-artwork-edit.mjs";
import {mkdtempSync,writeFileSync,existsSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
test("external artwork CLI writes a reloadable copy, never overwrites or publishes rejected edits",()=>{
  let state=createBlankMixedReviewDocument(realCatalog,"CLI artwork",40,30);
  const edit=e=>{state=editPersistentMixedReviewDocument(realCatalog,state.document,e)};
  for(const x of [-8,8])edit({type:"add-component",lcsc:"C158012",x,y:0,rotation:0});
  const [a,b]=state.document.project.components.map(c=>pin(c.ref,"1"));
  edit({type:"connect-pins",from:a,to:b,waypoints:[]});
  edit({type:"add-route",from:a,to:b,layer:"top",width:.25,waypoints:[]});
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-artwork-cli-"));
  try{
    const input=join(dir,"source.json"),patch=join(dir,"patch.json"),output=join(dir,"new.json"),failed=join(dir,"failed.json");
    const before=JSON.stringify(state.document);
    writeFileSync(input,before);
    const snapshot=runArtworkCli(["snapshot",input]);
    const edits=[{type:"add-silk-line",layer:"top",width:.2,from:{x:-5,y:8},to:{x:5,y:8}}];
    const envelope={version:1,baseSha256:snapshot.baseSha256,edits};
    writeFileSync(patch,JSON.stringify(envelope));
    const result=runArtworkCli(["apply",input,patch,output]);
    const saved=JSON.parse(readFileSync(output,"utf8"));
    assert.equal(result.resultSha256,artworkSnapshotSha256(saved));
    assert.deepEqual(openCommonZonedSilkEditorDocument(realCatalog,saved).document,saved);
    assert.throws(()=>runArtworkCli(["apply",input,patch,output]),{code:"EEXIST"});
    assert.throws(()=>runArtworkCli(["apply",input,patch,input]),{code:"EEXIST"});
    assert.throws(()=>runArtworkCli(["apply",output,patch,failed]),/Stale/);
    writeFileSync(patch,JSON.stringify({...envelope,edits:[...edits,{type:"remove-route",id:"missing"}]}));
    assert.throws(()=>runArtworkCli(["apply",input,patch,failed]),/edit 2 rejected/);
    assert.equal(existsSync(failed),false);
    assert.equal(readFileSync(input,"utf8"),before);
  }finally{rmSync(dir,{recursive:true,force:true});}
});


import {openCommonSideAwareReviewDocument,editCommonSideAwareReviewDocument} from "../site/common-side-aware-review.js";
test("common side-aware review retains frozen evidence and logical drawing for RR and RC",()=>{
  for(const codes of [["C17414","C17414"],["C17414","C14663"]]){
    const refs=codes.map((code,i)=>(code==="C14663"?"C":"R")+(i===0||code==="C14663"?1:2));
    const project={schemaVersion:1,name:"Synthetic side-aware coupon",board:{width:40,height:30},
      components:codes.map((code,i)=>c(refs[i],code,i===0?-7:7,0)),
      nets:[{name:"SIGNAL",pins:[pin(refs[0],"1"),pin(refs[1],"2")]}],routes:[]};
    const references=[...new Set(codes)].map(code=>{
      const part=realCatalog.parts.find(a=>a.lcsc===code);
      return {...clone(smd),lcsc:code,manufacturerPart:part.manufacturerPart,package:part.package,
        pads:[{...pad("1",-1),y:.25},{...pad("2",1),y:-.5}]};
    });
    const evidence=enableIndependentRegisteredDraftBatch(realCatalog,project,[],references);
    const source={format:"pcbwb-persistent-mixed-review",version:1,evidence,
      project:{...project,schemaVersion:4,board:{...project.board,copperLayerCount:4}}};
    const snapshot=JSON.stringify(source);
    const top=openCommonSideAwareReviewDocument(realCatalog,source);
    assert.equal(top.report.preview.pads.length,4);
    const flipped=editCommonSideAwareReviewDocument(realCatalog,source,{type:"place",view:"pcb",ref:refs[1],x:7,y:0,rotation:90,side:"bottom"});
    const target=flipped.report.preview.pads.find(a=>a.ref===refs[1]&&a.pin==="2");
    assert.equal(target.layer,"bottom");assert.ok(Math.abs(target.x-7.5)<1e-9);assert.ok(Math.abs(target.y+1)<1e-9);
    assert.deepEqual(flipped.document.evidence,evidence);
    assert.deepEqual(flipped.document.project.nets,project.nets);
    assert.deepEqual(flipped.document.project.components[1].schematic,project.components[1].schematic);
    assert.throws(()=>openCommonFourLayerReviewDocument(realCatalog,flipped.document));
    const edit={type:"add-route",from:pin(refs[0],"1"),to:pin(refs[1],"2"),layer:"top",width:.25,
      waypoints:[{x:0,y:3,via:{diameter:.7,drill:.3,toLayer:"bottom"}}]};
    const routed=editCommonSideAwareReviewDocument(realCatalog,flipped.document,edit);
    assert.deepEqual(routed.report.preview.segments.map(a=>a.layer),["top","bottom"]);
    assert.equal(routed.report.preview.vias.length,1);assert.equal(routed.report.preview.ratlines.length,0);
    assert.match(routed.report.board,/\(layer "B.Cu"\)/);
    assert.match(routed.report.board,/\(layers "B.Cu" "B.Paste" "B.Mask"\)/);
    assert.equal(routed.report.orderReady,false);assert.equal(routed.report.independentDrcExecuted,false);
    assert.throws(()=>editCommonSideAwareReviewDocument(realCatalog,routed.document,{type:"place",view:"pcb",ref:refs[1],x:7,y:0,rotation:90,side:"top"}));
    assert.throws(()=>editCommonSideAwareReviewDocument(realCatalog,flipped.document,{...edit,waypoints:[]}));
    assert.throws(()=>editCommonSideAwareReviewDocument(realCatalog,flipped.document,{...edit,layer:"bottom"}));
    for(const mutate of [
      d=>d.project.routes[0].waypoints[0].via.extra=true,
      d=>d.project.zones=[{}],d=>d.project.silkscreen=[{}],
      d=>d.evidence.pop(),d=>d.project.components[1].pcb.side="unknown",
      d=>d.project.components[1].pcb.x=100
    ]){
      const bad=clone(routed.document);mutate(bad);const raw=JSON.stringify(bad);
      assert.throws(()=>openCommonSideAwareReviewDocument(realCatalog,bad));assert.equal(JSON.stringify(bad),raw);
    }
    const removed=editCommonSideAwareReviewDocument(realCatalog,routed.document,{type:"remove-route",id:"T1"});
    assert.equal(removed.report.preview.segments.length,0);assert.equal(removed.report.preview.ratlines.length,1);
    assert.equal(JSON.stringify(source),snapshot);
  }
});


import {openCommonMixedSideFourLayerReviewDocument,editCommonMixedSideFourLayerReviewDocument} from "../site/round-tht-migration.js";
test("explicit frozen mixed four-layer side-aware admission preserves evidence and plated identities",()=>{
  for(const [code,rotation,inner] of [["C17414",0,"inner1"],["C14663",180,"inner2"]]){
    const part=realCatalog.parts.find(p=>p.lcsc===code),ref=code==="C14663"?"C1":"R1";
    const project={schemaVersion:1,name:"Mixed side common coupon",board:{width:40,height:30},
      components:[c("J1","C158012",-7,0),c(ref,code,7,0)],
      nets:[{name:"SIGNAL",pins:[pin("J1","1"),pin(ref,"1")]}],routes:[]};
    const reference={...clone(smd),lcsc:code,manufacturerPart:part.manufacturerPart,package:part.package};
    const evidence=enableIndependentRegisteredDraftBatch(realCatalog,project,[],[reference]);
    const source={format:"pcbwb-persistent-mixed-review",version:1,evidence,
      project:{...project,schemaVersion:4,board:{...project.board,copperLayerCount:4}}};
    source.project.components[1].pcb={...source.project.components[1].pcb,rotation,side:"bottom"};
    source.project.routes=[{id:"T1",net:"SIGNAL",from:pin("J1","1"),to:pin(ref,"1"),layer:inner,width:.25,
      waypoints:[{x:0,y:3,via:{diameter:.7,drill:.3,toLayer:"bottom"}}]}];
    const before=JSON.stringify(source);
    const opened=openCommonMixedSideFourLayerReviewDocument(realCatalog,source,{includeRouteIdentity:true});
    assert.deepEqual(opened.document,source);
    assert.equal(opened.report.expectedDrills.length,2);
    assert.equal(opened.report.expectedVias.length,1);
    assert.equal(opened.report.preview.ratlines.length,0);
    assert.deepEqual(opened.report.preview.segments.map(s=>s.layer),[inner,"bottom"]);
    assert.equal(opened.report.preview.pads.find(p=>p.ref===ref&&p.pin==="1").layer,"bottom");
    assert.match(opened.report.board,/\(layers "B.Cu" "B.Paste" "B.Mask"\)/);
    assert.equal(opened.report.orderReady,false);
    assert.equal(opened.report.independentDrcExecuted,false);
    assert.throws(()=>openCommonFourLayerReviewDocument(realCatalog,source));
    assert.throws(()=>openCommonSideAwareReviewDocument(realCatalog,source));
    for(const mutate of [
      d=>d.project.components[0].pcb.side="bottom",
      d=>d.project.components[1].pcb.side="unknown",
      d=>d.project.components[1].pcb.extra=true,
      d=>d.project.components[1].pcb.x=100,
      d=>d.project.routes[0].waypoints=[],
      d=>d.project.routes[0].waypoints[0].via.toLayer="top",
      d=>d.evidence=[],
      d=>d.project.zones=[{}],
      d=>d.project.routes.push({...d.project.routes[0],id:"T2"})
    ]){
      const bad=clone(source);mutate(bad);const raw=JSON.stringify(bad);
      assert.throws(()=>openCommonMixedSideFourLayerReviewDocument(realCatalog,bad));
      assert.equal(JSON.stringify(bad),raw);
    }
    const edit=(d,e)=>editCommonMixedSideFourLayerReviewDocument(realCatalog,d,e,{includeRouteIdentity:true});
    const extraCode=code==="C17414"?"C14663":"C17414",extraPart=realCatalog.parts.find(p=>p.lcsc===extraCode);
    const extra={...clone(smd),lcsc:extraCode,manufacturerPart:extraPart.manufacturerPart,package:extraPart.package};
    const reserved=edit(source,{type:"add-independent-references",references:[extra]});
    const remove=(...ids)=>({type:"remove-unused-independent-references",ids});
    assert.deepEqual(reserved.document.project,source.project);
    const frozen=JSON.stringify(reserved);
    for(const bad of [remove(),remove(code),remove(extraCode,code),remove(extraCode,extraCode),remove("C99999999999"),{...remove(extraCode),extra:true}]){
      assert.throws(()=>edit(reserved.document,bad));
      assert.equal(JSON.stringify(reserved),frozen);
    }
    assert.deepEqual(edit(reserved.document,remove(extraCode)),opened);
    const artworkEdit=(doc,e)=>editMixedZonedSilkEditorDocument(realCatalog,doc,e,{includeRouteIdentity:true});
    const zone=artworkEdit(reserved.document,{type:"add-zone",net:"SIGNAL",layer:inner,clearance:.2,bounds:{xMin:-10,xMax:10,yMin:-8,yMax:8}});
    const silk=artworkEdit(zone.document,{type:"add-silk-line",layer:"top",width:.2,from:{x:-5,y:10},to:{x:5,y:10}});
    const cleaned=artworkEdit(silk.document,remove(extraCode));
    assert.deepEqual(cleaned.document.project,silk.document.project);
    assert.deepEqual(cleaned.document.evidence,evidence);
    assert.equal(cleaned.report.orderReady,false);
    const resized=edit(source,{type:"board-settings",name:"Resized mixed",width:48,height:36});
    assert.deepEqual(resized.document.project.routes,source.project.routes);
    assert.deepEqual(resized.document.evidence,evidence);
    assert.throws(()=>edit(source,{type:"board-settings",name:"Invalid",width:5,height:5}));
    assert.throws(()=>edit(source,{type:"place",view:"pcb",ref,x:8,y:0,rotation,side:"bottom"}));
    const removed=edit(source,{type:"remove-route",id:"T1"});
    assert.equal(removed.report.preview.ratlines.length,1);
    assert.throws(()=>edit(removed.document,{type:"place",view:"pcb",ref:"J1",x:-7,y:0,rotation:0,side:"bottom"}));
    const moved=edit(removed.document,{type:"place",view:"pcb",ref,x:8,y:0,rotation,side:"bottom"});
    assert.deepEqual(moved.document.project.nets,source.project.nets);
    assert.deepEqual(moved.document.project.components[1].schematic,source.project.components[1].schematic);
    const {id,net,...geometry}=source.project.routes[0];
    const reconnected=edit(moved.document,{type:"add-route",...geometry});
    assert.equal(reconnected.report.preview.ratlines.length,0);
    const updated=edit(reconnected.document,{type:"update-route",id:"T1",layer:inner,width:.3,waypoints:geometry.waypoints});
    assert.equal(updated.report.clearanceSegments[0].width,.3);
    assert.throws(()=>edit(updated.document,{type:"update-route",id:"T1",layer:inner,width:.3,waypoints:[]}));
    assert.throws(()=>edit(moved.document,{type:"add-route",...geometry,layer:"unknown"}));
    assert.throws(()=>edit(moved.document,{type:"add-route",...geometry,to:pin(ref,"2")}));
    const add={type:"add-component",lcsc:code,x:12,y:6,rotation:90,side:"top"};
    const added=edit(updated.document,add),newRef=added.document.project.components.at(-1).ref;
    assert.equal(newRef,ref[0]+"2");
    assert.deepEqual(added.document.project.components.at(-1).pcb,{x:12,y:6,rotation:90,side:"top"});
    assert.deepEqual(added.document.project.routes,updated.document.project.routes);
    assert.deepEqual(added.document.evidence,evidence);
    assert.deepEqual(edit(added.document,{type:"remove-component",ref:newRef}).document,updated.document);
    // New registered plated component: exact reference identity, no guessed
    // footprint/evidence, and all existing SMD/copper data preserved.
    const thtCode=code==="C17414"?"C158012":"C144395",count=thtCode==="C158012"?2:4;
    const addTht={type:"add-component",lcsc:thtCode,x:-7,y:-8,rotation:90,side:"top"};
    const plated=edit(updated.document,addTht);
    assert.equal(plated.document.project.components.at(-1).ref,"J2");
    assert.deepEqual(plated.document.project.components.at(-1).pcb,{x:-7,y:-8,rotation:90,side:"top"});
    assert.equal(plated.report.expectedDrills.length,2+count);
    assert.equal(plated.report.preview.pads.filter(p=>p.ref==="J2"&&p.drill!==undefined).length,count);
    assert.deepEqual(plated.document.project.routes,updated.document.project.routes);
    assert.deepEqual(plated.document.evidence,evidence);
    assert.deepEqual(edit(plated.document,{type:"remove-component",ref:"J2"}).document,updated.document);
    const joined=edit(plated.document,{type:"connect-pins",from:pin("J2","1"),to:pin("J1","1")});
    assert.equal(joined.report.preview.ratlines.length,1);
    assert.throws(()=>edit(joined.document,{type:"remove-component",ref:"J2"}));
    for(const bad of [{...addTht,side:"bottom"},{...addTht,x:100},{...addTht,rotation:45},
      {...addTht,lcsc:"C99999999999"}]){
      assert.throws(()=>edit(updated.document,bad));
    }
    assert.throws(()=>edit(added.document,{type:"remove-component",ref:"J1"}));
    assert.throws(()=>edit(added.document,{...add,lcsc:"C99999999999"}));
    const connected=edit(added.document,{type:"connect-pins",from:pin(newRef,"1"),to:pin("J1","1")});
    assert.equal(connected.report.preview.ratlines.length,1);
    assert.throws(()=>edit(connected.document,{type:"remove-component",ref:newRef}));
    assert.throws(()=>edit(connected.document,{type:"disconnect-schematic-pin",...pin("J1","1")}));
    assert.throws(()=>edit(connected.document,{type:"remove-net",name:"SIGNAL"}));
    // Graphical schematic edits must never change the plated or SMD copper.
    const movedSymbol=edit(added.document,{type:"place",view:"schematic",ref:newRef,x:12,y:6,rotation:90});
    assert.deepEqual(movedSymbol.document.project.components.at(-1).schematic,{x:12,y:6,rotation:90});
    const drawn=edit(movedSymbol.document,{type:"connect-pins",from:pin(newRef,"1"),to:pin("J1","1"),waypoints:[{x:4,y:6}]});
    const wire=drawn.document.project.nets.find(n=>n.name==="SIGNAL").schematicWires[0];
    assert.deepEqual(wire.waypoints,[{x:4,y:6}]);
    const adjusted=edit(drawn.document,{type:"update-schematic-wire",id:wire.id,waypoints:[{x:5,y:7}]});
    const labelled=edit(adjusted.document,{type:"set-schematic-label",...pin(newRef,"1"),name:"SIGNAL"});
    assert.deepEqual(labelled.document.project.nets.find(n=>n.name==="SIGNAL").schematicLabels,[pin(newRef,"1")]);
    const unlabelled=edit(labelled.document,{type:"remove-schematic-label",...pin(newRef,"1")});
    const erased=edit(unlabelled.document,{type:"remove-schematic-wire",id:wire.id});
    assert.equal(erased.report.preview.ratlines.length,1);
    assert.deepEqual(erased.document.project.routes,added.document.project.routes);
    assert.deepEqual(erased.document.project.components.map(c=>c.pcb),added.document.project.components.map(c=>c.pcb));
    assert.deepEqual(erased.document.evidence,evidence);
    assert.throws(()=>edit(drawn.document,{type:"disconnect-schematic-pin",...pin("J1","1")}));
    assert.throws(()=>edit(drawn.document,{type:"split-schematic-wire",id:wire.id,newName:"OTHER"}));
    const branch=edit(drawn.document,{type:"branch-schematic-wire",id:wire.id,waypointIndex:0,...pin("J1","2"),waypoints:[]});
    const branchNet=branch.document.project.nets.find(n=>n.name==="SIGNAL");
    const junction=branchNet.schematicJunctions[0].id;
    assert.equal(branchNet.schematicWires.length,3);
    assert.equal(branch.report.preview.ratlines.length,2);
    const attached=edit(branch.document,{type:"connect-schematic-junction",id:junction,...pin(ref,"1"),waypoints:[]});
    const shifted=edit(attached.document,{type:"move-schematic-junction",id:junction,x:3,y:4});
    const jlabel=edit(shifted.document,{type:"set-schematic-junction-label",id:junction,name:"SIGNAL"});
    const unjlabel=edit(jlabel.document,{type:"remove-schematic-junction-label",id:junction});
    assert.deepEqual(unjlabel.document,shifted.document);
    assert.deepEqual(shifted.document.project.routes,drawn.document.project.routes);
    assert.deepEqual(shifted.document.project.components.map(c=>c.pcb),drawn.document.project.components.map(c=>c.pcb));
    assert.deepEqual(shifted.document.evidence,evidence);
    const branchWire=shifted.document.project.nets.find(n=>n.name==="SIGNAL").schematicWires.find(w=>w.from.ref==="J1"&&w.from.pin==="2");
    const snapshot=JSON.stringify(shifted.document);
    assert.throws(()=>edit(shifted.document,{type:"split-schematic-wire",id:branchWire.id,newName:"OTHER"}));
    assert.equal(JSON.stringify(shifted.document),snapshot);
    const noCopper=edit(shifted.document,{type:"remove-route",id:"T1"});
    const split=edit(noCopper.document,{type:"split-schematic-wire",id:branchWire.id,newName:"OTHER"});
    assert.deepEqual(split.document.project.nets.find(n=>n.name==="OTHER").pins,[pin("J1","2")]);
    assert.deepEqual(split.document.project.routes,[]);
    assert.deepEqual(split.document.evidence,evidence);
    const wireLabel=edit(drawn.document,{type:"set-schematic-wire-label",id:wire.id,waypointIndex:0,name:"SIGNAL"});
    assert.equal(wireLabel.document.project.nets.find(n=>n.name==="SIGNAL").schematicJunctions.length,1);
    assert.deepEqual(wireLabel.document.project.routes,drawn.document.project.routes);
    assert.throws(()=>edit(drawn.document,{type:"branch-schematic-wire",id:wire.id,cursor:{x:0,y:0,extra:1},...pin("J1","2"),waypoints:[]}));
    assert.throws(()=>edit(drawn.document,{type:"update-schematic-wire",id:wire.id,waypoints:[{x:5,y:7,via:{}}]}));
    const fresh=edit(connected.document,{type:"connect-pins",from:pin(newRef,"2"),to:pin(ref,"2")});
    const other=fresh.document.project.nets.find(n=>n.name!=="SIGNAL").name;
    assert.throws(()=>edit(fresh.document,{type:"connect-pins",from:pin(newRef,"2"),to:pin("J1","1")}));
    const renamed=edit(fresh.document,{type:"rename-net",name:"SIGNAL",newName:"INPUT"});
    assert.deepEqual(renamed.document.project.routes,[{...updated.document.project.routes[0],net:"INPUT"}]);
    const merged=edit(renamed.document,{type:"merge-net",name:"INPUT",target:other});
    assert.deepEqual(merged.document.project.routes,[{...updated.document.project.routes[0],net:other}]);
    assert.equal(merged.document.project.nets.length,1);
    const clean=edit(connected.document,{type:"disconnect-schematic-pin",...pin(newRef,"1")});
    assert.deepEqual(edit(clean.document,{type:"remove-component",ref:newRef}).document,updated.document);
    const deleted=edit(fresh.document,{type:"remove-net",name:other});
    assert.deepEqual(deleted.document.project.routes,updated.document.project.routes);
    assert.equal(deleted.document.project.nets.length,1);
    assert.equal(updated.report.orderReady,false);
    assert.equal(JSON.stringify(removed.document.project.routes),"[]");
    assert.equal(JSON.stringify(source),before);
  }
});

import {unusedIndependentReferenceChoices,unusedIndependentReferenceTemplate,enableUnusedIndependentRegisteredDraftBatch} from "../site/draft-workspace.js";
test("offline registered footprint templates require explicit completed geometry",()=>{
  const project={components:[],routes:[],zones:[]};
  for(const code of ["C17414","C14663"]){
    const before=JSON.stringify([realCatalog,project]);
    const template=unusedIndependentReferenceTemplate(realCatalog,project,[],code);
    const part=realCatalog.parts.find(p=>p.lcsc===code);
    assert.equal(template.manufacturerPart,part.manufacturerPart);
    assert.equal(template.package,part.package);
    assert.deepEqual(template.pads.map(p=>p.pin),["1","2"]);
    assert.ok(template.pads.every(p=>p.x===null&&p.width===null&&p.rotation===null));
    assert.throws(()=>enableUnusedIndependentRegisteredDraftBatch(realCatalog,project,[],[template]));
    const complete={...template,source:"https://example.invalid/synthetic",drawing:"Test only",datum:"Top view",
      pads:template.pads.map((p,i)=>({...p,x:i*2,y:0,width:1,height:1,rotation:0}))};
    const evidence=enableUnusedIndependentRegisteredDraftBatch(realCatalog,project,[],[complete]);
    assert.equal(evidence[0].preview.orderReady,false);
    assert.equal(evidence[0].preview.geometryReviewed,false);
    assert.ok(unusedIndependentReferenceChoices(realCatalog,project,[]).some(t=>t.lcsc===code));
    assert.ok(!unusedIndependentReferenceChoices(realCatalog,project,evidence).some(t=>t.lcsc===code));
    assert.throws(()=>unusedIndependentReferenceTemplate(realCatalog,project,evidence,code));
    assert.throws(()=>unusedIndependentReferenceTemplate(realCatalog,{components:[{lcsc:code}]},[],code));
    assert.throws(()=>unusedIndependentReferenceTemplate(realCatalog,project,Array(16).fill(evidence[0]),code));
    assert.equal(JSON.stringify([realCatalog,project]),before);
  }
  for(const code of ["C158012","C99999999999"])assert.throws(()=>unusedIndependentReferenceTemplate(realCatalog,project,[],code));
});

import {openMixedZonedSilkEditorDocument,editMixedZonedSilkEditorDocument} from "../site/common-silk-review.js";


test("four-layer design-local evidence lifecycle and mixed-face routing remain review only",()=>{
  const remove={type:"remove-unused-local-independent-part",lcsc:localCandidate.lcsc};
  const options={...localOptions,allowIncompleteMixedDraft:true,allowZones:true,includeRouteIdentity:true};
  for(const side of ["top","bottom"]){
    const blank=createBlankMixedReviewDocument(localBase,"Local four-layer",40,30).document;
    blank.project.schemaVersion=4;blank.project.board.copperLayerCount=4;
    const before=JSON.stringify([blank,localBase,localAdd]);
    const edit=(d,e)=>editCommonMixedSideFourLayerReviewDocument(localBase,d,e,options);
    assert.throws(()=>editCommonMixedSideFourLayerReviewDocument(localBase,blank,localAdd,{allowIncompleteMixedDraft:true}));
    const reserved=edit(blank,localAdd);
    assert.deepEqual(reserved.document.project,blank.project);
    assert.equal(reserved.document.evidence.length,1);
    assert.throws(()=>edit(reserved.document,localAdd));
    assert.deepEqual(edit(reserved.document,remove).document,blank);
    assert.throws(()=>edit(blank,{...localAdd,reference:{...localReference,manufacturerPart:"WRONG"}}));
    assert.throws(()=>edit(blank,{...localAdd,candidate:{...localCandidate,geometryReviewed:true}}));
    assert.throws(()=>edit(blank,{...localAdd,reference:{...localReference,pads:localReference.pads.map(p=>({...p,rotation:45}))}}));
    assert.throws(()=>openCommonMixedSideFourLayerReviewDocument(localBase,reserved.document,{allowIncompleteMixedDraft:true}));
    let state=edit(reserved.document,{type:"add-component",lcsc:localCandidate.lcsc,x:-7,y:0,rotation:0,side});
    state=edit(state.document,{type:"add-component",lcsc:"C158012",x:7,y:0,rotation:0,side:"top"});
    const a=pin("U1","5"),b=pin("J1","1");
    state=edit(state.document,{type:"connect-pins",from:a,to:b,waypoints:[]});
    state=edit(state.document,{type:"add-route",from:a,to:b,layer:side,width:.25,waypoints:[]});
    assert.equal(state.document.project.routes.length,1);
    assert.equal(state.report.orderReady,false);
    assert.equal(state.report.preview.pads.length,10);
    assert.deepEqual(openCommonMixedSideFourLayerReviewDocument(localBase,clone(state.document),options),state);
    assert.throws(()=>edit(state.document,remove));
    const tampered=clone(state.document);tampered.evidence[0].preview.previewPads[0].x+=.1;
    assert.throws(()=>openCommonMixedSideFourLayerReviewDocument(localBase,tampered,options));
    assert.equal(JSON.stringify([blank,localBase,localAdd]),before);
  }
});

import {prepareCommonSingleMountReviewBoard} from "../site/round-tht-migration.js";
test("single-mount four-layer routing is editable but not admitted for manufacturing",()=>{
  const options={allowIncompleteMixedDraft:true,includeRouteIdentity:true,allowZones:true};
  const edit=(doc,change)=>editMixedZonedSilkEditorDocument(realCatalog,doc,change,options);
  for(const [code,sideA,sideB,layer,waypoints,expectedLayers] of [
    ["C17414","bottom","bottom","bottom",[],["bottom"]],
    ["C14663","top","bottom","top",[{x:0,y:0,via:{diameter:.7,drill:.3,toLayer:"bottom"}}],["top","bottom"]],
    ["C17414","top","top","top",[{x:-2,y:0,via:{diameter:.7,drill:.3,toLayer:"inner1"}},{x:2,y:0,via:{diameter:.7,drill:.3,toLayer:"top"}}],["top","inner1","top"]],
    ["C158012","top","top","inner2",[],["inner2"]]
  ]){
    const part=realCatalog.parts.find(p=>p.lcsc===code),smdCode=code==="C158012"?"C17414":code;
    const smdPart=realCatalog.parts.find(p=>p.lcsc===smdCode);
    const reference={...clone(smd),lcsc:smdCode,manufacturerPart:smdPart.manufacturerPart,package:smdPart.package};
    const blank=createBlankMixedReviewDocument(realCatalog,"Single mount draft",40,30).document;
    blank.project.schemaVersion=4;blank.project.board.copperLayerCount=4;
    const snapshot=JSON.stringify(blank);
    let state=edit(blank,{type:"add-independent-references",references:[reference]});
    for(const [x,side] of [[-7,sideA],[7,sideB]])
      state=edit(state.document,{type:"add-component",lcsc:code,x,y:0,rotation:0,side});
    const [a,b]=state.document.project.components.map(c=>pin(c.ref,"1"));
    state=edit(state.document,{type:"connect-pins",from:a,to:b});
    assert.equal(state.report.preview.ratlines.length,1);
    const connected=JSON.stringify(state.document);
    assert.throws(()=>prepareCommonSingleMountReviewBoard(realCatalog,blank));
    assert.throws(()=>prepareCommonSingleMountReviewBoard(realCatalog,state.document));
    const change={type:"add-route",from:a,to:b,layer,width:.25,waypoints};
    const routed=edit(state.document,change);
    assert.deepEqual(routed.report.clearanceSegments.map(s=>s.layer),expectedLayers);
    assert.equal(routed.report.preview.ratlines.length,0);
    assert.equal(routed.report.board,null);
    assert.equal(routed.report.singleMountReviewBoard,undefined);
    const saved=JSON.stringify(routed.document);
    const review=prepareCommonSingleMountReviewBoard(realCatalog,routed.document).report;
    assert.equal(review.board,null);
    assert.equal(review.orderReady,false);
    assert.equal(review.independentDrcExecuted,false);
    assert.equal(review.drillParityVerified,false);
    assert.match(review.singleMountReviewBoard,/\(kicad_pcb /);
    assert.match(review.singleMountReviewBoard,/"In1.Cu" signal/);
    assert.match(review.singleMountReviewBoard,/"In2.Cu" signal/);
    assert.equal((review.singleMountReviewBoard.match(/\(segment /g)??[]).length,review.preview.segments.length);
    assert.equal((review.singleMountReviewBoard.match(/\(via /g)??[]).length,(review.expectedVias??[]).length);
    assert.equal((review.singleMountReviewBoard.match(/ thru_hole /g)??[]).length,review.expectedDrills.length);
    if(sideB==="bottom")assert.match(review.singleMountReviewBoard,/"B.Cu" "B.Paste" "B.Mask"/);
    assert.equal(JSON.stringify(routed.document),saved);
    assert.equal(routed.report.orderReady,false);
    assert.throws(()=>openCommonMixedSideFourLayerReviewDocument(realCatalog,routed.document));
    assert.deepEqual(openMixedZonedSilkEditorDocument(realCatalog,clone(routed.document),options).document,routed.document);
    assert.throws(()=>edit(state.document,{...change,layer:part.assembly==="smd"?"inner1":"bad"}));
    if(sideA!==sideB)assert.throws(()=>edit(state.document,{...change,waypoints:[]}));
    assert.equal(JSON.stringify(state.document),connected);
    assert.equal(JSON.stringify(blank),snapshot);
    const resized=edit(routed.document,{type:"update-route",id:"T1",layer,width:.3,waypoints});
    assert.equal(resized.report.clearanceSegments[0].width,.3);
    const removed=edit(resized.document,{type:"remove-route",id:"T1"});
    assert.equal(removed.report.preview.ratlines.length,1);
    const mixed=edit(routed.document,{type:"add-component",lcsc:part.assembly==="smd"?"C158012":smdCode,x:0,y:8,rotation:0,side:"top"});
    assert.deepEqual(mixed.document.project.routes,routed.document.project.routes);
    assert.throws(()=>prepareCommonSingleMountReviewBoard(realCatalog,mixed.document));
    assert.ok(openCommonMixedSideFourLayerReviewDocument(realCatalog,mixed.document).report.board);
    assert.equal(mixed.report.orderReady,false);
  }
});

import {createLocalThtCommonReviewDocument,openLocalThtCommonReviewDocument,editLocalThtCommonReviewDocument} from "../site/round-tht-migration.js";
test("explicit local THT identity persists across common schematic and physical edits",()=>{
  const base={version:1,parts:[]},before=JSON.stringify(base);
  let state=createLocalThtCommonReviewDocument(base,"Local board",40,30);
  const edit=e=>{state=editLocalThtCommonReviewDocument(base,state.document,e)};
  assert.equal(state.report.board,null);
  edit({type:"register-local-tht",id:"my-header",reference:tht});
  edit({type:"add-local-component",id:"my-header",x:-8,y:0,rotation:0});
  edit({type:"add-local-component",id:"my-header",x:8,y:0,rotation:0});
  assert.equal(state.report.expectedDrills.length,6);
  assert.equal(state.document.project.components[0].localPartId,"my-header");
  assert.equal(Object.hasOwn(state.document.project.components[0],"lcsc"),false);
  assert.equal(JSON.stringify(state.document).includes("@local-tht/"),false);
  edit({type:"place",view:"schematic",ref:"J1",x:-6,y:0,rotation:0});
  edit({type:"place",view:"schematic",ref:"J2",x:6,y:0,rotation:0});
  edit({type:"connect-pins",from:pin("J1","2"),to:pin("J2","2"),waypoints:[]});
  edit({type:"add-route",from:pin("J1","2"),to:pin("J2","2"),layer:"top",width:.25,waypoints:[]});
  assert.equal(state.report.segments,1);assert.equal(state.report.orderReady,false);
  const snapshot=JSON.stringify(state.document);
  const reopened=openLocalThtCommonReviewDocument(base,JSON.parse(snapshot));
  assert.deepEqual(reopened.report.expectedDrills,state.report.expectedDrills);
  assert.equal(reopened.report.board,state.report.board);
  for(const e of [{type:"remove-local-tht",id:"my-header"},{type:"remove-component",ref:"J1"},
    {type:"place",view:"pcb",ref:"J1",x:-9,y:0,rotation:0},{type:"disconnect-schematic-pin",ref:"J1",pin:"2"},
    {type:"register-local-tht",id:"my-header",reference:tht},{type:"add-local-component",id:"missing",x:0,y:0,rotation:0},
    {type:"add-local-component",id:"my-header",x:100,y:0,rotation:0}]){
    assert.throws(()=>editLocalThtCommonReviewDocument(base,state.document,e));
    assert.equal(JSON.stringify(state.document),snapshot);
  }
  for(const mutate of [d=>d.project.components[0].lcsc="C123",d=>d.project.components[0].localPartId="unknown",
    d=>d.localParts[0].reference.orderReady=true,d=>d.localParts[0].reference.pads[0].drill=1.8,
    d=>d.project.nets[0].pins[0].pin="99"]){
    const d=clone(state.document);mutate(d);assert.throws(()=>openLocalThtCommonReviewDocument(base,d));
  }
  edit({type:"remove-route",id:"T1"});
  edit({type:"disconnect-schematic-pin",ref:"J1",pin:"2"});
  edit({type:"remove-component",ref:"J1"});
  assert.equal(state.report.expectedDrills.length,3);
  assert.equal(JSON.stringify(base),before);
});

test("local THT and frozen registered SMD share a common net and physical route",()=>{
  const part=realCatalog.parts.find(p=>p.lcsc==="C17414");
  const reference={...clone(smd),lcsc:part.lcsc,manufacturerPart:part.manufacturerPart,package:part.package};
  let state=createLocalThtCommonReviewDocument(realCatalog,"Mixed local review",40,30);
  const evidence=enableUnusedIndependentRegisteredDraftBatch(realCatalog,{...state.document.project,schemaVersion:1},[],[reference]);
  state=openLocalThtCommonReviewDocument(realCatalog,{...state.document,evidence});
  const edit=e=>{state=editLocalThtCommonReviewDocument(realCatalog,state.document,e)};
  edit({type:"register-local-tht",id:"header",reference:tht});
  edit({type:"add-component",lcsc:part.lcsc,x:8,y:0,rotation:0});
  assert.equal(state.report.board,null);
  edit({type:"add-local-component",id:"header",x:-8,y:0,rotation:0});
  edit({type:"connect-pins",from:pin("J1","2"),to:pin("R1","1"),waypoints:[]});
  edit({type:"add-route",from:pin("J1","2"),to:pin("R1","1"),layer:"top",width:.3,waypoints:[]});
  assert.equal(state.report.segments,1);
  assert.equal(state.report.expectedDrills.length,3);
  assert.equal(state.report.preview.pads.length,5);
  assert.deepEqual(state.document.evidence,evidence);
  assert.equal(state.document.project.components[0].lcsc,part.lcsc);
  assert.equal(state.document.project.components[1].localPartId,"header");
  const invalid=clone(state.document);invalid.evidence=[];
  assert.throws(()=>openLocalThtCommonReviewDocument(realCatalog,invalid));
  assert.throws(()=>openPersistentMixedReviewDocument(realCatalog,state.document));
});

import {runLocalCommand,parseLocalCommand,localGraphicEdit,localMoveRouteWaypoint,localInsertRouteWaypoint,localRemoveRouteWaypoint} from "../site/local-tht-command.js";
import {spawnSync as localSpawn} from "node:child_process";
import {mkdtempSync as localTmp,writeFileSync as localWrite,rmSync as localRm} from "node:fs";
import {tmpdir as localTmpdir} from "node:os";
import {join as localJoin} from "node:path";
import {fileURLToPath as localUrlPath} from "node:url";
test("local command transactions are atomic and CLI output matches the shared model",()=>{
  const base={version:1,parts:[]},newCommand={type:"new",name:"Command coupon",width:40,height:30};
  const empty=runLocalCommand(base,null,newCommand);
  const edits=[{type:"register-local-tht",id:"header",reference:tht},
    {type:"add-local-component",id:"header",x:-8,y:0,rotation:0},
    {type:"add-local-component",id:"header",x:8,y:0,rotation:0},
    {type:"connect-pins",from:pin("J1","2"),to:pin("J2","2"),waypoints:[]},
    {type:"add-route",from:pin("J1","2"),to:pin("J2","2"),layer:"top",width:.25,waypoints:[]}];
  const command={type:"edit",edits},snapshot=JSON.stringify(empty.document);
  const next=runLocalCommand(base,empty.document,command);
  assert.equal(next.report.expectedDrills.length,6);
  assert.equal(next.report.segments,1);assert.equal(next.report.orderReady,false);
  assert.equal(JSON.stringify(next.document).includes("@local-tht/"),false);
  assert.throws(()=>runLocalCommand(base,empty.document,{type:"edit",edits:[...edits,{type:"remove-component",ref:"J1"}]}));
  assert.equal(JSON.stringify(empty.document),snapshot);
  assert.throws(()=>runLocalCommand(base,null,command));
  assert.throws(()=>runLocalCommand(base,empty.document,{type:"edit",edits:[]}));
  assert.throws(()=>runLocalCommand(base,empty.document,{type:"edit",edits:Array(65).fill(edits[0])}));
  assert.throws(()=>runLocalCommand(base,null,{...newCommand,orderReady:true}));
  assert.throws(()=>parseLocalCommand("x".repeat(2000001)));
  assert.throws(()=>parseLocalCommand("{"));
  const reopened=runLocalCommand(base,null,{type:"open",document:parseLocalCommand(JSON.stringify(next.document))});
  assert.equal(reopened.report.board,next.report.board);
  const dir=localTmp(localJoin(localTmpdir(),"pcbwb-local-command-"));
  try{
    const write=(name,data)=>{const file=localJoin(dir,name);localWrite(file,JSON.stringify(data));return file};
    const cat=write("catalog.json",base),current=write("current.json",empty.document),
      cmd=write("command.json",command),bad=write("bad.json",{type:"edit",edits:[...edits,{type:"remove-component",ref:"J1"}]});
    const cli=localUrlPath(new URL("../scripts/local-tht-command.mjs",import.meta.url));
    const exec=(...args)=>localSpawn(process.execPath,[cli,cat,...args],{encoding:"utf8",timeout:15000});
    const result=exec(cmd,current);assert.equal(result.status,0,result.stderr);
    assert.deepEqual(JSON.parse(result.stdout),next.document);
    const board=exec(cmd,current,"--board");assert.equal(board.status,0,board.stderr);
    assert.equal(board.stdout,next.report.board);
    const rejected=exec(bad,current);assert.equal(rejected.status,1);assert.equal(rejected.stdout,"");
    const created=exec(write("new.json",newCommand));assert.equal(created.status,0,created.stderr);
    assert.deepEqual(JSON.parse(created.stdout),empty.document);
  }finally{localRm(dir,{recursive:true,force:true})}
});


import {exportLocalThtLogicalBundle,importLocalThtLogicalBundle} from "../site/round-tht-migration.js";
test("portable local THT logical bundles preserve membership without copper or private identities",()=>{
  for(const mixed of [false,true]){
    const base=mixed?realCatalog:{version:1,parts:[]};
    let state=createLocalThtCommonReviewDocument(base,"Portable logical",40,30);
    const part=mixed?base.parts.find(p=>p.lcsc==="C17414"):null;
    if(mixed){
      const reference={...clone(smd),lcsc:part.lcsc,manufacturerPart:part.manufacturerPart,package:part.package};
      const evidence=enableUnusedIndependentRegisteredDraftBatch(base,{...state.document.project,schemaVersion:1},[],[reference]);
      state=openLocalThtCommonReviewDocument(base,{...state.document,evidence});
    }
    const edit=e=>{state=editLocalThtCommonReviewDocument(base,state.document,e)};
    edit({type:"register-local-tht",id:"header",reference:tht});
    edit({type:"register-local-tht",id:"unused",reference:tht});
    edit({type:"add-local-component",id:"header",x:-8,y:0,rotation:0});
    edit(mixed?{type:"add-component",lcsc:part.lcsc,x:8,y:0,rotation:0}:
      {type:"add-local-component",id:"header",x:8,y:0,rotation:0});
    const a=pin("J1","2"),b=pin(mixed?"R1":"J2",mixed?"1":"2");
    edit({type:"connect-pins",from:a,to:b,waypoints:[]});
    edit({type:"add-route",from:a,to:b,layer:"top",width:.25,waypoints:[]});
    const before=JSON.stringify(state.document),bundle=exportLocalThtLogicalBundle(base,state.document);
    assert.equal(bundle.localParts.length,1);
    assert.equal(bundle.evidence.length,Number(mixed));
    assert.equal(JSON.stringify(bundle).includes("@local-tht/"),false);
    const imported=runLocalCommand(base,null,{type:"import-logical",bundle:clone(bundle)});
    assert.equal(imported.document.project.routes.length,0);
    assert.equal(imported.report.orderReady,false);
    assert.equal(imported.document.project.components.length,2);
    assert.equal(imported.document.project.nets.length,1);
    assert.deepEqual(exportLocalThtLogicalBundle(base,imported.document),bundle);
    for(const mutate of [v=>v.orderReady=true,v=>v.netlist.orderReady=true,v=>v.localParts=[],
      v=>v.localParts.push({id:"unused",reference:tht}),v=>v.netlist.components.find(c=>c.localPartId).lcsc="C1",
      v=>v.netlist.components.find(c=>c.localPartId).pins[0].net="BAD",
      v=>v.netlist.components.find(c=>c.localPartId).localPartId="missing"]){
      const bad=clone(bundle);mutate(bad);
      assert.throws(()=>importLocalThtLogicalBundle(base,bad));
    }
    assert.equal(JSON.stringify(state.document),before);
    const dir=localTmp(localJoin(localTmpdir(),"pcbwb-local-logical-"));
    try{
      const write=(name,data)=>{const file=localJoin(dir,name);localWrite(file,JSON.stringify(data));return file};
      const cat=write("catalog.json",base),cmd=write("open.json",{type:"open",document:state.document});
      const cli=localUrlPath(new URL("../scripts/local-tht-command.mjs",import.meta.url));
      const exec=(...args)=>localSpawn(process.execPath,[cli,cat,...args],{encoding:"utf8",timeout:15000});
      const exported=exec(cmd,"--logical");assert.equal(exported.status,0,exported.stderr);
      assert.deepEqual(JSON.parse(exported.stdout),bundle);
      const restored=exec(write("import.json",{type:"import-logical",bundle}));
      assert.equal(restored.status,0,restored.stderr);
      assert.deepEqual(JSON.parse(restored.stdout),imported.document);
    }finally{localRm(dir,{recursive:true,force:true})}
  }
});


import {exportLocalThtAssemblyReview} from "../site/round-tht-migration.js";
test("local THT parts and model anchor tables preserve explicit identities without assembly approval",()=>{
  for(const mixed of [false,true]){
    const base=mixed?realCatalog:{version:1,parts:[]};
    let state=createLocalThtCommonReviewDocument(base,"Review tables",40,30);
    assert.throws(()=>exportLocalThtAssemblyReview(base,state.document),/placed components/);
    const part=mixed?base.parts.find(p=>p.lcsc==="C17414"):null;
    if(mixed){
      const reference={...clone(smd),lcsc:part.lcsc,manufacturerPart:part.manufacturerPart,package:part.package};
      const evidence=enableUnusedIndependentRegisteredDraftBatch(base,{...state.document.project,schemaVersion:1},[],[reference]);
      state=openLocalThtCommonReviewDocument(base,{...state.document,evidence});
    }
    const edit=e=>{state=editLocalThtCommonReviewDocument(base,state.document,e)};
    edit({type:"register-local-tht",id:"header",reference:{...tht,manufacturerPart:'=HYPERLINK("bad")'}});
    edit({type:"register-local-tht",id:"unused",reference:tht});
    edit({type:"add-local-component",id:"header",x:-8,y:0,rotation:90});
    edit(mixed?{type:"add-component",lcsc:part.lcsc,x:8,y:2,rotation:0}:
      {type:"add-local-component",id:"header",x:8,y:2,rotation:0});
    const snapshot=JSON.stringify(state.document),review=exportLocalThtAssemblyReview(base,state.document);
    for(const key of ["orderReady","supplierAuthenticated","centroidVerified","rotationVerified","independentDrcVerified"])
      assert.equal(review[key],false);
    assert.ok(review.partsCsv.includes('"J1","local","header","","\'=HYPERLINK(""bad"")"'));
    assert.ok(!review.partsCsv.includes("unused")&&!review.partsCsv.includes("@local-tht/"));
    assert.ok(review.partsCsv.includes(mixed?'"R1","catalog","","C17414"':'"J2","local","header",""'));
    assert.ok(review.placementCsv.includes('"J1","-8","0","90","Top"'));
    assert.ok(review.placementCsv.includes('"'+(mixed?"R1":"J2")+'","8","2","0","Top"'));
    for(const csv of [review.partsCsv,review.placementCsv]){
      assert.equal(csv.split("\r\n").length,4);
      assert.equal(csv.match(/DO_NOT_ORDER_REFERENCE_ONLY/g).length,2);
    }
    assert.ok(review.placementCsv.includes("not centroid"));
    assert.equal(JSON.stringify(state.document),snapshot);
    const invalid=clone(state.document);invalid.project.components[0].localPartId="unknown";
    assert.throws(()=>exportLocalThtAssemblyReview(base,invalid));
    const dir=localTmp(localJoin(localTmpdir(),"pcbwb-local-tables-"));
    try{
      const cat=localJoin(dir,"catalog.json"),cmd=localJoin(dir,"open.json");
      localWrite(cat,JSON.stringify(base));localWrite(cmd,JSON.stringify({type:"open",document:state.document}));
      const cli=localUrlPath(new URL("../scripts/local-tht-command.mjs",import.meta.url));
      for(const [flag,csv] of [["--parts-review",review.partsCsv],["--placement-review",review.placementCsv]]){
        const result=localSpawn(process.execPath,[cli,cat,cmd,flag],{encoding:"utf8",timeout:15000});
        assert.equal(result.status,0,result.stderr);assert.equal(result.stdout,csv);
      }
    }finally{localRm(dir,{recursive:true,force:true})}
  }
});


test("graphical local through-via commands preserve dimensions and share atomic model validation",()=>{
  const base={version:1,parts:[]};
  let state=runLocalCommand(base,null,{type:"new",name:"Graphical via coupon",width:40,height:30});
  state=runLocalCommand(base,state.document,{type:"edit",edits:[
    {type:"register-local-tht",id:"header",reference:tht},
    {type:"add-local-component",id:"header",x:-8,y:0,rotation:0},
    {type:"add-local-component",id:"header",x:8,y:0,rotation:0},
    {type:"connect-pins",from:pin("J1","2"),to:pin("J2","2"),waypoints:[]}
  ]});
  const before=JSON.stringify(state.document),points=[{x:0,y:0,via:{diameter:.8,drill:.4}}];
  const command=localGraphicEdit("route",pin("J1","2"),pin("J2","2"),points,.25,"top");
  assert.deepEqual(command.waypoints,points);
  assert.notEqual(command.waypoints[0].via,points[0].via);
  const next=runLocalCommand(base,state.document,{type:"edit",edits:[command]});
  assert.equal(next.report.expectedVias.length,1);
  assert.equal(next.report.expectedVias[0].drill,.4);
  assert.deepEqual(next.report.preview.segments.map(s=>s.layer),["top","bottom"]);
  assert.equal(next.report.orderReady,false);
  assert.equal(JSON.stringify(state.document),before);
  assert.equal(openLocalThtCommonReviewDocument(base,next.document).report.board,next.report.board);
  assert.throws(()=>localGraphicEdit("route",pin("J1","2"),pin("J2","2"),[{x:0,y:0,via:{diameter:.8,drill:.4,toLayer:"bottom"}}]));
  assert.throws(()=>localGraphicEdit("route",pin("J1","2"),pin("J2","2"),[],.01));
  const invalid=localGraphicEdit("route",pin("J1","2"),pin("J2","2"),[{x:0,y:0,via:{diameter:.4,drill:.4}}]);
  assert.throws(()=>runLocalCommand(base,state.document,{type:"edit",edits:[invalid]}));
  assert.equal(JSON.stringify(state.document),before);
});

import {prepareLocalThtFabricationReview,prepareLocalThtFourLayerFabricationReview} from "../site/round-tht-migration.js";
test("local four-layer draft upgrades old via copper and permits inner routing without fabrication admission",()=>{
  for(const mixed of [false,true]){
    const base=mixed?realCatalog:{version:1,parts:[]};
    let state=createLocalThtCommonReviewDocument(base,"Local four-layer coupon",40,30);
    if(mixed){
      const part=base.parts.find(p=>p.lcsc==="C17414");
      const reference={...clone(smd),lcsc:part.lcsc,manufacturerPart:part.manufacturerPart,package:part.package};
      state=openLocalThtCommonReviewDocument(base,{...state.document,evidence:enableUnusedIndependentRegisteredDraftBatch(base,{...state.document.project,schemaVersion:1},[],[reference])});
    }
    const end=mixed?pin("R1","1"):pin("J2","2");
    const edit=e=>{state=runLocalCommand(base,state.document,{type:"edit",edits:[e]})};
    edit({type:"register-local-tht",id:"header",reference:tht});
    edit({type:"add-local-component",id:"header",x:-8,y:0,rotation:0});
    edit(mixed?{type:"add-component",lcsc:"C17414",x:8,y:0,rotation:0}:{type:"add-local-component",id:"header",x:8,y:0,rotation:0});
    edit({type:"connect-pins",from:pin("J1","2"),to:end,waypoints:[]});
    const oldPoints=[{x:-2,y:1,via:{diameter:.8,drill:.4}},...(mixed?[{x:2,y:1,via:{diameter:.8,drill:.4}}]:[])];
    edit(localGraphicEdit("route",pin("J1","2"),end,oldPoints,.25,"top"));
    const previous=state, snapshot=JSON.stringify(previous.document);
    state=runLocalCommand(base,state.document,{type:"upgrade-four-layer"});
    const dir=localTmp(localJoin(localTmpdir(),"pcbwb-local-upgrade-"));
    try{
      const cat=localJoin(dir,"catalog.json"),command=localJoin(dir,"upgrade.json"),current=localJoin(dir,"current.json");
      localWrite(cat,JSON.stringify(base));localWrite(command,JSON.stringify({type:"upgrade-four-layer"}));localWrite(current,snapshot);
      const cli=localUrlPath(new URL("../scripts/local-tht-command.mjs",import.meta.url));
      const exec=(...args)=>localSpawn(process.execPath,[cli,cat,command,...args],{encoding:"utf8",timeout:15000});
      const upgraded=exec(current);assert.equal(upgraded.status,0,upgraded.stderr);
      assert.deepEqual(JSON.parse(upgraded.stdout),state.document);
      assert.notEqual(exec().status,0);
      assert.equal(readFileSync(current,"utf8"),snapshot);
    }finally{localRm(dir,{recursive:true,force:true})}
    assert.equal(state.document.version,2);
    assert.equal(state.document.project.schemaVersion,4);
    assert.equal(state.document.project.board.copperLayerCount,4);
    assert.deepEqual(state.report.preview.segments,previous.report.preview.segments);
    assert.deepEqual(state.report.expectedVias,previous.report.expectedVias);
    assert.equal(JSON.stringify(previous.document),snapshot);
    assert.throws(()=>runLocalCommand(base,state.document,{type:"upgrade-four-layer"}));
    edit({type:"remove-route",id:"T1"});
    const points=[{x:-2,y:1,via:{diameter:.8,drill:.4,toLayer:"inner1"}},{x:2,y:1,via:{diameter:.8,drill:.4,toLayer:mixed?"top":"inner2"}}];
    edit(localGraphicEdit("route",pin("J1","2"),end,points,.25,"top",true));
    assert.deepEqual(state.report.preview.segments.map(s=>s.layer),["top","inner1",mixed?"top":"inner2"]);
    assert.equal(state.report.expectedVias.length,2);
    assert.equal(state.report.orderReady,false);
    assert.equal(state.report.independentDrcExecuted,false);
    assert.equal(openLocalThtCommonReviewDocument(base,clone(state.document)).report.board,state.report.board);
    assert.ok(state.report.board.includes("In1.Cu"));
    assert.throws(()=>prepareLocalThtFabricationReview(base,state.document),/two-layer/);
    const before=JSON.stringify(state.document);
    const bad={...localGraphicEdit("route",pin("J1","2"),end,points,.25,"top",true),waypoints:[{x:0,y:0,via:{diameter:.8,drill:.4,toLayer:"top"}}]};
    assert.throws(()=>runLocalCommand(base,state.document,{type:"edit",edits:[{type:"remove-route",id:"T1"},bad]}));
    assert.equal(JSON.stringify(state.document),before);
    assert.equal(exportLocalThtLogicalBundle(base,state.document).orderReady,false);
    assert.equal(exportLocalThtAssemblyReview(base,state.document).orderReady,false);
  }
});


test("local board dimensions and identity edits preserve routed copper in two and four layers",()=>{
  for(const mixed of [false,true])for(const four of [false,true]){
    const base=mixed?realCatalog:{version:1,parts:[]};
    let state=createLocalThtCommonReviewDocument(base,"Identity coupon",40,30);
    if(mixed){
      const part=base.parts.find(p=>p.lcsc==="C17414");
      const reference={...clone(smd),lcsc:part.lcsc,manufacturerPart:part.manufacturerPart,package:part.package};
      state=openLocalThtCommonReviewDocument(base,{...state.document,evidence:enableUnusedIndependentRegisteredDraftBatch(base,{...state.document.project,schemaVersion:1},[],[reference])});
    }
    const end=mixed?pin("R1","1"):pin("J2","2");
    const edit=(...edits)=>{state=runLocalCommand(base,state.document,{type:"edit",edits})};
    edit({type:"register-local-tht",id:"header",reference:tht},
      {type:"add-local-component",id:"header",x:-8,y:0,rotation:0},
      mixed?{type:"add-component",lcsc:"C17414",x:8,y:0,rotation:0}:{type:"add-local-component",id:"header",x:8,y:0,rotation:0},
      {type:"connect-pins",from:pin("J1","2"),to:end,waypoints:[]});
    if(four)state=runLocalCommand(base,state.document,{type:"upgrade-four-layer"});
    const points=four?[{x:-2,y:1,via:{diameter:.8,drill:.4,toLayer:"inner1"}},{x:2,y:1,via:{diameter:.8,drill:.4,toLayer:"top"}}]:
      [{x:-2,y:1,via:{diameter:.8,drill:.4}},{x:2,y:1,via:{diameter:.8,drill:.4}}];
    edit(localGraphicEdit("route",pin("J1","2"),end,points,.25,"top",four));
    const previous=state,before=JSON.stringify(state.document),oldNet=state.document.project.nets[0].name;
    edit({type:"rename",name:"Changed coupon"},{type:"board",width:50,height:35},
      {type:"rename-component",ref:"J1",newRef:"J10"},{type:"rename-net",name:oldNet,newName:"SIGNAL"});
    const p=state.document.project;
    assert.equal(p.name,"Changed coupon");
    assert.deepEqual(p.board,{width:50,height:35,...(four?{copperLayerCount:4}:{})});
    assert.equal(p.components[0].ref,"J10");
    assert.equal(p.nets[0].name,"SIGNAL");
    assert.ok(p.nets[0].pins.some(q=>q.ref==="J10"));
    assert.ok(p.nets[0].schematicWires?.some(w=>w.from.ref==="J10"||w.to.ref==="J10"));
    assert.deepEqual(p.routes[0],{...previous.document.project.routes[0],from:pin("J10","2"),net:"SIGNAL"});
    assert.deepEqual(state.report.preview.segments,previous.report.preview.segments);
    assert.deepEqual(state.report.expectedVias,previous.report.expectedVias.map(v=>({...v,net:"SIGNAL"})));
    assert.equal(state.report.orderReady,false);
    assert.equal(openLocalThtCommonReviewDocument(base,clone(state.document)).report.board,state.report.board);
    assert.equal(JSON.stringify(previous.document),before);
    const snapshot=JSON.stringify(state.document);
    for(const invalid of [{type:"board",width:5,height:5},{type:"rename-component",ref:"J10",newRef:"R10"},
      {type:"rename-net",name:"SIGNAL",newName:"bad name"},{type:"rename-net",name:"missing",newName:"OK"},
      {type:"board",width:50,height:35,copperLayerCount:2}]){
      assert.throws(()=>runLocalCommand(base,state.document,{type:"edit",edits:[{type:"rename",name:"Rollback"},invalid]}));
      assert.equal(JSON.stringify(state.document),snapshot);
    }
    const tables=exportLocalThtAssemblyReview(base,state.document);
    assert.ok(tables.partsCsv.includes('"J10"')&&tables.placementCsv.includes('"J10"'));
  }
});

test("local rectangular zone outlines preserve routes and block unfilled manufacturing in two and four layers",()=>{
  for(const mixed of [false,true])for(const four of [false,true]){
    const base=mixed?realCatalog:{version:1,parts:[]};
    let state=createLocalThtCommonReviewDocument(base,"Zone coupon",40,30);
    if(mixed){
      const part=base.parts.find(p=>p.lcsc==="C17414");
      const reference={...clone(smd),lcsc:part.lcsc,manufacturerPart:part.manufacturerPart,package:part.package};
      state=openLocalThtCommonReviewDocument(base,{...state.document,evidence:enableUnusedIndependentRegisteredDraftBatch(base,{...state.document.project,schemaVersion:1},[],[reference])});
    }
    const end=mixed?pin("R1","1"):pin("J2","2");
    const edit=(...edits)=>{state=runLocalCommand(base,state.document,{type:"edit",edits})};
    edit({type:"register-local-tht",id:"header",reference:tht},
      {type:"add-local-component",id:"header",x:-8,y:0,rotation:0},
      mixed?{type:"add-component",lcsc:"C17414",x:8,y:0,rotation:0}:{type:"add-local-component",id:"header",x:8,y:0,rotation:0},
      {type:"connect-pins",from:pin("J1","2"),to:end,waypoints:[]});
    if(four)state=runLocalCommand(base,state.document,{type:"upgrade-four-layer"});
    const net=state.document.project.nets[0].name;
    const zone={type:"add-zone",net,layer:four?"inner1":"bottom",clearance:.2,bounds:{xMin:-12,xMax:12,yMin:-4,yMax:4}};
    const unrouted=state;
    edit(zone);
    assert.equal(state.report.board,null);
    assert.deepEqual(state.report.preview.ratlines,unrouted.report.preview.ratlines);
    assert.ok(state.report.preview.ratlines.length);
    edit(localGraphicEdit("route",pin("J1","2"),end,[],.25,"top",four));
    const routed=state;
    assert.equal(state.report.preview.ratlines.length,0);
    const snapshot=JSON.stringify(state.document);
    assert.deepEqual(openLocalThtCommonReviewDocument(base,clone(state.document)).document,state.document);
    const prepare=four?prepareLocalThtFourLayerFabricationReview:prepareLocalThtFabricationReview;
    assert.throws(()=>prepare(base,state.document),/fill verification/);
    assert.equal(state.report.board,null);
    assert.equal(state.report.orderReady,false);
    for(const invalid of [{...zone,layer:four?"inner3":"inner1"},{...zone,net:"UNKNOWN"},
      {...zone,bounds:{...zone.bounds,xMax:21}},{...zone,clearance:0},
      {...zone,bounds:{...zone.bounds,extra:0}},{type:"remove-zone",id:"Z2"},
      {type:"board",width:20,height:30}]){
      assert.throws(()=>runLocalCommand(base,state.document,{type:"edit",edits:[{type:"rename",name:"Rollback"},invalid]}));
      assert.equal(JSON.stringify(state.document),snapshot);
    }
    const bad=clone(state.document);bad.project.zones.push(clone(bad.project.zones[0]));
    assert.throws(()=>openLocalThtCommonReviewDocument(base,bad));
    edit({type:"update-zone",id:"Z1",net,layer:"top",clearance:.3,bounds:{...zone.bounds,yMax:6}},
      {type:"rename-net",name:net,newName:"PLANE"});
    assert.equal(state.document.project.zones[0].net,"PLANE");
    assert.equal(state.document.project.zones[0].clearance,.3);
    assert.equal(state.document.project.routes[0].net,"PLANE");
    assert.deepEqual(state.report.preview.segments,routed.report.preview.segments);
    edit({type:"remove-zone",id:"Z1"});
    assert.equal(Object.hasOwn(state.document.project,"zones"),false);
    assert.ok(state.report.board);
    assert.equal(state.report.orderReady,false);
    assert.equal(JSON.stringify(routed.document),snapshot);
  }
});

test("local selected route width updates preserve endpoints, copper path and via identity",()=>{
  for(const mixed of [false,true])for(const four of [false,true]){
    const base=mixed?realCatalog:{version:1,parts:[]};
    let state=createLocalThtCommonReviewDocument(base,"Width coupon",40,30);
    if(mixed){
      const part=base.parts.find(p=>p.lcsc==="C17414");
      const reference={...clone(smd),lcsc:part.lcsc,manufacturerPart:part.manufacturerPart,package:part.package};
      state=openLocalThtCommonReviewDocument(base,{...state.document,evidence:enableUnusedIndependentRegisteredDraftBatch(base,{...state.document.project,schemaVersion:1},[],[reference])});
    }
    const end=mixed?pin("R1","1"):pin("J2","2");
    const edit=(...edits)=>{state=runLocalCommand(base,state.document,{type:"edit",edits})};
    edit({type:"register-local-tht",id:"header",reference:tht},
      {type:"add-local-component",id:"header",x:-8,y:0,rotation:0},
      mixed?{type:"add-component",lcsc:"C17414",x:8,y:0,rotation:0}:{type:"add-local-component",id:"header",x:8,y:0,rotation:0},
      {type:"connect-pins",from:pin("J1","2"),to:end,waypoints:[]});
    if(four)state=runLocalCommand(base,state.document,{type:"upgrade-four-layer"});
    const points=four?[{x:-2,y:1,via:{diameter:.8,drill:.4,toLayer:"inner1"}},{x:2,y:1,via:{diameter:.8,drill:.4,toLayer:"top"}}]:
      [{x:-2,y:1,via:{diameter:.8,drill:.4}},{x:2,y:1,via:{diameter:.8,drill:.4}}];
    edit(localGraphicEdit("route",pin("J1","2"),end,points,.25,"top",four));
    const previous=state,before=JSON.stringify(state.document),id=state.document.project.routes[0].id;
    edit({type:"update-route-width",id,width:.35});
    assert.deepEqual(state.document.project.routes,[{...previous.document.project.routes[0],width:.35}]);
    assert.deepEqual(state.document.project.nets,previous.document.project.nets);
    assert.deepEqual(state.document.project.components,previous.document.project.components);
    assert.deepEqual(state.report.preview.segments,previous.report.preview.segments.map(s=>({...s,width:.35})));
    assert.deepEqual(state.report.expectedVias,previous.report.expectedVias);
    assert.deepEqual(state.report.expectedDrills,previous.report.expectedDrills);
    assert.deepEqual(state.report.preview.ratlines,previous.report.preview.ratlines);
    assert.equal(state.report.orderReady,false);
    assert.equal(openLocalThtCommonReviewDocument(base,clone(state.document)).report.board,state.report.board);
    assert.equal(JSON.stringify(previous.document),before);
    const snapshot=JSON.stringify(state.document);
    for(const invalid of [{type:"update-route-width",id,width:.01},{type:"update-route-width",id,width:5.1},
      {type:"update-route-width",id,width:.3500001},{type:"update-route-width",id,width:.9},
      {type:"update-route-width",id:"missing",width:.35},{type:"update-route-width",id,width:.35,net:"OTHER"}]){
      assert.throws(()=>runLocalCommand(base,state.document,{type:"edit",edits:[{type:"rename",name:"Rollback"},invalid]}));
      assert.equal(JSON.stringify(state.document),snapshot);
    }
    edit({type:"update-route-width",id,width:.25});
    assert.deepEqual(state.document,previous.document);
  }
});

test("local existing route geometry edits preserve identity and revalidate vias",()=>{
  for(const mixed of [false,true])for(const four of [false,true]){
    const base=mixed?realCatalog:{version:1,parts:[]};
    let state=createLocalThtCommonReviewDocument(base,"Path coupon",40,30);
    if(mixed){
      const part=base.parts.find(p=>p.lcsc==="C17414");
      const reference={...clone(smd),lcsc:part.lcsc,manufacturerPart:part.manufacturerPart,package:part.package};
      state=openLocalThtCommonReviewDocument(base,{...state.document,evidence:enableUnusedIndependentRegisteredDraftBatch(base,{...state.document.project,schemaVersion:1},[],[reference])});
    }
    const end=mixed?pin("R1","1"):pin("J2","2");
    const edit=(...edits)=>{state=runLocalCommand(base,state.document,{type:"edit",edits})};
    edit({type:"register-local-tht",id:"header",reference:tht},
      {type:"add-local-component",id:"header",x:-8,y:0,rotation:0},
      mixed?{type:"add-component",lcsc:"C17414",x:8,y:0,rotation:0}:{type:"add-local-component",id:"header",x:8,y:0,rotation:0},
      {type:"connect-pins",from:pin("J1","2"),to:end,waypoints:[]});
    if(four)state=runLocalCommand(base,state.document,{type:"upgrade-four-layer"});
    edit(localGraphicEdit("route",pin("J1","2"),end,[],.25,"top",four));
    const previous=state,before=JSON.stringify(state.document),route=state.document.project.routes[0],id=route.id;
    const points=four?[{x:-2,y:1,via:{diameter:.8,drill:.4,toLayer:"inner1"}},{x:2,y:1,via:{diameter:.8,drill:.4,toLayer:"top"}}]:
      [{x:-2,y:1,via:{diameter:.8,drill:.4}},{x:2,y:1,via:{diameter:.8,drill:.4}}];
    edit({type:"update-route-geometry",id,layer:"top",waypoints:points});
    assert.deepEqual(state.document.project.routes,[{...route,waypoints:points}]);
    assert.deepEqual(state.document.project.nets,previous.document.project.nets);
    assert.deepEqual(state.document.project.components,previous.document.project.components);
    assert.deepEqual(state.report.expectedDrills,previous.report.expectedDrills);
    assert.equal(state.report.expectedVias.length,2);
    assert.equal(state.report.preview.segments.length,3);
    assert.equal(state.report.preview.segments[1].layer,four?"inner1":"bottom");
    assert.equal(state.report.preview.ratlines.length,0);
    assert.equal(state.report.orderReady,false);
    assert.equal(openLocalThtCommonReviewDocument(base,clone(state.document)).report.board,state.report.board);
    assert.equal(JSON.stringify(previous.document),before);
    const unmoved=state,unmovedJson=JSON.stringify(state.document);
    const move=localMoveRouteWaypoint(state.document.project.routes[0],0,{x:-3,y:2});
    assert.deepEqual(move.waypoints,[{...points[0],x:-3,y:2},points[1]]);
    assert.notEqual(move.waypoints[0].via,state.document.project.routes[0].waypoints[0].via);
    edit(move);
    assert.deepEqual(state.document.project.routes,[{...route,waypoints:move.waypoints}]);
    assert.deepEqual(state.document.project.nets,unmoved.document.project.nets);
    assert.equal(state.report.expectedVias.length,2);
    assert.equal(JSON.stringify(unmoved.document),unmovedJson);
    assert.throws(()=>localMoveRouteWaypoint(state.document.project.routes[0],-1,{x:0,y:0}));
    assert.throws(()=>localMoveRouteWaypoint(state.document.project.routes[0],0,{x:NaN,y:0}));
    const moved=state, movedJson=JSON.stringify(state.document);
    assert.throws(()=>edit(localMoveRouteWaypoint(state.document.project.routes[0],0,{x:99,y:0})));
    assert.equal(JSON.stringify(moved.document),movedJson);
    edit(localMoveRouteWaypoint(state.document.project.routes[0],0,points[0]));
    assert.deepEqual(state.document,unmoved.document);
    const preInsert=state;
    const inserted=localInsertRouteWaypoint(state.document.project.routes[0],1,{x:0,y:2});
    assert.deepEqual(inserted.waypoints,[points[0],{x:0,y:2},points[1]]);
    edit(inserted);
    assert.equal(state.report.expectedVias.length,2);
    assert.deepEqual(state.document.project.nets,preInsert.document.project.nets);
    assert.throws(()=>localRemoveRouteWaypoint(state.document.project.routes[0],0));
    edit(localRemoveRouteWaypoint(state.document.project.routes[0],1));
    assert.deepEqual(state.document,preInsert.document);
    const snapshot=JSON.stringify(state.document);
    for(const invalid of [{layer:"invalid",waypoints:points},{layer:"top",waypoints:[{x:99,y:1}]},
      {layer:"top",waypoints:[{x:0,y:1,via:{diameter:.1,drill:.2,...(four?{toLayer:"bottom"}:{})}}]},
      {layer:"top",waypoints:[{x:0,y:1,extra:1}]},{layer:"top",waypoints:Array.from({length:101},()=>({x:0,y:1}))},
      {layer:"top",waypoints:[],id:"missing"},{layer:"top",waypoints:[],net:"OTHER"}]){
      assert.throws(()=>runLocalCommand(base,state.document,{type:"edit",edits:[{type:"rename",name:"Rollback"},{type:"update-route-geometry",id,...invalid}]}));
      assert.equal(JSON.stringify(state.document),snapshot);
    }
    edit({type:"update-route-geometry",id,layer:"top",waypoints:[]});
    assert.deepEqual(state.document,previous.document);
    assert.equal(state.report.expectedVias,undefined);
    edit(localInsertRouteWaypoint(state.document.project.routes[0],0,{x:0,y:3}));
    assert.deepEqual(state.document.project.routes[0].waypoints,[{x:0,y:3}]);
    edit(localRemoveRouteWaypoint(state.document.project.routes[0],0));
    assert.deepEqual(state.document,previous.document);
    if(!mixed){
      const layer=four?"inner2":"bottom";
      edit({type:"update-route-geometry",id,layer,waypoints:[{x:0,y:3}]});
      assert.equal(state.document.project.routes[0].layer,layer);
      assert.ok(state.report.preview.segments.every(s=>s.layer===layer));
      assert.equal(state.report.preview.ratlines.length,0);
    }
  }
});

// A filled review changes presentation only; identity is exact, not structural.
import {localThtConnectivityView} from "../site/local-tht-command.js";
for(const four of [false,true])for(const mixed of [false,true]){
  const base={},ratlines=[{net:"GND"},{net:"VCC"}],zones=[{id:"Z1",layer:four?"inner1":"top"}];
  const state={document:{version:four?2:1,mixed},report:{preview:{ratlines}}},review={snapshot:state,base,zones};
  for(const [s,b,f,t,verified,visible,count] of [
    [state,base,null,false,false,2,2],
    [state,base,review,false,true,0,2],
    [state,base,review,true,true,2,2],
    [{...state},base,review,true,false,2,2],
    [state,{},review,false,false,2,2],
    [null,base,review,false,false,0,0]
  ]){
    const v=localThtConnectivityView(s,b,f,t);
    assert.equal(v.verified,verified);
    assert.equal(v.ratlines.length,visible);
    assert.equal(v.gapCount,count);
    assert.equal(v.canShowTraceGaps,verified&&count>0);
    assert.equal(v.zones.length,verified?1:0);
  }
  const complete={...state,report:{preview:{ratlines:[]}}};
  const v=localThtConnectivityView(complete,base,{...review,snapshot:complete});
  assert.ok(v.verified&&!v.canShowTraceGaps);
  assert.equal(state.report.preview.ratlines,ratlines);
}

import {upgradeLocalThtFourLayerDraft} from "../site/round-tht-migration.js";


import {prepareLocalShapedPlatedReview} from "../site/round-tht-migration.js";
test("local shaped plated preview preserves identity, routing and export denial",()=>{
  const base={version:1,parts:[]};
  const reference={...clone(tht),format:"pcbwb-shaped-tht-reference",pads:[
    {pin:"1",x:0,y:-3,shape:"rect",width:2,height:1.6,drill:1},
    {pin:"2",x:0,y:0,shape:"oval",width:1.6,height:2.4,drill:.8},
    {pin:"3",x:0,y:3,shape:"circle",width:1.8,height:1.8,drill:1}]};
  for(const four of [false,true]){
    let state=createLocalThtCommonReviewDocument(base,"Shaped draft",40,30);
    const edit=e=>{state=editLocalThtCommonReviewDocument(base,state.document,e)};
    if(four)state=upgradeLocalThtFourLayerDraft(base,state.document);
    edit({type:"register-local-tht",id:"shaped",reference});
    edit({type:"add-local-component",id:"shaped",x:-8,y:0,rotation:90});
    edit({type:"add-local-component",id:"shaped",x:8,y:0,rotation:0});
    assert.equal(state.report.shapedPlatedPreview,true);
    assert.equal(state.report.board,null);
    assert.equal(state.report.expectedDrills.length,6);
    const p=state.report.preview.pads.find(p=>p.ref==="J1"&&p.pin==="1");
    assert.deepEqual([p.x,p.y,p.rotation,p.shape,p.width,p.height,p.drill],[-5,0,90,"rect",2,1.6,1]);
    const q=state.report.preview.pads.find(p=>p.ref==="J2"&&p.pin==="2");
    assert.deepEqual([q.shape,q.radius,q.width,q.height,q.drill],["pill",.8,1.6,2.4,.8]);
    edit({type:"connect-pins",from:pin("J1","1"),to:pin("J2","2"),waypoints:[]});
    edit({type:"add-route",from:pin("J1","1"),to:pin("J2","2"),layer:four?"inner1":"bottom",width:.25,waypoints:[]});
    assert.equal(state.report.preview.ratlines.length,0);
    assert.equal(state.report.preview.segments[0].layer,four?"inner1":"bottom");
    assert.equal(state.report.board,null);
    assert.equal(state.report.orderReady,false);
    const before=JSON.stringify(state.document);
    const detached=prepareLocalShapedPlatedReview(base,state.document);
    assert.equal(detached.format,"pcbwb-detached-round-tht-board");
    assert.equal(detached.version,four?2:1);
    assert.deepEqual(detached.routes,state.document.project.routes);
    assert.deepEqual(buildRoundThtReviewBoard(detached,{editingOnly:true,allowShapedPlated:true,allowVias:true,allowFourLayer:true,includePreview:true}).preview,state.report.preview);
    assert.equal(JSON.stringify(state.document),before);
    assert.deepEqual(openLocalThtCommonReviewDocument(base,JSON.parse(before)).report,state.report);
    assert.throws(()=>(four?prepareLocalThtFourLayerFabricationReview:prepareLocalThtFabricationReview)(base,state.document));
    const bad=JSON.parse(before);bad.localParts[0].reference.pads[0].width=.2;
    assert.throws(()=>openLocalThtCommonReviewDocument(base,bad));
    assert.equal(JSON.stringify(state.document),before);
    assert.ok(exportLocalThtAssemblyReview(base,state.document).partsCsv.includes('"THT"'));
    edit({type:"remove-route",id:"T1"});
    assert.throws(()=>prepareLocalShapedPlatedReview(base,state.document));
    edit({type:"disconnect-schematic-pin",ref:"J1",pin:"1"});
    edit({type:"remove-component",ref:"J1"});
    assert.equal(state.report.expectedDrills.length,3);
  }
});

import {localThtRegistrationPads} from "../site/local-tht-command.js";
import {createRoundThtCandidate as roundRegistrationCandidate,createShapedThtCandidate as shapedRegistrationCandidate} from "../site/round-tht-reference.js";
test("browser pad form keeps legacy round geometry and admits explicit mixed shapes",()=>{
  const rows=[{shape:"circle",x:0,y:-3,diameter:1.8,height:NaN,drill:1},
    {shape:"rect",x:0,y:0,diameter:2,height:1.6,drill:1},
    {shape:"oval",x:0,y:3,diameter:1.6,height:2.4,drill:.8}];
  const shaped=localThtRegistrationPads(rows);
  assert.equal(shaped.format,"pcbwb-shaped-tht-reference");
  assert.deepEqual(shaped.pads[0],{pin:"1",shape:"circle",x:0,y:-3,width:1.8,height:1.8,drill:1});
  assert.deepEqual(shaped.pads[1],{pin:"2",shape:"rect",x:0,y:0,width:2,height:1.6,drill:1});
  assert.deepEqual(shaped.pads[2],{pin:"3",shape:"oval",x:0,y:3,width:1.6,height:2.4,drill:.8});
  assert.equal(shapedRegistrationCandidate({...tht,...shaped}).pads.length,3);
  const round=localThtRegistrationPads(rows.map(p=>({...p,shape:"circle"})));
  assert.equal(round.format,"pcbwb-round-tht-reference");
  assert.deepEqual(round.pads[0],{pin:"1",x:0,y:-3,diameter:1.8,drill:1});
  assert.equal(roundRegistrationCandidate({...tht,...round}).pads.length,3);
  for(const height of [NaN,.2,1.6]){
    const changed=rows.map((p,i)=>i===2?{...p,height}:p);
    assert.throws(()=>shapedRegistrationCandidate({...tht,...localThtRegistrationPads(changed)}));
  }
  assert.throws(()=>localThtRegistrationPads([{...rows[0],shape:"unknown"},rows[1]]));
  assert.throws(()=>localThtRegistrationPads([rows[0]]));
  assert.equal(rows[0].shape,"circle");
  assert.ok(Number.isNaN(rows[0].height));
});
