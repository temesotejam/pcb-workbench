// Shared, explicit command boundary for the local-THT common review.
// No file writes, supplier authentication, or manufacturing admission.
import {createLocalThtCommonReviewDocument,openLocalThtCommonReviewDocument,editLocalThtCommonReviewDocument,importLocalThtLogicalBundle,upgradeLocalThtFourLayerDraft} from "./round-tht-migration.js";
import {mixedReviewWaypoint} from "./round-tht-board.js";
const exact=(o,k)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===k;
export const LOCAL_COMMAND_LIMIT=2000000;
export function parseLocalCommand(text){
  if(typeof text!=="string"||new TextEncoder().encode(text).length>LOCAL_COMMAND_LIMIT)
    throw Error("JSON exceeds 2 MB");
  return JSON.parse(text);
}
export function runLocalCommand(catalog,current,command){
  switch(command?.type){
    case "new":
      if(!exact(command,"height,name,type,width"))throw Error("Explicit name and dimensions required");
      return createLocalThtCommonReviewDocument(catalog,command.name,command.width,command.height);
    case "open":
      if(!exact(command,"document,type"))throw Error("Explicit document required");
      return openLocalThtCommonReviewDocument(catalog,command.document);
    case "upgrade-four-layer":
      if(!current||!exact(command,"type"))throw Error("Open a two-layer draft first");
      return upgradeLocalThtFourLayerDraft(catalog,current);
    case "import-logical":
      if(!exact(command,"bundle,type"))throw Error("Explicit logical bundle required");
      return importLocalThtLogicalBundle(catalog,command.bundle);
    case "edit":{
      if(!current||!exact(command,"edits,type")||!Array.isArray(command.edits)||
         !command.edits.length||command.edits.length>64)throw Error("Open a document and supply 1–64 edits");
      let next=openLocalThtCommonReviewDocument(catalog,current);
      for(const edit of command.edits)next=editLocalThtCommonReviewDocument(catalog,next.document,edit);
      return next;
    }
    default:throw Error("Unknown local review command");
  }
}

// Convert graphical pin selection into the same explicit atomic command as CLI.
export function localGraphicEdit(mode,from,to,waypoints=[],width=.25,layer="top",fourLayer=false){
  const endpoint=p=>p&&typeof p.ref==="string"&&typeof p.pin==="string";
  if(!endpoint(from)||!endpoint(to)||(from.ref===to.ref&&from.pin===to.pin))throw Error("異なる端子を選択してください");
  const a={ref:from.ref,pin:from.pin},b={ref:to.ref,pin:to.pin};
  if(mode==="connect")return {type:"connect-pins",from:a,to:b,waypoints:[]};
  if(mode!=="route"||!Number.isFinite(width)||width<.05||width>5||!(fourLayer?["top","inner1","inner2","bottom"]:["top","bottom"]).includes(layer)||
     !Array.isArray(waypoints)||waypoints.length>100||
     waypoints.some(p=>!mixedReviewWaypoint(p,true,fourLayer)))throw Error("配線設定が不正です");
  return {type:"add-route",from:a,to:b,layer,width,waypoints:waypoints.map(p=>({x:p.x,y:p.y,...(p.via?{via:{diameter:p.via.diameter,drill:p.via.drill,...(fourLayer?{toLayer:p.via.toLayer}:{})}}:{})}))};
}

// Move one existing waypoint without changing via dimensions, layer transitions or net identity.
// Board bounds, copper geometry and all other invariants are checked by the atomic model.
export function localMoveRouteWaypoint(route,index,point){
  if(!route||typeof route.id!=="string"||!Array.isArray(route.waypoints)||
     !Number.isInteger(index)||index<0||index>=route.waypoints.length||
     !point||!Number.isFinite(point.x)||!Number.isFinite(point.y))throw Error("経由点・移動先が不正です");
  const waypoints=route.waypoints.map((p,i)=>({...p,...(p.via?{via:{...p.via}}:{}),
    ...(i===index?{x:point.x,y:point.y}:{})}));
  return {type:"update-route-geometry",id:route.id,layer:route.layer,waypoints};
}

// Insert a plain waypoint at a specified gap, or remove a plain waypoint.
// Via removal is deliberately excluded: it can change subsequent copper layers.
export function localInsertRouteWaypoint(route,index,point){
  if(!route||typeof route.id!=="string"||!Array.isArray(route.waypoints)||
     route.waypoints.length>=100||!Number.isInteger(index)||index<0||index>route.waypoints.length||
     !point||!Number.isFinite(point.x)||!Number.isFinite(point.y))throw Error("経由点・追加位置が不正です");
  const waypoints=route.waypoints.map(p=>({...p,...(p.via?{via:{...p.via}}:{})}));
  waypoints.splice(index,0,{x:point.x,y:point.y});
  return {type:"update-route-geometry",id:route.id,layer:route.layer,waypoints};
}
export function localRemoveRouteWaypoint(route,index){
  if(!route||typeof route.id!=="string"||!Array.isArray(route.waypoints)||
     !Number.isInteger(index)||index<0||index>=route.waypoints.length||
     route.waypoints[index].via)throw Error("通常の経由点のみ削除できます（ビアは経路JSONで編集）");
  const waypoints=route.waypoints.filter((_,i)=>i!==index).map(p=>({...p,...(p.via?{via:{...p.via}}:{})}));
  return {type:"update-route-geometry",id:route.id,layer:route.layer,waypoints};
}

// Presentation only: a verified fill is valid solely for its exact in-memory design and catalog.
export function localThtConnectivityView(state,base,filledReview,showTraceGaps=false){
  const ratlines=state?.report?.preview?.ratlines??[];
  const verified=!!state&&filledReview?.snapshot===state&&filledReview.base===base;
  return {verified,zones:verified?filledReview.zones:[],gapCount:ratlines.length,
    canShowTraceGaps:verified&&ratlines.length>0,
    ratlines:!verified||showTraceGaps?ratlines:[]};
}

/** Keep the legacy round-only format; mixed shapes use the explicit shaped reference.
 * The shared model validates dimensions, source, hole and separation atomically. */
export function localThtRegistrationPads(rows){
  if(!Array.isArray(rows)||rows.length<2||rows.length>16||
     rows.some(p=>!p||!["circle","rect","oval"].includes(p.shape)))throw Error("パッド形状が不正です");
  const shaped=rows.some(p=>p.shape!=="circle");
  return {format:shaped?"pcbwb-shaped-tht-reference":"pcbwb-round-tht-reference",
    pads:rows.map((p,i)=>{
      const base={pin:String(i+1),x:p.x,y:p.y,drill:p.drill};
      return shaped?{...base,shape:p.shape,width:p.diameter,height:p.shape==="circle"?p.diameter:p.height}:
        {...base,diameter:p.diameter};
    })};
}
