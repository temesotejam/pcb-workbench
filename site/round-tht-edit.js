import {createRoundThtCandidate} from "./round-tht-reference.js";
import {createIndependentFootprintCandidate} from "./independent-footprint.js";
// Empty geometry draft; full board validation remains mandatory.
const boardDimension=v=>Number.isFinite(v)&&v>=5&&v<=100&&Number(v.toFixed(6))===v;
export function createBlankReviewBoard(width,height){
  if(![width,height].every(boardDimension))throw Error("基板寸法は5〜100 mmです");
  return {format:"pcbwb-detached-round-tht-board",version:1,board:{width,height},components:[],nets:[],routes:[]};
}
export function resizeReviewBoard(doc,width,height){
  if(![width,height].every(boardDimension))throw Error("基板寸法は5〜100 mmです");
  const next=JSON.parse(JSON.stringify(doc));next.board={width,height};
  return next;
}
// Explicit, independent part reference. No catalog or existing component is needed.
// Full board validation remains mandatory before the candidate is accepted.
export function addExplicitReviewComponent(doc, raw, ref, x, y) {
  if(typeof ref!=="string"||!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(ref)||doc.components.some(c=>c.ref===ref)||doc.components.length>=64)
    throw Error("部品番号が不正・重複、または部品数上限です");
  if(![x,y].every(v=>Number.isFinite(v)&&Math.abs(v)<=100&&Number(v.toFixed(6))===v))throw Error("配置座標が不正です");
  if(typeof raw!=="string"||!raw.trim()||raw.length>65536)throw Error("参考形状JSONは64 Ki文字以内で指定してください");
  const reference=JSON.parse(raw);
  if(reference?.format==="pcbwb-round-tht-reference")createRoundThtCandidate(reference);
  else if(reference?.format==="pcbwb-exact-footprint-reference")createIndependentFootprintCandidate(reference);
  else throw Error("対応する独立参考形状JSONを指定してください");
  const next=JSON.parse(JSON.stringify(doc));
  next.components.push({ref,reference,pcb:{x,y,rotation:0}});
  return next;
}

// Pure detached-review component edits. Call the existing board validator before accepting a candidate.
export function duplicateReviewComponent(doc, templateRef, newRef, x, y) {
  if(typeof newRef!=="string"||!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(newRef)||doc.components.some(c=>c.ref===newRef))throw Error("部品番号が不正または重複しています");
  if(!Number.isFinite(x)||!Number.isFinite(y))throw Error("配置座標を入力してください");
  const template=doc.components.find(c=>c.ref===templateRef);
  if(!template)throw Error("複製元の部品がありません");
  const next=JSON.parse(JSON.stringify(doc));
  next.components.push({ref:newRef,reference:JSON.parse(JSON.stringify(template.reference)),pcb:{x,y,rotation:template.pcb.rotation}});
  return next;
}

export function removeReviewComponent(doc, ref, cascade=false) {
  if(!doc.components.some(c=>c.ref===ref))throw Error("削除対象の部品がありません");
  const attached=doc.nets.some(n=>n.pins.some(p=>p.ref===ref))||doc.routes.some(r=>r.from.ref===ref||r.to.ref===ref);
  if(attached&&cascade!==true)throw Error("接続済みの部品です。接続・配線の削除を明示してください");
  const next=JSON.parse(JSON.stringify(doc));
  next.components=next.components.filter(c=>c.ref!==ref);
  next.nets=next.nets.map(n=>({...n,pins:n.pins.filter(p=>p.ref!==ref)})).filter(n=>n.pins.length);
  next.routes=next.routes.filter(r=>r.from.ref!==ref&&r.to.ref!==ref);
  return next;
}

const samePin=(a,b)=>a.ref===b.ref&&a.pin===b.pin;
function checkPin(doc,p){
  if(!p||typeof p.ref!=="string"||typeof p.pin!=="string"||
    !doc.components.find(c=>c.ref===p.ref)?.reference.pads.some(a=>a.pin===p.pin))
    throw Error("端子が存在しません");
}
const pinCopy=p=>({ref:p.ref,pin:p.pin});
// Explicit logical connection only; never merge different nets or create copper implicitly.
export function connectReviewPins(doc,a,b,name){
  checkPin(doc,a);checkPin(doc,b);
  if(samePin(a,b))throw Error("異なる端子を選択してください");
  if(typeof name!=="string"||!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(name))throw Error("ネット名が不正です");
  for(const p of [a,b]){
    const owner=doc.nets.find(n=>n.pins.some(q=>samePin(p,q)));
    if(owner&&owner.name!==name)throw Error("異なるネットに接続済みです");
  }
  const next=JSON.parse(JSON.stringify(doc));
  let net=next.nets.find(n=>n.name===name);
  if(!net){net={name,pins:[]};next.nets.push(net);}
  for(const p of [a,b])if(!net.pins.some(q=>samePin(p,q)))net.pins.push(pinCopy(p));
  return next;
}
export function disconnectReviewPin(doc,p,cascade=false){
  checkPin(doc,p);
  if(!doc.nets.some(n=>n.pins.some(q=>samePin(p,q))))throw Error("未接続の端子です");
  const incident=r=>samePin(r.from,p)||samePin(r.to,p);
  if(doc.routes.some(incident)&&cascade!==true)throw Error("関連配線の削除を明示してください");
  const next=JSON.parse(JSON.stringify(doc));
  next.nets=next.nets.map(n=>({...n,pins:n.pins.filter(q=>!samePin(q,p))})).filter(n=>n.pins.length);
  next.routes=next.routes.filter(r=>!incident(r));
  return next;
}

// Straight single-layer route; the caller must run the full board validator before accepting.
export function addReviewRoute(doc,a,b,layer,width,{layerTransitions=false,allowShapedPlated=false}={}){
  checkPin(doc,a);checkPin(doc,b);
  if(samePin(a,b))throw Error("異なる端子を選択してください");
  const net=doc.nets.find(n=>n.pins.some(p=>samePin(p,a))&&n.pins.some(p=>samePin(p,b)));
  if(!net)throw Error("同じ論理ネットの端子を選択してください");
  if(!["top","bottom"].includes(layer)||!Number.isFinite(width)||width<.05||width>5)throw Error("配線層または幅が不正です");
  const plated=p=>{const format=doc.components.find(c=>c.ref===p.ref).reference.format;return format==="pcbwb-round-tht-reference"||(allowShapedPlated===true&&format==="pcbwb-shaped-tht-reference")};
  if(!layerTransitions&&layer==="bottom"&&[a,b].some(p=>!plated(p)))throw Error("裏面配線には両端ともTHTが必要です");
  if(doc.routes.some(r=>r.layer===layer&&((samePin(r.from,a)&&samePin(r.to,b))||(samePin(r.from,b)&&samePin(r.to,a)))))throw Error("同じ層に端子間配線が存在します");
  if(doc.routes.length>=256)throw Error("配線数の上限です");
  let i=1;while(doc.routes.some(r=>r.id==="T"+i))i++;
  const next=JSON.parse(JSON.stringify(doc));
  next.routes.push({id:"T"+i,net:net.name,from:pinCopy(a),to:pinCopy(b),layer,width,waypoints:[]});
  return next;
}
export function removeReviewRoute(doc,id){
  if(!doc.routes.some(r=>r.id===id))throw Error("配線を選択してください");
  const next=JSON.parse(JSON.stringify(doc));
  next.routes=next.routes.filter(r=>r.id!==id);
  return next;
}

 // Append or remove the last intermediate point without changing net, endpoints or layer.
 // Full board validation (including trace width and zero-length segments) remains mandatory.
export function appendReviewWaypoint(doc,id,point){
  const route=doc.routes.find(r=>r.id===id);
  if(!route)throw Error("配線を選択してください");
  if(!point||Object.keys(point).sort().join(",")!=="x,y"||!Number.isFinite(point.x)||!Number.isFinite(point.y))throw Error("中継点座標が不正です");
  if(route.waypoints.length>=128)throw Error("中継点数の上限です");
  const next=JSON.parse(JSON.stringify(doc));
  next.routes.find(r=>r.id===id).waypoints.push({x:point.x,y:point.y});
  return next;
}
export function removeLastReviewWaypoint(doc,id){
  const route=doc.routes.find(r=>r.id===id);
  if(!route||!route.waypoints.length)throw Error("削除できる中継点がありません");
  const next=JSON.parse(JSON.stringify(doc));
  next.routes.find(r=>r.id===id).waypoints.pop();
  return next;
}
