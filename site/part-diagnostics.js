// Shared, read-only nominal diagnostics. No source authentication or manufacturing admission.
import {documentedPinFunctions} from "./pin-functions.js";
import {resolveWorkspace,validateDraftPreview,INDEPENDENT_PREVIEW_SOURCE} from "./draft-workspace.js";
import {designPartSpec,canDraftRoute} from "./project-model.js";
import {roundedContactLowerBound} from "./rounded-contact.js";
import {possibleForeignPadContacts} from "./terminal-isolation.js";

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

export function auditPinout(part,reference){
  const fail=m=>{throw Error("Pinout audit: "+m)};
  const text=s=>typeof s==="string"&&s.length>0&&s.length<=200&&s.trim()===s;
  if(!reference||Object.keys(reference).sort().join(",")!=="format,lcsc,manufacturer,manufacturerPart,package,pins,reference,source,version"||
     reference.format!=="pcbwb-pinout-reference"||reference.version!==1||
     !text(reference.source)||!/^https:\/\/[^\s]+$/.test(reference.source)||!text(reference.reference)||
     !/^C[1-9]\d{0,11}$/.test(reference.lcsc)||!["manufacturer","manufacturerPart","package"].every(k=>text(reference[k]))||
     !part||!["lcsc","manufacturer","manufacturerPart","package"].every(k=>part[k]===reference[k]))
    fail("invalid reference or identity mismatch");
  const count=part.pinCount;
  if(!Number.isInteger(count)||count<3||count>16)fail("unsupported pin count");
  const numbers=Array.from({length:count},(_,i)=>String(i+1));
  const pins=reference.pins;
  if(!pins||typeof pins!=="object"||Array.isArray(pins)||Object.keys(pins).length!==count||
    !numbers.every(n=>Object.hasOwn(pins,n)&&typeof pins[n]==="string"&&/^[A-Za-z][A-Za-z0-9_]{0,11}$/.test(pins[n])))
    fail("incomplete or invalid reference pins");
  const actual=documentedPinFunctions(part);
  if(!actual)fail("missing documented pin functions");
  const rows=numbers.map(pin=>({pin,actual:actual[pin],expected:pins[pin],matches:actual[pin]===pins[pin]}));
  return {format:"pcbwb-pinout-diagnostic",version:1,lcsc:part.lcsc,manufacturerPart:part.manufacturerPart,
    source:reference.source,reference:reference.reference,rows,matchedCount:rows.filter(r=>r.matches).length,
    allMatch:rows.every(r=>r.matches),scope:"exact-nominal-pin-labels-only",sourceAuthenticated:false,
    geometryReviewed:false,orderReady:false};
}

// Lower bound for rectangular minimum contact areas under independent bounded X/Y offsets.
// The land reference establishes the shared datum; this is not a solderability criterion.
export function auditTerminalContact(preview,landReference,reference){
  const fail=m=>{throw Error("Terminal contact audit: "+m)};
  const alignment=auditLandPattern(preview,landReference);
  if(alignment.maxCenterErrorMm>alignment.comparisonToleranceMm)fail("land datum mismatch");
  const finite=n=>Number.isFinite(n)&&Math.abs(n)<=100;
  if(!reference||Object.keys(reference).sort().join(",")!=="drawing,format,lcsc,manufacturerPart,package,source,terminals,units,version"||
    reference.format!=="pcbwb-terminal-contact-reference"||![1,2].includes(reference.version)||reference.units!=="mm"||
    !["lcsc","manufacturerPart","package"].every(k=>reference[k]===landReference[k])||
    typeof reference.source!=="string"||!/^https:\/\/[^\s]+$/.test(reference.source)||
    typeof reference.drawing!=="string"||!reference.drawing.trim()||
    !Array.isArray(reference.terminals)||reference.terminals.length!==preview.pinCount)fail("invalid terminal reference");
  // v2 explicitly supplies outer bounds sharing the minimum rectangle datum and offsets.
  const outer=reference.version===2;
  const byPin=new Map();
  for(const t of reference.terminals){
    if(!t||Object.keys(t).sort().join(",")!==(outer?"height,maxHeight,maxWidth,pin,uncertaintyX,uncertaintyY,width,x,y":"height,pin,uncertaintyX,uncertaintyY,width,x,y")||
      !landReference.pads.some(p=>p.pin===t.pin)||byPin.has(t.pin)||
      !["x","y","width","height","uncertaintyX","uncertaintyY"].every(k=>finite(t[k]))||
      t.width<=0||t.height<=0||t.uncertaintyX<0||t.uncertaintyY<0||
      (outer&&(!finite(t.maxWidth)||!finite(t.maxHeight)||t.maxWidth<t.width||t.maxHeight<t.height)))fail("invalid terminal rectangle");
    byPin.set(t.pin,t);
  }
  const centroid=ps=>["x","y"].map(k=>ps.reduce((s,p)=>s+p[k],0)/ps.length);
  const [ax,ay]=centroid(preview.previewPads),[bx,by]=centroid(landReference.pads);
  const k=alignment.rotationDegrees/90;

  const aligned=preview.previewPads.map(p=>{
    const dx=p.x-ax,dy=p.y-ay;
    const [x,y]=[[dx,dy],[-dy,dx],[-dx,-dy],[dy,-dx]][k];
    const swap=((Math.round(p.rotation/90)+k)%2+2)%2;
    const [w,h]=swap?[p.height,p.width]:[p.width,p.height];
    return {pin:p.pin,x,y,width:w,height:h,radius:p.shape==="pill"?p.radius:0};
  });
  const rows=aligned.map(p=>{
    const t=byPin.get(p.pin);
    const area=roundedContactLowerBound(p.width,p.height,p.radius,t.width,t.height,p.x-(t.x-bx),p.y-(t.y-by),t.uncertaintyX,t.uncertaintyY);
    return {pin:p.pin,minimumContactAreaLowerBoundMm2:area};
  });
  const isolation=outer?{scope:"asserted-outer-terminal-vs-copper-bounding-box-only",
    possibleContacts:possibleForeignPadContacts(aligned,reference.terminals.map(t=>({...t,x:t.x-bx,y:t.y-by})))}:null;
  return {format:"pcbwb-terminal-contact-diagnostic",version:1,lcsc:reference.lcsc,
    source:reference.source,drawing:reference.drawing,rows,
    minimumContactAreaLowerBoundMm2:Math.min(...rows.map(p=>p.minimumContactAreaLowerBoundMm2)),
    allPositive:rows.every(p=>p.minimumContactAreaLowerBoundMm2>0),isolation,
    scope:"rectangular-minimum-contact-lower-bound-only",sourceAuthenticated:false,geometryReviewed:false,orderReady:false};
}

// Diagnostic-only adapter for catalog parts which are not yet editable.
// Do not mutate or promote the published geometry; absent data stays incomplete.
function registeredPreview(part,footprints){
  const e=footprints?.parts?.[part.lcsc];
  if(!e||footprints.version!==1||!e.previewPads)return null;
  if(e.source!=="exact LCSC footprint resolver"||e.geometryReviewed!==false||
     !Array.isArray(e.pads)||e.pads.length)throw Error("Invalid registered reference footprint");
  return validateDraftPreview({format:"pcbwb-draft-footprint-preview",version:1,
    lcsc:part.lcsc,manufacturerPart:part.manufacturerPart,package:part.package,pinCount:part.pinCount,
    source:e.source,scope:"reference-only",orderReady:false,geometryReviewed:false,pads:[],previewPads:e.previewPads},part);
}
export function inspectWorkspaceParts(base,data,references,importer,footprints){
  if(base?.version!==1||!Array.isArray(base.parts))throw Error("Invalid base catalog");
  const {project,catalog,evidence}=resolveWorkspace(base,data,importer);
  if(references?.format!=="pcbwb-independent-part-references"||references.version!==1||
     Object.keys(references).sort().join(",")!=="format,parts,version"||
     !Array.isArray(references.parts)||references.parts.length>16)
    throw Error("Invalid reference bundle");
  const local=new Set(evidence.map(e=>e.candidate.lcsc));
  // Include every placed eligible registered preview-only part, even when its
  // independent reference is missing. Never report a partial audit as complete.
  const registered=new Map();
  for(const c of project.components){
    if(local.has(c.lcsc))continue;
    const part=base.parts.find(p=>p.lcsc===c.lcsc);
    if(designPartSpec(part)?.designOnly&&!canDraftRoute(part)&&part.assembly==="smd"&&
       part.footprint==="jlcpcb:"+part.lcsc&&documentedPinFunctions(part))registered.set(c.lcsc,part);
  }
  const byId=new Map();
  for(const r of references.parts){
    if(!r||typeof r!=="object"||Array.isArray(r)||
       Object.keys(r).some(k=>!["lcsc","pinout","landPattern","terminalContact"].includes(k))||
       (!local.has(r.lcsc)&&!registered.has(r.lcsc))||byId.has(r.lcsc)||
       (!Object.hasOwn(r,"pinout")&&!Object.hasOwn(r,"landPattern"))||
       (Object.hasOwn(r,"pinout")&&r.pinout?.lcsc!==r.lcsc)||
       (Object.hasOwn(r,"landPattern")&&r.landPattern?.lcsc!==r.lcsc)||
       (Object.hasOwn(r,"terminalContact")&&(!r.landPattern||r.terminalContact?.lcsc!==r.lcsc)))
      throw Error("Unknown, duplicate or conflicting reference identity");
    byId.set(r.lcsc,r);
  }
  const selected=[...evidence,...Array.from(registered.keys()).map(id=>{
    const part=registered.get(id);
    return {candidate:part,preview:registeredPreview(part,footprints)};
  })];
  const rows=selected.map(e=>{
    const lcsc=e.candidate.lcsc, refs=byId.get(lcsc)??{};
    const part=catalog.parts.find(p=>p.lcsc===lcsc);
    const pinout=refs.pinout?auditPinout(part,refs.pinout):null;
    const independent=e.preview?.source===INDEPENDENT_PREVIEW_SOURCE;
    // Do not treat selected manufacturer geometry as a supplier observation,
    // or claim independent confirmation by comparing it to its own source.
    const landPattern=!independent&&refs.landPattern&&e.preview?auditLandPattern(e.preview,refs.landPattern):null;
    const terminalContact=!independent&&refs.terminalContact&&e.preview?auditTerminalContact(e.preview,refs.landPattern,refs.terminalContact):null;
    const missing=[];
    if(!refs.pinout)missing.push("pinout-reference");
    if(!refs.landPattern)missing.push("land-pattern-reference");
    if(!e.preview)missing.push("footprint-preview");
    if(independent)missing.push("independent-geometry-qualification");
    const differences=[];
    // A saved registered opt-in uses frozen geometry, not the current catalog.
    // Compare exact pad identity/shape/datum separately from the nominal audit,
    // whose alignment deliberately removes translation and quarter-turn rotation.
    let snapshotComparison=null;
    if(e.registeredDraft===true&&!independent){
      const current=registeredPreview(part,footprints);
      if(!current){
        snapshotComparison="unavailable";
        missing.push("current-registered-footprint");
      }else{
        const canonical=pads=>JSON.stringify(pads.slice().sort((a,b)=>Number(a.pin)-Number(b.pin)).map(p=>
          [p.pin,p.x,p.y,p.shape,p.rotation,p.width??null,p.height??null,p.radius??null]));
        snapshotComparison=canonical(e.preview.previewPads)===canonical(current.previewPads)?"identical":"different";
        if(snapshotComparison==="different")differences.push("registered-footprint-changed");
      }
    }
    if(terminalContact&&!terminalContact.allPositive)differences.push("terminal-contact-not-established");
    if(terminalContact?.isolation?.possibleContacts.length)differences.push("foreign-pad-contact-possible");
    if(pinout&&!pinout.allMatch)differences.push("pinout");
    if(landPattern&&!landPattern.withinExampleTolerance)differences.push("nominal-land-pattern");
    return {lcsc,manufacturerPart:part.manufacturerPart,
      usedBy:project.components.filter(c=>c.lcsc===lcsc).map(c=>c.ref),
      status:differences.length?"differences":missing.length?"incomplete":"nominal-match",
      missing,differences,pinout,landPattern,terminalContact,
      geometrySource:independent?"independent-review":e.registeredDraft===true?"frozen-registered":local.has(lcsc)?"local-evidence":"published-registered",
      snapshotComparison,geometryReviewed:false,orderReady:false};
  });
  return {format:"pcbwb-workspace-part-diagnostic",version:1,
    scope:selected.length>evidence.length?"local-and-registered-drafts-nominal-comparisons-only":"local-drafts-nominal-comparisons-only",rows,
    allNominalMatch:rows.length>0&&rows.every(r=>r.status==="nominal-match"),
    sourceAuthenticated:false,geometryReviewed:false,orderReady:false};
}
