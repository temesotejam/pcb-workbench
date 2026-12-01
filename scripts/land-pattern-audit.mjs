// Diagnostic only: compare numbered nominal top-view land dimensions to a separately supplied reference.
// Neither source authenticity, corner shape, mask/paste, assembly, pin functions nor fabrication are certified.
// Input coordinates use mm, x right, y up; align by translation and proper quarter-turns only.
// 0.05 mm is a comparison threshold, not a manufacturer or fabrication tolerance.
import {readJson} from "./workspace-json.mjs";
import {pathToFileURL} from "node:url";

export function auditLandPattern(preview,reference){
  const fail=msg=>{throw Error("Land pattern audit: "+msg)};
  const finite=n=>Number.isFinite(n)&&Math.abs(n)<=100;
  const positive=n=>finite(n)&&n>0;
  const ortho=a=>Number.isFinite(a)&&Math.abs(a)<=3600&&Math.abs(a/90-Math.round(a/90))<1e-7;
  if(!reference||reference.format!=="pcbwb-land-pattern-reference"||reference.version!==1||
    reference.units!=="mm"||typeof reference.source!=="string"||!/^https:\/\/[^\s]+$/.test(reference.source)||
    typeof reference.drawing!=="string"||!reference.drawing.trim()||!Array.isArray(reference.pads)||
    Object.keys(reference).sort().join(",")!=="drawing,format,lcsc,manufacturerPart,package,pads,source,units,version")
    fail("invalid independent reference");
  const count=reference.pads.length;
  if(count<2||count>16||!/^C[1-9]\d{0,11}$/.test(reference.lcsc)||
    typeof reference.manufacturerPart!=="string"||!reference.manufacturerPart.trim()||
    typeof reference.package!=="string"||!reference.package.trim()||
    !preview||preview.format!=="pcbwb-draft-footprint-preview"||preview.version!==1||
    preview.scope!=="reference-only"||preview.orderReady!==false||preview.geometryReviewed!==false||
    preview.source!=="exact LCSC footprint resolver"||!Array.isArray(preview.pads)||preview.pads.length||
    preview.lcsc!==reference.lcsc||preview.manufacturerPart!==reference.manufacturerPart||
    preview.package!==reference.package||preview.pinCount!==count)fail("identity or preview scope mismatch");
  const ordered=(pads,isPreview)=>{
    if(!Array.isArray(pads)||pads.length!==count)fail("pad count mismatch");
    const map=new Map();
    for(const p of pads){
      if(!p||typeof p.pin!=="string"||!/^[1-9]\d*$/.test(p.pin)||Number(p.pin)>count||map.has(p.pin)||
         !finite(p.x)||!finite(p.y)||!positive(p.width)||!positive(p.height)||!ortho(p.rotation))
        fail("invalid or unsupported pad");
      if(isPreview){
        const shape=p.shape;
        if(!["rect","rotated_rect","pill"].includes(shape)||
           (shape==="pill"&&(!positive(p.radius)||p.radius>Math.min(p.width,p.height)/2+1e-8))||
           Object.keys(p).sort().join(",")!==(shape==="pill"?"height,pin,radius,rotation,shape,width,x,y":"height,pin,rotation,shape,width,x,y"))
          fail("unsupported preview outline");
      }else if(Object.keys(p).sort().join(",")!=="height,pin,rotation,width,x,y")fail("invalid reference pad");
      map.set(p.pin,p);
    }
    const list=Array.from({length:count},(_,i)=>map.get(String(i+1)));
    if(new Set(list.map(p=>p.x+","+p.y)).size!==count)fail("coincident pad centers");
    const x=list.reduce((s,p)=>s+p.x,0)/count,y=list.reduce((s,p)=>s+p.y,0)/count;
    return list.map(p=>({...p,x:p.x-x,y:p.y-y}));
  };
  const a=ordered(preview.previewPads,true),b=ordered(reference.pads,false);
  const rotate=(x,y,k)=>[[x,y],[-y,x],[-x,-y],[y,-x]][k];
  const dims=(p,k)=>{
    const swap=((Math.round(p.rotation/90)+k)%2+2)%2;
    return swap?[p.height,p.width]:[p.width,p.height];
  };
  const candidates=[0,1,2,3].map(k=>{
    const rows=a.map((p,i)=>{
      const q=b[i],[x,y]=rotate(p.x,p.y,k),[w,h]=dims(p,k),[rw,rh]=dims(q,0);
      return {pin:p.pin,centerErrorMm:Math.hypot(x-q.x,y-q.y),
        actualWidthMm:w,actualHeightMm:h,referenceWidthMm:rw,referenceHeightMm:rh,
        widthDeltaMm:w-rw,heightDeltaMm:h-rh};
    });
    return {rotationDegrees:k*90,rows,maxCenterErrorMm:Math.max(...rows.map(r=>r.centerErrorMm)),
      maxDimensionErrorMm:Math.max(...rows.flatMap(r=>[Math.abs(r.widthDeltaMm),Math.abs(r.heightDeltaMm)]))};
  });
  candidates.sort((x,y)=>x.maxCenterErrorMm-y.maxCenterErrorMm||x.maxDimensionErrorMm-y.maxDimensionErrorMm||x.rotationDegrees-y.rotationDegrees);
  const best=candidates[0],comparisonToleranceMm=.05;
  return {format:"pcbwb-land-pattern-diagnostic",version:1,lcsc:reference.lcsc,manufacturerPart:reference.manufacturerPart,
    source:reference.source,drawing:reference.drawing,comparisonToleranceMm,...best,
    withinExampleTolerance:best.maxCenterErrorMm<=comparisonToleranceMm&&best.maxDimensionErrorMm<=comparisonToleranceMm,
    scope:"center-and-axis-dimensions-only",sourceAuthenticated:false,geometryReviewed:false,orderReady:false};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [preview,reference,...extra]=process.argv.slice(2);
    if(!preview||!reference||extra.length)throw Error("Usage: node scripts/land-pattern-audit.mjs PREVIEW.json REFERENCE.json");
    console.log(JSON.stringify(auditLandPattern(readJson(preview),readJson(reference)),null,2));
  }catch(e){console.error(e.message);process.exitCode=1}
}
