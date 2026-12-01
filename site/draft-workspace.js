import {validateProject,canDraftRoute} from "./project-model.js";
const FORMAT="pcbwb-draft-workspace";
export function workspaceDocument(project,evidence){
  return evidence.length ? {format:FORMAT,version:1,project,evidence} : project;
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
    if(!item||typeof item!=="object"||Array.isArray(item)||Object.keys(item).sort().join(",")!=="candidate,request")
      throw Error("Invalid draft evidence pair");
    catalog=importer(catalog,item.request,item.candidate);
    if(canDraftRoute(catalog.parts.at(-1)))throw Error("Local draft cannot acquire routing qualification");
  }
  return {project:validateProject(data.project,catalog),catalog,evidence:data.evidence};
}
export function workspaceFootprints(base,evidence){
  if(!base||!evidence.length)return base;
  const excluded=new Set(evidence.map(e=>e.candidate.lcsc));
  return {...base,parts:Object.fromEntries(Object.entries(base.parts).filter(([id])=>!excluded.has(id)))};
}
