// Standalone nominal plated round through-hole geometry. Deliberately separate
// from SMD workspace evidence: no routing, board admission or order permission.
import {parseKicadBoard} from "./imported-kicad-outlines.js";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const label=v=>typeof v==="string"&&v.length>0&&v.length<=512&&v.trim()===v&&!/[\u0000-\u001f\u007f]/.test(v);
const mm=v=>Number.isFinite(v)&&Math.abs(v)<=100&&Number(v.toFixed(6))===v;
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-6;
const f=n=>String(n||0),q=JSON.stringify;
export function createRoundThtCandidate(reference){
  if(!exact(reference,"datum,drawing,format,manufacturerPart,package,pads,source,units,version")||
     reference.format!=="pcbwb-round-tht-reference"||reference.version!==1||reference.units!=="mm"||
     ![reference.manufacturerPart,reference.package,reference.source,reference.drawing,reference.datum].every(label)||
     !/^https:\/\/[^\s]+$/.test(reference.source)||!Array.isArray(reference.pads)||
     reference.pads.length<2||reference.pads.length>64)
    throw Error("Invalid explicit round THT reference");
  const pins=new Set(),pads=[];
  for(const p of reference.pads){
    if(!exact(p,"diameter,drill,pin,x,y")||typeof p.pin!=="string"||!/^[1-9]\d?$/.test(p.pin)||
       Number(p.pin)>reference.pads.length||pins.has(p.pin)||![p.x,p.y,p.diameter,p.drill].every(mm)||
       p.drill<.2||p.diameter>10||p.diameter-p.drill<.3-1e-9)
      throw Error("Invalid round plated pad or nominal annular ring");
    if(pads.some(a=>Math.hypot(a.x-p.x,a.y-p.y)<(a.diameter+p.diameter)/2+.2-1e-9))
      throw Error("Round plated pads overlap or lack nominal separation");
    pins.add(p.pin);pads.push({...p,x:p.x||0,y:p.y||0});
  }
  pads.sort((a,b)=>Number(a.pin)-Number(b.pin));
  const moduleName="PCBWB_ROUND_THT_REVIEW";
  const moduleText=[
    '(footprint '+q(moduleName)+' (version 20240108) (generator pcbwb_review)',
    '  (layer "F.Cu") (attr through_hole)',
    '  (descr '+q("REVIEW ONLY; "+reference.source+"; "+reference.drawing+"; datum: "+reference.datum)+')',
    '  (fp_text reference "REF**" (at 0 0) (layer "F.Fab") hide (effects (font (size 1 1) (thickness 0.15))))',
    '  (fp_text value '+q(moduleName)+' (at 0 0) (layer "F.Fab") hide (effects (font (size 1 1) (thickness 0.15))))',
    ...pads.map(p=>'  (pad '+q(p.pin)+' thru_hole circle (at '+f(p.x)+' '+f(-p.y)+') (size '+f(p.diameter)+' '+f(p.diameter)+') (drill '+f(p.drill)+') (layers "*.Cu" "*.Mask"))'),
    ')',''].join("\n");
  return {format:"pcbwb-round-tht-candidate",version:1,scope:"nominal-round-plated-pad-only-review",
    manufacturerPart:reference.manufacturerPart,package:reference.package,pads,moduleName,moduleText,
    sourceAuthenticated:false,geometryReviewed:false,platingQualified:false,orderReady:false};
}
const children=(node,key)=>node.filter(e=>Array.isArray(e)&&e[0]===key);
const one=(node,key)=>{const xs=children(node,key);if(xs.length!==1)throw Error("Expected one "+key);return xs[0];};
const atom=s=>typeof s==="string"&&s.startsWith('"')?s.slice(1,-1):s;
const num=s=>typeof s==="string"&&/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(s)?Number(s):NaN;
// Parse actual serialized KiCad module using existing direct-child parser.
export function auditRoundThtModule(text,reference){
  const candidate=createRoundThtCandidate(reference);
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
      if(atom(a[2])!=="thru_hole"||atom(a[3])!=="circle"||
         ![3,4].includes(loc.length)||!near(num(loc[1]),p.x)||!near(num(loc[2]),-p.y)||
         size.length!==3||!near(num(size[1]),p.diameter)||!near(num(size[2]),p.diameter)||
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
