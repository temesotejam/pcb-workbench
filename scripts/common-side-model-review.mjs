// Explicit frozen common-design manufacturing review. Never overwrite input/output.
import {readJson} from "./workspace-json.mjs";
import {fileURLToPath} from "node:url";
import {commonSideModelReview} from "./detached-model-review.mjs";
import {importReviewedPart} from "../library/reviewed-part-import.js";
try{
  const args=process.argv.slice(2),local=args.at(-1)==="--local-evidence";
  if(local)args.pop();
  const [input,out,...extra]=args;
  if(!input||!out||extra.length)throw Error("Usage: node scripts/common-side-model-review.mjs INPUT.json NEW_DIRECTORY [--local-evidence]");
  const base=readJson(fileURLToPath(new URL("../library/catalog.json",import.meta.url)));
  const result=commonSideModelReview(base,readJson(input),out,local?{localImporter:importReviewedPart}:{});
  console.log(JSON.stringify(result,null,2));
}catch(e){console.error(e.message);process.exitCode=1}
