import {validateProject,canDraftRoute,designPartSpec,withLocalDraftRoutes} from "./project-model.js";
import {completePinPads,padObstacle,placedPadGeometry} from "./footprint-preview.js";
import {documentedPinFunctions,qualifiedManualDraftPart} from "./pin-functions.js";
import {routeCopper,routeEndpoint} from "./route-geometry.js";
import {createIndependentFootprintCandidate} from "./independent-footprint.js";
const FORMAT="pcbwb-draft-workspace";
export function workspaceDocument(project,evidence){
  return evidence.length ? {format:FORMAT,version:1,project,evidence} : project;
}
// Distinct, reproducible manufacturer-reference copper; never an LCSC
// download, authenticated source or authenticated assembly datum.
export const INDEPENDENT_PREVIEW_SOURCE="independent manufacturer reference (review only)";
function independentPreview(reference,part){
  const c=createIndependentFootprintCandidate(reference);
  if(!part||c.lcsc!==part.lcsc||c.manufacturerPart!==part.manufacturerPart||
     c.package!==part.package||c.pads.length!==part.pinCount)
    throw Error("Independent reference identity or pin count mismatch");
  return {format:"pcbwb-draft-footprint-preview",version:1,scope:"reference-only",
    source:INDEPENDENT_PREVIEW_SOURCE,geometryReviewed:false,orderReady:false,
    lcsc:c.lcsc,manufacturerPart:c.manufacturerPart,package:c.package,pinCount:c.pads.length,
    pads:[],previewPads:c.pads,independentReference:JSON.parse(JSON.stringify(reference))};
}
// Explicit design-local part: bind the search observation and reviewed identity
// using the existing catalog importer, then normalize independent numbered pads.
// No global catalog writes, live stock, physical qualification or approval.
export function createLocalIndependentDraftEvidence(catalog,request,candidate,reference,importer){
  if(typeof importer!=="function")throw Error("Explicit local part importer required");
  const derived=importer(catalog,request,candidate).parts.at(-1);
  if(derived?.assembly!=="smd"||derived.designOnly!==true||canDraftRoute(derived))
    throw Error("Local independent part requires an unqualified numbered SMD identity");
  const preview=validateDraftPreview(independentPreview(reference,derived),derived);
  return JSON.parse(JSON.stringify({request,candidate,preview,editableDraft:true}));
}
// Imported geometry is untrusted reference data, even if its source label matches.
export function validateDraftPreview(raw,part){
  const fail=()=>{throw Error("Invalid reference-only draft footprint")};
  const independent=raw?.source===INDEPENDENT_PREVIEW_SOURCE;
  const keys="format,geometryReviewed,"+(independent?"independentReference,":"")+"lcsc,manufacturerPart,orderReady,package,pads,pinCount,previewPads,scope,source,version";
  if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).sort().join(",")!==keys||
     raw.format!=="pcbwb-draft-footprint-preview"||raw.version!==1||raw.scope!=="reference-only"||
     (!independent&&raw.source!=="exact LCSC footprint resolver")||raw.orderReady!==false||raw.geometryReviewed!==false||
     !Array.isArray(raw.pads)||raw.pads.length!==0||!part||raw.lcsc!==part.lcsc||
     raw.manufacturerPart!==part.manufacturerPart||raw.package!==part.package||raw.pinCount!==part.pinCount||
     !Number.isInteger(part.pinCount)||part.pinCount<2||part.pinCount>16)fail();
  const pins=Array.from({length:part.pinCount},(_,i)=>String(i+1));
  if(!completePinPads(raw.previewPads,pins,true))fail();
  for(const p of raw.previewPads){
    const allowed=["pin","x","y","shape","rotation",...(p.shape==="circle"?["radius"]:p.shape==="pill"?["width","height","radius"]:["width","height"])];
    if(Object.keys(p).length!==allowed.length||Object.keys(p).some(k=>!allowed.includes(k))||
       Math.abs(p.x)>100||Math.abs(p.y)>100||Math.abs(p.rotation)>3600||
       [p.width,p.height,p.radius].some(v=>v!==undefined&&v>100))fail();
  }
  if(independent){
    const expected=independentPreview(raw.independentReference,part);
    if(JSON.stringify(raw.previewPads)!==JSON.stringify(expected.previewPads))fail();
  }
  return raw;
}
export function attachDraftPreview(evidence,raw,editable=false,project=null){
  const item=evidence.find(e=>e.candidate.lcsc===raw?.lcsc);
  if(!item)throw Error("Footprint must belong to a local draft");
  if(item.registeredDraft===true)throw Error("Registered draft geometry is frozen; create a new workspace to replace it");
  if(raw?.source===INDEPENDENT_PREVIEW_SOURCE)throw Error("Use explicit registered independent reference selection");
  validateDraftPreview(raw,item.candidate);
  if(project?.routes?.some(t=>[t.from,t.to].some(p=>project.components.some(c=>c.ref===p.ref&&c.lcsc===raw.lcsc)))&&
     (!editable||JSON.stringify(item.preview)!==JSON.stringify(raw)))throw Error("Delete attached routes before changing the local footprint");
  return evidence.map(e=>{if(e!==item)return e;const {editableDraft,...rest}=e;return {...rest,preview:raw,...(editable?{editableDraft:true}:{})}});
}
// Explicit registered preview opt-in. This is a frozen, untrusted workspace
// snapshot, not a catalog promotion, search observation or manufacturing proof.
function registeredDraftIdentity(part,independent=false){
  const spec=designPartSpec(part);
  // Legacy passive catalog records have implicit pins 1/2. Only an explicit
  // independent reference may freeze their geometry; never opt them into
  // the supplier-preview path or change the production footprint map.
  if(independent&&spec&&!spec.designOnly&&["resistor","capacitor"].includes(part.kind)&&
     part.assembly==="smd"&&part.footprint==="jlcpcb:"+part.lcsc&&part.geometryReviewed===false&&
     (part.pinCount===undefined||part.pinCount===2))
    return {lcsc:part.lcsc,manufacturer:part.manufacturer,manufacturerPart:part.manufacturerPart,
      package:part.package,pinCount:2,kind:part.kind,pins:null};
  // An already routable numbered SMD may explicitly select independent review geometry.
  // The supplier-preview path remains restricted; independent geometry never promotes fabrication.
  if(!spec?.designOnly||(!independent&&canDraftRoute(part))||(independent&&part.geometryReviewed!==false)||part.assembly!=="smd"||
     part.footprint!=="jlcpcb:"+part.lcsc||!documentedPinFunctions(part))
    throw Error("Registered part is not eligible for reference draft editing");
  return {lcsc:part.lcsc,manufacturer:part.manufacturer,manufacturerPart:part.manufacturerPart,
    package:part.package,pinCount:part.pinCount,kind:part.kind,pins:documentedPinFunctions(part)};
}
export function enableRegisteredDraft(base,project,evidence,baseFootprints,id){
  const part=base.parts.find(p=>p.lcsc===id);
  const candidate=registeredDraftIdentity(part);
  if(!project.components.some(c=>c.lcsc===id)||evidence.some(e=>e.candidate.lcsc===id))
    throw Error("Select a placed registered reference-only part not already enabled");
  if(evidence.length>=16)throw Error("Draft workspace evidence limit");
  const entry=baseFootprints?.parts?.[id];
  if(baseFootprints?.version!==1||entry?.source!=="exact LCSC footprint resolver"||
     entry.geometryReviewed!==false||!Array.isArray(entry.pads)||entry.pads.length)
    throw Error("Registered reference footprint unavailable");
  const preview={format:"pcbwb-draft-footprint-preview",version:1,scope:"reference-only",
    source:entry.source,geometryReviewed:false,orderReady:false,lcsc:id,
    manufacturerPart:part.manufacturerPart,package:part.package,pinCount:part.pinCount,
    pads:[],previewPads:entry.previewPads};
  validateDraftPreview(preview,part);
  return [...evidence,{candidate,editableDraft:true,registeredDraft:true,preview:JSON.parse(JSON.stringify(preview))}];
}

// Explicit selection for all placed instances of one registered part.
 // Existing copper, including unrelated routes/zones, may depend on obstacles.
export function enableIndependentRegisteredDraft(base,project,evidence,reference){
  return selectIndependentRegisteredDraft(base,project,evidence,reference,false);
}
function selectIndependentRegisteredDraft(base,project,evidence,reference,unusedOnly){
  const part=base.parts.find(p=>p.lcsc===reference?.lcsc);
  if(!part)throw Error("Independent reference requires a registered part");
  const candidate=registeredDraftIdentity(part,true);
  const placed=project.components.some(c=>c.lcsc===part.lcsc);
  if((unusedOnly?placed:!placed)||evidence.some(e=>e.candidate.lcsc===part.lcsc))
    throw Error(unusedOnly?"Select an unused registered reference not already enabled":"Select a placed registered reference-only part not already enabled");
  if(evidence.length>=16)throw Error("Draft workspace evidence limit");
  if(!unusedOnly&&(project.routes?.length||project.zones?.length))throw Error("Independent reference requires a copper-free workspace");
  const preview=validateDraftPreview(independentPreview(reference,candidate),candidate);
  return [...evidence,{candidate,editableDraft:true,registeredDraft:true,preview}];
}

// Select one or more independent references atomically; no partial evidence
// escapes if any identity, geometry or existing copper fails validation.
export function enableIndependentRegisteredDraftBatch(base,project,evidence,references){
  return selectIndependentRegisteredDraftBatch(base,project,evidence,references,false);
}
// Offline request for exact manufacturer geometry. No invented dimensions or source.
// Deliberately incomplete; existing independent admission rejects it until filled.
export function unusedIndependentReferenceTemplate(base,project,evidence,id){
  const part=base.parts.find(p=>p.lcsc===id);
  if(!part||evidence.length>=16||evidence.some(e=>e.candidate.lcsc===id)||project.components.some(c=>c.lcsc===id))
    throw Error("Select an unused registered reference not already enabled");
  const identity=registeredDraftIdentity(part,true);
  return {format:"pcbwb-exact-footprint-reference",version:1,units:"mm",lcsc:id,
    manufacturerPart:identity.manufacturerPart,package:identity.package,source:"",drawing:"",datum:"",
    pads:Array.from({length:identity.pinCount},(_,i)=>({pin:String(i+1),x:null,y:null,width:null,height:null,shape:"rect",rotation:null}))};
}
export function unusedIndependentReferenceChoices(base,project,evidence){
  return base.parts.flatMap(part=>{
    try{return [unusedIndependentReferenceTemplate(base,project,evidence,part.lcsc)];}
    catch{return [];}
  });
}
// Only reserve unused evidence; actual placement is a separate edit.
export function enableUnusedIndependentRegisteredDraftBatch(base,project,evidence,references){
  return selectIndependentRegisteredDraftBatch(base,project,evidence,references,true);
}
function selectIndependentRegisteredDraftBatch(base,project,evidence,references,unusedOnly){
  if(!Array.isArray(references)||references.length<1||references.length>16||
     references.length+evidence.length>16||
     new Set(references.map(r=>r?.lcsc)).size!==references.length)
    throw Error("Independent reference batch requires 1–16 unique parts within the evidence limit");
  return references.reduce((next,reference)=>selectIndependentRegisteredDraft(base,project,next,reference,unusedOnly),evidence);
}

// Explicit multi-part opt-in: all requested IDs must pass the same single-part gate.
// A failure never mutates the original evidence or partially commits the workspace.
export function enableRegisteredDraftBatch(base,project,evidence,baseFootprints,ids){
  if(!Array.isArray(ids)||!ids.length||ids.length>16||ids.some(id=>typeof id!=="string")||new Set(ids).size!==ids.length)
    throw Error("Select unique registered draft part IDs");
  let next=evidence;
  for(const id of ids)next=enableRegisteredDraft(base,project,next,baseFootprints,id);
  return next;
}

// Read-only picker: the same eligibility and exact geometry checks used by
// explicit enablement decide whether a placed registered part can be selected.
// Never mutate the current workspace or grant a capability from a UI label.
export function registeredDraftChoices(base,project,evidence,baseFootprints){
  const refs=new Map();
  for(const c of project.components){
    if(!refs.has(c.lcsc))refs.set(c.lcsc,[]);
    refs.get(c.lcsc).push(c.ref);
  }
  const choices=[];
  for(const part of base.parts){
    if(!refs.has(part.lcsc))continue;
    const active=evidence.some(e=>e.registeredDraft===true&&e.candidate.lcsc===part.lcsc);
    if(!active&&(!designPartSpec(part)?.designOnly||canDraftRoute(part)))continue;
    let status=active?"active":"available",reason=null;
    if(!active){
      try{enableRegisteredDraft(base,project,evidence,baseFootprints,part.lcsc)}
      catch(err){status="blocked";reason=err.message}
    }
    choices.push({lcsc:part.lcsc,manufacturerPart:part.manufacturerPart,refs:refs.get(part.lcsc),status,reason});
  }
  return choices;
}

// Revoke only the registered preview opt-in. Never delete copper implicitly.
export function disableRegisteredDraft(project,evidence,id){
  const item=evidence.find(e=>e.candidate.lcsc===id&&e.registeredDraft===true);
  if(!item)throw Error("No registered draft editing opt-in");
  const refs=new Set(project.components.filter(c=>c.lcsc===id).map(c=>c.ref));
  if(refs.size&&item.preview?.source===INDEPENDENT_PREVIEW_SOURCE&&(project.routes?.length||project.zones?.length))
    throw Error("Delete copper before disabling independent reference geometry");
  if(project.routes?.some(t=>refs.has(t.from.ref)||refs.has(t.to.ref)))
    throw Error("Delete attached routes before disabling registered draft editing");
  if(refs.size&&project.zones?.length)
    throw Error("Delete copper zones before disabling registered draft editing");
  return evidence.filter(e=>e!==item);
}

// Registered reference snapshots can outlive their last placed component.
// Keep them until an explicit cleanup; never discard historical local imports.
export function unusedRegisteredDraftIds(project,evidence){
  const placed=new Set(project.components.map(c=>c.lcsc));
  return evidence.filter(e=>e.registeredDraft===true&&!placed.has(e.candidate.lcsc)).map(e=>e.candidate.lcsc);
}
export function pruneUnusedRegisteredDrafts(project,evidence,ids){
  const unused=unusedRegisteredDraftIds(project,evidence);
  if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||
     ids.some(id=>!unused.includes(id)))
    throw Error("Select only unused registered reference snapshots");
  let next=evidence;
  for(const id of ids)next=disableRegisteredDraft(project,next,id);
  return next;
}

// Re-derive local parts from bounded evidence; never trust an imported catalog.
export function resolveWorkspace(base,data,importer,allowFourLayer=false,{allowIndependentLocal=false}={}){
  if(data?.format!==FORMAT) return {project:validateProject(data,base,allowFourLayer),catalog:base,evidence:[]};
  if(data.version!==1||!Array.isArray(data.evidence)||data.evidence.length<1||data.evidence.length>16||
     Object.keys(data).some(k=>!["format","version","project","evidence"].includes(k)))
    throw Error("Invalid draft workspace");
  if(new TextEncoder().encode(JSON.stringify(data.evidence)).length>512*1024)
    throw Error("Draft workspace evidence exceeds 512 KiB");
  let catalog=base;const editableIds=[],seen=new Set();
  for(const item of data.evidence){
    if(!item||typeof item!=="object"||Array.isArray(item))throw Error("Invalid draft evidence pair");
    const id=item.candidate?.lcsc;
    if(seen.has(id))throw Error("duplicate draft evidence");
    seen.add(id);
    if(item.registeredDraft===true){
      if(Object.keys(item).sort().join(",")!=="candidate,editableDraft,preview,registeredDraft"||item.editableDraft!==true)throw Error("Invalid registered draft evidence");
      const part=base.parts.find(p=>p.lcsc===id);
      const identity=registeredDraftIdentity(part,item.preview?.source===INDEPENDENT_PREVIEW_SOURCE);
      if(JSON.stringify(item.candidate)!==JSON.stringify(identity))throw Error("Registered draft identity changed");
      validateDraftPreview(item.preview,identity);
      editableIds.push(id);
      continue;
    }
    if(!["candidate,request","candidate,preview,request","candidate,editableDraft,preview,request"].includes(Object.keys(item).sort().join(",")))
      throw Error("Invalid draft evidence pair");
    catalog=importer(catalog,item.request,item.candidate);
    if(canDraftRoute(catalog.parts.at(-1)))throw Error("Local draft cannot acquire routing qualification");
    if(Object.hasOwn(item,"preview")){
      if(item.preview?.source===INDEPENDENT_PREVIEW_SOURCE&&
         (!allowIndependentLocal||item.editableDraft!==true||catalog.parts.at(-1)?.assembly!=="smd"||
          catalog.parts.at(-1)?.designOnly!==true))
        throw Error("Independent reference requires registered draft evidence or explicit local review admission");
      validateDraftPreview(item.preview,catalog.parts.at(-1));
    }
    if(Object.hasOwn(item,"editableDraft")){if(item.editableDraft!==true||!item.preview)throw Error("Invalid local draft routing opt-in");editableIds.push(item.candidate.lcsc)}
  }
  if(editableIds.length)catalog=withLocalDraftRoutes(catalog,editableIds);
  const project=validateProject(data.project,catalog,allowFourLayer);
  // Validate local-only routes on load; mixed geometry is checked by the editor
  // with its separate registered footprint snapshot.
  const localGeometry=workspaceEditingFootprints(null,data.evidence);
  for(const t of project.routes??[])if([t.from,t.to].every(p=>editableIds.includes(project.components.find(c=>c.ref===p.ref).lcsc)))routeCopper(project,localGeometry,t);
  return {project,catalog,evidence:data.evidence};
}
export function workspaceFootprints(base,evidence){
  if(!evidence.length)return base;
  if(!base&&!evidence.some(e=>Object.hasOwn(e,"preview")))return base;
  const excluded=new Set(evidence.map(e=>e.candidate.lcsc));
  const parts=Object.fromEntries(Object.entries(base?.parts??{}).filter(([id])=>!excluded.has(id)));
  for(const item of evidence)if(Object.hasOwn(item,"preview")){
    const raw=validateDraftPreview(item.preview,item.candidate);
    parts[raw.lcsc]={pads:[],previewPads:raw.previewPads};
  }
  return {...(base??{version:1}),parts};
}


// Editor-only projection; never use this map for fabrication or qualification.
export function workspaceEditingFootprints(base,evidence){
  const fp=workspaceFootprints(base,evidence);
  if(!evidence.some(e=>e.editableDraft===true))return fp;
  const parts={...fp.parts};
  for(const item of evidence)if(item.editableDraft===true){
    const raw=validateDraftPreview(item.preview,item.candidate);
    parts[raw.lcsc]={pads:raw.previewPads,previewPads:raw.previewPads,localDraftOnly:true};
  }
  return {...fp,parts};
}

// Ephemeral geometry for detached routing only; never feed this map back to
// workspaceFootprints or the editable project. A documented registered part
// may also use complete reference-only geometry, without gaining route-edit
// or fabrication eligibility. Missing or ambiguous pads still fail closed.
export function referenceRouteFootprints(base,project,evidence,baseFootprints){
  const local=new Map(evidence.map(e=>[e.candidate.lcsc,e]));
  const parts=Object.create(null);
  let localCount=0,registeredCount=0;
  for(const c of project.components){
    const item=local.get(c.lcsc);
    if(item){
      if(!item.preview)throw Error("Reference routing: missing local reference footprint: "+c.ref);
      parts[c.lcsc]={pads:validateDraftPreview(item.preview,item.candidate).previewPads};
      localCount++;
    }else{
      const part=base.parts.find(p=>p.lcsc===c.lcsc);
      const entry=baseFootprints?.parts?.[c.lcsc];
      const spec=designPartSpec(part);
      const fail=()=>{throw Error("Reference routing: missing eligible registered footprint: "+c.ref)};
      if(baseFootprints?.version!==1||entry?.source!=="exact LCSC footprint resolver"||!spec)fail();
      if(canDraftRoute(part)){
        if(!completePinPads(entry.pads,spec.pins))fail();
        parts[c.lcsc]={pads:entry.pads};
      }else{
        // Only exact documented numbered SMD parts with a complete preview
        // are admitted to this detached projection. Never fall back from a
        // malformed routable footprint, or accept a claimed promoted pad set.
        if(!spec.designOnly||part.assembly!=="smd"||part.footprint!=="jlcpcb:"+part.lcsc||
           !documentedPinFunctions(part)||entry.geometryReviewed!==false||
           !Array.isArray(entry.pads)||entry.pads.length!==0)fail();
        const preview={format:"pcbwb-draft-footprint-preview",version:1,
          lcsc:part.lcsc,manufacturerPart:part.manufacturerPart,package:part.package,
          pinCount:part.pinCount,source:entry.source,scope:"reference-only",
          geometryReviewed:false,orderReady:false,pads:[],previewPads:entry.previewPads};
        parts[c.lcsc]={pads:validateDraftPreview(preview,part).previewPads};
      }
      registeredCount++;
    }
  }
  // Unused registered opt-ins are frozen, already validated snapshots. They
  // may be retained for later placement without becoming routing obstacles.
  // Preserve the historical local-import requirement for other evidence.
  if(!localCount&&evidence.some(e=>e.registeredDraft!==true))
    throw Error("Reference routing: at least one local component is required");
  return {parts,registeredCount,localCount};
}

// Per-component geometry readiness, using the same projection as the CLI.
// This is not a guarantee that a complete route exists.
export function referenceRouteReadiness(base,project,evidence,baseFootprints){
  const ready=[],blocked=[];
  for(const c of project.components){
    try{
      referenceRouteFootprints(base,{components:[c]},evidence.filter(e=>e.candidate.lcsc===c.lcsc),baseFootprints);
      ready.push(c.ref);
    }catch{blocked.push(c.ref)}
  }
  return {ready,blocked};
}

// Only historical local evidence can require migration. A registered draft
// is an ordinary portable workspace, not an old local catalog collision.
export function needsRegisteredWorkspaceMigration(base,data){
  return data?.format===FORMAT&&Array.isArray(data.evidence)&&
    data.evidence.some(item=>item&&typeof item==="object"&&!Object.hasOwn(item,"registeredDraft")&&
      base.parts.some(part=>part.lcsc===item.candidate?.lcsc));
}

// Explicit file-import migration, not startup recovery or manufacturing approval.
// The published registered footprint snapshot must match the old local pad datum
// exactly. All evidence must migrate together; never silently discard unknown parts.
export function migrateRegisteredWorkspace(base,doc,importer,baseFootprints){
  const fail=m=>{throw Error("Workspace migration: "+m)};
  if(base?.version!==1||!Array.isArray(base.parts)||doc?.format!==FORMAT||doc.version!==1||
     Object.keys(doc).sort().join(",")!=="evidence,format,project,version"||
     !Array.isArray(doc.evidence)||doc.evidence.length<1||doc.evidence.length>16)
    fail("invalid workspace");
  if(new TextEncoder().encode(JSON.stringify(doc.evidence)).length>512*1024)fail("evidence limit");
  if(baseFootprints?.version!==1||!baseFootprints.parts)fail("registered footprint snapshot unavailable");
  const p=validateProject(doc.project,base);
  const byRef=new Map(p.components.map(c=>[c.ref,c.lcsc])), seen=new Set();
  const canonical=pads=>JSON.stringify(pads.slice().sort((a,b)=>Number(a.pin)-Number(b.pin)).map(q=>
    [q.pin,q.x,q.y,q.shape,q.rotation,q.width??null,q.height??null,q.radius??null]));
  for(const item of doc.evidence){
    const keys=Object.keys(item??{}).sort().join(",");
    if(!["candidate,preview,request","candidate,editableDraft,preview,request"].includes(keys)||
       (Object.hasOwn(item,"editableDraft")&&item.editableDraft!==true))fail("reference footprint evidence required");
    const id=item.candidate?.lcsc;
    if(seen.has(id))fail("duplicate evidence: "+id);
    seen.add(id);
    const registered=base.parts.filter(part=>part.lcsc===id);
    if(registered.length!==1||!qualifiedManualDraftPart(registered[0]))fail("no qualified registered candidate: "+id);
    const part=registered[0],derived=importer({version:1,parts:[]},item.request,item.candidate).parts[0];
    if(!["lcsc","manufacturer","manufacturerPart","package","kind","pinCount","value"].every(k=>part[k]===derived[k])||
       JSON.stringify(documentedPinFunctions(part))!==JSON.stringify(documentedPinFunctions(derived)))
      fail("registered identity or pinout mismatch: "+id);
    if(item.preview?.source===INDEPENDENT_PREVIEW_SOURCE)fail("independent reference cannot migrate to supplier geometry");
    const preview=validateDraftPreview(item.preview,derived),entry=baseFootprints.parts[id];
    if(entry?.source!=="exact LCSC footprint resolver"||!completePinPads(entry.pads,designPartSpec(part).pins)||
       canonical(entry.pads)!==canonical(preview.previewPads))fail("registered footprint differs from saved geometry: "+id);
    if((p.routes??[]).some(t=>[t.from,t.to].some(q=>byRef.get(q.ref)===id))&&item.editableDraft!==true)
      fail("saved copper lacks explicit local routing opt-in: "+id);
  }
  // Even incomplete boards may migrate; validate every saved route without
  // regenerating any copper. The original JSON and input objects stay untouched.
  const oldFootprints=workspaceEditingFootprints(baseFootprints,doc.evidence);
  for(const t of p.routes??[]){
    for(const q of [t.from,t.to]){
      const id=byRef.get(q.ref),part=base.parts.find(x=>x.lcsc===id),entry=baseFootprints.parts[id];
      if(entry?.source!=="exact LCSC footprint resolver"||!completePinPads(entry.pads,designPartSpec(part).pins))
        fail("missing registered route endpoint: "+q.ref);
    }
    if(JSON.stringify(routeCopper(p,oldFootprints,t))!==JSON.stringify(routeCopper(p,baseFootprints,t)))
      fail("saved copper changed: "+t.id);
  }
  return {project:JSON.parse(JSON.stringify(p)),catalog:base,evidence:[]};
}

// Pure shared preflight: identical conservative pad envelopes and limits in the browser and solver.
// This is not physical DRC or a guarantee that a route exists.
export function referenceRouteInput(base,project,evidence,baseFootprints,{sideAware=false}={}){
  const fail=m=>{throw Error("Reference routing: "+m)};
  if(project.routes?.length||project.zones?.length)fail("existing copper is unsupported");
  if(project.components.length<2||project.components.length>16||
     project.nets.length<1||project.nets.length>8||project.nets.some(n=>n.pins.length<2||n.pins.length>8)||
     project.nets.reduce((sum,n)=>sum+n.pins.length-1,0)>16)
    fail("requires 2–16 components, 1–8 nets, 2–8 terminals per net and at most 16 branches");
  const {parts,registeredCount,localCount}=referenceRouteFootprints(base,project,evidence,baseFootprints);
  const footprints={parts};
  const pinKey=p=>p.ref+":"+p.pin;
  const owners=new Map(project.nets.flatMap(n=>n.pins.map(p=>[pinKey(p),n.name])));
  const points=new Map(),obstacles=[],boxes=[];
  const clearance=.22,edge=.5;
  for(const c of project.components){
    for(const pad of parts[c.lcsc].pads){
      const pin={ref:c.ref,pin:pad.pin},key=pinKey(pin);
      const point=routeEndpoint(project,footprints,pin,{allowBottom:sideAware});
      const name=owners.get(key);
      const geometry=placedPadGeometry(c.pcb,pad);
      const obstacle=padObstacle(pad,point,geometry.rotation-pad.rotation,name?[name]:[],{allowPill:true});
      obstacle.layers=[geometry.layer];
      // Reject overlapping conservative envelopes and foreign-pad clearances
      // before solving, including unconnected pins. May reject valid rotated pads.
      const t=obstacle.ccwRotationDegrees*Math.PI/180;
      const hx=(Math.abs(Math.cos(t))*obstacle.width+Math.abs(Math.sin(t))*obstacle.height)/2;
      const hy=(Math.abs(Math.sin(t))*obstacle.width+Math.abs(Math.cos(t))*obstacle.height)/2;
      if(Math.abs(point.x)+hx+edge>project.board.width/2||
         Math.abs(point.y)+hy+edge>project.board.height/2)fail("pad outside edge clearance: "+key);
      for(const b of boxes){
        if(b.layer!==geometry.layer)continue;
        const dx=Math.abs(point.x-b.x)-hx-b.hx,dy=Math.abs(point.y-b.y)-hy-b.hy;
        if(dx<=0&&dy<=0)fail("overlapping pad envelopes: "+key+" / "+b.key);
        if((!name||name!==b.name)&&Math.hypot(Math.max(0,dx),Math.max(0,dy))<clearance-1e-9)
          fail("foreign pad clearance: "+key+" / "+b.key);
      }
      boxes.push({...point,hx,hy,key,name,layer:geometry.layer});
      points.set(key,{...point,layer:geometry.layer});
      obstacles.push(obstacle);
    }
  }
  const input={layerCount:2,minTraceWidth:.2,minCopperClearance:clearance,experimentalFastPaths:true,
    bounds:{minX:-project.board.width/2,maxX:project.board.width/2,minY:-project.board.height/2,maxY:project.board.height/2},
    obstacles,connections:project.nets.map(n=>({name:n.name,pointsToConnect:n.pins.map(p=>points.get(pinKey(p)))}))};
  return {input,points,footprints,registeredCount,localCount,clearance,edge};
}
