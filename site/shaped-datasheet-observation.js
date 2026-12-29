// Optional byte observation of explicitly supplied LCSC direct PDF URLs.
// Browser fallback uses a bounded buffer, not a PDF parser or a document viewer.
function browserDigest(){
 const bytes=new Uint8Array(maxBytes);let offset=0;
 return {update(chunk){bytes.set(chunk,offset);offset+=chunk.length;},
   async finish(){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes.subarray(0,offset))),b=>b.toString(16).padStart(2,"0")).join("");}};
}
const hashes=["designSha256","boardSha256","manifestSha256","evidenceSha256","geometryEvidenceSha256"];
const flags=["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady","independentSourceAuthenticated","physicalDatumAuthenticated","geometryReviewed"];
const hash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const code=x=>typeof x==="string"&&/^C[1-9][0-9]{0,11}$/.test(x);
const maxBytes=8*1024*1024;
const maxTotal=32*1024*1024;
// Never resolve a viewer, arbitrary host, URL redirect, or caller-provided query.
// The productCode is optional and, if present, must agree with the explicit identity.
// Strip it from the actual request; a shared PDF is downloaded only once.
function directUrl(value,id){
 if(typeof value!=="string"||value.length>512)return null;
 const m=/^https:\/\/datasheet\.lcsc\.com\/datasheet\/pdf\/([a-f0-9]{32})\.pdf(?:\?productCode=(C[1-9][0-9]{0,11}))?$/.exec(value);
 return m&&(!m[2]||m[2]===id)?"https://datasheet.lcsc.com/datasheet/pdf/"+m[1]+".pdf":null;
}
export async function observeShapedDatasheets(report,{fetcher=fetch,signal,now=()=>new Date().toISOString(),digestFactory=browserDigest}={}){
 const comparison=report?.footprintComparison;
 if(report?.format!=="pcbwb-shaped-assembly-evidence-review"||report.version!==1||
    report.userSuppliedEvidenceOnly!==true||flags.slice(0,6).some(k=>report[k]!==false)||
    comparison?.format!=="pcbwb-shaped-footprint-comparison"||comparison.version!==1||
    flags.some(k=>comparison[k]!==false)||hashes.some(k=>!hash(comparison[k]))||
    hashes.slice(0,4).some(k=>comparison[k]!==report[k])||
    !Array.isArray(report.placements)||!report.placements.length||report.placements.length>64||
    !Array.isArray(comparison.comparisons)||comparison.comparisons.length!==report.placements.length)
   throw Error("Expected fresh review-only footprint comparison");
 const parts=new Map();
 for(const p of report.placements){
   if(typeof p?.ref!=="string"||!p.ref||parts.has(p.ref)||!code(p.supplierLcsc))throw Error("Invalid placement identity");
   parts.set(p.ref,p.supplierLcsc);
 }
 const seen=new Set(),rows=[];
 for(const c of comparison.comparisons){
   if(!parts.has(c?.ref)||seen.has(c.ref)||parts.get(c.ref)!==c.supplierLcsc||
      !["missing","same-source","datum-mismatch","geometry-mismatch","numeric-match"].includes(c.status)||
      (c.status==="missing"?c.evidenceSource!==null:typeof c.evidenceSource!=="string"))
     throw Error("Invalid comparison identity");
   seen.add(c.ref);
   const url=directUrl(c.evidenceSource,c.supplierLcsc);
   rows.push({ref:c.ref,supplierLcsc:c.supplierLcsc,source:c.evidenceSource,comparisonStatus:c.status,url});
 }
 const cache=new Map();let totalBytes=0;
 const overall=AbortSignal.any([signal,AbortSignal.timeout(45000)].filter(Boolean));
 for(const row of rows){
   if(!row.url||cache.has(row.url))continue;
   const observedAt=now();
   if(typeof observedAt!=="string"||!Number.isFinite(Date.parse(observedAt))||new Date(observedAt).toISOString()!==observedAt)
     throw Error("Invalid observation time");
   const result={observedAt,status:"unavailable",sha256:null,byteLength:null};
   cache.set(row.url,result);
   if(overall.aborted)continue;
   if(totalBytes>=maxTotal){result.status="size-limit";continue;}
   try{
     const requestSignal=AbortSignal.any([overall,AbortSignal.timeout(6000)]);
     const response=await fetcher(row.url,{method:"GET",credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",signal:requestSignal});
     if(!response.ok||response.redirected||(response.url&&response.url!==row.url)){await response.body?.cancel().catch(()=>{});continue;}
     const type=response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
     const length=response.headers.get("content-length");
     if(type!=="application/pdf"||(length!==null&&(!/^\d+$/.test(length)||Number(length)>maxBytes))){
       result.status=type==="application/pdf"?"size-limit":"not-pdf";
       await response.body?.cancel().catch(()=>{});continue;
     }
     const reader=response.body?.getReader();if(!reader)continue;
     const digest=digestFactory(),prefix=[];let size=0;
     try{
       while(true){
         const {done,value}=await reader.read();if(done)break;
         if(!(value instanceof Uint8Array))throw Error("Invalid body");
         size+=value.byteLength;totalBytes+=value.byteLength;
         if(size>maxBytes||totalBytes>maxTotal){result.status="size-limit";break;}
         for(let i=0;i<value.length&&prefix.length<5;i++)prefix.push(value[i]);
         digest.update(value);
       }
       if(result.status==="size-limit")continue;
       if(prefix.join(",")!=="37,80,68,70,45"){result.status="not-pdf";continue;}
       if(requestSignal.aborted)continue;
       const sha256=await digest.finish();
       if(requestSignal.aborted||!hash(sha256))continue;
       result.status="pdf-bytes-observed";result.sha256=sha256;result.byteLength=size;
     }finally{await reader.cancel().catch(()=>{});}
   }catch{ /* transport errors do not prove a source is absent */ }
 }
 return {format:"pcbwb-shaped-datasheet-observation",version:1,
   ...Object.fromEntries(hashes.map(k=>[k,comparison[k]])),
   observations:rows.map(row=>({...row,...(cache.get(row.url)??{observedAt:null,status:row.comparisonStatus==="missing"?"missing":"unsupported-source",sha256:null,byteLength:null})})),
   scope:"explicit-lcsc-direct-pdf-byte-observation-no-content-verification",
   datasheetContentVerified:false,...Object.fromEntries(flags.map(k=>[k,false]))};
}
