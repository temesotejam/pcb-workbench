import test from "node:test";
import assert from "node:assert/strict";
import {topSolverInput,validateTopResult,solveTopCandidate,solveTopCandidates,appendCandidate,twoLayerSolverInput,validateTwoLayerResult,solveTwoLayerCandidate,solveTwoLayerCandidates,solveQualifiedMixedCandidates,retryExperimentalRoutingOrders} from "../scripts/obstacle-solver.js";
const input={layerCount:2,minTraceWidth:.2,bounds:{minX:-5,maxX:5,minY:-5,maxY:5},connections:[{name:"RETURN",pointsToConnect:[{x:-4,y:0,layer:"top"},{x:4,y:0,layer:"top"}]}],obstacles:[{type:"rect",layers:["top"],center:{x:0,y:0},width:1,height:2,connectedTo:[]},{type:"rect",layers:["bottom"],center:{x:0,y:2},width:1,height:1,connectedTo:[]}]};
const out=points=>({traces:[{type:"pcb_trace",route:points.map(([x,y])=>({route_type:"wire",x,y,width:.2,layer:"top"}))}]});
const detour=out([[-4,0],[-2,2],[2,2],[4,0]]);
test("single-layer solver input preserves original and expands foreign copper",()=>{
 const before=JSON.stringify(input),p=topSolverInput(input);
 assert.equal(p.layerCount,1);assert.equal(p.obstacles.length,1);
 assert.equal(p.obstacles[0].width,1.4);assert.equal(p.bounds.minX,-4.5);
 assert.equal(JSON.stringify(input),before);
});
test("detour accepted, straight crossing and insufficient clearance rejected",()=>{
 assert.deepEqual(validateTopResult(input,detour),{name:"RETURN",width:.2,waypoints:[{x:-2,y:2},{x:2,y:2}],segments:3});
 assert.throws(()=>validateTopResult(input,out([[-4,0],[4,0]])),/copper clearance/);
 assert.throws(()=>validateTopResult(input,out([[-4,0],[-2,1.1],[2,1.1],[4,0]])),/copper clearance/);
 assert.throws(()=>validateTopResult(input,out([[-4,0],[-2,4.49],[4,0]])),/board-edge/);
});
test("rejects wrong endpoints, vias, changed widths and missing routes",()=>{
 assert.throws(()=>validateTopResult(input,out([[-3,0],[4,0]])),/terminal identity/);
 const via=structuredClone(detour);via.traces[0].route[1].route_type="via";
 assert.throws(()=>validateTopResult(input,via),/unsupported route/);
 const width=structuredClone(detour);width.traces[0].route[1].width=.3;
 assert.throws(()=>validateTopResult(input,width),/variable width/);
 assert.throws(()=>validateTopResult(input,{traces:[]}),/exactly one/);
 assert.throws(()=>topSolverInput({...input,connections:[]}),/requires one/);
});
test("solver adapter accepts reversed result and rejects explicit solver failure",()=>{
 class Good{step(){this.solved=true}getOutputSimpleRouteJson(){return out([[4,0],[2,2],[-2,2],[-4,0]])}}
 class Bad{step(){this.failed=true;this.error="test"}}
 assert.equal(solveTopCandidate(input,Good).segments,3);
 assert.throws(()=>solveTopCandidate(input,Bad),/solver failed: test/);
});
test("draft append keeps existing manual route immutable and rejects replacement",()=>{
 const project={nets:[{name:"RETURN",pins:[{ref:"R1",pin:"2"},{ref:"R2",pin:"2"}]}],routes:[{id:"T1",net:"SUPPLY"}]};
 const before=JSON.stringify(project),candidate=validateTopResult(input,detour),p=appendCandidate(project,candidate);
 assert.equal(p.routes[1].id,"T2");assert.deepEqual(p.routes[1].from,{ref:"R1",pin:"2"});
 assert.equal(JSON.stringify(project),before);
 assert.throws(()=>appendCandidate(p,candidate),/not untouched/);
});

test("pad-interior endpoints are explicitly joined to exact model centers",()=>{
 const p=structuredClone(input);
 for(const x of [-4,4])p.obstacles.push({type:"rect",layers:["top"],center:{x,y:0},width:.6,height:.8,ccwRotationDegrees:45,connectedTo:["RETURN"]});
 const candidate=validateTopResult(p,out([[3.8,0],[2,2],[-2,2],[-3.8,0]]));
 assert.deepEqual(candidate.waypoints,[{x:-3.8,y:0},{x:-2,y:2},{x:2,y:2},{x:3.8,y:0}]);
 assert.equal(candidate.segments,5);
 assert.throws(()=>validateTopResult(p,out([[-3.6,0],[-2,2],[2,2],[3.8,0]])),/terminal identity/);
 const noOwner=structuredClone(p);noOwner.obstacles.at(-1).connectedTo=[];
 assert.throws(()=>validateTopResult(noOwner,out([[-3.8,0],[-2,2],[2,2],[3.8,0]])),/terminal identity/);
 const ambiguous=structuredClone(p);ambiguous.obstacles.push(structuredClone(p.obstacles.at(-1)));
 assert.throws(()=>validateTopResult(ambiguous,out([[-3.8,0],[-2,2],[2,2],[3.8,0]])),/terminal identity/);
});
test("new terminal lead-ins are subject to foreign copper clearance",()=>{
 const p=structuredClone(input);
 p.obstacles.push({type:"rect",layers:["top"],center:{x:-4,y:0},width:1.5,height:1.5,connectedTo:["RETURN"]});
 p.obstacles.push({type:"rect",layers:["top"],center:{x:-4.1,y:0},width:.1,height:.1,connectedTo:[]});
 assert.throws(()=>validateTopResult(p,out([[-3.4,0],[-2,2],[2,2],[4,0]])),/copper clearance/);
});
test("solver input does not share obstacle centers with the source",()=>{
 const p=structuredClone(input),prepared=topSolverInput(p);
 prepared.obstacles[0].center.x=99;
 assert.equal(p.obstacles[0].center.x,0);
});

const batch={...input,obstacles:[],connections:[
 {name:"A",pointsToConnect:[{x:-2,y:0,layer:"top"},{x:2,y:0,layer:"top"}]},
 {name:"B",pointsToConnect:[{x:0,y:-4,layer:"top"},{x:0,y:4,layer:"top"}]}
]};
test("sequential batch adds first route as obstacle for the second and preserves source",()=>{
 const before=JSON.stringify(batch),seen=[];
 class Good{
  constructor(p){this.p=p;seen.push(p)}
  step(){this.solved=true}
  getOutputSimpleRouteJson(){return this.p.connections[0].name==="A"?out([[-2,0],[2,0]]):out([[0,-4],[3.5,-2],[3.5,2],[0,4]])}
 }
 const results=solveTopCandidates(batch,Good);
 assert.deepEqual(results.map(r=>r.name),["A","B"]);
 assert.equal(seen[1].obstacles.length,1);
 assert.equal(seen[1].obstacles[0].connectedTo.length,0);
 assert.ok(seen[1].obstacles[0].width>4.2);
 assert.equal(JSON.stringify(batch),before);
});
test("batch rejects a later crossing atomically and preflights unsupported nets",()=>{
 const before=JSON.stringify(batch);
 let calls=0;
 class Crossing{
  constructor(p){this.p=p;calls++}
  step(){this.solved=true}
  getOutputSimpleRouteJson(){return this.p.connections[0].name==="A"?out([[-2,0],[2,0]]):out([[0,-4],[0,4]])}
 }
 assert.throws(()=>solveTopCandidates(batch,Crossing),/copper clearance/);
 assert.equal(calls,2);
 assert.equal(JSON.stringify(batch),before);
 const invalid=structuredClone(batch);invalid.connections[1].pointsToConnect.push({x:1,y:1,layer:"top"});
 assert.throws(()=>solveTopCandidates(invalid,Crossing),/distinct untouched/);
 assert.equal(calls,2);
});

const twoLayer={...input,obstacles:[{type:"rect",layers:["top"],center:{x:0,y:0},width:1,height:9,connectedTo:[]}]};
const w=(x,layer,y=0)=>({route_type:"wire",x,y,width:.2,layer});
const v=(x,from_layer,to_layer,y=0)=>({route_type:"via",x,y,from_layer,to_layer});
const crossing=[w(-4,"top"),w(-2,"top"),v(-2,"top","bottom"),w(-2,"bottom"),w(2,"bottom"),v(2,"bottom","top"),w(2,"top"),w(4,"top")];
const trace=route=>({traces:[{type:"pcb_trace",route}]});
test("two-layer candidate preserves exact transitions and explicit via dimensions",()=>{
 const before=JSON.stringify(twoLayer),prepared=twoLayerSolverInput(twoLayer);
 assert.equal(prepared.layerCount,2);assert.equal(prepared.minViaDiameter,.6);
 const candidate=validateTwoLayerResult(twoLayer,trace(crossing));
 assert.deepEqual(candidate,{name:"RETURN",width:.2,waypoints:[{x:-2,y:0,via:{diameter:.6,drill:.3}},{x:2,y:0,via:{diameter:.6,drill:.3}}],segments:3,vias:2});
 const reversed=[...crossing].reverse().map(p=>p.route_type==="via"?{...p,from_layer:p.to_layer,to_layer:p.from_layer}:p);
 assert.deepEqual(validateTwoLayerResult(twoLayer,trace(reversed)),candidate);
 const project={nets:[{name:"RETURN",pins:[{ref:"R1",pin:"2"},{ref:"R2",pin:"2"}]}],routes:[]};
 assert.deepEqual(appendCandidate(project,candidate).routes[0].waypoints,candidate.waypoints);
 assert.equal(JSON.stringify(twoLayer),before);
});
test("two-layer validator rejects implicit layers, bottom obstruction and via-in-pad",()=>{
 assert.throws(()=>validateTwoLayerResult(twoLayer,trace(crossing.filter(p=>p.route_type!=="via"))),/layer change/);
 const bottom={type:"rect",layers:["bottom"],center:{x:0,y:0},width:1,height:1,connectedTo:[]};
 assert.throws(()=>validateTwoLayerResult({...twoLayer,obstacles:[...twoLayer.obstacles,bottom]},trace(crossing)),/copper clearance on bottom/);
 const viaPad={type:"rect",layers:["top"],center:{x:-2,y:0},width:.2,height:.2,connectedTo:["RETURN"]};
 assert.throws(()=>validateTwoLayerResult({...twoLayer,obstacles:[...twoLayer.obstacles,viaPad]},trace(crossing)),/via copper clearance/);
 const bad=structuredClone(crossing);bad[2].from_layer="bottom";
 assert.throws(()=>validateTwoLayerResult(twoLayer,trace(bad)),/unsupported two-layer geometry/);
});
test("two-layer mode retains bottom obstacles and invokes the existing solver",()=>{
 const p=structuredClone(twoLayer);
 p.obstacles.push({type:"rect",layers:["bottom"],center:{x:0,y:2},width:1,height:1,connectedTo:[]});
 class Good{constructor(prepared){assert.equal(prepared.layerCount,2);assert.equal(prepared.obstacles.length,2)}step(){this.solved=true}getOutputSimpleRouteJson(){return trace(crossing)}}
 assert.equal(solveTwoLayerCandidate(p,Good).vias,2);
 assert.throws(()=>twoLayerSolverInput({...p,layerCount:4}),/exactly two/);
});

test("two-layer shape failure identifies the actual rejected token and terminal",()=>{
 const malformed=structuredClone(crossing);
 malformed[2].to_layer="inner1";
 assert.throws(()=>validateTwoLayerResult(twoLayer,trace(malformed)),/invalid token.*"index":2.*"to_layer":"inner1"/);
 const wrongWidth=structuredClone(crossing);wrongWidth[1].width=0;
 assert.throws(()=>validateTwoLayerResult(twoLayer,trace(wrongWidth)),/invalid token.*"index":1.*"width":0/);
 const wrongTerminal=structuredClone(crossing);wrongTerminal[0].layer="bottom";
 assert.throws(()=>validateTwoLayerResult(twoLayer,trace(wrongTerminal)),/invalid terminals/);
});
const twoBatch={...twoLayer,obstacles:[],connections:[
 {name:"A",pointsToConnect:[{x:-4,y:0,layer:"top"},{x:4,y:0,layer:"top"}]},
 {name:"B",pointsToConnect:[{x:0,y:-4,layer:"top"},{x:0,y:4,layer:"top"}]}
]};
test("two-layer batch retains layer-specific track and through-via obstacles",()=>{
 const before=JSON.stringify(twoBatch),seen=[];
 class Good{
  constructor(p){this.p=p;seen.push(p)}
  step(){this.solved=true}
  getOutputSimpleRouteJson(){return this.p.connections[0].name==="A"?trace(crossing):trace([w(0,"top",-4),w(0,"top",4)])}
 }
 const candidates=solveTwoLayerCandidates(twoBatch,Good);
 assert.deepEqual(candidates.map(c=>[c.name,c.vias]),[["A",2],["B",0]]);
 assert.equal(seen[1].obstacles.filter(o=>o.layers.length===2).length,2);
 assert.equal(seen[1].obstacles.filter(o=>o.layers.length===1&&o.layers[0]==="bottom").length,1);
 assert.ok(seen[1].obstacles.every(o=>o.connectedTo.length===0));
 assert.equal(JSON.stringify(twoBatch),before);
});
test("two-layer batch rejects later bottom copper crossing atomically",()=>{
 const before=JSON.stringify(twoBatch);
 class Bad{
  constructor(p){this.p=p}
  step(){this.solved=true}
  getOutputSimpleRouteJson(){return this.p.connections[0].name==="A"?trace(crossing):trace([w(0,"top",-4),w(0,"top",-2),v(0,"top","bottom",-2),w(0,"bottom",-2),w(0,"bottom",2),v(0,"bottom","top",2),w(0,"top",2),w(0,"top",4)])}
 }
 assert.throws(()=>solveTwoLayerCandidates(twoBatch,Bad),/copper clearance on bottom/);
 assert.equal(JSON.stringify(twoBatch),before);
});

test("uniform narrower two-layer solver geometry is widened to the requested minimum",()=>{
 const narrow=structuredClone(crossing);
 for(const p of narrow)if(p.route_type==="wire")p.width=.15;
 const before=JSON.stringify(narrow);
 assert.deepEqual(validateTwoLayerResult(twoLayer,trace(narrow)),validateTwoLayerResult(twoLayer,trace(crossing)));
 assert.equal(JSON.stringify(narrow),before);
 narrow[1].width=.1;
 assert.throws(()=>validateTwoLayerResult(twoLayer,trace(narrow)),/variable width/);
});
test("widened candidate must pass clearance at the actual exported width",()=>{
 const narrow=structuredClone(crossing);
 for(const p of narrow)if(p.route_type==="wire")p.width=.15;
 const o={type:"rect",layers:["bottom"],center:{x:0,y:.39},width:.2,height:.2,connectedTo:[]};
 const p={...twoLayer,obstacles:[...twoLayer.obstacles,o]};
 assert.equal(validateTwoLayerResult({...p,minTraceWidth:.15},trace(narrow)).width,.15);
 assert.throws(()=>validateTwoLayerResult(p,trace(narrow)),/copper clearance on bottom/);
 assert.throws(()=>validateTwoLayerResult({...p,minTraceWidth:0},trace(narrow)),/invalid minimum trace width/);
});

test("optional reverse retry discards failed partial copper and preserves original result order",()=>{
 const before=JSON.stringify(twoBatch),seen=[];
 class OrderSensitive{
  constructor(p){this.p=p;seen.push([p.connections[0].name,p.obstacles.length])}
  step(){if(this.p.connections[0].name==="B"&&this.p.obstacles.length){this.failed=true;this.error="blocked by earlier route"}else this.solved=true}
  getOutputSimpleRouteJson(){return this.p.connections[0].name==="A"?trace(crossing):trace([w(0,"top",-4),w(0,"top",4)])}
 }
 assert.throws(()=>solveTwoLayerCandidates(twoBatch,OrderSensitive),/blocked by earlier route/);
 seen.length=0;
 const candidates=solveTwoLayerCandidates(twoBatch,OrderSensitive,{retryReverse:true});
 assert.deepEqual(seen.map(x=>x[0]),["A","B","B","A"]);
 assert.equal(seen[2][1],0);
 assert.deepEqual(candidates.map(c=>[c.name,c.vias]),[["A",2],["B",0]]);
 assert.equal(JSON.stringify(twoBatch),before);
});
test("reverse retry does not accept malformed geometry or partially successful batches",()=>{
 let calls=0;
 class Malformed{
  constructor(){calls++}step(){this.solved=true}getOutputSimpleRouteJson(){return trace([])}
 }
 assert.throws(()=>solveTwoLayerCandidates(twoBatch,Malformed,{retryReverse:true}),/unsupported two-layer geometry/);
 assert.equal(calls,1);
 class AlwaysBlocked{constructor(){calls++}step(){this.failed=true;this.error="blocked"}}
 assert.throws(()=>solveTwoLayerCandidates(twoBatch,AlwaysBlocked,{retryReverse:true}),/both routing orders failed/);
 assert.equal(calls,3);
});

import {copperObstacles} from "../scripts/autorouter-input.js";
test("top automatic routing avoids both manual via rings but can cross bottom-only copper",()=>{
 const obstacles=copperObstacles({segments:[{from:{x:-2,y:0},to:{x:2,y:0},width:.25,layer:"bottom"}],
   vias:[{x:-2,y:0,diameter:.6},{x:2,y:0,diameter:.6}]});
 const p={...input,obstacles};
 assert.equal(obstacles.length,3);
 assert.equal(topSolverInput(p).obstacles.length,2);
 assert.throws(()=>validateTopResult(p,out([[-4,0],[4,0]])),/copper clearance/);
 assert.equal(validateTopResult(p,out([[-4,0],[-4,1],[4,1],[4,0]])).segments,3);
 const across={...p,connections:[{name:"RETURN",pointsToConnect:[{x:0,y:-4,layer:"top"},{x:0,y:4,layer:"top"}]}]};
 assert.equal(validateTopResult(across,out([[0,-4],[0,4]])).segments,1);
});

test("qualified mixed fallback uses a fresh two-layer batch only after routing failure",()=>{
 const before=JSON.stringify(twoLayer), seen=[];
 class Solver{constructor(p){this.p=p;seen.push(p.layerCount)}step(){if(this.p.layerCount===1){this.failed=true;this.error="blocked"}else this.solved=true}getOutputSimpleRouteJson(){return trace(crossing)}}
 assert.equal(solveQualifiedMixedCandidates(twoLayer,Solver)[0].vias,2);
 assert.deepEqual(seen,[1,2]);assert.equal(JSON.stringify(twoLayer),before);
 class Invalid{constructor(p){assert.equal(p.layerCount,1)}step(){this.solved=true}getOutputSimpleRouteJson(){return {traces:[]}}}
 assert.throws(()=>solveQualifiedMixedCandidates(twoLayer,Invalid),/exactly one trace/);
 class Top{constructor(p){assert.equal(p.layerCount,1)}step(){this.solved=true}getOutputSimpleRouteJson(){return detour}}
 assert.equal(solveQualifiedMixedCandidates(input,Top)[0].segments,3);
});

// Independent IC copper rule is 0.22 mm; both layers must use it.
test("mixed IC profile rejects geometry that only passes legacy clearance",()=>{
 const p={...input,minCopperClearance:.22},saved=JSON.stringify(p);
 const prepared=topSolverInput(p),two=twoLayerSolverInput(p);
 assert.equal(prepared.obstacles[0].width,1.44);
 assert.equal(two.obstacles[0].width,1.44);
 assert.equal(Object.hasOwn(prepared,"minCopperClearance"),false);
 assert.equal(Object.hasOwn(two,"minCopperClearance"),false);
 const tight=out([[-4,0],[-2,-1.31],[2,-1.31],[4,0]]);
 assert.equal(validateTopResult(input,tight).segments,3);
 assert.equal(validateTwoLayerResult(input,tight).segments,3);
 assert.throws(()=>validateTopResult(p,tight),/copper clearance/);
 assert.throws(()=>validateTwoLayerResult(p,tight),/copper clearance/);
 assert.throws(()=>topSolverInput({...p,minCopperClearance:.19}),/invalid copper clearance/);
 assert.throws(()=>twoLayerSolverInput({...p,minCopperClearance:NaN}),/invalid copper clearance/);
 assert.equal(JSON.stringify(p),saved);
});

import {solveFourLayerCandidates} from "../scripts/obstacle-solver.js";
test("native route maps the audited bottom projection to an explicit inner layer",()=>{
 const p={...twoLayer,layerCount:4};
 const before=JSON.stringify(p);
 class Good{step(){this.solved=true}getOutputSimpleRouteJson(){return trace(crossing)}}
 const [c]=solveFourLayerCandidates(p,Good);
 assert.deepEqual(c.waypoints.map(q=>q.via.toLayer),["inner1","top"]);
 assert.equal(JSON.stringify(p),before);
});
test("native layer fallback retains foreign tracks but checks vias on all layers",()=>{
 const p={...twoLayer,layerCount:4,obstacles:[...twoLayer.obstacles,{type:"rect",layers:["inner1"],center:{x:0,y:0},width:1,height:1,connectedTo:[]}]};
 class Good{step(){this.solved=true}getOutputSimpleRouteJson(){return trace(crossing)}}
 assert.equal(solveFourLayerCandidates(p,Good)[0].waypoints[0].via.toLayer,"inner2");
 const viaBlock={type:"rect",layers:["bottom"],center:{x:-2,y:0},width:.2,height:.2,connectedTo:[]};
 assert.throws(()=>solveFourLayerCandidates({...p,obstacles:[...p.obstacles,viaBlock]},Good),/four-layer routing failed.*via copper clearance/);
});
test("native copper obstacle envelopes preserve inner layers and through-vias span all four",()=>{
 const o=copperObstacles({segments:[{from:{x:0,y:0},to:{x:1,y:1},width:.2,layer:"inner2"}],vias:[{x:1,y:1,diameter:.6}]},4);
 assert.deepEqual(o.map(q=>q.layers),[["inner2"],["top","inner1","inner2","bottom"]]);
 assert.throws(()=>copperObstacles({segments:[{from:{x:0,y:0},to:{x:1,y:1},width:.2,layer:"inner2"}],vias:[]}),/Invalid manual segment/);
});

import {nativeRouteGroups,nativeRouteMissing,nativeCompletionEdges,nativeZoneObstacles,assertNativeZoneReservation} from "../site/native-route-candidate.js";
test("native multi-terminal graph accepts untouched, complete and partial nets",()=>{
  for(let n=2;n<=8;n++){
    const pins=Array.from({length:n},(_,i)=>({ref:"R"+(i+1),pin:"1"}));
    const p={nets:[{name:"GND",pins}],routes:[]};
    assert.deepEqual([...nativeRouteMissing(p)],["GND"]);
    const routes=pins.slice(1).map((to,i)=>({net:"GND",from:pins[i],to}));
    const full={...p,routes},before=JSON.stringify(full);
    assert.equal(nativeRouteMissing(full).size,0);
    assert.equal(JSON.stringify(full),before);
    if(n>2){
      const partial={...p,routes:routes.slice(0,-1)};
      assert.deepEqual([...nativeRouteMissing(partial)],["GND"]);
      const groups=nativeRouteGroups(partial).get("GND");
      assert.deepEqual(nativeCompletionEdges(pins.map((_,i)=>({x:i,y:0})),groups),[[n-2,n-1]]);
    }
  }
});

test("native completion contracts disjoint manual groups, including cycles",()=>{
  const pins=Array.from({length:6},(_,i)=>({ref:"R"+(i+1),pin:"1"}));
  const route=(a,b)=>({net:"GND",from:pins[a],to:pins[b]});
  const p={nets:[{name:"GND",pins}],routes:[route(0,2),route(1,3),route(2,4),route(4,0)]};
  const before=JSON.stringify(p),groups=nativeRouteGroups(p).get("GND"),points=pins.map((_,i)=>({x:i,y:0}));
  const edges=nativeCompletionEdges(points,groups);
  assert.deepEqual(edges,[[0,1],[4,5]]);
  const full={...p,routes:[...p.routes,...edges.map(([a,b])=>route(a,b))]};
  assert.equal(nativeRouteMissing(full).size,0);
  assert.deepEqual(nativeCompletionEdges(points,nativeRouteGroups(full).get("GND")),[]);
  assert.equal(JSON.stringify(p),before);
  assert.throws(()=>nativeRouteGroups({...p,routes:[{net:"GND",from:pins[0],to:{ref:"R99",pin:"1"}}]}),/Invalid native route endpoint/);
  assert.throws(()=>nativeCompletionEdges([{x:0,y:0},{x:0,y:0}],["a","b"]),/Coincident/);
});

test("native unfilled zone reservations protect foreign tracks and all through-vias",()=>{
  const z={zones:[{layer:"inner1",net:"GND",clearance:.4,bounds:{xMin:-1,xMax:1,yMin:-2,yMax:2}}]};
  const [o]=nativeZoneObstacles(z);
  assert.ok(Math.abs(o.width-2.36)<1e-9);
  assert.ok(Math.abs(o.height-4.36)<1e-9);
  assert.deepEqual(o.connectedTo,["GND"]);
  const seg=(layer,x)=>({layer,from:{x,y:-4},to:{x,y:4},width:.2});
  const audit=(net,segments,vias=[])=>assertNativeZoneReservation(z,net,{segments,vias});
  assert.throws(()=>audit("SIG",[seg("inner1",0)]),/reserved zone/);
  audit("GND",[seg("inner1",0)]);
  audit("SIG",[seg("inner2",0)]);
  assert.throws(()=>audit("SIG",[seg("inner1",1.49)]),/reserved zone/);
  audit("SIG",[seg("inner1",1.51)]);
  assert.throws(()=>audit("GND",[],[{x:0,y:0,diameter:.6}]),/reserved zone/);
  assert.throws(()=>audit("SIG",[],[{x:1.69,y:0,diameter:.6}]),/reserved zone/);
  audit("SIG",[],[{x:1.71,y:0,diameter:.6}]);
  assert.deepEqual(nativeZoneObstacles({}),[]);
});


test("explicit detached side-aware routing preserves terminal layer and all-stack via checks",()=>{
 const p={...input,layerCount:4,experimentalFastPaths:true,obstacles:[],connections:[{name:"RETURN",pointsToConnect:[{x:-4,y:0,layer:"top"},{x:4,y:0,layer:"bottom"}]}]};
 const before=JSON.stringify(p);
 class NoSolver{constructor(){throw Error("unexpected fallback")}}
 const [mixed]=solveFourLayerCandidates(p,NoSolver,Date.now()+10000,{sideAware:true});
 assert.equal(mixed.vias,1);assert.equal(mixed.waypoints[0].via.toLayer,"bottom");
 assert.equal(JSON.stringify(p),before);
 assert.throws(()=>solveFourLayerCandidates(p,NoSolver),/requires native/);
 const blocked={...p,obstacles:[{type:"rect",layers:["inner2"],center:{x:0,y:0},width:1,height:1,connectedTo:[]}]};
 assert.throws(()=>solveFourLayerCandidates(blocked,NoSolver,Date.now()+10000,{sideAware:true}),/via copper clearance/);
 const reverse={...p,connections:[{name:"RETURN",pointsToConnect:[{x:-4,y:0,layer:"bottom"},{x:4,y:0,layer:"top"}]}]};
 assert.equal(solveFourLayerCandidates(reverse,NoSolver,Date.now()+10000,{sideAware:true})[0].waypoints[0].via.toLayer,"top");
 const bottom={...p,connections:[{name:"RETURN",pointsToConnect:[{x:-4,y:0,layer:"bottom"},{x:4,y:0,layer:"bottom"}]}]};
 assert.equal(solveFourLayerCandidates(bottom,NoSolver,Date.now()+10000,{sideAware:true})[0].vias,0);
 const mixed2={...p,layerCount:2};
 const output=trace([w(-4,"top"),w(0,"top"),v(0,"top","bottom"),w(0,"bottom"),w(4,"bottom")]);
 assert.equal(validateTwoLayerResult(mixed2,output,{sideAware:true}).vias,1);
 assert.throws(()=>validateTwoLayerResult(mixed2,output),/top net/);
 assert.throws(()=>validateTwoLayerResult(mixed2,trace([w(-4,"top"),w(4,"top")]),{sideAware:true}),/terminal identity/);
 class MixedSolver{
   constructor(prepared){assert.deepEqual(prepared.connections[0].pointsToConnect.map(q=>q.layer),["top","bottom"])}
   step(){this.solved=true}
   getOutputSimpleRouteJson(){return output}
 }
 assert.equal(solveFourLayerCandidates({...p,experimentalFastPaths:false},MixedSolver,Date.now()+10000,{sideAware:true})[0].vias,1);
});

test("unsupported through-obstacle proposal is rejected, but experimental routing may retry a pristine order",()=>{
 const blocked={layerCount:2,minTraceWidth:.2,minCopperClearance:.22,experimentalFastPaths:true,
   bounds:{minX:-5,maxX:5,minY:-5,maxY:5},
   connections:[{name:"A",pointsToConnect:[{x:-4,y:0,layer:"top"},{x:4,y:0,layer:"top"}]}],
   obstacles:[{type:"rect",layers:["top","bottom"],center:{x:0,y:0},width:1,height:10,connectedTo:[]}]};
 const proposal=trace([w(-4,"top"),{route_type:"through_obstacle",start:{x:-1,y:0},end:{x:1,y:0},from_layer:"bottom",to_layer:"top",width:.2},w(4,"top")]);
 const before=JSON.stringify([blocked,proposal]),orders=[];
 let calls=0;
 class ObstacleCrossing{constructor(){calls++}step(){this.solved=true}getOutputSimpleRouteJson(){return proposal}}
 assert.throws(()=>validateTwoLayerResult(blocked,proposal),/unsupported two-layer geometry.*through_obstacle/);
 assert.throws(()=>solveTwoLayerCandidate(blocked,ObstacleCrossing),/solver failed:.*through_obstacle/);
 assert.equal(calls,1);
 assert.throws(()=>solveTwoLayerCandidate({...blocked,experimentalFastPaths:false},ObstacleCrossing),/^Error: Obstacle router: unsupported two-layer geometry/);
 class Unknown extends ObstacleCrossing{getOutputSimpleRouteJson(){return trace([w(-4,"top"),{route_type:"unknown"},w(4,"top")])}}
 assert.throws(()=>solveTwoLayerCandidate(blocked,Unknown),/^Error: Obstacle router: unsupported two-layer geometry/);
 const result=retryExperimentalRoutingOrders([{name:"A"},{name:"B"}],(order,limit)=>{
   orders.push(order.map(n=>n.name).join(""));
   if(order[0].name==="A"){
     try{return solveTwoLayerCandidate(blocked,ObstacleCrossing,limit)}
     catch(error){error.routingNet="B";throw error}
   }
   return solveTwoLayerCandidate({...blocked,obstacles:[]},ObstacleCrossing,limit);
 },Date.now()+30000);
 assert.deepEqual(result,{name:"A",width:.2,waypoints:[],segments:1,vias:0});
 assert.deepEqual(orders,["AB","BA"]);
 assert.equal(JSON.stringify([blocked,proposal]),before);
});
