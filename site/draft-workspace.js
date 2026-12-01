import {validateProject,canDraftRoute} from "./project-model.js";
import {completePinPads} from "./footprint-preview.js";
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
export function attachDraftPreview(evidence,raw){
  const item=evidence.find(e=>e.candidate.lcsc===raw?.lcsc);
  if(!item)throw Error("Footprint must belong to a local draft");
  validateDraftPreview(raw,item.candidate);
  return evidence.map(e=>e===item?{...e,preview:raw}:e);
}
// Re-derive local parts from bounded evidence; never trust an imported catalog.
export function resolveWorkspace(base,data,importer){
  if(data?.format!==FORMAT) return {project:validateProject(data,base),catalog:base,evidence:[]};
  if(data.version!==1||!Array.isArray(data.evidence)||data.evidence.length<1||data.evidence.length>16||
     Object.keys(data).some(k=>!["format","version","project","evidence"].includes(k)))
    throw Error("Invalid draft workspace");
  if(new TextEncoder().encode(JSON.stringify(data.evidence)).length>512*1024)
    throw Error("Draft workspace evidence exceeds 512 KiB");
  let catalog=base;
  for(const item of data.evidence){
    if(!item||typeof item!=="object"||Array.isArray(item)||!["candidate,request","candidate,preview,request"].includes(Object.keys(item).sort().join(",")))
      throw Error("Invalid draft evidence pair");
    catalog=importer(catalog,item.request,item.candidate);
    if(canDraftRoute(catalog.parts.at(-1)))throw Error("Local draft cannot acquire routing qualification");
    if(Object.hasOwn(item,"preview"))validateDraftPreview(item.preview,catalog.parts.at(-1));
  }
  return {project:validateProject(data.project,catalog),catalog,evidence:data.evidence};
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
