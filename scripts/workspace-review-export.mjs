// Explicit offline KiCad review export. Same stored copper and rules as the
// independent DRC CLI; no router, no Gerber, no schematic or approval.
import {mkdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {assemblyReviewTables} from "../site/assembly-review.js";
import {resolveWorkspace} from "../site/draft-workspace.js";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {savedWorkspaceReviewBoard} from "../site/saved-workspace-review.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";

const sha=v=>createHash("sha256").update(v).digest("hex");
try{
  const args=process.argv.slice(2),assembly=args[0]==="--assembly-review";
  if(assembly)args.shift();
  const [cp,wp,out,fp,...extra]=args;
  if(!cp||!wp||!out||extra.length)
    throw Error("Usage: node scripts/workspace-review-export.mjs [--assembly-review] CATALOG.json WORKSPACE.json NEW_DIRECTORY [FOOTPRINTS.json]");
  const base=readJson(cp),doc=readJson(wp),footprints=fp?readJson(fp):undefined;
  const review=savedWorkspaceReviewBoard(base,doc,footprints,importReviewedPart);
  const manifest={
    format:"pcbwb-saved-workspace-review-export",version:1,
    scope:"untrusted-saved-copper-geometry-only",
    workspaceSha256:sha(JSON.stringify(doc)),catalogSha256:sha(JSON.stringify(base)),
    ...(review.registeredCount?{registeredFootprintsSha256:sha(JSON.stringify(footprints))}:{}),
    boardSha256:sha(review.source),rulesSha256:sha(referenceReviewRules),
    routes:review.routes,segments:review.segments,vias:review.vias,
    independentDrcExecuted:false,geometryReviewed:false,orderReady:false
  };
  const files=[
    ["reference.kicad_pcb",review.source],
    ["reference.kicad_dru",referenceReviewRules],

  ];
  if(assembly){
    const {project,catalog}=resolveWorkspace(base,doc,importReviewedPart);
    const revision=sha(JSON.stringify({workspace:doc,catalog}));
    const tables=assemblyReviewTables(project,catalog,revision);
    const reviewFiles=[["REVIEW_ONLY-parts.csv",tables.bom],["REVIEW_ONLY-placement.csv",tables.placement]];
    files.push(...reviewFiles);
    manifest.assemblyReview={revisionSha256:revision,count:tables.count,
      scope:"model-datum-only-not-jlcpcb-cpl",rotationEncoding:"native-footprint-v1",centroidVerified:false,rotationVerified:false,assemblyVerified:false,
      files:Object.fromEntries(reviewFiles.map(([name,data])=>[name,sha(data)]))};
  }
  files.push(["review-manifest.json",JSON.stringify(manifest,null,2)+"\n"]);
  if(files.some(([,data])=>Buffer.byteLength(data)>LIMIT))throw Error("Review export exceeds 4 MiB per file");
  // Never overwrite or recursively delete an existing directory. Manifest last:
  // an interrupted write leaves an incomplete review, not a certified bundle.
  mkdirSync(out);
  for(const [name,data] of files)writeFileSync(join(out,name),data,{encoding:"utf8",flag:"wx"});
  console.log(JSON.stringify(manifest,null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
