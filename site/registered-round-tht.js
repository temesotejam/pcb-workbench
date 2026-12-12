// Explicit nominal REVIEW ONLY geometries; JST drawing specifies holes, not copper diameter.
// The model datum is the midpoint of the pin row, viewed from the mounting side.
import {createRoundThtCandidate} from "./round-tht-reference.js";
const entries=Object.freeze({C158012:Object.freeze({part:"B2B-XH-A(LF)(SN)",count:2,drill:1}),
  C144395:Object.freeze({part:"B4B-XH-A(LF)(SN)",count:4,drill:.9})});
export function registeredRoundThtReference(lcsc){
  if(typeof lcsc!=="string"||!Object.hasOwn(entries,lcsc))throw Error("Unknown registered round THT reference");
  const {part,count,drill}=entries[lcsc];
  const reference={format:"pcbwb-round-tht-reference",version:1,units:"mm",
    manufacturerPart:part,package:"Plugin,P=2.5mm",
    source:"https://www.jst.com/wp-content/uploads/2025/06/eXH.pdf",
    drawing:"JST XH pp. 2/5: top entry without boss, 2.5 mm pitch; nominal finished hole per circuit count; 1.8 mm round copper is a PCBWB review choice, not a JST dimension",
    datum:"Mounting-side view as p. 2, row midpoint, X right Y up, pin 1 rightmost; no body or assembly datum",
    pads:Array.from({length:count},(_,i)=>({pin:String(i+1),x:((count-1)/2-i)*2.5,y:0,diameter:1.8,drill}))};
  createRoundThtCandidate(reference);
  return reference;
}
// Explicit unconnected placement, preserving existing nets and copper. Caller validates entire board.
export function addRegisteredRoundTht(doc,lcsc,ref,x,y){
  if(typeof ref!=="string"||!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(ref)||doc.components.some(c=>c.ref===ref))throw Error("部品番号が不正または重複しています");
  if(!Number.isFinite(x)||!Number.isFinite(y)||doc.components.length>=64)throw Error("配置座標または部品数が不正です");
  const reference=registeredRoundThtReference(lcsc),next=JSON.parse(JSON.stringify(doc));
  next.components.push({ref,reference,pcb:{x,y,rotation:0}});
  return next;
}

// Display-only adapter for the ordinary editor. Never feed this projection
// into routing, clearance, workspace hashes or manufacturing admission.
export function ordinaryDisplayFootprint(part,footprint){
  if(part?.assembly!=="tht")return footprint;
  if(part.kind!=="connector"||part.designOnly!==true||part.manufacturer!=="JST")return undefined;
  let reference;
  try{reference=registeredRoundThtReference(part.lcsc)}catch{return undefined}
  if(part.manufacturerPart!==reference.manufacturerPart||part.package!==reference.package||
     part.pinCount!==reference.pads.length)return undefined;
  return {pads:[],roundThtReview:true,previewPads:reference.pads.map(p=>({
    pin:p.pin,x:p.x,y:p.y,shape:"circle",rotation:0,radius:p.diameter/2,drill:p.drill
  }))};
}
export function ordinaryDisplayFootprints(catalog,footprints){
  const tht=catalog.parts.filter(p=>p.assembly==="tht");
  if(!tht.length)return footprints;
  const parts={...footprints?.parts};
  for(const part of tht)parts[part.lcsc]=ordinaryDisplayFootprint(part,undefined);
  return {...footprints,parts};
}
