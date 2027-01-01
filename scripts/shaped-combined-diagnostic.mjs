// Combined read-only diagnostic on a freshly serialized shaped review PCB.
// Does not admit a design to manufacturing, even when reports are empty.
import {createHash} from "node:crypto";
import {mkdtempSync,writeFileSync,readFileSync,statSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {compareShapedSchematicPcb} from "./shaped-schematic-pcb.mjs";

export function summarizeDrc(report){
  if(!report||!Array.isArray(report.violations)||!Array.isArray(report.unconnected_items))
    throw Error("Invalid independent DRC report");
  const counts={violations:report.violations.length,error:0,warning:0,other:0,unconnected:report.unconnected_items.length};
  for(const item of report.violations){
    if(!item||typeof item.type!=="string"||!item.type||typeof item.severity!=="string"||!item.severity)
      throw Error("Invalid independent DRC violation");
    counts[item.severity==="error"?"error":item.severity==="warning"?"warning":"other"]++;
  }
  if(report.unconnected_items.some(item=>!item||typeof item!=="object"||Array.isArray(item)))
    throw Error("Invalid independent DRC unconnected item");
  return counts;
}

const digest=value=>createHash("sha256").update(value).digest("hex");
export function runShapedCombinedDiagnostic(doc,catalog){
  const generated=buildRoundThtReviewBoard(doc,{allowFourLayer:true,allowVias:true,editingOnly:true,
    allowShapedPlated:true,includeShapedReviewBoard:true,includePreview:true,includeShapedObjectIdentities:true});
  if(generated.board!==null||typeof generated.shapedReviewBoard!=="string"||
     !Array.isArray(generated.preview?.ratlines))throw Error("Explicit bare shaped review PCB required");
  const board=Buffer.from(generated.shapedReviewBoard,"utf8");
  const cross=compareShapedSchematicPcb(doc,catalog,board);
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-combined-diagnostic-"));
  try{
    const pcbPath=join(dir,"reference.kicad_pcb"),rulesPath=join(dir,"reference.kicad_dru"),drcPath=join(dir,"drc.json");
    writeFileSync(pcbPath,board);writeFileSync(rulesPath,referenceReviewRules);
    execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"],
      {cwd:dir,timeout:60000,maxBuffer:LIMIT,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
    if(statSync(drcPath).size>LIMIT)throw Error("DRC report exceeds 4 MiB");
    const raw=readFileSync(drcPath);
    if(raw.length>LIMIT)throw Error("DRC report exceeds 4 MiB");
    const report=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)),counts=summarizeDrc(report);
    const rulesSha256=digest(referenceReviewRules);
    if(digest(readFileSync(pcbPath))!==cross.boardSha256||digest(readFileSync(rulesPath))!==rulesSha256)
      throw Error("Diagnostic inputs changed during DRC");
    return {format:"pcbwb-shaped-combined-diagnostic",version:1,
      scope:"fresh bare shaped review PCB, reference rules; diagnostics only",
      copperLayers:doc.version===2?4:2,draftRatlines:generated.preview.ratlines.length,
      schematicPcb:cross,drc:{executed:true,boardSha256:cross.boardSha256,rulesSha256,
      reportSha256:digest(raw),counts,report,objectIdentities:generated.objectIdentities},ercPassed:false,drcPassed:false,
      physicalContinuityVerified:false,manufacturingQualified:false,orderReady:false};
  }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)try{
  if(process.argv.length!==4)throw Error("Usage: node scripts/shaped-combined-diagnostic.mjs DESIGN.json CATALOG.json");
  const result=JSON.stringify(runShapedCombinedDiagnostic(readJson(process.argv[2]),readJson(process.argv[3])));
  if(Buffer.byteLength(result)>12*1024*1024)throw Error("Combined diagnostic exceeds 12 MiB");
  process.stdout.write(result+"\n");
}catch(e){console.error("Combined diagnostic rejected: "+e.message);process.exitCode=1;}
