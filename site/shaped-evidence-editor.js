import {importShapedAssemblyEvidence,requestShapedAssemblyEvidence} from "./browser-independent-review-project.js";
import {observeShapedSuppliers,boundedShapedSupplierFetcher} from "./shaped-supplier-observation.js";
import {observeShapedDatasheets} from "./shaped-datasheet-observation.js";
import {receiveShapedReview} from "./shaped-review-handoff.js";
import {fields,numeric,openForm,fieldValue} from "./shaped-evidence-form-model.js";
import {drawingPadFields,shapes,buildDrawingInput} from "./shaped-drawing-form.js";
import {describeShapedPinConnections} from "./shaped-pin-connections.js";
const $=id=>document.getElementById(id);
let session=null,report=null,busy=false,formDraft=null,drawingDraft=null,drawingBytes=null,freshController=null,stagedSource=null,pinReport=null,landReport=null;
let catalogChoiceSession=null,catalogChoiceInputs=[],catalogChoiceError=false;
function renderCatalogChoices(){
  if(catalogChoiceSession===session)return;
  catalogChoiceSession=session;catalogChoiceInputs=[];catalogChoiceError=false;
  const root=$("catalog-choice-rows");root.replaceChildren();
  if(!session||session.template.filledZone)return;
  try{
    const rows=session.catalogBindingChoices();
    if(!rows.length){root.textContent="THT部品なし";return;}
    for(const row of rows){
      const label=document.createElement("label"),select=document.createElement("select");
      label.textContent=[row.ref,row.manufacturerPart,row.package].join(" · ")+" ";
      select.dataset.ref=row.ref;
      const placeholder=document.createElement("option");placeholder.value="";placeholder.textContent=row.choices.length?"選択してください":"一致する候補なし";select.append(placeholder);
      for(const code of row.choices){const option=document.createElement("option");option.value=code;option.textContent=code;select.append(option);}
      select.onchange=()=>{ $("table-result").textContent="対応付け変更・次回保存時に再照合します。";controls(); };
      label.append(select);root.append(label);catalogChoiceInputs.push(select);
    }
  }catch(e){catalogChoiceError=true;root.textContent="候補取得不可: "+e.message;}
}
const fieldLabels={supplierLcsc:"LCSC番号",supplierUrl:"JLCPCB部品URL",supplierSource:"部品識別の根拠",offsetXmm:"中心補正 X (mm)",offsetYmm:"中心補正 Y (mm)",angleOffsetDeg:"回転補正 (°)",datumSource:"実装中心の根拠",orientationSource:"回転角の根拠"};
const encoder=new TextEncoder(),max=4*1024*1024;
const status=t=>{$("status").textContent=t;};
function controls(){
  $("archive").disabled=$("open").disabled=busy;
  $("archive-save").disabled=busy||!session;
  $("fresh-source").disabled=$("fresh-open").disabled=busy||!!formDraft||!!drawingDraft;
  $("fresh-cancel").disabled=!freshController||freshController.signal.aborted;
  $("pin-audit").disabled=busy||!session;
  $("pin-save").disabled=busy||!pinReport;
  $("land-reference").disabled=busy||!session;
  $("land-audit").disabled=busy||!session||!$("land-reference").files[0];
  $("land-save").disabled=busy||!landReport;
  for(const id of ["template","evidence","evidence-file","geometry","review"])$(id).disabled=busy||!session;
  for(const id of ["report","geometry-template","observe-suppliers"])$(id).disabled=busy||!report;
  $("observe-datasheets").disabled=busy||!report?.footprintComparison;
  $("combined-zip").disabled=$("table-zip").disabled=busy||!report?.jlcpcbPreview||!!formDraft||!!drawingDraft;
  const catalogSupported=!!session&&!session.template.filledZone;
  $("catalog-binding").disabled=busy||!catalogSupported||!!formDraft||!!drawingDraft;
  renderCatalogChoices();
  const hasFile=!!$("catalog-binding").files[0];
  $("catalog-binding-clear").disabled=busy||!catalogSupported||!hasFile||!!formDraft||!!drawingDraft;
  $("catalog-choices").disabled=busy||!catalogSupported||hasFile||!!formDraft||!!drawingDraft;
  const complete=hasFile||(!catalogChoiceError&&catalogChoiceInputs.every(input=>!!input.value));
  $("catalog-combined-zip").disabled=$("catalog-table-zip").disabled=busy||!catalogSupported||!complete||!report?.jlcpcbPreview||!!formDraft||!!drawingDraft;
  $("catalog-design-hash").textContent=catalogSupported?"参考ZIPの設計SHA-256: "+session.template.designSha256:"";
  $("form-open").disabled=busy||!session||!!formDraft||!!$("evidence-file").files[0];
  $("form-panel").hidden=!formDraft;$("form-panel").disabled=busy||!formDraft;
  $("drawing-open").disabled=busy||!report||!!formDraft||!!drawingDraft||!!$("geometry").files[0];
  $("drawing-panel").hidden=!drawingDraft;$("drawing-panel").disabled=busy||!drawingDraft;
  $("drawing-save").disabled=busy||!!drawingDraft||!drawingBytes||!report?.footprintComparison;
  if(drawingDraft)for(const id of ["archive","open","evidence","evidence-file","geometry","review","form-open","template"])$(id).disabled=true;
  if(formDraft)for(const id of ["archive","open","evidence","evidence-file","geometry","review"])$(id).disabled=true;
}
function invalidate(){
  report=null;$("table-result").textContent="";$("result").textContent="";$("supplier-result").textContent="";$("datasheet-result").textContent="";controls();
}
function closeDrawing(){drawingDraft=null;$("drawing-rows").replaceChildren();controls();}
function closeForm(){formDraft=null;$("form-rows").replaceChildren();controls();}
$("form-open").onclick=()=>{
  if(busy||!session||formDraft||$("evidence-file").files[0])return;
  try{
    if(encoder.encode($("evidence").value).length>max)throw Error("入力が4 MiBを超えています");
    const draft=openForm(session.template,JSON.parse($("evidence").value));
    const root=$("form-rows");root.replaceChildren();
    for(const p of draft.placements){
      const group=document.createElement("fieldset"),legend=document.createElement("legend"),identity=document.createElement("p");
      legend.textContent=p.ref;identity.textContent=[p.manufacturerPart,p.package,p.mount,p.side,p.declaredLcsc??"設計側LCSC未登録"].join(" · ");
      group.append(legend,identity);
      for(const key of fields){
        const label=document.createElement("label"),input=document.createElement("input");
        label.textContent=fieldLabels[key];input.type="text";input.dataset.ref=p.ref;input.dataset.field=key;
        input.value=p[key]===null?"":String(p[key]);input.autocomplete="off";
        if(numeric.includes(key))input.inputMode="decimal";else input.maxLength=1000;
        label.append(input);group.append(label);
      }
      root.append(group);
    }
    formDraft=draft;drawingBytes=null;invalidate();status("部品別フォーム編集中・計算結果は無効です");
  }catch(e){status("フォームを開けません: "+e.message);}
};
$("form-apply").onclick=()=>{
  if(busy||!formDraft)return;
  try{
    const next=openForm(session.template,formDraft),byRef=new Map(next.placements.map(p=>[p.ref,p]));
    for(const input of $("form-rows").querySelectorAll("input")){
      try{byRef.get(input.dataset.ref)[input.dataset.field]=fieldValue(input.dataset.field,input.value);}
      catch(e){input.focus();throw Error(input.dataset.ref+" · "+e.message);}
    }
    const json=JSON.stringify(next,null,2)+"\n";
    if(encoder.encode(json).length>max)throw Error("入力が4 MiBを超えています");
    $("evidence").value=json;closeForm();invalidate();status("フォームをJSONへ反映しました。補正計算が必要です");
  }catch(e){status("フォーム入力不可: "+e.message);}
};
$("form-cancel").onclick=()=>{if(!busy&&formDraft){closeForm();invalidate();status("フォーム変更を破棄しました。補正計算が必要です");}};
const drawingLabels={source:"別資料URL (HTTPS)",drawing:"図面番号・ページ",datum:"座標基準の記述",x:"X (mm)",y:"Y (mm)",width:"幅 (mm)",height:"高さ (mm)",rotation:"角度 (°)",shape:"形状",radius:"丸角半径 (mm、pillのみ)",diameter:"直径 (mm)",drill:"穴径 (mm)"};
function drawingField(parent,key,kind){
  const label=document.createElement("label");
  label.textContent=drawingLabels[key];
  let input;
  if(key==="shape"){
    input=document.createElement("select");
    for(const v of ["",...shapes[kind]]){const o=document.createElement("option");o.value=v;o.textContent=v||"選択してください";input.append(o);}
  }else{
    input=document.createElement("input");input.type="text";input.autocomplete="off";
    if(["source","drawing","datum"].includes(key))input.maxLength=512;else input.inputMode="decimal";
  }
  input.dataset.field=key;label.append(input);parent.append(label);return input;
}
$("drawing-open").onclick=()=>{
  if(busy||!session||!report||formDraft||drawingDraft||$("geometry").files[0])return;
  try{
    const rows=session.drawingRows(),root=$("drawing-rows");root.replaceChildren();
    const controlsByRow=rows.map(row=>{
      const group=document.createElement("fieldset"),legend=document.createElement("legend");
      legend.textContent=row.ref+" · "+row.manufacturerPart+" · "+row.package;group.dataset.ref=row.ref;group.append(legend);
      const label=document.createElement("label"),include=document.createElement("input");
      include.type="checkbox";include.dataset.field="include";label.append(include," この部品を照合する");group.append(label);
      const body=document.createElement("fieldset");body.disabled=true;
      include.onchange=()=>{body.disabled=!include.checked;};
      const metadata=Object.fromEntries(["source","drawing","datum"].map(k=>[k,drawingField(body,k,row.kind)]));
      const pads=row.pins.map(pin=>{
        const pad=document.createElement("fieldset"),name=document.createElement("legend");name.textContent="端子 "+pin;pad.dataset.pin=pin;pad.append(name);
        const fields=Object.fromEntries(drawingPadFields(row.kind).map(k=>[k,drawingField(pad,k,row.kind)]));body.append(pad);return {pin,fields};
      });
      group.append(body);root.append(group);return {ref:row.ref,include,metadata,pads};
    });
    drawingDraft={rows,controlsByRow,base:report};drawingBytes=null;invalidate();
    status("別図面を転記してください。設計値は初期入力されません。");
  }catch(e){status("別図面フォームを開けません: "+e.message);}
};
$("drawing-cancel").onclick=()=>{if(!busy&&drawingDraft){closeDrawing();invalidate();status("別図面入力を破棄しました。補正計算が必要です");}};
$("drawing-apply").onclick=async()=>{
  if(busy||!drawingDraft)return;
  const draft=drawingDraft;
  busy=true;controls();
  try{
    const values=draft.controlsByRow.map(r=>({ref:r.ref,include:r.include.checked,
      ...Object.fromEntries(Object.entries(r.metadata).map(([k,input])=>[k,input.value])),
      pads:r.pads.map(p=>({pin:p.pin,...Object.fromEntries(Object.entries(p.fields).map(([k,input])=>[k,input.value]))}))}));
    const bytes=encoder.encode(JSON.stringify(buildDrawingInput(draft.base,draft.rows,values),null,2)+"\n");
    if(bytes.length>max)throw Error("入力が4 MiBを超えています");
    const raw=$("evidence-file").files[0]?await read("evidence-file",max):encoder.encode($("evidence").value);
    const next=await session.review(raw,bytes);
    drawingBytes=bytes;report=next;closeDrawing();renderReport();
  }catch(e){status("別図面入力不可: "+e.message);}
  finally{busy=false;controls();}
};
$("drawing-save").onclick=()=>{if(!busy&&drawingBytes&&report?.footprintComparison)save("PCBWB-SHAPED-GEOMETRY-INPUT.json",JSON.parse(new TextDecoder().decode(drawingBytes)));};
async function read(id,limit){
  const f=$(id).files[0];
  if(!f||f.size<1||f.size>limit)throw Error("ファイルサイズまたは選択内容を確認してください");
  return new Uint8Array(await f.arrayBuffer());
}
function save(name,obj){
  const url=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)+"\n"],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function clearPinReport(){pinReport=null;$("pin-result").textContent="";$("pin-status").textContent="未診断";}
function clearLandReport(){landReport=null;$("land-result").textContent="";$("land-status").textContent="未照合";}
function resetLand(){clearLandReport();$("land-reference").value="";}
function resetSession(){$("catalog-binding").value="";session=null;clearPinReport();resetLand();drawingBytes=null;$("evidence").value="";$("evidence-file").value="";$("geometry").value="";invalidate();}
function clearStagedSource(){stagedSource=null;$("fresh-source-note").textContent="検証JSONを選択してください。";}
$("archive").onchange=()=>{$("fresh-source").value="";clearStagedSource();resetSession();status("参考ZIPの再読み込みが必要です");};
$("fresh-source").onchange=()=>{$("archive").value="";clearStagedSource();resetSession();status("新規検証が必要です");};
$("fresh-open").onclick=async()=>{
  if(busy||formDraft||drawingDraft)return;
  if(!stagedSource&&!$("fresh-source").files[0]){status("検証用JSONを選択してください");return;}
  if(!window.confirm("現在のレビュー用設計スナップショットを同一オリジンの検証サービスへ送信しますか？ 発注は行いません。"))return;
  busy=true;freshController=new AbortController();const controller=freshController;
  $("fresh-source-note").textContent=stagedSource?"設計画面から受信したスナップショットを検証に使用します。以後の編集は反映されません。":"選択した検証JSONを検証に使用します。";
  resetSession();status("新規独立検証中（サーバー）…");
  try{
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(390000)]);
    const source=stagedSource??await read("fresh-source",2000000);
    const verified=await requestShapedAssemblyEvidence(source,{signal});
    const requestHash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",source)),x=>x.toString(16).padStart(2,"0")).join("");
    if(signal.aborted)throw Error("取得中断");
    session=verified;
    $("fresh-source-note").textContent="送信JSON SHA-256: "+requestHash+" / 参考ZIP内 design.json SHA-256: "+session.template.designSha256+"（JSON再整形のため異なる場合があります。内容照合済み・発注不可）";
    $("evidence").value=JSON.stringify(session.template,null,2)+"\n";
    status("新規検証応答の内部整合性確認済み。"+session.template.placements.length+" 部品。補正はローカル計算・真正性未認証・発注不可。");
  }catch(e){session=null;$("fresh-source-note").textContent="新規検証未確認。再試行または別の入力を選択してください。";status(controller.signal.aborted?"取得を中止しました（サーバー処理が継続する場合があります）":"新規検証取得不可: "+e.message);}
  finally{freshController=null;busy=false;controls();}
};
$("fresh-cancel").onclick=()=>{freshController?.abort();controls();};
$("open").onclick=async()=>{
  if(busy)return;busy=true;$("catalog-binding").value="";session=null;clearPinReport();resetLand();drawingBytes=null;invalidate();
  $("evidence").value="";$("evidence-file").value="";$("geometry").value="";
  try{
    session=await importShapedAssemblyEvidence(await read("archive",32*1024*1024));
    $("evidence").value=JSON.stringify(session.template,null,2)+"\n";
    status("内部整合性確認済み・記録済み配置基準点のみ。"+session.template.placements.length+" 部品。真正性未認証。");
  }catch(e){session=null;status("読み込み不可: "+e.message);}
  finally{busy=false;controls();}
};
for(const id of ["evidence","evidence-file","geometry"])$(id).addEventListener("input",()=>{drawingBytes=null;invalidate();status("入力変更・再計算が必要です");});
$("template").onclick=()=>{if(session&&!busy)save("PCBWB-SHAPED-EVIDENCE-INPUT.json",session.template);};
$("archive-save").onclick=()=>{
  if(busy||!session)return;
  try{
    const bytes=session.archiveBytes();
    const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"}));
    const a=document.createElement("a");
    a.href=url;a.download="PCBWB-SHAPED-SOURCE-REVIEW-DO-NOT-ORDER.zip";
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    status("照合済み元参考ZIP保存。新規検証・発注は行いません。");
  }catch(e){status("元参考ZIP保存不可: "+e.message);}
};
$("pin-audit").onclick=()=>{
  if(busy||!session)return;
  clearPinReport();
  try{
    const next=session.pinConnections();
    $("pin-result").textContent=describeShapedPinConnections(next);
    $("pin-status").textContent=next.documentedComponents+"/"+next.totalComponents+" 部品に資料記載 · 注意 "+next.advisoryCount+" 件 · ERC未実施・発注不可";
    pinReport=next;
  }catch(e){$("pin-status").textContent="診断不可: "+e.message;}
  controls();
};
$("pin-save").onclick=()=>{if(pinReport&&session&&!busy)save("PCBWB-SHAPED-PIN-CONNECTIONS-DO-NOT-ORDER.json",pinReport);};
$("land-reference").onchange=()=>{clearLandReport();controls();};
$("land-audit").onclick=async()=>{
  if(busy||!session||!$("land-reference").files[0])return;
  clearLandReport();busy=true;controls();
  const current=session,file=$("land-reference").files[0];
  try{
    const next=await current.numberedLands(await read("land-reference",max));
    if(session!==current||$("land-reference").files[0]!==file)return;
    $("land-result").textContent=[
      ...next.instances.flatMap(r=>[r.ref+" · "+r.lcsc+" · "+r.matched+"/"+r.expected+" ランド",
        ...r.issues.map(i=>(i.pin??"部品")+" · "+i.reason)]),
      "参照未提供・対象外: "+(next.unreviewedComponents.join(", ")||"なし"),
      "参照JSON SHA-256: "+next.referencesSha256].join("\n");
    $("land-status").textContent=(next.allSelectedMatch?"選択部品の銅箔一致":"選択部品の銅箔不一致")+
      " · "+next.selectedComponents+"/"+next.totalComponents+" 部品照合 · 資料・実装中心未認証・発注不可";
    landReport=next;
  }catch(e){if(session===current)$("land-status").textContent="照合不可: "+e.message;}
  finally{busy=false;controls();}
};
$("land-save").onclick=()=>{if(landReport&&session&&!busy)save("PCBWB-SHAPED-NUMBERED-LANDS-DO-NOT-ORDER.json",landReport);};
$("review").onclick=async()=>{
  if(busy||!session||formDraft||drawingDraft)return;busy=true;invalidate();
  try{
    const raw=$("evidence-file").files[0]?await read("evidence-file",max):encoder.encode($("evidence").value);
    if(raw.length>max)throw Error("入力が4 MiBを超えています");
    const geometry=$("geometry").files[0]?await read("geometry",max):drawingBytes??undefined;
    report=await session.review(raw,geometry);
    renderReport();
  }catch(e){report=null;status("計算不可: "+e.message);}
  finally{busy=false;controls();}
};
function renderReport(){
    $("result").textContent=report.placements.map(p=>[p.ref,p.supplierLcsc,p.candidateXmm+" mm",p.candidateYmm+" mm",p.candidateRotationDeg+"°"].join(" · ")).join("\n")+
      (report.footprintComparison?"\n\n"+report.footprintComparison.comparisons.map(c=>c.ref+" · "+c.status+" · "+c.differences.map(d=>d.pin+": "+d.fields.join(", ")).join("; ")).join("\n"):"");
    $("table-result").textContent=report.jlcpcbPreview?report.jlcpcbPreview.count+" 部品の標準CSV参考出力が可能です。発注不可。":report.jlcpcbPreviewError?"参考出力不可: "+report.jlcpcbPreviewError:"全端子の照合が必要です。";
    status("参考補正計算完了。実KiCad再実行なし・資料真正性未認証・発注不可。");
}
$("geometry-template").onclick=()=>{if(report&&!busy)save("PCBWB-SHAPED-GEOMETRY-INPUT.json",{format:"pcbwb-shaped-footprint-comparison-input",version:1,
  ...Object.fromEntries(["designSha256","boardSha256","manifestSha256","evidenceSha256"].map(k=>[k,report[k]])),entries:[]});};
$("observe-suppliers").onclick=async()=>{
  if(busy||!report)return;
  busy=true;
  const {supplierObservation:previous,...snapshot}=report;
  report=snapshot;$("supplier-result").textContent="";controls();
  status("外部の非公式部品DBと照合中（部品番号のみ送信）");
  try{
    const observation=await observeShapedSuppliers(snapshot,{
      fetcher:boundedShapedSupplierFetcher(),signal:AbortSignal.timeout(45000)});
    if(report!==snapshot)return;
    report={...snapshot,supplierObservation:observation};
    const labels={"identity-match":"情報一致","identity-mismatch":"情報不一致",ambiguous:"情報矛盾",incomplete:"情報不足","not-returned":"検索結果なし",unavailable:"取得不能"};
    $("supplier-result").textContent=observation.observations.map(o=>
      [o.lcsc,o.refs.join(", "),labels[o.status],o.observedManufacturerPart??"—",o.observedPackage??"—"].join(" · ")).join("\n");
    status("非公式部品情報の照合完了。供給元・在庫・形状の真正性未認証、発注不可。");
  }catch(e){if(report===snapshot)status("外部照合不可: "+e.message);}
  finally{busy=false;controls();}
};
$("observe-datasheets").onclick=async()=>{
  if(busy||!report?.footprintComparison)return;
  busy=true;
  const {datasheetObservation:previous,...snapshot}=report;
  report=snapshot;$("datasheet-result").textContent="";controls();
  status("指定されたLCSC直接PDFを取得中（資料URLのみ送信）");
  try{
    const observation=await observeShapedDatasheets(snapshot);
    if(report!==snapshot)return;
    report={...snapshot,datasheetObservation:observation};
    const labels={"pdf-bytes-observed":"PDFバイト取得済み","not-pdf":"PDF形式不一致","size-limit":"容量制限","unavailable":"取得不能","missing":"資料なし","unsupported-source":"未対応URL"};
    $("datasheet-result").textContent=observation.observations.map(o=>
      [o.ref,labels[o.status],o.byteLength===null?"—":o.byteLength+" bytes",o.sha256??"—"].join(" · ")).join("\n");
    status("資料取得記録完了。内容・部品適合性・真正性未検証、発注不可。");
  }catch(e){if(report===snapshot)status("資料取得不可: "+e.message);}
  finally{busy=false;controls();}
};
async function downloadReviewZip(includeFabrication){
  if(busy||!session||!report?.jlcpcbPreview||formDraft||drawingDraft)return;
  busy=true;controls();
  try{
    const raw=$("evidence-file").files[0]?await read("evidence-file",max):encoder.encode($("evidence").value);
    const geometry=$("geometry").files[0]?await read("geometry",max):drawingBytes??undefined;
    const bytes=await session.previewArchive(raw,geometry,{includeFabrication});
    const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"}));
    const a=document.createElement("a");a.href=url;a.download=includeFabrication?"PCBWB-SHAPED-COMBINED-DO-NOT-ORDER.zip":"PCBWB-SHAPED-JLCPCB-TABLES-DO-NOT-ORDER.zip";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    status((includeFabrication?"一括参考ZIP保存。":"参考BOM・CPL ZIP保存。")+"実KiCad再実行なし・発注不可。");
  }catch(e){status("参考ZIP保存不可: "+e.message);}
  finally{busy=false;controls();}
}
$("catalog-binding").onchange=()=>{ $("table-result").textContent="対応付け変更・次回保存時に再照合します。";controls(); };
$("catalog-binding-clear").onclick=()=>{if(!busy){$("catalog-binding").value="";$("catalog-binding").onchange();}};
async function downloadCatalogZip(includeFabrication){
  if(busy||!session||session.template.filledZone||!report?.jlcpcbPreview||formDraft||drawingDraft)return;
  busy=true;controls();
  try{
    const raw=$("evidence-file").files[0]?await read("evidence-file",max):encoder.encode($("evidence").value);
    const geometry=$("geometry").files[0]?await read("geometry",max):drawingBytes??undefined;
    const binding=$("catalog-binding").files[0]?await read("catalog-binding",65536):
      session.catalogBindingBytes(catalogChoiceInputs.map(input=>({ref:input.dataset.ref,lcsc:input.value})));
    const bytes=await session.catalogPreviewArchive(raw,geometry,binding,{includeFabrication});
    const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"}));
    const a=document.createElement("a");a.href=url;a.download=includeFabrication?"PCBWB-SHAPED-CATALOG-COMBINED-DO-NOT-ORDER.zip":"PCBWB-SHAPED-CATALOG-TABLES-DO-NOT-ORDER.zip";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    status((includeFabrication?"カタログ照合付き一括参考ZIP保存。":"カタログ照合付き参考BOM・CPL ZIP保存。")+"実KiCad再実行なし・発注不可。");
  }catch(e){status("カタログ照合付きZIP保存不可: "+e.message);}
  finally{busy=false;controls();}
}
$("catalog-table-zip").onclick=()=>downloadCatalogZip(false);
$("catalog-combined-zip").onclick=()=>downloadCatalogZip(true);
$("table-zip").onclick=()=>downloadReviewZip(false);
$("combined-zip").onclick=()=>downloadReviewZip(true);
$("report").onclick=()=>{if(report&&!busy)save("PCBWB-SHAPED-EVIDENCE-DO-NOT-ORDER.json",report);};
controls();
receiveShapedReview(bytes=>{
  if(busy||session||$("archive").files[0]||$("fresh-source").files[0])return;
  stagedSource=bytes;resetSession();
  $("fresh-source-note").textContent="設計画面からスナップショットを受信しました（"+bytes.length+" bytes）。以後の編集は反映されません。未送信です。";
  status("スナップショット受信済み。新規検証を実行してください。");
},()=>{$("fresh-source-note").textContent="引き継ぎ不可。検証JSONを選択してください。";});
