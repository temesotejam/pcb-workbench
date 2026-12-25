import {requestParts,partReviewRequest} from "./live-part-search.js";
import {documentedPinFunctions} from "./pin-functions.js";
const $=id=>document.getElementById(id)
const cell=(row,tag,value)=>{const el=document.createElement(tag);el.textContent=String(value??"未確認");row.append(el);return el}
const official=id=>"https://jlcpcb.com/partdetail/"+id
function normalizeId(v){const s=String(v??"").trim().toUpperCase();return /^C\d+$/.test(s)?s:/^\d+$/.test(s)?"C"+s:null}
function rowLink(row,id){const td=cell(row,"td",""),a=document.createElement("a");a.textContent=id;a.href=official(id);a.target="_blank";a.rel="noopener noreferrer";td.append(a)}
// Source links are supplied catalog evidence, not authenticated geometry.
export function catalogPinEvidence(part){
 try{
  const pins=documentedPinFunctions(part);if(!pins)return null;
  const e=part.pinoutEvidence;
  for(const s of [e.datasheetUrl,e.orderingUrl]){
   if(s.length>2048||!/^https:\/\/[A-Za-z0-9.-]+(?::[0-9]+)?(?:[/?#][^\s\\]*)?$/.test(s))return null;
  }
  if(e.reference.length>500)return null;
  return {pins,reference:e.reference,datasheetUrl:e.datasheetUrl,orderingUrl:e.orderingUrl,orderReady:false};
 }catch{return null}
}
function sourceLink(parent,url,label){
 const a=document.createElement("a");a.href=url;a.textContent=label;a.target="_blank";a.rel="noopener noreferrer";parent.append(a);
}
function saveReview(request){
 const url=URL.createObjectURL(new Blob([JSON.stringify(request,null,2)+"\n"],{type:"application/json"}));
 const a=document.createElement("a");a.href=url;a.download=request.candidate.lcsc+"-review-request.json";document.body.append(a);
 try{a.click()}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}
}
function renderRows(target,parts,live=false,query="",observedAt=""){
 target.replaceChildren()
 if(!parts.length){cell(target,"p","一致する部品はありません。");return}
 const table=document.createElement("table"),header=document.createElement("tr")
 for(const name of ["JLCPCB番号","メーカー型番","Package","仕様 / 説明","区分","在庫（参考）","単価（参考）","操作"])cell(header,"th",name)
 table.append(header)
 for(const p of parts){
  const id=normalizeId(live?p.id:p.lcsc);if(!id)continue
  const row=document.createElement("tr")
  rowLink(row,id)
  cell(row,"td",live?p.mfr:p.manufacturerPart)
  cell(row,"td",live?p.pkg:p.package)
  cell(row,"td",p.description)
  cell(row,"td",live?(p.identityConflict?"情報矛盾・選定不可":p.selectable?"登録情報一致・要公式確認":"要公式確認"):p.tier)
  cell(row,"td",live?p.stock:"未確認")
  cell(row,"td","未確認")
  const action=cell(row,"td",""),button=document.createElement("button")
  if(live&&p.identityConflict){button.disabled=true;button.textContent="情報矛盾";action.append(button);table.append(row);continue}
  if(live&&!p.selectable){
   const request=partReviewRequest(p,query,observedAt);
   button.textContent="調査依頼JSON";
   button.onclick=()=>saveReview(request);
   action.append(button);table.append(row);continue
  }
  if(!live){
   const evidence=catalogPinEvidence(p);
   if(evidence){
    const details=document.createElement("details"),summary=document.createElement("summary");
    summary.textContent="ピン配置の根拠（未認証）";details.append(summary);
    cell(details,"p",evidence.reference);
    cell(details,"p",Object.entries(evidence.pins).map(([n,v])=>n+": "+v).join(" / "));
    sourceLink(details,evidence.datasheetUrl,"データシート");details.append(document.createTextNode(" / "));
    sourceLink(details,evidence.orderingUrl,"型番根拠");action.append(details);
   }
  }
  button.textContent="部品番号をコピー"
  button.onclick=async()=>{try{await navigator.clipboard.writeText(id);$("catalog-status").textContent=id+" をコピーしました。チャットで指定できます。"}catch{$("catalog-status").textContent="部品番号: "+id}}
  action.append(button);table.append(row)
 }
 target.append(table)
}
export async function initCatalog(){
 let catalog
 try{const r=await fetch("catalog.json");if(!r.ok)throw new Error("HTTP "+r.status);catalog=(await r.json()).parts}
 catch(e){$("catalog-status").textContent="登録部品の読み込み失敗: "+e;catalog=[]}
 const local=() => {
  const q=$("catalog-query").value.trim().toLowerCase(),pkg=$("catalog-package").value.trim().toLowerCase()
  renderRows($("catalog-local"),catalog.filter(p=>(!q||[p.lcsc,p.manufacturerPart,p.manufacturer,p.description,p.kind,p.value].join(" ").toLowerCase().includes(q))&&(!pkg||p.package.toLowerCase()===pkg)))
 }
 $("catalog-query").addEventListener("input",local);$("catalog-package").addEventListener("input",local);local()
 $("catalog-search").addEventListener("submit",async e=>{
  e.preventDefault();const q=$("catalog-query").value.trim(),pkg=$("catalog-package").value.trim()
  if(!q){$("catalog-status").textContent="検索語かC番号を入力してください。";return}
  const button=$("catalog-submit");button.disabled=true;$("catalog-live").replaceChildren();$("catalog-status").textContent="外部の部品検索サービスへ問い合わせ中…"
  try{
   const hits=await requestParts(q,{parts:catalog},{packageFilter:pkg,signal:AbortSignal.timeout(15000)});
   const observedAt=new Date().toISOString();
   renderRows($("catalog-live"),hits,true,q,observedAt)
   $("catalog-status").textContent=hits.length+" 件（非公式集約データ・取得 "+new Date().toLocaleString("ja-JP")+"）。JLCPCB公式ページで実装可否・最新在庫・価格を確認してください。"
  }catch(e){$("catalog-status").textContent="外部検索を取得できません: "+e.message+"。登録済み部品または公式サイトを利用してください。"}
  finally{button.disabled=false}
 })
}
