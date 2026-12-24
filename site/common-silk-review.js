// Explicit common two/four-layer artwork review. Ordinary common exporters
// still reject nonempty artwork; they must not silently drop legend geometry.
import {openPersistentMixedReviewDocument,openCommonFourLayerReviewDocument,openCommonMixedSideFourLayerReviewDocument,editCommonMixedSideFourLayerReviewDocument} from "./round-tht-migration.js";
import {resolveWorkspace,workspaceDocument} from "./draft-workspace.js";
import {validateProject,applyEdit} from "./project-model.js";
import {appendReferenceSilkscreen} from "./reference-review-board.js";

const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const fields=["silkscreen","silkLabels"];
function admit(base,source,{localImporter=null,includeRouteIdentity=false,mixedSides=false,allowIncompleteMixedDraft=false}={}){
  const schema=source?.project?.schemaVersion;
  if(![3,4].includes(schema)||source.project.zones?.length)
    throw Error("Common silk review requires a zone-free schema 3 or 4 document");
  if(typeof mixedSides!=="boolean"||(mixedSides&&(schema!==4||localImporter!==null)))
    throw Error("Mixed silk review requires four-layer frozen evidence");
  const bare=structuredClone(source);
  const artwork={};
  for(const k of fields)if(Object.hasOwn(bare.project,k)){
    artwork[k]=bare.project[k];delete bare.project[k];
  }
  const {document,report}=schema===4?(mixedSides?openCommonMixedSideFourLayerReviewDocument:openCommonFourLayerReviewDocument)(base,bare,{localImporter,includeRouteIdentity,...(mixedSides&&allowIncompleteMixedDraft===true?{allowIncompleteMixedDraft:true}:{})}):
    openPersistentMixedReviewDocument(base,bare,{includeSingleMountBoard:true,localImporter,includeRouteIdentity});
  // Editor-only single-mount artwork requires a populated frozen design.
  // Strict manufacturing callers never opt into incomplete mixed admission.
  if(mixedSides&&allowIncompleteMixedDraft===true&&!report.preview.pads.length)
    throw Error("Artwork draft requires placed components");
  const logical={...document.project,schemaVersion:1,board:{width:document.project.board.width,height:document.project.board.height},routes:[]};
  // The ordinary logical validator has no bottom-side datum. Validate artwork
  // on a separate route-free top-datum projection, after exact mixed admission.
  // Never change the admitted document or use this projection for plotting.
  if(mixedSides)logical.components=logical.components.map(c=>{const pcb={...c.pcb};delete pcb.side;return {...c,pcb};});
  const active=resolveWorkspace(base,workspaceDocument(logical,document.evidence),localImporter,false,
    {allowIndependentLocal:typeof localImporter==="function"});
  const project={...logical,...artwork};
  if(artwork.silkscreen!==undefined&&(!Array.isArray(artwork.silkscreen)||artwork.silkscreen.some(l=>
    !exact(l,"from,id,layer,to,width")||!exact(l.from,"x,y")||!exact(l.to,"x,y"))))
    throw Error("Unexpected common silk stroke fields");
  if(artwork.silkLabels!==undefined&&(!Array.isArray(artwork.silkLabels)||artwork.silkLabels.some(l=>
    !exact(l,"at,height,id,layer,lineIds,text,width")||!exact(l.at,"x,y"))))
    throw Error("Unexpected common silk label fields");
  validateProject(project,active.catalog);
  const full={...document,project:{...document.project,...artwork}};
  if(new TextEncoder().encode(JSON.stringify(full)).length>2000000)
    throw Error("Common silk document exceeds 2 MB");
  return {document:full,report,project,catalog:active.catalog};
}

export function openCommonSilkReviewDocument(base,source,options={}){
  const {document,report}=admit(base,source,options);
  const lines=document.project.silkscreen??[];
  return {document,report:{...report,board:report.board===null?null:appendReferenceSilkscreen(report.board,lines),
    silkStrokes:{top:lines.filter(l=>l.layer==="top").length,bottom:lines.filter(l=>l.layer==="bottom").length},
    silkQualified:false,orderReady:false}};
}

export function editCommonSilkReviewDocument(base,source,edit,options={}){
  const keys={
    "add-silk-line":"from,layer,to,type,width","update-silk-line":"from,id,layer,to,type,width","remove-silk-line":"id,type",
    "add-silk-label":"at,height,layer,text,type,width","update-silk-label":"at,height,id,layer,text,type,width","remove-silk-label":"id,type"
  };
  if(!Object.hasOwn(keys,edit?.type)||!exact(edit,keys[edit.type])||
    (Object.hasOwn(edit,"from")&&(!exact(edit.from,"x,y")||!exact(edit.to,"x,y")))||
    (Object.hasOwn(edit,"at")&&!exact(edit.at,"x,y")))
    throw Error("Explicit common silk edit required");
  const {document,project,catalog}=admit(base,source,options);
  const next=applyEdit(project,edit,catalog);
  for(const k of fields)if(Object.hasOwn(next,k))document.project[k]=next[k];
  return openCommonSilkReviewDocument(base,document,options);
}

// Explicit combined editor. Validate the two projections independently, keeping
// the frozen evidence, routes, logical membership and board on one snapshot.
// Never expose a zone-free nominal board for a zoned document.
export function openCommonZonedSilkEditorDocument(base,source,options={}){
  const zoneOnly=structuredClone(source),silkOnly=structuredClone(source);
  if(!zoneOnly?.project||!silkOnly?.project)throw Error("Common design required");
  for(const k of fields)delete zoneOnly.project[k];
  delete silkOnly.project.zones;
  const zone=zoneOnly.project.schemaVersion===4?
    openCommonFourLayerReviewDocument(base,zoneOnly,options):
    openPersistentMixedReviewDocument(base,zoneOnly,{...options,includeSingleMountBoard:true,allowZones:true});
  const silk=openCommonSilkReviewDocument(base,silkOnly,options);
  const document=structuredClone(zone.document);
  for(const k of fields)if(Object.hasOwn(silk.document.project,k))document.project[k]=silk.document.project[k];
  if(new TextEncoder().encode(JSON.stringify(document)).length>2000000)
    throw Error("Combined editor document exceeds 2 MB");
  const zoned=(document.project.zones??[]).length>0;
  return {document,report:{...silk.report,board:zoned?null:silk.report.board}};
}

export function editCommonZonedSilkEditorDocument(base,source,edit,options={}){
  const {document}=openCommonZonedSilkEditorDocument(base,source,options);
  if(["add-route","update-route","remove-route"].includes(edit?.type)){
    // Use the same strict common geometry admission as the separate route
    // editors. Endpoints and net identity cannot change on an update.
    const keys=edit.type==="remove-route"?"id,type":edit.type==="update-route"?
      "id,layer,type,waypoints,width":"from,layer,to,type,waypoints,width";
    if(!exact(edit,keys))throw Error("Explicit common route edit required");
    const p=document.project;
    if(edit.type==="remove-route"){
      if(!p.routes.some(r=>r.id===edit.id))throw Error("Unknown route");
      p.routes=p.routes.filter(r=>r.id!==edit.id);
    }else{
      if(!Array.isArray(edit.waypoints)||edit.waypoints.length>100)throw Error("Invalid route waypoints");
      const geometry={layer:edit.layer,width:edit.width,waypoints:structuredClone(edit.waypoints)};
      if(edit.type==="update-route"){
        const i=p.routes.findIndex(r=>r.id===edit.id);
        if(i<0)throw Error("Unknown route");
        p.routes[i]={...p.routes[i],...geometry};
      }else{
        const {from,to}=edit;
        const pin=q=>exact(q,"pin,ref")&&typeof q.ref==="string"&&typeof q.pin==="string";
        const same=(a,b)=>a.ref===b.ref&&a.pin===b.pin;
        if(!pin(from)||!pin(to)||same(from,to))throw Error("Distinct route endpoints required");
        const net=p.nets.find(n=>[from,to].every(q=>n.pins.some(v=>same(q,v))));
        if(!net)throw Error("Route endpoints must share a logical net");
        if(p.routes.length>=256)throw Error("Route limit exceeded");
        let i=1;while(p.routes.some(r=>r.id==="T"+i))i++;
        p.routes.push({id:"T"+i,net:net.name,from:structuredClone(from),to:structuredClone(to),...geometry});
      }
    }
  }else if(edit?.type==="place"){
    if(!exact(edit,"ref,rotation,type,view,x,y")||!["pcb","schematic"].includes(edit.view))
      throw Error("Explicit common placement edit required");
    if(edit.view==="pcb"&&document.project.routes.some(r=>r.from.ref===edit.ref||r.to.ref===edit.ref))
      throw Error("Remove attached routes before moving a PCB component");
    const silkOnly=structuredClone(document);delete silkOnly.project.zones;
    const {project,catalog}=admit(base,silkOnly,options);
    const next=applyEdit(project,edit,catalog);
    document.project.components=next.components;
  }else if(["add-zone","update-zone","remove-zone"].includes(edit?.type)){
    const keys=edit.type==="remove-zone"?"id,type":edit.type==="update-zone"?
      "bounds,clearance,id,layer,net,type":"bounds,clearance,layer,net,type";
    if(!exact(edit,keys)||(edit.type!=="remove-zone"&&!exact(edit.bounds,"xMax,xMin,yMax,yMin")))
      throw Error("Explicit rectangular zone edit required");
    const silkOnly=structuredClone(document);delete silkOnly.project.zones;
    const {project,catalog}=admit(base,silkOnly,options);
    const four=document.project.schemaVersion===4;
    const logical={...project,schemaVersion:four?2:1,board:document.project.board,zones:document.project.zones??[]};
    const next=applyEdit(logical,edit,catalog,four);
    if(next.zones.length)document.project.zones=next.zones;
    else delete document.project.zones;
  }else{
    const silkOnly=structuredClone(document);delete silkOnly.project.zones;
    const next=editCommonSilkReviewDocument(base,silkOnly,edit,options);
    for(const k of fields){
      delete document.project[k];
      if(Object.hasOwn(next.document.project,k))document.project[k]=next.document.project[k];
    }
  }
  return openCommonZonedSilkEditorDocument(base,document,options);
}

 // Bounded human/AI edits against an explicit snapshot; publish only on success.
export function batchCommonZonedSilkEditorDocument(base,source,edits,options={}){
  if(!Array.isArray(edits)||edits.length<1||edits.length>16||
    new TextEncoder().encode(JSON.stringify(edits)).length>64000)
    throw Error("Artwork batch requires 1–16 edits and at most 64 KB");
  let next=openCommonZonedSilkEditorDocument(base,source,options);
  for(let i=0;i<edits.length;i++){
    try{next=editCommonZonedSilkEditorDocument(base,next.document,edits[i],options);}
    catch(e){throw Error("Artwork batch edit "+(i+1)+" rejected: "+e.message);}
  }
  return next;
}

// Mixed mounting faces: keep the exact physical projection for routing and
// the independently admitted artwork projection for legend geometry. Neither
// a zoned nor an artwork-bearing copy exposes a nominal board to old exporters.
const mixedArtworkPresent=p=>fields.some(k=>Object.hasOwn(p??{},k));
export function openMixedZonedSilkEditorDocument(base,source,options={}){
  const p=source?.project;
  if(!mixedArtworkPresent(p))
    return openCommonMixedSideFourLayerReviewDocument(base,source,{...options,allowZones:true});
  const zoneOnly=structuredClone(source),silkOnly=structuredClone(source);
  for(const k of fields)delete zoneOnly.project[k];
  delete silkOnly.project.zones;
  const strict={...options,localImporter:null,allowZones:true,includeCatalog:true};
  const zone=openCommonMixedSideFourLayerReviewDocument(base,zoneOnly,strict);
  const silk=openCommonSilkReviewDocument(base,silkOnly,{mixedSides:true,includeRouteIdentity:options.includeRouteIdentity===true,allowIncompleteMixedDraft:options.allowIncompleteMixedDraft===true});
  const document=structuredClone(zone.document);
  for(const k of fields)if(Object.hasOwn(silk.document.project,k))document.project[k]=silk.document.project[k];
  if(new TextEncoder().encode(JSON.stringify(document)).length>2000000)
    throw Error("Combined editor document exceeds 2 MB");
  return {...zone,document,report:{...zone.report,board:null,silkStrokes:silk.report.silkStrokes}};
}

export function editMixedZonedSilkEditorDocument(base,source,edit,options={}){
  const {document}=openMixedZonedSilkEditorDocument(base,source,options);
  const has=mixedArtworkPresent(document.project);
  const silkEdit=["add-silk-line","update-silk-line","remove-silk-line",
    "add-silk-label","update-silk-label","remove-silk-label"].includes(edit?.type);
  if(!has&&!silkEdit)
    return editCommonMixedSideFourLayerReviewDocument(base,document,edit,{...options,allowZones:true});
  if(silkEdit){
    const silkOnly=structuredClone(document);delete silkOnly.project.zones;
    const next=editCommonSilkReviewDocument(base,silkOnly,edit,{mixedSides:true,allowIncompleteMixedDraft:options.allowIncompleteMixedDraft===true});
    for(const k of fields){
      delete document.project[k];
      if(next.document.project[k]?.length)document.project[k]=next.document.project[k];
    }
  }else if(["add-zone","update-zone","remove-zone","place","add-route","update-route","remove-route",
    "add-independent-references","remove-unused-independent-references","add-component","remove-component","connect-pins","disconnect-schematic-pin","rename-net","merge-net","remove-net",
    "board-settings","set-schematic-label","remove-schematic-label","update-schematic-wire","remove-schematic-wire",
    "split-schematic-wire","move-schematic-junction","set-schematic-junction-label","remove-schematic-junction-label",
    "connect-schematic-junction","branch-schematic-wire","set-schematic-wire-label"].includes(edit?.type)){
    const bare=structuredClone(document);
    for(const k of fields)delete bare.project[k];
    const next=editCommonMixedSideFourLayerReviewDocument(base,bare,edit,{...options,localImporter:null,allowZones:true});
    // Restore only the exact admitted artwork onto the edited physical model.
    // Do not copy from the route-free logical projection (it loses PCB sides).
    for(const k of fields)if(Object.hasOwn(document.project,k))next.document.project[k]=document.project[k];
    return openMixedZonedSilkEditorDocument(base,next.document,options);
  }else throw Error("Remove mixed artwork before other edits");
  return openMixedZonedSilkEditorDocument(base,document,options);
}
