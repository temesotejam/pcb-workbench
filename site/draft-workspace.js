import {validateProject,canDraftRoute,designPartSpec,withLocalDraftRoutes} from "./project-model.js";
import {completePinPads} from "./footprint-preview.js";
import {routeCopper} from "./route-geometry.js";
const FORMAT="pcbwb-draft-workspace";
export function workspaceDocument(project,evidence){
  return evidence.length ? {format:FORMAT,version:1,project,evidence} : project;
}
// Imported geometry is untrusted reference data, even if its source label matches.
export function validateDraftPreview(raw,part){
  const fail=()=>{throw Error("Invalid reference-only draft footprint")};
  const keys="format,geometryReviewed,lcsc,manufacturerPart,orderReady,package,pads,pinCount,previewPads,scope,source,version";
  if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).sort().join(",")!==keys||
     raw.format!=="pcbwb-draft-footprint-preview"||raw.version!==1||raw.scope!=="reference-only"||
     raw.source!=="exact LCSC footprint resolver"||raw.orderReady!==false||raw.geometryReviewed!==false||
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
  return raw;
}
export function attachDraftPreview(evidence,raw,editable=false,project=null){
  const item=evidence.find(e=>e.candidate.lcsc===raw?.lcsc);
  if(!item)throw Error("Footprint must belong to a local draft");
  validateDraftPreview(raw,item.candidate);
  if(project?.routes?.some(t=>[t.from,t.to].some(p=>project.components.some(c=>c.ref===p.ref&&c.lcsc===raw.lcsc)))&&
     (!editable||JSON.stringify(item.preview)!==JSON.stringify(raw)))throw Error("Delete attached routes before changing the local footprint");
  return evidence.map(e=>{if(e!==item)return e;const {editableDraft,...rest}=e;return {...rest,preview:raw,...(editable?{editableDraft:true}:{})}});
}
// Re-derive local parts from bounded evidence; never trust an imported catalog.
export function resolveWorkspace(base,data,importer){
  if(data?.format!==FORMAT) return {project:validateProject(data,base),catalog:base,evidence:[]};
  if(data.version!==1||!Array.isArray(data.evidence)||data.evidence.length<1||data.evidence.length>16||
     Object.keys(data).some(k=>!["format","version","project","evidence"].includes(k)))
    throw Error("Invalid draft workspace");
  if(new TextEncoder().encode(JSON.stringify(data.evidence)).length>512*1024)
    throw Error("Draft workspace evidence exceeds 512 KiB");
  let catalog=base;const editableIds=[];
  for(const item of data.evidence){
    if(!item||typeof item!=="object"||Array.isArray(item)||!["candidate,request","candidate,preview,request","candidate,editableDraft,preview,request"].includes(Object.keys(item).sort().join(",")))
      throw Error("Invalid draft evidence pair");
    catalog=importer(catalog,item.request,item.candidate);
    if(canDraftRoute(catalog.parts.at(-1)))throw Error("Local draft cannot acquire routing qualification");
    if(Object.hasOwn(item,"preview"))validateDraftPreview(item.preview,catalog.parts.at(-1));
    if(Object.hasOwn(item,"editableDraft")){if(item.editableDraft!==true||!item.preview)throw Error("Invalid local draft routing opt-in");editableIds.push(item.candidate.lcsc)}
  }
  if(editableIds.length)catalog=withLocalDraftRoutes(catalog,editableIds);
  const project=validateProject(data.project,catalog);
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
// workspaceFootprints or the editable project. Registered pads must already
// be eligible for draft routing; local pads remain explicitly reference-only.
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
      if(baseFootprints?.version!==1||!canDraftRoute(part)||
         entry?.source!=="exact LCSC footprint resolver"||
         !completePinPads(entry.pads,designPartSpec(part).pins))
        throw Error("Reference routing: missing eligible registered footprint: "+c.ref);
      parts[c.lcsc]={pads:entry.pads};
      registeredCount++;
    }
  }
  if(!localCount&&evidence.length)throw Error("Reference routing: at least one local component is required");
  return {parts,registeredCount,localCount};
}
