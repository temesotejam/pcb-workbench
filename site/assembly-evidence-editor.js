import {validateTemplate,editTemplate,prefillTemplate,validateHostedCorrection} from "./assembly-evidence-model.js";
const $=id=>document.getElementById(id), fields=[["offsetXmm","ΔX (mm)"],["offsetYmm","ΔY (mm)"],["angleOffsetDeg","Δθ (°)"],["datumSource","実装基準点の根拠"],["orientationSource","搭載角度の根拠"]];
let model=null, importedAnchor=null, hostedContext=null, reviewResult=null, busy=false;
function status(msg){$("status").textContent=msg}
async function read(id){const f=$(id).files[0];if(!f||f.size<1||f.size>2*1024*1024)throw Error("JSONは2 MiB以下のファイルを選択してください");return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await f.arrayBuffer()))}
function controls(){for(const id of ["prefill","save-draft","save-complete"])$(id).disabled=busy||!model;$("load").disabled=busy;$("run-review").disabled=busy||!hostedContext||!model;$("save-review").disabled=busy||!reviewResult;for(const input of $("rows").querySelectorAll("input"))input.disabled=busy}
function render(){
 $("rows").replaceChildren();$("binding").textContent=model?"設計: "+model.revisionSha256+" / 基板: "+model.boardSha256+" / レビュー: "+model.reviewManifestSha256:"";
 if(!model){controls();return}
 for(const p of model.placements){
  const group=document.createElement("fieldset"), legend=document.createElement("legend");legend.textContent=[p.ref,p.lcsc,p.manufacturerPart,p.package,p.side].join(" · ");group.append(legend);
  for(const [key,title] of fields){
   const label=document.createElement("label"), input=document.createElement("input");label.textContent=title;const isText=key.endsWith("Source");
   input.type=isText?"text":"number";if(isText){input.maxLength=500;label.className="sources"}else{const max=key==="angleOffsetDeg"?360:100;input.min=-max;input.max=max;input.step="any"}
   input.value=p[key]??"";input.dataset.ref=p.ref;input.dataset.field=key;label.append(input);group.append(label);
  }$("rows").append(group);
 }controls();
}
function collect(){
 if(!model)throw Error("テンプレートを読み込んでください");
 let next=model;
 for(const input of $("rows").querySelectorAll("input")){
  if(!input.validity.valid)throw Error("入力範囲を確認してください: "+input.dataset.ref);
  const raw=input.value, key=input.dataset.field, value=raw.trim()===""?null:key.endsWith("Source")?raw:input.valueAsNumber;
  next=editTemplate(next,input.dataset.ref,key,value);
 }return next;
}
$("load").onclick=async()=>{if(busy)return;busy=true;controls();try{const f=$("template").files[0];if(!f)throw Error("ファイルを選択してください");
 if(/\.zip$/i.test(f.name)||f.type==="application/zip"){
  if(f.size<1||f.size>32*1024*1024)throw Error("参考ZIPは32 MiB以下のファイルを選択してください");
  const {importHostedAssemblyEvidence}=await import("./browser-independent-review-project.js");
  const result=await importHostedAssemblyEvidence(new Uint8Array(await f.arrayBuffer()));
  model=result.template;importedAnchor=result.anchor;hostedContext=result;
 }else{model=validateTemplate(await read("template"));importedAnchor=null;hostedContext=null}
 clearReview();render();status(importedAnchor?"ZIP内の整合性を確認し読み込みました。真正性未認証・未承認。":"テンプレート読み込み済み。未承認。")}catch(e){status("読み込み不可: "+e.message)}finally{busy=false;controls()}};
$("prefill").onclick=async()=>{if(busy)return;try{const current=collect();busy=true;controls();const a=$("anchor").files[0]?await read("anchor"):importedAnchor, c=await read("catalog");const result=prefillTemplate(current,a,c);model=result.document;clearReview();render();status(result.filled+" 部品の空欄を補完しました。未承認。")}catch(e){status("補完不可: "+e.message)}finally{busy=false;controls()}};
function save(complete){try{const next=validateTemplate(collect(),complete), bytes=JSON.stringify(next,null,2)+"\n";if(new TextEncoder().encode(bytes).length>2*1024*1024)throw Error("出力が2 MiBを超えます");model=next;const url=URL.createObjectURL(new Blob([bytes],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download=complete?"PCBWB-ASSEMBLY-EVIDENCE-DO-NOT-ORDER.json":"PCBWB-ASSEMBLY-EVIDENCE-DRAFT.json";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);status("入力JSON保存。実KiCad再照合が必要です。")}catch(e){status("保存不可: "+e.message)}}
$("save-draft").onclick=()=>save(false);$("save-complete").onclick=()=>save(true);render();

function clearReview(){if(reviewResult)status("補正入力が変更されました。再検証が必要です。");reviewResult=null;$("review-rows").replaceChildren();controls()}
$("rows").addEventListener("input",clearReview);
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
async function boundedJson(response,limit){
 if(!response.ok)throw Error("サーバー応答 HTTP "+response.status);
 if(response.headers.get("content-type")?.split(";")[0].trim()!=="application/json"||!response.body)throw Error("JSON応答が必要です");
 const reader=response.body.getReader(), chunks=[];let size=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;
   if(size>limit){await reader.cancel();throw Error("サーバー応答が上限を超えています")}chunks.push(value)}
 }finally{reader.releaseLock()}
 const bytes=new Uint8Array(size);let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
$("run-review").onclick=async()=>{
 if(busy||!hostedContext)return;
 clearReview();busy=true;controls();
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),240000);
 try{
  const current=validateTemplate(collect(),true);
  const {workspace,reviewManifest,anchor}=hostedContext;
  const bytes=new TextEncoder().encode(JSON.stringify({workspace,reviewManifest,corrections:current}));
  if(bytes.length>2000000)throw Error("送信データがサーバー上限を超えています");
  if(await sha(new TextEncoder().encode(reviewManifest))!==current.reviewManifestSha256)throw Error("元レビューが一致しません");
  const requestSha=await sha(bytes);
  const url="/api/independent-assembly-correction", options={credentials:"same-origin",mode:"same-origin",redirect:"error",cache:"no-store",signal:controller.signal};
  status("独立検証サービスを確認中…");
  const capability=await boundedJson(await fetch(url,options),4096);
  if(capability?.service!=="pcbwb-independent-assembly-correction-v1"||capability.orderReady!==false||capability.independentDrc!==true||capability.assemblyVerified!==false)throw Error("未対応の独立実装補正サービス");
  status("実KiCadによる再検証中…");
  const report=await boundedJson(await fetch(url,{...options,method:"POST",headers:{"Content-Type":"application/json"},body:bytes}),4*1024*1024);
  validateHostedCorrection(report,current,anchor,requestSha);
  model=current;reviewResult=report;
  for(const p of report.placements){const tr=document.createElement("tr");
   for(const value of [p.ref,p.candidateXmm,p.candidateYmm,p.candidateRotationDeg]){const td=document.createElement("td");td.textContent=String(value);tr.append(td)}
   $("review-rows").append(tr)}
  status("独立再検証済みの補正計算結果 "+report.placements.length+" 部品。製造未承認・CPLではありません。");
 }catch(e){status("再検証不可: "+e.message)}finally{clearTimeout(timer);busy=false;controls()}
};
$("save-review").onclick=()=>{
 if(!reviewResult||busy)return;
 const url=URL.createObjectURL(new Blob([JSON.stringify(reviewResult,null,2)+"\n"],{type:"application/json"})),a=document.createElement("a");
 a.href=url;a.download="PCBWB-INDEPENDENT-ASSEMBLY-CORRECTION-DO-NOT-ORDER.json";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
controls();
