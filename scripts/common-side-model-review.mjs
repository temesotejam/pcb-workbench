// Explicit frozen common-design manufacturing review. Never overwrite input/output.
import {readJson} from "./workspace-json.mjs";
import {fileURLToPath} from "node:url";
import {commonSideModelReview} from "./detached-model-review.mjs";
import {importReviewedPart} from "../library/reviewed-part-import.js";
try{
  const [input,out,...flags]=process.argv.slice(2);
  if(!input||!out||input.startsWith("--")||out.startsWith("--")||
     flags.some(f=>!["--local-evidence","--parts-review"].includes(f))||new Set(flags).size!==flags.length)
    throw Error("Usage: node scripts/common-side-model-review.mjs INPUT.json NEW_DIRECTORY [--local-evidence] [--parts-review]");
  const local=flags.includes("--local-evidence");
  const base=readJson(fileURLToPath(new URL("../library/catalog.json",import.meta.url)));
  const result=commonSideModelReview(base,readJson(input),out,{...(local?{localImporter:importReviewedPart}:{}),partsReview:flags.includes("--parts-review")});
  console.log(JSON.stringify(result,null,2));
}catch(e){console.error(e.message);process.exitCode=1}
