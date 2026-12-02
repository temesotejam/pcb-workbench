// Isolated, reference-only autorouting of a portable local-part workspace.
// Never grants route or manufacturing admission to the original design model.
import {resolveWorkspace,referenceRouteFootprints} from "../site/draft-workspace.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {padObstacle} from "./autorouter-input.js";
import {routeEndpoint,routeCopper} from "../site/route-geometry.js";
import {appendCandidate,solveQualifiedMixedCandidates,solveTopCandidate,batchCopperObstacles} from "./obstacle-solver.js";

export function planReferenceRoutes(base,doc,Solver,baseFootprints){
  const {project,catalog,evidence}=resolveWorkspace(base,doc,importReviewedPart);
  const fail=m=>{throw Error("Reference routing: "+m)};
  if(project.routes?.length||project.zones?.length)fail("existing copper is unsupported");
  if(project.components.length<2||project.components.length>16||
     project.nets.length<1||project.nets.length>8||project.nets.some(n=>n.pins.length<2||n.pins.length>8)||
     project.nets.reduce((sum,n)=>sum+n.pins.length-1,0)>16)
    fail("requires 2–16 components, 1–8 nets, 2–8 terminals per net and at most 16 branches");
  const {parts,registeredCount,localCount}=referenceRouteFootprints(base,project,evidence,baseFootprints);
  const footprints={parts};
  const pinKey=p=>p.ref+":"+p.pin;
  const owners=new Map(project.nets.flatMap(n=>n.pins.map(p=>[pinKey(p),n.name])));
  const points=new Map(),obstacles=[],boxes=[];
  const clearance=.22,edge=.5;
  for(const c of project.components){
    for(const pad of parts[c.lcsc].pads){
      const pin={ref:c.ref,pin:pad.pin},key=pinKey(pin);
      const point=routeEndpoint(project,footprints,pin);
      const name=owners.get(key);
      const obstacle=padObstacle(pad,point,c.pcb.rotation,name?[name]:[],{allowPill:true});
      // Reject overlapping conservative envelopes and foreign-pad clearances
      // before solving, including unconnected pins. May reject valid rotated pads.
      const t=obstacle.ccwRotationDegrees*Math.PI/180;
      const hx=(Math.abs(Math.cos(t))*obstacle.width+Math.abs(Math.sin(t))*obstacle.height)/2;
      const hy=(Math.abs(Math.sin(t))*obstacle.width+Math.abs(Math.cos(t))*obstacle.height)/2;
      if(Math.abs(point.x)+hx+edge>project.board.width/2||
         Math.abs(point.y)+hy+edge>project.board.height/2)fail("pad outside edge clearance: "+key);
      for(const b of boxes){
        const dx=Math.abs(point.x-b.x)-hx-b.hx,dy=Math.abs(point.y-b.y)-hy-b.hy;
        if(dx<=0&&dy<=0)fail("overlapping pad envelopes: "+key+" / "+b.key);
        if((!name||name!==b.name)&&Math.hypot(Math.max(0,dx),Math.max(0,dy))<clearance-1e-9)
          fail("foreign pad clearance: "+key+" / "+b.key);
      }
      boxes.push({...point,hx,hy,key,name});
      points.set(key,{...point,layer:"top"});
      obstacles.push(obstacle);
    }
  }
  const input={layerCount:2,minTraceWidth:.2,minCopperClearance:clearance,experimentalFastPaths:true,
    bounds:{minX:-project.board.width/2,maxX:project.board.width/2,minY:-project.board.height/2,maxY:project.board.height/2},
    obstacles,connections:project.nets.map(n=>({name:n.name,pointsToConnect:n.pins.map(p=>points.get(pinKey(p)))}))};
  const draft={...project,routes:[]};
  // Preserve the established two-terminal/two-layer pipeline. For multi-terminal
  // workspaces use a bounded top-only spanning tree, retaining every earlier
  // foreign-net copper envelope. Same-net copper may join or overlap; no vias
  // in this mode, and independent DRC is still required.
  let paths;
  if(project.nets.some(n=>n.pins.length>2)){
    paths=[];
    const working={...input,obstacles:[...input.obstacles]}, deadline=Date.now()+30000;
    for(const n of project.nets){
      const terminals=n.pins.map(p=>points.get(pinKey(p)));
      for(const [a,b] of referenceTreeEdges(terminals)){
        const connection={name:n.name,pointsToConnect:[terminals[a],terminals[b]]};
        const candidate=solveTopCandidate({...working,connections:[connection]},Solver,deadline);
        const route={net:n.name,from:{...n.pins[a]},to:{...n.pins[b]},width:candidate.width,waypoints:candidate.waypoints};
        const copper=routeCopper(project,footprints,route);
        if(copper.vias.length||copper.segments.some(s=>s.layer!=="top"))fail("multi-terminal path must be top-only");
        paths.push({net:route.net,from:route.from,to:route.to,width:route.width,...copper});
        working.obstacles.push(...batchCopperObstacles(copper,true).map(o=>({...o,connectedTo:[n.name]})));
      }
    }
  }else{
  const candidates=solveQualifiedMixedCandidates(input,Solver);
  if(candidates.length!==project.nets.length||new Set(candidates.map(c=>c.name)).size!==project.nets.length)
    fail("incomplete route coverage");
  const routed=candidates.reduce((p,c)=>appendCandidate(p,c),draft);
  paths=routed.routes.map(r=>({net:r.net,from:r.from,to:r.to,width:r.width,...routeCopper(routed,footprints,r)}));
  }
  // No schemaVersion, project, route IDs or approval flags that could make
  // this a writable design. Only detached geometry for review and future UI.
  return {format:"pcbwb-reference-route-plan",version:registeredCount?2:1,units:"mm",scope:registeredCount?(localCount?"untrusted-mixed-preview-only":"untrusted-registered-preview-only"):"untrusted-local-preview-only",
    requested:project.nets.length,planned:project.nets.length,clearanceMm:clearance,edgeClearanceMm:edge,
    paths,independentDrc:false,geometryReviewed:false,orderReady:false};
}

// Deterministic Prim tree over actual pad centers. It chooses branch endpoints,
// not copper geometry: every edge must still pass the existing route solver/audit.
export function referenceTreeEdges(points){
  if(!Array.isArray(points)||points.length<2||points.length>8||points.some(p=>![p?.x,p?.y].every(Number.isFinite)))
    throw Error("Invalid reference tree terminals");
  const joined=new Set([0]),edges=[];
  while(joined.size<points.length){
    let best=null;
    for(let a=0;a<points.length;a++)if(joined.has(a))for(let b=0;b<points.length;b++)if(!joined.has(b)){
      const d=Math.hypot(points[a].x-points[b].x,points[a].y-points[b].y);
      if(best===null||d<best.d)best={a,b,d};
    }
    if(!best||best.d<=1e-6)throw Error("Coincident reference tree terminals");
    edges.push([best.a,best.b]);joined.add(best.b);
  }
  return edges;
}
