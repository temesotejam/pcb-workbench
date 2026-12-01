// Isolated, reference-only autorouting of a portable local-part workspace.
// Never grants route or manufacturing admission to the original design model.
import {resolveWorkspace} from "../site/draft-workspace.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {padObstacle} from "./autorouter-input.js";
import {routeEndpoint,routeCopper} from "../site/route-geometry.js";
import {appendCandidate,solveQualifiedMixedCandidates} from "./obstacle-solver.js";

export function planReferenceRoutes(base,doc,Solver){
  const {project,catalog,evidence}=resolveWorkspace(base,doc,importReviewedPart);
  const fail=m=>{throw Error("Reference routing: "+m)};
  if(project.routes?.length||project.zones?.length)fail("existing copper is unsupported");
  if(project.components.length<2||project.components.length>16||
     project.nets.length<1||project.nets.length>8||project.nets.some(n=>n.pins.length!==2))
    fail("requires 2–16 local components and 1–8 two-terminal nets");
  const byId=new Map(evidence.map(e=>[e.candidate.lcsc,e.preview]));
  const parts=Object.create(null);
  for(const c of project.components){
    const preview=byId.get(c.lcsc);
    if(!preview)fail("missing local reference footprint: "+c.ref);
    parts[c.lcsc]={pads:preview.previewPads};
  }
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
  const candidates=solveQualifiedMixedCandidates(input,Solver);
  if(candidates.length!==project.nets.length||new Set(candidates.map(c=>c.name)).size!==project.nets.length)
    fail("incomplete route coverage");
  const routed=candidates.reduce((p,c)=>appendCandidate(p,c),draft);
  const paths=routed.routes.map(r=>({net:r.net,from:r.from,to:r.to,width:r.width,...routeCopper(routed,footprints,r)}));
  // No schemaVersion, project, route IDs or approval flags that could make
  // this a writable design. Only detached geometry for review and future UI.
  return {format:"pcbwb-reference-route-plan",version:1,units:"mm",scope:"untrusted-local-preview-only",
    requested:project.nets.length,planned:paths.length,clearanceMm:clearance,edgeClearanceMm:edge,
    paths,independentDrc:false,geometryReviewed:false,orderReady:false};
}
