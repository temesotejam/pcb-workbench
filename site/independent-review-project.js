// Shared portable review board input. No KiCad execution or manufacturing approval.
import {resolveWorkspace,INDEPENDENT_PREVIEW_SOURCE} from "./draft-workspace.js";
import {savedWorkspaceReviewGeometry} from "./saved-workspace-review.js";
import {serializeReferenceBoard} from "./reference-review-board.js";
import {createIndependentFootprintCandidate} from "./independent-footprint.js";
export const localLibraryTable='(fp_lib_table (version 7) (lib (name "PCBWB_Review") (type "KiCad") (uri "${KIPRJMOD}/library/PCBWB_Review.pretty") (options "") (descr "Independent reference review only")))\n';

export function independentReviewProjectInput(base,doc,footprints,importer){
  const {project,evidence}=resolveWorkspace(base,doc,importer);
  const references=evidence.filter(e=>e.preview?.source===INDEPENDENT_PREVIEW_SOURCE&&
    project.components.some(c=>c.lcsc===e.candidate.lcsc)).map(e=>e.preview.independentReference);
  if(!references.length)throw Error("No placed independent reference geometry");
  const libraryIds=new Map(references.map(r=>[r.lcsc,"PCBWB_Review:"+createIndependentFootprintCandidate(r).moduleName]));
  const {parts,paths}=savedWorkspaceReviewGeometry(base,doc,footprints,importer);
  const board=serializeReferenceBoard(project,parts,{paths},undefined,2,libraryIds);
  if(new TextEncoder().encode(board).byteLength>4*1024*1024)throw Error("Board exceeds review limit");
  return {board,references,covered:project.components.filter(c=>libraryIds.has(c.lcsc)).map(c=>({ref:c.ref,lcsc:c.lcsc})),
    uncovered:project.components.filter(c=>!libraryIds.has(c.lcsc)).map(c=>({ref:c.ref,lcsc:c.lcsc}))};
}
