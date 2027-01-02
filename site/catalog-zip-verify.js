const endpoint = "/api/catalog-combined-verify";
const max = 1450000;
const combined = document.querySelector("#combined");
const source = document.querySelector("#source");
const button = document.querySelector("#verify");
const status = document.querySelector("#status");
const save = document.querySelector("#save-report");
let verifiedReport = null;
function clearReport() {
  verifiedReport = null;
  save.disabled = true;
}
save.addEventListener("click", () => {
  if (!verifiedReport || save.disabled) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(verifiedReport,null,2)+"\n"],{type:"application/json"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "REVIEW_ONLY-catalog-verification.json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
});
const files = () => [combined.files[0], source.files[0]];
function refresh() {
  clearReport();
  const [a,b] = files();
  button.disabled = !a || !b || !a.size || !b.size || a.size+b.size>max;
  status.textContent = a && b && button.disabled ? "ファイルの合計サイズが制限外です。" : a && b ? "2ファイル選択済み。独立再検証を実行できます。" : "検証する2ファイルを選択してください。";
}
combined.addEventListener("change", refresh);
source.addEventListener("change", refresh);
function encode(bytes) {
  let binary="";
  for(let i=0;i<bytes.length;i+=16384) binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(binary);
}
async function hash(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)), n=>n.toString(16).padStart(2,"0")).join("");
}
button.addEventListener("click", async () => {
  const [a,b] = files();
  if(button.disabled || !a || !b || !a.size || !b.size || a.size+b.size>max) return;
  if(!confirm("選択した2つのZIPをこのサイトの検証サーバーに送信しますか？")) return;
  clearReport();
  button.disabled=combined.disabled=source.disabled=true;
  status.textContent="独立検証中…";
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),60000);
  try {
    const options={credentials:"same-origin",redirect:"error",cache:"no-store",signal:controller.signal};
    const cap=await fetch(endpoint,options);
    if(!cap.ok) throw Error("検証サービスなし");
    const info=await cap.json();
    if(info.service!=="pcbwb-catalog-combined-verify-v1" || info.orderReady!==false || info.maxPairBytes!==max) throw Error("非対応サービス");
    const x=new Uint8Array(await a.arrayBuffer()), y=new Uint8Array(await b.arrayBuffer());
    const [xh,yh]=await Promise.all([hash(x),hash(y)]);
    const response=await fetch(endpoint,{...options,method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({combined:encode(x),source:encode(y)})});
    if(!response.ok) throw Error("検証失敗");
    const result=await response.json();
    if(result.combinedArchiveSha256!==xh || result.sourceArchiveSha256!==yh ||
       result.archiveByteParity!==true || result.catalogIdentityParity!==true || result.placementCorrectionParity!==true ||
       result.freshIndependentDrc!==false || result.archiveAuthenticated!==false || result.orderReady!==false ||
       !Number.isInteger(result.componentCount) || result.componentCount<1 || result.componentCount>64 ||
       !Number.isInteger(result.groupCount) || result.groupCount<1 || result.groupCount>result.componentCount) throw Error("応答不一致");
    verifiedReport = {format:"pcbwb-catalog-combined-verification-report",version:1,
      combinedArchiveSha256:xh,sourceArchiveSha256:yh,componentCount:result.componentCount,groupCount:result.groupCount,
      archiveByteParity:true,catalogIdentityParity:true,placementCorrectionParity:true,
      freshIndependentDrc:false,archiveAuthenticated:false,orderReady:false};
    save.disabled=false;
    status.textContent="独立整合性検証: 成功\n部品数: "+result.componentCount+" / BOMグループ: "+result.groupCount+"\n発注不可 (REVIEW ONLY)\n総合ZIP SHA-256: "+xh+"\n元ZIP SHA-256: "+yh;
  } catch {
    status.textContent="検証できませんでした。サービスの有無、ZIPの組合せ、サイズを確認してください。発注不可。";
  } finally {
    clearTimeout(timer);
    button.disabled=combined.disabled=source.disabled=false;
  }
});
refresh();
