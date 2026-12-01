// Assemble a detached handoff for the browser, not a design or fabrication input.
import {webcrypto} from "node:crypto";
import {readJson} from "./workspace-json.mjs";
import {resolveWorkspace} from "../site/draft-workspace.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {referenceReviewBundle,inspectReferenceReviewBundle} from "../site/reference-drc-preview.js";

try{
  const [cp,wp,rp,dp,fp,...extra]=process.argv.slice(2);
  if(!cp||!wp||!rp||!dp||extra.length)
    throw Error("Usage: node scripts/workspace-reference-review.mjs CATALOG.json WORKSPACE.json PLAN.json DRC.json|- [FOOTPRINTS.json]");
  const base=readJson(cp),doc=readJson(wp),plan=readJson(rp),drc=dp==="-"?null:readJson(dp),footprints=fp?readJson(fp):undefined;
  if(base?.version!==1||!Array.isArray(base.parts))throw Error("Invalid base catalog");
  resolveWorkspace(base,doc,importReviewedPart);
  if(dp!=="-"&&drc===null)throw Error("Missing DRC report");
  const bundle=referenceReviewBundle(plan,drc);
  await inspectReferenceReviewBundle(base,doc,bundle,webcrypto,footprints);
  // Compact output: same size as validated envelope, no extra trailing newline.
  process.stdout.write(JSON.stringify(bundle));
}catch(e){console.error("Reference review rejected: "+e.message);process.exitCode=1;}
