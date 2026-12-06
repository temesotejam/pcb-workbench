// Output a new detached schema-v2 candidate to stdout; never overwrite input.
import {readJson,LIMIT} from "./workspace-json.mjs";
import {routeDetachedFourLayer} from "./native-four-layer-router.js";
try{
  const [cp,wp,fp,...extra]=process.argv.slice(2);
  if(!cp||!wp||!fp||extra.length)throw Error("Usage: bun run scripts/workspace-detached-four-layer-route.mjs CATALOG.json PROJECT.json FOOTPRINTS.json");
  const {AutoroutingPipelineSolver}=await import("pcbwb-capacity-autorouter");
  const result=routeDetachedFourLayer(readJson(cp),readJson(wp),readJson(fp),AutoroutingPipelineSolver);
  const out=JSON.stringify(result.project,null,2);
  if(Buffer.byteLength(out)>LIMIT)throw Error("Output exceeds 4 MiB");
  console.log(out);
}catch(error){console.error("Detached four-layer route rejected: "+error.message);process.exitCode=1;}
