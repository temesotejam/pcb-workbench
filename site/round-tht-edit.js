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
