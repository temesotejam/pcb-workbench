import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
export {buildRoundThtReviewBoard};
import {readJson,LIMIT} from "./workspace-json.mjs";
import {pathToFileURL} from "node:url";
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const [path,...extra]=process.argv.slice(2);
  const mixed=extra.length===1&&extra[0]==="--four-layer-mixed-sides";
  const shaped=extra.length===1&&extra[0]==="--shaped-review-only";
  if(!path||(extra.length&&!mixed&&!shaped))throw Error("Usage: node scripts/round-tht-review-board.mjs INPUT.json [--four-layer-mixed-sides|--shaped-review-only]");
  const options=shaped?{allowFourLayer:true,allowVias:true,editingOnly:true,allowShapedPlated:true,includeShapedReviewBoard:true,includePreview:true,includeRouteIdentity:true}:
    mixed?{allowFourLayer:true,allowMixedSides:true,allowVias:true,includePreview:true}:{};
  const output=JSON.stringify(buildRoundThtReviewBoard(readJson(path),options),null,2);
  if(Buffer.byteLength(output)>LIMIT)throw Error("Report exceeds 4 MiB");
  console.log(output);
}catch(e){console.error(e.message);process.exitCode=1;}
