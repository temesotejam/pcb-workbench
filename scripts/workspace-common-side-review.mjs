// Read-only preview or explicit edit to stdout; never overwrite source.
import {readFileSync} from "node:fs";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {openCommonSideAwareReviewDocument,editCommonSideAwareReviewDocument} from "../site/common-side-aware-review.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
try{
  const args=process.argv.slice(2),local=args.at(-1)==="--local-evidence";
  if(local)args.pop();
  const [mode,input,edit,...extra]=args;
  if(!input||extra.length||!((mode==="preview"&&edit===undefined)||(mode==="edit"&&edit)))
    throw Error("Usage: node scripts/workspace-common-side-review.mjs preview INPUT.json [--local-evidence] | edit INPUT.json EDIT.json [--local-evidence]");
  const base=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  const options=local?{localImporter:importReviewedPart}:{};
  const result=mode==="preview"?openCommonSideAwareReviewDocument(base,readJson(input),options).report:
    editCommonSideAwareReviewDocument(base,readJson(input),readJson(edit),options).document;
  const output=JSON.stringify(result,null,2)+"\n";
  if(Buffer.byteLength(output)>LIMIT)throw Error("Output exceeds 4 MiB");
  process.stdout.write(output);
}catch(e){console.error(e.message);process.exitCode=1;}
