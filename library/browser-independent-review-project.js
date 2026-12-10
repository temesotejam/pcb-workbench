// Offline browser ZIP. Unlike the CLI export, neither KiCad nor DRC has run.
import {zipSync,strToU8} from "fflate";
import {independentReviewProjectInput,localLibraryTable} from "../site/independent-review-project.js";
import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
import {referenceReviewRules} from "../site/reference-review-board.js";

export async function browserIndependentReviewZip(base,doc,footprints,importer){
  const {board,references,covered,uncovered}=independentReviewProjectInput(base,doc,footprints,importer);
  const files={
    "reference.kicad_pcb":board,
    "reference.kicad_pro":"{}\n",
    "reference.kicad_dru":referenceReviewRules,
    "fp-lib-table":localLibraryTable,
    "references.json":JSON.stringify(references,null,2)+"\n",
    "DO_NOT_ORDER.txt":"UNVERIFIED REVIEW ONLY. KiCad round-trip and DRC not executed. No source, assembly, mask or paste qualification. Do not order.\n"
  };
  for(const ref of references){
    const module=createIndependentFootprintCandidate(ref);
    files["library/PCBWB_Review.pretty/"+module.moduleName+".kicad_mod"]=module.moduleText;
  }
  const bytes=Object.fromEntries(Object.entries(files).map(([name,content])=>[name,strToU8(content)]));
  if(Object.values(bytes).reduce((n,v)=>n+v.byteLength,0)>8*1024*1024)throw Error("Review project exceeds 8 MiB");
  const sha=async v=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
  const manifest={format:"pcbwb-browser-independent-review-project",version:1,scope:"unverified-portable-review-only",
    workspaceSha256:await sha(strToU8(JSON.stringify(doc))),
    catalogSha256:await sha(strToU8(JSON.stringify(base))),
    footprintsSha256:footprints===undefined?null:await sha(strToU8(JSON.stringify(footprints))),
    covered,uncovered,files:Object.fromEntries(await Promise.all(Object.entries(bytes).map(async ([name,v])=>[name,await sha(v)]))),
    independentDrcExecuted:false,kicadRoundtripVerified:false,sourceAuthenticated:false,geometryReviewed:false,maskPasteReviewed:false,orderReady:false};
  bytes["manifest.json"]=strToU8(JSON.stringify(manifest,null,2)+"\n");
  return {bytes:zipSync(bytes,{level:6}),manifest};
}
