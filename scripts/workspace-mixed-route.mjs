import {readFileSync} from "node:fs";
import {readJson} from "./workspace-json.mjs";
import {routePersistentMixedDocument} from "./mixed-route-plan.js";
try{
  const [input,...extra]=process.argv.slice(2);
  if(!input||extra.length)throw Error("Usage: bun run scripts/workspace-mixed-route.mjs INPUT.json > NEW.json");
  const base=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  const {AutoroutingPipelineSolver}=await import("pcbwb-capacity-autorouter");
  const result=routePersistentMixedDocument(base,readJson(input),AutoroutingPipelineSolver);
  const output=JSON.stringify(result);
  if(Buffer.byteLength(output)>2000000)throw Error("Output exceeds 2 MB");
  console.log(output);
}catch(e){console.error(e.message);process.exitCode=1;}
