import test from "node:test";
import {assemblyReviewTables,detachedAssemblyReviewTables,commonMixedFourLayerAssemblyReviewTables} from "../site/assembly-review.js";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {importLogicalNetlist,exportLogicalNetlist,exportDetachedLogicalNetlist,createProject,validateProject,applyEdit,inspectProject,applyTransaction,searchDesignParts,canDraftRoute,applyDetachedSideEdit,applyDetachedSideTransaction,validateDetachedSideProject,projectHistory,inspectSchematicConnectivity,inspectSchematicElectrical} from "../site/project-model.js";
const catalog=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
const edit=(p,e)=>applyEdit(p,e,catalog);
test("schematic graph diagnostics distinguish implicit, partial, labelled and junction-only groups",()=>{
  for(const multi of [false,true])for(const ids of [["C17414","C17414"],["C17414","C14663"]]){
    const edit=(p,e)=>multi?applyDetachedSideEdit(p,e,catalog):applyEdit(p,e,catalog);
    let p=createProject("graph diagnostics");
    if(multi){p.schemaVersion=2;p.board.copperLayerCount=4}
    for(const lcsc of ids)p=edit(p,{type:"add-component",lcsc});
    const a={ref:p.components[0].ref,pin:"1"},b={ref:p.components[1].ref,pin:"1"},c={ref:p.components[1].ref,pin:"2"};
    const state=q=>inspectSchematicConnectivity(q,catalog).nets[0];
    p=edit(p,{type:"add-net",name:"N"});
    assert.equal(state(p).state,"empty");
    p=edit(p,{type:"assign-pin",...a,name:"N"});
    assert.equal(state(p).state,"single");
    p=edit(p,{type:"connect-pins",from:a,to:b});
    p=edit(p,{type:"connect-pins",from:b,to:c});
    assert.equal(state(p).state,"implicit");
    assert.equal(state(p).groups.length,3);
    p=edit(p,{type:"connect-pins",from:a,to:b,waypoints:[]});
    assert.equal(state(p).state,"partial");
    assert.deepEqual(state(p).groups,[[a.ref+":1",b.ref+":1"],[c.ref+":2"]]);
    p=edit(p,{type:"set-schematic-label",...b,name:"N"});
    p=edit(p,{type:"set-schematic-label",...c,name:"N"});
    assert.equal(state(p).state,"complete");
    assert.equal(state(p).groups.length,1);
    const snapshot=JSON.stringify(p);
    assert.equal(inspectSchematicConnectivity(p,catalog).orderReady,false);
    assert.equal(JSON.stringify(p),snapshot);
    const q=edit(p,{type:"split-schematic-wire",id:"W1",newName:"OTHER"});
    assert.deepEqual(inspectSchematicConnectivity(q,catalog).nets.map(n=>n.state),["complete","single"]);
    assert.deepEqual(q.nets[0].pins,[b,c]);
    const j=JSON.parse(snapshot);
    j.nets[0].schematicJunctions=[{id:"J1",x:0,y:0},{id:"J2",x:0,y:0}];
    j.nets[0].schematicWires.push({id:"W2",from:{junction:"J1"},to:{junction:"J2"},waypoints:[]});
    assert.equal(state(j).state,"partial");
    assert.deepEqual(state(j).groups[1],["junction:J1","junction:J2"]);
    assert.throws(()=>inspectSchematicConnectivity({...j,schemaVersion:99},catalog),/Unsupported project schema/);
  }
});

test("explicit wire cut partitions complete RR/RC graphs in both schemas without changing copper",()=>{
  for(const multi of [false,true])for(const ids of [["C17414","C17414"],["C17414","C14663"]]){
    const edit=(p,e)=>multi?applyDetachedSideEdit(p,e,catalog):applyEdit(p,e,catalog);
    let p=createProject("wire split");
    if(multi){p.schemaVersion=2;p.board.copperLayerCount=4}
    for(const lcsc of ids)p=edit(p,{type:"add-component",lcsc});
    const a={ref:p.components[0].ref,pin:"1"},b={ref:p.components[1].ref,pin:"1"},c={ref:p.components[1].ref,pin:"2"};
    p=edit(p,{type:"connect-pins",from:a,to:b,waypoints:[{x:1,y:2}]});
    p=edit(p,{type:"connect-pins",from:b,to:c,waypoints:[]});
    const src=p.nets[0].name, snapshot=JSON.stringify(p),cut={type:"split-schematic-wire",id:"W1",newName:"OTHER"};
    let q=edit(p,cut);
    assert.deepEqual(q.nets.map(n=>n.pins),[[a],[b,c]]);
    assert.deepEqual(q.nets[1].schematicWires,[p.nets[0].schematicWires[1]]);
    assert.deepEqual(q.components,p.components);
    assert.equal(JSON.stringify(p),snapshot);
    assert.throws(()=>edit(p,{...cut,newName:src}),/unused/);
    assert.throws(()=>edit(p,{...cut,id:"W999"}),/Unknown/);
    let labeled=edit(p,{type:"set-schematic-label",...b,name:src});
    q=edit(labeled,cut);
    assert.deepEqual(q.nets[0].pins,[b,c]);
    assert.deepEqual(q.nets[0].schematicLabels,[b]);
    labeled=edit(labeled,{type:"set-schematic-label",...a,name:src});
    assert.throws(()=>edit(labeled,cut),/does not separate/);
    assert.throws(()=>edit(edit(p,{type:"connect-pins",from:a,to:c,waypoints:[]}),cut),/does not separate/);
    assert.throws(()=>edit(edit(p,{type:"remove-schematic-wire",id:"W2"}),cut),/implicit/);
    assert.throws(()=>edit(edit(p,{type:"add-route",from:a,to:b,width:.2,waypoints:[]}),cut),/PCB routes/);
    const zoned=edit(p,{type:"add-zone",net:src,layer:"bottom",clearance:.2,bounds:{xMin:-5,yMin:-4,xMax:5,yMax:4}});
    assert.throws(()=>edit(zoned,cut),/PCB routes and zones/);
    const branched=JSON.parse(snapshot);
    branched.nets[0].schematicJunctions=[{id:"J1",x:2,y:3}];
    branched.nets[0].schematicWires=[
      {id:"W1",from:a,to:{junction:"J1"},waypoints:[]},
      {id:"W2",from:{junction:"J1"},to:b,waypoints:[{x:3,y:4}]},
      {id:"W3",from:c,to:{junction:"J1"},waypoints:[]}];
    q=edit(branched,cut);
    assert.deepEqual(q.nets[0].pins,[a]);
    assert.deepEqual(q.nets[1].schematicJunctions,branched.nets[0].schematicJunctions);
    assert.deepEqual(q.nets[1].schematicWires,branched.nets[0].schematicWires.slice(1));
    const roundtrip=JSON.parse(JSON.stringify(q));
    assert.deepEqual(multi?validateDetachedSideProject(roundtrip,catalog):validateProject(roundtrip,catalog),q);
  }
});

function rc(){let p=createProject("RC");for(const lcsc of ["C17414","C14663"])p=edit(p,{type:"add-component",lcsc});for(const name of ["SIGNAL","GND"])p=edit(p,{type:"add-net",name});return p}
test("blank project and immutable part creation with exact catalog identity",()=>{const p=createProject();const q=edit(p,{type:"add-component",lcsc:"C17414"});assert.equal(p.components.length,0);assert.equal(q.components[0].ref,"R1");assert.equal(q.components[0].lcsc,"C17414");assert.throws(()=>edit(p,{type:"add-component",lcsc:"C999999"}))});
test("connect, reassign, disconnect and remove component without dangling pins",()=>{let p=rc();p=edit(p,{type:"assign-pin",ref:"R1",pin:"1",name:"SIGNAL"});p=edit(p,{type:"assign-pin",ref:"C1",pin:"1",name:"SIGNAL"});p=edit(p,{type:"assign-pin",ref:"R1",pin:"1",name:"GND"});assert.deepEqual(p.nets[0].pins,[{ref:"C1",pin:"1"}]);p=edit(p,{type:"assign-pin",ref:"R1",pin:"1",name:null});assert.equal(p.nets[1].pins.length,0);p=edit(p,{type:"remove-component",ref:"C1"});assert.equal(p.nets[0].pins.length,0);p=edit(p,{type:"remove-net",name:"GND"});assert.equal(p.nets.length,1)});
test("invalid imported references and duplicate memberships are rejected",()=>{const p=rc();p.nets[0].pins=[{ref:"R1",pin:"1"}];p.nets[1].pins=[{ref:"R1",pin:"1"}];assert.throws(()=>validateProject(p,catalog));p.nets[1].pins=[{ref:"R9",pin:"1"}];assert.throws(()=>validateProject(p,catalog));assert.throws(()=>edit(rc(),{type:"add-net",name:"GND"}));assert.throws(()=>edit(rc(),{type:"assign-pin",ref:"R1",pin:"3",name:"GND"}))});
test("independent schematic/PCB placement, board bounds, JSON roundtrip and blocked release",()=>{let p=rc();p=edit(p,{type:"place",ref:"R1",view:"pcb",x:25,y:0,rotation:90});assert.equal(p.components[0].schematic.x,0);assert.ok(inspectProject(p,catalog).issues.includes("Component center outside board: R1"));assert.deepEqual(validateProject(JSON.parse(JSON.stringify(p)),catalog),p);assert.equal(inspectProject(p,catalog).orderReady,false);assert.throws(()=>edit(p,{type:"board",width:-1,height:5}));assert.throws(()=>edit(p,{type:"place",ref:"R1",view:"pcb",x:Infinity,y:0,rotation:0}))});
test("second generic two-resistor project connects every pin",()=>{let p=createProject("Resistor pair");for(let i=0;i<2;i++)p=edit(p,{type:"add-component",lcsc:"C17414"});for(const [name,pin] of [["A","1"],["B","2"]]){p=edit(p,{type:"add-net",name});for(const ref of ["R1","R2"])p=edit(p,{type:"assign-pin",ref,pin,name})}assert.deepEqual(inspectProject(p,catalog).issues,[]);assert.equal(inspectProject(p,catalog).orderReady,false)});

const zoneEdit={type:"add-zone",net:"GND",layer:"bottom",clearance:.2,bounds:{xMin:-5,yMin:-4,xMax:5,yMax:4}};
test("draft zone create/update/remove is immutable and roundtrips",()=>{
  const p=rc(),q=edit(p,zoneEdit);
  assert.equal(p.zones,undefined);assert.deepEqual(q.zones,[{id:"Z1",net:"GND",layer:"bottom",clearance:.2,bounds:zoneEdit.bounds}]);
  const t=edit(q,{...zoneEdit,type:"update-zone",id:"Z1",net:"SIGNAL",layer:"top",clearance:.3});
  assert.equal(q.zones[0].layer,"bottom");assert.equal(t.zones[0].net,"SIGNAL");assert.equal(t.zones[0].id,"Z1");
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(t)),catalog),t);
  assert.ok(inspectProject(t,catalog).issues.some(s=>s.includes("unfilled drafts")));
  assert.deepEqual(edit(t,{type:"remove-zone",id:"Z1"}).zones,[]);
});
test("zones reject invalid bounds, layer, clearance, unknown nets and invalid updates",()=>{
  const p=rc(),q=edit(p,zoneEdit);
  for(const patch of [{net:"MISSING"},{layer:"inner"},{clearance:0},{clearance:Infinity},{bounds:{...zoneEdit.bounds,xMax:30}},{bounds:{...zoneEdit.bounds,yMax:-4}},{bounds:{...zoneEdit.bounds,xMin:NaN}}])
    assert.throws(()=>edit(p,{...zoneEdit,...patch}));
  assert.throws(()=>edit(q,{...zoneEdit,type:"update-zone",id:"Z2"}),/Unknown zone/);
  assert.throws(()=>edit(q,{type:"remove-zone",id:"Z2"}),/Unknown zone/);
  assert.throws(()=>validateProject({...q,zones:[q.zones[0],q.zones[0]]},catalog),/duplicate zone/);
});
test("net deletion and board resize cannot orphan or clip a zone",()=>{
  const p=edit(rc(),zoneEdit),before=JSON.stringify(p);
  assert.throws(()=>edit(p,{type:"remove-net",name:"GND"}),/unknown net/);
  assert.throws(()=>edit(p,{type:"board",width:8,height:8}),/outside board/);
  assert.equal(JSON.stringify(p),before);
  assert.doesNotThrow(()=>edit(edit(p,{type:"remove-zone",id:"Z1"}),{type:"remove-net",name:"GND"}));
});

const tx=(p,edits)=>({version:1,baseProject:JSON.parse(JSON.stringify(p)),edits});
test("atomic AI transaction creates two generic projects using the shared model",()=>{
  for(const [lcsc,ref] of [["C17414","R2"],["C14663","C1"]]){
    const p=createProject();
    const edits=[{type:"add-component",lcsc:"C17414"},{type:"add-component",lcsc},
      {type:"add-net",name:"A"},{type:"add-net",name:"B"},
      ...["R1",ref].flatMap(ref=>[{type:"assign-pin",ref,pin:"1",name:"A"},{type:"assign-pin",ref,pin:"2",name:"B"}]),
      {type:"place",ref:"R1",view:"pcb",x:-5,y:0,rotation:0},
      {type:"place",ref,view:"pcb",x:5,y:0,rotation:90}];
    const q=applyTransaction(p,tx(p,edits),catalog);
    assert.equal(p.components.length,0);
    assert.deepEqual(inspectProject(q,catalog).issues,[]);
    assert.equal(inspectProject(q,catalog).orderReady,false);
    assert.equal(q.components[1].ref,ref);
  }
});
test("transaction rejects stale base, oversized or invalid batches without partial mutation",()=>{
  const p=rc(),before=JSON.stringify(p);
  assert.throws(()=>applyTransaction(p,tx(createProject(),[{type:"rename",name:"x"}]),catalog),/Stale/);
  assert.throws(()=>applyTransaction(p,tx(p,[]),catalog),/1–128/);
  assert.throws(()=>applyTransaction(p,tx(p,Array(129).fill({type:"rename",name:"x"})),catalog),/1–128/);
  assert.throws(()=>applyTransaction(p,tx(p,[{type:"rename",name:"x"},{type:"add-component",lcsc:"C999999"}]),catalog),/Edit 2/);
  assert.throws(()=>applyTransaction(p,{...tx(p,[{type:"rename",name:"x"}]),version:2},catalog),/version/);
  assert.equal(JSON.stringify(p),before);
});
test("transactions preserve existing route/zone protections and support ordered deletion",()=>{
  const p=edit(rc(),zoneEdit),before=JSON.stringify(p);
  assert.throws(()=>applyTransaction(p,tx(p,[{type:"rename",name:"x"},{type:"remove-net",name:"GND"}]),catalog),/Edit 2/);
  assert.equal(JSON.stringify(p),before);
  const q=applyTransaction(p,tx(p,[{type:"remove-zone",id:"Z1"},{type:"remove-net",name:"GND"}]),catalog);
  assert.equal(q.zones.length,0);
  assert.equal(q.nets.some(n=>n.name==="GND"),false);
});

test("registered search matches multiple fields and excludes unsupported parts",()=>{
  const ids=(q,k)=>searchDesignParts(catalog,q,k).map(p=>p.lcsc);
  assert.deepEqual(ids("c21190"),["C21190"]);
  assert.deepEqual(ids("0603 4.7k","resistor"),["C23162"]);
  assert.deepEqual(ids("10µF 0603","capacitor"),["C19702"]);
  assert.deepEqual(ids("0603WAF1003T5E"),["C25803"]);
  assert.deepEqual(ids("C19702","resistor"),[]);
  assert.deepEqual(ids("does not exist"),[]);
  assert.equal(searchDesignParts({...catalog,parts:[...catalog.parts,{kind:"ic",lcsc:"C1"}]}).length,catalog.parts.length);
});
test("new identities can be added without implying procurement or geometry approval",()=>{
  let p=createProject();
  for(const lcsc of ["C21190","C23162","C25803","C19702"]){
    p=edit(p,{type:"add-component",lcsc});
    const part=catalog.parts.find(x=>x.lcsc===lcsc);
    assert.equal(part.footprint,"jlcpcb:"+lcsc);
    assert.equal(part.stock,null);
    assert.equal(part.availabilityChecked,null);
    assert.equal(part.geometryReviewed,false);
  }
  assert.deepEqual(p.components.map(c=>c.ref),["R1","R2","R3","C1"]);
  assert.equal(inspectProject(p,catalog).orderReady,false);
});

test("registered multi-pin drafts support atomic editing and exact pin bounds",()=>{
  const p=createProject();
  let q=applyTransaction(p,tx(p,[{type:"add-component",lcsc:"C8545"},{type:"add-component",lcsc:"C17414"},{type:"connect-pins",from:{ref:"Q1",pin:"3"},to:{ref:"R1",pin:"2"}}]),catalog);
  assert.deepEqual(p.components,[]);
  assert.deepEqual(q.components.map(c=>c.ref),["Q1","R1"]);
  assert.deepEqual(q.nets[0].pins,[{ref:"Q1",pin:"3"},{ref:"R1",pin:"2"}]);
  assert.ok(inspectProject(q,catalog).issues.includes("Draft-only component; manufacturing unsupported: Q1"));
  assert.ok(inspectProject(q,catalog).issues.includes("Unassigned pin: Q1:1"));
  assert.throws(()=>edit(q,{type:"assign-pin",ref:"Q1",pin:"4",name:"Net_1"}),/Unknown pin/);
  assert.throws(()=>edit(q,{type:"assign-pin",ref:"R1",pin:"3",name:"Net_1"}),/Unknown pin/);
  assert.throws(()=>edit(q,{type:"add-route",from:{ref:"Q1",pin:"3"},to:{ref:"R1",pin:"2"},width:.2,waypoints:[]}),/Draft-only/);
  assert.throws(()=>validateProject({...q,components:q.components.map(c=>c.ref==="Q1"?{...c,ref:"U1"}:c)},catalog),/prefix/);
  q=edit(q,{type:"remove-component",ref:"Q1"});
  assert.deepEqual(q.nets[0].pins,[{ref:"R1",pin:"2"}]);
  assert.deepEqual(searchDesignParts(catalog,"2N7002","mosfet").map(p=>p.lcsc),["C8545","C65189"]);
});

test("logical netlist preserves all pins, empty nets and draft-only identity without mutating project",()=>{
  let p=rc();
  p=edit(p,{type:"add-component",lcsc:"C8545"});
  p=edit(p,{type:"assign-pin",ref:"Q1",pin:"3",name:"SIGNAL"});
  p=edit(p,{type:"assign-pin",ref:"R1",pin:"1",name:"SIGNAL"});
  const before=JSON.stringify(p),n=exportLogicalNetlist(p,catalog);
  assert.equal(n.format,"pcbwb-logical-netlist");assert.equal(n.orderReady,false);
  const q=n.components.find(c=>c.ref==="Q1");
  assert.equal(q.lcsc,"C8545");assert.equal(q.designOnly,true);
  assert.deepEqual(q.pins,[{pin:"1",net:null},{pin:"2",net:null},{pin:"3",net:"SIGNAL"}]);
  assert.deepEqual(n.nets,[{name:"GND",pins:[]},{name:"SIGNAL",pins:[{ref:"Q1",pin:"3"},{ref:"R1",pin:"1"}]}]);
  assert.equal(JSON.stringify(p),before);
  assert.deepEqual(exportLogicalNetlist({...p,components:[...p.components].reverse(),nets:[...p.nets].reverse().map(n=>({...n,pins:[...n.pins].reverse()}))},catalog),n);
  n.nets[1].pins[0].pin="9";assert.equal(JSON.stringify(p),before);
});
test("logical netlist rejects invalid input and reflects subsequent pin reassignment",()=>{
  const p=rc(),q=edit(p,{type:"assign-pin",ref:"R1",pin:"2",name:"GND"});
  assert.equal(exportLogicalNetlist(p,catalog).components.find(c=>c.ref==="R1").pins[1].net,null);
  assert.equal(exportLogicalNetlist(q,catalog).components.find(c=>c.ref==="R1").pins[1].net,"GND");
  assert.throws(()=>exportLogicalNetlist({...p,nets:[{name:"N",pins:[{ref:"R1",pin:"3"}]}]},catalog),/Unknown component pin/);
});

test("logical import roundtrips mixed multi-pin connectivity and never restores copper",()=>{
  let p=rc();p=edit(p,{type:"add-component",lcsc:"C8545"});
  p=edit(p,{type:"assign-pin",ref:"Q1",pin:"3",name:"GND"});
  p=edit(p,{type:"assign-pin",ref:"C1",pin:"2",name:"GND"});
  const data=exportLogicalNetlist(p,catalog),before=JSON.stringify(data);
  const imported=importLogicalNetlist(data,catalog);
  assert.deepEqual(exportLogicalNetlist(imported,catalog),data);
  assert.equal(JSON.stringify(data),before);
  assert.equal(imported.routes,undefined);assert.equal(imported.zones,undefined);
  assert.equal(new Set(imported.components.map(c=>JSON.stringify(c.pcb))).size,3);
  assert.equal(inspectProject(imported,catalog).orderReady,false);
  const shuffled={...data,components:[...data.components].reverse().map(c=>({...c,pins:[...c.pins].reverse()})),nets:[...data.nets].reverse().map(n=>({...n,pins:[...n.pins].reverse()}))};
  assert.deepEqual(exportLogicalNetlist(importLogicalNetlist(shuffled,catalog),catalog),data);
});
test("logical import rejects changed identities, missing and contradictory pins, invalid release flags",()=>{
  const p=edit(rc(),{type:"assign-pin",ref:"R1",pin:"1",name:"GND"});
  const data=exportLogicalNetlist(p,catalog);
  for(const mutate of [
    n=>n.orderReady=true,n=>n.version=2,n=>delete n.projectName,
    n=>n.components[0].manufacturerPart="WRONG",
    n=>n.components[0].designOnly=true,
    n=>n.components[0].pins.pop(),
    n=>n.components[0].pins[1]=n.components[0].pins[0],
    n=>n.components.find(c=>c.ref==="R1").pins[0].net=null,
    n=>n.nets.find(x=>x.name==="GND").pins[0].pin="3",
    n=>n.nets.push({name:"GND",pins:[]}),
    n=>n.components[0].lcsc="C999999",
  ]){
    const invalid=JSON.parse(JSON.stringify(data));mutate(invalid);
    assert.throws(()=>importLogicalNetlist(invalid,catalog));
  }
  assert.deepEqual(exportLogicalNetlist(importLogicalNetlist(data,catalog),catalog),data);
});

test("qualified MOSFET permits immutable manual drafts, not release; unknown identity stays blocked",()=>{
  const part=catalog.parts.find(p=>p.lcsc==="C65189");
  assert.equal(canDraftRoute(part),true);
  for(const bad of [{manufacturer:"other"},{manufacturerPart:"2N7002"},{pinCount:4},{pinoutEvidence:null},{footprint:"jlcpcb:C8545"}])
    assert.equal(canDraftRoute({...part,...bad}),false);
  assert.equal(canDraftRoute(catalog.parts.find(p=>p.lcsc==="C8545")),false);
  let p=createProject();
  p=edit(p,{type:"add-component",lcsc:"C65189"});
  p=edit(p,{type:"add-component",lcsc:"C17414"});
  p=edit(p,{type:"connect-pins",from:{ref:"Q1",pin:"3"},to:{ref:"R1",pin:"1"}});
  const before=JSON.stringify(p);
  const q=edit(p,{type:"add-route",from:{ref:"Q1",pin:"3"},to:{ref:"R1",pin:"1"},width:.2,waypoints:[]});
  assert.equal(q.routes.length,1);assert.equal(JSON.stringify(p),before);
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(q)),catalog),q);
  assert.equal(inspectProject(q,catalog).orderReady,false);
  assert.throws(()=>edit(q,{type:"place",view:"pcb",ref:"Q1",x:1,y:0,rotation:0}),/Delete attached routes/);
  assert.deepEqual(edit(q,{type:"remove-route",id:"T1"}).routes,[]);
});

import {documentedPinFunctions,pinDisplay} from "../site/pin-functions.js";
test("five-pin IC supports exact logical creation, pin assignment and manual draft roundtrip",()=>{
  const part=catalog.parts.find(p=>p.lcsc==="C23654");
  assert.equal(searchDesignParts(catalog,"SN74LVC1G125","ic")[0].lcsc,"C23654");
  assert.deepEqual(documentedPinFunctions(part),{"1":"OE_N","2":"A","3":"GND","4":"Y","5":"VCC"});
  assert.equal(pinDisplay(part,"1"),"1 OE_N");assert.equal(canDraftRoute(part),true);
  for(const bad of [{manufacturer:"other"},{manufacturerPart:"wrong"},{pinCount:4},{pinoutEvidence:null},{footprint:"jlcpcb:C8545"}])assert.equal(canDraftRoute({...part,...bad}),false);
  let p=createProject("IC pair");
  for(let i=0;i<2;i++)p=edit(p,{type:"add-component",lcsc:"C23654"});
  assert.deepEqual(p.components.map(c=>c.ref),["U1","U2"]);
  for(let i=1;i<=5;i++){
    const name="N"+i;p=edit(p,{type:"add-net",name});
    for(const ref of ["U1","U2"])p=edit(p,{type:"assign-pin",ref,pin:String(i),name});
  }
  const logical=exportLogicalNetlist(p,catalog);
  assert.equal(logical.components[0].pins.length,5);
  assert.deepEqual(exportLogicalNetlist(importLogicalNetlist(logical,catalog),catalog),logical);
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(p)),catalog),p);
  assert.throws(()=>edit(p,{type:"assign-pin",ref:"U1",pin:"6",name:"N1"}),/pin/i);
  const before=JSON.stringify(p);
  const routed=edit(p,{type:"add-route",from:{ref:"U1",pin:"1"},to:{ref:"U2",pin:"1"},width:.25,waypoints:[]});
  assert.equal(routed.routes.length,1);assert.equal(JSON.stringify(p),before);
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(routed)),catalog),routed);
  assert.equal(inspectProject(routed,catalog).orderReady,false);
  assert.throws(()=>edit(routed,{type:"place",view:"pcb",ref:"U1",x:1,y:0,rotation:0}),/Delete attached routes/);
  assert.deepEqual(edit(routed,{type:"remove-route",id:"T1"}).routes,[]);
  assert.equal(inspectProject(p,catalog).orderReady,false);
  const removed=edit(p,{type:"remove-component",ref:"U1"});
  assert.ok(removed.nets.every(n=>n.pins.length===1&&n.pins[0].ref==="U2"));
  assert.equal(p.components.length,2);
});

import {appendDraftCatalog,verifyDraftCatalog} from "../library/draft-catalog.js";
const lmEvidence=JSON.parse(readFileSync(new URL("../library/candidates/lm358dr.json",import.meta.url),"utf8"));
test("batch catalog import derives unapproved draft fields without changing existing identities",()=>{
  const base={...catalog,parts:catalog.parts.filter(p=>p.lcsc!=="C5423")};
  const before=JSON.stringify(base),evidenceBefore=JSON.stringify(lmEvidence);
  const fixture={...lmEvidence[0],lcsc:"C99999999999",manufacturer:"Synthetic test",manufacturerPart:"TEST_ONLY",kind:"connector",value:"TEST",pinCount:4};
  delete fixture.pinoutEvidence;
  const next=appendDraftCatalog(base,[...lmEvidence,fixture]);
  assert.deepEqual(next.parts.slice(0,-2),base.parts);
  assert.deepEqual(next.parts.at(-2),catalog.parts.find(p=>p.lcsc==="C5423"));
  assert.equal(next.parts.at(-1).designOnly,true);
  assert.equal(next.parts.at(-1).footprint,"jlcpcb:C99999999999");
  assert.equal(next.parts.at(-1).stock,null);
  assert.equal(next.parts.at(-1).geometryReviewed,false);
  assert.equal(canDraftRoute(next.parts.at(-1)),false);
  assert.equal(JSON.stringify(base),before);
  assert.equal(JSON.stringify(lmEvidence),evidenceBefore);
  for(const bad of [
    {...fixture,stock:100},{...fixture,designOnly:false},{...fixture,assembly:"tht"},
    {...fixture,geometryReviewed:true},{...fixture,footprint:"other"},{...fixture,lcsc:"C17414"},
    {...fixture,pinCount:17},{...fixture,identityChecked:"2026-02-30"},{...fixture,kind:"resistor"},
    {...lmEvidence[0],pinoutEvidence:{...lmEvidence[0].pinoutEvidence,pins:{"1":"OUT1"}}},
    {...lmEvidence[0],pinoutEvidence:{...lmEvidence[0].pinoutEvidence,lcsc:"C1"}}
  ])assert.throws(()=>appendDraftCatalog(base,[bad]));
  assert.throws(()=>appendDraftCatalog(base,[fixture,fixture]),/duplicate/);
  assert.throws(()=>appendDraftCatalog(base,[...lmEvidence,{...fixture,pinCount:1}]));
  assert.equal(JSON.stringify(base),before);
  assert.throws(()=>appendDraftCatalog(catalog,lmEvidence),/duplicate/);
});

test("eight-pin IC pair and IC/passive logical designs roundtrip without fabrication permission",()=>{
  const part=catalog.parts.find(p=>p.lcsc==="C5423");
  assert.equal(searchDesignParts(catalog,"LM358DR","ic")[0].lcsc,"C5423");
  assert.equal(pinDisplay(part,"4"),"4 V_N");
  assert.equal(pinDisplay(part,"8"),"8 V_P");
  assert.equal(canDraftRoute(part),false);
  for(const second of ["C5423","C17414"]){
    let p=createProject("Eight pin logical coupon");
    for(const lcsc of ["C5423",second])p=edit(p,{type:"add-component",lcsc});
    const ref=second==="C5423"?"U2":"R1",count=second==="C5423"?8:2;
    for(let i=1;i<=8;i++){
      const name="N"+i;p=edit(p,{type:"add-net",name});
      p=edit(p,{type:"assign-pin",ref:"U1",pin:String(i),name});
      if(i<=count)p=edit(p,{type:"assign-pin",ref,pin:String(i),name});
    }
    const logical=exportLogicalNetlist(p,catalog);
    assert.equal(logical.components.find(c=>c.ref==="U1").pins.length,8);
    assert.deepEqual(exportLogicalNetlist(importLogicalNetlist(logical,catalog),catalog),logical);
    assert.deepEqual(validateProject(JSON.parse(JSON.stringify(p)),catalog),p);
    assert.throws(()=>edit(p,{type:"assign-pin",ref:"U1",pin:"9",name:"N1"}),/pin/i);
    assert.throws(()=>edit(p,{type:"add-route",from:{ref:"U1",pin:"1"},to:{ref,pin:"1"},width:.25,waypoints:[]}),/Draft-only/);
    assert.equal(inspectProject(p,catalog).orderReady,false);
    assert.ok(inspectProject(p,catalog).issues.includes("Draft-only component; manufacturing unsupported: U1"));
  }
});

test("registered draft manifest parity detects drift without granting fabrication",()=>{
  const base={...catalog,parts:catalog.parts.filter(p=>p.lcsc!=="C5423")};
  const before=JSON.stringify(catalog), evidenceBefore=JSON.stringify(lmEvidence);
  const candidate={...lmEvidence[0],lcsc:"C99999999998",manufacturer:"Synthetic test",manufacturerPart:"CHECK_ONLY",kind:"connector",value:"TEST",pinCount:4};
  delete candidate.pinoutEvidence;
  const both=appendDraftCatalog(base,[...lmEvidence,candidate]);
  const expected={verified:2,lcsc:["C5423","C99999999998"],scope:"draft-manifest-parity-only",orderReady:false};
  assert.deepEqual(verifyDraftCatalog(both,[...lmEvidence,candidate]),expected);
  const reversed=JSON.parse(JSON.stringify(both));
  reversed.parts.reverse();
  reversed.parts=reversed.parts.map(p=>Object.fromEntries(Object.entries(p).reverse()));
  assert.deepEqual(verifyDraftCatalog(reversed,[...lmEvidence,candidate]),expected);
  assert.equal(verifyDraftCatalog(catalog,lmEvidence).verified,1);
  for(const patch of [
    {stock:1},{geometryReviewed:true},{designOnly:false},{manufacturerPart:"wrong"},
    {footprint:"generic"},{pinoutEvidence:null},{unexpected:true},
    {pinoutEvidence:{...lmEvidence[0].pinoutEvidence,pins:{...lmEvidence[0].pinoutEvidence.pins,"8":"WRONG"}}}
  ]){
    const changed={...catalog,parts:catalog.parts.map(p=>p.lcsc==="C5423"?{...p,...patch}:p)};
    assert.throws(()=>verifyDraftCatalog(changed,lmEvidence),/differs from manifest/);
  }
  assert.throws(()=>verifyDraftCatalog(base,lmEvidence),/Missing or duplicate/);
  assert.throws(()=>verifyDraftCatalog({...catalog,parts:[...catalog.parts,catalog.parts.find(p=>p.lcsc==="C5423")]},lmEvidence),/Missing or duplicate/);
  assert.throws(()=>verifyDraftCatalog(catalog,[...lmEvidence,...lmEvidence]),/duplicate/);
  assert.throws(()=>verifyDraftCatalog(catalog,[{...lmEvidence[0],stock:1}]),/Unexpected/);
  assert.throws(()=>verifyDraftCatalog(catalog,[]),/1–100/);
  assert.equal(JSON.stringify(catalog),before);
  assert.equal(JSON.stringify(lmEvidence),evidenceBefore);
});

test("atomic component and net renames preserve routes, vias, zone geometry and logical identity",()=>{
  for(const lcsc of ["C17414","C14663"]){
    let p=createProject("Rename routed fixture");
    for(const id of ["C17414",lcsc])p=edit(p,{type:"add-component",lcsc:id});
    const target=p.components[1].ref;
    p=edit(p,{type:"place",ref:"R1",view:"pcb",x:-5,y:0,rotation:90});
    p=edit(p,{type:"place",ref:target,view:"pcb",x:5,y:0,rotation:0});
    for(const [name,pin] of [["A","1"],["B","2"]]){
      p=edit(p,{type:"add-net",name});
      for(const ref of ["R1",target])p=edit(p,{type:"assign-pin",ref,pin,name});
    }
    p=edit(p,{type:"add-route",from:{ref:"R1",pin:"1"},to:{ref:target,pin:"1"},width:.25,waypoints:[{x:-2,y:0,via:{diameter:.6,drill:.3}},{x:2,y:0,via:{diameter:.6,drill:.3}}]});
    p=edit(p,{type:"add-route",from:{ref:target,pin:"2"},to:{ref:"R1",pin:"2"},width:.25,waypoints:[]});
    p=edit(p,{...zoneEdit,net:"A"});
    const before=JSON.stringify(p);
    const edits=[{type:"rename-component",ref:"R1",newRef:"R99"},{type:"rename-net",name:"A",newName:"SIGNAL"}];
    const q=applyTransaction(p,tx(p,edits),catalog);
    const expected=JSON.parse(before);
    expected.components[0].ref="R99";
    for(const n of expected.nets)for(const pin of n.pins)if(pin.ref==="R1")pin.ref="R99";
    expected.nets[0].name="SIGNAL";
    expected.routes[0].from.ref="R99";expected.routes[0].net="SIGNAL";
    expected.routes[1].to.ref="R99";expected.zones[0].net="SIGNAL";
    assert.deepEqual(q,expected);
    assert.deepEqual(validateProject(JSON.parse(JSON.stringify(q)),catalog),q);
    const netlist=exportLogicalNetlist(q,catalog);
    assert.equal(netlist.components.find(c=>c.ref==="R99").pins[0].net,"SIGNAL");
    assert.equal(netlist.orderReady,false);
    for(const invalid of [{type:"rename-component",ref:"R1",newRef:target},{type:"rename-component",ref:"R1",newRef:"U1"},{type:"rename-net",name:"A",newName:"B"},{type:"rename-net",name:"A",newName:"bad name"}])
      assert.throws(()=>edit(p,invalid));
    assert.throws(()=>applyTransaction(p,tx(p,[...edits,{type:"rename-net",name:"SIGNAL",newName:"B"}]),catalog),/Edit 3/);
    assert.equal(JSON.stringify(p),before);
  }
});

test("explicit net merge preserves physical geometry and changes only logical membership",()=>{
  for(const lcsc of ["C17414","C14663"]){
    let p=createProject("Merge routed fixture");
    for(const id of ["C17414",lcsc])p=edit(p,{type:"add-component",lcsc:id});
    const target=p.components[1].ref;
    for(const [name,pin] of [["A","1"],["B","2"]]){
      p=edit(p,{type:"add-net",name});
      for(const ref of ["R1",target])p=edit(p,{type:"assign-pin",ref,pin,name});
    }
    p=edit(p,{type:"place",ref:"R1",view:"pcb",x:-5,y:0,rotation:90});
    p=edit(p,{type:"place",ref:target,view:"pcb",x:5,y:0,rotation:0});
    p=edit(p,{type:"add-route",from:{ref:"R1",pin:"1"},to:{ref:target,pin:"1"},width:.25,waypoints:[{x:-2,y:0,via:{diameter:.6,drill:.3}},{x:2,y:0,via:{diameter:.6,drill:.3}}]});
    p=edit(p,{type:"add-route",from:{ref:"R1",pin:"2"},to:{ref:target,pin:"2"},width:.25,waypoints:[]});
    for(const net of ["A","B"])p=edit(p,{...zoneEdit,net});
    const before=JSON.stringify(p), op={type:"merge-net",name:"A",target:"B"};
    const q=applyTransaction(p,tx(p,[op]),catalog),expected=JSON.parse(before);
    expected.nets[1].pins.push(...expected.nets[0].pins);
    expected.nets.shift();
    expected.routes[0].net="B";expected.zones[0].net="B";
    assert.deepEqual(q,expected);
    assert.deepEqual(validateProject(JSON.parse(JSON.stringify(q)),catalog),q);
    const logical=exportLogicalNetlist(q,catalog);
    assert.equal(logical.nets.length,1);
    assert.equal(logical.nets[0].pins.length,4);
    assert.equal(logical.orderReady,false);
    assert.throws(()=>edit(p,{...op,target:"A"}),/different existing/);
    assert.throws(()=>edit(p,{...op,target:"MISSING"}),/different existing/);
    assert.throws(()=>edit(p,{...op,name:"MISSING"}),/Unknown net/);
    assert.throws(()=>edit(p,{type:"connect-pins",from:{ref:"R1",pin:"1"},to:{ref:"R1",pin:"2"}}),/different nets/);
    assert.throws(()=>applyTransaction(p,tx(p,[op,op]),catalog),/Edit 2/);
    assert.equal(JSON.stringify(p),before);
    let empty=edit(p,{type:"add-net",name:"EMPTY"});
    assert.deepEqual(edit(empty,{type:"merge-net",name:"EMPTY",target:"A"}),p);
  }
});

test("editable silkscreen lines preserve logical model and roundtrip",()=>{
  for(const p of [rc(),createProject("Silk only",20,20)]){
    const before=JSON.stringify(p),e={type:"add-silk-line",layer:"top",width:.15,from:{x:-2,y:3},to:{x:4,y:3}};
    const q=edit(p,e),t=edit(q,{...e,type:"update-silk-line",id:"S1",layer:"bottom",width:.2});
    assert.equal(JSON.stringify(p),before);
    assert.deepEqual(q.silkscreen,[{id:"S1",layer:"top",width:.15,from:e.from,to:e.to}]);
    assert.deepEqual(t.silkscreen,[{...q.silkscreen[0],layer:"bottom",width:.2}]);
    assert.deepEqual(t.nets,p.nets);assert.deepEqual(t.components,p.components);
    assert.deepEqual(validateProject(JSON.parse(JSON.stringify(t)),catalog),t);
    assert.deepEqual(edit(t,{type:"remove-silk-line",id:"S1"}).silkscreen,[]);
    assert.throws(()=>edit(t,{type:"board",width:8,height:20}),/outside board/);
    assert.throws(()=>validateProject({...t,silkscreen:[t.silkscreen[0],t.silkscreen[0]]},catalog),/duplicate/);
    for(const patch of [{layer:"inner"},{width:.05},{width:.1501},{from:{x:NaN,y:0}},{to:e.from},{to:{x:1000,y:0}}])
      assert.throws(()=>edit(p,{...e,...patch}));
    assert.throws(()=>edit(t,{type:"remove-silk-line",id:"S9"}),/Unknown/);
    assert.deepEqual(applyTransaction(p,{version:1,baseProject:p,edits:[e]},catalog),q);
  }
});

test("stroke labels are atomic editable line geometry on both sides",()=>{
  const a={type:"add-silk-text",text:"R1 + GND",at:{x:-4,y:4},layer:"top",height:1.2,width:.15};
  for(const p of [rc(),createProject("Labels",20,20)]){
    const before=JSON.stringify(p),top=edit(p,a),bottom=edit(p,{...a,layer:"bottom",at:{x:4,y:4}});
    assert.ok(top.silkscreen.length>10);
    assert.equal(top.silkscreen.length,bottom.silkscreen.length);
    for(const [i,l] of top.silkscreen.entries()){
      const b=bottom.silkscreen[i];
      assert.equal(b.layer,"bottom");
      for(const k of ["from","to"]){assert.equal(b[k].x,-l[k].x||0);assert.equal(b[k].y,l[k].y)}
    }
    assert.equal(JSON.stringify(p),before);
    assert.deepEqual(top.components,p.components);assert.deepEqual(top.nets,p.nets);
    assert.deepEqual(validateProject(JSON.parse(JSON.stringify(top)),catalog),top);
    assert.deepEqual(applyTransaction(p,{version:1,baseProject:p,edits:[a]},catalog),top);
    assert.equal(edit(top,{type:"remove-silk-line",id:"S1"}).silkscreen.length,top.silkscreen.length-1);
    assert.equal(new Set(edit(top,a).silkscreen.map(l=>l.id)).size,2*top.silkscreen.length);
    for(const patch of [{text:""},{text:"   "},{text:"a"},{text:"A\\nB"},{text:"A".repeat(25)},{height:.7},{width:.5},{layer:"inner"},{at:{x:1000,y:0}},{at:{x:.0001,y:0}}])
      assert.throws(()=>edit(p,{...a,...patch}));
    assert.equal(JSON.stringify(p),before);
  }
  const p=createProject("Alphabet",100,100);
  for(const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+.-/_"){
    const q=edit(p,{...a,text:c});
    assert.ok(q.silkscreen.length>0,c);
    assert.ok(q.silkscreen.every(l=>l.from.x!==l.to.x||l.from.y!==l.to.y),c);
  }
  const full={...p,silkscreen:Array.from({length:500},(_,i)=>({id:"S"+(i+1),layer:"top",width:.15,from:{x:0,y:0},to:{x:1,y:0}}))};
  assert.throws(()=>edit(full,a),/500 lines/);
});

test("editable silk labels retain exact strokes and reject corrupt metadata",()=>{
  for(const p of [rc(),createProject("Label coupon",20,20)]){
    const original=edit(p,{type:"add-silk-line",layer:"top",width:.15,from:{x:-2,y:-2},to:{x:-1,y:-2}});
    const a={type:"add-silk-label",text:"R1",layer:"top",at:{x:0,y:0},height:1.2,width:.15};
    const q=edit(edit(original,a),a),first=q.silkLabels[0],second=q.silkLabels[1];
    assert.deepEqual(validateProject(JSON.parse(JSON.stringify(q)),catalog),q);
    const next=edit(q,{...a,type:"update-silk-label",id:first.id,text:"GND",layer:"bottom"});
    assert.equal(next.silkLabels[0].id,first.id);
    assert.equal(next.silkLabels[0].text,"GND");
    assert.deepEqual(next.silkLabels[1],second);
    assert.deepEqual(next.silkscreen[0],original.silkscreen[0]);
    assert.deepEqual(next.components,p.components);assert.deepEqual(next.nets,p.nets);
    assert.ok(next.silkscreen.filter(l=>next.silkLabels[0].lineIds.includes(l.id)).every(l=>l.layer==="bottom"&&l.from.x<=0&&l.to.x<=0));
    assert.throws(()=>edit(q,{type:"remove-silk-line",id:first.lineIds[0]}),/owning silk label/);
    assert.throws(()=>edit(q,{...q.silkscreen[1],type:"update-silk-line"}),/owning silk label/);
    assert.throws(()=>edit(q,{...a,type:"update-silk-label",id:first.id,at:{x:p.board.width/2,y:0}}),/outside board/);
    assert.throws(()=>edit(q,{type:"remove-silk-label",id:"L99"}),/Unknown/);
    const bad=structuredClone(q);bad.silkscreen[1].width=.2;
    assert.throws(()=>validateProject(bad,catalog),/stroke mismatch/);
    const duplicate=structuredClone(q);duplicate.silkLabels[1].lineIds=first.lineIds;
    assert.throws(()=>validateProject(duplicate,catalog),/stroke mismatch/);
    const removed=edit(edit(next,{type:"remove-silk-label",id:first.id}),{type:"remove-silk-label",id:second.id});
    assert.deepEqual(removed.silkscreen,original.silkscreen);
    assert.deepEqual(removed.silkLabels,[]);
    assert.equal(q.silkLabels[0].text,"R1");
    assert.equal(edit(original,{...a,type:"add-silk-text"}).silkLabels,undefined);
    const full={...original,silkscreen:Array.from({length:500},(_,i)=>({...original.silkscreen[0],id:"S"+(i+1)}))};
    assert.throws(()=>edit(full,a),/500 lines/);
  }
});

test("assembly review tables preserve registered IC and passive identities and model datum",()=>{
  const rev="a".repeat(64);
  for(const ids of [["C5423","C23654"],["C5423","C17414"]]){
    let p=createProject("Assembly review");
    for(const lcsc of ids)p=edit(p,{type:"add-component",lcsc});
    const ref=p.components[0].ref;
    p=edit(p,{type:"place",ref,view:"pcb",x:-4,y:5,rotation:90});
    const before=JSON.stringify(p),tables=assemblyReviewTables(p,catalog,rev);
    assert.equal(tables.count,2);
    assert.ok(tables.bom.includes("LM358DR"));
    assert.ok(tables.bom.includes('"'+ids[1]+'"'));
    assert.ok(tables.bom.includes(rev));
    assert.ok(tables.placement.includes(rev));
    assert.ok(tables.placement.includes('"'+ref+'","C5423","-4","5","90","Top"'));
    assert.ok(tables.placement.includes("NOT JLCPCB"));
    assert.ok(tables.bom.includes("REVIEW_ONLY_DO_NOT_ORDER"));
    assert.equal(tables.bom.split("\r\n").length,4);
    assert.equal(tables.placement.split("\r\n").length,4);
    assert.equal(JSON.stringify(p),before);
    assert.throws(()=>assemblyReviewTables({...p,components:[p.components[0],p.components[0]]},catalog,rev),/duplicate/);
    assert.throws(()=>assemblyReviewTables(p,{parts:[]},rev),/identity/);
    const unsafe={parts:catalog.parts.map(v=>v.lcsc==="C5423"?{...v,value:" =CMD()"}:v)};
    assert.throws(()=>assemblyReviewTables(p,unsafe,rev),/spreadsheet-unsafe/);
  }
  assert.throws(()=>assemblyReviewTables(createProject(),catalog,rev),/placed components/);
});

import {createFourLayerProject,upgradeFourLayerProject,editFourLayerProject,transactFourLayerProject,nativeFourLayerReview} from "../site/native-four-layer.js";
import {routeCopper as nativeCopper} from "../site/route-geometry.js";
test("native four-layer routes support three explicit through-vias without flattening",()=>{
  for(const second of ["C17414","C14663"]){
    let legacy=createProject("Native");
    for(const lcsc of ["C17414",second])legacy=edit(legacy,{type:"add-component",lcsc});
    const [a,b]=legacy.components.map(c=>c.ref);
    legacy=edit(legacy,{type:"place",ref:a,view:"pcb",x:-8,y:0,rotation:0});
    legacy=edit(legacy,{type:"place",ref:b,view:"pcb",x:8,y:0,rotation:0});
    legacy=edit(legacy,{type:"add-net",name:"N"});
    for(const ref of [a,b])legacy=edit(legacy,{type:"assign-pin",ref,pin:"1",name:"N"});
    const before=JSON.stringify(legacy),p=upgradeFourLayerProject(legacy,catalog);
    assert.equal(JSON.stringify(legacy),before);
    assert.equal(p.board.copperLayerCount,4);
    const add={type:"add-route",from:{ref:a,pin:"1"},to:{ref:b,pin:"1"},width:.25,
      waypoints:[{x:-4,y:0,via:{diameter:.8,drill:.4,toLayer:"inner1"}},
        {x:0,y:0,via:{diameter:.8,drill:.4,toLayer:"inner2"}},
        {x:4,y:0,via:{diameter:.8,drill:.4,toLayer:"top"}}]};
    const q=editFourLayerProject(p,add,catalog);
    assert.equal(p.routes,undefined);
    assert.deepEqual(validateProject(JSON.parse(JSON.stringify(q)),catalog,true),q);
    assert.throws(()=>validateProject(q,catalog),/schema/);
    assert.throws(()=>edit(q,{type:"rename",name:"Bad"}),/schema/);
    assert.throws(()=>edit(legacy,add),/schema version 2/);
    const pads=[{pin:"1",x:-1,y:0,rotation:0,shape:"rect",width:1,height:1},{pin:"2",x:1,y:0,rotation:0,shape:"rect",width:1,height:1}];
    const fp={version:1,parts:Object.fromEntries(["C17414",second].map(id=>[id,{source:"exact LCSC footprint resolver",pads}]))};
    const copper=nativeCopper(q,fp,q.routes[0]);
    assert.deepEqual(copper.segments.map(s=>s.layer),["top","inner1","inner2","top"]);
    assert.equal(copper.vias.length,3);
    const review=nativeFourLayerReview(catalog,q,fp,null);
    assert.equal(review.innerSegments,2);
    assert.ok(review.source.includes('(layer "In1.Cu")'));
    assert.ok(review.source.includes('(layer "In2.Cu")'));
    assert.throws(()=>nativeFourLayerReview(catalog,legacy,fp,null),/Native four-layer/);
    const move={type:"update-route",id:"T1",width:.3,waypoints:add.waypoints.map(w=>({...w,via:{...w.via}}))};
    move.waypoints[0].via.toLayer="bottom";
    const revised=transactFourLayerProject(q,{version:1,baseProject:q,edits:[move]},catalog);
    assert.equal(revised.routes[0].waypoints[0].via.toLayer,"bottom");
    assert.equal(q.routes[0].waypoints[0].via.toLayer,"inner1");
    assert.equal(editFourLayerProject(q,{type:"board",width:50,height:40},catalog).board.copperLayerCount,4);
    assert.throws(()=>editFourLayerProject(q,{...move,waypoints:move.waypoints.slice(0,2)},catalog),/return to top/);
    assert.throws(()=>editFourLayerProject(q,{...move,waypoints:move.waypoints.map((w,i)=>i===0?{...w,via:{...w.via,toLayer:"top"}}:w)},catalog),/destination/);
    assert.throws(()=>editFourLayerProject(q,{...move,waypoints:move.waypoints.map((w,i)=>i===0?{...w,via:{diameter:.8,drill:.4}}:w)},catalog),/destination/);
    assert.equal(editFourLayerProject(q,{type:"remove-route",id:"T1"},catalog).routes.length,0);
  }
  assert.equal(createFourLayerProject().schemaVersion,2);
});


test("native zone outlines on all four layers remain immutable and cannot silently export",()=>{
  for(const second of ["C17414","C14663"]){
    let legacy=createProject("Zone test");
    for(const lcsc of ["C17414",second])legacy=edit(legacy,{type:"add-component",lcsc});
    legacy=edit(legacy,{type:"add-net",name:"GND"});
    const p=upgradeFourLayerProject(legacy,catalog);
    let q=p;
    for(const layer of ["top","inner1","inner2","bottom"])
      q=editFourLayerProject(q,{...zoneEdit,layer},catalog);
    assert.equal(p.zones,undefined);
    assert.deepEqual(q.zones.map(z=>z.layer),["top","inner1","inner2","bottom"]);
    assert.deepEqual(validateProject(JSON.parse(JSON.stringify(q)),catalog,true),q);
    assert.throws(()=>validateProject(q,catalog),/schema/);
    assert.throws(()=>edit(legacy,{...zoneEdit,layer:"inner1"}),/zone layer/);
    assert.throws(()=>nativeFourLayerReview(catalog,q,null,null),/does not support copper zones/);
    for(const patch of [{layer:"inner3"},{net:"UNKNOWN"},{clearance:0},{bounds:{...zoneEdit.bounds,xMax:99}}])
      assert.throws(()=>editFourLayerProject(q,{...zoneEdit,...patch},catalog));
    assert.throws(()=>editFourLayerProject(q,{type:"remove-net",name:"GND"},catalog),/unknown net/);
    assert.throws(()=>editFourLayerProject(q,{type:"board",width:2,height:2},catalog),/Zone outside board/);
    const renamed=editFourLayerProject(q,{type:"rename-net",name:"GND",newName:"POWER"},catalog);
    assert.ok(renamed.zones.every(z=>z.net==="POWER"));
    const updated=editFourLayerProject(q,{...zoneEdit,type:"update-zone",id:"Z2",layer:"inner2",clearance:.3},catalog);
    assert.equal(updated.zones[1].layer,"inner2");
    assert.equal(updated.zones[1].clearance,.3);
    assert.equal(q.zones[1].layer,"inner1");
    const removed=transactFourLayerProject(q,{version:1,baseProject:q,edits:q.zones.map(z=>({type:"remove-zone",id:z.id}))},catalog);
    assert.deepEqual(removed.zones,[]);
    assert.equal(q.zones.length,4);
    const legacyWithZone=edit(legacy,zoneEdit);
    assert.deepEqual(upgradeFourLayerProject(legacyWithZone,catalog).zones,legacyWithZone.zones);
  }
});

test("legacy and four-layer models fail closed on explicit unsupported PCB placement side",()=>{
  for(const multi of [false,true]){
    const p=rc();
    if(multi){p.schemaVersion=2;p.board.copperLayerCount=4;}
    const before=JSON.stringify(p);
    for(const side of ["bottom","inner1",null]){
      const invalid=JSON.parse(before);invalid.components[0].pcb.side=side;
      assert.throws(()=>validateProject(invalid,catalog,multi),/component side/);
      assert.throws(()=>applyEdit(p,{type:"place",ref:"R1",view:"pcb",x:0,y:0,rotation:0,side},catalog,multi),/component side/);
    }
    const top=applyEdit(p,{type:"place",ref:"R1",view:"pcb",x:1,y:2,rotation:90,side:"top"},catalog,multi);
    assert.deepEqual(top.components[0].pcb,{x:1,y:2,rotation:90});
    assert.equal(JSON.stringify(p),before);
  }
});

test("detached side editing creates RR and RC, keeps side on moves and protects attached routes",()=>{
  for(const [lcsc,ref] of [["C17414","R2"],["C14663","C1"]]){
    const p={...createProject("Detached"),schemaVersion:2,board:{width:40,height:30,copperLayerCount:4}};
    const e=(p,edit)=>applyDetachedSideEdit(p,edit,catalog);
    const batch=(p,edits)=>applyDetachedSideTransaction(p,tx(p,edits),catalog);
    const a={ref:"R1",pin:"1"},b={ref,pin:"1"};
    const q=batch(p,[{type:"add-component",lcsc:"C17414"},{type:"add-component",lcsc},
      {type:"connect-pins",from:a,to:b},{type:"place",ref,view:"pcb",x:4,y:0,rotation:90,side:"bottom"}]);
    assert.equal(p.components.length,0);
    assert.equal(q.components[1].pcb.side,"bottom");
    assert.equal(q.components[1].schematic.rotation,0);
    const m=e(q,{type:"place",ref,view:"pcb",x:5,y:0,rotation:180});
    assert.equal(m.components[1].pcb.side,"bottom");
    const route={type:"add-route",from:a,to:b,width:.25,waypoints:[{x:2,y:0,via:{diameter:.6,drill:.3,toLayer:"bottom"}}]};
    const t=e(m,route),snapshot=JSON.stringify(t);
    assert.equal(t.routes[0].layer,"top");
    assert.equal(validateDetachedSideProject(t,catalog),t);
    assert.throws(()=>e(t,{type:"place",ref,view:"pcb",x:5,y:0,rotation:180,side:"top"}),/Delete attached/);
    assert.throws(()=>e(m,{...route,layer:"bottom"}),/source SMD/);
    assert.throws(()=>e(m,{...route,waypoints:[]}),/destination SMD/);
    assert.throws(()=>e(t,{type:"update-route",id:"T1",width:.25,waypoints:[],layer:"bottom"}),/source SMD/);
    assert.throws(()=>e(t,{type:"update-route",id:"T1",width:.25,waypoints:[]}),/destination SMD/);
    assert.throws(()=>validateProject(t,catalog,true),/component side/);
    assert.throws(()=>applyEdit(t,{type:"rename",name:"Legacy"},catalog,true),/component side/);
    assert.throws(()=>e(createProject(),{type:"rename",name:"Legacy"}),/schema version 2/);
    assert.throws(()=>e(m,{type:"place",ref,view:"schematic",x:0,y:0,rotation:0,side:"bottom"}),/component side/);
    assert.throws(()=>e(m,{type:"place",ref,view:"pcb",x:0,y:0,rotation:0,side:null}),/component side/);
    const reverse=e(m,{...route,from:b,to:a,waypoints:[{x:2,y:0,via:{diameter:.6,drill:.3,toLayer:"top"}}]});
    assert.equal(reverse.routes[0].layer,"bottom");
    assert.throws(()=>batch(t,[{type:"remove-route",id:"T1"},{type:"place",ref,view:"pcb",x:0,y:0,rotation:33,side:"top"}]),/Edit 2/);
    assert.equal(JSON.stringify(t),snapshot);
    const bottom=batch(t,[{type:"remove-route",id:"T1"},{type:"place",ref:"R1",view:"pcb",x:0,y:0,rotation:0,side:"bottom"},{...route,waypoints:[]}]);
    assert.equal(bottom.routes[0].layer,"bottom");
    assert.throws(()=>applyDetachedSideTransaction(t,tx(q,[{type:"rename",name:"new"}]),catalog),/Stale/);
  }
});

test("detached assembly tables preserve side and model angle, reject legacy bottom",()=>{
  const revision="ab".repeat(32);
  const catalog={parts:[{lcsc:"C123",assembly:"smd",manufacturerPart:"R-TEST",value:"10k",package:"0603"}]};
  for(const rotation of [0,90,180,270]){
    const project={schemaVersion:2,board:{copperLayerCount:4},components:[
      {ref:"R1",lcsc:"C123",pcb:{x:-3,y:4,rotation}},
      {ref:"R2",lcsc:"C123",pcb:{x:3,y:-4,rotation,side:"bottom"}}]};
    const before=JSON.stringify(project);
    const out=detachedAssemblyReviewTables(project,catalog,revision);
    assert.equal(out.count,2);
    assert.ok(out.placement.includes('"R1","C123","-3","4","'+rotation+'","Top"'));
    assert.ok(out.placement.includes('"R2","C123","3","-4","'+rotation+'","Bottom"'));
    assert.ok(out.bom.includes(revision));
    assert.equal(JSON.stringify(project),before);
    assert.throws(()=>assemblyReviewTables(project,catalog,revision),/placement side/);
    assert.throws(()=>detachedAssemblyReviewTables({...project,zones:[{}]},catalog,revision),/zone-free/);
    assert.throws(()=>detachedAssemblyReviewTables({...project,board:{copperLayerCount:2}},catalog,revision),/four-layer/);
    const wrong=structuredClone(project);wrong.components[1].pcb.side="inner1";
    assert.throws(()=>detachedAssemblyReviewTables(wrong,catalog,revision),/placement side/);
    assert.throws(()=>detachedAssemblyReviewTables(project,catalog,"bad"),/revision/);
  }
});

import {migrateLegacySideProject,migrateFourLayerBundle,detachedSideGeometry} from "../site/detached-side-editor.js";
test("explicit detached migration retains legacy copper, nets, positions and zones on RR/RC",()=>{
  for(const second of ["C17414","C14663"]){
    let p=createProject("Legacy migration",30,20);
    for(const lcsc of ["C17414",second])p=edit(p,{type:"add-component",lcsc});
    const [a,b]=p.components.map(c=>c.ref);
    p=edit(p,{type:"place",ref:a,view:"pcb",x:-8,y:0,rotation:0});
    p=edit(p,{type:"place",ref:b,view:"pcb",x:8,y:0,rotation:90});
    p=edit(p,{type:"add-net",name:"GND"});
    for(const ref of [a,b])p=edit(p,{type:"assign-pin",ref,pin:"1",name:"GND"});
    p=edit(p,{type:"add-route",from:{ref:a,pin:"1"},to:{ref:b,pin:"1"},width:.25,
      waypoints:[{x:-4,y:0,via:{diameter:.8,drill:.4}},{x:4,y:0,via:{diameter:.8,drill:.4}}]});
    p=edit(p,zoneEdit);
    const pads=[{pin:"1",x:-1,y:0,rotation:0,shape:"rect",width:1,height:1},{pin:"2",x:1,y:0,rotation:0,shape:"rect",width:1,height:1}];
    const fp={version:1,parts:Object.fromEntries(["C17414",second].map(id=>[id,{source:"exact LCSC footprint resolver",pads}]))};
    const before=JSON.stringify(p),q=migrateLegacySideProject(p,catalog,fp);
    assert.equal(JSON.stringify(p),before);
    assert.deepEqual(q.components,p.components);assert.deepEqual(q.nets,p.nets);assert.deepEqual(q.zones,p.zones);
    assert.equal(q.schemaVersion,2);assert.equal(q.board.copperLayerCount,4);
    const oldCopper=nativeCopper(p,fp,p.routes[0]),newCopper=detachedSideGeometry(q,catalog,fp).routes[0];
    assert.deepEqual(newCopper.segments,oldCopper.segments);assert.deepEqual(newCopper.vias,oldCopper.vias);
    assert.deepEqual(q.routes[0].waypoints.map(w=>w.via.toLayer),["bottom","top"]);
    assert.throws(()=>validateProject(q,catalog),/schema/);
    assert.throws(()=>migrateLegacySideProject(q,catalog,fp));
    assert.throws(()=>migrateLegacySideProject({format:"pcbwb-draft-workspace",project:p,evidence:[]},catalog,fp));
    assert.throws(()=>migrateLegacySideProject({...p,orderReady:true},catalog,fp));
    assert.throws(()=>migrateLegacySideProject({...p,silkscreen:[{}]},catalog,fp),/シルク/);
    assert.throws(()=>migrateLegacySideProject(p,catalog,{parts:{}}),/実パッド/);
    assert.equal(JSON.stringify(p),before);
  }
});

test("detached logical edits preserve routed mixed-side RR/RC geometry and reject dangling references",()=>{
  for(const lcsc of ["C17414","C14663"]){
    let p=upgradeFourLayerProject(createProject("Logical editor"),catalog);
    const e=(p,x)=>applyDetachedSideEdit(p,x,catalog);
    for(const id of ["C17414",lcsc])p=e(p,{type:"add-component",lcsc:id});
    const [a,b]=p.components.map(c=>c.ref);
    p=e(p,{type:"place",ref:b,view:"pcb",x:4,y:0,rotation:90,side:"bottom"});
    p=e(p,{type:"connect-pins",from:{ref:a,pin:"1"},to:{ref:b,pin:"1"}});
    p=e(p,{type:"add-route",from:{ref:a,pin:"1"},to:{ref:b,pin:"1"},width:.25,waypoints:[{x:2,y:0,via:{diameter:.6,drill:.3,toLayer:"bottom"}}]});
    p=e(p,{...zoneEdit,net:"Net_1",layer:"inner1"});
    const snapshot=JSON.stringify(p);
    let q=e(p,{type:"place",ref:b,view:"schematic",x:10,y:-5,rotation:180});
    assert.deepEqual(q.components[1].pcb,p.components[1].pcb);
    assert.deepEqual(q.routes,p.routes);
    q=e(q,{type:"rename-net",name:"Net_1",newName:"SIGNAL"});
    assert.equal(q.routes[0].net,"SIGNAL");assert.equal(q.zones[0].net,"SIGNAL");
    assert.throws(()=>e(q,{type:"assign-pin",ref:a,pin:"1",name:null}),/Route endpoint/);
    assert.throws(()=>e(q,{type:"remove-net",name:"SIGNAL"}),/unknown net/i);
    q=e(q,{type:"add-net",name:"SPARE"});
    q=e(q,{type:"assign-pin",ref:a,pin:"2",name:"SPARE"});
    assert.deepEqual(q.nets.find(n=>n.name==="SPARE").pins,[{ref:a,pin:"2"}]);
    q=e(q,{type:"merge-net",name:"SIGNAL",target:"SPARE"});
    assert.equal(q.routes[0].net,"SPARE");assert.equal(q.zones[0].net,"SPARE");
    assert.deepEqual(q.routes[0].waypoints,p.routes[0].waypoints);
    assert.equal(JSON.stringify(p),snapshot);
    assert.deepEqual(validateDetachedSideProject(JSON.parse(JSON.stringify(q)),catalog),q);
  }
});

import {fourLayerWorkspaceHash,makeFourLayerBundle,remapFourLayerPaths} from "../site/four-layer-route.js";
import {webcrypto as bundleCrypto} from "node:crypto";
test("legacy four-layer bundle becomes native editable RR/RC with exact routed copper",async()=>{
  for(const second of ["C17414","C14663"]){
    let p=createProject("Reference bundle",30,20);
    for(const lcsc of ["C17414",second])p=edit(p,{type:"add-component",lcsc});
    const [a,b]=p.components.map(c=>c.ref);
    p=edit(p,{type:"place",ref:a,view:"pcb",x:-8,y:0,rotation:0});
    p=edit(p,{type:"place",ref:b,view:"pcb",x:8,y:0,rotation:90});
    p=edit(p,{type:"add-net",name:"SIGNAL"});
    for(const ref of [a,b])p=edit(p,{type:"assign-pin",ref,pin:"1",name:"SIGNAL"});
    p=edit(p,{type:"add-route",from:{ref:a,pin:"1"},to:{ref:b,pin:"1"},width:.25,
      waypoints:[{x:-4,y:0,via:{diameter:.8,drill:.4}},{x:0,y:1},{x:4,y:0,via:{diameter:.9,drill:.5}}]});
    const pads=[{pin:"1",x:-1,y:0,rotation:0,shape:"rect",width:1,height:1},{pin:"2",x:1,y:0,rotation:0,shape:"rect",width:1,height:1}];
    const fp={version:1,parts:Object.fromEntries(["C17414",second].map(id=>[id,{source:"exact LCSC footprint resolver",pads}]))};
    const [h,ch,fh]=await Promise.all([p,catalog,fp].map(v=>fourLayerWorkspaceHash(v,bundleCrypto)));
    const paths=p.routes.map(t=>({net:t.net,...nativeCopper(p,fp,t)}));
    for(const inner of ["inner1","inner2"]){
      const map={format:"pcbwb-four-layer-route-map",version:1,workspaceSha256:h,routes:[{id:p.routes[0].id,toLayers:[inner,"top"]}]};
      const bundle=makeFourLayerBundle(p,map,h,ch,fh),before=JSON.stringify(bundle);
      const q=await migrateFourLayerBundle(bundle,catalog,fp,bundleCrypto);
      assert.equal(q.schemaVersion,2);assert.deepEqual(q.components,p.components);assert.deepEqual(q.nets,p.nets);
      assert.deepEqual(detachedSideGeometry(q,catalog,fp).routes.map(({id,...path})=>path),remapFourLayerPaths(p,paths,map,h).paths);
      const changed=applyDetachedSideEdit(q,{type:"rename-net",name:"SIGNAL",newName:"DATA"},catalog);
      assert.equal(changed.routes[0].net,"DATA");
      for(const bad of [{...bundle,catalogSha256:"0".repeat(64)},{...bundle,footprintsSha256:"0".repeat(64)},
        {...bundle,workspace:{...p,name:"stale"}},{...bundle,routeMap:{...map,routes:[]}},
        {...bundle,routeMap:{...map,routes:[{id:p.routes[0].id,toLayers:["bottom","top"]}]}},
        {...bundle,routeMap:{...map,routes:[{id:p.routes[0].id,toLayers:[inner,"bottom"]}]}},
        {...bundle,workspace:{format:"pcbwb-draft-workspace",project:p,evidence:[]}},map])
        await assert.rejects(()=>migrateFourLayerBundle(bad,catalog,fp,bundleCrypto));
      assert.equal(JSON.stringify(bundle),before);
    }
  }
});


test("shared project history restores immutable RR and RC model edits, bounds and branch",()=>{
  for(const ids of [["C17414","C17414"],["C17414","C14663"]]){
    let p=createProject("History");for(const lcsc of ids)p=edit(p,{type:"add-component",lcsc});
    const second=p.components[1].ref;
    p=edit(p,{type:"connect-pins",from:{ref:"R1",pin:"1"},to:{ref:second,pin:"1"}});
    const original=JSON.stringify(p),q=edit(p,{type:"disconnect-schematic-pin",ref:second,pin:"1"});
    let history=projectHistory(null,"reset",p,2);
    assert.equal(projectHistory(history,"undo",null,2),history);
    history=projectHistory(history,"edit",q,2);
    history=projectHistory(history,"undo",null,2);assert.deepEqual(history.current,p);
    assert.deepEqual(validateProject(history.current,catalog),p);
    history=projectHistory(history,"redo",null,2);assert.deepEqual(history.current,q);
    history=projectHistory(history,"undo",null,2);
    const moved=edit(p,{type:"place",ref:"R1",view:"schematic",x:1,y:2,rotation:90});
    history=projectHistory(history,"edit",moved,2);assert.equal(history.future.length,0);
    for(let i=0;i<4;i++)history=projectHistory(history,"edit",edit(history.current,{type:"rename",name:"History "+i}),2);
    assert.equal(history.past.length,2);assert.equal(JSON.stringify(p),original);
    assert.deepEqual(projectHistory(history,"reset",q,2),{past:[],current:q,future:[]});
  }
});

test("pin role advisories use exact documented buffer, not net names or arbitrary pin evidence",()=>{
  for(const multi of [false,true])for(const passive of ["C17414","C14663"]){
    const e=(p,x)=>multi?applyDetachedSideEdit(p,x,catalog):applyEdit(p,x,catalog);
    let p=createProject("electrical advisory");
    if(multi){p.schemaVersion=2;p.board.copperLayerCount=4}
    for(const lcsc of ["C23654","C23654",passive,"C65189"])p=e(p,{type:"add-component",lcsc});
    const inspect=q=>inspectSchematicElectrical(q,catalog);
    assert.deepEqual(inspect(p).counts,{classified:15,unknown:0});
    assert.equal(inspect(p).findings.length,9);
    p=e(p,{type:"connect-pins",from:{ref:"U1",pin:"4"},to:{ref:"U2",pin:"4"}});
    const outputNet=p.nets[0].name;
    assert.deepEqual(inspect(p).findings.at(-1),{code:"shared-tristate-outputs",severity:"advisory",net:outputNet,endpoints:["U1:4","U2:4"]});
    p=e(p,{type:"add-net",name:"VCC"});
    p=e(p,{type:"assign-pin",ref:"U1",pin:"5",name:"VCC"});
    assert.ok(inspect(p).findings.some(f=>f.endpoint==="U1:5"&&f.net==="VCC"));
    p=e(p,{type:"assign-pin",ref:"U2",pin:"5",name:"VCC"});
    assert.ok(!inspect(p).findings.some(f=>f.endpoint==="U1:5"||f.endpoint==="U2:5"));
    const before=JSON.stringify(p);
    assert.deepEqual(inspect(JSON.parse(before)),inspect(p));
    assert.equal(inspect(p).orderReady,false);
    assert.equal(JSON.stringify(p),before);
    const altered=JSON.parse(JSON.stringify(catalog));
    altered.parts.find(x=>x.lcsc==="C23654").pinoutEvidence.pins["4"]="A";
    altered.parts.find(x=>x.lcsc==="C65189").pinoutEvidence.pins["1"]="D";
    assert.deepEqual(inspectSchematicElectrical(p,altered).counts,{classified:2,unknown:13});
    assert.equal(inspectSchematicElectrical(p,altered).findings.length,0);
    assert.throws(()=>inspect({...p,schemaVersion:99}),/Unsupported project schema/);
  }
});

test("documented opamp and MOSFET roles flag missing gates, same-device supplies and shared active outputs",()=>{
  for(const multi of [false,true])for(const passive of ["C17414","C14663"]){
    const e=(p,x)=>multi?applyDetachedSideEdit(p,x,catalog):applyEdit(p,x,catalog);
    let p=createProject("Extended electrical advisory");
    if(multi){p.schemaVersion=2;p.board.copperLayerCount=4}
    for(const lcsc of ["C5423","C23654","C65189","C8545",passive])p=e(p,{type:"add-component",lcsc});
    const inspect=q=>inspectSchematicElectrical(q,catalog);
    assert.deepEqual(inspect(p).counts,{classified:18,unknown:3});
    const findings=inspect(p).findings;
    assert.equal(findings.length,11);
    assert.ok(findings.some(f=>f.endpoint==="Q1:1"&&f.role==="gate"));
    assert.ok(!findings.some(f=>["Q1:2","Q1:3","U1:1","U1:7"].includes(f.endpoint)));
    assert.deepEqual(findings.filter(f=>f.endpoint.startsWith("U1:")).map(f=>f.endpoint),["U1:2","U1:3","U1:4","U1:5","U1:6","U1:8"]);
    const connect=(from,to)=>{p=e(p,{type:"connect-pins",from,to});};
    connect({ref:"Q1",pin:"1"},{ref:p.components.at(-1).ref,pin:"1"});
    assert.ok(!inspect(p).findings.some(f=>f.endpoint==="Q1:1"));
    connect({ref:"U1",pin:"4"},{ref:"U1",pin:"8"});
    connect({ref:"U1",pin:"1"},{ref:"U2",pin:"4"});
    connect({ref:"U1",pin:"1"},{ref:"U1",pin:"7"});
    assert.deepEqual(inspect(p).findings.find(f=>f.code==="same-device-supply-net").endpoints,["U1:4","U1:8"]);
    assert.deepEqual(inspect(p).findings.find(f=>f.code==="shared-active-outputs").endpoints,["U1:1","U2:4","U1:7"]);
    const before=JSON.stringify(p);
    assert.deepEqual(inspect(JSON.parse(before)),inspect(p));
    assert.equal(inspect(p).orderReady,false);
    assert.equal(JSON.stringify(p),before);
    const bad=JSON.parse(JSON.stringify(catalog));
    bad.parts.find(x=>x.lcsc==="C5423").pinoutEvidence.pins["1"]="IN1_N";
    assert.deepEqual(inspectSchematicElectrical(p,bad).counts,{classified:10,unknown:11});
    assert.ok(!inspectSchematicElectrical(p,bad).findings.some(f=>["same-device-supply-net","shared-active-outputs"].includes(f.code)));
    const badIdentity=JSON.parse(JSON.stringify(catalog));
    badIdentity.parts.find(x=>x.lcsc==="C5423").manufacturerPart="LM358OTHER";
    assert.deepEqual(inspectSchematicElectrical(p,badIdentity).counts,{classified:10,unknown:11});
  }
});

test("input-only net advisory is conservative and follows both schematic models",()=>{
  for(const multi of [false,true])for(const passive of ["C17414","C14663"]){
    const e=(p,x)=>multi?applyDetachedSideEdit(p,x,catalog):applyEdit(p,x,catalog);
    let p=createProject("Input only net advisory");
    if(multi){p.schemaVersion=2;p.board.copperLayerCount=4}
    for(const lcsc of ["C23654","C5423","C65189","C8545",passive])p=e(p,{type:"add-component",lcsc});
    const pin=(ref,pin)=>({ref,pin}), a=pin("U1","2"),b=pin("U2","2"),gate=pin("Q1","1");
    const check=q=>inspectSchematicElectrical(q,catalog).findings.filter(f=>f.code==="input-only-net");
    assert.equal(check(p).length,0);
    p=e(p,{type:"set-schematic-label",...a,name:"EXTERNAL_SIGNAL"});
    assert.equal(check(p).length,0);
    p=e(p,{type:"set-schematic-label",...b,name:"EXTERNAL_SIGNAL"});
    assert.deepEqual(check(p),[{code:"input-only-net",severity:"advisory",net:"EXTERNAL_SIGNAL",endpoints:["U1:2","U2:2"]}]);
    p=e(p,{type:"connect-pins",from:a,to:gate,waypoints:[]});
    assert.deepEqual(check(p)[0].endpoints,["U1:2","U2:2","Q1:1"]);
    const before=JSON.stringify(p);
    // These connections might supply, bias or drive the signal. Unknown
    // evidence must suppress this narrow advisory, not establish validity.
    for(const other of [pin("U1","4"),pin("U2","1"),pin("U1","5"),pin("Q1","2"),pin("Q1","3"),pin(p.components[3].ref,"1"),pin(p.components.at(-1).ref,"1")]){
      const q=e(p,{type:"connect-pins",from:a,to:other});
      assert.equal(check(q).length,0);
    }
    const changed=e(p,{type:"rename-net",name:"EXTERNAL_SIGNAL",newName:"VCC"});
    assert.equal(check(changed)[0].net,"VCC");
    const bad=JSON.parse(JSON.stringify(catalog));
    bad.parts.find(x=>x.lcsc==="C5423").pinoutEvidence.pins["1"]="IN1_N";
    assert.equal(inspectSchematicElectrical(p,bad).findings.filter(f=>f.code==="input-only-net").length,0);
    assert.deepEqual(check(JSON.parse(before)),check(p));
    assert.equal(JSON.stringify(p),before);
    assert.equal(inspectSchematicElectrical(p,catalog).orderReady,false);
  }
});


test("junction-attached labels preserve explicit topology and reject dangling anchors",()=>{
  for(const multi of [false,true])for(const ids of [["C17414","C17414"],["C17414","C14663"]]){
    const e=(p,x)=>multi?applyDetachedSideEdit(p,x,catalog):applyEdit(p,x,catalog);
    let p=createProject("Junction labels");
    if(multi){p.schemaVersion=2;p.board.copperLayerCount=4}
    for(const lcsc of ids)p=e(p,{type:"add-component",lcsc});
    const a={ref:p.components[0].ref,pin:"1"}, b={ref:p.components[1].ref,pin:"1"}, c={ref:p.components[1].ref,pin:"2"}, d={ref:p.components[0].ref,pin:"2"};
    p=e(p,{type:"connect-pins",from:a,to:b,waypoints:[{x:3,y:4}]});
    p=e(p,{type:"branch-schematic-wire",...c,id:"W1",waypointIndex:0,waypoints:[]});
    const name=p.nets[0].name;
    p=e(p,{type:"assign-pin",...d,name});
    p=e(p,{type:"set-schematic-label",...d,name});
    const before=JSON.stringify(p);
    const set={type:"set-schematic-junction-label",id:"J1",name};
    let q=e(p,set);
    assert.equal(JSON.stringify(p),before);
    assert.deepEqual(q.nets[0].schematicLabels,[d,{junction:"J1"}]);
    assert.deepEqual(q.nets[0].schematicWires,p.nets[0].schematicWires);
    assert.deepEqual(q.components,p.components);
    assert.equal(inspectSchematicConnectivity(p,catalog).nets[0].state,"partial");
    assert.equal(inspectSchematicConnectivity(q,catalog).nets[0].state,"complete");
    assert.deepEqual(e(q,set),q);
    assert.throws(()=>e(q,{...set,name:"OTHER"}),/different net/);
    assert.throws(()=>e(q,{...set,id:"J999"}),/Unknown schematic junction/);
    const bad=JSON.parse(JSON.stringify(q));
    bad.nets[0].schematicLabels.push({junction:"J999"});
    assert.throws(()=>e(bad,set),/unique member pin or junction/);
    bad.nets[0].schematicLabels[2]={junction:"J1"};
    assert.throws(()=>e(bad,set),/unique member pin or junction/);
    const moved=e(q,{type:"move-schematic-junction",id:"J1",x:40,y:20});
    assert.deepEqual(moved.nets[0].schematicLabels,q.nets[0].schematicLabels);
    const renamed=e(moved,{type:"rename-net",name,newName:"RENAMED"});
    assert.equal(renamed.nets[0].name,"RENAMED");
    assert.deepEqual(renamed.nets[0].schematicLabels,q.nets[0].schematicLabels);
    assert.deepEqual(multi?validateDetachedSideProject(JSON.parse(JSON.stringify(renamed)),catalog):validateProject(JSON.parse(JSON.stringify(renamed)),catalog),renamed);
    const cut=e(q,{type:"split-schematic-wire",id:"W1",newName:"OTHER"});
    assert.deepEqual(cut.nets[0].schematicLabels,q.nets[0].schematicLabels);
    assert.deepEqual(cut.nets[1].pins,[a]);
    q=e(e(q,{type:"remove-schematic-wire",id:"W1"}),{type:"remove-schematic-wire",id:"W2"});
    assert.throws(()=>e(q,{type:"remove-schematic-wire",id:"W3"}),/unique member pin or junction/);
    q=e(q,{type:"remove-schematic-junction-label",id:"J1"});
    assert.deepEqual(q.nets[0].schematicLabels,[d]);
    assert.doesNotThrow(()=>e(q,{type:"remove-schematic-wire",id:"W3"}));
  }
});

test("wire interior labels reuse a junction without adding logical pins or copper",()=>{
  for(const multi of [false,true])for(const ids of [["C17414","C17414"],["C17414","C14663"]]){
    const e=(p,x)=>multi?applyDetachedSideEdit(p,x,catalog):applyEdit(p,x,catalog);
    let p=createProject("Wire labels");
    if(multi){p.schemaVersion=2;p.board.copperLayerCount=4}
    for(const lcsc of ids)p=e(p,{type:"add-component",lcsc});
    const a={ref:p.components[0].ref,pin:"1"}, b={ref:p.components[1].ref,pin:"1"}, c={ref:p.components[0].ref,pin:"2"};
    p=e(p,{type:"place",ref:a.ref,view:"schematic",x:0,y:0,rotation:0});
    p=e(p,{type:"place",ref:b.ref,view:"schematic",x:20,y:0,rotation:0});
    p=e(p,{type:"connect-pins",from:a,to:b,waypoints:[{x:2,y:0},{x:7,y:0}]});
    const name=p.nets[0].name;
    p=e(p,{type:"set-schematic-label",...c,name});
    const snapshot=JSON.stringify(p);
    const base={type:"set-schematic-wire-label",id:"W1",name};
    for(const [position,point,left,right] of [
      [{waypointIndex:0},{x:2,y:0},[],[{x:7,y:0}]],
      [{cursor:{x:4,y:0}},{x:4,y:0},[{x:2,y:0}],[{x:7,y:0}]]
    ]){
      const q=e(p,{...base,...position});
      assert.equal(JSON.stringify(p),snapshot);
      assert.deepEqual(q.nets[0].pins,p.nets[0].pins);
      assert.deepEqual(q.components,p.components);
      assert.deepEqual(q.routes,p.routes);
      assert.deepEqual(q.zones,p.zones);
      assert.deepEqual(q.nets[0].schematicJunctions,[{id:"J1",...point}]);
      assert.deepEqual(q.nets[0].schematicWires,[{id:"W1",from:a,to:{junction:"J1"},waypoints:left},{id:"W2",from:{junction:"J1"},to:b,waypoints:right}]);
      assert.deepEqual(q.nets[0].schematicLabels,[c,{junction:"J1"}]);
      assert.equal(inspectSchematicConnectivity(q,catalog).nets[0].state,"complete");
      assert.equal(inspectSchematicConnectivity(p,catalog).nets[0].state,"partial");
      assert.deepEqual(multi?validateDetachedSideProject(JSON.parse(JSON.stringify(q)),catalog):validateProject(JSON.parse(JSON.stringify(q)),catalog),q);
      const removed=e(q,{type:"remove-schematic-junction-label",id:"J1"});
      assert.deepEqual(removed.nets[0].schematicWires,q.nets[0].schematicWires);
      assert.equal(inspectSchematicConnectivity(removed,catalog).nets[0].state,"partial");
    }
    assert.throws(()=>e(p,{...base,waypointIndex:0,name:"OTHER"}),/different net/);
    assert.throws(()=>e(p,{...base,waypointIndex:5}),/waypoint index/);
    assert.throws(()=>e(p,{...base,waypointIndex:0,cursor:{x:4,y:0}}),/not both/);
    assert.throws(()=>e(p,{...base,cursor:{x:4,y:9}}),/not on|interior wire/);
    assert.throws(()=>e(p,{...base,cursor:{x:2,y:0}}),/interior wire/);
    assert.throws(()=>e(p,{...base,id:"W999",waypointIndex:0}),/Unknown schematic wire/);
    assert.equal(JSON.stringify(p),snapshot);
  }
});

import {importDetachedLogicalNetlist,prepareDetachedTransaction,summarizeDetachedChanges,formatDetachedChanges} from "../site/detached-side-migration.js";

test("detached portable logical netlist round-trips registered RR/RC without copper or placement",()=>{
  for(const second of ["C17414","C14663"]){
    let p=createProject("Portable netlist",30,20);
    for(const lcsc of ["C17414",second])p=edit(p,{type:"add-component",lcsc});
    const [a,b]=p.components.map(c=>c.ref);
    p=edit(p,{type:"place",ref:a,view:"pcb",x:-8,y:0,rotation:0});
    p=edit(p,{type:"place",ref:b,view:"pcb",x:8,y:0,rotation:90});
    p=edit(p,{type:"add-net",name:"SIGNAL"});
    for(const ref of [a,b])p=edit(p,{type:"assign-pin",ref,pin:"1",name:"SIGNAL"});
    const pads=[{pin:"1",x:-1,y:0,rotation:0,shape:"rect",width:1,height:1},{pin:"2",x:1,y:0,rotation:0,shape:"rect",width:1,height:1}];
    const fp={version:1,parts:Object.fromEntries(["C17414",second].map(id=>[id,{source:"test footprint",pads}]))};
    const logical=exportLogicalNetlist(p,catalog),before=JSON.stringify(logical);
    let q=importDetachedLogicalNetlist(logical,catalog,fp);
    assert.equal(q.schemaVersion,2);assert.equal(q.board.copperLayerCount,4);
    assert.equal(q.components.length,2);assert.equal(q.nets.length,1);
    assert.equal((q.routes??[]).length,0);assert.equal((q.zones??[]).length,0);
    assert.deepEqual(exportDetachedLogicalNetlist(q,catalog),logical);
    assert.deepEqual(exportLogicalNetlist(importLogicalNetlist(logical,catalog),catalog),logical);
    assert.notDeepEqual(q.components.map(c=>c.pcb),p.components.map(c=>c.pcb));
    q=applyDetachedSideEdit(q,{type:"place",ref:a,view:"pcb",x:-8,y:0,rotation:0,side:"bottom"},catalog);
    q=applyDetachedSideEdit(q,{type:"place",ref:b,view:"pcb",x:8,y:0,rotation:90},catalog);
    q=applyDetachedSideEdit(q,{type:"add-route",from:{ref:a,pin:"1"},to:{ref:b,pin:"1"},width:.25,waypoints:[{x:0,y:0,via:{diameter:.8,drill:.4,toLayer:"top"}}]},catalog);
    const routed=JSON.stringify(q);
    assert.deepEqual(exportDetachedLogicalNetlist(q,catalog),logical);
    assert.equal(JSON.stringify(q),routed);
    assert.throws(()=>exportLogicalNetlist(q,catalog),/schema/);
    assert.throws(()=>exportDetachedLogicalNetlist(p,catalog),/schema/);
    assert.throws(()=>importDetachedLogicalNetlist({...logical,orderReady:true},catalog,fp));
    assert.throws(()=>importDetachedLogicalNetlist(logical,catalog,{parts:{}}),/実パッド/);
    const bad=JSON.parse(before);bad.components[0].manufacturerPart="not the same";
    assert.throws(()=>importDetachedLogicalNetlist(bad,catalog,fp),/identity mismatch/);
    const conflict=JSON.parse(before);conflict.components[0].pins[0].net=null;
    assert.throws(()=>importDetachedLogicalNetlist(conflict,catalog,fp),/Conflicting/);
    assert.throws(()=>importDetachedLogicalNetlist({...logical,components:Array(101).fill(logical.components[0])},catalog,fp),/最大/);
    assert.equal(JSON.stringify(logical),before);
  }
});

import {spawnSync} from "node:child_process";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

test("detached logical CLI exchanges RR/RC JSON without changing inputs",()=>{
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-logical-cli-"));
  try{
    const save=(name,data)=>{const path=join(dir,name);writeFileSync(path,JSON.stringify(data));return path};
    const cp=save("catalog.json",catalog);
    const pads=[{pin:"1",x:-1,y:0,rotation:0,shape:"rect",width:1,height:1},{pin:"2",x:1,y:0,rotation:0,shape:"rect",width:1,height:1}];
    const fp=save("footprints.json",{version:1,parts:Object.fromEntries(["C17414","C14663"].map(id=>[id,{source:"test footprint",pads}]))});
    const run=(...args)=>spawnSync(process.execPath,["scripts/workspace-detached-logical.mjs",...args],{encoding:"utf8",timeout:20000});
    const bad=(...args)=>{const res=run(...args);assert.equal(res.status,1,res.stderr);assert.equal(res.stdout,"");};
    for(const second of ["C17414","C14663"]){
      let p=createProject("CLI portable",30,20);
      for(const lcsc of ["C17414",second])p=edit(p,{type:"add-component",lcsc});
      p=edit(p,{type:"add-net",name:"SIGNAL"});
      for(const c of p.components)p=edit(p,{type:"assign-pin",ref:c.ref,pin:"1",name:"SIGNAL"});
      const logical=exportLogicalNetlist(p,catalog),source=save("logical.json",logical),snapshot=readFileSync(source,"utf8");
      const imported=run("import",cp,source,fp);
      assert.equal(imported.status,0,imported.stderr);
      const model=JSON.parse(imported.stdout);
      assert.equal(model.schemaVersion,2);assert.equal(model.board.copperLayerCount,4);
      assert.equal((model.routes??[]).length,0);
      const modelPath=save("model.json",model),modelSnapshot=readFileSync(modelPath,"utf8");
      const exported=run("export",cp,modelPath,fp);
      assert.equal(exported.status,0,exported.stderr);
      assert.deepEqual(JSON.parse(exported.stdout),logical);
      assert.equal(readFileSync(source,"utf8"),snapshot);
      assert.equal(readFileSync(modelPath,"utf8"),modelSnapshot);
      bad("import",cp,save("approved.json",{...logical,orderReady:true}),fp);
      bad("import",cp,source,save("missing-pads.json",{version:1,parts:{}}));
      bad("export",cp,save("v1.json",p),fp);
      bad("export",cp,modelPath,save("wrong-version.json",{version:2,parts:{}}));
    }
    bad("unknown",cp,fp,fp);
    bad("import",cp,fp,fp,"extra");
  }finally{rmSync(dir,{recursive:true,force:true})}
});


test("detached AI edit preview is atomic, geometry guarded and undoable for RR/RC",()=>{
  for(const [second,ref] of [["C17414","R2"],["C14663","C1"]]){
    const p={...createProject("Batch preview",30,20),schemaVersion:2,board:{width:30,height:20,copperLayerCount:4}};
    const pads=[{pin:"1",x:-1,y:0,rotation:0,shape:"rect",width:1,height:1},{pin:"2",x:1,y:0,rotation:0,shape:"rect",width:1,height:1}];
    const fp={version:1,parts:Object.fromEntries(["C17414",second].map(id=>[id,{pads}]))};
    const edits=[{type:"add-component",lcsc:"C17414"},{type:"add-component",lcsc:second},
      {type:"place",ref:"R1",view:"pcb",x:-8,y:0,rotation:0},
      {type:"place",ref,view:"pcb",x:8,y:0,rotation:0,side:"bottom"},
      {type:"connect-pins",from:{ref:"R1",pin:"1"},to:{ref,pin:"1"}},
      {type:"add-route",from:{ref:"R1",pin:"1"},to:{ref,pin:"1"},width:.25,waypoints:[{x:0,y:0,via:{diameter:.8,drill:.4,toLayer:"bottom"}}]}];
    const encode=(edits,baseProject=p)=>JSON.stringify({version:1,baseProject,edits});
    const before=JSON.stringify(p),input=encode(edits);
    const result=prepareDetachedTransaction(p,input,catalog,fp);
    assert.equal(result.count,6);
    assert.deepEqual(result.summary.components,{added:["R1",ref],removed:[],changed:[]});
    assert.equal(result.summary.nets.added.length,1);
    assert.equal(result.summary.routes.added.length,1);
    assert.deepEqual(result.summary.vias,{before:0,after:1});
    assert.match(formatDetachedChanges(result.summary),/ビア数: 0 → 1/);
    assert.equal(result.project.components.length,2);
    assert.equal(result.project.components[1].pcb.side,"bottom");
    assert.equal(result.project.routes[0].waypoints[0].via.toLayer,"bottom");
    assert.deepEqual(JSON.parse(result.preview),result.project);
    assert.equal(JSON.stringify(p),before);
    const h=projectHistory(projectHistory(null,"reset",p),"edit",result.project);
    assert.deepEqual(projectHistory(h,"undo").current,p);
    assert.deepEqual(projectHistory(projectHistory(h,"undo"),"redo").current,result.project);
    assert.throws(()=>prepareDetachedTransaction(result.project,input,catalog,fp),/Stale/);
    assert.throws(()=>prepareDetachedTransaction(p,encode([...edits,{type:"place",ref,view:"pcb",x:2,y:0,rotation:0}]),catalog,fp),/Edit 7/);
    assert.throws(()=>prepareDetachedTransaction(p,input,catalog,{parts:{}}),/実パッド/);
    assert.throws(()=>prepareDetachedTransaction(p,encode([{type:"add-component",lcsc:"C5423"}]),catalog,fp),/実パッド/);
    assert.throws(()=>prepareDetachedTransaction(p,encode([{type:"rename",name:p.name}]),catalog,fp),/変更がありません/);
    assert.throws(()=>prepareDetachedTransaction(p,JSON.stringify({...JSON.parse(input),orderReady:true}),catalog,fp),/未対応/);
    assert.throws(()=>prepareDetachedTransaction(p," ".repeat(2000001),catalog,fp),/200万/);
    assert.equal(JSON.stringify(p),before);
  }
});


test("AI summary distinguishes logical changes, drawing changes, copper and removal",()=>{
  const before={name:"before",board:{width:20},components:[{ref:"R1",pcb:{x:0}},{ref:"R2"}],
    nets:[{name:"N",pins:[{ref:"R1",pin:"1"},{ref:"R2",pin:"1"}]}],
    routes:[{id:"T1",waypoints:[{via:{}}]}],zones:[{id:"Z1"}],silkscreen:[{id:"S1"}],silkLabels:[{id:"L1"}]};
  const after=JSON.parse(JSON.stringify(before)),snapshot=JSON.stringify(before);
  after.name="after";after.board.width=30;
  after.components=[{ref:"R1",pcb:{x:1}},{ref:"C1"}];
  after.nets[0].pins.reverse();after.nets[0].schematicLabels=[{ref:"R1",pin:"1"}];
  after.routes=[{id:"T2",waypoints:[]}];after.zones=[];after.silkscreen[0].width=1;after.silkLabels=[];
  const s=summarizeDetachedChanges(before,after);
  assert.equal(s.nameChanged,true);assert.equal(s.boardChanged,true);
  assert.deepEqual(s.components,{added:["C1"],removed:["R2"],changed:["R1"]});
  assert.deepEqual(s.nets,{added:[],removed:[],changed:[]});
  assert.deepEqual(s.schematic.added,["N"]);
  assert.deepEqual(s.routes.added,["T2"]);assert.deepEqual(s.routes.removed,["T1"]);
  assert.deepEqual(s.zones.removed,["Z1"]);assert.deepEqual(s.silkscreen.changed,["S1"]);
  assert.deepEqual(s.silkLabels.removed,["L1"]);assert.deepEqual(s.vias,{before:1,after:0});
  assert.equal(JSON.stringify(before),snapshot);
  assert.match(formatDetachedChanges(s),/ビア数: 1 → 0/);
  assert.match(formatDetachedChanges(summarizeDetachedChanges(before,before)),/分類対象/);
  assert.deepEqual(summarizeDetachedChanges(before,{...before,nets:[{name:"N",pins:[]}]}).nets.changed,["N"]);
  assert.match(formatDetachedChanges(summarizeDetachedChanges({...before,components:[]},
    {...before,components:Array.from({length:20},(_,i)=>({ref:"R"+(i+1)}))})),/他8件/);
});

import {inspectDraftClearance as inspectSideClearance,formatSideClearance} from "../site/copper-clearance.js";
test("side-aware clearance scans bottom tracks and through-vias on all four layers without mutation",()=>{
  for(const lcsc of ["C17414","C14663"]){
    const fp={parts:Object.fromEntries(["C17414","C14663"].map(id=>[id,{pads:[{pin:"1",x:0,y:0},{pin:"2",x:.6,y:0}]}]))};
    const components=[["R1","C17414",-4,0,"bottom"],[lcsc==="C17414"?"R2":"C1",lcsc,4,0,"bottom"],["R3","C17414",0,-4,"bottom"],["R4","C17414",0,4,"bottom"]].map(([ref,lcsc,x,y,side])=>({ref,lcsc,pcb:{x,y,side,rotation:0}}));
    const route=(id,net,a,b,waypoints=[])=>({id,net,width:.25,layer:components[a].pcb.side,from:{ref:components[a].ref,pin:"1"},to:{ref:components[b].ref,pin:"1"},waypoints});
    const p={schemaVersion:2,board:{width:20,height:15,copperLayerCount:4},components,routes:[route("T1","A",0,1),route("T2","B",2,3)]};
    const before=JSON.stringify(p),scan=q=>inspectSideClearance(q,fp,.2,{allowBottom:true});
    const crossing=scan(p);assert.equal(crossing.complete,true);assert.equal(crossing.totalFindings,1);assert.equal(crossing.findings[0].layer,"bottom");assert.equal(crossing.findings[0].kind,"overlap");assert.equal(crossing.orderReady,false);assert.match(formatSideClearance(crossing),/bottom T[12]:S1/);
    assert.equal(JSON.stringify(p),before);assert.equal(inspectSideClearance(p,fp).complete,false);
    const top=JSON.parse(before);top.components[2].pcb.side=top.components[3].pcb.side="top";top.routes[1].layer="top";assert.equal(scan(top).totalFindings,0);
    const via=JSON.parse(JSON.stringify(top));via.routes[0].waypoints=[{x:0,y:0,via:{diameter:.6,drill:.3,toLayer:"inner1"}},{x:2,y:0,via:{diameter:.6,drill:.3,toLayer:"bottom"}}];const mixed=scan(via);assert.equal(mixed.complete,true);assert.ok(mixed.findings.some(f=>f.layer==="top"&&[f.a,f.b].includes("T1:V1")));
    const unavailable=inspectSideClearance(p,{parts:{}},.2,{allowBottom:true});assert.equal(unavailable.complete,false);assert.equal(unavailable.unavailable.length,2);assert.match(formatSideClearance(unavailable),/検査未完了/);
    assert.throws(()=>inspectSideClearance(p,fp,NaN,{allowBottom:true}),/Invalid draft clearance/);
  }
});

test("exact SMD clearance uses rotated rectangles, circles, nets and placed sides",()=>{
  for(const lcsc of ["C17414","C14663"]){
    const pads=[{pin:"1",x:1,y:0,shape:"rect",width:.8,height:.4,rotation:0},{pin:"2",x:0,y:0,shape:"circle",radius:.2,rotation:0}];
    const fp={parts:{C17414:{pads},C14663:{pads}}};
    const p={schemaVersion:2,board:{copperLayerCount:4,width:20,height:20},components:[{ref:"R1",lcsc:"C17414",pcb:{x:0,y:0,rotation:0,side:"bottom"}},{ref:"X1",lcsc,pcb:{x:0,y:0,rotation:90,side:"bottom"}}],nets:[],routes:[]};
    const opts={allowBottom:true,padPinsByRef:new Map([["R1",["1","2"]],["X1",["1","2"]]])};
    const before=JSON.stringify(p),scan=()=>inspectSideClearance(p,fp,.2,opts);
    let x=scan();assert.equal(x.complete,true);assert.equal(x.totalFindings,1);assert.equal(x.findings[0].layer,"bottom");assert.equal(x.findings[0].kind,"overlap");assert.equal(x.orderReady,false);assert.match(formatSideClearance(x),/pad:/);
    assert.equal(JSON.stringify(p),before);assert.equal(inspectSideClearance(p,{parts:{}},.2,opts).complete,false);
    assert.equal(inspectSideClearance(p,fp,.2,{allowBottom:true}).totalFindings,0);
    p.nets=[{name:"A",pins:[{ref:"R1",pin:"2"},{ref:"X1",pin:"2"}]}];assert.equal(scan().totalFindings,0);
    p.components[1].pcb.side="top";p.nets=[];assert.equal(scan().totalFindings,0);
    p.components[1].pcb.side="bottom";
    p.components.push(...[-3,3].map((y,i)=>({ref:"R"+(i+2),lcsc:"C17414",pcb:{x:0,y,rotation:0,side:"bottom"}})));
    for(const c of p.components.slice(2))opts.padPinsByRef.set(c.ref,["1","2"]);
    const from={ref:"R2",pin:"2"},to={ref:"R3",pin:"2"};
    p.nets=[{name:"TRACK",pins:[from,to]}];
    p.routes=[{id:"T1",net:"TRACK",width:.2,layer:"bottom",from,to,waypoints:[]}];
    x=scan();assert.equal(x.complete,true);assert.ok(x.findings.some(f=>[f.a,f.b].includes("pad:X1:1")&&[f.a,f.b].includes("T1:S1")));
    assert.ok(!x.findings.some(f=>[f.a,f.b].includes("pad:R2:2")&&[f.a,f.b].includes("T1:S1")));
    p.components[1].pcb.side="top";
    p.routes[0].waypoints=[{x:0,y:-1,via:{diameter:.6,drill:.3,toLayer:"inner1"}},{x:0,y:1,via:{diameter:.6,drill:.3,toLayer:"bottom"}}];
    x=scan();assert.equal(x.complete,true);assert.ok(x.findings.some(f=>f.layer==="top"&&[f.a,f.b].includes("pad:X1:1")&&[f.a,f.b].includes("T1:V2")));
  }
});

import {scanCopperClearance as scanEdgeCopper} from "../site/copper-clearance.js";

test("optional rectangular board edge checks exact copper extents on both stacks",()=>{
  const boardEdge={width:10,height:8};
  const rect={id:"pad:R1:1",net:"A",layer:"top",a:{x:4.7,y:0},rectangle:{width:1,height:.4,rotation:90}};
  const disk={id:"V1",net:"A",layer:"bottom",a:{x:0,y:-3.8},b:{x:0,y:-3.8},radius:.3};
  const track={id:"T1",net:"A",layer:"top",a:{x:-4.6,y:0},b:{x:0,y:0},radius:.2};
  for(const copperLayerCount of [2,4]){
    const opts={boardEdge,copperLayerCount},items=[rect,disk,track],before=JSON.stringify(items);
    assert.equal(scanEdgeCopper(items,.2,{copperLayerCount}).totalFindings,0);
    const x=scanEdgeCopper(items,.2,opts);
    assert.equal(x.totalFindings,2);
    assert.equal(x.complete,true);
    assert.equal(x.orderReady,false);
    assert.ok(x.findings.some(f=>f.a===rect.id&&f.b==="board-edge:right"&&Math.abs(f.gapMm-.1)<1e-9));
    assert.ok(x.findings.some(f=>f.a===disk.id&&f.b==="board-edge:bottom"&&f.gapMm<0));
    assert.equal(JSON.stringify(items),before);
    assert.equal(scanEdgeCopper(items,.2,{...opts,maxFindings:1}).findings.length,1);
    assert.equal(scanEdgeCopper(items,.2,{...opts,maxItems:1}).complete,false);
    assert.equal(scanEdgeCopper([{...rect,a:{x:4.8,y:0}}],0,opts).totalFindings,1);
    assert.throws(()=>scanEdgeCopper(items,.2,{...opts,boardEdge:{width:0,height:8}}),/Invalid rectangular board/);
  }
});
test("board edge opt-in checks actual placed RR and RC pad geometry",()=>{
  for(const schemaVersion of [1,2])for(const lcsc of ["C17414","C14663"]){
    const pads=[{pin:"1",x:0,y:0,shape:"rect",width:1,height:.4,rotation:0},{pin:"2",x:-2,y:0,shape:"circle",radius:.2,rotation:0}];
    const p={schemaVersion,board:{width:10,height:8,...(schemaVersion===2?{copperLayerCount:4}:{})},components:[{ref:"X1",lcsc,pcb:{x:4.7,y:0,rotation:0,...(schemaVersion===2?{side:"bottom"}:{})}}],nets:[],routes:[]};
    const fp={parts:{[lcsc]:{pads}}},opts={allowBottom:schemaVersion===2,padPinsByRef:new Map([["X1",["1","2"]]])};
    const before=JSON.stringify(p);
    assert.equal(inspectSideClearance(p,fp,.2,opts).totalFindings,0);
    const report=inspectSideClearance(p,fp,.2,{...opts,includeBoardEdge:true});
    assert.equal(report.complete,true);
    assert.ok(report.findings.some(f=>f.kind==="board-edge"&&f.layer===(schemaVersion===2?"bottom":"top")));
    assert.match(formatSideClearance(report),/基板端間隔不足/);
    assert.equal(inspectSideClearance(p,{parts:{}},.2,{...opts,includeBoardEdge:true}).complete,false);
    assert.equal(JSON.stringify(p),before);
  }
});

import {scanViaHoles,inspectDraftViaHoles,formatViaHoles,jlcViaReference,applyJlcViaReference} from "../site/copper-clearance.js";
test("through-via hole checks are physical, bounded, and independent of net and layer",()=>{
  const a={id:"T1:V1",x:0,y:0,drill:.2,diameter:.45,net:"A"};
  const b={id:"T1:V2",x:.4,y:0,drill:.2,diameter:.45,net:"A"};
  const c={id:"T2:V1",x:3,y:0,drill:.3,diameter:.6,net:"B"};
  const vias=[a,b,c],before=JSON.stringify(vias);
  const report=scanViaHoles(vias);
  assert.equal(report.totalFindings,5);
  assert.equal(report.viaCount,3);
  assert.equal(report.complete,true);
  assert.equal(report.orderReady,false);
  assert.equal(report.findings.filter(f=>f.kind==="drill").length,2);
  assert.equal(report.findings.filter(f=>f.kind==="annular").length,2);
  assert.equal(report.findings.filter(f=>f.kind==="hole-gap").length,1);
  assert.ok(Math.abs(report.findings.find(f=>f.kind==="hole-gap").actualMm-.2)<1e-9);
  assert.equal(scanViaHoles([c]).totalFindings,0);
  assert.equal(scanViaHoles([c,{...c,id:"V2",x:3.55}]).totalFindings,0);
  assert.equal(scanViaHoles([c,{...c,id:"V2",x:3.3}],{minGap:0}).totalFindings,1);
  assert.equal(scanViaHoles([c,{...c,id:"V2",x:3}],{minGap:0}).totalFindings,1);
  assert.equal(scanViaHoles([c,{...c,id:"V2",x:3.3,y:1}]).totalFindings,0);
  assert.equal(scanViaHoles(vias,{maxFindings:1}).findings.length,1);
  assert.equal(scanViaHoles(vias,{maxFindings:1}).totalFindings,5);
  assert.equal(scanViaHoles(vias,{maxItems:2}).complete,false);
  assert.equal(scanViaHoles(vias,{maxComparisons:0}).complete,false);
  assert.throws(()=>scanViaHoles([{...a,drill:NaN}]),/Invalid through-via/);
  assert.throws(()=>scanViaHoles([{...a,diameter:.1}]),/Invalid through-via/);
  assert.throws(()=>scanViaHoles(vias,{minGap:-1}),/Invalid reference via rule/);
  assert.throws(()=>scanViaHoles(vias,{maxItems:NaN}),/Invalid via scan limit/);
  assert.equal(JSON.stringify(vias),before);
});
test("RR/RC through-via holes counted once per physical waypoint on both stacks",()=>{
  for(const schemaVersion of [1,2])for(const lcsc of ["C17414","C14663"]){
    const explicit=schemaVersion===2;
    const pads=[{pin:"1",x:0,y:0,shape:"rect",width:1,height:.4,rotation:0},{pin:"2",x:1,y:0,shape:"circle",radius:.2,rotation:0}];
    const fp={parts:{C17414:{pads},[lcsc]:{pads}}};
    const p={schemaVersion,board:{width:10,height:8,...(explicit?{copperLayerCount:4}:{})},components:[{ref:"R1",lcsc:"C17414",pcb:{x:-3,y:0,rotation:0}},{ref:"X1",lcsc,pcb:{x:3,y:0,rotation:0}}],nets:[{name:"N",pins:[{ref:"R1",pin:"1"},{ref:"X1",pin:"1"}]}],routes:[{id:"T1",net:"N",width:.2,from:{ref:"R1",pin:"1"},to:{ref:"X1",pin:"1"},waypoints:[{x:0,y:0,via:{diameter:.45,drill:.2,...(explicit?{toLayer:"inner1"}:{})}},{x:.4,y:0,via:{diameter:.45,drill:.2,...(explicit?{toLayer:"top"}:{})}}]}]};
    const before=JSON.stringify(p),opts={allowBottom:explicit};
    const report=inspectDraftViaHoles(p,fp,opts);
    assert.equal(report.viaCount,2);
    assert.equal(report.totalFindings,5);
    assert.equal(report.complete,true);
    assert.match(formatViaHoles(report),/穴間隔不足/);
    const jlc=inspectDraftViaHoles(p,fp,{...opts,...jlcViaReference});
    assert.equal(jlc.viaCount,2);
    assert.equal(jlc.totalFindings,0);
    assert.equal(jlc.complete,true);
    assert.equal(jlc.orderReady,false);
    assert.match(formatViaHoles(jlc),/最小穴径 0.2 \/ 環幅 0.075 \/ 穴間隔 0.2/);
    assert.equal(inspectDraftViaHoles(p,{parts:{}},opts).complete,false);
    assert.match(formatViaHoles(inspectDraftViaHoles(p,{parts:{}},opts)),/検査未完了/);
    assert.equal(inspectDraftViaHoles({...p,routes:[]},fp,opts).viaCount,0);
    assert.equal(JSON.stringify(p),before);
  }
});


test("custom reference via rules are independent and do not modify the project",()=>{
  for(const schemaVersion of [1,2])for(const lcsc of ["C17414","C14663"]){
    const explicit=schemaVersion===2;
    const pads=[{pin:"1",x:0,y:0,shape:"rect",width:1,height:.4,rotation:0},{pin:"2",x:1,y:0,shape:"circle",radius:.2,rotation:0}];
    const fp={parts:{C17414:{pads},[lcsc]:{pads}}};
    const p={schemaVersion,board:{width:10,height:8,...(explicit?{copperLayerCount:4}:{})},components:[{ref:"R1",lcsc:"C17414",pcb:{x:-3,y:0,rotation:0}},{ref:"X1",lcsc,pcb:{x:3,y:0,rotation:0}}],nets:[{name:"N",pins:[{ref:"R1",pin:"1"},{ref:"X1",pin:"1"}]}],routes:[{id:"T1",net:"N",width:.2,from:{ref:"R1",pin:"1"},to:{ref:"X1",pin:"1"},waypoints:[{x:0,y:0,via:{diameter:.8,drill:.4,...(explicit?{toLayer:"inner1"}:{})}},{x:1,y:0,via:{diameter:.8,drill:.4,...(explicit?{toLayer:"top"}:{})}}]}]};
    const before=JSON.stringify(p),scan=rules=>inspectDraftViaHoles(p,fp,{allowBottom:explicit,...rules});
    assert.equal(scan({}).totalFindings,0);
    assert.deepEqual(scan({minDrill:.5}).findings.map(f=>f.kind),["drill","drill"]);
    assert.deepEqual(scan({minAnnular:.25}).findings.map(f=>f.kind),["annular","annular"]);
    assert.deepEqual(scan({minGap:.7}).findings.map(f=>f.kind),["hole-gap"]);
    assert.equal(scan({minDrill:.5,minAnnular:.25,minGap:.7}).totalFindings,5);
    assert.equal(scan({minDrill:.4,minAnnular:.2,minGap:.6}).totalFindings,0);
    assert.match(formatViaHoles(scan({minDrill:.5,minAnnular:.25,minGap:.7})),/0.5 \/ 環幅 0.25 \/ 穴間隔 0.7/);
    for(const key of ["minDrill","minAnnular","minGap"])for(const value of [NaN,-.1,5.1])assert.throws(()=>scan({[key]:value}),/Invalid reference via rule/);
    assert.equal(scan({minDrill:0,minAnnular:0,minGap:0}).orderReady,false);
    assert.equal(JSON.stringify(p),before);
  }
});

test("JLC selected reference via values are radial and not approval",()=>{
  assert.deepEqual(jlcViaReference,{minDrill:.2,minAnnular:.075,minGap:.2});
  assert.ok(Object.isFrozen(jlcViaReference));
  const fields=Object.fromEntries(Object.keys(jlcViaReference).map(key=>[key,{value:"5"}]));
  applyJlcViaReference(key=>fields[key]);
  assert.deepEqual(Object.values(fields).map(f=>f.value),["0.2","0.075","0.2"]);
  const a={id:"V1",x:0,y:0,drill:.2,diameter:.35};
  const b={...a,id:"V2",x:.4};
  assert.equal(scanViaHoles([a,b],jlcViaReference).totalFindings,0);
  assert.equal(scanViaHoles([{...a,drill:.19,diameter:.33}],jlcViaReference).totalFindings,2);
  assert.equal(scanViaHoles([a,{...b,x:.39}],jlcViaReference).totalFindings,1);
  assert.equal(scanViaHoles([a,b],jlcViaReference).orderReady,false);
  assert.equal(scanViaHoles([a,b]).totalFindings,5);
});

import {inspectDraftTrackWidths,formatTrackWidths} from "../site/copper-clearance.js";

test("manual route width reference is independent of layer, geometry and saved design",()=>{
  for(const schemaVersion of [1,2])for(const lcsc of ["C17414","C14663"]){
    const p={schemaVersion,board:{width:20,height:15,...(schemaVersion===2?{copperLayerCount:4}:{})},components:[{ref:"R1",lcsc:"C17414"},{ref:"X1",lcsc}],routes:[
      {id:"T1",net:"N",width:.15,layer:"top",waypoints:[{x:0,y:0,via:{diameter:.6,drill:.3}}]},
      {id:"T2",net:"M",width:.2,layer:schemaVersion===2?"bottom":"top"},
      {id:"T3",net:"N",width:.25}]};
    const before=JSON.stringify(p),scan=opts=>inspectDraftTrackWidths(p,opts);
    const report=scan();
    assert.equal(report.routeCount,3);
    assert.equal(report.checkedRoutes,3);
    assert.equal(report.totalFindings,1);
    assert.equal(report.findings[0].id,"T1");
    assert.equal(report.complete,true);
    assert.equal(report.orderReady,false);
    assert.match(formatTrackWidths(report),/T1 \(N\): 配線幅不足 0.150 mm/);
    assert.equal(scan({minWidth:.15}).totalFindings,0);
    assert.equal(scan({minWidth:.25}).totalFindings,2);
    assert.equal(scan({minWidth:0}).totalFindings,0);
    assert.equal(scan({minWidth:.3,maxFindings:1}).totalFindings,3);
    assert.equal(scan({minWidth:.3,maxFindings:1}).findings.length,1);
    assert.equal(scan({maxRoutes:2}).complete,false);
    assert.match(formatTrackWidths(scan({maxRoutes:2})),/検査未完了/);
    for(const minWidth of [NaN,-1,5.1])assert.throws(()=>scan({minWidth}),/Invalid reference track width/);
    const bad=inspectDraftTrackWidths({...p,routes:[...p.routes,{id:"T4",width:NaN}]});
    assert.equal(bad.complete,false);
    assert.equal(bad.unavailable,1);
    assert.equal(inspectDraftTrackWidths({...p,routes:[]}).totalFindings,0);
    assert.equal(JSON.stringify(p),before);
  }
});

import {jlcTrackReference} from "../site/copper-clearance.js";

test("JLC selected track values and scoped track spacing preserve other clearance rules",()=>{
  for(const [layers,oz,mm] of [[2,1,.10],[2,2,.16],[2,2.5,.20],[2,3.5,.25],[2,4.5,.30],[4,1,.09],[4,2,.15]]){
    assert.deepEqual(jlcTrackReference(layers,oz),{minWidth:mm,minSpacing:mm});
  }
  for(const [layers,oz] of [[4,2.5],[3,1],[2,"1"],[2,NaN]])assert.throws(()=>jlcTrackReference(layers,oz),/Unsupported/);
  for(const copperLayerCount of [2,4])for(const layer of copperLayerCount===2?["top","bottom"]:["top","inner1","inner2","bottom"]){
    const a={id:"T1",net:"N",layer,a:{x:0,y:0},b:{x:1,y:0},radius:.1,track:true};
    const b={...a,id:"T2",net:"M",a:{x:0,y:.34},b:{x:1,y:.34}};
    const items=[a,b],before=JSON.stringify(items);
    const scan=(shapes,trackClearance)=>scanEdgeCopper(shapes,.2,{copperLayerCount,trackClearance});
    assert.equal(scan(items,null).totalFindings,1);
    assert.equal(scan(items,.1).totalFindings,0);
    assert.equal(scan(items,.15).findings[0].minimumMm,.15);
    assert.equal(scan([a,{...b,track:false}],.1).totalFindings,1);
    assert.equal(scan([a,{...b,net:"N"}],.3).totalFindings,0);
    assert.equal(scan([a,{...b,a:{x:1.45,y:0},b:{x:2,y:0}}],.3).totalFindings,1);
    assert.equal(scan([a,{...b,a:{x:0,y:.2},b:{x:1,y:.2}}],0).totalFindings,1);
    assert.equal(scan(items,.1).orderReady,false);
    assert.equal(JSON.stringify(items),before);
    assert.equal(scanEdgeCopper([a],.2,{copperLayerCount,trackClearance:.05,boardEdge:{width:2.5,height:2}}).findings[0].kind,"board-edge");
    for(const value of [NaN,-1,5.1])assert.throws(()=>scan(items,value),/Invalid reference track spacing/);
  }
});


test("optional hole-to-copper check uses drill radius and separate gap on each layer",()=>{
  for(const copperLayerCount of [2,4])for(const layer of copperLayerCount===2?["top","bottom"]:["top","inner1","inner2","bottom"]){
    const hole={id:"V1:hole",net:"A",layer,a:{x:0,y:0},b:{x:0,y:0},radius:.1,hole:true};
    const via={...hole,id:"V1",radius:.2,hole:false};
    const track={id:"T2",net:"B",layer,a:{x:.45,y:-1},b:{x:.45,y:1},radius:.1,track:true};
    const pad={id:"pad:R1:1",net:"B",layer,a:{x:.45,y:0},rectangle:{width:.2,height:.4,rotation:0}};
    const items=[hole,via,track],before=JSON.stringify(items);
    const scan=(shapes,gap)=>scanEdgeCopper(shapes,.1,{copperLayerCount,holeClearance:gap});
    assert.equal(scan(items,null).totalFindings,0);
    assert.equal(scan(items,.25).totalFindings,0);
    const report=scan(items,.26);
    assert.equal(report.totalFindings,1);
    assert.equal(report.findings[0].kind,"hole-copper");
    assert.ok(Math.abs(report.findings[0].gapMm-.25)<1e-9);
    assert.equal(scan([hole,pad],.26).totalFindings,1);
    assert.equal(scan([hole,{...pad,net:"A"}],.26).totalFindings,0);
    assert.equal(scan([hole,{...pad,net:"A",unassigned:true}],.26).totalFindings,1);
    assert.equal(scan([hole,{...track,layer:layer==="top"?"bottom":"top"}],.26).totalFindings,0);
    assert.equal(scan([hole,{...hole,id:"V2:hole",net:"B"}],.26).totalFindings,0);
    assert.equal(scan([hole,{...track,a:{x:.2,y:-1},b:{x:.2,y:1}}],0).totalFindings,1);
    assert.equal(report.orderReady,false);
    assert.equal(JSON.stringify(items),before);
    assert.throws(()=>scan(items,NaN),/Invalid reference hole-to-copper/);
    assert.equal(scanEdgeCopper(items,.1,{copperLayerCount,holeClearance:.26,maxComparisons:0}).complete,false);
  }
});
test("RR/RC manual drill geometry propagates to both stack inspections",()=>{
  for(const schemaVersion of [1,2])for(const lcsc of ["C17414","C14663"]){
    const explicit=schemaVersion===2;
    const pads=[{pin:"1",x:0,y:0,shape:"rect",width:.2,height:.2,rotation:0},{pin:"2",x:0,y:2,shape:"circle",radius:.1,rotation:0}];
    const fp={parts:{C17414:{pads},[lcsc]:{pads}}};
    const p={schemaVersion,board:{width:10,height:8,...(explicit?{copperLayerCount:4}:{})},components:[{ref:"R1",lcsc:"C17414",pcb:{x:-3,y:0,rotation:0}},{ref:"X1",lcsc,pcb:{x:3,y:0,rotation:0}},{ref:"R2",lcsc:"C17414",pcb:{x:0,y:.45,rotation:0}}],nets:[{name:"N",pins:[{ref:"R1",pin:"1"},{ref:"X1",pin:"1"}]}],routes:[{id:"T1",net:"N",width:.1,from:{ref:"R1",pin:"1"},to:{ref:"X1",pin:"1"},waypoints:[{x:0,y:0,via:{diameter:.4,drill:.2,...(explicit?{toLayer:"inner1"}:{})}},{x:1,y:0,via:{diameter:.4,drill:.2,...(explicit?{toLayer:"top"}:{})}}]}]};
    const opts={allowBottom:explicit,padPinsByRef:new Map(p.components.map(c=>[c.ref,["1","2"]]))};
    const before=JSON.stringify(p);
    const base=inspectSideClearance(p,fp,.1,opts);
    const report=inspectSideClearance(p,fp,.1,{...opts,holeClearance:.26});
    assert.equal(report.complete,true);
    assert.equal(report.totalFindings,base.totalFindings+1);
    assert.ok(report.findings.some(f=>f.kind==="hole-copper"&&[f.a,f.b].includes("T1:V1:hole")&&[f.a,f.b].includes("pad:R2:1")));
    assert.match(formatSideClearance(report),/穴と銅箔の間隔不足/);
    assert.equal(inspectSideClearance(p,{parts:{}},.1,{...opts,holeClearance:.26}).complete,false);
    assert.equal(JSON.stringify(p),before);
  }
});

test("C7836 evidence, logical editing and NC/push-pull advisory without route admission",()=>{
  const evidence=JSON.parse(readFileSync(new URL("../library/candidates/sn74lvc1g17dbvr.json",import.meta.url),"utf8"));
  assert.equal(verifyDraftCatalog(catalog,evidence).verified,1);
  const part=catalog.parts.find(p=>p.lcsc==="C7836");
  assert.equal(searchDesignParts(catalog,"SN74LVC1G17DBVR","ic")[0].lcsc,"C7836");
  assert.deepEqual(documentedPinFunctions(part),{"1":"NC","2":"A","3":"GND","4":"Y","5":"VCC"});
  assert.equal(canDraftRoute(part),false);
  for(const multi of [false,true])for(const passive of ["C17414","C14663"]){
    const e=(p,x)=>multi?applyDetachedSideEdit(p,x,catalog):applyEdit(p,x,catalog);
    let p=createProject("Schmitt buffer reference");
    if(multi){p.schemaVersion=2;p.board.copperLayerCount=4}
    for(const lcsc of ["C7836","C7836",passive])p=e(p,{type:"add-component",lcsc});
    const ref=p.components[2].ref;
    const report=q=>inspectSchematicElectrical(q,catalog);
    assert.deepEqual(report(p).counts,{classified:12,unknown:0});
    assert.equal(report(p).findings.filter(f=>f.code==="unconnected-required-pin").length,6);
    for(const [name,pins] of [["NC_TEST",[["U1","1"],[ref,"1"]]],["OUTPUT",[["U1","4"],["U2","4"]]],["SUPPLY",[["U1","3"],["U1","5"]]],["INPUT",[["U1","2"],["U2","2"]]]]){
      p=e(p,{type:"add-net",name});
      for(const [ref,pin] of pins)p=e(p,{type:"assign-pin",ref,pin,name});
    }
    const before=JSON.stringify(p),findings=report(p).findings;
    assert.ok(findings.some(f=>f.code==="connected-nc-pin"&&f.net==="NC_TEST"&&f.endpoints.join()==="U1:1"));
    assert.ok(findings.some(f=>f.code==="shared-active-outputs"&&f.net==="OUTPUT"));
    assert.ok(findings.some(f=>f.code==="same-device-supply-net"&&f.net==="SUPPLY"));
    assert.ok(findings.some(f=>f.code==="input-only-net"&&f.net==="INPUT"));
    assert.equal(JSON.stringify(p),before);
    const altered=JSON.parse(JSON.stringify(catalog));
    altered.parts.find(p=>p.lcsc==="C7836").pinoutEvidence.pins["1"]="A";
    assert.deepEqual(inspectSchematicElectrical(p,altered).counts,{classified:2,unknown:10});
    assert.equal(inspectSchematicElectrical(p,altered).findings.some(f=>f.code==="connected-nc-pin"),false);
    if(!multi){
      const logical=exportLogicalNetlist(p,catalog);
      assert.deepEqual(exportLogicalNetlist(importLogicalNetlist(logical,catalog),catalog),logical);
      assert.throws(()=>e(p,{type:"add-route",from:{ref:"U1",pin:"4"},to:{ref:"U2",pin:"4"},width:.25,waypoints:[]}),/Draft-only/);
      assert.equal(inspectProject(p,catalog).orderReady,false);
    }
  }
});

import {registeredDraftChoices,enableRegisteredDraft,enableRegisteredDraftBatch,unusedRegisteredDraftIds,pruneUnusedRegisteredDrafts} from "../site/draft-workspace.js";
test("registered draft picker lists placed parts, uses the real enable gate and never grants routing",()=>{
  const p={components:[{ref:"U1",lcsc:"C7836"},{ref:"U2",lcsc:"C7836"},{ref:"U3",lcsc:"C5423"},{ref:"R1",lcsc:"C17414"},{ref:"Q1",lcsc:"C65189"}]};
  const makePads=n=>Array.from({length:n},(_,i)=>({pin:String(i+1),x:i,y:0,rotation:0,shape:"rect",width:1,height:.6}));
  const preview=n=>({source:"exact LCSC footprint resolver",geometryReviewed:false,pads:[],previewPads:makePads(n)});
  const fp={version:1,parts:{C7836:preview(5),C5423:preview(8)}};
  const before=JSON.stringify([p,fp,catalog]);
  const rows=registeredDraftChoices(catalog,p,[],fp);
  assert.deepEqual(rows.map(x=>[x.lcsc,x.refs,x.status]),[["C5423",["U3"],"available"],["C7836",["U1","U2"],"available"]]);
  assert.equal(rows.every(x=>x.reason===null),true);
  assert.equal(canDraftRoute(catalog.parts.find(x=>x.lcsc==="C7836")),false);
  assert.equal(JSON.stringify([p,fp,catalog]),before);
  const evidence=enableRegisteredDraft(catalog,p,[],fp,"C7836");
  assert.equal(registeredDraftChoices(catalog,p,evidence,fp).find(x=>x.lcsc==="C7836").status,"active");
  assert.equal(registeredDraftChoices(catalog,p,[],null).every(x=>x.status==="blocked"),true);
  const bad=structuredClone(fp);bad.parts.C7836.previewPads[1].pin="1";
  const blocked=registeredDraftChoices(catalog,p,[],bad).find(x=>x.lcsc==="C7836");
  assert.equal(blocked.status,"blocked");assert.match(blocked.reason,/Invalid reference-only/);
  assert.equal(registeredDraftChoices(catalog,{components:[]},evidence,fp).length,0);
  assert.equal(registeredDraftChoices(catalog,p,Array.from({length:16},()=>({candidate:{lcsc:"C999"}})),fp).every(x=>x.status==="blocked"),true);
  assert.equal(JSON.stringify([p,fp,catalog]),before);
});

test("registered draft batch is atomic, bounded and reference-only",()=>{
  const p={components:[{ref:"U1",lcsc:"C7836"},{ref:"U2",lcsc:"C5423"},{ref:"U3",lcsc:"C7836"}]};
  const preview=n=>({source:"exact LCSC footprint resolver",geometryReviewed:false,pads:[],previewPads:Array.from({length:n},(_,i)=>({pin:String(i+1),x:i,y:0,rotation:0,shape:"rect",width:1,height:.6}))});
  const fp={version:1,parts:{C7836:preview(5),C5423:preview(8)}}, evidence=[];
  const before=JSON.stringify([p,fp,catalog,evidence]);
  const result=enableRegisteredDraftBatch(catalog,p,evidence,fp,["C7836","C5423"]);
  assert.deepEqual(result.map(x=>x.candidate.lcsc),["C7836","C5423"]);
  assert.equal(result.every(x=>x.registeredDraft&&x.editableDraft&&!x.preview.orderReady&&!x.preview.geometryReviewed),true);
  assert.notEqual(result[0].preview.previewPads,fp.parts.C7836.previewPads);
  assert.equal(registeredDraftChoices(catalog,p,result,fp).every(x=>x.status==="active"),true);
  for(const ids of [[],["C7836","C7836"],["C7836","C999999"],["C7836",null],Array(17).fill("C7836")])
    assert.throws(()=>enableRegisteredDraftBatch(catalog,p,evidence,fp,ids));
  const bad=structuredClone(fp);bad.parts.C5423.previewPads.pop();
  assert.throws(()=>enableRegisteredDraftBatch(catalog,p,evidence,bad,["C7836","C5423"]),/Invalid reference-only/);
  const full=Array.from({length:15},(_,i)=>({candidate:{lcsc:"C"+(900000+i)}}));
  const fullBefore=JSON.stringify(full);
  assert.throws(()=>enableRegisteredDraftBatch(catalog,p,full,fp,["C7836","C5423"]),/evidence limit/);
  assert.equal(JSON.stringify(full),fullBefore);
  assert.equal(JSON.stringify([p,fp,catalog,evidence]),before);
});

test("unused registered draft cleanup preserves placed and historical evidence atomically",()=>{
  const p={components:[{ref:"U1",lcsc:"C7836"}],routes:[],zones:[{}]};
  const placed={registeredDraft:true,candidate:{lcsc:"C7836"}};
  const unused={registeredDraft:true,candidate:{lcsc:"C5423"}};
  const another={registeredDraft:true,candidate:{lcsc:"C987654"}};
  const historical={candidate:{lcsc:"C999999"}};
  const evidence=[placed,unused,historical,another];
  const before=JSON.stringify([p,evidence]);
  assert.deepEqual(unusedRegisteredDraftIds(p,evidence),["C5423","C987654"]);
  assert.deepEqual(pruneUnusedRegisteredDrafts(p,evidence,["C5423"]),[placed,historical,another]);
  assert.deepEqual(pruneUnusedRegisteredDrafts(p,evidence,["C5423","C987654"]),[placed,historical]);
  for(const ids of [[],["C7836"],["C999999"],["C5423","C5423"],["C5423","C7836"],null,["C888888"]])
    assert.throws(()=>pruneUnusedRegisteredDrafts(p,evidence,ids),/unused registered/);
  assert.equal(JSON.stringify([p,evidence]),before);
  assert.deepEqual(unusedRegisteredDraftIds({components:[]},evidence),["C7836","C5423","C987654"]);
});


test("atomic net copper removal preserves logical nets and other routes in both schemas",()=>{
  for(const multi of [false,true]){
    const apply=(p,e)=>multi?applyDetachedSideEdit(p,e,catalog):applyEdit(p,e,catalog);
    let p=createProject("atomic net removal");
    if(multi){p.schemaVersion=2;p.board.copperLayerCount=4}
    for(const lcsc of ["C17414","C17414","C14663"])p=apply(p,{type:"add-component",lcsc});
    const pin=(ref,pin)=>({ref,pin:String(pin)});
    for(const [name,pins] of [["GND",[pin("R1",1),pin("R2",1),pin("C1",1)]],["SIG",[pin("R1",2),pin("R2",2)]]]){
      p=apply(p,{type:"add-net",name});
      for(const q of pins)p=apply(p,{type:"assign-pin",name,...q});
    }
    const via=toLayer=>({diameter:.6,drill:.3,...(multi?{toLayer}:{})});
    p=apply(p,{type:"add-route",from:pin("R1",1),to:pin("R2",1),width:.2,waypoints:[{x:-2,y:0,via:via("bottom")},{x:2,y:0,via:via("top")}]});
    p=apply(p,{type:"add-route",from:pin("R2",1),to:pin("C1",1),width:.2,waypoints:[]});
    p=apply(p,{type:"add-route",from:pin("R1",2),to:pin("R2",2),width:.2,waypoints:[]});
    const before=JSON.stringify(p),removed=apply(p,{type:"remove-net-routes",name:"GND"});
    assert.deepEqual(removed,{...p,routes:[p.routes[2]]});
    assert.equal(JSON.stringify(p),before);
    assert.throws(()=>apply(removed,{type:"remove-net-routes",name:"GND"}),/Net has no routes/);
    assert.throws(()=>apply(p,{type:"remove-net-routes",name:"UNKNOWN"}),/Unknown net/);
    const transaction={version:1,baseProject:p,edits:[{type:"remove-net-routes",name:"GND"}]};
    assert.deepEqual(multi?applyDetachedSideTransaction(p,transaction,catalog):applyTransaction(p,transaction,catalog),removed);
    const history=projectHistory(projectHistory(null,"reset",p),"edit",removed);
    assert.deepEqual(projectHistory(history,"undo").current,p);
    assert.deepEqual(projectHistory(projectHistory(history,"undo"),"redo").current,removed);
  }
});

// Browser assembly input model regressions (no external dependencies).
import "./assembly-evidence-model.test.mjs";

test("explicit THT connector catalog entries support two and multiple logical pins without copper or approval",()=>{
  const base={version:1,parts:[]};
  const make=(count,id)=>({lcsc:id,manufacturer:"Synthetic",manufacturerPart:"TEST_"+count,kind:"connector",value:"TEST",package:"TEST_"+count,tier:"Extended",description:"Synthetic test only",identityChecked:"2026-12-12",assembly:"tht",pinCount:count,
    pinoutEvidence:{lcsc:id,manufacturer:"Synthetic",manufacturerPart:"TEST_"+count,package:"TEST_"+count,datasheetUrl:"https://example.invalid/drawing",orderingUrl:"https://example.invalid/ordering",reference:"Synthetic test",pins:Object.fromEntries(Array.from({length:count},(_,i)=>[String(i+1),"P"+(i+1)]))}});
  const candidates=[make(2,"C99999999991"),make(4,"C99999999992")];
  const before=JSON.stringify([base,candidates]),next=appendDraftCatalog(base,candidates);
  assert.equal(JSON.stringify([base,candidates]),before);
  assert.equal(verifyDraftCatalog(next,candidates).verified,2);
  assert.equal(searchDesignParts(next,"TEST","connector").length,2);
  for(const part of next.parts){
    assert.equal(part.assembly,"tht");assert.equal(part.designOnly,true);assert.equal(part.stock,null);
    assert.equal(part.geometryReviewed,false);assert.equal(part.datasheetReviewed,false);
    assert.equal(canDraftRoute(part),false);
    let p=createProject("Connector logical fixture");
    for(let i=0;i<2;i++)p=applyEdit(p,{type:"add-component",lcsc:part.lcsc},next);
    assert.deepEqual(p.components.map(c=>c.ref),["J1","J2"]);
    for(let i=1;i<=part.pinCount;i++){
      const pin=String(i),name="N"+i;
      p=applyEdit(p,{type:"add-net",name},next);
      for(const ref of ["J1","J2"])p=applyEdit(p,{type:"assign-pin",ref,pin,name},next);
    }
    const n=exportLogicalNetlist(p,next);
    assert.deepEqual(exportLogicalNetlist(importLogicalNetlist(n,next),next),n);
    assert.equal(n.orderReady,false);
    assert.equal(pinDisplay(part,"1"),"1 P1");
    assert.throws(()=>applyEdit(p,{type:"add-route",from:{ref:"J1",pin:"1"},to:{ref:"J2",pin:"1"},width:.25,waypoints:[]},next),/Draft-only/);
    assert.ok(inspectProject(p,next).issues.includes("Draft-only component; manufacturing unsupported: J1"));
  }
  for(const patch of [{assembly:"smd"},{kind:"ic"},{pinCount:1},{pinCount:17},{pinoutEvidence:undefined},{stock:100},{geometryReviewed:true},{pinoutEvidence:{...candidates[0].pinoutEvidence,pins:{"1":"P1"}}}])
    assert.throws(()=>appendDraftCatalog(base,[{...candidates[0],...patch}]));
  assert.throws(()=>appendDraftCatalog(base,[candidates[0],candidates[0]]),/duplicate/);
  assert.throws(()=>verifyDraftCatalog({...next,parts:next.parts.map(p=>({...p,assembly:"smd"}))},candidates),/differs/);
});

test("real JST XH catalog supports two logical connector layouts without physical approval",()=>{
  const candidates=JSON.parse(readFileSync(new URL("../library/candidates/jst-xh-tht.json",import.meta.url),"utf8"));
  assert.equal(verifyDraftCatalog(catalog,candidates).verified,2);
  for(const [id,count] of [["C158012",2],["C144395",4]]){
    const part=catalog.parts.find(p=>p.lcsc===id);
    assert.equal(part.assembly,"tht");assert.equal(part.pinCount,count);
    assert.equal(part.stock,null);assert.equal(part.geometryReviewed,false);
    assert.equal(canDraftRoute(part),false);
    assert.ok(searchDesignParts(catalog,id,"connector").some(p=>p.lcsc===id));
    let p=createProject("XH "+count+" pin test");
    p=edit(p,{type:"add-component",lcsc:id});
    p=edit(p,{type:"add-component",lcsc:"C17414"});
    p=edit(p,{type:"add-net",name:"SIGNAL"});
    p=edit(p,{type:"assign-pin",ref:"J1",pin:String(count),name:"SIGNAL"});
    p=edit(p,{type:"assign-pin",ref:"R1",pin:"1",name:"SIGNAL"});
    const exported=exportLogicalNetlist(p,catalog);
    assert.deepEqual(exportLogicalNetlist(importLogicalNetlist(exported,catalog),catalog),exported);
    assert.equal(exported.orderReady,false);
    assert.throws(()=>edit(p,{type:"add-route",from:{ref:"J1",pin:String(count)},to:{ref:"R1",pin:"1"},width:.25,waypoints:[]}),/Draft-only/);
  }
});

import {inspectCommonZonePreview,zoneContourPath} from "../site/detached-zone-preview.js";
test("common fill preview binds exact request, scope and bounded contours",()=>{
  const h="a".repeat(64),zones=["top","bottom"].map((layer,i)=>({id:"Z"+i,net:"GND",layer,bounds:{xMin:-2,yMin:-2,xMax:2,yMax:2}}));
  const doc={project:{schemaVersion:3,zones}},data={format:"pcbwb-common-zone-preview",version:1,orderReady:false,localEvidence:false,requestSha256:h,designSha256:h,filledBoardSha256:h,manifestSha256:h,zones:zones.map(({id,net,layer})=>({id,net,layer,contours:[[[0,0],[1,0],[1,1],[0,1]]]}))};
  const before=JSON.stringify([data,doc]);
  assert.equal(inspectCommonZonePreview(data,doc,h,false).length,2);
  assert.equal(zoneContourPath(data.zones[0].contours),"M0 0 L1 0 L1 -1 L0 -1 Z");
  assert.equal(inspectCommonZonePreview({...data,localEvidence:true},doc,h,true).length,2);
  for(const patch of [{requestSha256:"b".repeat(64)},{orderReady:true},{localEvidence:true},{filledBoardSha256:"invalid"},{zones:[data.zones[0],data.zones[0]]},{zones:[{...data.zones[0],layer:"bottom"},data.zones[1]]},{zones:[{...data.zones[0],contours:[[[0,0],[5,0],[0,1]]]},data.zones[1]]},{zones:[{...data.zones[0],contours:[[[0,0],[1,0],[2,0]]]},data.zones[1]]},{zones:[{...data.zones[0],contours:[Array(100001).fill([0,0])]},data.zones[1]]}])
    assert.throws(()=>inspectCommonZonePreview({...data,...patch},doc,h,false));
  assert.equal(JSON.stringify([data,doc]),before);
});

test("mixed four-layer parts tables are explicitly review-only and preserve both sides",()=>{
  const catalog={parts:[
    {lcsc:"C1",assembly:"tht",manufacturerPart:"A",value:"Connector",package:"2P"},
    {lcsc:"C2",assembly:"smd",manufacturerPart:"B",value:"10k",package:"0603"}
  ]};
  const project={schemaVersion:4,board:{copperLayerCount:4},components:[
    {ref:"J1",lcsc:"C1",pcb:{x:-2,y:1,rotation:0}},
    {ref:"R1",lcsc:"C2",pcb:{x:2,y:-1,rotation:180,side:"bottom"}}
  ]};
  const revision="a".repeat(64);
  const snapshot=JSON.stringify(project);
  const table=commonMixedFourLayerAssemblyReviewTables(project,catalog,revision);
  assert.equal(table.count,2);
  assert.ok(table.placement.includes('"180","Bottom"'));
  assert.ok(table.bom.includes('"J1","C1"'));
  assert.ok(table.placement.includes('"0","Top"'));
  assert.ok(table.bom.includes("REVIEW_ONLY_DO_NOT_ORDER"));
  for(const mutate of [
    p=>p.schemaVersion=3,p=>p.board.copperLayerCount=2,
    p=>p.components[0].pcb.side="bottom",p=>p.components.pop(),
    p=>p.components[1].ref="j1",p=>p.zones=[{}],
    p=>p.components[1].lcsc="C3",p=>p.silkscreen=[{}]
  ]){
    const bad=structuredClone(project);mutate(bad);
    assert.throws(()=>commonMixedFourLayerAssemblyReviewTables(bad,catalog,revision));
  }
  assert.equal(JSON.stringify(project),snapshot);
});


test("mixed four-layer fill preview keeps scope, evidence and exact snapshot distinct",()=>{
  const h="a".repeat(64),zones=["top","inner1","inner2","bottom"].map((layer,i)=>({id:"Z"+i,net:"GND",layer,bounds:{xMin:-2,yMin:-2,xMax:2,yMax:2}}));
  const doc={project:{schemaVersion:4,zones}},options={fourLayer:true,mixedSides:true};
  const data={format:"pcbwb-common-mixed-four-layer-zone-preview",version:1,orderReady:false,localEvidence:false,requestSha256:h,designSha256:h,filledBoardSha256:h,manifestSha256:h,zones:zones.map(({id,net,layer})=>({id,net,layer,contours:[[[0,0],[1,0],[1,1],[0,1]]]}))};
  const before=JSON.stringify([data,doc]);
  assert.equal(inspectCommonZonePreview(data,doc,h,false,options).length,4);
  assert.throws(()=>inspectCommonZonePreview(data,doc,h,false,{fourLayer:true}));
  assert.throws(()=>inspectCommonZonePreview(data,doc,h,false,{mixedSides:true}));
  assert.throws(()=>inspectCommonZonePreview({...data,localEvidence:true},doc,h,true,options));
  for(const patch of [{format:"pcbwb-common-four-layer-zone-preview"},{requestSha256:"b".repeat(64)},{orderReady:true},{zones:[]},{zones:[data.zones[0],...data.zones.slice(0,3)]},{zones:[{...data.zones[0],layer:"inner1"},...data.zones.slice(1)]},{zones:[{...data.zones[0],contours:[[[0,0],[9,0],[0,1]]]},...data.zones.slice(1)]}])
    assert.throws(()=>inspectCommonZonePreview({...data,...patch},doc,h,false,options));
  assert.equal(JSON.stringify([data,doc]),before);
});

test("mixed zoned silk preview is explicit, revision-bound and display only",()=>{
  const h="a".repeat(64),zone={id:"Z1",net:"GND",layer:"inner2",bounds:{xMin:-2,yMin:-2,xMax:2,yMax:2}};
  const doc={project:{schemaVersion:4,zones:[zone],silkscreen:[{id:"S1"}]}};
  const options={fourLayer:true,mixedSides:true,silkPreview:true};
  const data={format:"pcbwb-common-mixed-four-layer-zoned-silk-preview",version:1,orderReady:false,localEvidence:false,requestSha256:h,designSha256:h,filledBoardSha256:h,manifestSha256:h,zones:[{id:"Z1",net:"GND",layer:"inner2",contours:[[[0,0],[1,0],[1,1]]]}]};
  const before=JSON.stringify([doc,data]);
  assert.equal(inspectCommonZonePreview(data,doc,h,false,options).length,1);
  for(const opts of [{fourLayer:true,mixedSides:true},{fourLayer:true,silkPreview:true},{mixedSides:true,silkPreview:true},{...options,silkPreview:1}])
    assert.throws(()=>inspectCommonZonePreview(data,doc,h,false,opts));
  assert.throws(()=>inspectCommonZonePreview(data,{project:{...doc.project,silkscreen:[]}},h,false,options));
  assert.throws(()=>inspectCommonZonePreview({...data,localEvidence:true},doc,h,true,options));
  for(const patch of [{format:"pcbwb-common-mixed-four-layer-zone-preview"},{requestSha256:"b".repeat(64)},{orderReady:true},{zones:[]},{zones:[{...data.zones[0],contours:[[[0,0],[3,0],[1,1]]]}]}])
    assert.throws(()=>inspectCommonZonePreview({...data,...patch},doc,h,false,options));
  assert.equal(JSON.stringify([doc,data]),before);
});
