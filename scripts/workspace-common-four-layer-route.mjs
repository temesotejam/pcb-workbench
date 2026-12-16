import {readFileSync} from "node:fs";
import {readJson} from "./workspace-json.mjs";
import {routeCommonFourLayerDocument} from "./common-four-layer-route-plan.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
try{
  const [input,flag,...extra]=process.argv.slice(2);
  if(!input||extra.length||(flag!==undefined&&flag!=="--local-evidence"))
    throw Error("Usage: bun run scripts/workspace-common-four-layer-route.mjs INPUT.json [--local-evidence] > NEW.json");
  const base=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  const {AutoroutingPipelineSolver}=await import("pcbwb-capacity-autorouter");
  const result=routeCommonFourLayerDocument(base,readJson(input),AutoroutingPipelineSolver,
    flag?{localImporter:importReviewedPart}:{});
  const output=JSON.stringify(result);
  if(Buffer.byteLength(output)>2000000)throw Error("Output exceeds 2 MB");
  console.log(output);
}catch(e){console.error(e.message);process.exitCode=1;}
