import {placedPadGeometry,pcbPlacementSide} from "./footprint-preview.js";

// Coordinates are model millimetres, with positive Y up. No inferred pads.
// Plated endpoints require an explicit, caller-validated per-instance identity set.
// Four-layer plated geometry requires a separate explicit opt-in; neither is workspace admission.
export function routeEndpointGeometry(project,footprints,pin,{allowBottom=false,platedRefs,allowFourLayerPlated=false,allowShapedPlated=false}={}){
  const four=allowFourLayerPlated===true&&project.schemaVersion===2&&project.board.copperLayerCount===4;
  if(platedRefs!==undefined&&(!(platedRefs instanceof Set)||!platedRefs.size||
     (!four&&(project.schemaVersion!==1||project.board.copperLayerCount!==undefined))||(allowBottom&&!four)))
    throw Error("Explicit plated endpoints require two-layer review geometry or explicit four-layer opt-in");
  const c=project.components.find(c=>c.ref===pin.ref);
  const pad=footprints?.parts?.[c?.lcsc]?.pads?.find(p=>p.pin===pin.pin);
  if(!c||!pad||!Number.isFinite(pad.x)||!Number.isFinite(pad.y))throw new Error("Exact pad unavailable: "+pin.ref+":"+pin.pin);
  const p=placedPadGeometry(c.pcb,pad);
  if(platedRefs?.has(c.ref)){
    const circle=pad.shape==="circle"&&Number.isFinite(pad.radius)&&pad.radius<=5;
    const shaped=allowShapedPlated===true&&["rect","pill"].includes(pad.shape)&&[pad.width,pad.height].every(n=>Number.isFinite(n)&&n>0&&n<=10)&&
      (pad.shape!=="pill"||pad.radius===Math.min(pad.width,pad.height)/2);
    const land=circle?2*pad.radius:shaped?Math.min(pad.width,pad.height):0;
    if(p.layer!=="top"||!(circle||shaped)||!Number.isFinite(pad.drill)||pad.drill<.2||land-pad.drill<.3-1e-9)
      throw Error("Invalid explicit plated endpoint geometry");
    return {x:p.x,y:p.y,layers:four?["top","inner1","inner2","bottom"]:["top","bottom"]};
  }
  if(pad.drill!==undefined)throw Error("Plated endpoint requires explicit identity");
  if(p.layer==="bottom"&&(!allowBottom||project.schemaVersion!==2||project.board.copperLayerCount!==4))
    throw Error("Bottom route endpoint requires explicit four-layer side-aware geometry");
  return {x:p.x,y:p.y,layers:[p.layer]};
}
export function routeEndpoint(project,footprints,pin,options){
  const {x,y}=routeEndpointGeometry(project,footprints,pin,options);
  return {x,y};
}
function checkPoint(project,p,width){
  if(!Number.isFinite(p.x)||!Number.isFinite(p.y)||Math.abs(p.x)+width/2>project.board.width/2+1e-9||Math.abs(p.y)+width/2>project.board.height/2+1e-9)throw new Error("Route centerline or width outside board");
}
const samePin=(a,b)=>a.ref===b.ref&&a.pin===b.pin;
const samePoint=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)<1e-9;
export function routePoints(project,footprints,route,options){
  const points=[routeEndpoint(project,footprints,route.from,options),...route.waypoints,routeEndpoint(project,footprints,route.to,options)];
  for(let i=0;i<points.length;i++){
    const p=points[i],prev=points[i-1];
    checkPoint(project,p,route.width);
    if(prev&&samePoint(p,prev))throw new Error("Zero-length route segment");
  }
  return points;
}

function checkVia(project,point,v,width){
  if(!v||!Number.isFinite(v.diameter)||!Number.isFinite(v.drill)||v.drill<.1||v.diameter>5||v.diameter<width||v.diameter-v.drill<.1-1e-9)throw new Error("Invalid through-via");
  checkPoint(project,point,v.diameter);
}
function copperPath(points,width,explicit=false,startLayer="top"){
  const segments=[],vias=[];
  let layer=startLayer;
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i];
    if(!samePoint(a,b))segments.push({from:{x:a.x,y:a.y},to:{x:b.x,y:b.y},layer,width});
    if(b.via!==undefined){
      const v=b.via;
      vias.push({x:b.x,y:b.y,diameter:v.diameter,drill:v.drill});
      if(explicit){
        if(!["top","inner1","inner2","bottom"].includes(v.toLayer)||v.toLayer===layer)throw Error("Invalid explicit through-via destination");
        layer=v.toLayer;
      }else{
        if(v.toLayer!==undefined)throw Error("Explicit via layer requires schema version 2");
        layer=layer==="top"?"bottom":"top";
      }
    }
  }
  return {segments,vias,layer};
}

// Low-level opt-in only: existing editor/model/export remain top-only.
export function routeCopper(project,footprints,route,{allowBottom=false,platedRefs,allowFourLayerPlated=false,allowShapedPlated=false}={}){
  const options={allowBottom,platedRefs,allowFourLayerPlated,allowShapedPlated};
  const points=routePoints(project,footprints,route,options);
  const explicit=project.schemaVersion===2&&project.board.copperLayerCount===4;
  if(platedRefs!==undefined){
    const from=routeEndpointGeometry(project,footprints,route.from,options);
    const to=routeEndpointGeometry(project,footprints,route.to,options);
    if(!(explicit&&allowFourLayerPlated===true?["top","inner1","inner2","bottom"]:["top","bottom"]).includes(route.layer)||!from.layers.includes(route.layer))
      throw Error("Route start layer is not available at source endpoint");
    for(const p of points)if(p.via!==undefined)checkVia(project,p,p.via,route.width);
    const {segments,vias,layer}=copperPath(points,route.width,explicit&&allowFourLayerPlated===true,route.layer);
    if(!to.layers.includes(layer))throw Error("Route finish layer is not available at destination endpoint");
    return {segments,vias};
  }
  const side=pin=>pcbPlacementSide(project.components.find(c=>c.ref===pin.ref).pcb);
  const start=side(route.from),end=side(route.to);
  if(allowBottom&&route.layer!==undefined&&route.layer!==start)throw Error("Route start layer does not match SMD endpoint");
  for(const p of points)if(p.via!==undefined)checkVia(project,p,p.via,route.width);
  const {segments,vias,layer}=copperPath(points,route.width,explicit,start);
  if(layer!==end)throw new Error(allowBottom?"Route must finish on destination SMD copper":
    project.schemaVersion===2?"Top SMD endpoints require return to top copper":"Top SMD endpoints require an even number of layer transitions");
  return {segments,vias};
}

// A partial draft may end on bottom; the cursor is not a committed via.
export function routeDraftCopper(draft,cursor){
  return copperPath([draft.start,...draft.waypoints,...(cursor?[{x:cursor.x,y:cursor.y}]:[])],draft.width,draft.fourLayer===true,draft.startLayer??"top");
}

export function parseWaypoints(value){
  if(!value.trim())return [];
  return value.trim().split(/\n/).map(line=>{
    const fields=line.trim().split(/\s*,\s*/);
    if(![2,4].includes(fields.length)||fields.some(s=>!s.trim()||!Number.isFinite(Number(s))))throw new Error("Waypoint format: x,y or x,y,viaDiameter,viaDrill in mm, one per line");
    const [x,y,diameter,drill]=fields.map(Number);
    return {x,y,...(fields.length===4?{via:{diameter,drill}}:{})};
  });
}

 // A graphical draft is ephemeral; only its finished edit may enter the model.
export function beginRouteDraft(project,footprints,from,width){
  if(!Number.isFinite(width)||width<.05||width>5)throw new Error("Invalid route width");
  const net=project.nets.find(n=>n.pins.some(p=>samePin(p,from)));
  if(!net)throw new Error("Pad is not assigned to a logical net");
  const start=routeEndpoint(project,footprints,from);
  checkPoint(project,start,width);
  return {from:{ref:from.ref,pin:from.pin},net:net.name,width,start,waypoints:[],...(project.schemaVersion===2?{fourLayer:true}:{})};
}
export function snapRoutePoint(svgPoint,step=.25){
  if(!Number.isFinite(svgPoint.x)||!Number.isFinite(svgPoint.y)||!Number.isFinite(step)||step<=0)throw new Error("Invalid route coordinate");
  const snap=n=>Math.round(n/step)*step||0;
  return {x:snap(svgPoint.x),y:snap(-svgPoint.y)};
}
export function appendRouteWaypoint(project,draft,svgPoint,via=undefined){
  const point=snapRoutePoint(svgPoint);
  checkPoint(project,point,draft.width);
  if(via!==undefined){
    checkVia(project,point,via,draft.width);
    const explicit=project.schemaVersion===2&&project.board.copperLayerCount===4;
    if(explicit!==Boolean(draft.fourLayer))throw Error("Draft stack changed");
    if(explicit){
      const {layer}=routeDraftCopper(draft);
      if(!["top","inner1","inner2","bottom"].includes(via.toLayer)||via.toLayer===layer)throw Error("Invalid explicit through-via destination");
    }else if(via.toLayer!==undefined)throw Error("Explicit via layer requires schema version 2");
    point.via={diameter:via.diameter,drill:via.drill,...(explicit?{toLayer:via.toLayer}:{})};
  }
  if(samePoint(point,draft.waypoints.at(-1)??draft.start))throw new Error("Repeated route waypoint");
  if(draft.waypoints.length>=100)throw new Error("Too many route waypoints");
  return {...draft,waypoints:[...draft.waypoints,point]};
}
export function finishRouteDraft(project,footprints,draft,to){
  const net=project.nets.find(n=>n.name===draft.net);
  if(!net||!net.pins.some(p=>samePin(p,draft.from))||!net.pins.some(p=>samePin(p,to)))throw new Error("Route pads must be on the same logical net");
  if(samePin(draft.from,to))throw new Error("Route needs two different pads");
  const edit={type:"add-route",from:draft.from,to:{ref:to.ref,pin:to.pin},width:draft.width,waypoints:draft.waypoints};
  routeCopper(project,footprints,edit);
  return edit;
}

// Numeric editing of native v2 paths. Geometry/model validation is separate.
export function parseNativeWaypoints(value){
  if(typeof value!=="string"||value.length>20000)throw Error("Invalid native waypoint text");
  if(!value.trim())return [];
  const lines=value.trim().split(/\r?\n/);
  if(lines.length>100)throw Error("Too many route waypoints");
  const number=s=>{
    if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)||!Number.isFinite(Number(s)))throw Error("Invalid waypoint number");
    return Number(s);
  };
  return lines.map(line=>{
    const f=line.split(",").map(s=>s.trim());
    if(f.length!==2&&f.length!==5)throw Error("Native waypoint format: x,y or x,y,viaDiameter,viaDrill,toLayer");
    const [x,y]=f.slice(0,2).map(number);
    if(f.length===2)return {x,y};
    const [diameter,drill]=f.slice(2,4).map(number),toLayer=f[4];
    if(!["top","inner1","inner2","bottom"].includes(toLayer))throw Error("Invalid explicit through-via destination");
    return {x,y,via:{diameter,drill,toLayer}};
  });
}
export function formatNativeWaypoints(points){
  return points.map(p=>[p.x,p.y,...(p.via?[p.via.diameter,p.via.drill,p.via.toLayer]:[])].join(",")).join("\n");
}
