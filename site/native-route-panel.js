// Detached native schema-v2 routing editor. Never writes the v1 project or storage.
import {attachGraphicEditor} from "./editor-graphics.js";
import {validateProject,designPartSpec} from "./project-model.js";
import {createFourLayerProject,upgradeFourLayerProject,editFourLayerProject,transactFourLayerProject,nativeFourLayerReview} from "./native-four-layer.js";
import {routeCopper,parseNativeWaypoints,formatNativeWaypoints} from "./route-geometry.js";
import {referenceReviewRules} from "./reference-review-board.js";
import {inspectDraftClearance} from "./copper-clearance.js";
import {inspectNativeRouteCandidate} from "./native-route-candidate.js";
import {createNativeDraftStore} from "./native-draft-storage.js";

export function mountNativeRoutePanel(anchor,getSource,download){
  const panel=document.createElement("details");
  panel.id="native-four-layer-panel";anchor.insertAdjacentElement("afterend",panel);
  const make=(tag,text,parent=panel)=>{const e=document.createElement(tag);e.textContent=text;parent.append(e);return e};
  const button=(id,text,fn,parent=panel)=>{const b=make("button",text,parent);b.type="button";b.id=id;b.onclick=fn;return b};
  const status=make("p","");status.id="native-four-layer-status";status.setAttribute("role","status");
  function say(s){status.textContent=s}
  make("summary","ネイティブ4層設計編集（独立した設計コピー・試験版）");
  panel.prepend(panel.lastChild);
  const sideLink=make("a","両面4層設計（独立試験版）を開く");sideLink.href="detached-side-editor.html";sideLink.target="_blank";sideLink.rel="noopener";
  make("p","新規4層設計、現在の2層設計の複製、または保存したVersion 2 JSONを開きます。元の2層設計の保存先とは独立しています。登録部品のみ。4層の下書きを自動保存します（対応ブラウザのみ）。JSONの手動保存も利用できます。");
  let project=null,catalog=null,footprints=null;
  const draft=createNativeDraftStore(()=>localStorage,navigator.locks);
  const storageStatus=make("p","保存済み4層下書きは復元ボタンから開けます。");
  storageStatus.id="native-four-layer-storage-status";storageStatus.setAttribute("role","status");
  const storageSay=s=>{storageStatus.textContent=s};
  function snapshot(){try{return draft.read()}catch{return undefined}}
  function ensureIdle(){if(draft.pending)throw Error("4層下書き保存中です。保存状態を確認してください。")}
  function allowReplace(raw){
    ensureIdle();
    return !(project||typeof raw==="string")||confirm("現在の4層設計・保存済み下書きを置換します。必要に応じて先にJSON保存してください。");
  }
  function autosave(){
    storageSay("4層下書き保存中");
    draft.save(project).then(()=>{
      if(!draft.pending)storageSay("4層下書き保存済み");
    }).catch(e=>storageSay("4層下書き未保存: "+e.message+"。JSON保存で退避してください。"));
  }
  button("native-four-layer-restore","保存済み4層下書きを復元",()=>{
    try{
      ensureIdle();const s=getSource();
      if(s.evidence.length)throw Error("追加部品資料を含む設計は未対応");
      const raw=draft.read();
      if(raw===null)throw Error("保存済み4層下書きがありません");
      if(raw.length>4*1024*1024)throw Error("JSONは4 MiB以下にしてください");
      if(project&&!confirm("現在の4層設計を保存済み下書きで置換しますか？"))return;
      open(JSON.parse(raw),s,raw,true);
    }catch(e){say(e.message)}
  });
  const create=button("native-four-layer-copy","現在の設計を4層コピー",()=>{
    try{const s=getSource();if(s.evidence.length)throw Error("追加部品資料を含む設計は未対応");
      const raw=snapshot();if(!allowReplace(raw))return;
      const next=upgradeFourLayerProject(s.project,s.catalog);open(next,s,raw);
    }catch(e){say(e.message)}
  });
  button("native-four-layer-new","新規4層設計 (20 × 15 mm)",()=>{
    try{
      const s=getSource();if(s.evidence.length)throw Error("追加部品資料を含む設計は未対応");
      const raw=snapshot();if(!allowReplace(raw))return;
      open(createFourLayerProject("New four-layer project",20,15),s,raw);
    }catch(e){say(e.message)}
  });
  const fileLabel=make("label","Version 2 JSON");const file=make("input","",fileLabel);
  file.id="native-four-layer-file";file.type="file";file.accept=".json,application/json";
  let epoch=0;
  file.onchange=()=>{epoch++};
  const load=button("native-four-layer-load","4層JSONを開く",async()=>{
    const token=++epoch;
    try{
      const s=getSource(),f=file.files[0];
      if(!f||f.size>4*1024*1024)throw Error("JSONは4 MiB以下にしてください");
      if(s.evidence.length)throw Error("追加部品資料を含む設計は未対応");
      const raw=snapshot();if(!allowReplace(raw))return;
      const next=JSON.parse(await f.text());
      if(token!==epoch)return;
      if(next?.schemaVersion!==2)throw Error("Native schema version 2 required");
      open(next,s,raw);
    }catch(e){if(token===epoch)say(e.message)}
  });
  const controls=make("div","");controls.hidden=true;
  function input(label,id,type,value,min,max){
    const l=make("label",label,controls),e=make("input","",l);e.id=id;e.type=type;e.value=value;
    if(type==="number"){e.min=min;e.max=max;e.step="any"}return e;
  }
  make("h3","プロジェクト・基板寸法",controls);
  const projectName=input("プロジェクト名","native-four-layer-name","text","");
  projectName.maxLength=100;
  const boardWidth=input("基板幅 mm","native-four-layer-board-width","number","","1","1000");
  const boardHeight=input("基板高さ mm","native-four-layer-board-height","number","","1","1000");
  button("native-four-layer-properties","名前・寸法を確定",()=>change([
    {type:"rename",name:projectName.value.trim()},
    {type:"board",width:boardWidth.valueAsNumber,height:boardHeight.valueAsNumber}
  ]),controls);
  make("h3","回路図・部品",controls);
  const partLabel=make("label","登録部品",controls),part=make("select","",partLabel);part.id="native-four-layer-part";
  button("native-four-layer-add-part","部品追加",()=>change({type:"add-component",lcsc:part.value}),controls);
  const refLabel=make("label","部品参照番号",controls),ref=make("select","",refLabel);ref.id="native-four-layer-ref";
  const removePart=button("native-four-layer-remove-part","部品削除",()=>change({type:"remove-component",ref:ref.value}),controls);
  const schematic=document.createElementNS("http://www.w3.org/2000/svg","svg");schematic.id="native-four-layer-schematic";schematic.setAttribute("tabindex","0");schematic.setAttribute("aria-label","ネイティブ4層回路図");schematic.style.width="100%";schematic.style.height="240px";controls.append(schematic);
  make("p","記号の移動・回転、2つのピン選択による論理ネット編集。PCBの部品位置は配線モードを解除して変更できます。接続済み配線を壊す変更は拒否します。",controls);
  const renderSchematic=attachGraphicEditor(schematic,"schematic",change,say);
  make("h3","論理ネット",controls);
  const netName=input("新規・変更後のネット名","native-four-layer-net-name","text","");
  netName.maxLength=64;
  const select=(id,title)=>{const l=make("label",title,controls),e=make("select","",l);e.id=id;return e};
  const net=select("native-four-layer-net","対象ネット");
  const mergeTarget=select("native-four-layer-net-target","統合先ネット");
  const pin=select("native-four-layer-pin","対象ピン（現在のネット）");
  const assignment=select("native-four-layer-pin-target","接続先ネット");
  const addNet=button("native-four-layer-add-net","ネット追加",()=>change({type:"add-net",name:netName.value.trim()}),controls);
  const renameNetButton=button("native-four-layer-rename-net","ネット名変更",()=>change({type:"rename-net",name:net.value,newName:netName.value.trim()}),controls);
  const removeNet=button("native-four-layer-remove-net","ネット削除",()=>{
    if(net.value&&confirm("ネットと論理接続を削除しますか？ 配線が残る場合は拒否します。"))change({type:"remove-net",name:net.value});
  },controls);
  const mergeNet=button("native-four-layer-merge-net","ネット統合",()=>{
    if(net.value&&mergeTarget.value&&net.value!==mergeTarget.value&&confirm(net.value+" を "+mergeTarget.value+" に統合しますか？"))change({type:"merge-net",name:net.value,target:mergeTarget.value});
  },controls);
  const assignPin=button("native-four-layer-assign-pin","ピン接続を確定",()=>{
    if(!pin.value)return;
    const [ref,pinNumber]=pin.value.split(":");
    change({type:"assign-pin",ref,pin:pinNumber,name:assignment.value||null});
  },controls);
  function choices(e,items){
    const old=e.value;e.replaceChildren();
    for(const [v,label] of items){const o=make("option",label,e);o.value=v}
    if(items.some(([v])=>v===old))e.value=old;
  }
  function syncNetControls(){
    renameNetButton.disabled=removeNet.disabled=!net.value;
    mergeNet.disabled=!net.value||!mergeTarget.value||net.value===mergeTarget.value;
    assignPin.disabled=!pin.value;
  }
  function syncAssignment(){
    const [ref,pinNumber]=pin.value.split(":");
    assignment.value=project.nets.find(n=>n.pins.some(p=>p.ref===ref&&p.pin===pinNumber))?.name??"";
    syncNetControls();
  }
  net.onchange=mergeTarget.onchange=syncNetControls;
  pin.onchange=syncAssignment;
  make("p","ネット統合は論理接続のみ。配線の物理検証は別途必要です。配線済みピンの切断・移動は拒否します。",controls);
  const routingMode=input("PCB配線モード","native-four-layer-routing","checkbox","on");
  routingMode.checked=true;
  routingMode.onchange=()=>{render();say(routingMode.checked?"PCB配線モード":"PCB部品配置モード")};
  const width=input("配線幅 mm","native-four-layer-width","number",".25",".05","5");
  const diameter=input("ビア外径 mm","native-four-layer-diameter","number",".8",".2","5");
  const drill=input("穴径 mm","native-four-layer-drill","number",".4",".1","4.9");
  const via=input("次の経由点を貫通ビアにする","native-four-layer-via","checkbox","on");
  const label=make("label","ビアの移動先",controls),dest=make("select","",label);dest.id="native-four-layer-destination";
  for(const [v,n] of [["top","F.Cu"],["inner1","In1.Cu"],["inner2","In2.Cu"],["bottom","B.Cu"]]){
    const o=make("option",n,dest);o.value=v;
  }
  dest.value="inner1";
  make("p","実パッドから開始、基板クリックで経由点、Shift+クリックまたはビア指定で選択層へ移動します。表面に戻り同じネットの実パッドで確定。Escで取消、Backspaceで前の点へ。橙/緑/紫/青は各銅箔層。",controls);
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.id="native-four-layer-pcb";svg.setAttribute("tabindex","0");svg.setAttribute("aria-label","ネイティブ4層PCB");svg.style.width="100%";svg.style.height="280px";controls.append(svg);
  make("h3","4層配線の簡易クリアランス確認",controls);
  const clearance=input("異ネット銅箔間隔 mm","native-four-layer-clearance","number",".2","0","5");
  const clearanceStatus=make("p","未確認",controls);
  clearanceStatus.id="native-four-layer-clearance-status";clearanceStatus.setAttribute("role","status");
  const clearanceList=make("div","",controls);
  function resetClearance(){clearanceStatus.textContent="未確認";clearanceList.replaceChildren()}
  clearance.oninput=resetClearance;
  const layerNames={top:"F.Cu",inner1:"In1.Cu",inner2:"In2.Cu",bottom:"B.Cu"};
  button("native-four-layer-check-clearance","4層の配線・ビア間隔を確認",()=>{
    resetClearance();
    try{
      const result=inspectDraftClearance(project,footprints,clearance.valueAsNumber);
      clearanceStatus.textContent=(result.complete?"確認完了":"確認不完全")+": "+result.totalFindings+" 件（異ネット配線・ビアのみ、製造未承認）";
      for(const f of result.findings.slice(0,12))make("p",layerNames[f.layer]+" / "+f.a+" ("+f.netA+") — "+f.b+" ("+f.netB+") / "+f.gapMm.toFixed(3)+" mm",clearanceList);
      if(result.totalFindings>12)make("p","先頭12件のみ表示",clearanceList);
      if(!result.complete)make("p",result.reason??("未確認配線 "+result.unavailable.length+" 件"),clearanceList);
    }catch(e){clearanceStatus.textContent="確認不可: "+e.message}
  },controls);
  make("p","貫通ビアは全4層で確認します。パッド、穴、基板外形、銅箔ゾーン、接続性は対象外です。独立DRCの代替ではありません。",controls);
  make("h3","4層銅箔ゾーン（未充填）",controls);
  make("p","ネット・層・矩形範囲を指定します。画面は未充填の範囲表示です。対応するホストサービスで銅箔を充填し、独立DRC・Gerber照合付き参考ZIPを取得できます（参考部品表・配置表付き、発注不可）。",controls);
  const zoneNet=select("native-zone-net","ゾーンのネット");
  const zoneLayer=select("native-zone-layer","ゾーンの層");
  choices(zoneLayer,Object.entries(layerNames));
  const zoneGap=input("ゾーンクリアランス mm","native-zone-gap","number",".2",".05","5");
  const zoneXMin=input("X min mm","native-zone-xmin","number","-4","-500","500");
  const zoneYMin=input("Y min mm","native-zone-ymin","number","-4","-500","500");
  const zoneXMax=input("X max mm","native-zone-xmax","number","4","-500","500");
  const zoneYMax=input("Y max mm","native-zone-ymax","number","4","-500","500");
  const zoneChoice=select("native-zone-choice","編集対象ゾーン");
  const zoneFields=()=>({net:zoneNet.value,layer:zoneLayer.value,clearance:zoneGap.valueAsNumber,bounds:{xMin:zoneXMin.valueAsNumber,yMin:zoneYMin.valueAsNumber,xMax:zoneXMax.valueAsNumber,yMax:zoneYMax.valueAsNumber}});
  const zoneAdd=button("native-zone-add","ゾーン追加",()=>change({type:"add-zone",...zoneFields()}),controls);
  const zoneUpdate=button("native-zone-update","ゾーン変更",()=>change({type:"update-zone",id:zoneChoice.value,...zoneFields()}),controls);
  const zoneRemove=button("native-zone-remove","ゾーン削除",()=>change({type:"remove-zone",id:zoneChoice.value}),controls);
  function loadZoneFields(){
    const z=(project.zones??[]).find(z=>z.id===zoneChoice.value);
    zoneUpdate.disabled=zoneRemove.disabled=!z;
    if(!z)return;
    zoneNet.value=z.net;zoneLayer.value=z.layer;zoneGap.value=String(z.clearance);
    zoneXMin.value=String(z.bounds.xMin);zoneYMin.value=String(z.bounds.yMin);
    zoneXMax.value=String(z.bounds.xMax);zoneYMax.value=String(z.bounds.yMax);
  }
  zoneChoice.onchange=loadZoneFields;
  function syncZones(){
    choices(zoneNet,project.nets.map(n=>[n.name,n.name]));
    choices(zoneChoice,[["","新規ゾーン"],...(project.zones??[]).map(z=>[z.id,z.id+" / "+z.net+" / "+layerNames[z.layer]])]);
    zoneAdd.disabled=!project.nets.length;
    loadZoneFields();
  }
  const routes=make("div","",controls);routes.id="native-four-layer-routes";
  const renderGraphic=attachGraphicEditor(svg,"pcb",change,say,{
    enabled:()=>Boolean(project)&&routingMode.checked,width:()=>width.valueAsNumber,viaEnabled:()=>via.checked,
    viaDimensions:()=>({diameter:diameter.valueAsNumber,drill:drill.valueAsNumber,toLayer:dest.value}),
    clearVia:()=>{via.checked=false},commit:edit=>change(edit)
  });
  make("h3","検証済み銅箔充填プレビュー",controls);
  const previewStatus=make("p","未取得",controls);previewStatus.id="native-zone-preview-status";
  previewStatus.setAttribute("role","status");
  const previewLayer=select("native-zone-preview-layer","表示する銅箔層");
  choices(previewLayer,Object.entries(layerNames));
  const previewSvg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  previewSvg.id="native-zone-preview";previewSvg.style.width="100%";previewSvg.style.height="260px";
  previewSvg.setAttribute("aria-label","充填済み銅箔・配線・パッド・貫通ビアの参考表示");controls.append(previewSvg);
  let preview=null;
  function clearPreview(){preview=null;previewSvg.replaceChildren();previewStatus.textContent="未取得"}
  function showPreview(){
    previewSvg.replaceChildren();
    if(!preview)return;
    const {width,height}=project.board;
    previewSvg.setAttribute("viewBox",[-width/2,-height/2,width,height].join(" "));
    const node=(tag,attrs)=>{const e=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));previewSvg.append(e);return e};
    node("rect",{x:-width/2,y:-height/2,width,height,fill:"#16332e"});
    const visible=preview.zones.filter(z=>z.layer===previewLayer.value);
    for(const z of visible){
      for(const contour of z.contours)node("path",{d:"M "+contour.map(([x,y])=>x+" "+(-y)).join(" L ")+" Z",fill:({top:"#db8251",inner1:"#62d4ad",inner2:"#c1a1ff",bottom:"#75a7f5"})[z.layer],"fill-rule":"evenodd","data-filled-zone":z.id,"data-filled-layer":z.layer});
    }
    const tracks=preview.segments.filter(s=>s.layer===previewLayer.value);
    for(const s of tracks)node("line",{x1:s.from[0],y1:-s.from[1],x2:s.to[0],y2:-s.to[1],stroke:"#f5cf83","stroke-width":s.width,"stroke-linecap":"round","data-filled-track":s.layer});
    const pads=preview.pads.filter(p=>p.layer===previewLayer.value);
    for(const p of pads){
      const [x,y]=p.at,cy=-y;
      node("rect",{x:x-p.width/2,y:cy-p.height/2,width:p.width,height:p.height,rx:p.radius,ry:p.radius,
        transform:"rotate("+(-p.angle)+" "+x+" "+cy+")",fill:"#f6dfad","data-filled-pad":p.ref+":"+p.pin,"data-filled-layer":p.layer});
    }
    for(const v of preview.vias){
      node("circle",{cx:v.at[0],cy:-v.at[1],r:v.diameter/2,fill:"#f5cf83","data-filled-via":"through"});
      node("circle",{cx:v.at[0],cy:-v.at[1],r:v.drill/2,fill:"#16332e","data-filled-drill":"through"});
    }
    previewStatus.textContent="充填済み "+layerNames[previewLayer.value]+" / "+visible.reduce((n,z)=>n+z.contours.length,0)+" ポリゴン / "+tracks.length+" 配線 / "+preview.vias.length+" ビア / "+pads.length+" パッド（参考表示・発注不可）";
  }
  previewLayer.onchange=showPreview;
  function render(){
    controls.hidden=false;resetClearance();clearPreview();clearRouteCandidate();undoRoute=null;undoButton.disabled=true;
    projectName.value=project.name;boardWidth.value=String(project.board.width);boardHeight.value=String(project.board.height);
    const networks=project.nets.map(n=>[n.name,n.name]);
    choices(net,networks);choices(mergeTarget,networks);
    choices(assignment,[["","未接続"],...networks]);
    const members=new Map(project.nets.flatMap(n=>n.pins.map(p=>[p.ref+":"+p.pin,n.name])));
    choices(pin,project.components.flatMap(c=>designPartSpec(catalog.parts.find(p=>p.lcsc===c.lcsc)).pins.map(p=>{
      const key=c.ref+":"+p;return [key,key+" ("+(members.get(key)??"未接続")+")"];
    })));
    syncAssignment();syncZones();
    const oldPart=part.value,oldRef=ref.value;
    part.replaceChildren();ref.replaceChildren();
    for(const p of catalog.parts.filter(p=>designPartSpec(p))){
      const option=make("option",p.lcsc+" "+p.value,part);option.value=p.lcsc;
    }
    if([...part.options].some(o=>o.value===oldPart))part.value=oldPart;
    for(const c of project.components){const option=make("option",c.ref,ref);option.value=c.ref}
    if([...ref.options].some(o=>o.value===oldRef))ref.value=oldRef;
    removePart.disabled=!project.components.length;
    renderSchematic(project,catalog,footprints);renderGraphic(project,catalog,footprints);routes.replaceChildren();
    for(const r of project.routes??[]){
      const row=make("div",r.id+" / "+r.net+" / "+r.waypoints.filter(p=>p.via).map(p=>p.via.toLayer).join(" → "),routes);
      const form=make("details","",row);
      make("summary","配線幅・経由点を編集",form);
      const wl=make("label","配線幅 mm",form),w=make("input","",wl);
      w.type="number";w.min=".05";w.max="5";w.step="any";w.value=String(r.width);w.id="native-edit-width-"+r.id;
      const pl=make("label","経由点（x,y または x,y,外径,穴径,移動先層、1行1点）",form);
      const t=make("textarea","",pl);t.id="native-edit-points-"+r.id;t.rows=4;t.maxLength=20000;t.value=formatNativeWaypoints(r.waypoints);
      button("native-edit-apply-"+r.id,"配線変更を確定",()=>{
        try{change({type:"update-route",id:r.id,width:w.valueAsNumber,waypoints:parseNativeWaypoints(t.value)})}
        catch(e){say(e.message)}
      },form);
      button("native-delete-"+r.id,"削除",()=>change({type:"remove-route",id:r.id}),row);
    }
  }
  function open(next,s,raw,restored=false){
    if(next?.schemaVersion!==2||next.board?.copperLayerCount!==4)throw Error("Native schema version 2 required");
    validateProject(next,s.catalog,true);
    for(const r of next.routes??[])routeCopper(next,s.footprints,r);
    draft.begin(raw);
    epoch++;project=next;catalog=s.catalog;footprints=s.footprints;render();say("4層設計を開きました。製造未承認。");
    if(restored)storageSay("4層下書き復元済み");else autosave();
  }
  function change(edit){
    try{
      const next=Array.isArray(edit)?transactFourLayerProject(project,{version:1,baseProject:project,edits:edit},catalog):editFourLayerProject(project,edit,catalog);
      for(const r of next.routes??[])routeCopper(next,footprints,r);
      project=next;epoch++;render();say((!Array.isArray(edit)&&edit.type.endsWith("-route")?"4層配線":"4層設計")+"を変更しました。");autosave();return true;
    }catch(e){say(e.message);return false}
  }
  button("native-four-layer-save","4層設計JSON保存",()=>download("native-four-layer.json",JSON.stringify(project,null,2)+"\n"),controls);
  button("native-four-layer-board","参考KiCad基板保存",()=>{
    try{const g=nativeFourLayerReview(catalog,project,footprints,null);download("reference-4layer.kicad_pcb",g.source);say("参考基板のみ。独立DRC・製造承認なし。")}
    catch(e){say(e.message)}
  },controls);
  // An explicit detached preview; the original project is not touched by fetch.
  make("h3","4層自動配線（試験版）",controls);
  const autoStatus=make("p","未実行",controls);autoStatus.id="native-auto-status";
  autoStatus.setAttribute("role","status");
  const autoSvg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  autoSvg.id="native-auto-preview";autoSvg.style.width="100%";autoSvg.style.height="240px";
  autoSvg.setAttribute("aria-label","追加配線候補のみ");controls.append(autoSvg);
  let autoCandidate=null,autoRequest=0,undoRoute=null;
  function clearRouteCandidate(){
    autoRequest++;autoCandidate=null;autoSvg.replaceChildren();
    autoStatus.textContent="未実行";adoptButton.disabled=true;cancelButton.disabled=true;
  }
  function drawAuto(g){
    const {width,height}=project.board;
    autoSvg.setAttribute("viewBox",[-width/2,-height/2,width,height].join(" "));
    const node=(tag,attrs)=>{const e=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));autoSvg.append(e)};
    node("rect",{x:-width/2,y:-height/2,width,height,fill:"#16332e"});
    const colors={top:"#db8251",inner1:"#62d4ad",inner2:"#c1a1ff",bottom:"#75a7f5"};
    for(const {segments,vias} of g){
      for(const t of segments)node("line",{x1:t.from.x,y1:-t.from.y,x2:t.to.x,y2:-t.to.y,stroke:colors[t.layer],"stroke-width":t.width,"stroke-linecap":"round","data-auto-layer":t.layer});
      for(const v of vias)node("circle",{cx:v.x,cy:-v.y,r:v.diameter/2,fill:"none",stroke:"#e9cc80","stroke-width":.15});
    }
  }
  const autoButton=button("native-auto-start","未配線・部分配線ネットの候補を計算",async()=>{
    if(autoButton.disabled||!project)return;
    clearRouteCandidate();const request=autoRequest,token=epoch,base=project;
    const current=()=>request===autoRequest&&token===epoch&&base===project;
    autoButton.disabled=true;cancelButton.disabled=false;autoStatus.textContent="自動配線計算中…";
    try{
      if(!globalThis.crypto?.subtle)throw Error("HTTPSまたはlocalhostが必要です");
      const source=new TextEncoder().encode(JSON.stringify(base));
      if(source.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",source)),b=>b.toString(16).padStart(2,"0")).join("");
      const endpoint=new URL("/api/native-four-layer-route",location.origin);
      const probe=await fetch(endpoint,{cache:"no-store",redirect:"error"});
      if(!probe.ok||!probe.headers.get("content-type")?.includes("application/json"))throw Error("自動配線サービス未接続（GitHub Pages単体では利用不可）");
      const info=await probe.json();
      if(info.service!=="pcbwb-native-four-layer-route-v1"||info.orderReady!==false||info.copperLayers!==4)throw Error("未対応の自動配線サービス");
      if(base.zones?.length&&info.zoneReservation!==true)throw Error("銅箔ゾーン予約対応の自動配線サービスが必要です");
      if(!current())return;
      const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:source,cache:"no-store",redirect:"error"});
      const max=4*1024*1024,declared=response.headers.get("Content-Length");
      if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max))throw Error("応答サイズが不正です");
      if(!response.body||!response.headers.get("content-type")?.includes("application/json"))throw Error("JSON応答がありません");
      const reader=response.body.getReader(),chunks=[];let size=0;
      try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error("応答が大きすぎます")}chunks.push(value)}}finally{reader.releaseLock()}
      const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
      const report=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
      if(!response.ok)throw Error(report.error||("HTTP "+response.status));
      if(!current())return;
      const result=inspectNativeRouteCandidate(base,report,digest,catalog,footprints);
      autoCandidate={base,token,project:result.project};drawAuto(result.geometry);
      autoStatus.textContent="追加候補 "+result.geometry.length+" 件（独立DRC未実行・採用前）"+(base.zones?.length?"・ゾーン予約方式／採用後に再充填・独立検証が必要":"");
      adoptButton.disabled=false;
    }catch(e){if(current()){autoStatus.textContent="自動配線不可: "+e.message;cancelButton.disabled=true}}
    finally{autoButton.disabled=false}
  },controls);
  const adoptButton=button("native-auto-adopt","候補を採用",()=>{
    if(!autoCandidate||autoCandidate.base!==project||autoCandidate.token!==epoch)return;
    try{
      ensureIdle();const previous=project,next=autoCandidate.project;
      project=next;epoch++;render();undoRoute={previous,adopted:next};undoButton.disabled=false;
      autoStatus.textContent="自動配線を採用しました（独立DRC未実行）";autosave();
    }catch(e){autoStatus.textContent=e.message}
  },controls);
  const cancelButton=button("native-auto-cancel","候補を破棄",()=>clearRouteCandidate(),controls);
  const undoButton=button("native-auto-undo","直前の自動配線採用を取り消す",()=>{
    if(!undoRoute||undoRoute.adopted!==project)return;
    try{ensureIdle();project=undoRoute.previous;epoch++;render();autoStatus.textContent="自動配線採用を取り消しました";autosave()}
    catch(e){autoStatus.textContent=e.message}
  },controls);
  adoptButton.disabled=true;cancelButton.disabled=true;undoButton.disabled=true;
  const hostedPlot=button("native-four-layer-hosted-plots","独立DRC・4層参考Gerber ZIP",async()=>{
    if(hostedPlot.disabled||!project)return;
    const hasZones=Boolean(project.zones?.length);
    const token=epoch,current=()=>token===epoch;
    clearPreview();hostedPlot.disabled=true;say("4層参考Gerberサービスを確認中…");
    try{
      if(!globalThis.crypto?.subtle)throw Error("HTTPSまたはlocalhostが必要です");
      const source=new TextEncoder().encode(JSON.stringify(project));
      if(source.length>2000000)throw Error("送信JSONは2 MB以下にしてください");
      const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
      const sourceHash=await hash(source),endpoint=new URL("/api/native-four-layer-plots",location.origin);
      const probe=await fetch(endpoint,{cache:"no-store",redirect:"error"});
      if(!probe.ok||!probe.headers.get("content-type")?.includes("application/json"))throw Error("参考Gerberサービス未接続（GitHub Pages単体では利用不可）");
      const info=await probe.json();
      if(info.service!=="pcbwb-native-four-layer-plots-v1"||info.orderReady!==false||info.copperLayers!==4)throw Error("未対応の4層サービス");
      if(hasZones&&info.zoneFill!==true)throw Error("未充填の銅箔ゾーンに対応したサービスが必要です");
      if(hasZones&&info.zoneAssemblyReview!==true)throw Error("銅箔ゾーン付き部品表・配置表に対応したサービスが必要です");
      if(!current())return;
      say(hasZones?"銅箔充填・独立DRC・4層Gerber照合中…":"独立DRC・4層銅箔とドリル照合中…");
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
        const err=response.headers.get("content-type")?.includes("application/json")&&size<=4096?JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)).error:null;
        throw Error(err||("HTTP "+response.status));
      }
      if(!response.headers.get("content-type")?.startsWith("application/zip")||response.headers.get("X-PCBWB-Source-SHA256")!==sourceHash)throw Error("参考ZIPの入力照合に失敗しました");
      const digest=response.headers.get("X-PCBWB-Bundle-SHA256");
      if(!digest||!/^[0-9a-f]{64}$/.test(digest)||size<4||bytes[0]!==80||bytes[1]!==75||bytes[2]!==3||bytes[3]!==4||await hash(bytes)!==digest)throw Error("参考ZIPの内容が一致しません");
      if(!current())return;
      if(hasZones){
        try{
          const {readFilledZonePreview}=await import("./browser-native-zone-preview.js");
          const geometry=await readFilledZonePreview(bytes,project,sourceHash,hash,true);
          if(!current())return;
          preview=geometry;previewLayer.value=geometry.zones[0].layer;showPreview();
        }catch(e){if(current())previewStatus.textContent="充填プレビュー不可: "+e.message}
      }
      if(!current())return;
      const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"})),a=document.createElement("a");
      a.href=url;a.download="PCBWB-FOUR-LAYER-DO-NOT-ORDER.zip";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      say(hasZones?"4層参考Gerber ZIP取得（銅箔充填・全4層形状照合済み、参考部品表・配置表付き、発注不可）":"4層参考Gerber ZIP取得（独立DRC・内部/裏面銅箔・基板外形・ドリル照合済み、発注不可）");
    }catch(e){if(current())say("取得不可: "+e.message)}
    finally{hostedPlot.disabled=false}
  },controls);
  button("native-four-layer-rules","参考DRCルール保存",()=>download("reference-4layer.kicad_dru",referenceReviewRules),controls);
}
