// Draft native schema-v2 autorouting; no production approval or source mutation.
import {validateProject,canDraftRoute} from "../site/project-model.js";
import {referenceRouteInput} from "../site/draft-workspace.js";
import {routeCopper} from "../site/route-geometry.js";
import {copperObstacles} from "./autorouter-input.js";
import {appendCandidate,solveFourLayerCandidates} from "./obstacle-solver.js";

export function routeNativeFourLayer(base,project,footprints,Solver){
  if(project?.schemaVersion!==2||project.board?.copperLayerCount!==4)throw Error("Native four-layer project required");
  validateProject(project,base,true);
  if(project.zones?.length)throw Error("Four-layer routing with zones is not supported");
  if(project.nets.some(n=>n.pins.length!==2))throw Error("Four-layer routing requires two-terminal nets");
  if(project.components.some(c=>!canDraftRoute(base.parts.find(p=>p.lcsc===c.lcsc))))throw Error("Exact routable registered components required");
  const source={...project,routes:project.routes??[]};
  const {input,footprints:exact}=referenceRouteInput(base,{...source,routes:[]},[],footprints);
  const manual=new Set(source.routes.map(r=>r.net));
  input.layerCount=4;
  input.connections=input.connections.filter(n=>!manual.has(n.name));
  if(!input.connections.length)throw Error("No untouched nets to route");
  for(const route of source.routes)input.obstacles.push(...copperObstacles(routeCopper(source,exact,route),4));
  const candidates=solveFourLayerCandidates(input,Solver);
  let result=structuredClone(source);
  for(const candidate of candidates){
    result=appendCandidate(result,candidate);
    routeCopper(result,exact,result.routes.at(-1));
  }
  validateProject(result,base,true);
  return {project:result,candidates,independentDrc:false,orderReady:false};
}
