// Opt-in working copy mounted in the normal editor. Never writes autosave.
import {parseLocalCommand,runLocalCommand,LOCAL_COMMAND_LIMIT,localGraphicEdit,localMoveRouteWaypoint,localInsertRouteWaypoint,localRemoveRouteWaypoint,localThtConnectivityView,localThtRegistrationPads} from "./local-tht-command.js";
import {appendRouteWaypoint,routeDraftCopper} from "./route-geometry.js";
import {attachGraphicEditor} from "./editor-graphics.js";
import {offerShapedReview} from "./shaped-review-handoff.js";
import {localThtSchematicView,exportLocalThtLogicalBundle,exportLocalThtAssemblyReview,checkCommonZoneConnectivityCandidate,prepareLocalShapedPlatedReview} from "./round-tht-migration.js";
export function mountLocalThtEditor(parent,{catalog,download,confirmReplace,readServiceJson}){
  const panel=document.createElement("details");
  panel.id="local-tht-common-panel";
  panel.innerHTML=`<summary>独自THT部品の回路図・PCB共通設計（2層・4層ドラフト）</summary>
  <p>独立した作業コピー。LCSC番号を持たないめっきスルーホールを登録し、論理接続・配置・配線を編集できます。JSON操作は人間・AIで共通です。独立DRC未実行、発注不可。</p>
  <label>設計名<input id="local-tht-name" value="Local board" maxlength="100"></label>
  <label>幅 mm<input id="local-tht-width" type="number" value="40" step="any"></label>
  <label>高さ mm<input id="local-tht-height" type="number" value="30" step="any"></label>
  <button type="button" id="local-tht-new">空の設計を作成</button>
  <label>設計・論理JSON読込（論理は仮配置・配線なし）<input id="local-tht-load" type="file" accept=".json,application/json"></label>
  <p id="local-tht-status" role="status">未読込</p>
  <fieldset id="local-tht-controls" disabled>
  <label>編集コマンドJSON（1～64件、一括反映）<textarea id="local-tht-command" rows="8" spellcheck="false"></textarea></label>
  <p>例: {"type":"edit","edits":[{"type":"add-local-component","id":"header","x":0,"y":0,"rotation":0}]}</p>
  <p>登録: register-local-tht（id, reference）、削除: remove-local-tht / remove-component、配置: place、接続: connect-pins、配線: add-route、削除: remove-route。詳細な入力形式はJSONモデルとCLIで共通です。</p>
  <button type="button" id="local-tht-apply">一括編集を反映</button>
  <h3>現在の設計名・寸法・識別子の変更</h3>
  <p>基板中心を維持します。既存のパッド・配線・ビアが収まらない寸法は拒否します。</p>
  <label>設計名<input id="local-tht-edit-name" maxlength="100"></label>
  <label>幅 mm<input id="local-tht-edit-width" type="number" step="any"></label>
  <label>高さ mm<input id="local-tht-edit-height" type="number" step="any"></label>
  <button type="button" id="local-tht-edit-board">名前・寸法を反映</button>
  <label>部品番号<select id="local-tht-ref-select"></select></label>
  <label>新しい部品番号<input id="local-tht-ref-name" maxlength="7"></label>
  <button type="button" id="local-tht-rename-ref">部品番号を変更</button>
  <button type="button" id="local-tht-remove-ref">選択部品を削除</button>
  <label>接続済み端子<select id="local-tht-disconnect-pin"></select></label>
  <button type="button" id="local-tht-disconnect">選択端子を切断</button>
  <label>配線<select id="local-tht-route-select"></select></label>
  <label>選択配線の幅 mm<input id="local-tht-edit-route-width" type="number" min="0.05" max="5" step="any"></label>
  <button type="button" id="local-tht-update-route-width" disabled>選択配線の幅を変更</button>
  <label>選択配線の開始銅箔層<select id="local-tht-edit-route-layer" disabled></select></label>
  <label>選択配線の経由点・ビア（JSON、基板中心 mm）<textarea id="local-tht-edit-route-points" rows="5" spellcheck="false" disabled></textarea></label>
  <p>例: [{"x":0,"y":3}]。ビアは既存と同じ形式です。空の配列は直線。端子・ネット・配線幅は保持します。</p>
  <button type="button" id="local-tht-update-route-geometry" disabled>選択配線の経路を変更</button>
  <button type="button" id="local-tht-remove-route">選択配線を削除</button>
  <p>配線削除は論理接続を保持します。部品削除には先に配線と論理接続を解除してください。登録部品定義は保持します。</p>
  <label>ネット<select id="local-tht-net-select"></select></label>
  <label>新しいネット名<input id="local-tht-net-name" maxlength="32"></label>
  <button type="button" id="local-tht-rename-net">ネット名を変更</button>
  <button type="button" id="local-tht-upgrade-four">4層ドラフトへ変換</button>
  <button type="button" id="local-tht-save">設計JSON保存</button>
  <button type="button" id="local-tht-logical">論理ネットリスト保存（配置・配線なし）</button>
  <button type="button" id="local-tht-parts-review">部品表（参考CSV）</button>
  <button type="button" id="local-tht-placement-review">配置表（参考CSV）</button>
  <p>配置座標は基板中心・モデル基準点です。重心・実装回転・在庫未検証のためJLCPCBへアップロードしないでください。</p>
  <button type="button" id="local-tht-board">KiCad参考基板保存</button>
  <button type="button" id="local-tht-fabrication">独立DRC・Gerber・ドリル参考ZIP取得</button>
  <button type="button" id="local-tht-fabrication-parts">独立照合済み部品表・配置表を含む参考ZIP取得</button>
  <button type="button" id="local-tht-fabrication-zone" disabled>銅箔充填・独立DRC・製造参考ZIP取得</button>
  <button type="button" id="local-tht-fabrication-shaped" disabled>新パッド形状：独立DRC・Gerber・ドリル参考ZIP取得</button>
  <button type="button" id="local-tht-fabrication-shaped-parts" disabled>新パッド形状：部品・配置参考CSVを含むZIP取得</button>
  <button type="button" id="local-tht-fabrication-shaped-zone" disabled>新パッド形状：銅箔充填・製造参考ZIP取得</button>
  <button type="button" id="local-tht-fabrication-shaped-zone-parts" disabled>新パッド形状：銅箔充填・部品配置参考CSV付きZIP取得</button>
  <p>矩形・長円形を含む設計専用（ゾーンなしは配線済み必須、ゾーンありは独立充填・接続検証）。PCB投影のみを送信します。参考CSVは基準点であり、実装重心・実装回転・供給元未検証。正式BOM/CPL・シルク・実装資格なし、発注不可。</p>
  <button type="button" id="local-tht-shaped-review-direct" disabled>現在の設計で実装根拠レビューを開く</button><button type="button" id="local-tht-shaped-review-source" disabled>実装根拠レビュー用の検証JSONを保存</button><p><a href="shaped-evidence-editor.html">新パッド形状の実装補正・別図面照合（新規検証または参考ZIP）</a></p>
  <button type="button" id="local-tht-fabrication-cancel" disabled>製造ZIP取得を中止</button>
  <p id="local-tht-fabrication-status" role="status">同一オリジンの製造レビューサービスが必要です。GitHub Pages単体では実行できません。</p>
  <h3>独自THT部品を登録・配置（参考形状）</h3>
  <p>メーカー図面等を参照して入力してください。寸法・実在性の認証や製造承認は行いません。矩形・長円形は専用の参考ZIPで独立製造照合できます（配線済み・ゾーンなし）。円形のみの登録は従来形式のままです。</p>
  <label>部品ID<input id="local-tht-part-id" maxlength="40"></label>
  <label>型番・名称<input id="local-tht-part-name" maxlength="512"></label>
  <label>パッケージ<input id="local-tht-part-package" maxlength="512"></label>
  <label>資料URL（HTTPS）<input id="local-tht-part-source" type="url" maxlength="512"></label>
  <label>図面番号・版<input id="local-tht-part-drawing" maxlength="512"></label>
  <label>座標基準・上面視<input id="local-tht-part-datum" maxlength="512"></label>
  <label>ピン数<select id="local-tht-part-count"></select></label>
  <table><thead><tr><th>Pin</th><th>X mm</th><th>Y mm</th><th>形状</th><th>銅箔幅・径 mm</th><th>高さ mm（円形以外）</th><th>穴径 mm</th></tr></thead>
  <tbody id="local-tht-part-pads"></tbody></table>
  <button type="button" id="local-tht-register">参考部品を登録</button>
  <label>登録部品<select id="local-tht-part-picker"></select></label>
  <label>PCB X mm<input id="local-tht-part-x" type="number" step="any" value="0"></label>
  <label>PCB Y mm<input id="local-tht-part-y" type="number" step="any" value="0"></label>
  <label>回転<select id="local-tht-part-rotation"><option>0</option><option>90</option><option>180</option><option>270</option></select></label>
  <button type="button" id="local-tht-part-place">登録部品を配置</button>
  <button type="button" id="local-tht-part-remove">未使用の登録部品を削除</button>
  <h3>回路図上で編集（論理シンボル・参考）</h3>
  <p>端子を2つ選択して結線、Shift+空白クリックで経由点を追加。部品のドラッグ・矢印キーで移動、Rで回転。線のDeleteは図形のみ削除（ネットは保持）、端子のShift+Deleteは電気的切断（接続済みPCB配線があれば拒否）。ラベル・分岐・電気的な線分分割はこのモードでは未対応です。</p>
  <svg id="local-tht-schematic" role="group" aria-label="回路図端子と配線" style="display:block;width:100%;max-width:720px;height:320px;background:#19232e;color:#e5e7eb;touch-action:none"></svg>
  <h3>PCB上で編集（上面視・参考）</h3>
  <label>操作<select id="local-tht-mode"><option value="connect">端子間の論理接続</option><option value="route">手動配線</option><option value="move">部品移動</option><option value="edit-route">既存配線の経由点移動・削除</option><option value="insert-route">既存配線の経由点追加</option></select></label>
  <label>配線幅 mm<input id="local-tht-route-width" type="number" value="0.25" min="0.05" max="5" step="0.05"></label>
  <label>開始銅箔層<select id="local-tht-layer"><option value="top">表</option><option value="bottom">裏</option></select></label>
  <label>ビア外径 mm<input id="local-tht-via-diameter" type="number" value="0.8" step="any"></label>
  <label>ビア穴径 mm<input id="local-tht-via-drill" type="number" value="0.4" step="any"></label>
  <label><input type="checkbox" id="local-tht-via-next">次の経由点に貫通ビアを追加</label>
  <label id="local-tht-via-target-label" hidden>ビア移動先<select id="local-tht-via-target"><option value="top">表</option><option value="inner1">内層1</option><option value="inner2">内層2</option><option value="bottom">裏</option></select></label>
  <button type="button" id="local-tht-undo-point">最後の仮経由点を削除</button>
  <button type="button" id="local-tht-remove-point" disabled>選択した通常経由点を削除</button>
  <button type="button" id="local-tht-cancel">選択・仮配線を解除</button>
  <p id="local-tht-selection" aria-live="polite"></p>
  <svg id="local-tht-preview" role="group" aria-label="PCB端子と配線" style="display:block;width:100%;max-width:720px;height:320px;background:#152d25;touch-action:manipulation"></svg>
  <label>充填結果の表示層<select id="local-tht-fill-layer" disabled></select></label>
  <label><input type="checkbox" id="local-tht-show-trace-gaps" disabled> 検証済み設計でも配線のみの未接続線を表示</label>
  <p id="local-tht-fill-status" role="status">未充填：製造レビュー後に実際の銅箔形状を表示します。</p>
  <h3>矩形銅箔ゾーン（設計輪郭）</h3>
  <p>設計輪郭とレビュー済みの実充填形状は別表示です。未充填のKiCad基板と通常の製造ZIPは出力できません。配線済み設計は専用の銅箔充填レビューを利用できます。</p>
  <label>ゾーン<select id="local-tht-zone-select"></select></label>
  <label>ネット<select id="local-tht-zone-net"></select></label>
  <label>層<select id="local-tht-zone-layer"></select></label>
  <label>X最小 mm<input id="local-tht-zone-xMin" type="number" step="any" value="-5"></label>
  <label>X最大 mm<input id="local-tht-zone-xMax" type="number" step="any" value="5"></label>
  <label>Y最小 mm<input id="local-tht-zone-yMin" type="number" step="any" value="-5"></label>
  <label>Y最大 mm<input id="local-tht-zone-yMax" type="number" step="any" value="5"></label>
  <label>クリアランス mm<input id="local-tht-zone-clearance" type="number" step="any" value="0.2"></label>
  <button type="button" id="local-tht-zone-add">輪郭を追加</button>
  <button type="button" id="local-tht-zone-update">選択した輪郭を更新</button>
  <button type="button" id="local-tht-zone-remove">選択した輪郭を削除</button>
  <h3>部品・ネット・配線</h3><pre id="local-tht-inspect" style="white-space:pre-wrap"></pre>
  </fieldset>`;
  parent.append(panel);
  const $=id=>panel.querySelector("#local-tht-"+id);
  let state=null,epoch=0,selected=null,points=[],routePoint=null,fabricationBusy=false,fabricationController=null,filledReview=null;
  const status=message=>{$("status").textContent=message};
  const svg=$("preview");
  const node=(tag,attrs,parent=svg)=>{
    const n=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));
    parent.append(n);return n;
  };
  const four=()=>state?.document.version===2;
  const currentRoute=()=>state?.document.project.routes.find(r=>r.id===$("route-select").value);
  const layerName=l=>({top:"表",inner1:"内層1",inner2:"内層2",bottom:"裏"})[l];
  const layerColor=l=>({top:"#e9a35c",inner1:"#f0d96b",inner2:"#cd99ef",bottom:"#76b9ef"})[l];
  const editingRoute=()=>["edit-route","insert-route"].includes($("mode").value);
  const clearDraft=()=>{selected=null;points=[];routePoint=null;$("via-next").checked=false};
  const runEdit=edit=>replace(runLocalCommand(catalog(),state.document,{type:"edit",edits:[edit]}));
  // Same existing schematic UI and atomic edit path as the other editor.
  const renderSchematic=attachGraphicEditor($("schematic"),"schematic",change=>attempt(()=>{
    if(!["place","connect-pins","disconnect-schematic-pin","update-schematic-wire","remove-schematic-wire"].includes(change.type))
      throw Error("この回路図操作は独自THTモードでは未対応です");
    runEdit(change.type==="connect-pins"?{...change,waypoints:change.waypoints??[]}:change);
  }),status);
  const renderPreview=()=>{
    svg.replaceChildren();
    const routing=!!state&&!!selected&&$("mode").value==="route";
    for(const id of ["via-next","via-diameter","via-drill"])$(id).disabled=!routing;
    $("undo-point").disabled=!routing||!points.length;
    $("remove-point").disabled=true;
    $("via-target-label").hidden=!four();$("via-target").disabled=!routing||!four();
    if(!state)return;
    const {width:w,height:h}=state.document.project.board;
    const preview=state.report.preview;
    svg.setAttribute("viewBox",[-w/2,-h/2,w,h].join(" "));
    node("rect",{x:-w/2,y:-h/2,width:w,height:h,fill:"#23573f"});
    const {verified,zones:filled,ratlines}=localThtConnectivityView(state,catalog(),filledReview,$("show-trace-gaps").checked);
    for(const z of filled.filter(z=>z.layer===$("fill-layer").value)){
      const d=z.contours.map(points=>points.map(([x,y],i)=>(i?"L":"M")+x+" "+(-y)).join(" ")+" Z").join(" ");
      const shape=node("path",{d,fill:layerColor(z.layer),"fill-opacity":.48,"fill-rule":"evenodd","pointer-events":"none","data-local-filled-zone":z.id,"data-local-filled-layer":z.layer});
      node("title",{},shape).textContent=z.id+" "+z.net+" "+layerName(z.layer)+" (実充填・参考)";
    }
    for(const z of state.document.project.zones??[]){
      const b=z.bounds;
      const outline=node("rect",{x:b.xMin,y:-b.yMax,width:b.xMax-b.xMin,height:b.yMax-b.yMin,
        fill:"none",stroke:layerColor(z.layer),"stroke-width":.15,"stroke-dasharray":".6 .4","pointer-events":"none","data-local-zone":z.id});
      const label=node("title",{},outline);label.textContent=z.id+" "+z.net+" "+layerName(z.layer)+" (設計輪郭)";
    }
    const line=(a,b,attrs)=>node("line",{x1:a.x,y1:-a.y,x2:b.x,y2:-b.y,...attrs});
    for(const s of ratlines)line(s.from,s.to,{stroke:"#ddd7a4","stroke-width":.12,"stroke-dasharray":".5 .4","pointer-events":"none","data-local-ratline":"",...(verified?{"data-local-trace-only":""}:{})});
    for(const s of preview.segments)line(s.from,s.to,{stroke:layerColor(s.layer),"stroke-width":s.width,"stroke-linecap":"round","pointer-events":"none","data-local-segment":""});
    for(const v of preview.vias??[]){
      node("circle",{cx:v.x,cy:-v.y,r:v.diameter/2,fill:"#cba34e","pointer-events":"none"});
      node("circle",{cx:v.x,cy:-v.y,r:v.drill/2,fill:"#172620","pointer-events":"none"});
    }
    let activeLayer=$("layer").value;
    if(routing){
      const draft=routeDraftCopper({start:selected,waypoints:points,width:$("route-width").valueAsNumber,startLayer:activeLayer,fourLayer:four()});
      activeLayer=draft.layer;
      for(const s of draft.segments)line(s.from,s.to,{stroke:layerColor(s.layer),"stroke-width":.16,"stroke-dasharray":".4 .3","pointer-events":"none","data-local-draft-layer":s.layer});
      for(const v of draft.vias){
        node("circle",{cx:v.x,cy:-v.y,r:v.diameter/2,fill:"#cba34e",stroke:"#fff","stroke-width":.1,"pointer-events":"none","data-local-draft-via":""});
        node("circle",{cx:v.x,cy:-v.y,r:v.drill/2,fill:"#172620","pointer-events":"none"});
      }
    }
    for(const p of preview.pads){
      const active=selected?.ref===p.ref&&selected?.pin===p.pin;
      const group=node("g",{"data-local-pad":p.ref+":"+p.pin,tabindex:0,role:"button","aria-label":p.ref+" pin "+p.pin,
        transform:"translate("+p.x+" "+(-p.y)+") rotate("+(-p.rotation)+")",style:"cursor:pointer"});
      const style={fill:"#cba34e",stroke:active?"#fff":"#87652c","stroke-width":active ? .22 : .06};
      if(p.shape==="circle"){
        node("circle",{r:p.radius,...style},group);
      }else node("rect",{x:-p.width/2,y:-p.height/2,width:p.width,height:p.height,rx:p.shape==="pill"?p.radius:0,...style},group);
      if(Number.isFinite(p.drill))node("circle",{r:p.drill/2,fill:"#172620","pointer-events":"none"},group);
      const label=node("title",{},group);label.textContent=p.ref+":"+p.pin;
      const choose=()=>{
        if(editingRoute())return;
        if(!selected||$("mode").value==="move"){selected=p;points=[];$("via-next").checked=false;renderPreview();return}
        attempt(()=>runEdit(localGraphicEdit($("mode").value,selected,p,points,$("route-width").valueAsNumber,$("layer").value,four())));
      };
      group.addEventListener("click",e=>{e.stopPropagation();choose()});
      group.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();choose()}});
    }
    if(editingRoute()){
      const route=currentRoute();
      const inserting=$("mode").value==="insert-route";
      const picked=routePoint?.id===route?.id?route?.waypoints[routePoint.index]:null;
      $("remove-point").disabled=inserting||!picked||!!picked.via;
      for(const [i,p] of (route?.waypoints??[]).entries()){
        const active=routePoint?.id===route.id&&routePoint.index===i;
        const handle=node("circle",{cx:p.x,cy:-p.y,r:.45,fill:active?"#fff":"#173426",stroke:"#fff",
          "stroke-width":.12,tabindex:0,role:"button","aria-pressed":active,"aria-label":route.id+" 経由点 "+(i+1),
          "data-local-route-point":i,style:"cursor:pointer"});
        const choose=()=>{routePoint={id:route.id,index:i};renderPreview()};
        handle.addEventListener("click",e=>{e.stopPropagation();choose()});
        handle.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();choose()}});
      }
      $("selection").textContent=!route?"配線を選択してください":inserting?
        (picked?"選択経由点の直後":"始点の直後")+"に追加：基板上をクリック（0.25 mm格子）":!route.waypoints.length?
        "経由点なし：経由点追加モードを選択してください":picked?"移動先をクリック、または通常経由点を削除":"移動・削除する経由点を選択してください";
      return;
    }
    $("selection").textContent=selected?selected.ref+":"+selected.pin+" 選択中 / 仮経由点 "+points.length+(routing?" / 現在層 "+layerName(activeLayer):""):
      "端子を選択してください。移動は端子選択後に基板上をクリック。";
  };
  $("fill-layer").onchange=renderPreview;
  $("show-trace-gaps").onchange=renderPreview;
  $("mode").onchange=()=>{clearDraft();renderPreview()};
  $("layer").onchange=()=>{clearDraft();renderPreview()};
  $("route-width").onchange=()=>{clearDraft();renderPreview()};
  $("undo-point").onclick=()=>{if(points.length){points.pop();$("via-next").checked=false;renderPreview()}};
  $("cancel").onclick=()=>{clearDraft();renderPreview()};
  $("remove-point").onclick=()=>attempt(()=>{
    const route=currentRoute();
    if($("remove-point").disabled||!route||route.id!==routePoint?.id)return;
    runEdit(localRemoveRouteWaypoint(route,routePoint.index));
  });
  svg.onclick=e=>{
    const inserting=$("mode").value==="insert-route";
    if(!state||(!selected&&!(editingRoute()&&(routePoint||inserting))))return;
    const matrix=svg.getScreenCTM();if(!matrix)return;
    const q=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
    const snap=n=>Math.round(n*4)/4;
    const point={x:snap(q.x),y:snap(-q.y)};
    const {width,height}=state.document.project.board;
    if(Math.abs(point.x)>width/2||Math.abs(point.y)>height/2)return;
    if(inserting)attempt(()=>{
      const route=currentRoute();
      if(!route||(routePoint&&route.id!==routePoint.id))throw Error("配線を選択し直してください");
      runEdit(localInsertRouteWaypoint(route,routePoint?routePoint.index+1:0,point));
    })
    else if($("mode").value==="edit-route")attempt(()=>{
      const route=currentRoute();
      if(!route||route.id!==routePoint?.id)throw Error("配線を選択し直してください");
      runEdit(localMoveRouteWaypoint(route,routePoint.index,point));
    })
    else if($("mode").value==="route")attempt(()=>{
      const width=$("route-width").valueAsNumber;
      if(!Number.isFinite(width)||width<.05||width>5)throw Error("配線幅は0.05～5 mmです");
      const via=$("via-next").checked||e.shiftKey?
        {diameter:$("via-diameter").valueAsNumber,drill:$("via-drill").valueAsNumber,...(four()?{toLayer:$("via-target").value}:{})}:undefined;
      const geometry=four()?{...state.document.project,schemaVersion:2}:state.document.project;
      const next=appendRouteWaypoint(geometry,{start:selected,waypoints:points,width,startLayer:$("layer").value,fourLayer:four()},q,via);
      points=next.waypoints;$("via-next").checked=false;renderPreview();
    })
    else if($("mode").value==="move"){
      const c=state.document.project.components.find(c=>c.ref===selected.ref);
      if(c)attempt(()=>runEdit({type:"place",view:"pcb",ref:c.ref,rotation:c.pcb.rotation,...point}));
    }
  };
  // Keep uncommitted form inputs separate from the validated working document.
  const count=$("part-count"),body=$("part-pads"),picker=$("part-picker");
  for(let n=2;n<=16;n++)count.add(new Option(String(n),String(n)));
  const resizePads=()=>{
    const n=Number(count.value);
    while(body.rows.length>n)body.deleteRow(-1);
    while(body.rows.length<n){
      const row=body.insertRow(),pin=body.rows.length;
      row.insertCell().textContent=String(pin);
      const dimension=key=>{
        const input=document.createElement("input");
        input.type="number";input.step="any";
        input.setAttribute("aria-label","Pin "+pin+" "+key+" mm");
        input.dataset.dimension=key;row.insertCell().append(input);return input;
      };
      dimension("x");dimension("y");
      const shape=document.createElement("select");
      shape.setAttribute("aria-label","Pin "+pin+" shape");
      for(const [value,label] of [["circle","円形"],["rect","矩形"],["oval","長円形"]])
        shape.add(new Option(label,value));
      row.insertCell().append(shape);
      dimension("diameter");
      const height=dimension("height");
      shape.onchange=()=>{height.disabled=shape.value==="circle";};
      shape.onchange();dimension("drill");
    }
  };
  count.onchange=resizePads;resizePads();
  const updatePartButtons=()=>{
    const id=picker.value,valid=!!state?.document.localParts.some(p=>p.id===id);
    $("part-place").disabled=!valid;
    $("part-remove").disabled=!valid||state.document.project.components.some(c=>c.localPartId===id);
  };
  picker.onchange=updatePartButtons;
  const renderParts=()=>{
    const previous=picker.value;
    picker.replaceChildren(new Option("部品を選択",""));
    for(const p of state?.document.localParts??[])picker.add(new Option(p.id+" — "+p.reference.manufacturerPart,p.id));
    if([...picker.options].some(o=>o.value===previous))picker.value=previous;
    updatePartButtons();
  };
  $("register").onclick=()=>attempt(()=>{
    const id=$("part-id").value.trim();
    const rows=[...body.rows].map(row=>{
      const p={shape:row.querySelector("select").value};
      for(const input of row.querySelectorAll("input"))p[input.dataset.dimension]=input.valueAsNumber;
      return p;
    });
    const reference={...localThtRegistrationPads(rows),version:1,units:"mm",
      manufacturerPart:$("part-name").value.trim(),package:$("part-package").value.trim(),
      source:$("part-source").value.trim(),drawing:$("part-drawing").value.trim(),
      datum:$("part-datum").value.trim()};
    runEdit({type:"register-local-tht",id,reference});
    picker.value=id;updatePartButtons();
  });
  $("part-place").onclick=()=>attempt(()=>runEdit({type:"add-local-component",id:picker.value,
    x:$("part-x").valueAsNumber,y:$("part-y").valueAsNumber,rotation:Number($("part-rotation").value)}));
  $("part-remove").onclick=()=>attempt(()=>{
    if(confirmReplace())runEdit({type:"remove-local-tht",id:picker.value});
  });
  const zoneFields=["xMin","xMax","yMin","yMax"];
  const loadZoneFields=()=>{
    const z=state?.document.project.zones?.find(z=>z.id===$("zone-select").value);
    if(!z)return;
    $("zone-net").value=z.net;$("zone-layer").value=z.layer;$("zone-clearance").value=z.clearance;
    for(const k of zoneFields)$("zone-"+k).value=z.bounds[k];
  };
  $("zone-select").onchange=loadZoneFields;
  const zoneEdit=type=>({type,...(type==="update-zone"?{id:$("zone-select").value}:{}),
    net:$("zone-net").value,layer:$("zone-layer").value,clearance:$("zone-clearance").valueAsNumber,
    bounds:Object.fromEntries(zoneFields.map(k=>[k,$("zone-"+k).valueAsNumber]))});
  $("zone-add").onclick=()=>attempt(()=>runEdit(zoneEdit("add-zone")));
  $("zone-update").onclick=()=>attempt(()=>runEdit(zoneEdit("update-zone")));
  $("zone-remove").onclick=()=>attempt(()=>runEdit({type:"remove-zone",id:$("zone-select").value}));
  const updateRemovalControls=()=>{
    const project=state?.document.project,ref=$("ref-select").value;
    const pins=[...new Set((project?.nets??[]).flatMap(n=>n.pins.filter(p=>p.ref===ref).map(p=>p.pin)))];
    const routes=project?.routes??[];
    const attached=routes.flatMap(r=>[r.from,r.to]).filter(p=>p.ref===ref);
    const select=$("disconnect-pin"),previous=select.value;
    select.replaceChildren(...pins.map(p=>new Option(p,p)));
    if(pins.includes(previous))select.value=previous;
    $("disconnect").disabled=!pins.includes(select.value)||attached.some(p=>p.pin===select.value);
    $("remove-ref").disabled=!project?.components.some(c=>c.ref===ref)||pins.length>0||attached.length>0;
    const routeSelect=$("route-select"),routePrevious=routeSelect.value;
    routeSelect.replaceChildren(...routes.map(r=>new Option(r.id+" — "+r.net+" ("+r.from.ref+":"+r.from.pin+" → "+r.to.ref+":"+r.to.pin+")",r.id)));
    if(routes.some(r=>r.id===routePrevious))routeSelect.value=routePrevious;
    $("remove-route").disabled=!routes.some(r=>r.id===routeSelect.value);
  };
  const loadRouteWidth=()=>{
    const route=state?.document.project.routes.find(r=>r.id===$("route-select").value);
    $("edit-route-width").value=route?String(route.width):"";
    $("edit-route-width").disabled=$("update-route-width").disabled=!route;
    const layers=four()?["top","inner1","inner2","bottom"]:["top","bottom"];
    $("edit-route-layer").replaceChildren(...layers.map(l=>new Option(layerName(l),l)));
    $("edit-route-layer").value=route?.layer??"";
    $("edit-route-points").value=route?JSON.stringify(route.waypoints,null,2):"";
    $("edit-route-layer").disabled=$("edit-route-points").disabled=$("update-route-geometry").disabled=!route;
  };
  $("route-select").onchange=()=>{routePoint=null;loadRouteWidth();renderPreview()};
  $("update-route-geometry").onclick=()=>attempt(()=>{
    if($("update-route-geometry").disabled)return;
    const input=$("edit-route-points").value;
    if(input.length>65536)throw Error("経由点JSONが長すぎます");
    runEdit({type:"update-route-geometry",id:$("route-select").value,
      layer:$("edit-route-layer").value,waypoints:JSON.parse(input)});
  });
  $("update-route-width").onclick=()=>attempt(()=>{
    if(!$("update-route-width").disabled)runEdit({type:"update-route-width",id:$("route-select").value,
      width:$("edit-route-width").valueAsNumber});
  });
  $("ref-select").onchange=updateRemovalControls;
  $("disconnect-pin").onchange=updateRemovalControls;
  const render=()=>{
    $("controls").disabled=!state;
    $("board").disabled=!state?.report.board;
    $("upgrade-four").disabled=!state||four();
    const layers=four()?["top","inner1","inner2","bottom"]:["top","bottom"];
    if([...$("layer").options].map(o=>o.value).join(",")!==layers.join(",")){
      const previous=$("layer").value;
      $("layer").replaceChildren(...layers.map(l=>new Option(layerName(l),l)));
      if(layers.includes(previous))$("layer").value=previous;
    }
    $("parts-review").disabled=$("placement-review").disabled=!state?.document.project.components.length;
    $("fabrication").disabled=fabricationBusy||!state?.report.board||!!state.report.preview.ratlines.length||!state.document.project.components.some(c=>c.localPartId);
    $("fabrication").textContent=four()?"4層独立DRC・Gerber・ドリル参考ZIP取得":"独立DRC・Gerber・ドリル参考ZIP取得";
    let zoneCandidate=false;
    if(!state?.report.shapedPlatedPreview&&state?.document.project.zones?.length&&state.document.project.components.some(c=>c.localPartId)){
      try{checkCommonZoneConnectivityCandidate(state.document.project.zones,state.report.preview.ratlines);zoneCandidate=true;}catch{}
    }
    $("fabrication-zone").disabled=fabricationBusy||!zoneCandidate;
    $("fabrication-shaped").disabled=fabricationBusy||state?.report.shapedPlatedPreview!==true||
      !!state.document.project.zones?.length||!!state.report.preview.ratlines.length;
    $("fabrication-shaped-parts").disabled=$("fabrication-shaped").disabled;
    let shapedZoneCandidate=false;
    if(state?.report.shapedPlatedPreview===true&&state.document.project.zones?.length){
      try{checkCommonZoneConnectivityCandidate(state.document.project.zones,state.report.preview.ratlines);shapedZoneCandidate=true;}catch{}
    }
    $("fabrication-shaped-zone").disabled=fabricationBusy||!shapedZoneCandidate;
    $("fabrication-shaped-zone-parts").disabled=$("fabrication-shaped-zone").disabled;
    $("shaped-review-direct").disabled=$("shaped-review-source").disabled=$("fabrication-shaped-parts").disabled&&$("fabrication-shaped-zone-parts").disabled;
    $("fabrication-shaped-zone-parts").title="銅箔充填後の独立DRCとKiCad配置基準点照合。正式実装データではありません。";
    $("fabrication-shaped-zone").title="未配線ネットには同名のゾーンが必要です。接続は充填後の独立DRCで確認します。";
    $("fabrication-zone").title="未配線ネットには同名のゾーンが必要です。接続は充填後の独立DRCで確認します。";
    $("fabrication-zone").textContent=(four()?"4層":"")+"銅箔充填・独立DRC・製造参考ZIP取得";
    $("fabrication-parts").disabled=$("fabrication").disabled;
    $("fabrication-parts").textContent=(four()?"4層":"")+"独立照合済み部品表・配置表を含む参考ZIP取得";
    $("fabrication-cancel").disabled=!fabricationBusy||!fabricationController||fabricationController.signal.aborted;
    const {verified,zones,gapCount:gaps,canShowTraceGaps}=localThtConnectivityView(state,catalog(),filledReview);
    const fillLayers=[...new Set(zones.map(z=>z.layer))];
    $("show-trace-gaps").disabled=!canShowTraceGaps;
    if(!canShowTraceGaps)$("show-trace-gaps").checked=false;
    const fillSelect=$("fill-layer"),previousFill=fillSelect.value;
    fillSelect.replaceChildren(...fillLayers.map(l=>new Option(layerName(l),l)));
    if(fillLayers.includes(previousFill))fillSelect.value=previousFill;
    fillSelect.disabled=!fillLayers.length;
    $("fill-status").textContent=fillLayers.length?"実充填形状（参考・発注不可）。選択層の銅箔のみ表示、配線・パッドは設計表示。":"未充填：製造レビュー後に実際の銅箔形状を表示します。";
    if(verified&&gaps)$("fill-status").textContent+=" 独立DRC：未接続 0。配線のみの未接続線 "+gaps+" 本は参考表示に切替可能です（全層の充填結果で接続確認）。";
    renderParts();
    if(!state){renderPreview();return;}
    const schematic=localThtSchematicView(catalog(),state.document);
    renderSchematic(schematic.project,schematic.catalog);
    const {project,localParts}=state.document;
    $("edit-name").value=project.name;
    $("edit-width").value=project.board.width;
    $("edit-height").value=project.board.height;
    for(const [id,items,button] of [["ref-select",project.components.map(c=>c.ref),"rename-ref"],
      ["net-select",project.nets.map(n=>n.name),"rename-net"]]){
      const select=$(id),previous=select.value;
      select.replaceChildren(...items.map(v=>new Option(v,v)));
      if(items.includes(previous))select.value=previous;
      $(button).disabled=!items.length;
    }
    for(const [id,items] of [["zone-select",(project.zones??[]).map(z=>z.id)],["zone-net",project.nets.map(n=>n.name)],["zone-layer",layers]]){
      const select=$(id),previous=select.value;
      select.replaceChildren(...items.map(v=>new Option(id==="zone-layer"?layerName(v):v,v)));
      if(items.includes(previous))select.value=previous;
    }
    $("zone-add").disabled=!project.nets.length||(project.zones?.length??0)>=16;
    $("zone-update").disabled=$("zone-remove").disabled=!project.zones?.length;
    loadZoneFields();
    updateRemovalControls();loadRouteWidth();renderPreview();
    $("inspect").textContent=JSON.stringify({name:project.name,board:project.board,
      localParts:localParts.map(p=>({id:p.id,manufacturerPart:p.reference.manufacturerPart,pins:p.reference.pads.map(x=>x.pin)})),
      components:project.components,nets:project.nets,routes:project.routes,
      ...(project.zones?{zones:project.zones}:{}),
      platedHoles:state.report.expectedDrills?.length??0,orderReady:false},null,2);
  };
  const replace=next=>{filledReview=null;state=next;epoch++;clearDraft();render();$("fabrication-status").textContent=state.report.shapedPlatedPreview?"新パッド形状：専用参考ZIPのみ・独立検証未実行・発注不可":state.document.project.zones?.length?"銅箔ゾーン未充填・通常出力不可（専用レビューを利用）":four()?"4層設計は独立検証未実行・発注不可":"現在の設計は独立検証未実行・発注不可";status("変更反映済み（独立DRC未実行・発注不可）")};
  const attempt=fn=>{try{fn()}catch(e){status("拒否（以前の設計を保持）: "+e.message)}};
  $("new").onclick=()=>attempt(()=>{
    const next=runLocalCommand(catalog(),null,{type:"new",name:$("name").value,width:$("width").valueAsNumber,height:$("height").valueAsNumber});
    if(state&&!confirmReplace())return;
    replace(next);
  });
  $("load").onchange=async()=>{
    const file=$("load").files[0];$("load").value="";
    if(!file)return;
    const token=++epoch;
    try{
      if(file.size>LOCAL_COMMAND_LIMIT)throw Error("2 MB上限");
      const data=parseLocalCommand(await file.text());
      if(token!==epoch)return;
      const logical=data?.format==="pcbwb-local-tht-logical-bundle";
      const next=runLocalCommand(catalog(),null,logical?{type:"import-logical",bundle:data}:{type:"open",document:data});
      if(state&&!confirmReplace())return;
      replace(next);
      if(logical)status("論理読込済み（仮配置・PCB配線なし・発注不可）");
    }catch(e){if(token===epoch)status("読込拒否（以前の設計を保持）: "+e.message)}
  };
  $("apply").onclick=()=>attempt(()=>{
    const command=parseLocalCommand($("command").value);
    if(command?.type!=="edit")throw Error("この欄はedit専用です");
    replace(runLocalCommand(catalog(),state?.document,command));
  });
  $("edit-board").onclick=()=>attempt(()=>replace(runLocalCommand(catalog(),state.document,{type:"edit",edits:[
    {type:"rename",name:$("edit-name").value},
    {type:"board",width:$("edit-width").valueAsNumber,height:$("edit-height").valueAsNumber}
  ]})));
  $("rename-ref").onclick=()=>attempt(()=>runEdit({type:"rename-component",ref:$("ref-select").value,newRef:$("ref-name").value.trim()}));
  $("rename-net").onclick=()=>attempt(()=>runEdit({type:"rename-net",name:$("net-select").value,newName:$("net-name").value.trim()}));
  $("remove-route").onclick=()=>attempt(()=>{
    if(!$("remove-route").disabled&&confirmReplace())runEdit({type:"remove-route",id:$("route-select").value});
  });
  $("disconnect").onclick=()=>attempt(()=>{
    if(!$("disconnect").disabled&&confirmReplace())runEdit({type:"disconnect-schematic-pin",ref:$("ref-select").value,pin:$("disconnect-pin").value});
  });
  $("remove-ref").onclick=()=>attempt(()=>{
    if(!$("remove-ref").disabled&&confirmReplace())runEdit({type:"remove-component",ref:$("ref-select").value});
  });
  $("upgrade-four").onclick=()=>attempt(()=>{
    if(state&&confirmReplace())replace(runLocalCommand(catalog(),state.document,{type:"upgrade-four-layer"}));
  });
  $("save").onclick=()=>attempt(()=>{
    if(!state)return;
    download("DO_NOT_ORDER-local-tht.json",JSON.stringify(state.document));
  });
  $("logical").onclick=()=>attempt(()=>{
    if(!state)return;
    download("DO_NOT_ORDER-local-tht-logical.json",JSON.stringify(exportLocalThtLogicalBundle(catalog(),state.document)));
  });
  $("parts-review").onclick=()=>attempt(()=>{
    if(!state)return;
    download("DO_NOT_ORDER-local-tht-parts-review.csv",exportLocalThtAssemblyReview(catalog(),state.document).partsCsv);
  });
  $("placement-review").onclick=()=>attempt(()=>{
    if(!state)return;
    download("DO_NOT_ORDER-local-tht-placement-review.csv",exportLocalThtAssemblyReview(catalog(),state.document).placementCsv);
  });
  $("board").onclick=()=>attempt(()=>{
    if(!state?.report.board)throw Error("参考基板なし");
    download("DO_NOT_ORDER-local-tht.kicad_pcb",state.report.board);
  });
  const requestFabrication=async(partsReview,zoneReview=false,shapedReview=false)=>{
    if(fabricationBusy||$(shapedReview?(zoneReview?(partsReview?"fabrication-shaped-zone-parts":"fabrication-shaped-zone"):partsReview?"fabrication-shaped-parts":"fabrication-shaped"):zoneReview?"fabrication-zone":partsReview?"fabrication-parts":"fabrication").disabled)return;
    const fourLayer=four();
    const snapshot=state,token=epoch,base=catalog(),sameDesign=()=>token===epoch&&snapshot===state&&base===catalog();
    const message=$("fabrication-status");
    if(!window.confirm("独自部品の資料・型番・実装適合性は未検証です。発注不可の参考ZIPを取得するため、設計と資料を同一オリジンのサービスに送信しますか？")){
      message.textContent="送信をキャンセルしました";return;
    }
    const controller=new AbortController();fabricationController=controller;
    const current=()=>sameDesign()&&!controller.signal.aborted;
    if(zoneReview){filledReview=null;$("show-trace-gaps").checked=false;}
    fabricationBusy=true;render();message.textContent="製造レビューサービス確認中…";
    try{
      if(!globalThis.crypto?.subtle)throw Error("ZIP照合にはHTTPSまたはlocalhostが必要です");
      const source=new TextEncoder().encode(JSON.stringify(shapedReview?prepareLocalShapedPlatedReview(base,snapshot.document,{filledZone:zoneReview}):snapshot.document));
      if(source.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
      const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
      const sourceHash=await sha(source);
      const scope=shapedReview?(zoneReview?(partsReview?"shaped-plated-zone-assembly-reference":"shaped-plated-zone-plots"):partsReview?"shaped-plated-assembly-reference":"shaped-plated-review"):"local-tht-"+(fourLayer?"four-layer-":"")+(zoneReview?"zone-plots":(partsReview?"parts":"fabrication")+"-review");
      const endpoint=new URL("/api/"+scope,location.origin);
      if(!current())return;
      const {readManufacturingCapability}=await import("./manufacturing-capabilities.js");
      const info=await readManufacturingCapability(endpoint,"zip",{cache:"no-store",redirect:"error",signal:controller.signal},current,readServiceJson);
      if(shapedReview?(
         info?.service!==("pcbwb-"+scope+"-v1")||info.orderReady!==false||
         !Array.isArray(info.copperLayers)||info.copperLayers.join()!=="2,4"||
         info.shapedPlated!==true||info.assemblyVerified!==false||
         (partsReview?info.assemblyReference!==true:Object.hasOwn(info,"assemblyReference"))||
         (zoneReview?info.filledZones!==true:Object.hasOwn(info,"filledZones"))):
         (info?.service!==("pcbwb-"+scope+"-v1")||info.orderReady!==false||
         info.copperLayers!==(fourLayer?4:2)||info.gerberLayers!==(fourLayer?8:6)||
         info.assemblyVerified!==false||info.partIdentityVerified!==false||
         (zoneReview?(info.zoneFill!==true||info.localEvidenceOptIn!==false||info.manifestFiles!==(fourLayer?15:13)):
           (info.independentDrc!==true||info.partsReview!==partsReview||info.sourceAuthenticityVerified!==false||info.manifestFiles!==(fourLayer?(partsReview?16:13):partsReview?14:11)))))
        throw Error("未対応の独自THT製造レビューサービス");
      if(!current())return;
      message.textContent=(zoneReview?"銅箔充填・":"")+"独立DRC・Gerber・ドリル・ネット照合中…";
      const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:source,cache:"no-store",redirect:"error",signal:controller.signal});
      if(!current()){await response.body?.cancel();return;}
      const max=32*1024*1024,declared=response.headers.get("Content-Length");
      if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max)){await response.body?.cancel();throw Error("レスポンスサイズが不正です")}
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
        const detail=response.headers.get("content-type")?.includes("application/json")&&size<=4096?JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)).error:null;
        throw Error(detail||("HTTP "+response.status));
      }
      if(!response.headers.get("content-type")?.startsWith("application/zip")||
         response.headers.get("X-PCBWB-Source-SHA256")!==sourceHash||
         size<4||bytes[0]!==80||bytes[1]!==75||bytes[2]!==3||bytes[3]!==4||
         response.headers.get("X-PCBWB-Bundle-SHA256")!==await sha(bytes))throw Error("参考ZIPのハッシュ照合に失敗しました");
      if(!current())return;
      const {hostedLocalThtReviewSummary,hostedLocalThtPartsReviewSummary,hostedLocalThtFourLayerReviewSummary,hostedLocalThtFourLayerPartsReviewSummary,hostedLocalThtZonePlotSummary,hostedShapedPlatedReviewSummary}=await import("./browser-independent-review-project.js");
      const tables=partsReview&&!shapedReview?exportLocalThtAssemblyReview(base,snapshot.document):null;
      const summary=shapedReview?await hostedShapedPlatedReviewSummary(bytes,source,{assemblyReference:partsReview,filledZone:zoneReview,withGeometry:zoneReview}):zoneReview?await hostedLocalThtZonePlotSummary(bytes,source,{fourLayer,withGeometry:true}):fourLayer?(partsReview?await hostedLocalThtFourLayerPartsReviewSummary(bytes,source,tables):await hostedLocalThtFourLayerReviewSummary(bytes,source)):
        partsReview?await hostedLocalThtPartsReviewSummary(bytes,source,tables):await hostedLocalThtReviewSummary(bytes,source);
      if(!current())return;
      const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"})),a=document.createElement("a");
      a.href=url;a.download=shapedReview?(zoneReview?(partsReview?"PCBWB-SHAPED-ZONE-ASSEMBLY-REFERENCE-DO-NOT-ORDER.zip":"PCBWB-SHAPED-ZONE-PLOTS-DO-NOT-ORDER.zip"):partsReview?"PCBWB-SHAPED-ASSEMBLY-REFERENCE-DO-NOT-ORDER.zip":"PCBWB-SHAPED-PLATED-DO-NOT-ORDER.zip"):zoneReview?(fourLayer?"PCBWB-LOCAL-THT-FOUR-LAYER-ZONED-DO-NOT-ORDER.zip":"PCBWB-LOCAL-THT-ZONED-DO-NOT-ORDER.zip"):fourLayer?(partsReview?"PCBWB-LOCAL-THT-FOUR-LAYER-PARTS-DO-NOT-ORDER.zip":"PCBWB-LOCAL-THT-FOUR-LAYER-REVIEW-DO-NOT-ORDER.zip"):partsReview?"PCBWB-LOCAL-THT-PARTS-DO-NOT-ORDER.zip":"PCBWB-LOCAL-THT-REVIEW-DO-NOT-ORDER.zip";document.body.append(a);
      a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      if(zoneReview)filledReview={snapshot,base,zones:summary.filledZones};
      message.textContent=zoneReview?(fourLayer?"4層":"")+"銅箔充填・独立照合済み参考ZIP取得（発注不可） · ゾーン "+summary.zoneCount+" 件"+(partsReview?" · 参考部品・配置 "+summary.partsCount+" 件 · KiCad配置基準点照合済み":"")+" · 警告 "+summary.findings+" 件 · エラー 0 / 未接続 0 · 正式BOM/CPL・シルク未対応":(fourLayer?"4層":"")+"独立照合済み参考ZIP取得（発注不可） · 警告 "+summary.findings+" 件 · エラー 0 / 未接続 0 · 部品穴 "+summary.componentHoles+" / ビア穴 "+summary.viaHoles+(partsReview?" · 参考部品・配置 "+summary.partsCount+" 件"+(shapedReview?" · KiCad配置基準点照合済み":""):"")+" · 独自部品の資料・型番未検証 · 正式BOM/CPL・シルク未対応";
    }catch(e){if(current())message.textContent="取得不可: "+e.message}
    finally{
      fabricationBusy=false;fabricationController=null;render();
      if(!sameDesign())message.textContent="設計変更のため以前の出力結果を破棄しました";
      else if(controller.signal.aborted)message.textContent="取得を中止しました（サーバー側の処理が継続する場合があります）";
    }
  };
  $("fabrication-cancel").onclick=()=>{
    if(!fabricationController||fabricationController.signal.aborted)return;
    fabricationController.abort();render();$("fabrication-status").textContent="取得を中止しています…";
  };
  $("fabrication").onclick=()=>requestFabrication(false);
  $("fabrication-parts").onclick=()=>requestFabrication(true);
  $("fabrication-zone").onclick=()=>requestFabrication(false,true);
  $("fabrication-shaped").onclick=()=>requestFabrication(false,false,true);
  $("fabrication-shaped-parts").onclick=()=>requestFabrication(true,false,true);
  $("fabrication-shaped-zone").onclick=()=>requestFabrication(false,true,true);
  $("fabrication-shaped-zone-parts").onclick=()=>requestFabrication(true,true,true);
  function reviewSource(){
    const filledZone=!!state.document.project.zones?.length;
    const source=JSON.stringify(prepareLocalShapedPlatedReview(catalog(),state.document,{filledZone}));
    if(new TextEncoder().encode(source).length>2000000)throw Error("検証JSONは2 MB以下にしてください");
    return source;
  }
  $("shaped-review-source").onclick=()=>attempt(()=>{
    if(!$("shaped-review-source").disabled)download("DO_NOT_ORDER-shaped-review-source.json",reviewSource());
  });
  $("shaped-review-direct").onclick=()=>attempt(()=>{
    if(!$("shaped-review-direct").disabled){offerShapedReview(reviewSource());status("現在の設計スナップショットでレビュー画面を開きました。以後の編集は反映されません。");}
  });
  render();
}
