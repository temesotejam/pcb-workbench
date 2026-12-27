import {parseKicadBoard} from "./imported-kicad-outlines.js";
import {createRoundThtCandidate,createShapedThtCandidate} from "../site/round-tht-reference.js";
export {createRoundThtCandidate,createShapedThtCandidate};
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-6;
const children=(node,key)=>node.filter(e=>Array.isArray(e)&&e[0]===key);
const one=(node,key)=>{const xs=children(node,key);if(xs.length!==1)throw Error("Expected one "+key);return xs[0];};
const atom=s=>typeof s==="string"&&s.startsWith('"')?s.slice(1,-1):s;
const num=s=>typeof s==="string"&&/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(s)?Number(s):NaN;
// Parse actual serialized KiCad module using existing direct-child parser.
export function auditRoundThtModule(text,reference){
  return auditPlatedModule(text,createRoundThtCandidate(reference));
}
export function auditShapedThtModule(text,reference){
  return auditPlatedModule(text,createShapedThtCandidate(reference),true);
}
function auditPlatedModule(text,candidate,shaped=false){
  const report={expected:candidate.pads.length,matched:0,issues:[],platingQualified:false,orderReady:false};
  try{
    if(typeof text!=="string"||text.length>4*1024*1024)throw Error("Module size");
    const root=parseKicadBoard("(kicad_pcb "+text+")"),fp=one(root,"footprint");
    if(root.length!==2||atom(fp[1])!==candidate.moduleName||
       one(fp,"layer").length!==2||atom(one(fp,"layer")[1])!=="F.Cu"||
       one(fp,"attr").length!==2||atom(one(fp,"attr")[1])!=="through_hole")
      throw Error("Module identity or type mismatch");
    if(children(fp,"padstack").length||children(fp,"zone").length||
       children(fp,"fp_poly").length||children(fp,"fp_line").length||children(fp,"fp_arc").length||
       children(fp,"fp_circle").length||children(fp,"fp_rect").length||children(fp,"fp_curve").length)
      throw Error("Unexpected standalone geometry");
    const pads=children(fp,"pad");
    if(pads.length!==candidate.pads.length)throw Error("Pad count mismatch");
    for(const p of candidate.pads){
      const found=pads.filter(a=>atom(a[1])===p.pin);
      if(found.length!==1)throw Error("Pin identity mismatch: "+p.pin);
      const a=found[0],loc=one(a,"at"),size=one(a,"size"),drill=one(a,"drill"),layers=one(a,"layers");
      const angle=loc.length===4?num(loc[3]):0;
      const orthogonal=Number.isFinite(angle)&&near(angle,Math.round(angle/90)*90);
      const swapped=orthogonal&&Math.abs(Math.round(angle/90)%2)===1;
      const w=shaped?p.width:p.diameter,h=shaped?p.height:p.diameter;
      if(atom(a[2])!=="thru_hole"||atom(a[3])!==(shaped?p.shape:"circle")||
         (shaped&&(!orthogonal||["rect_delta","roundrect_rratio","primitives"].some(k=>children(a,k).length)))||
         ![3,4].includes(loc.length)||!near(num(loc[1]),p.x)||!near(num(loc[2]),-p.y)||
         size.length!==3||!near(num(size[1]),shaped&&swapped?h:w)||!near(num(size[2]),shaped&&swapped?w:h)||
         drill.length!==2||!near(num(drill[1]),p.drill)||
         layers.slice(1).map(atom).sort().join(",")!=="*.Cu,*.Mask"||
         ["padstack","zone_layer_connections","net","offset"].some(k=>children(a,k).length)||
         children(a,"remove_unused_layers").length>1||children(a,"remove_unused_layers").some(v=>v.length!==2||atom(v[1])!=="no"))
        throw Error("Copper/drill/layer mismatch: "+p.pin);
      report.matched++;
    }
  }catch(e){report.issues.push(String(e.message??e));}
  return report;
}
