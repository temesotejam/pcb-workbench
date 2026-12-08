// Pure validation and one-way conversion shared by both browser editors.
import {designPartSpec,canDraftRoute,validateDetachedSideProject,importLogicalNetlist,applyDetachedSideTransaction} from "./project-model.js";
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

// The AI edit candidate uses exactly the same model and physical preview gate as
// individual detached editor operations. No storage, server request or approval.
export function prepareDetachedTransaction(project,input,catalog,footprints){
  if(typeof input!=="string"||input.length>2000000)throw Error("編集JSONは200万文字以下にしてください");
  const transaction=JSON.parse(input);
  if(!transaction||Object.keys(transaction).some(k=>!["version","baseProject","edits"].includes(k)))
    throw Error("未対応の一括編集フィールド");
  const next=applyDetachedSideTransaction(project,transaction,catalog);
  detachedSideGeometry(next,catalog,footprints);
  if(JSON.stringify(next)===JSON.stringify(project))throw Error("設計に変更がありません");
  const preview=JSON.stringify(next,null,2);
  if(preview.length>4000000)throw Error("編集結果は400万文字以下にしてください");
  return {project:next,preview,count:transaction.edits.length};
}
