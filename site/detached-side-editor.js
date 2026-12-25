import {exportDetachedLogicalNetlist,createProject,designPartSpec,canDraftRoute,searchDesignParts,applyDetachedSideEdit,applyDetachedSideTransaction,projectHistory as detachedHistory} from "./project-model.js";
import {requestParts,partReviewRequest} from "./live-part-search.js";
import {inspectDraftClearance,formatSideClearance,inspectDraftViaHoles,formatViaHoles,applyJlcViaReference,inspectDraftTrackWidths,formatTrackWidths,jlcTrackReference} from "./copper-clearance.js";
import {attachGraphicEditor,schematicConnectivityText} from "./editor-graphics.js";
import {createNativeDraftStore,createNativeProjectStore} from "./native-draft-storage.js";
import {detachedSideGeometry,migrateLegacySideProject,importDetachedLogicalNetlist,prepareDetachedTransaction,formatDetachedChanges} from "./detached-side-migration.js";
export {detachedSideGeometry,migrateLegacySideProject} from "./detached-side-migration.js";
import {fourLayerWorkspaceHash,inspectFourLayerBundle,remapFourLayerPaths} from "./four-layer-route.js";
import {savedWorkspaceReviewGeometry} from "./saved-workspace-review.js";
import {completePinPads} from "./footprint-preview.js";
import {routeCopper,routeEndpoint,appendRouteWaypoint,parseNativeWaypoints,formatNativeWaypoints} from "./route-geometry.js";

import {detachedAssemblyReviewTables} from "./assembly-review.js";
import {inspectDetachedRouteCandidate} from "./native-route-candidate.js";

import {PREVIEW_LIMIT,inspectDetachedZonePreview,zoneContourPath} from "./detached-zone-preview.js";

const colors={top:"#cf732c",inner1:"#4ca47d",inner2:"#9c75da",bottom:"#548ae0"};
// Adopt the former reference-only bundle as a separate editable native copy.
export async function migrateFourLayerBundle(bundle,catalog,footprints,crypto=globalThis.crypto){
  if(!bundle?.workspace||bundle.workspace.schemaVersion!==1)
    throw Error("登録部品のみの旧4層参考ワークスペースが必要です");
  const [hash,catHash,fpHash]=await Promise.all([bundle.workspace,catalog,footprints??null].map(v=>fourLayerWorkspaceHash(v,crypto)));
  const {workspace,routeMap}=inspectFourLayerBundle(bundle,hash,catHash,fpHash);
  const next=migrateLegacySideProject(workspace,catalog,footprints);
  const old=savedWorkspaceReviewGeometry(catalog,workspace,footprints);
  const expected=remapFourLayerPaths(old.project,old.paths,routeMap,hash);
  const targets=new Map(routeMap.routes.map(r=>[r.id,r.toLayers]));
  for(const route of next.routes??[]){
    let index=0;
    for(const point of route.waypoints)if(point.via)point.via.toLayer=targets.get(route.id)[index++];
  }
  const actual=detachedSideGeometry(next,catalog,footprints).routes.map(({id,...path})=>path);
  if(JSON.stringify(actual)!==JSON.stringify(expected.paths))
    throw Error("旧4層配線と移行後の形状が一致しません");
  return next;
}

// PCB-world coordinates (positive Y up). Preserve the grabbed pad offset and side.
export function dragPlacementEdit(project,ref,start,end){
  const c=project.components.find(c=>c.ref===ref);
  if(!c)throw Error("Unknown component: "+ref);
  const {width,height}=project.board;
  const inside=(x,y)=>Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<=width/2&&Math.abs(y)<=height/2;
  if(!inside(start.x,start.y)||!inside(end.x,end.y))throw Error("基板内を選択してください");
  if((project.routes??[]).some(r=>r.from.ref===ref||r.to.ref===ref))throw Error("Delete attached routes before moving or flipping this PCB component");
  const snap=v=>Math.round(v*4)/4;
  const x=snap(c.pcb.x+end.x-start.x),y=snap(c.pcb.y+end.y-start.y);
  if(!inside(x,y))throw Error("グリッド座標が基板外です");
  return {type:"place",ref,view:"pcb",x,y,rotation:c.pcb.rotation,...(c.pcb.side===undefined?{}:{side:c.pcb.side})};
}

export {projectHistory as detachedHistory} from "./project-model.js";

export function mountDetachedSideEditor(doc,catalog,footprints){
  const $=id=>doc.getElementById("side-"+id);
  let project=null,dirty=false,epoch=0,drag=null,history=null,fillPreview=[],fillRequest=0;
  const say=s=>{$("status").textContent=s};
  let pendingTransaction=null;
  function clearTransaction(message=""){
    pendingTransaction=null;
    $("transaction-apply").disabled=true;
    $("transaction-result").value="";
    $("transaction-summary").textContent="";
    $("transaction-status").textContent=message;
  }
  // Share only the existing native v2 slot; the ordinary v1 project is never written.
  // Observe its revision on mount. No implicit saving or replacement of existing data.
  const draft=createNativeDraftStore(()=>doc.defaultView.localStorage,doc.defaultView.navigator.locks);
  let observed, ownsDraft=false;
  const named=createNativeProjectStore(()=>doc.defaultView.localStorage,doc.defaultView.navigator.locks);
  let activeNamed=null, projectGeneration=0, namedBusy=false, namedBackup=null;
  const draftSay=s=>{$("draft-status").textContent=s};
  try{observed=draft.read()}catch{/* JSON export remains available */}
  draft.begin(observed);
  draftSay(observed===undefined?"ブラウザ保存不可。JSON保存を利用してください。":observed===null?"共有4層下書きはありません。":"共有4層下書きがあります。復元または明示保存できます。");
  const select=(id,items)=>{
    const el=$(id),old=el.value;el.replaceChildren();
    for(const [v,label] of items){const o=doc.createElement("option");o.value=v;o.textContent=label;el.append(o)}
    if(items.some(([v])=>v===old))el.value=old;
  };
  const act=fn=>{try{fn()}catch(e){say("拒否: "+e.message)}};
  const replaceAllowed=()=>!dirty||doc.defaultView.confirm("未保存の設計を置換しますか？");
  const svg=$("pcb");
  const node=(tag,attrs)=>{const n=doc.createElementNS("http://www.w3.org/2000/svg",tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));svg.append(n);return n};
  function draw(g=detachedSideGeometry(project,catalog,footprints)){
    const {width,height}=project.board,layer=$("layer").value,visible=l=>layer==="all"||layer===l;
    cancelDrag();svg.replaceChildren();svg.setAttribute("viewBox",[-width/2,-height/2,width,height].join(" "));
    node("rect",{x:-width/2,y:-height/2,width,height,fill:"#203c34"});
    for(const z of fillPreview)if(visible(z.layer))node("path",{d:zoneContourPath(z.contours),fill:colors[z.layer],"fill-opacity":.48,"fill-rule":"evenodd","data-filled-zone":z.id,"data-layer":z.layer,"pointer-events":"none"});
    for(const z of g.zones)if(visible(z.layer)){
      const b=z.bounds;
      node("rect",{x:b.xMin,y:-b.yMax,width:b.xMax-b.xMin,height:b.yMax-b.yMin,fill:"none",stroke:colors[z.layer],"stroke-width":.12,"stroke-dasharray":".5 .25","data-zone":z.id,"data-layer":z.layer,"pointer-events":"none"});
    }
    for(const r of g.routes)for(const s of r.segments)if(visible(s.layer))node("line",{x1:s.from.x,y1:-s.from.y,x2:s.to.x,y2:-s.to.y,stroke:colors[s.layer],"stroke-width":s.width,"stroke-linecap":"round","data-route":r.id,"data-layer":s.layer,"pointer-events":"none"});
    for(const p of g.pads)if(visible(p.layer)){
      const attrs={fill:colors[p.layer],"data-pad":p.ref+":"+p.pin,"data-layer":p.layer,"data-x":p.x,"data-y":p.y};
      if(p.shape==="circle")node("circle",{...attrs,cx:p.x,cy:-p.y,r:p.radius});
      else node("rect",{...attrs,x:p.x-p.width/2,y:-p.y-p.height/2,width:p.width,height:p.height,transform:"rotate("+(-p.rotation)+" "+p.x+" "+(-p.y)+")"});
    }
    for(const r of g.routes)for(const v of r.vias){
      node("circle",{cx:v.x,cy:-v.y,r:v.diameter/2,fill:"#e6bd75","data-via":r.id,"pointer-events":"none"});
      node("circle",{cx:v.x,cy:-v.y,r:v.drill/2,fill:"#203c34","pointer-events":"none"});
    }
    for(const c of project.components)if(visible(c.pcb.side??"top")){
      const t=node("text",{x:c.pcb.x,y:-c.pcb.y-.9,fill:"white","font-size":".7","text-anchor":"middle","data-ref":c.ref,"pointer-events":"none"});t.textContent=c.ref;
    }
    drawRoutePreview();
  }
  function routeEdit(){return {type:"add-route",from:pin("from"),to:pin("to"),width:$("track-width").valueAsNumber,waypoints:parseNativeWaypoints($("waypoints").value)}}
  function drawRoutePreview(){
    for(const n of svg.querySelectorAll("[data-draft]"))n.remove();
    const status=$("preview-status");status.textContent="";
    if(!["waypoint","via"].includes($("gesture").value)||!$("from").value||!$("to").value)return;
    try{
      const e=routeEdit();
      applyDetachedSideEdit(project,e,catalog);
      const {segments,vias}=routeCopper(project,footprints,e,{allowBottom:true});
      const visible=l=>$("layer").value==="all"||$("layer").value===l;
      for(const s of segments)if(visible(s.layer))node("line",{x1:s.from.x,y1:-s.from.y,x2:s.to.x,y2:-s.to.y,stroke:colors[s.layer],"stroke-width":s.width,"stroke-dasharray":".5 .25","stroke-linecap":"round","data-draft":"segment","data-layer":s.layer,"pointer-events":"none"});
      for(const v of vias)node("circle",{cx:v.x,cy:-v.y,r:v.diameter/2,fill:"none",stroke:"#fff","stroke-width":.1,"data-draft":"via","pointer-events":"none"});
      status.textContent="未確定の配線形状（DRC未実施）";
    }catch(e){status.textContent="プレビュー不可: "+e.message}
  }
  function syncPlacement(){
    const c=project.components.find(c=>c.ref===$("ref").value);
    $("place").disabled=$("remove").disabled=!c;
    $("x").value=c?.pcb.x??"";$("y").value=c?.pcb.y??"";
    $("schematic-place").disabled=!c;
    $("schematic-x").value=c?.schematic.x??"";$("schematic-y").value=c?.schematic.y??"";
    $("schematic-angle").value=String(c?.schematic.rotation??0);
    $("angle").value=String(c?.pcb.rotation??0);$("placement").value=c?.pcb.side??"top";
  }
  function syncLogicalPin(){
    const selected=pin("net-pin");
    const assigned=project.nets.find(n=>n.pins.some(p=>p.ref===selected.ref&&p.pin===selected.pin));
    $("net-membership").value=assigned?.name??"";
    $("net-assign").disabled=!selected.ref;
  }
  function syncLogicalNet(){
    const name=$("net-selected").value;
    $("net-rename").disabled=$("net-delete").disabled=!name;
    $("net-name").value=name;
    select("net-target",project.nets.filter(n=>n.name!==name).map(n=>[n.name,n.name]));
    $("net-merge").disabled=!name||!$("net-target").value;
  }
  function syncZone(){
    const z=(project.zones??[]).find(z=>z.id===$("zones").value);
    $("zone-update").disabled=$("zone-delete").disabled=!z;
    if(!z)return;
    $("zone-net").value=z.net;$("zone-layer").value=z.layer;$("zone-clearance").value=z.clearance;
    for(const [id,key] of [["xmin","xMin"],["ymin","yMin"],["xmax","xMax"],["ymax","yMax"]])$("zone-"+id).value=z.bounds[key];
  }
  function zoneEdit(type){
    return {type,id:$("zones").value,net:$("zone-net").value,layer:$("zone-layer").value,clearance:$("zone-clearance").valueAsNumber,bounds:{xMin:$("zone-xmin").valueAsNumber,yMin:$("zone-ymin").valueAsNumber,xMax:$("zone-xmax").valueAsNumber,yMax:$("zone-ymax").valueAsNumber}};
  }
  // Reuse the ordinary schematic renderer; every edit still passes through the side-aware model and history.
  const renderSchematic=attachGraphicEditor($("schematic"),"schematic",e=>act(()=>{
    edit(e);
    if(e.type==="place"){$("ref").value=e.ref;syncPlacement()}
  }),say);
  function render(g){
    $("name").value=project.name;$("width").value=project.board.width;$("height").value=project.board.height;
    select("ref",project.components.map(c=>[c.ref,c.ref+" / "+(c.pcb.side??"top")]));
    const pins=g.pads.map(p=>[p.ref+":"+p.pin,p.ref+":"+p.pin+" / "+p.layer]);
    select("from",pins);select("to",pins);
    select("net-pin",g.pads.map(p=>[p.ref+":"+p.pin,p.ref+":"+p.pin]));
    select("net-selected",project.nets.map(n=>[n.name,n.name]));
    select("net-membership",[["","未接続"],...project.nets.map(n=>[n.name,n.name])]);
    syncLogicalNet();syncLogicalPin();
    select("routes",(project.routes??[]).map(r=>[r.id,r.id+" / "+r.net]));
    $("delete-route").disabled=!(project.routes??[]).length;
    select("zone-net",project.nets.map(n=>[n.name,n.name]));
    select("zones",g.zones.map(z=>[z.id,z.id+" / "+z.net+" / "+z.layer]));
    $("zone-add").disabled=!project.nets.length;
    $("zone-status").textContent=g.zones.length?g.zones.length+" 件の銅箔ゾーン。自動配線・単体参考CSVは利用不可。専用サーバーで充填付き参考ZIPを取得できます。":"ゾーンなし";
    syncZone();
    $("connect").disabled=$("route").disabled=pins.length<2;
    $("schematic-connectivity").textContent=schematicConnectivityText(project,catalog);
    $("nets").textContent=project.nets.map(n=>n.name+": "+n.pins.map(p=>p.ref+":"+p.pin).join(", ")).join(" | ");
    $("undo").disabled=!history.past.length;$("redo").disabled=!history.future.length;
    syncPlacement();draw(g);renderSchematic(project,catalog,footprints);
  }
  function install(next,changed,{resetRouteDraft=false,nextHistory=null}={}){
    const g=detachedSideGeometry(next,catalog,footprints);
    if(!nextHistory){ownsDraft=false;activeNamed=null;projectGeneration++;} // replacement is not an implicit grant to overwrite any slot
    history=nextHistory??detachedHistory(history,"reset",next);
    project=next;dirty=changed;epoch++;clearTransaction();fillRequest++;fillPreview=[];$("fill-status").textContent="";
    $("review-status").textContent="";$("autoroute-status").textContent="";$("assembly-status").textContent="";
    $("clearance-status").textContent="未確認";
    if(resetRouteDraft){$("waypoints").value="";$("track-width").value="0.25";$("layer").value="all";$("gesture").value="none";$("via-diameter").value="0.6";$("via-drill").value="0.3";$("via-layer").value="bottom";}
    svg.dataset.dragMode=$("gesture").value==="drag"?"true":"false";
    render(g);syncNamedTarget();say("設計を表示しました（製造未承認）"+(dirty?"・未保存":""));
  }
  function edit(e){
    const next=Array.isArray(e)?applyDetachedSideTransaction(project,{version:1,baseProject:project,edits:e},catalog):applyDetachedSideEdit(project,e,catalog);
    install(next,true,{nextHistory:detachedHistory(history,"edit",next)});
  }
  function restoreHistory(action){
    const next=detachedHistory(history,action);
    if(next===history)return;
    install(next.current,true,{resetRouteDraft:true,nextHistory:next});
    say((action==="undo"?"元に戻しました":"やり直しました")+"（製造未承認・未保存）");
  }
  $("clearance").oninput=()=>{$("clearance-status").textContent="未確認"};
  $("clearance-edge").onchange=()=>{$("clearance-status").textContent="未確認"};
  $("clearance-holes").onchange=()=>{$("clearance-status").textContent="未確認"};
  $("clearance-width").onchange=$("min-track-width").oninput=()=>{$("clearance-status").textContent="未確認"};
  for(const key of ["drill","annular","gap"])$("via-rule-"+key).oninput=()=>{$("clearance-status").textContent="未確認"};
  $("track-spacing-enabled").onchange=$("track-spacing").oninput=()=>{$("clearance-status").textContent="未確認"};
  $("hole-copper-enabled").onchange=$("hole-copper-gap").oninput=()=>{$("clearance-status").textContent="未確認"};
  $("track-preset").onclick=()=>{
    const rule=jlcTrackReference(4,Number($("track-oz").value));
    $("min-track-width").value=String(rule.minWidth);
    $("track-spacing").value=String(rule.minSpacing);
    $("clearance-width").checked=$("track-spacing-enabled").checked=true;
    $("clearance-status").textContent="未確認";
  };
  $("via-preset").onclick=()=>{
    applyJlcViaReference(key=>$("via-rule-"+({minDrill:"drill",minAnnular:"annular",minGap:"gap"}[key])));
    $("clearance-holes").checked=true;
    $("clearance-status").textContent="未確認";
  };
  $("check-clearance").onclick=()=>{
    const status=$("clearance-status");
    try{status.textContent=formatSideClearance(inspectDraftClearance(project,footprints,$("clearance").valueAsNumber,{allowBottom:true,includeBoardEdge:$("clearance-edge").checked,trackClearance:$("track-spacing-enabled").checked?$("track-spacing").valueAsNumber:null,holeClearance:$("hole-copper-enabled").checked?$("hole-copper-gap").valueAsNumber:null,padPinsByRef:new Map(project.components.map(c=>[c.ref,designPartSpec(catalog.parts.find(p=>p.lcsc===c.lcsc))?.pins]))}));
      if($("clearance-width").checked)status.textContent+="\n"+formatTrackWidths(inspectDraftTrackWidths(project,{minWidth:$("min-track-width").valueAsNumber}));
      if($("clearance-holes").checked)status.textContent+="\n"+formatViaHoles(inspectDraftViaHoles(project,footprints,{allowBottom:true,minDrill:$("via-rule-drill").valueAsNumber,minAnnular:$("via-rule-annular").valueAsNumber,minGap:$("via-rule-gap").valueAsNumber}));}
    catch(e){status.textContent="検査不可: "+e.message}
  };
  $("undo").onclick=()=>act(()=>restoreHistory("undo"));
  $("redo").onclick=()=>act(()=>restoreHistory("redo"));
  const pin=id=>{const [ref,pin]=$ (id).value.split(":");return {ref,pin}};
  const blank=()=>({...createProject("New side-aware project",20,15),schemaVersion:2,board:{width:20,height:15,copperLayerCount:4}});
  // Search is read-only. Keep the existing exact-pad admission predicate for both paths.
  const eligibleParts=catalog.parts.filter(p=>canDraftRoute(p)&&completePinPads(footprints.parts?.[p.lcsc]?.pads,designPartSpec(p).pins));
  const eligibleIds=new Set(eligibleParts.map(p=>p.lcsc));
  const filterParts=()=>{
    const hits=searchDesignParts({...catalog,parts:eligibleParts},$("part-query").value);
    select("part",hits.map(p=>[p.lcsc,p.lcsc+" / "+p.value+" / "+p.package+" / "+p.manufacturerPart]));
    $("add").disabled=!$("part").value;
    $("part-status").textContent=hits.length+" 件（登録済み・在庫未確認）";
  };
  $("part-query").oninput=filterParts;
  filterParts();
  $("live-part-form").onsubmit=async e=>{
    e.preventDefault();
    const query=$("live-part-query").value.trim(),submit=$("live-part-submit"),target=$("live-part-results"),message=$("live-part-status");
    if(submit.disabled)return;
    submit.disabled=true;target.replaceChildren();message.textContent="外部検索中…";
    try{
      const hits=await requestParts(query,catalog,{signal:AbortSignal.timeout(15000)});
      const observedAt=new Date().toISOString();
      message.textContent=query+" : "+hits.length+" 件（非公式・取得 "+new Date(observedAt).toLocaleString("ja-JP")+"）。在庫は参考値です。";
      for(const hit of hits){
        const row=doc.createElement("p"),link=doc.createElement("a");
        link.href="https://jlcpcb.com/partdetail/"+hit.id;link.target="_blank";link.rel="noopener noreferrer";link.textContent=hit.id;
        row.append(link,doc.createTextNode(" / "+(hit.mfr??"型番未確認")+" / "+(hit.pkg??"Package未確認")+" / 参考在庫 "+(hit.stock??"未確認")+" "));
        if(hit.selectable&&eligibleIds.has(hit.id)){
          const button=doc.createElement("button");button.type="button";button.textContent="登録部品を選択";
          button.onclick=()=>{
            $("part-query").value=hit.id;filterParts();$("part").value=hit.id;
            $("add").disabled=!$("part").value;
            message.textContent=hit.id+" を選択しました。部品追加ボタンで設計に反映します。";
          };
          row.append(button);
        }else {
          row.append(doc.createTextNode(hit.selectable?"4層編集用パッド未対応":hit.identityConflict?"外部検索結果の型番・パッケージが矛盾":hit.registered?"型番・パッケージ要確認":"未登録・公式確認が必要"));
          if(!hit.selectable){
            const button=doc.createElement("button");button.type="button";button.textContent="確認依頼JSON";
            button.onclick=()=>act(()=>{
              const request=partReviewRequest(hit,query,observedAt);
              const url=URL.createObjectURL(new Blob([JSON.stringify(request,null,2)],{type:"application/json"})),a=doc.createElement("a");
              a.href=url;a.download="pcbwb-review-"+hit.id+".json";doc.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
            });
            row.append(button);
          }
        }
        target.append(row);
      }
    }catch(err){message.textContent="外部検索失敗: "+err.message+"。登録済み検索は引き続き使用できます。"}
    finally{submit.disabled=false}
  };
  $("new").onclick=()=>act(()=>{if(replaceAllowed())install(blank(),true,{resetRouteDraft:true})});
  $("file").onchange=()=>{epoch++;clearTransaction()};
  async function readDesign(migrate=false){
    const token=++epoch;
    try{
      const file=$("file").files[0];if(!file||file.size>4*1024*1024)throw Error("JSONは4 MiB以下");
      if(!replaceAllowed())return;
      const source=JSON.parse(await file.text());
      if(epoch!==token)return;
      const next=migrate==="logical"?importDetachedLogicalNetlist(source,catalog,footprints):migrate==="bundle"?await migrateFourLayerBundle(source,catalog,footprints):migrate?migrateLegacySideProject(source,catalog,footprints):source;
      if(epoch!==token)return;
      install(next,Boolean(migrate),{resetRouteDraft:true});
      if(migrate)say((migrate==="logical"?"論理ネットリストから新規4層設計を作成しました（仮配置・配線なし）":migrate==="bundle"?"旧4層参考設計を編集可能なコピーに変換しました":"2層設計のコピーを4層に変換しました")+"（元データ未変更・未保存・製造未承認）");
    }catch(e){if(epoch===token)say("拒否: "+e.message)}
  }
  $("load").onclick=()=>readDesign(false);
  $("migrate").onclick=()=>readDesign(true);
  $("migrate-bundle").onclick=()=>readDesign("bundle");
  $("logical-load").onclick=()=>readDesign("logical");
  $("logical-save").onclick=()=>act(()=>{
    const data=exportDetachedLogicalNetlist(project,catalog);
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+"\n"],{type:"application/json"})),a=doc.createElement("a");
    a.href=url;a.download="pcbwb-logical-netlist.json";doc.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    say("論理ネットリストのダウンロードを開始しました（配置・配線・製造承認なし）");
  });
  $("transaction-template").onclick=()=>{
    clearTransaction();
    const input=JSON.stringify({version:1,baseProject:project,edits:[]},null,2);
    if(input.length>2000000){clearTransaction("設計が大きすぎます");return}
    $("transaction-input").value=input;
    $("transaction-status").textContent="edits を編集してください。baseProject は変更しないでください。";
  };
  $("transaction-input").oninput=()=>clearTransaction();
  $("transaction-preview").onclick=()=>{
    clearTransaction();
    try{
      const input=$("transaction-input").value;
      const candidate=prepareDetachedTransaction(project,input,catalog,footprints);
      pendingTransaction={input,base:project,epoch,...candidate};
      $("transaction-result").value=candidate.preview;
      $("transaction-summary").textContent=formatDetachedChanges(candidate.summary);
      $("transaction-status").textContent=candidate.count+" 操作の候補（未反映・独立ERC/DRC未実施）";
      $("transaction-apply").disabled=false;
    }catch(e){clearTransaction("拒否: "+e.message)}
  };
  $("transaction-apply").onclick=()=>{
    const pending=pendingTransaction;
    if(!pending)return;
    try{
      if(pending.epoch!==epoch||pending.base!==project||pending.input!==$("transaction-input").value)
        throw Error("設計または編集JSONが変更されました。再検証してください");
      const next=pending.project;
      install(next,true,{resetRouteDraft:true,nextHistory:detachedHistory(history,"edit",next)});
      $("transaction-status").textContent="一括編集を反映しました（未保存・独立製造検証が必要）";
    }catch(e){clearTransaction("拒否: "+e.message)}
  };
  $("draft-restore").onclick=()=>act(()=>{
    if(draft.pending)throw Error("下書き保存中です");
    const raw=draft.read();
    if(raw===null)throw Error("共有4層下書きがありません");
    if(new TextEncoder().encode(raw).length>4*1024*1024)throw Error("JSONは4 MiB以下");
    const next=JSON.parse(raw);
    detachedSideGeometry(next,catalog,footprints);
    if(!replaceAllowed())return;
    install(next,false,{resetRouteDraft:true});
    draft.begin(raw);observed=raw;ownsDraft=true;
    draftSay("共有4層下書きを復元しました（製造未承認）");
  });
  $("draft-save").onclick=async()=>{
    if(draft.pending)return;
    const base=project,revision=epoch,generation=projectGeneration;
    try{
      if(!ownsDraft&&typeof observed==="string"&&!doc.defaultView.confirm("共有4層下書きを現在の設計で置換しますか？ 必要なら先にJSON保存してください。"))return;
      detachedSideGeometry(base,catalog,footprints);
      $("draft-save").disabled=$("draft-restore").disabled=true;
      draftSay("共有4層下書き保存中…");
      await draft.save(base);
      observed=JSON.stringify(base);ownsDraft=generation===projectGeneration;
      if(project===base&&epoch===revision&&!activeNamed){dirty=false;draftSay("共有4層下書き保存済み（製造未承認）");say("設計を表示しました（製造未承認）")}
      else draftSay("共有4層下書き保存済み。名前付きプロジェクトや以降の変更は別途保存してください。");
    }catch(e){draftSay("共有4層下書き未保存: "+e.message+"。JSON保存または復元してください。")}
    finally{$("draft-save").disabled=$("draft-restore").disabled=false}
  };
  // A named save is explicit; a new/imported design never inherits the previous ID.
  const namedSay=s=>{$("named-status").textContent=s};
  function syncNamedTarget(){
    $("named-update").disabled=namedBusy||!activeNamed;
    $("named-target").textContent=activeNamed?"更新先: "+activeNamed.id.slice(0,8)+" / r"+activeNamed.revision:"更新先なし（新規保存してください）";
  }
  function refreshNamed(){
    const entries=named.read();
    select("named-list",entries.map(e=>[e.id,e.project.name+" / "+e.id.slice(0,8)+" / r"+e.revision]));
    $("named-open").disabled=$("named-backup").disabled=$("named-delete").disabled=namedBusy||!entries.length;
    syncNamedTarget();
    $("named-copy").disabled=namedBusy;
    $("named-refresh").disabled=namedBusy;
  }
  function namedRefresh(){
    try{refreshNamed()}catch(e){namedSay("一覧取得不可: "+e.message)}
  }
  $("named-refresh").onclick=()=>{namedRefresh()};
  $("named-open").onclick=()=>act(()=>{
    if(namedBusy)return;
    const entry=named.read().find(e=>e.id===$("named-list").value);
    if(!entry)throw Error("プロジェクトがありません。一覧を更新してください");
    detachedSideGeometry(entry.project,catalog,footprints);
    if(!replaceAllowed())return;
    install(entry.project,false,{resetRouteDraft:true});
    activeNamed={id:entry.id,revision:entry.revision};
    namedRefresh();$("named-list").value=entry.id;
    namedSay("プロジェクトを開きました: "+entry.project.name+"（製造未承認）");
  });
  async function saveNamed(copy){
    if(namedBusy||(!copy&&!activeNamed))return;
    const base=project,revision=epoch,generation=projectGeneration;
    namedBusy=true;
    try{
      $("named-open").disabled=$("named-update").disabled=$("named-copy").disabled=$("named-refresh").disabled=$("named-backup").disabled=$("named-delete").disabled=true;
      detachedSideGeometry(base,catalog,footprints);
      const target=copy?{id:doc.defaultView.crypto.randomUUID(),revision:null}:activeNamed;
      const saved=await named.save(target.id,target.revision,base);
      if(generation===projectGeneration){
        activeNamed=saved;
        if(project===base&&epoch===revision){dirty=false;say("設計を表示しました（製造未承認）")}
      }
      namedSay("プロジェクト保存済み: "+base.name+(project===base&&epoch===revision?"":"（以降の編集は未保存）"));
      namedBusy=false;namedRefresh();$("named-list").value=saved.id;
    }catch(e){namedSay("プロジェクト未保存: "+e.message+"。再度開くかコピー/JSON保存してください。")}
    finally{namedBusy=false;namedRefresh()}
  }
  // Export the stored revision, not the possibly unsaved canvas.
  $("named-backup").onclick=()=>{
    if(namedBusy)return;
    try{
      namedBackup=null;
      const entry=named.read().find(e=>e.id===$("named-list").value);
      if(!entry)throw Error("プロジェクトがありません。一覧を更新してください");
      const blob=new Blob([JSON.stringify(entry.project,null,2)+"\n"],{type:"application/json"});
      const url=URL.createObjectURL(blob),a=doc.createElement("a");
      a.href=url;a.download="pcbwb-"+entry.id+"-r"+entry.revision+".json";
      try{a.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
      namedBackup={id:entry.id,revision:entry.revision};
      namedSay("バックアップのダウンロードを開始しました: "+entry.project.name+" / r"+entry.revision+"。保存完了を確認してください。");
    }catch(e){namedSay("バックアップ不可: "+e.message)}
  };
  $("named-delete").onclick=async()=>{
    if(namedBusy)return;
    try{
      const entry=named.read().find(e=>e.id===$("named-list").value);
      if(!entry||!namedBackup||namedBackup.id!==entry.id||namedBackup.revision!==entry.revision)
        throw Error("対象の最新保存版を先にバックアップしてください");
      if(!doc.defaultView.confirm(entry.project.name+" / r"+entry.revision+" を削除しますか？ JSONの保存完了を確認してください。開いている設計は残ります。"))return;
      namedBusy=true;
      refreshNamed();
      await named.remove(entry.id,entry.revision);
      namedBackup=null;
      if(activeNamed?.id===entry.id){
        activeNamed=null;dirty=true;
        say("開いている設計は保持しました。新規保存してください（未保存）");
      }
      namedSay("プロジェクト削除済み: "+entry.project.name+"。JSON読込から新規保存で復元できます。");
    }catch(e){namedSay("プロジェクト未削除: "+e.message)}
    finally{namedBusy=false;namedRefresh()}
  };
  $("named-copy").onclick=()=>saveNamed(true);
  $("named-update").onclick=()=>saveNamed(false);
  $("save").onclick=()=>act(()=>{
    const blob=new Blob([JSON.stringify(project,null,2)+"\n"],{type:"application/json"});
    const url=URL.createObjectURL(blob),a=doc.createElement("a");a.href=url;a.download="detached-side-project.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    // Download initiation is not proof of persistence; keep replacement warning.
    say("JSONダウンロードを開始しました。保存先を確認してください。");
  });
  for(const kind of ["bom","placement"]){
    $("assembly-"+kind).onclick=async()=>{
      const base=project,token=epoch,current=()=>token===epoch&&base===project;
      const button=$("assembly-"+kind),status=$("assembly-status");
      button.disabled=true;status.textContent="参考CSVを生成中…";
      try{
        if(!globalThis.crypto?.subtle)throw Error("HTTPSまたはlocalhostが必要です");
        if(base.zones?.length)throw Error("銅箔ゾーン付き設計の参考CSVは未対応");
        detachedSideGeometry(base,catalog,footprints);
        // Same bytes as the JSON save operation, not a production revision.
        const source=new TextEncoder().encode(JSON.stringify(base,null,2)+"\n");
        const revision=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",source)),b=>b.toString(16).padStart(2,"0")).join("");
        if(!current())return;
        const tables=detachedAssemblyReviewTables(base,catalog,revision);
        const url=URL.createObjectURL(new Blob([tables[kind]],{type:"text/csv;charset=utf-8"})),a=doc.createElement("a");
        a.href=url;a.download=kind==="bom"?"REVIEW_ONLY-parts.csv":"REVIEW_ONLY-placement.csv";
        doc.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
        status.textContent="参考CSV取得開始（"+tables.count+"部品・実装未検証・発注不可）";
      }catch(e){if(current())status.textContent="参考CSV取得不可: "+e.message}
      finally{button.disabled=false}
    };
  }
  $("review").onclick=async()=>{
    const base=project,token=epoch,current=()=>token===epoch&&base===project;
    const status=$("review-status"),button=$("review");
    const zoned=Boolean(base.zones?.length);
    const modelAudit=$("review-model-audit")?.checked===true;
    const service=zoned?"pcbwb-detached-zoned-plots-v1":modelAudit?"pcbwb-detached-model-plots-v1":"pcbwb-detached-side-plots-v1";
    const filename=zoned?"PCBWB-DETACHED-ZONED-DO-NOT-ORDER.zip":modelAudit?"PCBWB-DETACHED-MODEL-DO-NOT-ORDER.zip":"PCBWB-DETACHED-SIDE-DO-NOT-ORDER.zip";
    button.disabled=true;status.textContent="参考ZIPサービスを確認中…";
    try{
      if(zoned&&modelAudit)throw Error("元設計との追加照合は銅箔ゾーンなしに限定されます");
      if(!globalThis.crypto?.subtle)throw Error("HTTPSまたはlocalhostが必要です");
      const source=new TextEncoder().encode(JSON.stringify(base));
      if(source.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
      const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
      const sourceHash=await hash(source),endpoint=new URL(zoned?"/api/detached-zoned-plots":modelAudit?"/api/detached-model-plots":"/api/detached-side-plots",doc.defaultView.location.origin);
      if(!current())return;
      const probe=await fetch(endpoint,{cache:"no-store",redirect:"error",credentials:"same-origin"});
      if(!probe.ok||!probe.headers.get("content-type")?.includes("application/json"))throw Error("参考ZIPサービス未接続（GitHub Pages単体では利用不可）");
      // The capability response is bounded separately from the binary ZIP.
      const capabilityReader=probe.body?.getReader();
      if(!capabilityReader)throw Error("参考ZIPサービス応答がありません");
      let capabilitySize=0,capabilityText="";
      const decoder=new TextDecoder("utf-8",{fatal:true});
      try{
        for(;;){const {done,value}=await capabilityReader.read();if(done)break;
          capabilitySize+=value.byteLength;
          if(capabilitySize>8192){await capabilityReader.cancel();throw Error("サービス応答が大きすぎます")}
          capabilityText+=decoder.decode(value,{stream:true});
        }
        capabilityText+=decoder.decode();
      }finally{capabilityReader.releaseLock()}
      const info=JSON.parse(capabilityText);
      if(info?.service!==service||info.orderReady!==false||info.copperLayers!==4||info.assemblyVerified!==false||(zoned&&info.zoneFill!==true))throw Error("未対応の両面4層サービス");
      if(info.assemblyAnchorAudit!==true)throw Error("実装基準点監査に対応した新しい参考ZIPサービスが必要です");
      if(modelAudit&&info.modelGerberAudit!==true)throw Error("元設計の追加照合サービスが必要です");
      if(!current())return;
      status.textContent=(zoned?"銅箔充填・":"")+"独立DRC・Gerber・ドリル・実装基準点照合中…";
      const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:source,cache:"no-store",redirect:"error",credentials:"same-origin"});
      const max=32*1024*1024,declared=response.headers.get("Content-Length");
      if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max))throw Error("レスポンスサイズが不正です");
      if(!response.body)throw Error("レスポンスがありません");
      const reader=response.body.getReader(),chunks=[];let size=0;
      try{
        for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error("レスポンスが大きすぎます")}chunks.push(value)}
      }finally{reader.releaseLock()}
      const bytes=new Uint8Array(size);let offset=0;
      for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
      if(!response.ok){
        const err=response.headers.get("content-type")?.includes("application/json")&&size<=4096?JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)).error:null;
        throw Error(err||("HTTP "+response.status));
      }
      if(!response.headers.get("content-type")?.startsWith("application/zip")||response.headers.get("X-PCBWB-Source-SHA256")!==sourceHash)throw Error("参考ZIPの入力照合に失敗しました");
      const digest=response.headers.get("X-PCBWB-Bundle-SHA256");
      if(!digest||!/^[0-9a-f]{64}$/.test(digest)||size<4||bytes[0]!==80||bytes[1]!==75||bytes[2]!==3||bytes[3]!==4||await hash(bytes)!==digest)throw Error("参考ZIPの内容が一致しません");
      if(!current())return;
      if(modelAudit){
        const {hostedDetachedModelPlotSummary}=await import("./browser-independent-review-project.js");
        await hostedDetachedModelPlotSummary(bytes,source);
        if(!current())return;
      }
      const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"})),a=doc.createElement("a");
      a.href=url;a.download=filename;doc.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      status.textContent="検証付き参考ZIP取得（"+(zoned?"銅箔充填・":"")+(modelAudit?"元設計形状・穴・ネット割当照合・ZIP内部整合性確認・":"")+"PCB DRC・11種Gerber・ドリル・参考部品表と配置基準点照合、ERC・実装適合性未確認、発注不可）";
    }catch(e){if(current())status.textContent="取得不可: "+e.message}
    finally{if(!current())status.textContent="設計が変更されたため、以前の結果を破棄しました";button.disabled=false}
  };
  $("autoroute").onclick=async()=>{
    const base=project,token=epoch,current=()=>token===epoch&&base===project;
    const button=$("autoroute"),status=$("autoroute-status");
    if(base.zones?.length){status.textContent="自動配線不可: 銅箔ゾーンの予約は未対応";return}
    button.disabled=true;status.textContent="自動配線サービスを確認中…";
    try{
      if(!globalThis.crypto?.subtle)throw Error("HTTPSまたはlocalhostが必要です");
      const source=new TextEncoder().encode(JSON.stringify(base));
      if(source.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",source)),b=>b.toString(16).padStart(2,"0")).join("");
      const endpoint=new URL("/api/detached-four-layer-route",doc.defaultView.location.origin);
      const options={cache:"no-store",redirect:"error",credentials:"same-origin"};
      const read=async response=>{
        if(!response.headers.get("content-type")?.includes("application/json")||!response.body)throw Error("自動配線サービス未接続（GitHub Pages単体では利用不可）");
        const reader=response.body.getReader(),max=4*1024*1024;let size=0;const chunks=[];
        try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error("自動配線応答が大きすぎます")}chunks.push(value)}}finally{reader.releaseLock()}
        const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length}
        const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
        if(!response.ok)throw Error(data.error||("HTTP "+response.status));
        return data;
      };
      const info=await read(await fetch(endpoint,options));
      if(info.service!=="pcbwb-detached-four-layer-route-v1"||info.orderReady!==false||info.copperLayers!==4||info.zoneReservation!==false)throw Error("未対応の自動配線サービス");
      if(!current())return;
      status.textContent="未接続ネットを自動配線中…";
      const report=await read(await fetch(endpoint,{...options,method:"POST",headers:{"Content-Type":"application/json"},body:source}));
      if(!current())return;
      const {project:next}=inspectDetachedRouteCandidate(base,report,digest,catalog,footprints);
      if(!doc.defaultView.confirm("自動配線候補を反映しますか？ 独立DRCは未実施です。")){status.textContent="候補を破棄しました（設計未変更）";return}
      install(next,true,{resetRouteDraft:true,nextHistory:detachedHistory(history,"edit",next)});
      status.textContent="自動配線を反映しました（独立DRC未実施・発注不可）";
    }catch(e){if(current())status.textContent="自動配線不可: "+e.message}
    finally{if(!current()&&project===base)status.textContent="設計が変更されたため結果を破棄しました";button.disabled=false}
  };
  const clearFill=()=>{fillRequest++;fillPreview=[];$("fill-status").textContent="";draw()};
  $("fill-clear").onclick=()=>act(clearFill);
  $("fill-file").onchange=()=>act(clearFill);
  $("fill-run").onclick=async()=>{
    const token=++fillRequest,base=project,revision=epoch,current=()=>token===fillRequest&&base===project&&revision===epoch;
    const status=$("fill-status"),button=$("fill-run");
    fillPreview=[];draw();button.disabled=true;status.textContent="銅箔充填サービスを確認中…";
    try{
      if(!base.zones?.length)throw Error("銅箔ゾーンを作成してください");
      if(!globalThis.crypto?.subtle)throw Error("HTTPSまたはlocalhostが必要です");
      const source=new TextEncoder().encode(JSON.stringify(base));
      if(source.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
      const endpoint=new URL("/api/detached-zone-preview",doc.defaultView.location.origin);
      const options={cache:"no-store",redirect:"error",credentials:"same-origin"};
      const boundedJson=async(response,max)=>{
        if(!response.headers.get("content-type")?.includes("application/json"))throw Error("銅箔充填サービス未接続（GitHub Pages単体では利用不可）");
        const declared=response.headers.get("Content-Length");
        if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max))throw Error("応答サイズ不正");
        if(!response.body)throw Error("応答がありません");
        const reader=response.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
        let size=0,body="";
        try{
          for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
            if(size>max){await reader.cancel();throw Error("応答が大きすぎます")}
            body+=decoder.decode(value,{stream:true});
          }
          body+=decoder.decode();
        }finally{reader.releaseLock()}
        const data=JSON.parse(body);
        if(!response.ok)throw Error(typeof data?.error==="string"?data.error:("HTTP "+response.status));
        return data;
      };
      const info=await boundedJson(await fetch(endpoint,options),8192);
      if(info.service!=="pcbwb-detached-zone-preview-v1"||info.orderReady!==false||info.copperLayers!==4||info.previewOnly!==true)
        throw Error("未対応の銅箔充填サービス");
      if(!current())return;
      status.textContent="KiCadで銅箔充填・独立DRC・形状照合中…";
      const response=await fetch(endpoint,{...options,method:"POST",headers:{"Content-Type":"application/json"},body:source});
      const data=await boundedJson(response,PREVIEW_LIMIT);
      if(!current())return;
      const rows=await inspectDetachedZonePreview(data,base,catalog,footprints);
      if(!current())return;
      fillPreview=rows;draw();
      status.textContent=rows.length+" 件のサーバー充填形状（表示専用・製造未承認・発注不可）";
    }catch(e){if(current()){fillPreview=[];draw();status.textContent="充填不可: "+e.message}}
    finally{button.disabled=false}
  };
  $("fill-load").onclick=async()=>{
    const token=++fillRequest,base=project,revision=epoch,current=()=>token===fillRequest&&base===project&&revision===epoch;
    fillPreview=[];draw();$("fill-status").textContent="読込中…";
    try{
      const file=$("fill-file").files[0];
      if(!file||file.size>PREVIEW_LIMIT)throw Error("プレビューJSONは4 MiB以下");
      const rows=await inspectDetachedZonePreview(JSON.parse(await file.text()),base,catalog,footprints);
      if(!current())return;
      fillPreview=rows;draw();
      $("fill-status").textContent=rows.length+" 件の充填形状（外部表示データ・真正性未確認・発注不可）";
    }catch(e){if(current()){fillPreview=[];draw();$("fill-status").textContent="表示不可: "+e.message}}
  };
  $("zones").onchange=syncZone;
  $("zone-add").onclick=()=>act(()=>edit(zoneEdit("add-zone")));
  $("zone-update").onclick=()=>act(()=>edit(zoneEdit("update-zone")));
  $("zone-delete").onclick=()=>act(()=>edit({type:"remove-zone",id:$("zones").value}));
  $("properties").onclick=()=>act(()=>edit([{type:"rename",name:$("name").value.trim()},{type:"board",width:$("width").valueAsNumber,height:$("height").valueAsNumber}]));
  $("add").onclick=()=>act(()=>{const lcsc=$("part").value;if(!eligibleIds.has(lcsc))throw Error("4層編集用の登録部品を選択してください");edit({type:"add-component",lcsc})});
  $("remove").onclick=()=>act(()=>edit({type:"remove-component",ref:$("ref").value}));
  $("ref").onchange=()=>{cancelDrag();syncPlacement()};
  $("place").onclick=()=>act(()=>edit({type:"place",ref:$("ref").value,view:"pcb",x:$("x").valueAsNumber,y:$("y").valueAsNumber,rotation:Number($("angle").value),side:$("placement").value}));
  $("layer").onchange=()=>act(()=>draw());
  // Explicit draft gestures only; the shared edit API remains the commit gate.
  $("clear-waypoints").onclick=()=>{$("waypoints").value="";drawRoutePreview();say("経由点入力をクリアしました（設計未変更）")};
  function worldPoint(event){
    const matrix=svg.getScreenCTM();
    if(!matrix)throw Error("PCB表示座標を取得できません");
    const point=svg.createSVGPoint();point.x=event.clientX;point.y=event.clientY;
    const local=point.matrixTransform(matrix.inverse());
    return {x:local.x,y:-local.y};
  }
  function cancelDrag(){
    const active=drag;drag=null;
    for(const n of svg.querySelectorAll("[data-drag-preview]"))n.remove();
    if(active&&svg.hasPointerCapture(active.id))svg.releasePointerCapture(active.id);
  }
  function previewDrag(e,c){
    for(const n of svg.querySelectorAll("[data-drag-preview]"))n.remove();
    for(const pad of svg.querySelectorAll("[data-pad]")){
      if(!pad.getAttribute("data-pad").startsWith(c.ref+":"))continue;
      const ghost=pad.cloneNode(false),old=ghost.getAttribute("transform")??"";
      ghost.removeAttribute("data-pad");ghost.removeAttribute("data-layer");
      ghost.setAttribute("data-drag-preview",c.ref);
      ghost.setAttribute("transform",`translate(${e.x-c.pcb.x} ${c.pcb.y-e.y}) ${old}`);
      ghost.setAttribute("opacity",".55");ghost.setAttribute("stroke","white");
      ghost.setAttribute("stroke-width",".08");ghost.setAttribute("pointer-events","none");
      svg.append(ghost);
    }
  }
  svg.addEventListener("pointerdown",event=>act(()=>{
    if($("gesture").value!=="drag"||event.button!==0||!event.isPrimary||drag)return;
    const id=event.target.closest("[data-pad]")?.getAttribute("data-pad");
    if(!id)return;
    const ref=id.split(":")[0],start=worldPoint(event);
    dragPlacementEdit(project,ref,start,start); // check attached routes before capture
    event.preventDefault();
    svg.setPointerCapture(event.pointerId);
    drag={id:event.pointerId,ref,start,base:project,epoch,clientX:event.clientX,clientY:event.clientY};
    say("ドラッグ中（離すまで設計未変更）");
  }));
  svg.addEventListener("pointermove",event=>{
    if(!drag||drag.id!==event.pointerId)return;
    if(drag.base!==project||drag.epoch!==epoch||$("gesture").value!=="drag"){cancelDrag();return}
    try{
      const e=dragPlacementEdit(project,drag.ref,drag.start,worldPoint(event));
      previewDrag(e,project.components.find(c=>c.ref===drag.ref));
      say("ドラッグ中（DRC未実施）");
    }catch(e){
      for(const n of svg.querySelectorAll("[data-drag-preview]"))n.remove();
      say("配置不可: "+e.message);
    }
  });
  svg.addEventListener("pointerup",event=>act(()=>{
    if(!drag||drag.id!==event.pointerId)return;
    const active=drag;cancelDrag();
    if(active.base!==project||active.epoch!==epoch||$("gesture").value!=="drag")return;
    if(Math.hypot(event.clientX-active.clientX,event.clientY-active.clientY)<3){say("移動なし（設計未変更）");return}
    const e=dragPlacementEdit(project,active.ref,active.start,worldPoint(event));
    const c=project.components.find(c=>c.ref===active.ref);
    if(e.x===c.pcb.x&&e.y===c.pcb.y){say("移動なし（設計未変更）");return}
    edit(e);$("ref").value=active.ref;syncPlacement();
    say("部品を移動しました（DRC未実施・未保存）");
  }));
  for(const type of ["pointercancel","lostpointercapture"])svg.addEventListener(type,event=>{
    if(drag?.id===event.pointerId){cancelDrag();say("ドラッグを中止しました（設計未変更）")}
  });
  doc.defaultView.addEventListener("blur",()=>{if(drag){cancelDrag();say("ドラッグを中止しました（設計未変更）")}});
  doc.addEventListener("keydown",event=>{if(event.key==="Escape"&&drag){cancelDrag();say("ドラッグを中止しました（設計未変更）")}});
  $("gesture").addEventListener("change",()=>{cancelDrag();svg.dataset.dragMode=$("gesture").value==="drag"?"true":"false"});
  svg.addEventListener("click",event=>act(()=>{
    const mode=$("gesture").value;
    if(mode==="none"||mode==="drag")return;
    if(mode==="from"||mode==="to"){
      const id=event.target.closest("[data-pad]")?.getAttribute("data-pad");
      if(!id||!Array.from($(mode).options).some(o=>o.value===id))throw Error("表示中のパッドを選択してください");
      $(mode).value=id;drawRoutePreview();say("パッドを選択しました（設計未変更）");return;
    }
    const local=worldPoint(event);
    const {width,height}=project.board;
    if(Math.abs(local.x)>width/2||Math.abs(local.y)>height/2)throw Error("基板内を選択してください");
    const snap=v=>Math.round(v*4)/4;
    const x=snap(local.x),y=snap(local.y);
    if(Math.abs(x)>width/2||Math.abs(y)>height/2)throw Error("グリッド座標が基板外です");
    if(mode==="place"){
      if(!$("ref").value)throw Error("部品を選択してください");
      $("x").value=x;$("y").value=y;
    }else if(mode==="waypoint"||mode==="via"){
      const points=parseNativeWaypoints($("waypoints").value);
      if(points.length>=100)throw Error("Too many route waypoints");
      if(mode==="via"){
        const from=pin("from"),c=project.components.find(c=>c.ref===from.ref);
        const start=routeEndpoint(project,footprints,from,{allowBottom:true});
        const draft={start,startLayer:c.pcb.side??"top",width:$("track-width").valueAsNumber,fourLayer:true,waypoints:points};
        if(!Number.isFinite(draft.width)||draft.width<.05||draft.width>5)throw Error("Invalid route width");
        const via={diameter:$("via-diameter").valueAsNumber,drill:$("via-drill").valueAsNumber,toLayer:$("via-layer").value};
        $("waypoints").value=formatNativeWaypoints(appendRouteWaypoint(project,draft,{x,y:-y},via).waypoints);
      }else $("waypoints").value=formatNativeWaypoints([...points,{x,y}]);
      drawRoutePreview();
    }
    say("図上座標を入力しました（設計未変更）");
  }));

  for(const id of ["gesture","from","to","waypoints","track-width"])$(id).addEventListener("input",()=>act(drawRoutePreview));
  $("connect").onclick=()=>act(()=>edit({type:"connect-pins",from:pin("from"),to:pin("to")}));
  $("schematic-place").onclick=()=>act(()=>edit({type:"place",ref:$("ref").value,view:"schematic",x:$("schematic-x").valueAsNumber,y:$("schematic-y").valueAsNumber,rotation:Number($("schematic-angle").value)}));
  $("net-selected").onchange=syncLogicalNet;
  $("net-pin").onchange=syncLogicalPin;
  $("net-add").onclick=()=>act(()=>{const name=$("net-new").value.trim();edit({type:"add-net",name});$("net-selected").value=name;syncLogicalNet();$("net-new").value=""});
  $("net-rename").onclick=()=>act(()=>{const newName=$("net-name").value.trim();edit({type:"rename-net",name:$("net-selected").value,newName});$("net-selected").value=newName;syncLogicalNet()});
  $("net-delete").onclick=()=>act(()=>{const name=$("net-selected").value;if(doc.defaultView.confirm("ネット "+name+" を削除しますか？"))edit({type:"remove-net",name})});
  $("net-merge").onclick=()=>act(()=>{const name=$("net-selected").value,target=$("net-target").value;if(doc.defaultView.confirm(name+" を "+target+" に統合しますか？")){edit({type:"merge-net",name,target});$("net-selected").value=target;syncLogicalNet()}});
  $("net-assign").onclick=()=>act(()=>{
    const name=$("net-membership").value||null,endpoint=pin("net-pin");
    try{
      const owner=project.nets.find(n=>n.pins.some(p=>p.ref===endpoint.ref&&p.pin===endpoint.pin));
      if((owner?.name??null)===name)return;
      if(name===null){
        if(doc.defaultView.confirm(endpoint.ref+":"+endpoint.pin+" を "+owner.name+" から電気的に切り離しますか？ 回路図配線・ラベルも削除します。PCB配線・銅箔は自動削除しません。"))
          edit({type:"disconnect-schematic-pin",...endpoint});
      }else edit({type:"assign-pin",...endpoint,name});
    }finally{syncLogicalPin()}
  });
  $("route").onclick=()=>act(()=>{edit(routeEdit());$("waypoints").value="";$("gesture").value="none";svg.dataset.dragMode="false";drawRoutePreview()});
  $("delete-route").onclick=()=>act(()=>edit({type:"remove-route",id:$("routes").value}));
  doc.defaultView.addEventListener("beforeunload",e=>{if(dirty){e.preventDefault();e.returnValue=""}});
  install(blank(),false);namedRefresh();
  // A directory link only selects a saved ID; it never loads or saves a design.
  const fragment=doc.defaultView.location.hash;
  if(fragment.startsWith("#project=")){
    const id=fragment.slice("#project=".length),list=$("named-list");
    if(Array.from(list.options).some(option=>option.value===id)){
      list.value=id;namedSay("一覧から対象を選択しました。開くボタンで編集を開始してください。");
    }else{
      list.selectedIndex=-1;namedSay("指定された保存版がありません。一覧を更新し対象を選択してください。");
    }
  }
  $("controls").hidden=false;
}
if(typeof document!=="undefined"){
  const load=async path=>{const r=await fetch(path);if(!r.ok)throw Error(path+" HTTP "+r.status);return r.json()};
  Promise.all([load("catalog.json"),load("footprint-preview.json")]).then(([catalog,footprints])=>{
    if(catalog?.version!==1||!Array.isArray(catalog.parts)||footprints?.version!==1||!footprints.parts)throw Error("登録部品データ形式不正");
    mountDetachedSideEditor(document,catalog,footprints);
  }).catch(e=>{document.getElementById("side-status").textContent="初期化失敗: "+e.message});
}
