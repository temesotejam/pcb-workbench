// Exchange registered-part logical connectivity between AI/CLI and browser.
// stdout is a new JSON document; no input is modified and no release is granted.
import {readJson,LIMIT} from "./workspace-json.mjs";
import {exportDetachedLogicalNetlist} from "../site/project-model.js";
import {importDetachedLogicalNetlist,detachedSideGeometry} from "../site/detached-side-migration.js";

try {
  const [mode,cp,source,fp,...extra]=process.argv.slice(2);
  if(!["import","export"].includes(mode)||!cp||!source||!fp||extra.length)
    throw Error("Usage: node scripts/workspace-detached-logical.mjs import|export CATALOG.json INPUT.json FOOTPRINTS.json");
  const catalog=readJson(cp),input=readJson(source),footprints=readJson(fp);
  if(catalog?.version!==1||!Array.isArray(catalog.parts))throw Error("Invalid base catalog");
  if(footprints?.version!==1||!footprints.parts||typeof footprints.parts!=="object"||Array.isArray(footprints.parts))
    throw Error("Invalid footprint snapshot");
  let result;
  if(mode==="import")result=importDetachedLogicalNetlist(input,catalog,footprints);
  else {
    detachedSideGeometry(input,catalog,footprints);
    result=exportDetachedLogicalNetlist(input,catalog);
  }
  const out=JSON.stringify(result,null,2)+"\n";
  if(Buffer.byteLength(out,"utf8")>LIMIT)throw Error("Output exceeds 4 MiB");
  process.stdout.write(out);
}catch(error){
  console.error("Detached logical exchange rejected: "+error.message);
  process.exitCode=1;
}
