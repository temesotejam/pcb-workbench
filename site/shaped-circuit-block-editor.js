import {boundCombinedSummary,combinedFindingRows,combinedErcCoverageText,authorEvidenceReceipt} from "./shaped-combined-diagnostic-client.js";
import {shapedCatalogBomPreflight,encodeShapedCatalogBomSnapshot,shapedCatalogBomTable,shapedThtBindingChoices,encodeShapedThtBindings,decodeShapedThtBindings} from "./shaped-catalog-bom-preflight.js";
import {encodeShapedElectricalSnapshot} from "./shaped-electrical-review.js";
import {appendShapedCircuitBlock,replaceShapedCircuitBlock,addSelectedShapedRoute,moveShapedComponent,addShapedComponent,shapedLogicalPinView,disconnectShapedPin,removeShapedComponent,removeShapedRoute,editShapedRoute,recordShapedHistory,stepShapedHistory,renameShapedNet,parseShapedSymbolMaps,matchShapedSymbolMap,inspectShapedElectrical,parseShapedSchematicLayout,setShapedSchematicPresentation,defaultShapedSchematicLayout,moveShapedSchematicBlock,placeShapedSchematicBlockAt,editShapedSchematicWire,appendShapedSchematicWaypoint,shapedSchematicWirePaths,inspectShapedSchematicCoverage,completeShapedSchematicNet} from "./shaped-circuit-block.js";
import {auditShapedPinConnections,documentedShapedSymbol,documentedShapedLayoutSymbol} from "./shaped-pin-connections.js";
import {buildRoundThtReviewBoard} from "./round-tht-board.js";
import {connectReviewPins} from "./round-tht-edit.js";
import {createDualRowReference,dualRowTiExample} from "./independent-footprint.js";
import {appendFootprintReferences,encodeFootprintLibrary,decodeFootprintLibrary,FOOTPRINT_LIBRARY_KEY} from "./shaped-footprint-library.js";
import {offerShapedReview} from "./shaped-review-handoff.js";
import {requestShapedAssemblyEvidence} from "./browser-independent-review-project.js";
import {requestParts,uniqueLocalReferenceIndex} from "./live-part-search.js";
const $=id=>document.getElementById(id);
const LIMIT=2000000, options={allowFourLayer:true,allowVias:true,editingOnly:true,allowShapedPlated:true,includePreview:true,includeDiagnosticRouteGroups:true};
let current=null,epoch=0,acceptedReport=null,selectedPins=[],library=[],history=null,symbolMaps=[],schematicLayout=null,schematicWireName=null;
let pinCatalog=null,catalogGeneration=0;
const status=message=>{$("status").textContent=message;};
function bounded(raw){
  if(raw.length>LIMIT||new TextEncoder().encode(raw).length>LIMIT)throw Error("JSON上限2 MB");
  return JSON.parse(raw);
}
function prepare(doc){
  const report=buildRoundThtReviewBoard(doc,options),raw=JSON.stringify(doc,null,2);
  bounded(raw);
  return {doc,raw,report};
}
// Exact model preview, not a physical DRC or a footprint-body drawing.
// Reuse the placed geometry, routed segments and ratlines from the validator.
const NS="http://www.w3.org/2000/svg",layerColor={top:"#e99b51",inner1:"#d68de6",inner2:"#72d6a4",bottom:"#79b4f2"};
function svg(tag,attrs,text){
  const node=document.createElementNS(NS,tag);
  for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));
  if(text!==undefined)node.textContent=text;
  $("block-preview").append(node);return node;
}
function pinKey(p){return p.ref+":"+p.pin;}
function syncPinSelection(){
  const wiring=schematicWireName!==null;
  $("schematic-wire-start").disabled=!current||wiring;
  $("schematic-wire-cancel").disabled=!wiring;
  $("schematic-wire-name").disabled=wiring;
  $("schematic-wire-status").textContent=wiring?("結線先: "+schematicWireName+" / "+(selectedPins.length?pinKey(selectedPins[0])+" → 次の端子を選択":"最初の端子を選択")):"結線モードなし";
  $("pin-selection").textContent=selectedPins.map(pinKey).join(" → ")||"未選択";
  $("connect-pins").disabled=wiring||selectedPins.length!==2;
  $("schematic-path-save").disabled=$("schematic-path-remove").disabled=$("schematic-path-click").disabled=wiring||!schematicLayout||selectedPins.length!==2;
  if($("schematic-path-click").disabled)$("schematic-path-click").checked=false;
  for(const button of $("schematic-coverage-list").querySelectorAll("[data-schematic-complete-net]"))
    button.disabled=wiring||!schematicLayout;
  $("clear-pins").disabled=!selectedPins.length;
  $("add-selected-route").disabled=wiring||selectedPins.length!==2;
  $("disconnect-pin").disabled=wiring||selectedPins.length!==1||!current?.nets.some(n=>n.pins.some(p=>pinKey(p)===pinKey(selectedPins[0])));
  for(const node of [...$("logical-pins").querySelectorAll("[data-logical-pin]"),...$("net-members").querySelectorAll("[data-logical-pin]"),...$("logical-schematic").querySelectorAll("[data-schematic-pin]"),...$("catalog-symbol-preview").querySelectorAll("[data-symbol-pin]")]){
    node.setAttribute("aria-pressed",String(selectedPins.some(p=>pinKey(p)===(node.getAttribute("data-logical-pin")??node.getAttribute("data-schematic-pin")??node.getAttribute("data-symbol-pin")))));
  }
  for(const node of $("block-preview").querySelectorAll("[data-pad]")){
    const selected=selectedPins.some(p=>pinKey(p)===node.getAttribute("data-pad"));
    node.setAttribute("stroke",selected?"#fff":"#332a1e");
    node.setAttribute("stroke-width",selected?.16:.04);
    node.setAttribute("aria-pressed",String(selected));
  }
}
function cancelSchematicWire(){
  schematicWireName=null;selectedPins=[];$("route-waypoints").value="[]";syncPinSelection();
}
$("schematic-wire-start").onclick=()=>{
  if(!current||schematicWireName!==null)return;
  const name=$("schematic-wire-name").value.trim();
  if(!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(name)){
    status("変更を拒否しました（元の設計を保持）：ネット名が不正です");return;
  }
  schematicWireName=name;selectedPins=[];$("route-waypoints").value="[]";
  $("schematic-layout-click").checked=false;syncPinSelection();
};
$("schematic-wire-cancel").onclick=cancelSchematicWire;
document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&schematicWireName!==null){e.preventDefault();cancelSchematicWire();}
});
function pickPin(p,fromSchematic=false){
  $("schematic-path-click").checked=false;
  if(schematicWireName!==null&&!fromSchematic)cancelSchematicWire();
  const id=pinKey(p);
  if(selectedPins.some(q=>pinKey(q)===id))selectedPins=selectedPins.filter(q=>pinKey(q)!==id);
  else selectedPins=[...selectedPins.slice(-1),{ref:p.ref,pin:p.pin}];
  $("route-waypoints").value="[]";
  if(schematicWireName!==null&&selectedPins.length===2){
    const name=schematicWireName;
    if(commitPinConnection(name))$("pin-net").value=name;
    else cancelSchematicWire();
    return;
  }
  syncPinSelection();
}
// Only the explicit query is sent to the existing external search service.
let searchGeneration=0,searchController=null;
function clearPartSearch(message="検索結果なし"){
  ++searchGeneration;searchController?.abort();searchController=null;
  $("part-search-results").replaceChildren();
  $("part-search-status").textContent=message;
}
$("part-search-query").oninput=()=>clearPartSearch();
$("part-search-package").oninput=()=>clearPartSearch();
$("part-search-run").onclick=async()=>{
  clearPartSearch("検索中…");
  const token=searchGeneration,controller=new AbortController();
  searchController=controller;
  try{
    const hits=await requestParts($("part-search-query").value,{parts:[]},{
      signal:controller.signal,packageFilter:$("part-search-package").value
    });
    if(token!==searchGeneration)return;
    for(const hit of hits){
      const row=document.createElement("div"),label=document.createElement("span"),link=document.createElement("a");
      row.style.overflowWrap="anywhere";
      label.textContent=" "+(hit.identityConflict?"外部識別情報が不一致":(hit.mfr||"型番不明")+" / "+(hit.pkg||"パッケージ不明"))+
        " / 在庫参考値: "+(hit.stock??"不明")+" ";
      link.href="https://jlcpcb.com/partdetail/"+hit.id;link.target="_blank";link.rel="noopener noreferrer";link.textContent=hit.id;
      row.append(link,label);
      const i=uniqueLocalReferenceIndex(hit,library),button=document.createElement("button");
      button.type="button";button.textContent=i<0?"一致する単一SMD参照なし":"登録済み参照を選択";
      button.disabled=!current||i<0;
      button.onclick=()=>{
        if(token!==searchGeneration||!current||uniqueLocalReferenceIndex(hit,library)!==i||i<0)return;
        $("component-library").value=String(i);$("component-library").onchange();
        status("外部検索と一致した登録済み参照を選択しました（形状・在庫・実装適合性は未確認）。");
      };
      row.append(button);$("part-search-results").append(row);
    }
    $("part-search-status").textContent=hits.length+" 件（第三者サービスの取得結果、"+new Date().toISOString()+"）";
  }catch(e){
    if(token===searchGeneration)$("part-search-status").textContent="検索失敗："+e.message;
  }finally{if(token===searchGeneration)searchController=null;}
};
function syncLibrary(){
  clearPartSearch("参照・設計更新後は再検索してください");
  const select=$("component-library");
  select.replaceChildren();
  const empty=document.createElement("option");empty.value="";empty.textContent="参照を選択";select.append(empty);
  library.forEach((ref,i)=>{
    const o=document.createElement("option");o.value=String(i);
    o.textContent=(i+1)+": "+ref.manufacturerPart+" / "+ref.package+(ref.lcsc?" / "+ref.lcsc:"");select.append(o);
  });
  select.disabled=!current||!library.length;
  $("library-count").textContent=String(library.length);
  $("library-clear").disabled=$("library-save-local").disabled=!library.length;
  $("library-evidence").textContent="";
}
// Keep the selected File objects attached to the input until their reads settle.
// A newer selection owns the input; an older completion must never clear it.
$("dual-row-example").onclick=()=>{
  $("dual-row-input").value=JSON.stringify(dualRowTiExample(),null,2);
};
$("dual-row-register").onclick=()=>{
  try{
    const raw=$("dual-row-input").value;
    if(raw.length>12000)throw Error("入力上限を超えています");
    const ref=createDualRowReference(JSON.parse(raw));
    const next=appendFootprintReferences(library,[ref]);
    epoch++;library=next;syncLibrary();
    $("component-reference").value="";$("add-component").disabled=true;
    status("2列SMD参照を登録しました（図面照合・実装適合性・在庫未確認）。");
  }catch(e){status("参照作成を拒否しました（元の参照を保持）："+e.message);}
};
let libraryImportGeneration=0;
$("library-import").onchange=async()=>{
  const input=$("library-import"),files=Array.from(input.files),token=++epoch,generation=++libraryImportGeneration;
  if(!files.length)return;
  status("参照ライブラリを読込中…");
  try{
    if(files.length>64||files.reduce((n,f)=>n+f.size,0)>LIMIT)throw Error("参照ライブラリ上限64件・2 MB");
    const incoming=await Promise.all(files.map(async f=>bounded(await f.text())));
    if(token!==epoch)return;
    const next=appendFootprintReferences(library,incoming);
    library=next;syncLibrary();
    $("component-reference").value="";$("add-component").disabled=true;
    status("参照ライブラリを更新しました（実在性・在庫未確認）。");
  }catch(e){if(token===epoch)status("ライブラリ読込を拒否しました（元の参照を保持）："+e.message);}
  finally{if(generation===libraryImportGeneration)input.value="";}
};
$("library-clear").onclick=()=>{
  epoch++;library=[];syncLibrary();
  $("add-component").disabled=!(current&&$("component-reference").files[0]);
};
// Storage access is explicit, bounded and fallible; the current board is untouched.
$("library-save-local").onclick=()=>{
  try{
    const raw=encodeFootprintLibrary(library),store=window.localStorage;
    if(store.getItem(FOOTPRINT_LIBRARY_KEY)!==null&&!window.confirm("ブラウザ内の保存済み参照を置き換えますか？"))return;
    store.setItem(FOOTPRINT_LIBRARY_KEY,raw);
    status("参照ライブラリをブラウザ内に保存しました。");
  }catch(e){status("ライブラリ保存を拒否しました（作業中の参照を保持）："+e.message);}
};
$("library-restore-local").onclick=()=>{
  ++epoch;
  try{
    const next=decodeFootprintLibrary(window.localStorage.getItem(FOOTPRINT_LIBRARY_KEY));
    if(library.length&&!window.confirm("作業中の参照ライブラリを保存済みの参照で置き換えますか？"))return;
    library=next;syncLibrary();
    $("component-reference").value="";$("add-component").disabled=true;
    status("保存済み参照ライブラリを復元しました（実在性・在庫未確認）。");
  }catch(e){status("ライブラリ復元を拒否しました（作業中の参照を保持）："+e.message);}
};
$("library-delete-local").onclick=()=>{
  try{
    if(!window.confirm("ブラウザ内の保存済み参照だけを削除しますか？"))return;
    window.localStorage.removeItem(FOOTPRINT_LIBRARY_KEY);
    status("保存済み参照ライブラリを削除しました（作業中の参照は保持）。");
  }catch(e){status("保存済みライブラリの削除を拒否しました："+e.message);}
};
$("component-library").onchange=()=>{
  epoch++;$("component-reference").value="";
  const ref=selectedLibraryReference();
  $("library-evidence").textContent=ref?ref.source+" / "+ref.drawing+" / "+ref.datum:"";
  $("add-component").disabled=!(current&&ref);
};
function selectedLibraryReference(){
  const i=$("component-library").value;
  return i===""?null:library[Number(i)]||null;
}
function resetComponentForm(){
  for(const id of ["component-reference","component-ref","component-x","component-y","component-rotation"])$(id).disabled=!current;
  $("component-reference").value="";$("component-ref").value="";
  $("component-x").value=$("component-y").value="0";$("component-rotation").value="0";
  $("add-component").disabled=true;syncLibrary();
}
// Edits to the form invalidate an in-flight file read, as do accepted design changes.
for(const id of ["component-reference","component-ref","component-x","component-y","component-rotation"]){
  $(id).oninput=()=>{epoch++;if(id==="component-reference"&&$("component-reference").files[0]){$("component-library").value="";$("library-evidence").textContent="";}$("add-component").disabled=!(current&&($("component-reference").files[0]||selectedLibraryReference()));};
  $(id).onchange=$(id).oninput;
}
$("add-component").onclick=async()=>{
  const file=$("component-reference").files[0],reference=selectedLibraryReference();
  if(!current||(!file&&!reference))return;
  const token=++epoch,source=current,ref=$("component-ref").value.trim(),
    pcb={x:dimension("component-x"),y:dimension("component-y"),rotation:Number($("component-rotation").value)};
  try{
    if(file&&file.size>LIMIT)throw Error("JSON上限2 MB");
    const candidate=file?bounded(await file.text()):reference;
    if(token!==epoch||source!==current)return;
    const next=prepare(addShapedComponent(source,ref,candidate,pcb));
    accept(next);status("部品を追加しました（独立DRC未実行）。");
  }catch(e){if(token===epoch)status("変更を拒否しました（元の設計を保持）："+e.message);}
};
function syncPlacement(){
  const select=$("placement-ref");
  select.replaceChildren();
  const empty=document.createElement("option");empty.value="";empty.textContent="部品を選択";select.append(empty);
  for(const c of current.components){
    const option=document.createElement("option");option.value=c.ref;option.textContent=c.ref;select.append(option);
  }
  select.value="";select.disabled=!current.components.length;
  $("placement-click").checked=false;loadPlacement();
}
function loadPlacement(){
  const c=current?.components.find(c=>c.ref===$("placement-ref").value);
  for(const [id,key] of [["placement-x","x"],["placement-y","y"],["placement-rotation","rotation"]]){
    $(id).disabled=!c;$(id).value=c?String(c.pcb[key]):"";
  }
  $("placement-click").disabled=$("move-component").disabled=$("remove-component").disabled=!c;
  if(!c)$("placement-click").checked=false;
}
$("placement-ref").onchange=loadPlacement;
$("placement-click").onchange=()=>{if($("placement-click").checked)$("route-click-waypoint").checked=false;};
$("route-click-waypoint").onchange=()=>{if($("route-click-waypoint").checked)$("placement-click").checked=false;};
$("move-component").onclick=()=>{
  if(!current||!$("placement-ref").value)return;
  epoch++;
  try{
    const next=prepare(moveShapedComponent(current,$("placement-ref").value,{
      x:dimension("placement-x"),y:dimension("placement-y"),rotation:Number($("placement-rotation").value)
    }));
    accept(next);status("部品配置を更新しました（独立DRC未実行）。");
  }catch(e){status("変更を拒否しました（元の設計を保持）："+e.message);}
};
function syncRouteEditor(){
  const select=$("edit-route-id");
  select.replaceChildren();
  const empty=document.createElement("option");empty.value="";empty.textContent="配線を選択";select.append(empty);
  for(const r of current.routes){
    const option=document.createElement("option");option.value=r.id;
    option.textContent=r.id+" / "+r.net+" / "+pinKey(r.from)+" → "+pinKey(r.to)+" / "+r.layer;
    select.append(option);
  }
  select.value="";select.disabled=!current.routes.length;loadRouteEditor();
}
function loadRouteEditor(){
  const r=current?.routes.find(r=>r.id===$("edit-route-id").value);
  $("edit-route-width").value=r?String(r.width):"";
  $("edit-route-waypoints").value=r?JSON.stringify(r.waypoints):"";
  for(const id of ["edit-route-width","edit-route-waypoints","update-route","remove-route"])$(id).disabled=!r;
}
$("edit-route-id").onchange=loadRouteEditor;
function commitExplicitEdit(make,message,confirmation){
  if(!current)return;
  epoch++;
  try{
    const next=prepare(make());
    if(confirmation&&!window.confirm(confirmation))return;
    accept(next);status(message+"（独立DRC未実行）。");
  }catch(e){status("変更を拒否しました（元の設計を保持）："+e.message);}
}
$("remove-component").onclick=()=>commitExplicitEdit(
  ()=>removeShapedComponent(current,$("placement-ref").value),"部品を削除しました","選択した未接続部品を削除しますか？");
$("remove-route").onclick=()=>commitExplicitEdit(
  ()=>removeShapedRoute(current,$("edit-route-id").value),"配線を削除しました","選択した配線だけを削除しますか？");
$("update-route").onclick=()=>commitExplicitEdit(
  ()=>editShapedRoute(current,$("edit-route-id").value,{width:dimension("edit-route-width"),waypoints:bounded($("edit-route-waypoints").value)}),"配線を編集しました",null);
function boardPoint(e){
  const view=$("block-preview"),matrix=view.getScreenCTM();
  if(!matrix)throw Error("基板座標を取得できません");
  const p=view.createSVGPoint();p.x=e.clientX;p.y=e.clientY;
  const q=p.matrixTransform(matrix.inverse()),snap=v=>Math.round(v*4)/4||0;
  const x=snap(q.x),y=snap(-q.y);
  if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>current.board.width/2||Math.abs(y)>current.board.height/2)
    throw Error("基板座標が不正です");
  return {x,y};
}
function drawNetMembers(){
  const net=current?.nets.find(n=>n.name===$("inspect-net").value),root=$("net-members");
  root.replaceChildren();
  $("rename-net-value").value=net?.name??"";
  $("rename-net-value").disabled=$("rename-net").disabled=!net;
  if(!net)return;
  for(const p of net.pins){
    const b=document.createElement("button");
    b.type="button";b.textContent=pinKey(p);
    b.setAttribute("data-logical-pin",pinKey(p));
    b.setAttribute("aria-label",pinKey(p)+" "+net.name);
    b.onclick=()=>pickPin(p);root.append(b);
  }
  syncPinSelection();
}
function syncNetInspector(){
  const select=$("inspect-net"),previous=select.value;
  select.replaceChildren();
  const empty=document.createElement("option");empty.value="";empty.textContent="ネットを選択";select.append(empty);
  for(const net of current.nets){
    const opt=document.createElement("option");opt.value=net.name;opt.textContent=net.name+" ("+net.pins.length+"端子)";select.append(opt);
  }
  select.value=current.nets.some(n=>n.name===previous)?previous:"";
  select.disabled=!current.nets.length;drawNetMembers();
}
$("inspect-net").onchange=drawNetMembers;
$("rename-net").onclick=()=>{
  if(!current||!$("inspect-net").value)return;
  const name=$("rename-net-value").value.trim();
  epoch++;
  try{
    const next=prepare(renameShapedNet(current,$("inspect-net").value,name));
    accept(next);$("inspect-net").value=name;drawNetMembers();
    status("ネット名を更新しました（端子・配線形状保持、独立DRC未実行）。");
  }catch(e){status("変更を拒否しました（元の設計を保持）："+e.message);}
};
// Explicit session-only annotation; never infer pin functions from a part name.
$("symbol-map-apply").onclick=()=>{
  try{
    const next=parseShapedSymbolMaps(bounded($("symbol-map-json").value));
    symbolMaps=next;drawSchematic();syncPinSelection();
    $("symbol-map-status").textContent=next.length+" 件の申告端子情報（未検証）";
  }catch(e){$("symbol-map-status").textContent="端子情報を拒否（以前の登録を保持）："+e.message;}
};
$("symbol-map-clear").onclick=()=>{
  symbolMaps=[];drawSchematic();syncPinSelection();$("symbol-map-status").textContent="端子情報なし";
};
// Explicit, same-origin catalog read. No project data is sent and no electrical
// type is inferred from the manufacturer's documented pin name.
$("catalog-pin-load").onclick=async()=>{
  const generation=++catalogGeneration;
  $("catalog-pin-load").disabled=true;
  $("catalog-pin-status").textContent="資料読込中…";
  try{
    const response=await fetch("catalog.json");
    if(!response.ok)throw Error("Catalog HTTP "+response.status);
    const next=bounded(await response.text());
    if(next?.version!==1||!Array.isArray(next.parts))throw Error("Invalid catalog");
    if(generation!==catalogGeneration)return;
    pinCatalog=next;drawSchematic();syncPinSelection();
  }catch(e){
    if(generation===catalogGeneration)$("catalog-pin-status").textContent="資料読込不可："+e.message;
  }finally{
    if(generation===catalogGeneration)$("catalog-pin-load").disabled=false;
  }
};
$("catalog-pin-clear").onclick=()=>{
  ++catalogGeneration;pinCatalog=null;$("catalog-pin-load").disabled=false;
  drawSchematic();syncPinSelection();
};
function catalogPinRows(){
  const status=$("catalog-pin-status");
  if(!pinCatalog){status.textContent="資料表示なし";return new Map();}
  if(!current?.components.length){status.textContent="資料読込済み（部品なし）";return new Map();}
  try{
    const report=auditShapedPinConnections(current,pinCatalog);
    status.textContent="資料記載あり "+report.documentedComponents+" / "+report.totalComponents+
      " 部品（出典未認証・ERC未実施、申告マップ優先）";
    return new Map(report.rows.filter(r=>r.status==="documented").map(r=>[r.ref,r]));
  }catch(e){status.textContent="資料照合不可："+e.message;return new Map();}
}
// Layout is an explicit separate presentation document, not part of board history or export.
function syncSchematicLayoutControls(){
  const select=$("schematic-layout-ref"),old=select.value;
  select.replaceChildren();
  for(const p of schematicLayout?.positions??[]){
    const opt=document.createElement("option");opt.value=p.ref;opt.textContent=p.ref;select.append(opt);
  }
  if(schematicLayout?.positions.some(p=>p.ref===old))select.value=old;
  $("schematic-layout-auto").disabled=!current||!current.components.length;
  $("schematic-layout-apply").disabled=!current;
  $("schematic-layout-clear").disabled=!schematicLayout;
  select.disabled=$("schematic-layout-move").disabled=$("schematic-layout-click").disabled=!schematicLayout?.positions.length;
  if(!schematicLayout?.positions.length)$("schematic-layout-click").checked=false;
  $("schematic-layout-symbols").disabled=!schematicLayout;
  $("schematic-layout-symbols").checked=schematicLayout?.presentation==="documented";
  loadSchematicPosition();
}
function loadSchematicPosition(){
  const p=schematicLayout?.positions.find(p=>p.ref===$("schematic-layout-ref").value);
  $("schematic-layout-x").value=p?String(p.x):"";
  $("schematic-layout-y").value=p?String(p.y):"";
  $("schematic-layout-x").disabled=$("schematic-layout-y").disabled=!p;
}
function acceptSchematicLayout(next){
  schematicLayout=next;
  $("schematic-layout-json").value=next?JSON.stringify(next,null,2):"";
  drawSchematic();syncPinSelection();
  $("schematic-layout-status").textContent=next?"回路図配置を反映（設計JSONとは別）":"自動表示に戻しました";
}
function editSchematicLayout(fn,pathEdit=false){
  if(!current)return;
  try{acceptSchematicLayout(fn());if(pathEdit)$("schematic-path-status").textContent="表示配線を反映（設計JSONとは別）";}
  catch(e){const message="配置を拒否（以前の配置を保持）："+e.message;$("schematic-layout-status").textContent=message;if(pathEdit)$("schematic-path-status").textContent=message;}
}
$("schematic-layout-ref").onchange=loadSchematicPosition;
$("schematic-layout-auto").onclick=()=>editSchematicLayout(()=>defaultShapedSchematicLayout(current));
$("schematic-layout-apply").onclick=()=>editSchematicLayout(()=>parseShapedSchematicLayout(current,bounded($("schematic-layout-json").value)));
$("schematic-layout-clear").onclick=()=>acceptSchematicLayout(null);
$("schematic-layout-symbols").onchange=()=>{
  const enabled=$("schematic-layout-symbols").checked;
  editSchematicLayout(()=>setShapedSchematicPresentation(current,schematicLayout,enabled));
  $("schematic-layout-symbols").checked=schematicLayout?.presentation==="documented";
};
$("schematic-layout-move").onclick=()=>editSchematicLayout(()=>moveShapedSchematicBlock(current,schematicLayout,$("schematic-layout-ref").value,
  dimension("schematic-layout-x"),dimension("schematic-layout-y")));

// Explicit display-only path editing on an already accepted logical net.
// No connection, disconnection, copper or approval is created by this command.
$("schematic-layout-click").onchange=()=>{if($("schematic-layout-click").checked)$("schematic-path-click").checked=false;};
$("schematic-path-click").onchange=()=>{if($("schematic-path-click").checked)$("schematic-layout-click").checked=false;};
$("schematic-path-save").onclick=()=>{$("schematic-path-click").checked=false;editSchematicLayout(()=>editShapedSchematicWire(current,schematicLayout,
  selectedPins[0],selectedPins[1],bounded($("schematic-path-waypoints").value)),true);};
$("schematic-path-remove").onclick=()=>{$("schematic-path-click").checked=false;editSchematicLayout(()=>editShapedSchematicWire(current,schematicLayout,
  selectedPins[0],selectedPins[1],null),true);};

// Generic numbered-pin schematic with explicit net labels and optional display paths.
// No inferred pin functions, symbol library, electrical direction or PCB wire geometry.
function drawSchematic(){
  const root=$("logical-schematic");clearCombinedMarkers();root.replaceChildren();
  const catalogRows=catalogPinRows();
  drawElectricalReview(catalogRows);
  drawCatalogElectricalSnapshot();
  drawCatalogBomPreflight();
  drawDocumentedSymbols(catalogRows);
  if(schematicLayout&&current){
    try{schematicLayout=parseShapedSchematicLayout(current,schematicLayout);}
    catch{
      schematicLayout=null;
      $("schematic-layout-status").textContent="部品構成または論理接続が変わったため配置・表示配線を解除しました（入力JSONは保持）";
    }
  }
  syncSchematicLayoutControls();
  root.setAttribute("data-free-layout",String(!!schematicLayout));
  const glyphs=new Map();
  if(schematicLayout?.presentation==="documented"){
    for(const c of current.components){
      if(matchShapedSymbolMap(c.reference,symbolMaps))continue;
      const glyph=documentedShapedLayoutSymbol(catalogRows.get(c.ref));
      if(glyph)glyphs.set(c.ref,glyph);
    }
  }
  const offsets=new Map([...glyphs].map(([ref,g])=>[ref,g.offsets]));
  $("schematic-path-count").textContent=(schematicLayout?.wires?.length??0)+" 本（表示のみ）";
  const coverageList=$("schematic-coverage-list");coverageList.replaceChildren();
  const coverage=schematicLayout&&current?inspectShapedSchematicCoverage(current,schematicLayout):[];
  const shared=new Set(coverage.flatMap(n=>n.sharedPins.map(pinKey)));
  $("schematic-coverage-status").textContent=schematicLayout?("表示経路が1グループのネット: "+coverage.filter(n=>n.groups.length===1).length+" / "+coverage.length+"（論理接続・ERCとは別）"):"自由配置時のみ集計";
  for(const n of coverage){
    const item=document.createElement("li");item.setAttribute("data-schematic-coverage-net",n.net);
    item.textContent=n.net+"： "+n.groups.length+" グループ / "+n.groups.map(g=>g.map(pinKey).join(", ")).join(" | ");
    if(n.groups.length>1){
      const complete=document.createElement("button");complete.type="button";
      complete.textContent="不足表示配線を直線で補完";
      complete.setAttribute("data-schematic-complete-net",n.net);
      complete.disabled=schematicWireName!==null;
      complete.onclick=()=>{
        if(!current||!schematicLayout||schematicWireName!==null)return;
        $("schematic-path-click").checked=false;$("schematic-layout-click").checked=false;
        editSchematicLayout(()=>completeShapedSchematicNet(current,schematicLayout,n.net,offsets),true);
      };
      item.append(" ",complete);
    }
    coverageList.append(item);
  }
  if(!current)return;
  function node(parent,tag,attrs,label){
    const el=document.createElementNS(NS,tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));
    if(label!==undefined)el.textContent=label;
    parent.append(el);return el;
  }
  const references=new Map(current.components.map(c=>[c.ref,c.reference]));
  const positions=new Map((schematicLayout?.positions??[]).map(p=>[p.ref,p]));
  let canvas=null;
  if(schematicLayout){
    const paths=shapedSchematicWirePaths(current,schematicLayout,offsets);
    let maxX=Math.max(440,...schematicLayout.positions.map(p=>p.x+440));
    let maxY=Math.max(100,...schematicLayout.positions.map(p=>p.y+58+references.get(p.ref).pads.length*30));
    for(const path of paths)for(const p of path.points){maxX=Math.max(maxX,p.x);maxY=Math.max(maxY,p.y);}
    const w=Math.min(30000,480+maxX),h=Math.min(30000,180+maxY);
    canvas=node(root,"svg",{width:w,height:h,viewBox:"0 0 "+w+" "+h,role:"group","aria-label":"回路図自由配置","data-schematic-sheet":"true"});
    const surface=node(canvas,"rect",{x:0,y:0,width:w,height:h,fill:"#fff","data-schematic-surface":"true"});
    surface.addEventListener("click",e=>{
      if(!current||!schematicLayout)return;
      if($("schematic-path-click").checked){
        try{
          const matrix=canvas.getScreenCTM();
          if(!matrix)throw Error("回路図座標を取得できません");
          const point=canvas.createSVGPoint();point.x=e.clientX;point.y=e.clientY;
          const q=point.matrixTransform(matrix.inverse());
          const waypoints=appendShapedSchematicWaypoint(current,schematicLayout,selectedPins[0],selectedPins[1],
            bounded($("schematic-path-waypoints").value),q.x,q.y);
          $("schematic-path-waypoints").value=JSON.stringify(waypoints);
          $("schematic-path-click").checked=false;
          $("schematic-path-status").textContent="中継点を追加（未確定）。追加・更新で表示配線に反映します。";
        }catch(e){$("schematic-path-status").textContent="中継点を拒否（入力を保持）："+e.message;}
        return;
      }
      if(!$("schematic-layout-click").checked)return;
      editSchematicLayout(()=>{
        const matrix=canvas.getScreenCTM();
        if(!matrix)throw Error("回路図座標を取得できません");
        const point=canvas.createSVGPoint();point.x=e.clientX;point.y=e.clientY;
        const q=point.matrixTransform(matrix.inverse());
        const next=placeShapedSchematicBlockAt(current,schematicLayout,$("schematic-layout-ref").value,q.x,q.y);
        $("schematic-layout-click").checked=false;
        return next;
      });
    });
    for(const path of paths){
      const line=node(canvas,"polyline",{points:path.points.map(p=>p.x+","+p.y).join(" "),fill:"none",
        stroke:"#397d60","stroke-width":2,"stroke-dasharray":"6 3","pointer-events":"none",
        "data-schematic-path":"true","data-from":pinKey(path.from),"data-to":pinKey(path.to)});
      node(line,"title",{},pinKey(path.from)+" → "+pinKey(path.to)+"（表示のみ）");
    }
  }
  for(const c of shapedLogicalPinView(current)){
    const mapping=matchShapedSymbolMap(references.get(c.ref),symbolMaps);
    const labels=new Map((mapping?.pins??[]).map(p=>[p.pin,p]));
    const documented=catalogRows.get(c.ref);
    const roles=new Map((documented?.pins??[]).map(p=>[p.pin,p.role]));
    const source=documented?documented.source+" · "+documented.reference:"";
    const height=58+c.pins.length*30;
    const attrs={role:"group","aria-label":c.ref+" "+c.part,"data-schematic-component":c.ref};
    const p=positions.get(c.ref);
    const sheet=canvas?node(canvas,"g",{...attrs,transform:"translate("+p.x+" "+p.y+")"}):
      node(root,"svg",{...attrs,viewBox:"0 0 440 "+height});
    node(sheet,"title",{},c.ref+" / "+c.part+(mapping?" / 申告元（未検証）: "+mapping.source:documented?" / 資料記載（出典未認証）: "+source:""));
    if(mapping)sheet.setAttribute("data-symbol-map","declared");
    else if(documented)sheet.setAttribute("data-symbol-map","catalog");
    const glyph=glyphs.get(c.ref);
    if(glyph){
      sheet.setAttribute("data-layout-symbol",glyph.symbol.kind);
      const inner=node(sheet,"g",{transform:glyph.transform});
      node(inner,"text",{x:12,y:16,"font-size":12,fill:"#20344a","font-weight":"bold"},c.ref+" "+c.part);
      drawSymbolGeometry(node,inner,c.ref,glyph.symbol,"data-schematic-pin",shared);
      continue;
    }
    node(sheet,"rect",{x:8,y:8,width:174,height:height-16,rx:5,fill:"#f0f4f9",stroke:"#536b83"});
    node(sheet,"text",{x:18,y:26,"font-size":13,"font-weight":"bold",fill:"#20344a"},c.ref.length>20?c.ref.slice(0,19)+"…":c.ref);
    node(sheet,"text",{x:18,y:41,"font-size":10,fill:"#20344a"},c.part.length>25?c.part.slice(0,24)+"…":c.part);
    c.pins.forEach((p,i)=>{
      const y=56+i*30,key=pinKey(p);
      const g=node(sheet,"g",{"data-schematic-pin":key,role:"button",tabindex:0,"aria-pressed":"false","aria-label":key+" "+(p.net??"未接続")});
      node(g,"rect",{x:132,y:y-11,width:302,height:25,rx:3,class:"schematic-hit",fill:"transparent"});
      const info=labels.get(p.pin);
      if(info){
        g.setAttribute("data-pin-type",info.type);
        g.setAttribute("aria-label",key+" "+info.name+" ("+info.type+", 申告・未検証) "+(p.net??"未接続"));
        node(g,"title",{},info.name+" / "+info.type+" / 申告元（未検証）: "+mapping.source);
        node(g,"text",{x:18,y:y+4,"font-size":10,fill:"#20344a","data-pin-name":info.name},info.name.length>16?info.name.slice(0,15)+"…":info.name);
      }else if(!mapping&&roles.has(p.pin)){
        const role=roles.get(p.pin);
        g.setAttribute("aria-label",key+" "+role+" (資料記載・出典未認証) "+(p.net??"未接続"));
        node(g,"title",{},role+" / 資料記載（出典未認証）: "+source);
        node(g,"text",{x:18,y:y+4,"font-size":10,fill:"#20344a","data-pin-name":role},role);
      }
      node(g,"text",{x:174,y:y+4,"text-anchor":"end","font-size":12,fill:"#20344a"},p.pin);
      node(g,"line",{x1:182,y1:y,x2:220,y2:y,stroke:p.net===null?"#87929c":"#397d60","stroke-width":2});
      node(g,"circle",{cx:220,cy:y,r:3.5,fill:p.net===null?"white":"#397d60",stroke:"#397d60"});
      if(shared.has(key)){
        const marker=node(g,"circle",{cx:220,cy:y,r:7,fill:"none",stroke:"#397d60","stroke-width":1.5,"data-schematic-shared-pin":key,"pointer-events":"none"});
        node(marker,"title",{},"複数の表示経路が共有する端子（交差点ではない）");
      }
      node(g,"text",{x:230,y:y+4,"font-size":10,fill:"#20344a"},p.net??"未接続");
      g.addEventListener("click",()=>pickPin(p,true));
      g.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();pickPin(p,true);}});
    });
  }
}


function drawDocumentedSymbols(rows){
 const root=$("catalog-symbol-preview");root.replaceChildren();
 const node=(parent,tag,attrs,label)=>{
  const el=document.createElementNS(NS,tag);
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));
  if(label!==undefined)el.textContent=label;
  parent.append(el);return el;
 };
 let count=0;
 for(const c of current?.components??[]){
  // User-declared maps retain priority; never show conflicting catalog glyphs.
  if(matchShapedSymbolMap(c.reference,symbolMaps))continue;
  const row=rows.get(c.ref),symbol=documentedShapedSymbol(row);
  if(!symbol)continue;
  count++;
  const sheet=node(root,"svg",{viewBox:"0 0 380 260",role:"group","aria-label":c.ref+" "+row.manufacturerPart,
    "data-catalog-symbol":c.ref,"data-symbol-kind":symbol.kind});
  node(sheet,"title",{},c.ref+" / "+row.manufacturerPart+" / "+row.source+" · "+row.reference);
  node(sheet,"text",{x:12,y:16,"font-size":12,fill:"#20344a","font-weight":"bold"},c.ref+" "+row.manufacturerPart);
  drawSymbolGeometry(node,sheet,c.ref,symbol,"data-symbol-pin",new Set());
 }
 $("catalog-symbol-preview-status").textContent=count+" 部品（対応形状のみ、ERC未実施）";
}

function drawSymbolGeometry(node,sheet,ref,symbol,pinAttribute,shared){
  for(const d of symbol.paths)node(sheet,"path",{d,fill:"none",stroke:"#20344a","stroke-width":2,"pointer-events":"none"});
  for(const [x,y,label] of symbol.labels)node(sheet,"text",{x,y,"font-size":12,fill:"#20344a"},label);
  for(const p of symbol.pins){
   const key=pinKey({ref,pin:p.pin});
   const g=node(sheet,"g",{[pinAttribute]:key,role:"button",tabindex:0,"aria-pressed":"false",
      "aria-label":key+" "+p.role+" "+(p.net??"未接続")});
   node(g,"title",{},key+" "+p.role+" / "+(p.net??"未接続"));
   node(g,"line",{x1:p.x,y1:p.y,x2:p.bodyX,y2:p.bodyY,stroke:p.net===null?"#87929c":"#397d60","stroke-width":2});
   node(g,"circle",{cx:p.x,cy:p.y,r:9,class:pinAttribute==="data-schematic-pin"?"schematic-hit":"symbol-hit",fill:"transparent",stroke:"transparent"});
   node(g,"circle",{cx:p.x,cy:p.y,r:3.5,fill:p.net===null?"white":"#397d60",stroke:"#397d60","pointer-events":"none"});
   node(g,"text",{x:p.labelX,y:p.labelY,"font-size":10,fill:"#20344a","data-pin-name":p.role},p.pin+" "+p.role);
   if(shared.has(key))node(g,"circle",{cx:p.x,cy:p.y,r:7,fill:"none",stroke:"#397d60","stroke-width":1.5,"data-schematic-shared-pin":key,"pointer-events":"none"});
   if(pinAttribute==="data-schematic-pin"&&p.net!==null)node(g,"text",{x:p.x,y:p.y+17,"font-size":9,fill:"#397d60","text-anchor":"middle"},p.net.length>16?p.net.slice(0,15)+"…":p.net);
   const pick=()=>pickPin({ref,pin:p.pin},true);
   g.addEventListener("click",pick);
   g.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();pick();}});
  }
}

function drawElectricalReview(catalogRows){
  const list=$("electrical-review-issues");list.replaceChildren();
  const summary=$("electrical-review-summary");
  if(!current){summary.textContent="設計未選択";return;}
  const report=inspectShapedElectrical(current,symbolMaps,catalogRows);
  summary.textContent="申告属性あり "+report.declaredKnown+" / "+report.total+" 端子、資料対応属性あり "+report.catalogKnown+" / "+report.total+" 端子、属性不明を含むネット "+report.incompleteNets+" / "+report.totalNets+"、参考指摘 "+report.issues.length+" 件（ERC未実施）";
  const messages={"connected-nc":"未接続指定端子にネットあり","multiple-declared-outputs":"複数の既知出力（競合の可能性）","input-only-net":"既知入力のみ（駆動源を確認）"};
  for(const issue of report.issues){
    const li=document.createElement("li");
    li.setAttribute("data-electrical-issue",issue.code);
    li.textContent=issue.net+"： "+messages[issue.code]+" — "+issue.pins.map(pinKey).join(", ");
    list.append(li);
  }
}

// Separate catalog-only snapshot: does not include unverified manual declarations.
// Recalculate on every accepted redraw and at download time, never reuse stale results.
function currentCatalogElectricalSnapshot(){
  if(!current?.components.length||!pinCatalog)return null;
  return encodeShapedElectricalSnapshot(current,pinCatalog);
}
function drawCatalogElectricalSnapshot(){
  const summary=$("catalog-electrical-summary"),list=$("catalog-electrical-issues"),save=$("catalog-electrical-save");
  list.replaceChildren();save.disabled=true;
  summary.textContent="設計と登録済み端子資料が必要です。";
  try{
    const snapshot=currentCatalogElectricalSnapshot();
    if(!snapshot)return;
    const {coverage,issues}=snapshot.report;
    summary.textContent="資料属性 "+coverage.knownPins+" / "+coverage.totalPins+" 端子、不明 "+coverage.unknownPins+
      " 端子、参考指摘 "+issues.length+" 件（ERC未実施）";
    for(const issue of issues){
      const li=document.createElement("li");
      li.dataset.catalogElectricalIssue=issue.code;
      li.textContent=(issue.net??"未接続")+"： "+issue.code+" — "+issue.pins.map(pinKey).join(", ");
      list.append(li);
    }
    save.disabled=false;
  }catch(e){summary.textContent="参考検証不可："+e.message;}
}
$("catalog-electrical-save").onclick=()=>{
  try{
    const snapshot=currentCatalogElectricalSnapshot();
    if(!snapshot)return;
    const url=URL.createObjectURL(new Blob([snapshot.text],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="DO_NOT_ORDER-electrical-review.json";
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){$("catalog-electrical-summary").textContent="保存不可："+e.message;}
};


// Explicit revision-bound supplier sidecar. No design mutation or upload.
let thtBindingModel=null,thtBindingCatalog=null,thtBindingRevision=0;
function selectedThtBindings(){
  return [...$("tht-binding-rows").querySelectorAll("select")].filter(node=>node.value)
    .map(node=>({ref:node.dataset.thtRef,lcsc:node.value}));
}
function syncThtBinding(){
  clearCatalogBomTable();
  const count=selectedThtBindings().length;
  $("tht-binding-save").disabled=!count;
  $("author-tht-export").disabled=!count||$("author-electrical-export").disabled;
  $("tht-binding-import").disabled=!$("tht-binding-file").files.length;
  $("tht-binding-status").textContent=count+" 部品を明示選択（在庫・形状・実装未確認）";
}
function drawThtBindings(){
  if(thtBindingModel===current&&thtBindingCatalog===pinCatalog)return;
  thtBindingModel=current;thtBindingCatalog=pinCatalog;++thtBindingRevision;
  clearCatalogBomTable();
  const root=$("tht-binding-rows"),status=$("tht-binding-status");
  root.replaceChildren();$("tht-binding-save").disabled=true;$("author-tht-export").disabled=true;
  $("tht-binding-file").value="";$("tht-binding-file").disabled=true;$("tht-binding-import").disabled=true;
  status.textContent="設計と登録済みカタログが必要です。";
  if(!current?.components.length||!pinCatalog)return;
  try{
    for(const row of shapedThtBindingChoices(current,pinCatalog)){
      const label=document.createElement("label"),select=document.createElement("select");
      label.textContent=row.ref+" / "+row.manufacturerPart+" / "+row.package+" ";
      select.dataset.thtRef=row.ref;select.add(new Option(row.choices.length?"未指定":"一致候補なし",""));
      for(const lcsc of row.choices)select.add(new Option(lcsc,lcsc));
      select.disabled=!row.choices.length;
      select.onchange=()=>{++thtBindingRevision;syncThtBinding();};
      label.append(select);const li=document.createElement("li");li.append(label);root.append(li);
    }
    $("tht-binding-file").disabled=false;
    syncThtBinding();
  }catch(e){root.replaceChildren();status.textContent="供給部品候補なし："+e.message;}
}
$("tht-binding-save").onclick=async()=>{
  if($("tht-binding-save").disabled)return;
  const model=current,catalog=pinCatalog,revision=++thtBindingRevision,selections=selectedThtBindings();
  $("tht-binding-save").disabled=true;
  try{
    const binding=await encodeShapedThtBindings(model,catalog,selections);
    if(revision!==thtBindingRevision||current!==model||pinCatalog!==catalog)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(binding,null,2)+"\n"],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="DO_NOT_ORDER-tht-supplier-bindings.json";
    try{document.body.append(a);a.click();}
    finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    $("tht-binding-status").textContent="対応付けJSONを保存しました（同じ設計JSONと使用・発注不可）。";
  }catch(e){if(revision===thtBindingRevision)$("tht-binding-status").textContent="保存不可："+e.message;}
  finally{if(revision===thtBindingRevision)$("tht-binding-save").disabled=!selectedThtBindings().length;}
};

$("tht-binding-file").onchange=()=>{++thtBindingRevision;syncThtBinding();};
$("tht-binding-import").onclick=async()=>{
  if($("tht-binding-import").disabled)return;
  const model=current,catalog=pinCatalog,revision=++thtBindingRevision,file=$("tht-binding-file").files[0];
  $("tht-binding-import").disabled=true;$("tht-binding-save").disabled=true;
  clearCatalogBomTable();
  try{
    if(!file||file.size>65536)throw Error("対応付けファイルは64 KiBまで");
    const bindings=await decodeShapedThtBindings(model,catalog,await file.text());
    if(revision!==thtBindingRevision||current!==model||pinCatalog!==catalog)return;
    const values=new Map(bindings.map(b=>[b.ref,b.lcsc]));
    const nodes=[...$("tht-binding-rows").querySelectorAll("select")];
    if(bindings.some(b=>!nodes.some(n=>n.dataset.thtRef===b.ref&&!n.disabled&&[...n.options].some(o=>o.value===b.lcsc))))
      throw Error("現在の候補と一致しません");
    for(const node of nodes)node.value=values.get(node.dataset.thtRef)||"";
    syncThtBinding();
    $("tht-binding-status").textContent=bindings.length+" 部品の対応付けを再読込しました（発注不可）。";
  }catch(e){if(revision===thtBindingRevision)$("tht-binding-status").textContent="再読込不可："+e.message;}
  finally{if(revision===thtBindingRevision){
    $("tht-binding-file").value="";$("tht-binding-import").disabled=true;
    $("tht-binding-save").disabled=!selectedThtBindings().length;
  }}
};

// Same accepted model and catalog used by the existing pin advisory. No upload.
function drawCatalogBomPreflight(){
  drawThtBindings();
  const summary=$("catalog-bom-summary"),list=$("catalog-bom-rows"),save=$("catalog-bom-save");
  list.replaceChildren();save.disabled=true;
  summary.textContent="設計と登録済みカタログが必要です。";
  if(!current?.components.length||!pinCatalog)return;
  try{
    const report=shapedCatalogBomPreflight(current,pinCatalog);
    summary.textContent="登録識別一致 "+report.matched+" / "+report.count+" 部品、未照合 "+report.unresolved+" 部品（在庫・実装未確認）";
    for(const row of report.rows){
      const li=document.createElement("li");
      li.dataset.bomRef=row.ref;li.dataset.bomStatus=row.status;
      li.textContent=row.ref+" / "+row.manufacturerPart+" / "+row.package+" / "+(row.declaredLcsc??"LCSC未指定")+" — "+row.status;
      list.append(li);
    }
    save.disabled=false;
  }catch(e){summary.textContent="部品照合不可："+e.message;}
}
$("catalog-bom-save").onclick=async()=>{
  if($("catalog-bom-save").disabled)return;
  const model=current,catalog=pinCatalog;
  if(!model||!catalog)return;
  try{
    const report=await encodeShapedCatalogBomSnapshot(model,catalog);
    if(current!==model||pinCatalog!==catalog)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)+"\n"],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="DO_NOT_ORDER-catalog-bom-preflight.json";
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){if(current===model&&pinCatalog===catalog)$("catalog-bom-summary").textContent="保存不可："+e.message;}
};

// Local, explicit CSV preview. Never persist it or imply assembly approval.
let catalogBomTableGeneration=0,catalogBomTableCsv=null;
function clearCatalogBomTable(){
  ++catalogBomTableGeneration;catalogBomTableCsv=null;
  $("catalog-bom-table-text").value="";
  $("catalog-bom-table-download").disabled=true;
  $("catalog-bom-table-preview").disabled=!(current?.components.length&&pinCatalog);
  $("catalog-bom-table-status").textContent="全ての部品の識別一致が必要です（発注不可）。";
}
$("catalog-bom-table-preview").onclick=async()=>{
  if($("catalog-bom-table-preview").disabled)return;
  clearCatalogBomTable();
  const model=current,catalog=pinCatalog,selections=selectedThtBindings(),generation=catalogBomTableGeneration;
  const stillCurrent=()=>generation===catalogBomTableGeneration&&model===current&&catalog===pinCatalog&&
    JSON.stringify(selections)===JSON.stringify(selectedThtBindings());
  $("catalog-bom-table-preview").disabled=true;
  $("catalog-bom-table-status").textContent="照合中…";
  try{
    const binding=selections.length?await encodeShapedThtBindings(model,catalog,selections):null;
    if(!stillCurrent())return;
    const table=shapedCatalogBomTable(model,catalog,binding,binding?.designSha256??null);
    catalogBomTableCsv=table.files["REVIEW_ONLY-catalog-identity-BOM.csv"];
    $("catalog-bom-table-text").value=catalogBomTableCsv;
    $("catalog-bom-table-download").disabled=false;
    $("catalog-bom-table-status").textContent=table.count+" 部品 / "+table.groupCount+" グループ（在庫・形状・実装未確認、発注不可）";
  }catch(e){if(stillCurrent())$("catalog-bom-table-status").textContent="生成不可："+e.message;}
  finally{if(stillCurrent())$("catalog-bom-table-preview").disabled=false;}
};
$("catalog-bom-table-download").onclick=()=>{
  if($("catalog-bom-table-download").disabled||catalogBomTableCsv===null)return;
  const url=URL.createObjectURL(new Blob([catalogBomTableCsv],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=url;a.download="REVIEW_ONLY-catalog-identity-BOM.csv";
  try{document.body.append(a);a.click();}
  finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
};

// Explicit server diagnostic for the accepted bare shaped snapshot. Never uploads on redraw.
let combinedGeneration=0,combinedController=null,combinedResult=null,authorFabricationEvidence=null;
const combinedEligible=()=>!!(current?.components.length&&acceptedReport?.shapedPlatedPreview);
function clearCombinedMarkers(){
  for(const node of $("block-preview").querySelectorAll("[data-combined-marker]"))node.remove();
  for(const node of $("logical-schematic").querySelectorAll("[data-combined-erc-marker]"))node.remove();
  for(const node of $("block-preview").querySelectorAll("[data-combined-pcb-marker]"))node.remove();
  for(const button of $("combined-findings").querySelectorAll("[data-combined-show]"))button.setAttribute("aria-pressed","false");
}
function showCombinedMarkers(button,markers,snapshot,token){
  if(current!==snapshot||combinedGeneration!==token||combinedResult?.snapshot!==snapshot)return;
  const wasActive=button.getAttribute("aria-pressed")==="true";
  clearCombinedMarkers();if(wasActive)return;
  for(const p of markers){
    svg("circle",{cx:p.x,cy:p.y,r:.7,fill:"none",stroke:"#ff7090","stroke-width":.18,"pointer-events":"none","data-combined-marker":"true","aria-hidden":"true"});
    svg("circle",{cx:p.x,cy:p.y,r:.16,fill:"#ff7090","pointer-events":"none","data-combined-marker":"true","aria-hidden":"true"});
  }
  button.setAttribute("aria-pressed","true");
  $("block-preview").scrollIntoView({block:"center"});
}
function showCombinedErcTargets(button,targets,snapshot,token){
  if(current!==snapshot||combinedGeneration!==token||combinedResult?.snapshot!==snapshot)return;
  const wasActive=button.getAttribute("aria-pressed")==="true";
  clearCombinedMarkers();if(wasActive)return;
  const root=$("logical-schematic");let first=null;
  for(const t of targets){
    const attr=t.pin===null?"data-schematic-component":"data-schematic-pin";
    const value=t.pin===null?t.ref:pinKey(t);
    const matches=[...root.querySelectorAll("["+attr+"]")].filter(n=>n.getAttribute(attr)===value);
    if(matches.length!==1)continue;
    const node=matches[0],b=node.getBBox();
    if(![b.x,b.y,b.width,b.height].every(Number.isFinite)||b.width<=0||b.height<=0)continue;
    const marker=document.createElementNS(NS,"rect");
    for(const [k,v] of Object.entries({x:b.x-2,y:b.y-2,width:b.width+4,height:b.height+4,rx:3,fill:"none",stroke:"#d32f52","stroke-width":2,"pointer-events":"none","data-combined-erc-marker":"true","aria-hidden":"true"}))marker.setAttribute(k,String(v));
    node.append(marker);first??=node;
  }
  if(first){button.setAttribute("aria-pressed","true");first.scrollIntoView({block:"center"});}
}
function showCombinedPcbTargets(button,targets,snapshot,token){
  if(current!==snapshot||combinedGeneration!==token||combinedResult?.snapshot!==snapshot)return;
  const wasActive=button.getAttribute("aria-pressed")==="true";
  clearCombinedMarkers();if(wasActive)return;
  const root=$("block-preview"),nodes=new Map();
  for(const node of root.querySelectorAll("[data-combined-pcb-key]")){
    const key=node.getAttribute("data-combined-pcb-key");
    nodes.set(key,nodes.has(key)?null:node);
  }
  let shown=0;
  for(const key of new Set(targets.flatMap(t=>t.nodes))){
    const node=nodes.get(key);if(!node)continue;
    const tag=node.localName,attrs={};
    for(const name of ["x","y","width","height","rx","cx","cy","r","x1","y1","x2","y2","transform","stroke-linecap"])
      if(node.hasAttribute(name))attrs[name]=node.getAttribute(name);
    svg(tag,{...attrs,fill:"none",stroke:"#ff7090","stroke-width":tag==="line"?Number(node.getAttribute("stroke-width"))+.22:.18,
      "pointer-events":"none","data-combined-pcb-marker":key,"aria-hidden":"true"});
    shown++;
  }
  if(shown){button.setAttribute("aria-pressed","true");root.scrollIntoView({block:"center"});}
}
function resetCombinedDiagnostic(){
  clearCombinedMarkers();
  ++combinedGeneration;combinedController?.abort();combinedController=null;combinedResult=null;
  $("combined-run").disabled=!combinedEligible();$("combined-save").disabled=true;syncAuthorEvidence();
  $("combined-findings").replaceChildren();$("combined-finding-count").textContent="";
  $("combined-summary").textContent=combinedEligible()?"未実行・設計変更後は再実行が必要です。":"新パッド形状の設計が必要です。";
}
async function readCombinedResponse(response){
  if(!response.ok||(response.headers.get("content-type")||"").split(";")[0].trim().toLowerCase()!=="application/json"||!response.body)
    throw Error("診断サービスに接続できません（ホスト版が必要です）");
  const reader=response.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let size=0,text="";
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>32*1024*1024)throw Error("診断応答上限32 MiB");
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  }finally{try{await reader.cancel();}catch{}reader.releaseLock();}
}
$("combined-run").onclick=async()=>{
  if(!combinedEligible()||combinedController)return;
  if(!window.confirm("現在の設計JSONを同一オリジンの診断サーバーに送信します。発注・製造承認は行いません。続行しますか？"))return;
  resetCombinedDiagnostic();
  const snapshot=current,source=JSON.stringify(snapshot,null,2),token=combinedGeneration;
  const controller=new AbortController();combinedController=controller;
  const active=()=>token===combinedGeneration&&current===snapshot&&combinedController===controller;
  $("combined-run").disabled=true;$("combined-summary").textContent="独立ERC・DRCを実行中…";
  const timer=setTimeout(()=>controller.abort(),240000);
  try{
    if(!globalThis.crypto?.subtle)throw Error("安全な接続（HTTPSまたはlocalhost）が必要です");
    const bytes=new TextEncoder().encode(source);
    if(bytes.length>LIMIT)throw Error("JSON上限2 MB");
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
    if(!active())return;
    const response=await fetch("/api/shaped-combined-diagnostic",{method:"POST",headers:{"Content-Type":"application/json"},body:source,credentials:"same-origin",cache:"no-store",redirect:"error",signal:controller.signal});
    const report=await readCombinedResponse(response);
    if(!active())return;
    const summary=boundCombinedSummary(report,hash,snapshot.version);
    const findings=combinedFindingRows(report,summary,snapshot.board,snapshot,acceptedReport.preview,acceptedReport.diagnosticRouteGroups);
    const fragment=document.createDocumentFragment();
    for(const row of findings.rows){
      const li=document.createElement("li");li.textContent=row.kind+" / "+row.severity+" / "+row.type+(row.description?"： "+row.description:"");
      if(row.details.length){const ul=document.createElement("ul");for(const detail of row.details){const item=document.createElement("li");item.textContent=detail;ul.append(item);}li.append(ul);}
      if(row.targets.length){
        const button=document.createElement("button");button.type="button";
        button.textContent=" 回路図上の対応オブジェクトを表示・解除 ("+row.targets.map(t=>t.pin===null?t.ref:pinKey(t)).join(", ")+")";
        button.setAttribute("data-combined-show","true");button.setAttribute("data-combined-erc-show","true");button.setAttribute("aria-pressed","false");
        button.onclick=()=>showCombinedErcTargets(button,row.targets,snapshot,token);li.append(button);
      }
      if(row.pcbTargets.length){
        const button=document.createElement("button");button.type="button";
        button.textContent=" PCB上の対応オブジェクトを表示・解除 ("+row.pcbTargets.map(t=>t.label).join(", ")+")";
        button.setAttribute("data-combined-show","true");button.setAttribute("data-combined-pcb-show","true");button.setAttribute("aria-pressed","false");
        button.onclick=()=>showCombinedPcbTargets(button,row.pcbTargets,snapshot,token);li.append(button);
      }
      if(row.markers.length){
        const button=document.createElement("button");button.type="button";button.textContent=" PCB上の報告位置を表示・解除 ("+row.markers.length+")";
        button.setAttribute("data-combined-show","true");button.setAttribute("aria-pressed","false");
        button.onclick=()=>showCombinedMarkers(button,row.markers,snapshot,token);li.append(button);
      }
      fragment.append(li);
    }
    $("combined-findings").replaceChildren(fragment);
    $("combined-finding-count").textContent=findings.rows.length+" / "+findings.total+" 件（詳細はJSON、PCB位置は報告座標・対応オブジェクトはUUID一致のみ参考表示）。 "+combinedErcCoverageText(findings.ercCoverage);
    combinedResult={snapshot,report};
    const {erc,drc,draftRatlines}=summary;
    $("combined-summary").textContent="独立診断実行済み / ERC：エラー "+erc.error+"、警告 "+erc.warning+"、その他 "+erc.other+" / DRC：エラー "+drc.error+"、警告 "+drc.warning+"、その他 "+drc.other+"、未接続 "+drc.unconnected+" / 下書き未配線リンク "+draftRatlines+"（発注不可・合格判定なし）";
    $("combined-save").disabled=false;syncAuthorEvidence();
  }catch(e){if(active())$("combined-summary").textContent="診断不可："+(controller.signal.aborted?"時間制限":e.message);}
  finally{clearTimeout(timer);if(active()){combinedController=null;$("combined-run").disabled=!combinedEligible();}}
};
$("combined-save").onclick=()=>{
  if(!combinedResult||combinedResult.snapshot!==current)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(combinedResult.report)],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download="DO_NOT_ORDER-combined-diagnostic.json";
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
};

function drawLogicalPins(){
  const root=$("logical-pins");root.replaceChildren();
  if(!current)return;
  for(const c of shapedLogicalPinView(current)){
    const group=document.createElement("fieldset"),heading=document.createElement("legend");
    heading.textContent=c.ref+" / "+c.part;group.append(heading);
    for(const p of c.pins){
      const button=document.createElement("button");
      button.type="button";button.textContent=p.pin+" — "+(p.net??"未接続");
      button.setAttribute("data-logical-pin",pinKey(p));
      button.setAttribute("aria-label",pinKey(p)+" "+(p.net??"未接続"));
      button.onclick=()=>pickPin(p);group.append(button);
    }
    root.append(group);
  }
}
$("disconnect-pin").onclick=()=>{
  if(!current||selectedPins.length!==1)return;
  epoch++;
  try{
    const next=prepare(disconnectShapedPin(current,selectedPins[0]));
    if(!window.confirm("選択端子の論理接続だけを解除しますか？"))return;
    accept(next);status("端子の論理接続を解除しました（独立DRC未実行）。");
  }catch(e){status("変更を拒否しました（元の設計を保持）："+e.message);}
};
function drawPreview(){
  $("block-preview").replaceChildren();
  if(!current||!acceptedReport)return;
  const {width:w,height:h}=current.board,{pads,segments,ratlines,vias=[]}=acceptedReport.preview;
  $("block-preview").setAttribute("viewBox",[-w/2-1,-h/2-1,w+2,h+2].join(" "));
  svg("rect",{x:-w/2,y:-h/2,width:w,height:h,"data-board-surface":"true",fill:"#254b3b",stroke:"#9cb8a6","stroke-width":.08});
  for(const [i,p] of segments.entries())svg("line",{x1:p.from.x,y1:-p.from.y,x2:p.to.x,y2:-p.to.y,stroke:layerColor[p.layer],"stroke-width":p.width,"stroke-linecap":"round","data-layer":p.layer,"data-combined-pcb-key":JSON.stringify(["segment",i])});
  for(const p of ratlines)svg("line",{x1:p.from.x,y1:-p.from.y,x2:p.to.x,y2:-p.to.y,stroke:"#f0e6ae","stroke-width":.12,"stroke-dasharray":".45 .3","data-ratline":p.net});
  for(const [i,p] of vias.entries()){
    svg("circle",{cx:p.x,cy:-p.y,r:p.diameter/2,fill:"#d7b773","data-via":p.net,"data-combined-pcb-key":JSON.stringify(["via",i])});
    svg("circle",{cx:p.x,cy:-p.y,r:p.drill/2,fill:"#19232e"});
  }
  for(const p of pads){
    const id=pinKey(p),attrs={fill:"#d7b773","data-pad":id,"data-combined-pcb-key":JSON.stringify(["pad",p.ref,p.pin]),tabindex:0,role:"button","aria-label":id};
    const node=p.shape==="circle"?svg("circle",{...attrs,cx:p.x,cy:-p.y,r:p.radius}):
      svg("rect",{...attrs,x:p.x-p.width/2,y:-p.y-p.height/2,width:p.width,height:p.height,
        rx:p.shape==="pill"?p.radius:0,transform:"rotate("+(-p.rotation)+" "+p.x+" "+(-p.y)+")"});
    node.addEventListener("click",()=>pickPin(p));
    node.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();pickPin(p);}});
    if(p.drill!==undefined)svg("circle",{cx:p.x,cy:-p.y,r:p.drill/2,fill:"#19232e","pointer-events":"none","data-drill":id});
    svg("text",{x:p.x,y:-p.y-.6,fill:"#fff","font-size":.5,"text-anchor":"middle","pointer-events":"none"},id);
  }
  syncPinSelection();
}
$("clear-pins").onclick=cancelSchematicWire;
// Click only the bare board surface in the explicitly enabled waypoint mode.
// Convert SVG screen coordinates back to the shared Y-up millimetre frame.
$("block-preview").addEventListener("click",e=>{
  if(!current||e.target.getAttribute("data-board-surface")!=="true")return;
  if($("placement-click").checked&&$("placement-ref").value){
    try{
      const {x,y}=boardPoint(e);
      $("placement-x").value=String(x);$("placement-y").value=String(y);
      status("配置座標を選択しました（未反映）："+x+", "+y+" mm");
    }catch(e){status("配置座標を拒否しました："+e.message);}
    return;
  }
  if(selectedPins.length!==2||!$("route-click-waypoint").checked)return;
  try{
    const {x,y}=boardPoint(e),points=bounded($("route-waypoints").value);
    if(!Array.isArray(points)||points.length>=128)throw Error("中継点が不正または上限です");
    points.push({x,y});$("route-waypoints").value=JSON.stringify(points);
    status("中継点を追加しました（未反映）："+x+", "+y+" mm");
  }catch(e){status("中継点を拒否しました："+e.message);}
});
$("add-selected-route").onclick=()=>{
  if(!current||selectedPins.length!==2)return;
  epoch++;
  try{
    const next=prepare(addSelectedShapedRoute(current,selectedPins[0],selectedPins[1],{
      id:$("route-id").value.trim(),layer:$("route-layer").value,
      width:dimension("route-width"),waypoints:bounded($("route-waypoints").value)
    }));
    accept(next);status("端子間の手動配線を追加しました（独立DRC未実行）。");
  }catch(e){status("変更を拒否しました（元の設計を保持）："+e.message);}
};
function commitPinConnection(name){
  if(!current||selectedPins.length!==2)return false;
  epoch++;
  try{
    const next=prepare(connectReviewPins(current,selectedPins[0],selectedPins[1],name));
    accept(next);status("端子を論理ネットに接続しました（銅箔未追加・独立DRC未実行）。");return true;
  }catch(e){status("変更を拒否しました（元の設計を保持）："+e.message);return false;}
}
$("connect-pins").onclick=()=>{
  if(schematicWireName===null)commitPinConnection($("pin-net").value.trim());
};

function accept({doc,raw,report},nextHistory=recordShapedHistory(history,raw)){
  history=nextHistory;
  $("undo-design").disabled=!stepShapedHistory(history,-1);
  $("redo-design").disabled=!stepShapedHistory(history,1);
  current=doc;acceptedReport=report;selectedPins=[];schematicWireName=null;epoch++;resetCombinedDiagnostic();resetAuthorFabrication();
  $("route-waypoints").value="[]";$("route-click-waypoint").checked=false;drawLogicalPins();drawSchematic();syncNetInspector();drawPreview();syncPlacement();syncRouteEditor();resetComponentForm();
  $("current").value=raw;$("save").disabled=$("apply").disabled=$("replace-block").disabled=false;
  $("review-handoff").disabled=!(doc.nets.length&&report.shapedPlatedPreview&&report.preview.ratlines.length===0);
  $("summary").textContent=(doc.version===2?4:2)+"層 / 部品 "+doc.components.length+" / ネット "+doc.nets.length+
    " / 配線 "+doc.routes.length+" / 未配線リンク "+report.preview.ratlines.length+"（独立DRC未実行・発注不可）";
}
function replace(next){
  if(current&&!window.confirm("現在の作業コピーを置き換えます。必要なら先にJSONを保存してください。"))return;
  schematicLayout=null;$("schematic-layout-click").checked=false;$("schematic-layout-json").value="";$("schematic-layout-status").textContent="自動表示";
  accept(next,recordShapedHistory(null,next.raw,true));status("作業コピーを検証して読み込みました。");
}
function navigateHistory(delta){
  const next=stepShapedHistory(history,delta);
  if(!next)return;
  ++epoch;
  try{
    // Validate again before moving the history cursor; all derived UI is refreshed.
    const prepared=prepare(bounded(next.entries[next.index]));
    accept(prepared,next);
    status(delta<0?"設計変更を元に戻しました（独立DRC未実行）。":"設計変更をやり直しました（独立DRC未実行）。");
  }catch(e){status("履歴の復元を拒否しました（元の設計を保持）："+e.message);}
}
$("undo-design").onclick=()=>navigateHistory(-1);
$("redo-design").onclick=()=>navigateHistory(1);
const dimension=id=>$(id).value.trim()===""?NaN:Number($(id).value);
$("new").onclick=()=>{
  epoch++;
  try{
    const four=$("layers").value==="4";
    replace(prepare({format:"pcbwb-detached-round-tht-board",version:four?2:1,
      board:{width:dimension("width"),height:dimension("height"),...(four?{copperLayerCount:4}:{})},components:[],nets:[],routes:[]}));
  }catch(e){status("変更を拒否しました（元の設計を保持）："+e.message);}
};
$("load").onchange=async()=>{
  const file=$("load").files[0],token=++epoch;
  $("load").value="";
  if(!file)return;
  try{
    if(file.size>LIMIT)throw Error("JSON上限2 MB");
    const raw=await file.text();
    if(token!==epoch)return;
    replace(prepare(bounded(raw)));
  }catch(e){if(token===epoch)status("読込を拒否しました（元の設計を保持）："+e.message);}
};
$("apply").onclick=()=>{
  if(!current)return;
  epoch++;
  try{
    const next=appendShapedCircuitBlock(current,bounded($("block").value));
    accept(prepare(next));status("回路ブロックを追加しました（独立DRC未実行）。");
  }catch(e){status("変更を拒否しました（元の設計を保持）："+e.message);}
};
$("replace-block").onclick=()=>{
  if(!current)return;
  epoch++;
  try{
    const next=prepare(replaceShapedCircuitBlock(current,bounded($("block").value)));
    if(!window.confirm("指定した部品・ネット・配線の削除と追加を一括反映します。続行しますか？"))return;
    accept(next);status("回路ブロックを更新しました（独立DRC未実行）。");
  }catch(e){status("変更を拒否しました（元の設計を保持）："+e.message);}
};
$("save").onclick=()=>{
  if(!current)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(current,null,2)],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download="DO_NOT_ORDER-circuit-block.json";
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
};


 // Fresh manufacturing review from the accepted authoring snapshot, not a prior
 // diagnostic verdict. The existing client validates the entire returned ZIP.
let authorFabricationController=null;
function currentAuthorEvidence(){
  if(!current||combinedResult?.snapshot!==current||authorFabricationEvidence?.snapshot!==current)return null;
  const {sourceSha256,archiveSha256,artifactIdentity}=authorFabricationEvidence;
  if(combinedResult.report.requestSha256!==sourceSha256)return null;
  return authorEvidenceReceipt(combinedResult.report,sourceSha256,archiveSha256,current.version,artifactIdentity);
}
function syncAuthorEvidence(){
  $("author-evidence-save").disabled=true;
  $("author-evidence-parity").textContent="照合未実行";
  try{
    const receipt=currentAuthorEvidence();
    if(receipt){$("author-evidence-save").disabled=false;
      $("author-evidence-parity").textContent="生成基板："+(receipt.archiveAndDiagnosticBoardParityVerified?"一致":"不一致")+" / DRCルール："+(receipt.archiveAndDiagnosticRulesParityVerified?"一致":"不一致")+"（SHA-256・別実行）";
    }
  }catch{} // incompatible or stale evidence stays unavailable
}
$("author-evidence-save").onclick=()=>{
  try{
    const receipt=currentAuthorEvidence();if(!receipt)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(receipt)],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="DO_NOT_ORDER-author-review-evidence.json";
    try{document.body.append(a);a.click();}
    finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  }catch(e){$("author-fabrication-status").textContent="照合記録保存不可："+e.message;}
};
const authorFabricationEligible=()=>!!(current?.nets.length&&acceptedReport?.shapedPlatedPreview&&acceptedReport.preview.ratlines.length===0);
function syncAuthorFabrication(){
  $("author-fabrication").disabled=!authorFabricationEligible()||!!authorFabricationController;
  $("author-electrical-export").disabled=$("author-fabrication").disabled;
  $("author-tht-export").disabled=$("author-fabrication").disabled||!selectedThtBindings().length;
  $("author-fabrication-cancel").disabled=!authorFabricationController||authorFabricationController.signal.aborted;
}
function resetAuthorFabrication(){
  authorFabricationController?.abort();authorFabricationController=null;authorFabricationEvidence=null;syncAuthorFabrication();syncAuthorEvidence();
  $("author-fabrication-status").textContent=authorFabricationEligible()?"未取得・新規独立検証が必要です。":"完全配線済みの新パッド形状設計が必要です。";
}
$("author-fabrication-cancel").onclick=()=>{authorFabricationController?.abort();syncAuthorFabrication();};
$("author-fabrication").onclick=()=>runAuthorFabrication(false);
$("author-electrical-export").onclick=()=>runAuthorFabrication(true);
$("author-tht-export").onclick=()=>runAuthorFabrication(true,true);
async function runAuthorFabrication(electricalExport,explicitTht=false){
  if(!authorFabricationEligible()||authorFabricationController||(explicitTht&&!selectedThtBindings().length))return;
  if(!window.confirm(explicitTht?"現在の設計JSONと明示選択したTHT供給部品情報を同一オリジンの検証サービスへ送信します。発注不可。続行しますか？":electricalExport?"現在の設計JSONを同一オリジンの一括電気・製造参考検証サービスへ送信します。ERC合格・発注・製造承認は行いません。続行しますか？":"現在の設計JSONを同一オリジンの製造参考検証サービスへ送信します。発注・製造承認は行いません。続行しますか？"))return;
  const snapshot=current,controller=new AbortController(),catalog=pinCatalog,selections=selectedThtBindings(),bindingRevision=thtBindingRevision;
  const checkSelection=()=>{if(explicitTht&&(bindingRevision!==thtBindingRevision||pinCatalog!==catalog))throw Error("供給部品選択が変更されました");};
  authorFabricationController=controller;authorFabricationEvidence=null;syncAuthorFabrication();syncAuthorEvidence();
  const active=()=>current===snapshot&&authorFabricationController===controller;
  const output=$("author-fabrication-status");
  output.textContent=electricalExport?"新規一括電気・製造参考検証中…":"新規独立製造参考検証中…";
  const timer=setTimeout(()=>controller.abort(),390000);
  try{
    const source=new TextEncoder().encode(prepare(snapshot).raw);
    const bindings=explicitTht?new TextEncoder().encode(JSON.stringify(await encodeShapedThtBindings(snapshot,catalog,selections),null,2)+"\n"):null;
    if(!active())return;checkSelection();
    if(controller.signal.aborted)throw Error("取得中断");
    const session=await requestShapedAssemblyEvidence(source,{signal:controller.signal,electricalExport,bindings});
    if(!active())return;checkSelection();
    if(!active())return;
    if(controller.signal.aborted)throw Error("取得中断");
    const bytes=session.archiveBytes();
    const sha=async raw=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)),b=>b.toString(16).padStart(2,"0")).join("");
    const sourceSha256=await sha(source),archiveSha256=await sha(bytes);
    if(!active())return;checkSelection();
    if(controller.signal.aborted)throw Error("取得中断");
    const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"}));
    const a=document.createElement("a");a.href=url;a.download=explicitTht?"PCBWB-SHAPED-THT-REFERENCE-DO-NOT-ORDER.zip":electricalExport?"PCBWB-SHAPED-ELECTRICAL-REFERENCE-DO-NOT-ORDER.zip":"PCBWB-SHAPED-ASSEMBLY-REFERENCE-DO-NOT-ORDER.zip";
    try{document.body.append(a);a.click();}
    finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    if(!electricalExport)authorFabricationEvidence={snapshot,sourceSha256,archiveSha256,artifactIdentity:session.artifactIdentity()};
    syncAuthorEvidence();
    output.textContent=explicitTht?"THT供給部品付き製造参考ZIP内部照合済み（発注不可・在庫未確認）。":electricalExport?"一括電気・製造参考ZIP内部照合済み。ERC診断・DRC・Gerber・ドリル・参考CSV（発注不可・ERC合格判定なし）。":"新規独立DRC・参考製造ZIP内部照合済み。Gerber・ドリル・配置基準点参考CSV（発注不可・ERC合格判定なし）。";
  }catch(e){if(active())output.textContent=controller.signal.aborted?"取得中止（サーバー処理が継続する場合があります）":"製造参考ZIP取得不可："+e.message;}
  finally{clearTimeout(timer);if(active()){authorFabricationController=null;syncAuthorFabrication();}}
}

// Only an accepted, fully routed shaped draft can stage a separate review tab.
// The receiver still requires explicit confirmation before contacting the server.
$("review-handoff").onclick=()=>{
  if(!current)return;
  try{
    const report=buildRoundThtReviewBoard(current,{...options,includeShapedReviewBoard:true,includeRouteIdentity:true});
    if(!current.nets.length||report.board!==null||typeof report.shapedReviewBoard!=="string"||report.preview.ratlines.length)
      throw Error("論理ネットがあり、完全配線済みの新パッド形状設計が必要です");
    offerShapedReview(prepare(current).raw);
    status("独立レビュー画面を開きました。受信確認後に新規検証を実行してください（未送信・発注不可）。");
  }catch(e){status("引き継ぎ不可（元の設計を保持）："+e.message);}
};

// Enable interaction only after the entire module graph and event handlers are ready.
// A failed or delayed startup must never silently discard a new/load action.
$("new").disabled=false;
$("load").disabled=false;
$("editor-controls").inert=false;
$("editor-startup").textContent="編集機能の準備が完了しました。";
