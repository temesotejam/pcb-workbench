// Explicit common two/four-layer artwork review. Ordinary common exporters
// still reject nonempty artwork; they must not silently drop legend geometry.
import {openPersistentMixedReviewDocument,openCommonFourLayerReviewDocument} from "./round-tht-migration.js";
import {resolveWorkspace,workspaceDocument} from "./draft-workspace.js";
import {validateProject,applyEdit} from "./project-model.js";
import {appendReferenceSilkscreen} from "./reference-review-board.js";

const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const fields=["silkscreen","silkLabels"];
function admit(base,source,{localImporter=null}={}){
  const schema=source?.project?.schemaVersion;
  if(![3,4].includes(schema)||source.project.zones?.length)
    throw Error("Common silk review requires a zone-free schema 3 or 4 document");
  const bare=structuredClone(source);
  const artwork={};
  for(const k of fields)if(Object.hasOwn(bare.project,k)){
    artwork[k]=bare.project[k];delete bare.project[k];
  }
  const {document,report}=schema===4?openCommonFourLayerReviewDocument(base,bare,{localImporter}):
    openPersistentMixedReviewDocument(base,bare,{includeSingleMountBoard:true,localImporter});
  const logical={...document.project,schemaVersion:1,board:{width:document.project.board.width,height:document.project.board.height},routes:[]};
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
  if(["add-zone","update-zone","remove-zone"].includes(edit?.type)){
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
