// Print an editable candidate to stdout; never overwrite the input project.
import {readJson,LIMIT} from "./workspace-json.mjs";
import {placeConnectedReviewComponent} from "../site/shaped-connected-component.js";
try{
  if(process.argv.length!==4)throw Error("Usage: node scripts/shaped-connected-component.mjs DESIGN.json REQUEST.json");
  const next=placeConnectedReviewComponent(readJson(process.argv[2]),readJson(process.argv[3]));
  const out=JSON.stringify(next,null,2);
  if(Buffer.byteLength(out)>LIMIT)throw Error("Candidate exceeds 4 MiB");
  console.log(out);
}catch(e){console.error(e.message);process.exitCode=1;}
