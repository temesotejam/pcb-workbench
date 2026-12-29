// Read-only numbered-pin connectivity diagnostic for detached shaped reviews.
// Reuse documented catalog pin functions; never infer roles from a net name.
import {documentedPinFunctions} from "./pin-functions.js";
const fail=()=>{throw Error("Invalid shaped pin connection diagnostic input");};
const id=v=>typeof v==="string"&&/^C[1-9][0-9]{0,11}$/.test(v);
const label=v=>typeof v==="string"&&v.length>0&&v.length<=512&&v.trim()===v&&!/[\u0000-\u001f\u007f]/u.test(v);
export function auditShapedPinConnections(model,catalog){
 if(![1,2].includes(model?.version)||!Array.isArray(model.components)||!model.components.length||
    model.components.length>64||!Array.isArray(model.nets)||model.nets.length>4096||
    catalog?.version!==1||!Array.isArray(catalog.parts))fail();
 const components=new Map(),netNames=new Set();
 for(const c of model.components){
   const a=c?.reference;
   if(!label(c?.ref)||components.has(c.ref)||!label(a?.manufacturerPart)||!label(a?.package)||
      !Array.isArray(a.pads)||a.pads.length<2||a.pads.length>64||
      !["pcbwb-exact-footprint-reference","pcbwb-round-tht-reference","pcbwb-shaped-tht-reference"].includes(a.format)||
      (a.format==="pcbwb-exact-footprint-reference"&&!id(a.lcsc)))fail();
   const pads=new Set(a.pads.map(p=>p?.pin));
   if(pads.size!==a.pads.length||[...pads].some(p=>typeof p!=="string"||!/^[1-9][0-9]?$/.test(p)))fail();
   components.set(c.ref,{a,pads,connections:new Map()});
 }
 for(const n of model.nets){
   if(!label(n?.name)||netNames.has(n.name)||!Array.isArray(n.pins)||!n.pins.length||n.pins.length>4096)fail();
   netNames.add(n.name);
   for(const p of n.pins){
     const c=components.get(p?.ref);
     if(!c||!c.pads.has(p.pin)||c.connections.has(p.pin))fail();
     c.connections.set(p.pin,n.name);
   }
 }
 const rows=[];
 for(const [ref,{a,pads,connections}] of components){
   // THT local references have no declared supplier ID. Do not guess one from MPN.
   const lcsc=a.format==="pcbwb-exact-footprint-reference"?a.lcsc:null;
   const matches=lcsc?catalog.parts.filter(p=>p?.lcsc===lcsc):[];
   const p=matches.length===1?matches[0]:null;
   let status=lcsc?"undocumented":"no-declared-supplier-id",roles=null,source=null,reference=null;
   if(matches.length>1)status="ambiguous-catalog-identity";
   else if(p){
     if(p.manufacturerPart!==a.manufacturerPart||p.package!==a.package||p.assembly!=="smd")status="identity-mismatch";
     else if(p.pinoutEvidence){
       try{
         const map=documentedPinFunctions(p);
         if(Object.keys(map).length!==pads.size||Object.keys(map).some(k=>!pads.has(k)))status="pin-set-mismatch";
         else {roles=map;source=p.pinoutEvidence.datasheetUrl;reference=p.pinoutEvidence.reference;status="documented";}
       }catch{status="invalid-catalog-evidence";}
     }
   }
   const pins=[...pads].sort((a,b)=>Number(a)-Number(b)).map(pin=>{
     const role=roles?.[pin]??null,net=connections.get(pin)??null;
     return {pin,role,net,advisory:net!==null&&role==="DNU"?"connected-do-not-use":net!==null&&role==="NC"?"connected-no-internal-connection":null};
   });
   rows.push({ref,lcsc,manufacturerPart:a.manufacturerPart,package:a.package,status,source,reference,pins});
 }
 return {format:"pcbwb-shaped-pin-connection-diagnostic",version:1,rows,
   documentedComponents:rows.filter(r=>r.status==="documented").length,
   totalComponents:rows.length,allDocumented:rows.every(r=>r.status==="documented"),
   advisoryCount:rows.flatMap(r=>r.pins).filter(p=>p.advisory!==null).length,
   scope:"catalog-documented-numbered-pin-to-logical-net-only",sourceAuthenticated:false,
   electricalFunctionVerified:false,ercPassed:false,orderReady:false};
}

// Bind the optional diagnostic to the archive's independently checked identity.
// This does not turn the catalog or archive into authenticated evidence.
export function boundShapedPinConnections(model,catalog,binding){
 const keys=["designSha256","boardSha256","manifestSha256"];
 if(keys.some(k=>typeof binding?.[k]!=="string"||!/^[0-9a-f]{64}$/.test(binding[k])))fail();
 return {...auditShapedPinConnections(model,catalog),...Object.fromEntries(keys.map(k=>[k,binding[k]])),archiveAuthenticated:false};
}
export function describeShapedPinConnections(report){
 const labels={"documented":"資料記載あり","undocumented":"資料未登録","no-declared-supplier-id":"供給元番号未登録","ambiguous-catalog-identity":"部品番号重複","identity-mismatch":"部品識別不一致","pin-set-mismatch":"端子集合不一致","invalid-catalog-evidence":"資料情報不正"};
 const advisory={"connected-do-not-use":"DNU接続（使用禁止端子）","connected-no-internal-connection":"NC接続（資料を確認）"};
 return report.rows.map(r=>[ [r.ref,r.manufacturerPart,r.package,r.lcsc??"—",labels[r.status]??r.status].join(" · "),
   ...(r.source?[r.source+" · "+r.reference]:[]),
   ...r.pins.map(p=>[p.pin,p.role??"機能未確認",p.net??"未接続",...(p.advisory?[advisory[p.advisory]]:[])].join(" · "))].join("\n")).join("\n\n");
}
