// Print a read-only catalog-based electrical advisory for a saved detached board.
import {readJson,LIMIT} from "./workspace-json.mjs";
import {reviewShapedElectricalSnapshot} from "../site/shaped-electrical-review.js";
try{
  const args=process.argv.slice(2);
  if(args.length!==2)throw Error("Usage: node scripts/shaped-electrical-review.mjs DESIGN.json CATALOG.json");
  const report=reviewShapedElectricalSnapshot(readJson(args[0]),readJson(args[1]));
  const out=JSON.stringify(report,null,2)+"\n";
  if(Buffer.byteLength(out,"utf8")>LIMIT)throw Error("Report exceeds 4 MiB");
  process.stdout.write(out);
}catch(e){console.error("Electrical review rejected: "+e.message);process.exitCode=1;}
