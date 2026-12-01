// CLI wrapper: bind the shared diagnostic to the exact parsed inputs.
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {LIMIT,readJson} from "./workspace-json.mjs";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {inspectWorkspaceParts} from "../site/part-diagnostics.js";

export function auditWorkspaceParts(base,data,references){
  const report=inspectWorkspaceParts(base,data,references,importReviewedPart);
  const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
  return {...report,workspaceSha256:hash(data),baseCatalogSha256:hash(base),referencesSha256:hash(references)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [base,workspace,references,...extra]=process.argv.slice(2);
    if(!base||!workspace||!references||extra.length)
      throw Error("Usage: node scripts/workspace-part-audit.mjs CATALOG.json WORKSPACE.json REFERENCES.json");
    const report=auditWorkspaceParts(readJson(base),readJson(workspace),readJson(references));
    const output=JSON.stringify(report,null,2);
    if(Buffer.byteLength(output)>LIMIT)throw Error("Output exceeds 4 MiB");
    console.log(output);
    if(!report.allNominalMatch)process.exitCode=2;
  }catch(e){console.error("Workspace part audit rejected: "+e.message);process.exitCode=1}
}
