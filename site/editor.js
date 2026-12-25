import {mountLocalThtEditor} from "./local-tht-editor.js";
import {mountCommonSideEditor} from "./common-side-editor.js";
import {mountCommonSilkEditor} from "./common-silk-editor.js";
import {requestParts,partReviewRequest} from "./live-part-search.js";
import {prepareReviewedCatalogFiles} from "./review-import-files.js";
import {importReviewedPart as mixedLocalImporter} from "./browser-reviewed-part-import.js";
import {workspaceDocument,resolveWorkspace,workspaceEditingFootprints,attachDraftPreview,enableIndependentRegisteredDraftBatch,INDEPENDENT_PREVIEW_SOURCE,enableRegisteredDraft,enableRegisteredDraftBatch,registeredDraftChoices,unusedRegisteredDraftIds,pruneUnusedRegisteredDrafts,disableRegisteredDraft,needsRegisteredWorkspaceMigration,migrateRegisteredWorkspace,referenceRouteReadiness,referenceRouteInput} from "./draft-workspace.js";
import {pinDisplay,qualifiedManualManufacturingPart} from "./pin-functions.js";
import {importLogicalNetlist,exportLogicalNetlist,createProject,validateProject,applyEdit,inspectProject,applyTransaction,searchDesignParts,designPartSpec,canDraftRoute,canEditDraftRoute,projectHistory} from "./project-model.js";
import {attachGraphicEditor,drawFourLayerPreview,schematicConnectivityText} from "./editor-graphics.js";
import {moveFromDrag} from "./editor-geometry.js";
import {inspectPinGeometry,completePinPads} from "./footprint-preview.js";
import {ordinaryDisplayFootprint} from "./registered-round-tht.js";
import {openCommonFourLayerReviewDocument,upgradeCommonFourLayerReviewDocument,checkCommonZoneConnectivityCandidate,copyOrdinaryRoundThtReview,buildOrdinaryRoundThtReview,startPersistentMixedReviewDocument,createBlankMixedReviewDocument,openPersistentMixedReviewDocument,editPersistentMixedReviewDocument,applyPersistentMixedReviewTransaction,mixedRouteForest,exportPersistentMixedLogicalNetlist,importPersistentMixedLogicalNetlist,exportPersistentMixedLogicalBundle,importPersistentMixedLogicalBundle} from "./round-tht-migration.js";
import {routeCopper,parseWaypoints,routeDraftCopper} from "./route-geometry.js";
import {inspectCommonFourLayerRouteCandidate} from "./native-route-candidate.js";
import {inspectDraftClearance,inspectDraftViaHoles,formatViaHoles,applyJlcViaReference,inspectDraftTrackWidths,formatTrackWidths,jlcTrackReference} from "./copper-clearance.js";
import {inspectReferenceRoutePlan,drawReferenceRoutePlan,adoptWorkspaceRoutePlan,canAdoptWorkspacePlan,referenceRevision,referenceRouteMetrics} from "./reference-route-preview.js";
import {inspectReferenceDrc,referenceReviewBundle,inspectReferenceReviewBundle,inspectSavedWorkspaceDrc,referencePlanReviewBoard,drawDrcFinding} from "./reference-drc-preview.js";
import {assemblyReviewTables} from "./assembly-review.js";
import {savedWorkspaceReviewBoard,savedWorkspaceReviewGeometry} from "./saved-workspace-review.js";
import {initialFourLayerRows,fourLayerNames,fourLayerWorkspaceHash,makeFourLayerMap,remapFourLayerPaths,fourLayerView,makeFourLayerBundle,inspectFourLayerBundle} from "./four-layer-route.js";
import {referenceReviewRules,normalizeReferenceMaskPaste,serializeReferenceBoard} from "./reference-review-board.js";
import {inspectCommonZonePreview,zoneContourPath,PREVIEW_LIMIT} from "./detached-zone-preview.js";
const $=id=>document.getElementById(id);
const key="pcb-workbench.native-project.v1";
let catalog,project,footprints,baseCatalog,baseFootprints,evidence=[],recoveryRaw=null,pendingTransaction=null;
let referencePlan=null,referenceDrcReport=null,referencePlanEpoch=0,referenceDrcEpoch=0;
let savedDrcEpoch=0;
let selectedDrcFinding=null;
let history=null,workspaceRevision=0,lastStored;
const workspaceSnapshot=()=>JSON.stringify(workspaceDocument(project,evidence));
async function resolveDocument(data){
  const importer=data?.format==="pcbwb-draft-workspace"?(await import("./browser-reviewed-part-import.js")).importReviewedPart:null;
  return resolveWorkspace(baseCatalog,data,importer);
}
function validateLocalRouteGeometry(project,fp){
  for(const t of project.routes??[])if([t.from,t.to].some(p=>fp?.parts?.[project.components.find(c=>c.ref===p.ref)?.lcsc]?.localDraftOnly))routeCopper(project,fp,t);
}
function activateWorkspace(next){
  const fp=workspaceEditingFootprints(baseFootprints,next.evidence);
  validateLocalRouteGeometry(next.project,fp);
  catalog=next.catalog;evidence=next.evidence;footprints=fp;
  $("part-query").dispatchEvent(new Event("input"));
}
function replaceWorkspace(next,message){
  activateWorkspace(next);recoveryRaw=null;setProject(next.project,message,{resetHistory:true});
}
const el=(tag,text,parent)=>{const node=document.createElement(tag);if(text!==null)node.textContent=text;if(parent)parent.append(node);return node};
function option(select,value,text){const o=el("option",text,select);o.value=value;return o}
function button(parent,text,click){const b=el("button",text,parent);b.type="button";b.onclick=click;return b}
function status(message){$("status").textContent=message}
function setProject(next,message,{resetHistory=false,nextHistory=null}={}){
  if(recoveryRaw!==null)throw Error("保存データを先にJSON保存し、新規作成またはJSON読込で置換してください");
  validateProject(next,catalog);
  validateLocalRouteGeometry(next,footprints);
  history=nextHistory??(resetHistory||!history?projectHistory(null,"reset",next):
    JSON.stringify(project)===JSON.stringify(next)?history:projectHistory(history,"edit",next));
  if(resetHistory||nextHistory){resetZoneEdit();resetSilkEdit();resetSilkLabelEdit();}
  project=next;workspaceRevision++;
  clearFourLayerPanel();
  clearPartAudit();
  clearReferencePlan();
  clearSavedDrc();
  clearTransactionPreview();
  try{const raw=workspaceSnapshot();localStorage.setItem(key,raw);lastStored=raw;status(message+" · ブラウザ保存済み")}
  catch{status(message+" · 自動保存不可。JSON保存してください")}
  render();
}
function restoreHistory(action){
  try{
    if(!history||recoveryRaw!==null)return;
    const next=projectHistory(history,action);
    if(next===history)return;
    // Ordinary autosave is not cross-tab locked; refuse a known stale saved revision.
    if(lastStored!==undefined&&localStorage.getItem(key)!==lastStored)throw Error("別の画面で保存内容が変わりました。JSONを退避し再読込してください");
    setProject(next.current,action==="undo"?"元に戻しました（製造未承認）":"やり直しました（製造未承認）",{nextHistory:next});
  }catch(e){status(e.message)}
}
$("undo").onclick=()=>restoreHistory("undo");
$("redo").onclick=()=>restoreHistory("redo");
function action(edit){try{setProject(applyEdit(project,edit,catalog),"変更を反映しました")}catch(e){status(e.message)}}
const renderSchematic=attachGraphicEditor($("schematic-view"),"schematic",action,status);
const renderPcbGraphic=attachGraphicEditor($("pcb-view"),"pcb",action,status,{
  enabled:()=>$("route-mode").checked,
  width:()=>$("route-width").valueAsNumber,
  viaEnabled:()=>$("route-via-next").checked,
  viaDimensions:()=>({diameter:$("route-via-diameter").valueAsNumber,drill:$("route-via-drill").valueAsNumber}),
  clearVia:()=>{$("route-via-next").checked=false},
  commit:addRoute
});
function referenceSelectedNet(){
  const index=$("reference-route-net").selectedIndex;
  return index>0?$("reference-route-net").value:null;
}
function renderReferenceNetView(){
  const net=referenceSelectedNet();
  drawReferenceRoutePlan($("pcb-view"),referencePlan,net);
  drawDrcFinding($("pcb-view"),selectedDrcFinding?.row,selectedDrcFinding?.source);
  const m=referenceRouteMetrics(referencePlan,net);
  $("reference-route-metrics").textContent=referencePlan?
    m.nets+" ネット / "+m.branches+" 枝 / "+m.segments+" 区間 / "+m.vias+" ビア / 表面 "+m.topMm.toFixed(2)+" mm / 裏面 "+m.bottomMm.toFixed(2)+" mm（枝ごとの長さ合計・DRC未判定）":"";
}
function resetReferenceNetView(){
  const select=$("reference-route-net");
  select.replaceChildren();
  option(select,"","全ネット");
  if(referencePlan)for(const net of new Set(referencePlan.paths.map(p=>p.net)))option(select,net,net);
  select.disabled=!referencePlan;
  renderReferenceNetView();
}
$("reference-route-net").onchange=renderReferenceNetView;
function renderPcb(...args){renderPcbGraphic(...args);renderReferenceNetView()}
function clearDrcFinding(source){
  if(selectedDrcFinding?.source!==source)return;
  selectedDrcFinding.button.setAttribute("aria-pressed","false");
  selectedDrcFinding=null;
  drawDrcFinding($("pcb-view"),null);
}
function selectDrcFinding(row,source,control){
  const previous=selectedDrcFinding;
  if(previous)clearDrcFinding(previous.source);
  if(previous?.button===control)return;
  selectedDrcFinding={row,source,button:control};
  control.setAttribute("aria-pressed","true");
  drawDrcFinding($("pcb-view"),row,source);
  $("pcb-view").scrollIntoView({block:"nearest"});
}
function clearReferenceDrc(){
  clearDrcFinding("reference");
  referenceDrcEpoch++;referenceDrcReport=null;
  $("reference-drc-status").textContent="";
  $("reference-drc-results").replaceChildren();
}
function clearReferencePlan(){
  clearReferenceDrc();
  referencePlanEpoch++;referencePlan=null;
  $("reference-review-export").disabled=true;
  $("reference-plan-board-export").disabled=true;
  $("reference-plan-rules-export").disabled=true;
  $("reference-route-adopt").disabled=true;
  resetReferenceNetView();
  $("reference-route-status").textContent="";
}
$("route-mode").onchange=()=>{
  if(!project)return;
  renderPcb(project,catalog,footprints);
  status($("route-mode").checked?"配線モード：始点の実パッドを選んでください":"配置モード：部品の移動・回転");
};
function table(parent,headers){parent.replaceChildren();const t=el("table",null,parent),h=el("tr",null,el("thead",null,t));for(const title of headers)el("th",title,h);return el("tbody",null,t)}
function placement(parent,c,view){
  const f=el("form",null,parent),inputs=[];
  for(const name of ["x","y"]){const input=el("input",null,f);input.type="number";input.step="any";input.required=true;input.min="-10000";input.max="10000";input.value=c[view][name];input.setAttribute("aria-label",c.ref+" "+view+" "+name);inputs.push(input)}
  const rot=el("select",null,f);rot.setAttribute("aria-label",c.ref+" "+view+" rotation");
  for(const deg of [0,90,180,270])option(rot,String(deg),deg+"°");rot.value=String(c[view].rotation);
  el("button","適用",f);f.onsubmit=e=>{e.preventDefault();action({type:"place",ref:c.ref,view,x:inputs[0].valueAsNumber,y:inputs[1].valueAsNumber,rotation:Number(rot.value)})};
}
function identifierForm(parent,label,value,maxLength,apply){
  const form=el("form",null,parent),input=el("input",null,form);
  input.value=value;input.required=true;input.maxLength=maxLength;input.size=Math.min(maxLength,12);
  input.setAttribute("aria-label",label);
  el("button","名前変更",form);
  form.onsubmit=e=>{e.preventDefault();apply(input.value)};
}
function renderPinInspector(parent,c,p){
  const spec=designPartSpec(p),display=ordinaryDisplayFootprint(p,footprints?.parts?.[c.lcsc]),rows=inspectPinGeometry(c,spec.pins,project.nets,display,!canDraftRoute(p)||p.assembly==="tht");
  const details=el("details",null,parent);details.dataset.pinInspector=c.ref;
  el("summary","ピン・パッド照合 ("+rows.length+")",details);
  el("small","番号による対応表示。座標は基板中心基準のモデル座標（mm）。電気的ピン機能・製造適合性は未承認。",details);
  const list=el("ul",null,details);
  const xy=q=>q.x.toFixed(3)+", "+q.y.toFixed(3);
  for(const row of rows){
    const li=el("li","Pin "+pinDisplay(p,row.pin)+" / "+(row.net??"未接続")+" / ",list);
    li.dataset.inspectionPin=row.pin;
    li.dataset.geometryStatus=row.status;
    if(row.status==="unavailable"){li.append("実パッド未取得・不完全");continue}
    li.append((row.status==="preview-only"?(display?.roundThtReview?"THT参考形状・配線/製造不可":display?.localDraftOnly?"参考形状・仮配線編集可・製造不可":"参考形状・配線/製造不可"):"取得済み形状・製造未承認")+
      " / 部品内 ("+xy(row.local)+") / PCB ("+xy(row.board)+") / "+
      (row.diameter!==undefined?"φ"+row.diameter.toFixed(3):row.width.toFixed(3)+"×"+row.height.toFixed(3))+" mm / "+row.rotation+"°"+(display?.roundThtReview?" / 参考穴径 φ"+display.previewPads.find(p=>p.pin===row.pin).drill.toFixed(3)+" mm":""));
  }
}
function assignOrdinaryPin(select,ref,pin){
  const membership=()=>project.nets.find(n=>n.pins.some(p=>p.ref===ref&&p.pin===pin))?.name??"";
  const before=membership(),name=select.value||null;
  try{
    if((before||null)===name)return;
    if(name===null){
      if(window.confirm(ref+":"+pin+" を "+before+" から電気的に切り離しますか？ 回路図配線・ラベルも削除します。PCB配線・銅箔は自動削除しません。"))
        action({type:"disconnect-schematic-pin",ref,pin});
    }else action({type:"assign-pin",ref,pin,name});
  }finally{select.value=membership()}
}
function render(){
  $("undo").disabled=recoveryRaw!==null||!history?.past.length;
  $("redo").disabled=recoveryRaw!==null||!history?.future.length;
  renderRegisteredDraftChoices();
  $("registered-draft-active").textContent=evidence.filter(e=>e.registeredDraft===true).map(e=>e.candidate.lcsc+(e.preview?.source===INDEPENDENT_PREVIEW_SOURCE?"（独立資料・製造不可）":"")).join(", ")||"なし";
  $("project-name").value=project.name;$("width").value=project.board.width;$("height").value=project.board.height;
  const parts=table($("components"),["Ref / LCSC","値 / Package","回路図 x,y,角度","PCB x,y,角度","論理ピン / ネット","操作"]);
  for(const c of project.components){
    const p=catalog.parts.find(p=>p.lcsc===c.lcsc),row=el("tr",null,parts);
    el("td",c.ref+" / "+c.lcsc,row);el("td",p.value+" / "+p.package+(designPartSpec(p).designOnly?" / 製造未対応":""),row);
    for(const view of ["schematic","pcb"])placement(el("td",null,row),c,view);
    const cell=el("td",null,row);
    for(const pin of designPartSpec(p).pins){const label=el("label","Pin "+pinDisplay(p,pin),cell),select=el("select",null,label);option(select,"","未接続");
      for(const n of project.nets)option(select,n.name,n.name);
      select.setAttribute("aria-label",c.ref+":"+pin+" 所属ネット");
      select.value=project.nets.find(n=>n.pins.some(x=>x.ref===c.ref&&x.pin===pin))?.name??"";
      select.onchange=()=>assignOrdinaryPin(select,c.ref,pin);
    }
    renderPinInspector(cell,c,p);
    const operations=el("td",null,row);
    identifierForm(operations,c.ref+" 参照名",c.ref,7,newRef=>action({type:"rename-component",ref:c.ref,newRef}));
    button(operations,"削除",()=>action({type:"remove-component",ref:c.ref}));
  }
  const nets=table($("nets"),["ネット","接続ピン","操作"]);
  for(const n of project.nets){const row=el("tr",null,nets);el("td",n.name,row);el("td",n.pins.map(p=>p.ref+":"+p.pin).join(", ")||"未接続",row);
    const operations=el("td",null,row);
    identifierForm(operations,n.name+" ネット名",n.name,64,newName=>action({type:"rename-net",name:n.name,newName}));
    if(project.nets.length>1){
      const merge=el("form",null,operations),target=el("select",null,merge);
      target.required=true;target.setAttribute("aria-label",n.name+" 統合先");
      option(target,"","統合先を選択");
      for(const other of project.nets)if(other!==n)option(target,other.name,other.name);
      el("button","ネット統合",merge);
      merge.onsubmit=e=>{e.preventDefault();
        if(target.value&&window.confirm(n.name+" → "+target.value+" に統合します。全接続ピン・既存配線・銅箔ゾーンの所属ネットが変わります。物理的な接続は追加されません。続行しますか？"))
          action({type:"merge-net",name:n.name,target:target.value});
      };
    }
    button(operations,"削除",()=>action({type:"remove-net",name:n.name}))}
  renderRoutes();
  renderZones();
  renderSilkscreen();
  renderClearance();
  renderSchematic(project,catalog);renderPcb(project,catalog,footprints);
  const missing=[],previewOnly=[],thtPreview=[],qualifiedDraft=[],editorOnly=[],localDraft=[];
  for(const c of project.components){
    const part=catalog.parts.find(p=>p.lcsc===c.lcsc),spec=designPartSpec(part),geometry=footprints?.parts?.[c.lcsc];
    if(part.assembly==="tht"){(ordinaryDisplayFootprint(part,geometry)?.roundThtReview?thtPreview:missing).push(c.ref);continue}
    if(geometry?.localDraftOnly&&canEditDraftRoute(part,catalog))localDraft.push(c.ref);
    else if(!canDraftRoute(part)&&completePinPads(geometry?.previewPads,spec.pins,true))previewOnly.push(c.ref);
    else if(!canDraftRoute(part)||!completePinPads(geometry?.pads,spec.pins))missing.push(c.ref);
    else if(spec.designOnly)(qualifiedManualManufacturingPart(part)?qualifiedDraft:editorOnly).push(c.ref);
  }
  const readiness=referenceRouteReadiness(baseCatalog,project,evidence,baseFootprints);
  $("footprint-status").textContent=[
    missing.length?"実パッド未取得: "+missing.join(", ")+"。":"",
    previewOnly.length?"取得済み番号付きパッド（形状参考のみ・仮配線編集/製造不可）: "+previewOnly.join(", ")+"。紫の点線は論理接続の参考表示（銅箔ではない）。":"",
    thtPreview.length?"THT参考ランド・穴（配線/製造不可）: "+thtPreview.join(", ")+"。紫の点線は論理接続のみ。":"",
    localDraft.length?"ローカル参考形状で仮配線編集可・出典未認証・製造不可: "+localDraft.join(", ")+"。":"",
    editorOnly.length?"実パッドで手動仮配線可（全手動・未配線2端子ネットの自動補完は製造試験候補）: "+editorOnly.join(", ")+"。":"",
    qualifiedDraft.length?"多ピン仮配線可（手動両面配線・未配線2端子ネットの両面自動補完は製造試験候補）: "+qualifiedDraft.join(", ")+"。":"",
    missing.length?"実形状が不足するネットの接続線は表示しません。":!previewOnly.length&&!thtPreview.length?"登録部品の取得済み実パッドを表示（製造承認なし）。":"",
    readiness.ready.length?"参考配線用形状あり: "+readiness.ready.join(", ")+"（配線成功・製造の保証なし）。":"",
    readiness.blocked.length?"参考配線用形状または根拠不足: "+readiness.blocked.join(", ")+"。":""
  ].filter(Boolean).join(" ");
  $("schematic-connectivity").textContent=schematicConnectivityText(project,catalog);
  const report=inspectProject(project,catalog);$("diagnostics").textContent=report.issues.length?report.issues.join("\n"):"論理検査の指摘なし（製造可否は未確認）";
  if(project.components.some(c=>c.lcsc==="C23654"))$("diagnostics").textContent+="\nC23654（SN74LVC1G125DBVR）は全自動配線のレビュー用製造試験候補。実パッドを使用した手動仮配線の編集・保存は可能。全手動配線と、完全な手動ネット・未配線2端子ネットの両面自動補完はレビュー用製造試験候補。手動配線を含む基板の矩形銅箔ゾーンは配線完了後の独立充填・検証候補。部分配線ネット・全自動配線時のゾーン・発注は不可。独立検証が必須。";
  if(project.components.some(c=>c.lcsc==="C65189"))$("diagnostics").textContent+="\nC65189（2N7002,215）は自動配線、手動両面配線（ビア外径0.6 mm以上・穴径0.3 mm以上・環幅0.15 mm以上）、完全な手動ネットと未配線2端子ネットの両面自動補完のレビュー用試験候補。手動配線を含む基板の矩形銅箔ゾーンは、配線完了後の独立充填・検証候補。部分配線ネットと全自動配線時のゾーンは非対応。独立検証が必須で、発注は不可。";
}
function renderRegisteredDraftChoices(){
  const host=$("registered-draft-choices");
  host.replaceChildren();
  if(!project||!baseCatalog)return;
  const choices=registeredDraftChoices(baseCatalog,project,evidence,baseFootprints);
  const unused=unusedRegisteredDraftIds(project,evidence);
  if(unused.length){
    el("p","未配置の登録参考形状: "+unused.join(", ")+"（資料枠を使用中）",host);
    button(host,"未配置の "+unused.length+" 型番の参考形状を解除",()=>pruneUnusedRegisteredDraftsFromEditor(unused));
  }
  if(!choices.length){el("p","配置済みの参考配線候補はありません。",host);return;}
  const available=choices.filter(item=>item.status==="available").map(item=>item.lcsc);
  if(available.length){
    const remaining=16-evidence.length;
    if(available.length>remaining)el("p","一括許可不可：残りの資料枠 "+remaining+" 件。個別に選択してください。",host);
    else button(host,"許可可能な "+available.length+" 型番を一括選択・許可",()=>enableAvailableRegisteredDrafts(available));
  }
  // table() clears its parent, so keep the batch controls outside its container.
  const rows=table(el("div",null,host),["C番号 / 型番","配置","状態","操作"]);
  for(const item of choices){
    const row=el("tr",null,rows);
    el("td",item.lcsc+" / "+item.manufacturerPart,row);
    el("td",item.refs.join(", "),row);
    el("td",item.status==="active"?"許可中（製造不可）":item.status==="available"?"参考形状あり・許可待ち":"許可不可: "+item.reason,row);
    const action=el("td",null,row);
    if(item.status!=="blocked")button(action,item.lcsc+" を選択",()=>{
      $("registered-draft-id").value=item.lcsc;
      $("registered-draft-consent").checked=false;
      $("registered-draft-status").textContent="選択のみ: "+item.lcsc+"（設計は未変更）";
    });
  }
}
function renderClearance(){
  const output=$("copper-diagnostics");
  if(!project)return;
  try{
    const includePads=$("draft-clearance-pads").checked;
    const padPinsByRef=includePads?new Map(project.components.map(c=>[c.ref,designPartSpec(catalog.parts.find(p=>p.lcsc===c.lcsc))?.pins])):null;
    const report=inspectDraftClearance(project,footprints,$("draft-clearance").valueAsNumber,{padPinsByRef,includeBoardEdge:$("draft-clearance-edge").checked,trackClearance:$("draft-track-spacing-enabled").checked?$("draft-track-spacing").valueAsNumber:null,holeClearance:$("draft-hole-copper-enabled").checked?$("draft-hole-copper-gap").valueAsNumber:null});
    const lines=[report.complete?(includePads?"仮配線・SMDパッド検査: ":"仮配線同士の検査: ")+report.totalFindings+" 件":"検査未完了（"+(report.reason??"実パッド・配線形状が未取得")+"）: 検出済み "+report.totalFindings+" 件"];
    for(const f of report.findings)lines.push(f.a+" ["+f.netA+"] / "+f.b+" ["+f.netB+"] "+(f.layer==="top"?"F.Cu":"B.Cu")+" "+(f.kind==="hole-copper"?"穴と銅箔の間隔不足":f.kind==="board-edge"?"基板端間隔不足・越境":f.kind==="overlap"?"銅箔接触・重なり":"間隔不足")+" "+f.gapMm.toFixed(3)+" mm");
    if(report.totalFindings>report.findings.length)lines.push("表示は先頭 "+report.findings.length+" 件");
    for(const f of report.unavailable.slice(0,20))lines.push(f.id+": "+f.message);
    if(report.holeClearance!==undefined)lines.unshift("貫通ビア穴と異ネット銅箔の参考間隔 "+report.holeClearance+" mm");
    if(report.trackClearance!==undefined)lines.unshift("異ネット配線同士の参考間隔 "+report.trackClearance+" mm（その他・基板端は従来値）");
    if($("draft-clearance-edge").checked)lines.unshift("矩形基板端も検査（選択した銅箔対象のみ）");
    if(project.zones?.length)lines.unshift("銅箔ゾーンは未充填・検査対象外です。");
    if($("draft-clearance-width").checked)lines.push(formatTrackWidths(inspectDraftTrackWidths(project,{minWidth:$("draft-min-track-width").valueAsNumber})));
    if($("draft-clearance-holes").checked)lines.push(formatViaHoles(inspectDraftViaHoles(project,footprints,{minDrill:$("draft-via-drill").valueAsNumber,minAnnular:$("draft-via-annular").valueAsNumber,minGap:$("draft-via-gap").valueAsNumber})));
    output.textContent=lines.join("\n");
  }catch(e){output.textContent="検査できません: "+e.message}
}
$("draft-clearance").oninput=renderClearance;
$("draft-clearance-pads").onchange=renderClearance;
$("draft-clearance-edge").onchange=renderClearance;
$("draft-clearance-holes").onchange=renderClearance;
$("draft-clearance-width").onchange=renderClearance;
$("draft-min-track-width").oninput=renderClearance;
$("draft-track-spacing-enabled").onchange=$("draft-track-spacing").oninput=renderClearance;
$("draft-hole-copper-enabled").onchange=$("draft-hole-copper-gap").oninput=renderClearance;
$("draft-track-preset").onclick=()=>{
  const rule=jlcTrackReference(2,Number($("draft-track-oz").value));
  $("draft-min-track-width").value=String(rule.minWidth);
  $("draft-track-spacing").value=String(rule.minSpacing);
  $("draft-clearance-width").checked=$("draft-track-spacing-enabled").checked=true;
  renderClearance();
};
for(const key of ["drill","annular","gap"])$("draft-via-"+key).oninput=renderClearance;
$("draft-via-preset").onclick=()=>{
  applyJlcViaReference(key=>$("draft-via-"+({minDrill:"drill",minAnnular:"annular",minGap:"gap"}[key])));
  $("draft-clearance-holes").checked=true;
  renderClearance();
};
function renderNetRouteRemoval(){
  const select=$("route-remove-net"),submit=$("route-remove-net-submit");
  const previous=select.value;
  select.replaceChildren();option(select,"","ネットを選択");
  const counts=new Map();
  for(const t of project.routes??[])counts.set(t.net,(counts.get(t.net)??0)+1);
  for(const net of project.nets)if(counts.has(net.name))option(select,net.name,net.name+" / "+counts.get(net.name)+" 枝");
  if(Array.from(select.options).some(o=>o.value===previous))select.value=previous;
  submit.disabled=!select.value;
}
$("route-remove-net").onchange=()=>{$("route-remove-net-submit").disabled=!$("route-remove-net").value};
$("route-remove-net-submit").onclick=()=>{
  try{
    const name=$("route-remove-net").value,before=project,revision=workspaceRevision;
    const routes=(before.routes??[]).filter(t=>t.net===name);
    if(!routes.length)throw Error("削除する配線がありません");
    if(!confirm(name+" の仮配線 "+routes.length+" 枝（付属ビアを含む）を削除しますか？ 回路図・ネット・他の配線は保持されます。"))return;
    if(before!==project||revision!==workspaceRevision||(lastStored!==undefined&&localStorage.getItem(key)!==lastStored))
      throw Error("設計または別画面の保存内容が変わりました。再読込してください");
    setProject(applyEdit(before,{type:"remove-net-routes",name},catalog),"ネットの仮配線を削除しました（独立製造検証が必要）");
  }catch(err){status(err.message)}
};
function renderRoutes(){
  renderNetRouteRemoval();
  const selects=[$("route-from"),$("route-to")];
  for(const select of selects){
    select.replaceChildren();option(select,"","選択");
    for(const net of project.nets)for(const pin of net.pins){
      const c=project.components.find(c=>c.ref===pin.ref);
      const part=catalog.parts.find(p=>p.lcsc===c.lcsc),spec=designPartSpec(part);
      if(canEditDraftRoute(part,catalog)&&completePinPads(footprints?.parts?.[c.lcsc]?.pads,spec.pins,Boolean(footprints?.parts?.[c.lcsc]?.localDraftOnly))?.some(p=>p.pin===pin.pin))option(select,pin.ref+":"+pin.pin,pin.ref+":"+pin.pin+" / "+net.name);
    }
  }
  const rows=table($("routes"),["ID / Net","端点","幅 mm","経由点","状態","操作"]);
  for(const route of project.routes??[]){
    const row=el("tr",null,rows);
    el("td",route.id+" / "+route.net,row);
    el("td",route.from.ref+":"+route.from.pin+" → "+route.to.ref+":"+route.to.pin,row);
    el("td",String(route.width),row);el("td",route.waypoints.map(p=>[p.x,p.y,...(p.via?[p.via.diameter,p.via.drill]:[])].join(",")).join(" / ")||"直線",row);
    let note="仮配線・DRC未実施";
    try{routeCopper(project,footprints,route);if(route.waypoints.some(p=>p.via))note="両面仮配線・独立製造検証が必要"}catch(e){note="表示不可: "+e.message}
    el("td",note,row);
    const cell=el("td",null,row),details=el("details",null,cell);
    el("summary","配線編集",details);
    const form=el("form",null,details);
    form.dataset.routeEdit=route.id;
    const label=el("label","幅 mm",form),width=el("input",null,label);
    width.type="number";width.min=".05";width.max="5";width.step="any";width.required=true;width.value=route.width;
    width.setAttribute("aria-label",route.id+" 幅 mm");
    const pointLabel=el("label","経由点（mm、1行1点）",form),points=el("textarea",null,pointLabel);
    points.rows=3;points.value=route.waypoints.map(p=>[p.x,p.y,...(p.via?[p.via.diameter,p.via.drill]:[])].join(",")).join("\n");
    points.setAttribute("aria-label",route.id+" 経由点");
    el("button","更新",form);
    button(form,"取消",()=>{width.value=route.width;points.value=route.waypoints.map(p=>[p.x,p.y,...(p.via?[p.via.diameter,p.via.drill]:[])].join(",")).join("\n");details.open=false});
    form.onsubmit=ev=>{
      ev.preventDefault();
      try{
        if(project.routes?.find(t=>t.id===route.id)!==route)throw Error("設計が変更されました。再編集してください");
        const next=applyEdit(project,{type:"update-route",id:route.id,width:width.valueAsNumber,waypoints:parseWaypoints(points.value)},catalog);
        routeCopper(next,footprints,next.routes.find(t=>t.id===route.id));
        setProject(next,"仮配線を更新しました（独立製造検証が必要）");
      }catch(err){status(err.message)}
    };
    button(cell,"削除",()=>action({type:"remove-route",id:route.id}));
  }
}
const silkFields=["x1","y1","x2","y2"];
function resetSilkEdit(){$("silk-id").value="";$("silk-submit").textContent="線を追加"}
function resetSilkLabelEdit(){$("silk-label-id").value="";$("silk-label-submit").textContent="文字を追加"}
function renderSilkscreen(){
  const labels=project.silkLabels??[],owned=new Set(labels.flatMap(l=>l.lineIds));
  const labelRows=table($("silk-labels"),["ID / 層","文字","原点 / 高さ / 線幅 mm","操作"]);
  resetSilkLabelEdit();
  for(const l of labels){
    const row=el("tr",null,labelRows);
    el("td",l.id+" / "+(l.layer==="top"?"F.SilkS":"B.SilkS"),row);
    el("td",l.text,row);
    el("td",l.at.x+","+l.at.y+" / "+l.height+" / "+l.width,row);
    const cell=el("td",null,row);
    button(cell,"編集",()=>{
      $("silk-label-id").value=l.id;$("silk-text-value").value=l.text;$("silk-text-layer").value=l.layer;
      $("silk-text-x").value=l.at.x;$("silk-text-y").value=l.at.y;$("silk-text-height").value=l.height;$("silk-text-width").value=l.width;
      $("silk-label-submit").textContent=l.id+" 更新";
    });
    button(cell,"削除",()=>action({type:"remove-silk-label",id:l.id}));
  }
  const rows=table($("silk-lines"),["ID / 層","始点 → 終点 mm","線幅 mm","操作"]);
  for(const l of project.silkscreen??[]){
    if(owned.has(l.id))continue;
    const row=el("tr",null,rows);
    el("td",l.id+" / "+(l.layer==="top"?"F.SilkS":"B.SilkS"),row);
    el("td",l.from.x+","+l.from.y+" → "+l.to.x+","+l.to.y,row);
    el("td",String(l.width),row);
    const cell=el("td",null,row);
    button(cell,"編集",()=>{
      $("silk-id").value=l.id;$("silk-layer").value=l.layer;$("silk-width").value=l.width;
      silkFields.forEach((k,i)=>{$("silk-"+k).value=[l.from.x,l.from.y,l.to.x,l.to.y][i]});
      $("silk-submit").textContent=l.id+" 更新";
    });
    button(cell,"削除",()=>{resetSilkEdit();action({type:"remove-silk-line",id:l.id})});
  }
  if(owned.has($("silk-id").value)||!project.silkscreen?.some(l=>l.id===$("silk-id").value))resetSilkEdit();
}
$("silk-cancel").onclick=resetSilkEdit;
$("silk-form").onsubmit=e=>{
  e.preventDefault();
  try{
    const id=$("silk-id").value,[x1,y1,x2,y2]=silkFields.map(k=>$("silk-"+k).valueAsNumber);
    const next=applyEdit(project,{type:id?"update-silk-line":"add-silk-line",id,layer:$("silk-layer").value,width:$("silk-width").valueAsNumber,from:{x:x1,y:y1},to:{x:x2,y:y2}},catalog);
    resetSilkEdit();setProject(next,"シルク線を保存しました（参考KiCad基板・CLI参考Gerber対応、発注不可）");
  }catch(err){status(err.message)}
};
$("silk-label-cancel").onclick=resetSilkLabelEdit;
$("silk-text-form").onsubmit=e=>{
  e.preventDefault();
  try{
    const id=$("silk-label-id").value;
    const next=applyEdit(project,{type:id?"update-silk-label":"add-silk-label",id,text:$("silk-text-value").value,layer:$("silk-text-layer").value,
      at:{x:$("silk-text-x").valueAsNumber,y:$("silk-text-y").valueAsNumber},height:$("silk-text-height").valueAsNumber,width:$("silk-text-width").valueAsNumber},catalog);
    resetSilkEdit();setProject(next,"シルク文字を保存しました（参考出力・発注不可）");
  }catch(err){status(err.message)}
};
function renderZones(){
  const select=$("zone-net"),previous=select.value;
  select.replaceChildren();option(select,"","選択");
  for(const n of project.nets)option(select,n.name,n.name);
  if(project.nets.some(n=>n.name===previous))select.value=previous;
  const rows=table($("zones"),["ID / Net","層","範囲 mm","参考間隔 mm","操作"]);
  for(const z of project.zones??[]){
    const row=el("tr",null,rows),b=z.bounds;
    el("td",z.id+" / "+z.net,row);el("td",z.layer==="top"?"F.Cu":"B.Cu",row);
    el("td",b.xMin+","+b.yMin+" → "+b.xMax+","+b.yMax,row);el("td",String(z.clearance),row);
    const cell=el("td",null,row);
    button(cell,"編集",()=>{
      $("zone-id").value=z.id;$("zone-net").value=z.net;$("zone-layer").value=z.layer;$("zone-clearance").value=z.clearance;
      for(const k of ["xMin","yMin","xMax","yMax"])$("zone-"+k).value=b[k];
      $("zone-submit").textContent=z.id+" 更新";
    });
    button(cell,"削除",()=>{resetZoneEdit();action({type:"remove-zone",id:z.id})});
  }
  if(!project.zones?.some(z=>z.id===$("zone-id").value))resetZoneEdit();
}
function resetZoneEdit(){$("zone-id").value="";$("zone-submit").textContent="ゾーン追加"}
$("zone-cancel").onclick=resetZoneEdit;
$("zone-form").onsubmit=e=>{
  e.preventDefault();
  try{
    const id=$("zone-id").value,bounds=Object.fromEntries(["xMin","yMin","xMax","yMax"].map(k=>[k,$("zone-"+k).valueAsNumber]));
    const next=applyEdit(project,{type:id?"update-zone":"add-zone",id,net:$("zone-net").value,layer:$("zone-layer").value,clearance:$("zone-clearance").valueAsNumber,bounds},catalog);
    resetZoneEdit();setProject(next,"未充填ゾーンの範囲を保存しました（製造時に独立充填・検証が必要）");
  }catch(err){status(err.message)}
};
function addRoute(edit){
  try{
    const next=applyEdit(project,edit,catalog);
    routeCopper(next,footprints,next.routes.at(-1));
    setProject(next,"仮配線を追加しました（製造出力不可）");
    return true;
  }catch(err){status(err.message);return false}
}
$("route-form").onsubmit=e=>{
  e.preventDefault();
  try{
    const pin=id=>{const [ref,pin]=$(id).value.split(":");return {ref,pin}};
    if(addRoute({type:"add-route",from:pin("route-from"),to:pin("route-to"),width:$("route-width").valueAsNumber,waypoints:parseWaypoints($("route-points").value)}))$("route-points").value="";
  }catch(err){status(err.message)}
};
function clearTransactionPreview(message=""){
  pendingTransaction=null;
  $("transaction-apply").disabled=true;
  $("transaction-result").value="";
  $("transaction-status").textContent=message;
}
$("transaction-template").onclick=()=>{
  if(!project)return;
  clearTransactionPreview();
  $("transaction-input").value=JSON.stringify({version:1,baseProject:project,edits:[]},null,2);
  $("transaction-status").textContent="edits を編集してください。baseProject は変更しないでください。";
};
$("transaction-input").oninput=()=>clearTransactionPreview();
$("transaction-preview").onclick=()=>{
  clearTransactionPreview();
  if(!project)return;
  try{
    const input=$("transaction-input").value;
    if(input.length>2000000)throw Error("編集JSONが大きすぎます");
    const transaction=JSON.parse(input),base=workspaceSnapshot();
    const next=applyTransaction(project,transaction,catalog);
    // Preserve the existing graphical route creation gate for changed routes.
    for(const route of next.routes??[]){
      const old=project.routes?.find(r=>r.id===route.id);
      if(!old||JSON.stringify(old)!==JSON.stringify(route))routeCopper(next,footprints,route);
    }
    const report=inspectProject(next,catalog);
    let storage;
    try{storage=localStorage.getItem(key)}catch{/* storage may be unavailable */}
    if(storage!==undefined&&storage!==null&&storage!==base)throw Error("別の画面で保存内容が変わりました。再読込してください");
    pendingTransaction={input,base,next,storage};
    $("transaction-result").value=JSON.stringify(next,null,2);
    $("transaction-status").textContent=transaction.edits.length+" 操作の候補（未反映）\n"+(report.issues.join("\n")||"論理検査の指摘なし（製造可否は未確認）");
    $("transaction-apply").disabled=false;
  }catch(e){clearTransactionPreview("拒否: "+e.message)}
};
$("transaction-apply").onclick=()=>{
  const pending=pendingTransaction;
  if(!pending)return;
  try{
    if(pending.input!==$("transaction-input").value||pending.base!==workspaceSnapshot())throw Error("設計または編集JSONが変更されました。再検証してください");
    if(pending.storage!==undefined&&localStorage.getItem(key)!==pending.storage)throw Error("別の画面で保存内容が変わりました。再読込してください");
    setProject(pending.next,"一括編集を反映しました");
    $("transaction-status").textContent="反映済み。独立製造検証は別途必要です。";
  }catch(e){clearTransactionPreview("拒否: "+e.message)}
};
try{
  const response=await fetch("catalog.json");if(!response.ok)throw new Error("Catalog HTTP "+response.status);baseCatalog=catalog=await response.json();
  try{const res=await fetch("footprint-preview.json");if(!res.ok)throw new Error("HTTP "+res.status);const data=await res.json();if(data.version===1&&data.parts){
    // A partial or malformed numbered footprint must not become a route endpoint.
    for(const part of catalog.parts){const spec=designPartSpec(part),geometry=data.parts[part.lcsc];if(!spec?.designOnly||!geometry)continue;
      if(!canDraftRoute(part)||!completePinPads(geometry.pads,spec.pins))geometry.pads=[];
    }baseFootprints=footprints=data
  }}catch{/* editor stays usable without geometry */}
  function refreshParts(){
    const select=$("part"),prior=select.value;
    const hits=searchDesignParts(catalog,$("part-query").value,$("part-kind").value);
    select.replaceChildren();
    for(const p of hits)option(select,p.lcsc,p.lcsc+" / "+p.value+" / "+p.package+" / "+p.manufacturerPart+(designPartSpec(p).designOnly?" / 論理設計・製造未対応":""));
    if(hits.some(p=>p.lcsc===prior))select.value=prior;
    $("add-component").querySelector("button").disabled=!hits.length;
    $("part-search-status").textContent=hits.length+" 件（登録済み・在庫未確認）";
  }
  $("part-query").oninput=refreshParts;
  $("part-kind").onchange=refreshParts;
  refreshParts();
  project=createProject();let message="新規プロジェクト";
  try{const stored=localStorage.getItem(key);lastStored=stored;if(stored){recoveryRaw=stored;const next=await resolveDocument(JSON.parse(stored));activateWorkspace(next);project=next.project;recoveryRaw=null;message="保存済みプロジェクトを復元しました"}}
  catch(e){message="保存データを復元できません: "+e.message+"。JSON保存で原本を退避し、新規作成または読込で置換してください。既存データは変更していません";}
  history=projectHistory(null,"reset",project);
  $("controls").hidden=false;status(message);render();
}catch(e){status("初期化失敗: "+e.message)}
$("board-form").onsubmit=e=>{e.preventDefault();try{const next=applyEdit(applyEdit(project,{type:"rename",name:$("project-name").value},catalog),{type:"board",width:$("width").valueAsNumber,height:$("height").valueAsNumber},catalog);setProject(next,"プロジェクト更新")}catch(err){status(err.message)}};
$("new").onclick=()=>{if(confirm("現在のプロジェクトを置換します。必要に応じて先にJSON保存してください。"))(resetZoneEdit(),replaceWorkspace(resolveWorkspace(baseCatalog,createProject(),null),"新規作成"))};
$("live-part-form").onsubmit=async e=>{
 e.preventDefault();
 const q=$("live-part-query").value.trim(),submit=$("live-part-submit"),target=$("live-part-results"),message=$("live-part-status");
 if(!catalog||!project)return;
 submit.disabled=true;target.replaceChildren();message.textContent="外部検索中…";
 try{
  const hits=await requestParts(q,catalog,{signal:AbortSignal.timeout(15000)});
  const observedAt=new Date().toISOString();
  message.textContent=q+" : "+hits.length+" 件（非公式・取得 "+new Date(observedAt).toLocaleString("ja-JP")+"）。在庫は参考値です。";
  const results=table(target,["C番号 / 公式","型番 / Package","説明","参考在庫","操作"]);
  for(const hit of hits){
   const row=el("tr",null,results),link=el("a",hit.id,el("td",null,row));
   link.href="https://jlcpcb.com/partdetail/"+hit.id;link.target="_blank";link.rel="noopener noreferrer";
   el("td",(hit.mfr??"未確認")+" / "+(hit.pkg??"未確認"),row);
   el("td",hit.description??"未確認",row);el("td",hit.stock??"未確認",row);
   const cell=el("td",null,row);
   if(hit.selectable)button(cell,"登録部品を選択",()=>{
    $("part-query").value=hit.id;$("part-kind").value="";
    $("part-query").dispatchEvent(new Event("input"));$("part").value=hit.id;
    message.textContent=hit.id+" を選択しました。追加ボタンで設計に反映します。";
   });
   else {
    cell.textContent=hit.identityConflict?"外部検索結果の型番・パッケージが矛盾":hit.registered?"型番・パッケージ要確認":"未登録";
    button(cell,"確認依頼JSON",()=>{
     const request=partReviewRequest(hit,q,observedAt);
     const url=URL.createObjectURL(new Blob([JSON.stringify(request,null,2)],{type:"application/json"}));
     const a=el("a",null,document.body);a.href=url;a.download="pcbwb-review-"+hit.id+".json";a.click();a.remove();
     setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
   }
  }
 }catch(err){message.textContent="外部検索失敗: "+err.message+"。登録済み検索は引き続き使用できます。"}
 finally{submit.disabled=false}
};
$("review-import-form").onsubmit=async e=>{
  e.preventDefault();
  if(!catalog||!project)return;
  const submit=$("review-import-submit"),message=$("review-import-status");
  if(submit.disabled)return;
  const request=$("review-import-request").files[0],candidate=$("review-import-candidate").files[0];
  const add=e.submitter?.id==="review-import-add",before=workspaceSnapshot(),revision=workspaceRevision;
  if(add&&recoveryRaw!==null){message.textContent="保存データの退避・置換が必要です";return}
  const addButton=$("review-import-add");addButton.disabled=true;
  submit.disabled=true;message.textContent="候補を検査中…";
  try{
    const {importReviewedPart}=await import("./browser-reviewed-part-import.js");
    const result=await prepareReviewedCatalogFiles(catalog,request,candidate,importReviewedPart);
    if(add){
      if(workspaceRevision!==revision||workspaceSnapshot()!==before)throw Error("検査中に設計が変更されました");
      const next=resolveWorkspace(baseCatalog,workspaceDocument(project,[...evidence,result.evidence]),importReviewedPart);
      replaceWorkspace(next,"論理設計用部品を追加しました");
      $("part-query").value=result.evidence.candidate.lcsc;$("part-kind").value="";$("part-query").dispatchEvent(new Event("input"));
      message.textContent="論理設計用部品を追加しました（実パッド・製造未対応）";return;
    }
    const url=URL.createObjectURL(new Blob([result.text],{type:"application/json"}));
    const a=el("a",null,document.body);a.href=url;a.download=result.filename;a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    message.textContent="登録候補JSONを保存しました（論理設計用・ライブラリと基板は未変更）";
  }catch(err){message.textContent="候補の作成失敗: "+err.message}
  finally{submit.disabled=false;addButton.disabled=false}
};
$("draft-preview-form").onsubmit=async e=>{
  e.preventDefault();
  if(!project||!catalog||recoveryRaw!==null)return status("保存データの退避・置換が必要です");
  const before=workspaceSnapshot(),revision=workspaceRevision,file=$("draft-preview-file").files[0],submit=$("draft-preview-submit");
  if(submit.disabled)return;
  submit.disabled=true;
  try{
    if(!file||file.size<1||file.size>128*1024)throw Error("JSONは128 KiB以下にしてください");
    const raw=await file.text();
    if(new TextEncoder().encode(raw).length>128*1024)throw Error("JSONは128 KiB以下にしてください");
    const {importReviewedPart}=await import("./browser-reviewed-part-import.js");
    if(workspaceRevision!==revision||workspaceSnapshot()!==before||recoveryRaw!==null)throw Error("読込中に設計が変更されました");
    const editable=$("draft-preview-editable").checked,data=JSON.parse(raw);
    const independent=Array.isArray(data)||data?.format==="pcbwb-exact-footprint-reference";
    const references=independent?(Array.isArray(data)?data:[data]):null;
    if(independent){
      if(!editable)throw Error("独立資料形状の仮配線編集を明示的に許可してください");
      if(!references.length||references.length>16||references.some(r=>r?.format!=="pcbwb-exact-footprint-reference"||!/^C[1-9][0-9]{0,11}$/.test(r.lcsc)))throw Error("独立資料は1〜16部品の正しいC番号付きJSONを指定してください");
      if(lastStored!==undefined&&localStorage.getItem(key)!==lastStored)throw Error("別の画面で保存内容が変わりました。JSONを退避し再読込してください");
      if(!window.confirm(references.map(r=>r.lcsc).join(", ")+" の全配置にメーカー参考形状を固定します。出典・実装角度未認証、製造不可。現在の保存を更新し編集履歴を初期化します。続行しますか？"))return;
    }
    const nextEvidence=independent?enableIndependentRegisteredDraftBatch(baseCatalog,project,evidence,references):
      attachDraftPreview(evidence,data,editable,project);
    const next=resolveWorkspace(baseCatalog,workspaceDocument(project,nextEvidence),importReviewedPart);
    replaceWorkspace(next,editable?"参考パッドの仮配線編集を許可しました（製造不可）":"参考パッドを取り込みました（配線・製造不可）");
    $("draft-preview-status").textContent=independent?"独立資料の参考形状を固定しました（出典・実装角度未認証・製造不可）":editable?"仮配線編集可（出典未認証・製造不可）":"参考パッドを取り込みました（出典未認証・配線・製造不可）";
  }catch(err){$("draft-preview-status").textContent="取込失敗: "+err.message}
  finally{submit.disabled=false}
};
$("registered-draft-id").addEventListener("input",()=>{
  $("registered-draft-consent").checked=false;
});
$("registered-draft-form").onsubmit=async e=>{
  e.preventDefault();
  const message=$("registered-draft-status");
  if(!project||recoveryRaw!==null||!$("registered-draft-consent").checked)return;
  const before=workspaceSnapshot(),revision=workspaceRevision,base=baseCatalog,fp=baseFootprints,id=$("registered-draft-id").value.trim();
  try{
    const {importReviewedPart}=await import("./browser-reviewed-part-import.js");
    if(workspaceRevision!==revision||before!==workspaceSnapshot()||base!==baseCatalog||fp!==baseFootprints||recoveryRaw!==null)
      throw Error("検査中に設計が変更されました");
    if($("registered-draft-id").value.trim()!==id||!$("registered-draft-consent").checked)
      throw Error("選択または同意が変更されました");
    const nextEvidence=enableRegisteredDraft(base,project,evidence,fp,id);
    const next=resolveWorkspace(base,workspaceDocument(project,nextEvidence),importReviewedPart);
    replaceWorkspace(next,"登録部品の参考形状を固定し仮配線編集を許可しました（製造不可）");
    $("registered-draft-consent").checked=false;
    message.textContent=id+" 仮配線編集可（出典未認証・製造不可）";
  }catch(err){message.textContent="許可拒否: "+err.message}
};
async function enableAvailableRegisteredDrafts(ids){
  const message=$("registered-draft-status");
  if(!project||recoveryRaw!==null)return;
  const before=workspaceSnapshot(),revision=workspaceRevision,base=baseCatalog,fp=baseFootprints;
  if(!window.confirm(ids.join(", ")+" の全配置について、未検証参考形状での仮配線編集を一括許可します。製造不可。保存と編集履歴の初期化を伴います。続行しますか？"))return;
  try{
    const {importReviewedPart}=await import("./browser-reviewed-part-import.js");
    if(workspaceRevision!==revision||before!==workspaceSnapshot()||base!==baseCatalog||fp!==baseFootprints||recoveryRaw!==null)
      throw Error("検査中に設計が変更されました");
    if(lastStored!==undefined&&localStorage.getItem(key)!==lastStored)throw Error("別の画面で保存内容が変わりました。JSONを退避し再読込してください");
    const nextEvidence=enableRegisteredDraftBatch(base,project,evidence,fp,ids);
    const next=resolveWorkspace(base,workspaceDocument(project,nextEvidence),importReviewedPart);
    replaceWorkspace(next,"登録部品の参考形状を一括固定しました（製造不可）");
    $("registered-draft-consent").checked=false;
    message.textContent=ids.join(", ")+" 一括仮配線編集可（出典未認証・製造不可）";
  }catch(err){message.textContent="一括許可拒否: "+err.message}
}
async function pruneUnusedRegisteredDraftsFromEditor(ids){
  const message=$("registered-draft-status");
  if(!project||recoveryRaw!==null)return;
  const before=workspaceSnapshot(),revision=workspaceRevision,base=baseCatalog,fp=baseFootprints;
  if(!window.confirm(ids.join(", ")+" の未配置参考形状を解除します。現在の部品・ネット・配線は変更しません。保存と編集履歴の初期化を伴います。続行しますか？"))return;
  try{
    const {importReviewedPart}=await import("./browser-reviewed-part-import.js");
    if(workspaceRevision!==revision||before!==workspaceSnapshot()||base!==baseCatalog||fp!==baseFootprints||recoveryRaw!==null)
      throw Error("検査中に設計が変更されました");
    if(lastStored!==undefined&&localStorage.getItem(key)!==lastStored)throw Error("別の画面で保存内容が変わりました。JSONを退避し再読込してください");
    const nextEvidence=pruneUnusedRegisteredDrafts(project,evidence,ids);
    const next=resolveWorkspace(base,workspaceDocument(project,nextEvidence),importReviewedPart);
    replaceWorkspace(next,"未配置の登録参考形状を解除しました（設計は変更していません）");
    $("registered-draft-consent").checked=false;
    message.textContent=ids.join(", ")+" 未配置参考形状を解除済み";
  }catch(err){message.textContent="解除拒否: "+err.message}
}
$("registered-draft-disable").onclick=async()=>{
  const message=$("registered-draft-status");
  if(!project||recoveryRaw!==null)return;
  const before=workspaceSnapshot(),revision=workspaceRevision,base=baseCatalog,fp=baseFootprints,id=$("registered-draft-id").value.trim();
  try{
    const {importReviewedPart}=await import("./browser-reviewed-part-import.js");
    if(workspaceRevision!==revision||before!==workspaceSnapshot()||base!==baseCatalog||fp!==baseFootprints||recoveryRaw!==null)
      throw Error("検査中に設計が変更されました");
    const nextEvidence=disableRegisteredDraft(project,evidence,id);
    const next=resolveWorkspace(base,workspaceDocument(project,nextEvidence),importReviewedPart);
    replaceWorkspace(next,"仮配線編集の許可を解除しました（既存銅箔は変更しません）");
    $("registered-draft-consent").checked=false;
    message.textContent=id+" 解除済み";
  }catch(err){message.textContent="解除拒否: "+err.message}
};
// Ephemeral diagnostic: never store or promote the supplied reference evidence.
let partAuditEpoch=0,partAuditReport=null;
function clearPartAudit(){
  partAuditEpoch++;partAuditReport=null;
  $("part-audit-export").disabled=true;
  $("part-audit-status").textContent="";
  $("part-audit-results").replaceChildren();
}
$("part-audit-file").onchange=clearPartAudit;
$("part-audit-form").onsubmit=async e=>{
  e.preventDefault();
  if(!project||!baseCatalog||recoveryRaw!==null)return status("保存データの退避・置換が必要です");
  const submit=$("part-audit-submit"),builtin=$("part-audit-c7836");
  const useBuiltin=e.submitter===builtin;
  if(submit.disabled)return;
  clearPartAudit();
  const epoch=partAuditEpoch,before=workspaceSnapshot(),file=$("part-audit-file").files[0];
  const base=baseCatalog,fp=baseFootprints;
  const current=()=>epoch===partAuditEpoch&&workspaceSnapshot()===before&&base===baseCatalog&&fp===baseFootprints&&recoveryRaw===null;
  const message=$("part-audit-status");
  submit.disabled=builtin.disabled=true;
  message.textContent="照合中…";
  try{
    let raw;
    if(useBuiltin){
      const {c7836Reference}=await import("./part-reference-c7836.js");
      raw=JSON.stringify(c7836Reference);
    }else{
      if(!file||file.size<1||file.size>128*1024)throw Error("JSONは128 KiB以下にしてください");
      raw=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
      if(new TextEncoder().encode(raw).length>128*1024)throw Error("JSONは128 KiB以下にしてください");
    }
    const {importReviewedPart}=await import("./browser-reviewed-part-import.js");
    const {inspectWorkspaceParts}=await import("./part-diagnostics.js");
    if(!current())return;
    const doc=JSON.parse(before),refs=JSON.parse(raw);
    const result=inspectWorkspaceParts(base,doc,refs,importReviewedPart,fp);
    const [workspaceSha256,baseCatalogSha256,referencesSha256,registeredFootprintsSha256]=await Promise.all([
      referenceRevision(doc),referenceRevision(base),referenceRevision(refs),fp===undefined?undefined:referenceRevision(fp)]);
    if(!current())return;
    const report=JSON.stringify({...result,workspaceSha256,baseCatalogSha256,referencesSha256,
      ...(fp===undefined?{}:{registeredFootprintsSha256})},null,2);
    if(new TextEncoder().encode(report).length>4*1024*1024)throw Error("照合結果は4 MiB以下にしてください");
    const rows=table($("part-audit-results"),["部品 / 使用箇所","公称値照合","詳細"]);
    for(const row of result.rows){
      const tr=el("tr",null,rows);
      el("td",row.lcsc+" / "+row.manufacturerPart+" / "+(row.usedBy.join(", ")||"未配置"),tr);
      el("td",{"nominal-match":"公称値一致","differences":"差異あり","incomplete":"資料不足"}[row.status],tr);
      const cell=el("td",null,tr);
      el("div","形状の参照元: "+{"frozen-registered":"保存済み登録スナップショット","independent-review":"選択した独立資料（出典・実装角度未認証）","local-evidence":"ローカル資料","published-registered":"公開登録形状"}[row.geometrySource],cell);
      if(row.snapshotComparison)el("div","公開形状との厳密照合: "+{identical:"一致",different:"差異あり",unavailable:"現行形状なし"}[row.snapshotComparison],cell);
      if(row.missing.length)el("div","不足: "+row.missing.join(", "),cell);
      if(row.differences.length)el("div","差異: "+row.differences.join(", "),cell);
      if(row.pinout){
        el("div","ピン一致: "+row.pinout.matchedCount+"/"+row.pinout.rows.length,cell);
        for(const p of row.pinout.rows.filter(p=>!p.matches))el("div","Pin "+p.pin+": "+p.actual+" ≠ "+p.expected,cell);
      }
      if(row.landPattern)el("div","最大中心差 "+row.landPattern.maxCenterErrorMm.toFixed(4)+" mm / 最大寸法差 "+row.landPattern.maxDimensionErrorMm.toFixed(4)+" mm",cell);
      if(row.terminalContact){
        el("div","端子接触面積の保守的下限: "+row.terminalContact.minimumContactAreaLowerBoundMm2.toFixed(6)+" mm²（実装適合性判定ではない）",cell);
        for(const p of row.terminalContact.rows.filter(p=>p.minimumContactAreaLowerBoundMm2===0))el("div","Pin "+p.pin+": 正の接触面積を保証できない",cell);
        const isolation=row.terminalContact.isolation;
        if(!isolation)el("div","端子外形の最大寸法未入力：他パッドとの接触可能性は未評価",cell);
        else {
          el("div","他パッド接触候補: "+isolation.possibleContacts.length+" 件（申告された外形・外接矩形の比較のみ）",cell);
          for(const p of isolation.possibleContacts)el("div","端子 "+p.terminalPin+" → 他パッド "+p.padPin+": 接触可能性を除外できない",cell);
        }
      }
    }
    message.textContent=(result.rows.length?(result.allNominalMatch?"対象の参考部品の公称値一致":"差異または資料不足あり"):"照合対象部品なし")+" · 出典未認証・配線/製造承認ではありません";
    partAuditReport=report;
    $("part-audit-export").disabled=false;
  }catch(err){if(current())message.textContent="照合失敗: "+err.message}
  finally{submit.disabled=builtin.disabled=false}
};
$("part-audit-export").onclick=()=>{
  if(!partAuditReport||recoveryRaw!==null)return;
  downloadSavedReviewText("pcb-workbench-part-audit.json",partAuditReport);
};
$("reference-route-file").onchange=clearReferencePlan;
$("reference-route-clear").onclick=clearReferencePlan;
$("reference-route-form").onsubmit=async e=>{
  e.preventDefault();
  if(!project||!baseCatalog||recoveryRaw!==null)return status("保存データの退避・置換が必要です");
  const submit=$("reference-route-submit");
  if(submit.disabled)return;
  clearReferencePlan();
  const epoch=referencePlanEpoch,drcEpoch=referenceDrcEpoch,before=workspaceSnapshot(),file=$("reference-route-file").files[0],base=baseCatalog,fp=baseFootprints;
  const message=$("reference-route-status");
  submit.disabled=true;message.textContent="照合中…";
  try{
    if(!file||file.size<1||file.size>4*1024*1024)throw Error("JSONは4 MiB以下にしてください");
    const raw=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
    const parsed=JSON.parse(raw),doc=JSON.parse(before);
    const review=parsed?.format==="pcbwb-reference-review-bundle"?
      await inspectReferenceReviewBundle(base,doc,parsed,globalThis.crypto,fp):
      {plan:await inspectReferenceRoutePlan(base,doc,parsed,globalThis.crypto,fp),drcReport:null,diagnostic:null};
    if(epoch!==referencePlanEpoch||drcEpoch!==referenceDrcEpoch||before!==workspaceSnapshot()||base!==baseCatalog||fp!==baseFootprints||recoveryRaw!==null)return;
    referencePlan=review.plan;referenceDrcReport=review.drcReport;
    resetReferenceNetView();
    $("reference-review-export").disabled=false;
    $("reference-plan-board-export").disabled=false;
    $("reference-plan-rules-export").disabled=false;
    $("reference-route-adopt").disabled=!canAdoptWorkspacePlan(project,evidence,catalog);
    const blocked=project.components.filter(c=>!canEditDraftRoute(catalog.parts.find(p=>p.lcsc===c.lcsc),catalog)).map(c=>c.ref);
    message.textContent=referencePlan.planned+" ネットの参考配線候補 · 出典未認証・製造未承認"+(blocked.length?" · 仮配線反映不可: "+blocked.join(", "):"");
    if(review.diagnostic)renderReferenceDrc(review.diagnostic);
  }catch(err){if(epoch===referencePlanEpoch)message.textContent="取込拒否: "+err.message}
  finally{submit.disabled=false}
};
$("reference-route-run").onclick=async()=>{
  const submit=$("reference-route-run"),message=$("reference-route-status");
  if(submit.disabled)return;
  clearReferencePlan();
  if(!project||!baseCatalog||recoveryRaw!==null){message.textContent="有効な設計を開いてください";return}
  const epoch=referencePlanEpoch,drcEpoch=referenceDrcEpoch,before=workspaceSnapshot(),base=baseCatalog,fp=baseFootprints;
  const current=()=>epoch===referencePlanEpoch&&drcEpoch===referenceDrcEpoch&&before===workspaceSnapshot()&&base===baseCatalog&&fp===baseFootprints&&recoveryRaw===null;
  submit.disabled=true;message.textContent="参考配線サービスを確認中…";
  try{
    const doc=JSON.parse(before),source=JSON.stringify({workspace:doc});
    // Fail locally before disclosing a design or consuming a server job slot.
    referenceRouteInput(base,project,evidence,fp);
    if(new TextEncoder().encode(source).length>2000000)throw Error("送信JSONは2 MB以下にしてください");
    const endpoint=new URL("/api/reference-route",location.origin);
    const probe=await fetch(endpoint,{cache:"no-store",redirect:"error"});
    if(!probe.ok||!probe.headers.get("content-type")?.includes("application/json"))throw Error("参考配線サービス未接続（GitHub Pages単体では利用不可）");
    const info=await probe.json();
    if(info.service!=="pcbwb-reference-route-v1"||info.orderReady!==false)throw Error("未対応の参考配線サービス");
    if(!current())return;
    message.textContent="参考配線候補を生成中…";
    const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:source,cache:"no-store",redirect:"error"});
    if(!response.headers.get("content-type")?.includes("application/json"))throw Error("不正な参考配線レスポンス");
    const max=4*1024*1024,declared=response.headers.get("Content-Length");
    if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max))throw Error("参考配線レポートのサイズが不正です");
    if(!response.body)throw Error("参考配線レポートがありません");
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{
      for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error("参考配線レポートが大きすぎます")}chunks.push(value)}
    }finally{reader.releaseLock()}
    const bytes=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
    const parsed=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    if(!response.ok)throw Error(parsed.error||("HTTP "+response.status));
    const plan=await inspectReferenceRoutePlan(base,doc,parsed,globalThis.crypto,fp);
    if(!current())return;
    referencePlan=plan;
    resetReferenceNetView();
    $("reference-review-export").disabled=false;
    $("reference-plan-board-export").disabled=false;
    $("reference-plan-rules-export").disabled=false;
    $("reference-route-adopt").disabled=!canAdoptWorkspacePlan(project,evidence,catalog);
    const blocked=project.components.filter(c=>!canEditDraftRoute(catalog.parts.find(p=>p.lcsc===c.lcsc),catalog)).map(c=>c.ref);
    message.textContent=plan.planned+" ネットの参考配線候補 · 出典未認証・製造未承認"+(blocked.length?" · 仮配線反映不可: "+blocked.join(", "):"");
  }catch(err){if(current())message.textContent="生成拒否: "+err.message}
  finally{submit.disabled=false}
};
function clearSavedDrc(){
  clearDrcFinding("saved");
  savedDrcEpoch++;
  $("saved-drc-status").textContent="";
  $("saved-drc-results").replaceChildren();
  $("saved-review-export-status").textContent="";
}
function renderReferenceDrc(result,prefix="reference"){
    clearDrcFinding(prefix);
    const body=table($(prefix+"-drc-results"),["種類","重要度","詳細","対象・モデル座標 (mm)"]);
    for(const row of result.rows){
      const tr=el("tr",null,body);
      el("td",row.type,tr);el("td",row.severity,tr);el("td",row.description,tr);
      const targets=el("td",null,tr);
      for(const item of row.items){
        const position=item.position;
        el("div",(item.description||"対象")+(position?" (X "+position.x.toFixed(3)+", Y "+position.y.toFixed(3)+")":""),targets);
      }
      if(row.items.some(item=>item.position)){
        const control=button(targets,"基板上に表示／解除",()=>selectDrcFinding(row,prefix,control));
        control.setAttribute("aria-pressed","false");
        control.title="参考位置のみ。基板の表示範囲外は見えない場合があります。";
      }
      if(row.omittedItems)el("div","対象表示省略 "+row.omittedItems+" 件",targets);
      if(!row.items.length)el("span","—",targets);
    }
    $(prefix+"-drc-status").textContent=(prefix==="saved"?"保存済み銅箔 "+result.routes+" 配線・"+result.segments+" 区間・"+result.vias+" ビア / ":"")+"KiCad "+result.kicadVersion+" / 報告された違反 "+result.violations+" 件・未接続 "+result.unconnected+" 件"+
      (result.omitted?" / 表示省略 "+result.omitted+" 件":"")+" · 入力ハッシュ一致・出典未認証・製造承認ではありません";
}
$("reference-route-adopt").onclick=async()=>{
  if(!referencePlan||!canAdoptWorkspacePlan(project,evidence,catalog)||recoveryRaw!==null)return;
  const button=$("reference-route-adopt"),epoch=referencePlanEpoch,plan=referencePlan,before=workspaceSnapshot(),base=baseCatalog,fp=baseFootprints;
  button.disabled=true;
  try{
    const doc=JSON.parse(before);
    const importer=doc.format==="pcbwb-draft-workspace"?(await import("./browser-reviewed-part-import.js")).importReviewedPart:null;
    const next=await adoptWorkspaceRoutePlan(base,doc,plan,globalThis.crypto,fp,importer);
    if(epoch!==referencePlanEpoch||plan!==referencePlan||before!==workspaceSnapshot()||base!==baseCatalog||fp!==baseFootprints||recoveryRaw!==null)return;
    setProject(next.format==="pcbwb-draft-workspace"?next.project:next,"参考配線を仮配線に反映しました（製造未承認）");
  }catch(err){if(epoch===referencePlanEpoch)status("仮配線への反映失敗: "+err.message)}
  finally{button.disabled=!referencePlan||!canAdoptWorkspacePlan(project,evidence,catalog)}
};
$("reference-review-export").onclick=()=>{
  if(!referencePlan||recoveryRaw!==null)return;
  try{
    const bundle=referenceReviewBundle(referencePlan,referenceDrcReport);
    const url=URL.createObjectURL(new Blob([JSON.stringify(bundle)],{type:"application/json"})),a=el("a",null,document.body);
    a.href=url;a.download="pcb-workbench-reference-review.json";a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    status("参考レビューを別ファイルに保存しました（設計・製造承認ではありません）");
  }catch(err){status("参考レビュー保存失敗: "+err.message)}
};
// Export detached plan geometry without adopting it or calling a server.
$("reference-plan-board-export").onclick=async()=>{
  const button=$("reference-plan-board-export");
  if(button.disabled||!referencePlan||recoveryRaw!==null)return;
  const epoch=referencePlanEpoch,plan=referencePlan,before=workspaceSnapshot(),base=baseCatalog,fp=baseFootprints;
  const current=()=>epoch===referencePlanEpoch&&plan===referencePlan&&before===workspaceSnapshot()&&base===baseCatalog&&fp===baseFootprints&&recoveryRaw===null;
  button.disabled=true;
  try{
    const source=await referencePlanReviewBoard(base,JSON.parse(before),plan,globalThis.crypto,fp);
    if(!current())return;
    downloadSavedReviewText("reference.kicad_pcb",source);
    status("参考配線のKiCad基板を保存しました（設計未変更・製造不可）");
  }catch(err){if(current())status("参考基板出力拒否: "+err.message)}
  finally{if(current())button.disabled=false}
};
$("reference-plan-rules-export").onclick=()=>{
  if(referencePlan&&recoveryRaw===null)downloadSavedReviewText("reference.kicad_dru",referenceReviewRules);
};
$("reference-drc-file").onchange=clearReferenceDrc;
$("reference-drc-form").onsubmit=async e=>{
  e.preventDefault();
  clearReferenceDrc();
  const message=$("reference-drc-status"),submit=$("reference-drc-submit");
  if(!referencePlan||!project||recoveryRaw!==null){message.textContent="先に現在の参考配線を表示してください";return}
  if(submit.disabled)return;
  const epoch=referenceDrcEpoch,plan=referencePlan,before=workspaceSnapshot(),base=baseCatalog,fp=baseFootprints;
  const file=$("reference-drc-file").files[0];
  submit.disabled=true;message.textContent="照合中…";
  try{
    if(!file||file.size<1||file.size>4*1024*1024)throw Error("JSONは4 MiB以下にしてください");
    const raw=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
    const parsed=JSON.parse(raw);
    const result=await inspectReferenceDrc(base,JSON.parse(before),plan,parsed,globalThis.crypto,fp);
    if(epoch!==referenceDrcEpoch||plan!==referencePlan||before!==workspaceSnapshot()||base!==baseCatalog||fp!==baseFootprints||recoveryRaw!==null)return;
    referenceDrcReport=parsed;renderReferenceDrc(result);
  }catch(err){if(epoch===referenceDrcEpoch)message.textContent="取込拒否: "+err.message}
  finally{submit.disabled=false}
};
// Local-only review downloads: exact saved copper, no cloud call or router.
function downloadSavedReviewText(name,text){
  const url=URL.createObjectURL(new Blob([text],{type:"text/plain;charset=utf-8"}));
  const a=el("a",null,document.body);a.href=url;a.download=name;a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

$("round-tht-copy").onclick=()=>{
  const message=$("round-tht-copy-status");
  try{
    if(!project||!catalog||recoveryRaw!==null)throw Error("有効な設計を開いてください");
    const doc=copyOrdinaryRoundThtReview(project,catalog,footprints,evidence);
    const raw=JSON.stringify(doc,null,2);
    if(new TextEncoder().encode(raw).length>2000000)throw Error("出力上限2 MB");
    downloadSavedReviewText("DO_NOT_ORDER-round-tht-copy.json",raw);
    message.textContent="コピーJSON保存：混在エディタの「JSON読込」で開けます。元の設計は変更していません。DRC未実行。";
  }catch(e){message.textContent="コピー拒否： "+e.message;}
};

$("round-tht-board-export").onclick=()=>{
  const message=$("round-tht-board-status");
  try{
    if(!project||!catalog||recoveryRaw!==null)throw Error("有効な設計を開いてください");
    const report=buildOrdinaryRoundThtReview(project,catalog,footprints,evidence);
    if(new TextEncoder().encode(report.board).length>4*1024*1024)throw Error("出力上限4 MiB");
    downloadSavedReviewText("DO_NOT_ORDER-round-tht-review.kicad_pcb",report.board);
    message.textContent="参考基板保存：部品 "+report.components+"、穴 "+report.expectedDrills.length+
      "、配線区間 "+report.segments+"、未配線リンク "+report.preview.ratlines.length+
      "。論理接続の参考値です。独立DRC・ドリル照合未実行、発注不可。";
  }catch(e){message.textContent="参考基板生成拒否： "+e.message;}
};

// Explicit isolated schema-3 review state: never pass this document to legacy
// autosave, route, manufacturing or schematic consumers.
let mixedReview=null,mixedEpoch=0,mixedPadStart=null,mixedRoutePoints=[],mixedDrag=null;

 // Schema 4 has its own explicit, validated working copy. Never pass it to
 // the schema 3 editor, autosave, router or manufacturing endpoints.
let commonFour=null,commonFourText="",commonFourEpoch=0,commonFourPoints=[],commonFourEditId=null;
let commonFourFillRows=[],commonFourFillRequest=0,commonFourFillBusy=false;
let commonFourPlotBusy=false,commonFourPlotRequest=0;
let commonFourAutoBusy=false,commonFourAutoRequest=0,commonFourAuto=null,commonFourAutoController=null;
const commonFourColors={top:"#f19a54",inner1:"#7fd58e",inner2:"#b29aef",bottom:"#72a8ef"};
const commonFourStatus=message=>{$("common-four-status").textContent=message;};
function commonFourRead(raw){
  if(new TextEncoder().encode(raw).length>2000000)throw Error("入力上限2 MB");
  if(!baseCatalog)throw Error("カタログ未取得");
  return openCommonFourLayerReviewDocument(baseCatalog,JSON.parse(raw),mixedEditorOptions);
}
function commonFourButtons(){
  const clean=commonFour!==null&&$("common-four-json").value===commonFourText;
  $("common-four-route-controls").disabled=!clean||commonFourAutoBusy||!!commonFourAuto;
  $("common-four-auto-run").disabled=!clean||!commonFour?.report.preview.ratlines.length||commonFourAutoBusy||commonFourFillBusy||commonFourPlotBusy||!!commonFourAuto;
  $("common-four-auto-adopt").disabled=!clean||!commonFourAuto||commonFourAutoBusy;
  $("common-four-auto-clear").disabled=!commonFourAuto&&!commonFourAutoBusy;
  $("common-four-reset").disabled=commonFour===null;
  $("common-four-save").disabled=!clean;
  $("common-four-board").disabled=!clean||!commonFour?.report.board;
  $("common-four-fill-run").disabled=!clean||!commonFour?.document.project.zones?.length||commonFourFillBusy;
  $("common-four-fill-clear").disabled=!commonFourFillBusy&&!commonFourFillRows.length;
  $("common-four-plots").disabled=!clean||!commonFour?.document.project.zones?.length||commonFourPlotBusy||commonFourFillBusy;
  $("common-four-fill-run").disabled||=commonFourPlotBusy||commonFourAutoBusy||!!commonFourAuto;
  $("common-four-plots").disabled||=commonFourAutoBusy||!!commonFourAuto;
}
function drawCommonFour(){
  const view=$("common-four-preview");view.replaceChildren();
  if(!commonFour)return;
  const {document:doc,report}=commonFour,{width:w,height:h}=doc.project.board;
  const layer=$("common-four-view-layer").value,visible=l=>layer==="all"||layer===l;
  view.setAttribute("viewBox",[-w/2-1,-h/2-1,w+2,h+2].join(" "));
  const draw=(tag,attrs)=>{
    const e=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));
    view.append(e);
  };
  draw("rect",{x:-w/2,y:-h/2,width:w,height:h,fill:"#254b3b","data-common-four-board":"true"});
  if($("common-four-json").value===commonFourText)for(const z of commonFourFillRows)if(visible(z.layer))
    draw("path",{d:zoneContourPath(z.contours),fill:commonFourColors[z.layer],"fill-rule":"evenodd",
      "fill-opacity":.38,"pointer-events":"none","data-common-four-filled-zone":z.id,"data-layer":z.layer});
  for(const z of doc.project.zones??[])if(visible(z.layer)){
    const b=z.bounds;
    draw("rect",{x:b.xMin,y:-b.yMax,width:b.xMax-b.xMin,height:b.yMax-b.yMin,fill:"none",
      stroke:commonFourColors[z.layer],"stroke-width":.18,"stroke-dasharray":".6 .3","data-common-four-zone":z.id,"data-layer":z.layer});
  }
  for(const s of report.preview.segments)if(visible(s.layer))
    draw("line",{x1:s.from.x,y1:-s.from.y,x2:s.to.x,y2:-s.to.y,stroke:commonFourColors[s.layer],
      "stroke-width":s.width,"stroke-linecap":"round","data-common-four-segment":"true","data-layer":s.layer});
  for(const v of report.preview.vias??[]){
    draw("circle",{cx:v.x,cy:-v.y,r:v.diameter/2,fill:"#d7b773","data-common-four-via":"true"});
    draw("circle",{cx:v.x,cy:-v.y,r:v.drill/2,fill:"#19232e"});
  }
  for(const p of report.preview.pads){
    const pinKey=JSON.stringify({ref:p.ref,pin:p.pin});
    if(p.drill!==undefined){
      draw("circle",{cx:p.x,cy:-p.y,r:p.radius,fill:"#d7b773","data-common-four-pad":p.ref+":"+p.pin,"data-common-four-pin":pinKey});
      draw("circle",{cx:p.x,cy:-p.y,r:p.drill/2,fill:"#19232e","pointer-events":"none"});
    }else if(visible("top"))draw("rect",{x:p.x-p.width/2,y:-p.y-p.height/2,width:p.width,height:p.height,
      rx:p.shape==="pill"?p.radius:0,transform:"rotate("+(-p.rotation)+" "+p.x+" "+(-p.y)+")",
      fill:"#d7b773","data-common-four-pad":p.ref+":"+p.pin,"data-common-four-pin":pinKey});
  }
  // The unfilled trace graph is a review aid, not a DRC result.
  if(layer==="all"&&!(commonFourFillRows.length&&$("common-four-json").value===commonFourText))for(const l of report.preview.ratlines)
    draw("line",{x1:l.from.x,y1:-l.from.y,x2:l.to.x,y2:-l.to.y,stroke:"#f0e6ae","stroke-width":.12,
      "stroke-dasharray":".45 .3","pointer-events":"none","data-common-four-ratline":"true"});
  if(commonFourAuto&&$("common-four-json").value===commonFourText){
    for(const c of commonFourAuto.copper){
      for(const s of c.segments)if(visible(s.layer))
        draw("line",{x1:s.from.x,y1:-s.from.y,x2:s.to.x,y2:-s.to.y,stroke:commonFourColors[s.layer],
          "stroke-width":s.width,"stroke-dasharray":".5 .25","stroke-linecap":"round","pointer-events":"none",
          "data-common-four-auto-segment":"true","data-layer":s.layer});
      for(const v of c.vias)draw("circle",{cx:v.x,cy:-v.y,r:v.diameter/2,fill:"none",stroke:"#ffd166",
        "stroke-width":.16,"pointer-events":"none","data-common-four-auto-via":"true"});
    }
  }
  drawCommonFourDraft();
}
function acceptCommonFour(next){
  const raw=JSON.stringify(next.document,null,2);
  if(new TextEncoder().encode(raw).length>2000000)throw Error("整形JSONが出力上限2 MBを超過");
  clearCommonFourFill("充填未実行");
  clearCommonFourPlots();
  clearCommonFourAuto("自動配線未実行");
  commonFour=next;commonFourText=raw;$("common-four-json").value=raw;
  commonFourPoints=[];commonFourEditId=null;refreshCommonFourRoutes();drawCommonFour();commonFourButtons();
  commonFourStatus("4層参考設計：部品 "+next.report.components+"、配線区間 "+next.report.segments+
    "、配線のみの未配線リンク "+next.report.preview.ratlines.length+"。発注不可。"+
    (next.document.project.zones?.length?" 独立DRCは銅箔充填欄で確認。参考KiCad基板の直接出力不可。":" 独立DRC未実行。"));
}
const commonFourError=e=>{commonFourButtons();commonFourStatus("拒否（最後の検証済み設計を保持）："+e.message);};
function confirmCommonFourReplace(){
  return !commonFour&&!$("common-four-json").value.trim()||window.confirm("共通4層作業コピーを置換します。未保存の変更は失われます。続行しますか？");
}
$("common-four-copy").onclick=()=>{
  commonFourEpoch++;
  try{
    if(!mixedReview||!baseCatalog)throw Error("共通2層設計を開始してください");
    const next=upgradeCommonFourLayerReviewDocument(baseCatalog,mixedReview.document,mixedEditorOptions);
    if(confirmCommonFourReplace())acceptCommonFour(next);
  }catch(e){commonFourError(e);}
};
$("common-four-json").oninput=()=>{
  clearCommonFourAuto("JSON編集：以前の自動配線候補を破棄しました");
  clearCommonFourFill("JSON編集：以前の充填結果を破棄しました");
  clearCommonFourPlots();
  commonFourEpoch++;commonFourPoints=[];commonFourEditId=null;refreshCommonFourDraftControls();drawCommonFour();commonFourButtons();
  commonFourStatus("JSON編集中：検証・反映するまで最後の検証済み銅箔を表示します。");
};
$("common-four-apply").onclick=()=>{
  commonFourEpoch++;
  try{acceptCommonFour(commonFourRead($("common-four-json").value));}catch(e){commonFourError(e);}
};
$("common-four-reset").onclick=()=>{
  commonFourEpoch++;
  if(commonFour)acceptCommonFour(commonFour);
};
$("common-four-load").onchange=async()=>{
  const input=$("common-four-load"),file=input.files[0];input.value="";
  if(!file)return;
  const token=++commonFourEpoch,base=baseCatalog;
  try{
    if(file.size>2000000)throw Error("入力上限2 MB");
    const raw=await file.text();
    if(token!==commonFourEpoch||base!==baseCatalog)return;
    const next=commonFourRead(raw);
    if(confirmCommonFourReplace())acceptCommonFour(next);
  }catch(e){if(token===commonFourEpoch)commonFourError(e);}
};
$("common-four-view-layer").onchange=drawCommonFour;
$("common-four-save").onclick=()=>{
  try{
    if(!commonFour||$("common-four-json").value!==commonFourText)throw Error("先にJSONを検証してください");
    const next=commonFourRead(commonFourText);
    downloadSavedReviewText("DO_NOT_ORDER-common-four-layer.json",JSON.stringify(next.document,null,2));
  }catch(e){commonFourError(e);}
};
$("common-four-board").onclick=()=>{
  try{
    if(!commonFour||$("common-four-json").value!==commonFourText)throw Error("先にJSONを検証してください");
    const next=commonFourRead(commonFourText);
    if(!next.report.board)throw Error("ゾーン未充填または対応部品なし");
    downloadSavedReviewText("DO_NOT_ORDER-common-four-layer.kicad_pcb",next.report.board);
  }catch(e){commonFourError(e);}
};


// The fill preview is ephemeral and bound to the exact accepted schema-4 document.
// Draft waypoints are not submitted. A committed edit or JSON input clears it.
function clearCommonFourFill(message=""){
  commonFourFillRequest++;
  commonFourFillRows=[];
  $("common-four-fill-status").textContent=message;
}
async function runCommonFourFill(){
  if(commonFourFillBusy||commonFourPlotBusy||commonFourAutoBusy||commonFourAuto)return;
  clearCommonFourFill();
  const before=commonFour,raw=commonFourText,base=baseCatalog,token=commonFourFillRequest;
  const current=()=>token===commonFourFillRequest&&before===commonFour&&raw===commonFourText&&
    base===baseCatalog&&$("common-four-json").value===raw;
  const status=$("common-four-fill-status");
  commonFourFillBusy=true;commonFourButtons();drawCommonFour();
  try{
    if(!current()||!before?.document.project.zones?.length||!base||!globalThis.crypto?.subtle)
      throw Error("検証済みのゾーン付き4層設計とHTTPSまたはlocalhostが必要です");
    const next=commonFourRead(raw),doc=next.document;
    checkCommonZoneConnectivityCandidate(doc.project.zones,next.report.preview.ratlines);
    const localEvidence=mixedHasLocal(doc);
    if(localEvidence&&!window.confirm("独自部品資料は真正性・型番未確認です。同一オリジンの4層銅箔充填サービスに設計と資料を送信しますか？")){
      status.textContent="送信を取り消しました";return;
    }
    const bytes=new TextEncoder().encode(JSON.stringify({document:doc,localEvidence}));
    if(bytes.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
    if(!current())return;
    const endpoint=new URL("/api/common-four-layer-zone-preview",location.origin),
      opts={cache:"no-store",redirect:"error",credentials:"same-origin"};
    status.textContent="4層銅箔充填サービスを確認中…";
    const info=await readMixedFillJson(await fetch(endpoint,opts),8192,current);
    if(!current())return;
    if(info?.service!=="pcbwb-common-four-layer-zone-preview-v1"||info.orderReady!==false||
      info.copperLayers!==4||info.previewOnly!==true||info.localEvidenceOptIn!==true)
      throw Error("未対応の4層銅箔充填サービス");
    status.textContent="4層KiCad銅箔充填・独立DRC中…";
    const data=await readMixedFillJson(await fetch(endpoint,{...opts,method:"POST",headers:{"Content-Type":"application/json"},body:bytes}),PREVIEW_LIMIT,current);
    if(!current())return;
    commonFourFillRows=inspectCommonZonePreview(data,doc,hash,localEvidence,{fourLayer:true});
    drawCommonFour();
    status.textContent=commonFourFillRows.length+" 件の充填形状・確定設計の独立DRC未接続 0（サービス検証済み・発注不可）";
  }catch(e){if(current()){commonFourFillRows=[];drawCommonFour();status.textContent="充填不可: "+e.message;}}
  finally{commonFourFillBusy=false;commonFourButtons();}
}
$("common-four-fill-run").onclick=runCommonFourFill;
$("common-four-fill-clear").onclick=()=>{clearCommonFourFill("充填表示を破棄しました");drawCommonFour();commonFourButtons();};

// Independent review ZIPs are transient; never save them to the design.
function clearCommonFourPlots(){
  commonFourPlotRequest++;
  $("common-four-plots-status").textContent="製造参考ZIP未取得";
}
async function downloadCommonFourPlots(){
  if(commonFourPlotBusy||commonFourFillBusy||commonFourAutoBusy||commonFourAuto)return;
  const before=commonFour,raw=commonFourText,base=baseCatalog,token=++commonFourPlotRequest;
  const current=()=>token===commonFourPlotRequest&&before===commonFour&&raw===commonFourText&&
    base===baseCatalog&&$("common-four-json").value===raw;
  const status=$("common-four-plots-status");
  commonFourPlotBusy=true;commonFourButtons();
  try{
    if(!current()||!before?.document.project.zones?.length||!base||!globalThis.crypto?.subtle)
      throw Error("検証済みのゾーン付き4層設計とHTTPSまたはlocalhostが必要です");
    const next=commonFourRead(raw),doc=next.document;
    checkCommonZoneConnectivityCandidate(doc.project.zones,next.report.preview.ratlines);
    const localEvidence=mixedHasLocal(doc);
    if(localEvidence&&!window.confirm("独自部品の資料・型番・実装適合性は未検証です。発注不可の4層参考ZIPを生成するため、同一オリジンのサービスに設計と資料を送信しますか？")){
      status.textContent="送信を取り消しました";return;
    }
    const source=new TextEncoder().encode(JSON.stringify({document:doc,localEvidence}));
    if(source.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
    const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
    const hash=await sha(source);
    if(!current())return;
    const endpoint=new URL("/api/common-four-layer-zone-plots",location.origin),
      opts={cache:"no-store",redirect:"error",credentials:"same-origin"};
    status.textContent="4層製造参考サービスを確認中…";
    const info=await readMixedFillJson(await fetch(endpoint,opts),8192,current);
    if(!current())return;
    if(info?.service!=="pcbwb-common-four-layer-zone-plots-v1"||info.orderReady!==false||
      info.copperLayers!==4||info.gerberLayers!==8||info.localEvidenceOptIn!==true||
      info.assemblyVerified!==false||info.manifestFiles!==15)throw Error("未対応の4層製造参考サービス");
    status.textContent="4層銅箔再充填・独立DRC・Gerber/ドリル照合中…";
    const response=await fetch(endpoint,{...opts,method:"POST",headers:{"Content-Type":"application/json"},body:source});
    if(!current()){await response.body?.cancel();return;}
    if(!response.ok||!response.headers.get("content-type")?.startsWith("application/zip")||
      response.headers.get("X-PCBWB-Source-SHA256")!==hash){
      await response.body?.cancel();throw Error("4層参考ZIP応答または入力照合が不正です (HTTP "+response.status+")");
    }
    const max=32*1024*1024,declared=response.headers.get("Content-Length");
    if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max)){
      await response.body?.cancel();throw Error("レスポンスサイズが不正です");
    }
    if(!response.body)throw Error("レスポンスがありません");
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{
      for(;;){
        const {done,value}=await reader.read();
        if(!current()){if(!done)await reader.cancel();return;}
        if(done)break;
        size+=value.byteLength;
        if(size>max){await reader.cancel();throw Error("レスポンスが大きすぎます");}
        chunks.push(value);
      }
    }finally{reader.releaseLock();}
    const bytes=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    if(size<4||bytes[0]!==80||bytes[1]!==75||bytes[2]!==3||bytes[3]!==4||
      response.headers.get("X-PCBWB-Bundle-SHA256")!==await sha(bytes))throw Error("参考ZIPのハッシュ照合に失敗しました");
    if(!current())return;
    const {hostedCommonZonePlotSummary}=await import("./browser-independent-review-project.js");
    const summary=await hostedCommonZonePlotSummary(bytes,source,{fourLayer:true});
    if(!current())return;
    const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"})),a=el("a",null,document.body);
    a.href=url;a.download="PCBWB-COMMON-FOUR-LAYER-ZONED-DO-NOT-ORDER.zip";
    a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    status.textContent="4層銅箔参考ZIP取得（発注不可） · ゾーン "+summary.zoneCount+" 件 · 警告 "+summary.findings+" 件 · エラー 0 / 未接続 0 · シルク・BOM/CPL未対応"+(localEvidence?" · 独自部品の資料真正性・型番未検証":"");
  }catch(e){if(current())status.textContent="取得不可: "+e.message;}
  finally{commonFourPlotBusy=false;commonFourButtons();}
}
$("common-four-plots").onclick=downloadCommonFourPlots;

// Detached candidate only. No mutation or DRC claim until explicit adoption.
function clearCommonFourAuto(message=""){
  commonFourAutoRequest++;commonFourAuto=null;
  commonFourAutoController?.abort();
  $("common-four-auto-status").textContent=message;
}
async function runCommonFourAuto(){
  if(commonFourAutoBusy||commonFourFillBusy||commonFourPlotBusy||commonFourAuto)return;
  const before=commonFour,raw=commonFourText,base=baseCatalog,epoch=commonFourEpoch,token=++commonFourAutoRequest;
  const current=()=>token===commonFourAutoRequest&&before===commonFour&&raw===commonFourText&&
    base===baseCatalog&&epoch===commonFourEpoch&&$("common-four-json").value===raw;
  const status=$("common-four-auto-status"),controller=new AbortController();
  commonFourAutoController=controller;
  // Bound the browser wait even if a proxy stalls; the server owns its separate job limit.
  const deadline=setTimeout(()=>controller.abort(),210000);
  commonFourAutoBusy=true;commonFourButtons();
  try{
    if(!current()||!before?.report.preview.ratlines.length||!base||!globalThis.crypto?.subtle)
      throw Error("未配線のある検証済み4層設計とHTTPSまたはlocalhostが必要です");
    if(commonFourEditId!==null||commonFourPoints.length)throw Error("先に未確定経路を確定または取消してください");
    const doc=commonFourRead(raw).document,localEvidence=mixedHasLocal(doc);
    if(localEvidence&&!window.confirm("独自部品の資料・型番は未検証です。同一オリジンの自動配線サービスに設計と資料を送信しますか？")){
      status.textContent="送信を取り消しました";return;
    }
    const bytes=new TextEncoder().encode(JSON.stringify({document:doc,localEvidence}));
    if(bytes.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
    if(!current())return;
    const endpoint=new URL("/api/common-four-layer-route",location.origin),
      opts={cache:"no-store",redirect:"error",credentials:"same-origin",signal:controller.signal};
    status.textContent="4層自動配線サービス確認中…";
    const info=await readMixedFillJson(await fetch(endpoint,opts),8192,current);
    if(!current())return;
    if(info?.service!=="pcbwb-common-four-layer-route-v1"||info.orderReady!==false||
      info.independentDrc!==false||info.copperLayers!==4||info.candidateOnly!==true||info.localEvidenceOptIn!==true)
      throw Error("未対応の4層自動配線サービス");
    status.textContent="4層自動配線中…";
    const data=await readMixedFillJson(await fetch(endpoint,{...opts,method:"POST",headers:{"Content-Type":"application/json"},body:bytes}),4*1024*1024,current);
    if(!current())return;
    if(data?.format!=="pcbwb-common-four-layer-route-candidate"||data.version!==1||
       data.sourceSha256!==hash||data.localEvidence!==localEvidence||data.independentDrc!==false||
       data.orderReady!==false||!Number.isInteger(data.addedRoutes)||data.addedRoutes<1||data.addedRoutes>8)
      throw Error("自動配線候補の入力・応答照合に失敗しました");
    const next=inspectCommonFourLayerRouteCandidate(base,doc,data.candidate,mixedEditorOptions);
    const added=next.document.project.routes.slice(doc.project.routes.length);
    if(added.length!==data.addedRoutes)throw Error("追加配線数の不一致");
    const key=p=>JSON.stringify([p.ref,p.pin]),pads=new Map(before.report.preview.pads.map(p=>[key(p),p]));
    const copper=added.map(r=>routeDraftCopper({start:pads.get(key(r.from)),waypoints:r.waypoints,
      width:r.width,startLayer:r.layer,fourLayer:true},pads.get(key(r.to))));
    commonFourAuto={next,copper,current};
    drawCommonFour();
    status.textContent=added.length+" 件の追加配線候補（破線・未採用・独立DRC未実行・発注不可）";
  }catch(e){if(current()){commonFourAuto=null;drawCommonFour();status.textContent="自動配線不可: "+(controller.signal.aborted?"応答時間の上限を超過しました":e.message);}}
  finally{clearTimeout(deadline);commonFourAutoController=null;commonFourAutoBusy=false;commonFourButtons();}
}
$("common-four-auto-run").onclick=runCommonFourAuto;
$("common-four-auto-clear").onclick=()=>{clearCommonFourAuto("候補を破棄しました");drawCommonFour();commonFourButtons();};
$("common-four-auto-adopt").onclick=()=>{
  try{
    const pending=commonFourAuto;
    if(!pending||commonFourAutoBusy||!pending.current())throw Error("設計が変更されています");
    const next=inspectCommonFourLayerRouteCandidate(baseCatalog,commonFour.document,pending.next.document,mixedEditorOptions);
    commonFourEpoch++;acceptCommonFour(next);
    $("common-four-auto-status").textContent="候補を確定設計に反映しました（独立DRC未実行・発注不可）";
  }catch(e){$("common-four-auto-status").textContent="採用拒否: "+e.message;}
};

const fourRouteStatus=message=>{$("common-four-route-status").textContent=message;};
const fourRouteClean=()=>commonFour!==null&&$("common-four-json").value===commonFourText;
function refreshCommonFourRoutes(){
  const p=commonFour.document.project;
  const rows=p.nets.flatMap(n=>n.pins.map(q=>[JSON.stringify({ref:q.ref,pin:q.pin}),q.ref+":"+q.pin+" / "+n.name]));
  mixedSelect("common-four-from",rows);
  mixedSelect("common-four-to",rows);
  $("common-four-pad-click").value="";
  mixedSelect("common-four-route",p.routes.map(q=>[q.id,q.id+" / "+q.net+" / "+q.layer]));
  refreshCommonFourDraftControls();
  fourRouteStatus("未確定経路なし");
}
function commonFourPin(id){
  const raw=$(id).value;
  if(!raw)throw Error("端子を選択してください");
  return JSON.parse(raw);
}
const fourSamePin=(a,b)=>a.ref===b.ref&&a.pin===b.pin;
function refreshCommonFourDraftControls(){
  mixedSelect("common-four-edit-point",commonFourPoints.map((p,i)=>[String(i),(i+1)+" / "+p.x+", "+p.y+(p.via?" / via → "+p.via.toLayer:"")]));
  if(commonFourEditId===null)$("common-four-move-click").checked=false;
  $("common-four-add-route").textContent=commonFourEditId===null?"配線を確定":"配線を更新 ("+commonFourEditId+")";
}
function commonFourEditPointIndex(){
  const raw=$("common-four-edit-point").value,i=Number(raw);
  if(!fourRouteClean()||commonFourEditId===null||raw===""||!Number.isInteger(i)||i<0||i>=commonFourPoints.length)
    throw Error("編集中の中継点を選択してください");
  return i;
}
function moveCommonFourDraftPoint(points,i,x,y,board){
  if(!Number.isInteger(i)||i<0||i>=points.length||!Number.isFinite(x)||!Number.isFinite(y)||
     Math.abs(x)>board.width/2||Math.abs(y)>board.height/2)throw Error("中継点は基板内に指定してください");
  return points.map((p,j)=>j===i?{...p,x,y}:p);
}
function showCommonFourEditPoint(){
  const raw=$("common-four-edit-point").value,i=Number(raw);
  if(!fourRouteClean()||commonFourEditId===null||raw===""||!Number.isInteger(i)||!commonFourPoints[i])return;
  const point=commonFourPoints[i];
  $("common-four-point-x").value=String(point.x);
  $("common-four-point-y").value=String(point.y);
}
$("common-four-edit-point").onchange=showCommonFourEditPoint;
function commonFourMovePoint(x,y){
  const i=commonFourEditPointIndex();
  commonFourPoints=moveCommonFourDraftPoint(commonFourPoints,i,x,y,commonFour.document.project.board);
  commonFourEpoch++;refreshCommonFourDraftControls();showCommonFourEditPoint();drawCommonFourDraft();
  fourRouteStatus("配線 "+commonFourEditId+" / 中継点 "+(i+1)+" 移動（未確定）");
}
function fourPointLayer(){
  return commonFourPoints.reduce((layer,p)=>p.via?.toLayer??layer,$("common-four-start-layer").value);
}
function drawCommonFourDraft(){
  const view=$("common-four-preview");
  view.querySelector("[data-common-four-draft]")?.remove();
  if(!fourRouteClean()||!$("common-four-from").value)return;
  const from=commonFourPin("common-four-from");
  const start=commonFour.report.preview.pads.find(p=>fourSamePin(p,from));
  if(!start)return;
  const ns="http://www.w3.org/2000/svg";
  const g=document.createElementNS(ns,"g");g.setAttribute("data-common-four-draft","true");g.setAttribute("pointer-events","none");
  const draw=(tag,attrs)=>{const e=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));g.append(e);};
  draw("circle",{cx:start.x,cy:-start.y,r:.65,fill:"none",stroke:"#ffd166","stroke-width":.16});
  if(commonFourPoints.length){
    draw("polyline",{points:[start,...commonFourPoints].map(p=>p.x+","+(-p.y)).join(" "),fill:"none",stroke:"#ffd166","stroke-width":.18,"stroke-dasharray":".5 .25"});
    for(const p of commonFourPoints.filter(p=>p.via))draw("circle",{cx:p.x,cy:-p.y,r:p.via.diameter/2,fill:"none",stroke:"#ffd166","stroke-width":.16});
  }
  view.append(g);
}
function commonFourAppendPoint(x,y,via){
  if(!fourRouteClean())throw Error("先にJSONを検証してください");
  commonFourPin("common-four-from");
  const {width,height}=commonFour.document.project.board;
  if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>width/2||Math.abs(y)>height/2||commonFourPoints.length>=100)
    throw Error("中継点は基板内・最大100点です");
  const point={x,y};
  if(via){
    const diameter=$("common-four-via-diameter").valueAsNumber,drill=$("common-four-via-drill").valueAsNumber,toLayer=$("common-four-via-layer").value;
    if(!Object.hasOwn(commonFourColors,toLayer)||toLayer===fourPointLayer()||
      !Number.isFinite(diameter)||!Number.isFinite(drill)||drill<.1||diameter>5||diameter-drill<.1-1e-9)
      throw Error("ビア寸法または接続先が不正です");
    point.via={diameter,drill,toLayer};
  }
  commonFourEpoch++;commonFourPoints.push(point);refreshCommonFourDraftControls();drawCommonFourDraft();
  fourRouteStatus("中継点 "+commonFourPoints.length+" 個 / 現在層 "+fourPointLayer()+"（未確定）");
}
function commonFourRouteAction(action){
  try{action();}catch(e){fourRouteStatus("変更拒否："+e.message);}
}
for(const [id,via] of [["common-four-point",false],["common-four-via",true]])
  $(id).onclick=()=>commonFourRouteAction(()=>commonFourAppendPoint($("common-four-point-x").valueAsNumber,$("common-four-point-y").valueAsNumber,via));
function clearCommonFourDraft(){
  commonFourEpoch++;commonFourPoints=[];commonFourEditId=null;refreshCommonFourDraftControls();drawCommonFourDraft();fourRouteStatus("未確定経路なし");
}
$("common-four-from").onchange=()=>{
  if(commonFourEditId!==null){
    const old=commonFour.document.project.routes.find(q=>q.id===commonFourEditId);
    $("common-four-from").value=JSON.stringify({ref:old.from.ref,pin:old.from.pin});
    fourRouteStatus("編集中の開始端子は変更できません");return;
  }
  clearCommonFourDraft();
};
$("common-four-to").onchange=()=>{
  if(commonFourEditId===null)return;
  const old=commonFour.document.project.routes.find(q=>q.id===commonFourEditId);
  $("common-four-to").value=JSON.stringify({ref:old.to.ref,pin:old.to.pin});
  fourRouteStatus("編集中の終了端子は変更できません");
};
$("common-four-start-layer").onchange=()=>{
  if(commonFourEditId===null){clearCommonFourDraft();return;}
  commonFourEpoch++;drawCommonFourDraft();fourRouteStatus("配線 "+commonFourEditId+" / 開始層変更（未確定）");
};
$("common-four-cancel").onclick=clearCommonFourDraft;
$("common-four-pop").onclick=()=>{
  if(!fourRouteClean())return;
  commonFourEpoch++;commonFourPoints.pop();refreshCommonFourDraftControls();drawCommonFourDraft();fourRouteStatus("中継点 "+commonFourPoints.length+" 個 / 現在層 "+fourPointLayer());
};
function commonFourChoosePad(target,side){
  if(!fourRouteClean()||!["from","to"].includes(side))throw Error("先にJSONを検証してください");
  const raw=target.closest("[data-common-four-pin]")?.getAttribute("data-common-four-pin");
  if(!raw)throw Error("表示中のランドを選択してください");
  const pin=JSON.parse(raw),p=commonFour.document.project;
  const net=p.nets.find(n=>n.pins.some(q=>fourSamePin(q,pin)));
  if(!net)throw Error("論理ネットのあるランドを選択してください");
  if(commonFourEditId!==null)throw Error("編集中の端子は変更できません");
  const select=$("common-four-"+side);
  if(!Array.from(select.options).some(o=>o.value===raw))throw Error("選択できない端子です");
  if(side==="to"){
    const from=commonFourPin("common-four-from");
    if(fourSamePin(from,pin)||!net.pins.some(q=>fourSamePin(q,from)))
      throw Error("同じ論理ネットの異なる端子を選択してください");
  }
  select.value=raw;
  if(side==="from"){
    $("common-four-to").value="";
    clearCommonFourDraft();
  }else commonFourEpoch++;
  $("common-four-pad-click").value="";
  fourRouteStatus((side==="from"?"開始":"終了")+"端子 "+pin.ref+":"+pin.pin+" を選択（未確定）");
}
$("common-four-preview").onclick=event=>{
  if(!fourRouteClean()||commonFourAutoBusy||commonFourAuto)return;
  const side=$("common-four-pad-click").value;
  if(side){commonFourRouteAction(()=>commonFourChoosePad(event.target,side));return;}
  if(!$("common-four-click-route").checked)return;
  commonFourRouteAction(()=>{
    const matrix=$("common-four-preview").getScreenCTM();
    if(!matrix)throw Error("基板座標を取得できません");
    const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
    const x=Math.round(p.x*10)/10||0,y=Math.round(-p.y*10)/10||0;
    if(commonFourEditId!==null&&$("common-four-move-click").checked){
      if(event.shiftKey)throw Error("中継点移動中はビアを追加できません");
      commonFourMovePoint(x,y);
    }else commonFourAppendPoint(x,y,event.shiftKey);
  });
};
$("common-four-edit-route").onclick=()=>commonFourRouteAction(()=>{
  if(!fourRouteClean())throw Error("先にJSONを検証してください");
  const route=commonFour.document.project.routes.find(q=>q.id===$("common-four-route").value);
  if(!route)throw Error("配線を選択してください");
  if((commonFourEditId!==null||commonFourPoints.length)&&!window.confirm("未確定経路を置換しますか？"))return;
  commonFourEpoch++;commonFourEditId=route.id;commonFourPoints=structuredClone(route.waypoints??[]);
  for(const side of ["from","to"])$("common-four-"+side).value=JSON.stringify({ref:route[side].ref,pin:route[side].pin});
  $("common-four-start-layer").value=route.layer;$("common-four-width").value=route.width;
  $("common-four-pad-click").value="";$("common-four-move-click").checked=false;
  refreshCommonFourDraftControls();drawCommonFourDraft();fourRouteStatus("配線 "+route.id+" を編集中（確定まで元の配線を保持）");
});
$("common-four-move-point").onclick=()=>commonFourRouteAction(()=>commonFourMovePoint(
  $("common-four-point-x").valueAsNumber,$("common-four-point-y").valueAsNumber));
$("common-four-delete-point").onclick=()=>commonFourRouteAction(()=>{
  const i=commonFourEditPointIndex();commonFourEpoch++;commonFourPoints.splice(i,1);
  $("common-four-edit-point").value="";
  refreshCommonFourDraftControls();drawCommonFourDraft();fourRouteStatus("配線 "+commonFourEditId+" / 中継点削除（未確定）");
});
$("common-four-add-route").onclick=()=>commonFourRouteAction(()=>{
  if(!fourRouteClean())throw Error("先にJSONを検証してください");
  const from=commonFourPin("common-four-from"),to=commonFourPin("common-four-to");
  if(fourSamePin(from,to))throw Error("異なる端子を選択してください");
  const doc=JSON.parse(commonFourText),p=doc.project;
  const net=p.nets.find(n=>n.pins.some(q=>fourSamePin(q,from))&&n.pins.some(q=>fourSamePin(q,to)));
  if(!net)throw Error("同じ論理ネットの端子を選択してください");
  const editId=commonFourEditId;
  const route={net:net.name,from,to,layer:$("common-four-start-layer").value,width:$("common-four-width").valueAsNumber,waypoints:commonFourPoints};
  if(editId!==null){
    const i=p.routes.findIndex(q=>q.id===editId),old=p.routes[i];
    if(!old||old.net!==net.name||!fourSamePin(old.from,from)||!fourSamePin(old.to,to))
      throw Error("更新対象のネット・端子は変更できません");
    p.routes[i]={...route,id:editId};
  }else{
    if(p.routes.length>=256)throw Error("配線数の上限です");
    let i=1;while(p.routes.some(q=>q.id==="T"+i))i++;
    p.routes.push({...route,id:"T"+i});
  }
  const next=commonFourRead(JSON.stringify(doc));
  commonFourEpoch++;acceptCommonFour(next);fourRouteStatus((editId===null?"配線を反映":"配線 "+editId+" を更新")+"しました（独立DRC未実行）");
});
$("common-four-remove-route").onclick=()=>commonFourRouteAction(()=>{
  if(!fourRouteClean())throw Error("先にJSONを検証してください");
  const doc=JSON.parse(commonFourText),id=$("common-four-route").value;
  if(commonFourEditId!==null)throw Error("先に未確定の配線編集を取消または確定してください");
  if(!doc.project.routes.some(q=>q.id===id))throw Error("配線を選択してください");
  doc.project.routes=doc.project.routes.filter(q=>q.id!==id);
  const next=commonFourRead(JSON.stringify(doc));
  commonFourEpoch++;acceptCommonFour(next);fourRouteStatus("配線を削除しました（独立DRC未実行）");
});

const mixedEditorOptions={localImporter:mixedLocalImporter,allowZones:true};
let mixedEditorCatalog=null;
let mixedFillRows=[],mixedFillRequest=0,mixedFillBusy=false;
const mixedHasLocal=doc=>doc?.evidence?.some(e=>e.registeredDraft!==true)===true;
function mixedResolvedCatalog(doc){
  if(!mixedHasLocal(doc))return baseCatalog;
  return resolveWorkspace(baseCatalog,workspaceDocument({...doc.project,schemaVersion:1,routes:[],zones:[]},doc.evidence),mixedLocalImporter,false,{allowIndependentLocal:true}).catalog;
}
let mixedAutoCandidate=null,mixedAutoBusy=false,mixedHistory=null;
const mixedStatus=message=>{$("mixed-status").textContent=message;};
function mixedSelect(id,rows){
  const s=$(id),previous=s.value;s.replaceChildren();
  for(const [value,label] of [["","選択"],...rows]){
    const o=document.createElement("option");o.value=value;o.textContent=label;s.append(o);
  }
  if(rows.some(([value])=>value===previous))s.value=previous;
}
function refreshMixedReferences(){
  const doc=mixedReview?.document;
  const placed=new Set(doc?.project.components.map(c=>c.lcsc)??[]);
  const refs=doc?.evidence??[];
  mixedSelect("mixed-reference-unused",refs.filter(e=>!placed.has(e.candidate.lcsc)).map(e=>[e.candidate.lcsc,e.candidate.lcsc+" / "+e.candidate.manufacturerPart]));
  $("mixed-reference-count").textContent=refs.length+" / 16 件（配置済み "+refs.filter(e=>placed.has(e.candidate.lcsc)).length+" 件は削除不可）";
  $("mixed-reference-remove").disabled=!$("mixed-reference-unused").value;
}
$("mixed-reference-unused").onchange=()=>{$("mixed-reference-remove").disabled=!$("mixed-reference-unused").value;};
$("mixed-reference-remove").onclick=()=>{
  const id=$("mixed-reference-unused").value;
  if(!id||!mixedReview||!window.confirm(id+" の未使用参考形状をこの共通設計から削除します。続行しますか？"))return;
  mixedEdit(()=>mixedReview.document.evidence.some(e=>e.candidate.lcsc===id&&e.registeredDraft!==true)?
    {type:"remove-unused-local-independent-part",lcsc:id}:{type:"remove-unused-independent-references",ids:[id]});
};
function refreshMixedParts(){
  if(!mixedReview||!baseCatalog)return;
  const frozen=new Set(mixedReview.document.evidence.map(e=>e.candidate.lcsc));
  const hits=searchDesignParts(mixedEditorCatalog??baseCatalog,$("mixed-part-query").value).filter(p=>p.assembly==="tht"||frozen.has(p.lcsc));
  mixedSelect("mixed-part",hits.map(p=>[p.lcsc,p.lcsc+" / "+p.manufacturerPart+" / "+p.package]));
  $("mixed-component-add").disabled=!$("mixed-part").value;
  $("mixed-part-search-status").textContent=hits.length+" 件（登録済み・設計内独自部品の配置候補、在庫未確認）";
}
$("mixed-part-query").oninput=refreshMixedParts;
$("mixed-part").onchange=()=>{$("mixed-component-add").disabled=!$("mixed-part").value;};
// External observations are never footprint evidence. Use the same catalog
// identity check as ordinary search and recheck current mixed eligibility.
let mixedLiveGeneration=0;
function resetMixedLiveSearch(){
  mixedLiveGeneration++;
  $("mixed-live-query").value="";
  $("mixed-live-results").replaceChildren();
  $("mixed-live-status").textContent="";
  $("mixed-live-submit").disabled=false;
}
function selectMixedLiveHit(hit){
  if(!mixedReview||!hit.selectable)return false;
  $("mixed-part-query").value=hit.id;
  refreshMixedParts();
  $("mixed-part").value=hit.id;
  $("mixed-part").onchange();
  return $("mixed-part").value===hit.id;
}
$("mixed-live-submit").onclick=async()=>{
  const q=$("mixed-live-query").value.trim(),submit=$("mixed-live-submit"),target=$("mixed-live-results"),message=$("mixed-live-status");
  if(!mixedReview||!baseCatalog||submit.disabled)return;
  const generation=++mixedLiveGeneration,base=baseCatalog;
  const current=()=>generation===mixedLiveGeneration&&base===baseCatalog;
  submit.disabled=true;target.replaceChildren();message.textContent="外部検索中…";
  try{
    const hits=await requestParts(q,base,{signal:AbortSignal.timeout(15000)});
    if(!current())return;
    const observedAt=new Date().toISOString();
    message.textContent=q+" : "+hits.length+" 件（非公式・取得 "+new Date(observedAt).toLocaleString("ja-JP")+"）。在庫は参考値です。";
    const results=table(target,["C番号 / 公式","型番 / Package","参考在庫","操作"]);
    for(const hit of hits){
      const row=el("tr",null,results),link=el("a",hit.id,el("td",null,row));
      link.href="https://jlcpcb.com/partdetail/"+hit.id;link.target="_blank";link.rel="noopener noreferrer";
      el("td",(hit.mfr??"未確認")+" / "+(hit.pkg??"未確認"),row);
      el("td",hit.stock??"未確認",row);
      const cell=el("td",null,row);
      if(hit.selectable){
        button(cell,"配置候補を確認",()=>{
          if(!current())return;
          if(selectMixedLiveHit(hit)){
            message.textContent=hit.id+" を選択しました。部品追加で反映します（発注不可）。";
          }else{
            $("mixed-reference-file").closest("details").open=true;
            message.textContent=hit.id+" は共通設計で配置不可です。対応する独立参考形状の固定が必要です。";
          }
        });
        button(cell,"現在のPCB座標に追加",()=>{
          if(!current())return;
          // The search result is only an identity observation, never geometry.
          // Reuse the authoritative document edit, including placement validation.
          mixedEdit(()=>({type:"add-component",lcsc:hit.id,...mixedPlacement()}));
        });
      }else{
        cell.textContent=hit.identityConflict?"外部検索結果の型番・パッケージが矛盾":hit.registered?"型番・パッケージ要確認":"未登録";
        button(cell,"確認依頼JSON",()=>{
          if(!current())return;
          downloadSavedReviewText("pcbwb-review-"+hit.id+".json",JSON.stringify(partReviewRequest(hit,q,observedAt),null,2));
        });
      }
    }
  }catch(err){if(current())message.textContent="外部検索失敗: "+err.message+"。登録済み検索は引き続き使用できます。";}
  finally{if(current())submit.disabled=false;}
};

// Reuse ordinary schematic graphics, but send edits only to schema 3.
const renderMixedSchematic=attachGraphicEditor($("mixed-schematic"),"schematic",edit=>{
  mixedEdit(()=>edit.type==="connect-pins"?{...edit,waypoints:edit.waypoints??[]}:edit);
},mixedStatus);
function clearMixedPadPick(){
  mixedPadStart=null;mixedRoutePoints=[];
  $("mixed-preview").querySelector("[data-selected]")?.removeAttribute("data-selected");
  $("mixed-preview").querySelector("[data-mixed-draft]")?.remove();
  $("mixed-preview").querySelector("[data-mixed-draft-vias]")?.remove();
}
function drawMixedRouteDraft(){
  const view=$("mixed-preview");
  view.querySelector("[data-mixed-draft]")?.remove();
  view.querySelector("[data-mixed-draft-vias]")?.remove();
  if(!mixedPadStart||!mixedRoutePoints.length)return;
  const start=mixedReview.report.preview.pads.find(p=>p.ref===mixedPadStart.ref&&p.pin===mixedPadStart.pin);
  if(!start)return;
  const line=document.createElementNS("http://www.w3.org/2000/svg","polyline");
  const points=[start,...mixedRoutePoints].map(p=>p.x+","+(-p.y)).join(" ");
  for(const [k,v] of Object.entries({points,fill:"none",stroke:"#ffd166","stroke-width":.18,"stroke-dasharray":".5 .25","pointer-events":"none","data-mixed-draft":"true"}))line.setAttribute(k,v);
  view.append(line);
  const g=document.createElementNS("http://www.w3.org/2000/svg","g");
  g.setAttribute("data-mixed-draft-vias","true");g.setAttribute("pointer-events","none");
  for(const p of mixedRoutePoints.filter(p=>p.via)){
    const c=document.createElementNS("http://www.w3.org/2000/svg","circle");
    for(const [k,v] of Object.entries({cx:p.x,cy:-p.y,r:p.via.diameter/2,fill:"none",stroke:"#ffd166","stroke-width":.15}))c.setAttribute(k,v);
    g.append(c);
  }
  if(g.childNodes.length)view.append(g);
}
function mixedPointerPoint(event){
  const matrix=$("mixed-preview").getScreenCTM();
  if(!matrix)return null;
  const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
  return Number.isFinite(p.x)&&Number.isFinite(p.y)?p:null;
}
function addMixedRoutePoint(event){
  if(!mixedReview||!mixedPadStart||!$("mixed-click-route").checked)return;
  const p=mixedPointerPoint(event);
  if(!p)return;
  const x=Math.round(p.x*10)/10||0,y=Math.round(-p.y*10)/10||0;
  const {width,height}=mixedReview.document.project.board;
  if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>width/2||Math.abs(y)>height/2||mixedRoutePoints.length>=100){
    mixedStatus("中継点を追加できません（基板内・最大100点）");return;
  }
  const point={x,y};
  if(event.shiftKey){
    const diameter=mixedNumber("mixed-via-diameter"),drill=mixedNumber("mixed-via-drill"),trace=mixedNumber("mixed-width");
    if(![diameter,drill,trace].every(Number.isFinite)||drill<.1||diameter>5||diameter<trace||diameter-drill<.1-1e-9){
      mixedStatus("ビア寸法が不正です");return;
    }
    point.via={diameter,drill};
  }
  mixedRoutePoints.push(point);drawMixedRouteDraft();
  mixedStatus("中継点 "+mixedRoutePoints.length+" 個。終了ランドで確定、Backspaceで最後の点を取消、Escで全取消");
}
function pickMixedPad(pad){
  if(!mixedReview||!$("mixed-click-route").checked)return;
  const [ref,pin]=pad.dataset.pad.split(":");
  const endpoint={ref,pin},value=JSON.stringify(endpoint);
  if(!mixedPadStart){
    mixedPadStart=endpoint;
    $("mixed-from").value=value;
    pad.setAttribute("data-selected","true");
    mixedStatus(ref+":"+pin+" を配線開始端子に選択。基板内クリックで中継点、終了ランドで確定（Escで取消）");
    return;
  }
  const from=mixedPadStart,waypoints=mixedRoutePoints.slice();
  clearMixedPadPick();
  if(from.ref===ref&&from.pin===pin){mixedStatus("配線選択を解除しました");return}
  $("mixed-to").value=value;
  mixedEdit(()=>({type:"add-route",from,to:endpoint,layer:$("mixed-layer").value,width:mixedNumber("mixed-width"),waypoints}));
}
// Drag a land as a component handle when routing is disabled. The existing
// placement transaction remains authoritative and rejects attached copper.
function cancelMixedDrag(){
  const view=$("mixed-preview"),drag=mixedDrag;
  mixedDrag=null;
  view.querySelector("[data-mixed-placement-draft]")?.remove();
  if(drag&&view.hasPointerCapture(drag.id))view.releasePointerCapture(drag.id);
}
function previewMixedDrag(pos){
  const view=$("mixed-preview");
  view.querySelector("[data-mixed-placement-draft]")?.remove();
  const g=document.createElementNS("http://www.w3.org/2000/svg","g");
  g.setAttribute("data-mixed-placement-draft","true");
  g.setAttribute("pointer-events","none");
  g.setAttribute("opacity",".55");
  g.setAttribute("transform","translate("+(pos.x-mixedDrag.position.x)+" "+(mixedDrag.position.y-pos.y)+")");
  for(const pad of view.querySelectorAll("[data-pad]")){
    if(pad.dataset.pad.split(":")[0]!==mixedDrag.ref)continue;
    const ghost=pad.cloneNode(false);
    for(const name of ["data-pad","tabindex","role","aria-label","data-selected"])ghost.removeAttribute(name);
    ghost.setAttribute("fill","#ffd166");ghost.setAttribute("pointer-events","none");g.append(ghost);
  }
  view.append(g);
}
$("mixed-click-route").onchange=()=>{cancelMixedDrag();clearMixedPadPick()};
$("mixed-preview").addEventListener("pointerdown",event=>{
  if(!mixedReview||mixedDrag||$("mixed-click-route").checked||event.button!==0||!event.isPrimary)return;
  const pad=event.target.closest?.("[data-pad]"),view=$("mixed-preview");
  if(!pad||!view.contains(pad))return;
  const ref=pad.dataset.pad.split(":")[0],project=mixedReview.document.project;
  const component=project.components.find(c=>c.ref===ref),start=mixedPointerPoint(event);
  if(!component||!start)return;
  if(project.routes.some(r=>r.from.ref===ref||r.to.ref===ref)){
    mixedStatus("変更拒否：配線済み部品は先に配線を削除してください");return;
  }
  event.preventDefault();pad.focus();view.setPointerCapture(event.pointerId);
  mixedDrag={id:event.pointerId,ref,position:component.pcb,start,moved:false};
});
$("mixed-preview").addEventListener("pointermove",event=>{
  if(!mixedDrag||mixedDrag.id!==event.pointerId)return;
  const p=mixedPointerPoint(event);
  if(!p)return;
  if(!mixedDrag.moved&&Math.hypot(p.x-mixedDrag.start.x,p.y-mixedDrag.start.y)<.1)return;
  mixedDrag.moved=true;previewMixedDrag(moveFromDrag(mixedDrag.position,mixedDrag.start,p));
});
$("mixed-preview").addEventListener("pointerup",event=>{
  if(!mixedDrag||mixedDrag.id!==event.pointerId)return;
  const drag=mixedDrag,p=mixedPointerPoint(event);cancelMixedDrag();
  if(!drag.moved||!p||$("mixed-click-route").checked)return;
  const pos=moveFromDrag(drag.position,drag.start,p);
  if(pos.x===drag.position.x&&pos.y===drag.position.y)return;
  mixedEdit(()=>({type:"place",ref:drag.ref,view:"pcb",...pos}));
});
for(const name of ["pointercancel","lostpointercapture"])
  $("mixed-preview").addEventListener(name,event=>{if(mixedDrag?.id===event.pointerId)cancelMixedDrag()});
$("mixed-preview").addEventListener("click",event=>{
  const pad=event.target.closest?.("[data-pad]");
  if(pad&&$("mixed-preview").contains(pad)){pad.focus();pickMixedPad(pad);return}
  if(event.target.hasAttribute?.("data-mixed-board")){$("mixed-preview").focus();addMixedRoutePoint(event)}
});
$("mixed-preview").addEventListener("keydown",event=>{
  if(event.key==="Escape"){cancelMixedDrag();clearMixedPadPick();mixedStatus("操作を取り消しました");return}
  if(event.key==="Backspace"&&mixedPadStart&&$("mixed-click-route").checked){
    event.preventDefault();mixedRoutePoints.pop();drawMixedRouteDraft();mixedStatus("中継点 "+mixedRoutePoints.length+" 個");return;
  }
  const pad=event.target.closest?.("[data-pad]");
  if(pad&&(event.key==="Enter"||event.key===" ")&&$("mixed-click-route").checked){
    event.preventDefault();pickMixedPad(pad);
  }
});
function showMixedReview(next,action="edit"){
  const editorCatalog=mixedResolvedCatalog(next.document);
  clearMixedTransaction();
  discardMixedAuto();cancelMixedDrag();clearMixedPadPick();
  if(action==="reset"){
    mixedNamedSession++;
    mixedNamedActive=null;
    $("mixed-part-query").value="";
    resetMixedLiveSearch();
    refreshMixedNamedDirectory();
  }
  if(action==="reset"||!mixedHistory)mixedHistory=projectHistory(null,"reset",next.document);
  else if(action==="edit"&&JSON.stringify(mixedHistory.current)!==JSON.stringify(next.document))
    mixedHistory=projectHistory(mixedHistory,"edit",next.document);
  mixedReview=next;mixedEditorCatalog=editorCatalog;
  clearMixedFill("設計変更：充填未実行");
  $("mixed-undo").disabled=!mixedHistory.past.length;
  $("mixed-redo").disabled=!mixedHistory.future.length;
  $("mixed-name").value=next.document.project.name;
  $("mixed-board-width").value=next.document.project.board.width;
  $("mixed-board-height").value=next.document.project.board.height;
  $("mixed-fabrication-status").textContent="設計変更：独立製造検証未実行";
  const {document:doc,report}=next,{width:w,height:h}=doc.project.board;
  const rows=report.preview.pads.map(p=>{
    const net=doc.project.nets.find(n=>n.pins.some(q=>q.ref===p.ref&&q.pin===p.pin));
    return [JSON.stringify({ref:p.ref,pin:p.pin}),p.ref+":"+p.pin+(net?" ["+net.name+"]":"")];
  });
  mixedSelect("mixed-from",rows);mixedSelect("mixed-to",rows);
  mixedSelect("mixed-component",doc.project.components.map(c=>[c.ref,c.ref+" ["+c.lcsc+"]"]));
  refreshMixedParts();
  refreshMixedReferences();
  mixedPlacementFields();
  renderMixedSchematic(doc.project,mixedEditorCatalog);
  mixedSelect("mixed-route",doc.project.routes.map(r=>[r.id,r.id+" ["+r.net+"] "+r.layer]));
  mixedSelect("mixed-zone-net",doc.project.nets.map(n=>[n.name,n.name]));
  mixedSelect("mixed-zone-id",(doc.project.zones??[]).map(z=>[z.id,z.id+" / "+z.net+" / "+z.layer]));
  $("mixed-zone-count").textContent=(doc.project.zones?.length??0)+" / 16 未充填ゾーン";
  const view=$("mixed-preview");view.replaceChildren();
  view.setAttribute("viewBox",[-w/2-1,-h/2-1,w+2,h+2].join(" "));
  const draw=(tag,attrs,label)=>{
    const e=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));
    if(label!==undefined)e.textContent=label;view.append(e);
  };
  draw("rect",{x:-w/2,y:-h/2,width:w,height:h,fill:"#254b3b","data-mixed-board":"true"});
  for(const z of doc.project.zones??[]){
    const b=z.bounds;
    draw("rect",{x:b.xMin,y:-b.yMax,width:b.xMax-b.xMin,height:b.yMax-b.yMin,fill:"none",stroke:z.layer==="top"?"#f19a54":"#72a8ef","stroke-width":.18,"stroke-dasharray":".6 .3","pointer-events":"none","data-mixed-zone":z.id});
  }
  for(const s of report.preview.segments)
    draw("line",{x1:s.from.x,y1:-s.from.y,x2:s.to.x,y2:-s.to.y,stroke:s.layer==="top"?"#f19a54":"#72a8ef","stroke-width":s.width,"stroke-linecap":"round","data-layer":s.layer,"pointer-events":"none"});
  for(const v of report.preview.vias??[]){
    draw("circle",{cx:v.x,cy:-v.y,r:v.diameter/2,fill:"#d7b773","data-mixed-via":"true","pointer-events":"none"});
    draw("circle",{cx:v.x,cy:-v.y,r:v.drill/2,fill:"#19232e","pointer-events":"none"});
  }
  for(const l of report.preview.ratlines)
    draw("line",{x1:l.from.x,y1:-l.from.y,x2:l.to.x,y2:-l.to.y,stroke:"#f0e6ae","stroke-width":.12,"stroke-dasharray":".45 .3","pointer-events":"none","data-mixed-ratline":"true"});
  for(const p of report.preview.pads){
    const common={fill:"#d7b773","data-pad":p.ref+":"+p.pin,tabindex:0,role:"button","aria-label":p.ref+":"+p.pin+" 配線ランド"};
    if(p.drill!==undefined){
      draw("circle",{...common,cx:p.x,cy:-p.y,r:p.radius});
      draw("circle",{cx:p.x,cy:-p.y,r:p.drill/2,fill:"#19232e","pointer-events":"none"});
    }else draw("rect",{...common,x:p.x-p.width/2,y:-p.y-p.height/2,width:p.width,height:p.height,rx:p.shape==="pill"?p.radius:0,transform:"rotate("+(-p.rotation)+" "+p.x+" "+(-p.y)+")"});
    draw("text",{x:p.x,y:-p.y-(p.drill!==undefined?p.radius:.6)-.2,fill:"#fff","font-size":.55,"text-anchor":"middle","pointer-events":"none"},p.ref+":"+p.pin);
  }
  $("mixed-controls").disabled=false;
  showMixedConnectivity();
  mixedStatus("共通設計（参考）：部品 "+report.components+"、配線区間 "+report.segments+"、ビア "+(report.expectedVias?.length??0)+"、未配線リンク "+report.preview.ratlines.length+(doc.project.zones?.length?"（配線のみの集計）。充填後の接続はPCB欄を参照。":"。DRC未実行・発注不可。")+"通常設計とは別に保存してください。"+(mixedHasLocal(doc)?" 独自部品あり：JSON保存・手動編集のみ。論理出力・名前付き保存・製造・ホスト自動配線は未対応。":""));
}
$("mixed-start").onclick=()=>{
  discardMixedAuto();mixedEpoch++;invalidateMixedTransaction();
  try{
    if(!project||!baseCatalog||!catalog||recoveryRaw!==null)throw Error("有効な設計を開いてください");
    showMixedReview(startPersistentMixedReviewDocument(baseCatalog,project,catalog,footprints,evidence),"reset");
  }catch(e){mixedStatus("開始拒否（以前の共通設計を保持）："+e.message);}
};
$("mixed-new").onclick=()=>{
  discardMixedAuto();mixedEpoch++;invalidateMixedTransaction();
  try{
    if(!baseCatalog)throw Error("カタログ未取得");
    if(mixedReview&&!window.confirm("現在の共通設計を置換します。必要なら先にJSON保存してください。続行しますか？"))return;
    const frozen=evidence.filter(e=>e.registeredDraft===true&&e.preview?.source===INDEPENDENT_PREVIEW_SOURCE);
    showMixedReview(createBlankMixedReviewDocument(baseCatalog,"Untitled mixed",40,30,frozen),"reset");
  }catch(e){mixedStatus("新規作成拒否（以前の共通設計を保持）："+e.message);}
};
$("mixed-load").onchange=async()=>{
  discardMixedAuto();const input=$("mixed-load"),file=input.files[0];
  if(!file)return;
  const token=++mixedEpoch;invalidateMixedTransaction();
  input.value="";
  mixedStatus("共通設計を読込・検証中…");
  try{
    if(!baseCatalog||file.size>2000000)throw Error("カタログ未取得または入力上限2 MB");
    const raw=await file.text();
    if(token!==mixedEpoch)return;
    if(new TextEncoder().encode(raw).length>2000000)throw Error("入力上限2 MB");
    const data=JSON.parse(raw);
    if(data?.format==="pcbwb-common-logical-bundle"){
      const next=importPersistentMixedLogicalBundle(baseCatalog,data,mixedEditorOptions);
      if(!window.confirm("同梱の独立参考形状 "+next.document.evidence.length+" 件を検証済みの参考資料として新規共通設計に固定します。元の配置・配線は復元されず、開いている共通設計を置換します。出典・製造未認証、発注不可。続行しますか？")){mixedStatus("参考形状付き論理読込を取消（以前の共通設計を保持）");return;}
      showMixedReview(next,"reset");
      mixedStatus("参考形状付き論理読込：部品 "+next.document.project.components.length+"、資料 "+next.document.evidence.length+"。仮配置・未配線・独立DRC未実行・発注不可。");
    }else if(data?.format==="pcbwb-logical-netlist"){
      const frozen=mixedReview?.document.evidence??evidence.filter(e=>e.registeredDraft===true&&e.preview?.source===INDEPENDENT_PREVIEW_SOURCE);
      const next=importPersistentMixedLogicalNetlist(baseCatalog,data,frozen);
      if(mixedReview&&!window.confirm("論理ネットリストから新規共通設計を作成します。元の配置・配線は復元されません。必要なら先にJSON保存してください。続行しますか？")){mixedStatus("論理ネットリスト読込を取消（以前の共通設計を保持）");return;}
      showMixedReview(next,"reset");
      mixedStatus("論理ネットリスト読込：部品 "+next.document.project.components.length+"、ネット "+next.document.project.nets.length+"。仮配置・未配線・独立DRC未実行・発注不可。");
    }else {
      const next=openPersistentMixedReviewDocument(baseCatalog,data,mixedEditorOptions);
      if(mixedHasLocal(next.document)&&!window.confirm("独自部品資料を含む参考設計を開きます。出典・製造適合未確認、発注不可。現在の共通設計を置換しますか？")){mixedStatus("独自部品設計の読込を取消（以前の共通設計を保持）");return;}
      showMixedReview(next,"reset");
    }
  }catch(e){if(token===mixedEpoch)mixedStatus("読込拒否（以前の共通設計を保持）："+e.message);}
};
function mixedEdit(make){
  discardMixedAuto();cancelMixedDrag();clearMixedPadPick();
  mixedEpoch++;invalidateMixedTransaction();
  try{
    if(!mixedReview||!baseCatalog)throw Error("共通設計を開始してください");
    showMixedReview(editPersistentMixedReviewDocument(baseCatalog,mixedReview.document,make(),mixedEditorOptions));
  }catch(e){mixedStatus("変更拒否（以前の共通設計を保持）："+e.message);}
}
function restoreMixedHistory(action){
  if(!mixedReview||!mixedHistory||!baseCatalog)return;
  try{
    const candidate=projectHistory(mixedHistory,action);
    if(candidate===mixedHistory)return;
    const next=openPersistentMixedReviewDocument(baseCatalog,candidate.current,mixedEditorOptions);
    mixedEpoch++;mixedHistory=candidate;
    showMixedReview(next,"restore");
  }catch(e){mixedStatus("履歴復元拒否（現在の設計を保持）："+e.message);}
}
// Separate review envelope; never write the ordinary project's autosave.
let mixedTransaction=null;
function clearMixedTransaction(message=""){
  mixedTransaction=null;
  $("mixed-transaction-apply").disabled=true;
  $("mixed-transaction-result").value="";
  $("mixed-transaction-status").textContent=message;
}
function invalidateMixedTransaction(){
  if(mixedTransaction)clearMixedTransaction("設計操作により候補を破棄しました。再検証してください。");
}
$("mixed-transaction-template").onclick=()=>{
  if(!mixedReview)return;
  clearMixedTransaction();
  $("mixed-transaction-input").value=JSON.stringify({version:1,baseDocument:mixedReview.document,edits:[]},null,2);
  $("mixed-transaction-status").textContent="edits のみ編集してください。baseDocument は変更しないでください。";
};
$("mixed-transaction-input").oninput=()=>clearMixedTransaction();
$("mixed-transaction-preview").onclick=()=>{
  clearMixedTransaction();
  try{
    if(!mixedReview||!baseCatalog)throw Error("共通設計を開始してください");
    const input=$("mixed-transaction-input").value;
    if(new TextEncoder().encode(input).length>2000000)throw Error("入力上限2 MB");
    const transaction=JSON.parse(input);
    const next=applyPersistentMixedReviewTransaction(baseCatalog,mixedReview.document,transaction,mixedEditorOptions);
    mixedTransaction={input,next,before:mixedReview,epoch:mixedEpoch,base:baseCatalog};
    $("mixed-transaction-result").value=JSON.stringify(next.document,null,2);
    $("mixed-transaction-status").textContent=transaction.edits.length+" 操作の候補（未反映）、未配線リンク "+next.report.preview.ratlines.length+"。独立DRC未実行・発注不可。";
    $("mixed-transaction-apply").disabled=false;
  }catch(e){clearMixedTransaction("拒否: "+e.message);}
};
$("mixed-transaction-apply").onclick=()=>{
  const pending=mixedTransaction;
  if(!pending)return;
  try{
    if(pending.before!==mixedReview||pending.epoch!==mixedEpoch||pending.base!==baseCatalog||
       pending.input!==$("mixed-transaction-input").value)
      throw Error("設計または編集JSONが変更されました。再検証してください");
    mixedEpoch++;
    showMixedReview(pending.next);
    $("mixed-transaction-status").textContent="一括反映済み。独立製造検証は別途必要です。";
  }catch(e){clearMixedTransaction("拒否: "+e.message);}
};
$("mixed-undo").onclick=()=>restoreMixedHistory("undo");
$("mixed-redo").onclick=()=>restoreMixedHistory("redo");
const mixedNumber=id=>$(id).value.trim()===""?NaN:Number($(id).value);
$("mixed-settings").onclick=()=>mixedEdit(()=>({type:"board-settings",name:$("mixed-name").value.trim(),width:mixedNumber("mixed-board-width"),height:mixedNumber("mixed-board-height")}));
function mixedPlacementFields(){
  const c=mixedReview?.document.project.components.find(c=>c.ref===$("mixed-component").value);
  if(!c)return;
  const p=c[$("mixed-view").value];
  $("mixed-place-x").value=p.x;$("mixed-place-y").value=p.y;$("mixed-rotation").value=String(p.rotation);
}
$("mixed-component").onchange=mixedPlacementFields;
$("mixed-view").onchange=mixedPlacementFields;
const mixedPlacement=()=>({x:mixedNumber("mixed-place-x"),y:mixedNumber("mixed-place-y"),rotation:Number($("mixed-rotation").value)});
$("mixed-reference-import").onclick=async()=>{
  const input=$("mixed-reference-file"),button=$("mixed-reference-import"),file=input.files[0];
  const before=mixedReview,epoch=mixedEpoch,base=baseCatalog;
  if(button.disabled)return;
  button.disabled=true;
  const current=()=>before===mixedReview&&epoch===mixedEpoch&&base===baseCatalog&&file===input.files[0];
  try{
    if(!before||!base||!file||file.size<1||file.size>128*1024)throw Error("共通設計と128 KiB以下の参考形状JSONが必要です");
    const raw=await file.text();
    if(!current())return;
    if(new TextEncoder().encode(raw).length>128*1024)throw Error("入力上限128 KiB");
    const data=JSON.parse(raw),references=Array.isArray(data)?data:[data];
    if(!references.length||references.length>16||references.some(r=>r?.format!=="pcbwb-exact-footprint-reference"||!/^C[1-9][0-9]{0,11}$/.test(r.lcsc)))
      throw Error("独立資料は1〜16部品のC番号付きJSONを指定してください");
    if(!window.confirm(references.map(r=>r.lcsc).join(", ")+" の未配置参考形状をこの共通設計に固定します。出典・実装角度未認証、発注不可。続行しますか？")){
      if(current())mixedStatus("独立資料追加を取消しました。以前の共通設計を保持します。");
      return;
    }
    if(!current())return;
    const next=editPersistentMixedReviewDocument(base,before.document,{type:"add-independent-references",references},mixedEditorOptions);
    mixedEpoch++;
    showMixedReview(next);
    input.value="";
    mixedStatus("独立参考形状 "+references.length+" 件を追加しました。部品種別から選択・配置できます。発注不可。");
  }catch(e){if(current())mixedStatus("独立資料追加拒否（以前の共通設計を保持）："+e.message);}
  finally{button.disabled=false;}
};
$("mixed-local-import").onclick=async()=>{
  const input=$("mixed-local-file"),button=$("mixed-local-import"),file=input.files[0];
  const before=mixedReview,epoch=mixedEpoch,base=baseCatalog;
  if(button.disabled)return;
  button.disabled=true;
  const current=()=>before===mixedReview&&epoch===mixedEpoch&&base===baseCatalog&&file===input.files[0];
  try{
    if(!before||!base||!file||file.size<1||file.size>128*1024)throw Error("共通設計と128 KiB以下の独自部品JSONが必要です");
    const raw=await file.text();if(!current())return;
    if(new TextEncoder().encode(raw).length>128*1024)throw Error("入力上限128 KiB");
    const edit=JSON.parse(raw);
    if(edit?.type!=="add-local-independent-part")throw Error("add-local-independent-part 形式が必要です");
    const next=editPersistentMixedReviewDocument(base,before.document,edit,mixedEditorOptions);
    if(!window.confirm(edit.candidate.lcsc+" の独自部品をこの設計に固定します。出典・製造未認証、発注不可。続行しますか？")){mixedStatus("独自部品追加を取消（以前の共通設計を保持）");return;}
    if(!current())return;
    mixedEpoch++;showMixedReview(next);input.value="";
    mixedStatus("独自部品を追加しました。設計内の参考部品として配置できます。発注不可。");
  }catch(e){if(current())mixedStatus("独自部品追加拒否（以前の共通設計を保持）："+e.message);}
  finally{button.disabled=false;}
};
$("mixed-component-add").onclick=()=>mixedEdit(()=>({type:"add-component",lcsc:$("mixed-part").value,...mixedPlacement()}));
$("mixed-component-place").onclick=()=>mixedEdit(()=>({type:"place",ref:$("mixed-component").value,view:$("mixed-view").value,...mixedPlacement()}));
$("mixed-component-remove").onclick=()=>mixedEdit(()=>({type:"remove-component",ref:$("mixed-component").value}));
const mixedEndpoint=id=>JSON.parse($(id).value);
$("mixed-connect").onclick=()=>mixedEdit(()=>({type:"connect-pins",from:mixedEndpoint("mixed-from"),to:mixedEndpoint("mixed-to"),waypoints:[]}));
$("mixed-label").onclick=()=>mixedEdit(()=>({type:"set-schematic-label",...mixedEndpoint("mixed-from"),name:$("mixed-net-name").value.trim()}));
$("mixed-unlabel").onclick=()=>mixedEdit(()=>({type:"remove-schematic-label",...mixedEndpoint("mixed-from")}));
$("mixed-disconnect").onclick=()=>mixedEdit(()=>({type:"disconnect-schematic-pin",...mixedEndpoint("mixed-from")}));
$("mixed-add").onclick=()=>mixedEdit(()=>({type:"add-route",from:JSON.parse($("mixed-from").value),to:JSON.parse($("mixed-to").value),layer:$("mixed-layer").value,width:mixedNumber("mixed-width")}));
$("mixed-remove").onclick=()=>mixedEdit(()=>({type:"remove-route",id:$("mixed-route").value}));
$("mixed-waypoint").onclick=()=>mixedEdit(()=>({type:"append-waypoint",id:$("mixed-route").value,point:{x:mixedNumber("mixed-x"),y:mixedNumber("mixed-y")}}));
$("mixed-pop").onclick=()=>mixedEdit(()=>({type:"remove-last-waypoint",id:$("mixed-route").value}));
function mixedZoneEdit(type){
  mixedEdit(()=>{
    if(type==="remove-zone")return {type,id:$("mixed-zone-id").value};
    const bounds=Object.fromEntries(["xMin","yMin","xMax","yMax"].map(k=>[k,mixedNumber("mixed-zone-"+k)]));
    return {type,...(type==="update-zone"?{id:$("mixed-zone-id").value}:{}),net:$("mixed-zone-net").value,layer:$("mixed-zone-layer").value,clearance:mixedNumber("mixed-zone-clearance"),bounds};
  });
}
$("mixed-zone-id").onchange=()=>{
  const z=mixedReview?.document.project.zones?.find(z=>z.id===$("mixed-zone-id").value);
  if(!z)return;
  $("mixed-zone-net").value=z.net;$("mixed-zone-layer").value=z.layer;$("mixed-zone-clearance").value=z.clearance;
  for(const k of ["xMin","yMin","xMax","yMax"])$("mixed-zone-"+k).value=z.bounds[k];
};
$("mixed-zone-add").onclick=()=>mixedZoneEdit("add-zone");
$("mixed-zone-update").onclick=()=>mixedZoneEdit("update-zone");
$("mixed-zone-remove").onclick=()=>mixedZoneEdit("remove-zone");
// The trace-only graph remains intact. Only a fresh, accepted response from
// the authenticated fill/DRC service suppresses its display; never persist this.
function showMixedConnectivity(verified=false){
  const zoned=Boolean(mixedReview?.document.project.zones?.length);
  const count=mixedReview?.report.preview.ratlines.length??0;
  const confirmed=zoned&&verified;
  $("mixed-preview").querySelectorAll("[data-mixed-ratline]").forEach(e=>{
    if(confirmed)e.setAttribute("display","none");
    else e.removeAttribute("display");
  });
  $("mixed-connectivity-status").textContent=!zoned?"":confirmed
    ? "充填後の独立DRC：未接続 0（サービス検証済み）。配線のみの未配線リンク "+count+" 件を非表示。発注不可。"
    : "配線のみの未配線リンク "+count+" 件。充填後の接続は未検証。";
}
function clearMixedFill(message=""){
  mixedFillRequest++;
  mixedFillRows=[];
  $("mixed-preview").querySelectorAll("[data-mixed-filled-zone]").forEach(e=>e.remove());
  $("mixed-fill-status").textContent=message;
  showMixedConnectivity();
}
function drawMixedFill(){
  const view=$("mixed-preview"),board=view.querySelector("[data-mixed-board]");
  view.querySelectorAll("[data-mixed-filled-zone]").forEach(e=>e.remove());
  if(!board)return;
  for(const z of mixedFillRows){
    if(z.layer!==$("mixed-fill-layer").value)continue;
    const e=document.createElementNS("http://www.w3.org/2000/svg","path");
    for(const [k,v] of Object.entries({d:zoneContourPath(z.contours),fill:z.layer==="top"?"#f19a54":"#72a8ef",
      "fill-rule":"evenodd","fill-opacity":.38,"pointer-events":"none","data-mixed-filled-zone":z.id,"data-layer":z.layer}))
      e.setAttribute(k,String(v));
    board.after(e);
  }
}
async function readMixedFillJson(response,max,current){
  if(!current()){await response.body?.cancel();throw Error("設計変更");}
  if(!response.headers.get("content-type")?.includes("application/json")){await response.body?.cancel();throw Error("銅箔充填サービス未接続（静的Pages単体では利用不可）");}
  const declared=response.headers.get("Content-Length");
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max)){await response.body?.cancel();throw Error("応答サイズ不正");}
  if(!response.body)throw Error("応答がありません");
  const reader=response.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let size=0,body="";
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(!current()){if(!done)await reader.cancel();throw Error("設計変更");}
      if(done)break;
      size+=value.byteLength;
      if(size>max){await reader.cancel();throw Error("応答が大きすぎます");}
      body+=decoder.decode(value,{stream:true});
    }
    body+=decoder.decode();
  }catch(e){await reader.cancel().catch(()=>{});throw e;}
  finally{reader.releaseLock();}
  const data=JSON.parse(body);
  if(!response.ok)throw Error(typeof data?.error==="string"?data.error.slice(0,300):"HTTP "+response.status);
  return data;
}
async function runMixedFill(){
  if(mixedFillBusy)return;
  clearMixedFill();
  const token=mixedFillRequest,before=mixedReview,epoch=mixedEpoch,base=baseCatalog;
  const current=()=>token===mixedFillRequest&&before===mixedReview&&epoch===mixedEpoch&&base===baseCatalog;
  const status=$("mixed-fill-status"),button=$("mixed-fill-run");
  mixedFillBusy=true;button.disabled=true;
  try{
    if(!before?.document.project.zones?.length||!base||!globalThis.crypto?.subtle)
      throw Error("ゾーン付き共通設計とHTTPSまたはlocalhostが必要です");
    checkCommonZoneConnectivityCandidate(before.document.project.zones,before.report.preview.ratlines);
    const doc=before.document,localEvidence=mixedHasLocal(doc);
    if(localEvidence&&!window.confirm("独自部品資料は真正性・型番未確認です。同一オリジンの銅箔充填サービスに設計と資料を送信しますか？")){
      status.textContent="送信を取り消しました";return;
    }
    const bytes=new TextEncoder().encode(JSON.stringify({document:doc,localEvidence}));
    if(bytes.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
    if(!current())return;
    const endpoint=new URL("/api/common-zone-preview",location.origin),opts={cache:"no-store",redirect:"error",credentials:"same-origin"};
    status.textContent="銅箔充填サービスを確認中…";
    const info=await readMixedFillJson(await fetch(endpoint,opts),8192,current);
    if(!current())return;
    if(info?.service!=="pcbwb-common-zone-preview-v1"||info.orderReady!==false||info.copperLayers!==2||info.previewOnly!==true||info.localEvidenceOptIn!==true)
      throw Error("未対応の銅箔充填サービス");
    status.textContent="KiCad銅箔充填・独立DRC中…";
    const data=await readMixedFillJson(await fetch(endpoint,{...opts,method:"POST",headers:{"Content-Type":"application/json"},body:bytes}),PREVIEW_LIMIT,current);
    if(!current())return;
    mixedFillRows=inspectCommonZonePreview(data,doc,hash,localEvidence);
    drawMixedFill();
    showMixedConnectivity(true);
    status.textContent=mixedFillRows.length+" 件の充填形状（表示専用・発注不可）";
  }catch(e){if(current()){mixedFillRows=[];drawMixedFill();showMixedConnectivity();status.textContent="充填不可: "+e.message;}}
  finally{
    if(!current()&&token===mixedFillRequest)status.textContent="設計操作により以前の充填結果を破棄しました";
    mixedFillBusy=false;button.disabled=false;
  }
}
$("mixed-fill-run").onclick=runMixedFill;
$("mixed-fill-clear").onclick=()=>clearMixedFill("充填表示を破棄しました");
$("mixed-fill-layer").onchange=drawMixedFill;

$("mixed-save").onclick=()=>{
  try{
    const next=openPersistentMixedReviewDocument(baseCatalog,mixedReview?.document,mixedEditorOptions);
    downloadSavedReviewText("DO_NOT_ORDER-mixed-workspace.json",JSON.stringify(next.document));
  }catch(e){mixedStatus("保存拒否："+e.message);}
};
$("mixed-netlist").onclick=()=>{
  try{
    const netlist=exportPersistentMixedLogicalNetlist(baseCatalog,mixedReview?.document);
    const raw=JSON.stringify(netlist,null,2);
    if(new TextEncoder().encode(raw).length>2000000)throw Error("出力上限2 MB");
    downloadSavedReviewText("DO_NOT_ORDER-common-logical-netlist.json",raw);
    mixedStatus("論理ネットリスト保存：部品 "+netlist.components.length+"、ネット "+netlist.nets.length+"。配置・銅箔・参考形状資料は含みません。");
  }catch(e){mixedStatus("出力拒否："+e.message);}
};
$("mixed-logical-bundle").onclick=()=>{
  try{
    const bundle=exportPersistentMixedLogicalBundle(baseCatalog,mixedReview?.document,mixedEditorOptions);
    const raw=JSON.stringify(bundle,null,2);
    if(new TextEncoder().encode(raw).length>2000000)throw Error("出力上限2 MB");
    downloadSavedReviewText("DO_NOT_ORDER-common-logical-bundle.json",raw);
    mixedStatus("参考形状付き論理保存：部品 "+bundle.netlist.components.length+"、資料 "+bundle.evidence.length+"。配置・銅箔は含みません。");
  }catch(e){mixedStatus("出力拒否："+e.message);}
};
$("mixed-board").onclick=()=>{
  try{
    const local=mixedHasLocal(mixedReview?.document);
    if(mixedReview?.document.project.zones?.length)throw Error("ゾーン付き基板はJSON保存後に専用CLIで充填してください");
    const next=openPersistentMixedReviewDocument(baseCatalog,mixedReview?.document,{includeSingleMountBoard:true,...(local?mixedEditorOptions:{})});
    if(typeof next.report.board!=="string"||!next.report.board)throw Error("参考KiCad出力には対応部品の配置が必要です");
    downloadSavedReviewText(local?"DO_NOT_ORDER-local-evidence-workspace.kicad_pcb":"DO_NOT_ORDER-mixed-workspace.kicad_pcb",next.report.board);
    mixedStatus("参考KiCad保存 · 未配線リンク "+next.report.preview.ratlines.length+" · 独立DRC未実行・発注不可"+(local?" · 独自部品の資料・型番未検証":""));
  }catch(e){mixedStatus("出力拒否："+e.message);}
};


// Detached route candidates never replace a document until an explicit adoption.
function discardMixedAuto(){
  mixedAutoCandidate=null;
  $("mixed-auto-adopt").disabled=$("mixed-auto-discard").disabled=true;
  $("mixed-preview").querySelector("[data-mixed-auto-preview]")?.remove();
  $("mixed-auto-status").textContent="";
}
function validateMixedAutoCandidate(base,source,sourceHash,reply){
  const reject=()=>{throw Error("自動配線候補が元の設計と一致しません")};
  const equal=(a,b)=>{
    if(a===b)return true;
    if(!a||!b||typeof a!=="object"||typeof b!=="object"||Array.isArray(a)!==Array.isArray(b))return false;
    const keys=Object.keys(a);
    return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&equal(a[k],b[k]));
  };
  const before=source.project.routes,after=reply?.candidate?.project?.routes,count=reply?.addedRoutes;
  if(reply?.format!=="pcbwb-mixed-route-candidate"||reply.version!==1||
     reply.sourceSha256!==sourceHash||reply.independentDrc!==false||reply.orderReady!==false||
     !Array.isArray(after)||!Number.isInteger(count)||count<1||count>8||after.length!==before.length+count)reject();
  const forest=mixedRouteForest(source.project);
  if(forest.remaining()!==count)reject();
  // Reconstruct through the same authoritative editor transactions rather than
  // trust any returned component, evidence, route ID or normalized geometry.
  let next={document:source};
  for(const route of after.slice(before.length)){
    if(route?.layer!=="top"||route.width!==.25||
       !Array.isArray(route.waypoints)||route.waypoints.length>100||
       !forest.join(route.net,route.from,route.to))reject();
    next=editPersistentMixedReviewDocument(base,next.document,{type:"add-route",
      from:route.from,to:route.to,layer:route.layer,width:route.width,waypoints:route.waypoints});
  }
  if(forest.remaining()||!equal(next.document,reply.candidate)||next.report.preview.ratlines.length)reject();
  return next;
}
function drawMixedAuto(next,before){
  const view=$("mixed-preview"),g=document.createElementNS("http://www.w3.org/2000/svg","g");
  g.setAttribute("data-mixed-auto-preview","true");g.setAttribute("pointer-events","none");
  const draw=(tag,attrs)=>{
    const e=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
    g.append(e);
  };
  const pads=next.report.preview.pads;
  for(const r of next.document.project.routes.slice(before.document.project.routes.length)){
    const pad=p=>pads.find(q=>q.ref===p.ref&&q.pin===p.pin);
    const points=[pad(r.from),...r.waypoints,pad(r.to)];
    let layer=r.layer;
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i];
      draw("line",{x1:a.x,y1:-a.y,x2:b.x,y2:-b.y,stroke:layer==="top"?"#7ef2a4":"#9ccaff",
        "stroke-width":r.width,"stroke-dasharray":".65 .3","stroke-linecap":"round","data-mixed-auto-segment":"true"});
      if(b.via){
        draw("circle",{cx:b.x,cy:-b.y,r:b.via.diameter/2,fill:"none",stroke:"#7ef2a4","stroke-width":.15});
        layer=layer==="top"?"bottom":"top";
      }
    }
  }
  view.append(g);
}
async function runMixedAuto(){
  if(mixedAutoBusy)return;
  discardMixedAuto();
  const before=mixedReview,epoch=mixedEpoch,base=baseCatalog;
  const current=()=>before===mixedReview&&epoch===mixedEpoch&&base===baseCatalog;
  const status=$("mixed-auto-status"),button=$("mixed-auto-run");
  mixedAutoBusy=true;button.disabled=true;
  try{
    if(!before||!base||!globalThis.crypto?.subtle)throw Error("有効な共通設計とHTTPSまたはlocalhostが必要です");
    const source=openPersistentMixedReviewDocument(base,before.document).document;
    if(!before.report.preview.ratlines.length)throw Error("未配線リンクがありません");
    const bytes=new TextEncoder().encode(JSON.stringify(source));
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
    if(!current())return;
    const endpoint=new URL("/api/mixed-review-route",location.origin);
    const read=async(response,max)=>{
      if(!response.body)throw Error("応答がありません");
      const reader=response.body.getReader(),chunks=[];let size=0;
      try{
        for(;;){
          const {done,value}=await reader.read();
          if(!current()){if(!done)await reader.cancel();return null;}
          if(done)break;
          size+=value.byteLength;
          if(size>max){await reader.cancel();throw Error("応答サイズ上限を超えました")}
          chunks.push(value);
        }
      }finally{reader.releaseLock()}
      const data=new Uint8Array(size);let offset=0;
      for(const c of chunks){data.set(c,offset);offset+=c.byteLength}
      if(!response.headers.get("content-type")?.includes("application/json"))throw Error("自動配線サービス未接続（静的Pages単体では利用不可）");
      const json=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));
      if(!response.ok)throw Error(typeof json.error==="string"?json.error.slice(0,300):"HTTP "+response.status);
      return json;
    };
    status.textContent="自動配線サービスを確認中…";
    const info=await read(await fetch(endpoint,{cache:"no-store",redirect:"error"}),4096);
    if(!current())return;
    if(info?.service!=="pcbwb-mixed-review-route-v1"||info.orderReady!==false||
       info.independentDrc!==false||info.candidateOnly!==true||info.copperLayers!==2)throw Error("未対応の自動配線サービス");
    status.textContent="自動配線候補を計算中…";
    const reply=await read(await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:bytes,cache:"no-store",redirect:"error"}),4*1024*1024);
    if(!current())return;
    const next=validateMixedAutoCandidate(base,source,hash,reply);
    if(!current())return;
    drawMixedAuto(next,before);
    mixedAutoCandidate={next,current};
    $("mixed-auto-adopt").disabled=$("mixed-auto-discard").disabled=false;
    status.textContent=reply.addedRoutes+" 本の参考配線候補（点線）。未採用・独立DRC未実行・発注不可";
  }catch(e){if(current()){discardMixedAuto();status.textContent="自動配線拒否："+e.message;}}
  finally{
    if(!current())status.textContent="設計変更のため以前の自動配線候補を破棄しました";
    mixedAutoBusy=false;button.disabled=false;
  }
}
$("mixed-auto-run").onclick=runMixedAuto;
$("mixed-auto-discard").onclick=()=>{discardMixedAuto();$("mixed-auto-status").textContent="候補を破棄しました"};
$("mixed-auto-adopt").onclick=()=>{
  const candidate=mixedAutoCandidate;
  if(!candidate?.current()){discardMixedAuto();return;}
  // Preview state is ephemeral; ordinary storage is untouched.
  mixedEpoch++;
  showMixedReview(candidate.next);
  $("mixed-auto-status").textContent="参考配線を採用しました。独立製造検証を実行してください（発注不可）";
};

async function downloadMixedReview(partsReview,commonReview=false,localEvidence=false,zoned=false){
  const submit=$("mixed-fabrication"),partsSubmit=$("mixed-parts-fabrication"),commonSubmit=$("common-fabrication"),localSubmit=$("common-local-fabrication"),zoneSubmit=$("common-zone-fabrication"),message=$("mixed-fabrication-status");
  if(submit.disabled||partsSubmit.disabled||commonSubmit.disabled||localSubmit.disabled||zoneSubmit.disabled)return;
  const epoch=mixedEpoch,before=mixedReview,base=baseCatalog;
  const current=()=>epoch===mixedEpoch&&before===mixedReview&&base===baseCatalog;
  submit.disabled=partsSubmit.disabled=commonSubmit.disabled=localSubmit.disabled=zoneSubmit.disabled=true;message.textContent="参考出力サービスを確認中…";
  try{
    if(!before||!base||!globalThis.crypto?.subtle)throw Error("有効な共通設計とHTTPSまたはlocalhostが必要です");
    if(zoned){
      if(!before.document.project.zones?.length)throw Error("銅箔ゾーンを先に追加してください");
      localEvidence=mixedHasLocal(before.document);
    }else if(before.document.project.zones?.length)throw Error("ゾーン付き基板は銅箔専用の参考ZIPを選択してください");
    const next=openPersistentMixedReviewDocument(base,before.document,zoned?mixedEditorOptions:commonReview?{includeSingleMountBoard:true,...(localEvidence?mixedEditorOptions:{})}:{});
    if(!zoned&&!next.report.board)throw Error(commonReview?"対応部品を先に配置してください":"登録THT部品を先に追加してください");
    if(zoned)checkCommonZoneConnectivityCandidate(next.document.project.zones,next.report.preview.ratlines);
    else if(next.report.preview.ratlines.length)throw Error("未配線リンクを先に解消してください");
    if(!commonReview&&!next.report.preview.pads.some(p=>p.drill===undefined))throw Error("対応するSMDランドが必要です");
    if(localEvidence){
      const used=new Set(next.document.project.components.map(c=>c.lcsc));
      if(!next.document.evidence.some(e=>e.registeredDraft!==true&&used.has(e.candidate.lcsc)))throw Error("配置済みの独自部品が必要です");
      if(!confirm("独自部品の資料・型番・実装適合性は未検証です。発注不可の参考ZIPを生成するため、設計と資料を同一オリジンのサービスに送信しますか？")){message.textContent="送信をキャンセルしました";return;}
    }
    const source=new TextEncoder().encode(JSON.stringify(zoned?{document:next.document,localEvidence}:next.document));
    if(source.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
    const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
    const sourceHash=await sha(source),endpoint=new URL(zoned?"/api/common-zone-plots":localEvidence?"/api/common-local-evidence-review":commonReview?"/api/common-review-fabrication":partsReview?"/api/mixed-review-parts":"/api/mixed-review-fabrication",location.origin);
    if(!current())return;
    const probe=await fetch(endpoint,{cache:"no-store",redirect:"error"});
    if(!probe.ok||!probe.headers.get("content-type")?.includes("application/json"))throw Error("参考出力サービス未接続（GitHub Pages単体では利用不可）");
    const info=zoned?await readMixedFillJson(probe,8192,current):await probe.json();
    if(zoned){
      if(info?.service!=="pcbwb-common-zone-plots-v1"||info.orderReady!==false||info.copperLayers!==2||info.gerberLayers!==6||info.localEvidenceOptIn!==true||info.assemblyVerified!==false||info.manifestFiles!==13)throw Error("未対応の銅箔参考出力サービス");
    }else if(info.service!==(localEvidence?"pcbwb-common-local-evidence-review-v1":commonReview?"pcbwb-common-review-fabrication-v1":partsReview?"pcbwb-mixed-review-parts-v1":"pcbwb-mixed-review-fabrication-v1")||info.orderReady!==false||info.independentDrc!==true||
       info.gerberLayers!==6||info.assemblyVerified!==false||(localEvidence&&(info.sourceAuthenticityVerified!==false||info.partIdentityVerified!==false))||(partsReview&&(info.partsReview!==true||info.manifestFiles!==14)))throw Error("未対応の参考出力サービス");
    if(!current())return;
    message.textContent=(zoned?"銅箔再充填・":"")+"独立DRC・主要6 Gerber・ドリル"+(partsReview?"・部品配置基準点":"")+"照合中…";
    const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:source,cache:"no-store",redirect:"error"});
    if(!current()){await response.body?.cancel();return;}
    const max=32*1024*1024,declared=response.headers.get("Content-Length");
    if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max))throw Error("レスポンスサイズが不正です");
    if(!response.body)throw Error("レスポンスがありません");
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{
      for(;;){
        const {done,value}=await reader.read();
        if(!current()){if(!done)await reader.cancel();return;}
        if(done)break;
        size+=value.byteLength;
        if(size>max){await reader.cancel();throw Error("レスポンスが大きすぎます")}
        chunks.push(value);
      }
    }finally{reader.releaseLock()}
    const bytes=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
    if(!response.ok){
      const error=response.headers.get("content-type")?.includes("application/json")&&size<=4096?JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)).error:null;
      throw Error(error||("HTTP "+response.status));
    }
    if(!response.headers.get("content-type")?.startsWith("application/zip")||response.headers.get("X-PCBWB-Source-SHA256")!==sourceHash||
       size<4||bytes[0]!==80||bytes[1]!==75||bytes[2]!==3||bytes[3]!==4||
       response.headers.get("X-PCBWB-Bundle-SHA256")!==await sha(bytes))throw Error("参考ZIPの送信内容照合に失敗しました");
    if(!current())return;
    const verifier=await import("./browser-independent-review-project.js");
    const summary=await (zoned?verifier.hostedCommonZonePlotSummary(bytes,source):localEvidence?verifier.hostedCommonLocalReviewSummary(bytes,source):commonReview?verifier.hostedCommonReviewSummary(bytes,source):verifier.hostedMixedReviewSummary(bytes,source,partsReview));
    if(!current())return;
    const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"})),a=el("a",null,document.body);
    a.href=url;a.download=zoned?"PCBWB-COMMON-ZONED-DO-NOT-ORDER.zip":localEvidence?"PCBWB-LOCAL-EVIDENCE-REVIEW-DO-NOT-ORDER.zip":commonReview?"PCBWB-COMMON-REVIEW-DO-NOT-ORDER.zip":partsReview?"PCBWB-MIXED-PARTS-REVIEW-DO-NOT-ORDER.zip":"PCBWB-MIXED-REVIEW-DO-NOT-ORDER.zip";a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    if(zoned){message.textContent="銅箔参考ZIP取得（発注不可） · ゾーン "+summary.zoneCount+" 件 · 警告 "+summary.findings+" 件 · エラー 0 / 未接続 0 · シルク・BOM/CPL未対応"+(localEvidence?" · 独自部品の資料真正性・型番未検証":"");return;}
    message.textContent="独立照合済み参考ZIP取得（発注不可） · 警告 "+summary.findings+" 件 · エラー 0 / 未接続 0 · 部品穴 "+summary.componentHoles+" / ビア穴 "+summary.viaHoles+(partsReview?" · 参考部品 "+summary.partsCount+" 件（実装中心・実装角未検証）":"")+" · シルク・実発注用BOM/CPL未対応"+(localEvidence?" · 独自部品 "+summary.localPartIds.join(", ")+"：資料真正性・型番未検証":"");
  }catch(e){if(current())message.textContent="取得不可: "+e.message}
  finally{if(!current())message.textContent="設計変更のため以前の出力結果を破棄しました";submit.disabled=partsSubmit.disabled=commonSubmit.disabled=localSubmit.disabled=zoneSubmit.disabled=false}
}
$("mixed-fabrication").onclick=()=>downloadMixedReview(false);
$("mixed-parts-fabrication").onclick=()=>downloadMixedReview(true);

$("common-fabrication").onclick=()=>downloadMixedReview(true,true);
$("common-local-fabrication").onclick=()=>downloadMixedReview(true,true,true);
$("common-zone-fabrication").onclick=()=>downloadMixedReview(false,true,false,true);

let fourLayerDraft=null,fourLayerEpoch=0;
const fourLayerOutputIds=["four-layer-map-export","four-layer-bundle-export","four-layer-board-export","four-layer-rules-export"];
function clearFourLayerPanel(){
  fourLayerEpoch++;fourLayerDraft=null;
  $("four-layer-rows").replaceChildren();
  $("four-layer-status").textContent="";
  $("four-layer-view-select").value="all";
  refreshFourLayerView();
  for(const id of fourLayerOutputIds)$(id).disabled=true;
}
function fourLayerCurrent(d){
  return d&&d===fourLayerDraft&&recoveryRaw===null&&d.before===workspaceSnapshot()&&d.base===baseCatalog&&d.fp===baseFootprints;
}
function refreshFourLayerView(){
  const d=fourLayerDraft,select=$("four-layer-view-select"),svg=$("four-layer-view"),status=$("four-layer-view-status");
  const valid=Boolean(fourLayerCurrent(d)&&d.geometry);
  select.disabled=!valid;
  svg.toggleAttribute("hidden",!valid);
  svg.style.display=valid?"":"none";
  status.textContent="";
  if(!valid){drawFourLayerPreview(svg,null,null);return}
  const view=fourLayerView(d.geometry,select.value);
  drawFourLayerPreview(svg,d.g,view);
  status.textContent=view.segmentCount+" 配線区間 / "+view.viaCount+" 貫通ビア · 参考形状";
}
$("four-layer-view-select").onchange=refreshFourLayerView;
function updateFourLayerOutputs(){
  const d=fourLayerDraft,message=$("four-layer-status");
  for(const id of fourLayerOutputIds)$(id).disabled=true;
  if(!fourLayerCurrent(d))return;
  try{
    const {map,geometry}=makeFourLayerMap(d.g.project,d.g.paths,d.rows,d.hash);
    d.map=map;d.geometry=geometry;
    for(const id of fourLayerOutputIds)$(id).disabled=false;
    message.textContent=(d.detached?"独立ワークスペース: "+d.g.project.name+" · ":"")+geometry.innerSegments+" 内部層配線区間 · 参考形状のみ、製造不可";
  }catch(e){d.map=null;d.geometry=null;message.textContent="層指定を確認: "+e.message}
  refreshFourLayerView();
}
function renderFourLayerRows(d){
  const body=$("four-layer-rows");body.replaceChildren();
  for(const row of d.rows){
    const route=d.g.project.routes.find(t=>t.id===row.id);
    const vias=route.waypoints.filter(w=>w.via!==undefined);
    const group=el("fieldset",null,body);
    el("legend",row.id+" / "+route.net,group);
    for(let i=0;i<vias.length;i++){
      const v=vias[i],label=el("label","ビア "+(i+1)+" ("+v.x+", "+v.y+" mm) の次の層",group);
      const select=el("select",null,label);
      select.setAttribute("aria-label",row.id+" via "+(i+1)+" destination");
      for(const [index,name] of fourLayerNames.entries())option(select,name,["F.Cu / 表面","In1.Cu / 内部1","In2.Cu / 内部2","B.Cu / 裏面"][index]);
      select.value=row.toLayers[i];
      select.onchange=()=>{if(fourLayerCurrent(d)){row.toLayers[i]=select.value;updateFourLayerOutputs()}};
    }
  }
  updateFourLayerOutputs();
}
async function prepareFourLayer(load,detached=false){
  clearFourLayerPanel();
  const epoch=fourLayerEpoch,message=$("four-layer-status");
  if(!project||!baseCatalog||recoveryRaw!==null){message.textContent="有効な設計を開いてください";return}
  const before=workspaceSnapshot(),base=baseCatalog,fp=baseFootprints;
  const current=()=>epoch===fourLayerEpoch&&before===workspaceSnapshot()&&base===baseCatalog&&fp===baseFootprints&&recoveryRaw===null;
  try{
    let doc=JSON.parse(before),imported,bundle;
    if(load){
      const file=$(detached?"four-layer-bundle-import":"four-layer-import").files[0];
      if(!file||file.size>4*1024*1024)throw Error("4 MiB以下のJSONを選択してください");
      imported=JSON.parse(await file.text());
      if(detached){bundle=imported;doc=bundle?.workspace;if(!doc)throw Error("4層ワークスペースが必要です")}
    }
    const importer=doc.format==="pcbwb-draft-workspace"?(await import("./browser-reviewed-part-import.js")).importReviewedPart:null;
    const [hash,catalogHash,footprintsHash]=await Promise.all([doc,base,fp??null].map(v=>fourLayerWorkspaceHash(v)));
    if(!current())return;
    if(detached)imported=inspectFourLayerBundle(bundle,hash,catalogHash,footprintsHash).routeMap;
    const g=savedWorkspaceReviewGeometry(base,doc,fp,importer);
    if(!g.vias)throw Error("通常の設計で貫通ビア付き配線を先に作成してください");
    const rows=initialFourLayerRows(g.project);
    if(load){
      remapFourLayerPaths(g.project,g.paths,imported,hash);
      const claims=new Map(imported.routes.map(r=>[r.id,r.toLayers]));
      for(const row of rows)row.toLayers=[...claims.get(row.id)];
    }
    fourLayerDraft={before,base,fp,g,hash,rows,doc,catalogHash,footprintsHash,detached};
    renderFourLayerRows(fourLayerDraft);
  }catch(e){if(current())message.textContent="層指定を開始できません: "+e.message}
}
$("four-layer-start").onclick=()=>prepareFourLayer(false);
$("four-layer-load").onclick=()=>prepareFourLayer(true);
$("four-layer-import").onchange=clearFourLayerPanel;
$("four-layer-bundle-import").onchange=clearFourLayerPanel;
$("four-layer-bundle-load").onclick=()=>prepareFourLayer(true,true);
for(const [id,name,produce] of [
  ["four-layer-map-export","route-map.json",d=>JSON.stringify(d.map,null,2)+"\n"],
  ["four-layer-bundle-export","pcb-workbench-four-layer-workspace.json",d=>JSON.stringify(makeFourLayerBundle(d.doc,d.map,d.hash,d.catalogHash,d.footprintsHash),null,2)+"\n"],
  ["four-layer-board-export","reference-4layer.kicad_pcb",d=>serializeReferenceBoard(d.g.project,d.g.parts,d.geometry,undefined,4)],
  ["four-layer-rules-export","reference-4layer.kicad_dru",()=>referenceReviewRules]
]){
  $(id).onclick=()=>{
    const d=fourLayerDraft;
    if(!fourLayerCurrent(d)||!d.map||!d.geometry)return;
    try{
      const source=produce(d);
      if(new TextEncoder().encode(source).length>4*1024*1024)throw Error("出力は4 MiB以下にしてください");
      downloadSavedReviewText(name,source);
    }catch(e){$("four-layer-status").textContent="出力拒否: "+e.message}
  };
}

// Share the same strict settings validator as the CLI, never modify the saved project.
function savedReviewSettings(){
  if(!$("saved-review-custom-margins").checked)return undefined;
  return normalizeReferenceMaskPaste({
    maskExpansionMm:$("saved-review-mask-margin").valueAsNumber,
    pasteExpansionMm:$("saved-review-paste-margin").valueAsNumber
  });
}
function refreshSavedReviewSettings(){
  $("saved-review-margin-fields").disabled=!$("saved-review-custom-margins").checked;
  clearSavedDrc(); // invalidate an in-flight download as well as stale status
}
for(const id of ["saved-review-custom-margins","saved-review-mask-margin","saved-review-paste-margin"])
  $(id).oninput=refreshSavedReviewSettings;
$("saved-review-margin-fields").disabled=!$("saved-review-custom-margins").checked;
$("saved-review-settings-export").onclick=()=>{
  const message=$("saved-review-export-status");
  try{
    const settings=savedReviewSettings();
    if(!settings)throw Error("開口マージンを有効にしてください");
    downloadSavedReviewText("reference-mask-paste-settings.json",JSON.stringify(settings,null,2)+"\n");
    message.textContent="開口設定を保存しました（実験用・製造不可）";
  }catch(err){message.textContent="出力拒否: "+err.message}
};
for(const [id,field,name] of [
  ["assembly-review-bom","bom","REVIEW_ONLY-parts.csv"],
  ["assembly-review-placement","placement","REVIEW_ONLY-placement.csv"]
]){
  $(id).onclick=async()=>{
    const message=$("assembly-review-status"),submit=$(id);
    if(submit.disabled||!project||!baseCatalog||!catalog||recoveryRaw!==null)return;
    const epoch=savedDrcEpoch,before=workspaceSnapshot(),base=baseCatalog,active=catalog;
    const current=()=>epoch===savedDrcEpoch&&before===workspaceSnapshot()&&base===baseCatalog&&active===catalog&&recoveryRaw===null;
    submit.disabled=true;
    try{
      const revision=await referenceRevision({workspace:JSON.parse(before),catalog:active});
      if(!current())return;
      const tables=assemblyReviewTables(project,active,revision);
      downloadSavedReviewText(name,tables[field]);
      message.textContent=tables.count+" 部品 · 確認用のみ、発注不可";
    }catch(err){if(current())message.textContent="出力拒否: "+err.message}
    finally{submit.disabled=false}
  };
}
$("saved-review-rules-export").onclick=()=>downloadSavedReviewText("reference.kicad_dru",referenceReviewRules);
$("saved-review-board-export").onclick=async()=>{
  const message=$("saved-review-export-status"),submit=$("saved-review-board-export");
  if(submit.disabled)return;
  if(!project||!baseCatalog||recoveryRaw!==null){message.textContent="有効な設計を開いてください";return;}
  const epoch=savedDrcEpoch,before=workspaceSnapshot(),base=baseCatalog,fp=baseFootprints;
  submit.disabled=true;
  try{
    const doc=JSON.parse(before);
    const importer=doc.format==="pcbwb-draft-workspace"?(await import("./browser-reviewed-part-import.js")).importReviewedPart:null;
    if(epoch!==savedDrcEpoch||before!==workspaceSnapshot()||base!==baseCatalog||fp!==baseFootprints||recoveryRaw!==null)return;
    const settings=savedReviewSettings();
    const review=savedWorkspaceReviewBoard(base,doc,fp,importer,settings);
    if(epoch!==savedDrcEpoch||before!==workspaceSnapshot()||base!==baseCatalog||fp!==baseFootprints||recoveryRaw!==null)return;
    if(new TextEncoder().encode(review.source).length>4*1024*1024)throw Error("参考基板は4 MiB以下にしてください");
    downloadSavedReviewText("reference.kicad_pcb",review.source);
    message.textContent=review.routes+" 配線 / "+review.segments+" 区間 / "+review.vias+" ビア · "+(settings?"開口設定付き · ":"")+"参考形状のみ、製造不可";
  }catch(err){if(epoch===savedDrcEpoch)message.textContent="出力拒否: "+err.message}
  finally{submit.disabled=false}
};
$("independent-review-project-export").onclick=async()=>{
  const message=$("saved-review-export-status"),submit=$("independent-review-project-export");
  if(submit.disabled)return;
  if(!project||!baseCatalog||recoveryRaw!==null){message.textContent="有効な設計を開いてください";return;}
  const epoch=savedDrcEpoch,before=workspaceSnapshot(),base=baseCatalog,fp=baseFootprints;
  const current=()=>epoch===savedDrcEpoch&&before===workspaceSnapshot()&&base===baseCatalog&&fp===baseFootprints&&recoveryRaw===null;
  submit.disabled=true;
  try{
    if(savedReviewSettings())throw Error("開口設定を解除してください");
    const doc=JSON.parse(before);
    const [{browserIndependentReviewZip},importer]=await Promise.all([
      import("./browser-independent-review-project.js"),
      doc.format==="pcbwb-draft-workspace"?import("./browser-reviewed-part-import.js").then(m=>m.importReviewedPart):null
    ]);
    if(!current())return;
    const result=await browserIndependentReviewZip(base,doc,fp,importer);
    if(!current())return;
    const url=URL.createObjectURL(new Blob([result.bytes],{type:"application/zip"})),a=el("a",null,document.body);
    a.href=url;a.download="PCBWB-INDEPENDENT-PROJECT-UNVERIFIED-DO-NOT-ORDER.zip";a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    message.textContent=result.manifest.covered.length+" 配置部品に独立ライブラリ · "+result.manifest.uncovered.length+" 未収録 · KiCad再保存・DRC未実行、製造不可";
  }catch(err){if(current())message.textContent="出力拒否: "+err.message}
  finally{submit.disabled=false}
};
$("saved-drc-run").onclick=async()=>{
  const message=$("saved-drc-status"),submit=$("saved-drc-run");
  if(submit.disabled)return;
  clearSavedDrc();
  if(!project||!baseCatalog||recoveryRaw!==null){message.textContent="有効な設計を開いてください";return}
  const epoch=savedDrcEpoch,before=workspaceSnapshot(),base=baseCatalog,fp=baseFootprints;
  const current=()=>epoch===savedDrcEpoch&&before===workspaceSnapshot()&&base===baseCatalog&&fp===baseFootprints&&recoveryRaw===null;
  submit.disabled=true;message.textContent="独立DRCサービスを確認中…";
  try{
    const doc=JSON.parse(before),settings=savedReviewSettings();
    const source=JSON.stringify({workspace:doc,...(settings?{settings}:{})});
    if(new TextEncoder().encode(source).length>2000000)throw Error("送信JSONは2 MB以下にしてください");
    const endpoint=new URL("/api/reference-drc",location.origin);
    const probe=await fetch(endpoint,{cache:"no-store",redirect:"error"});
    if(!probe.ok||!probe.headers.get("content-type")?.includes("application/json"))throw Error("独立DRCサービス未接続（GitHub Pages単体では利用不可）");
    const info=await probe.json();
    if(info.service!=="pcbwb-reference-drc-v1"||info.orderReady!==false)throw Error("未対応の独立DRCサービス");
    if(!current())return;
    message.textContent="独立KiCad DRC実行中…";
    const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:source,cache:"no-store",redirect:"error"});
    if(!response.headers.get("content-type")?.includes("application/json"))throw Error("不正なDRCレスポンス");
    const max=4*1024*1024,declared=response.headers.get("Content-Length");
    if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max))throw Error("DRCレポートのサイズが不正です");
    if(!response.body)throw Error("DRCレポートがありません");
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{
      for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error("DRCレポートが大きすぎます")}chunks.push(value)}
    }finally{reader.releaseLock()}
    const bytes=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
    const parsed=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    if(!response.ok)throw Error(parsed.error||("HTTP "+response.status));
    const importer=doc.format==="pcbwb-draft-workspace"?(await import("./browser-reviewed-part-import.js")).importReviewedPart:null;
    const result=await inspectSavedWorkspaceDrc(base,doc,parsed,globalThis.crypto,fp,importer,settings);
    if(!current())return;
    renderReferenceDrc(result,"saved");
    if(settings)message.textContent+=" · 指定開口との照合 (mask "+settings.maskExpansionMm+" mm / paste "+settings.pasteExpansionMm+" mm)";
  }catch(err){if(current())message.textContent="検証失敗: "+err.message}
  finally{submit.disabled=false}
};
async function fetchHostedReviewZip(independent=false,apertures=false,viaDrills=false,anchors=false,combined=false,copperOutline=false,silkscreen=false){
  const message=$(independent?"saved-review-export-status":"saved-drc-status"),submit=$(silkscreen?"independent-review-silkscreen-hosted":copperOutline?"independent-review-copper-outline-hosted":combined?"independent-review-combined-hosted":anchors?"independent-review-anchors-hosted":viaDrills?"independent-review-via-drills-hosted":apertures?"independent-review-apertures-hosted":independent?"independent-review-project-hosted":"saved-plots-run");
  if(submit.disabled)return;
  clearSavedDrc();
  if(!project||!baseCatalog||recoveryRaw!==null){message.textContent="有効な設計を開いてください";return}
  const epoch=savedDrcEpoch,before=workspaceSnapshot(),base=baseCatalog,fp=baseFootprints;
  const current=()=>epoch===savedDrcEpoch&&before===workspaceSnapshot()&&base===baseCatalog&&fp===baseFootprints&&recoveryRaw===null;
  submit.disabled=true;message.textContent=independent?"独立プロジェクトサービスを確認中…":"参考Gerberサービスを確認中…";
  try{
    if(!globalThis.crypto?.subtle)throw Error("ZIP照合にはHTTPSまたはlocalhostが必要です");
    const sha256=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
    const settings=savedReviewSettings(),doc=JSON.parse(before);
    if(independent&&(settings||doc.format!=="pcbwb-draft-workspace"||!doc.evidence.some(e=>e.preview?.source===INDEPENDENT_PREVIEW_SOURCE)))throw Error("独立資料を選択した設計を開き、開口設定を解除してください");
    if(apertures){
      // The server still validates the complete board and drill geometry. Avoid
      // transmitting a design to an endpoint whose declared scope cannot accept it.
      const hasVias=(doc.project.routes??[]).some(r=>r.waypoints.some(w=>w.via));
      if(combined)viaDrills=hasVias;
      if(viaDrills&&!hasVias)throw Error("ビアのない基板です。マスク／ペーストGerber照合を選択してください");
      if(!viaDrills&&hasVias)throw Error("ビア付き基板です。開口・ビアドリル照合を選択してください");
    }
    const source=new TextEncoder().encode(JSON.stringify({workspace:doc,...(settings?{settings}:{})}));
    if(source.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
    const sourceHash=await sha256(source);
    const endpoint=new URL(silkscreen?"/api/independent-review-silkscreen":copperOutline?"/api/independent-review-copper-outline":combined?"/api/independent-review-combined":anchors?"/api/independent-review-anchors":viaDrills?"/api/independent-review-via-drills":apertures?"/api/independent-review-apertures":independent?"/api/independent-review-project":"/api/reference-plots",location.origin);
    const probe=await fetch(endpoint,{cache:"no-store",redirect:"error"});
    if(!probe.ok||!probe.headers.get("content-type")?.includes("application/json"))throw Error("参考出力サービス未接続（GitHub Pages単体では利用不可）");
    const info=await probe.json();
    if(info.orderReady!==false||(independent?(info.service!==(silkscreen?"pcbwb-independent-review-silkscreen-v1":copperOutline?"pcbwb-independent-review-copper-outline-v1":combined?"pcbwb-independent-review-combined-v1":anchors?"pcbwb-independent-review-anchors-v1":viaDrills?"pcbwb-independent-review-via-drills-v1":apertures?"pcbwb-independent-review-apertures-v1":"pcbwb-independent-review-project-v1")||info.independentDrc!==true||(copperOutline&&info.copperOutlineParity!==true)||(silkscreen&&(info.silkscreenParity!==true||info.silkQualified!==false))||(apertures&&info.apertureParity!==true)||(combined?info.conditionalViaDrillParity!==true:viaDrills&&info.viaDrillParity!==true)||(anchors&&(info.assemblyAnchorAudit!==true||info.assemblyVerified!==false))):(info.service!=="pcbwb-reference-plots-v1"||info.layers!==8)))throw Error("未対応の参考出力サービス");
    if(!current())return;
    message.textContent=silkscreen?"独立DRC・主要8 Gerber・ドリル・配置原点照合中…":copperOutline?"独立DRC・銅箔・外形・開口・ドリル・配置原点照合中…":combined?"独立DRC・開口・ドリル（ビアありの場合）・配置原点一括照合中…":anchors?"独立DRC・配置原点・モデル角照合中…":viaDrills?"独立DRC・開口・ドリル照合中…":apertures?"独立DRC・マスク／ペースト開口照合中…":independent?"独立ライブラリ・KiCad DRC・ZIP照合中…":"独立DRC・8レイヤーGerber出力・再照合中…";
    const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:source,cache:"no-store",redirect:"error"});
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
      const error=response.headers.get("content-type")?.includes("application/json")&&size<=4096?JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)).error:null;
      throw Error(error||("HTTP "+response.status));
    }
    if(!response.headers.get("content-type")?.startsWith("application/zip")||response.headers.get("X-PCBWB-Source-SHA256")!==sourceHash)throw Error("参考ZIPの入力照合に失敗しました");
    const bundleHash=response.headers.get("X-PCBWB-Bundle-SHA256");
    if(!bundleHash||!/^[0-9a-f]{64}$/.test(bundleHash)||size<4||bytes[0]!==80||bytes[1]!==75||bytes[2]!==3||bytes[3]!==4||await sha256(bytes)!==bundleHash)throw Error("参考ZIPの内容が一致しません");
    const summary=independent?await (await import("./browser-independent-review-project.js")).hostedIndependentDrcSummary(bytes,source,apertures,viaDrills,anchors,copperOutline,silkscreen):null;
    if(!current())return;
    const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"})),a=el("a",null,document.body);
    a.href=url;a.download=silkscreen?"PCBWB-INDEPENDENT-SILKSCREEN-DO-NOT-ORDER.zip":copperOutline?"PCBWB-INDEPENDENT-COPPER-OUTLINE-DO-NOT-ORDER.zip":combined?"PCBWB-INDEPENDENT-COMBINED-DO-NOT-ORDER.zip":anchors?"PCBWB-INDEPENDENT-ANCHORS-DO-NOT-ORDER.zip":viaDrills?"PCBWB-INDEPENDENT-VIA-DRILLS-DO-NOT-ORDER.zip":apertures?"PCBWB-INDEPENDENT-APERTURES-DO-NOT-ORDER.zip":independent?"PCBWB-INDEPENDENT-VERIFIED-REVIEW-DO-NOT-ORDER.zip":"PCBWB-REFERENCE-PLOTS-DO-NOT-ORDER.zip";a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    message.textContent=silkscreen?"主要8 Gerber・シルクを含む一括独立照合済み参考ZIP取得（製造不可）":copperOutline?"銅箔・外形を含む一括独立照合済み参考ZIP取得（製造不可）":combined?"一括独立照合済み参考ZIP取得（製造不可）":anchors?"独立DRC・配置原点照合済み参考ZIP取得（製造不可）":viaDrills?"独立DRC・開口・ドリル照合済み参考ZIP取得（製造不可）":apertures?"独立DRC・開口形状照合済み参考ZIP取得（製造不可）":independent?"独立DRC実行済み参考プロジェクトZIP取得（製造不可）":"参考Gerber ZIP取得（8レイヤー・ドリル、サーバー再照合済み、発注不可）";
    if(summary){
      message.textContent+=" · 指摘 "+summary.findings+" 件（エラー "+summary.errors+" / 警告 "+summary.warnings+" / その他 "+summary.other+"、未接続 "+summary.unconnected+"）";
      for(const v of summary.details)message.textContent+=" · "+[v.type,v.severity,v.description,...v.items].filter(Boolean).join(" / ");
      if(summary.findings>summary.details.length)message.textContent+=" · 残りはZIP内のdrc.jsonを確認";
      if(summary.anchors)message.textContent+=" · 配置原点・モデル角 "+summary.anchors.parts+" 部品 · 実装重心・搭載角度未承認（JLCPCB CPLではありません）";
      if(summary.apertures)message.textContent+=" · 表面マスク "+summary.apertures.topMask+" / 裏面マスク "+summary.apertures.bottomMask+" / 表面ペースト "+summary.apertures.topPaste+" 開口 · 工程未承認";
      if(summary.copperOutline)message.textContent+=" · 表面配線 "+summary.copperOutline.topTracks+" / 裏面配線 "+summary.copperOutline.bottomTracks+" · 外形 "+summary.copperOutline.widthMm+" × "+summary.copperOutline.heightMm+" mm";
      if(summary.silkscreen)message.textContent+=" · 表面シルク "+summary.silkscreen.topStrokes+" / 裏面シルク "+summary.silkscreen.bottomStrokes+" 線分 · 印刷工程未承認";
      if(summary.apertures?.viaHoles!==undefined)message.textContent+=" · ビア穴 "+summary.apertures.viaHoles+" 個 · めっき未承認";
    }
  }catch(err){if(current())message.textContent="取得不可: "+err.message}
  finally{submit.disabled=false}
}
$("saved-plots-run").onclick=()=>fetchHostedReviewZip();
$("independent-review-project-hosted").onclick=()=>fetchHostedReviewZip(true);
$("independent-review-apertures-hosted").onclick=()=>fetchHostedReviewZip(true,true);
$("independent-review-via-drills-hosted").onclick=()=>fetchHostedReviewZip(true,true,true);
$("independent-review-anchors-hosted").onclick=()=>fetchHostedReviewZip(true,false,false,true);
$("independent-review-combined-hosted").onclick=()=>fetchHostedReviewZip(true,true,false,true,true);
$("independent-review-copper-outline-hosted").onclick=()=>fetchHostedReviewZip(true,true,false,true,true,true);
$("independent-review-silkscreen-hosted").onclick=()=>fetchHostedReviewZip(true,true,false,true,true,true,true);
$("saved-drc-file").onchange=clearSavedDrc;
$("saved-drc-clear").onclick=clearSavedDrc;
$("saved-drc-form").onsubmit=async e=>{
  e.preventDefault();
  const message=$("saved-drc-status"),submit=$("saved-drc-submit");
  if(submit.disabled)return;
  clearSavedDrc();
  if(!project||!baseCatalog||recoveryRaw!==null){message.textContent="有効な設計を開いてください";return}
  const epoch=savedDrcEpoch,before=workspaceSnapshot(),base=baseCatalog,fp=baseFootprints;
  const file=$("saved-drc-file").files[0];
  submit.disabled=true;message.textContent="照合中…";
  try{
    if(!file||file.size<1||file.size>4*1024*1024)throw Error("JSONは4 MiB以下にしてください");
    const raw=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
    const parsed=JSON.parse(raw),doc=JSON.parse(before);
    const importer=doc.format==="pcbwb-draft-workspace"?(await import("./browser-reviewed-part-import.js")).importReviewedPart:null;
    const settings=savedReviewSettings();
    const result=await inspectSavedWorkspaceDrc(base,doc,parsed,globalThis.crypto,fp,importer,settings);
    if(epoch!==savedDrcEpoch||before!==workspaceSnapshot()||base!==baseCatalog||fp!==baseFootprints||recoveryRaw!==null)return;
    renderReferenceDrc(result,"saved");
    if(settings)message.textContent+=" · 指定開口との照合 (mask "+settings.maskExpansionMm+" mm / paste "+settings.pasteExpansionMm+" mm)";
  }catch(err){if(epoch===savedDrcEpoch)message.textContent="取込拒否: "+err.message}
  finally{submit.disabled=false}
};
$("add-component").onsubmit=e=>{e.preventDefault();action({type:"add-component",lcsc:$("part").value})};
$("add-net").onsubmit=e=>{e.preventDefault();action({type:"add-net",name:$("net-name").value})};
$("export").onclick=()=>{const url=URL.createObjectURL(new Blob([recoveryRaw??JSON.stringify(workspaceDocument(project,evidence),null,2)],{type:"application/json"})),a=el("a",null,document.body);a.href=url;a.download=recoveryRaw!==null?"pcb-workbench-recovery.json":evidence.length?"pcb-workbench-draft-workspace.json":"pcb-workbench-project.json";a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)};
$("export-netlist").onclick=()=>{
  if(!project)return;
  try{
    const data=exportLogicalNetlist(project,catalog);
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"})),a=el("a",null,document.body);
    a.href=url;a.download="pcb-workbench-logical-netlist.json";a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    status("論理ネットリストを保存しました（ERC/DRC・製造未検証）");
  }catch(e){status("ネットリスト保存失敗: "+e.message)}
};
// Historical files are submitted without importing into (or replacing) the
// active editor: their former local IDs may now be in the registered catalog.
$("manufacture").onclick=()=>{
  if(!project||$("manufacture").disabled)return;
  if(recoveryRaw!==null||project.components.some(c=>evidence.some(e=>e.candidate.lcsc===c.lcsc))){$("manufacture-status").textContent="取得不可: ローカル論理設計用部品または未復元データが含まれています";return;}
  return manufactureSnapshot(JSON.stringify(project),false);
};
$("manufacture-workspace-submit").onclick=()=>{
  const file=$("manufacture-workspace-file").files[0];
  if(!file){$("manufacture-status").textContent="取得不可: 保存済みワークスペースJSONを選択してください";return;}
  return manufactureSnapshot(file,true);
};
async function manufactureSnapshot(snapshot,historical){
  const button=$("manufacture"), upload=$("manufacture-workspace-submit"), input=$("manufacture-workspace-file"), report=$("manufacture-status");
  if(button.disabled||upload.disabled)return;
  button.disabled=upload.disabled=input.disabled=true;
  report.textContent="製造サービスを確認中…";
  try{
    if(!globalThis.crypto?.subtle)throw Error("製造ZIPの照合にはHTTPSまたはlocalhostが必要です");
    const sha256=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
    let source;
    if(historical){
      if(!snapshot.size||snapshot.size>2000000)throw Error("ワークスペースJSONは1～2000000バイトにしてください");
      source=new Uint8Array(await snapshot.arrayBuffer());
      if(source.length!==snapshot.size)throw Error("ワークスペースの読込サイズが一致しません");
      const doc=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(source));
      if(doc?.format!=="pcbwb-draft-workspace"||doc.version!==1||!doc.project||!Array.isArray(doc.evidence)||!doc.evidence.length)throw Error("保存済みワークスペース形式が必要です");
    }else source=new TextEncoder().encode(snapshot);
    const sourceHash=await sha256(source);
    const endpoint=new URL("/api/manufacture",location.origin);
    const probe=await fetch(endpoint,{cache:"no-store",redirect:"error"});
    if(!probe.ok||!probe.headers.get("content-type")?.includes("application/json"))throw Error("製造サービス未接続（GitHub Pages単体では利用不可）");
    const info=await probe.json();
    if(info.service!=="pcbwb-manufacturing-v1"||info.orderReady!==false)throw Error("未対応の製造サービス");
    if(historical&&info.qualifiedWorkspace!==true)throw Error("保存済みワークスペース対応の製造サービスが必要です");
    report.textContent=historical?"独立検証中…（保存済み配線・部品の再照合。未適格部品、未完配線、銅箔ゾーンは拒否）":"独立検証中…（登録済み設計）";
    const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:source,cache:"no-store",redirect:"error"});
    if(!response.ok){
      let message="製造検証失敗 (HTTP "+response.status+")";
      if(response.headers.get("content-type")?.includes("application/json"))message=(await response.json()).error||message;
      throw Error(message);
    }
    if(!response.headers.get("content-type")?.startsWith("application/zip"))throw Error("不正な製造レスポンス");
    if(response.headers.get("X-PCBWB-Source-SHA256")!==sourceHash)throw Error("製造元の設計ハッシュが一致しません");
    const bundleHash=response.headers.get("X-PCBWB-Bundle-SHA256");
    if(!bundleHash||!/^[0-9a-f]{64}$/.test(bundleHash))throw Error("製造ZIPの照合情報がありません");
    const maxBytes=34*1024*1024;
    const declared=response.headers.get("Content-Length");
    if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>maxBytes))throw Error("製造ZIPのサイズが不正です");
    if(!response.body)throw Error("製造ZIPがありません");
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{
      for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();throw Error("製造ZIPが大きすぎます")}chunks.push(value)}
    }finally{reader.releaseLock()}
    const bytes=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
    if(size<4||bytes[0]!==80||bytes[1]!==75||bytes[2]!==3||bytes[3]!==4||await sha256(bytes)!==bundleHash)throw Error("製造ZIPの内容が一致しません");
    const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"})),a=el("a",null,document.body);
    a.href=url;a.download="PCBWB-DRAFT-DO-NOT-ORDER.zip";a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    report.textContent="レビュー用ZIP取得（発注不可）"+(historical?"。選択した保存済みワークスペースです。現在の設計は変更していません。":snapshot!==JSON.stringify(project)?"。クリック時点の設計です。現在の編集内容とは異なります。":"");
  }catch(e){report.textContent="取得不可: "+e.message}
  finally{button.disabled=upload.disabled=input.disabled=false}
}
let importEpoch=0;
$("import").onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  const epoch=++importEpoch;
  try{
    if(file.size>2000000)throw Error("JSONが大きすぎます");
    const before=workspaceSnapshot(),revision=workspaceRevision,raw=await file.text();
    if(epoch!==importEpoch)return;
    const data=JSON.parse(raw);
    if(data?.format==="pcbwb-four-layer-workspace")throw Error("4層ワークスペースは4層配線パネルから開いてください（2層への自動変換なし）");
    const logical=data?.format==="pcbwb-logical-netlist";
    const migration=needsRegisteredWorkspaceMigration(baseCatalog,data);
    const next=migration?migrateRegisteredWorkspace(baseCatalog,data,(await import("./browser-reviewed-part-import.js")).importReviewedPart,baseFootprints):
      logical?{project:importLogicalNetlist(data,catalog),catalog,evidence}:await resolveDocument(data);
    if(epoch!==importEpoch)return;
    if(workspaceRevision!==revision||workspaceSnapshot()!==before)throw Error("読込中に設計が変更されました");
    const prompt=migration?"保存済みローカル部品を現在の登録部品に移行します。元ファイルは変更せず、移行後の設計では旧資料を除外します。製造未承認です。現在のプロジェクトを置換しますか？":
      logical?"論理ネットリストから新規設計を作成します。配置は仮のグリッド、配線・銅箔なしです。現在のプロジェクトを置換しますか？":"現在のプロジェクトを置換しますか？";
    if(confirm(prompt)){
      resetZoneEdit();replaceWorkspace(next,migration?"登録部品へ移行しました（製造未承認）":logical?"論理ネットリストを読み込みました（仮配置・配線なし）":"JSONを読み込みました");
    }
  }catch(err){if(epoch===importEpoch)status("読込失敗: "+err.message)}
  finally{if(epoch===importEpoch)e.target.value=""}
};

// Native routing copy is intentionally isolated from legacy two-layer actions.
import {mountNativeRoutePanel} from "./native-route-panel.js";
mountNativeRoutePanel($("four-layer-panel"),()=>{if(!project||!baseCatalog||recoveryRaw!==null)throw Error("設計を先に復元してください");return {project,catalog:baseCatalog,footprints:baseFootprints,evidence}},downloadSavedReviewText);

// Named v2 directory and explicit one-way copy; editing remains in the full side-aware editor.
import {createNativeProjectStore,nativeProjectsKey,createMixedProjectStore,mixedProjectsKey} from "./native-draft-storage.js";
const namedDirectoryStore=createNativeProjectStore(()=>window.localStorage,window.navigator.locks);
function refreshNamedDirectory(){
  const list=$("named-directory"),message=$("named-directory-status");
  list.replaceChildren();
  try{
    const entries=namedDirectoryStore.read();
    for(const entry of entries){
      const row=document.createElement("li"),link=document.createElement("a");
      link.textContent=entry.project.name+" / "+entry.id.slice(0,8)+" / r"+entry.revision;
      link.href="detached-side-editor.html#project="+entry.id;
      link.target="_blank";link.rel="noopener";
      row.append(link);list.append(row);
    }
    message.textContent=entries.length?entries.length+" 件の保存版（リンク先で開いてください）":"保存済み4層プロジェクトはありません。";
  }catch(e){list.replaceChildren();message.textContent="一覧取得不可: "+e.message}
}
$("named-directory-refresh").onclick=refreshNamedDirectory;
window.addEventListener("storage",e=>{if(e.key===nativeProjectsKey||e.key===null)refreshNamedDirectory()});
refreshNamedDirectory();

import {migrateLegacySideProject} from "./detached-side-migration.js";
$("named-directory-copy").onclick=async()=>{
  const button=$("named-directory-copy"),message=$("named-copy-status");
  if(button.disabled)return;
  try{
    if(!project||!baseCatalog||!baseFootprints||recoveryRaw!==null)
      throw Error("設計と登録済み実パッドを先に読み込んでください");
    if(evidence.length)throw Error("ローカル部品付き設計の移行は未対応です");
    // Convert and fully validate an independent snapshot before requesting a write.
    const before=workspaceSnapshot(),next=migrateLegacySideProject(project,baseCatalog,baseFootprints);
    if(!confirm(next.name+" を新しい4層保存版としてコピーしますか？ 元の設計・既存保存版は変更しません。")){
      message.textContent="コピーを中止しました";return;
    }
    button.disabled=true;
    const saved=await namedDirectoryStore.save(window.crypto.randomUUID(),null,next);
    message.textContent="4層プロジェクト保存済み: "+next.name+" / "+saved.id.slice(0,8)+" / r"+saved.revision+
      (before===workspaceSnapshot()?"":"（クリック時点の設計）")+"。一覧から開いてください（製造未承認）";
    refreshNamedDirectory();
  }catch(e){message.textContent="コピー不可: "+e.message}
  finally{button.disabled=false}
};

 // Create a separate named project without replacing the current ordinary workspace.
$("named-new-form").onsubmit=async event=>{
  event.preventDefault();
  const button=$("named-new-submit"),message=$("named-new-status");
  if(button.disabled)return;
  button.disabled=true;
  try{
    if(!baseCatalog||!baseFootprints)throw Error("登録済み部品情報を先に読み込んでください");
    const source=createProject($("named-new-name").value.trim(),$("named-new-width").valueAsNumber,$("named-new-height").valueAsNumber);
    const next=migrateLegacySideProject(source,baseCatalog,baseFootprints);
    const saved=await namedDirectoryStore.save(window.crypto.randomUUID(),null,next);
    message.textContent="4層プロジェクト保存済み: "+next.name+" / "+saved.id.slice(0,8)+" / r"+saved.revision+"。一覧から開いてください（製造未承認）";
    refreshNamedDirectory();
  }catch(e){message.textContent="新規作成不可: "+e.message}
  finally{button.disabled=false}
};

 // Explicit named mixed snapshots share the revision-checked archive implementation.
 // Never overwrite the ordinary autosave or the named four-layer archive.
const mixedNamedStore=createMixedProjectStore(()=>window.localStorage,window.navigator.locks);
let mixedNamedActive=null,mixedNamedSession=0,mixedNamedBusy=false,mixedNamedBackup=null;
function refreshMixedNamedDirectory(){
  const list=$("mixed-named-list"),selection=list.value;
  list.replaceChildren();
  try{
    const entries=mixedNamedStore.read();
    for(const e of entries)option(list,e.id,e.project.project.name+" / "+e.id.slice(0,8)+" / r"+e.revision);
    if(entries.some(e=>e.id===selection))list.value=selection;
    for(const id of ["mixed-named-open","mixed-named-backup","mixed-named-delete"])
      $(id).disabled=mixedNamedBusy||!entries.length;
    $("mixed-named-count").textContent=entries.length+" 件";
  }catch(e){
    list.replaceChildren();
    for(const id of ["mixed-named-open","mixed-named-backup","mixed-named-delete"])$(id).disabled=true;
    $("mixed-named-count").textContent="一覧取得不可: "+e.message;
  }
  $("mixed-named-update").disabled=mixedNamedBusy||!mixedNamedActive;
  $("mixed-named-copy").disabled=mixedNamedBusy;
  $("mixed-named-active").textContent=mixedNamedActive?
    mixedNamedActive.id.slice(0,8)+" / r"+mixedNamedActive.revision:"保存版未選択";
}
async function saveMixedNamed(copy){
  if(mixedNamedBusy)return;
  const message=$("mixed-named-status"),session=mixedNamedSession;
  try{
    if(!mixedReview||!baseCatalog)throw Error("共通設計を開始してください");
    if(!copy&&!mixedNamedActive)throw Error("保存版を先に開いてください");
    const doc=openPersistentMixedReviewDocument(baseCatalog,mixedReview.document,mixedEditorOptions).document;
    const id=copy?window.crypto.randomUUID():mixedNamedActive.id;
    const revision=copy?null:mixedNamedActive.revision;
    mixedNamedBusy=true;refreshMixedNamedDirectory();
    const saved=await mixedNamedStore.save(id,revision,doc);
    if(session===mixedNamedSession)mixedNamedActive=saved;
    message.textContent="保存済み r"+saved.revision+"（クリック時点の設計・発注不可）";
  }catch(e){message.textContent="保存拒否: "+e.message}
  finally{mixedNamedBusy=false;refreshMixedNamedDirectory()}
}
$("mixed-named-copy").onclick=()=>saveMixedNamed(true);
$("mixed-named-update").onclick=()=>saveMixedNamed(false);
$("mixed-named-refresh").onclick=refreshMixedNamedDirectory;
$("mixed-named-open").onclick=()=>{
  if(mixedNamedBusy)return;
  const message=$("mixed-named-status");
  try{
    if(!baseCatalog)throw Error("カタログを先に読み込んでください");
    const entry=mixedNamedStore.read().find(e=>e.id===$("mixed-named-list").value);
    if(!entry)throw Error("保存版がありません。一覧を更新してください");
    const next=openPersistentMixedReviewDocument(baseCatalog,entry.project,mixedEditorOptions);
    if((mixedReview||mixedHasLocal(next.document))&&!confirm((mixedHasLocal(next.document)?"独自部品資料を含む参考設計です。出典・製造適合未確認、発注不可。":"")+"現在の共通設計を置換しますか？ 未保存の変更は失われます。"))return;
    mixedEpoch++;showMixedReview(next,"reset");
    mixedNamedActive={id:entry.id,revision:entry.revision};
    refreshMixedNamedDirectory();
    message.textContent="保存版を開きました r"+entry.revision+"（独立DRC未実行）";
  }catch(e){message.textContent="読込拒否（以前の設計を保持）: "+e.message}
};
// A backup is always the selected stored revision, never the unsaved canvas.
function selectedMixedNamed(){
  const entry=mixedNamedStore.read().find(e=>e.id===$("mixed-named-list").value);
  if(!entry)throw Error("保存版がありません。一覧を更新してください");
  return entry;
}
$("mixed-named-backup").onclick=()=>{
  if(mixedNamedBusy)return;
  const message=$("mixed-named-status");
  mixedNamedBackup=null;
  try{
    const entry=selectedMixedNamed();
    const doc=openPersistentMixedReviewDocument(baseCatalog,entry.project,mixedEditorOptions).document;
    downloadSavedReviewText("DO_NOT_ORDER-mixed-"+entry.id+"-r"+entry.revision+".json",JSON.stringify(doc));
    mixedNamedBackup={id:entry.id,revision:entry.revision};
    message.textContent="バックアップのダウンロードを開始しました r"+entry.revision+"。保存完了を確認してください。";
  }catch(e){message.textContent="バックアップ不可: "+e.message}
};
$("mixed-named-delete").onclick=async()=>{
  if(mixedNamedBusy)return;
  const message=$("mixed-named-status");
  try{
    const entry=selectedMixedNamed();
    if(mixedNamedBackup?.id!==entry.id||mixedNamedBackup.revision!==entry.revision)
      throw Error("対象の最新保存版を先にバックアップしてください");
    if(!confirm(entry.project.project.name+" / r"+entry.revision+" を削除しますか？ JSONの保存完了を確認してください。開いている設計は残ります。"))return;
    mixedNamedBusy=true;refreshMixedNamedDirectory();
    // The store checks the revision again inside the exclusive origin lock.
    await mixedNamedStore.remove(entry.id,entry.revision);
    mixedNamedBackup=null;
    if(mixedNamedActive?.id===entry.id)mixedNamedActive=null;
    message.textContent="保存版を削除しました。開いている設計は保持。JSON読込から新規保存で復元できます。";
  }catch(e){message.textContent="削除拒否: "+e.message}
  finally{mixedNamedBusy=false;refreshMixedNamedDirectory()}
};
window.addEventListener("storage",e=>{if(e.key===mixedProjectsKey||e.key===null)refreshMixedNamedDirectory()});
refreshMixedNamedDirectory();

// The artwork working copy is isolated from common route/fabrication state.
mountCommonSilkEditor($("controls"),{
  catalog:()=>baseCatalog,options:()=>mixedEditorOptions,
  source:n=>n===2?mixedReview?.document:
    (commonFour&&$("common-four-json").value===commonFourText&&!commonFourPoints.length&&commonFourEditId===null&&!commonFourAutoBusy&&!commonFourAuto?commonFour.document:null),
  download:downloadSavedReviewText,
  readServiceJson:readMixedFillJson,checkConnectivity:checkCommonZoneConnectivityCandidate,hasLocalEvidence:mixedHasLocal,
  confirmReplace:()=>window.confirm("シルク作業コピーを置換します。未保存の変更は失われます。続行しますか？")
});

 // The side-aware copy uses only an accepted, clean common four-layer source.
mountCommonSideEditor($("controls"),{
  catalog:()=>baseCatalog,options:()=>mixedEditorOptions,
  source:()=>commonFour&&$("common-four-json").value===commonFourText&&!commonFourPoints.length&&commonFourEditId===null&&!commonFourAutoBusy&&!commonFourAuto?commonFour.document:null,
  download:downloadSavedReviewText,readServiceJson:readMixedFillJson,hasLocalEvidence:mixedHasLocal,
  sourceEvidence:()=>evidence.filter(e=>e.registeredDraft===true&&e.preview?.source===INDEPENDENT_PREVIEW_SOURCE),
  confirmReplace:()=>window.confirm("両面作業コピーを置換します。未保存の変更は失われます。続行しますか？")
});

mountLocalThtEditor($("controls"),{
  catalog:()=>baseCatalog,download:downloadSavedReviewText,
  readServiceJson:readMixedFillJson,
  confirmReplace:()=>window.confirm("独自THT作業コピーを置換します。未保存の変更は失われます。続行しますか？")
});
