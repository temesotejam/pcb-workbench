// Convert an existing exact-pad CI coupon to the historical workspace envelope.
// Evidence is synthetic historical metadata, not an actual stock observation.
import {readFileSync} from "node:fs";
const read=p=>JSON.parse(readFileSync(p,"utf8"));
const [path,...extra]=process.argv.slice(2);
if(!path||extra.length)throw Error("Expected project JSON");
const project=read(path),catalog=read("dist/catalog.json"),fp=read("dist/footprint-preview.json");
const ids=[...new Set(project.components.map(c=>c.lcsc))].filter(id=>["C65189","C23654"].includes(id));
if(!ids.length)throw Error("Expected qualified coupon");
const evidence=ids.map(id=>{
  const p=catalog.parts.find(p=>p.lcsc===id),pads=fp.parts[id].pads;
  if(!pads?.length)throw Error("Missing exact imported pads");
  const candidate=Object.fromEntries(["lcsc","manufacturer","manufacturerPart","kind","value","package","tier","description","identityChecked","pinCount","pinoutEvidence"].map(k=>[k,p[k]]));
  return {candidate,editableDraft:true,request:{format:"pcbwb-part-review-request",version:1,orderReady:false,reason:"not-registered",
    source:"https://jlcsearch.tscircuit.com/api/search",observedAt:"2026-12-01T04:30:00.000Z",candidate:{lcsc:id,manufacturerPart:p.manufacturerPart,package:p.package,officialUrl:p.officialUrl}},
    preview:{format:"pcbwb-draft-footprint-preview",version:1,lcsc:id,manufacturerPart:p.manufacturerPart,package:p.package,pinCount:p.pinCount,
      source:"exact LCSC footprint resolver",scope:"reference-only",geometryReviewed:false,orderReady:false,pads:[],previewPads:pads}};
});
console.log(JSON.stringify({format:"pcbwb-draft-workspace",version:1,project,evidence}));
