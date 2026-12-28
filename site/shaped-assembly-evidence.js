// Explicit evidence input for independent shaped boards; not supplier authentication.
import {validateTemplate,topPlacementCorrection} from "./assembly-evidence-model.js";
const format="pcbwb-shaped-assembly-evidence-input";
const identity=["ref","declaredLcsc","manufacturerPart","package","mount","side"];
const fields=["supplierLcsc","supplierUrl","supplierSource","offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"];
const hashes=["designSha256","boardSha256","manifestSha256","partsSha256","placementSha256"];
const exact=(o,keys)=>o!==null&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const hash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const lcsc=x=>typeof x==="string"&&/^C[1-9][0-9]{0,11}$/.test(x);
const desc=x=>typeof x==="string"&&x.trim().length>0&&[...x].length<=500&&!/[\u0000-\u001f\u007f]/u.test(x);
const invalid=()=>{throw Error("Invalid or mismatched shaped assembly evidence");};
const flags=()=>({supplierAuthenticated:false,stockVerified:false,centroidVerified:false,rotationQualified:false,assemblyVerified:false,orderReady:false});

export function shapedEvidenceTemplate(model,binding){
 if(!exact(binding,[...hashes,"bareBoardSha256","filledZone"])||!hashes.every(k=>hash(binding[k]))||
    typeof binding.filledZone!=="boolean"||(binding.filledZone?!hash(binding.bareBoardSha256):binding.bareBoardSha256!==null)||
    ![1,2].includes(model?.version)||!Array.isArray(model.components)||!model.components.length||model.components.length>64)invalid();
 const seen=new Set();
 const placements=model.components.map(c=>{
   const p=c?.reference,ref=c?.ref;
   const tht=["pcbwb-shaped-tht-reference","pcbwb-round-tht-reference"].includes(p?.format);
   if(typeof ref!=="string"||ref.length>128||!/^[A-Za-z]+[0-9]+$/.test(ref)||seen.has(ref.toUpperCase())||
      !desc(p?.manufacturerPart)||!desc(p?.package)||(!tht&&(p?.format!=="pcbwb-exact-footprint-reference"||!lcsc(p.lcsc))))invalid();
   seen.add(ref.toUpperCase());
   return {ref,declaredLcsc:tht?null:p.lcsc,manufacturerPart:p.manufacturerPart,package:p.package,
     mount:tht?"THT":"SMD",side:"Top",...Object.fromEntries(fields.map(k=>[k,null]))};
 });
 return {format,version:1,...binding,placements};
}

export function shapedEvidenceReview(model,binding,positions,evidence){
 const template=shapedEvidenceTemplate(model,binding);
 if(!exact(evidence,Object.keys(template))||Object.keys(template).some(k=>k!=="placements"&&evidence[k]!==template[k])||
    !Array.isArray(evidence.placements)||evidence.placements.length!==template.placements.length||
    !Array.isArray(positions)||positions.length!==template.placements.length)invalid();
 const rows=new Map(evidence.placements.map(e=>[e?.ref,e])),anchors=new Map(positions.map(a=>[a?.ref,a]));
 if(rows.size!==template.placements.length||anchors.size!==template.placements.length)invalid();
 const parts=new Map();
 const corrections=template.placements.map(t=>{
   const e=rows.get(t.ref),a=anchors.get(t.ref),c=model.components.find(c=>c.ref===t.ref);
   if(!exact(e,[...identity,...fields])||identity.some(k=>e[k]!==t[k])||!lcsc(e.supplierLcsc)||
      (t.declaredLcsc!==null&&e.supplierLcsc!==t.declaredLcsc)||
      e.supplierUrl!=="https://jlcpcb.com/partdetail/"+e.supplierLcsc||!desc(e.supplierSource)||
      !desc(e.datumSource)||!desc(e.orientationSource)||
      !a||a.side!=="Top"||a.modelXmm!==c.pcb?.x||a.modelYmm!==c.pcb?.y||a.modelRotationDeg!==c.pcb?.rotation||
      ![a.modelXmm,a.modelYmm,a.kiCadXmm,a.kiCadYmm,a.kiCadRotationDeg].every(Number.isFinite)||
      Math.abs(a.kiCadXmm-(100+c.pcb.x))>0.000002||Math.abs(a.kiCadYmm-(c.pcb.y-100))>0.000002||
      Math.min(((a.kiCadRotationDeg-a.modelRotationDeg)%360+360)%360,((a.modelRotationDeg-a.kiCadRotationDeg)%360+360)%360)>0.000002)invalid();
   const key=JSON.stringify([t.manufacturerPart,t.package,t.mount]);
   if(parts.has(e.supplierLcsc)&&parts.get(e.supplierLcsc)!==key)invalid();
   parts.set(e.supplierLcsc,key);
   return {ref:t.ref,lcsc:e.supplierLcsc,manufacturerPart:t.manufacturerPart,package:t.package,side:t.side,
     ...Object.fromEntries(fields.slice(3).map(k=>[k,e[k]]))};
 });
 const valid=validateTemplate({format:"pcbwb-common-artwork-assembly-correction-input",version:1,
   revisionSha256:binding.designSha256,boardSha256:binding.boardSha256,reviewManifestSha256:binding.manifestSha256,
   placements:corrections},true,"pcbwb-common-artwork-assembly-correction-input");
 const placements=valid.placements.map(e=>{
   const p=topPlacementCorrection(anchors.get(e.ref),e);
   return {...rows.get(e.ref),candidateXmm:Number(p.candidateXmm.toFixed(6)),
     candidateYmm:Number(p.candidateYmm.toFixed(6)),candidateRotationDeg:p.candidateRotationDeg};
 });
 return {format:"pcbwb-shaped-assembly-evidence-review",version:1,...binding,placements,
   coordinateFrame:"KiCad POS absolute X right, Y up; Gerber/factory origin not freshly checked",
   userSuppliedEvidenceOnly:true,...flags()};
}
