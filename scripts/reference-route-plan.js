// Isolated, reference-only autorouting of a portable local-part workspace.
// Never grants route or manufacturing admission to the original design model.
import {resolveWorkspace,referenceRouteInput} from "../site/draft-workspace.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {routeCopper} from "../site/route-geometry.js";
import {appendCandidate,solveQualifiedMixedCandidates,solveTwoLayerCandidate,batchCopperObstacles,retryExperimentalRoutingOrders} from "./obstacle-solver.js";

export function planReferenceRoutes(base,doc,Solver,baseFootprints){
  const {project,catalog,evidence}=resolveWorkspace(base,doc,importReviewedPart);
  const fail=m=>{throw Error("Reference routing: "+m)};
  const {input,points,footprints,registeredCount,localCount,clearance,edge}=referenceRouteInput(base,project,evidence,baseFootprints);
  const draft={...project,routes:[]};
  // Preserve the established two-terminal/two-layer pipeline. For multi-terminal
  // workspaces use an audited two-layer spanning tree, retaining every earlier
  // foreign-net track and through-via envelope. The branch solver tries top
  // paths first, then a two-via escape; independent DRC is still required.
  let paths;
  if(project.nets.some(n=>n.pins.length>2)){
    paths=planReferenceTreeBatch(project,input,points,footprints,Solver);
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


// Retry whole net trees on pristine obstacles, not partial copper. Return
// paths in the user's original net order even if the successful search order
// differs. The existing experimental retry policy owns the shared 30s budget.
export function planReferenceTreeBatch(project,input,points,footprints,Solver,solve=solveTwoLayerCandidate){
  const pinKey=p=>p.ref+":"+p.pin;
  const trees=new Map(project.nets.map(n=>{
    const terminals=n.pins.map(p=>points.get(pinKey(p)));
    return [n.name,{net:n,terminals,edges:referenceTreeEdges(terminals)}];
  }));
  const attempt=(order,deadline)=>{
    const working=structuredClone(input), byNet=new Map();
    for(const {name} of order){
      const {net:n,terminals,edges}=trees.get(name),paths=[];
      for(const [a,b] of edges){
        const connection={name,pointsToConnect:[terminals[a],terminals[b]]};
        let candidate;
        try{candidate=solve({...working,connections:[connection]},Solver,deadline)}
        catch(error){
          // Only the shared retry policy decides whether this error is recoverable.
          if(!(error instanceof Error))throw error;
          throw Object.assign(Error(error.message,{cause:error}),{routingNet:name});
        }
        const route={net:name,from:{...n.pins[a]},to:{...n.pins[b]},width:candidate.width,waypoints:candidate.waypoints};
        const copper=routeCopper(project,footprints,route);
        if(copper.segments.some(s=>!["top","bottom"].includes(s.layer)))
          throw Error("Reference routing: unsupported tree copper layer");
        paths.push({net:name,from:route.from,to:route.to,width:route.width,...copper});
        working.obstacles.push(...batchCopperObstacles(copper,true).map(o=>({...o,connectedTo:[name]})));
      }
      byNet.set(name,paths);
    }
    return project.nets.flatMap(n=>byNet.get(n.name));
  };
  const deadline=Date.now()+30000;
  return input.connections.length>1?retryExperimentalRoutingOrders(input.connections,attempt,deadline):attempt(input.connections,deadline);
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
