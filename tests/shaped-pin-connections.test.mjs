import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {auditShapedPinConnections,boundShapedPinConnections,describeShapedPinConnections} from "../site/shaped-pin-connections.js";
const catalog=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
let count=0;
const eq=(a,b)=>{assert.deepEqual(a,b);count++;};
const bad=f=>{assert.throws(f);count++;};
const part=(ref,lcsc,n,mpn,pkg)=>({ref,reference:{format:"pcbwb-exact-footprint-reference",lcsc,manufacturerPart:mpn,package:pkg,pads:Array.from({length:n},(_,i)=>({pin:String(i+1)}))}});
const buffer=part("U1","C7836",5,"SN74LVC1G17DBVR","SOT-23-5");
const opamp=part("U2","C5423",8,"LM358DR","SOIC-8");
const clone=x=>JSON.parse(JSON.stringify(x));
for(const version of [1,2]){
 const doc={version,components:[buffer,opamp],nets:[
  {name:"SIGNAL",pins:[{ref:"U1",pin:"4"},{ref:"U2",pin:"3"}]},
  {name:"GND",pins:[{ref:"U1",pin:"3"},{ref:"U2",pin:"4"}]}
 ]};
 const before=clone(doc),cBefore=clone(catalog),r=auditShapedPinConnections(doc,catalog);
 eq(r.documentedComponents,2);eq(r.totalComponents,2);eq(r.allDocumented,true);
 eq(r.rows[0].pins.map(p=>p.role),["NC","A","GND","Y","VCC"]);
 eq(r.rows[1].pins.map(p=>p.role),["OUT1","IN1_N","IN1_P","V_N","IN2_P","IN2_N","OUT2","V_P"]);
 eq(r.rows[0].pins[3].net,"SIGNAL");eq(r.rows[1].pins[2].net,"SIGNAL");
 eq(r.advisoryCount,0);eq(r.ercPassed,false);eq(r.orderReady,false);eq(r.electricalFunctionVerified,false);
 eq(doc,before);eq(catalog,cBefore);
 const nc=clone(doc);nc.nets[0].pins.push({ref:"U1",pin:"1"});
 const nr=auditShapedPinConnections(nc,catalog);eq(nr.advisoryCount,1);
 eq(nr.rows[0].pins[0].advisory,"connected-no-internal-connection");
 const wrong=clone(doc);wrong.components[0].reference.manufacturerPart="wrong";
 eq(auditShapedPinConnections(wrong,catalog).rows[0].status,"identity-mismatch");
 const unknown=clone(doc);unknown.components[0].reference.lcsc="C999999999999";
 eq(auditShapedPinConnections(unknown,catalog).allDocumented,false);
 const tht=clone(doc);tht.components[0].reference.format="pcbwb-shaped-tht-reference";
 eq(auditShapedPinConnections(tht,catalog).rows[0].status,"no-declared-supplier-id");
 const incomplete=clone(doc);incomplete.components[0].reference.pads.pop();
 eq(auditShapedPinConnections(incomplete,catalog).rows[0].status,"pin-set-mismatch");
 const dup=clone(catalog);dup.parts.push(clone(dup.parts.find(p=>p.lcsc==="C7836")));
 eq(auditShapedPinConnections(doc,dup).rows[0].status,"ambiguous-catalog-identity");
 const broken=clone(catalog);delete broken.parts.find(p=>p.lcsc==="C7836").pinoutEvidence.pins["1"];
 eq(auditShapedPinConnections(doc,broken).rows[0].status,"invalid-catalog-evidence");
 const dnu=clone(catalog);dnu.parts.find(p=>p.lcsc==="C7836").pinoutEvidence.pins["1"]="DNU";
 eq(auditShapedPinConnections(nc,dnu).rows[0].pins[0].advisory,"connected-do-not-use");
 for(const change of [x=>x.nets[0].pins.push({ref:"U1",pin:"3"}),x=>x.nets[0].pins[0].pin="99",
 x=>x.nets[0].pins[0].ref="absent",x=>x.nets[1].name=x.nets[0].name,
 x=>x.components.push(x.components[0]),x=>x.components[0].reference.pads.push({pin:"1"})]){
  const x=clone(doc);change(x);bad(()=>auditShapedPinConnections(x,catalog));
 }
}
const binding={designSha256:"a".repeat(64),boardSha256:"b".repeat(64),manifestSha256:"c".repeat(64),orderReady:true};
for(const version of [1,2]){
 const doc={version,components:[buffer,opamp],nets:[{name:"SIGNAL",pins:[{ref:"U1",pin:"1"},{ref:"U2",pin:"3"}]}]};
 const r=boundShapedPinConnections(doc,catalog,binding);
 eq(r.designSha256,binding.designSha256);eq(r.boardSha256,binding.boardSha256);eq(r.manifestSha256,binding.manifestSha256);
 eq(r.orderReady,false);eq(r.archiveAuthenticated,false);eq(r.ercPassed,false);
 const lines=describeShapedPinConnections(r);
 eq(lines.includes("1 · NC · SIGNAL · NC接続（資料を確認）"),true);
 eq(lines.includes("3 · IN1_P · SIGNAL"),true);eq(lines.includes("5 · VCC · 未接続"),true);
 eq(lines.includes(r.rows[0].source),true);
 const unknown=clone(doc);unknown.components[0].reference.lcsc="C999999999999";
 const u=boundShapedPinConnections(unknown,catalog,binding);eq(describeShapedPinConnections(u).includes("資料未登録"),true);
 eq(describeShapedPinConnections(u).includes("1 · 機能未確認 · SIGNAL"),true);
 for(const key of ["designSha256","boardSha256","manifestSha256"])bad(()=>boundShapedPinConnections(doc,catalog,{...binding,[key]:"invalid"}));
}
console.log(count+" shaped pin connection assertions passed");

import {boundCombinedSummary} from '../site/shaped-combined-diagnostic-client.js';
{
const h="a".repeat(64), b="b".repeat(64);const make=v=>({format:"pcbwb-shaped-combined-diagnostic",version:1,requestSha256:h,serverCatalogFileSha256:b,copperLayers:v===2?4:2,draftRatlines:2,ercPassed:false,drcPassed:false,physicalContinuityVerified:false,manufacturingQualified:false,orderReady:false,schematicPcb:{format:"pcbwb-schematic-pcb-diagnostic",version:1,schematicPcbParity:true,boardSha256:b,physicalContinuityVerified:false,boardAuthenticated:false,ercPassed:false,orderReady:false,erc:{format:"pcbwb-bound-kicad-erc-diagnostic",version:1,ercExecuted:true,netlistParity:true,sourceAuthenticated:false,ercPassed:false,orderReady:false,counts:{total:2,error:1,warning:1,other:0}}},drc:{executed:true,boardSha256:b,rulesSha256:b,reportSha256:b,counts:{violations:1,error:0,warning:1,other:0,unconnected:2}}});
let n=0;
for(const v of [1,2]){
 const good=make(v),before=JSON.stringify(good);
 if(boundCombinedSummary(good,h,v).drc.unconnected!==2||JSON.stringify(good)!==before)throw Error("positive");
 n++;
 for(const change of [r=>r.requestSha256=b,r=>r.copperLayers=6,r=>r.orderReady=true,r=>r.manufacturingQualified=true,r=>r.ercPassed=true,r=>r.drcPassed=true,r=>r.physicalContinuityVerified=true,r=>r.schematicPcb.schematicPcbParity=false,r=>r.schematicPcb.erc.netlistParity=false,r=>r.schematicPcb.erc.orderReady=true,r=>r.drc.boardSha256=h,r=>r.drc.executed=false,r=>r.drc.counts.unconnected=-1,r=>r.drc.counts.violations=2,r=>r.schematicPcb.erc.counts.total=0,r=>r.serverCatalogFileSha256="x",r=>delete r.schematicPcb.erc,r=>r.draftRatlines=1.5]){
  const bad=make(v);change(bad);let rejected=false;try{boundCombinedSummary(bad,h,v)}catch{rejected=true}if(!rejected)throw Error("negative case accepted");n++;
 }
}
console.log(n+' combined diagnostic binding assertions passed');
}

import {combinedFindingRows} from '../site/shaped-combined-diagnostic-client.js';

{
 const e={type:"pin",severity:"error",description:"<img src=x onerror=alert(1)>",items:[{description:"U1 pin 1"}]};
 const w={type:"clearance",severity:"warning",description:"clearance"};
 const make=()=>({schematicPcb:{erc:{report:{sheets:[{path:"/",violations:[structuredClone(e)]}]}}},drc:{report:{violations:[structuredClone(w)],unconnected_items:[{description:"gap"}]}}});
 const summary={erc:{total:1,error:1,warning:0,other:0},drc:{violations:1,error:0,warning:1,other:0,unconnected:1}};
 const assert=(x)=>{if(!x)throw Error("finding assertion");};
 let n=0;
 for(const v of [1,2]){
  const r=make(),before=JSON.stringify(r),out=combinedFindingRows(r,summary);
  for(const check of [out.total===3,out.rows.length===3,out.rows[0].description===e.description,out.rows[0].details[0]==="U1 pin 1",out.rows[1].kind==="DRC",out.rows[2].kind==="未接続",JSON.stringify(r)===before]){assert(check);n++;}
  for(const change of [x=>x.schematicPcb.erc.report.sheets[0].path="/other",x=>x.schematicPcb.erc.report.sheets[0].violations=[],x=>x.schematicPcb.erc.report.sheets[0].violations[0].severity="warning",x=>x.drc.report.violations[0].type=null,x=>x.drc.report.unconnected_items=[],x=>x.drc.report.unconnected_items=[null],x=>delete x.drc.report]){
   const bad=make();change(bad);let rejected=false;try{combinedFindingRows(bad,summary)}catch{rejected=true}assert(rejected);n++;
  }
  const many=make();many.drc.report.unconnected_items=Array.from({length:150},()=>({description:"x".repeat(600)}));
  const clipped=combinedFindingRows(many,{...summary,drc:{...summary.drc,unconnected:150}});
  for(const check of [clipped.total===152,clipped.rows.length===100,clipped.rows[99].description.length===500]){assert(check);n++;}
 }
 console.log(n+" combined finding assertions passed");
}


import {combinedPcbMarkers} from '../site/shaped-combined-diagnostic-client.js';
{
 const board={width:36,height:24},p=(x,y)=>({pos:{x,y}});
 const item={items:[p(100.25,99.5),p(82,112),p(100.25,99.5),p(81.99,100),p(100,112.01),p("100",100),p(NaN,100),null,p(101,101)]};
 let n=0;
 const check=x=>{if(!x)throw Error("PCB marker assertion");n++;};
 for(const version of [1,2]){
  const before=JSON.stringify(item),out=combinedPcbMarkers(item,"mm",board);
  check(JSON.stringify(out)===JSON.stringify([{x:.25,y:-.5},{x:-18,y:12}]));
  check(JSON.stringify(item)===before);
  for(const units of [undefined,"mils","in","MM"])check(combinedPcbMarkers(item,units,board).length===0);
  for(const bad of [null,{}, {width:0,height:24},{width:36,height:Infinity},{width:"36",height:24}])check(combinedPcbMarkers(item,"mm",bad).length===0);
  check(combinedPcbMarkers({items:[p(100,100),p(100,100)]},"mm",board).length===1);
  check(combinedPcbMarkers({items:null},"mm",board).length===0);
  const finding={...item,type:"clearance",severity:"warning"};
  const report={schematicPcb:{erc:{report:{sheets:[{path:"/",violations:[finding]}]}}},drc:{report:{coordinate_units:"mm",violations:[finding],unconnected_items:[item]}}};
  const summary={erc:{total:1,error:0,warning:1,other:0},drc:{violations:1,error:0,warning:1,other:0,unconnected:1}};
  const rows=combinedFindingRows(report,summary,board).rows;
  check(rows[0].markers.length===0);
  check(rows[1].markers.length===2&&rows[2].markers.length===2);
  check(combinedFindingRows(report,summary).rows.every(r=>r.markers.length===0));
 }
 console.log(n+" PCB marker assertions passed");
}

import {combinedErcIdentityIndex,combinedErcTargets} from '../site/shaped-combined-diagnostic-client.js';
{
 const ids=[1,2,3,4,5].map(n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"));
 const doc={components:[{ref:"U1",reference:{pads:[{pin:"1"},{pin:"2"}]}},{ref:"R1",reference:{pads:[{pin:"1"}]}}]};
 const entries=[{uuid:ids[0],ref:"U1",pin:null},{uuid:ids[1],ref:"U1",pin:"1"},{uuid:ids[2],ref:"U1",pin:"2"},{uuid:ids[3],ref:"R1",pin:null},{uuid:ids[4],ref:"R1",pin:"1"}];
 let n=0;const check=x=>{if(!x)throw Error("ERC object assertion");n++;};
 for(const version of [1,2]){
  const snapshot={...doc,version},before=JSON.stringify(entries),index=combinedErcIdentityIndex(entries,snapshot);
  check(index.size===5);check(JSON.stringify(entries)===before);
  const item={items:[{uuid:ids[1],description:"R1 pin 1"},{uuid:ids[0]},{uuid:ids[1]},{uuid:"unmapped",description:"U1 pin 2"},{description:"U1 pin 2"}]};
  check(JSON.stringify(combinedErcTargets(item,index))===JSON.stringify([{ref:"U1",pin:"1"},{ref:"U1",pin:null}]));
  check(combinedErcTargets(item,combinedErcIdentityIndex(undefined,snapshot)).length===0);
  check(combinedErcTargets({items:Array(8).fill({uuid:"unknown"}).concat({uuid:ids[0]})},index).length===0);
  for(const edit of [a=>a.pop(),a=>a.push(a[0]),a=>a[1].uuid=a[0].uuid,a=>a[1].pin=null,a=>a[1].ref="X1",a=>a[1].pin="99",a=>a[1].uuid="bad",a=>a[1]=null]){
   const a=JSON.parse(before);edit(a);let failed=false;try{combinedErcIdentityIndex(a,snapshot)}catch{failed=true}check(failed);
  }
  const report={schematicPcb:{erc:{objectIdentities:entries,report:{sheets:[{path:"/",violations:[{...item,type:"pin",severity:"error"}]}]}}},drc:{report:{violations:[],unconnected_items:[]}}};
  const summary={erc:{total:1,error:1,warning:0,other:0},drc:{violations:0,error:0,warning:0,other:0,unconnected:0}};
  check(combinedFindingRows(report,summary,undefined,snapshot).rows[0].targets.length===2);
 }
 console.log(n+" ERC object assertions passed");
}

import {combinedErcCoverageText} from '../site/shaped-combined-diagnostic-client.js';

{
 const ids=[1,2].map(n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"));
 const entries=[{uuid:ids[0],ref:"U1",pin:null},{uuid:ids[1],ref:"U1",pin:"1"}];
 const row=items=>({type:"pin",severity:"error",items});
 const hit=row([{uuid:ids[1]},{uuid:ids[1]}]), miss=row([{uuid:"unknown",description:"U1 pin 1"}]), late=row(Array(8).fill({uuid:"unknown"}).concat({uuid:ids[0]}));
 let n=0;const check=x=>{if(!x)throw Error("ERC coverage assertion");n++;};
 for(const version of [1,2]){
  const doc={version,components:[{ref:"U1",reference:{pads:[{pin:"1"}]}}]};
  const run=(violations,mapping=entries)=>{
   const report={schematicPcb:{erc:{objectIdentities:mapping,report:{sheets:[{path:"/",violations}]}}},drc:{report:{violations:[],unconnected_items:[]}}};
   if(mapping===null)delete report.schematicPcb.erc.objectIdentities;
   const before=JSON.stringify(report),summary={erc:{total:violations.length,error:violations.length,warning:0,other:0},drc:{violations:0,error:0,warning:0,other:0,unconnected:0}};
   const out=combinedFindingRows(report,summary,undefined,doc);check(JSON.stringify(report)===before);return out;
  };
  const out=run([hit,miss,late,...Array(97).fill(miss),hit,hit]);
  check(out.rows.length===100);check(out.total===102);check(out.ercCoverage.total===102);
  check(out.ercCoverage.matched===3);check(out.ercCoverage.displayedMatched===1);
  check(out.rows.filter(r=>r.targets.length).length===1);
  const text=combinedErcCoverageText(out.ercCoverage);check(text.includes("3 / 102"));check(text.includes("99 件"));
  const legacy=run([hit],null);check(legacy.ercCoverage===null);check(legacy.rows[0].targets.length===0);check(combinedErcCoverageText(legacy.ercCoverage).includes("旧形式"));
  const empty=run([]);check(empty.ercCoverage.total===0);check(empty.ercCoverage.matched===0);check(empty.ercCoverage.displayedMatched===0);
  check(run([late]).ercCoverage.matched===0);check(run([hit]).ercCoverage.matched===1);
 }
 console.log(n+" ERC coverage assertions passed");
}

import {combinedPcbIdentityIndex,combinedPcbTargets} from '../site/shaped-combined-diagnostic-client.js';
{
 const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
 let n=0;const check=x=>{if(!x)throw Error("DRC object assertion");n++;};
 for(const version of [1,2]){
  const doc={version,components:[{ref:"U1",reference:{pads:[{pin:"1"},{pin:"2"}]}}],routes:[{id:"A"},{id:"B"}]};
  const preview={pads:[{ref:"U1",pin:"1"},{ref:"U1",pin:"2"}],segments:[{},{},{}],vias:[{},{}]};
  const groups=[{routeId:"A",segments:2,vias:1},{routeId:"B",segments:1,vias:1}];
  const entries=[{uuid:id(1),kind:"footprint",ref:"U1"},{uuid:id(2),kind:"pad",ref:"U1",pin:"1"},{uuid:id(3),kind:"pad",ref:"U1",pin:"2"},
   {uuid:id(4),kind:"segment",routeId:"A",index:0},{uuid:id(5),kind:"segment",routeId:"A",index:1},{uuid:id(6),kind:"via",routeId:"A",index:0},
   {uuid:id(7),kind:"segment",routeId:"B",index:0},{uuid:id(8),kind:"via",routeId:"B",index:0}];
  const before=JSON.stringify([doc,preview,groups,entries]),index=combinedPcbIdentityIndex(entries,doc,preview,groups);
  check(index.size===8);check(index.get(id(7)).nodes[0]==='["segment",2]');check(index.get(id(8)).nodes[0]==='["via",1]');
  check(index.get(id(1)).nodes.length===2);check(index.get(id(2)).nodes[0]==='["pad","U1","1"]');
  const row={type:"clearance",severity:"error",items:[{uuid:id(7)},{uuid:id(7)},{uuid:id(1)},{uuid:"unknown",description:"U1:1"}]};
  check(combinedPcbTargets(row,index).length===2);check(combinedPcbTargets(row,combinedPcbIdentityIndex(undefined)).length===0);
  check(combinedPcbTargets({items:Array(8).fill({uuid:"unknown"}).concat({uuid:id(1)})},index).length===0);
  const report={schematicPcb:{erc:{report:{sheets:[{path:"/",violations:[]}]}}},drc:{objectIdentities:entries,report:{violations:[row],unconnected_items:[row]}}};
  const summary={erc:{total:0,error:0,warning:0,other:0},drc:{violations:1,error:1,warning:0,other:0,unconnected:1}};
  check(combinedFindingRows(report,summary,undefined,doc,preview,groups).rows.every(r=>r.pcbTargets.length===2));
  check(JSON.stringify([doc,preview,groups,entries])===before);
  for(const edit of [a=>a[0].uuid=a[1].uuid,a=>a[1].pin="99",a=>a[4].index=0,a=>a[7].index=2,a=>a[5].routeId="X",a=>a.pop(),a=>a[0].kind="unknown"]){
   const a=JSON.parse(JSON.stringify(entries));edit(a);let failed=false;try{combinedPcbIdentityIndex(a,doc,preview,groups)}catch{failed=true}check(failed);
  }
  for(const g of [[{...groups[0],segments:3},groups[1]],[groups[1],groups[0]],[{...groups[0],vias:0},groups[1]]]){
   let failed=false;try{combinedPcbIdentityIndex(entries,doc,preview,g)}catch{failed=true}check(failed);
  }
 }
 console.log(n+" DRC object assertions passed");
}

import {readFileSync as readBomFixture} from "node:fs";
import {shapedCatalogBomTable} from "../site/shaped-catalog-bom-preflight.js";

function exerciseCatalogBomTable(catalog,table,check,reject){
 const sha="a".repeat(64),s=catalog.parts.find(p=>p.lcsc==="C17414"),t=catalog.parts.find(p=>p.lcsc==="C158012");
 const smd={format:"pcbwb-exact-footprint-reference",manufacturerPart:s.manufacturerPart,package:s.package,lcsc:s.lcsc};
 const tht={format:"pcbwb-shaped-tht-reference",manufacturerPart:t.manufacturerPart,package:t.package,pads:[{pin:"1"},{pin:"2"}]};
 for(const version of [1,2]){
  const doc={format:"pcbwb-detached-round-tht-board",version,components:[{ref:"J2",reference:tht},{ref:"R2",reference:smd},{ref:"J1",reference:tht},{ref:"R1",reference:smd}]};
  const bindings={format:"pcbwb-tht-supplier-bindings",version:1,designSha256:sha,bindings:[{ref:"J2",lcsc:t.lcsc},{ref:"J1",lcsc:t.lcsc}]};
  const before=JSON.stringify([doc,catalog,bindings]);
  const result=table(doc,catalog,bindings,sha),csv=result.files["REVIEW_ONLY-catalog-identity-BOM.csv"];
  check(result.count===4&&result.groupCount===2);
  check(csv.split("\r\n").length===4);
  check(csv.startsWith('"Comment","Designator","Footprint","LCSC Part #"\r\n'));
  check(csv.includes('"'+t.manufacturerPart+'","J1,J2","'+t.package+'","'+t.lcsc+'"'));
  check(csv.includes('"'+s.manufacturerPart+'","R1,R2","'+s.package+'","'+s.lcsc+'"'));
  check(result.orderReady===false&&result.stockVerified===false&&result.footprintQualified===false);
  check(Object.keys(result.files).length===1);
  check(JSON.stringify([doc,catalog,bindings])===before);
  const reversed={...doc,components:[...doc.components].reverse()};
  check(table(reversed,catalog,bindings,sha).files["REVIEW_ONLY-catalog-identity-BOM.csv"]===csv);
  reject(()=>table(doc,catalog,null,sha));
  reject(()=>table(doc,catalog,{...bindings,bindings:bindings.bindings.slice(0,1)},sha));
  reject(()=>table(doc,catalog,bindings,"b".repeat(64)));
  reject(()=>table(doc,catalog,{...bindings,bindings:[...bindings.bindings,{ref:"J1",lcsc:t.lcsc}]},sha));
  reject(()=>table(doc,catalog,{...bindings,bindings:[{ref:"R1",lcsc:t.lcsc},{ref:"J1",lcsc:t.lcsc}]},sha));
  reject(()=>table({...doc,components:doc.components.map(c=>c.ref==="R2"?{...c,ref:"r1"}:c)},catalog,bindings,sha));
  reject(()=>table({...doc,components:doc.components.map(c=>c.ref==="J2"?{...c,reference:{...tht,pads:[{pin:"1"}]}}:c)},catalog,bindings,sha));
  reject(()=>table({...doc,components:doc.components.map(c=>c.ref==="R2"?{...c,reference:{...smd,lcsc:"C999999999999"}}:c)},catalog,bindings,sha));
  const only={...doc,components:doc.components.filter(c=>c.ref.startsWith("R"))};
  check(table(only,catalog).count===2);
  const unsafe={...smd,manufacturerPart:"=TEST()"},unsafeCatalog={...catalog,parts:catalog.parts.map(p=>p.lcsc===s.lcsc?{...p,manufacturerPart:unsafe.manufacturerPart}:p)};
  reject(()=>table({...only,components:only.components.map(c=>({...c,reference:unsafe}))},unsafeCatalog));
 }
}

{
 const catalog=JSON.parse(readBomFixture(new URL("../library/catalog.json",import.meta.url),"utf8"));
 let n=0;
 exerciseCatalogBomTable(catalog,shapedCatalogBomTable,x=>{if(!x)throw Error("BOM table assertion");n++;},fn=>{let failed=false;try{fn()}catch{failed=true}if(!failed)throw Error("BOM table must reject invalid input");n++;});
 console.log(n+" BOM table assertions passed");
}
