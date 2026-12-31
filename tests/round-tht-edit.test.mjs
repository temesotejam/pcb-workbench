import {test} from "node:test";
import assert from "node:assert/strict";
import {createBlankReviewBoard,resizeReviewBoard,addExplicitReviewComponent,duplicateReviewComponent,removeReviewComponent,connectReviewPins,disconnectReviewPin,addReviewRoute,removeReviewRoute,appendReviewWaypoint,removeLastReviewWaypoint} from "../site/round-tht-edit.js";
const fixture={
  "components": [
    {
      "ref": "J1",
      "reference": {
        "pads": [
          1,
          2
        ]
      },
      "pcb": {
        "x": 0,
        "y": 0,
        "rotation": 90
      }
    },
    {
      "ref": "R1",
      "reference": {
        "pads": [
          1
        ]
      },
      "pcb": {
        "x": 3,
        "y": 0,
        "rotation": 0
      }
    },
    {
      "ref": "J2",
      "reference": {
        "pads": [
          1
        ]
      },
      "pcb": {
        "x": 5,
        "y": 0,
        "rotation": 0
      }
    }
  ],
  "nets": [
    {
      "name": "N1",
      "pins": [
        {
          "ref": "J1",
          "pin": "1"
        },
        {
          "ref": "R1",
          "pin": "1"
        },
        {
          "ref": "J2",
          "pin": "1"
        }
      ]
    },
    {
      "name": "N2",
      "pins": [
        {
          "ref": "J1",
          "pin": "2"
        }
      ]
    }
  ],
  "routes": [
    {
      "id": "T1",
      "from": {
        "ref": "J1",
        "pin": "1"
      },
      "to": {
        "ref": "R1",
        "pin": "1"
      }
    },
    {
      "id": "T2",
      "from": {
        "ref": "R1",
        "pin": "1"
      },
      "to": {
        "ref": "J2",
        "pin": "1"
      }
    }
  ]
};
test("duplicate is independent and unconnected",()=>{
 const before=JSON.stringify(fixture),next=duplicateReviewComponent(fixture,"J1","J3",1,2);
 assert.equal(next.components.length,4);assert.deepEqual(next.components[3].pcb,{x:1,y:2,rotation:90});
 assert.deepEqual(next.nets,fixture.nets);assert.deepEqual(next.routes,fixture.routes);
 next.components[3].reference.pads.push(3);assert.equal(JSON.stringify(fixture),before);
});
test("invalid duplicates and connected removals reject",()=>{
 for(const args of [["J1","R1",0,0],["J1","bad ref",0,0],["bad","J3",0,0],["J1","J3",NaN,0]])assert.throws(()=>duplicateReviewComponent(fixture,...args));
 for(const args of [["J1"],["J1","true"],["no"]])assert.throws(()=>removeReviewComponent(fixture,...args));
});
test("explicit cascade removes only incident copper and empty nets",()=>{
 const before=JSON.stringify(fixture),next=removeReviewComponent(fixture,"J1",true);
 assert.deepEqual(next.components.map(c=>c.ref),["R1","J2"]);assert.equal(next.nets.length,1);assert.deepEqual(next.nets[0].pins.map(p=>p.ref),["R1","J2"]);assert.deepEqual(next.routes.map(r=>r.id),["T2"]);assert.equal(JSON.stringify(fixture),before);
 const copy=duplicateReviewComponent(fixture,"J1","J3",1,2);assert.deepEqual(removeReviewComponent(copy,"J3"),fixture);
});

test("logical nets create, extend, reject conflicts and disconnect transactionally",()=>{
 const doc=JSON.parse(JSON.stringify(fixture));
 for(const c of doc.components)c.reference.pads=c.reference.pads.map(p=>({pin:String(p)}));
 doc.components.push({ref:"J3",reference:{pads:[{pin:"1"},{pin:"2"}]},pcb:{x:0,y:3,rotation:0}});
 const a={ref:"J3",pin:"1"},b={ref:"J3",pin:"2"},j={ref:"J1",pin:"1"},k={ref:"J1",pin:"2"};
 const before=JSON.stringify(doc);
 const created=connectReviewPins(doc,a,b,"NEW");
 assert.deepEqual(created.nets.at(-1),{name:"NEW",pins:[a,b]});
 assert.deepEqual(created.routes,doc.routes);
 assert.deepEqual(connectReviewPins(created,a,b,"NEW"),created);
 const extended=connectReviewPins(doc,j,a,"N1");
 assert.equal(extended.nets[0].pins.length,4);
 assert.throws(()=>connectReviewPins(doc,j,k,"N1"));
 assert.throws(()=>connectReviewPins(doc,a,a,"NEW"));
 assert.throws(()=>connectReviewPins(doc,a,{ref:"J3",pin:"9"},"NEW"));
 assert.throws(()=>connectReviewPins(doc,a,b,"bad name"));
 assert.throws(()=>disconnectReviewPin(doc,a));
 assert.throws(()=>disconnectReviewPin(doc,j));
 assert.throws(()=>disconnectReviewPin(doc,j,"true"));
 const removed=disconnectReviewPin(doc,j,true);
 assert.deepEqual(removed.routes.map(r=>r.id),["T2"]);
 assert.deepEqual(removed.nets[0].pins.map(p=>p.ref),["R1","J2"]);
 assert.equal(removed.nets[1].name,"N2");
 assert.equal(disconnectReviewPin(doc,k).nets.length,1);
 assert.equal(JSON.stringify(doc),before);
});

test("straight route creation and deletion preserve logical ownership",()=>{
 const doc=JSON.parse(JSON.stringify(fixture));
 for(const c of doc.components){c.reference.pads=c.reference.pads.map(p=>({pin:String(p)}));if(c.ref.startsWith("J"))c.reference.format="pcbwb-round-tht-reference";}
 const a={ref:"J1",pin:"1"},b={ref:"J2",pin:"1"},c={ref:"R1",pin:"1"},d={ref:"J1",pin:"2"};
 const before=JSON.stringify(doc);
 const next=addReviewRoute(doc,a,b,"bottom",.3);
 assert.deepEqual(next.routes.at(-1),{id:"T3",net:"N1",from:a,to:b,layer:"bottom",width:.3,waypoints:[]});
 assert.deepEqual(next.nets,doc.nets);
 assert.deepEqual(removeReviewRoute(next,"T3"),doc);
 for(const args of [[a,a,"top",.3],[a,d,"top",.3],[a,c,"bottom",.3],[a,b,"inner1",.3],[a,b,"top",NaN],[a,b,"top",0],[a,b,"top",6],[a,{ref:"J2",pin:"99"},"top",.3]])assert.throws(()=>addReviewRoute(doc,...args));
 assert.throws(()=>addReviewRoute(next,b,a,"bottom",.3));
 assert.throws(()=>removeReviewRoute(doc,"missing"));
 assert.equal(JSON.stringify(doc),before);
});

test("waypoint edits are ordered, bounded and immutable",()=>{
 const d=JSON.parse(JSON.stringify(fixture));
 d.routes[0].waypoints=[];d.routes[1].waypoints=[];
 const before=JSON.stringify(d);
 const a=appendReviewWaypoint(d,"T1",{x:1.25,y:-2});
 const b=appendReviewWaypoint(a,"T1",{x:2,y:3});
 assert.deepEqual(b.routes[0].waypoints,[{x:1.25,y:-2},{x:2,y:3}]);
 assert.deepEqual(b.routes[1],d.routes[1]);assert.deepEqual(b.nets,d.nets);
 assert.deepEqual(removeLastReviewWaypoint(b,"T1"),a);
 assert.deepEqual(removeLastReviewWaypoint(a,"T1"),d);
 assert.throws(()=>appendReviewWaypoint(d,"missing",{x:0,y:0}));
 assert.throws(()=>appendReviewWaypoint(d,"T1",{x:NaN,y:0}));
 assert.throws(()=>appendReviewWaypoint(d,"T1",null));
 assert.throws(()=>appendReviewWaypoint(d,"T1",{x:0,y:0,via:{drill:1}}));
 assert.throws(()=>removeLastReviewWaypoint(d,"T1"));
 assert.throws(()=>removeLastReviewWaypoint(d,"missing"));
 const full=JSON.parse(before);full.routes[0].waypoints=Array.from({length:128},(_,i)=>({x:i,y:0}));
 assert.throws(()=>appendReviewWaypoint(full,"T1",{x:0,y:0}));
 assert.equal(JSON.stringify(d),before);
});

test("explicit independent component creation keeps existing connectivity and rejects invalid references",()=>{
 const before=JSON.stringify(fixture);
 const tht={format:"pcbwb-round-tht-reference",version:1,units:"mm",manufacturerPart:"Synthetic 3 pin",package:"test",source:"https://example.invalid/drawing",drawing:"Synthetic fixture",datum:"Top view +Y up",pads:[1,2,3].map((p,i)=>({pin:String(p),x:i*2.5,y:0,diameter:1.8,drill:1}))};
 const smd={format:"pcbwb-exact-footprint-reference",version:1,units:"mm",lcsc:"C1",manufacturerPart:"Synthetic SMD",package:"test",source:"https://example.invalid/drawing",drawing:"Synthetic fixture",datum:"Top view +Y up",pads:[1,2].map((p,i)=>({pin:String(p),x:i*2,y:0,width:1,height:1,rotation:0,shape:"rect"}))};
 for(const reference of [tht,smd]){
  const raw=JSON.stringify(reference),next=addExplicitReviewComponent(fixture,raw,"X1",1,2);
  assert.equal(next.components.length,4);
  assert.deepEqual(next.components.at(-1),{ref:"X1",reference,pcb:{x:1,y:2,rotation:0}});
  assert.deepEqual(next.nets,fixture.nets);assert.deepEqual(next.routes,fixture.routes);
  assert.deepEqual(removeReviewComponent(next,"X1"),fixture);
  next.components.at(-1).reference.pads[0].x=99;assert.equal(JSON.stringify(fixture),before);
  for(const args of [[raw,"J1",0,0],[raw,"bad ref",0,0],[raw,"X1",NaN,0],[raw,"X1",0,101],[raw,"X1",.0000001,0],["","X1",0,0],["{","X1",0,0],[" ".repeat(65537),"X1",0,0],[JSON.stringify({...reference,orderReady:true}),"X1",0,0],[JSON.stringify({...reference,pads:reference.pads.slice(0,1)}),"X1",0,0],[JSON.stringify({...reference,source:"http://example.invalid"}),"X1",0,0]])assert.throws(()=>addExplicitReviewComponent(fixture,...args));
 }
 assert.throws(()=>addExplicitReviewComponent({...fixture,components:Array.from({length:64},(_,i)=>({ref:"J"+i}))},JSON.stringify(tht),"X1",0,0));
 assert.equal(JSON.stringify(fixture),before);
});

test("blank board and resizing preserve identity and reject invalid dimensions",()=>{
 const blank=createBlankReviewBoard(30,25);
 assert.deepEqual(blank,{format:"pcbwb-detached-round-tht-board",version:1,board:{width:30,height:25},components:[],nets:[],routes:[]});
 const next=resizeReviewBoard({...blank,components:fixture.components,nets:fixture.nets,routes:fixture.routes},40,35);
 assert.deepEqual(next.board,{width:40,height:35});
 assert.deepEqual(next.components,fixture.components);assert.deepEqual(next.nets,fixture.nets);assert.deepEqual(next.routes,fixture.routes);
 assert.notEqual(next.components,fixture.components);
 assert.deepEqual(blank.board,{width:30,height:25});
 for(const [w,h] of [[4.99,25],[30,100.1],[NaN,25],[30,Infinity],["30",25],[30.0000001,25]]){
   assert.throws(()=>createBlankReviewBoard(w,h));assert.throws(()=>resizeReviewBoard(blank,w,h));
 }
});

import {createShapedThtCandidate,createRoundThtCandidate} from "../site/round-tht-reference.js";
import {auditShapedThtModule} from "../scripts/independent-round-tht.mjs";
test("standalone shaped plated references and strict parity",()=>{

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
  const before=JSON.stringify(reference),c=createShapedThtCandidate(reference);
  assert.equal(JSON.stringify(reference),before);
  for(const k of ["orderReady","platingQualified","geometryReviewed","sourceAuthenticated"])assert.equal(c[k],false);
  assert.equal(c.format,"pcbwb-shaped-tht-candidate");
  assert.equal(c.pads.length,reference.pads.length);
  assert.deepEqual(auditShapedThtModule(c.moduleText,reference),{
    expected:reference.pads.length,matched:reference.pads.length,issues:[],platingQualified:false,orderReady:false});
  assert.throws(()=>createRoundThtCandidate(reference));
  for(const [from,to] of [
    ["thru_hole rect","thru_hole oval"],
    ["(size 2 1.6)","(size 2.1 1.6)"],["(size 2 2.2)","(size 2.1 2.2)"],
    ["(drill 1)","(drill 0.9)"],["(drill 1)","(drill 1 (offset 0.1 0))"],
    ['"*.Mask"','"F.Mask"'],["thru_hole rect","np_thru_hole rect"],['(pad "2"','(pad "1"']
  ]){
    if(c.moduleText.includes(from))assert.ok(auditShapedThtModule(c.moduleText.replace(from,to),reference).issues.length);
  }
}
const shapedModule=createShapedThtCandidate(shapedReference).moduleText;
assert.ok(auditShapedThtModule(shapedModule.replace("(at -3 -1)","(at -3 -1 90)"),shapedReference).issues.length);
assert.deepEqual(auditShapedThtModule(shapedModule.replace("(at -3 -1) (size 2 1.6)","(at -3 -1 90) (size 1.6 2)"),shapedReference).issues,[]);
for(const change of [
  {shape:"roundrect"},{shape:"circle"},{shape:"oval",width:1.6},{width:1.2},{height:0},
  {drill:0},{drill:1.5},{x:0,y:-1},{pin:"2"},{rotation:90},{width:Infinity},
  {width:10.1},{x:0,y:0.5}
])assert.throws(()=>createShapedThtCandidate({...shapedReference,pads:[{...shapedReference.pads[0],...change},...shapedReference.pads.slice(1)]}));
assert.throws(()=>createShapedThtCandidate({...shapedReference,source:"http://example.invalid/drawing"}));
});

import {readFileSync as readConnectedFixture} from "node:fs";
import {functionalShapedFixtures as connectedFixtures} from "./fixtures/shaped-functional-circuits.mjs";
import {exerciseConnectedPlacement} from "./fixtures/shaped-connected-placement-checks.mjs";
test("atomic connected placement on two and four layer real-part drafts",()=>{
 const read=p=>JSON.parse(readConnectedFixture(new URL(p,import.meta.url),"utf8"));
 for(const {doc,contract} of connectedFixtures(read("./fixtures/ti-independent-land-patterns.json"),read("./fixtures/uniroyal-independent-land-pattern.json")))exerciseConnectedPlacement(doc,contract,assert);
});

import {exerciseCircuitBlock} from "./fixtures/shaped-circuit-block-checks.mjs";
test("atomic circuit block creates components, nets and routes from an empty detached board",()=>{
 const read=p=>JSON.parse(readConnectedFixture(new URL(p,import.meta.url),"utf8"));
 for(const {doc,contract} of connectedFixtures(read("./fixtures/ti-independent-land-patterns.json"),read("./fixtures/uniroyal-independent-land-pattern.json")))exerciseCircuitBlock(doc,contract,assert);
});


import {completeShapedSchematicNet,inspectShapedSchematicCoverage,shapedSchematicWirePaths,defaultShapedSchematicLayout,moveShapedSchematicBlock} from "../site/shaped-circuit-block.js";
test("schematic display completion minimizes added straight length without changing netlist",()=>{
 for(const layers of [2,4]){
  const pin=ref=>({ref,pin:"1"});
  const doc={layers,components:["A","B","C","D","E"].map(ref=>({ref,reference:{pads:[{pin:"1"}]}})),
    nets:[{name:"N",pins:["A","B","C","D"].map(pin)},{name:"X",pins:[pin("E")]}],routes:[]};
  const layout={format:"pcbwb-schematic-layout",version:2,positions:[
    {ref:"A",x:0,y:0},{ref:"B",x:2000,y:0},{ref:"C",x:500,y:0},
    {ref:"D",x:1000,y:0},{ref:"E",x:2500,y:0}],wires:[]};
  const before=JSON.stringify([doc,layout]),next=completeShapedSchematicNet(doc,layout,"N");
  assert.deepEqual(next.wires.map(w=>w.from.ref+w.to.ref),["AC","CD","DB"]);
  assert.equal(inspectShapedSchematicCoverage(doc,next)[0].groups.length,1);
  assert.deepEqual(completeShapedSchematicNet(doc,next,"N"),next);
  assert.equal(JSON.stringify([doc,layout]),before);
  const partial={...layout,wires:[{from:pin("A"),to:pin("B"),waypoints:[{x:1,y:1}]}]};
  const filled=completeShapedSchematicNet(doc,partial,"N");
  assert.equal(filled.wires.length,3);
  assert.deepEqual(filled.wires[0],partial.wires[0]);
  assert.equal(filled.wires[1].from.ref+filled.wires[1].to.ref,"AC");
  assert.equal(inspectShapedSchematicCoverage(doc,filled)[1].groups.length,1);
  assert.throws(()=>completeShapedSchematicNet(doc,layout,"bad"),/Unknown schematic net/);
 }
});


import {auditShapedPinConnections as auditCatalogPins,documentedShapedSymbol,documentedShapedLayoutSymbol} from "../site/shaped-pin-connections.js";
test("catalog pin names require exact identity and pad set on real-part 2/4-layer fixtures",()=>{
 const read=p=>JSON.parse(readConnectedFixture(new URL(p,import.meta.url),"utf8"));
 const catalog=read("../library/catalog.json");
 for(const {id,doc} of connectedFixtures(read("./fixtures/ti-independent-land-patterns.json"),read("./fixtures/uniroyal-independent-land-pattern.json"))){
  const before=JSON.stringify(doc),report=auditCatalogPins(doc,catalog),u=report.rows.find(r=>r.ref==="U1");
  assert.equal(u.status,"documented");
  assert.deepEqual(u.pins.map(p=>p.role),id.startsWith("schmitt")?["NC","A","GND","Y","VCC"]:["OUT1","IN1_N","IN1_P","V_N","IN2_P","IN2_N","OUT2","V_P"]);
  const glyph=documentedShapedSymbol(u);
  assert.equal(glyph.kind,id.startsWith("schmitt")?"schmitt-buffer":"dual-opamp");
  assert.deepEqual(glyph.pins.map(p=>[p.pin,p.role,p.net]),u.pins.map(p=>[p.pin,p.role,p.net]));
  assert.equal(new Set(glyph.pins.map(p=>p.x+","+p.y)).size,u.pins.length);
  assert.equal(documentedShapedSymbol({...u,status:"identity-mismatch"}),null);
  assert.equal(documentedShapedSymbol({...u,package:"wrong"}),null);
  assert.equal(documentedShapedSymbol({...u,pins:u.pins.map((p,i)=>i? p:{...p,role:"wrong"})}),null);
  assert.equal(documentedShapedSymbol({...u,pins:u.pins.slice(1)}),null);
  assert.equal(documentedShapedSymbol({...u,pins:u.pins.map((p,i)=>i? p:u.pins[1])}),null);
  assert.equal(documentedShapedSymbol({...u,lcsc:"C65189"}),null);
  assert.equal(report.documentedComponents,1);
  assert.equal(report.sourceAuthenticated,false);
  assert.equal(report.ercPassed,false);
  assert.equal(report.orderReady,false);
  assert.ok(report.rows.filter(r=>r.ref.startsWith("J")).every(r=>r.pins.every(p=>p.role===null)));
  assert.equal(JSON.stringify(doc),before);
  assert.equal(auditCatalogPins({...doc,nets:[],routes:[]},catalog).documentedComponents,1);
  const changed=structuredClone(doc);changed.components[0].reference.package="wrong";
  assert.equal(auditCatalogPins(changed,catalog).rows[0].status,"identity-mismatch");
  const duplicated={...catalog,parts:[...catalog.parts,catalog.parts.find(p=>p.lcsc===u.lcsc)]};
  assert.equal(auditCatalogPins(doc,duplicated).rows[0].status,"ambiguous-catalog-identity");
 }
});

test("documented layout symbols keep exact pin endpoints and legacy sidecars on four real-part boards",()=>{
 const read=p=>JSON.parse(readConnectedFixture(new URL(p,import.meta.url),"utf8"));
 const catalog=read("../library/catalog.json");
 for(const {doc} of connectedFixtures(read("./fixtures/ti-independent-land-patterns.json"),read("./fixtures/uniroyal-independent-land-pattern.json"))){
  const before=JSON.stringify(doc),row=auditCatalogPins(doc,catalog).rows.find(r=>r.ref==="U1");
  const glyph=documentedShapedLayoutSymbol(row),offsets=new Map([["U1",glyph.offsets]]);
  assert.equal(glyph.offsets.size,row.pins.length);
  assert.equal(documentedShapedLayoutSymbol({...row,status:"identity-mismatch"}),null);
  let layout=defaultShapedSchematicLayout(doc);
  const net=doc.nets.find(n=>n.pins.some(p=>p.ref==="U1")&&n.pins.length>1);
  layout=completeShapedSchematicNet(doc,layout,net.name,offsets);
  const saved=JSON.stringify(layout),pos=layout.positions.find(p=>p.ref==="U1");
  const paths=shapedSchematicWirePaths(doc,layout,offsets),legacy=shapedSchematicWirePaths(doc,layout);
  let found=0;
  for(const [i,path] of paths.entries())for(const [pin,idx] of [[path.from,0],[path.to,path.points.length-1]]){
   if(pin.ref!=="U1"){assert.deepEqual(path.points[idx],legacy[i].points[idx]);continue;}
   found++;const q=glyph.offsets.get(pin.pin);
   assert.deepEqual(path.points[idx],{x:pos.x+q.x,y:pos.y+q.y});
   assert.notDeepEqual(path.points[idx],legacy[i].points[idx]);
  }
  assert.ok(found>0);
  assert.equal(inspectShapedSchematicCoverage(doc,layout).find(n=>n.net===net.name).groups.length,1);
  const moved=moveShapedSchematicBlock(doc,layout,"U1",500,pos.y);
  for(const [i,path] of shapedSchematicWirePaths(doc,moved,offsets).entries()){
   if(path.from.ref==="U1")assert.equal(path.points[0].x,paths[i].points[0].x+500);
   if(path.to.ref==="U1")assert.equal(path.points.at(-1).x,paths[i].points.at(-1).x+500);
  }
  assert.throws(()=>shapedSchematicWirePaths(doc,layout,new Map([["U1",new Map()]])),/anchor overrides/);
  assert.throws(()=>shapedSchematicWirePaths(doc,layout,new Map([["unknown",glyph.offsets]])),/anchor overrides/);
  assert.equal(JSON.stringify(layout),saved);assert.equal(JSON.stringify(doc),before);
 }
});

test("catalog MOSFET and active-low buffer symbols preserve pin identity and layout anchors",()=>{
 const catalog=JSON.parse(readConnectedFixture(new URL("../library/catalog.json",import.meta.url),"utf8"));
 for(const [lcsc,kind,roles] of [
  ["C65189","nmos-enhancement",["G","S","D"]],
  ["C23654","tristate-buffer",["OE_N","A","GND","Y","VCC"]]
 ])for(const layers of [2,4]){
  const part=catalog.parts.find(p=>p.lcsc===lcsc);
  const reference={format:"pcbwb-exact-footprint-reference",lcsc,manufacturerPart:part.manufacturerPart,
   package:part.package,pads:roles.map((_,i)=>({pin:String(i+1)}))};
  // Presentation-only fixture: no physical geometry or manufacturing qualification.
  const doc={version:1,layers,components:[{ref:"Q1",reference},{ref:"Q2",reference}],
   nets:roles.map((_,i)=>({name:"NET"+i,pins:[{ref:"Q1",pin:String(i+1)},{ref:"Q2",pin:String(i+1)}]})),routes:[]};
  const before=JSON.stringify(doc),row=auditCatalogPins(doc,catalog).rows[0],glyph=documentedShapedLayoutSymbol(row);
  assert.equal(row.status,"documented");assert.equal(glyph.symbol.kind,kind);
  assert.deepEqual(glyph.symbol.pins.map(p=>p.role),roles);
  assert.deepEqual(glyph.symbol.pins.map(p=>[p.pin,p.net]),row.pins.map(p=>[p.pin,p.net]));
  assert.equal(new Set(glyph.symbol.pins.map(p=>p.x+","+p.y)).size,roles.length);
  assert.equal(documentedShapedSymbol({...row,manufacturerPart:"wrong"}),null);
  assert.equal(documentedShapedSymbol({...row,package:"wrong"}),null);
  assert.equal(documentedShapedSymbol({...row,pins:row.pins.map((p,i)=>i?p:{...p,role:"wrong"})}),null);
  assert.equal(documentedShapedSymbol({...row,pins:row.pins.slice(1)}),null);
  assert.equal(documentedShapedSymbol({...row,status:"undocumented"}),null);
  const offsets=new Map([["Q1",glyph.offsets],["Q2",glyph.offsets]]);
  let layout=defaultShapedSchematicLayout(doc);
  for(const n of doc.nets)layout=completeShapedSchematicNet(doc,layout,n.name,offsets);
  const saved=JSON.stringify(layout);
  for(const p of shapedSchematicWirePaths(doc,layout,offsets)){
   for(const [endpoint,point] of [[p.from,p.points[0]],[p.to,p.points.at(-1)]]){
    const pos=layout.positions.find(x=>x.ref===endpoint.ref),q=glyph.offsets.get(endpoint.pin);
    assert.deepEqual(point,{x:pos.x+q.x,y:pos.y+q.y});
   }
  }
  assert.equal(JSON.stringify(layout),saved);assert.equal(JSON.stringify(doc),before);
 }
});

import {parseShapedSchematicLayout,setShapedSchematicPresentation,editShapedSchematicWire} from "../site/shaped-circuit-block.js";
test("schematic presentation sidecar v3 survives edits and round trips without board changes",()=>{
 for(const layers of [2,4]){
  const pin=ref=>({ref,pin:"1"});
  const doc={layers,components:["A","B","C"].map(ref=>({ref,reference:{pads:[{pin:"1"}]}})),
    nets:[{name:"N",pins:["A","B","C"].map(pin)}],routes:[]};
  const before=JSON.stringify(doc),v1=defaultShapedSchematicLayout(doc);
  const v2=editShapedSchematicWire(doc,v1,pin("A"),pin("B"),[{x:100,y:20}]);
  for(const legacy of [v1,v2]){
   const saved=JSON.stringify(legacy),v3=setShapedSchematicPresentation(doc,legacy,true);
   assert.equal(v3.version,3);assert.equal(v3.presentation,"documented");
   assert.deepEqual(v3.wires,legacy.wires??[]);
   assert.deepEqual(parseShapedSchematicLayout(doc,JSON.parse(JSON.stringify(v3))),v3);
   assert.deepEqual(setShapedSchematicPresentation(doc,v3,true),v3);
   assert.equal(moveShapedSchematicBlock(doc,v3,"A",500,0).presentation,"documented");
   const edited=editShapedSchematicWire(doc,v3,pin("A"),pin("B"),[{x:200,y:20}]);
   assert.equal(edited.version,3);assert.equal(edited.presentation,"documented");
   const filled=completeShapedSchematicNet(doc,edited,"N");
   assert.equal(filled.version,3);assert.equal(filled.presentation,"documented");
   assert.equal(inspectShapedSchematicCoverage(doc,filled)[0].groups.length,1);
   assert.equal(editShapedSchematicWire(doc,filled,pin("A"),pin("B"),null).presentation,"documented");
   assert.deepEqual(setShapedSchematicPresentation(doc,v3,false),{...legacy,version:2,wires:legacy.wires??[]});
   for(const invalid of [{...v3,presentation:"unknown"},{...v3,presentation:true},{...v3,version:2},{...v3,wires:null},{...v3,unexpected:1}])
    assert.throws(()=>parseShapedSchematicLayout(doc,invalid));
   assert.throws(()=>setShapedSchematicPresentation(doc,v3,"true"));
   assert.equal(JSON.stringify(legacy),saved);
  }
  assert.equal(JSON.stringify(doc),before);
 }
});


import {documentedShapedPinTypes} from "../site/shaped-pin-connections.js";
import {inspectShapedElectrical as inspectCatalogElectrical} from "../site/shaped-circuit-block.js";
test("catalog electrical advisory requires exact identity, respects declarations and conditional output",()=>{
 const catalog=JSON.parse(readConnectedFixture(new URL("../library/catalog.json",import.meta.url),"utf8"));
 for(const layers of [2,4])for(const [lcsc,types] of [
  ["C7836",["no_connect","input","power_in","output","power_in"]],
  ["C23654",["input","input","power_in","unknown","power_in"]],
  ["C5423",["output","input","input","power_in","input","input","output","power_in"]],
  ["C65189",null]
 ]){
  const part=catalog.parts.find(p=>p.lcsc===lcsc);
  const reference={format:"pcbwb-exact-footprint-reference",lcsc,manufacturerPart:part.manufacturerPart,
   package:part.package,pads:Array.from({length:part.pinCount},(_,i)=>({pin:String(i+1)}))};
  const doc={version:1,layers,components:[{ref:"U1",reference},{ref:"U2",reference}],
   nets:reference.pads.map(p=>({name:"N"+p.pin,pins:[{ref:"U1",pin:p.pin},{ref:"U2",pin:p.pin}]})),routes:[]};
  const before=JSON.stringify(doc),rows=new Map(auditCatalogPins(doc,catalog).rows.map(r=>[r.ref,r]));
  const row=rows.get("U1"),mapping=documentedShapedPinTypes(row);
  assert.deepEqual(mapping?[...mapping.values()]:null,types);
  assert.equal(documentedShapedPinTypes({...row,package:"wrong"}),null);
  assert.equal(documentedShapedPinTypes({...row,pins:row.pins.slice(1)}),null);
  const report=inspectCatalogElectrical(doc,[],rows);
  assert.equal(report.catalogKnown,2*(types?.filter(t=>t!=="unknown").length??0));
  assert.equal(report.declaredKnown,0);
  assert.equal(report.incompleteNets,types?types.filter(t=>t==="unknown").length:reference.pads.length);
  assert.deepEqual(report.issues.map(i=>[i.net,i.code]),(types??[]).flatMap((t,i)=>{
   const code={no_connect:"connected-nc",output:"multiple-declared-outputs",input:"input-only-net",power_in:"input-only-net"}[t];
   return code?[["N"+(i+1),code]]:[];
  }));
  const declared={lcsc,manufacturerPart:reference.manufacturerPart,package:reference.package,source:"test",
   pins:reference.pads.map(p=>({...p,name:"P"+p.pin,type:"unknown"}))};
  const override=inspectCatalogElectrical(doc,[declared],rows);
  assert.equal(override.known,0);assert.equal(override.issues.length,0);
  assert.equal(inspectCatalogElectrical(doc,[],new Map([["U1",{...row,ref:"U2",lcsc:"C999"}]])).known,0);
  assert.equal(inspectCatalogElectrical(doc,[],new Map()).known,0);
  assert.equal(JSON.stringify(doc),before);
 }
});

import {reviewShapedElectricalSnapshot} from "../site/shaped-electrical-review.js";
test("catalog-only electrical snapshot reports missing power and coverage on four functional boards",()=>{
 const read=p=>JSON.parse(readConnectedFixture(new URL(p,import.meta.url),"utf8"));
 const catalog=read("../library/catalog.json");
 for(const {id,doc} of connectedFixtures(read("./fixtures/ti-independent-land-patterns.json"),read("./fixtures/uniroyal-independent-land-pattern.json"))){
  const before=JSON.stringify(doc),catalogBefore=JSON.stringify(catalog);
  const report=reviewShapedElectricalSnapshot(doc,catalog);
  assert.equal(report.coverage.knownPins,id.startsWith("schmitt")?5:8);
  assert.ok(report.coverage.unknownPins>0);
  assert.equal(report.issues.length,0);
  assert.equal(report.ercPassed,false);assert.equal(report.orderReady,false);
  assert.equal(report.physicalGeometryVerified,false);assert.equal(report.sourceAuthenticated,false);
  const u=report.components.find(c=>c.ref==="U1");
  const power=u.pins.find(p=>p.type==="power_in");
  const missing=structuredClone(doc);
  missing.nets=missing.nets.map(n=>({...n,pins:n.pins.filter(p=>p.ref!=="U1"||p.pin!==power.pin)})).filter(n=>n.pins.length);
  const missingIssue=reviewShapedElectricalSnapshot(missing,catalog).issues.find(i=>i.code==="unconnected-power-input");
  assert.deepEqual(missingIssue,{code:"unconnected-power-input",net:null,pins:[{ref:"U1",pin:power.pin,type:"power_in"}]});
  const singleton=structuredClone(doc);
  singleton.nets.find(n=>n.name===power.net).pins=[{ref:"U1",pin:power.pin}];
  assert.ok(reviewShapedElectricalSnapshot(singleton,catalog).issues.some(i=>i.code==="singleton-power-input"&&i.net===power.net));
  const wrong=structuredClone(doc);wrong.components.find(c=>c.ref==="U1").reference.package="wrong";
  assert.equal(reviewShapedElectricalSnapshot(wrong,catalog).coverage.knownPins,0);
  assert.equal(reviewShapedElectricalSnapshot(wrong,catalog).issues.length,0);
  const invalid=structuredClone(doc);invalid.nets[0].pins.push(invalid.nets[0].pins[0]);
  assert.throws(()=>reviewShapedElectricalSnapshot(invalid,catalog));
  assert.throws(()=>reviewShapedElectricalSnapshot({...doc,format:"wrong"},catalog));
  assert.equal(JSON.stringify(doc),before);assert.equal(JSON.stringify(catalog),catalogBefore);
 }
});

// Exercise actual CLI I/O and compare exact serialized bytes with the shared browser encoder.
import {encodeShapedElectricalSnapshot} from "../site/shaped-electrical-review.js";
import {spawnSync as spawnElectricalReview} from "node:child_process";
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
test("electrical review CLI matches browser serializer on real functional fixtures",()=>{
 const read=p=>JSON.parse(readConnectedFixture(new URL(p,import.meta.url),"utf8"));
 const catalog=read("../library/catalog.json");
 const catalogPath=fileURLToPath(new URL("../library/catalog.json",import.meta.url));
 const cli=fileURLToPath(new URL("../scripts/shaped-electrical-review.mjs",import.meta.url));
 const dir=mkdtempSync(join(tmpdir(),"pcbwb-electrical-"));
 try{
  const design=join(dir,"design.json");
  const run=(...args)=>spawnElectricalReview(process.execPath,[cli,...args],{encoding:"utf8",timeout:15000,maxBuffer:5*1024*1024});
  for(const {doc} of connectedFixtures(read("./fixtures/ti-independent-land-patterns.json"),read("./fixtures/uniroyal-independent-land-pattern.json"))){
   const before=JSON.stringify(doc);
   writeFileSync(design,before);
   const {report,text}=encodeShapedElectricalSnapshot(doc,catalog);
   const result=run(design,catalogPath);
   assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,"");
   assert.equal(result.stdout,text);assert.deepEqual(JSON.parse(result.stdout),report);
   assert.equal(readFileSync(design,"utf8"),before);
  }
  for(const args of [[],[design],[design,join(dir,"missing.json")]]){
   const bad=run(...args);assert.equal(bad.status,1);assert.equal(bad.stdout,"");assert.match(bad.stderr,/Electrical review rejected/);
  }
  for(const invalid of ["{",JSON.stringify({format:"wrong"})," ".repeat(4*1024*1024+1)]){
   writeFileSync(design,invalid);
   const bad=run(design,catalogPath);assert.equal(bad.status,1);assert.equal(bad.stdout,"");assert.match(bad.stderr,/Electrical review rejected/);
   assert.equal(readFileSync(design,"utf8"),invalid);
  }
 }finally{rmSync(dir,{recursive:true,force:true});}
});
