// Inspect a detached untrusted response. This is not independent physical DRC.
import {validateProject,validateDetachedSideProject} from "./project-model.js";
import {routeCopper,routeDraftCopper} from "./route-geometry.js";
import {openCommonFourLayerReviewDocument,mixedRouteForest} from "./round-tht-migration.js";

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

// Unfilled rectangles are conservative reservations, not physical copper or
// connectivity. The zone's own net may run tracks there; new through-vias
// avoid all zone envelopes on every layer. KiCad must refill and check later.
export function nativeZoneObstacles(project,clearance=.22){
  if(!Number.isFinite(clearance)||clearance<.22)throw Error("Invalid zone routing clearance");
  return (project.zones??[]).map(z=>{
    const {xMin,xMax,yMin,yMax}=z.bounds;
    const reserve=Math.max(0,z.clearance-clearance);
    return {type:"rect",layers:[z.layer],center:{x:(xMin+xMax)/2,y:(yMin+yMax)/2},
      width:xMax-xMin+2*reserve,height:yMax-yMin+2*reserve,
      ccwRotationDegrees:0,connectedTo:[z.net]};
  });
}
// Independent browser-side reservation check on the exact proposed copper.
// Closed expanded rectangle (conservative at corners), as in solver audit.
export function assertNativeZoneReservation(project,net,copper){
  const eps=1e-6,clearance=.22;
  const hits=(a,b,o,margin)=>{
    let lo=0,hi=1;
    for(const [axis,size] of [["x",o.width],["y",o.height]]){
      const min=o.center[axis]-size/2-margin,max=o.center[axis]+size/2+margin,d=b[axis]-a[axis];
      if(Math.abs(d)<1e-12){if(a[axis]<min||a[axis]>max)return false;continue}
      const u=(min-a[axis])/d,v=(max-a[axis])/d;
      lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v));
      if(lo>hi)return false;
    }
    return true;
  };
  for(const o of nativeZoneObstacles(project,clearance)){
    if(copper.segments.some(s=>o.layers.includes(s.layer)&&!o.connectedTo.includes(net)&&
      hits(s.from,s.to,o,clearance+s.width/2-eps))||
      copper.vias.some(v=>hits(v,v,o,clearance+v.diameter/2-eps)))
      throw Error("Native route crosses reserved zone clearance");
  }
}

export function inspectNativeRouteCandidate(source,report,digest,catalog,footprints){
  return inspectRouteCandidate(source,report,digest,catalog,footprints,false);
}
export function inspectDetachedRouteCandidate(source,report,digest,catalog,footprints){
  return inspectRouteCandidate(source,report,digest,catalog,footprints,true);
}
function inspectRouteCandidate(source,report,digest,catalog,footprints,sideAware){
  const reject=()=>{throw Error("自動配線候補の入力・構造照合に失敗しました")};
  if(source?.schemaVersion!==2||source.board?.copperLayerCount!==4||
     report?.format!==(sideAware?"pcbwb-detached-four-layer-route-v1":"pcbwb-native-four-layer-route-v1")||!(/^[0-9a-f]{64}$/).test(digest)||
     report.sourceSha256!==digest||report.independentDrc!==false||report.orderReady!==false)reject();
  const next=report.project;
  const validate=p=>sideAware?validateDetachedSideProject(p,catalog):validateProject(p,catalog,true);
  validate(source);validate(next);
  if(sideAware&&source.zones?.length)reject();
  const {routes:oldRoutes=[],...before}=source,{routes,...after}=next;
  if(!Array.isArray(routes)||routes.length<=oldRoutes.length||routes.length>oldRoutes.length+16||
     canonical(before)!==canonical(after)||canonical(routes.slice(0,oldRoutes.length))!==canonical(oldRoutes))reject();
  const groups=nativeRouteGroups(source),missing=nativeRouteMissing(source), added=routes.slice(oldRoutes.length), geometry=[];
  if(!missing.size||nativeRouteMissing(next).size)reject();
  for(const n of source.nets)if(missing.has(n.name)&&added.filter(r=>r.net===n.name).length!==new Set(groups.get(n.name)).size-1)reject();
  for(const r of added){
    if(!missing.has(r.net))reject();
    const copper=routeCopper(next,footprints,r,{allowBottom:sideAware});
    assertNativeZoneReservation(source,r.net,copper);
    geometry.push(copper);
  }
  return {project:structuredClone(next),geometry};
}

 // Schema-4 common route adoption boundary. This is structural/model parity
 // plus reservation and edge checks, NOT independent copper clearance or DRC.
 // Caller must bind the response to the current request before adoption.
export function inspectCommonFourLayerRouteCandidate(base,source,candidate,{localImporter=null}={}){
  const opts={localImporter};
  const before=openCommonFourLayerReviewDocument(base,source,opts);
  const after=openCommonFourLayerReviewDocument(base,candidate,opts);
  const reject=()=>{throw Error("Common four-layer candidate must only complete missing routes")};
  const old=before.document.project.routes, next=after.document.project.routes;
  const graph=mixedRouteForest(before.document.project), missing=graph.remaining();
  if(missing<1||missing>8||next.length!==old.length+missing||
     canonical(next.slice(0,old.length))!==canonical(old))reject();
  const withoutRoutes=d=>({...d,project:{...d.project,routes:[]}});
  if(canonical(withoutRoutes(before.document))!==canonical(withoutRoutes(after.document)))reject();
  const key=p=>JSON.stringify([p.ref,p.pin]);
  const pads=new Map(before.report.preview.pads.map(p=>[key(p),p]));
  const {width,height}=before.document.project.board;
  const inside=(p,r)=>p.x-r>=-width/2+.5&&p.x+r<=width/2-.5&&
    p.y-r>=-height/2+.5&&p.y+r<=height/2-.5;
  for(const route of next.slice(old.length)){
    if(route.layer!=="top"||route.width!==.25||
       route.waypoints.some(p=>p.via&&(p.via.diameter!==.6||p.via.drill!==.3)))reject();
    if(!graph.join(route.net,route.from,route.to))reject();
    const start=pads.get(key(route.from)),end=pads.get(key(route.to));
    if(!start||!end)reject();
    const copper=routeDraftCopper({start,waypoints:route.waypoints,width:route.width,startLayer:route.layer,fourLayer:true},end);
    if(copper.layer!=="top"||
       copper.segments.some(s=>!inside(s.from,s.width/2)||!inside(s.to,s.width/2))||
       copper.vias.some(v=>!inside(v,v.diameter/2)))reject();
    assertNativeZoneReservation(before.document.project,route.net,copper);
  }
  if(graph.remaining()||after.report.preview.ratlines.length||after.report.orderReady!==false||
     after.report.independentDrcExecuted!==false)reject();
  return after;
}
