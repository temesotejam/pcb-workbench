// Common schema-4 draft routing. Use admitted pad geometry and the existing
// audited four-layer solver. Never persist or promote a candidate to manufacture.
import {openCommonFourLayerReviewDocument,mixedRouteForest} from "../site/round-tht-migration.js";
import {nativeZoneObstacles,assertNativeZoneReservation} from "../site/native-route-candidate.js";
import {routeDraftCopper} from "../site/route-geometry.js";
import {copperObstacles} from "./autorouter-input.js";
import {solveFourLayerCandidates} from "./obstacle-solver.js";
const layers=["top","inner1","inner2","bottom"];
const key=p=>JSON.stringify([p.ref,p.pin]);
const xy=p=>({x:p.x,y:p.y});
const mm=n=>Number(n.toFixed(6))||0;
const fail=m=>{throw Error("Common four-layer routing: "+m)};
// Extra 1 um of solver clearance covers rounding to the six-decimal-mm
// common model grid (maximum displacement < 1 nm per vertex).
const clearance=.221;
export function routeCommonFourLayerDocument(base,source,Solver,{localImporter=null}={}){
  const options={localImporter};
  const {document,report}=openCommonFourLayerReviewDocument(base,source,options);
  const project=document.project,graph=mixedRouteForest(project),count=graph.remaining();
  if(count<1||count>8)fail("requires 1–8 missing terminal connections");
  const pads=report.preview.pads;
  if(!pads.length)fail("verified pads required");
  const owners=new Map(project.nets.flatMap(n=>n.pins.map(p=>[key(p),n.name])));
  const points=new Map(pads.map(p=>[key(p),{...xy(p),layer:"top"}]));
  const obstacles=pads.map(p=>{
    const plated=p.drill!==undefined,name=owners.get(key(p));
    return {type:"rect",center:xy(p),width:plated?2*p.radius:p.width,height:plated?2*p.radius:p.height,
      ccwRotationDegrees:plated?0:p.rotation,layers:plated?[...layers]:["top"],connectedTo:name?[name]:[]};
  });
  obstacles.push(...nativeZoneObstacles(project,clearance));
  const {width,height}=project.board;
  const bounds={minX:-width/2,maxX:width/2,minY:-height/2,maxY:height/2};
  const geometry=route=>{
    const start=points.get(key(route.from)),end=points.get(key(route.to));
    if(!start||!end)fail("missing verified terminal");
    return routeDraftCopper({start,waypoints:route.waypoints,width:route.width,startLayer:route.layer,fourLayer:true},end);
  };
  const reserve=route=>{
    const copper=geometry(route);
    obstacles.push(...copperObstacles(copper,4).map(o=>({...o,connectedTo:[route.net]})));
    if(obstacles.length>4096)fail("obstacle limit");
    return copper;
  };
  for(const route of project.routes)reserve(route);
  if(obstacles.length>4096)fail("obstacle limit");
  const next=structuredClone(document),used=new Set(project.routes.map(r=>r.id));
  const deadline=Date.now()+30000;
  let id=1;
  // Nearest links between disconnected pad groups; never infer connectivity
  // from the rectangular zone or from coincidental crossing copper.
  for(let step=0;step<count;step++){
    let edge=null;
    for(const net of project.nets)for(let i=0;i<net.pins.length;i++)for(let j=i+1;j<net.pins.length;j++){
      const a=net.pins[i],b=net.pins[j];
      if(graph.connected(net.name,a,b))continue;
      const p=points.get(key(a)),q=points.get(key(b));
      if(!p||!q)fail("missing verified terminal");
      const distance=Math.hypot(p.x-q.x,p.y-q.y);
      if(edge===null||distance<edge.distance)edge={net:net.name,a,b,p,q,distance};
    }
    if(!edge||edge.distance<=1e-6)fail("missing or coincident terminal connection");
    const now=Date.now(),limit=now+Math.floor((deadline-now)/(count-step));
    if(limit<=now)fail("routing budget exhausted");
    const [candidate]=solveFourLayerCandidates({layerCount:4,minTraceWidth:.25,minCopperClearance:clearance,
      experimentalFastPaths:true,bounds,obstacles,connections:[{name:edge.net,pointsToConnect:[edge.p,edge.q]}]},Solver,limit);
    if(Date.now()>limit)fail("routing budget exhausted");
    if(candidate.name!==edge.net||candidate.width!==.25)fail("unexpected route candidate");
    while(used.has("T"+id))id++;
    const route={id:"T"+id,net:edge.net,layer:"top",width:.25,from:{...edge.a},to:{...edge.b},
      waypoints:candidate.waypoints.map(p=>({x:mm(p.x),y:mm(p.y),...(p.via?{via:{diameter:mm(p.via.diameter),drill:mm(p.via.drill),toLayer:p.via.toLayer}}:{})}))};
    const copper=geometry(route);
    // Recheck the exact saved coordinate grid against the original edge
    // reserve; unlike copper clearance the solver's edge margin is fixed.
    const inside=(p,r)=>p.x-r>=bounds.minX+.5&&p.x+r<=bounds.maxX-.5&&p.y-r>=bounds.minY+.5&&p.y+r<=bounds.maxY-.5;
    if(copper.segments.some(s=>!inside(s.from,s.width/2)||!inside(s.to,s.width/2))||
       copper.vias.some(v=>!inside(v,v.diameter/2)))fail("rounded board-edge clearance");
    assertNativeZoneReservation(project,route.net,copper);
    if(copper.layer!=="top")fail("unexpected destination layer");
    used.add(route.id);next.project.routes.push(route);reserve(route);
    if(!graph.join(edge.net,edge.a,edge.b))fail("redundant forest edge");
  }
  if(graph.remaining())fail("incomplete routing");
  const accepted=openCommonFourLayerReviewDocument(base,next,options);
  if(accepted.report.preview.ratlines.length)fail("incomplete routed document");
  return accepted.document;
}
