// Draft native schema-v2 autorouting; no production approval or source mutation.
import {validateProject,validateDetachedSideProject,canDraftRoute} from "../site/project-model.js";
import {referenceRouteInput} from "../site/draft-workspace.js";
import {routeCopper} from "../site/route-geometry.js";
import {copperObstacles} from "./autorouter-input.js";
import {nativeRouteGroups,nativeRouteMissing,nativeCompletionEdges,nativeZoneObstacles,assertNativeZoneReservation} from "../site/native-route-candidate.js";
import {solveFourLayerCandidates} from "./obstacle-solver.js";

export function routeNativeFourLayer(base,project,footprints,Solver){
  return routeFourLayer(base,project,footprints,Solver,false);
}
export function routeDetachedFourLayer(base,project,footprints,Solver){
  return routeFourLayer(base,project,footprints,Solver,true);
}
function routeFourLayer(base,project,footprints,Solver,sideAware){
  if(project?.schemaVersion!==2||project.board?.copperLayerCount!==4)throw Error("Native four-layer project required");
  const validate=p=>sideAware?validateDetachedSideProject(p,base):validateProject(p,base,true);
  validate(project);
  if(sideAware&&project.zones?.length)throw Error("Detached routing does not support zones");
  const groups=nativeRouteGroups(project),missing=nativeRouteMissing(project);
  if(project.components.some(c=>!canDraftRoute(base.parts.find(p=>p.lcsc===c.lcsc))))throw Error("Exact routable registered components required");
  const source={...project,routes:project.routes??[]};
  const {input,footprints:exact}=referenceRouteInput(base,{...source,routes:[],zones:[]},[],footprints,{sideAware});
  input.layerCount=4;
  input.obstacles.push(...nativeZoneObstacles(project,input.minCopperClearance));
  if(!missing.size)throw Error("No incomplete nets to route");
  for(const route of source.routes){
    const copper=copperObstacles(routeCopper(source,exact,route,{allowBottom:sideAware}),4);
    input.obstacles.push(...copper.map(o=>missing.has(route.net)?{...o,connectedTo:[route.net]}:o));
  }
  const branches=input.connections.filter(n=>missing.has(n.name)).flatMap(c=>{
    const net=source.nets.find(n=>n.name===c.name);
    return nativeCompletionEdges(c.pointsToConnect,groups.get(c.name)).map(([a,b])=>({name:c.name,from:net.pins[a],to:net.pins[b],pointsToConnect:[c.pointsToConnect[a],c.pointsToConnect[b]]}));
  });
  const result=structuredClone(source), candidates=[], deadline=Date.now()+30000;
  const used=new Set(result.routes.map(r=>r.id));let id=1;
  for(const branch of branches){
    const limit=Date.now()+Math.floor(Math.max(0,deadline-Date.now())/(branches.length-candidates.length));
    const [candidate]=solveFourLayerCandidates({...input,connections:[{name:branch.name,pointsToConnect:branch.pointsToConnect}]},Solver,limit,{sideAware});
    if(Date.now()>limit)throw Error("Native routing budget exhausted");
    while(used.has("T"+id))id++;
    const route={id:"T"+id,net:branch.name,layer:branch.pointsToConnect[0].layer,width:candidate.width,from:{...branch.from},to:{...branch.to},waypoints:structuredClone(candidate.waypoints)};
    used.add(route.id);result.routes.push(route);
    const copper=routeCopper(result,exact,route,{allowBottom:sideAware});
    assertNativeZoneReservation(source,branch.name,copper);
    // Same-net track overlap is permitted, but vias still avoid every copper
    // envelope (including earlier same-net through-vias).
    input.obstacles.push(...copperObstacles(copper,4).map(o=>({...o,connectedTo:[branch.name]})));
    if(input.obstacles.length>4096)throw Error("Native routing obstacle limit");
    candidates.push(candidate);
  }
  if(nativeRouteMissing(result).size)throw Error("Incomplete native routing");
  validate(result);
  return {project:result,candidates,independentDrc:false,orderReady:false};
}
