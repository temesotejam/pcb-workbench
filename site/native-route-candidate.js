// Inspect a detached untrusted response. This is not independent physical DRC.
import {validateProject} from "./project-model.js";
import {routeCopper} from "./route-geometry.js";

function canonical(value){
  if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
  if(value!==null&&typeof value==="object")return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
  return JSON.stringify(value);
}

// Explicit pad-to-pad graph, not physical connectivity; independent DRC remains required.
export function nativeRouteGroups(project){
  const groups=new Map(),routes=project.routes??[];
  if(project.nets.length<1||project.nets.length>8||
     project.nets.some(n=>n.pins.length<2||n.pins.length>8)||
     project.nets.reduce((sum,n)=>sum+n.pins.length-1,0)>16)throw Error("Native routing requires 2–8 terminals per net and at most 16 branches");
  const key=p=>p.ref+":"+p.pin;
  for(const n of project.nets){
    const parents=new Map(n.pins.map(p=>[key(p),key(p)]));
    const root=k=>{if(!parents.has(k))throw Error("Invalid native route endpoint");while(parents.get(k)!==k)k=parents.get(k);return k};
    for(const r of routes.filter(r=>r.net===n.name))parents.set(root(key(r.from)),root(key(r.to)));
    groups.set(n.name,n.pins.map(p=>root(key(p))));
  }
  return groups;
}
export function nativeRouteMissing(project){
  return new Set([...nativeRouteGroups(project)].filter(([,g])=>new Set(g).size>1).map(([name])=>name));
}

// Prim on contracted existing components; preserve all existing routes.
export function nativeCompletionEdges(points,groups){
  if(!Array.isArray(points)||points.length<2||points.length>8||
     !Array.isArray(groups)||groups.length!==points.length||
     points.some(p=>![p?.x,p?.y].every(Number.isFinite)))throw Error("Invalid native completion terminals");
  const joined=new Set([groups[0]]),edges=[],count=new Set(groups).size;
  while(joined.size<count){
    let best=null;
    for(let a=0;a<points.length;a++)if(joined.has(groups[a]))for(let b=0;b<points.length;b++)if(!joined.has(groups[b])){
      const d=Math.hypot(points[a].x-points[b].x,points[a].y-points[b].y);
      if(best===null||d<best.d)best={a,b,d};
    }
    if(!best||best.d<=1e-6)throw Error("Coincident native completion terminals");
    edges.push([best.a,best.b]);joined.add(groups[best.b]);
  }
  return edges;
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
  const groups=nativeRouteGroups(source),missing=nativeRouteMissing(source), added=routes.slice(oldRoutes.length), geometry=[];
  if(!missing.size||nativeRouteMissing(next).size)reject();
  for(const n of source.nets)if(missing.has(n.name)&&added.filter(r=>r.net===n.name).length!==new Set(groups.get(n.name)).size-1)reject();
  for(const r of added){
    if(!missing.has(r.net))reject();
    geometry.push(routeCopper(next,footprints,r));
  }
  return {project:structuredClone(next),geometry};
}
