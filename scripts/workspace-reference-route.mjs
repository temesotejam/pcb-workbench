import {createHash} from "node:crypto";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {planReferenceRoutes} from "./reference-route-plan.js";
try{
  const [cp,wp,fp,...extra]=process.argv.slice(2);
  if(!cp||!wp||extra.length)throw Error("Usage: bun run scripts/workspace-reference-route.mjs CATALOG.json WORKSPACE.json [FOOTPRINTS.json]");
  const base=readJson(cp),doc=readJson(wp),footprints=fp?readJson(fp):undefined;
  if(base?.version!==1||!Array.isArray(base.parts))throw Error("Invalid base catalog");
  const {AutoroutingPipelineSolver}=await import("pcbwb-capacity-autorouter");
  const report=planReferenceRoutes(base,doc,AutoroutingPipelineSolver,footprints);
  const sha=o=>createHash("sha256").update(JSON.stringify(o)).digest("hex");
  const out=JSON.stringify({...report,catalogSha256:sha(base),workspaceSha256:sha(doc),...(report.version===2?{registeredFootprintsSha256:sha(footprints)}:{})},null,2);
  if(Buffer.byteLength(out)>LIMIT)throw Error("Output exceeds 4 MiB");
  console.log(out);
}catch(error){
  console.error("Workspace reference route rejected: "+error.message);
  process.exitCode=1;
}
