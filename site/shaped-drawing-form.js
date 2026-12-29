// Blank drawing transcription; original coordinates are never populated. Existing review remains authoritative.
const kinds={"pcbwb-exact-footprint-reference":"smd","pcbwb-round-tht-reference":"round","pcbwb-shaped-tht-reference":"shaped"};
const hashKeys=["designSha256","boardSha256","manifestSha256","evidenceSha256"];
export const shapes={"smd":["rect","rotated_rect","pill"],"shaped":["circle","rect","oval"]};
export function drawingRows(model){
  const rows=model.components.map(({ref,reference:r})=>({ref,format:r.format,kind:kinds[r.format],manufacturerPart:r.manufacturerPart,package:r.package,pins:r.pads.map(p=>p.pin)}));
  if(rows.some(r=>!r.kind||r.pins.length<2||r.pins.length>64)||rows.length>64||rows.reduce((n,r)=>n+r.pins.length,0)>256)throw Error("フォームの対応範囲外です（最大256端子）。JSON入力を使用してください");
  return rows;
}
function drawingNumber(raw){
  if(typeof raw!=="string"||!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw))throw Error("図面の数値を入力してください");
  const n=Number(raw);
  if(!Number.isFinite(n)||Math.abs(n)>3600||Number(n.toFixed(6))!==n)throw Error("図面の数値が範囲外または小数6桁を超えています");
  return n||0;
}
function drawingLabel(raw){
  if(typeof raw!=="string"||!raw.length||raw.length>512||raw.trim()!==raw||/[\u0000-\u001f\u007f]/.test(raw))throw Error("資料・図面・座標基準を明示してください");
  return raw;
}
export function drawingPadFields(kind){
  if(kind==="smd")return ["x","y","width","height","rotation","shape","radius"];
  if(kind==="round")return ["x","y","diameter","drill"];
  if(kind==="shaped")return ["x","y","width","height","shape","drill"];
  throw Error("未対応のパッド形式");
}
export function buildDrawingInput(report,rows,drafts){
  if(!hashKeys.every(k=>typeof report[k]==="string"&&/^[a-f0-9]{64}$/.test(report[k])))throw Error("検証結果の識別情報がありません");
  if(!Array.isArray(drafts)||drafts.length!==rows.length||new Set(rows.map(r=>r.ref)).size!==rows.length)throw Error("部品行が一致しません");
  const placements=new Map(report.placements.map(p=>[p.ref,p]));
  const entries=[];
  for(let i=0;i<rows.length;i++){
    const row=rows[i],d=drafts[i],p=placements.get(row.ref);
    if(!p||d.ref!==row.ref||typeof d.include!=="boolean"||p.manufacturerPart!==row.manufacturerPart||p.package!==row.package)throw Error("部品識別が一致しません");
    if(!d.include)continue;
    if(!Array.isArray(d.pads)||d.pads.length!==row.pins.length)throw Error("端子数が一致しません");
    const source=drawingLabel(d.source);
    if(!/^https:\/\/[^\s]+$/.test(source))throw Error("HTTPS資料URLが必要です");
    const reference={format:row.format,version:1,units:"mm",manufacturerPart:row.manufacturerPart,package:row.package,source,drawing:drawingLabel(d.drawing),datum:drawingLabel(d.datum),pads:d.pads.map((raw,j)=>{
      if(raw.pin!==row.pins[j])throw Error("端子番号が一致しません");
      const pad={pin:raw.pin};
      for(const k of drawingPadFields(row.kind)){
        if(k==="shape"){
          if(!shapes[row.kind].includes(raw.shape))throw Error("パッド形状を選択してください");
          pad.shape=raw.shape;
        }else if(k==="radius"&&raw.shape!=="pill"){
          if(raw.radius!=="")throw Error("丸角以外では半径を空欄にしてください");
        }else pad[k]=drawingNumber(raw[k]);
      }
      return pad;
    })};
    if(row.kind==="smd")reference.lcsc=p.supplierLcsc;
    entries.push({ref:row.ref,supplierLcsc:p.supplierLcsc,reference});
  }
  if(!entries.length)throw Error("照合する部品を1つ以上選択してください");
  return {format:"pcbwb-shaped-footprint-comparison-input",version:1,...Object.fromEntries(hashKeys.map(k=>[k,report[k]])),entries};
}
