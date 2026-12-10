// Conservative draft adapter for the pinned MIT capacity-autorouter.
// Sequential untouched two-terminal top-pad nets; opt-in audited through-vias.
import {copperObstacles} from "./autorouter-input.js";
const edge=.5, eps=1e-6;
// Internal audit profile, not a third-party solver parameter.
function copperClearance(input){
  const value=input.minCopperClearance===undefined ? .2 : input.minCopperClearance;
  if(!Number.isFinite(value)||value<.2||value>1)fail("invalid copper clearance profile");
  return value;
}
const near=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)<=eps;
const fail=m=>{throw new Error("Obstacle router: "+m)};
function rectangle(o,preserveRotation=false){
  if(o.type!=="rect"||![o.center?.x,o.center?.y,o.width,o.height,o.ccwRotationDegrees??0].every(Number.isFinite)||o.width<=0||o.height<=0)fail("invalid rectangle");
  if(preserveRotation===true)return {...o,ccwRotationDegrees:o.ccwRotationDegrees??0};
  const t=(o.ccwRotationDegrees??0)*Math.PI/180,c=Math.abs(Math.cos(t)),s=Math.abs(Math.sin(t));
  return {...o,width:o.width*c+o.height*s,height:o.width*s+o.height*c,ccwRotationDegrees:0};
}
// Segment intersects a closed rectangle expanded by the requested clearance.
// Rotation into the local axes preserves distances; square corner expansion
// still conservatively contains the Euclidean clearance envelope.
function hits(a,b,o,pad){
  if(o.ccwRotationDegrees){
    const t=o.ccwRotationDegrees*Math.PI/180,c=Math.cos(t),s=Math.sin(t);
    const local=p=>{const x=p.x-o.center.x,y=p.y-o.center.y;return {x:o.center.x+x*c+y*s,y:o.center.y-x*s+y*c}};
    a=local(a);b=local(b);
  }
  let lo=0,hi=1;
  for(const [axis,size] of [["x",o.width],["y",o.height]]){
    const min=o.center[axis]-size/2-pad,max=o.center[axis]+size/2+pad,d=b[axis]-a[axis];
    if(Math.abs(d)<1e-12){if(a[axis]<min||a[axis]>max)return false;continue}
    const u=(min-a[axis])/d,v=(max-a[axis])/d;
    lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v));
    if(lo>hi)return false;
  }
  return true;
}
export function topSolverInput(input){
  const clearance=copperClearance(input);
  const {minCopperClearance,experimentalFastPaths,...solverInput}=input;
  if(input.connections.length!==1||input.connections[0].pointsToConnect.length!==2||input.connections[0].pointsToConnect.some(p=>p.layer!=="top"))fail("requires one untouched two-terminal top net");
  const bounds={minX:input.bounds.minX+edge,maxX:input.bounds.maxX-edge,minY:input.bounds.minY+edge,maxY:input.bounds.maxY-edge};
  if(bounds.minX>=bounds.maxX||bounds.minY>=bounds.maxY)fail("board too small");
  const name=input.connections[0].name;
  const obstacles=input.obstacles.filter(o=>o.layers.includes("top")).map(rectangle);
  // Additional clearance reserve for non-net obstacles; the solver may apply its own rules.
  return structuredClone({...solverInput,layerCount:1,bounds,obstacles:obstacles.map(o=>({...o,layers:["top"],width:o.width+(o.connectedTo.includes(name)?0:2*clearance),height:o.height+(o.connectedTo.includes(name)?0:2*clearance)}))});
}
export function validateTopResult(input,output){
  const clearance=copperClearance(input);
  const prepared=topSolverInput(input),connection=input.connections[0], [a,b]=connection.pointsToConnect;
  const traces=output?.traces;
  if(!Array.isArray(traces)||traces.length!==1||traces[0].type!=="pcb_trace")fail("expected exactly one trace");
  let route=traces[0].route;
  if(!Array.isArray(route)||route.length<2||route.length>102||route.some(p=>p.route_type!=="wire"||p.layer!=="top"||![p.x,p.y,p.width].every(Number.isFinite)||p.width<input.minTraceWidth-eps||p.width>5))fail("unsupported route geometry or via");
  const width=route[0].width;
  if(route.some(p=>Math.abs(p.width-width)>eps))fail("variable width");
  // A solver may finish inside a pad rather than at its center. Identify the
  // terminal using its unique centered, same-net pad, never a foreign pad or
  // an arbitrary proximity tolerance. The inscribed disk also fits rotated pads.
  const owns=(terminal,p)=>{
    if(near(terminal,p))return true;
    const pads=input.obstacles.filter(o=>o.layers.includes("top")&&o.connectedTo.includes(connection.name)&&near(o.center,terminal));
    if(pads.length!==1)return false;
    const pad=pads[0];rectangle(pad); // validate original, unexpanded dimensions
    return Math.hypot(p.x-terminal.x,p.y-terminal.y)<=Math.min(pad.width,pad.height)/2-eps;
  };
  const forward=owns(a,route[0])&&owns(b,route.at(-1));
  const reverse=owns(b,route[0])&&owns(a,route.at(-1));
  if(forward===reverse)fail("terminal identity mismatch or ambiguity: "+JSON.stringify({expected:[a,b],actual:[route[0],route.at(-1)]}));
  if(reverse)route=[...route].reverse();
  // Retain off-center solver endpoints as explicit copper lead-ins, not a
  // relaxed model/serialization tolerance. Audit all newly added segments.
  const xy=p=>({x:p.x,y:p.y});
  const points=route.map(xy);
  const resolution=1e-5; // KiCad parity grid; avoid unrepresentably short lead-ins
  if(Math.hypot(points[0].x-a.x,points[0].y-a.y)<=resolution)points[0]=xy(a);else points.unshift(xy(a));
  if(Math.hypot(points.at(-1).x-b.x,points.at(-1).y-b.y)<=resolution)points[points.length-1]=xy(b);else points.push(xy(b));
  if(points.length>102)fail("too many waypoints after terminal attachment");
  const obstacles=input.obstacles.filter(o=>o.layers.includes("top")&&!o.connectedTo.includes(connection.name)).map(o=>rectangle(o,input.experimentalFastPaths===true));
  for(const p of points)if(p.x-width/2<prepared.bounds.minX||p.x+width/2>prepared.bounds.maxX||p.y-width/2<prepared.bounds.minY||p.y+width/2>prepared.bounds.maxY)fail("board-edge clearance");
  for(let i=1;i<points.length;i++){
    if(near(points[i-1],points[i]))fail("zero-length segment");
    if(obstacles.some(o=>hits(points[i-1],points[i],o,clearance+width/2-eps)))fail("copper clearance");
  }
  return {name:connection.name,width,waypoints:points.slice(1,-1),segments:points.length-1};
}
// Experimental bounded shortcuts; every proposed wire goes through the same
// full candidate validator. No shortcut is accepted on geometric failure.
export function tryAuditedTopPath(input,{twoLayer=false}={}){
  topSolverInput(input);
  const [a,b]=input.connections[0].pointsToConnect, width=input.minTraceWidth;
  if(!Number.isFinite(width)||width<=0||width>5)fail("invalid minimum trace width");
  const variants=[[a,b],[a,{x:a.x,y:b.y},b],[a,{x:b.x,y:a.y},b]];
  for(const variant of variants){
    const points=variant.filter((p,i)=>i===0||!near(p,variant[i-1]));
    if(points.length<2)continue;
    const output={traces:[{type:"pcb_trace",route:points.map(p=>({route_type:"wire",layer:"top",x:p.x,y:p.y,width}))}]};
    try{return (twoLayer?validateTwoLayerResult:validateTopResult)(input,output)}
    catch(error){
      if(!/^Obstacle router: (copper clearance|board-edge clearance)/.test(error?.message??""))throw error;
    }
  }
  return null;
}
// Bounded visibility graph of conservative, clearance-inflated corners.
// Experimental proposals still pass the existing full candidate audit.
export function tryAuditedVisibilityPath(input,{twoLayer=false,deadline=Date.now()+30000}={}){
  const prepared=twoLayer?twoLayerSolverInput(input):topSolverInput(input);
  const [a,b]=input.connections[0].pointsToConnect, name=input.connections[0].name;
  const width=input.minTraceWidth, clearance=copperClearance(input);
  if(!Number.isFinite(width)||width<=0||width>5)fail("invalid minimum trace width");
  if(![a.x,a.y,b.x,b.y].every(Number.isFinite)||near(a,b))return null;
  const obstacles=input.obstacles.filter(o=>o.layers.includes("top")&&!o.connectedTo.includes(name)).map(o=>rectangle(o,input.experimentalFastPaths===true));
  const points=boundedVisibilityPoints(a,b,obstacles,prepared.bounds,width,clearance,deadline);
  if(!points)return null;
  const output={traces:[{type:"pcb_trace",route:points.map(p=>({route_type:"wire",layer:"top",x:p.x,y:p.y,width}))}]};
  try{return (twoLayer?validateTwoLayerResult:validateTopResult)(input,output)}
  catch(error){
    if(!/^Obstacle router: (copper clearance|board-edge clearance)/.test(error?.message??""))throw error;
    return null;
  }
}
// Shared conservative graph search for top and bottom copper.
export function boundedVisibilityPoints(a,b,obstacles,bounds,width,clearance,deadline=Date.now()+30000){
  if(obstacles.length>128)return null;
  const padding=clearance+width/2, margin=.001;
  const inside=p=>p.x-width/2>=bounds.minX&&p.x+width/2<=bounds.maxX&&p.y-width/2>=bounds.minY&&p.y+width/2<=bounds.maxY;
  const free=p=>inside(p)&&!obstacles.some(o=>hits(p,p,o,padding));
  if(!free(a)||!free(b))return null;
  const nodes=[a,b];
  for(const o of obstacles){
    if(Date.now()>deadline)return null;
    for(const sx of [-1,1])for(const sy of [-1,1]){
      const t=(o.ccwRotationDegrees??0)*Math.PI/180,c=Math.cos(t),s=Math.sin(t);
      const x=sx*(o.width/2+padding+margin),y=sy*(o.height/2+padding+margin);
      const p={x:o.center.x+x*c-y*s,y:o.center.y+x*s+y*c};
      if(free(p)&&!nodes.some(q=>near(q,p)))nodes.push(p);
      if(nodes.length>256)return null;
    }
  }
  const n=nodes.length,dist=Array(n).fill(Infinity),prev=Array(n).fill(-1),done=Array(n).fill(false);
  dist[0]=0;
  for(let step=0;step<n;step++){
    if(Date.now()>deadline)return null;
    let u=-1;
    for(let i=0;i<n;i++)if(!done[i]&&(u<0||dist[i]<dist[u]))u=i;
    if(u<0||!Number.isFinite(dist[u]))return null;
    if(u===1)break;
    done[u]=true;
    for(let v=0;v<n;v++){
      if(done[v]||v===u)continue;
      if(Date.now()>deadline)return null;
      const d=dist[u]+Math.hypot(nodes[u].x-nodes[v].x,nodes[u].y-nodes[v].y);
      if(d>=dist[v]||obstacles.some(o=>hits(nodes[u],nodes[v],o,padding)))continue;
      dist[v]=d;prev[v]=u;
    }
  }
  if(prev[1]<0)return null;
  const points=[];
  for(let i=1;i!==-1;i=prev[i])points.push(nodes[i]);
  points.reverse();
  if(points.length>102||Date.now()>deadline)return null;
  return points;
}

// A single AABB around a long diagonal trace can occupy most of a board.
// Partition the actual capsule into smaller overlapping capsule envelopes.
// Every point of the original copper is still contained, even at the ends.
// Bound the extra obstacle count; axis-aligned copper needs no partition.
export function batchCopperObstacles(copper,experimental=false){
  if(experimental!==true)return copperObstacles(copper);
  const segments=copper.segments.flatMap(s=>{
    const dx=s.to.x-s.from.x,dy=s.to.y-s.from.y,length=Math.hypot(dx,dy);
    if(!Number.isFinite(length)||length<=0||Math.abs(dx)<eps||Math.abs(dy)<eps)return [s];
    const count=Math.min(32,Math.max(1,Math.ceil(length)));
    const at=i=>({x:s.from.x+dx*i/count,y:s.from.y+dy*i/count});
    return Array.from({length:count},(_,i)=>({...s,from:at(i),to:at(i+1)}));
  });
  return copperObstacles({...copper,segments});
}
export function solveTopCandidate(input,Solver,deadline=Date.now()+30000){
  if(Date.now()>deadline)fail("solver budget exhausted");
  if(input.experimentalFastPaths===true){const fast=tryAuditedTopPath(input)??tryAuditedVisibilityPath(input,{deadline});if(fast)return fast}
  const solver=new Solver(topSolverInput(input));
  let steps=0;
  while(!solver.solved&&!solver.failed){
    if(++steps>100000||Date.now()>deadline)fail("solver budget exhausted");
    solver.step();
  }
  if(solver.failed||!solver.solved)fail("solver failed: "+String(solver.error??"unknown"));
  return validateTopResult(input,solver.getOutputSimpleRouteJson());
}
export function appendCandidate(project,candidate){
  const net=project.nets.find(n=>n.name===candidate.name);
  if(!net||net.pins.length!==2||project.routes.some(r=>r.net===net.name))fail("net is not untouched");
  let i=1;while(project.routes.some(r=>r.id==="T"+i))i++;
  return {...structuredClone(project),routes:[...structuredClone(project.routes),{id:"T"+i,net:net.name,layer:"top",width:candidate.width,from:{...net.pins[0]},to:{...net.pins[1]},waypoints:structuredClone(candidate.waypoints)}]};
}

// Preserve routing failure categories while exposing which net consumed the
// experimental batch. Counts are diagnostic only, never partial acceptance.
function solveBatchNet(input,connection,Solver,deadline,solve,completed){
  try{return solve({...input,connections:[connection]},Solver,deadline)}
  catch(error){
    if(input.experimentalFastPaths===true&&/^Obstacle router: (solver failed:|solver budget exhausted|copper clearance|board-edge clearance|via copper clearance|via-to-via clearance|via board-edge)/.test(error?.message??""))
      throw Object.assign(Error(error.message+" [net "+JSON.stringify(connection.name)+", prior audited nets "+completed+"/"+input.connections.length+"]"),{routingNet:connection.name});
    throw error;
  }
}
 // Route one net at a time; validated previous copper becomes foreign obstacles.
 // All-or-nothing: no source mutation or partial results on any failure.
export function solveTopCandidates(input,Solver){
  const connections=input.connections;
  if(!Array.isArray(connections)||connections.length<1||connections.length>8||
    new Set(connections.map(c=>c.name)).size!==connections.length||
    connections.some(c=>typeof c.name!=="string"||!c.name||!Array.isArray(c.pointsToConnect)||c.pointsToConnect.length!==2||c.pointsToConnect.some(p=>p.layer!=="top"||![p.x,p.y].every(Number.isFinite))))fail("requires 1–8 distinct untouched two-terminal top nets");
  const working=structuredClone(input), candidates=[], deadline=Date.now()+30000;
  for(const connection of working.connections){
    const candidate=solveBatchNet(working,connection,Solver,deadline,solveTopCandidate,candidates.length);
    candidates.push(candidate);
    const points=[connection.pointsToConnect[0],...candidate.waypoints,connection.pointsToConnect[1]];
    const segments=points.slice(1).map((to,i)=>({from:points[i],to,width:candidate.width,layer:"top"}));
    // No connection exemption: every later net must avoid this copper.
    working.obstacles.push(...batchCopperObstacles({segments,vias:[]},input.experimentalFastPaths));
  }
  return candidates;
}

// Opt-in two-layer candidate: explicit review-only through-via profile.
const viaProfile=Object.freeze({diameter:.6,drill:.3});
export function twoLayerSolverInput(input,{sideAware=false}={}){
  const clearance=copperClearance(input);
  const mixed=sideAware&&input.connections?.[0]?.pointsToConnect?.some(p=>p.layer==="bottom");
  if(mixed&&input.connections[0].pointsToConnect.some(p=>!["top","bottom"].includes(p.layer)))fail("unknown terminal layer");
  const prepared=topSolverInput(mixed?{...input,connections:input.connections.map(c=>({...c,pointsToConnect:c.pointsToConnect.map(p=>({...p,layer:"top"}))}))}:input);
  if(mixed)prepared.connections=structuredClone(input.connections);
  if(input.layerCount!==2)fail("requires exactly two copper layers");
  if(input.obstacles.some(o=>!Array.isArray(o.layers)||!o.layers.length||o.layers.some(l=>!["top","bottom"].includes(l))))fail("unknown obstacle layer");
  const name=input.connections[0].name;
  return structuredClone({...prepared,layerCount:2,minViaDiameter:viaProfile.diameter,
    obstacles:input.obstacles.map(rectangle).map(o=>({...o,width:o.width+(o.connectedTo.includes(name)?0:2*clearance),height:o.height+(o.connectedTo.includes(name)?0:2*clearance)}))});
}
export function validateTwoLayerResult(input,output,{sideAware=false}={}){
  const clearance=copperClearance(input);
  const prepared=twoLayerSolverInput(input,{sideAware}),connection=input.connections[0],[a,b]=connection.pointsToConnect;
  if(!Array.isArray(output?.traces)||output.traces.length!==1||output.traces[0].type!=="pcb_trace")fail("expected exactly one trace");
  let route=output.traces[0].route;
  // The pinned solver can emit its default 0.15 mm on two-layer paths even
  // when the requested minimum is 0.2 mm. Treat its path as geometry only:
  // widen a uniform candidate to the requested minimum, then independently
  // audit every segment at the actual exported width. Never accept a thinner
  // trace, variable widths, or bypass clearance/edge/via checks.
  if(!Number.isFinite(input.minTraceWidth)||input.minTraceWidth<=0||input.minTraceWidth>5)fail("invalid minimum trace width");
  const wire=p=>p?.route_type==="wire"&&["top","bottom"].includes(p.layer)&&[p.x,p.y,p.width].every(Number.isFinite)&&p.width>0&&p.width<=5;
  const via=p=>p?.route_type==="via"&&[p.x,p.y].every(Number.isFinite)&&["top","bottom"].includes(p.from_layer)&&["top","bottom"].includes(p.to_layer)&&p.from_layer!==p.to_layer;
  // Report the actual rejected token, not just a generic error. Keep the
  // accepted route contract and all physical checks unchanged.
  if(!Array.isArray(route)||route.length<2||route.length>306)fail("unsupported two-layer geometry: route length "+(Array.isArray(route)?route.length:"not an array"));
  const describe=(p,index)=>({index,route_type:p?.route_type,layer:p?.layer,from_layer:p?.from_layer,to_layer:p?.to_layer,x:p?.x,y:p?.y,width:p?.width,via_diameter:p?.via_diameter,diameter:p?.diameter,keys:p&&typeof p==="object"?Object.keys(p):[]});
  const invalid=route.findIndex(p=>!wire(p)&&!via(p));
  if(invalid!==-1){
    const error=Error("Obstacle router: unsupported two-layer geometry: invalid token "+JSON.stringify(describe(route[invalid],invalid)));
    // The pinned router can emit this unsupported obstacle-crossing proposal.
    // Never translate it into copper. Only the solver adapter may classify it
    // as a failed search so a pristine, independently audited retry can run.
    if(route[invalid]?.route_type==="through_obstacle")error.code="UNSUPPORTED_OBSTACLE_CROSSING";
    throw error;
  }
  if(!wire(route[0])||!wire(route.at(-1))||(!sideAware&&(route[0].layer!=="top"||route.at(-1).layer!=="top")))fail("unsupported two-layer geometry: invalid terminals "+JSON.stringify([describe(route[0],0),describe(route.at(-1),route.length-1)]));
  const solverWidth=route[0].width;
  if(route.some(p=>wire(p)&&Math.abs(p.width-solverWidth)>eps))fail("variable width");
  const width=Math.max(input.minTraceWidth,solverWidth);
  const owns=(terminal,p)=>{
    if(p.layer!==terminal.layer)return false;
    if(near(terminal,p))return true;
    const pads=input.obstacles.filter(o=>o.layers.includes(terminal.layer)&&o.connectedTo.includes(connection.name)&&near(o.center,terminal));
    if(pads.length!==1)return false;
    const pad=pads[0];rectangle(pad);
    return Math.hypot(p.x-terminal.x,p.y-terminal.y)<=Math.min(pad.width,pad.height)/2-eps;
  };
  const forward=owns(a,route[0])&&owns(b,route.at(-1)),reverse=owns(b,route[0])&&owns(a,route.at(-1));
  if(forward===reverse)fail("two-layer terminal identity mismatch: "+JSON.stringify({expected:[a,b],actual:[route[0],route.at(-1)]}));
  if(reverse)route=[...route].reverse().map(p=>via(p)?{...p,from_layer:p.to_layer,to_layer:p.from_layer}:p);
  let layer=a.layer;
  const points=[],xy=p=>({x:p.x,y:p.y});
  for(let i=0;i<route.length;i++){
    const p=route[i],last=points.at(-1);
    if(wire(p)){
      if(p.layer!==layer)fail("wire layer change without via");
      if(last&&near(last,p)){
        if(!via(route[i-1]))fail("zero-length wire");
        continue;
      }
      points.push(xy(p));
    }else{
      if(!wire(route[i-1])||!wire(route[i+1])||p.from_layer!==layer||route[i+1].layer!==p.to_layer)fail("invalid via transition");
      if(width>viaProfile.diameter)fail("trace wider than review via");
      if(last&&near(last,p)){
        if(last.via)fail("duplicate via");
        Object.assign(last,xy(p),{via:{...viaProfile}});
      }else points.push({...xy(p),via:{...viaProfile}});
      layer=p.to_layer;
    }
  }
  if(layer!==b.layer)fail("must finish on destination layer");
  const resolution=1e-5;
  if(Math.hypot(points[0].x-a.x,points[0].y-a.y)<=resolution){
    if(points[0].via)fail("via at terminal");
    points[0]=xy(a);
  }else points.unshift(xy(a));
  if(Math.hypot(points.at(-1).x-b.x,points.at(-1).y-b.y)<=resolution){
    if(points.at(-1).via)fail("via at terminal");
    points[points.length-1]=xy(b);
  }else points.push(xy(b));
  if(points.length>102)fail("too many two-layer waypoints");
  const obstacles=input.obstacles.map(o=>rectangle(o,input.experimentalFastPaths===true)),foreign=obstacles.filter(o=>!o.connectedTo.includes(connection.name));
  const inBounds=(p,r)=>p.x-r>=prepared.bounds.minX&&p.x+r<=prepared.bounds.maxX&&p.y-r>=prepared.bounds.minY&&p.y+r<=prepared.bounds.maxY;
  const vias=[];
  layer=a.layer;
  for(let i=0;i<points.length;i++){
    const p=points[i],prev=points[i-1];
    if(!inBounds(p,width/2))fail("board-edge clearance");
    if(prev){
      if(near(prev,p))fail("zero-length segment");
      if(foreign.some(o=>o.layers.includes(layer)&&hits(prev,p,o,clearance+width/2-eps)))fail("copper clearance on "+layer);
    }
    if(p.via){
      if(!prev||i===points.length-1||!inBounds(p,viaProfile.diameter/2))fail("via board-edge or terminal clearance");
      // No via-in-pad, including same-net SMD pads; both layers checked.
      if(obstacles.some(o=>hits(p,p,o,clearance+viaProfile.diameter/2-eps)))fail("via copper clearance");
      if(vias.some(v=>Math.hypot(v.x-p.x,v.y-p.y)<viaProfile.diameter+clearance-eps))fail("via-to-via clearance");
      vias.push(p);
      layer=layer==="top"?"bottom":"top";
    }
  }
  if(layer!==b.layer)fail("must finish on destination layer");
  return {name:connection.name,width,waypoints:points.slice(1,-1),segments:points.length-1,vias:vias.length};
}
// Experimental deterministic two-via escape, with short top lead-ins and
// a bottom crossing. Every result passes the unchanged two-layer audit.
export function tryAuditedViaEscape(input,{deadline=Date.now()+30000}={}){
  const prepared=twoLayerSolverInput(input), clearance=copperClearance(input);
  const width=input.minTraceWidth, [a,b]=input.connections[0].pointsToConnect;
  if(!Number.isFinite(width)||width<=0||width>5)fail("invalid minimum trace width");
  if(width>viaProfile.diameter||near(a,b)||Date.now()>deadline||input.obstacles.length>1024)return null;
  const name=input.connections[0].name, obstacles=input.obstacles.map(o=>rectangle(o,input.experimentalFastPaths===true));
  const foreign=obstacles.filter(o=>!o.connectedTo.includes(name));
  const top=foreign.filter(o=>o.layers.includes("top")), bottom=foreign.filter(o=>o.layers.includes("bottom"));
  const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y);
  const inside=(p,r)=>p.x-r>=prepared.bounds.minX&&p.x+r<=prepared.bounds.maxX&&p.y-r>=prepared.bounds.minY&&p.y+r<=prepared.bounds.maxY;
  const clear=(p,q,list,r)=>!list.some(o=>hits(p,q,o,clearance+r));
  if(!inside(a,width/2)||!inside(b,width/2))return null;
  // Sample multiple distances to escape the actual pad, not via-in-pad.
  const escape=p=>{
    const points=[];
    for(const radius of [.8,1.1,1.4,1.8,2.3,3,4,5]){
      for(let i=0;i<8;i++){
        if(Date.now()>deadline)return [];
        const t=i*Math.PI/4,q={x:p.x+radius*Math.cos(t),y:p.y+radius*Math.sin(t)};
        if(inside(q,viaProfile.diameter/2)&&clear(q,q,obstacles,viaProfile.diameter/2)&&clear(p,q,top,width/2))points.push(q);
      }
    }
    return points;
  };
  const first=escape(a),last=escape(b),pairs=[];
  for(const p of first)for(const q of last){
    if(Date.now()>deadline)return null;
    if(distance(p,q)<=viaProfile.diameter+clearance)continue;
    pairs.push({p,q,cost:distance(a,p)+distance(p,q)+distance(q,b)});
  }
  pairs.sort((x,y)=>x.cost-y.cost);
  const wire=(p,layer)=>({route_type:"wire",layer,x:p.x,y:p.y,width});
  const via=(p,from_layer,to_layer)=>({route_type:"via",x:p.x,y:p.y,from_layer,to_layer});
  const audit=(p,q,variant)=>{
    const path=variant.filter((v,i)=>i===0||!near(v,variant[i-1]));
    if(path.some((v,i)=>!inside(v,width/2)||(i>0&&!clear(path[i-1],v,bottom,width/2))))return null;
    const route=[wire(a,"top"),wire(p,"top"),via(p,"top","bottom"),
      ...path.map(v=>wire(v,"bottom")),via(q,"bottom","top"),wire(q,"top"),wire(b,"top")];
    try{return validateTwoLayerResult(input,{traces:[{type:"pcb_trace",route}]})}
    catch(error){
      if(!/^Obstacle router: (copper clearance|board-edge clearance|via copper clearance|via-to-via clearance|via board-edge)/.test(error?.message??""))throw error;
      return null;
    }
  };
  for(const {p,q} of pairs){
    if(Date.now()>deadline)return null;
    for(const variant of [[p,q],[p,{x:p.x,y:q.y},q],[p,{x:q.x,y:p.y},q]]){
      const result=audit(p,q,variant);
      if(result)return result;
    }
  }
  // If every cheap crossing failed, try at most four distinct escape pairs
  // with the existing graph search on bottom copper, under the same deadline.
  for(const {p,q} of pairs.slice(0,4)){
    if(Date.now()>deadline)return null;
    const path=boundedVisibilityPoints(p,q,bottom,prepared.bounds,width,clearance,deadline);
    if(path){const result=audit(p,q,path);if(result)return result}
  }
  return null;
}
export function solveTwoLayerCandidate(input,Solver,deadline=Date.now()+30000,{sideAware=false}={}){
  if(Date.now()>deadline)fail("solver budget exhausted");
  if(input.experimentalFastPaths===true&&input.connections[0].pointsToConnect.every(p=>p.layer==="top")){const fast=tryAuditedTopPath(input,{twoLayer:true})??tryAuditedVisibilityPath(input,{twoLayer:true,deadline})??tryAuditedViaEscape(input,{deadline});if(fast)return fast}
  const prepared=twoLayerSolverInput(input,{sideAware});
  const [a,b]=input.connections[0].pointsToConnect;
  if(sideAware&&a.layer!==b.layer&&input.experimentalFastPaths===true){
    const width=input.minTraceWidth,wire=(p,layer)=>({route_type:"wire",x:p.x,y:p.y,width,layer});
    for(const fraction of [.5,.25,.75,.125,.875]){
      if(Date.now()>deadline)fail("solver budget exhausted");
      const p={x:a.x+(b.x-a.x)*fraction,y:a.y+(b.y-a.y)*fraction};
      if(near(a,p)||near(b,p))continue;
      const route=[wire(a,a.layer),wire(p,a.layer),{route_type:"via",...p,from_layer:a.layer,to_layer:b.layer},wire(p,b.layer),wire(b,b.layer)];
      try{return validateTwoLayerResult(input,{traces:[{type:"pcb_trace",route}]},{sideAware})}
      catch(error){if(!/^Obstacle router: (copper clearance|board-edge clearance|via copper clearance|via-to-via clearance|via board-edge)/.test(error?.message??""))throw error}
    }
  }
  const solver=new Solver(prepared);
  let steps=0;
  while(!solver.solved&&!solver.failed){
    if(++steps>100000||Date.now()>deadline)fail("solver budget exhausted");
    solver.step();
  }
  if(solver.failed||!solver.solved)fail("solver failed: "+String(solver.error??"unknown"));
  try{return validateTwoLayerResult(input,solver.getOutputSimpleRouteJson(),{sideAware})}
  catch(error){
    if(input.experimentalFastPaths===true&&error?.code==="UNSUPPORTED_OBSTACLE_CROSSING")
      throw Error("Obstacle router: solver failed: "+error.message,{cause:error});
    throw error;
  }
}

 // Experimental two-layer batch; use the same per-net physical audit and
 // treat each previously accepted track and via as foreign copper.
export function solveTwoLayerCandidates(input,Solver,{retryReverse=false}={}){
  const connections=input.connections;
  if(input.layerCount!==2||!Array.isArray(connections)||connections.length<1||connections.length>8||
    new Set(connections.map(c=>c.name)).size!==connections.length||
    connections.some(c=>typeof c.name!=="string"||!c.name||!Array.isArray(c.pointsToConnect)||c.pointsToConnect.length!==2||c.pointsToConnect.some(p=>p.layer!=="top"||![p.x,p.y].every(Number.isFinite))))fail("requires exactly two layers and 1–8 distinct untouched two-terminal top nets");
  const deadline=Date.now()+30000;
  // Every attempt starts from original copper, never from a failed partial
  // batch. Preserve the user's net order in the returned candidates.
  const attempt=(order,attemptDeadline=deadline)=>{
    const working=structuredClone(input),candidates=[];
    for(const connection of order){
      const candidate=solveBatchNet(working,connection,Solver,attemptDeadline,solveTwoLayerCandidate,candidates.length);
      const points=[connection.pointsToConnect[0],...candidate.waypoints,connection.pointsToConnect[1]];
      let layer="top";
      const segments=[],vias=[];
      for(let i=1;i<points.length;i++){
        const from=points[i-1],to=points[i];
        segments.push({from,to,width:candidate.width,layer});
        if(to.via){
          vias.push({x:to.x,y:to.y,...to.via});
          layer=layer==="top"?"bottom":"top";
        }
      }
      if(layer!=="top")fail("batch route must return to top");
      working.obstacles.push(...batchCopperObstacles({segments,vias},input.experimentalFastPaths));
      candidates.push(candidate);
    }
    return connections.map(c=>candidates.find(candidate=>candidate.name===c.name));
  };
  if(input.experimentalFastPaths===true&&retryReverse&&connections.length>1)return retryExperimentalRoutingOrders(connections,attempt,deadline);
  try{return attempt(connections)}
  catch(first){
    // Retry only genuine routing/clearance failures, not malformed geometry,
    // missing terminal identities, invalid inputs, or exhausted time budgets.
    const recoverable=/^Obstacle router: (solver failed:|copper clearance|via copper clearance|via-to-via clearance|board-edge clearance|via board-edge)/;
    if(!retryReverse||connections.length<2||Date.now()>=deadline||!recoverable.test(first?.message??""))throw first;
    try{return attempt([...connections].reverse())}
    catch(second){fail("both routing orders failed: "+String(first?.message??first)+"; reverse: "+String(second?.message??second))}
  }
}

// Experimental retry policy: reserve part of the same 30s batch budget,
// prioritize the failed net on a pristine board, then try reverse if useful.
// Malformed input and identity errors are never retried.
export function retryExperimentalRoutingOrders(connections,attempt,deadline,now=Date.now){
  const start=now(),firstDeadline=start+Math.floor(Math.max(0,deadline-start)*2/3);
  const recoverable=/^Obstacle router: (solver failed:|solver budget exhausted|copper clearance|via copper clearance|via-to-via clearance|board-edge clearance|via board-edge)/;
  const seen=new Set(),errors=[];
  const key=order=>JSON.stringify(order.map(c=>c.name));
  const run=(order,limit)=>{
    seen.add(key(order));
    try{return {ok:true,result:attempt(order,limit)}}
    catch(error){
      if(!recoverable.test(error?.message??""))throw error;
      errors.push(error);return {ok:false,error};
    }
  };
  const first=run(connections,firstDeadline);
  if(first.ok)return first.result;
  const failed=connections.find(c=>c.name===first.error.routingNet);
  const orders=[...(failed?[[failed,...connections.filter(c=>c!==failed)]]:[]),[...connections].reverse()];
  const unique=orders.filter((order,i)=>!seen.has(key(order))&&orders.findIndex(o=>key(o)===key(order))===i);
  for(let i=0;i<unique.length&&now()<deadline;i++){
    const current=now(),limit=current+Math.floor((deadline-current)/(unique.length-i));
    const next=run(unique[i],limit);
    if(next.ok)return next.result;
  }
  if(errors.length===1)throw errors[0];
  fail("routing orders failed: "+errors.map(e=>e.message).join("; "));
}

// Try the existing top-only path first. A fresh two-layer batch is allowed
// only on routing failure, never on malformed geometry or identity errors.
// Both batches are bounded independently by their existing 30s budgets.
export function solveQualifiedMixedCandidates(input,Solver){
  try{return solveTopCandidates(input,Solver)}
  catch(first){
    if(!/^Obstacle router: (solver failed:|solver budget exhausted|copper clearance|board-edge clearance)/.test(first?.message??""))throw first;
    return solveTwoLayerCandidates(input,Solver,{retryReverse:true});
  }
}

// Native four-layer routing: project one destination at a time onto the
// existing audited two-layer engine. A physical through-via occupies every
// layer, including layers omitted from a given solver projection.
const nativeLayers=["top","inner1","inner2","bottom"];
export function solveFourLayerCandidates(input,Solver,deadline=Date.now()+30000,{sideAware=false}={}){
  const connections=input.connections;
  if(input.layerCount!==4||!Array.isArray(connections)||connections.length<1||connections.length>8||
    new Set(connections.map(c=>c.name)).size!==connections.length||
    connections.some(c=>typeof c.name!=="string"||!c.name||!Array.isArray(c.pointsToConnect)||c.pointsToConnect.length!==2||
      c.pointsToConnect.some(p=>!(sideAware?["top","bottom"]:["top"]).includes(p.layer)||![p.x,p.y].every(Number.isFinite))))fail("requires native four-layer two-terminal nets");
  if(!Array.isArray(input.obstacles)||input.obstacles.length>4096||input.obstacles.some(o=>
    !Array.isArray(o.layers)||!o.layers.length||o.layers.some(l=>!nativeLayers.includes(l))||
    !Array.isArray(o.connectedTo)))fail("invalid four-layer obstacle");
  if(![input.bounds?.minX,input.bounds?.maxX,input.bounds?.minY,input.bounds?.maxY].every(Number.isFinite)||
    input.bounds.minX>=input.bounds.maxX||input.bounds.minY>=input.bounds.maxY)fail("invalid four-layer bounds");
  const clearance=copperClearance(input),working=structuredClone(input),results=[];
  // Only ordinary routing failures can trigger another layer attempt.
  const recoverable=/^Obstacle router: (solver failed:|solver budget exhausted|copper clearance|board-edge clearance|via copper clearance|via-to-via clearance|via board-edge)/;
  for(const connection of working.connections){
    const errors=[];let accepted=null;
    const netDeadline=Date.now()+Math.floor(Math.max(0,deadline-Date.now())/(working.connections.length-results.length));
    // Prefer the first inner layer, then the second, then bottom. The existing
    // engine can return a top-only path in any attempt.
    const start=connection.pointsToConnect[0].layer,end=connection.pointsToConnect[1].layer;
    const targets=start===end?nativeLayers.filter(l=>l!==start):[end];
    for(let i=0;i<targets.length&&Date.now()<netDeadline;i++){
      const target=targets[i],limit=Date.now()+Math.floor(Math.max(0,netDeadline-Date.now())/(targets.length-i));
      const projected={...working,layerCount:2,connections:[{...connection,pointsToConnect:connection.pointsToConnect.map(p=>({...p,layer:p.layer===start?"top":"bottom"}))}],obstacles:working.obstacles.flatMap(o=>{
        const layers=o.layers.filter(l=>l===start||l===target).map(l=>l===start?"top":"bottom");
        return layers.length?[{...o,layers}]:[];
      })};
      try{
        const candidate=solveTwoLayerCandidate(projected,Solver,limit,{sideAware});
        if(Date.now()>limit)fail("solver budget exhausted");
        const all=working.obstacles.map(o=>rectangle(o,working.experimentalFastPaths===true));
        let layer=start;
        const waypoints=candidate.waypoints.map(p=>{
          if(!p.via)return {...p};
          if(all.some(o=>hits(p,p,o,clearance+p.via.diameter/2-eps)))fail("via copper clearance on four-layer stack");
          layer=layer===start?target:start;
          return {...p,via:{...p.via,toLayer:layer}};
        });
        if(layer!==end)fail("must finish on destination layer");
        accepted={...candidate,waypoints};break;
      }catch(error){
        if(!recoverable.test(error?.message??""))throw error;
        errors.push(target+": "+error.message);
      }
    }
    if(!accepted)fail("four-layer routing failed for "+connection.name+": "+errors.join("; "));
    const points=[connection.pointsToConnect[0],...accepted.waypoints,connection.pointsToConnect[1]];
    let layer=start;const segments=[],vias=[];
    for(let i=1;i<points.length;i++){
      const from=points[i-1],to=points[i];
      segments.push({from,to,layer,width:accepted.width});
      if(to.via){vias.push({x:to.x,y:to.y,...to.via});layer=to.via.toLayer;}
    }
    // Subsequent nets see exact layer-specific tracks and all-layer via envelopes.
    working.obstacles.push(...copperObstacles({segments,vias},4));
    if(working.obstacles.length>4096)fail("four-layer obstacle limit");
    results.push(accepted);
  }
  return results;
}
