// Explicit common schema-4 SMD-only review. Frozen evidence remains
// authoritative; never substitute the detached supplier footprint map.
import {openCommonFourLayerReviewDocument} from "./round-tht-migration.js";
import {resolveWorkspace,workspaceDocument,workspaceEditingFootprints} from "./draft-workspace.js";
import {validateDetachedSideProject,applyDetachedSideEdit,designPartSpec} from "./project-model.js";
import {completePinPads,placedPadGeometry,pcbPadLinks} from "./footprint-preview.js";
import {routeCopper} from "./route-geometry.js";
import {mixedReviewWaypoint} from "./round-tht-board.js";
import {serializeSideAwareReferenceBoard} from "./reference-review-board.js";

const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const mm=v=>Number.isFinite(v)&&Math.abs(v)<=100&&Number(v.toFixed(6))===v;
const fail=m=>{throw Error("Common side-aware review: "+m)};
function admit(base,source,{localImporter=null}={}){
  if(!exact(source,"evidence,format,project,version")||source.format!=="pcbwb-persistent-mixed-review"||
     source.version!==1||source.project?.schemaVersion!==4||
     new TextEncoder().encode(JSON.stringify(source)).length>2000000)
    fail("bounded common schema-4 document required");
  const document=structuredClone(source),p=document.project;
  if(!Array.isArray(p.components)||!Array.isArray(p.routes)||p.routes.length>256)
    fail("invalid project collections");
  for(const key of ["zones","silkscreen","silkLabels"])
    if(p[key]!==undefined&&(!Array.isArray(p[key])||p[key].length))
      fail("remove zones and artwork before this opt-in");
  // Re-admit logical/schematic data and frozen evidence through the existing
  // common validator. The temporary top-side route-free copy is not output.
  const skeleton=structuredClone(document);
  skeleton.project.routes=[];
  for(const c of skeleton.project.components){
    if(!exact(c,"lcsc,pcb,ref,schematic")||
       !(exact(c.pcb,"rotation,x,y")||(exact(c.pcb,"rotation,side,x,y")&&["top","bottom"].includes(c.pcb.side))))
      fail("invalid placement fields");
    delete c.pcb.side;
  }
  openCommonFourLayerReviewDocument(base,skeleton,{localImporter});
  const logical={...skeleton.project,schemaVersion:1,board:{width:p.board.width,height:p.board.height}};
  const active=resolveWorkspace(base,workspaceDocument(logical,document.evidence),localImporter,false,
    {allowIndependentLocal:typeof localImporter==="function"});
  const footprints=workspaceEditingFootprints(null,active.evidence),parts=Object.create(null);
  const project={...p,schemaVersion:2};
  validateDetachedSideProject(project,active.catalog);
  const pads=[];
  for(const c of p.components){
    const part=active.catalog.parts.find(a=>a.lcsc===c.lcsc),spec=designPartSpec(part);
    const entry=footprints?.parts?.[c.lcsc],exactPads=completePinPads(entry?.pads,spec.pins);
    if(part.assembly!=="smd"||entry?.localDraftOnly!==true||!exactPads||
       exactPads.some(a=>a.drill!==undefined||a.shape!=="rect"||a.rotation%90!==0))
      fail("frozen cardinal rectangular SMD pads required: "+c.ref);
    parts[c.lcsc]={pads:exactPads};
    for(const a of exactPads){
      const point=placedPadGeometry(c.pcb,a),r=Math.hypot(a.width,a.height)/2;
      if(Math.abs(point.x)+r>p.board.width/2||Math.abs(point.y)+r>p.board.height/2)
        fail("pad outside board: "+c.ref+":"+a.pin);
      pads.push({ref:c.ref,pin:a.pin,...point,shape:a.shape,width:a.width,height:a.height});
    }
  }
  const viaCenters=new Set(),paths=p.routes.map(r=>{
    if(!exact(r,"from,id,layer,net,to,waypoints,width")||!exact(r.from,"pin,ref")||!exact(r.to,"pin,ref")||
       !mm(r.width)||r.waypoints.some(q=>!mixedReviewWaypoint(q,true,true)))
      fail("unsupported route fields or coordinate grid");
    const path=routeCopper(project,{parts},r,{allowBottom:true});
    for(const v of path.vias){
      const key=JSON.stringify([v.x,v.y]);
      if(viaCenters.has(key))fail("duplicate via center");
      viaCenters.add(key);
    }
    return {id:r.id,net:r.net,...path};
  });
  const report={format:"pcbwb-common-side-aware-review",version:1,
    board:p.components.length?serializeSideAwareReferenceBoard(project,parts):null,
    preview:{pads,segments:paths.flatMap(a=>a.segments.map(s=>({...s,net:a.net,routeId:a.id}))),
      vias:paths.flatMap(a=>a.vias.map(v=>({...v,net:a.net,routeId:a.id}))),
      ratlines:pcbPadLinks(project,{parts},p.routes).map(l=>({net:l.name,
        from:placedPadGeometry(p.components.find(c=>c.ref===l.from.ref).pcb,l.from.pad),
        to:placedPadGeometry(p.components.find(c=>c.ref===l.to.ref).pcb,l.to.pad)}))},
    independentDrcExecuted:false,assemblyVerified:false,orderReady:false};
  return {document,report,catalog:active.catalog,project,parts};
}
// Trusted server-side consumers must re-admit the original frozen document.
export function resolveCommonSideAwareReviewGeometry(base,source,options={}){
  return admit(base,source,options);
}
export function openCommonSideAwareReviewDocument(base,source,options={}){
  const {document,report,catalog}=admit(base,source,options);
  return {document,report,...(options.includeCatalog===true?{catalog}:{})};
}
// Explicit copy edit: preserve frozen evidence, logical and drawing data.
export function editCommonSideAwareReviewDocument(base,source,edit,options={}){
  const {document,catalog,project}=admit(base,source,options);
  const keys={"board-settings":"height,name,type,width","add-component":"lcsc,rotation,side,type,x,y","remove-component":"ref,type","connect-pins":Object.hasOwn(edit??{},"waypoints")?"from,to,type,waypoints":"from,to,type","disconnect-schematic-pin":"pin,ref,type",
    "rename-net":"name,newName,type","merge-net":"name,target,type","remove-net":"name,type",
    "set-schematic-label":"name,pin,ref,type","remove-schematic-label":"pin,ref,type",
    "update-schematic-wire":"id,type,waypoints","remove-schematic-wire":"id,type",
    "split-schematic-wire":"id,newName,type","move-schematic-junction":"id,type,x,y",
    "set-schematic-junction-label":"id,name,type","remove-schematic-junction-label":"id,type",
    "connect-schematic-junction":"id,pin,ref,type,waypoints",
    "branch-schematic-wire":Object.hasOwn(edit??{},"cursor")?"cursor,id,pin,ref,type,waypoints":"id,pin,ref,type,waypointIndex,waypoints",
    "set-schematic-wire-label":Object.hasOwn(edit??{},"cursor")?"cursor,id,name,type":"id,name,type,waypointIndex",
    place:edit?.view==="schematic"?"ref,rotation,type,view,x,y":"ref,rotation,side,type,view,x,y","add-route":"from,layer,to,type,waypoints,width",
    "update-route":"id,layer,type,waypoints,width","remove-route":"id,type"};
  if(!Object.hasOwn(keys,edit?.type)||!exact(edit,keys[edit.type])||
     (edit.type==="add-component"&&(!["top","bottom"].includes(edit.side)||![edit.x,edit.y].every(mm)||
       ![0,90,180,270].includes(edit.rotation)||!document.evidence.some(e=>e.candidate.lcsc===edit.lcsc&&e.editableDraft===true)))||
     (edit.type==="place"&&(!["schematic","pcb"].includes(edit.view)||
       (edit.view==="pcb"&&(!["top","bottom"].includes(edit.side)||![edit.x,edit.y].every(mm)))))||
     (Object.hasOwn(edit,"waypoints")&&!edit.type.endsWith("-route")&&
       (!Array.isArray(edit.waypoints)||edit.waypoints.some(q=>!exact(q,"x,y"))))||
     (Object.hasOwn(edit,"cursor")&&!exact(edit.cursor,"x,y"))||
     (edit.type.endsWith("-route")&&edit.type!=="remove-route"&&
      (!mm(edit.width)||!Array.isArray(edit.waypoints)||edit.waypoints.some(q=>!mixedReviewWaypoint(q,true,true))))||
     (["add-route","connect-pins"].includes(edit.type)&&(!exact(edit.from,"pin,ref")||!exact(edit.to,"pin,ref"))))
    fail("explicit component, schematic, PCB placement or route edit required");
  // Reuse the shared logical lifecycle. No silent net/route deletion and no
  // substitution from the supplier footprint map. Re-admit the entire copy.
  if(edit.type==="remove-component"&&(project.nets.some(n=>n.pins.some(p=>p.ref===edit.ref))||
     project.routes.some(r=>r.from.ref===edit.ref||r.to.ref===edit.ref)))
    fail("disconnect component and remove attached routes before removal");
  if(edit.type==="remove-net"){
    const net=project.nets.find(n=>n.name===edit.name);
    if(!net||project.routes.some(r=>r.net===edit.name)||net.schematicWires?.length||net.schematicLabels?.length||net.schematicJunctions?.length)
      fail("remove routes and schematic layouts before deleting this net");
  }
  let next;
  if(edit.type==="board-settings"){
    next=applyDetachedSideEdit(project,{type:"rename",name:edit.name},catalog);
    next=applyDetachedSideEdit(next,{type:"board",width:edit.width,height:edit.height},catalog);
  }else if(edit.type==="add-component"){
    next=applyDetachedSideEdit(project,{type:"add-component",lcsc:edit.lcsc},catalog);
    const ref=next.components.at(-1).ref;
    next=applyDetachedSideEdit(next,{type:"place",view:"pcb",ref,x:edit.x,y:edit.y,rotation:edit.rotation,side:edit.side},catalog);
  }else next=applyDetachedSideEdit(project,edit,catalog);
  // An explicitly detached final pin must not leave an inadmissible empty net.
  if(edit.type==="disconnect-schematic-pin"){
    const owner=project.nets.find(n=>n.pins.some(p=>p.ref===edit.ref&&p.pin===edit.pin));
    next.nets=next.nets.filter(n=>n.name!==owner?.name||n.pins.length);
  }
  document.project={...next,schemaVersion:4};
  return openCommonSideAwareReviewDocument(base,document,options);
}
