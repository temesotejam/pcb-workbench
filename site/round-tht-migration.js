// Explicit one-way copy from the ordinary logical/placement model.
// No catalog registration, physical approval or source mutation.
// Version 2 admits only existing planar routes with exact supplied source pad geometry.
import {validateProject,designPartSpec,applyEdit,createProject,exportLogicalNetlist,importLogicalNetlist} from "./project-model.js";
import {createRoundThtCandidate,createShapedThtCandidate} from "./round-tht-reference.js";
import {buildRoundThtReviewBoard,mixedReviewWaypoint} from "./round-tht-board.js";
import {registeredRoundThtReference,ordinaryDisplayFootprint} from "./registered-round-tht.js";
import {INDEPENDENT_PREVIEW_SOURCE,validateDraftPreview,resolveWorkspace,workspaceDocument,workspaceEditingFootprints,enableUnusedIndependentRegisteredDraftBatch,pruneUnusedRegisteredDrafts,createLocalIndependentDraftEvidence} from "./draft-workspace.js";
import {createIndependentFootprintCandidate} from "./independent-footprint.js";
import {addReviewRoute,removeReviewRoute,appendReviewWaypoint,removeLastReviewWaypoint} from "./round-tht-edit.js";

const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const copy=v=>JSON.parse(JSON.stringify(v));
const fail=m=>{throw Error("THT workspace import: "+m);};

export function migrateRoundThtProject(bundle){return migrateRoundThtProjectInternal(bundle,false);}
function migrateRoundThtProjectInternal(bundle,editingOnly,allowShapedPlated=false){
  const routed=bundle?.version===2;
  if(!exact(bundle,routed?"additionalTht,catalog,footprints,format,project,references,version":"additionalTht,catalog,format,project,references,version")||
     bundle.format!=="pcbwb-round-tht-import"||(!routed&&bundle.version!==1))
    fail("explicit version 1 or planar-route version 2 import bundle required");
  const {project,catalog,references,additionalTht}=bundle;
  const allowed=new Set(["schemaVersion","name","board","components","nets","routes","zones","silkscreen","silkLabels"]);
  if(!project||project.schemaVersion!==1||Object.keys(project).some(k=>!allowed.has(k))||
     !exact(project.board,"height,width")||!Array.isArray(project.components)||project.components.length>64||
     !Array.isArray(project.nets)||project.nets.length>128)
    fail("ordinary two-layer project required");
  for(const k of [...(routed?[]:["routes"]),"zones","silkscreen","silkLabels"])
    if(project[k]!==undefined&&(!Array.isArray(project[k])||project[k].length))
      fail("existing copper or artwork cannot be migrated: "+k);
  if(catalog?.version!==1||!Array.isArray(catalog.parts)||catalog.parts.length>10000||
     catalog.parts.some(p=>!p||typeof p.lcsc!=="string")||
     new Set(catalog.parts.map(p=>p.lcsc)).size!==catalog.parts.length)
    fail("unique catalog snapshot required");
  if(!Array.isArray(references)||references.length!==project.components.length||
     !Array.isArray(additionalTht)||project.components.length+additionalTht.length>64)
    fail("one explicit reference per placed component and bounded THT additions required");
  validateProject(project,catalog);
  if(routed&&(!Array.isArray(project.routes)||!project.routes.length||project.routes.length>256||
      !bundle.footprints?.parts||typeof bundle.footprints.parts!=="object"||Array.isArray(bundle.footprints.parts)))
    fail("explicit planar routes and source footprint snapshot required");
  const byRef=new Map();
  for(const entry of references){
    if(!(exact(entry,"ref,reference")||exact(entry,"ref,registeredTht"))||typeof entry.ref!=="string"||byRef.has(entry.ref))
      fail("invalid or duplicate component reference binding");
    byRef.set(entry.ref,entry);
  }
  const components=project.components.map(c=>{
    if(!exact(c,"lcsc,pcb,ref,schematic")||
       !(exact(c.pcb,"rotation,x,y")||(exact(c.pcb,"rotation,side,x,y")&&c.pcb.side==="top")))
      fail("unsupported component fields: "+c.ref);
    const part=catalog.parts.find(p=>p.lcsc===c.lcsc),spec=designPartSpec(part),binding=byRef.get(c.ref);
    if(binding&&Object.hasOwn(binding,"registeredTht")&&binding.registeredTht!==c.lcsc)fail("registered THT catalog code mismatch: "+c.ref);
    const reference=binding&&Object.hasOwn(binding,"registeredTht")?registeredRoundThtReference(binding.registeredTht):binding?.reference;
    if(!reference||reference.manufacturerPart!==part.manufacturerPart||reference.package!==part.package||
       !Array.isArray(reference.pads)||reference.pads.length!==spec.pins.length||
       new Set(reference.pads.map(p=>p?.pin)).size!==spec.pins.length||
       !reference.pads.every(p=>spec.pins.includes(p?.pin)))
      fail("reference identity or pin set mismatch: "+c.ref);
    if(reference.format==="pcbwb-round-tht-reference"||(allowShapedPlated&&reference.format==="pcbwb-shaped-tht-reference")){
      if(part.kind!=="connector"||part.designOnly!==true||part.assembly!=="tht")
        fail("placed THT requires explicit logical-only THT catalog identity: "+c.ref);
    }else if(reference.format!=="pcbwb-exact-footprint-reference"||
             reference.lcsc!==c.lcsc||part.assembly!=="smd")
      fail("SMD identity or mounting type mismatch: "+c.ref);
    return {ref:c.ref,reference:copy(reference),pcb:{x:c.pcb.x,y:c.pcb.y,rotation:c.pcb.rotation}};
  });
  for(const c of additionalTht){
    if(!exact(c,"pcb,ref,reference")||c.reference?.format!=="pcbwb-round-tht-reference")
      fail("new component must be an explicit round THT reference");
    components.push(copy(c));
  }
  // Compare the full numbered SMD pad set, not only route anchors. Both inputs
  // are explicit review data; equality is not supplier authentication.
  const routes=[];
  if(routed){
    const checked=new Set();
    for(const route of project.routes){
      if(!exact(route,"from,id,layer,net,to,waypoints,width")||route.layer!=="top"||
         !exact(route.from,"pin,ref")||!exact(route.to,"pin,ref")||
         route.waypoints.some(p=>!exact(p,"x,y")))
        fail("only exact top-layer routes without vias may migrate");
      for(const pin of [route.from,route.to]){
        if(checked.has(pin.ref))continue;
        const original=project.components.find(c=>c.ref===pin.ref),target=components.find(c=>c.ref===pin.ref);
        const source=bundle.footprints.parts[original.lcsc];
        if(target.reference.format!=="pcbwb-exact-footprint-reference"||!source||!Array.isArray(source.pads))
          fail("routed SMD source pads required: "+pin.ref);
        const intended=createIndependentFootprintCandidate(target.reference).pads;
        const previous=createIndependentFootprintCandidate({...target.reference,pads:source.pads}).pads;
        if(JSON.stringify(intended)!==JSON.stringify(previous))fail("source copper geometry mismatch: "+pin.ref);
        checked.add(pin.ref);
      }
      routes.push(copy(route));
    }
  }
  // Logical membership is preserved exactly. Schematic drawing coordinates and
  // labels remain in the original project; this detached format has no schematic.
  const doc={format:"pcbwb-detached-round-tht-board",version:1,board:copy(project.board),
    components,nets:project.nets.map(n=>({name:n.name,pins:n.pins.map(p=>({ref:p.ref,pin:p.pin}))})),routes};
  buildRoundThtReviewBoard(doc,{editingOnly,allowShapedPlated});
  return doc;
}

// Read-only export of the active ordinary workspace. Never synthesize an
// independent reference from supplier pads; require an explicit frozen reference.
export function copyOrdinaryRoundThtReview(project,catalog,footprints,evidence=[]){
  return copyOrdinaryRoundThtReviewInternal(project,catalog,footprints,evidence,false);
}
function copyOrdinaryRoundThtReviewInternal(project,catalog,footprints,evidence,editingOnly,allowLocal=false,localThtReferences=null){
  validateProject(project,catalog);
  const references=[],parts=Object.create(null);
  for(const c of project.components){
    const part=catalog.parts.find(p=>p.lcsc===c.lcsc);
    if(part.assembly==="tht"){
      if(localThtReferences?.has(c.lcsc)){
        references.push({ref:c.ref,reference:copy(localThtReferences.get(c.lcsc))});
        continue;
      }
      if(!ordinaryDisplayFootprint(part,undefined)?.roundThtReview)
        fail("unsupported registered THT identity: "+c.ref);
      references.push({ref:c.ref,registeredTht:c.lcsc});
      continue;
    }
    const matches=evidence.filter(e=>e.candidate?.lcsc===c.lcsc);
    const item=matches[0],entry=footprints?.parts?.[c.lcsc];
    if(part.assembly!=="smd"||matches.length!==1||(item.registeredDraft!==true&&!(allowLocal&&localIndependentEvidence(item)))||
       item.editableDraft!==true||item.preview?.source!==INDEPENDENT_PREVIEW_SOURCE||
       entry?.localDraftOnly!==true||!Array.isArray(entry.pads))
      fail("freeze an explicit independent SMD reference first: "+c.ref);
    const reference=validateDraftPreview(item.preview,item.candidate).independentReference;
    const expected=createIndependentFootprintCandidate(reference).pads;
    const current=createIndependentFootprintCandidate({...reference,pads:entry.pads}).pads;
    if(JSON.stringify(current)!==JSON.stringify(expected))
      fail("active SMD copper geometry mismatch: "+c.ref);
    references.push({ref:c.ref,reference});
    parts[c.lcsc]={pads:copy(entry.pads)};
  }
  const routed=Boolean(project.routes?.length);
  return migrateRoundThtProjectInternal({format:"pcbwb-round-tht-import",version:routed?2:1,
    project,catalog,references,additionalTht:[],...(routed?{footprints:{parts}}:{})},editingOnly,localThtReferences!==null);
}

// Produce the same review board as the detached editor from the active workspace.
// This is a projection, not a new authoritative project or a DRC result.
export function buildOrdinaryRoundThtReview(project,catalog,footprints,evidence=[]){
  const doc=copyOrdinaryRoundThtReview(project,catalog,footprints,evidence);
  return buildRoundThtReviewBoard(doc,{includePreview:true});
}


// Schema 3 preserves ordinary schematic, placement and mixed planar routes
// in one document. Legacy workspace and native validators reject this schema.
function persistentMixedProjection(project,catalog,footprints,evidence,editingOnly=false,includeSingleMountBoard=false,allowLocal=false,fourLayer=false,includeRouteIdentity=false,mixedSides=false,allowIncompleteMixedDraft=false,includeSingleMountReviewBoard=false,localThtReferences=null){
  if(project?.schemaVersion!==(fourLayer?4:3)||!Array.isArray(project.routes))
    fail("explicit schema 3 mixed review project required");
  const logical={...project,schemaVersion:1,routes:[]};
  if(fourLayer){logical.board={width:project.board.width,height:project.board.height};delete logical.zones;}
  if(mixedSides){
    logical.components=copy(project.components);
    for(const c of logical.components)delete c.pcb.side;
  }
  const doc=copyOrdinaryRoundThtReviewInternal(logical,catalog,footprints,evidence,editingOnly,allowLocal,localThtReferences);
  if(mixedSides){
    for(const c of doc.components){
      const source=project.components.find(p=>p.ref===c.ref);
      c.pcb=copy(source.pcb);
    }
  }
  if(fourLayer){doc.version=2;doc.board=copy(project.board);}
  const pairs=new Set();
  for(const r of project.routes){
    if(!r||typeof r.id!=="string"||!/^T[1-9][0-9]{0,5}$/.test(r.id)||
       ![r.from,r.to].every(p=>exact(p,"pin,ref")&&typeof p.ref==="string"&&typeof p.pin==="string")||
       !Array.isArray(r.waypoints)||r.waypoints.length>100)
      fail("invalid persistent planar route");
    const pair=JSON.stringify([r.from.ref+":"+r.from.pin,r.to.ref+":"+r.to.pin].sort());
    if(pairs.has(pair))fail("duplicate persistent pad pair");
    pairs.add(pair);
  }
  doc.routes=copy(project.routes);
  const report=buildRoundThtReviewBoard(doc,{includePreview:true,allowVias:true,editingOnly,includeSingleMountBoard,allowFourLayer:fourLayer,includeRouteIdentity,allowMixedSides:mixedSides,allowIncompleteMixedDraft,includeSingleMountReviewBoard,allowShapedPlated:localThtReferences!==null});
  return {doc,report};
}

// Admission reuses exact full-pad parity before changing the schema.
export function createPersistentMixedReviewProject(project,catalog,footprints,evidence=[]){
  copyOrdinaryRoundThtReview(project,catalog,footprints,evidence);
  const next={...copy(project),schemaVersion:3,routes:copy(project.routes??[])};
  persistentMixedProjection(next,catalog,footprints,evidence);
  return next;
}
export function buildPersistentMixedReview(project,catalog,footprints,evidence=[]){
  return persistentMixedProjection(project,catalog,footprints,evidence).report;
}
// Transactional route edits reuse the detached primitives and geometry check.
// The ordinary project remains authoritative; no secondary document is saved.
export function applyPersistentMixedReviewRouteEdit(project,edit,catalog,footprints,evidence=[],{allowLocal=false}={}){
  const {doc}=persistentMixedProjection(project,catalog,footprints,evidence,true,false,allowLocal);
  let changed;
  switch(edit?.type){
    case "add-route":{
      const points=Object.hasOwn(edit,"waypoints")?edit.waypoints:[];
      if(!Array.isArray(points)||points.length>100||points.some(p=>!mixedReviewWaypoint(p,true)))
        fail("invalid initial mixed waypoints");
      changed=addReviewRoute(doc,edit.from,edit.to,edit.layer,edit.width,{layerTransitions:points.some(p=>p.via)});
      // Validate all transitions together, not an incomplete path.
      changed.routes.at(-1).waypoints=copy(points);
      break;
    }
    case "remove-route":changed=removeReviewRoute(doc,edit.id);break;
    case "append-waypoint":changed=appendReviewWaypoint(doc,edit.id,edit.point);break;
    case "remove-last-waypoint":changed=removeLastReviewWaypoint(doc,edit.id);break;
    default:fail("unsupported persistent mixed review edit");
  }
  const next={...copy(project),routes:changed.routes};
  persistentMixedProjection(next,catalog,footprints,evidence,true,false,allowLocal);
  return next;
}


// Explicit review envelope: the schematic and copper are authoritative in one
// schema-3 project, with the frozen SMD evidence needed to reconstruct it.
// Never accept a caller-supplied catalog or a promoted footprint snapshot.
const localIndependentEvidence=e=>exact(e,"candidate,editableDraft,preview,request")&&
  e.editableDraft===true&&e.preview?.source===INDEPENDENT_PREVIEW_SOURCE;
// Local parts are admitted only by an explicit trusted importer function.
// Existing browser/hosted/manufacturing entry points remain registered-only.
const zoneKeys="bounds,clearance,id,layer,net";
const zoneBoundsKeys="xMax,xMin,yMax,yMin";
function checkCommonZoneShape(zones){
  if(!Array.isArray(zones)||zones.length>16||zones.some(z=>!exact(z,zoneKeys)||!exact(z.bounds,zoneBoundsKeys)))
    fail("expected at most 16 rectangular common zones");
}
// Admission only: a matching zone may resolve a missing trace connection.
// Never claim electrical continuity here; only post-fill independent DRC may do that.
export function checkCommonZoneConnectivityCandidate(zones,ratlines){
  if(!Array.isArray(zones)||!zones.length||!Array.isArray(ratlines))
    throw Error("Invalid zone connectivity candidate");
  const nets=new Set(zones.map(z=>z.net));
  if(ratlines.some(link=>typeof link?.net!=="string"||!nets.has(link.net)))
    throw Error("Unrouted net without a matching copper zone");
}
// Explicit editing opt-in only. Never expose the stripped board as a zoned
// export. Existing manufacturing and routing callers retain default rejection.
export function openPersistentMixedReviewDocument(base,document,{includeSingleMountBoard=false,localImporter=null,allowZones=false,includeRouteIdentity=false}={}){
  if(allowZones===true&&document?.project?.zones!==undefined){
    const zones=document.project.zones;
    checkCommonZoneShape(zones);
    const bare=copy(document);delete bare.project.zones;
    const next=openPersistentMixedReviewDocument(base,bare,{includeSingleMountBoard,localImporter,includeRouteIdentity});
    const logical={...next.document.project,schemaVersion:1,routes:[],zones};
    const active=resolveWorkspace(base,workspaceDocument({...logical,zones:[]},next.document.evidence),localImporter,false,{allowIndependentLocal:typeof localImporter==="function"});
    validateProject(logical,active.catalog);
    if(!zones.length)return next;
    const zoned={...next.document,project:{...next.document.project,zones:copy(zones)}};
    if(new TextEncoder().encode(JSON.stringify(zoned)).length>2000000)fail("document exceeds 2 MB");
    return {document:zoned,report:{...next.report,board:null}};
  }
  const allowLocal=typeof localImporter==="function";
  if(!exact(document,"evidence,format,project,version")||
     document.format!=="pcbwb-persistent-mixed-review"||document.version!==1||
     document.project?.schemaVersion!==3||!Array.isArray(document.evidence)||
     document.evidence.some(e=>!(e?.registeredDraft===true&&e?.preview?.source===INDEPENDENT_PREVIEW_SOURCE)&&!(allowLocal&&localIndependentEvidence(e))))
    fail("explicit persistent mixed review document with independent registered evidence required");
  const doc=copy(document);
  if(new TextEncoder().encode(JSON.stringify(doc)).length>2000000)fail("document exceeds 2 MB");
  const logical={...doc.project,schemaVersion:1,routes:[]};
  const active=resolveWorkspace(base,workspaceDocument(logical,doc.evidence),localImporter,false,{allowIndependentLocal:allowLocal});
  const footprints=workspaceEditingFootprints(null,active.evidence);
  const report=persistentMixedProjection(doc.project,active.catalog,footprints,active.evidence,true,includeSingleMountBoard,allowLocal,false,includeRouteIdentity).report;
  return {document:doc,report};
}
// Create a genuinely empty review workspace; evidence is revalidated, never copied geometry.
export function createBlankMixedReviewDocument(base,name,width,height,evidence=[]){
  const project={...createProject(name,width,height),schemaVersion:3,routes:[]};
  return openPersistentMixedReviewDocument(base,{format:"pcbwb-persistent-mixed-review",version:1,project,evidence});
}
export function startPersistentMixedReviewDocument(base,project,catalog,footprints,evidence=[]){
  const next=createPersistentMixedReviewProject(project,catalog,footprints,evidence);
  return openPersistentMixedReviewDocument(base,{format:"pcbwb-persistent-mixed-review",version:1,project:next,evidence});
}
// Portable logical interchange never includes placement, copper or approval.
export function exportPersistentMixedLogicalNetlist(base,document){
  const {document:doc}=openPersistentMixedReviewDocument(base,document);
  return exportLogicalNetlist({...doc.project,schemaVersion:1,routes:[]},base);
}

// Rebuild only logical membership and provisional grid placement. The existing
// catalog and frozen independent references remain the admission authority.
export function importPersistentMixedLogicalNetlist(base,netlist,evidence=[]){
  const project=importLogicalNetlist(netlist,base);
  return openPersistentMixedReviewDocument(base,{format:"pcbwb-persistent-mixed-review",
    version:1,project:{...project,schemaVersion:3,routes:[]},evidence});
}

// Portable logical handoff includes only the frozen evidence actually used.
// Local identities require the same explicit importer as physical editing.
// Never accept a serialized catalog, or fall back to the current workspace.
export function exportPersistentMixedLogicalBundle(base,document,{localImporter=null}={}){
  const {document:doc}=openPersistentMixedReviewDocument(base,document,{localImporter});
  const used=new Set(doc.project.components.map(c=>c.lcsc));
  const logical={...doc.project,schemaVersion:1,routes:[]};
  const catalog=resolveWorkspace(base,workspaceDocument(logical,doc.evidence),localImporter,false,
    {allowIndependentLocal:typeof localImporter==="function"}).catalog;
  return {format:"pcbwb-common-logical-bundle",version:1,orderReady:false,
    netlist:exportLogicalNetlist(logical,catalog),
    evidence:doc.evidence.filter(e=>used.has(e.candidate.lcsc))};
}
export function importPersistentMixedLogicalBundle(base,bundle,{localImporter=null}={}){
  if(!exact(bundle,"evidence,format,netlist,orderReady,version")||
     bundle.format!=="pcbwb-common-logical-bundle"||bundle.version!==1||bundle.orderReady!==false||
     !Array.isArray(bundle.evidence)||bundle.evidence.length>16||
     new TextEncoder().encode(JSON.stringify(bundle)).length>2000000)
    fail("invalid portable logical bundle");
  // First admit evidence against an empty design, then resolve logical identities.
  // The resulting populated document must pass the complete geometry/model gate.
  const blank={...createProject("Logical import"),schemaVersion:3,routes:[]};
  const {document:seed}=openPersistentMixedReviewDocument(base,
    {format:"pcbwb-persistent-mixed-review",version:1,project:blank,evidence:bundle.evidence},{localImporter});
  const catalog=resolveWorkspace(base,workspaceDocument({...seed.project,schemaVersion:1},seed.evidence),
    localImporter,false,{allowIndependentLocal:typeof localImporter==="function"}).catalog;
  const project=importLogicalNetlist(bundle.netlist,catalog);
  const next=openPersistentMixedReviewDocument(base,{...seed,project:{...project,schemaVersion:3,routes:[]}},{localImporter});
  const used=new Set(next.document.project.components.map(c=>c.lcsc));
  if(next.document.evidence.some(e=>!used.has(e.candidate.lcsc)))
    fail("unused evidence in portable logical bundle");
  return next;
}

export function editPersistentMixedReviewDocument(base,document,edit,{localImporter=null,allowZones=false}={}){
  if(allowZones===true){
    const next=openPersistentMixedReviewDocument(base,document,{localImporter,allowZones:true});
    const zones=next.document.project.zones??[];
    if(["add-zone","update-zone","remove-zone"].includes(edit?.type)){
      const keys=edit.type==="remove-zone"?"id,type":edit.type==="update-zone"?"bounds,clearance,id,layer,net,type":"bounds,clearance,layer,net,type";
      if(!exact(edit,keys)||(edit.type!=="remove-zone"&&!exact(edit.bounds,zoneBoundsKeys)))
        fail("explicit rectangular zone edit required");
      const bare=copy(next.document);delete bare.project.zones;
      const logical={...bare.project,schemaVersion:1,routes:[],zones};
      const active=resolveWorkspace(base,workspaceDocument({...logical,zones:[]},bare.evidence),localImporter,false,{allowIndependentLocal:typeof localImporter==="function"});
      const updated=applyEdit(logical,edit,active.catalog);
      if(updated.zones.length)bare.project.zones=updated.zones;
      return openPersistentMixedReviewDocument(base,bare,{localImporter,allowZones:true});
    }
    if(zones.length){
      // Zone outlines are draft geometry, not filled copper. Reuse the
      // existing physical editor, then revalidate the preserved outlines
      // against the resulting board. Electrical membership/evidence changes
      // remain blocked until their zone semantics are explicitly supported.
      if(!["board-settings","place","add-component","remove-component",
        "add-route","remove-route","append-waypoint","remove-last-waypoint"].includes(edit?.type))
        fail("remove common zones before electrical or evidence edits");
      const bare=copy(next.document);delete bare.project.zones;
      const edited=editPersistentMixedReviewDocument(base,bare,edit,{localImporter});
      edited.document.project.zones=copy(zones);
      return openPersistentMixedReviewDocument(base,edited.document,{localImporter,allowZones:true});
    }
  }
  const allowLocal=typeof localImporter==="function";
  const {document:doc}=openPersistentMixedReviewDocument(base,document,{localImporter});
  const active=resolveWorkspace(base,workspaceDocument({...doc.project,schemaVersion:1,routes:[]},doc.evidence),localImporter,false,{allowIndependentLocal:allowLocal});
  if(edit?.type==="add-local-independent-part"){
    if(!allowLocal||!exact(edit,"candidate,reference,request,type")||doc.evidence.length>=16)
      fail("explicit local part admission required");
    doc.evidence.push(createLocalIndependentDraftEvidence(active.catalog,edit.request,edit.candidate,edit.reference,localImporter));
  }else if(edit?.type==="remove-unused-local-independent-part"){
    if(!allowLocal||!exact(edit,"lcsc,type")||doc.project.components.some(c=>c.lcsc===edit.lcsc)||
       !doc.evidence.some(e=>localIndependentEvidence(e)&&e.candidate.lcsc===edit.lcsc))
      fail("only unused local independent parts may be removed");
    doc.evidence=doc.evidence.filter(e=>e.candidate.lcsc!==edit.lcsc);
  }else if(edit?.type==="add-independent-references"){
    if(!exact(edit,"references,type"))fail("explicit independent reference batch required");
    doc.evidence=enableUnusedIndependentRegisteredDraftBatch(base,doc.project,doc.evidence,edit.references);
  }else if(edit?.type==="remove-unused-independent-references"){
    if(!exact(edit,"ids,type"))fail("explicit unused reference IDs required");
    // Reuse the existing workspace evidence lifecycle; placed parts, even
    // disconnected ones, retain their exact frozen geometry.
    doc.evidence=pruneUnusedRegisteredDrafts(doc.project,doc.evidence,edit.ids);
  }else if(edit?.type==="board-settings"){
    if(!exact(edit,"height,name,type,width"))fail("explicit name and board dimensions required");
    const project=doc.project;
    let logical={...project,schemaVersion:1,routes:[]};
    logical=applyEdit(logical,{type:"rename",name:edit.name},active.catalog);
    logical=applyEdit(logical,{type:"board",width:edit.width,height:edit.height},active.catalog);
    // Preserve all existing copper and frozen evidence. Validate every pad,
    // track and via against the resized outline before returning the new doc.
    doc.project={...logical,schemaVersion:3,routes:project.routes};
  }else if(["place","add-component","remove-component"].includes(edit?.type)){
    // Reuse the ordinary logical editor without passing mixed copper into its
    // legacy validator. Preserve copper exactly and forbid orphaned routes.
    const project=doc.project;
    let logical={...project,schemaVersion:1,routes:[]};
    if(edit.type==="place"){
      if(!exact(edit,"ref,rotation,type,view,x,y"))fail("invalid placement edit");
      if(edit.view==="pcb"&&project.routes.some(r=>r.from.ref===edit.ref||r.to.ref===edit.ref))
        fail("remove attached routes before moving a PCB component");
      logical=applyEdit(logical,edit,active.catalog);
    }else if(edit.type==="add-component"){
      if(!exact(edit,"lcsc,rotation,type,x,y"))fail("explicit PCB placement required");
      logical=applyEdit(logical,{type:"add-component",lcsc:edit.lcsc},active.catalog);
      const ref=logical.components.at(-1).ref;
      logical=applyEdit(logical,{type:"place",view:"pcb",ref,x:edit.x,y:edit.y,rotation:edit.rotation},active.catalog);
    }else{
      if(!exact(edit,"ref,type"))fail("invalid component removal");
      if(project.nets.some(n=>n.pins.some(p=>p.ref===edit.ref))||
         project.routes.some(r=>r.from.ref===edit.ref||r.to.ref===edit.ref))
        fail("disconnect component and remove attached routes before removal");
      logical=applyEdit(logical,edit,active.catalog);
    }
    doc.project={...logical,schemaVersion:3,routes:project.routes};
  }else if(["connect-pins","disconnect-schematic-pin","set-schematic-label","remove-schematic-label"].includes(edit?.type)){
    // The legacy logical validator cannot accept schema-3 copper. Keep that
    // copper intact and explicitly guard electrical detachment before editing.
    const project=doc.project;
    const pin=p=>exact(p,"pin,ref")&&typeof p.ref==="string"&&typeof p.pin==="string";
    if(edit.type==="connect-pins"){
      if(!exact(edit,"from,to,type,waypoints")||!pin(edit.from)||!pin(edit.to))
        fail("explicit schematic wire endpoints and waypoints required");
    }else{
      const fields=edit.type==="set-schematic-label"?"name,pin,ref,type":"pin,ref,type";
      if(!exact(edit,fields)||typeof edit.ref!=="string"||typeof edit.pin!=="string")
        fail("invalid schematic pin edit");
      if(edit.type==="disconnect-schematic-pin"&&project.routes.some(r=>[r.from,r.to].some(p=>p.ref===edit.ref&&p.pin===edit.pin)))
        fail("remove attached PCB routes before disconnecting this pin");
    }
    const logical=applyEdit({...project,schemaVersion:1,routes:[]},edit,active.catalog);
    // A detached copper projection does not admit empty nets. Only prune the
    // net emptied by an explicit pin detach; never infer a split from a wire.
    if(edit.type==="disconnect-schematic-pin"){
      const owner=project.nets.find(n=>n.pins.some(p=>p.ref===edit.ref&&p.pin===edit.pin));
      logical.nets=logical.nets.filter(n=>n.name!==owner?.name||n.pins.length);
    }
    doc.project={...logical,schemaVersion:3,routes:project.routes};
  }else{
    doc.project=applyPersistentMixedReviewRouteEdit(doc.project,edit,active.catalog,workspaceEditingFootprints(null,active.evidence),active.evidence,{allowLocal});
  }
  return openPersistentMixedReviewDocument(base,doc,{localImporter});
}

// Atomic AI/human batch edits use the same validated document edit path as
// interactive edits. No intermediate candidate is published or persisted.
export function applyPersistentMixedReviewTransaction(base,document,transaction,{localImporter=null,allowZones=false}={}){
  if(!exact(transaction,"baseDocument,edits,version")||transaction.version!==1||
     !Array.isArray(transaction.edits)||transaction.edits.length<1||transaction.edits.length>16)
    fail("version 1 transaction with 1–16 edits required");
  if(new TextEncoder().encode(JSON.stringify(transaction)).length>2000000)
    fail("transaction exceeds 2 MB");
  if(JSON.stringify(transaction.baseDocument)!==JSON.stringify(document))
    fail("stale transaction base document");
  let next=openPersistentMixedReviewDocument(base,document,{localImporter,allowZones});
  for(const [index,edit] of transaction.edits.entries()){
    try{next=editPersistentMixedReviewDocument(base,next.document,edit,{localImporter,allowZones});}
    catch(e){fail("edit "+(index+1)+" rejected: "+e.message);}
  }
  return next;
}

// Logical endpoint forest shared by the route planner and browser adoption.
// Existing redundant manual routes are retained; new edges must join groups.
export function mixedRouteForest(project){
  const key=p=>JSON.stringify([p?.ref,p?.pin]);
  const nets=new Map();
  for(const n of project.nets){
    const parent=new Map(n.pins.map(p=>[key(p),key(p)]));
    if(nets.has(n.name)||parent.size!==n.pins.length)fail("invalid routing forest");
    nets.set(n.name,parent);
  }
  const root=(parent,k)=>{
    if(!parent?.has(k))fail("unknown routing forest endpoint");
    while(parent.get(k)!==k)k=parent.get(k);
    return k;
  };
  const connected=(net,a,b)=>{
    const p=nets.get(net);return root(p,key(a))===root(p,key(b));
  };
  const join=(net,a,b)=>{
    const p=nets.get(net),x=root(p,key(a)),y=root(p,key(b));
    if(x===y)return false;
    p.set(y,x);return true;
  };
  for(const r of project.routes)join(r.net,r.from,r.to);
  const remaining=()=>[...nets.values()].reduce((total,p)=>total+Math.max(0,new Set([...p.keys()].map(k=>root(p,k))).size-1),0);
  return {connected,join,remaining};
}

// Explicit schema-4 common document. The same frozen evidence, schematic,
// per-instance pads and exact route checks remain authoritative. Existing
// two-layer editing/manufacturing paths intentionally reject this schema.
export function openCommonFourLayerReviewDocument(base,document,options={}){
  return openCommonFourLayerInternal(base,document,options,false);
}
// Explicit mixed mounting copy, not admitted by existing manufacturing callers.
export function openCommonMixedSideFourLayerReviewDocument(base,document,options={}){
  return openCommonFourLayerInternal(base,document,options,true);
}
function openCommonFourLayerInternal(base,document,{localImporter=null,includeRouteIdentity=false,includeCatalog=false,allowZones=false,allowIncompleteMixedDraft=false,includeSingleMountReviewBoard=false,allowSingleMountZones=false}={},mixedSides){
  if(!exact(document,"evidence,format,project,version")||
     document.format!=="pcbwb-persistent-mixed-review"||document.version!==1||
     document.project?.schemaVersion!==4||
     !exact(document.project.board,"copperLayerCount,height,width")||
     document.project.board.copperLayerCount!==4||!Array.isArray(document.project.routes)||
     document.project.routes.length>256||
     new TextEncoder().encode(JSON.stringify(document)).length>2000000)
    fail("explicit common four-layer review document required");
  const candidate=copy(document),p=candidate.project;
  // Re-admit logical data and frozen evidence through the current strict
  // common validator, never infer pad geometry or strip unknown fields.
  const bare=copy(candidate);
  bare.project.schemaVersion=3;bare.project.board={width:p.board.width,height:p.board.height};
  bare.project.routes=[];delete bare.project.zones;
  if(mixedSides){
    if(allowZones!==true&&p.zones!==undefined&&(!Array.isArray(p.zones)||p.zones.length))fail("mixed side-aware review does not admit zones");
    if(!Array.isArray(bare.project.components))fail("invalid components");
    for(const c of bare.project.components){
      if(!exact(c,"lcsc,pcb,ref,schematic")||!(exact(c.pcb,"rotation,x,y")||
        (exact(c.pcb,"rotation,side,x,y")&&["top","bottom"].includes(c.pcb.side))))fail("invalid mixed placement fields");
      delete c.pcb.side;
    }
  }
  const admitted=openPersistentMixedReviewDocument(base,bare,{localImporter});
  const logical={...admitted.document.project,schemaVersion:1,routes:[]};
  const allowLocal=typeof localImporter==="function";
  const active=resolveWorkspace(base,workspaceDocument(logical,admitted.document.evidence),localImporter,false,
    {allowIndependentLocal:allowLocal});
  if(p.zones!==undefined){
    checkCommonZoneShape(p.zones);
    validateProject({...logical,schemaVersion:2,board:p.board,zones:p.zones},active.catalog,true);
  }
  const footprints=workspaceEditingFootprints(null,active.evidence);
  const {report}=persistentMixedProjection(p,active.catalog,footprints,active.evidence,true,true,allowLocal,true,includeRouteIdentity,mixedSides,allowIncompleteMixedDraft===true,includeSingleMountReviewBoard===true);
  if(mixedSides&&(!report.expectedDrills.length||!report.preview.pads.some(pad=>pad.drill===undefined))){
    if(allowIncompleteMixedDraft!==true||(p.zones?.length&&(allowSingleMountZones!==true||allowZones!==true||!report.preview.pads.length||active.evidence.some(localIndependentEvidence))))
      fail("explicit mixed THT and SMD components required");
    // Editor-only single-mount geometry: routes are admitted, but no nominal board or manufacturing admission.
    report.board=null;
  }
  // No caller can mistake the stripped board for a filled zoned output.
  if(p.zones?.length)report.board=null;
  return {document:candidate,report,...(mixedSides&&includeCatalog===true?{catalog:active.catalog}:{})};
}

// Dedicated geometry candidate for independent KiCad checks. No local part
// importer, zones, artwork or mixed boards; no production-ready output.
export function prepareCommonSingleMountReviewBoard(base,document){
  const opened=openCommonFourLayerInternal(base,document,{allowIncompleteMixedDraft:true,
    includeRouteIdentity:true,includeSingleMountReviewBoard:true},true);
  const {report}=opened;
  if(!report.singleMountReviewBoard||report.board!==null||report.preview.ratlines.length)
    fail("complete single-mount review with no unrouted links required");
  return opened;
}

// Explicit single-mount zoned review admission. Keep the existing bare-board
// gate unchanged and require complete manual routing before filling copper.
// The returned board is explicitly unfilled; callers must run fresh KiCad DRC.
export function prepareCommonSingleMountZoneReview(base,source){
  if(!Array.isArray(source?.project?.zones)||!source.project.zones.length||
     new TextEncoder().encode(JSON.stringify(source)).length>2000000)
    fail("explicit single-mount four-layer zone document required");
  const zones=copy(source.project.zones);
  checkCommonZoneShape(zones);
  const bare=copy(source);
  delete bare.project.zones;
  const {document,report}=prepareCommonSingleMountReviewBoard(base,bare);
  const logical={...copy(document.project),schemaVersion:1,routes:[],
    board:{width:document.project.board.width,height:document.project.board.height}};
  for(const c of logical.components)delete c.pcb.side;
  const active=resolveWorkspace(base,workspaceDocument(logical,document.evidence),null,false,{allowIndependentLocal:false});
  validateProject({...logical,schemaVersion:2,board:document.project.board,zones},active.catalog,true);
  return {document:{...document,project:{...document.project,zones}},
    board:report.singleMountReviewBoard,report:{...report,singleMountReviewBoard:null}};
}

// Preserve all outer-layer geometry and each via's original destination;
// moving existing tracks into inner layers requires an explicit later edit.
export function upgradeCommonFourLayerReviewDocument(base,source,{localImporter=null}={}){
  const {document}=openPersistentMixedReviewDocument(base,source,{localImporter,allowZones:true});
  const next=copy(document),p=next.project;
  p.schemaVersion=4;p.board.copperLayerCount=4;
  for(const route of p.routes){
    let layer=route.layer;
    for(const point of route.waypoints)if(point.via){
      layer=layer==="top"?"bottom":"top";
      point.via.toLayer=layer;
    }
  }
  return openCommonFourLayerReviewDocument(base,next,{localImporter});
}

// Explicit mixed-side physical edits. The existing logical editor is reused
// on a route-free top-datum copy for board settings; mixed routes themselves
// are re-admitted by the exact plated/SMD geometry kernel, never flattened.
export function editCommonMixedSideFourLayerReviewDocument(base,source,edit,options={}){
  const {document,catalog}=openCommonMixedSideFourLayerReviewDocument(base,source,{...options,includeCatalog:true});
  const p=document.project;
  // Local evidence is a design-only opt-in. Reuse the same identity and
  // independent geometry admission as the persistent two-layer editor.
  if(edit?.type==="add-local-independent-part"||edit?.type==="remove-unused-local-independent-part"){
    const importer=options.localImporter;
    if(typeof importer!=="function")fail("explicit local part admission required");
    if(edit.type==="add-local-independent-part"){
      if(!exact(edit,"candidate,reference,request,type")||document.evidence.length>=16)
        fail("explicit local part admission required");
      const item=createLocalIndependentDraftEvidence(catalog,edit.request,edit.candidate,edit.reference,importer);
      if(!item.preview?.previewPads?.length||item.preview.previewPads.some(p=>p.shape!=="rect"||p.rotation%90!==0||p.drill!==undefined))
        fail("mixed side editor requires rectangular orthogonal SMD reference pads");
      document.evidence.push(item);
    }else{
      if(!exact(edit,"lcsc,type")||p.components.some(c=>c.lcsc===edit.lcsc)||
         !document.evidence.some(e=>localIndependentEvidence(e)&&e.candidate.lcsc===edit.lcsc))
        fail("only unused local independent parts may be removed");
      document.evidence=document.evidence.filter(e=>e.candidate.lcsc!==edit.lcsc);
    }
    return openCommonMixedSideFourLayerReviewDocument(base,document,options);
  }
  // Removing unused frozen evidence cannot change existing physical geometry.
  if(edit?.type==="remove-unused-independent-references"){
    if(!exact(edit,"ids,type"))fail("explicit unused reference IDs required");
    document.evidence=pruneUnusedRegisteredDrafts(p,document.evidence,edit.ids);
    return openCommonMixedSideFourLayerReviewDocument(base,document,options);
  }
  // Reserving unused evidence cannot change existing physical geometry.
  if(edit?.type==="add-independent-references"){
    if(!exact(edit,"references,type"))fail("explicit independent reference batch required");
    const next=enableUnusedIndependentRegisteredDraftBatch(base,p,document.evidence,edit.references);
    if(next.slice(document.evidence.length).some(e=>!e.preview?.previewPads?.length||
       e.preview.previewPads.some(p=>p.shape!=="rect"||p.rotation%90!==0||p.drill!==undefined)))
      fail("mixed side editor requires rectangular orthogonal SMD reference pads");
    document.evidence=next;
    return openCommonMixedSideFourLayerReviewDocument(base,document,options);
  }
  // Explicit zoned copy only; ordinary editors and exporters keep rejecting it.
  // Reuse the existing four-layer rectangle editor on a route-free top-datum
  // projection. No zone outline is ever treated as actual copper.
  if(options.allowZones===true&&["add-zone","update-zone","remove-zone"].includes(edit?.type)){
    const keys=edit.type==="remove-zone"?"id,type":edit.type==="update-zone"?"bounds,clearance,id,layer,net,type":"bounds,clearance,layer,net,type";
    if(!exact(edit,keys)||(edit.type!=="remove-zone"&&!exact(edit.bounds,zoneBoundsKeys)))
      fail("explicit rectangular zone edit required");
    const logical={...copy(p),schemaVersion:2,routes:[]};
    for(const c of logical.components)delete c.pcb.side;
    const updated=applyEdit(logical,edit,catalog,true);
    if(updated.zones.length)p.zones=updated.zones;else delete p.zones;
    return openCommonMixedSideFourLayerReviewDocument(base,document,options);
  }
  // Physical draft edits keep zone outlines; the final admission revalidates
  // all routes and pads, and no filled board is exposed until a fresh review.
  if(p.zones?.length&&!["place","add-route","update-route","remove-route",
    "add-component","remove-component","connect-pins","disconnect-schematic-pin","rename-net","merge-net","remove-net",
    "board-settings","set-schematic-label","remove-schematic-label","update-schematic-wire","remove-schematic-wire",
    "split-schematic-wire","move-schematic-junction","set-schematic-junction-label","remove-schematic-junction-label",
    "connect-schematic-junction","branch-schematic-wire","set-schematic-wire-label"].includes(edit?.type))
    fail("remove mixed zones before other edits");
  const fields={"board-settings":"height,name,type,width",place:edit?.view==="schematic"?"ref,rotation,type,view,x,y":"ref,rotation,side,type,view,x,y",
    "add-component":"lcsc,rotation,side,type,x,y","remove-component":"ref,type",
    "connect-pins":Object.hasOwn(edit??{},"waypoints")?"from,to,type,waypoints":"from,to,type","disconnect-schematic-pin":"pin,ref,type",
    "set-schematic-label":"name,pin,ref,type","remove-schematic-label":"pin,ref,type",
    "update-schematic-wire":"id,type,waypoints","remove-schematic-wire":"id,type",
    "split-schematic-wire":"id,newName,type","move-schematic-junction":"id,type,x,y",
    "set-schematic-junction-label":"id,name,type","remove-schematic-junction-label":"id,type",
    "connect-schematic-junction":"id,pin,ref,type,waypoints",
    "branch-schematic-wire":Object.hasOwn(edit??{},"cursor")?"cursor,id,pin,ref,type,waypoints":"id,pin,ref,type,waypointIndex,waypoints",
    "set-schematic-wire-label":Object.hasOwn(edit??{},"cursor")?"cursor,id,name,type":"id,name,type,waypointIndex",
    "rename-net":"name,newName,type","merge-net":"name,target,type","remove-net":"name,type",
    "add-route":"from,layer,to,type,waypoints,width","update-route":"id,layer,type,waypoints,width","remove-route":"id,type"};
  if(!Object.hasOwn(fields,edit?.type)||!exact(edit,fields[edit.type]))fail("explicit mixed physical or logical edit required");
  if(edit.type==="board-settings"){
    const zoned=Boolean(p.zones?.length);
    const logical={...copy(p),schemaVersion:zoned?2:1,board:zoned?copy(p.board):{width:p.board.width,height:p.board.height},routes:[]};
    if(!zoned)delete logical.zones;
    for(const c of logical.components)delete c.pcb.side;
    const named=applyEdit(logical,{type:"rename",name:edit.name},catalog,zoned);
    const resized=applyEdit(named,{type:"board",width:edit.width,height:edit.height},catalog,zoned);
    p.name=resized.name;p.board={...resized.board,copperLayerCount:4};
  }else if((edit.type==="place"&&edit.view==="schematic")||["add-component","remove-component","connect-pins","disconnect-schematic-pin","rename-net","merge-net","remove-net","set-schematic-label","remove-schematic-label","update-schematic-wire","remove-schematic-wire","split-schematic-wire","move-schematic-junction","set-schematic-junction-label","remove-schematic-junction-label","connect-schematic-junction","branch-schematic-wire","set-schematic-wire-label"].includes(edit.type)){
    // Keep zone ownership in the four-layer logical projection so the shared
    // editor enforces its existing net/zone guards and rename/merge semantics.
    // Mixed copper routes and physical mounting faces remain authoritative.
    const zoned=Boolean(p.zones?.length);
    const logical={...copy(p),schemaVersion:zoned?2:1,board:zoned?copy(p.board):{width:p.board.width,height:p.board.height},routes:[]};
    if(!zoned)delete logical.zones;
    const placements=new Map(p.components.map(c=>[c.ref,c.pcb]));
    for(const c of logical.components)delete c.pcb.side;
    const pin=q=>exact(q,"pin,ref")&&typeof q.pin==="string"&&typeof q.ref==="string";
    const endpoint=(q,ref,pin)=>q.ref===ref&&(pin===undefined||q.pin===pin);
    if(edit.type==="add-component"){
      const part=catalog.parts.find(a=>a.lcsc===edit.lcsc);
      if(part?.assembly==="tht"){
        if(edit.side!=="top"||!ordinaryDisplayFootprint(part,undefined)?.roundThtReview)
          fail("registered round THT identity and top mounting datum required");
      }else if(part?.assembly!=="smd"||!["top","bottom"].includes(edit.side)||
         !document.evidence.some(e=>e.candidate.lcsc===edit.lcsc&&e.editableDraft===true))
        fail("frozen SMD evidence and explicit placement required");
    }
    if(edit.type==="remove-component"&&(p.nets.some(n=>n.pins.some(q=>endpoint(q,edit.ref)))||
       p.routes.some(r=>[r.from,r.to].some(q=>endpoint(q,edit.ref)))))
      fail("disconnect component and remove attached routes before removal");
    if(edit.type==="connect-pins"&&(!pin(edit.from)||!pin(edit.to)))fail("explicit logical pin endpoints required");
    if(Object.hasOwn(edit,"waypoints")&&(!Array.isArray(edit.waypoints)||edit.waypoints.length>100||
       edit.waypoints.some(q=>!exact(q,"x,y")||!Number.isFinite(q.x)||!Number.isFinite(q.y))))
      fail("explicit schematic waypoints required");
    if(edit.type==="disconnect-schematic-pin"&&(typeof edit.ref!=="string"||typeof edit.pin!=="string"||
       p.routes.some(r=>[r.from,r.to].some(q=>endpoint(q,edit.ref,edit.pin)))))
      fail("remove attached routes before disconnecting this pin");
    // The route-free logical copy must not bypass the shared electrical split guard.
    if(edit.type==="split-schematic-wire"){
      const owner=p.nets.find(n=>n.schematicWires?.some(w=>w.id===edit.id));
      if(!owner||p.routes.some(r=>r.net===owner.name)||p.zones?.some(z=>z.net===owner.name))
        fail("remove PCB routes and zones on this net before splitting");
    }
    if(Object.hasOwn(edit,"cursor")&&(!exact(edit.cursor,"x,y")||!Number.isFinite(edit.cursor.x)||!Number.isFinite(edit.cursor.y)))
      fail("explicit schematic branch cursor required");
    if(edit.type==="remove-net"){
      const n=p.nets.find(n=>n.name===edit.name);
      if(!n||p.routes.some(r=>r.net===edit.name)||p.zones?.some(z=>z.net===edit.name)||n.schematicWires?.length||n.schematicLabels?.length||n.schematicJunctions?.length)
        fail("remove routes, zones and schematic layouts before deleting this net");
    }
    let next=applyEdit(logical,edit,catalog,zoned);
    if(edit.type==="add-component"){
      const ref=next.components.at(-1).ref;
      next=applyEdit(next,{type:"place",view:"pcb",ref,x:edit.x,y:edit.y,rotation:edit.rotation},catalog,zoned);
      placements.set(ref,{...next.components.at(-1).pcb,side:edit.side});
    }
    if(edit.type==="disconnect-schematic-pin"){
      const owner=p.nets.find(n=>n.pins.some(q=>endpoint(q,edit.ref,edit.pin)));
      next.nets=next.nets.filter(n=>n.name!==owner?.name||n.pins.length);
    }
    for(const c of next.components)c.pcb=copy(placements.get(c.ref));
    p.components=next.components;p.nets=next.nets;
    if(zoned)p.zones=next.zones;
    // Only explicit rename/merge may change the owner name of existing copper.
    if(edit.type==="rename-net"||edit.type==="merge-net")
      for(const r of p.routes)if(r.net===edit.name)r.net=edit.type==="rename-net"?edit.newName:edit.target;
  }else if(edit.type==="place"){
    const c=p.components.find(c=>c.ref===edit.ref);
    if(!c||edit.view!=="pcb"||!["top","bottom"].includes(edit.side))fail("explicit PCB placement required");
    if(p.routes.some(r=>r.from.ref===c.ref||r.to.ref===c.ref))fail("remove attached routes before moving a PCB component");
    c.pcb={x:edit.x,y:edit.y,rotation:edit.rotation,side:edit.side};
  }else if(edit.type==="remove-route"){
    if(!p.routes.some(r=>r.id===edit.id))fail("unknown route");
    p.routes=p.routes.filter(r=>r.id!==edit.id);
  }else{
    if(!Array.isArray(edit.waypoints)||edit.waypoints.length>100||
       edit.waypoints.some(q=>!mixedReviewWaypoint(q,true,true)))fail("invalid mixed waypoints");
    const geometry={layer:edit.layer,width:edit.width,waypoints:copy(edit.waypoints)};
    if(edit.type==="update-route"){
      const r=p.routes.find(r=>r.id===edit.id);
      if(!r)fail("unknown route");
      Object.assign(r,geometry);
    }else{
      const pin=q=>exact(q,"pin,ref")&&typeof q.ref==="string"&&typeof q.pin==="string";
      if(!pin(edit.from)||!pin(edit.to))fail("explicit route endpoints required");
      const net=p.nets.find(n=>[edit.from,edit.to].every(q=>n.pins.some(a=>a.ref===q.ref&&a.pin===q.pin)));
      if(!net)fail("route endpoints must share a logical net");
      let i=1;while(p.routes.some(r=>r.id==="T"+i))i++;
      p.routes.push({id:"T"+i,net:net.name,from:copy(edit.from),to:copy(edit.to),...geometry});
    }
  }
  return openCommonMixedSideFourLayerReviewDocument(base,document,options);
}

// Explicit opt-in common review envelope. Version 2 is a four-layer editing draft. Local identities are not
// supplier codes. The private compatibility key exists only while reusing
// the legacy logical validator, never in persisted documents or catalog data.
const localThtId=id=>typeof id==="string"&&/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(id);
const localThtKey=id=>"@local-tht/"+id;
function localThtCommonContext(base,source,includeRouteIdentity=false){
  const four=source?.version===2;
  if(!exact(source,"evidence,format,localParts,project,version")||
     source.format!=="pcbwb-local-tht-common-review"||(!four&&source.version!==1)||
     !exact(source.project,"board,components,name,nets,routes,schemaVersion"+(Object.hasOwn(source.project??{},"zones")?",zones":""))||
     source.project.schemaVersion!==(four?4:3)||!Array.isArray(source.project.components)||
     !exact(source.project.board,four?"copperLayerCount,height,width":"height,width")||
     (four&&source.project.board.copperLayerCount!==4)||
     !Array.isArray(source.localParts)||source.localParts.length>16||
     !Array.isArray(source.evidence)||source.evidence.some(e=>e?.registeredDraft!==true||
       e?.preview?.source!==INDEPENDENT_PREVIEW_SOURCE||!/^C[0-9]+$/.test(e?.candidate?.lcsc??""))||
     new TextEncoder().encode(JSON.stringify(source)).length>2000000)
    fail("invalid explicit local THT common review envelope");
  if(Object.hasOwn(source.project,"zones")){
    checkCommonZoneShape(source.project.zones);
    if(!source.project.zones.length)fail("omit empty local zone collection");
  }
  const document=copy(source),localThtReferences=new Map(),parts=[];
  for(const item of document.localParts){
    if(!exact(item,"id,reference")||!localThtId(item.id))fail("invalid local part identity");
    const key=localThtKey(item.id),candidate=item.reference?.format==="pcbwb-shaped-tht-reference"?createShapedThtCandidate(item.reference):createRoundThtCandidate(item.reference);
    if(localThtReferences.has(key)||base.parts.some(p=>p.lcsc===key)||candidate.pads.length>16)
      fail("duplicate local identity or unsupported pin count");
    localThtReferences.set(key,item.reference);
    parts.push({lcsc:key,kind:"connector",assembly:"tht",designOnly:true,pinCount:candidate.pads.length,
      manufacturerPart:item.reference.manufacturerPart,package:item.reference.package});
  }
  const project=copy(document.project);
  const zones=project.zones;delete project.zones;
  project.components=project.components.map(c=>{
    if(exact(c,"localPartId,pcb,ref,schematic")){
      const key=localThtKey(c.localPartId);
      if(!localThtId(c.localPartId)||!localThtReferences.has(key))fail("unknown local part identity");
      const {localPartId,...rest}=c;return {...rest,lcsc:key};
    }
    if(!exact(c,"lcsc,pcb,ref,schematic")||typeof c.lcsc!=="string"||!/^C[0-9]+$/.test(c.lcsc))
      fail("explicit supplier or local component identity required");
    return c;
  });
  const logical={...project,schemaVersion:1,board:{width:project.board.width,height:project.board.height},routes:[]};
  const active=resolveWorkspace({...base,parts:[...base.parts,...parts]},
    workspaceDocument(logical,document.evidence),null);
  const projection=persistentMixedProjection(project,active.catalog,workspaceEditingFootprints(null,active.evidence),
    active.evidence,true,false,false,four,includeRouteIdentity,false,false,false,localThtReferences);
  if(zones){
    validateProject({...logical,schemaVersion:four?2:1,board:project.board,zones},active.catalog,four);
    // Outlines are not conductive geometry. Preserve the ratlines, and never expose the bare board.
    projection.report.board=null;
  }
  return {document,project,catalog:active.catalog,projection,localThtReferences};
}
export function openLocalThtCommonReviewDocument(base,source){
  const {document,projection}=localThtCommonContext(base,source);
  return {document,report:projection.report};
}
// Explicit detached copper projection for the shaped review endpoint only.
// The full local document remains authoritative, including schematic and definitions.
export function prepareLocalShapedPlatedReview(base,source,{filledZone=false}={}){
  const {document,projection}=localThtCommonContext(base,source);
  if(Boolean(document.project.zones?.length)!==filledZone||projection.report.shapedPlatedPreview!==true||
     projection.report.board!==null||(!filledZone&&projection.report.preview.ratlines.length))
    fail("fully routed shaped plated review or explicit zone scope required");
  if(filledZone)checkCommonZoneConnectivityCandidate(document.project.zones,projection.report.preview.ratlines);
  return filledZone?{format:"pcbwb-shaped-zone-review",version:1,design:projection.doc,zones:copy(document.project.zones)}:projection.doc;
}
// Explicit fabrication review input; never admit local identities to supplier/order paths.
export function prepareLocalThtFabricationReview(base,source){
  if(source?.version!==1)fail("local THT fabrication requires the verified two-layer scope");
  return prepareLocalThtReviewInternal(base,source);
}
// Separate opt-in: existing hosted two-layer callers cannot admit version 2.
export function prepareLocalThtFourLayerFabricationReview(base,source){
  if(source?.version!==2)fail("explicit four-layer local THT draft required");
  return prepareLocalThtReviewInternal(base,source);
}
// Explicit fill-only candidate. The outline is not copper; retain all ratlines.
export function prepareLocalThtZoneConnectivityReview(base,source){
  const {document}=openLocalThtCommonReviewDocument(base,source);
  const zones=document.project.zones;
  if(!zones?.length)fail("explicit local copper zones required");
  const bare=copy(document);delete bare.project.zones;
  const admitted=prepareLocalThtReviewInternal(base,bare,true);
  checkCommonZoneConnectivityCandidate(zones,admitted.report.preview.ratlines);
  return {document,board:admitted.report.board,report:admitted.report};
}
function prepareLocalThtReviewInternal(base,source,fillCandidate=false){
  if(source?.project?.zones!==undefined)fail("local copper zones require independent fill verification");
  const {document,projection}=localThtCommonContext(base,source,true);
  const report=projection.report;
  const partIds=[...new Set(document.project.components.map(c=>c.localPartId).filter(Boolean))].sort();
  if(!partIds.length||!report.board||!report.expectedDrills.length)
    fail("fabrication review requires a placed local THT part");
  if(!fillCandidate&&report.preview.ratlines.length)fail("unrouted local THT fabrication review");
  return {document,report,partIds};
}
// Read-only adapter for the existing schematic renderer. The compatibility
// identities and catalog are ephemeral; only document is saved or exported.
export function localThtSchematicView(base,source){
  const {project,catalog,localThtReferences}=localThtCommonContext(base,source);
  return {project:{...project,schemaVersion:1,board:{width:project.board.width,height:project.board.height},routes:[]},catalog:{...catalog,
    parts:catalog.parts.map(p=>localThtReferences.has(p.lcsc)?{...p,value:p.manufacturerPart}:p)}};
}
export function createLocalThtCommonReviewDocument(base,name,width,height,evidence=[]){
  return openLocalThtCommonReviewDocument(base,{format:"pcbwb-local-tht-common-review",version:1,
    project:{...createProject(name,width,height),schemaVersion:3,routes:[]},evidence,localParts:[]});
}
// Explicit one-way upgrade of a copy: preserve every copper segment, pin,
// datum and via dimension; translate the implicit two-layer toggle.
export function upgradeLocalThtFourLayerDraft(base,source){
  const {document}=openLocalThtCommonReviewDocument(base,source);
  if(document.version!==1)fail("only two-layer local THT drafts may be upgraded");
  document.version=2;document.project.schemaVersion=4;
  document.project.board.copperLayerCount=4;
  for(const route of document.project.routes){
    let layer=route.layer;
    for(const point of route.waypoints)if(point.via){
      layer=layer==="top"?"bottom":"top";
      point.via.toLayer=layer;
    }
  }
  return openLocalThtCommonReviewDocument(base,document);
}
// Explicit bounded edit API for human and AI callers. Existing copper must
// remain attached to valid pins and unchanged placement until removed.
export function editLocalThtCommonReviewDocument(base,source,edit){
  const {document,project,catalog,projection,localThtReferences}=localThtCommonContext(base,source);
  const routed=ref=>project.routes.some(r=>r.from.ref===ref||r.to.ref===ref);
  const four=document.version===2;
  let logical={...project,schemaVersion:four?2:1,board:copy(project.board),routes:[],
    ...(document.project.zones?{zones:copy(document.project.zones)}:{})};
  const apply=e=>{logical=applyEdit(logical,e,catalog,four)};
  switch(edit?.type){
    case "add-zone":case "update-zone":case "remove-zone":{
      const keys=edit.type==="remove-zone"?"id,type":edit.type==="update-zone"?"bounds,clearance,id,layer,net,type":"bounds,clearance,layer,net,type";
      if(!exact(edit,keys)||(edit.type!=="remove-zone"&&!exact(edit.bounds,zoneBoundsKeys)))
        fail("explicit rectangular zone edit required");
      apply(edit);break;
    }
    case "rename":
      if(!exact(edit,"name,type"))fail("explicit project name required");
      apply(edit);break;
    case "board":
      if(!exact(edit,"height,type,width"))fail("explicit board dimensions required");
      apply(edit);
      project.board={...logical.board,...(four?{copperLayerCount:4}:{})};break;
    case "rename-component":
      if(!exact(edit,"newRef,ref,type"))fail("explicit component rename required");
      apply(edit);
      for(const route of project.routes)for(const pin of [route.from,route.to])
        if(pin.ref===edit.ref)pin.ref=edit.newRef;
      break;
    case "rename-net":
      if(!exact(edit,"name,newName,type"))fail("explicit net rename required");
      apply(edit);
      for(const route of project.routes)if(route.net===edit.name)route.net=edit.newName;
      break;
    case "register-local-tht":
      if(!exact(edit,"id,reference,type"))fail("explicit local definition required");
      document.localParts.push({id:edit.id,reference:copy(edit.reference)});break;
    case "remove-local-tht":
      if(!exact(edit,"id,type")||!localThtId(edit.id)||!localThtReferences.has(localThtKey(edit.id))||
         project.components.some(c=>c.lcsc===localThtKey(edit.id)))fail("only unused local definitions may be removed");
      document.localParts=document.localParts.filter(p=>p.id!==edit.id);break;
    case "add-local-component":
    case "add-component":{
      const local=edit.type==="add-local-component";
      if(!exact(edit,local?"id,rotation,type,x,y":"lcsc,rotation,type,x,y")||
         (local?(!localThtId(edit.id)||!localThtReferences.has(localThtKey(edit.id))):
           (typeof edit.lcsc!=="string"||!/^C[0-9]+$/.test(edit.lcsc))))fail("explicit component identity and placement required");
      apply({type:"add-component",lcsc:local?localThtKey(edit.id):edit.lcsc});
      const ref=logical.components.at(-1).ref;
      apply({type:"place",view:"pcb",ref,x:edit.x,y:edit.y,rotation:edit.rotation});
      // Place new schematic symbols on separate slots, independent of PCB XY.
      // Existing symbols (including loaded documents) are never repositioned.
      const occupied=logical.components.filter(c=>c.ref!==ref).map(c=>c.schematic);
      for(let i=0;i<=4*occupied.length;i++){
        const x=(i%6)*20,y=-Math.floor(i/6)*20;
        if(occupied.every(p=>Math.abs(p.x-x)>=15||Math.abs(p.y-y)>=15)){
          apply({type:"place",view:"schematic",ref,x,y,rotation:0});break;
        }
      }
      break;
    }
    case "place":
      if(!exact(edit,"ref,rotation,type,view,x,y")||(edit.view==="pcb"&&routed(edit.ref)))fail("remove attached routes before PCB placement");
      apply(edit);break;
    case "remove-component":
      if(!exact(edit,"ref,type")||routed(edit.ref)||project.nets.some(n=>n.pins.some(p=>p.ref===edit.ref)))
        fail("disconnect and remove routes before removal");
      apply(edit);break;
    case "connect-pins":
      if(!exact(edit,"from,to,type,waypoints")||!exact(edit.from,"pin,ref")||!exact(edit.to,"pin,ref"))
        fail("explicit schematic connection required");
      apply(edit);break;
    // Drawing-only edits do not change membership or physical copper.
    case "update-schematic-wire":
      if(!exact(edit,"id,type,waypoints"))fail("explicit wire layout required");
      apply(edit);break;
    case "remove-schematic-wire":
      if(!exact(edit,"id,type"))fail("explicit wire identity required");
      apply(edit);break;
    case "disconnect-schematic-pin":
      if(!exact(edit,"pin,ref,type")||project.routes.some(r=>[r.from,r.to].some(p=>p.ref===edit.ref&&p.pin===edit.pin)))
        fail("remove attached routes before disconnecting pin");
      apply(edit);logical.nets=logical.nets.filter(n=>n.pins.length);break;
    case "add-route":{
      if(!exact(edit,"from,layer,to,type,waypoints,width")||!Array.isArray(edit.waypoints)||edit.waypoints.length>100||
         edit.waypoints.some(p=>!mixedReviewWaypoint(p,true,four)))fail("explicit route geometry required");
      if(four){
        const pin=q=>exact(q,"pin,ref")&&typeof q.ref==="string"&&typeof q.pin==="string";
        if(!pin(edit.from)||!pin(edit.to)||project.routes.length>=256)fail("explicit bounded route endpoints required");
        const net=project.nets.find(n=>[edit.from,edit.to].every(q=>n.pins.some(p=>p.ref===q.ref&&p.pin===q.pin)));
        if(!net)fail("route endpoints must share a logical net");
        let i=1;while(project.routes.some(r=>r.id==="T"+i))i++;
        project.routes.push({id:"T"+i,net:net.name,from:copy(edit.from),to:copy(edit.to),
          layer:edit.layer,width:edit.width,waypoints:copy(edit.waypoints)});
      }else{
        const next=addReviewRoute(projection.doc,edit.from,edit.to,edit.layer,edit.width,{layerTransitions:edit.waypoints.some(p=>p.via),allowShapedPlated:true});
        next.routes.at(-1).waypoints=copy(edit.waypoints);project.routes=next.routes;
      }
      break;
    }
    case "update-route-geometry":{
      if(!exact(edit,"id,layer,type,waypoints")||
         !(four?["top","inner1","inner2","bottom"]:["top","bottom"]).includes(edit.layer)||
         !Array.isArray(edit.waypoints)||edit.waypoints.length>100||
         edit.waypoints.some(p=>!mixedReviewWaypoint(p,true,four)))fail("explicit bounded route geometry required");
      const route=project.routes.find(r=>r.id===edit.id);
      if(!route)fail("unknown route identity");
      route.layer=edit.layer;route.waypoints=copy(edit.waypoints);break;
    }
    case "update-route-width":{
      if(!exact(edit,"id,type,width")||!Number.isFinite(edit.width)||edit.width<.05||edit.width>5||
         Number(edit.width.toFixed(6))!==edit.width)fail("explicit bounded route width required");
      const route=project.routes.find(r=>r.id===edit.id);
      if(!route)fail("unknown route identity");
      route.width=edit.width;break;
    }
    case "remove-route":
      if(!exact(edit,"id,type"))fail("explicit route identity required");
      project.routes=removeReviewRoute(projection.doc,edit.id).routes;break;
    default:fail("unsupported local THT common edit");
  }
  if(!logical.zones?.length)delete logical.zones;
  document.project={...logical,schemaVersion:four?4:3,board:project.board,routes:project.routes,
    components:logical.components.map(c=>{
      if(!localThtReferences.has(c.lcsc))return c;
      const {lcsc,...rest}=c;return {...rest,localPartId:lcsc.slice("@local-tht/".length)};
    })};
  return openLocalThtCommonReviewDocument(base,document);
}


// Portable logical interchange for independently named local THT parts.
// No private compatibility key is serialized, and no copper or approval is restored.
export function exportLocalThtLogicalBundle(base,source){
  const {document,project,catalog,localThtReferences}=localThtCommonContext(base,source);
  const netlist=exportLogicalNetlist({...project,schemaVersion:1,board:{width:project.board.width,height:project.board.height},routes:[]},catalog);
  netlist.components=netlist.components.map(c=>{
    if(!localThtReferences.has(c.lcsc))return c;
    const {lcsc,...rest}=c;
    return {...rest,localPartId:lcsc.slice("@local-tht/".length)};
  });
  const usedLocal=new Set(document.project.components.map(c=>c.localPartId));
  const usedSupplier=new Set(document.project.components.map(c=>c.lcsc));
  return copy({format:"pcbwb-local-tht-logical-bundle",version:1,orderReady:false,netlist,
    localParts:document.localParts.filter(p=>usedLocal.has(p.id)),
    evidence:document.evidence.filter(e=>usedSupplier.has(e.candidate.lcsc))});
}

export function importLocalThtLogicalBundle(base,bundle){
  if(!exact(bundle,"evidence,format,localParts,netlist,orderReady,version")||
     bundle.format!=="pcbwb-local-tht-logical-bundle"||bundle.version!==1||bundle.orderReady!==false||
     !Array.isArray(bundle.localParts)||bundle.localParts.length>16||
     !Array.isArray(bundle.evidence)||bundle.evidence.length>16||
     !exact(bundle.netlist,"components,format,nets,orderReady,projectName,scope,version")||
     !Array.isArray(bundle.netlist.components)||bundle.netlist.components.length>64||
     !Array.isArray(bundle.netlist.nets)||bundle.netlist.nets.length>128||
     new TextEncoder().encode(JSON.stringify(bundle)).length>2000000)
    fail("invalid portable local THT logical bundle");
  const blank={format:"pcbwb-local-tht-common-review",version:1,
    project:{...createProject("Logical import"),schemaVersion:3,routes:[]},
    localParts:bundle.localParts,evidence:bundle.evidence};
  const {document,catalog,localThtReferences}=localThtCommonContext(base,blank);
  const usedLocal=new Set(),usedSupplier=new Set();
  const netlist=copy(bundle.netlist);
  netlist.components=netlist.components.map(c=>{
    if(!c||typeof c!=="object"||Array.isArray(c))fail("invalid logical component");
    if(Object.hasOwn(c,"localPartId")){
      const key=localThtKey(c.localPartId);
      if(Object.hasOwn(c,"lcsc")||!localThtId(c.localPartId)||!localThtReferences.has(key))
        fail("unknown or ambiguous local logical identity");
      usedLocal.add(c.localPartId);
      const {localPartId,...rest}=c;return {...rest,lcsc:key};
    }
    if(typeof c.lcsc!=="string"||!/^C[0-9]+$/.test(c.lcsc))fail("invalid supplier identity");
    usedSupplier.add(c.lcsc);
    return c;
  });
  if(document.localParts.some(p=>!usedLocal.has(p.id))||
     document.evidence.some(e=>!usedSupplier.has(e.candidate.lcsc)))
    fail("unused reference in portable logical bundle");
  const project=importLogicalNetlist(netlist,catalog);
  project.components=project.components.map(c=>{
    if(!localThtReferences.has(c.lcsc))return c;
    const {lcsc,...rest}=c;
    return {...rest,localPartId:lcsc.slice("@local-tht/".length)};
  });
  return openLocalThtCommonReviewDocument(base,{...document,
    project:{...project,schemaVersion:3,routes:[]}});
}


// Separate review CSVs, not JLCPCB upload files. The anchor is the model
// footprint datum, not an authenticated pick-and-place centroid.
function reviewCsv(rows){
  const field=v=>{
    let s=String(v??"");
    if(typeof v==="string"&&/^[\s\uFEFF]*[=+\-@]/u.test(s))s="'"+s;
    return '"'+s.replace(/"/g,'""')+'"';
  };
  return rows.map(row=>row.map(field).join(",")).join("\r\n")+"\r\n";
}
export function exportLocalThtAssemblyReview(base,source){
  const {document,projection}=localThtCommonContext(base,source);
  if(!document.project.components.length)fail("assembly review requires placed components");
  const identities=new Map(document.project.components.map(c=>[c.ref,c]));
  const scope="DO_NOT_ORDER_REFERENCE_ONLY";
  const parts=[["Review scope","Designator","Identity type","Local part ID","Catalog LCSC (unverified)","Manufacturer part","Package","Mount","Reference URL","Drawing","Datum"]];
  const placement=[["Review scope","Designator","Model anchor X (mm)","Model anchor Y (mm)","Model rotation (deg)","Board side","Coordinate basis","Reference datum"]];
  for(const {ref,reference,pcb} of projection.doc.components){
    const c=identities.get(ref),local=Object.hasOwn(c,"localPartId");
    parts.push([scope,ref,local?"local":"catalog",local?c.localPartId:"",local?"":c.lcsc,
      reference.manufacturerPart,reference.package,["pcbwb-round-tht-reference","pcbwb-shaped-tht-reference"].includes(reference.format)?"THT":"SMD",
      reference.source,reference.drawing,reference.datum]);
    placement.push([scope,ref,pcb.x,pcb.y,pcb.rotation,"Top","Board center; Y up; model datum, not centroid",reference.datum]);
  }
  return {format:"pcbwb-local-tht-assembly-review",version:1,orderReady:false,
    supplierAuthenticated:false,centroidVerified:false,rotationVerified:false,independentDrcVerified:false,
    partsCsv:reviewCsv(parts),placementCsv:reviewCsv(placement)};
}
