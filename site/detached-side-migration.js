// Pure validation and one-way conversion shared by both browser editors.
import {designPartSpec,canDraftRoute,validateDetachedSideProject,importLogicalNetlist} from "./project-model.js";
import {upgradeFourLayerProject} from "./native-four-layer.js";
import {completePinPads,placedPadGeometry} from "./footprint-preview.js";
import {routeCopper} from "./route-geometry.js";

export function detachedSideGeometry(project,catalog,footprints){
  validateDetachedSideProject(project,catalog);
  if(project.components.length>100||project.nets.length>200)throw Error("最大100部品・200ネット");
  if((project.routes??[]).reduce((n,r)=>n+r.waypoints.length+1,0)>5000)throw Error("配線表示上限");
  const pads=[];
  for(const c of project.components){
    const part=catalog.parts.find(p=>p.lcsc===c.lcsc),spec=designPartSpec(part);
    const exact=canDraftRoute(part)&&completePinPads(footprints?.parts?.[c.lcsc]?.pads,spec.pins);
    if(!exact)throw Error("実パッド未対応: "+c.ref);
    for(const p of exact)pads.push({...p,...placedPadGeometry(c.pcb,p),ref:c.ref});
  }
  const routes=(project.routes??[]).map(r=>({id:r.id,net:r.net,...routeCopper(project,footprints,r,{allowBottom:true})}));
  return {pads,routes,zones:(project.zones??[]).map(z=>({...z,bounds:{...z.bounds}}))};
}

// Explicit one-way copy; never flatten evidence-bearing workspaces or unsupported artwork.
export function migrateLegacySideProject(source,catalog,footprints){
  const allowed=new Set(["schemaVersion","name","board","components","nets","routes","zones","silkscreen","silkLabels"]);
  if(source?.schemaVersion!==1||Object.keys(source).some(k=>!allowed.has(k)))
    throw Error("登録部品のみの通常2層設計JSON（schemaVersion 1）が必要です");
  if(source.silkscreen?.length||source.silkLabels?.length)
    throw Error("シルク付き設計の移行は未対応です");
  const next=upgradeFourLayerProject(source,catalog);
  detachedSideGeometry(next,catalog,footprints);
  return next;
}


// Explicit connectivity-only import; existing project and library remain untouched.
export function importDetachedLogicalNetlist(source,catalog,footprints){
  if(source?.components?.length>100||source?.nets?.length>200)throw Error("最大100部品・200ネット");
  const next=upgradeFourLayerProject(importLogicalNetlist(source,catalog),catalog);
  detachedSideGeometry(next,catalog,footprints);
  return next;
}
