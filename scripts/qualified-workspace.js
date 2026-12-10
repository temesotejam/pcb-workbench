// Admit an old portable workspace only into the existing, explicitly qualified
// manufacturing candidate path. Local evidence never adds a catalog entry.
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {validateDraftPreview,INDEPENDENT_PREVIEW_SOURCE} from "../site/draft-workspace.js";
import {documentedPinFunctions,qualifiedManualDraftPart} from "../site/pin-functions.js";
import {completePinPads} from "../site/footprint-preview.js";
import {validateProject,designPartSpec} from "../site/project-model.js";
import {requireCompleteManualRoutes} from "./manual-route-export.js";

export async function qualifiedWorkspaceProject(catalog,doc,resolvePads){
  const fail=m=>{throw Error("Qualified workspace: "+m)};
  if(catalog?.version!==1||!Array.isArray(catalog.parts)||
     doc?.format!=="pcbwb-draft-workspace"||doc.version!==1||
     Object.keys(doc).sort().join(",")!=="evidence,format,project,version"||
     !Array.isArray(doc.evidence)||doc.evidence.length<1||doc.evidence.length>16)
    fail("invalid workspace");
  if(new TextEncoder().encode(JSON.stringify(doc.evidence)).length>512*1024)fail("evidence limit");
  const p=validateProject(doc.project,catalog);
  if(!p.components.length||!p.nets.length||p.nets.some(n=>n.pins.length<2)||!p.routes?.length||p.zones?.length)fail("complete explicit routes without zones required");
  requireCompleteManualRoutes(p);
  const seen=new Set(),checks=[];
  for(const item of doc.evidence){
    if(!item||Object.keys(item).sort().join(",")!=="candidate,editableDraft,preview,request"||item.editableDraft!==true)
      fail("explicit editable reference evidence required");
    const id=item.candidate?.lcsc;
    if(seen.has(id))fail("duplicate evidence");
    seen.add(id);
    const registered=catalog.parts.filter(part=>part.lcsc===id);
    if(registered.length!==1||!qualifiedManualDraftPart(registered[0]))fail("no qualified registered candidate: "+id);
    const part=registered[0];
    const derived=importReviewedPart({version:1,parts:[]},item.request,item.candidate).parts[0];
    if(!["lcsc","manufacturer","manufacturerPart","package","kind","pinCount","value"].every(k=>part[k]===derived[k])||
       JSON.stringify(documentedPinFunctions(part))!==JSON.stringify(documentedPinFunctions(derived)))
      fail("registered identity or pinout mismatch: "+id);
    if(item.preview?.source===INDEPENDENT_PREVIEW_SOURCE)fail("independent reference is review-only");
    validateDraftPreview(item.preview,derived);
    if(!p.components.some(c=>c.lcsc===id))fail("unused evidence: "+id);
    checks.push({id,part,preview:item.preview});
  }
  // Validate all evidence before any network lookup. Compare exact pin-numbered
  // geometry in the original datum; no translation, rotation or repair.
  const canonical=pads=>JSON.stringify(pads.slice().sort((a,b)=>Number(a.pin)-Number(b.pin)).map(p=>
    [p.pin,p.x,p.y,p.shape,p.rotation,p.width??null,p.height??null,p.radius??null]));
  for(const {id,part,preview} of checks){
    const pads=await resolvePads(id,part.pinCount);
    if(!completePinPads(pads,designPartSpec(part).pins)||
       canonical(pads)!==canonical(preview.previewPads))
      fail("live footprint differs from saved geometry: "+id);
  }
  return structuredClone(p);
}
