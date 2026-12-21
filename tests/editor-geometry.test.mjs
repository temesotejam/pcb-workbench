import test from "node:test";
import assert from "node:assert/strict";
import {modelToSvg,moveFromDrag,fitView,logicalLinks,schematicPinPoint,schematicLinks,insertSchematicWaypoint,sidePadContacts,sidePadRouteClearances} from "../site/editor-geometry.js";
import {createProject,applyEdit,applyDetachedSideEdit,validateDetachedSideProject,exportLogicalNetlist} from "../site/project-model.js";
const catalog={parts:[{lcsc:"C1",kind:"resistor"},{lcsc:"C2",kind:"capacitor"}]};
test("SVG y axis is reversed; drag snaps to half mm and preserves rotation",()=>{
 assert.deepEqual(modelToSvg({x:3,y:5}),{x:3,y:-5});
 assert.deepEqual(moveFromDrag({x:1,y:2,rotation:90},{x:4,y:7},{x:6.2,y:10.1}),{x:3,y:-1,rotation:90});
 assert.deepEqual(moveFromDrag({x:10000,y:-10000,rotation:0},{x:0,y:0},{x:20,y:20}),{x:10000,y:-10000,rotation:0});
});
test("graphical edit changes only the requested view and preserves net membership",()=>{
 let p=createProject();
 for(const lcsc of ["C1","C2"])p=applyEdit(p,{type:"add-component",lcsc},catalog);
 p=applyEdit(p,{type:"add-net",name:"A"},catalog);
 for(const ref of ["R1","C1"])p=applyEdit(p,{type:"assign-pin",ref,pin:"1",name:"A"},catalog);
 const pos=moveFromDrag(p.components[0].pcb,{x:0,y:0},{x:4,y:-3});
 const q=applyEdit(p,{type:"place",ref:"R1",view:"pcb",...pos},catalog);
 assert.deepEqual(q.components[0].pcb,{x:4,y:3,rotation:0});
 assert.deepEqual(q.components[0].schematic,p.components[0].schematic);
 assert.deepEqual(q.nets,p.nets);
 assert.deepEqual(logicalLinks(q),[{name:"A",from:"R1",to:"C1"}]);
 assert.equal(p.components[0].pcb.x,0);
});
test("fit includes PCB outline and outlying components; empty views stay finite",()=>{
 const p=createProject("test",100,20);
 assert.equal(fitView(p,"pcb")[2],108);
 assert.ok(fitView(p,"schematic").every(Number.isFinite));
 p.components.push({pcb:{x:200,y:-100,rotation:0}});
 const [x,y,w,h]=fitView(p,"pcb");
 assert.ok(x<=-50&&x+w>=200&&y<=-10&&y+h>=100);
});
test("ratlines are per logical net, ignore same-ref duplicates and empty nets",()=>{
 const p={components:[{ref:"R1"},{ref:"R2"},{ref:"C1"}],nets:[{name:"EMPTY",pins:[]},{name:"A",pins:[{ref:"R1"},{ref:"R1"},{ref:"R2"},{ref:"C1"}]}]};
 assert.deepEqual(logicalLinks(p),[{name:"A",from:"R1",to:"R2"},{name:"A",from:"R1",to:"C1"}]);
});

test("schematic pin anchors follow right/up model coordinates and all supported rotations",()=>{
 const expected=[{x:7,y:-5},{x:10,y:-2},{x:13,y:-5},{x:10,y:-8}];
 for(const [i,rotation] of [0,90,180,270].entries()){
  const a=schematicPinPoint({x:10,y:5,rotation},"1"),b=schematicPinPoint({x:10,y:5,rotation},"2");
  assert.deepEqual(a,expected[i]);assert.equal(a.x+b.x,20);assert.equal(a.y+b.y,-10);
 }
});
test("two-pin graphical connection creates a net, extends it and refuses implicit merges atomically",()=>{
 let p=createProject();
 for(const lcsc of ["C1","C2","C1"])p=applyEdit(p,{type:"add-component",lcsc},catalog);
 const a={ref:"R1",pin:"1"},b={ref:"C1",pin:"2"},c={ref:"R2",pin:"1"},d={ref:"R1",pin:"2"};
 const connect=(p,from,to)=>applyEdit(p,{type:"connect-pins",from,to},catalog);
 const q=connect(p,a,b);
 assert.deepEqual(p.nets,[]);
 assert.deepEqual(q.nets,[{name:"Net_1",pins:[a,b]}]);
 assert.deepEqual(connect(q,b,a),q);
 const extended=connect(q,b,c);
 assert.deepEqual(extended.nets[0].pins,[a,b,c]);
 assert.deepEqual(schematicLinks(extended),[{name:"Net_1",from:a,to:b},{name:"Net_1",from:a,to:c}]);
 let conflict=applyEdit(extended,{type:"add-net",name:"GND"},catalog);
 conflict=applyEdit(conflict,{type:"assign-pin",...d,name:"GND"},catalog);
 const snapshot=JSON.stringify(conflict);
 assert.throws(()=>connect(conflict,a,d),/different nets/);
 assert.throws(()=>connect(conflict,a,a),/different pins/);
 assert.throws(()=>connect(conflict,a,{ref:"missing",pin:"1"}),/Unknown/);
 assert.equal(JSON.stringify(conflict),snapshot);
});
test("logical links retain separate pin endpoints on the same component",()=>{
 const p={components:[{ref:"R1"}],nets:[{name:"A",pins:[{ref:"R1",pin:"1"},{ref:"R1",pin:"2"}]}]};
 assert.equal(schematicLinks(p).length,1);
 assert.notDeepEqual(schematicLinks(p)[0].from,schematicLinks(p)[0].to);
});

test("three numbered schematic pins rotate with their exact visual anchors",()=>{
  const pins=["1","2","3"],pos={x:10,y:5,rotation:0};
  assert.deepEqual(schematicPinPoint(pos,"1",pins),{x:5,y:-5.75});
  assert.deepEqual(schematicPinPoint(pos,"2",pins),{x:5,y:-4.25});
  assert.deepEqual(schematicPinPoint(pos,"3",pins),{x:15,y:-5});
  assert.deepEqual(schematicPinPoint({...pos,rotation:90},"1",pins),{x:9.25,y:0});
  assert.throws(()=>schematicPinPoint(pos,"4",pins),/Unknown/);
});


// Layout-only geometry must not mutate PCB placement or infer junctions.
for(const other of ["C1","C2"])test("explicit schematic wire layout "+other+" round-trip, guards and partial links",()=>{
  let p=createProject();
  for(const lcsc of ["C1",other,"C1"])p=applyEdit(p,{type:"add-component",lcsc},catalog);
  const a={ref:"R1",pin:"1"},b={ref:other==="C1"?"R2":"C1",pin:"2"},c={ref:other==="C1"?"R3":"R2",pin:"1"};
  const waypoints=[{x:20,y:30},{x:25,y:30}];
  const connect=(p,from,to,waypoints)=>applyEdit(p,{type:"connect-pins",from,to,...(waypoints===undefined?{}:{waypoints})},catalog);
  const q=connect(p,a,b,waypoints);
  assert.deepEqual(p.nets,[]);
  assert.deepEqual(q.components,p.components);
  assert.deepEqual(q.nets[0].schematicWires,[{id:"W1",from:a,to:b,waypoints}]);
  assert.deepEqual(schematicLinks(q),[{name:"Net_1",from:a,to:b,wireId:"W1",waypoints}]);
  const extent=fitView(q,"schematic");
  assert.ok(extent[1]<=-30&&extent[0]+extent[2]>=25);
  const extended=connect(q,b,c,undefined);
  assert.equal(schematicLinks(extended).length,2);
  assert.equal(schematicLinks(extended)[1].wireId,undefined);
  const complete=connect(extended,b,c,[{x:30,y:0}]);
  assert.equal(schematicLinks(complete).length,2);
  assert.ok(schematicLinks(complete).every(l=>l.wireId));
  assert.deepEqual(JSON.parse(JSON.stringify(complete)),complete);
  assert.throws(()=>connect(q,b,a,waypoints),/already exists/);
  assert.throws(()=>connect(p,a,b,[{x:Infinity,y:0}]),/coordinate/);
  assert.throws(()=>connect(p,a,b,[{x:1,y:1},{x:1,y:1}]),/Repeated/);
  assert.throws(()=>applyEdit(q,{type:"assign-pin",...a,name:null},catalog),/endpoints/);
  assert.throws(()=>applyEdit(q,{type:"remove-net",name:"Net_1"},catalog),/wire layouts/);
  assert.throws(()=>applyEdit(q,{type:"remove-component",ref:a.ref},catalog),/endpoints/);
  const renamed=applyEdit(q,{type:"rename-component",ref:"R1",newRef:"R99"},catalog);
  assert.equal(renamed.nets[0].schematicWires[0].from.ref,"R99");
  let merged=applyEdit(q,{type:"add-net",name:"GND"},catalog);
  merged=applyEdit(merged,{type:"merge-net",name:"Net_1",target:"GND"},catalog);
  assert.equal(schematicLinks(merged)[0].name,"GND");
  assert.deepEqual(merged.nets[0].schematicWires,q.nets[0].schematicWires);
  const removed=applyEdit(q,{type:"remove-schematic-wire",id:"W1"},catalog);
  assert.deepEqual(removed.nets,[{name:"Net_1",pins:[a,b]}]);
  assert.deepEqual(schematicLinks(removed),[{name:"Net_1",from:a,to:b}]);
});

test("four-layer explicit schematic paths preserve routes and omit only layout from logical export",()=>{
  let p=createProject();
  for(const lcsc of ["C1","C2"])p=applyEdit(p,{type:"add-component",lcsc},catalog);
  const a={ref:"R1",pin:"1"},b={ref:"C1",pin:"1"};
  p=applyEdit(p,{type:"connect-pins",from:a,to:b},catalog);
  const q=applyEdit(p,{type:"connect-pins",from:a,to:b,waypoints:[{x:0,y:9}]},catalog);
  assert.deepEqual(exportLogicalNetlist(q,catalog),exportLogicalNetlist(p,catalog));
  const v2={...p,schemaVersion:2,board:{...p.board,copperLayerCount:4}};
  const routed=applyDetachedSideEdit(v2,{type:"add-route",from:a,to:b,width:.25,waypoints:[]},catalog);
  const drawn=applyDetachedSideEdit(routed,{type:"connect-pins",from:a,to:b,waypoints:[{x:0,y:9}]},catalog);
  assert.deepEqual(drawn.routes,routed.routes);
  assert.deepEqual(drawn.components,routed.components);
  assert.deepEqual(validateDetachedSideProject(JSON.parse(JSON.stringify(drawn)),catalog),drawn);
  const bad=JSON.parse(JSON.stringify(drawn));
  bad.nets[0].schematicWires[0].to.pin="2";
  assert.throws(()=>validateDetachedSideProject(bad,catalog),/endpoints/);
  assert.deepEqual(applyDetachedSideEdit(drawn,{type:"remove-schematic-wire",id:"W1"},catalog),routed);
});

for(const other of ["C1","C2"])for(const v2 of [false,true])test("edit schematic waypoints "+other+" v2="+v2,()=>{
  let p=createProject();
  for(const lcsc of ["C1",other])p=applyEdit(p,{type:"add-component",lcsc},catalog);
  const a={ref:"R1",pin:"1"},b={ref:other==="C1"?"R2":"C1",pin:"2"};
  p=applyEdit(p,{type:"connect-pins",from:a,to:b,waypoints:[{x:0,y:7},{x:3,y:7}]},catalog);
  if(v2){
    p={...p,schemaVersion:2,board:{...p.board,copperLayerCount:4}};
    p=applyDetachedSideEdit(p,{type:"add-route",from:a,to:b,width:.25,waypoints:[]},catalog);
  }
  const edit=(p,id,waypoints)=>(v2?applyDetachedSideEdit:applyEdit)(p,{type:"update-schematic-wire",id,waypoints},catalog);
  const before=JSON.stringify(p),points=[{x:.5,y:7},{x:3,y:9}];
  const q=edit(p,"W1",points);
  assert.equal(JSON.stringify(p),before);
  assert.deepEqual(q.components,p.components);
  assert.deepEqual(q.routes,p.routes);
  assert.deepEqual(q.nets[0].pins,p.nets[0].pins);
  assert.deepEqual(q.nets[0].schematicWires[0],{id:"W1",from:a,to:b,waypoints:points});
  points[0].x=100;
  assert.equal(q.nets[0].schematicWires[0].waypoints[0].x,.5);
  assert.deepEqual(edit(q,"W1",[]).nets[0].schematicWires[0],{id:"W1",from:a,to:b,waypoints:[]});
  assert.throws(()=>edit(q,"W9",[]),/Unknown schematic wire/);
  assert.throws(()=>edit(q,"W1",null),/waypoints/);
  assert.throws(()=>edit(q,"W1",[{x:10001,y:0}]),/coordinate/);
  assert.throws(()=>edit(q,"W1",[{x:0,y:0},{x:0,y:0}]),/Repeated/);
  assert.deepEqual(JSON.parse(JSON.stringify(q)),q);
});

test("insert schematic waypoint projects onto the selected segment without changing its shape",()=>{
  const a={x:0,y:0},b={x:6,y:0},p=[{x:2,y:2},{x:4,y:2}];
  assert.deepEqual(insertSchematicWaypoint(a,[],b,{x:3,y:.1}),{index:0,waypoints:[{x:3,y:0}]});
  assert.deepEqual(insertSchematicWaypoint(a,p,b,{x:3,y:-2.1}),{index:1,waypoints:[p[0],{x:3,y:2},p[1]]});
  assert.deepEqual(insertSchematicWaypoint(a,p,b,{x:1,y:-1}),{index:0,waypoints:[{x:1,y:1},...p]});
  assert.deepEqual(insertSchematicWaypoint(a,p,b,{x:5,y:-1}),{index:2,waypoints:[...p,{x:5,y:1}]});
  assert.equal(insertSchematicWaypoint(a,p,b,{x:2,y:-2}),null);
  assert.equal(insertSchematicWaypoint(a,[],b,{x:.1,y:0}),null);
  assert.equal(insertSchematicWaypoint(a,[],a,a),null);
  assert.equal(insertSchematicWaypoint(a,Array(100).fill(a),b,{x:3,y:0}),null);
  assert.equal(insertSchematicWaypoint(a,p,b,{x:NaN,y:0}),null);
  assert.equal(insertSchematicWaypoint({x:10001,y:0},[],{x:10003,y:0},{x:10002,y:0}),null);
  const result=insertSchematicWaypoint(a,p,b,{x:3,y:-2});
  result.waypoints[0].x=9;
  assert.deepEqual(p,[{x:2,y:2},{x:4,y:2}]);
});
for(const other of ["C1","C2"])for(const v2 of [false,true])test("insert waypoint preserves model topology "+other+" v2="+v2,()=>{
  let p=createProject();
  for(const lcsc of ["C1",other])p=applyEdit(p,{type:"add-component",lcsc},catalog);
  const a={ref:"R1",pin:"1"},b={ref:other==="C1"?"R2":"C1",pin:"2"};
  p=applyEdit(p,{type:"connect-pins",from:a,to:b,waypoints:[{x:0,y:7},{x:4,y:7}]},catalog);
  if(v2){
    p={...p,schemaVersion:2,board:{...p.board,copperLayerCount:4}};
    p=applyDetachedSideEdit(p,{type:"add-route",from:a,to:b,width:.25,waypoints:[]},catalog);
  }
  const w=p.nets[0].schematicWires[0],end=pin=>schematicPinPoint(p.components.find(c=>c.ref===pin.ref).schematic,pin.pin);
  const added=insertSchematicWaypoint(end(a),w.waypoints,end(b),{x:2,y:-7});
  assert.equal(added.index,1);
  const before=JSON.stringify(p);
  const q=(v2?applyDetachedSideEdit:applyEdit)(p,{type:"update-schematic-wire",id:w.id,waypoints:added.waypoints},catalog);
  assert.deepEqual(q.nets[0].schematicWires[0].waypoints,[{x:0,y:7},{x:2,y:7},{x:4,y:7}]);
  assert.deepEqual(q.components,p.components);
  assert.deepEqual(q.routes,p.routes);
  assert.deepEqual(q.nets[0].pins,p.nets[0].pins);
  assert.equal(JSON.stringify(p),before);
});

for(const other of ["C1","C2"])for(const v2 of [false,true])test("explicit pin net labels "+other+" v2="+v2,()=>{
  let p=createProject();
  for(const lcsc of ["C1",other,"C1"])p=applyEdit(p,{type:"add-component",lcsc},catalog);
  if(v2)p={...p,schemaVersion:2,board:{...p.board,copperLayerCount:4}};
  const apply=(p,e)=>(v2?applyDetachedSideEdit:applyEdit)(p,e,catalog);
  const a={ref:"R1",pin:"1"},b={ref:other==="C1"?"R2":"C1",pin:"2"},c={ref:other==="C1"?"R3":"R2",pin:"1"};
  const set=(p,pin,name)=>apply(p,{type:"set-schematic-label",...pin,name});
  const before=JSON.stringify(p),q=set(set(p,a,"SIGNAL"),b,"SIGNAL");
  assert.equal(JSON.stringify(p),before);
  assert.deepEqual(q.nets,[{name:"SIGNAL",pins:[a,b],schematicLabels:[a,b]}]);
  assert.deepEqual(schematicLinks(q),[]);
  assert.deepEqual(set(q,a,"SIGNAL"),q);
  assert.throws(()=>set(q,a,"OTHER"),/different net/);
  assert.throws(()=>set(q,c,"bad name"),/Invalid net name/);
  assert.throws(()=>set(q,{ref:"R99",pin:"1"},"SIGNAL"),/Unknown/);
  assert.throws(()=>apply(q,{type:"assign-pin",...a,name:null}),/label/);
  assert.throws(()=>apply(q,{type:"remove-component",ref:a.ref}),/label/);
  assert.throws(()=>apply(q,{type:"remove-net",name:"SIGNAL"}),/labels/);
  const r=apply(q,{type:"connect-pins",from:b,to:c,waypoints:[{x:4,y:7}]});
  assert.equal(schematicLinks(r).length,1);
  assert.equal(schematicLinks(r)[0].wireId,"W1");
  const routed=v2?apply(r,{type:"add-route",from:a,to:b,width:.25,waypoints:[]}):r;
  const removed=apply(routed,{type:"remove-schematic-label",...a});
  assert.deepEqual(removed.nets[0].pins,routed.nets[0].pins);
  assert.deepEqual(removed.routes,routed.routes);
  assert.equal(schematicLinks(removed).length,2);
  assert.deepEqual(removed.components,routed.components);
  const renamed=apply(q,{type:"rename-component",ref:a.ref,newRef:"R99"});
  assert.equal(renamed.nets[0].schematicLabels[0].ref,"R99");
  const renamedNet=apply(renamed,{type:"rename-net",name:"SIGNAL",newName:"VCC"});
  assert.equal(renamedNet.nets[0].name,"VCC");
  assert.deepEqual(renamedNet.nets[0].schematicLabels,renamed.nets[0].schematicLabels);
  let merged=apply(q,{type:"add-net",name:"VCC"});
  merged=set(merged,c,"VCC");
  merged=apply(merged,{type:"merge-net",name:"SIGNAL",target:"VCC"});
  assert.equal(merged.nets[0].schematicLabels.length,3);
  assert.equal(schematicLinks(merged).length,0);
  assert.deepEqual(JSON.parse(JSON.stringify(merged)),merged);
  const invalid=JSON.parse(JSON.stringify(q));
  invalid.nets[0].schematicLabels.push(a);
  assert.throws(()=>apply(invalid,{type:"rename",name:"test"}),/label/);
  invalid.nets[0].schematicLabels=[{ref:[a.ref],pin:a.pin}];
  assert.throws(()=>apply(invalid,{type:"rename",name:"test"}),/label/);
  if(!v2)assert.deepEqual(exportLogicalNetlist(q,catalog),exportLogicalNetlist(apply(apply(q,{type:"remove-schematic-label",...a}),{type:"remove-schematic-label",...b}),catalog));
});


for(const other of ["C1","C2"])for(const v2 of [false,true])test("explicit branch junction "+other+" v2="+v2,()=>{
  let p=createProject();
  for(const lcsc of ["C1",other,"C1","C1"])p=applyEdit(p,{type:"add-component",lcsc},catalog);
  if(v2)p={...p,schemaVersion:2,board:{...p.board,copperLayerCount:4}};
  const apply=(p,e)=>(v2?applyDetachedSideEdit:applyEdit)(p,e,catalog);
  const a={ref:"R1",pin:"1"},b={ref:other==="C1"?"R2":"C1",pin:"2"},c={ref:other==="C1"?"R3":"R2",pin:"1"},d={ref:other==="C1"?"R4":"R3",pin:"1"};
  p=apply(p,{type:"place",ref:b.ref,view:"schematic",x:14,y:0,rotation:0});
  p=apply(p,{type:"connect-pins",from:a,to:b,waypoints:[{x:0,y:4},{x:10,y:4}]});
  if(v2)p=apply(p,{type:"add-route",from:a,to:b,width:.25,waypoints:[]});
  const snapshot=JSON.stringify(p),branch={type:"branch-schematic-wire",...c,id:"W1",cursor:{x:5,y:-4},waypoints:[{x:5,y:8}]};
  const q=apply(p,branch);
  assert.equal(JSON.stringify(p),snapshot);
  assert.deepEqual(q.nets[0].schematicJunctions,[{id:"J1",x:5,y:4}]);
  assert.deepEqual(q.nets[0].schematicWires,[{id:"W1",from:a,to:{junction:"J1"},waypoints:[{x:0,y:4}]},{id:"W2",from:{junction:"J1"},to:b,waypoints:[{x:10,y:4}]},{id:"W3",from:c,to:{junction:"J1"},waypoints:[{x:5,y:8}]}]);
  assert.deepEqual(q.nets[0].pins,[a,b,c]);
  assert.deepEqual(q.routes,p.routes);
  assert.deepEqual(q.components,p.components);
  assert.equal(schematicLinks(q).length,3);
  assert.ok(schematicLinks(q).every(l=>l.wireId));
  assert.throws(()=>apply(p,{...branch,cursor:{x:5,y:-20}}),/not on|interior/);
  assert.throws(()=>apply(p,{...branch,...a}),/endpoints/);
  let conflict=apply(p,{type:"set-schematic-label",...c,name:"OTHER"});
  assert.throws(()=>apply(conflict,branch),/different net/);
  const extended=apply(q,{type:"connect-schematic-junction",...d,id:"J1",waypoints:[]});
  assert.equal(schematicLinks(extended).length,4);
  assert.throws(()=>apply(extended,{type:"connect-schematic-junction",...d,id:"J1",waypoints:[]}),/already exists/);
  const renamed=apply(q,{type:"rename-component",ref:a.ref,newRef:"R99"});
  assert.equal(renamed.nets[0].schematicWires[0].from.ref,"R99");
  let cleaned=q;
  for(const id of ["W1","W2","W3"])cleaned=apply(cleaned,{type:"remove-schematic-wire",id});
  assert.equal(cleaned.nets[0].schematicJunctions,undefined);
  assert.deepEqual(cleaned.nets[0].pins,q.nets[0].pins);
  assert.deepEqual(cleaned.routes,q.routes);
  const invalid=JSON.parse(JSON.stringify(q));
  invalid.nets[0].schematicWires[0].to.junction="J99";
  assert.throws(()=>apply(invalid,{type:"rename",name:"bad"}),/endpoints/);
  const orphan=JSON.parse(JSON.stringify(q));
  orphan.nets[0].schematicJunctions.push({id:"J2",x:2,y:2});
  assert.throws(()=>apply(orphan,{type:"rename",name:"bad"}),/Unused/);
  assert.deepEqual(apply(JSON.parse(JSON.stringify(q)),{type:"rename",name:q.name}),q);
  if(!v2)assert.deepEqual(exportLogicalNetlist(q,catalog),exportLogicalNetlist(cleaned,catalog));
});

for(const other of ["C1","C2"])for(const v2 of [false,true])test("junction movement preserves connectivity "+other+" v2="+v2,()=>{
  let p=createProject();
  for(const lcsc of ["C1",other,"C1","C1"])p=applyEdit(p,{type:"add-component",lcsc},catalog);
  if(v2)p={...p,schemaVersion:2,board:{...p.board,copperLayerCount:4}};
  const apply=(p,e)=>(v2?applyDetachedSideEdit:applyEdit)(p,e,catalog);
  const a={ref:"R1",pin:"1"},b={ref:other==="C1"?"R2":"C1",pin:"2"},c={ref:other==="C1"?"R3":"R2",pin:"1"},d={ref:other==="C1"?"R4":"R3",pin:"1"};
  p=apply(p,{type:"place",ref:b.ref,view:"schematic",x:14,y:0,rotation:0});
  p=apply(p,{type:"connect-pins",from:a,to:b,waypoints:[{x:0,y:4},{x:10,y:4}]});
  if(v2)p=apply(p,{type:"add-route",from:a,to:b,width:.25,waypoints:[]});
  p=apply(p,{type:"branch-schematic-wire",...c,id:"W1",cursor:{x:5,y:-4},waypoints:[{x:5,y:8}]});
  p=apply(p,{type:"connect-schematic-junction",...d,id:"J1",waypoints:[]});
  const before=JSON.stringify(p),edit={type:"move-schematic-junction",id:"J1",x:7.5,y:-3};
  const q=apply(p,edit);
  const expected=JSON.parse(before);expected.nets[0].schematicJunctions[0]={id:"J1",x:7.5,y:-3};
  assert.deepEqual(q,expected);
  assert.equal(JSON.stringify(p),before);
  assert.deepEqual(schematicLinks(q),schematicLinks(p));
  assert.deepEqual(apply(JSON.parse(JSON.stringify(q)),edit),q);
  assert.deepEqual(apply(q,{...edit,x:5,y:4}),p);
  for(const bad of [{id:"J99"},{x:NaN},{y:Infinity},{x:"7"},{y:10001},{x:null}])
    assert.throws(()=>apply(p,{...edit,...bad}),/Unknown schematic junction|Invalid schematic junction position/);
  assert.equal(JSON.stringify(p),before);
  if(!v2)assert.deepEqual(exportLogicalNetlist(q,catalog),exportLogicalNetlist(p,catalog));
});


// Existing vertices become shared endpoints, without changing either half's path.
for(const other of ["C1","C2"])for(const v2 of [false,true])for(const index of [0,1,2])test("branch at explicit waypoint "+other+" v2="+v2+" index="+index,()=>{
  let p=createProject();
  for(const lcsc of ["C1",other,"C1"])p=applyEdit(p,{type:"add-component",lcsc},catalog);
  if(v2)p={...p,schemaVersion:2,board:{...p.board,copperLayerCount:4}};
  const apply=(p,e)=>(v2?applyDetachedSideEdit:applyEdit)(p,e,catalog);
  const a={ref:"R1",pin:"1"},b={ref:other==="C1"?"R2":"C1",pin:"2"},c={ref:other==="C1"?"R3":"R2",pin:"1"};
  p=apply(p,{type:"place",ref:b.ref,view:"schematic",x:14,y:0,rotation:0});
  const points=[{x:0,y:4},{x:5.125,y:4.25},{x:10,y:4}];
  p=apply(p,{type:"connect-pins",from:a,to:b,waypoints:points});
  if(v2)p=apply(p,{type:"add-route",from:a,to:b,width:.25,waypoints:[]});
  const before=JSON.stringify(p),branch={type:"branch-schematic-wire",...c,id:"W1",waypointIndex:index,waypoints:[{x:5,y:8}]};
  const q=apply(p,branch);
  assert.deepEqual(q.nets[0].schematicJunctions,[{id:"J1",...points[index]}]);
  assert.deepEqual(q.nets[0].schematicWires,[{id:"W1",from:a,to:{junction:"J1"},waypoints:points.slice(0,index)},{id:"W2",from:{junction:"J1"},to:b,waypoints:points.slice(index+1)},{id:"W3",from:c,to:{junction:"J1"},waypoints:branch.waypoints}]);
  assert.deepEqual(q.nets[0].pins,[a,b,c]);
  assert.deepEqual(q.components,p.components);
  assert.deepEqual(q.routes,p.routes);
  assert.equal(JSON.stringify(p),before);
  assert.deepEqual(apply(JSON.parse(JSON.stringify(q)),{type:"rename",name:q.name}),q);
  for(const bad of [-1,3,1.5,"1",null,NaN])assert.throws(()=>apply(p,{...branch,waypointIndex:bad}),/waypoint index/);
  assert.throws(()=>apply(p,{...branch,cursor:{x:0,y:-4}}),/not both/);
  assert.throws(()=>apply(p,{...branch,...a}),/endpoints/);
  const conflict=apply(p,{type:"set-schematic-label",...c,name:"OTHER"});
  assert.throws(()=>apply(conflict,branch),/different net/);
  assert.equal(JSON.stringify(p),before);
});

for(const other of ["C1","C2"])for(const v2 of [false,true])test("explicit electrical pin disconnect "+other+" v2="+v2,()=>{
  let p=createProject();
  for(const lcsc of ["C1",other,"C1","C1"])p=applyEdit(p,{type:"add-component",lcsc},catalog);
  if(v2)p={...p,schemaVersion:2,board:{...p.board,copperLayerCount:4}};
  const apply=(p,e)=>(v2?applyDetachedSideEdit:applyEdit)(p,e,catalog);
  const a={ref:"R1",pin:"1"},b={ref:other==="C1"?"R2":"C1",pin:"2"},c={ref:other==="C1"?"R3":"R2",pin:"1"},d={ref:other==="C1"?"R4":"R3",pin:"1"};
  p=apply(p,{type:"connect-pins",from:a,to:b,waypoints:[{x:0,y:4},{x:10,y:4}]});
  p=apply(p,{type:"branch-schematic-wire",...c,id:"W1",waypointIndex:0,waypoints:[]});
  p=apply(p,{type:"connect-pins",from:c,to:d,waypoints:[]});
  p=apply(p,{type:"set-schematic-label",...c,name:p.nets[0].name});
  p=apply(p,{type:"set-schematic-label",...a,name:p.nets[0].name});
  p=apply(p,{type:"add-route",from:a,to:b,width:.25,waypoints:[]});
  const before=JSON.stringify(p),edit={type:"disconnect-schematic-pin",...c};
  const q=apply(p,edit);
  assert.equal(JSON.stringify(p),before);
  assert.deepEqual(q.nets[0].pins,[a,b,d]);
  assert.deepEqual(q.nets[0].schematicLabels,[a]);
  assert.deepEqual(q.nets[0].schematicWires,p.nets[0].schematicWires.slice(0,2));
  assert.deepEqual(q.nets[0].schematicJunctions,p.nets[0].schematicJunctions);
  assert.deepEqual(q.routes,p.routes);
  assert.deepEqual(q.components,p.components);
  assert.deepEqual(apply(JSON.parse(JSON.stringify(q)),{type:"rename",name:q.name}),q);
  assert.throws(()=>apply(q,edit),/not assigned/);
  assert.throws(()=>apply(p,{type:"disconnect-schematic-pin",...a}),/attached PCB routes/);
  assert.throws(()=>apply(p,{...edit,ref:"R999"}),/Unknown component pin/);
  const zoned=apply(p,{type:"add-zone",net:p.nets[0].name,layer:"top",clearance:.2,bounds:{xMin:-5,xMax:5,yMin:-5,yMax:5}});
  const zoneBefore=JSON.stringify(zoned);
  assert.throws(()=>apply(zoned,edit),/copper zones/);
  assert.equal(JSON.stringify(zoned),zoneBefore);
  let cleared=apply(q,{type:"remove-route",id:"T1"});
  cleared=apply(cleared,{type:"disconnect-schematic-pin",...a});
  cleared=apply(cleared,{type:"disconnect-schematic-pin",...b});
  assert.deepEqual(cleared.nets[0].pins,[d]);
  assert.equal(cleared.nets[0].schematicJunctions,undefined);
  assert.equal(cleared.nets[0].schematicWires,undefined);
  assert.equal(cleared.nets[0].schematicLabels,undefined);
  if(!v2)assert.equal(exportLogicalNetlist(q,catalog).components.find(x=>x.ref===c.ref).pins.find(x=>x.pin===c.pin).net,null);
});

test("side-aware pad contacts: cardinal rectangles and plated outer envelopes",()=>{
  const rect=(ref,x=0,y=0,layer="top",rotation=0)=>({ref,pin:"1",shape:"rect",width:2,height:1,x,y,layer,rotation});
  const circle=(ref,x=0,y=0)=>({ref,pin:"1",shape:"circle",radius:1,drill:.5,x,y});
  for(const [pads,total,incomplete] of [
    [[rect("A"),rect("B",2)],1,false],
    [[rect("A"),rect("B",2.001)],0,false],
    [[rect("A"),rect("B",0,0,"bottom")],0,false],
    [[rect("A"),rect("A")],0,false],
    [[rect("A",0,0,"top",90),rect("B",1.6)],0,false],
    [[rect("A",0,0,"top",90),rect("B",1.5)],1,false],
    [[circle("A"),rect("B",1.9,0,"bottom")],1,false],
    [[circle("A"),rect("B",1.9,1.4,"bottom")],0,false],
    [[circle("A"),circle("B",2)],1,false],
    [[circle("A"),circle("B",2.001)],0,false],
    [[rect("A"),{...rect("B"),rotation:45}],0,true],
  ]){
    const snapshot=JSON.stringify(pads),result=sidePadContacts(pads);
    assert.equal(result.total,total);assert.equal(result.incomplete,incomplete);
    assert.equal(JSON.stringify(pads),snapshot);
  }
  assert.equal(sidePadContacts([rect("A"),rect("B")],{pairLimit:0}).incomplete,true);
  const capped=sidePadContacts([rect("A"),rect("B"),rect("C")],{reportLimit:1});
  assert.equal(capped.total,3);assert.deepEqual(capped.contacts,[{a:"A:1",b:"B:1"}]);
  assert.equal(capped.incomplete,false);
});

test("side-aware reference clearance: exact outer distance, layers and net identity",()=>{
  const rect=(ref,x=0,y=0,layer="top",pin="1",rotation=0)=>({ref,pin,shape:"rect",width:2,height:1,x,y,layer,rotation});
  const circle=(ref,x=0,y=0)=>({ref,pin:"1",shape:"circle",radius:1,drill:.5,x,y});
  const scan=(pads,opts={})=>sidePadContacts(pads,{clearance:.2,...opts});
  const same=new Map([["A:1","N"],["B:1","N"]]),different=new Map([["A:1","N"],["B:1","M"]]);
  assert.equal(scan([rect("A"),rect("B",2.1)],{netByPin:different}).clearanceTotal,1);
  assert.equal(scan([rect("A"),rect("B",2.1)],{netByPin:same}).clearanceTotal,0);
  assert.equal(scan([rect("A"),rect("B",2.2)]).clearanceTotal,0);
  assert.equal(scan([rect("A"),rect("B",2.15,1.15)]).clearanceTotal,0);
  assert.equal(scan([rect("A"),rect("B",2.1,1.1)]).clearanceTotal,1);
  assert.equal(scan([rect("A"),rect("B",0,0,"bottom")]).clearanceTotal,0);
  assert.equal(scan([rect("A"),rect("A",2.1,0,"top","2")]).clearanceTotal,1);
  assert.equal(scan([rect("A",0,0,"top","1",90),rect("B",1.6)]).clearanceTotal,1);
  assert.equal(scan([circle("A"),rect("B",2.1,0,"bottom")]).clearanceTotal,1);
  assert.equal(scan([circle("A"),circle("B",2.1)]).clearanceTotal,1);
  assert.equal(scan([rect("A"),rect("B",1.9)],{netByPin:same}).total,1);
  assert.equal(scan([rect("A"),rect("B",1.9)],{netByPin:same}).clearanceTotal,0);
  const p=[rect("A"),rect("B",2.1)],snapshot=JSON.stringify(p),result=scan(p);
  assert.ok(Math.abs(result.clearances[0].gap-.1)<1e-9);
  assert.equal(JSON.stringify(p),snapshot);
  assert.equal(scan(p,{pairLimit:0}).incomplete,true);
  assert.equal(scan(p,{reportLimit:0}).clearanceTotal,1);
  assert.equal(scan(p,{reportLimit:0}).clearances.length,0);
  assert.equal(scan([rect("A"),rect("B",0,0,"top","1",45)]).incomplete,true);
  assert.equal(scan(p,{clearance:0}).clearances,undefined);
  assert.throws(()=>scan(p,{clearance:NaN}));
  assert.throws(()=>scan(p,{clearance:6}));
});

test("pad to routed copper advisory: capsule distance, layers, nets and bounds",()=>{
  const rect={ref:"R1",pin:"1",shape:"rect",x:0,y:0,width:2,height:1,rotation:0,layer:"top"};
  const circle={ref:"J1",pin:"1",shape:"circle",x:0,y:0,radius:1,drill:.5};
  const track=(a,b,layer="top",net="M")=>({from:a,to:b,layer,net,width:.2});
  const p=(x,y)=>({x,y});
  const horizontal=y=>track(p(-3,y),p(3,y));
  const via=(x,y,net="M")=>({x,y,net,diameter:.6,drill:.3});
  const scan=(pads,segments=[],vias=[],opts={})=>sidePadRouteClearances(pads,segments,vias,{clearance:.2,...opts});
  assert.equal(scan([rect],[horizontal(.7)]).total,1);
  assert.ok(Math.abs(scan([rect],[horizontal(.7)]).findings[0].gap-.1)<1e-9);
  assert.equal(scan([rect],[horizontal(.8)]).total,0);
  assert.equal(scan([rect],[horizontal(0)]).findings[0].gap,0);
  assert.equal(scan([rect],[track(p(-3,-3),p(3,3))]).findings[0].gap,0);
  assert.equal(scan([rect],[track(p(1.2,.7),p(2,1.5))]).total,1);
  assert.equal(scan([rect],[track(p(1.3,.8),p(2,1.5))]).total,0);
  assert.equal(scan([rect],[track(p(-3,.7),p(3,.7),"bottom")]).total,0);
  assert.equal(scan([rect],[track(p(-3,.7),p(3,.7),"inner1")]).total,0);
  assert.equal(scan([circle],[track(p(-3,1.2),p(3,1.2),"inner2")]).total,1);
  assert.equal(scan([circle],[horizontal(1.3)]).total,0);
  assert.equal(scan([{...rect,rotation:90}],[horizontal(1.2)]).total,1);
  assert.equal(scan([rect],[horizontal(0)],[],{netByPin:new Map([["R1:1","M"]])}).total,0);
  assert.equal(scan([rect],[horizontal(0)],[],{netByPin:new Map([["R1:1","N"]])}).total,1);
  assert.equal(scan([rect],[],[via(1.4,0)]).total,1);
  assert.equal(scan([{...rect,layer:"bottom"}],[],[via(1.4,0)]).total,1);
  assert.equal(scan([rect],[],[via(1.5,0)]).total,0);
  assert.equal(scan([rect],[],[via(1.4,.9)]).total,0);
  assert.equal(scan([circle],[],[via(1.4,0)]).total,1);
  assert.equal(scan([circle],[],[via(1.4,0)],{netByPin:new Map([["J1:1","M"]])}).total,0);
  assert.equal(scan([rect],[horizontal(0)],[],{clearance:0}).total,0);
  assert.equal(scan([rect],[horizontal(0)],[],{pairLimit:0}).incomplete,true);
  assert.equal(scan([{...rect,rotation:45}],[horizontal(0)]).incomplete,true);
  assert.equal(scan([rect],[{...horizontal(0),width:NaN}]).incomplete,true);
  assert.equal(scan([rect],[],[{...via(0,0),diameter:0}]).incomplete,true);
  const inputs=[[rect],[horizontal(3),horizontal(0)],[via(0,0)]],before=JSON.stringify(inputs);
  const result=scan(...inputs,{reportLimit:1});
  assert.equal(result.total,2);assert.equal(result.checked,3);assert.equal(result.findings.length,1);
  assert.deepEqual(result.findings[0],{pin:"R1:1",kind:"segment",index:1,gap:0});
  assert.deepEqual(scan(...inputs).findings[1],{pin:"R1:1",kind:"via",index:0,gap:0});
  assert.equal(JSON.stringify(inputs),before);
  assert.throws(()=>scan([rect],[],[],{clearance:NaN}));
  assert.throws(()=>scan([rect],[],[],{clearance:6}));
});

import {inspectSideRoutedCopper,inspectCommonRouteDraftClearance,requireCommonDraftClearance} from "../site/copper-clearance.js";


test("side routed copper shares the clearance kernel, counts per layer and never edits input",()=>{
  const p=(x,y)=>({x,y});
  const s=(a,b,layer="top",net="A",width=.2)=>({from:a,to:b,layer,net,width});
  const v=(x,y,net="B")=>({x,y,net,diameter:.6,drill:.3});
  const a=s(p(-2,0),p(2,0)),b=s(p(0,-2),p(0,2),"top","B");
  const scan=(segments,vias=[],clearance=.2)=>inspectSideRoutedCopper(segments,vias,clearance);
  assert.equal(scan([a,b]).totalFindings,1);
  assert.equal(scan([a,b]).findings[0].kind,"overlap");
  assert.equal(scan([a,{...b,layer:"inner1"}]).totalFindings,0);
  assert.equal(scan([a,{...b,net:"A"}]).totalFindings,0);
  assert.equal(scan([a,s(p(-2,.3),p(2,.3),"top","B")]).totalFindings,1);
  assert.equal(scan([a,s(p(-2,.4),p(2,.4),"top","B")]).totalFindings,0);
  assert.equal(scan([a,s(p(2,0),p(3,0),"top","B")]).totalFindings,1);
  assert.equal(scan([a,s(p(3,0),p(4,0),"top","B")]).totalFindings,0);
  assert.equal(scan([{...a,layer:"inner2"}],[v(0,0)]).totalFindings,1);
  assert.equal(scan([a],[v(0,0,"A")]).totalFindings,0);
  assert.equal(scan([],[v(0,0,"A"),v(.7,0)]).totalFindings,4);
  assert.deepEqual(new Set(scan([],[v(0,0,"A"),v(.7,0)]).findings.map(f=>f.layer)),new Set(["top","inner1","inner2","bottom"]));
  assert.equal(scan([],[v(0,0,"A"),v(.8,0)]).totalFindings,0);
  assert.equal(scan([{...a,net:""},{...b,net:""}]).totalFindings,1);
  assert.equal(scan([a,b],[],0).totalFindings,0);
  assert.equal(scan([{...a,width:0},b]).complete,false);
  assert.equal(scan([a],[{...v(0,0),drill:.7}]).complete,false);
  assert.equal(scan(Array(5001).fill(a)).complete,false);
  const dense=scan(Array(20).fill(a).concat(Array(20).fill(b)));
  assert.equal(dense.totalFindings,400);
  assert.equal(dense.findings.length,40);
  const before=JSON.stringify([a,b]);
  scan([a,b]);
  assert.equal(JSON.stringify([a,b]),before);
  assert.equal(scan([a,b]).orderReady,false);
  assert.throws(()=>scan([a,b],[],NaN));
});

test("live common four-layer draft checks only ephemeral copper, layer, net and edge",()=>{
  const project={schemaVersion:4,board:{width:20,height:20},nets:[{name:"N",pins:[{ref:"R1",pin:"1"}]}]};
  const segment=(x1,y1,x2,y2,layer="top",net="B")=>({from:{x:x1,y:y1},to:{x:x2,y:y2},width:.2,layer,net,routeId:"T1"});
  const draft=(segments=[],vias=[])=>({segments,vias});
  const pad={ref:"R1",pin:"1",shape:"rect",x:0,y:0,width:1,height:1,rotation:0,layer:"top"};
  const plated={ref:"J1",pin:"1",shape:"circle",x:0,y:0,radius:.5,drill:.3,layer:"all"};
  const via={x:0,y:0,diameter:.7,drill:.3,net:"B"};
  const scan=(path,preview={},clearance=.2)=>inspectCommonRouteDraftClearance(project,{pads:[],segments:[],vias:[],...preview},path,"N",clearance);
  const horizontal=segment(-2,0,2,0),vertical=segment(0,-2,0,2);
  assert.equal(scan(draft([horizontal]),{segments:[vertical]}).totalFindings,1);
  assert.equal(scan(draft([horizontal]),{segments:[{...vertical,layer:"bottom"}]}).totalFindings,0);
  assert.equal(scan(draft([horizontal]),{segments:[{...vertical,net:"N"}]}).totalFindings,0);
  assert.equal(scan(draft([horizontal]),{pads:[pad]}).totalFindings,0);
  assert.equal(scan(draft([horizontal]),{pads:[{...pad,pin:"2"}]}).totalFindings,1);
  assert.equal(scan(draft([{...horizontal,layer:"inner1"}]),{pads:[plated]}).totalFindings,1);
  assert.equal(scan(draft([{...horizontal,layer:"inner1"}]),{vias:[via]}).totalFindings,1);
  const v=scan(draft([],[via]),{vias:[via]});
  assert.equal(v.totalFindings,4);
  assert.ok(v.findings.every(f=>[f.a,f.b].includes("draft-via:0")));
  assert.equal(scan(draft([segment(5,5,6,5)]),{segments:[horizontal,vertical]}).totalFindings,0);
  assert.equal(scan(draft([segment(9,0,9.8,0)])).totalFindings,1);
  assert.equal(scan(draft([horizontal]),{segments:[vertical]},0).totalFindings,0);
  assert.equal(scan(draft(),{segments:[horizontal,vertical]}).totalFindings,0);
  assert.equal(scan(draft([horizontal]),{pads:[{...pad,shape:"roundrect"}]}).complete,false);
  assert.equal(scan(draft([horizontal]),{segments:Array(5001).fill(vertical)}).complete,false);
  assert.equal(scan(draft([horizontal]),{segments:Array(250).fill(vertical)}).complete,false);
  const path=draft([horizontal]),preview={segments:[vertical],pads:[plated],vias:[via]};
  const before=JSON.stringify({project,path,preview});
  const report=scan(path,preview);
  assert.equal(report.orderReady,false);
  assert.ok(report.findings.some(f=>[f.a,f.b].includes("draft-segment:0")));
  assert.equal(JSON.stringify({project,path,preview}),before);
});

test("optional graphical clearance protection checks exact endpoint and fails closed without mutating draft",()=>{
  const project={schemaVersion:4,board:{width:20,height:20},nets:[]};
  const draft={start:{x:-2,y:0},waypoints:[],width:.2,startLayer:"top",fourLayer:true,net:"N"};
  const obstacle={ref:"J1",pin:"1",shape:"circle",x:1.5,y:.34,radius:.1,layer:"top"};
  const preview={pads:[obstacle],segments:[],vias:[]};
  const check=(endpoint,clearance=.2,p=preview,d=draft)=>requireCommonDraftClearance(project,p,d,endpoint,clearance);
  const before=JSON.stringify({project,preview,draft});
  assert.equal(check({x:1,y:0}).totalFindings,0);
  assert.throws(()=>check({x:1.5,y:.1}),/干渉候補/);
  assert.throws(()=>check({x:1,y:0},0),/参考間隔/);
  assert.throws(()=>check({x:1,y:0},NaN),/参考間隔/);
  assert.throws(()=>check({x:1,y:0},6),/参考間隔/);
  assert.throws(()=>check({x:NaN,y:0}),/座標/);
  assert.throws(()=>check({x:1,y:0},.2,{...preview,pads:[{...obstacle,shape:"roundrect"}]}),/検査未完了/);
  assert.throws(()=>check({x:1,y:0},.2,{...preview,pads:Array(5001).fill(obstacle)}),/検査未完了/);
  assert.throws(()=>check({x:9.85,y:0},.2,{...preview,pads:[]}),/干渉候補/);
  assert.equal(check({x:1.5,y:.1},.2,{...preview,pads:[{...obstacle,layer:"bottom"}]}).totalFindings,0);
  assert.equal(JSON.stringify({project,preview,draft}),before);
});
