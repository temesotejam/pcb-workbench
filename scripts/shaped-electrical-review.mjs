// Print a read-only catalog-based electrical advisory for a saved detached board.
import {readJson} from "./workspace-json.mjs";
import {encodeShapedElectricalSnapshot} from "../site/shaped-electrical-review.js";
try{
  const args=process.argv.slice(2);
  if(args.length!==2)throw Error("Usage: node scripts/shaped-electrical-review.mjs DESIGN.json CATALOG.json");
  const {text}=encodeShapedElectricalSnapshot(readJson(args[0]),readJson(args[1]));
  process.stdout.write(text);
}catch(e){console.error("Electrical review rejected: "+e.message);process.exitCode=1;}
