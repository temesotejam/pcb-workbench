// Output an editable draft only; never overwrite the input or authorize fabrication.
import {webcrypto} from "node:crypto";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {adoptWorkspaceRoutePlan} from "../site/reference-route-preview.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";

try{
  const [cp,wp,rp,fp,...extra]=process.argv.slice(2);
  if(!cp||!wp||!rp||extra.length)
    throw Error("Usage: node scripts/workspace-adopt-route.mjs CATALOG.json WORKSPACE.json PLAN.json [FOOTPRINTS.json]");
  const base=readJson(cp),project=readJson(wp),plan=readJson(rp),footprints=fp?readJson(fp):undefined;
  if(base?.version!==1||!Array.isArray(base.parts))throw Error("Invalid base catalog");
  const next=await adoptWorkspaceRoutePlan(base,project,plan,webcrypto,footprints,importReviewedPart);
  const out=JSON.stringify(next);
  if(Buffer.byteLength(out)>LIMIT)throw Error("Output exceeds 4 MiB");
  process.stdout.write(out);
}catch(error){console.error("Draft route adoption rejected: "+error.message);process.exitCode=1;}
