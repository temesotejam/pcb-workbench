// Reconstruct saved workspace copper and compare selected registered part instances.
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
import {savedWorkspaceReviewGeometry} from "../site/saved-workspace-review.js";
import {serializeReferenceBoard} from "../site/reference-review-board.js";
import {designPartSpec} from "../site/project-model.js";
import {auditNativeIndependentOutlines} from "./imported-kicad-outlines.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
const sha=v=>createHash("sha256").update(v).digest("hex");
export function auditWorkspaceIndependentCopper(base,doc,footprints,references){
  if(!Array.isArray(references)||!references.length||references.length>16)throw Error("Expected 1–16 independent references");
  const candidates=references.map(r=>createIndependentFootprintCandidate(r));
  const map=new Map(candidates.map(c=>[c.lcsc,c]));
  if(map.size!==candidates.length)throw Error("Duplicate independent identity");
  const {project,parts,paths}=savedWorkspaceReviewGeometry(base,doc,footprints,importReviewedPart);
  const entries=[],uncovered=[];
  for(const component of project.components){
    const c=map.get(component.lcsc);
    if(!c){uncovered.push({ref:component.ref,lcsc:component.lcsc});continue;}
    const registered=base.parts.filter(p=>p.lcsc===c.lcsc);
    if(registered.length!==1||registered[0].manufacturerPart!==c.manufacturerPart||
       registered[0].package!==c.package||designPartSpec(registered[0])?.pins.length!==c.pads.length)
      throw Error("Registered part identity mismatch "+c.lcsc);
    entries.push({ref:component.ref,placement:component.pcb,candidate:c});
  }
  if(!entries.length)throw Error("No placed parts covered by independent references");
  const board=serializeReferenceBoard(project,parts,{paths});
  if(Buffer.byteLength(board)>LIMIT)throw Error("Board exceeds review limit");
  const audit=auditNativeIndependentOutlines(board,entries);
  return {...audit,format:"pcbwb-workspace-independent-copper-audit",version:1,
    workspaceSha256:sha(JSON.stringify(doc)),catalogSha256:sha(JSON.stringify(base)),
    referencesSha256:sha(JSON.stringify(references)),footprintsSha256:footprints===undefined?null:sha(JSON.stringify(footprints)),
    boardSha256:sha(board),uncovered,allComponentsCovered:uncovered.length===0,
    sourceAuthenticated:false,geometryReviewed:false,maskPasteReviewed:false,independentDrcExecuted:false,orderReady:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const [cp,wp,rp,fp,...extra]=process.argv.slice(2);
  if(!cp||!wp||!rp||extra.length)throw Error("Usage: node scripts/workspace-independent-copper-audit.mjs CATALOG.json WORKSPACE.json REFERENCES.json [FOOTPRINTS.json]");
  const report=auditWorkspaceIndependentCopper(readJson(cp),readJson(wp),fp?readJson(fp):undefined,readJson(rp));
  console.log(JSON.stringify(report,null,2));
  if(!report.allSelectedMatch)process.exitCode=2;
}catch(e){console.error(e.message);process.exitCode=1;}
