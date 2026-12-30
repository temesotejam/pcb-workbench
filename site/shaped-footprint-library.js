// Session-only reference library. Reuse standalone geometry validators; no supplier or manufacturing claims.
import {createRoundThtCandidate,createShapedThtCandidate} from "./round-tht-reference.js";
import {createIndependentFootprintCandidate} from "./independent-footprint.js";
const LIMIT=2000000, COUNT=64;
export function appendFootprintReferences(existing,incoming){
  if(!Array.isArray(existing)||!Array.isArray(incoming)||!incoming.length||existing.length+incoming.length>COUNT)
    throw Error("Reference library limit (64 entries)");
  const all=[...existing,...incoming];
  if(new TextEncoder().encode(JSON.stringify(all)).length>LIMIT)throw Error("Reference library exceeds 2 MB");
  for(const ref of all){
    if(ref?.format==="pcbwb-round-tht-reference")createRoundThtCandidate(ref);
    else if(ref?.format==="pcbwb-shaped-tht-reference")createShapedThtCandidate(ref);
    else if(ref?.format==="pcbwb-exact-footprint-reference")createIndependentFootprintCandidate(ref);
    else throw Error("Unsupported standalone reference");
  }
  // Keep distinct evidence/geometry even when the manufacturer part matches.
  // Do not silently replace an existing entry. Exact duplicates are harmless.
  const unique=new Map(all.map(ref=>[JSON.stringify(ref),ref]));
  return structuredClone([...unique.values()]);
}
