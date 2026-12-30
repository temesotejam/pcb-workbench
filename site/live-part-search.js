export function searchResults(data,query,catalog){
 if(!Array.isArray(data?.components)||data.components.length>1000)throw Error("Unexpected search response");
 const exact=/^C[1-9][0-9]{0,11}$/i.test(query.trim())?query.trim().toUpperCase():null;
 const registered=new Map(catalog.parts.map(p=>[p.lcsc,p])),groups=new Map();
 const identity=v=>typeof v==="string"&&v.length>0&&v.length<=500&&v.trim()===v?v:null;
 const field=v=>typeof v==="string"?v.slice(0,500):null;
 // Inspect every returned row, including duplicates beyond the display limit.
 for(const row of data.components){
  const raw=row?.lcsc;
  if(typeof raw!=="string"&&!(typeof raw==="number"&&Number.isSafeInteger(raw)))continue;
  const s=String(raw).trim().toUpperCase();
  if(!/^(?:C)?[1-9][0-9]{0,11}$/.test(s))continue;
  const id="C"+s.replace(/^C/,"");
  if(exact&&id!==exact)continue;
  if(!groups.has(id))groups.set(id,{rows:[],mpns:new Set(),packages:new Set(),stocks:new Set(),invalid:false});
  const g=groups.get(id),mfr=identity(row.mfr??row.manufacturerPart),pkg=identity(row.package);
  for(const v of [row.mfr,row.manufacturerPart]){
   if(v==null||v==="")continue;
   const value=identity(v);
   if(value===null)g.invalid=true;else g.mpns.add(value);
  }
  if(row.package!=null&&row.package!==""){
   if(pkg===null)g.invalid=true;else g.packages.add(pkg.toLowerCase());
  }
  if(Number.isSafeInteger(row.stock)&&row.stock>=0)g.stocks.add(row.stock);
  g.rows.push({mfr,pkg,description:field(row.description)});
 }
 const results=[];
 for(const [id,g] of groups){
  const part=registered.get(id),identityConflict=g.invalid||g.mpns.size>1||g.packages.size>1;
  // Do not assemble an identity from separate incomplete observations.
  const row=g.rows.find(r=>r.mfr&&r.pkg)??g.rows[0];
  const mfr=identityConflict?null:row.mfr,pkg=identityConflict?null:row.pkg;
  const selectable=!identityConflict&&!!part&&!!mfr&&!!pkg&&part.manufacturerPart===mfr&&part.package.toLowerCase()===pkg.toLowerCase();
  results.push({id,mfr,pkg,description:identityConflict?null:row.description,stock:!identityConflict&&g.stocks.size===1?[...g.stocks][0]:null,registered:!!part,selectable,...(identityConflict?{identityConflict:true}:{})});
  if(results.length===30)break;
 }
 return results;
}

export async function requestParts(query,catalog,{fetcher=fetch,signal,packageFilter=""}={}){
 const q=query.trim();
 if(!q||q.length>160)throw Error("検索語は1～160文字で入力してください");
 if(typeof packageFilter!=="string"||packageFilter.trim().length>160)throw Error("Package filter must be at most 160 characters");
 const url="https://jlcsearch.tscircuit.com/api/search?q="+encodeURIComponent(q)+"&limit=30&full=true"+(packageFilter.trim()?"&package="+encodeURIComponent(packageFilter.trim()):"");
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
 const conflict=hit.identityConflict===true;
 return {
  format:"pcbwb-part-review-request",version:1,orderReady:false,
  source:"https://jlcsearch.tscircuit.com/api/search",query:query.trim(),observedAt,
  candidate:{lcsc:hit.id,manufacturerPart:conflict?null:field(hit.mfr),package:conflict?null:field(hit.pkg),description:conflict?null:field(hit.description),officialUrl:"https://jlcpcb.com/partdetail/"+hit.id},
  reason:conflict?"ambiguous-external-identity":hit.registered?"registered-identity-mismatch":"not-registered",
  requiredReview:["official-part-identity","manufacturer-datasheet-pinout","footprint-pad-geometry"],
 };
}


// Match only an already validated, local SMD reference. A search result is
// not a footprint, an approval, or evidence of stock at order time.
export function uniqueLocalReferenceIndex(hit,references){
 if(!hit||hit.identityConflict||!/^C[1-9][0-9]{0,11}$/.test(hit.id??"")||
    typeof hit.mfr!=="string"||!hit.mfr||typeof hit.pkg!=="string"||!hit.pkg||!Array.isArray(references))return -1;
 const candidates=references.map((ref,i)=>({ref,i})).filter(({ref})=>ref?.lcsc===hit.id);
 if(candidates.length!==1)return -1;
 const {ref,i}=candidates[0];
 return ref.format==="pcbwb-exact-footprint-reference"&&ref.manufacturerPart===hit.mfr&&
    typeof ref.package==="string"&&ref.package.toLowerCase()===hit.pkg.toLowerCase()?i:-1;
}
