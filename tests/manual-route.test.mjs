import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {applyEdit,validateProject,inspectProject,applyTransaction} from "../site/project-model.js";
import {projectToCircuitPlan} from "../scripts/project-adapter.js";
import {routePoints,routeCopper,parseWaypoints,beginRouteDraft,appendRouteWaypoint,finishRouteDraft,snapRoutePoint,routeDraftCopper} from "../site/route-geometry.js";
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),"utf8"));
const catalog=read("../library/catalog.json");
const fixture=()=>read("../projects/native-resistors/native.json");
const edit=(p,e)=>applyEdit(p,e,catalog);
function draft(p){const n=p.nets[0];return {type:"add-route",from:n.pins[0],to:n.pins[1],width:.25,waypoints:[{x:0,y:4}]}}
test("legacy fixture stays convertible; route survives JSON and cannot silently autoroute",()=>{
  const p=fixture(),q=edit(p,draft(p));
  assert.equal(p.routes,undefined);assert.equal(q.routes[0].layer,"top");
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(q)),catalog),q);
  assert.equal(inspectProject(q,catalog).orderReady,false);
  assert.throws(()=>projectToCircuitPlan(q,catalog),/refusing to substitute autorouting/);
  assert.doesNotThrow(()=>projectToCircuitPlan(edit(q,{type:"remove-route",id:"T1"}),catalog));
});
test("invalid net endpoints, reversed duplicates, width, points and layer rejected",()=>{
  const p=fixture(),d=draft(p),q=edit(p,d);
  assert.throws(()=>edit(p,{...d,to:p.nets[1].pins[0]}),/same logical net/);
  assert.throws(()=>edit(q,{...d,from:d.to,to:d.from}),/Duplicate pad pair/);
  assert.throws(()=>edit(p,{...d,width:0}),/width/);
  assert.throws(()=>edit(p,{...d,waypoints:[{x:100,y:0}]}),/outside board/);
  assert.throws(()=>edit(p,{...d,waypoints:[{x:0,y:4},{x:0,y:4}]}),/Repeated/);
  assert.throws(()=>validateProject({...q,routes:[{...q.routes[0],layer:"bottom"}]},catalog),/layer/);
});
test("attached components and nets cannot be silently changed or deleted",()=>{
  const p=fixture(),q=edit(p,draft(p)),t=q.routes[0],c=q.components.find(c=>c.ref===t.from.ref);
  for(const e of [{type:"remove-component",ref:c.ref},{type:"remove-net",name:t.net},{type:"assign-pin",ref:c.ref,pin:t.from.pin,name:null},{type:"place",view:"pcb",ref:c.ref,...c.pcb,x:c.pcb.x+1}])assert.throws(()=>edit(q,e));
  assert.doesNotThrow(()=>edit(q,{type:"place",view:"schematic",ref:c.ref,...c.schematic,x:c.schematic.x+1}));
});
test("geometry uses actual supplied pad centers, positive Y up, and rejects missing or out-of-board geometry",()=>{
  const p=fixture(),q=edit(p,draft(p)),t=q.routes[0];
  const synthetic={parts:Object.fromEntries(p.components.map(c=>[c.lcsc,{pads:[{pin:"1",x:-.5,y:.25},{pin:"2",x:.5,y:.25}]}]))};
  const pts=routePoints(q,synthetic,t);
  assert.equal(pts.length,3);assert.deepEqual(pts[1],{x:0,y:4});
  assert.throws(()=>routePoints(q,{},t),/Exact pad unavailable/);
  const c=q.components.find(c=>c.ref===t.from.ref);
  const rotated={...q,components:q.components.map(v=>v.ref===c.ref?{...v,pcb:{x:0,y:0,rotation:90}}:v)};
  const first=routePoints(rotated,synthetic,t)[0];
  assert.ok(Math.abs(first.x+.25)<1e-9);assert.ok(Math.abs(first.y-(t.from.pin==="1"?-.5:.5))<1e-9);
  assert.throws(()=>routePoints({...q,board:{width:1,height:1}},synthetic,t),/outside board/);
  assert.deepEqual(parseWaypoints("0,4\n 2,-3"),[{x:0,y:4},{x:2,y:-3}]);
  assert.throws(()=>parseWaypoints("1,"));assert.throws(()=>parseWaypoints("1,NaN"));
});

const syntheticGeometry=p=>({parts:Object.fromEntries(p.components.map(c=>[c.lcsc,{pads:[{pin:"1",x:-.5,y:.25},{pin:"2",x:.5,y:.25}]}]))});
test("graphical draft adds snapped waypoints without mutating project, then commits exact route",()=>{
  const p=fixture(),f=syntheticGeometry(p),n=p.nets[0],initial=JSON.stringify(p);
  const a=beginRouteDraft(p,f,n.pins[0],.25);
  const b=appendRouteWaypoint(p,a,{x:.13,y:-4.12});
  assert.deepEqual(a.waypoints,[]);
  assert.deepEqual(b.waypoints,[{x:.25,y:4}]);
  assert.deepEqual(snapRoutePoint({x:-.14,y:2.13}),{x:-.25,y:-2.25});
  const q=edit(p,finishRouteDraft(p,f,b,n.pins[1]));
  assert.equal(q.routes[0].width,.25);
  assert.deepEqual(q.routes[0].waypoints,b.waypoints);
  assert.equal(JSON.stringify(p),initial);
  assert.deepEqual(routePoints(q,f,q.routes[0])[0],a.start);
});
test("graphical route rejects unassigned, missing, wrong-net and same pad endpoints",()=>{
  const p=fixture(),f=syntheticGeometry(p),n=p.nets[0],from=n.pins[0],a=beginRouteDraft(p,f,from,.25);
  assert.throws(()=>beginRouteDraft(p,{},from,.25),/Exact pad unavailable/);
  assert.throws(()=>beginRouteDraft(p,f,{ref:"UNKNOWN",pin:"1"},.25),/not assigned/);
  assert.throws(()=>beginRouteDraft(p,f,from,0),/width/);
  assert.throws(()=>finishRouteDraft(p,f,a,p.nets[1].pins[0]),/same logical net/);
  assert.throws(()=>finishRouteDraft(p,f,a,from),/different pads/);
});
test("graphical draft rejects repeated and out-of-board points without corrupting draft",()=>{
  const p=fixture(),f=syntheticGeometry(p),a=beginRouteDraft(p,f,p.nets[0].pins[0],.25);
  const b=appendRouteWaypoint(p,a,{x:0,y:-4});
  assert.throws(()=>appendRouteWaypoint(p,b,{x:0,y:-4}),/Repeated/);
  assert.throws(()=>appendRouteWaypoint(p,b,{x:1000,y:0}),/outside board/);
  assert.deepEqual(b.waypoints,[{x:0,y:4}]);
  assert.throws(()=>appendRouteWaypoint(p,{...b,waypoints:Array.from({length:100},(_,i)=>({x:i,y:4}))},{x:0,y:0}),/Too many/);
});

import {injectManualRoutes,requireCompleteManualRoutes,verifyKicadManualSegments} from "../scripts/manual-route-export.js";
function manualCase(){
  const p=fixture();
  p.routes=p.nets.map((n,i)=>({id:"T"+(i+1),net:n.name,layer:"top",width:.25,from:n.pins[0],to:n.pins[1],waypoints:[{x:0,y:i? -4:4}]}));
  const f=syntheticGeometry(p),json=[],aliases=new Map(p.nets.map((n,i)=>["alias"+i,n.name]));
  for(const c of p.components){
    json.push({type:"source_component",name:c.ref,source_component_id:c.ref});
    for(const pin of ["1","2"]){
      const id=c.ref+":"+pin,local=f.parts[c.lcsc].pads.find(p=>p.pin===pin),x=c.pcb.x+local.x,y=c.pcb.y+local.y;
      json.push({type:"source_port",source_component_id:c.ref,source_port_id:id,pin_number:Number(pin)},
        {type:"pcb_port",source_port_id:id,pcb_port_id:"P"+id,layers:["top"],x,y},
        {type:"pcb_smtpad",pcb_port_id:"P"+id,layer:"top",x,y});
    }
  }
  for(const [alias,name] of aliases){
    json.push({type:"source_net",name:alias,source_net_id:alias,subcircuit_connectivity_map_key:"key_"+alias});
    for(const pin of p.nets.find(n=>n.name===name).pins)json.push({type:"source_trace",source_trace_id:alias+pin.ref,connected_source_net_ids:[alias],connected_source_port_ids:[pin.ref+":"+pin.pin]});
  }
  return {p,f,json,aliases};
}
test("manual export opt-in preserves explicit route data and leaves legacy refusal intact",()=>{
  const {p}=manualCase();
  assert.throws(()=>projectToCircuitPlan(p,catalog),/refusing to substitute autorouting/);
  const plan=projectToCircuitPlan(p,catalog,{allowManual:true});
  assert.deepEqual(plan.manualProject,p);assert.notEqual(plan.manualProject,p);assert.equal(plan.orderReady,false);
});
test("complete explicit manual graph compiles exact wire coordinates, widths and net identities",()=>{
  const {p,f,json,aliases}=manualCase(),before=JSON.stringify(json);
  const out=injectManualRoutes(json,p,f,aliases),traces=out.filter(e=>e.type==="pcb_trace");
  assert.equal(traces.length,2);
  for(const [i,t] of traces.entries()){
    assert.deepEqual(t.route.map(({x,y})=>({x,y})),routePoints(p,f,p.routes[i]));
    assert.ok(t.route.every(r=>r.width===.25&&r.layer==="top"));
    assert.equal(t.subcircuit_connectivity_map_key,"key_alias"+i);
    assert.equal(t.route[0].start_pcb_port_id,"P"+p.routes[i].from.ref+":"+p.routes[i].from.pin);
  }
  assert.equal(JSON.stringify(json),before);
});
test("manual export rejects missing net, geometry drift, missing physical pad and existing copper",()=>{
  const {p,f,json,aliases}=manualCase();
  assert.throws(()=>requireCompleteManualRoutes({...p,routes:p.routes.slice(0,1)}),/Manual net incomplete/);
  const shifted=json.map(e=>e.type==="pcb_smtpad"?{...e,x:e.x+.1}:e);
  assert.throws(()=>injectManualRoutes(shifted,p,f,aliases),/pad position mismatch/);
  assert.throws(()=>injectManualRoutes(json.filter(e=>e.type!=="pcb_smtpad"),p,f,aliases),/physical pad/);
  assert.throws(()=>injectManualRoutes([...json,{type:"pcb_trace"}],p,f,aliases),/existing copper/);
  assert.throws(()=>injectManualRoutes(json,p,{},aliases),/Exact pad unavailable/);
});

test("serialized KiCad parity rejects changed waypoint, width, net, layer or extra copper",()=>{
  const {p,f,json,aliases}=manualCase(),out=injectManualRoutes(json,p,f,aliases);
  const header=p.nets.map((n,i)=>'(net '+(i+1)+' "/'+n.name+'")').join("\n");
  const blocks=out.filter(e=>e.type==="pcb_trace").flatMap((t,i)=>t.route.slice(1).map((b,j)=>{
    const a=t.route[j];
    return '(segment (start '+(100+a.x)+' '+(100-a.y)+') (end '+(100+b.x)+' '+(100-b.y)+') (width '+a.width+') (layer "F.Cu") (net '+(i+1)+'))';
  }));
  const verify=b=>verifyKicadManualSegments(header,b,out,p);
  assert.deepEqual(verify(blocks),{routes:2,segments:4,vias:0,coordinateResolutionMm:.00001,physicalDrcVerified:false,orderReady:false});
  assert.equal(verify(blocks.map(b=>b.replace('"F.Cu"','F.Cu'))).segments,4);
  for(const changed of [
    blocks[0].replace("(end 100 96)","(end 100 95.5)"),
    blocks[0].replace("(width 0.25)","(width 0.3)"),
    blocks[0].replace("(net 1)","(net 2)"),
    blocks[0].replace('"F.Cu"','"B.Cu"')
  ])assert.throws(()=>verify([changed,...blocks.slice(1)]));
  assert.throws(()=>verify([...blocks,blocks[0]]),/parity mismatch/);
});


test("two-layer draft preserves via dimensions and alternates layers without losing legacy routes",()=>{
  const p=fixture(),d=draft(p),via={diameter:.7,drill:.3};
  const waypoints=parseWaypoints("0,-2,0.7,0.3\n0,0\n0,2,0.7,0.3");
  const q=edit(p,{...d,waypoints});
  assert.deepEqual(q.routes[0].waypoints,waypoints);
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(q)),catalog),q);
  const copper=routeCopper(q,syntheticGeometry(p),q.routes[0]);
  assert.deepEqual(copper.segments.map(s=>s.layer),["top","bottom","bottom","top"]);
  assert.deepEqual(copper.vias,[{x:0,y:-2,...via},{x:0,y:2,...via}]);
  assert.throws(()=>projectToCircuitPlan(q,catalog),/refusing to substitute autorouting/);
  assert.deepEqual(projectToCircuitPlan(q,catalog,{allowManual:true}).manualProject,q);
  assert.equal(inspectProject(q,catalog).orderReady,false);
  assert.deepEqual(routeCopper(p,syntheticGeometry(p),d).segments.map(s=>s.layer),["top","top"]);
});
test("via draft rejects odd transitions, invalid holes/rings, board edge and malformed waypoint rows",()=>{
  const p=fixture(),d=draft(p),via={diameter:.7,drill:.3},pts=[{x:0,y:-2,via},{x:0,y:2,via}];
  assert.throws(()=>edit(p,{...d,waypoints:pts.slice(0,1)}),/even number/);
  for(const bad of [{diameter:.3,drill:.3},{diameter:.7,drill:0},{diameter:.7,drill:NaN},{diameter:.2,drill:.1},null]){
    assert.throws(()=>edit(p,{...d,waypoints:[{...pts[0],via:bad},pts[1]]}),/via/);
  }
  assert.throws(()=>edit(p,{...d,waypoints:[{...pts[0],x:p.board.width/2-.2},pts[1]]}),/Via outside board/);
  assert.throws(()=>parseWaypoints("0,1,.7"),/Waypoint format/);
  assert.throws(()=>parseWaypoints("0,1,.7,"),/Waypoint format/);
  const q=edit(p,{...d,waypoints:pts});
  assert.throws(()=>edit(q,{type:"board",width:.5,height:p.board.height}),/Board dimensions/);
});

test("two-layer compilation and serialized parity preserve every segment and through-via",()=>{
  const {p,f,json,aliases}=manualCase();
  p.routes[0].waypoints=[{x:-2,y:-2,via:{diameter:.8,drill:.4}},{x:3,y:0},{x:-2,y:2,via:{diameter:.9,drill:.35}}];
  const out=injectManualRoutes(json,p,f,aliases);
  const traces=out.filter(e=>e.type==="pcb_trace"),route=traces[0].route;
  assert.deepEqual(route.filter(q=>q.route_type==="via").map(q=>[q.from_layer,q.to_layer,q.outer_diameter,q.hole_diameter]),[["top","bottom",.8,.4],["bottom","top",.9,.35]]);
  assert.deepEqual(route.filter(q=>q.route_type==="wire").map(q=>q.layer),["top","top","bottom","bottom","bottom","top","top"]);
  const header=p.nets.map((n,i)=>'(net '+(i+1)+' "/'+n.name+'")').join("\n");
  const blocks=[],vias=[];
  for(const [i,t] of traces.entries()){
    const wires=t.route.filter(q=>q.route_type==="wire");
    for(let j=1;j<wires.length;j++){
      const a=wires[j-1],b=wires[j];
      if(a.x===b.x&&a.y===b.y)continue;
      blocks.push('(segment (start '+(100+a.x)+' '+(100-a.y)+') (end '+(100+b.x)+' '+(100-b.y)+') (width '+a.width+') (layer "'+(a.layer==="top"?"F.Cu":"B.Cu")+'") (net '+(i+1)+'))');
    }
    for(const v of t.route.filter(q=>q.route_type==="via"))vias.push('(via (at '+(100+v.x)+' '+(100-v.y)+') (size '+v.outer_diameter+') (drill '+v.hole_diameter+') (layers "F.Cu" "B.Cu") (net '+(i+1)+'))');
  }
  const verify=(b=blocks,v=vias)=>verifyKicadManualSegments(header,b,out,p,v);
  assert.equal(verify().vias,2);
  assert.equal(verify(blocks,vias.map(v=>v.replace('(via ','(via\n  '))).vias,2);
  assert.equal(verify().segments,6);
  assert.throws(()=>verify(blocks,[]),/via parity/);
  assert.throws(()=>verify(blocks,[...vias,vias[0]]),/via parity/);
  for(const [a,b] of [["(at 98 102)","(at 99 102)"],["(size 0.8)","(size 0.9)"],["(drill 0.4)","(drill 0.3)"],["(net 1)","(net 2)"],['"B.Cu"','"In1.Cu"']]){
    assert.ok(vias[0].includes(a));assert.throws(()=>verify(blocks,[vias[0].replace(a,b),vias[1]]));
  }
  assert.throws(()=>verify(blocks.map(b=>b.replace('"B.Cu"','"F.Cu"'))),/segment parity/);
});

test("graphical two-layer draft previews current layer and commits exact via dimensions atomically",()=>{
  const p=fixture(),f=syntheticGeometry(p),n=p.nets[0],before=JSON.stringify(p);
  const a=beginRouteDraft(p,f,n.pins[0],.25);
  const v={diameter:.8,drill:.4};
  const b=appendRouteWaypoint(p,a,{x:.13,y:-2.12},v);
  v.diameter=4;
  assert.deepEqual(b.waypoints,[{x:.25,y:2,via:{diameter:.8,drill:.4}}]);
  assert.equal(routeDraftCopper(b).layer,"bottom");
  assert.deepEqual(routeDraftCopper(b,{x:2,y:0}).segments.map(s=>s.layer),["top","bottom"]);
  assert.throws(()=>finishRouteDraft(p,f,b,n.pins[1]),/even number/);
  const c=appendRouteWaypoint(p,b,{x:2,y:0});
  const d=appendRouteWaypoint(p,c,{x:.13,y:2.12},{diameter:.9,drill:.35});
  assert.equal(routeDraftCopper(d).layer,"top");
  const q=edit(p,finishRouteDraft(p,f,d,n.pins[1]));
  const copper=routeCopper(q,f,q.routes[0]);
  assert.deepEqual(copper.segments.map(s=>s.layer),["top","bottom","bottom","top"]);
  assert.deepEqual(copper.vias,[{x:.25,y:2,diameter:.8,drill:.4},{x:.25,y:-2,diameter:.9,drill:.35}]);
  assert.deepEqual(a.waypoints,[]);
  assert.equal(JSON.stringify(p),before);
});
test("graphical via rejects bad ring or hole, board-edge annulus and duplicate points",()=>{
  const p=fixture(),f=syntheticGeometry(p),a=beginRouteDraft(p,f,p.nets[0].pins[0],.25);
  for(const v of [{diameter:.3,drill:.3},{diameter:.7,drill:0},{diameter:NaN,drill:.3},null])assert.throws(()=>appendRouteWaypoint(p,a,{x:0,y:-2},v),/via/);
  assert.throws(()=>appendRouteWaypoint(p,a,{x:p.board.width/2-.25,y:0},{diameter:.8,drill:.4}),/outside board/);
  const b=appendRouteWaypoint(p,a,{x:0,y:-2},{diameter:.8,drill:.4});
  assert.throws(()=>appendRouteWaypoint(p,b,{x:0,y:-2},{diameter:.8,drill:.4}),/Repeated/);
  assert.equal(routeDraftCopper(b,{x:0,y:2}).segments.length,1);
  assert.equal(routeDraftCopper({...b,waypoints:b.waypoints.slice(0,-1)}).layer,"top");
  assert.deepEqual(a.waypoints,[]);
});


import {splitManualProject,prepareMixedRouting,mixedManualSegmentBlocks} from "../scripts/mixed-route-export.js";
test("mixed routing partitions complete manual nets and refuses incomplete touched nets",()=>{
  const {p}=manualCase(),q={...p,routes:p.routes.slice(0,1)};
  const result=splitManualProject(q);
  assert.deepEqual(result.manual.nets,[p.nets[0]]);
  assert.deepEqual(result.automaticNets,[p.nets[1].name]);
  assert.equal(projectToCircuitPlan(q,catalog,{allowManual:true}).mixedRouting,true);
  assert.equal(projectToCircuitPlan(p,catalog,{allowManual:true}).mixedRouting,false);
  const partial={...q,nets:[{...q.nets[0],pins:[...q.nets[0].pins,{ref:"R3",pin:"1"}]},q.nets[1]]};
  assert.throws(()=>splitManualProject(partial),/Manual net incomplete/);
});
test("mixed routing discards only identified manual-net copper and preserves untouched routes",()=>{
  const {p,f,json,aliases}=manualCase(),q={...p,routes:p.routes.slice(0,1)},split=splitManualProject(q);
  const wire=[{route_type:"wire",x:0,y:0,width:.2,layer:"top"},{route_type:"wire",x:1,y:0,width:.2,layer:"top"}];
  const a={type:"pcb_trace",pcb_trace_id:"auto_manual",source_trace_id:"alias0R1",route:wire};
  const b={type:"pcb_trace",pcb_trace_id:"auto_untouched",subcircuit_connectivity_map_key:"key_alias1",route:wire};
  const input=[...json,a,b],before=JSON.stringify(input);
  const {unrouted,retained}=prepareMixedRouting(input,split.automaticNets,aliases);
  assert.deepEqual(unrouted,json);
  assert.deepEqual(retained,[b]);
  const compiled=[...injectManualRoutes(unrouted,split.manual,f,aliases),...retained];
  assert.equal(compiled.filter(e=>e.type==="pcb_trace").length,2);
  assert.deepEqual(compiled.at(-1),b);
  assert.equal(JSON.stringify(input),before);
  assert.throws(()=>prepareMixedRouting([...json,a],split.automaticNets,aliases),/no routed copper/);
  for(const bad of [{...b,subcircuit_connectivity_map_key:"unknown"},{...b,source_trace_id:"alias0R1"},{...b,route:[...wire,{route_type:"via"}]},{...b,route:[wire[0],{...wire[1],layer:"bottom"}]}]){
    assert.throws(()=>prepareMixedRouting([...json,a,bad],split.automaticNets,aliases));
  }
  assert.throws(()=>prepareMixedRouting([...input,{type:"pcb_via"}],split.automaticNets,aliases),/Unsupported standalone copper/);
});
test("mixed serialized net partition rejects missing or unidentified automatic copper",()=>{
  const text='(net 1 "/SUPPLY") (net 2 "/RETURN") (net 3 "/UNKNOWN")';
  const manual='(segment (net 1))',auto='(segment (net 2))';
  const filter=b=>mixedManualSegmentBlocks(text,b,["SUPPLY"],["RETURN"]);
  assert.deepEqual(filter([auto,manual]),[manual]);
  assert.throws(()=>filter([manual]),/Missing serialized automatic net/);
  assert.throws(()=>filter([manual,auto,'(segment (net 3))']),/Unexpected serialized mixed segment net/);
  assert.throws(()=>filter([manual,auto,'(segment (net 99))']),/Unknown serialized mixed segment net/);
});

import {scanCopperClearance,inspectDraftClearance} from "../site/copper-clearance.js";
const draftShape=(id,net,layer,x1,y1,x2,y2,radius=.1)=>({id,net,layer,a:{x:x1,y:y1},b:{x:x2,y:y2},radius});
test("draft copper clearance detects crossings, touch and collinear overlap; respects layer and net",()=>{
  const a=draftShape("T1","A","top",-2,0,2,0);
  const check=(b,kind)=>{const r=scanCopperClearance([a,b]);assert.equal(r.totalFindings,kind?1:0);if(kind)assert.equal(r.findings[0].kind,kind);assert.equal(r.orderReady,false)};
  check(draftShape("T2","B","top",0,-2,0,2),"overlap");
  check(draftShape("T2","B","bottom",0,-2,0,2));
  check(draftShape("T2","A","top",0,-2,0,2));
  check(draftShape("T2","B","top",2,0,4,0),"overlap");
  check(draftShape("T2","B","top",-1,0,1,0),"overlap");
  check(draftShape("T2","B","top",-2,.3,2,.3),"clearance");
  check(draftShape("T2","B","top",-2,.4,2,.4));
});
test("draft copper clearance handles via disks, bounded scans and missing geometry",()=>{
  const a=draftShape("T1","A","top",-2,0,2,0);
  const b=draftShape("V1","B","top",0,.45,0,.45,.2);
  assert.equal(scanCopperClearance([a,b]).findings[0].kind,"clearance");
  assert.equal(scanCopperClearance([a,{...b,layer:"bottom"}]).totalFindings,0);
  assert.equal(scanCopperClearance([a,b],.2,{maxComparisons:0}).complete,false);
  assert.equal(scanCopperClearance([a,b],.2,{maxItems:1}).complete,false);
  assert.throws(()=>scanCopperClearance([a,b],NaN),/Invalid draft clearance/);
  const {p,f}=manualCase();
  const before=JSON.stringify(p);
  assert.equal(inspectDraftClearance(p,f).complete,true);
  assert.equal(inspectDraftClearance(p,{}).complete,false);
  assert.equal(JSON.stringify(p),before);
});

import {copperObstacles,buildMixedAutorouterInput,padObstacle} from "../scripts/autorouter-input.js";
test("router obstacle rectangles cover diagonal manual capsules and through-vias on both layers",()=>{
  const input={segments:[{from:{x:0,y:0},to:{x:3,y:4},width:.3,layer:"top"},{from:{x:3,y:4},to:{x:3,y:5},width:.3,layer:"bottom"}],vias:[{x:3,y:4,diameter:.8,drill:.4}]};
  const before=JSON.stringify(input),a=copperObstacles(input);
  assert.equal(a.length,3);assert.equal(a[0].width,5.3);assert.equal(a[0].height,.3);
  assert.ok(Math.abs(a[0].ccwRotationDegrees-53.13010235415598)<1e-12);
  assert.deepEqual(a[0].center,{x:1.5,y:2});assert.deepEqual(a[1].layers,["bottom"]);
  assert.deepEqual(a[2].layers,["top","bottom"]);assert.equal(a[2].width,.8);
  assert.ok(a.every(o=>o.connectedTo.length===0));assert.equal(JSON.stringify(input),before);
  assert.throws(()=>copperObstacles({...input,segments:[{...input.segments[0],to:{x:0,y:0}}]}),/Invalid manual segment/);
});
test("mixed routing input excludes manual connections and gives exemptions only to remaining-net pads",()=>{
  const {p,f,json}=manualCase();p.routes=p.routes.slice(0,1);p.routes[0].waypoints=[];
  for(const part of Object.values(f.parts))for(const pad of part.pads)Object.assign(pad,{shape:"rect",width:.5,height:.7,rotation:0});
  const before=JSON.stringify({p,f,json}),a=buildMixedAutorouterInput(p,f,json);
  assert.equal(a.layerCount,2);assert.equal(a.obstacles.length,5);
  assert.deepEqual(a.connections.map(n=>n.name),[p.nets[1].name]);
  assert.deepEqual(a.connections[0].pointsToConnect,p.nets[1].pins.map(pin=>{const c=p.components.find(c=>c.ref===pin.ref);return {x:c.pcb.x+.5,y:c.pcb.y+.25,layer:"top"}}));
  assert.equal(a.obstacles.filter(o=>o.connectedTo[0]===p.nets[1].name).length,2);
  assert.equal(a.obstacles.filter(o=>!o.connectedTo.length).length,3);
  assert.deepEqual(a.bounds,{minX:-p.board.width/2,maxX:p.board.width/2,minY:-p.board.height/2,maxY:p.board.height/2});
  assert.equal(JSON.stringify({p,f,json}),before);
  assert.throws(()=>buildMixedAutorouterInput(p,f,json.map(e=>e.type==="pcb_smtpad"?{...e,x:e.x+.01}:e)),/position mismatch/);
  assert.throws(()=>buildMixedAutorouterInput(p,f,[...json,{type:"pcb_smtpad",layer:"top"}]),/Unexpected placed pad/);
  assert.throws(()=>buildMixedAutorouterInput(p,{},json),/footprint unavailable/);
  assert.throws(()=>buildMixedAutorouterInput(p,f,json,{minTraceWidth:0}),/Invalid routing input/);
});

test("qualified mixed input uses exact catalog three-pin sets and only automatic-net exemptions",()=>{
  const p=read("./fixtures/qualified-chip-1.json");
  p.routes=p.nets.slice(0,-1).map((n,i)=>({id:"T"+(i+1),net:n.name,layer:"top",width:.25,from:n.pins[0],to:n.pins[1],waypoints:[]}));
  // Synthetic test geometry, not a substitute for the independently imported LCSC coupons.
  const f={parts:{C65189:{pads:[1,2,3].map(i=>({pin:String(i),x:0,y:i-2,shape:"rect",width:.5,height:.5,rotation:0}))}}};
  const json=[],expectedPinsByRef=new Map();
  for(const c of p.components){
    expectedPinsByRef.set(c.ref,["1","2","3"]);
    json.push({type:"source_component",name:c.ref,source_component_id:c.ref});
    for(const pad of f.parts.C65189.pads){
      const id=c.ref+":"+pad.pin,point=routePoints(p,f,{from:{ref:c.ref,pin:pad.pin},to:{ref:p.components.find(x=>x.ref!==c.ref).ref,pin:pad.pin},width:.25,waypoints:[]})[0];
      json.push({type:"source_port",source_component_id:c.ref,source_port_id:id,pin_number:Number(pad.pin)},
        {type:"pcb_port",source_port_id:id,pcb_port_id:id,layers:["top"],...point},
        {type:"pcb_smtpad",pcb_port_id:id,layer:"top",...point});
    }
  }
  const before=JSON.stringify({p,f,json}),a=buildMixedAutorouterInput(p,f,json,{expectedPinsByRef});
  assert.equal(a.connections.length,1);assert.equal(a.obstacles.length,8);
  assert.equal(a.obstacles.filter(o=>o.connectedTo.length).length,2);
  assert.equal(JSON.stringify({p,f,json}),before);
  assert.throws(()=>buildMixedAutorouterInput(p,f,json),/footprint unavailable/);
  const incomplete=structuredClone(f);incomplete.parts.C65189.pads.pop();
  assert.throws(()=>buildMixedAutorouterInput(p,incomplete,json,{expectedPinsByRef}),/footprint unavailable/);
});


test("rounded pad obstacle conservatively encloses copper and requires explicit opt-in",()=>{
  const pad={shape:"pill",width:.5684,height:1.9502,radius:.2842,rotation:15};
  const center={x:2,y:3},owners=["SIG"];
  assert.throws(()=>padObstacle(pad,center,90,owners),/Unsupported routing pad geometry/);
  const o=padObstacle(pad,center,90,owners,{allowPill:true});
  assert.deepEqual(o,{type:"rect",layers:["top"],center,width:pad.width,height:pad.height,ccwRotationDegrees:105,connectedTo:owners});
  // Sample the two semicircular ends of the actual capsule in its local frame.
  const a=o.ccwRotationDegrees*Math.PI/180;
  for(const end of [-1,1])for(let i=0;i<64;i++){
    const t=i*Math.PI/32,x=pad.radius*Math.cos(t),y=end*(pad.height/2-pad.radius)+pad.radius*Math.sin(t);
    const wx=center.x+x*Math.cos(a)-y*Math.sin(a),wy=center.y+x*Math.sin(a)+y*Math.cos(a);
    const u=(wx-center.x)*Math.cos(a)+(wy-center.y)*Math.sin(a),v=-(wx-center.x)*Math.sin(a)+(wy-center.y)*Math.cos(a);
    assert.ok(Math.abs(u)<=o.width/2+1e-10&&Math.abs(v)<=o.height/2+1e-10);
  }
  o.center.x=99;o.connectedTo.push("OTHER");assert.equal(center.x,2);assert.deepEqual(owners,["SIG"]);
  for(const radius of [0,-1,NaN,.29])assert.throws(()=>padObstacle({...pad,radius},center,90,owners,{allowPill:true}),/Invalid rounded/);
  for(const patch of [{width:0},{height:Infinity},{rotation:NaN},{shape:"polygon"}])assert.throws(()=>padObstacle({...pad,...patch},center,90,owners,{allowPill:true}));
});

test("rounded mixed routing obstacles require actual matching pad outlines and never consume preview-only data",()=>{
  const {p,f,json}=manualCase();p.routes=p.routes.slice(0,1);p.routes[0].waypoints=[];
  for(const part of Object.values(f.parts))for(const pad of part.pads)Object.assign(pad,{shape:"pill",width:.5,height:.7,radius:.25,rotation:0});
  for(const c of p.components){
    const sc=json.find(e=>e.type==="source_component"&&e.name===c.ref);
    const bodyId="rounded-"+c.ref;
    json.push({type:"pcb_component",source_component_id:sc.source_component_id,pcb_component_id:bodyId});
    for(const sp of json.filter(e=>e.type==="source_port"&&e.source_component_id===sc.source_component_id)){
      const port=json.find(e=>e.type==="pcb_port"&&e.source_port_id===sp.source_port_id);
      const pad=json.find(e=>e.type==="pcb_smtpad"&&e.pcb_port_id===port.pcb_port_id);
      Object.assign(pad,{pcb_component_id:bodyId,shape:"rotated_pill",width:.5,height:.7,radius:.25,ccw_rotation:c.pcb.rotation});
    }
  }
  const before=JSON.stringify({p,f,json});
  assert.throws(()=>buildMixedAutorouterInput(p,f,json),/Unsupported routing pad geometry/);
  const a=buildMixedAutorouterInput(p,f,json,{allowPill:true});
  assert.equal(a.connections.length,1);assert.equal(a.obstacles.length,5);
  assert.equal(a.obstacles.filter(o=>o.connectedTo.length).length,2);
  assert.equal(JSON.stringify({p,f,json}),before);
  assert.throws(()=>buildMixedAutorouterInput(p,f,json.map(e=>e.type==="pcb_smtpad"?{...e,radius:.2}:e),{allowPill:true}),/Rounded routing pad outline mismatch/);
  const preview=structuredClone(f);for(const part of Object.values(preview.parts)){part.previewPads=part.pads;delete part.pads}
  assert.throws(()=>buildMixedAutorouterInput(p,preview,json,{allowPill:true}),/footprint unavailable/);
});

test("explicit automatic-only routing covers all nets without manual copper and refuses existing copper",()=>{
  const {p,f,json}=manualCase();
  p.routes=[];
  for(const part of Object.values(f.parts))for(const pad of part.pads)Object.assign(pad,{shape:"rect",width:.5,height:.7,rotation:0});
  const before=JSON.stringify({p,f,json});
  assert.throws(()=>buildMixedAutorouterInput(p,f,json),/Mixed input needs/);
  const opts={allowAutomaticOnly:true};
  const input=buildMixedAutorouterInput(p,f,json,opts);
  assert.deepEqual(input.connections.map(c=>c.name),p.nets.map(n=>n.name));
  assert.equal(input.obstacles.length,4);
  assert.equal(input.obstacles.filter(o=>o.connectedTo.length===1).length,4);
  for(const c of input.connections)assert.equal(c.pointsToConnect.length,2);
  assert.equal(JSON.stringify({p,f,json}),before);
  for(const type of ["pcb_trace","pcb_via","pcb_copper_pour"])
    assert.throws(()=>buildMixedAutorouterInput(p,f,[...json,{type}],opts),/requires an unrouted placement/);
  assert.throws(()=>buildMixedAutorouterInput({...p,nets:[]},f,json,opts),/Mixed input needs/);
  assert.throws(()=>buildMixedAutorouterInput(p,f,json,{allowAutomaticOnly:1}),/Mixed input needs/);
});

import {tryAuditedTopPath,batchCopperObstacles,solveTopCandidate,solveTwoLayerCandidate,topSolverInput} from "../scripts/obstacle-solver.js";
test("experimental direct and elbow routes are audited at actual width before the solver",()=>{
  const input={layerCount:2,minTraceWidth:.2,minCopperClearance:.22,experimentalFastPaths:true,bounds:{minX:-8,maxX:8,minY:-8,maxY:8},connections:[{name:"N",pointsToConnect:[{x:-3,y:-3,layer:"top"},{x:3,y:3,layer:"top"}]}],obstacles:[]};
  const block=(x,y,width,height)=>({type:"rect",center:{x,y},width,height,layers:["top"],connectedTo:[]});
  const before=JSON.stringify(input);
  class NeverSolver{constructor(){throw Error("solver invoked")}}
  assert.equal(solveTopCandidate(input,NeverSolver).segments,1);
  assert.equal(solveTwoLayerCandidate(input,NeverSolver).vias,0);
  assert.equal(solveTwoLayerCandidate(input,NeverSolver).segments,1);
  assert.equal(JSON.stringify(input),before);
  assert.equal("experimentalFastPaths" in topSolverInput(input),false);
  assert.throws(()=>solveTopCandidate({...input,experimentalFastPaths:false},NeverSolver),/solver invoked/);
  const elbow={...input,obstacles:[block(0,0,1,1)]};
  assert.equal(tryAuditedTopPath(elbow).segments,2);
  assert.equal(tryAuditedTopPath({...input,obstacles:[block(0,0,1,1),block(-3,0,1,1),block(3,0,1,1)]}),null);
  assert.throws(()=>tryAuditedTopPath({...input,minTraceWidth:0}),/minimum trace width/);
});
test("partitioned diagonal envelopes retain copper coverage with bounded obstacle count",()=>{
  const copper={segments:[{from:{x:0,y:0},to:{x:3,y:4},width:.3,layer:"top"},{from:{x:3,y:4},to:{x:3,y:5},width:.3,layer:"bottom"}],vias:[{x:3,y:4,diameter:.8}]};
  const before=JSON.stringify(copper),o=batchCopperObstacles(copper,true);
  assert.equal(o.length,7);assert.deepEqual(batchCopperObstacles(copper,false),copperObstacles(copper));
  assert.equal(JSON.stringify(copper),before);
  assert.ok(o.slice(0,5).every(x=>x.connectedTo.length===0&&x.width<=1.300000001&&x.layers[0]==="top"));
  assert.deepEqual(o.at(-1).layers,["top","bottom"]);
  const contains=(x,y,r)=>{const t=r.ccwRotationDegrees*Math.PI/180,dx=x-r.center.x,dy=y-r.center.y;return Math.abs(dx*Math.cos(t)+dy*Math.sin(t))<=r.width/2+1e-8&&Math.abs(-dx*Math.sin(t)+dy*Math.cos(t))<=r.height/2+1e-8};
  for(let i=0;i<=50;i++)for(let j=0;j<16;j++){const t=j*Math.PI/8;assert.ok(o.slice(0,5).some(r=>contains(3*i/50+.15*Math.cos(t),4*i/50+.15*Math.sin(t),r)))}
  assert.equal(batchCopperObstacles({segments:[{...copper.segments[0],to:{x:100,y:100}}],vias:[]},true).length,32);
});

import {tryAuditedVisibilityPath} from "../scripts/obstacle-solver.js";
test("bounded visibility detour handles blocked shortcuts, layer filtering and rotated obstacles",()=>{
  const block=(x,y,width,height,layer="top")=>({type:"rect",center:{x,y},width,height,layers:[layer],connectedTo:[]});
  const input={layerCount:2,minTraceWidth:.2,minCopperClearance:.22,experimentalFastPaths:true,bounds:{minX:-8,maxX:8,minY:-8,maxY:8},connections:[{name:"N",pointsToConnect:[{x:-4,y:0,layer:"top"},{x:4,y:0,layer:"top"}]}],obstacles:[block(0,0,2,4)]};
  const before=JSON.stringify(input);
  assert.equal(tryAuditedTopPath(input),null);
  const detour=tryAuditedVisibilityPath(input);
  assert.equal(detour.segments,3);
  assert.equal(detour.waypoints.length,2);
  class NeverSolver{constructor(){throw Error("solver invoked")}}
  assert.deepEqual(solveTopCandidate(input,NeverSolver),detour);
  assert.equal(solveTwoLayerCandidate(input,NeverSolver).vias,0);
  assert.equal(JSON.stringify(input),before);
  assert.equal(tryAuditedVisibilityPath({...input,obstacles:[block(0,0,2,16)]}),null);
  assert.equal(tryAuditedVisibilityPath(input,{deadline:0}),null);
  assert.equal(tryAuditedVisibilityPath({...input,obstacles:Array(129).fill(block(0,0,2,4))}),null);
  assert.equal(tryAuditedVisibilityPath({...input,obstacles:[block(0,0,2,4,"bottom")]}).segments,1);
  assert.equal(tryAuditedVisibilityPath({...input,obstacles:[block(-4,0,1,1)]}),null);
  for(const angle of [15,45,90,135])assert.ok(tryAuditedVisibilityPath({...input,obstacles:[{...block(0,0,2,4),ccwRotationDegrees:angle}]})?.segments>=2);
});

import {tryAuditedViaEscape} from "../scripts/obstacle-solver.js";
test("bounded two-via escape crosses a top barrier without placing vias in pads or bypassing bottom clearance",()=>{
  const block=(x,y,width,height,layers=["top"],connectedTo=[])=>({type:"rect",center:{x,y},width,height,layers,connectedTo});
  const input={layerCount:2,minTraceWidth:.2,minCopperClearance:.22,experimentalFastPaths:true,bounds:{minX:-8,maxX:8,minY:-8,maxY:8},connections:[{name:"N",pointsToConnect:[{x:-4,y:0,layer:"top"},{x:4,y:0,layer:"top"}]}],obstacles:[block(0,0,2,16),block(-4,0,1,1,["top"],["N"]),block(4,0,1,1,["top"],["N"])]};
  const before=JSON.stringify(input);
  const candidate=tryAuditedViaEscape(input);
  assert.equal(candidate.vias,2);assert.equal(candidate.width,.2);
  assert.equal(candidate.waypoints.filter(p=>p.via).length,2);
  assert.equal(tryAuditedVisibilityPath(input),null);
  class NeverSolver{constructor(){throw Error("solver invoked")}}
  assert.deepEqual(solveTwoLayerCandidate(input,NeverSolver),candidate);
  assert.equal(JSON.stringify(input),before);
  assert.equal(tryAuditedViaEscape({...input,obstacles:[...input.obstacles,block(0,0,16,16,["bottom"])]}),null);
  assert.equal(tryAuditedViaEscape(input,{deadline:0}),null);
  assert.equal(tryAuditedViaEscape({...input,minTraceWidth:.7}),null);
  for(const p of candidate.waypoints.filter(p=>p.via)){
    assert.equal(p.via.diameter,.6);assert.equal(p.via.drill,.3);
    for(const x of [-4,4])assert.ok(Math.abs(p.x-x)>.5+.3+.22||Math.abs(p.y)>.5+.3+.22);
  }
  assert.throws(()=>solveTwoLayerCandidate({...input,experimentalFastPaths:false},NeverSolver),/solver invoked/);
  assert.throws(()=>tryAuditedViaEscape({...input,minTraceWidth:NaN}),/minimum trace width/);
});

import {retryExperimentalRoutingOrders} from "../scripts/obstacle-solver.js";
test("experimental failed-net-first retries reserve time and never reuse partial order",()=>{
  const nets=["A","B","C"].map(name=>({name})),before=JSON.stringify(nets),calls=[];
  let clock=1000;
  const failure=(name,msg="solver budget exhausted")=>Object.assign(Error("Obstacle router: "+msg),{routingNet:name});
  const result=retryExperimentalRoutingOrders(nets,(order,limit)=>{
    calls.push({order:order.map(c=>c.name),limit});
    if(calls.length===1){clock=limit;throw failure("B")}
    return ["complete"];
  },31000,()=>clock);
  assert.deepEqual(result,["complete"]);
  assert.deepEqual(calls,[{order:["A","B","C"],limit:21000},{order:["B","A","C"],limit:26000}]);
  assert.equal(JSON.stringify(nets),before);
  calls.length=0;clock=1000;
  assert.deepEqual(retryExperimentalRoutingOrders(nets,(order,limit)=>{
    calls.push(order.map(c=>c.name));
    if(calls.length===1){clock=limit;throw failure("C")}
    if(calls.length===2){clock=limit;throw failure("A","via copper clearance")}
    return order.map(c=>c.name);
  },31000,()=>clock),["C","B","A"]);
  assert.deepEqual(calls,[["A","B","C"],["C","A","B"],["C","B","A"]]);
  calls.length=0;clock=1000;
  assert.throws(()=>retryExperimentalRoutingOrders(nets,order=>{
    calls.push(order);throw Error("Obstacle router: terminal identity mismatch");
  },31000,()=>clock),/terminal identity mismatch/);
  assert.equal(calls.length,1);
  calls.length=0;
  assert.throws(()=>retryExperimentalRoutingOrders(nets,(order,limit)=>{
    calls.push(order);clock=31000;throw failure("B");
  },31000,()=>clock),/solver budget exhausted/);
  assert.equal(calls.length,1);
  calls.length=0;clock=1000;
  assert.throws(()=>retryExperimentalRoutingOrders(nets.slice(0,2),order=>{
    calls.push(order.map(c=>c.name));throw failure("B");
  },31000,()=>clock),/routing orders failed/);
  assert.deepEqual(calls,[["A","B"],["B","A"]]);
  assert.deepEqual(retryExperimentalRoutingOrders(nets,order=>order,31000,()=>clock),nets);
});

import {boundedVisibilityPoints} from "../scripts/obstacle-solver.js";
test("shared visibility search detours a blocked bottom crossing without changing obstacles",()=>{
  const a={x:-5,y:0},b={x:5,y:0},bounds={minX:-10,maxX:10,minY:-10,maxY:10};
  const obstacles=[{center:{x:0,y:0},width:2,height:4,layers:["bottom"],type:"rect",connectedTo:[]}];
  const before=JSON.stringify(obstacles);
  const points=boundedVisibilityPoints(a,b,obstacles,bounds,.2,.22);
  assert.ok(points&&points.length>=4);
  assert.deepEqual(points[0],a);
  assert.deepEqual(points.at(-1),b);
  assert.ok(points.slice(1,-1).every(p=>Math.abs(p.y)>2.32));
  assert.equal(JSON.stringify(obstacles),before);
  assert.equal(boundedVisibilityPoints(a,b,obstacles,bounds,.2,.22,Date.now()-1),null);
  assert.equal(boundedVisibilityPoints(a,b,[{...obstacles[0],height:30}],bounds,.2,.22),null);
  assert.equal(boundedVisibilityPoints(a,b,Array(129).fill(obstacles[0]),bounds,.2,.22),null);
});

import {validateTopResult,validateTwoLayerResult} from "../scripts/obstacle-solver.js";
test("experimental oriented copper envelopes preserve clearance without AABB overblocking",()=>{

  const input={layerCount:2,minTraceWidth:.2,minCopperClearance:.22,experimentalFastPaths:true,bounds:{minX:-8,maxX:8,minY:-8,maxY:8},connections:[{name:"N",pointsToConnect:[{x:-3,y:-1,layer:"top"},{x:1,y:3,layer:"top"}]}],obstacles:[{type:"rect",center:{x:0,y:0},width:5,height:.3,ccwRotationDegrees:45,layers:["top"],connectedTo:[]}]};
  const before=JSON.stringify(input);
  const output=i=>({traces:[{type:"pcb_trace",route:i.connections[0].pointsToConnect.map(p=>({...p,route_type:"wire",width:.2}))}]});
  assert.equal(tryAuditedTopPath(input).segments,1);
  assert.equal(validateTwoLayerResult(input,output(input)).segments,1);
  assert.throws(()=>validateTopResult({...input,experimentalFastPaths:false},output(input)),/copper clearance/);
  assert.equal(topSolverInput(input).obstacles[0].ccwRotationDegrees,0);
  const cross={...input,connections:[{name:"N",pointsToConnect:[{x:-3,y:3,layer:"top"},{x:3,y:-3,layer:"top"}]}]};
  for(const fn of [validateTopResult,validateTwoLayerResult])assert.throws(()=>fn(cross,output(cross)),/copper clearance/);
  assert.ok(tryAuditedVisibilityPath(cross)?.segments>=2);
  // Parallel wires at a distance below/above the required rectangle+trace margin.
  for(const angle of [15,45,90,135,-30]){
    const a=angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
    for(const [offset,safe] of [[.46,false],[.49,true]]){
      const p=x=>({x:x*c-offset*s,y:x*s+offset*c,layer:"top"});
      const v={...input,obstacles:[{...input.obstacles[0],ccwRotationDegrees:angle}],connections:[{name:"N",pointsToConnect:[p(-3),p(3)]}]};
      for(const fn of [validateTopResult,validateTwoLayerResult]){
        if(safe)assert.equal(fn(v,output(v)).segments,1);
        else assert.throws(()=>fn(v,output(v)),/copper clearance/);
      }
    }
  }
  assert.equal(JSON.stringify(input),before);
});


import {routedProbeCopper} from "../scripts/imported-kicad-outlines.js";
test("routed probe checks pad net identity and exact top-level copper",()=>{
  const board='(kicad_pcb (net 1 "/N") (footprint "x" (property "Reference" "U1") (pad "1" smd rect (net 1 "/N"))) (footprint "x" (property "Reference" "U2") (pad "1" smd rect (net 1 "/N"))) (segment (net 1)) (via (net 1)))';
  const project={nets:[{name:"N",pins:[{ref:"U1",pin:"1"},{ref:"U2",pin:"1"}]}]};
  assert.deepEqual(routedProbeCopper(board,project),{segments:["(segment (net 1))"],vias:["(via (net 1))"],pins:2});
  for(const bad of [
    board.replace('(net 1 "/N"))) (segment','(net 2 "/N"))) (segment'),
    board.replace('(via (net 1))','(arc (net 1))'),
    board.replace('(net 1 "/N") (footprint','(net 1 "/N") (net 2 "/N") (footprint'),
    board.replace('(pad "1" smd rect','(pad "2" smd rect')
  ])assert.throws(()=>routedProbeCopper(bad,project));
});

test("update adopted/manual route geometry atomically without changing identity or eligibility",()=>{
  const p=fixture(),q=edit(p,draft(p)),original=JSON.stringify(q),id=q.routes[0].id;
  const update={type:"update-route",id,width:.3,waypoints:[{x:-2,y:4,via:{diameter:.8,drill:.4}},{x:2,y:4,via:{diameter:.8,drill:.4}}]};
  const next=edit(q,update),route=next.routes[0];
  assert.deepEqual(route,{...q.routes[0],width:update.width,waypoints:update.waypoints});
  assert.deepEqual(applyTransaction(q,{version:1,baseProject:q,edits:[update]},catalog),next);
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(next)),catalog),next);
  assert.equal(routeCopper(next,syntheticGeometry(next),route).vias.length,2);
  assert.equal(inspectProject(next,catalog).orderReady,false);
  for(const patch of [{id:"T999"},{width:0},{waypoints:[] ,width:6},{waypoints:[{x:1000,y:0}]},{waypoints:[update.waypoints[0]]},{waypoints:null}])
    assert.throws(()=>edit(q,{...update,...patch}));
  assert.equal(JSON.stringify(q),original);
  assert.deepEqual(next.nets,q.nets);
  assert.deepEqual(next.components,q.components);
});

test("native graphical draft preserves explicit destinations and rejects unsafe transitions",()=>{
  const p=fixture();p.schemaVersion=2;p.board.copperLayerCount=4;
  const f=syntheticGeometry(p),n=p.nets[0],before=JSON.stringify(p);
  let d=beginRouteDraft(p,f,n.pins[0],.25);
  const v=toLayer=>({diameter:.8,drill:.4,toLayer});
  assert.throws(()=>appendRouteWaypoint(p,d,{x:-2,y:-2},v("top")),/destination/);
  assert.throws(()=>appendRouteWaypoint(p,d,{x:-2,y:-2},{diameter:.8,drill:.4}),/destination/);
  d=appendRouteWaypoint(p,d,{x:-2,y:-2},v("inner1"));
  assert.equal(routeDraftCopper(d).layer,"inner1");
  assert.throws(()=>finishRouteDraft(p,f,d,n.pins[1]),/return to top/);
  d=appendRouteWaypoint(p,d,{x:0,y:-2},v("inner2"));
  assert.equal(routeDraftCopper(d).layer,"inner2");
  d=appendRouteWaypoint(p,d,{x:2,y:-2},v("top"));
  const e=finishRouteDraft(p,f,d,n.pins[1]);
  const q=applyEdit(p,e,catalog,true);
  assert.deepEqual(routeCopper(q,f,q.routes[0]).segments.map(s=>s.layer),["top","inner1","inner2","top"]);
  assert.deepEqual(q.routes[0].waypoints.map(w=>w.via.toLayer),["inner1","inner2","top"]);
  assert.equal(JSON.stringify(p),before);
  assert.throws(()=>appendRouteWaypoint(fixture(),beginRouteDraft(fixture(),f,n.pins[0],.25),{x:0,y:-2},v("inner1")),/schema version 2/);
});

import {parseNativeWaypoints,formatNativeWaypoints} from "../site/route-geometry.js";
test("native numeric route editing keeps explicit via layers and validates text",()=>{
  const p=fixture();p.schemaVersion=2;p.board.copperLayerCount=4;
  const f=syntheticGeometry(p),n=p.nets[0];
  const points=parseNativeWaypoints("-2,3,.8,.4,inner1\n0,3,.8,.4,inner2\n2,3,.8,.4,top");
  assert.deepEqual(parseNativeWaypoints(formatNativeWaypoints(points)),points);
  assert.deepEqual(parseNativeWaypoints(""),[]);
  const q=applyEdit(p,{type:"add-route",from:n.pins[0],to:n.pins[1],width:.25,waypoints:points},catalog,true);
  const before=JSON.stringify(q),r=q.routes[0];
  const changed=parseNativeWaypoints("-2,2.5,.8,.4,inner2\n0,2.5,.8,.4,inner1\n2,2.5,.8,.4,top");
  const update={type:"update-route",id:r.id,width:.3,waypoints:changed};
  const next=applyEdit(q,update,catalog,true);
  assert.deepEqual(next.routes[0],{...r,width:.3,waypoints:changed});
  assert.deepEqual(routeCopper(next,f,next.routes[0]).segments.map(s=>s.layer),["top","inner2","inner1","top"]);
  assert.deepEqual(next.components,q.components);
  assert.deepEqual(next.nets,q.nets);
  for(const bad of ["1,2,.8,.4","NaN,2","0x12,2","1,2,.8,.4,unknown","1,2\n\n3,4"])assert.throws(()=>parseNativeWaypoints(bad));
  assert.throws(()=>applyEdit(q,{...update,waypoints:changed.slice(0,2)},catalog,true));
  assert.equal(JSON.stringify(q),before);
});

test("native four-layer clearance separates inner layers and checks through-vias on every layer",()=>{
  const component=(ref,x,y)=>({ref,lcsc:"C1",pcb:{x,y,rotation:0}});
  const footprints={parts:{C1:{pads:[{pin:"1",x:0,y:0}]}}};
  const pin=ref=>({ref,pin:"1"});
  const via=(x,y,toLayer)=>({x,y,via:{diameter:.8,drill:.4,toLayer}});
  const route=(id,net,from,to,waypoints)=>({id,net,from:pin(from),to:pin(to),width:.2,waypoints});
  const project={schemaVersion:2,board:{width:20,height:20,copperLayerCount:4},components:[
    component("A",-5,0),component("B",5,0),component("C",0,-5),component("D",0,5)
  ],routes:[route("T1","A","A","B",[via(-3,0,"inner1"),via(3,0,"top")]),
    route("T2","B","C","D",[via(0,-3,"inner1"),via(0,3,"top")])]};
  const before=JSON.stringify(project);
  const scan=()=>inspectDraftClearance(project,footprints,.2);
  const crossing=scan();
  assert.equal(crossing.complete,true);
  assert.equal(crossing.totalFindings,1);
  assert.equal(crossing.findings[0].layer,"inner1");
  assert.equal(crossing.findings[0].kind,"overlap");
  assert.equal(crossing.orderReady,false);
  assert.equal(JSON.stringify(project),before);
  project.routes[1].waypoints[0].via.toLayer="inner2";
  assert.equal(scan().totalFindings,0);
  // Through-via on the other route's inner1 track, despite destination inner2.
  project.routes[1].waypoints[0].y=0;
  const collision=scan();
  assert.ok(collision.findings.some(f=>f.layer==="inner1"&&[f.a,f.b].includes("T2:V1")));
  project.routes[1].net="A";
  assert.equal(scan().totalFindings,0);
  project.routes[1].from=pin("missing");
  assert.equal(scan().complete,false);
  assert.equal(scan().unavailable.length,1);
  const shape=layer=>({id:"X",net:"A",layer,a:{x:0,y:0},b:{x:1,y:0},radius:.1});
  for(const layer of ["top","inner1","inner2","bottom"])
    assert.equal(scanCopperClearance([shape(layer)],.2,{copperLayerCount:4}).complete,true);
  assert.throws(()=>scanCopperClearance([shape("inner1")]),/Invalid draft copper primitive/);
  assert.throws(()=>scanCopperClearance([],.2,{copperLayerCount:3}),/Invalid draft copper stack/);
  assert.throws(()=>scanCopperClearance([shape("bogus")],.2,{copperLayerCount:4}),/Invalid draft copper primitive/);
  assert.equal(scanCopperClearance([shape("inner1")],.2,{copperLayerCount:4,maxItems:0}).complete,false);
});

import {placedPadGeometry,padPoint} from "../site/footprint-preview.js";
test("side-aware pad and route kernel is explicit and legacy design paths remain top-only",()=>{
  const pad={x:2,y:1,rotation:30};
  for(const [rotation,x,y,angle] of [[0,-2,1,330],[90,-1,-2,60],[180,2,-1,150],[270,1,2,240]]){
    const actual=placedPadGeometry({x:0,y:0,rotation,side:"bottom"},pad);
    assert.ok(Math.abs(actual.x-x)<1e-9&&Math.abs(actual.y-y)<1e-9);
    assert.equal(actual.rotation,angle);assert.equal(actual.layer,"bottom");
  }
  assert.throws(()=>padPoint({x:0,y:0,rotation:0,side:"bottom"},pad),/explicit/);
  assert.throws(()=>placedPadGeometry({x:0,y:0,rotation:0,side:null},pad),/side/);
  for(const name of ["native-resistors","native-rc"]){
    const p=read("../projects/"+name+"/native.json"),f=syntheticGeometry(p);
    p.schemaVersion=2;p.board.copperLayerCount=4;
    const net=p.nets.find(n=>n.pins.length===2),[from,to]=net.pins;
    const source=p.components.find(c=>c.ref===from.ref),target=p.components.find(c=>c.ref===to.ref);
    source.pcb={x:-5,y:0,rotation:90,side:"top"};
    target.pcb={x:5,y:0,rotation:270,side:"bottom"};
    const before=JSON.stringify(p),route={from,to,width:.25,layer:"top",waypoints:[{x:0,y:2,via:{diameter:.6,drill:.3,toLayer:"bottom"}}]};
    const opts={allowBottom:true},a=routeCopper(p,f,route,opts);
    assert.deepEqual(a.segments.map(s=>s.layer),["top","bottom"]);
    assert.equal(a.vias.length,1);
    assert.throws(()=>routeCopper(p,f,route),/explicit/);
    assert.throws(()=>routeCopper(p,f,{...route,waypoints:[]},opts),/destination/);
    assert.throws(()=>routeCopper(p,f,{...route,layer:"bottom"},opts),/start layer/);
    assert.throws(()=>routeCopper({...p,schemaVersion:1},f,route,opts),/four-layer/);
    assert.equal(JSON.stringify(p),before);
    source.pcb.side="bottom";
    const b=routeCopper(p,f,{...route,layer:"bottom",waypoints:[]},opts);
    assert.deepEqual(b.segments.map(s=>s.layer),["bottom"]);assert.equal(b.vias.length,0);
    const c=routeCopper(p,f,{...route,layer:"bottom",waypoints:[{x:-2,y:2,via:{diameter:.6,drill:.3,toLayer:"inner1"}},{x:2,y:2,via:{diameter:.6,drill:.3,toLayer:"bottom"}}]},opts);
    assert.deepEqual(c.segments.map(s=>s.layer),["bottom","inner1","bottom"]);
    assert.throws(()=>validateProject(p,catalog,true),/component side/);
  }
});


import {routeEndpointGeometry} from "../site/route-geometry.js";
test("explicit two-layer plated endpoints share route geometry without enabling ordinary routes",()=>{
  const component=(ref,lcsc,x,rotation=0)=>({ref,lcsc,pcb:{x,y:0,rotation}});
  const p={schemaVersion:1,board:{width:40,height:30},components:[
    component("J1","C1",-8,90),component("J2","C1",8,180),component("R1","C2",6)]};
  const f={parts:{C1:{pads:[{pin:"1",x:1.25,y:0,shape:"circle",radius:.9,drill:1}]},
    C2:{pads:[{pin:"1",x:-1,y:0,shape:"rect",width:1,height:1}]}}};
  const a={ref:"J1",pin:"1"},b={ref:"J2",pin:"1"},c={ref:"R1",pin:"1"};
  const options={platedRefs:new Set(["J1","J2"])};
  const path=(from,to,layer,waypoints=[])=>({from,to,layer,waypoints,width:.3});
  const before=JSON.stringify([p,f]);
  assert.deepEqual(routeEndpointGeometry(p,f,a,options),{x:-8,y:1.25,layers:["top","bottom"]});
  assert.deepEqual(routeEndpointGeometry(p,f,c,options),{x:5,y:0,layers:["top"]});
  assert.throws(()=>routeEndpointGeometry(p,f,a),/explicit identity/);
  assert.throws(()=>routeCopper(p,f,path(a,b,"bottom")),/explicit identity/);
  assert.throws(()=>routeEndpointGeometry(p,f,c,{platedRefs:new Set(["R1"])}),/plated endpoint/);
  assert.throws(()=>routeEndpointGeometry({...p,schemaVersion:2},f,a,options),/two-layer/);
  assert.throws(()=>routeEndpointGeometry(p,f,a,{...options,allowBottom:true}),/two-layer/);
  assert.throws(()=>routeEndpointGeometry(p,f,a,{platedRefs:new Set(["J2"])}),/explicit identity/);
  assert.equal(routeCopper(p,f,path(a,b,"bottom"),options).segments[0].layer,"bottom");
  assert.equal(routeCopper(p,f,path(a,c,"top"),options).segments[0].layer,"top");
  assert.throws(()=>routeCopper(p,f,path(a,c,"bottom"),options),/finish layer/);
  assert.throws(()=>routeCopper(p,f,path(c,a,"bottom"),options),/start layer/);
  assert.throws(()=>routeCopper(p,f,path(a,b,"inner1"),options),/start layer/);
  const via={x:0,y:3,via:{diameter:.7,drill:.3}};
  const transition=routeCopper(p,f,path(a,c,"bottom",[via]),options);
  assert.deepEqual(transition.segments.map(s=>s.layer),["bottom","top"]);
  assert.deepEqual(transition.vias,[{x:0,y:3,diameter:.7,drill:.3}]);
  assert.deepEqual(routeCopper(p,f,path(c,b,"top",[via]),options).segments.map(s=>s.layer),["top","bottom"]);
  assert.throws(()=>routeCopper(p,f,path(c,a,"top",[{...via,via:{diameter:.2,drill:.3}}]),options),/through-via/);
  assert.throws(()=>routeCopper(p,f,path(a,b,"top",[{x:99,y:0}]),options),/outside board/);
  assert.throws(()=>routeCopper(p,f,path(a,b,"top",[{x:-8,y:1.25}]),options),/Zero-length/);
  assert.equal(JSON.stringify([p,f]),before);
});

import {inspectCommonPreviewClearance} from "../site/copper-clearance.js";
test("common committed preview clearance is layer-aware, net-aware and bounded in scope",()=>{
  const segment=(net,layer,y)=>({routeId:net,net,layer,width:.3,from:{x:-2,y},to:{x:2,y}});
  const project={schemaVersion:3,board:{width:20,height:20},nets:[]};
  const preview={pads:[],segments:[segment("A","top",0),segment("B","top",.4)]};
  const snapshot=JSON.stringify([project,preview]);
  assert.equal(inspectCommonPreviewClearance(project,preview).totalFindings,1);
  assert.equal(inspectCommonPreviewClearance(project,preview,.05).totalFindings,0);
  assert.equal(JSON.stringify([project,preview]),snapshot);
  preview.segments[1].layer="bottom";
  assert.equal(inspectCommonPreviewClearance(project,preview).totalFindings,0);
  preview.segments[1].layer="top";preview.segments[1].net="A";
  assert.equal(inspectCommonPreviewClearance(project,preview).totalFindings,0);
  const four={...project,schemaVersion:4,board:{...project.board,copperLayerCount:4}};
  const inner={pads:[],segments:[segment("A","inner2",0)],vias:[{x:0,y:0,diameter:.6,drill:.3,net:"B"}]};
  assert.equal(inspectCommonPreviewClearance(four,inner).findings[0].layer,"inner2");
  const pad={ref:"J1",pin:"1",x:0,y:0,shape:"circle",radius:.5,drill:.3,layer:"top"};
  assert.equal(inspectCommonPreviewClearance(four,{pads:[pad],segments:inner.segments}).totalFindings,1);
  const rounded=inspectCommonPreviewClearance(four,{pads:[{...pad,shape:"pill"}],segments:[]});
  assert.equal(rounded.complete,false);assert.equal(rounded.unavailable.length,1);assert.equal(rounded.orderReady,false);
  const edge=inspectCommonPreviewClearance(project,{pads:[],segments:[{...segment("A","top",9.8)}]});
  assert.ok(edge.findings.some(f=>f.kind==="board-edge"));
  assert.throws(()=>inspectCommonPreviewClearance(project,preview,NaN));
});

import {inspectCommonViaHoles,formatViaHoles} from "../site/copper-clearance.js";
test("common through-via advisory counts each physical hole once in either stack",()=>{
  for(const schemaVersion of [3,4]){
    const project={schemaVersion,routes:[{id:"T1",waypoints:[
      {x:0,y:0,via:{diameter:.5,drill:.2}},
      {x:.35,y:0,via:{diameter:.6,drill:.3}}
    ]},{id:"T2",waypoints:[{x:4,y:0}]}]};
    const original=JSON.stringify(project), report=inspectCommonViaHoles(project);
    assert.equal(report.viaCount,2);
    assert.equal(report.complete,true);
    assert.equal(report.orderReady,false);
    assert.deepEqual(report.findings.map(f=>f.kind).sort(),["drill","hole-gap"]);
    assert.match(formatViaHoles(report),/2 穴/);
    assert.equal(JSON.stringify(project),original);
    assert.equal(inspectCommonViaHoles(project,{maxItems:1}).complete,false);
    assert.equal(inspectCommonViaHoles(project,{maxComparisons:0}).complete,false);
    project.routes[0].waypoints[0].via=null;
    assert.equal(inspectCommonViaHoles(project).complete,false);
  }
  const cross={schemaVersion:4,routes:[{id:"A",waypoints:[{x:0,y:0,via:{diameter:.7,drill:.3,toLayer:"inner1"}}]},
    {id:"B",waypoints:[{x:.4,y:0,via:{diameter:.7,drill:.3,toLayer:"bottom"}}]}]};
  assert.deepEqual(inspectCommonViaHoles(cross).findings.map(f=>f.kind),["hole-gap"]);
  assert.equal(inspectCommonViaHoles({schemaVersion:3,routes:[]}).viaCount,0);
  assert.throws(()=>inspectCommonViaHoles({schemaVersion:2,routes:[]}));
  assert.throws(()=>inspectCommonViaHoles(cross,{minDrill:NaN}));
});
