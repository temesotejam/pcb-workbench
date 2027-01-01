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
// KiCad report coordinates are absolute Y-down mm; the reference serializer
// uses (100,100) as board center. Never infer ERC positions or object identity.
export function combinedPcbMarkers(item,units,board){
  if(units!=="mm"||![board?.width,board?.height].every(v=>Number.isFinite(v)&&v>=5&&v<=100)||!Array.isArray(item?.items))return [];
  const points=[],seen=new Set();
  for(const entry of item.items.slice(0,8)){
    const p=entry?.pos;
    if(!Number.isFinite(p?.x)||!Number.isFinite(p?.y))continue;
    const x=p.x-100,y=p.y-100;
    if(Math.abs(x)>board.width/2||Math.abs(y)>board.height/2)continue;
    const key=JSON.stringify([x,y]);if(seen.has(key))continue;seen.add(key);
    points.push({x,y});
  }
  return points;
}

// Only exact UUIDs emitted in the generated schematic are associated; never parse descriptions.
export function combinedErcIdentityIndex(entries,doc){
  if(entries===undefined)return new Map(); // older diagnostic server
  const fail=()=>{throw Error("ERCの設計オブジェクト対応が不正です");};
  if(!Array.isArray(entries)||!Array.isArray(doc?.components))fail();
  const valid=new Map(doc.components.map(c=>[c.ref,new Set(c.reference.pads.map(p=>p.pin))]));
  const expected=doc.components.length+doc.components.reduce((n,c)=>n+c.reference.pads.length,0);
  if(entries.length!==expected||valid.size!==doc.components.length)fail();
  const index=new Map(),seen=new Set();
  for(const e of entries){
    if(!e||typeof e.uuid!=="string"||! /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(e.uuid)||
       index.has(e.uuid)||!valid.has(e.ref)||(e.pin!==null&&!valid.get(e.ref).has(e.pin)))fail();
    const key=JSON.stringify([e.ref,e.pin]);if(seen.has(key))fail();seen.add(key);
    index.set(e.uuid,{ref:e.ref,pin:e.pin});
  }
  return index;
}
export function combinedErcTargets(item,index){
  const result=[],seen=new Set();
  for(const e of Array.isArray(item?.items)?item.items.slice(0,8):[]){
    const target=index.get(e?.uuid);
    if(!target)continue;
    const key=JSON.stringify([target.ref,target.pin]);if(seen.has(key))continue;seen.add(key);
    result.push(target);
  }
  return result;
}

// Bind the server UUIDs to the exact accepted preview; never infer from report coordinates.
export function combinedPcbIdentityIndex(entries,doc,preview,groups){
  if(entries===undefined)return new Map();
  const fail=()=>{throw Error("DRCの設計オブジェクト対応が不正です");};
  if(!Array.isArray(entries)||!Array.isArray(doc?.components)||!Array.isArray(doc?.routes)||
     !Array.isArray(preview?.pads)||!Array.isArray(preview?.segments)||!Array.isArray(groups)||groups.length!==doc.routes.length)fail();
  const expected=new Map(),key=(...values)=>JSON.stringify(values);
  const add=(id,nodes)=>{if(expected.has(id))fail();expected.set(id,nodes);};
  const padKeys=new Set(preview.pads.map(p=>key("pad",p.ref,p.pin)));
  if(padKeys.size!==preview.pads.length)fail();
  let padCount=0;
  for(const c of doc.components){
    const nodes=c.reference.pads.map(p=>{
      const k=key("pad",c.ref,p.pin);if(!padKeys.has(k))fail();
      add(k,[k]);padCount++;return k;
    });
    add(key("footprint",c.ref),nodes);
  }
  if(padCount!==padKeys.size)fail();
  let segments=0,vias=0;
  const viaCount=preview.vias?.length??0;
  for(const [i,g] of groups.entries()){
    if(g?.routeId!==doc.routes[i].id||!Number.isSafeInteger(g.segments)||g.segments<0||
       !Number.isSafeInteger(g.vias)||g.vias<0||segments+g.segments>preview.segments.length||vias+g.vias>viaCount)fail();
    for(let j=0;j<g.segments;j++)add(key("segment",g.routeId,j),[key("segment",segments++)]);
    for(let j=0;j<g.vias;j++)add(key("via",g.routeId,j),[key("via",vias++)]);
  }
  if(segments!==preview.segments.length||vias!==viaCount||entries.length!==expected.size)fail();
  const index=new Map(),seen=new Set();
  for(const e of entries){
    if(!e||typeof e.uuid!=="string"||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(e.uuid)||index.has(e.uuid))fail();
    const id=e.kind==="footprint"?key(e.kind,e.ref):e.kind==="pad"?key(e.kind,e.ref,e.pin):
      ["segment","via"].includes(e.kind)?key(e.kind,e.routeId,e.index):null;
    if(!expected.has(id)||seen.has(id))fail();
    seen.add(id);
    index.set(e.uuid,{kind:e.kind,label:e.kind==="footprint"?e.ref:e.kind==="pad"?e.ref+":"+e.pin:e.routeId+" "+e.kind+" "+(e.index+1),nodes:expected.get(id)});
  }
  return index;
}
export function combinedPcbTargets(item,index){
  const targets=[],seen=new Set();
  for(const entry of Array.isArray(item?.items)?item.items.slice(0,8):[]){
    const id=entry?.uuid;
    if(index.has(id)&&!seen.has(id)){seen.add(id);targets.push(index.get(id));}
  }
  return targets;
}

export function combinedFindingRows(report,summary,board,doc,preview,groups){
  const fail=()=>{throw Error("独立診断の指摘明細と件数が一致しません");};
  const erc=report?.schematicPcb?.erc?.report,drc=report?.drc?.report;
  if(!Array.isArray(erc?.sheets)||erc.sheets.length!==1||erc.sheets[0]?.path!=="/")fail();
  const index=combinedErcIdentityIndex(report.schematicPcb.erc.objectIdentities,doc);
  const pcbIndex=combinedPcbIdentityIndex(report.drc?.objectIdentities,doc,preview,groups);
  const rows=[],limit=100;
  const ercCoverage=report.schematicPcb.erc.objectIdentities===undefined?null:{total:summary.erc.total,matched:0,displayedMatched:0};
  const short=(v,max)=>typeof v==="string"?v.slice(0,max):"";
  function add(kind,items,expected,checkSeverity){
    if(!Array.isArray(items)||items.length!==expected)fail();
    const counts={error:0,warning:0,other:0};
    for(const item of items){
      if(!item||typeof item!=="object"||Array.isArray(item))fail();
      if(checkSeverity&&(typeof item.type!=="string"||typeof item.severity!=="string"))fail();
      const severity=item.severity==="error"?"error":item.severity==="warning"?"warning":"other";
      counts[severity]++;
      const targets=kind==="ERC"?combinedErcTargets(item,index):[];
      if(ercCoverage&&kind==="ERC"&&targets.length)ercCoverage.matched++;
      if(rows.length>=limit)continue;
      if(ercCoverage&&kind==="ERC"&&targets.length)ercCoverage.displayedMatched++;
      const details=Array.isArray(item.items)?item.items.slice(0,8).map(x=>short(x?.description,240)).filter(Boolean):[];
      rows.push({kind,severity,type:short(item.type,120)||kind,description:short(item.description,500),details,targets,pcbTargets:kind==="ERC"?[]:combinedPcbTargets(item,pcbIndex),markers:kind==="ERC"?[]:combinedPcbMarkers(item,drc?.coordinate_units,board)});
    }
    return counts;
  }
  const a=add("ERC",erc.sheets[0].violations,summary.erc.total,true);
  const b=add("DRC",drc?.violations,summary.drc.violations,true);
  add("未接続",drc?.unconnected_items,summary.drc.unconnected,false);
  for(const k of ["error","warning","other"])if(a[k]!==summary.erc[k]||b[k]!==summary.drc[k])fail();
  return {rows,total:summary.erc.total+summary.drc.violations+summary.drc.unconnected,ercCoverage};
}

// Counts refer to findings, not pins or electrical correctness. Use the same eight-item limit as marker controls.
export function combinedErcCoverageText(coverage){
  if(coverage===null)return "ERC対象照合：対応情報なし（旧形式）";
  return "ERC対象照合："+coverage.matched+" / "+coverage.total+" 件（UUID一致、各指摘先頭8項目まで）、表示中の位置表示可能："+coverage.displayedMatched+" 件、照合できない指摘："+(coverage.total-coverage.matched)+" 件";
}


// Bind separate validated executions to exact source and archived PCB/rule bytes.
// A mismatch is recorded explicitly, never promoted to a pass or order approval.
export function authorEvidenceReceipt(report,sourceSha256,archiveSha256,version,artifactIdentity){
  boundCombinedSummary(report,sourceSha256,version);
  const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
  if(!hex(archiveSha256)||!hex(artifactIdentity?.boardSha256)||!hex(artifactIdentity?.rulesSha256))
    throw Error("製造参考ZIPのハッシュが不正です");
  const {boardSha256,rulesSha256}=artifactIdentity;
  return {format:"pcbwb-author-review-evidence",version:2,sourceSha256,copperLayers:version===2?4:2,
    fabricationArchive:{filename:"PCBWB-SHAPED-ASSEMBLY-REFERENCE-DO-NOT-ORDER.zip",sha256:archiveSha256,boardSha256,rulesSha256},
    diagnostic:report,separateExecutions:true,
    archiveAndDiagnosticBoardParityVerified:boardSha256===report.drc.boardSha256,
    archiveAndDiagnosticRulesParityVerified:rulesSha256===report.drc.rulesSha256,
    ercPassed:false,manufacturingQualified:false,orderReady:false};
}
