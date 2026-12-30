// Output a new editable candidate without overwriting the source document.
import {readJson,LIMIT} from "./workspace-json.mjs";
import {appendShapedCircuitBlock} from "../site/shaped-circuit-block.js";
try{
  if(process.argv.length!==4)throw Error("Usage: node scripts/shaped-circuit-block.mjs DESIGN.json BLOCK.json");
  const next=appendShapedCircuitBlock(readJson(process.argv[2]),readJson(process.argv[3]));
  const out=JSON.stringify(next,null,2);
  if(Buffer.byteLength(out)>LIMIT)throw Error("Candidate exceeds 4 MiB");
  console.log(out);
}catch(e){console.error(e.message);process.exitCode=1;}
