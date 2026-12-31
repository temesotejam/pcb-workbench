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
