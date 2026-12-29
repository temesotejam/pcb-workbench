// Structured draft editing only; the existing review remains authoritative.
export const fields=["supplierLcsc","supplierUrl","supplierSource","offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"];
export const numeric=["offsetXmm","offsetYmm","angleOffsetDeg"];
function exact(o,keys){return !!o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));}
export function openForm(template,doc){
  const fail=()=>{throw Error("テンプレートの部品識別・設計ハッシュまたは入力形式が一致しません");};
  if(!exact(doc,Object.keys(template))||Object.keys(template).some(k=>k!=="placements"&&doc[k]!==template[k])||
    !Array.isArray(doc.placements)||doc.placements.length!==template.placements.length)fail();
  const rows=new Map(template.placements.map(t=>[t.ref,t])),seen=new Set();
  for(const p of doc.placements){
    const t=rows.get(p?.ref);
    if(!t||seen.has(p.ref)||!exact(p,Object.keys(t))||Object.keys(t).some(k=>!fields.includes(k)&&p[k]!==t[k]))fail();
    seen.add(p.ref);
    for(const k of fields){
      const v=p[k];
      if(v===null)continue;
      if(numeric.includes(k)?typeof v!=="number"||!Number.isFinite(v):typeof v!=="string"||/[\r\n\u0000]/u.test(v))fail();
    }
  }
  return JSON.parse(JSON.stringify(doc));
}
export function fieldValue(key,raw){
  if(!fields.includes(key)||typeof raw!=="string")throw Error("不正な入力項目");
  if(raw==="")return null;
  if(numeric.includes(key)){
    if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw))throw Error("数値を入力してください: "+key);
    const n=Number(raw);
    if(!Number.isFinite(n)||Math.abs(n)>(key==="angleOffsetDeg"?360:100))throw Error("補正値が範囲外です: "+key);
    return n;
  }
  if(!raw.trim()||[...raw].length>500||/[\u0000-\u001f\u007f]/u.test(raw))throw Error("資料・識別情報の入力が不正です: "+key);
  if(key==="supplierLcsc"&&!/^C[1-9][0-9]{0,11}$/.test(raw))throw Error("LCSC番号が不正です");
  if(key==="supplierUrl"&&!/^https:\/\/jlcpcb\.com\/partdetail\/C[1-9][0-9]{0,11}$/.test(raw))throw Error("JLCPCB部品URLが不正です");
  return raw;
}
