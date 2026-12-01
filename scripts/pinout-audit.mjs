// CLI wrapper; nominal comparison implementation shared with the browser.
import {auditPinout} from "../site/part-diagnostics.js";
export {auditPinout};
import {readJson} from "./workspace-json.mjs";
import {pathToFileURL} from "node:url";

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [catalogPath,referencePath,...extra]=process.argv.slice(2);
    if(!catalogPath||!referencePath||extra.length)throw Error("Usage: node scripts/pinout-audit.mjs CATALOG.json REFERENCE.json");
    const catalog=readJson(catalogPath),reference=readJson(referencePath);
    if(catalog?.version!==1||!Array.isArray(catalog.parts))throw Error("Invalid catalog");
    const matches=catalog.parts.filter(p=>p?.lcsc===reference?.lcsc);
    if(matches.length!==1)throw Error("Missing or duplicate catalog identity");
    const report=auditPinout(matches[0],reference);
    console.log(JSON.stringify(report,null,2));
    if(!report.allMatch)process.exitCode=2;
  }catch(e){console.error(e.message);process.exitCode=1}
}
