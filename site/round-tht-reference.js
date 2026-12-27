// Standalone nominal plated round through-hole geometry. Deliberately separate
// from SMD workspace evidence: no routing, board admission or order permission.
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const label=v=>typeof v==="string"&&v.length>0&&v.length<=512&&v.trim()===v&&!/[\u0000-\u001f\u007f]/.test(v);
const mm=v=>Number.isFinite(v)&&Math.abs(v)<=100&&Number(v.toFixed(6))===v;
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

/** Explicit standalone shaped plated-pad reference, not admitted by existing
 * board or manufacturing models. Axis-aligned copper, centered round drill. */
export function createShapedThtCandidate(reference){
  if(reference?.format!=="pcbwb-shaped-tht-reference"||reference.version!==1||
     !Array.isArray(reference.pads)||reference.pads.length<2||reference.pads.length>64)
    throw Error("Invalid shaped THT reference");
  const pads=reference.pads.map(p=>{
    if(!exact(p,"drill,height,pin,shape,width,x,y")||
       !["circle","rect","oval"].includes(p.shape)||
       ![p.x,p.y,p.width,p.height,p.drill].every(mm)||
       p.width>10||p.height>10||p.drill<.2||
       Math.min(p.width,p.height)-p.drill<.3-1e-9||
       (p.shape==="circle"&&p.width!==p.height)||
       (p.shape==="oval"&&p.width===p.height))
      throw Error("Invalid shaped plated pad or nominal annular ring");
    return {...p,x:p.x||0,y:p.y||0};
  }).sort((a,b)=>Number(a.pin)-Number(b.pin));
  const legacy=createRoundThtCandidate({...reference,format:"pcbwb-round-tht-reference",
    pads:pads.map(p=>({pin:p.pin,x:p.x,y:p.y,diameter:Math.min(p.width,p.height),drill:p.drill}))});
  for(let i=0;i<pads.length;i++)for(let j=0;j<i;j++){
    const a=pads[i],b=pads[j];
    const dx=Math.max(0,Math.abs(a.x-b.x)-(a.width+b.width)/2);
    const dy=Math.max(0,Math.abs(a.y-b.y)-(a.height+b.height)/2);
    // Conservative bounding-box clearance, not board-level DRC.
    if(Math.hypot(dx,dy)<.2-1e-9)
      throw Error("Shaped plated pad bounding boxes lack nominal separation");
  }
  const moduleName="PCBWB_SHAPED_THT_REVIEW";
  const lines=legacy.moduleText.split("\n").flatMap(line=>
    line.startsWith("  (pad ")?[]:[line.replaceAll(q(legacy.moduleName),q(moduleName))]);
  lines.splice(lines.lastIndexOf(")"),0,...pads.map(p=>'  (pad '+q(p.pin)+' thru_hole '+p.shape+
    ' (at '+f(p.x)+' '+f(-p.y)+') (size '+f(p.width)+' '+f(p.height)+
    ') (drill '+f(p.drill)+') (layers "*.Cu" "*.Mask"))'));
  return {format:"pcbwb-shaped-tht-candidate",version:1,scope:"nominal-shaped-plated-pad-only-review",
    manufacturerPart:reference.manufacturerPart,package:reference.package,pads,moduleName,
    moduleText:lines.join("\n"),sourceAuthenticated:false,geometryReviewed:false,
    platingQualified:false,orderReady:false};
}
