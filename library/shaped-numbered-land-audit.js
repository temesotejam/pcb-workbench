// Shared browser/CLI read-only comparison of independently supplied numbered copper lands.
import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
import {auditNativeIndependentOutlines} from "../scripts/imported-kicad-outlines.js";

export function auditShapedNumberedLands(model,board,references){
  if(model?.format!=="pcbwb-detached-round-tht-board"||![1,2].includes(model.version)||
     !Array.isArray(model.components)||!model.components.length||model.components.length>64||
     typeof board!=="string"||board.length>32*1024*1024||
     !Array.isArray(references)||!references.length||references.length>100)
    throw Error("Invalid shaped land audit inputs");
  const byId=new Map();
  for(const reference of references){
    const c=createIndependentFootprintCandidate(reference);
    if(byId.has(c.lcsc))throw Error("Duplicate independent supplier reference");
    byId.set(c.lcsc,c);
  }
  const seen=new Set(),entries=[],unreviewed=[];
  for(const {ref,reference:r,pcb} of model.components){
    if(typeof ref!=="string"||!ref||seen.has(ref)||!r)throw Error("Invalid component identity");
    seen.add(ref);
    const c=r.format==="pcbwb-exact-footprint-reference"?byId.get(r.lcsc):null;
    if(!c){unreviewed.push(ref);continue;}
    if(c.manufacturerPart!==r.manufacturerPart||c.package!==r.package)
      throw Error("Independent part identity mismatch: "+ref);
    entries.push({ref,placement:pcb,candidate:c});
  }
  if(!entries.length)throw Error("No independently selected SMD instances");
  const comparison=auditNativeIndependentOutlines(board,entries);
  return {format:"pcbwb-shaped-numbered-land-audit",version:1,...comparison,
    selectedComponents:entries.length,totalComponents:model.components.length,
    unreviewedComponents:unreviewed,allComponentsReviewed:unreviewed.length===0,
    referenceSources:entries.map(({ref,candidate:c})=>({ref,lcsc:c.lcsc,source:c.source,drawing:c.drawing,datum:c.datum})),
    sourceAuthenticated:false,centroidVerified:false,assemblyVerified:false,orderReady:false};
}

// Evidence digests are computed by the caller from the exact verified archive
// members and the separate reference file, never from a reformatted object.
export function boundShapedNumberedLands(model,board,references,binding){
  const keys=["designSha256","boardSha256","manifestSha256","referencesSha256"];
  if(keys.some(k=>typeof binding?.[k]!=="string"||!/^[a-f0-9]{64}$/.test(binding[k])))
    throw Error("Invalid shaped land evidence binding");
  return {...auditShapedNumberedLands(model,board,references),
    ...Object.fromEntries(keys.map(k=>[k,binding[k]])),archiveAuthenticated:false};
}
