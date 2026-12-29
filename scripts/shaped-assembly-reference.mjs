// Separate assembly reference for the detached shaped plated review CLI.
// The parsed KiCad datum is not a verified physical pick-and-place centroid.
import {parseKicadBoard} from "./imported-kicad-outlines.js";
const children=(n,k)=>n.filter(e=>Array.isArray(e)&&e[0]===k);
const one=(n,k)=>{const items=children(n,k);if(items.length!==1)throw Error("Assembly reference: invalid "+k);return items[0];};
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-6;
const num=s=>{if(typeof s!=="string"||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s))throw Error("Assembly reference: invalid coordinate");return Number(s);};
const csv=rows=>rows.map(row=>row.map(v=>{
  let s=String(v??"");
  if(typeof v==="string"&&/^[\s\uFEFF]*[=+\-@]/u.test(s))s="'"+s;
  return '"'+s.replace(/"/g,'""')+'"';
}).join(",")).join("\r\n")+"\r\n";
export function shapedAssemblyReference(model,boardText,revision){
  if(!/^[a-f0-9]{64}$/.test(revision)||!Array.isArray(model?.components)||!model.components.length||
     model.components.length>64||typeof boardText!=="string"||boardText.length>8*1024*1024)
    throw Error("Assembly reference: invalid input");
  const footprints=children(parseKicadBoard(boardText),"footprint");
  const scope="DO_NOT_ORDER_REFERENCE_ONLY",parts=[["Scope","Design SHA-256","Designator","Declared LCSC (unverified)","Manufacturer part","Package","Mount","Reference URL","Drawing","Datum","Quantity"]];
  const placement=[["Scope","Design SHA-256","Designator","Model anchor X (mm)","Model anchor Y (mm)","Model rotation (deg)","KiCad anchor X (mm)","KiCad anchor Y (mm)","KiCad rotation (deg)","Side","Datum"]];
  const byRef=new Map();
  for(const fp of footprints){
    const references=children(fp,"fp_text").filter(x=>x[1]==="reference");
    if(references.length!==1||typeof references[0][2]!=="string")throw Error("Assembly reference: missing designator");
    const ref=JSON.parse(references[0][2]);
    if(byRef.has(ref))throw Error("Assembly reference: duplicate designator");
    byRef.set(ref,fp);
  }
  if(byRef.size!==model.components.length)throw Error("Assembly reference: component count mismatch");
  for(const {ref,reference,pcb} of model.components){
    const fp=byRef.get(ref);
    if(!fp)throw Error("Assembly reference: designator mismatch");
    byRef.delete(ref);
    const plated=["pcbwb-shaped-tht-reference","pcbwb-round-tht-reference"].includes(reference.format);
    if(!plated&&reference.format!=="pcbwb-exact-footprint-reference")throw Error("Assembly reference: unsupported identity");
    const a=one(fp,"at"),layer=one(fp,"layer"),attr=one(fp,"attr");
    if(![3,4].includes(a.length)||layer.length!==2||layer[1]!=='"F.Cu"'||attr.length!==2||attr[1]!== (plated?"through_hole":"smd"))
      throw Error("Assembly reference: mount or side mismatch");
    const x=num(a[1]),y=num(a[2]),rotation=a.length===4?num(a[3]):0;
    if(!near(x,100+pcb.x)||!near(y,100-pcb.y)||!near(rotation,pcb.rotation))
      throw Error("Assembly reference: anchor mismatch");
    parts.push([scope,revision,ref,plated?"":reference.lcsc,reference.manufacturerPart,reference.package,plated?"THT":"SMD",reference.source,reference.drawing,reference.datum,1]);
    placement.push([scope,revision,ref,pcb.x,pcb.y,pcb.rotation,x,y,rotation,"Top",reference.datum]);
  }
  if(byRef.size)throw Error("Assembly reference: unmatched designators");
  return {format:"pcbwb-shaped-assembly-reference",version:1,designSha256:revision,
    components:model.components.length,serializedAnchorParity:true,orderReady:false,supplierAuthenticated:false,
    centroidVerified:false,rotationQualified:false,partsCsv:csv(parts),placementCsv:csv(placement)};
}

export {csv};
