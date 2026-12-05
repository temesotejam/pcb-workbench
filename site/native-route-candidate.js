// Inspect a detached untrusted response. This is not independent physical DRC.
import {validateProject} from "./project-model.js";
import {routeCopper} from "./route-geometry.js";

function canonical(value){
  if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
  if(value!==null&&typeof value==="object")return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
  return JSON.stringify(value);
}

export function inspectNativeRouteCandidate(source,report,digest,catalog,footprints){
  const reject=()=>{throw Error("自動配線候補の入力・構造照合に失敗しました")};
  if(source?.schemaVersion!==2||source.board?.copperLayerCount!==4||source.zones?.length||
     report?.format!=="pcbwb-native-four-layer-route-v1"||!(/^[0-9a-f]{64}$/).test(digest)||
     report.sourceSha256!==digest||report.independentDrc!==false||report.orderReady!==false)reject();
  const next=report.project;
  validateProject(source,catalog,true);validateProject(next,catalog,true);
  const {routes:oldRoutes=[],...before}=source,{routes,...after}=next;
  if(!Array.isArray(routes)||routes.length<=oldRoutes.length||routes.length>oldRoutes.length+8||
     canonical(before)!==canonical(after)||canonical(routes.slice(0,oldRoutes.length))!==canonical(oldRoutes))reject();
  const missing=new Set(source.nets.map(n=>n.name));
  if(source.nets.some(n=>n.pins.length!==2))reject();
  for(const r of oldRoutes)missing.delete(r.net);
  const geometry=[];
  for(const r of routes.slice(oldRoutes.length)){
    if(!missing.delete(r.net))reject();
    geometry.push(routeCopper(next,footprints,r));
  }
  if(missing.size)reject();
  return {project:structuredClone(next),geometry};
}
