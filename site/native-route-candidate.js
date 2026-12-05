// Inspect a detached untrusted response. This is not independent physical DRC.
import {validateProject} from "./project-model.js";
import {routeCopper} from "./route-geometry.js";

function canonical(value){
  if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
  if(value!==null&&typeof value==="object")return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
  return JSON.stringify(value);
}

// Nets with existing copper must already be connected. This deliberately
// rejects partially routed nets rather than replacing any manual copper.
export function nativeRouteMissing(project){
  const missing=new Set(), routes=project.routes??[];
  if(project.nets.length<1||project.nets.length>8||
     project.nets.some(n=>n.pins.length<2||n.pins.length>8)||
     project.nets.reduce((sum,n)=>sum+n.pins.length-1,0)>16)throw Error("Native routing requires 2–8 terminals per net and at most 16 branches");
  const key=p=>p.ref+":"+p.pin;
  for(const n of project.nets){
    const existing=routes.filter(r=>r.net===n.name);
    if(!existing.length){missing.add(n.name);continue}
    const parents=new Map(n.pins.map(p=>[key(p),key(p)]));
    const root=k=>{if(!parents.has(k))throw Error("Invalid native route endpoint");while(parents.get(k)!==k)k=parents.get(k);return k};
    for(const r of existing)parents.set(root(key(r.from)),root(key(r.to)));
    if(n.pins.some(p=>root(key(p))!==root(key(n.pins[0]))))throw Error("Partially routed net is unsupported: "+n.name);
  }
  return missing;
}

export function inspectNativeRouteCandidate(source,report,digest,catalog,footprints){
  const reject=()=>{throw Error("自動配線候補の入力・構造照合に失敗しました")};
  if(source?.schemaVersion!==2||source.board?.copperLayerCount!==4||source.zones?.length||
     report?.format!=="pcbwb-native-four-layer-route-v1"||!(/^[0-9a-f]{64}$/).test(digest)||
     report.sourceSha256!==digest||report.independentDrc!==false||report.orderReady!==false)reject();
  const next=report.project;
  validateProject(source,catalog,true);validateProject(next,catalog,true);
  const {routes:oldRoutes=[],...before}=source,{routes,...after}=next;
  if(!Array.isArray(routes)||routes.length<=oldRoutes.length||routes.length>oldRoutes.length+16||
     canonical(before)!==canonical(after)||canonical(routes.slice(0,oldRoutes.length))!==canonical(oldRoutes))reject();
  const missing=nativeRouteMissing(source), added=routes.slice(oldRoutes.length), geometry=[];
  if(!missing.size||nativeRouteMissing(next).size)reject();
  for(const n of source.nets)if(missing.has(n.name)&&added.filter(r=>r.net===n.name).length!==n.pins.length-1)reject();
  for(const r of added){
    if(!missing.has(r.net))reject();
    geometry.push(routeCopper(next,footprints,r));
  }
  return {project:structuredClone(next),geometry};
}
