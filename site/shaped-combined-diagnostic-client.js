 // Browser-side binding of a server-owned diagnostic. No approval is inferred.
export function boundCombinedSummary(report,expectedHash,version){
  const require=(ok)=>{if(!ok)throw Error("独立診断結果の形式または設計照合が不正です");};
  const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
  const count=x=>Number.isSafeInteger(x)&&x>=0;
  const denied=(x,keys)=>x&&keys.every(k=>x[k]===false);
  require((version===1||version===2)&&hex(expectedHash)&&report?.format==="pcbwb-shaped-combined-diagnostic"&&report.version===1&&report.requestSha256===expectedHash&&hex(report.serverCatalogFileSha256)&&report.copperLayers===(version===2?4:2)&&count(report.draftRatlines)&&denied(report,["ercPassed","drcPassed","physicalContinuityVerified","manufacturingQualified","orderReady"]));
  const cross=report.schematicPcb,erc=cross?.erc,drc=report.drc;
  require(cross?.format==="pcbwb-schematic-pcb-diagnostic"&&cross.version===1&&cross.schematicPcbParity===true&&hex(cross.boardSha256)&&denied(cross,["physicalContinuityVerified","boardAuthenticated","ercPassed","orderReady"])&&erc?.format==="pcbwb-bound-kicad-erc-diagnostic"&&erc.version===1&&erc.ercExecuted===true&&erc.netlistParity===true&&denied(erc,["sourceAuthenticated","ercPassed","orderReady"])&&drc?.executed===true&&drc.boardSha256===cross.boardSha256&&hex(drc.rulesSha256)&&hex(drc.reportSha256));
  const e=erc.counts,d=drc.counts;
  require(e&&d&&["total","error","warning","other"].every(k=>count(e[k]))&&["violations","error","warning","other","unconnected"].every(k=>count(d[k]))&&e.total===e.error+e.warning+e.other&&d.violations===d.error+d.warning+d.other);
  return {erc:{...e},drc:{...d},draftRatlines:report.draftRatlines};
}

// Read-only bounded finding projection, after snapshot binding. No object identity is inferred.
export function combinedFindingRows(report,summary){
  const fail=()=>{throw Error("独立診断の指摘明細と件数が一致しません");};
  const erc=report?.schematicPcb?.erc?.report,drc=report?.drc?.report;
  if(!Array.isArray(erc?.sheets)||erc.sheets.length!==1||erc.sheets[0]?.path!=="/")fail();
  const rows=[],limit=100;
  const short=(v,max)=>typeof v==="string"?v.slice(0,max):"";
  function add(kind,items,expected,checkSeverity){
    if(!Array.isArray(items)||items.length!==expected)fail();
    const counts={error:0,warning:0,other:0};
    for(const item of items){
      if(!item||typeof item!=="object"||Array.isArray(item))fail();
      if(checkSeverity&&(typeof item.type!=="string"||typeof item.severity!=="string"))fail();
      const severity=item.severity==="error"?"error":item.severity==="warning"?"warning":"other";
      counts[severity]++;
      if(rows.length>=limit)continue;
      const details=Array.isArray(item.items)?item.items.slice(0,8).map(x=>short(x?.description,240)).filter(Boolean):[];
      rows.push({kind,severity,type:short(item.type,120)||kind,description:short(item.description,500),details});
    }
    return counts;
  }
  const a=add("ERC",erc.sheets[0].violations,summary.erc.total,true);
  const b=add("DRC",drc?.violations,summary.drc.violations,true);
  add("未接続",drc?.unconnected_items,summary.drc.unconnected,false);
  for(const k of ["error","warning","other"])if(a[k]!==summary.erc[k]||b[k]!==summary.drc[k])fail();
  return {rows,total:summary.erc.total+summary.drc.violations+summary.drc.unconnected};
}
