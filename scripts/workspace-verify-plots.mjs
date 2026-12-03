// Reconstruct original saved model and re-audit a delivered plot directory.
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {resolve} from "node:path";
import {readJson} from "./workspace-json.mjs";
import {savedWorkspaceReviewBoard} from "../site/saved-workspace-review.js";
import {referenceReviewRules,normalizeReferenceMaskPaste} from "../site/reference-review-board.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {verifyPlotIntegrity} from "./workspace-plot-integrity.mjs";
const sha=x=>createHash("sha256").update(x).digest("hex");
try{
  const args=process.argv.slice(2);
  let settings;
  if(args[0]==="--mask-paste-settings"){
    args.shift();const path=args.shift();
    if(!path)throw Error("Missing mask/paste settings JSON file");
    settings=normalizeReferenceMaskPaste(readJson(path));
  }
  const [cp,wp,dir,fp,...extra]=args;
  if(!cp||!wp||!dir||extra.length)throw Error("Usage: node scripts/workspace-verify-plots.mjs [--mask-paste-settings SETTINGS.json] CATALOG.json WORKSPACE.json REVIEW_DIRECTORY [FOOTPRINTS.json]");
  const base=readJson(cp),doc=readJson(wp),footprints=fp?readJson(fp):undefined;
  const review=savedWorkspaceReviewBoard(base,doc,footprints,importReviewedPart,settings);
  if((doc.format==="pcbwb-draft-workspace"?doc.project:doc).silkscreen?.length)
    throw Error("Silkscreen plot verification unsupported");
  const expected={...(settings?{maskPasteSettings:settings,maskPasteSettingsSha256:sha(JSON.stringify(settings))}:{}),workspaceSha256:sha(JSON.stringify(doc)),catalogSha256:sha(JSON.stringify(base)),
    ...(review.registeredCount?{registeredFootprintsSha256:sha(JSON.stringify(footprints))}:{}),
    boardSha256:sha(review.source),rulesSha256:sha(referenceReviewRules),routes:review.routes,segments:review.segments,vias:review.vias};
  const root=resolve(dir),result=verifyPlotIntegrity(root,expected);
  // Reuse the strict existing Excellon parser against independent model waypoints.
  const python=fileURLToPath(new URL("./verify_workspace_drills.py",import.meta.url));
  const run=spawnSync("python3",[python,root,result.drillFile],{input:JSON.stringify(review.expectedViaDrills),encoding:"utf8",timeout:15000,maxBuffer:1024*1024});
  if(run.error||run.status!==0)throw Error("Drill re-audit failed: "+(run.error?.message??run.stderr??run.stdout));
  const drill=JSON.parse(run.stdout);
  if(drill.file!==result.drillFile||drill.platedViaHoles!==review.vias)throw Error("Drill re-audit mismatch");
  // Recheck all hashes after reading the drill file; no freshness/signature claim.
  verifyPlotIntegrity(root,expected);
  console.log(JSON.stringify({...result,drillParity:drill,drillParityRechecked:true,
    freshDrcExecuted:false,gerberGeometryVerified:false,authenticityVerified:false}));
}catch(e){console.error(e.message);process.exitCode=1;}
