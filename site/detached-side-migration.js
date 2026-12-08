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

// Compare the validated before/after snapshots, not the requested operation list.
export function summarizeDetachedChanges(before,after){
  const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const compare=(a,b,key)=>{
    const old=new Map((a??[]).map(v=>[v[key],v])),next=new Map((b??[]).map(v=>[v[key],v]));
    return {added:[...next.keys()].filter(k=>!old.has(k)),
      removed:[...old.keys()].filter(k=>!next.has(k)),
      changed:[...next.keys()].filter(k=>old.has(k)&&!equal(old.get(k),next.get(k)))};
  };
  const pinNets=p=>p.nets.map(n=>({name:n.name,pins:n.pins.map(q=>q.ref+":"+q.pin).sort()}));
  const drawing=p=>p.nets.flatMap(n=>n.schematicWires?.length||n.schematicJunctions?.length||n.schematicLabels?.length?
    [{name:n.name,wires:n.schematicWires??[],junctions:n.schematicJunctions??[],labels:n.schematicLabels??[]}]:[]);
  const vias=p=>(p.routes??[]).reduce((n,r)=>n+r.waypoints.filter(w=>w.via!==undefined).length,0);
  return {nameChanged:before.name!==after.name,boardChanged:!equal(before.board,after.board),
    components:compare(before.components,after.components,"ref"),
    nets:compare(pinNets(before),pinNets(after),"name"),
    schematic:compare(drawing(before),drawing(after),"name"),
    routes:compare(before.routes,after.routes,"id"),
    zones:compare(before.zones,after.zones,"id"),
    silkscreen:compare(before.silkscreen,after.silkscreen,"id"),
    silkLabels:compare(before.silkLabels,after.silkLabels,"id"),
    vias:{before:vias(before),after:vias(after)}};
}

// Bounded human-readable view; the full candidate JSON remains available.
export function formatDetachedChanges(s){
  const lines=[];
  if(s.nameChanged)lines.push("設計名: 変更");
  if(s.boardChanged)lines.push("基板寸法・設定: 変更");
  const display=ids=>ids.length?ids.slice(0,12).join(", ")+(ids.length>12?" … 他"+(ids.length-12)+"件":""):"—";
  for(const [key,label] of [["components","部品"],["nets","論理ネット"],["schematic","回路図配線・ラベル"],["routes","PCB配線"],["zones","銅箔"],["silkscreen","シルク線"],["silkLabels","シルクラベル"]]){
    const {added,removed,changed}=s[key];
    if(added.length||removed.length||changed.length)
      lines.push(label+": 追加 "+added.length+" ["+display(added)+"] / 削除 "+removed.length+" ["+display(removed)+"] / 変更 "+changed.length+" ["+display(changed)+"]");
  }
  if(s.vias.before!==s.vias.after)lines.push("ビア数: "+s.vias.before+" → "+s.vias.after);
  return lines.join("\n")||"分類対象の変更なし（設計JSONを確認してください）";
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
  return {project:next,preview,count:transaction.edits.length,summary:summarizeDetachedChanges(project,next)};
}
