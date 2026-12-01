// Run independent KiCad PCB DRC on a temporary reference board, never export manufacturing files.
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {createHash,webcrypto} from "node:crypto";
import {readJson} from "./workspace-json.mjs";
import {resolveWorkspace,referenceRouteFootprints} from "../site/draft-workspace.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {inspectReferenceRoutePlan} from "../site/reference-route-preview.js";
import {serializeReferenceBoard,referenceReviewRules} from "./reference-review-board.js";

const sha=v=>createHash("sha256").update(v).digest("hex");
try{
  const [cp,wp,rp,fp,...extra]=process.argv.slice(2);
  if(!cp||!wp||!rp||extra.length)throw Error("Usage: node scripts/workspace-reference-drc.mjs CATALOG.json WORKSPACE.json PLAN.json [FOOTPRINTS.json]");
  const base=readJson(cp),doc=readJson(wp),report=readJson(rp),footprints=fp?readJson(fp):undefined;
  if(base?.version!==1||!Array.isArray(base.parts))throw Error("Invalid base catalog");
  const {project,evidence}=resolveWorkspace(base,doc,importReviewedPart);
  await inspectReferenceRoutePlan(base,doc,report,webcrypto,footprints);
  const {parts}=referenceRouteFootprints(base,project,evidence,footprints);
  const source=serializeReferenceBoard(project,parts,report);
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-reference-"));
  try{
    const pcb=join(dir,"reference.kicad_pcb"),result=join(dir,"drc.json");
    writeFileSync(pcb,source);
    writeFileSync(join(dir,"reference.kicad_dru"),referenceReviewRules);
    const run=args=>{
      const p=spawnSync("kicad-cli",args,{encoding:"utf8",timeout:60000,maxBuffer:4*1024*1024,
        cwd:dir,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
      if(p.error||p.status!==0)throw Error("KiCad failed: "+(p.error?.message??p.stderr??p.stdout));
      return p.stdout.trim();
    };
    const version=run(["version"]);
    run(["pcb","drc","--severity-all","--format","json","-o",result,pcb]);
    const drc=readJson(result);
    if(!Array.isArray(drc.violations)||!Array.isArray(drc.unconnected_items))throw Error("Missing KiCad DRC findings arrays");
    // Unconnected items and warnings are preserved, never suppressed. Exit zero
    // means the check executed, not that geometry or manufacturing is approved.
    const findings=drc.violations.length+drc.unconnected_items.length;
    console.log(JSON.stringify({format:"pcbwb-reference-drc-report",version:1,scope:"untrusted-reference-geometry-only",
      workspaceSha256:report.workspaceSha256,catalogSha256:report.catalogSha256,
      ...(report.version===2?{registeredFootprintsSha256:report.registeredFootprintsSha256}:{}),
      planSha256:sha(JSON.stringify(report)),boardSha256:sha(source),rulesSha256:sha(referenceReviewRules),
      kicadVersion:version,findings,status:findings?"findings":"no-reported-findings",
      independentDrcExecuted:true,geometryReviewed:false,orderReady:false,drc},null,2));
  }finally{rmSync(dir,{recursive:true,force:true});}
}catch(e){console.error(e.message);process.exitCode=1;}
