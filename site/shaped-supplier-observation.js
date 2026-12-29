// Explicit read-only third-party observation, never supplier qualification.
import {requestParts} from "./live-part-search.js";
const lcsc=x=>typeof x==="string"&&/^C[1-9][0-9]{0,11}$/.test(x);
const hash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const text=x=>typeof x==="string"&&x.trim()&&x.length<=500;
const flags=["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady"];
export async function observeShapedSuppliers(review,{fetcher,signal,now=()=>new Date().toISOString()}={}){
 if(review?.format!=="pcbwb-shaped-assembly-evidence-review"||review.version!==1||
    review.userSuppliedEvidenceOnly!==true||flags.some(k=>review[k]!==false)||
    !["designSha256","boardSha256","manifestSha256","evidenceSha256"].every(k=>hash(review[k]))||
    !Array.isArray(review.placements)||!review.placements.length||review.placements.length>64)
   throw Error("Expected a completed review-only shaped evidence report");
 const byId=new Map(),refs=new Set();
 for(const p of review.placements){
   if(!lcsc(p?.supplierLcsc)||!text(p.manufacturerPart)||!text(p.package)||
      !text(p.ref)||refs.has(p.ref.toUpperCase())||
      p.supplierUrl!=="https://jlcpcb.com/partdetail/"+p.supplierLcsc)
      throw Error("Invalid observation identity");
   refs.add(p.ref.toUpperCase());
   const old=byId.get(p.supplierLcsc);
   if(old&&(old.manufacturerPart!==p.manufacturerPart||old.package!==p.package||old.mount!==p.mount))
      throw Error("Conflicting observation identity");
   if(!old)byId.set(p.supplierLcsc,p);
 }
 const observations=[];
 // Send only an explicitly entered supplier ID, never design or correction data.
 for(const [id,p] of byId){
   let status="unavailable",observedManufacturerPart=null,observedPackage=null;
   const observedAt=now();
   if(typeof observedAt!=="string"||!Number.isFinite(Date.parse(observedAt))||
      new Date(observedAt).toISOString()!==observedAt)throw Error("Invalid observation time");
   if(!signal?.aborted)try{
     const hits=await requestParts(id,{parts:[]},{fetcher,signal});
     const hit=hits.find(h=>h.id===id);
     if(!hit)status="not-returned";
     else if(hit.identityConflict)status="ambiguous";
     else if(!hit.mfr||!hit.pkg)status="incomplete";
     else {
       observedManufacturerPart=hit.mfr;observedPackage=hit.pkg;
       status=hit.mfr===p.manufacturerPart&&hit.pkg.toLowerCase()===p.package.toLowerCase()
         ?"identity-match":"identity-mismatch";
     }
   }catch{ /* a failed lookup is not absence or stock information */ }
   observations.push({lcsc:id,manufacturerPart:p.manufacturerPart,package:p.package,
     officialUrl:p.supplierUrl,observedAt,status,observedManufacturerPart,observedPackage,
     refs:review.placements.filter(row=>row.supplierLcsc===id).map(row=>row.ref)});
 }
 return {format:"pcbwb-shaped-supplier-observation",version:1,
   source:"https://jlcsearch.tscircuit.com/api/search",sourceType:"unofficial-third-party",
   designSha256:review.designSha256,boardSha256:review.boardSha256,
   manifestSha256:review.manifestSha256,evidenceSha256:review.evidenceSha256,
   observations,allIdentityMatches:observations.every(o=>o.status==="identity-match"),
   ...Object.fromEntries(flags.map(k=>[k,false]))};
}

// Shared browser/Node transport for the explicit identity-only observation.
// The provider is third-party; failure (including browser CORS) is unavailable.
export function boundedShapedSupplierFetcher(fetcher=fetch){
 return async (url,options={})=>{
   const signal=AbortSignal.any([options.signal,AbortSignal.timeout(6000)].filter(Boolean));
   const response=await fetcher(url,{method:"GET",credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",signal});
   if(!response.ok||response.redirected||(response.url&&response.url!==url)){
     await response.body?.cancel().catch(()=>{});
     return {ok:false,status:response.status};
   }
   const reader=response.body?.getReader();
   if(!reader)throw Error("Missing supplier response body");
   const chunks=[];let size=0;
   try{
     while(true){
       const {done,value}=await reader.read();if(done)break;
       if(!(value instanceof Uint8Array))throw Error("Invalid supplier response body");
       size+=value.byteLength;
       if(size>1024*1024)throw Error("Supplier response too large");
       chunks.push(value);
     }
   }finally{await reader.cancel().catch(()=>{});}
   if(signal.aborted)throw Error("Supplier request aborted");
   const raw=new Uint8Array(size);let offset=0;
   for(const chunk of chunks){raw.set(chunk,offset);offset+=chunk.byteLength;}
   const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
   return {ok:true,json:async()=>data};
 };
}
