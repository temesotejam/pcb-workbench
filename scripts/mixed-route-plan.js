// Schema-3 two-layer review routing. Reuse the existing pinned MIT solver
// and its clearance audit; no production qualification or in-place edits.
import {openPersistentMixedReviewDocument,editPersistentMixedReviewDocument,mixedRouteForest} from "../site/round-tht-migration.js";
import {solveTwoLayerCandidates,solveTwoLayerCandidate,validateTwoLayerResult,batchCopperObstacles} from "./obstacle-solver.js";
import {routeDraftCopper} from "../site/route-geometry.js";
const key=p=>p.ref+":"+p.pin;
const xy=p=>({x:p.x,y:p.y});
const mm=n=>Number(n.toFixed(6));
const fail=m=>{throw Error("Persistent mixed routing: "+m)};
export function mixedRoutingInput(project,report){
  const {pads,segments,vias=[]}=report.preview;
  // Both mounting families use the same audited pad/route geometry; do not require a dummy part.
  if(!pads.length)fail("verified pads required");
  const owners=new Map(project.nets.flatMap(n=>n.pins.map(p=>[key(p),n.name])));
  if(project.nets.some(n=>n.pins.length>2))fail("initial routing supports at most two terminals per net");
  const missing=project.nets.filter(n=>n.pins.length===2&&!project.routes.some(r=>r.net===n.name));
  if(!missing.length||missing.length>8)fail("requires 1–8 untouched two-terminal nets");
  const wanted=new Set(missing.map(n=>n.name));
  const obstacles=pads.map(p=>{
    const plated=p.drill!==undefined,name=owners.get(key(p));
    return {type:"rect",center:xy(p),width:plated?2*p.radius:p.width,height:plated?2*p.radius:p.height,
      ccwRotationDegrees:plated?0:p.rotation,layers:plated?["top","bottom"]:["top"],connectedTo:wanted.has(name)?[name]:[]};
  });
  // All old routes belong to already completed nets; preserve them as foreign copper.
  obstacles.push(...batchCopperObstacles({segments,vias},true));
  const points=new Map(pads.map(p=>[key(p),{...xy(p),layer:"top"}]));
  const connections=missing.map(n=>({name:n.name,pointsToConnect:n.pins.map(p=>points.get(key(p)))}));
  if(connections.some(c=>c.pointsToConnect.some(p=>!p)))fail("missing verified terminal");
  const {width,height}=project.board;
  if(obstacles.length>4096)fail("obstacle limit");
  return {layerCount:2,minTraceWidth:.25,minCopperClearance:.22,experimentalFastPaths:true,
    bounds:{minX:-width/2,maxX:width/2,minY:-height/2,maxY:height/2},obstacles,connections};
}
function candidateGeometry(connection,candidate){
  const points=[connection.pointsToConnect[0],...candidate.waypoints,connection.pointsToConnect[1]];
  const segments=[],vias=[],route=[];
  let layer="top";
  const wire=p=>({route_type:"wire",...xy(p),layer,width:candidate.width});
  route.push(wire(points[0]));
  for(let i=1;i<points.length;i++){
    const p=points[i];
    segments.push({from:xy(points[i-1]),to:xy(p),layer,width:candidate.width});
    route.push(wire(p));
    if(p.via){
      if(p.via.diameter!==.6||p.via.drill!==.3)fail("unexpected review via profile");
      const next=layer==="top"?"bottom":"top";
      vias.push({...xy(p),...p.via});
      route.push({route_type:"via",...xy(p),from_layer:layer,to_layer:next});
      layer=next;route.push(wire(p));
    }
  }
  if(layer!=="top")fail("candidate must return to top");
  return {segments,vias,route};
}

// Try a small number of distinct nearest links when the shortest cannot be
// physically routed. All attempts share the caller's deadline. Only genuine
// solver/clearance failures are retryable; malformed model data still fails closed.
export function tryMixedForestEdges(edges,attempt,deadline,now=Date.now){
  const choices=[...edges].sort((a,b)=>a.distance-b.distance).slice(0,4);
  if(!choices.length)fail("missing forest edge");
  const recoverable=/^Obstacle router: (solver failed:|solver budget exhausted|copper clearance|via copper clearance|via-to-via clearance|board-edge clearance|via board-edge)/;
  let last;
  for(let i=0;i<choices.length;i++){
    const start=now(),remaining=deadline-start;
    if(remaining<=0)break;
    // Give the nearest edge half the remaining time, preserving a chance
    // for alternatives. A sole edge gets the entire remaining budget.
    const limit=i===choices.length-1?deadline:start+Math.floor(remaining/(i===0?2:choices.length-i));
    try{return attempt(choices[i],limit)}
    catch(error){if(!recoverable.test(error?.message??""))throw error;last=error}
  }
  if(last)throw last;
  fail("solver budget exhausted");
}

// Multi-terminal nets are routed as a forest of explicit pad-to-pad paths.
// Use existing per-path solver and audit. A shared time budget and edge cap
// prevent repeated solves from making the hosted request unbounded.
function routeMultiTerminalDocument(base,document,report,Solver){
  const pads=report.preview.pads;
  // Both mounting families use the same audited pad/route geometry; do not require a dummy part.
  if(!pads.length)fail("verified pads required");
  const graph=mixedRouteForest(document.project),count=graph.remaining();
  if(count<1||count>8)fail("requires 1–8 missing terminal connections");
  const points=new Map(pads.map(p=>[key(p),{...xy(p),layer:"top"}]));
  const owners=new Map(document.project.nets.flatMap(n=>n.pins.map(p=>[key(p),n.name])));
  const padObstacles=pads.map(p=>{
    const plated=p.drill!==undefined,name=owners.get(key(p));
    return {type:"rect",center:xy(p),width:plated?2*p.radius:p.width,height:plated?2*p.radius:p.height,
      ccwRotationDegrees:plated?0:p.rotation,layers:plated?["top","bottom"]:["top"],connectedTo:name?[name]:[]};
  });
  const {width,height}=document.project.board,deadline=Date.now()+30000;
  let result={document,report};
  for(let step=0;step<count;step++){
    if(Date.now()>deadline)fail("solver budget exhausted");
    // Enumerate links between disconnected groups. Stable distance sorting
    // preserves original pin order for ties. No invented junctions or net merging.
    const edges=[];
    for(const n of document.project.nets)for(let i=0;i<n.pins.length;i++)for(let j=i+1;j<n.pins.length;j++){
      const a=n.pins[i],b=n.pins[j];
      if(graph.connected(n.name,a,b))continue;
      const p=points.get(key(a)),q=points.get(key(b));
      if(!p||!q)fail("missing verified terminal");
      const distance=Math.hypot(p.x-q.x,p.y-q.y);
      edges.push({net:n.name,a,b,p,q,distance});
    }
    // Reconstruct existing copper with the same model geometry primitive.
    // Same-net traces may meet, but the existing via audit still forbids
    // placing a new via on ANY copper (including same-net copper).
    const obstacles=[...padObstacles];
    for(const old of result.document.project.routes){
      const start=points.get(key(old.from)),end=points.get(key(old.to));
      if(!start||!end)fail("missing existing route endpoint");
      const copper=routeDraftCopper({start,waypoints:old.waypoints,width:old.width,startLayer:old.layer},end);
      obstacles.push(...batchCopperObstacles(copper,true).map(o=>({...o,connectedTo:[old.net]})));
    }
    if(obstacles.length>4096)fail("obstacle limit");
    const {net,a,b,candidate}=tryMixedForestEdges(edges,(edge,limit)=>{
      const {net,a,b,p,q}=edge,connection={name:net,pointsToConnect:[p,q]};
      const routing={layerCount:2,minTraceWidth:.25,minCopperClearance:.22,experimentalFastPaths:true,
        bounds:{minX:-width/2,maxX:width/2,minY:-height/2,maxY:height/2},obstacles,connections:[connection]};
      const c=solveTwoLayerCandidate(routing,Solver,limit);
      const candidate={width:mm(c.width),waypoints:c.waypoints.map(p=>({x:mm(p.x),y:mm(p.y),...(p.via?{via:{...p.via}}:{})}))};
      if(candidate.width!==.25)fail("unexpected review trace width");
      const {route}=candidateGeometry(connection,candidate);
      const checked=validateTwoLayerResult(routing,{traces:[{type:"pcb_trace",route}]});
      if(checked.width!==candidate.width||JSON.stringify(checked.waypoints)!==JSON.stringify(candidate.waypoints))
        fail("normalized candidate changed during audit");
      return {net,a,b,candidate};
    },deadline);
    result=editPersistentMixedReviewDocument(base,result.document,{type:"add-route",from:a,to:b,layer:"top",...candidate});
    if(!graph.join(net,a,b))fail("redundant forest edge");
  }
  if(graph.remaining()||result.report.preview.ratlines.length)fail("incomplete routed document");
  return result.document;
}

export function routePersistentMixedDocument(base,input,Solver){
  const {document,report}=openPersistentMixedReviewDocument(base,input);
  if(document.project.nets.some(n=>n.pins.length>2))return routeMultiTerminalDocument(base,document,report,Solver);
  const routing=mixedRoutingInput(document.project,report);
  const candidates=solveTwoLayerCandidates(routing,Solver,{retryReverse:true});
  if(candidates.length!==routing.connections.length)fail("incomplete candidate batch");
  const batch=routing.connections.map(connection=>{
    const found=candidates.filter(c=>c.name===connection.name);
    if(found.length!==1)fail("ambiguous candidate");
    const c=found[0],candidate={width:mm(c.width),waypoints:c.waypoints.map(p=>({x:mm(p.x),y:mm(p.y),...(p.via?{via:{...p.via}}:{})}))};
    return {connection,candidate,...candidateGeometry(connection,candidate)};
  });
  // Re-audit the exact six-decimal-mm model precision copper against all other new
  // paths as well as the original pads and copper. No rounding bypass.
  for(const item of batch){
    const obstacles=[...routing.obstacles,...batch.filter(x=>x!==item).flatMap(x=>batchCopperObstacles(x,true))];
    const checked=validateTwoLayerResult({...routing,connections:[item.connection],obstacles},
      {traces:[{type:"pcb_trace",route:item.route}]});
    if(checked.width!==item.candidate.width||checked.waypoints.length!==item.candidate.waypoints.length||
       checked.waypoints.some((p,i)=>{const q=item.candidate.waypoints[i];return p.x!==q.x||p.y!==q.y||Boolean(p.via)!==Boolean(q.via)||
          (p.via&&(p.via.diameter!==q.via.diameter||p.via.drill!==q.via.drill))}))fail("normalized candidate changed during audit");
  }
  let result={document,report};
  for(const {connection,candidate} of batch){
    const n=document.project.nets.find(n=>n.name===connection.name);
    result=editPersistentMixedReviewDocument(base,result.document,{type:"add-route",from:n.pins[0],to:n.pins[1],layer:"top",...candidate});
  }
  if(result.report.preview.ratlines.length)fail("incomplete routed document");
  return result.document;
}
