// CLI wrapper; nominal comparison implementation shared with the browser.
import {auditLandPattern} from "../site/part-diagnostics.js";
export {auditLandPattern};
import {readJson} from "./workspace-json.mjs";
import {pathToFileURL} from "node:url";

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [preview,reference,...extra]=process.argv.slice(2);
    if(!preview||!reference||extra.length)throw Error("Usage: node scripts/land-pattern-audit.mjs PREVIEW.json REFERENCE.json");
    console.log(JSON.stringify(auditLandPattern(readJson(preview),readJson(reference)),null,2));
  }catch(e){console.error(e.message);process.exitCode=1}
}
