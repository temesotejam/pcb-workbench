// Native version-2 project: copper destination is stored at each through-via.
// Deliberately separate opt-in from every legacy fabrication consumer.
import {createProject,validateProject,applyEdit,applyTransaction} from "./project-model.js";
import {savedWorkspaceReviewGeometry} from "./saved-workspace-review.js";
import {serializeReferenceBoard} from "./reference-review-board.js";

export function createFourLayerProject(name,width,height){
  const p=createProject(name,width,height);
  return {...p,schemaVersion:2,board:{...p.board,copperLayerCount:4}};
}
export function upgradeFourLayerProject(project,catalog){
  validateProject(project,catalog);
  const p=JSON.parse(JSON.stringify(project));
  p.schemaVersion=2;p.board.copperLayerCount=4;
  for(const r of p.routes??[]){
    let layer="top";
    for(const pt of r.waypoints)if(pt.via){
      layer=layer==="top"?"bottom":"top";pt.via.toLayer=layer;
    }
  }
  return validateProject(p,catalog,true);
}
function requireNative(p){if(p?.schemaVersion!==2||p.board?.copperLayerCount!==4)throw Error("Native four-layer project required")}
export function editFourLayerProject(p,edit,catalog){
  requireNative(p);return applyEdit(p,edit,catalog,true);
}
export function transactFourLayerProject(p,transaction,catalog){
  requireNative(p);return applyTransaction(p,transaction,catalog,true);
}
export function nativeFourLayerReview(base,doc,footprints,importer){
  requireNative(doc?.format==="pcbwb-draft-workspace"?doc.project:doc);
  const g=savedWorkspaceReviewGeometry(base,doc,footprints,importer,true);
  const innerSegments=g.paths.reduce((n,p)=>n+p.segments.filter(s=>s.layer==="inner1"||s.layer==="inner2").length,0);
  return {...g,innerSegments,source:serializeReferenceBoard(g.project,g.parts,g,undefined,4)};
}

// Explicit input for the isolated KiCad zone-fill CLI; never a plot-ready board.
export function nativeFourLayerZoneInput(base,doc,footprints,importer){
  requireNative(doc?.format==="pcbwb-draft-workspace"?doc.project:doc);
  const g=savedWorkspaceReviewGeometry(base,doc,footprints,importer,true,true);
  if(!g.project.zones?.length)throw Error("Zone-fill input requires at least one zone");
  return {...g,source:serializeReferenceBoard(g.project,g.parts,g,undefined,4),zones:g.project.zones};
}
