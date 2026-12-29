import {importShapedAssemblyEvidence} from "./browser-independent-review-project.js";
import {observeShapedSuppliers,boundedShapedSupplierFetcher} from "./shaped-supplier-observation.js";
import {observeShapedDatasheets} from "./shaped-datasheet-observation.js";
import {fields,numeric,openForm,fieldValue} from "./shaped-evidence-form-model.js";
const $=id=>document.getElementById(id);
let session=null,report=null,busy=false,formDraft=null;
const fieldLabels={supplierLcsc:"LCSC番号",supplierUrl:"JLCPCB部品URL",supplierSource:"部品識別の根拠",offsetXmm:"中心補正 X (mm)",offsetYmm:"中心補正 Y (mm)",angleOffsetDeg:"回転補正 (°)",datumSource:"実装中心の根拠",orientationSource:"回転角の根拠"};
const encoder=new TextEncoder(),max=4*1024*1024;
const status=t=>{$("status").textContent=t;};
function controls(){
  $("archive").disabled=$("open").disabled=busy;
  for(const id of ["template","evidence","evidence-file","geometry","review"])$(id).disabled=busy||!session;
  for(const id of ["report","geometry-template","observe-suppliers"])$(id).disabled=busy||!report;
  $("observe-datasheets").disabled=busy||!report?.footprintComparison;
  $("form-open").disabled=busy||!session||!!formDraft||!!$("evidence-file").files[0];
  $("form-panel").hidden=!formDraft;$("form-panel").disabled=busy||!formDraft;
  if(formDraft)for(const id of ["archive","open","evidence","evidence-file","geometry","review"])$(id).disabled=true;
}
function invalidate(){
  report=null;$("result").textContent="";$("supplier-result").textContent="";$("datasheet-result").textContent="";controls();
}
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
    formDraft=draft;invalidate();status("部品別フォーム編集中・計算結果は無効です");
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
async function read(id,limit){
  const f=$(id).files[0];
  if(!f||f.size<1||f.size>limit)throw Error("ファイルサイズまたは選択内容を確認してください");
  return new Uint8Array(await f.arrayBuffer());
}
function save(name,obj){
  const url=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)+"\n"],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$("archive").onchange=()=>{session=null;$("evidence").value="";$("evidence-file").value="";$("geometry").value="";invalidate();status("参考ZIPの再読み込みが必要です");};
$("open").onclick=async()=>{
  if(busy)return;busy=true;session=null;invalidate();
  $("evidence").value="";$("evidence-file").value="";$("geometry").value="";
  try{
    session=await importShapedAssemblyEvidence(await read("archive",32*1024*1024));
    $("evidence").value=JSON.stringify(session.template,null,2)+"\n";
    status("内部整合性確認済み・記録済み配置基準点のみ。"+session.template.placements.length+" 部品。真正性未認証。");
  }catch(e){session=null;status("読み込み不可: "+e.message);}
  finally{busy=false;controls();}
};
for(const id of ["evidence","evidence-file","geometry"])$(id).addEventListener("input",()=>{invalidate();status("入力変更・再計算が必要です");});
$("template").onclick=()=>{if(session&&!busy)save("PCBWB-SHAPED-EVIDENCE-INPUT.json",session.template);};
$("review").onclick=async()=>{
  if(busy||!session||formDraft)return;busy=true;invalidate();
  try{
    const raw=$("evidence-file").files[0]?await read("evidence-file",max):encoder.encode($("evidence").value);
    if(raw.length>max)throw Error("入力が4 MiBを超えています");
    const geometry=$("geometry").files[0]?await read("geometry",max):undefined;
    report=await session.review(raw,geometry);
    $("result").textContent=report.placements.map(p=>[p.ref,p.supplierLcsc,p.candidateXmm+" mm",p.candidateYmm+" mm",p.candidateRotationDeg+"°"].join(" · ")).join("\n")+
      (report.footprintComparison?"\n\n"+report.footprintComparison.comparisons.map(c=>c.ref+" · "+c.status+" · "+c.differences.map(d=>d.pin+": "+d.fields.join(", ")).join("; ")).join("\n"):"");
    status("参考補正計算完了。実KiCad再実行なし・資料真正性未認証・発注不可。");
  }catch(e){report=null;status("計算不可: "+e.message);}
  finally{busy=false;controls();}
};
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
$("report").onclick=()=>{if(report&&!busy)save("PCBWB-SHAPED-EVIDENCE-DO-NOT-ORDER.json",report);};
controls();
