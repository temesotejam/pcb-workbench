// One-shot same-origin, in-memory snapshot handoff. No persistence or HTTP.
const ready="pcbwb-shaped-review-ready-v1", offer="pcbwb-shaped-review-source-v1";
const max=2000000;
const validSource=s=>typeof s==="string"&&s.length>0&&s.length<=max&&new TextEncoder().encode(s).length<=max;
const exact=(data,keys)=>data&&typeof data==="object"&&!Array.isArray(data)&&Object.keys(data).length===keys.length&&keys.every(k=>Object.hasOwn(data,k));
export function offerShapedReview(source,win=window){
  if(!validSource(source))throw Error("検証JSONは2 MB以下にしてください");
  const origin=win.location.origin;
  if(origin==="null")throw Error("同一オリジンで開いてください");
  const child=win.open("shaped-evidence-editor.html?from-editor=1","_blank");
  if(!child)throw Error("レビュー画面のポップアップを許可してください");
  let timer;
  const clean=()=>{win.removeEventListener("message",onMessage);win.clearTimeout(timer);};
  function onMessage(event){
    if(event.origin!==origin||event.source!==child||!exact(event.data,["type"])||event.data.type!==ready)return;
    clean();child.postMessage({type:offer,source},origin);
  }
  win.addEventListener("message",onMessage);
  timer=win.setTimeout(clean,30000);
}
export function receiveShapedReview(onSource,onFailure,win=window){
  if(new URL(win.location.href).searchParams.get("from-editor")!=="1")return false;
  const parent=win.opener,origin=win.location.origin;
  if(!parent||origin==="null"){onFailure();return false;}
  let timer;
  const clean=()=>{win.removeEventListener("message",onMessage);win.clearTimeout(timer);win.opener=null;};
  function onMessage(event){
    if(event.origin!==origin||event.source!==parent||!exact(event.data,["type","source"])||event.data.type!==offer)return;
    const source=event.data.source;
    clean();
    if(!validSource(source)){onFailure();return;}
    onSource(new TextEncoder().encode(source));
  }
  win.addEventListener("message",onMessage);
  timer=win.setTimeout(()=>{clean();onFailure();},30000);
  parent.postMessage({type:ready},origin);
  return true;
}
