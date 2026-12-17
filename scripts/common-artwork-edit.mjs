// External AI/human edit entry point. A detached candidate, never an in-place write.
import {readFileSync,writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {readJson} from "./workspace-json.mjs";
import {batchCommonZonedSilkEditorDocument,openCommonZonedSilkEditorDocument} from "../site/common-silk-review.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";

export function artworkSnapshotSha256(document){
  return createHash("sha256").update(JSON.stringify(document),"utf8").digest("hex");
}
export function applyCommonArtworkPatch(catalog,source,patch,options={}){
  if(!patch||typeof patch!=="object"||Array.isArray(patch)||
     Object.keys(patch).sort().join(",")!=="baseSha256,edits,version"||
     patch.version!==1||typeof patch.baseSha256!=="string"||
     !/^[a-f0-9]{64}$/.test(patch.baseSha256))
    throw Error("Invalid artwork patch envelope");
  if(artworkSnapshotSha256(source)!==patch.baseSha256)
    throw Error("Stale artwork snapshot; reload before editing");
  // The common batch engine validates every operation on a detached copy.
  const next=batchCommonZonedSilkEditorDocument(catalog,source,patch.edits,options);
  return {document:next.document,baseSha256:patch.baseSha256,
    resultSha256:artworkSnapshotSha256(next.document),independentDrcExecuted:false,orderReady:false};
}
export function runArtworkCli(args){
  const [mode,input,...rest]=args;
  const localEvidence=rest.at(-1)==="--local-evidence";
  if(localEvidence)rest.pop();
  if(!input||!((mode==="snapshot"&&rest.length===0)||(mode==="apply"&&rest.length===2)))
    throw Error("Usage: node scripts/common-artwork-edit.mjs snapshot INPUT.json [--local-evidence] | apply INPUT.json PATCH.json NEW.json [--local-evidence]");
  const source=readJson(input);
  const catalog=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
  const options=localEvidence?{localImporter:importReviewedPart}:{};
  if(mode==="snapshot"){
    openCommonZonedSilkEditorDocument(catalog,source,options);
    return {baseSha256:artworkSnapshotSha256(source),schemaVersion:source.project.schemaVersion,orderReady:false};
  }
  const [patchPath,output]=rest;
  const result=applyCommonArtworkPatch(catalog,source,readJson(patchPath),options);
  // Exclusive create refuses existing files, including the input or patch.
  writeFileSync(output,JSON.stringify(result.document,null,2)+"\n",{flag:"wx"});
  const {document,...summary}=result;
  return summary;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  console.log(JSON.stringify(runArtworkCli(process.argv.slice(2)),null,2));
