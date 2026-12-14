// Independent drill parity for any nonempty supported schema-3 board.
// Optional Gerber parity and independent DRC on the same snapshot; no manufacturing bundle or approval.
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readJson} from "./workspace-json.mjs";
import {openPersistentMixedReviewDocument} from "../site/round-tht-migration.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {checkMixedReviewDrc} from "./mixed-review-export.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const sha=v=>createHash("sha256").update(v).digest("hex");
export function commonDrillExpectations(report){
  const components=report.expectedDrills,vias=report.expectedVias??[];
  if(!Array.isArray(components)||!Array.isArray(vias))throw Error("Missing common drill expectations");
  const holeClass=components.length?(vias.length?"mixed":"component-only"):(vias.length?"via-only":"drill-free");
  return {components,vias,holeClass};
}
// Fixed input basename and combined Excellon export: accept only the actual plot name.
export function checkCommonDrillAudit(drill,expected){
  if(!drill||drill.holeClass!==expected.holeClass||drill.platedComponentHoles!==expected.components.length||
     drill.platedViaHoles!==expected.vias.length||drill.orderReady!==false||drill.platingQualified!==false||
     drill.file!=="reference.drl")throw Error("Common drill audit mismatch");
}
// Bind the independent auditor's geometry summary to this validated model.
export function checkCommonGerberAudit(result,preview){
  const tht=preview.pads.filter(p=>p.drill!==undefined).length,smd=preview.pads.length-tht;
  const mountClass=tht?(smd?"mixed":"tht-only"):"smd-only",vias=preview.vias?.length??0;
  if(!smd&&!tht||result?.mountClass!==mountClass||result.orderReady!==false||
     result.outlineGeometryVerified!==true||result.frontPasteGeometry?.padFlashes!==smd||
     result.frontPasteGeometry?.stencilQualified!==false||result.frontPasteGeometry?.orderReady!==false)
    throw Error("Common Gerber audit mismatch");
  for(const [layer,mask,side,sideTag,expectedSmd] of [
    ["F.Cu","F.Mask","top","Top",smd],["B.Cu","B.Mask","bottom","Bot",0]]){
    const copper=result.layers?.[layer],opening=result.maskGeometry?.[mask];
    if(copper?.smdPadFlashes!==expectedSmd||copper.platedPadFlashes!==tht||copper.viaFlashes!==vias||
       copper.tracks!==preview.segments.filter(s=>s.layer===side).length||
       opening?.smdPadOpenings!==expectedSmd||opening.platedPadOpenings!==tht||opening.viaOpenings!==0||
       opening.side!==sideTag||opening.viaPolicy!=="tented"||opening.maskQualified!==false||opening.orderReady!==false)
      throw Error("Common Gerber audit mismatch: "+layer);
  }
}
export function parseCommonReviewOptions(extra){
  if(!Array.isArray(extra)||new Set(extra).size!==extra.length||extra.some(v=>!["--gerbers","--drc"].includes(v)))
    throw Error("Invalid common review options");
  return {includeGerbers:extra.includes("--gerbers"),includeDrc:extra.includes("--drc")};
}
// Retain the existing strict gate; expose the KiCad finding types on rejection.
// Do not return a successful report or omit physical violations.
export function checkCommonReviewDrc(report){
  try{return checkMixedReviewDrc(report);}
  catch(error){
    if(error.message!=="Independent DRC rejected mixed review")throw error;
    const counts=new Map();
    for(const v of report.violations){
      const key=v.severity+":"+v.type;
      counts.set(key,(counts.get(key)??0)+1);
    }
    const types=[...counts].sort(([a],[b])=>a.localeCompare(b)).map(([key,count])=>key+"="+count).join(", ");
    throw Error("Independent DRC rejected common review (unconnected="+report.unconnected_items.length+
      "; findings: "+types+")",{cause:error});
  }
}
export function reviewCommonDrills(inputPath,{includeGerbers=false,includeDrc=false}={}){
  if(typeof includeGerbers!=="boolean"||typeof includeDrc!=="boolean")throw Error("Invalid common review option");
  const catalog=JSON.parse(readFileSync(join(root,"library/catalog.json"),"utf8"));
  const {document,report}=openPersistentMixedReviewDocument(catalog,readJson(inputPath),{includeSingleMountBoard:true});
  if(!report.board||!report.components)throw Error("Common drill review requires a nonempty board");
  if(report.preview.ratlines.length)throw Error("Unrouted common drill review");
  const expected=commonDrillExpectations(report);
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-common-drill-"));
  try{
    const plot=join(dir,"plots");mkdirSync(plot);
    writeFileSync(join(dir,"reference.kicad_pcb"),report.board);
    const run=(cmd,args,options={})=>execFileSync(cmd,args,{cwd:dir,timeout:60000,maxBuffer:4*1024*1024,
      encoding:"utf8",env:{...process.env,QT_QPA_PLATFORM:"offscreen"},...options});
    let drc;
    if(includeDrc){
      writeFileSync(join(dir,"reference.kicad_dru"),referenceReviewRules);
      run("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"]);
      const raw=readFileSync(join(dir,"drc.json"));
      drc={...checkCommonReviewDrc(JSON.parse(raw.toString("utf8"))),sha256:sha(raw),rulesSha256:sha(referenceReviewRules)};
    }
    run("kicad-cli",["pcb","export","drill","--format","excellon","--drill-origin","absolute",
      "--excellon-units","mm","--excellon-zeros-format","decimal","-o",plot+"/","reference.kicad_pcb"]);
    const drill=JSON.parse(run("python3",[join(root,"scripts/verify_round_tht_drills.py"),plot],{input:JSON.stringify(expected)}));
    checkCommonDrillAudit(drill,expected);
    let gerber;
    if(includeGerbers){
      run("kicad-cli",["pcb","export","gerbers","--layers","F.Cu,B.Cu,Edge.Cuts,F.Paste,F.Mask,B.Mask",
        "-o",plot+"/","reference.kicad_pcb"]);
      gerber=JSON.parse(run("python3",["-m","scripts.mixed_copper_audit",plot],{cwd:root,
        input:JSON.stringify({board:document.project.board,preview:report.preview,
          verifyPaste:true,verifyMask:true,commonMountReview:true})}));
      checkCommonGerberAudit(gerber,report.preview);
    }
    return {format:"pcbwb-common-drill-review",version:1,documentSha256:sha(JSON.stringify(document)),
      boardSha256:sha(report.board),drill:{...drill,sha256:sha(readFileSync(join(plot,drill.file)))},
      ...(includeGerbers?{gerber}:{}),...(includeDrc?{drc}:{}),independentDrcExecuted:includeDrc,manufacturingQualified:false,orderReady:false};
  }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const [input,...extra]=process.argv.slice(2);
  if(!input)throw Error("Usage: node scripts/common-drill-review.mjs INPUT.json [--gerbers] [--drc]");
  console.log(JSON.stringify(reviewCommonDrills(input,parseCommonReviewOptions(extra)),null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
