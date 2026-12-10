import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {createHash} from "node:crypto";
try{
  const [path,previewPath,...extra]=process.argv.slice(2);
  if(!path||extra.length)throw Error("Usage: node scripts/independent-footprint.mjs EXACT_REFERENCE.json [PREVIEW.json]");
  const reference=readJson(path),preview=previewPath?readJson(previewPath):undefined;
  const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const candidate=createIndependentFootprintCandidate(reference,preview);
  const output=JSON.stringify({...candidate,referenceSha256:hash(reference),
    ...(preview===undefined?{}:{previewSha256:hash(preview)})},null,2);
  if(Buffer.byteLength(output)>LIMIT)throw Error("Candidate exceeds 4 MiB");
  console.log(output);
  if(candidate.comparison&&!candidate.comparison.exactGeometryMatch)process.exitCode=2;
}catch(e){console.error(e.message);process.exitCode=1;}
