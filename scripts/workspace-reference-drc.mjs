// Run independent KiCad PCB DRC and optional review-only plots from a temporary board.
import {mkdtempSync,writeFileSync,rmSync,readFileSync,mkdirSync,copyFileSync,constants,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {createHash,webcrypto} from "node:crypto";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {savedWorkspaceReviewBoard} from "../site/saved-workspace-review.js";
import {resolveWorkspace,referenceRouteFootprints} from "../site/draft-workspace.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {inspectReferenceRoutePlan} from "../site/reference-route-preview.js";
import {serializeReferenceBoard,referenceReviewRules} from "./reference-review-board.js";
import {normalizeReferenceMaskPaste} from "../site/reference-review-board.js";

const sha=v=>createHash("sha256").update(v).digest("hex");
try{
  const args=process.argv.slice(2),saved=args[0]==="--saved-workspace";
  if(saved)args.shift();
  let plotDir;
  const silk=saved&&args[0]==="--plot-silkscreen";
  const maskPaste=silk||(saved&&args[0]==="--plot-mask-paste");
  if(saved&&(args[0]==="--plot-copper"||maskPaste)){
    args.shift();const destination=args.shift();
    if(!destination)throw Error("Missing plot directory");
    plotDir=resolve(destination);
    if(existsSync(plotDir))throw Error("Refusing existing review directory");
  }
  let settings;
  if(args[0]==="--mask-paste-settings"){
    args.shift();const path=args.shift();
    if(!saved||(plotDir&&!maskPaste)||!path)throw Error("Mask/paste settings require saved-workspace DRC or --plot-mask-paste and a JSON file");
    settings=normalizeReferenceMaskPaste(readJson(path));
  }
  const [cp,wp,third,fourth,...extra]=args;
  if(!cp||!wp||(!saved&&!third)||(saved&&fourth)||extra.length)
    throw Error("Usage: node scripts/workspace-reference-drc.mjs CATALOG.json WORKSPACE.json PLAN.json [FOOTPRINTS.json] | --saved-workspace [--plot-copper NEW_DIRECTORY | --plot-mask-paste NEW_DIRECTORY | --plot-silkscreen NEW_DIRECTORY] [--mask-paste-settings SETTINGS.json] CATALOG.json WORKSPACE.json [FOOTPRINTS.json]");
  const base=readJson(cp),doc=readJson(wp),fp=saved?third:fourth,footprints=fp?readJson(fp):undefined;
  if(base?.version!==1||!Array.isArray(base.parts))throw Error("Invalid base catalog");
  let source,metadata,expectedViaDrills;
  if(saved){
    const review=savedWorkspaceReviewBoard(base,doc,footprints,importReviewedPart,settings);
    if(plotDir&&!silk&&(doc.format==="pcbwb-draft-workspace"?doc.project:doc).silkscreen?.length)
      throw Error("Silkscreen plot export unsupported; refusing to omit lines");
    source=review.source;
    expectedViaDrills=review.expectedViaDrills;
    metadata={format:"pcbwb-saved-workspace-drc-report",version:1,scope:"untrusted-saved-copper-geometry-only",
      workspaceSha256:sha(JSON.stringify(doc)),catalogSha256:sha(JSON.stringify(base)),
      ...(review.registeredCount?{registeredFootprintsSha256:sha(JSON.stringify(footprints))}:{}),
      routes:review.routes,segments:review.segments,vias:review.vias};
  }else{
    const report=readJson(third);
    const {project,evidence}=resolveWorkspace(base,doc,importReviewedPart);
    await inspectReferenceRoutePlan(base,doc,report,webcrypto,footprints);
    const {parts}=referenceRouteFootprints(base,project,evidence,footprints);
    source=serializeReferenceBoard(project,parts,report);
    metadata={format:"pcbwb-reference-drc-report",version:1,scope:"untrusted-reference-geometry-only",
      workspaceSha256:report.workspaceSha256,catalogSha256:report.catalogSha256,
      ...(report.version===2?{registeredFootprintsSha256:report.registeredFootprintsSha256}:{}),
      planSha256:sha(JSON.stringify(report))};
  }
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-reference-"));
  try{
    const pcb=join(dir,"reference.kicad_pcb"),result=join(dir,"drc.json");
    writeFileSync(pcb,source);
    writeFileSync(join(dir,"reference.kicad_dru"),referenceReviewRules);
    const run=args=>{
      const p=spawnSync("kicad-cli",args,{encoding:"utf8",timeout:60000,maxBuffer:4*1024*1024,
        cwd:dir,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
      if(p.error||p.status!==0)throw Error("KiCad failed ("+args.slice(0,2).join(" ")+", exit="+p.status+", signal="+p.signal+"): "+[p.error?.message,p.stderr?.trim(),p.stdout?.trim()].filter(Boolean).join("\n").slice(0,8192));
      return p.stdout.trim();
    };
    const version=run(["version"]);
    run(["pcb","drc","--severity-all","--format","json","-o",result,pcb]);
    const drc=readJson(result);
    if(!Array.isArray(drc.violations)||!Array.isArray(drc.unconnected_items))throw Error("Missing KiCad DRC findings arrays");
    // Unconnected items and warnings are preserved, never suppressed. Exit zero
    // means the check executed, not that geometry or manufacturing is approved.
    const findings=drc.violations.length+drc.unconnected_items.length;
    const out=JSON.stringify({...metadata,boardSha256:sha(source),rulesSha256:sha(referenceReviewRules),
      kicadVersion:version,findings,status:findings?"findings":"no-reported-findings",
      independentDrcExecuted:true,geometryReviewed:false,orderReady:false,drc},null,2);
    if(Buffer.byteLength(out)>LIMIT)throw Error("DRC report exceeds 4 MiB");
    if(plotDir){
      const report=JSON.parse(out),rules=join(dir,"reference.kicad_dru");
      if(sha(readFileSync(pcb))!==report.boardSha256||sha(readFileSync(rules))!==report.rulesSha256)
        throw Error("Reference source changed during DRC");
      const request={boardSha256:report.boardSha256,rulesSha256:report.rulesSha256,
        drcSha256:sha(readFileSync(result)),vias:report.vias,expectedViaDrills,...(maskPaste?{maskPaste:true}:{}),...(silk?{silkscreen:true}:{})};
      writeFileSync(join(dir,"plot-request.json"),JSON.stringify(request));
      const helper=fileURLToPath(new URL("./workspace_copper_plot.py",import.meta.url));
      const p=spawnSync("python3",[helper,dir],{encoding:"utf8",timeout:150000,maxBuffer:4*1024*1024,
        cwd:dir,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
      if(p.error||p.status!==0)throw Error("Copper review rejected: "+(p.error?.message??p.stderr??p.stdout));
      const plots=JSON.parse(p.stdout),manifest={...metadata,
        format:silk?"pcbwb-saved-workspace-silkscreen-review":maskPaste?"pcbwb-saved-workspace-mask-paste-review":"pcbwb-saved-workspace-copper-review",
        scope:silk?"copper-outline-drill-mask-paste-silkscreen-review-only":maskPaste?"copper-outline-drill-mask-paste-review-only":"copper-outline-drill-review-only",
        ...(maskPaste?{maskPasteGeometryVerified:false,maskPasteSource:settings?"explicit-reference-pad-margins":"synthetic-reference-pad-defaults",...(settings?{maskPasteSettings:settings,maskPasteSettingsSha256:sha(JSON.stringify(settings))}:{}),silkscreenIncluded:silk,...(silk?{silkscreenGeometryVerified:false}:{})}:{}),
        boardSha256:request.boardSha256,rulesSha256:request.rulesSha256,drcSha256:request.drcSha256,
        kicadVersion:version,independentDrcExecuted:true,findings,
        layers:plots.layers,drillParity:plots.drillParity,
        files:{"reference.kicad_pcb":request.boardSha256,"reference.kicad_dru":request.rulesSha256,
          "drc.json":request.drcSha256,...plots.files},
        geometryReviewed:false,assemblyVerified:false,orderReady:false};
      // Publish only after fresh DRC and both plot audits. Exclusive creation,
      // manifest last: interruption cannot look like a complete review.
      mkdirSync(plotDir);
      for(const name of ["reference.kicad_pcb","reference.kicad_dru","drc.json"])
        copyFileSync(join(dir,name),join(plotDir,name),constants.COPYFILE_EXCL);
      for(const name of Object.keys(plots.files))
        copyFileSync(join(dir,"plots",name),join(plotDir,name),constants.COPYFILE_EXCL);
      writeFileSync(join(plotDir,"DO_NOT_ORDER.txt"),maskPaste?"REVIEW ONLY. Mask/paste use synthetic reference pads and "+(settings?"explicit experimental margins":"default margins")+", not approved process data. "+(silk?"Silkscreen geometry not independently verified. ":"No silkscreen. ")+"No ERC or assembly approval.\n":"REVIEW ONLY. No ERC, solder mask, paste or assembly approval.\n",{flag:"wx"});
      writeFileSync(join(plotDir,"manifest.json"),JSON.stringify(manifest,null,2)+"\n",{flag:"wx"});
      console.log(JSON.stringify(manifest));
    }else console.log(out);
  }finally{rmSync(dir,{recursive:true,force:true});}
}catch(e){console.error(e.message);process.exitCode=1;}
