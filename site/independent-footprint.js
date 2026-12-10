// Explicitly supplied independent geometry; never used for production admission.
const keys=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const label=v=>typeof v==="string"&&v.length>0&&v.length<=512&&v.trim()===v&&!/[\u0000-\u001f\u007f]/.test(v);
const number=v=>Number.isFinite(v)&&Math.abs(v)<=100&&Number(v.toFixed(6))===v;
function fail(message){throw Error("Independent footprint candidate: "+message);}
function normalizePads(pads){
  if(!Array.isArray(pads)||pads.length<2||pads.length>64)fail("unsupported pad count");
  const pins=new Set(),centers=new Set();
  return pads.map(p=>{
    if(!p||!["rect","rotated_rect","pill"].includes(p.shape)||
       !keys(p,p.shape==="pill"?"height,pin,radius,rotation,shape,width,x,y":"height,pin,rotation,shape,width,x,y")||
       typeof p.pin!=="string"||!/^[1-9]\d?$/.test(p.pin)||Number(p.pin)>pads.length||pins.has(p.pin)||
       ![p.x,p.y,p.width,p.height].every(number)||p.width<.000001||p.height<.000001||
       !Number.isFinite(p.rotation)||Math.abs(p.rotation)>3600||Number(p.rotation.toFixed(6))!==p.rotation||
       (p.shape==="pill"&&(!number(p.radius)||p.radius<.000001||p.radius>Math.min(p.width,p.height)/2)))
      fail("invalid or unsupported explicit pad");
    const center=p.x+","+p.y;
    if(centers.has(center))fail("coincident pad centers");
    centers.add(center);pins.add(p.pin);
    const rotation=Number((((p.rotation%360)+360)%360).toFixed(6))%360;
    return {pin:p.pin,x:p.x||0,y:p.y||0,width:p.width,height:p.height,
      rotation,shape:p.shape==="pill"?"pill":"rect",...(p.shape==="pill"?{radius:p.radius}:{})};
  }).sort((a,b)=>Number(a.pin)-Number(b.pin));
}
export function createIndependentFootprintCandidate(reference,preview){
  if(!keys(reference,"datum,drawing,format,lcsc,manufacturerPart,package,pads,source,units,version")||
     reference.format!=="pcbwb-exact-footprint-reference"||reference.version!==1||reference.units!=="mm"||
     typeof reference.lcsc!=="string"||!/^C[1-9]\d{0,11}$/.test(reference.lcsc)||
     ![reference.manufacturerPart,reference.package,reference.drawing,reference.datum,reference.source].every(label)||
     !/^https:\/\/[^\s]+$/.test(reference.source))
    fail("explicit source, drawing, datum and exact pad reference required");
  const pads=normalizePads(reference.pads);
  let comparison=null;
  if(preview!==undefined){
    if(!preview||preview.format!=="pcbwb-draft-footprint-preview"||preview.version!==1||
       preview.scope!=="reference-only"||preview.orderReady!==false||preview.geometryReviewed!==false||
       preview.source!=="exact LCSC footprint resolver"||!Array.isArray(preview.pads)||preview.pads.length||
       !["lcsc","manufacturerPart","package"].every(k=>preview[k]===reference[k])||preview.pinCount!==pads.length)
      fail("preview identity or scope mismatch");
    const actual=normalizePads(preview.previewPads);
    if(actual.length!==pads.length)fail("preview pad count mismatch");
    const differences=pads.flatMap((p,i)=>{
      const a=actual[i];
      const fields=[...new Set([...Object.keys(p),...Object.keys(a)])].filter(k=>p[k]!==a[k]);
      return fields.length?[{pin:p.pin,fields}]:[];
    });
    comparison={exactGeometryMatch:differences.length===0,differences,
      scope:"numeric-pad-datum-no-alignment",physicalDatumAuthenticated:false};
  }
  const name="PCBWB_REVIEW_"+reference.lcsc;
  const q=s=>JSON.stringify(s);
  const f=n=>Number(n.toFixed(9)).toString();
  const source=[
    "(footprint "+q(name)+" (version 20240108) (generator pcbwb_review)",
    '  (layer "F.Cu") (attr smd)',
    "  (descr "+q("REVIEW ONLY; "+reference.source+"; "+reference.drawing+"; datum: "+reference.datum)+")",
    '  (fp_text reference "REF**" (at 0 0) (layer "F.Fab") hide (effects (font (size 1 1) (thickness 0.15))))',
    '  (fp_text value '+q(name)+' (at 0 0) (layer "F.Fab") hide (effects (font (size 1 1) (thickness 0.15))))',
    ...pads.map(p=>{
      const rounded=p.shape==="pill",shape=rounded?"roundrect":"rect";
      const ratio=rounded?f(p.radius/Math.min(p.width,p.height)):null;
      if(rounded&&Number(ratio)<=0)fail("roundrect ratio below serialization resolution");
      return "  (pad "+q(p.pin)+" smd "+shape+" (at "+f(p.x)+" "+f(-p.y)+" "+f(p.rotation)+") (size "+f(p.width)+" "+f(p.height)+') (layers "F.Cu" "F.Paste" "F.Mask")'+(rounded?" (roundrect_rratio "+ratio+")":"")+")";
    }),")",""
  ].join("\n");
  return {format:"pcbwb-independent-footprint-candidate",version:1,
    lcsc:reference.lcsc,manufacturerPart:reference.manufacturerPart,package:reference.package,
    source:reference.source,drawing:reference.drawing,datum:reference.datum,units:"mm",pads,
    moduleName:name,moduleText:source,comparison,scope:"smd-copper-pad-only-review",
    sourceAuthenticated:false,geometryReviewed:false,maskPasteReviewed:false,orderReady:false};
}

// Explicit review-only change of coordinate convention, not a fitted alignment.
// Rotate the entire numbered pad geometry about the original datum. The
// original source and drawing remain intact; the derived datum is recorded.
export function reorientIndependentFootprintReference(reference,rotationDeg){
  const c=createIndependentFootprintCandidate(reference);
  if(![0,90,180,270].includes(rotationDeg))fail("explicit quarter-turn required");
  const turn=(x,y)=>rotationDeg===0?[x,y]:rotationDeg===90?[-y,x]:
    rotationDeg===180?[-x,-y]:[y,-x];
  const derived={...reference,datum:reference.datum+
    "; explicit +Y-up CCW "+rotationDeg+" degree rotation about original datum (review only; not authenticated)",
    pads:c.pads.map(p=>{
      const [x,y]=turn(p.x,p.y);
      return {...p,x:x||0,y:y||0,rotation:Number(((p.rotation+rotationDeg)%360).toFixed(6))%360};
    })};
  createIndependentFootprintCandidate(derived);
  return derived;
}
