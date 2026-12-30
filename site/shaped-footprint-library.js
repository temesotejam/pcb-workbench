// Explicit reference library (session or opt-in snapshot). Reuse standalone geometry validators; no supplier or manufacturing claims.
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

// Only this namespaced key is written, never a board or a manufacturing approval.
export const FOOTPRINT_LIBRARY_KEY="pcbwb.shaped-footprint-library.v1";
const FORMAT="pcbwb-footprint-reference-library";
export function encodeFootprintLibrary(references){
  const checked=appendFootprintReferences([],references);
  const raw=JSON.stringify({format:FORMAT,version:1,references:checked});
  if(new TextEncoder().encode(raw).length>LIMIT)throw Error("Reference snapshot exceeds 2 MB");
  return raw;
}
export function decodeFootprintLibrary(raw){
  if(typeof raw!=="string"||raw.length>LIMIT||new TextEncoder().encode(raw).length>LIMIT)
    throw Error("Missing or oversized reference snapshot");
  const data=JSON.parse(raw);
  if(!data||Object.keys(data).sort().join(",")!=="format,references,version"||data.format!==FORMAT||data.version!==1)
    throw Error("Unsupported reference snapshot");
  return appendFootprintReferences([],data.references);
}
