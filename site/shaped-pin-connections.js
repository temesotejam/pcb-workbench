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

// Original, bounded presentation geometry. This is not an ERC pin-type library.
// Match the exact documented row and complete pin-role set before showing a glyph.
// Pin anchors here are for this separate view, never the saved schematic layout.
export function documentedShapedSymbol(row){
 const definitions={
  C65189:{mpn:"2N7002,215",pkg:"SOT-23",kind:"nmos-enhancement",
   paths:["M140 66 V134 M155 65 V78 M155 94 V106 M155 122 V135",
    "M155 71 H200 M155 129 H200 M155 100 H200 V129",
    "M164 94 L155 100 L164 106",
    "M200 71 H245 V89 M200 129 H245 V112 M232 89 H258 M233 112 L245 91 L257 112 Z"],
   labels:[],pins:[["1","G",80,100,140,100,80,89],["2","S",200,178,200,129,210,170],
    ["3","D",200,32,200,71,210,42]]},
  C23654:{mpn:"SN74LVC1G125DBVR",pkg:"SOT-23-5",kind:"tristate-buffer",
   paths:["M140 65 L250 115 L140 165 Z","M180 147 a6 6 0 1 0 0 12 a6 6 0 1 0 0 -12",
    "M180 159 V195 H140"],
   labels:[],pins:[["1","OE_N",80,195,140,195,80,184],["2","A",80,115,140,115,80,104],
    ["3","GND",220,230,220,129,230,222],["4","Y",310,115,250,115,270,104],
    ["5","VCC",175,30,175,81,185,32]]},
  C7836:{mpn:"SN74LVC1G17DBVR",pkg:"SOT-23-5",kind:"schmitt-buffer",
   paths:["M140 65 L250 115 L140 165 Z","M158 125 H166 V105 H190 M158 125 H182 V105 H190","M96 224 l8 12 m0 -12 l-8 12"],
   labels:[],pins:[
    ["1","NC",80,230,96,230,80,219],["2","A",80,115,140,115,80,104],
    ["3","GND",175,200,175,149,185,202],["4","Y",310,115,250,115,270,104],
    ["5","VCC",175,30,175,81,185,32]]},
  C5423:{mpn:"LM358DR",pkg:"SOIC-8",kind:"dual-opamp",
   paths:["M140 25 L250 65 L140 105 Z","M140 120 L250 160 L140 200 Z","M150 213 H270 V247 H150 Z"],
   labels:[[154,49,"−"],[154,89,"+"],[154,144,"−"],[154,184,"+"],[188,59,"A"],[188,154,"B"],[180,234,"POWER"]],
   pins:[["1","OUT1",310,65,250,65,270,54],["2","IN1_N",80,45,140,45,80,34],
    ["3","IN1_P",80,85,140,85,80,74],["4","V_N",80,230,150,230,80,219],
    ["5","IN2_P",80,180,140,180,80,169],["6","IN2_N",80,140,140,140,80,129],
    ["7","OUT2",310,160,250,160,270,149],["8","V_P",330,230,270,230,280,219]]}
 };
 if(row?.status!=="documented"||!Object.hasOwn(definitions,row.lcsc))return null;
 const d=definitions[row.lcsc];
 if(row.manufacturerPart!==d.mpn||row.package!==d.pkg||!Array.isArray(row.pins)||row.pins.length!==d.pins.length)return null;
 const roles=new Map(row.pins.map(p=>[p.pin,p]));
 if(roles.size!==d.pins.length||d.pins.some(([pin,role])=>roles.get(pin)?.role!==role))return null;
 return {kind:d.kind,paths:d.paths,labels:d.labels,pins:d.pins.map(([pin,role,x,y,bodyX,bodyY,labelX,labelY])=>({
  pin,role,net:roles.get(pin).net,x,y,bodyX,bodyY,labelX,labelY
 }))};
}

// Fit the existing 380 x 260 glyph into the legacy 440 x (58+30*n) block.
// Derived presentation only: the saved layout still identifies endpoints by pin.
export function documentedShapedLayoutSymbol(row){
 const symbol=documentedShapedSymbol(row);
 if(!symbol)return null;
 const x=20,y=0,scale=.75;
 return {symbol,transform:"translate("+x+" "+y+") scale("+scale+")",
  offsets:new Map(symbol.pins.map(p=>[p.pin,{x:x+scale*p.x,y:y+scale*p.y}]))};
}

// Explicit type table for exact audited TI identities (SCES351Y, SCES223U,
// SLOS068AB, p.3). Do not infer types from names or treat 3-state Y as always driven.
export function documentedShapedPinTypes(row){
 const symbol=documentedShapedSymbol(row);
 if(!symbol)return null;
 const definitions={
  "schmitt-buffer":["no_connect","input","power_in","output","power_in"],
  "tristate-buffer":["input","input","power_in","unknown","power_in"],
  "dual-opamp":["output","input","input","power_in","input","input","output","power_in"]
 };
 if(!Object.hasOwn(definitions,symbol.kind))return null;
 return new Map(symbol.pins.map((p,i)=>[p.pin,definitions[symbol.kind][i]]));
}
