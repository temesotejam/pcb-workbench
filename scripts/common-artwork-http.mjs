// Detached hosted edit boundary. Never writes a project or claims DRC.
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {readJson} from "./workspace-json.mjs";
import {applyCommonArtworkPatch} from "./common-artwork-edit.mjs";
import {importReviewedPart} from "../library/reviewed-part-import.js";

export function artworkHttpResponse(catalog,request){
  if(!request||typeof request!=="object"||Array.isArray(request)||
     Object.keys(request).sort().join(",")!=="document,localEvidence,patch"||
     typeof request.localEvidence!=="boolean")
    throw Error("Explicit artwork request and localEvidence boolean required");
  const options=request.localEvidence?{localImporter:importReviewedPart}:{};
  const result=applyCommonArtworkPatch(catalog,request.document,request.patch,options);
  // Preserve the exact JS serialization for cross-language digest verification.
  return {format:"pcbwb-common-artwork-edit-candidate",version:1,
    baseSha256:result.baseSha256,resultSha256:result.resultSha256,
    documentJson:JSON.stringify(result.document),localEvidence:request.localEvidence,
    independentDrcExecuted:false,orderReady:false};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  if(process.argv.length!==3)throw Error("Expected a single request JSON file");
  const catalog=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  console.log(JSON.stringify(artworkHttpResponse(catalog,readJson(process.argv[2]))));
}
