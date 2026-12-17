// An explicit artwork working copy. Never writes ordinary/common archives or
// sends an artwork-bearing design to an exporter which would omit it.
import {openCommonZonedSilkEditorDocument,editCommonZonedSilkEditorDocument} from "./common-silk-review.js";

export function mountCommonSilkEditor(parent,{catalog,options,source,download,confirmReplace}){
  const panel=document.createElement("details");
  panel.id="common-silk-panel";
  panel.innerHTML=`<summary>共通2層・4層ゾーン・シルク編集（参考）</summary>
  <p>共通設計の独立コピーです。ゾーンは未充填の外形のみ表示します。表面から透視した中心原点座標（右・上が正）。通常設計・配線編集・保存版は変更しません。統合JSONはCLIで独立検証できます。ブラウザからの統合出力・発注承認は未対応です。</p>
  <button type="button" id="common-silk-copy-two">現在の2層設計からコピー</button>
  <button type="button" id="common-silk-copy-four">現在の4層設計からコピー</button>
  <label>シルク付き共通JSON読込<input type="file" id="common-silk-load" accept=".json,application/json"></label>
  <p role="status" id="common-silk-status">未読込</p>
  <fieldset id="common-silk-controls" disabled>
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
  <label>表示面<select id="common-silk-view"><option value="all">両面</option><option value="top">表面</option><option value="bottom">裏面（透視）</option><option value="inner1">第1内層</option><option value="inner2">第2内層</option></select></label>
  <div class="graphic-grid"><svg id="common-silk-preview" aria-label="共通シルク参考表示"></svg></div>
  <button id="common-silk-save" type="button">シルク付き設計JSON保存</button>
  <button id="common-silk-board" type="button">参考KiCad基板保存（未検証）</button>
  </fieldset>`;
  parent.append(panel);
  const $=id=>panel.querySelector("#common-silk-"+id);
  let active=null,epoch=0;
  const status=s=>{$("status").textContent=s;};
  const opt=(value,label)=>{const e=document.createElement("option");e.value=value;e.textContent=label;$("select").append(e);};
  const svg=(tag,attrs)=>{const e=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));$("preview").append(e);};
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
  function draw(){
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
    for(const v of active.report.preview.vias??[])
      svg("circle",{cx:v.x,cy:-v.y,r:v.diameter/2,fill:"#d7b773",opacity:.7});
    for(const p of active.report.preview.pads??[]){
      if(p.drill!==undefined)svg("circle",{cx:p.x,cy:-p.y,r:p.radius,fill:"#d7b773",opacity:.7});
      else if(visible("top"))svg("rect",{x:p.x-p.width/2,y:-p.y-p.height/2,width:p.width,height:p.height,
        transform:"rotate("+(-p.rotation)+" "+p.x+" "+(-p.y)+")",fill:"#d7b773",opacity:.7});
    }
    for(const l of p.silkscreen??[])if(visible(l.layer))
      svg("line",{x1:l.from.x,y1:-l.from.y,x2:l.to.x,y2:-l.to.y,stroke:l.layer==="top"?"#fff":"#c9b4ff",
        "stroke-width":l.width,"stroke-linecap":"round","data-common-silk-stroke":l.id,"data-layer":l.layer});
  }
  function accept(next){
    active=next;epoch++;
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
    for(const id of ["zone-layer","view"]){
      const select=$(id);
      for(const o of select.options)if(o.value==="inner1"||o.value==="inner2")o.disabled=!four;
      // Reset a now-illegal selection explicitly, including a select with no selected option.
      if(!select.selectedOptions.length||select.selectedOptions[0].disabled)select.value=id==="view"?"all":"top";
    }
    $("zone-submit").disabled=!project.nets.length;
    chooseZone();draw();
    $("board").disabled=typeof next.report.board!=="string";
    status("共通"+(next.document.project.schemaVersion===4?"4":"2")+"層：表面 "+next.report.silkStrokes.top+" / 裏面 "+next.report.silkStrokes.bottom+" 線分 / 未充填ゾーン "+(next.document.project.zones??[]).length+"。独立DRC未実行・発注不可");
  }
  function open(doc){
    const next=openCommonZonedSilkEditorDocument(catalog(),doc,options());
    if(!active||confirmReplace())accept(next);
  }
  function guard(fn){try{fn();}catch(e){status("拒否（以前の設計を保持）："+e.message);}}
  for(const n of [2,4])$(n===2?"copy-two":"copy-four").onclick=()=>guard(()=>{
    epoch++;const doc=source(n);if(!doc)throw Error("対象の共通設計を開始してください");open(doc);
  });
  $("load").onchange=async()=>{
    const file=$("load").files[0],request=++epoch;$("load").value="";
    if(!file)return;
    status("JSON読込中…（以前の設計を保持）");
    try{if(file.size>2000000)throw Error("入力上限2 MB");const raw=await file.text();
      if(request===epoch)open(JSON.parse(raw));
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
    accept(editCommonZonedSilkEditorDocument(catalog(),active.document,edit,options()));
  });};
  $("remove").onclick=()=>guard(()=>{
    const o=selection();if(!o)throw Error("オブジェクトを選択してください");
    accept(editCommonZonedSilkEditorDocument(catalog(),active.document,{type:"remove-silk-"+o.kind,id:o.item.id},options()));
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
    accept(editCommonZonedSilkEditorDocument(catalog(),active.document,edit,options()));
  });};
  $("zone-remove").onclick=()=>guard(()=>{
    accept(editCommonZonedSilkEditorDocument(catalog(),active.document,{type:"remove-zone",id:$("zone-select").value},options()));
  });
  $("save").onclick=()=>guard(()=>download("DO_NOT_ORDER-common-silk.json",JSON.stringify(active.document)));
  $("board").onclick=()=>guard(()=>{
    if(typeof active.report.board!=="string")throw Error("参考基板を生成できません");
    download("DO_NOT_ORDER-common-silk.kicad_pcb",active.report.board);
  });
}
