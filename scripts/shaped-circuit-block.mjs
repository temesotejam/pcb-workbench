// Output a new editable candidate without overwriting the source document.
import {readJson,LIMIT} from "./workspace-json.mjs";
import {appendShapedCircuitBlock,replaceShapedCircuitBlock} from "../site/shaped-circuit-block.js";
try{
  const args=process.argv.slice(2),replace=args[0]==="--replace";
  if(replace)args.shift();
  if(args.length!==2)throw Error("Usage: node scripts/shaped-circuit-block.mjs [--replace] DESIGN.json BLOCK.json");
  const next=(replace?replaceShapedCircuitBlock:appendShapedCircuitBlock)(readJson(args[0]),readJson(args[1]));
  const out=JSON.stringify(next,null,2);
  if(Buffer.byteLength(out)>LIMIT)throw Error("Candidate exceeds 4 MiB");
  console.log(out);
}catch(e){console.error(e.message);process.exitCode=1;}
