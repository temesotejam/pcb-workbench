import assert from "node:assert/strict";
import {createRoundThtCandidate,auditRoundThtModule} from "../scripts/independent-round-tht.mjs";
import {verifyRoundTht} from "../scripts/verify-round-tht.mjs";
const ref={format:"pcbwb-round-tht-reference",version:1,units:"mm",manufacturerPart:"SYNTHETIC",
  package:"2pin",source:"https://example.invalid/drawing",drawing:"Synthetic only",
  datum:"top view, +Y up",pads:[{pin:"1",x:-1.27,y:0,diameter:1.8,drill:1},
    {pin:"2",x:1.27,y:0,diameter:1.8,drill:1}]};
const header={...ref,package:"2x3 synthetic",pads:Array.from({length:6},(_,i)=>({
  pin:String(i+1),x:i<3?-1.27:1.27,y:(i%3-1)*2.54,diameter:i===0?1.9:1.7,drill:i===0?1:.8}))};
for(const reference of [ref,header]){
  const original=JSON.stringify(reference),c=createRoundThtCandidate(reference);
  assert.equal(JSON.stringify(reference),original);
  assert.deepEqual(auditRoundThtModule(c.moduleText,reference),{
    expected:reference.pads.length,matched:reference.pads.length,issues:[],platingQualified:false,orderReady:false});
  const report=verifyRoundTht(reference);
  assert.match(report.kicadVersion,/^10\./);
  assert.equal(report.parity.matched,reference.pads.length);
  assert.deepEqual(report.parity.issues,[]);
  assert.notEqual(report.candidateSha256,report.upgradedSha256);
  assert.equal(report.orderReady,false);
  assert.equal(report.platingQualified,false);
  assert.equal(report.sourceAuthenticated,false);
  assert.equal(verifyRoundTht(reference).upgradedSha256,report.upgradedSha256);
  for(const [pattern,replacement] of [
    [/\(drill\s+1\s*\)/,"(drill 0.9)"],
    [/thru_hole\s+circle/,"np_thru_hole circle"],
    [/"\*\.Mask"/,'"F.Mask"'],
    [/\(drill\s+1\s*\)/,"(drill 1 (offset 0.1 0))"],
    [/\(pad\s+"2"/,'(pad "1"']
  ]){
    const changed=report.upgradedModuleText.replace(pattern,replacement);
    assert.notEqual(changed,report.upgradedModuleText);
    assert.ok(auditRoundThtModule(changed,reference).issues.length);
  }
  console.log(JSON.stringify({roundTht:reference.package,parity:report.parity,kicadVersion:report.kicadVersion}));
}
const candidate=createRoundThtCandidate(ref);
for(const [a,b] of [
  ["(at -1.27 0)","(at -1.28 0)"],["(size 1.8 1.8)","(size 1.7 1.8)"]
])assert.ok(auditRoundThtModule(candidate.moduleText.replace(a,b),ref).issues.length);
for(const change of [{drill:1.7},{x:1.27},{pin:"2"},{diameter:0},{drill:0},{x:NaN},{plated:true}])
  assert.throws(()=>createRoundThtCandidate({...ref,pads:[{...ref.pads[0],...change},ref.pads[1]]}));


import {serializeRoundThtReferenceBoard,serializeReferenceBoard,referenceReviewRules} from "../site/reference-review-board.js";
import {auditPlacedRoundTht,placedRoundThtPads} from "../scripts/independent-round-tht-board.mjs";
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";

// Detached mixed SMD/THT coupons. No catalog identities or user designs.
for(const rotation of [0,90,180,270]){
  const project={board:{width:30,height:30},components:[
    {ref:"J1",lcsc:"SYNTH_THT",pcb:{x:-6,y:0,rotation}},
    {ref:"R1",lcsc:"SYNTH_SMD",pcb:{x:6,y:0,rotation:0}}
  ],nets:[{name:"SIG",pins:[{ref:"J1",pin:"1"},{ref:"R1",pin:"1"}]}]};
  const references=new Map([["SYNTH_THT",ref]]);
  const candidates=new Map([["SYNTH_THT",createRoundThtCandidate(ref)]]);
  const parts={SYNTH_SMD:{pads:[{pin:"1",x:-1,y:0,rotation:0,shape:"circle",radius:.5},{pin:"2",x:1,y:0,rotation:0,shape:"circle",radius:.5}]}};
  const [p]=placedRoundThtPads(ref,project.components[0].pcb);
  const expected=[[-7.27,0],[-6,-1.27],[-4.73,0],[-6,1.27]][rotation/90];
  assert.ok(Math.abs(p.x-expected[0])<1e-6&&Math.abs(p.y-expected[1])<1e-6);
  // No routes needed for geometry parity; DRC deliberately sees an open net.
  const board=serializeRoundThtReferenceBoard(project,parts,{paths:[]},candidates);
  const audit=auditPlacedRoundTht(board,project,references);
  assert.equal(audit.matched,2);assert.deepEqual(audit.issues,[]);
  assert.equal(audit.pads[0].net,"SIG");assert.equal(audit.pads[1].net,null);
  assert.match(board,/smd circle/);
  assert.throws(()=>serializeReferenceBoard(project,parts,{paths:[]}));
  for(const [pattern,replacement] of [
    [/thru_hole circle/,"np_thru_hole circle"],
    [/\(drill 1\)/,"(drill 0.9)"],
    [/"\*\.Cu" "\*\.Mask"/,'"F.Cu" "*.Mask"'],
    [/\(net 1 "SIG"\)(?= \(uuid)/,"(net 1 \"WRONG\")"],
    [/\(size 1.8 1.8\)/,"(size 1.7 1.8)"]
  ]){
    const modified=board.replace(pattern,replacement);
    assert.notEqual(modified,board);assert.ok(auditPlacedRoundTht(modified,project,references).issues.length);
  }
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-tht-board-"));
  try{
    writeFileSync(join(dir,"reference.kicad_pcb"),board);
    writeFileSync(join(dir,"reference.kicad_dru"),referenceReviewRules);
    writeFileSync(join(dir,"reference.kicad_pro"),"{}\n");
    execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"],{cwd:dir,timeout:60000,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
    const drc=JSON.parse(readFileSync(join(dir,"drc.json"),"utf8"));
    assert.ok(Array.isArray(drc.violations)&&Array.isArray(drc.unconnected_items));
    assert.ok(drc.unconnected_items.length>0,"Expected intentional open net");
    const y=rotation===90?-5:5;
    const points=[{x:p.x,y:p.y},{x:p.x,y},{x:5,y},{x:5,y:0}];
    const paths=[{net:"SIG",vias:[],segments:points.slice(1).map((to,i)=>({from:points[i],to,width:.25,layer:"top"}))}];
    const routed=serializeRoundThtReferenceBoard(project,parts,{paths},candidates);
    const routedAudit=auditPlacedRoundTht(routed,project,references);
    assert.deepEqual(routedAudit.issues,[]);assert.equal(routedAudit.matched,2);
    writeFileSync(join(dir,"reference.kicad_pcb"),routed);
    execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","routed-drc.json","reference.kicad_pcb"],{cwd:dir,timeout:60000,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
    const routedDrc=JSON.parse(readFileSync(join(dir,"routed-drc.json"),"utf8"));
    assert.deepEqual(routedDrc.unconnected_items,[],"Expected explicit route to close net");
    console.log(JSON.stringify({mixedRoundThtRotation:rotation,matched:audit.matched,openFindings:drc.unconnected_items.length,routedUnconnected:routedDrc.unconnected_items.length,orderReady:false}));
  }finally{rmSync(dir,{recursive:true,force:true});}
}
