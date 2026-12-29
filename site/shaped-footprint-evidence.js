// Compare a second explicit drawing transcription, never authenticate its source.
import {createIndependentFootprintCandidate} from "./independent-footprint.js";
import {createRoundThtCandidate,createShapedThtCandidate} from "./round-tht-reference.js";
const flags=["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady"];
const hashes=["designSha256","boardSha256","manifestSha256","evidenceSha256"];
const hash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const fail=()=>{throw Error("Invalid or mismatched footprint comparison evidence");};
function normalize(r){
 if(r?.format==="pcbwb-exact-footprint-reference")return createIndependentFootprintCandidate(r).pads;
 if(r?.format==="pcbwb-round-tht-reference")return createRoundThtCandidate(r).pads;
 if(r?.format==="pcbwb-shaped-tht-reference")return createShapedThtCandidate(r).pads;
 fail();
}
export function compareShapedFootprintEvidence(model,review,evidence){
 if(review?.format!=="pcbwb-shaped-assembly-evidence-review"||review.version!==1||
    review.userSuppliedEvidenceOnly!==true||flags.some(k=>review[k]!==false)||!hashes.every(k=>hash(review[k]))||
    !Array.isArray(review.placements)||!review.placements.length||review.placements.length>64||
    !Array.isArray(model?.components)||model.components.length!==review.placements.length||
    !exact(evidence,["format","version",...hashes,"entries"])||
    evidence.format!=="pcbwb-shaped-footprint-comparison-input"||evidence.version!==1||
    hashes.some(k=>evidence[k]!==review[k])||!Array.isArray(evidence.entries)||evidence.entries.length>64)fail();
 const components=new Map(model.components.map(c=>[c.ref,c.reference]));
 const placements=new Map(review.placements.map(p=>[p.ref,p]));
 if(components.size!==model.components.length||placements.size!==review.placements.length||
    [...components.keys()].some(k=>!placements.has(k)))fail();
 const entries=new Map();
 for(const e of evidence.entries){
   if(!exact(e,["ref","supplierLcsc","reference"])||!placements.has(e.ref)||entries.has(e.ref)||
      e.supplierLcsc!==placements.get(e.ref).supplierLcsc)fail();
   entries.set(e.ref,e.reference);
 }
 const comparisons=review.placements.map(p=>{
   const original=components.get(p.ref),a=normalize(original);
   if(original.manufacturerPart!==p.manufacturerPart||original.package!==p.package||
      (original.format==="pcbwb-exact-footprint-reference"?p.mount!=="SMD"||original.lcsc!==p.supplierLcsc:p.mount!=="THT"))fail();
   const other=entries.get(p.ref);
   const row={ref:p.ref,supplierLcsc:p.supplierLcsc,designSource:original.source,designDrawing:original.drawing,
     evidenceSource:null,evidenceDrawing:null,status:"missing",differences:[]};
   if(!entries.has(p.ref))return row;
   const b=normalize(other);
   if(other.format!==original.format||other.manufacturerPart!==p.manufacturerPart||other.package!==p.package||
      (p.mount==="SMD"&&other.lcsc!==p.supplierLcsc))fail();
   row.evidenceSource=other.source;row.evidenceDrawing=other.drawing;
   // Never silently align translated/rotated drawings or treat a copied source as independent.
   if(other.source===original.source&&other.drawing===original.drawing){row.status="same-source";return row;}
   if(other.datum!==original.datum){row.status="datum-mismatch";return row;}
   const aa=new Map(a.map(v=>[v.pin,v])),bb=new Map(b.map(v=>[v.pin,v]));
   for(const pin of new Set([...aa.keys(),...bb.keys()])){
     const x=aa.get(pin),y=bb.get(pin);
     const fields=!x||!y?["pin"]: [...new Set([...Object.keys(x),...Object.keys(y)])].filter(k=>x[k]!==y[k]);
     if(fields.length)row.differences.push({pin,fields});
   }
   row.status=row.differences.length?"geometry-mismatch":"numeric-match";
   return row;
 });
 return {format:"pcbwb-shaped-footprint-comparison",version:1,
   ...Object.fromEntries(hashes.map(k=>[k,review[k]])),comparisons,
   allNumericMatches:comparisons.every(c=>c.status==="numeric-match"),
   scope:"user-supplied-numbered-pad-geometry-no-alignment",
   independentSourceAuthenticated:false,physicalDatumAuthenticated:false,geometryReviewed:false,
   ...Object.fromEntries(flags.map(k=>[k,false]))};
}
