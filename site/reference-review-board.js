// Standalone review geometry only: no project edits, no schematic, no fabrication.
import {padPoint,pcbPlacementSide,placedPadGeometry} from "./footprint-preview.js";
import {routeCopper} from "./route-geometry.js";

export const referenceReviewRules = `(version 1)
(rule "Reference copper clearance" (constraint clearance (min 0.22mm)))
(rule "Reference edge clearance" (constraint edge_clearance (min 0.5mm)))
(rule "Reference track width" (constraint track_width (min 0.2mm)))
`;

// Explicit experiment parameters, never inferred fabrication settings.
export function normalizeReferenceMaskPaste(settings){
  if(settings===undefined)return undefined;
  if(!settings||typeof settings!=="object"||Array.isArray(settings)||
    Object.keys(settings).sort().join(",")!=="maskExpansionMm,pasteExpansionMm")
    throw Error("Expected maskExpansionMm and pasteExpansionMm only");
  const {maskExpansionMm,pasteExpansionMm}=settings;
  const valid=v=>typeof v==="number"&&Number.isFinite(v)&&Math.round(v*1000)/1000===v;
  if(!valid(maskExpansionMm)||maskExpansionMm<0||maskExpansionMm>.25||
    !valid(pasteExpansionMm)||Math.abs(pasteExpansionMm)>.25)
    throw Error("Reference mask expansion 0–0.25 mm and paste expansion ±0.25 mm, at 1 µm resolution");
  return {maskExpansionMm:maskExpansionMm||0,pasteExpansionMm:pasteExpansionMm||0};
}

// Caller must first resolve the workspace and validate the revision-bound report.
// KiCad uses +Y down and positive angles counterclockwise. Preserve the
// footprint angle, local pad offsets, and board-absolute pad angle. KiCad 10
// parses pad (at x y angle) with SetFPRelativePosition and SetOrientation.
export function serializeReferenceBoard(project,parts,report,settings,copperLayerCount=2,reviewLibraryIds=undefined){
  return serializeBoard(project,parts,report,settings,copperLayerCount,false,reviewLibraryIds);
}

// Experimental detached geometry only. Never used by production/workspace export.
// Recompute paths from the same physical endpoints; never accept a detached report.
export function serializeSideAwareReferenceBoard(project,parts){
  if(project.schemaVersion!==2||project.board.copperLayerCount!==4||project.zones?.length)
    throw Error("Side-aware reference requires a zone-free four-layer model");
  // The detached path bypasses workspace validation; do not allow a route
  // to assign a pad to a foreign net or silently overwrite duplicate owners.
  const owners=new Map(),refs=new Set(),nets=new Set(),routeIds=new Set();
  const key=p=>JSON.stringify([p.ref,p.pin]);
  for(const c of project.components){
    if(refs.has(c.ref))throw Error("Duplicate side-aware component");
    refs.add(c.ref);
  }
  for(const n of project.nets){
    if(nets.has(n.name))throw Error("Duplicate side-aware net");
    nets.add(n.name);
    for(const p of n.pins){
      const c=project.components.find(c=>c.ref===p.ref);
      if(!c||!parts[c.lcsc]?.pads?.some(k=>k.pin===p.pin)||owners.has(key(p)))
        throw Error("Invalid or duplicate side-aware net endpoint");
      owners.set(key(p),n.name);
    }
  }
  const paths=(project.routes??[]).map(t=>{
    if(!t.id||routeIds.has(t.id)||!nets.has(t.net)||key(t.from)===key(t.to)||
       owners.get(key(t.from))!==t.net||owners.get(key(t.to))!==t.net||
       !Number.isFinite(t.width)||t.width<.05||t.width>5)
      throw Error("Invalid side-aware route identity, net or width");
    routeIds.add(t.id);
    return {net:t.net,...routeCopper(project,{parts},t,{allowBottom:true})};
  });
  return serializeBoard(project,parts,{paths},undefined,4,true);
}

// Detached review only; workspace/native serializers never opt in.
export function serializeDetachedRoundThtBoard(project,parts,report,thtIds,{fourLayer=false,sideAware=false,allowShapedPlated=false,objectIdentities}={}){
  if(!(thtIds instanceof Set)||!thtIds.size||[...thtIds].some(id=>!project.components.some(c=>c.lcsc===id)))
    throw Error("Missing explicit plated pad identities");
  if(fourLayer===true&&(project.schemaVersion!==2||project.board.copperLayerCount!==4))
    throw Error("Explicit four-layer plated review stack required");
  if(fourLayer!==true&&(project.schemaVersion!==1||project.board.copperLayerCount!==undefined))
    throw Error("Explicit two-layer plated review stack required");
  if(sideAware===true&&fourLayer!==true)throw Error("Explicit four-layer mixed side-aware review required");
  if(objectIdentities!==undefined&&(!allowShapedPlated||!Array.isArray(objectIdentities)||objectIdentities.length))
    throw Error("Expected empty explicit shaped object identity collector");
  return serializeBoard(project,parts,report,undefined,fourLayer===true?4:2,sideAware===true,undefined,thtIds,allowShapedPlated===true,objectIdentities);
}
function serializeBoard(project,parts,report,settings,copperLayerCount,allowBottom,reviewLibraryIds,thtIds,allowShapedPlated=false,objectIdentities){
  if(reviewLibraryIds!==undefined&&(!(reviewLibraryIds instanceof Map)||[...reviewLibraryIds].some(([id,name])=>!/^C[1-9]\d{0,11}$/.test(id)||name!=="PCBWB_Review:PCBWB_REVIEW_"+id||!project.components.some(c=>c.lcsc===id))))
    throw Error("Invalid review library identity mapping");
  if(![2,4].includes(copperLayerCount))throw Error("Unsupported review copper stack");
  const copperNames=copperLayerCount===4?{top:"F.Cu",inner1:"In1.Cu",inner2:"In2.Cu",bottom:"B.Cu"}:{top:"F.Cu",bottom:"B.Cu"};
  const copperName=layer=>{
    if(!Object.hasOwn(copperNames,layer))throw Error("Unsupported review copper layer: "+layer);
    return copperNames[layer];
  };
  const process=normalizeReferenceMaskPaste(settings);
  const q=v=>JSON.stringify(String(v));
  const f=v=>{
    if(!Number.isFinite(v)||Math.abs(v)>10000)throw Error("Invalid review coordinate/dimension");
    return Number(v.toFixed(6)).toString();
  };
  const xy=(x,y)=>f(x)+" "+f(y);
  const boardXY=p=>xy(100+p.x,100-p.y);
  let seq=0;
  const uuid=target=>{
    const id="00000000-0000-4000-8000-"+(++seq).toString(16).padStart(12,"0");
    if(objectIdentities&&target)objectIdentities.push({uuid:id,...target});
    return '(uuid "'+id+'")';
  };
  // KiCad creates mandatory Datasheet and Description fields on load even
  // when absent from the source, and serializes their newly allocated UUIDs.
  // Use a disjoint namespace to preserve existing pad/track/silk identifiers.
  let fieldSeq=0;
  const fieldUuid=()=>'(uuid "00000000-0000-4002-8000-'+(++fieldSeq).toString(16).padStart(12,"0")+'")';
  const ids=new Map(project.nets.map((n,i)=>[n.name,i+1]));
  const owners=new Map(project.nets.flatMap(n=>n.pins.map(p=>[p.ref+":"+p.pin,n.name])));
  const out=['(kicad_pcb (version 20240108) (generator pcbwb_reference_review)',
    '(general (thickness 1.6)) (paper "A4")',
    '(layers (0 "F.Cu" signal)'+(copperLayerCount===4?' (1 "In1.Cu" signal) (2 "In2.Cu" signal)':'')+' (31 "B.Cu" signal) (36 "B.SilkS" user "B.Silkscreen") (37 "F.SilkS" user "F.Silkscreen") (34 "B.Paste" user) (35 "F.Paste" user) (38 "B.Mask" user) (39 "F.Mask" user) (44 "Edge.Cuts" user) (47 "F.CrtYd" user "F.Courtyard"))',
    '(setup (pad_to_mask_clearance 0))'];
  for(const [name,id] of ids)out.push('(net '+id+' '+q(name)+')');
  for(const c of project.components){
    const side=pcbPlacementSide(c.pcb);
    if(side==="bottom"&&!allowBottom)throw Error("Bottom pad placement requires explicit side-aware geometry");
    const prefix=side==="bottom"?"B":"F";
    const plated=thtIds?.has(c.lcsc)===true;
    if(plated&&side!=="top")throw Error("Detached plated footprint requires top datum");
    out.push('(footprint '+q(reviewLibraryIds?.get(c.lcsc)??"PCBWB:ReferenceOnly")+' (layer "'+prefix+'.Cu") (at '+boardXY(c.pcb)+(c.pcb.rotation?' '+f(c.pcb.rotation):'')+') '+uuid({kind:"footprint",ref:c.ref})+' (attr '+(plated?'through_hole':'smd')+')',
      '(fp_text reference '+q(c.ref)+' (at 0 0) (layer "'+prefix+'.SilkS") hide (effects (font (size 1 1) (thickness 0.15))'+(side==="bottom"?" (justify mirror)":"")+') '+uuid()+')',
      '(fp_text value "REFERENCE ONLY" (at 0 0) (layer "'+prefix+'.SilkS") hide (effects (font (size 1 1) (thickness 0.15))'+(side==="bottom"?" (justify mirror)":"")+') '+uuid()+')');
    for(const name of ["Datasheet","Description"])
      out.push('(property '+q(name)+' "" (at 0 0) (layer "'+prefix+'.SilkS") hide (effects (font (size 1 1) (thickness 0.15))'+(side==="bottom"?" (justify mirror)":"")+') '+fieldUuid()+')');
    for(const p of parts[c.lcsc].pads){
      const a=side==="top"?padPoint({x:0,y:0,rotation:0},p):{x:-p.x,y:-p.y};
      const angle=side==="top"?((c.pcb.rotation+p.rotation)%360+360)%360:placedPadGeometry(c.pcb,p).rotation;
      const shape=p.shape==="circle"?"circle":p.shape==="pill"?"roundrect":"rect";
      if(!["circle","pill","rect","rotated_rect"].includes(p.shape))throw Error("Unsupported review pad");
      const w=p.shape==="circle"?2*p.radius:p.width,h=p.shape==="circle"?2*p.radius:p.height;
      if(!(w>=.000001&&h>=.000001))throw Error("Review pad below serialization resolution");
      if(plated){
        const platedShape=p.shape==="circle"?"circle":
          allowShapedPlated===true&&p.shape==="rect"?"rect":
          allowShapedPlated===true&&p.shape==="pill"&&w!==h&&p.radius===Math.min(w,h)/2?"oval":null;
        if(!platedShape||!Number.isFinite(p.drill)||p.drill<.2||Math.min(w,h)-p.drill<.3-1e-9||
           (platedShape!=="circle"&&![0,90,180,270].includes(angle)))
          throw Error("Invalid detached plated pad");
        const net=owners.get(c.ref+":"+p.pin);
        out.push('(pad '+q(p.pin)+' thru_hole '+platedShape+' (at '+xy(a.x,a.y)+(platedShape==="circle"?"":" "+f(angle))+') (size '+xy(w,h)+') (drill '+f(p.drill)+') (layers "*.Cu" "*.Mask")'+
          (net?' (net '+ids.get(net)+' '+q(net)+')':'')+' '+uuid({kind:"pad",ref:c.ref,pin:p.pin})+')');
        continue;
      }
      if(p.drill!==undefined)throw Error("Plated pad requires explicit detached review");
      if(process&&Math.min(w,h)+2*process.pasteExpansionMm<.001)
        throw Error("Reference paste opening too small: "+c.ref+":"+p.pin);
      const margins=process?' (solder_mask_margin '+f(process.maskExpansionMm)+') (solder_paste_margin '+f(process.pasteExpansionMm)+')':'';
      const net=owners.get(c.ref+":"+p.pin);
      out.push('(pad '+q(p.pin)+' smd '+shape+' (at '+xy(a.x,a.y)+' '+f(angle)+') (size '+xy(w,h)+') (layers "'+prefix+'.Cu" "'+prefix+'.Paste" "'+prefix+'.Mask")'+
        (shape==="roundrect"?' (roundrect_rratio '+f(Math.min(.5,p.radius/Math.min(w,h)))+')':'')+
        margins+(net?' (net '+ids.get(net)+' '+q(net)+')':'')+' '+uuid({kind:"pad",ref:c.ref,pin:p.pin})+')');
    }
    out.push(')');
  }
  const routeIds=new Set();
  for(const path of report.paths){
    const net=ids.get(path.net);
    if(!net)throw Error("Unknown review net");
    if(objectIdentities){
      if(typeof path.routeId!=="string"||!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(path.routeId)||routeIds.has(path.routeId))
        throw Error("Invalid or duplicate shaped route identity");
      routeIds.add(path.routeId);
    }
    for(const [index,s] of path.segments.entries())out.push('(segment (start '+boardXY(s.from)+') (end '+boardXY(s.to)+') (width '+f(s.width)+') (layer '+q(copperName(s.layer))+') (net '+net+') '+uuid({kind:"segment",routeId:path.routeId,index})+')');
    for(const [index,v] of path.vias.entries())out.push('(via (at '+boardXY(v)+') (size '+f(v.diameter)+') (drill '+f(v.drill)+') (layers "F.Cu" "B.Cu") (net '+net+') '+uuid({kind:"via",routeId:path.routeId,index})+')');
  }
  for(const l of project.silkscreen??[])
    out.push(referenceSilkLine(l,boardXY,f,q,uuid));
  const {width,height}=project.board;
  out.push('(gr_rect (start '+xy(100-width/2,100-height/2)+') (end '+xy(100+width/2,100+height/2)+') (stroke (width 0.05) (type default)) (fill none) (layer "Edge.Cuts") '+uuid()+')',')');
  return out.join("\n")+"\n";
}

// Shared stroke syntax for native and explicitly admitted common artwork.
function referenceSilkLine(l,boardXY,f,q,uuid){
  return '(gr_line (start '+boardXY(l.from)+') (end '+boardXY(l.to)+') (stroke (width '+f(l.width)+') (type default)) (layer '+q(l.layer==="top"?"F.SilkS":"B.SilkS")+') '+uuid()+')';
}

// Only an already validated, freshly serialized reference board is accepted.
// Separate UUID namespace avoids colliding with existing footprint/track IDs.
export function appendReferenceSilkscreen(board,lines){
  if(typeof board!=="string"||!board.startsWith('(kicad_pcb (version 20240108) (generator pcbwb_reference_review)\n')||!board.endsWith('\n)\n')||board.includes('(gr_line ')||board.includes('00000000-0000-4001-8000-')||!Array.isArray(lines))
    throw Error("Expected bare reference board and validated silk lines");
  const f=v=>{if(!Number.isFinite(v)||Math.abs(v)>10000)throw Error("Invalid review coordinate/dimension");return Number(v.toFixed(6)).toString();};
  const xy=p=>f(100+p.x)+" "+f(100-p.y);
  let seq=0;
  const uuid=()=>'(uuid "00000000-0000-4001-8000-'+(++seq).toString(16).padStart(12,"0")+'")';
  if(!lines.length)return board;
  return board.slice(0,-2)+lines.map(l=>referenceSilkLine(l,xy,f,JSON.stringify,uuid)).join("\n")+"\n)\n";
}
