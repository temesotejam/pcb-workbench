// Explicit-reference review library; not a registered manufacturing library.
import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
import {verifyIndependentFootprint} from "./verify-independent-footprint.mjs";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {mkdirSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";

const sha=value=>createHash("sha256").update(value).digest("hex");
const libraryName="PCBWB_Review.pretty";
export function buildReviewLibrary(references,output,verify=verifyIndependentFootprint){
  if(!Array.isArray(references)||references.length<1||references.length>16)
    throw Error("Expected 1–16 exact footprint references");
  const candidates=references.map(r=>createIndependentFootprintCandidate(r));
  if(new Set(candidates.map(c=>c.moduleName)).size!==candidates.length)
    throw Error("Duplicate LCSC identity");
  // All inputs validated before invoking KiCad; no output until every part passes.
  const entries=candidates.map((c,i)=>{
    const report=verify(references[i]);
    if(report.format!=="pcbwb-independent-footprint-roundtrip"||report.version!==1||
       report.lcsc!==c.lcsc||report.manufacturerPart!==c.manufacturerPart||
       report.moduleName!==c.moduleName||!/^10\./.test(report.kicadVersion)||
       report.referenceSha256!==sha(JSON.stringify(references[i]))||
       report.candidateSha256!==sha(c.moduleText)||
       typeof report.upgradedModuleText!=="string"||
       report.upgradedSha256!==sha(report.upgradedModuleText)||
       report.parity?.expected!==c.pads.length||report.parity?.matched!==c.pads.length||
       !Array.isArray(report.parity?.issues)||report.parity.issues.length||
       report.orderReady!==false||report.sourceAuthenticated!==false||
       report.geometryReviewed!==false||report.maskPasteReviewed!==false)
      throw Error("Incomplete round-trip report for "+c.lcsc);
    const {upgradedModuleText,...metadata}=report;
    return {file:c.moduleName+".kicad_mod",text:upgradedModuleText,
      metadata:{...metadata,package:c.package,source:c.source,drawing:c.drawing,datum:c.datum}};
  });
  const manifest={format:"pcbwb-independent-review-library",version:1,library:libraryName,
    parts:entries.map(e=>({file:e.file,...e.metadata})),
    scope:"review-only-smd-copper-roundtrip",sourceAuthenticated:false,
    geometryReviewed:false,maskPasteReviewed:false,orderReady:false};
  const manifestText=JSON.stringify(manifest,null,2)+"\n";
  if(Buffer.byteLength(manifestText)>LIMIT)throw Error("Manifest exceeds limit");
  // Exclusive root creation: never overwrite an existing library or design.
  mkdirSync(output);
  try{
    const library=join(output,libraryName);
    mkdirSync(library);
    for(const e of entries)writeFileSync(join(library,e.file),e.text,{flag:"wx"});
    // The manifest is written last and identifies the exact module bytes.
    writeFileSync(join(output,"manifest.json"),manifestText,{flag:"wx"});
  }catch(e){rmSync(output,{recursive:true,force:true});throw e;}
  return manifest;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const [input,output,...extra]=process.argv.slice(2);
  if(!input||!output||extra.length)throw Error("Usage: node scripts/independent-review-library.mjs REFERENCES.json NEW_OUTPUT_DIRECTORY");
  console.log(JSON.stringify(buildReviewLibrary(readJson(input),output),null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
