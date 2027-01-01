// Explicit detached geometry input, not a workspace or manufacturing format.
import {createRoundThtCandidate,createShapedThtCandidate} from "./round-tht-reference.js";
import {createIndependentFootprintCandidate} from "./independent-footprint.js";
import {placedPadGeometry,pcbPadLinks} from "./footprint-preview.js";
import {routeCopper} from "./route-geometry.js";
import {serializeDetachedRoundThtBoard,serializeReferenceBoard,serializeSideAwareReferenceBoard} from "./reference-review-board.js";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const mm=v=>Number.isFinite(v)&&Math.abs(v)<=100&&Number(v.toFixed(6))===v;
const name=v=>typeof v==="string"&&/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(v);
const endpoint=p=>exact(p,"pin,ref")&&name(p.ref)&&typeof p.pin==="string";
const key=p=>p.ref+":"+p.pin;
const fail=m=>{throw Error("Detached round THT board: "+m);};
// Only the persistent workspace opts in; legacy detached editors stay planar.
export function mixedReviewWaypoint(p,allowVias=false,fourLayer=false){
  if(!p||!mm(p.x)||!mm(p.y))return false;
  if(exact(p,"x,y"))return true;
  return allowVias===true&&exact(p,"via,x,y")&&exact(p.via,fourLayer?"diameter,drill,toLayer":"diameter,drill")&&
    (!fourLayer||["top","inner1","inner2","bottom"].includes(p.via.toLayer))&&mm(p.via.diameter)&&mm(p.via.drill);
}
export function buildRoundThtReviewBoard(doc,{includePreview=false,allowVias=false,editingOnly=false,includeSingleMountBoard=false,allowFourLayer=false,includeRouteIdentity=false,allowMixedSides=false,allowIncompleteMixedDraft=false,includeSingleMountReviewBoard=false,allowShapedPlated=false,includeShapedReviewBoard=false,includeShapedObjectIdentities=false,includeDiagnosticRouteGroups=false}={}){
  const four=allowFourLayer===true&&doc?.version===2;
  const sideAware=allowMixedSides===true;
  if(sideAware&&!four)fail("explicit four-layer mixed side-aware review required");
  if(!exact(doc,"board,components,format,nets,routes,version")||
     doc.format!=="pcbwb-detached-round-tht-board"||(!four&&doc.version!==1)||
     !exact(doc.board,four?"copperLayerCount,height,width":"height,width")||(four&&doc.board.copperLayerCount!==4)||![doc.board.width,doc.board.height].every(v=>mm(v)&&v>=5)||
     !Array.isArray(doc.components)||(doc.components.length<1&&editingOnly!==true)||doc.components.length>64||
     !Array.isArray(doc.nets)||doc.nets.length>128||!Array.isArray(doc.routes)||doc.routes.length>256)
    fail("invalid document");
  const parts=Object.create(null),thtIds=new Set(),refs=new Set(),expectedDrills=[];
  let shapedPlatedPreview=false;
  const components=doc.components.map(c=>{
    if(!exact(c,"pcb,ref,reference")||!name(c.ref)||refs.has(c.ref)||
       !(exact(c.pcb,"rotation,x,y")||(sideAware&&exact(c.pcb,"rotation,side,x,y")&&["top","bottom"].includes(c.pcb.side)))||!mm(c.pcb.x)||!mm(c.pcb.y)||![0,90,180,270].includes(c.pcb.rotation))
      fail("invalid or duplicate component placement");
    refs.add(c.ref);
    const shaped=c.reference?.format==="pcbwb-shaped-tht-reference";
    if(shaped&&!(allowShapedPlated===true&&editingOnly===true))fail("shaped plated pads require explicit local editing preview");
    if(shaped)shapedPlatedPreview=true;
    const plated=shaped||c.reference?.format==="pcbwb-round-tht-reference";
    if(plated&&c.pcb.side==="bottom")fail("plated footprint requires top datum");
    const candidate=shaped?createShapedThtCandidate(c.reference):plated?createRoundThtCandidate(c.reference):createIndependentFootprintCandidate(c.reference);
    const pads=plated?candidate.pads.map(p=>({pin:p.pin,x:p.x,y:p.y,rotation:0,drill:p.drill,
      ...(!shaped||p.shape==="circle"?{shape:"circle",radius:(shaped?p.width:p.diameter)/2}:
        {shape:p.shape==="oval"?"pill":"rect",width:p.width,height:p.height,...(p.shape==="oval"?{radius:Math.min(p.width,p.height)/2}:{})})})):candidate.pads;
    if(plated)thtIds.add(c.ref);
    for(const p of pads){
      const a=placedPadGeometry(c.pcb,p);
      const r=plated&&p.shape==="circle"?p.radius:Math.hypot(p.width,p.height)/2;
      if(Math.abs(a.x)+r>doc.board.width/2||Math.abs(a.y)+r>doc.board.height/2)
        fail("pad outside board "+c.ref+":"+p.pin);
      if(plated)expectedDrills.push({ref:c.ref,pin:p.pin,x:Number(a.x.toFixed(6)),y:Number(a.y.toFixed(6)),drill:p.drill});
    }
    parts[c.ref]={pads};
    // Internal per-instance key, not an LCSC catalog identity.
    return {ref:c.ref,lcsc:c.ref,pcb:{...c.pcb}};
  });
  const incompleteDraft=sideAware&&editingOnly===true&&allowIncompleteMixedDraft===true&&(!thtIds.size||thtIds.size===components.length);
  if(!thtIds.size&&(editingOnly!==true||(sideAware&&!incompleteDraft)))fail("at least one explicit plated component required");
  const owners=new Map(),netNames=new Set();
  const nets=doc.nets.map(n=>{
    if(!exact(n,"name,pins")||!name(n.name)||netNames.has(n.name)||
       !Array.isArray(n.pins)||!n.pins.length||n.pins.length>256)fail("invalid or duplicate net");
    netNames.add(n.name);
    for(const p of n.pins){
      if(!endpoint(p)||!parts[p.ref]?.pads.some(a=>a.pin===p.pin)||owners.has(key(p)))fail("invalid or duplicate net endpoint");
      owners.set(key(p),n.name);
    }
    return {name:n.name,pins:n.pins.map(p=>({...p}))};
  });
  const project={schemaVersion:four?2:1,board:{...doc.board},components,nets};
  const ids=new Set(),viaCenters=new Set();
  const paths=doc.routes.map(r=>{
    if(!exact(r,"from,id,layer,net,to,waypoints,width")||!name(r.id)||ids.has(r.id)||
       !endpoint(r.from)||!endpoint(r.to)||key(r.from)===key(r.to)||
       !netNames.has(r.net)||owners.get(key(r.from))!==r.net||owners.get(key(r.to))!==r.net||
       !(four?["top","inner1","inner2","bottom"]:["top","bottom"]).includes(r.layer)||!mm(r.width)||r.width<.05||r.width>5||
       !Array.isArray(r.waypoints)||r.waypoints.length>128||
       r.waypoints.some(p=>!mixedReviewWaypoint(p,allowVias,four)))fail("invalid route or endpoint");
    if(!four&&!r.waypoints.some(p=>p.via)&&r.layer==="bottom"&&(!thtIds.has(r.from.ref)||!thtIds.has(r.to.ref)))fail("bottom routing requires two plated endpoints");
    ids.add(r.id);
    // The editor-only single-mount draft may use exact side-aware SMD copper.
    // Do not pass an empty plated identity set; legacy SMD routes stay top-only.
    if(!thtIds.size&&!sideAware&&r.layer!=="top")fail("SMD-only routing requires top start layer");
    const path=routeCopper(project,{parts},r,thtIds.size?{platedRefs:thtIds,allowFourLayerPlated:four,allowBottom:sideAware,allowShapedPlated:shapedPlatedPreview}:{allowBottom:sideAware});
    for(const v of path.vias){
      const k=JSON.stringify([v.x,v.y]);
      if(viaCenters.has(k))fail("duplicate via center");
      viaCenters.add(k);
    }
    return {net:r.net,...path};
  });
  // The default editing projection still has no SMD-only exportable board.
  // Explicit opt-in is for independent common drill review, not fabrication admission.
  const board=shapedPlatedPreview||incompleteDraft?null:thtIds.size?serializeDetachedRoundThtBoard(project,parts,{paths},thtIds,{fourLayer:four,sideAware}):
    includeSingleMountBoard===true&&components.length?serializeReferenceBoard(project,parts,{paths},undefined,four?4:2):null;
  // Explicit candidate only, never populate nominal board or relax legacy gates.
  if(includeSingleMountReviewBoard===true&&(shapedPlatedPreview||!incompleteDraft||!components.length))
    fail("explicit nonempty single-mount four-layer draft required");
  const singleMountReviewBoard=includeSingleMountReviewBoard===true?
    (thtIds.size?serializeDetachedRoundThtBoard(project,parts,{paths},thtIds,{fourLayer:true,sideAware:true}):
      serializeSideAwareReferenceBoard({...project,routes:doc.routes},parts)):undefined;
  // A separate opt-in reference artifact. Never populate the nominal board
  // or allow a shaped draft into the existing fabrication gate.
  if(includeShapedReviewBoard===true&&(!shapedPlatedPreview||incompleteDraft))
    fail("explicit nonempty shaped plated review required");
  if(includeShapedObjectIdentities===true&&includeShapedReviewBoard!==true)
    fail("object identities require explicit shaped review board");
  const objectIdentities=includeShapedObjectIdentities===true?[]:undefined;
  const shapedPaths=objectIdentities?paths.map((path,index)=>({...path,routeId:doc.routes[index].id})):paths;
  const shapedReviewBoard=includeShapedReviewBoard===true?
    serializeDetachedRoundThtBoard(project,parts,{paths:shapedPaths},thtIds,{fourLayer:four,sideAware,allowShapedPlated:true,objectIdentities}):undefined;
  const expectedVias=paths.flatMap(p=>p.vias.map(v=>({...v,net:p.net})));
  return {format:"pcbwb-detached-round-tht-review",version:1,scope:four?"four-layer-detached-review-only":"two-layer-detached-review-only",
    ...(objectIdentities?{objectIdentities}:{}),
    ...(includePreview&&includeDiagnosticRouteGroups?{diagnosticRouteGroups:paths.map((p,i)=>({routeId:doc.routes[i].id,segments:p.segments.length,vias:p.vias.length}))}:{}),
    board,...(shapedPlatedPreview?{shapedPlatedPreview:true}:{}),...(singleMountReviewBoard!==undefined?{singleMountReviewBoard}:{}),...(shapedReviewBoard!==undefined?{shapedReviewBoard}:{}),expectedDrills,...(expectedVias.length?{expectedVias}:{}),components:components.length,segments:paths.reduce((n,p)=>n+p.segments.length,0),
    ...(includePreview?{preview:{pads:components.flatMap(c=>parts[c.ref].pads.map(p=>({ref:c.ref,pin:p.pin,...placedPadGeometry(c.pcb,p),shape:p.shape,...(p.shape==="circle"?{radius:p.radius,drill:p.drill}:{width:p.width,height:p.height,...(p.drill!==undefined?{drill:p.drill}:{}),...(p.shape==="pill"?{radius:p.radius}:{})})}))),segments:paths.flatMap(p=>p.segments),...(expectedVias.length?{vias:expectedVias}:{}),ratlines:pcbPadLinks(project,{parts},doc.routes).map(l=>({net:l.name,from:placedPadGeometry(components.find(c=>c.ref===l.from.ref).pcb,l.from.pad),to:placedPadGeometry(components.find(c=>c.ref===l.to.ref).pcb,l.to.pad)}))}}:{}),
    ...(includePreview&&includeRouteIdentity===true?{clearanceSegments:paths.flatMap((p,i)=>p.segments.map(s=>({...s,net:p.net,routeId:doc.routes[i].id})))}:{}),
    independentDrcExecuted:false,drillParityVerified:false,sourceAuthenticated:false,platingQualified:false,orderReady:false};
}
