// Read-only combined review of the exact local drafts in a portable workspace.
// A nominal comparison is never a physical qualification or release approval.
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {LIMIT,readJson} from "./workspace-json.mjs";
import {resolveWorkspace} from "../site/draft-workspace.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {auditPinout} from "./pinout-audit.mjs";
import {auditLandPattern} from "./land-pattern-audit.mjs";

export function auditWorkspaceParts(base,data,references){
  if(base?.version!==1||!Array.isArray(base.parts))throw Error("Invalid base catalog");
  const {project,catalog,evidence}=resolveWorkspace(base,data,importReviewedPart);
  if(references?.format!=="pcbwb-independent-part-references"||references.version!==1||
     Object.keys(references).sort().join(",")!=="format,parts,version"||
     !Array.isArray(references.parts)||references.parts.length>16)
    throw Error("Invalid reference bundle");
  const local=new Set(evidence.map(e=>e.candidate.lcsc));
  const byId=new Map();
  for(const r of references.parts){
    if(!r||typeof r!=="object"||Array.isArray(r)||
       Object.keys(r).some(k=>!["lcsc","pinout","landPattern"].includes(k))||
       !local.has(r.lcsc)||byId.has(r.lcsc)||
       (!Object.hasOwn(r,"pinout")&&!Object.hasOwn(r,"landPattern"))||
       (Object.hasOwn(r,"pinout")&&r.pinout?.lcsc!==r.lcsc)||
       (Object.hasOwn(r,"landPattern")&&r.landPattern?.lcsc!==r.lcsc))
      throw Error("Unknown, duplicate or conflicting reference identity");
    byId.set(r.lcsc,r);
  }
  const rows=evidence.map(e=>{
    const lcsc=e.candidate.lcsc, refs=byId.get(lcsc)??{};
    const part=catalog.parts.find(p=>p.lcsc===lcsc);
    const pinout=refs.pinout?auditPinout(part,refs.pinout):null;
    const landPattern=refs.landPattern&&e.preview?auditLandPattern(e.preview,refs.landPattern):null;
    const missing=[];
    if(!refs.pinout)missing.push("pinout-reference");
    if(!refs.landPattern)missing.push("land-pattern-reference");
    if(!e.preview)missing.push("footprint-preview");
    const differences=[];
    if(pinout&&!pinout.allMatch)differences.push("pinout");
    if(landPattern&&!landPattern.withinExampleTolerance)differences.push("nominal-land-pattern");
    return {lcsc,manufacturerPart:part.manufacturerPart,
      usedBy:project.components.filter(c=>c.lcsc===lcsc).map(c=>c.ref),
      status:differences.length?"differences":missing.length?"incomplete":"nominal-match",
      missing,differences,pinout,landPattern,geometryReviewed:false,orderReady:false};
  });
  const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
  return {format:"pcbwb-workspace-part-diagnostic",version:1,
    workspaceSha256:hash(data),baseCatalogSha256:hash(base),referencesSha256:hash(references),
    scope:"local-drafts-nominal-comparisons-only",rows,
    allNominalMatch:rows.length>0&&rows.every(r=>r.status==="nominal-match"),
    sourceAuthenticated:false,geometryReviewed:false,orderReady:false};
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
