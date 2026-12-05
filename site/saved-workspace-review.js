// Reconstruct the *stored* editable copper, never a detached routing proposal.
// No fill engine: refuse zones rather than silently omit them. All outputs
// are untrusted geometry diagnostics, not manufacturing approval.
import {resolveWorkspace,referenceRouteFootprints} from "./draft-workspace.js";
import {routeCopper} from "./route-geometry.js";
import {serializeReferenceBoard} from "./reference-review-board.js";

export function savedWorkspaceReviewGeometry(base,doc,footprints,importer,allowFourLayer=false,zoneFillInput=false){
  if(base?.version!==1||!Array.isArray(base.parts))throw Error("Invalid base catalog");
  const {project,evidence}=resolveWorkspace(base,doc,importer,allowFourLayer);
  if(project.zones?.length&&!(allowFourLayer===true&&zoneFillInput===true))throw Error("Saved workspace DRC does not support copper zones");
  if(!project.components.length||project.components.length>100||project.nets.length>200)
    throw Error("Saved workspace DRC requires 1–100 components and at most 200 nets");
  const {parts,registeredCount}=referenceRouteFootprints(base,project,evidence,footprints);
  const paths=[],expectedViaDrills=[];
  let segments=0,vias=0;
  for(const t of project.routes??[]){
    const copper=routeCopper(project,{parts},t);
    segments+=copper.segments.length;vias+=copper.vias.length;
    if(segments+vias>10000)throw Error("Saved workspace review copper limit exceeded");
    paths.push({net:t.net,...copper});
    expectedViaDrills.push(...copper.vias.map(({x,y,drill})=>({x,y,drill})));
  }
  // Incomplete connectivity is intentional: independent KiCad DRC must
  // report missing connections, not require a complete graph or auto-fill it.
  return {project,parts,paths,registeredCount,routes:paths.length,segments,vias,expectedViaDrills};
}

export function savedWorkspaceReviewBoard(base,doc,footprints,importer,settings){
  const {project,parts,paths,...summary}=savedWorkspaceReviewGeometry(base,doc,footprints,importer);
  return {source:serializeReferenceBoard(project,parts,{paths},settings),...summary};
}
