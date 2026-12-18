// An explicit artwork working copy. Never writes ordinary/common archives or
// sends an artwork-bearing design to an exporter which would omit it.
import {openCommonZonedSilkEditorDocument,editCommonZonedSilkEditorDocument,batchCommonZonedSilkEditorDocument} from "./common-silk-review.js";

import {collectCommonCorrections,restoreCommonCorrections,collectCommonVariant,restoreCommonVariant,commonVariantStorageKey,readCommonNamedVariants,editCommonNamedVariants,exportCommonNamedVariants,mergeCommonNamedVariants,commonVariantProjectFormat,createCommonVariantProject,readCommonVariantProject,mergeCommonVariantProject} from "./assembly-evidence-model.js";
import {appendRouteWaypoint} from "./route-geometry.js";
import {inspectCommonPreviewClearance,formatSideClearance,inspectCommonViaHoles,formatViaHoles} from "./copper-clearance.js";

// Preserve the grabbed pad offset; snap the component origin, not the pointer.
function dragPlacementTarget(origin,press,point,board){
  const snap=v=>Math.round(v*4)/4;
  const x=snap(origin.x+point.x-press.x),y=snap(origin.y+point.y-press.y);
  if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>board.width/2||Math.abs(y)>board.height/2)
    throw Error("配置原点が基板外です");
  return {x,y};
}

// Verify the exact hosted exchange, then replay the bounded patch locally.
// Hashes are integrity checks, not signatures; only a locally admitted replay is adoptable.
export async function verifyExternalArtworkCandidate(bundle,document,localEvidence,replay){
  const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===keys;
  const encoder=new TextEncoder();
  const bounded=s=>typeof s==="string"&&s.length>0&&encoder.encode(s).length<=2000000;
  const digest=async s=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",encoder.encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
  if(!globalThis.crypto?.subtle)throw Error("HTTPSまたはlocalhostが必要です");
  if(!exact(bundle,"requestJson,response")||!bounded(bundle.requestJson))throw Error("編集候補の形式またはサイズが不正です");
  const request=JSON.parse(bundle.requestJson),response=bundle.response;
  if(!exact(request,"document,localEvidence,patch")||request.localEvidence!==localEvidence||
     !exact(request.patch,"baseSha256,edits,version")||request.patch.version!==1||
     !exact(response,"baseSha256,documentJson,format,independentDrcExecuted,localEvidence,orderReady,resultSha256,sourceSha256,version")||
     response.format!=="pcbwb-common-artwork-edit-candidate"||response.version!==1||
     response.localEvidence!==localEvidence||response.orderReady!==false||response.independentDrcExecuted!==false||
     !bounded(response.documentJson))throw Error("編集候補のスコープまたは形式が不正です");
  const snapshot=JSON.stringify(document);
  if(JSON.stringify(request.document)!==snapshot||request.patch.baseSha256!==response.baseSha256||
     response.baseSha256!==await digest(snapshot))throw Error("現在の設計と候補の編集元が一致しません");
  if(response.sourceSha256!==await digest(bundle.requestJson)||response.resultSha256!==await digest(response.documentJson))
    throw Error("候補のハッシュ照合に失敗しました");
  const next=replay(request.patch.edits);
  if(JSON.stringify(next.document)!==response.documentJson)throw Error("ローカル再実行と候補が一致しません");
  return {next,edits:request.patch.edits};
}

export function mountCommonSilkEditor(parent,{catalog,options,source,download,confirmReplace,readServiceJson,checkConnectivity,hasLocalEvidence}){
  const panel=document.createElement("details");
  panel.id="common-silk-panel";
  panel.innerHTML=`<summary>共通2層・4層ゾーン・シルク編集（参考）</summary>
  <p>共通設計の独立コピーです。ゾーンは未充填の外形のみ表示します。表面から透視した中心原点座標（右・上が正）。このコピー内で配置・配線・ゾーン・シルクを編集できます。元の設計・保存版は変更しません。統合JSONはCLIまたは同一オリジンの参考出力サービスで独立検証できます。発注承認は未対応です。</p>
  <button type="button" id="common-silk-copy-two">現在の2層設計からコピー</button>
  <button type="button" id="common-silk-copy-four">現在の4層設計からコピー</button>
  <label>シルク付き共通JSON・統合プロジェクト読込<input type="file" id="common-silk-load" accept=".json,application/json"></label>
  <p role="status" id="common-silk-status">未読込</p>
  <fieldset id="common-silk-controls" disabled>
  <button id="common-silk-undo" type="button" disabled>元に戻す</button>
  <button id="common-silk-redo" type="button" disabled>やり直す</button>
  <form id="common-silk-batch-form">
  <label>一括編集 JSON（最大16操作・64 KB、全成功時のみ反映）<textarea id="common-silk-batch" rows="3" maxlength="64000" required></textarea></label>
  <button type="submit" id="common-silk-batch-submit">一括編集を適用</button>
  </form>
  <label>外部AI編集候補（requestJson / response のJSON）<input type="file" id="common-silk-external-load" accept=".json,application/json"></label>
  <pre id="common-silk-external-status" role="status">外部候補未選択</pre>
  <label>変更内容<textarea id="common-silk-external-edits" rows="5" readonly></textarea></label>
  <button type="button" id="common-silk-external-adopt" disabled>外部候補を採用</button>
  <button type="button" id="common-silk-external-cancel" disabled>外部候補を取消</button>
  <label>既存オブジェクト<select id="common-silk-select"><option value="">新規</option></select></label>
  <form id="common-silk-form">
  <label>種類<select id="common-silk-kind"><option value="line">直線</option><option value="label">文字</option></select></label>
  <label>層<select id="common-silk-layer"><option value="top">F.SilkS</option><option value="bottom">B.SilkS</option></select></label>
  <label>始点・文字原点 X mm<input id="common-silk-x" type="number" step="any" value="0" required></label>
  <label>始点・文字原点 Y mm<input id="common-silk-y" type="number" step="any" value="0" required></label>
  <label>線幅 mm<input id="common-silk-width" type="number" step="any" value=".2" required></label>
  <label data-silk-kind="line">終点 X mm<input id="common-silk-x2" type="number" step="any" value="1"></label>
  <label data-silk-kind="line">終点 Y mm<input id="common-silk-y2" type="number" step="any" value="0"></label>
  <label data-silk-kind="label">文字（英大文字等）<input id="common-silk-text" maxlength="24" value="REV 1"></label>
  <label data-silk-kind="label">文字高さ mm<input id="common-silk-height" type="number" step="any" value="1.2"></label>
  <button id="common-silk-submit" type="submit">追加</button>
  <button id="common-silk-remove" type="button" disabled>選択を削除</button>
  </form>
  <form id="common-silk-zone-form">
  <label>ゾーン<select id="common-silk-zone-select"><option value="">新規</option></select></label>
  <label>ネット<select id="common-silk-zone-net"></select></label>
  <label>銅箔層<select id="common-silk-zone-layer"><option value="top">F.Cu</option><option value="inner1">In1.Cu</option><option value="inner2">In2.Cu</option><option value="bottom">B.Cu</option></select></label>
  <label>X min<input id="common-silk-zone-xMin" type="number" step="any" value="-1" required></label>
  <label>Y min<input id="common-silk-zone-yMin" type="number" step="any" value="-1" required></label>
  <label>X max<input id="common-silk-zone-xMax" type="number" step="any" value="1" required></label>
  <label>Y max<input id="common-silk-zone-yMax" type="number" step="any" value="1" required></label>
  <label>間隔 mm<input id="common-silk-zone-clearance" type="number" step="any" value=".3" required></label>
  <button id="common-silk-zone-submit" type="submit">ゾーン追加・更新</button>
  <button id="common-silk-zone-remove" type="button" disabled>ゾーン削除</button>
  </form>
  <form id="common-silk-placement-form">
  <label>部品<select id="common-silk-component"></select></label>
  <label>PCB X mm<input id="common-silk-pcb-x" type="number" step="any" required></label>
  <label>PCB Y mm<input id="common-silk-pcb-y" type="number" step="any" required></label>
  <label>回転 °<input id="common-silk-pcb-rotation" type="number" step="any" required></label>
  <button type="submit" id="common-silk-place">部品配置更新（接続配線の削除後）</button>
  </form>
  <form id="common-silk-route-form">
  <label>配線<select id="common-silk-route"><option value="">新規</option></select></label>
  <label>始点<select id="common-silk-route-from"></select></label>
  <label>終点<select id="common-silk-route-to"></select></label>
  <label>開始層<select id="common-silk-route-layer"><option value="top">F.Cu</option><option value="inner1">In1.Cu</option><option value="inner2">In2.Cu</option><option value="bottom">B.Cu</option></select></label>
  <label>線幅 mm<input id="common-silk-route-width" type="number" step="any" value=".3" required></label>
  <label>中継点 JSON（mm、via 対応）<textarea id="common-silk-route-points" rows="3" maxlength="24000">[]</textarea></label>
  <button id="common-silk-route-check" type="button">確定前の配線間隔を参考検査</button>
  <pre id="common-silk-route-check-status" role="status">候補未検査</pre>
  <button id="common-silk-route-submit" type="submit">配線追加・更新</button>
  <button id="common-silk-route-remove" type="button" disabled>配線削除</button>
  </form>
  <label>表示面<select id="common-silk-view"><option value="all">両面</option><option value="top">表面</option><option value="bottom">裏面（透視）</option><option value="inner1">第1内層</option><option value="inner2">第2内層</option></select></label>
  <label>図上操作<select id="common-silk-graphic-mode"><option value="none">閲覧</option><option value="place">選択部品の配置座標を指定</option><option value="drag">パッドをドラッグして部品配置</option><option value="route">新規配線の端子・中継点を指定</option><option value="edit-route">選択配線の中継点を編集</option></select></label>
  <label><input id="common-silk-via-next" type="checkbox">次の中継点を貫通ビアにする（1回）</label>
  <label>ビア外径 mm<input id="common-silk-via-diameter" type="number" step="any" value=".6"></label>
  <label>ビア穴径 mm<input id="common-silk-via-drill" type="number" step="any" value=".3"></label>
  <label>ビア移動先層（4層）<select id="common-silk-via-layer"><option value="top">F.Cu</option><option value="inner1">In1.Cu</option><option value="inner2">In2.Cu</option><option value="bottom" selected>B.Cu</option></select></label>
  <button id="common-silk-graphic-cancel" type="button">図上操作取消</button>
  <p id="common-silk-graphic-status" role="status">閲覧モード</p>
  <div class="graphic-grid"><svg id="common-silk-preview" aria-label="共通シルク参考表示" tabindex="0"></svg></div>
  <label>確定済み銅箔の参考間隔 mm<input id="common-silk-clearance" type="number" min="0" max="5" step=".05" value=".2"></label>
  <pre id="common-silk-clearance-status" role="status">未検査</pre>
  <label>ビア最小穴径（参考）mm<input id="common-silk-rule-drill" type="number" min="0" max="5" step=".05" value=".3"></label>
  <label>ビア最小環幅（参考）mm<input id="common-silk-rule-annular" type="number" min="0" max="5" step=".025" value=".15"></label>
  <label>ビア穴同士の最小間隔（参考）mm<input id="common-silk-rule-gap" type="number" min="0" max="5" step=".05" value=".25"></label>
  <pre id="common-silk-via-rule-status" role="status">未検査</pre>
  <button id="common-silk-save" type="button">シルク付き設計JSON保存</button>
  <button id="common-silk-board" type="button">参考KiCad基板保存（未検証）</button>
  <button id="common-silk-plots" type="button" disabled>統合製造参考ZIP取得（発注不可）</button>
  <button id="common-silk-parts" type="button" disabled>部品表・配置原点付き統合参考ZIP取得（発注不可）</button>
  <button id="common-silk-correction-template" type="button" disabled>実装補正入力JSON保存（未入力・発注不可）</button>
  <fieldset id="common-silk-correction-editor" hidden disabled>
  <legend>実装補正入力（参考・発注不可）</legend>
  <p>部品の0°時のローカル座標で中心補正を入力（右・上が正）、角度は反時計回り。根拠がある場合のみ明示的に0を入力してください。保存したJSONは未検証です。同一オリジンのサービスに補正値と根拠を送信して参考BOM/CPLを取得できます。</p>
  <div id="common-silk-correction-rows"></div>
  <label>保存した補正JSONを読込（現在の製造参考ZIPと完全一致する場合のみ・入力欄を置換）<input type="file" id="common-silk-correction-load" accept=".json,application/json"></label>
  <p>DNP（未実装）選択はBOM/CPLの参考バリエーション用です。PCB・ペーストは変更せず、通常の補正再検証ZIPには反映しません。</p>
   <button id="common-silk-variant-save" type="button">DNP選択JSON保存（CLI用・発注不可）</button>
   <label>同じ設計・PCBの場合のみ、新しい製造マニフェストへDNP選択だけ引継ぐ<input type="checkbox" id="common-silk-variant-rebind"></label>
   <label>保存したDNP選択JSONを読込（現在の選択を置換）<input type="file" id="common-silk-variant-load" accept=".json,application/json"></label>
   <label>新しいDNP設定名<input id="common-silk-variant-name" maxlength="80"></label>
   <button id="common-silk-variant-named-save" type="button">現在の選択を別名保存（このブラウザ）</button>
   <label>保存済みDNP設定<select id="common-silk-variant-named-list"></select></label>
   <button id="common-silk-variant-named-refresh" type="button">一覧更新</button>
   <button id="common-silk-variant-named-restore" type="button">選択した設定を復元</button>
   <button id="common-silk-variant-named-delete" type="button">選択した設定を削除</button>
   <button id="common-silk-variant-archive-export" type="button">全DNP設定をJSONバックアップ</button>
   <label>全DNP設定JSONを追加読込（同名は拒否）<input id="common-silk-variant-archive-import" type="file" accept=".json,application/json"></label>
   <button id="common-silk-variant-project-export" type="button">設計と全DNP設定を1ファイルで保存（発注不可）</button>
   <label>統合プロジェクトからDNP設定を追加読込（同名は拒否）<input id="common-silk-variant-project-import" type="file" accept=".json,application/json"></label>
   <p>統合プロジェクトは上の共通JSON読込で設計を開き、部品表付き参考ZIPを再取得してから、この欄で同じファイルのDNP設定を追加してください。補正値・製造承認は保存しません。別々のJSONも引き続き利用できます。</p>
   <p>設計・PCBが一致する場合のみ一覧表示します。別の製造マニフェストの場合は上の引継ぎ許可が必要です。ブラウザ保存はバックアップではありません。</p>
   <button id="common-silk-variant-review" type="button">DNP版参考BOM/CPL ZIP取得（発注不可）</button>
   <p id="common-silk-variant-status" role="status"></p>
   <button id="common-silk-correction-draft" type="button">補正途中JSON保存</button>
  <button id="common-silk-correction-complete" type="button">補正入力済みJSON保存（未検証）</button>
  <button id="common-silk-correction-review" type="button">補正再検証・JLCPCB参考BOM/CPL ZIP取得（発注不可）</button>
  <p id="common-silk-correction-status" role="status"></p>
  </fieldset>
  <button id="common-silk-plots-cancel" type="button" disabled>取得取消</button>
  <p role="status" id="common-silk-plots-status">製造参考ZIP未取得</p>
  </fieldset>`;
  parent.append(panel);
  const $=id=>panel.querySelector("#common-silk-"+id);
  let active=null,epoch=0,plotController=null,correctionTemplate=null;
  const undo=[],redo=[],historyLimit=8;
  let external=null,externalToken=0;
  function clearExternal(message="外部候補未選択"){
    external=null;externalToken++;
    $("external-edits").value="";
    $("external-status").textContent=message;
    $("external-adopt").disabled=$("external-cancel").disabled=true;
  }
  let graphicStart=null,graphicEnd=null,graphicWaypoint=null,dragPlacement=null;
  const graphicStatus=s=>{$("graphic-status").textContent=s;};
  function resetGraphic(){
    clearPlacementDrag(true);
    graphicStart=graphicEnd=graphicWaypoint=null;$("via-next").checked=false;$("graphic-mode").value="none";
    graphicStatus("閲覧モード");
  }
  function boardPoint(event,snapped=true){
    const matrix=$("preview").getScreenCTM();
    if(!matrix)throw Error("基板座標を取得できません");
    const q=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
    const b=active.document.project.board;
    if(!Number.isFinite(q.x)||!Number.isFinite(q.y)||Math.abs(q.x)>b.width/2||Math.abs(q.y)>b.height/2)
      throw Error("基板内を指定してください");
    if(!snapped)return {x:q.x,y:-q.y};
    const snap=v=>Math.round(v*4)/4;
    const point={x:snap(q.x),y:snap(-q.y)};
    if(Math.abs(point.x)>b.width/2||Math.abs(point.y)>b.height/2)throw Error("グリッド点が基板外です");
    return point;
  }
  function stageVia(points,point){
    const p=active.document.project,four=p.schemaVersion===4;
    const startKey=$("graphic-mode").value==="route"?graphicStart:$("route-from").value;
    const start=(active.report.preview.pads??[]).find(p=>JSON.stringify({ref:p.ref,pin:p.pin})===startKey);
    if(!start)throw Error("始点パッドを指定してください");
    const number=id=>{const s=$(id).value,v=Number(s);if(!s.trim()||!Number.isFinite(v)||Number(v.toFixed(6))!==v)throw Error("ビアまたは配線寸法が不正です");return v;};
    const width=number("route-width");
    if(width<.05||width>5)throw Error("配線幅が不正です");
    const via={diameter:number("via-diameter"),drill:number("via-drill"),...(four?{toLayer:$("via-layer").value}:{})};
    const projected={schemaVersion:four?2:1,board:p.board};
    return appendRouteWaypoint(projected,{start,startLayer:$("route-layer").value,width,fourLayer:four,waypoints:points},
      {x:point.x,y:-point.y},via).waypoints;
  }
  function pushHistory(stack,doc){stack.push(structuredClone(doc));if(stack.length>historyLimit)stack.shift();}
  function historyButtons(){ $("undo").disabled=!undo.length;$("redo").disabled=!redo.length; }
  const status=s=>{$("status").textContent=s;};
  const opt=(value,label)=>{const e=document.createElement("option");e.value=value;e.textContent=label;$("select").append(e);};
  const svg=(tag,attrs)=>{const e=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));$("preview").append(e);return e;};
  const objects=()=>{
    const p=active.document.project,labels=p.silkLabels??[],owned=new Set(labels.flatMap(l=>l.lineIds));
    return [...(p.silkscreen??[]).filter(l=>!owned.has(l.id)).map(l=>({kind:"line",item:l})),...labels.map(l=>({kind:"label",item:l}))];
  };
  const selection=()=>objects().find(o=>o.item.id===$("select").value);
  function fields(){
    const o=selection(),kind=$("kind").value;
    $("kind").disabled=!!o;
    for(const label of panel.querySelectorAll("[data-silk-kind]")){
      const show=label.dataset.silkKind===kind;
      label.style.display=show?"":"none";label.querySelector("input").disabled=!show;
    }
    $("submit").textContent=o?"更新":"追加";$("remove").disabled=!o;
  }
  function choose(){
    const o=selection();
    if(o){const l=o.item,p=l.from??l.at;
      $("kind").value=o.kind;$("layer").value=l.layer;$("x").value=p.x;$("y").value=p.y;$("width").value=l.width;
      if(o.kind==="line"){$("x2").value=l.to.x;$("y2").value=l.to.y;}
      else{$("text").value=l.text;$("height").value=l.height;}
    }
    fields();
  }
  function clearRouteCheck(){$("route-check-status").textContent="候補未検査";}
  function draw(){
    clearRouteCheck();
    const routeMode=["route","edit-route"].includes($("graphic-mode").value);
    for(const id of ["via-next","via-diameter","via-drill"])$(id).disabled=!routeMode;
    $("via-layer").disabled=!routeMode||active?.document.project.schemaVersion!==4;
    $("preview").style.touchAction=$("graphic-mode").value==="drag"?"none":"";
    $("preview").replaceChildren();
    if(!active)return;
    const p=active.document.project,{width:w,height:h}=p.board,view=$("view").value;
    const visible=l=>view==="all"||l===view;
    $("preview").setAttribute("viewBox",[-w/2-1,-h/2-1,w+2,h+2].join(" "));
    svg("rect",{x:-w/2,y:-h/2,width:w,height:h,fill:"#254b3b"});
    for(const z of p.zones??[])if(visible(z.layer)){
      const b=z.bounds;
      svg("rect",{x:b.xMin,y:-b.yMax,width:b.xMax-b.xMin,height:b.yMax-b.yMin,
        fill:"none",stroke:{"top":"#f19a54","bottom":"#72a8ef","inner1":"#7fd58e","inner2":"#b29aef"}[z.layer],
        "stroke-width":.18,"stroke-dasharray":".6 .3","data-common-silk-zone":z.id,"data-layer":z.layer});
    }
    for(const s of active.report.preview.segments??[])if(visible(s.layer))
      svg("line",{x1:s.from.x,y1:-s.from.y,x2:s.to.x,y2:-s.to.y,stroke:"#bc894c","stroke-width":s.width,opacity:.6});
    for(const l of active.report.preview.ratlines??[])svg("line",{x1:l.from.x,y1:-l.from.y,x2:l.to.x,y2:-l.to.y,
      stroke:"#fff","stroke-width":.1,"stroke-dasharray":".4 .3",opacity:.7,"data-common-silk-ratline":l.net});
    for(const v of active.report.preview.vias??[])
      svg("circle",{cx:v.x,cy:-v.y,r:v.diameter/2,fill:"#d7b773",opacity:.7});
    for(const p of active.report.preview.pads??[]){
      const pin={"data-common-silk-pad":JSON.stringify({ref:p.ref,pin:p.pin})};
      if(p.drill!==undefined)svg("circle",{cx:p.x,cy:-p.y,r:p.radius,fill:"#d7b773",opacity:.7,...pin});
      else if(visible("top"))svg("rect",{x:p.x-p.width/2,y:-p.y-p.height/2,width:p.width,height:p.height,
        transform:"rotate("+(-p.rotation)+" "+p.x+" "+(-p.y)+")",fill:"#d7b773",opacity:.7,...pin});
    }
    for(const l of p.silkscreen??[])if(visible(l.layer))
      svg("line",{x1:l.from.x,y1:-l.from.y,x2:l.to.x,y2:-l.to.y,stroke:l.layer==="top"?"#fff":"#c9b4ff",
        "stroke-width":l.width,"stroke-linecap":"round","data-common-silk-stroke":l.id,"data-layer":l.layer,"pointer-events":"none"});
    if($("graphic-mode").value==="drag"&&dragPlacement?.point){
      const {ref,origin,point}=dragPlacement,dx=point.x-origin.x,dy=point.y-origin.y;
      for(const pad of active.report.preview.pads??[])if(pad.ref===ref){
        const x=pad.x+dx,y=-(pad.y+dy),attrs={fill:"none",stroke:"#ffd166","stroke-width":.15,
          "stroke-dasharray":".35 .2","pointer-events":"none","data-common-silk-drag-pad":""};
        if(pad.drill!==undefined)svg("circle",{cx:x,cy:y,r:pad.radius,...attrs});
        else svg("rect",{x:x-pad.width/2,y:y-pad.height/2,width:pad.width,height:pad.height,
          transform:"rotate("+(-pad.rotation)+" "+x+" "+y+")",...attrs});
      }
    }
    const editing=$("graphic-mode").value==="edit-route";
    const selected=editing?p.routes.find(r=>r.id===$("route").value):null;
    if(($("graphic-mode").value==="route"&&graphicStart)||selected){
      const getPad=key=>(active.report.preview.pads??[]).find(p=>JSON.stringify({ref:p.ref,pin:p.pin})===key);
      const start=getPad(selected?JSON.stringify({ref:selected.from.ref,pin:selected.from.pin}):graphicStart),
        end=selected?getPad(JSON.stringify({ref:selected.to.ref,pin:selected.to.pin})):graphicEnd?getPad(graphicEnd):null;
      try{
        const waypoints=JSON.parse($("route-points").value);
        if(start&&Array.isArray(waypoints)&&waypoints.every(p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y))){
          const pts=[start,...waypoints,...(end?[end]:[])];
          svg("polyline",{points:pts.map(p=>p.x+","+(-p.y)).join(" "),fill:"none",stroke:"#ffd166",
            "stroke-width":.18,"stroke-dasharray":".5 .3","pointer-events":"none","data-common-silk-draft-route":""});
          for(const pt of waypoints)if(Number.isFinite(pt.via?.diameter)&&pt.via.diameter>0&&pt.via.diameter<=5&&
            Number.isFinite(pt.via?.drill)&&pt.via.drill>0&&pt.via.drill<pt.via.diameter)
            svg("circle",{cx:pt.x,cy:-pt.y,r:pt.via.diameter/2,fill:"none",stroke:"#ffd166","stroke-width":.12,
              "pointer-events":"none","data-common-silk-draft-via":""});
          if(selected)waypoints.forEach((p,i)=>svg("circle",{cx:p.x,cy:-p.y,r:.45,fill:graphicWaypoint===i?"#ffd166":"#254b3b",
            stroke:"#ffd166","stroke-width":.15,"data-common-silk-waypoint":i}));
        }
      }catch{/* An invalid manually typed draft stays uncommitted. */}
    }
  }
  const plotStatus=s=>{$("plots-status").textContent=s;};
  const correctionFields=[["offsetXmm","ΔX mm"],["offsetYmm","ΔY mm"],["angleOffsetDeg","Δθ °"],
    ["datumSource","実装中心の根拠"],["orientationSource","角度の根拠"]];
  let renderedCorrection=null,correctionLoadToken=0,variantLoadToken=0;
  function syncCorrectionEditor(current){
    const editor=$("correction-editor"), rows=$("correction-rows");
    if(!current){correctionLoadToken++;variantLoadToken++;$("variant-load").value="";$("variant-rebind").checked=false;$("correction-load").value="";editor.hidden=true;editor.disabled=true;rows.replaceChildren();renderedCorrection=null;$("variant-named-list").replaceChildren();$("variant-name").value="";
      $("correction-status").textContent="";$("variant-status").textContent="";return;}
    if(renderedCorrection===correctionTemplate)return;
    variantLoadToken++;$("variant-load").value="";$("variant-rebind").checked=false;
    rows.replaceChildren();editor.hidden=false;editor.disabled=false;
    for(const p of correctionTemplate.value.placements){
      const group=document.createElement("fieldset"),legend=document.createElement("legend");
      legend.textContent=[p.ref,p.lcsc,p.manufacturerPart,p.package,p.side].join(" · ");
      group.append(legend);group.dataset.correctionRef=p.ref;
       const dnpLabel=document.createElement("label"),dnp=document.createElement("input");
       dnp.type="checkbox";dnp.dataset.variantDnp="";dnpLabel.append(dnp,document.createTextNode(" DNP（未実装）"));group.append(dnpLabel);
      for(const [key,title] of correctionFields){
        const label=document.createElement("label"),input=document.createElement("input");
        label.textContent=title;input.dataset.correctionField=key;
        if(key.endsWith("Source")){input.type="text";input.maxLength=500;}
        else{const max=key==="angleOffsetDeg"?360:100;input.type="number";input.min=-max;input.max=max;input.step="any";}
        input.value=p[key]??"";label.append(input);group.append(label);
      }
      rows.append(group);
    }
    renderedCorrection=correctionTemplate;
    $("correction-status").textContent="すべて未入力です。";
     $("variant-status").textContent="全実装（DNP未選択）。";
    refreshNamedVariants();
  }
  function readCorrection(complete){
      plotButtons();
      if($("correction-template").disabled||!correctionTemplate||renderedCorrection!==correctionTemplate)
        throw Error("現在の設計の部品表付き参考ZIPを取得してください");
      const values=Array.from($("correction-rows").querySelectorAll("[data-correction-ref]"),group=>{
        const row={ref:group.dataset.correctionRef};
        for(const input of group.querySelectorAll("[data-correction-field]")){
          if(!input.validity.valid)throw Error("入力範囲を確認してください: "+row.ref);
          const key=input.dataset.correctionField;
          row[key]=input.value.trim()===""?null:key.endsWith("Source")?input.value:input.valueAsNumber;
        }
        return row;
      });
      return collectCommonCorrections(correctionTemplate.value,values,complete);
  }
  function saveCorrection(complete){
    try{
      const next=readCorrection(complete);
      download(complete?"DO_NOT_ORDER-common-artwork-corrections-filled.json":"DO_NOT_ORDER-common-artwork-corrections-draft.json",JSON.stringify(next,null,2));
      $("correction-status").textContent="補正入力JSON保存。独立再検証が必要です。発注不可。";
    }catch(e){$("correction-status").textContent="保存不可: "+e.message;}
  }
  function readVariant(){
      plotButtons();
      if($("correction-template").disabled||!correctionTemplate||renderedCorrection!==correctionTemplate)
        throw Error("現在の設計の部品表付き参考ZIPを取得してください");
      const excluded=Array.from($("correction-rows").querySelectorAll("[data-variant-dnp]:checked"),el=>el.closest("[data-correction-ref]").dataset.correctionRef);
      return collectCommonVariant(correctionTemplate.value,excluded);
  }
  function namedContext(){
    plotButtons();
    if($("correction-template").disabled||!correctionTemplate||renderedCorrection!==correctionTemplate)
      throw Error("現在の設計の部品表付き参考ZIPを取得してください");
    const template=correctionTemplate.value,key=commonVariantStorageKey(template),raw=localStorage.getItem(key);
    return {template,key,raw,entries:readCommonNamedVariants(template,raw)};
  }
  function refreshNamedVariants(preferred){
    const list=$("variant-named-list"),previous=preferred??list.value;
    list.replaceChildren();
    try{
      if(!correctionTemplate||renderedCorrection!==correctionTemplate)return;
      const t=correctionTemplate.value,entries=readCommonNamedVariants(t,localStorage.getItem(commonVariantStorageKey(t)));
      for(const {name} of entries){const opt=document.createElement("option");opt.value=name;opt.textContent=name;list.append(opt);}
      if(entries.some(e=>e.name===previous))list.value=previous;
    }catch(e){$("variant-status").textContent="保存一覧を読込不可: "+e.message;}
  }
  function writeNamed(ctx,name,refs){
    const raw=editCommonNamedVariants(ctx.template,ctx.raw,name,refs);
    if(localStorage.getItem(ctx.key)!==ctx.raw)throw Error("別の画面で保存が変更されました。一覧を更新してください");
    localStorage.setItem(ctx.key,raw);
    refreshNamedVariants(name);
  }
  let archiveLoadToken=0;
  $("variant-archive-export").onclick=()=>{
    try{
      const ctx=namedContext(),raw=exportCommonNamedVariants(ctx.template,ctx.raw);
      download("DO_NOT_ORDER-common-named-dnp-archive.json",raw);
      $("variant-status").textContent="DNP設定一括バックアップ済み。発注不可。";
    }catch(e){$("variant-status").textContent="バックアップ不可: "+e.message;}
  };
  $("variant-project-export").onclick=()=>{
    try{
      const ctx=namedContext(),raw=createCommonVariantProject(active.document,ctx.template,ctx.raw);
      if(new Blob([raw]).size>4000000)throw Error("統合プロジェクトは4 MB以下にしてください");
      download("DO_NOT_ORDER-common-artwork-project-variants.json",raw);
      $("variant-status").textContent="設計・DNP統合プロジェクト保存済み。発注不可。";
    }catch(e){$("variant-status").textContent="統合保存不可: "+e.message;}
  };
  const importNamedArchive=async (event,portable)=>{
    const file=event.target.files?.[0];
    event.target.value="";
    if(!file)return;
    const token=++archiveLoadToken;
    const snapshot=correctionTemplate;
    let ctx;
    const current=()=>token===archiveLoadToken&&snapshot&&snapshot===correctionTemplate&&
      snapshot===renderedCorrection&&snapshot.active===active&&snapshot.base===catalog()&&snapshot.epoch===epoch&&!plotController;
    try{
      ctx=namedContext();
      if(!current())return;
      if(file.size<1||file.size>(portable?4000000:2000000))throw Error("DNPアーカイブのサイズが不正です");
      const raw=await file.text();
      if(!current())return;
      const next=portable?mergeCommonVariantProject(active.document,ctx.template,ctx.raw,raw):
        mergeCommonNamedVariants(ctx.template,ctx.raw,raw);
      if(localStorage.getItem(ctx.key)!==ctx.raw)throw Error("別の操作で保存が変更されました。一覧を更新してください");
      if(!current())return;
      localStorage.setItem(ctx.key,next);
      refreshNamedVariants();
      $("variant-status").textContent="DNP設定一括追加済み。現在の選択は変更していません。発注不可。";
    }catch(e){if(token===archiveLoadToken&&(!ctx||current()))$("variant-status").textContent="一括読込不可: "+e.message;}
  };
  $("variant-archive-import").onchange=event=>importNamedArchive(event,false);
  $("variant-project-import").onchange=event=>importNamedArchive(event,true);
  $("variant-named-refresh").onclick=()=>refreshNamedVariants();
  $("variant-named-save").onclick=()=>{
    try{
      const selection=readVariant(),ctx=namedContext(),name=$("variant-name").value.trim();
      writeNamed(ctx,name,selection.excludedRefs);
      $("variant-name").value="";
      $("variant-status").textContent="DNP設定をブラウザ保存済み。発注不可。";
    }catch(e){$("variant-status").textContent="保存不可: "+e.message;}
  };
  $("variant-named-restore").onclick=()=>{
    try{
      const ctx=namedContext(),entry=ctx.entries.find(e=>e.name===$("variant-named-list").value);
      if(!entry)throw Error("保存設定を選択してください");
      const {selection,rebound}=restoreCommonVariant(ctx.template,entry.selection,$("variant-rebind").checked);
      const refs=new Set(selection.excludedRefs);
      const boxes=Array.from($("correction-rows").querySelectorAll("[data-variant-dnp]"));
      const assignments=boxes.map(el=>[el,refs.has(el.closest("[data-correction-ref]").dataset.correctionRef)]);
      variantLoadToken++;
      for(const [el,checked] of assignments)el.checked=checked;
      $("variant-rebind").checked=false;
      $("variant-status").textContent="保存DNP設定を復元"+(rebound?"（選択のみ引継ぎ）":"")+"。独立再検証が必要です。発注不可。";
    }catch(e){$("variant-status").textContent="復元不可: "+e.message;}
  };
  $("variant-named-delete").onclick=()=>{
    try{
      const ctx=namedContext(),name=$("variant-named-list").value;
      if(!ctx.entries.some(e=>e.name===name))throw Error("保存設定を選択してください");
      if(!confirm("保存DNP設定を削除しますか？ 現在の選択・設計は変更しません。"))return;
      writeNamed(ctx,name,null);
      $("variant-status").textContent="保存DNP設定を削除しました。";
    }catch(e){$("variant-status").textContent="削除不可: "+e.message;}
  };
  $("variant-save").onclick=()=>{
    try{
      const next=readVariant();
      download("DO_NOT_ORDER-common-artwork-variant.json",JSON.stringify(next,null,2));
      $("variant-status").textContent="DNP選択JSON保存済み。独立再検証が必要です。発注不可。";
    }catch(e){$("variant-status").textContent="保存不可: "+e.message;}
  };
  $("variant-rebind").addEventListener("input",()=>{
    variantLoadToken++;
    if($("variant-status").textContent==="DNP選択JSON読込中…")
      $("variant-status").textContent="引継ぎ条件が変更されたため読込を取り消しました。";
  });
  $("variant-load").onchange=async event=>{
    const file=event.target.files?.[0];
    event.target.value="";
    if(!file)return;
    plotButtons();
    const saved=correctionTemplate,token=++variantLoadToken,allow=$("variant-rebind").checked;
    const boxes=()=>Array.from($("correction-rows").querySelectorAll("[data-variant-dnp]"));
    const initial=JSON.stringify(boxes().map(el=>el.checked));
    const current=()=>token===variantLoadToken&&saved&&saved===correctionTemplate&&
      saved===renderedCorrection&&saved.active===active&&saved.base===catalog()&&saved.epoch===epoch&&!plotController&&
      allow===$("variant-rebind").checked&&initial===JSON.stringify(boxes().map(el=>el.checked));
    try{
      if(!current())return;
      if(file.size<1||file.size>2000000)throw Error("DNP選択JSONは2 MB以下にしてください");
      $("variant-status").textContent="DNP選択JSON読込中…";
      const raw=await file.text();
      if(!current())return;
      const {selection,rebound}=restoreCommonVariant(saved.value,JSON.parse(raw),allow);
      const excluded=new Set(selection.excludedRefs);
      const assignments=boxes().map(el=>[el,excluded.has(el.closest("[data-correction-ref]").dataset.correctionRef)]);
      if(!current())return;
      for(const [el,checked] of assignments)el.checked=checked;
      $("variant-rebind").checked=false;
      $("variant-status").textContent="DNP選択JSON読込済み"+(rebound?"（新しいマニフェストへ選択のみ引継ぎ）":"")+" · 独立再検証が必要です。発注不可。";
    }catch(e){if(current())$("variant-status").textContent="読込不可: "+e.message;}
  };
  $("correction-rows").addEventListener("input",event=>{
    if(event.target.matches("[data-variant-dnp]")){
      variantLoadToken++;
      $("variant-status").textContent="DNP選択変更。JSONを再保存してください。";return;
    }
    correctionLoadToken++;
    if($("correction-status").textContent==="補正JSON読込中…")
      $("correction-status").textContent="入力が変更されたため読込を取り消しました。";
  });
  $("correction-load").onchange=async event=>{
    const file=event.target.files?.[0];
    event.target.value="";
    if(!file)return;
    plotButtons();
    const saved=correctionTemplate,token=++correctionLoadToken;
    const fields=()=>Array.from($("correction-rows").querySelectorAll("[data-correction-field]"));
    const initial=JSON.stringify(fields().map(el=>el.value));
    const current=()=>token===correctionLoadToken&&saved&&saved===correctionTemplate&&
      saved===renderedCorrection&&saved.active===active&&saved.base===catalog()&&saved.epoch===epoch&&!plotController&&
      initial===JSON.stringify(fields().map(el=>el.value));
    try{
      if(!current())return;
      if(file.size<1||file.size>2000000)throw Error("補正JSONは2 MB以下にしてください");
      $("correction-status").textContent="補正JSON読込中…";
      const raw=await file.text();
      if(!current())return;
      const next=restoreCommonCorrections(saved.value,JSON.parse(raw));
      const byRef=new Map(next.placements.map(p=>[p.ref,p]));
      const assignments=fields().map(el=>{
        const row=byRef.get(el.closest("[data-correction-ref]").dataset.correctionRef);
        return [el,row[el.dataset.correctionField]??""];
      });
      if(!current())return;
      for(const [el,value] of assignments)el.value=value;
      $("correction-status").textContent="補正JSON読込済み · 独立再検証が必要です。発注不可。";
    }catch(e){if(current())$("correction-status").textContent="読込不可: "+e.message;}
  };
  function plotButtons(){
    const p=active?.document.project;
    $("plots").disabled=!!plotController||!p?.zones?.length||!p?.silkscreen?.length;
    $("parts").disabled=$("plots").disabled;
    $("plots-cancel").disabled=!plotController;
    const valid=!!correctionTemplate&&correctionTemplate.active===active&&correctionTemplate.base===catalog()&&correctionTemplate.epoch===epoch;
    $("correction-template").disabled=!!plotController||!valid;
    syncCorrectionEditor(valid);
    $("correction-editor").disabled=!!plotController||!valid;
    if(plotController){correctionLoadToken++;variantLoadToken++;
      if($("variant-status").textContent==="DNP選択JSON読込中…")$("variant-status").textContent="製造処理を開始したため読込を取り消しました。";}
  }
  function invalidatePlots(message="製造参考ZIP未取得"){
    const controller=plotController;plotController=null;correctionTemplate=null;controller?.abort();
    plotStatus(message);plotButtons();
  }
  function renderClearance(){
    if(!active)return;
    const output=$("clearance-status");
    const scope="確定済み配線・貫通ビア・対応パッド・矩形基板端のみ（未確定候補・ゾーン・穴・丸角SMD・接続性は対象外）。独立DRCではありません・発注不可。";
    try{
      const report=inspectCommonPreviewClearance(active.document.project,{...active.report.preview,segments:active.report.clearanceSegments},$("clearance").valueAsNumber);
      output.textContent=scope+"\n"+formatSideClearance(report);
    }catch(e){output.textContent=scope+"\n検査未完了: "+e.message;}
  }
  function viaRuleText(project){
    const scope="モデル上の貫通ビア穴のみ（全ネット・全層を通して1穴1回。部品穴・穴と銅箔・実ドリルファイルは対象外）。独立DRCではありません・発注不可。";
    try{
      const rules={minDrill:$("rule-drill").valueAsNumber,minAnnular:$("rule-annular").valueAsNumber,minGap:$("rule-gap").valueAsNumber};
      return scope+"\n"+formatViaHoles(inspectCommonViaHoles(project,rules));
    }catch(e){return scope+"\n検査未完了: "+e.message;}
  }
  function renderViaRules(){
    if(active)$("via-rule-status").textContent=viaRuleText(active.document.project);
  }
  $("clearance").addEventListener("input",()=>{renderClearance();clearRouteCheck();});
  for(const id of ["rule-drill","rule-annular","rule-gap"])$(id).addEventListener("input",()=>{renderViaRules();clearRouteCheck();});
  for(const id of ["route-form","via-next"]){
    $(id).addEventListener("input",clearRouteCheck);
    $(id).addEventListener("change",clearRouteCheck);
  }
  function accept(next,mode="edit"){
    clearExternal();
    if(mode==="open"){undo.length=redo.length=0;$("batch").value="";}
    else if(mode==="edit"&&active&&JSON.stringify(active.document)!==JSON.stringify(next.document)){
      pushHistory(undo,active.document);redo.length=0;
    }
    active=next;resetGraphic();epoch++;invalidatePlots();historyButtons();
    $("controls").disabled=false;
    $("select").replaceChildren();opt("","新規");
    for(const {kind,item:l} of objects())opt(l.id,l.id+" / "+l.layer+" / "+(kind==="label"?l.text:"直線"));
    $("select").value="";choose();
    const project=next.document.project,four=project.schemaVersion===4;
    function optionsFor(id,values){
      const select=$(id);select.replaceChildren();
      for(const [value,label] of values){const e=document.createElement("option");e.value=value;e.textContent=label;select.append(e);}
    }
    optionsFor("zone-select",[["","新規"],...(project.zones??[]).map(z=>[z.id,z.id+" / "+z.net+" / "+z.layer])]);
    optionsFor("zone-net",project.nets.map(n=>[n.name,n.name]));
    optionsFor("component",project.components.map(c=>[c.ref,c.ref+" / "+c.lcsc]));
    optionsFor("route",[["","新規"],...project.routes.map(r=>[r.id,r.id+" / "+r.net])]);
    const pins=project.nets.flatMap(n=>n.pins.map(p=>[JSON.stringify({ref:p.ref,pin:p.pin}),p.ref+"."+p.pin+" / "+n.name]));
    for(const id of ["route-from","route-to"])optionsFor(id,pins);
    for(const id of ["zone-layer","route-layer","view"]){
      const select=$(id);
      for(const o of select.options)if(o.value==="inner1"||o.value==="inner2")o.disabled=!four;
      // Reset a now-illegal selection explicitly, including a select with no selected option.
      if(!select.selectedOptions.length||select.selectedOptions[0].disabled)select.value=id==="view"?"all":"top";
    }
    $("zone-submit").disabled=!project.nets.length;
    chooseZone();choosePlacement();chooseRoute();draw();renderClearance();renderViaRules();
    $("board").disabled=typeof next.report.board!=="string";
    status("共通"+(next.document.project.schemaVersion===4?"4":"2")+"層：表面 "+next.report.silkStrokes.top+" / 裏面 "+next.report.silkStrokes.bottom+" 線分 / 未充填ゾーン "+(next.document.project.zones??[]).length+"。独立DRC未実行・発注不可");
  }
  const artworkOptions=()=>({...options(),includeRouteIdentity:true});
  function open(doc){
    const next=openCommonZonedSilkEditorDocument(catalog(),doc,artworkOptions());
    if(!active||confirmReplace()){accept(next,"open");return true;}
    return false;
  }
  function guard(fn){try{fn();}catch(e){status("拒否（以前の設計を保持）："+e.message);}}
  function restoreHistory(from,to){
    if(!active||!from.length)return;
    const next=openCommonZonedSilkEditorDocument(catalog(),from.at(-1),artworkOptions());
    pushHistory(to,active.document);from.pop();accept(next,"restore");
  }
  $("undo").onclick=()=>guard(()=>restoreHistory(undo,redo));
  $("redo").onclick=()=>guard(()=>restoreHistory(redo,undo));
  $("batch-form").onsubmit=e=>{e.preventDefault();guard(()=>{
    if(!active)throw Error("共通設計を読み込んでください");
    const next=batchCommonZonedSilkEditorDocument(catalog(),active.document,JSON.parse($("batch").value),artworkOptions());
    accept(next);$("batch").value="";
  });};
  $("external-load").onchange=async()=>{
    const file=$("external-load").files[0];$("external-load").value="";
    if(!file)return;
    clearExternal("外部候補を照合中…");
    const token=externalToken,before=active,revision=epoch,base=catalog();
    const current=()=>token===externalToken&&active===before&&epoch===revision&&catalog()===base;
    $("external-cancel").disabled=false;
    try{
      if(!before||!base||file.size>12000000)throw Error("設計を開き、12 MB以下の候補を指定してください");
      const bundle=JSON.parse(await file.text());
      if(!current())return;
      const result=await verifyExternalArtworkCandidate(bundle,before.document,hasLocalEvidence(before.document),
        edits=>batchCommonZonedSilkEditorDocument(base,before.document,edits,artworkOptions()));
      if(!current())return;
      external={...result,before,revision,base};
      $("external-edits").value=JSON.stringify(result.edits,null,2);
      $("external-status").textContent="照合・再実行済み "+result.edits.length+" 操作。未採用・独立DRC未実行・発注不可";
      $("external-adopt").disabled=false;
    }catch(e){if(current())clearExternal("外部候補拒否："+e.message);}
    finally{if(token===externalToken&&!current())clearExternal("編集元が変更されたため候補を破棄しました");}
  };
  $("external-cancel").onclick=()=>clearExternal("外部候補を取り消しました");
  $("external-adopt").onclick=()=>{
    if(!external||active!==external.before||epoch!==external.revision||catalog()!==external.base){
      clearExternal("編集元が変更されたため候補を破棄しました");return;
    }
    if(!window.confirm("表示した外部編集候補を現在の共通設計に採用しますか？ 未検証・発注不可です。"))return;
    const next=external.next;
    guard(()=>{accept(next);$("external-status").textContent="外部候補採用済み（Undo可能・独立DRC未実行・発注不可）";});
  };
  for(const n of [2,4])$(n===2?"copy-two":"copy-four").onclick=()=>guard(()=>{
    clearExternal();epoch++;invalidatePlots();const doc=source(n);if(!doc)throw Error("対象の共通設計を開始してください");open(doc);
  });
  $("load").onchange=async()=>{
    const file=$("load").files[0];$("load").value="";
    if(!file)return;
    clearExternal();const request=++epoch;invalidatePlots();
    status("JSON読込中…（以前の設計を保持）");
    try{
      if(file.size<1||file.size>4000000)throw Error("入力上限4 MB");
      const raw=await file.text();
      if(request!==epoch)return;
      const parsed=JSON.parse(raw);
      if(parsed?.format===commonVariantProjectFormat){
        const incoming=readCommonVariantProject(raw);
        if(new Blob([incoming.documentJson]).size>2000000)throw Error("設計JSON入力上限2 MB");
        if(open(incoming.document))status($("status").textContent+"。DNP設定は未読込：参考ZIP再取得後に同じ統合ファイルを追加読込してください");
      }else{
        if(file.size>2000000)throw Error("入力上限2 MB");
        open(parsed);
      }
    }catch(e){if(request===epoch)status("読込拒否（以前の設計を保持）："+e.message);}
  };
  $("select").onchange=choose;$("kind").onchange=fields;$("view").onchange=draw;
  const num=id=>$(id).valueAsNumber;
  $("form").onsubmit=e=>{e.preventDefault();guard(()=>{
    const o=selection(),kind=$("kind").value,at={x:num("x"),y:num("y")};
    const edit={type:(o?"update":"add")+"-silk-"+kind,layer:$("layer").value,width:num("width")};
    if(o)edit.id=o.item.id;
    if(kind==="line"){edit.from=at;edit.to={x:num("x2"),y:num("y2")};}
    else{edit.at=at;edit.text=$("text").value;edit.height=num("height");}
    accept(editCommonZonedSilkEditorDocument(catalog(),active.document,edit,artworkOptions()));
  });};
  $("remove").onclick=()=>guard(()=>{
    const o=selection();if(!o)throw Error("オブジェクトを選択してください");
    accept(editCommonZonedSilkEditorDocument(catalog(),active.document,{type:"remove-silk-"+o.kind,id:o.item.id},artworkOptions()));
  });
  function chooseZone(){
    const z=(active?.document.project.zones??[]).find(z=>z.id===$("zone-select").value);
    $("zone-remove").disabled=!z;
    if(z){
      $("zone-net").value=z.net;$("zone-layer").value=z.layer;
      $("zone-clearance").value=z.clearance;
      for(const k of ["xMin","yMin","xMax","yMax"])$("zone-"+k).value=z.bounds[k];
    }
  }
  $("zone-select").onchange=chooseZone;
  $("zone-form").onsubmit=e=>{e.preventDefault();guard(()=>{
    const id=$("zone-select").value;
    const edit={type:id?"update-zone":"add-zone",net:$("zone-net").value,layer:$("zone-layer").value,
      clearance:num("zone-clearance"),bounds:Object.fromEntries(["xMin","yMin","xMax","yMax"].map(k=>[k,num("zone-"+k)]))};
    if(id)edit.id=id;
    accept(editCommonZonedSilkEditorDocument(catalog(),active.document,edit,artworkOptions()));
  });};
  $("zone-remove").onclick=()=>guard(()=>{
    accept(editCommonZonedSilkEditorDocument(catalog(),active.document,{type:"remove-zone",id:$("zone-select").value},artworkOptions()));
  });
  function choosePlacement(){
    const c=active?.document.project.components.find(c=>c.ref===$("component").value);
    $("place").disabled=!c;
    if(c)for(const k of ["x","y","rotation"])$("pcb-"+k).value=c.pcb[k];
  }
  function chooseRoute(){
    const p=active?.document.project,r=p?.routes.find(r=>r.id===$("route").value);
    for(const id of ["route-from","route-to"])$(id).disabled=!!r;
    $("route-remove").disabled=!r;
    $("route-submit").disabled=!r&&(!p||!p.nets.some(n=>n.pins.length>=2));
    $("route-check").disabled=$("route-submit").disabled;
    if(r){
      for(const side of ["from","to"])$("route-"+side).value=JSON.stringify({ref:r[side].ref,pin:r[side].pin});
      $("route-layer").value=r.layer;$("route-width").value=r.width;$("route-points").value=JSON.stringify(r.waypoints);
    }else{
      $("route-points").value="[]";
    }
  }
  function clearPlacementDrag(restore){
    const drag=dragPlacement;dragPlacement=null;
    if(!drag)return;
    const surface=$("preview");
    if(drag.pointerId!==null&&surface.hasPointerCapture(drag.pointerId))surface.releasePointerCapture(drag.pointerId);
    if(restore)choosePlacement();
  }
  $("component").onchange=()=>{clearPlacementDrag(false);choosePlacement();draw();};
  for(const k of ["x","y","rotation"])$("pcb-"+k).oninput=()=>{
    if(dragPlacement){clearPlacementDrag(false);draw();}
  };
  $("route").onchange=()=>{resetGraphic();chooseRoute();draw();};
  $("graphic-mode").onchange=()=>{
    clearPlacementDrag(true);
    if(graphicStart&&!$("route").value){chooseRoute();$("route-from").selectedIndex=0;$("route-to").selectedIndex=0;}
    if(graphicWaypoint!==null||$("route").value)chooseRoute();
    graphicStart=graphicEnd=graphicWaypoint=null;$("via-next").checked=false;
    if($("graphic-mode").value==="route"){
      $("route").value="";chooseRoute();
      graphicStatus("始点パッド→基板上の中継点→同一ネットの終点パッド。配線追加で確定。");
    }else if($("graphic-mode").value==="edit-route"){
      if(!$("route").value){resetGraphic();graphicStatus("既存配線を選択してください");}
      else graphicStatus("中継点を選択して移動先をクリック。未選択なら末尾に追加。配線更新で確定。");
    }else if($("graphic-mode").value==="drag"){
      graphicStatus("未配線部品のパッドをドラッグ。部品配置更新で確定。");
    }else if($("graphic-mode").value==="place"){
      graphicStatus("部品を選び、基板上をクリックして座標入力。部品配置更新で確定。");
    }else graphicStatus("閲覧モード");
    draw();
  };
  function cancelGraphic(){
    if($("graphic-mode").value==="route"&&!$("route").value){
      chooseRoute();$("route-from").selectedIndex=0;$("route-to").selectedIndex=0;
    }
    if($("graphic-mode").value==="edit-route")chooseRoute();
    if($("graphic-mode").value==="place")choosePlacement();
    resetGraphic();draw();
  }
  $("graphic-cancel").onclick=cancelGraphic;
  $("route-points").oninput=()=>{graphicWaypoint=null;if(["route","edit-route"].includes($("graphic-mode").value))draw();};
  $("preview").onkeydown=e=>{if(e.key==="Escape"){e.preventDefault();cancelGraphic();}};
  const surface=$("preview");
  function updatePlacementDrag(e){
    const d=dragPlacement;
    if(!d||d.pointerId!==e.pointerId)return false;
    if(!d.moved&&Math.hypot(e.clientX-d.clientX,e.clientY-d.clientY)<3)return false;
    d.moved=true;
    try{
      d.point=dragPlacementTarget(d.origin,d.press,boardPoint(e,false),active.document.project.board);
      $("pcb-x").value=d.point.x;$("pcb-y").value=d.point.y;
      graphicStatus("配置候補 "+d.ref+" ("+d.point.x+", "+d.point.y+") mm。部品配置更新で確定。");
      draw();return true;
    }catch(err){
      d.point=null;choosePlacement();draw();graphicStatus("図上指定拒否："+err.message);return false;
    }
  }
  surface.onpointerdown=e=>{
    if(!active||$("graphic-mode").value!=="drag"||e.button!==0||!e.isPrimary||dragPlacement?.pointerId!=null)return;
    const key=e.target.closest("[data-common-silk-pad]")?.getAttribute("data-common-silk-pad");
    if(!key)return;
    try{
      const ref=JSON.parse(key).ref,p=active.document.project,c=p.components.find(c=>c.ref===ref);
      if(!c)throw Error("部品を選択してください");
      if(p.routes.some(r=>r.from.ref===ref||r.to.ref===ref))throw Error("接続配線を先に削除してください");
      const press=boardPoint(e,false);
      clearPlacementDrag(true);
      surface.setPointerCapture(e.pointerId);
      $("component").value=ref;choosePlacement();
      dragPlacement={pointerId:e.pointerId,ref,origin:{...c.pcb},press,clientX:e.clientX,clientY:e.clientY,moved:false,point:null};
      e.preventDefault();surface.focus({preventScroll:true});
      graphicStatus("部品 "+ref+" をドラッグ中");draw();
    }catch(err){graphicStatus("図上指定拒否："+err.message);}
  };
  surface.onpointermove=e=>{updatePlacementDrag(e);};
  surface.onpointerup=e=>{
    if(!dragPlacement||dragPlacement.pointerId!==e.pointerId)return;
    if(updatePlacementDrag(e)){dragPlacement.pointerId=null;}
    else{clearPlacementDrag(true);draw();graphicStatus("配置ドラッグを取り消しました");}
  };
  surface.onpointercancel=surface.onlostpointercapture=e=>{
    if(!dragPlacement||dragPlacement.pointerId!==e.pointerId)return;
    clearPlacementDrag(true);draw();graphicStatus("配置ドラッグを取り消しました");
  };
  $("preview").onclick=e=>{
    const mode=$("graphic-mode").value;
    if(!active||mode==="none"||mode==="drag")return;
    try{
      if(mode==="place"){
        const c=active.document.project.components.find(c=>c.ref===$("component").value);
        if(!c)throw Error("部品を選択してください");
        const p=boardPoint(e);$("pcb-x").value=p.x;$("pcb-y").value=p.y;
        graphicStatus("配置候補 "+c.ref+" ("+p.x+", "+p.y+") mm。部品配置更新で確定。");
        return;
      }
      if(mode==="edit-route"){
        if(!active.document.project.routes.some(r=>r.id===$("route").value))throw Error("既存配線を選択してください");
        let points=JSON.parse($("route-points").value);
        if(!Array.isArray(points)||points.length>100||!points.every(p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y)))throw Error("中継点JSONが不正です");
        const handle=e.target.closest("[data-common-silk-waypoint]");
        if(handle){
          const i=Number(handle.getAttribute("data-common-silk-waypoint"));
          if(!Number.isInteger(i)||i<0||i>=points.length)throw Error("中継点が見つかりません");
          graphicWaypoint=i;graphicStatus("中継点 "+(i+1)+" の移動先を指定してください");
        }else{
          const point=boardPoint(e);
          if(graphicWaypoint!==null){
            if($("via-next").checked)throw Error("ビア追加は中継点の移動とは別に指定してください");
            if(graphicWaypoint>=points.length)throw Error("中継点が見つかりません");
            points[graphicWaypoint]={...points[graphicWaypoint],...point};graphicWaypoint=null;
          }else{
            if(points.length>=100)throw Error("中継点は100点までです");
            if($("via-next").checked){points=stageVia(points,point);$("via-next").checked=false;}
            else points.push(point);
          }
          $("route-points").value=JSON.stringify(points);graphicStatus("中継点候補 "+points.length+" 件。配線更新で確定。");
        }
        draw();return;
      }
      if($("route").value)throw Error("新規配線のみ図上指定できます");
      const key=e.target.closest("[data-common-silk-pad]")?.getAttribute("data-common-silk-pad");
      if(key){
        const pin=JSON.parse(key),net=active.document.project.nets.find(n=>n.pins.some(p=>p.ref===pin.ref&&p.pin===pin.pin));
        if(!net)throw Error("論理ネットに属するパッドを指定してください");
        if($("via-next").checked)throw Error("ビアはパッド以外の基板上を指定してください");
        if(!graphicStart){
          graphicStart=key;$("route-from").value=key;
          graphicStatus("始点 "+pin.ref+"."+pin.pin+"。中継点または終点を指定。");
        }else{
          const start=JSON.parse(graphicStart);
          if(key===graphicStart||!net.pins.some(p=>p.ref===start.ref&&p.pin===start.pin))
            throw Error("異なる同一ネットの終点パッドを指定してください");
          graphicEnd=key;$("route-to").value=key;
          graphicStatus("終点 "+pin.ref+"."+pin.pin+"。配線追加で確定。");
        }
      }else{
        if(!graphicStart||graphicEnd)throw Error("始点と終点の間で中継点を指定してください");
        let points=JSON.parse($("route-points").value);
        if(!Array.isArray(points)||points.length>=100)throw Error("中継点は100点までです");
        const point=boardPoint(e);
        if($("via-next").checked){points=stageVia(points,point);$("via-next").checked=false;}
        else points.push(point);
        $("route-points").value=JSON.stringify(points);
        graphicStatus("中継点 "+points.length+" 件。終点パッドを指定してください。");
      }
      draw();
    }catch(err){graphicStatus("図上指定拒否："+err.message);}
  };
  $("placement-form").onsubmit=e=>{e.preventDefault();guard(()=>{
    if(dragPlacement?.pointerId!=null)throw Error("ドラッグを終了してください");
    accept(editCommonZonedSilkEditorDocument(catalog(),active.document,{type:"place",view:"pcb",ref:$("component").value,
      x:num("pcb-x"),y:num("pcb-y"),rotation:num("pcb-rotation")},artworkOptions()));
  });};
  function routeEdit(){
    if($("graphic-mode").value==="route"&&(!graphicStart||!graphicEnd||
      $("route-from").value!==graphicStart||$("route-to").value!==graphicEnd))
      throw Error("図上配線の始点と終点を指定してください");
    if($("graphic-mode").value==="edit-route"&&graphicWaypoint!==null)throw Error("中継点の移動先を指定してください");
    if($("via-next").checked&&["route","edit-route"].includes($("graphic-mode").value))throw Error("ビア位置を指定またはビア追加を解除してください");
    const id=$("route").value,edit={type:id?"update-route":"add-route",layer:$("route-layer").value,
      width:num("route-width"),waypoints:JSON.parse($("route-points").value)};
    if(id)edit.id=id;else for(const side of ["from","to"])edit[side]=JSON.parse($("route-"+side).value);
    return edit;
  }
  $("route-check").onclick=()=>{
    const output=$("route-check-status");
    const scope="未確定候補を含む全体の参考間隔（対応銅箔・基板端のみ。ゾーン・穴・丸角SMD・接続性は対象外）。独立DRCではありません・発注不可。";
    try{
      if(!active)throw Error("設計を開いてください");
      // The exact same admission and projection as submit, but never call accept.
      const next=editCommonZonedSilkEditorDocument(catalog(),active.document,routeEdit(),artworkOptions());
      const report=inspectCommonPreviewClearance(next.document.project,{...next.report.preview,segments:next.report.clearanceSegments},$("clearance").valueAsNumber);
      output.textContent=scope+"\n"+formatSideClearance(report)+"\n\n"+viaRuleText(next.document.project);
    }catch(e){output.textContent=scope+"\n候補検査未完了: "+e.message;}
  };
  $("route-form").onsubmit=e=>{e.preventDefault();guard(()=>{
    accept(editCommonZonedSilkEditorDocument(catalog(),active.document,routeEdit(),artworkOptions()));
  });};
  $("route-remove").onclick=()=>guard(()=>{
    accept(editCommonZonedSilkEditorDocument(catalog(),active.document,{type:"remove-route",id:$("route").value},artworkOptions()));
  });
  $("plots-cancel").onclick=()=>invalidatePlots("取得を取り消しました");
  const getPlots=async(includeParts)=>{
    if($(includeParts?"parts":"plots").disabled||plotController)return;
    const before=active,token=epoch,base=catalog(),controller=new AbortController();
    plotController=controller;correctionTemplate=null;plotButtons();
    const current=()=>plotController===controller&&active===before&&epoch===token&&catalog()===base;
    const timer=setTimeout(()=>controller.abort(),210000);
    const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
    try{
      if(!base||!globalThis.crypto?.subtle)throw Error("HTTPSまたはlocalhostが必要です");
      const next=openCommonZonedSilkEditorDocument(base,before.document,artworkOptions()),doc=next.document;
      const fourLayer=doc.project.schemaVersion===4;
      if(!doc.project.zones?.length||!doc.project.silkscreen?.length)throw Error("ゾーンとシルクの両方が必要です");
      checkConnectivity(doc.project.zones,next.report.preview.ratlines);
      const localEvidence=hasLocalEvidence(doc);
      if(localEvidence&&!window.confirm("独自部品の資料・型番・実装適合性は未検証です。発注不可の統合参考ZIPのため、設計と資料を同一オリジンのサービスに送信しますか？")){
        plotStatus("送信を取り消しました");return;
      }
      const source=new TextEncoder().encode(JSON.stringify({document:doc,localEvidence}));
      if(source.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
      const hash=await sha(source);
      if(!current())return;
      const endpoint=new URL(includeParts?"/api/common-artwork-parts-review":"/api/common-zoned-silk-plots",location.origin);
      const opts={cache:"no-store",redirect:"error",credentials:"same-origin",signal:controller.signal};
      plotStatus("統合製造参考サービスを確認中…");
      const info=await readServiceJson(await fetch(endpoint,opts),8192,current);
      if(!current())return;
      if(info?.service!==(includeParts?"pcbwb-common-artwork-parts-review-v1":"pcbwb-common-zoned-silk-plots-v1")||info.orderReady!==false||
        JSON.stringify(info.copperLayers)!=="[2,4]"||info.localEvidenceOptIn!==true||
        info.assemblyVerified!==false||(includeParts?(info.partsReview!==true||info.correctionsRequired!==true):info.silkQualified!==false))throw Error("未対応の統合製造参考サービス");
      plotStatus("KiCad銅箔充填・独立DRC・Gerber/ドリル・シルク照合中…");
      const response=await fetch(endpoint,{...opts,method:"POST",headers:{"Content-Type":"application/json"},body:source});
      if(!current()){await response.body?.cancel();return;}
      if(!response.ok||!response.headers.get("content-type")?.startsWith("application/zip")||
        response.headers.get("X-PCBWB-Source-SHA256")!==hash){
        await response.body?.cancel();throw Error("統合参考ZIP応答または入力照合が不正です (HTTP "+response.status+")");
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
      const bundleSha256=await sha(bytes);
      if(size<4||bytes[0]!==80||bytes[1]!==75||bytes[2]!==3||bytes[3]!==4||
        response.headers.get("X-PCBWB-Bundle-SHA256")!==bundleSha256)throw Error("統合参考ZIPのハッシュ照合に失敗しました");
      if(!current())return;
      const {hostedCommonZonedSilkPlotSummary,hostedCommonArtworkPartsSummary}=await import("./browser-independent-review-project.js");
      const result=await (includeParts?hostedCommonArtworkPartsSummary:hostedCommonZonedSilkPlotSummary)(bytes,source,{fourLayer});
      if(!current())return;
      if(controller.signal.aborted)throw Error("取得時間上限");
      const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"})),a=document.createElement("a");
      a.href=url;a.download="PCBWB-COMMON-"+(fourLayer?"FOUR":"TWO")+"-LAYER-ZONED-SILK-"+(includeParts?"PARTS-":"")+"DO-NOT-ORDER.zip";
      document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      if(includeParts)correctionTemplate={active:before,base,epoch:token,value:result.correctionTemplate,snapshot:result.correctionSnapshot,bundleSha256};
      plotStatus("統合製造参考ZIP取得（発注不可） · ゾーン "+result.zoneCount+" 件 · シルク表 "+result.silkStrokes.top+" / 裏 "+result.silkStrokes.bottom+
        " 線分 · 警告 "+result.findings+" 件 · エラー 0 / 未接続 0 · "+(includeParts?"部品 "+result.partCount+" 件・実装中心/回転補正未検証・入力JSON保存可能・発注不可":"BOM/CPL未対応"));
    }catch(e){if(current())plotStatus("取得不可: "+(controller.signal.aborted?"取得時間上限":e.message));}
    finally{clearTimeout(timer);if(plotController===controller){plotController=null;plotButtons();}}
  };

  async function getCorrectedTables(variant=false){
    if(plotController)return;
    const status=s=>{$(variant?"variant-status":"correction-status").textContent=s;};
    let input,selection;
    try{input=readCorrection(true);if(variant)selection=readVariant();}catch(e){status("取得不可: "+e.message);return;}
    const saved=correctionTemplate,controller=new AbortController();
    plotController=controller;plotButtons();
    const current=()=>plotController===controller&&correctionTemplate===saved&&active===saved.active&&catalog()===saved.base&&epoch===saved.epoch;
    const timer=setTimeout(()=>controller.abort(),210000);
    const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
    try{
      const source=new TextEncoder().encode(JSON.stringify({bundleSha256:saved.bundleSha256,corrections:input,...(variant?{selection}:{})}));
      if(source.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
      const requestHash=await sha(source);
      if(!current())return;
      const endpoint=new URL(variant?"/api/common-artwork-variant":"/api/common-artwork-correction",location.origin);
      const opts={cache:"no-store",redirect:"error",credentials:"same-origin",signal:controller.signal};
      status("実装補正サービスを確認中…");
      const info=await readServiceJson(await fetch(endpoint,opts),8192,current);
      if(!current())return;
      if(info?.service!==(variant?"pcbwb-common-artwork-variant-v1":"pcbwb-common-artwork-correction-v1")||info.orderReady!==false||info.assemblyVerified!==false||
         info.requiresLatestPartsSnapshot!==true||info.snapshotTtlSeconds!==3600||(variant&&info.pasteAdjusted!==false))throw Error("未対応の実装補正サービス");
      status("配置原点・Gerber外形を独立再検証中…");
      const response=await fetch(endpoint,{...opts,method:"POST",headers:{"Content-Type":"application/json"},body:source});
      if(!current()){await response.body?.cancel();return;}
      if(!response.ok||!response.headers.get("content-type")?.startsWith("application/zip")||
         response.headers.get("X-PCBWB-Source-SHA256")!==requestHash){
        await response.body?.cancel();throw Error("補正ZIP応答または入力照合が不正です (HTTP "+response.status+")。期限切れの場合は部品表付きZIPから再取得してください。");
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
         response.headers.get("X-PCBWB-Bundle-SHA256")!==await sha(bytes))throw Error("補正ZIPのハッシュ照合に失敗しました");
      if(!current())return;
      const {hostedCommonCorrectionSummary,hostedCommonVariantSummary}=await import("./browser-independent-review-project.js");
      const result=await (variant?hostedCommonVariantSummary(bytes,input,saved.snapshot,selection):hostedCommonCorrectionSummary(bytes,input,saved.snapshot));
      if(!current())return;
      if(controller.signal.aborted)throw Error("取得時間上限");
      const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"})),a=document.createElement("a");
      a.href=url;a.download=variant?"PCBWB-COMMON-JLCPCB-VARIANT-DO-NOT-ORDER.zip":"PCBWB-COMMON-JLCPCB-TABLES-DO-NOT-ORDER.zip";
      document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      status((variant?"DNP再検証済み参考BOM/CPL ZIP取得":"補正再検証済み参考BOM/CPL ZIP取得")+" · 部品 "+result.count+" 件 · 発注不可");
    }catch(e){if(current())status("取得不可: "+(controller.signal.aborted?"取得時間上限":e.message));}
    finally{clearTimeout(timer);if(plotController===controller){plotController=null;plotButtons();}}
  }
  $("correction-review").onclick=()=>getCorrectedTables(false);
  $("variant-review").onclick=()=>getCorrectedTables(true);
  $("plots").onclick=()=>getPlots(false);
  $("parts").onclick=()=>getPlots(true);
  $("correction-template").onclick=()=>guard(()=>{
    plotButtons();
    if($("correction-template").disabled||!correctionTemplate?.value)throw Error("現在の設計の部品表付き参考ZIPを取得してください");
    download("DO_NOT_ORDER-common-artwork-corrections.json",JSON.stringify(correctionTemplate.value,null,2));
  });
  $("correction-draft").onclick=()=>saveCorrection(false);
  $("correction-complete").onclick=()=>saveCorrection(true);
  $("save").onclick=()=>guard(()=>download("DO_NOT_ORDER-common-silk.json",JSON.stringify(active.document)));
  $("board").onclick=()=>guard(()=>{
    if(typeof active.report.board!=="string")throw Error("参考基板を生成できません");
    download("DO_NOT_ORDER-common-silk.kicad_pcb",active.report.board);
  });
}
