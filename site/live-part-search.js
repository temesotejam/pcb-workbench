export function searchResults(data,query,catalog){
 if(!Array.isArray(data?.components)||data.components.length>1000)throw Error("Unexpected search response");
 const exact=/^C[1-9][0-9]{0,11}$/i.test(query.trim())?query.trim().toUpperCase():null;
 const registered=new Map(catalog.parts.map(p=>[p.lcsc,p])),seen=new Set(),results=[];
 const field=v=>typeof v==="string"?v.slice(0,500):null;
 for(const row of data.components){
  const raw=row?.lcsc;
  if(typeof raw!=="string"&&!(typeof raw==="number"&&Number.isSafeInteger(raw)))continue;
  const s=String(raw).trim().toUpperCase();
  if(!/^(?:C)?[1-9][0-9]{0,11}$/.test(s))continue;
  const id="C"+s.replace(/^C/,"");
  if((exact&&id!==exact)||seen.has(id))continue;
  seen.add(id);
  const part=registered.get(id),mfr=field(row.mfr??row.manufacturerPart),pkg=field(row.package);
  const selectable=!!part&&!!mfr&&!!pkg&&part.manufacturerPart===mfr&&part.package.toLowerCase()===pkg.toLowerCase();
  results.push({id,mfr,pkg,description:field(row.description),stock:Number.isSafeInteger(row.stock)&&row.stock>=0?row.stock:null,registered:!!part,selectable});
  if(results.length===30)break;
 }
 return results;
}

export async function requestParts(query,catalog,{fetcher=fetch,signal}={}){
 const q=query.trim();
 if(!q||q.length>160)throw Error("検索語は1～160文字で入力してください");
 const url="https://jlcsearch.tscircuit.com/api/search?q="+encodeURIComponent(q)+"&limit=30&full=true";
 const response=await fetcher(url,{credentials:"omit",signal});
 if(!response.ok)throw Error("HTTP "+response.status);
 return searchResults(await response.json(),q,catalog);
}

/** A review request is evidence for a human, never an importable catalog entry. */
export function partReviewRequest(hit,query,observedAt){
 if(!hit||!/^C[1-9][0-9]{0,11}$/.test(hit.id)||hit.selectable!==false)throw Error("Expected an unselectable catalog result");
 if(typeof query!=="string"||!query.trim()||query.trim().length>160)throw Error("Invalid search query");
 if(typeof observedAt!=="string"||!Number.isFinite(Date.parse(observedAt))||new Date(observedAt).toISOString()!==observedAt)throw Error("Invalid observation time");
 const field=v=>typeof v==="string"?v.slice(0,500):null;
 return {
  format:"pcbwb-part-review-request",version:1,orderReady:false,
  source:"https://jlcsearch.tscircuit.com/api/search",query:query.trim(),observedAt,
  candidate:{lcsc:hit.id,manufacturerPart:field(hit.mfr),package:field(hit.pkg),description:field(hit.description),officialUrl:"https://jlcpcb.com/partdetail/"+hit.id},
  reason:hit.registered?"registered-identity-mismatch":"not-registered",
  requiredReview:["official-part-identity","manufacturer-datasheet-pinout","footprint-pad-geometry"],
 };
}
