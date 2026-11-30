// Review-only instance libraries for all components in the opt-in chip path.
// Generic converter names ("chip", "resistor") are not package identities.
export function scopedFootprintPlacements(plan){
  if(!plan?.qualifiedChips?.length)return [];
  const placements=plan.placements;
  if(!Array.isArray(placements)||new Set(placements.map(p=>p.name)).size!==placements.length||
      plan.qualifiedChips.some(ref=>!placements.some(p=>p.name===ref)))
    throw new Error("Invalid qualified footprint placements");
  return placements.slice();
}
export function qualifiedFootprintId(placement){
  if(!/^C[1-9]\d*$/.test(placement.lcsc)||! /^[A-Za-z]+\d+$/.test(placement.name))
    throw new Error("Invalid qualified footprint identity");
  return "tscircuit:pcbwb_"+placement.lcsc+"_"+placement.name;
}
const numeric="([-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][-+]?\\d+)?)";
const atRE=new RegExp("\\(at\\s+"+numeric+"\\s+"+numeric+"(?:\\s+"+numeric+")?\\s*\\)");
function at(block,label){
  const m=block.match(atRE);
  if(!m)throw new Error("Qualified KiCad: missing placement "+label);
  const point={x:Number(m[1]),y:Number(m[2]),angle:Number(m[3]??0)};
  if(!Object.values(point).every(Number.isFinite))throw new Error("Qualified KiCad: invalid placement "+label);
  return point;
}
const one=(items,label)=>{
  if(items.length!==1)throw new Error("Qualified KiCad: "+label+" (found "+items.length+")");
  return items[0];
};
const near=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)<=1e-5;
const angleDelta=(a,b)=>((a-b+180)%360+360)%360-180;
const fmt=n=>String(Number(n.toFixed(6))||0);

// The PCB instance retains its original rotation. KiCad board pad angles
// are absolute; a zero-rotation library snapshot needs relative angles.
export function relativePadAngle(padBlock,footprintAngle){
  const p=at(padBlock,"pad");
  return padBlock.replace(atRE,"(at "+fmt(p.x)+" "+fmt(p.y)+" "+fmt(angleDelta(p.angle,footprintAngle))+")");
}

// KiCad may put a line break or tab after the pad atom. Read exact
// direct child lists instead of searching for the literal "(pad " prefix.
// Quoted strings and nested pad-like lists are not footprint pads.
export function qualifiedPadBlocks(footprint){
  const result=[];
  let depth=0,start=-1,inString=false,escaped=false,closed=false;
  for(let i=0;i<footprint.length;i++){
    const c=footprint[i];
    if(inString){
      if(escaped)escaped=false;
      else if(c==="\\")escaped=true;
      else if(c==='"')inString=false;
      continue;
    }
    if(closed){if(!/\s/.test(c))throw new Error("Qualified KiCad: trailing footprint content");continue;}
    if(c==='"'){inString=true;continue;}
    if(c==="("){
      if(depth===1)start=i;
      depth++;
    }else if(c===")"){
      if(depth<1)throw new Error("Qualified KiCad: unbalanced footprint");
      if(depth===2&&start>=0){
        const body=footprint.slice(start,i+1);
        if(/^\(pad(?:\s|\))/.test(body))result.push({start,end:i+1,text:body});
        start=-1;
      }
      if(--depth===0)closed=true;
    }
  }
  if(depth||inString||!closed||!/^\s*\(footprint\s/.test(footprint))
    throw new Error("Qualified KiCad: invalid footprint expression");
  return result;
}
export function relativeQualifiedPadAngles(footprint,angle){
  for(const pad of qualifiedPadBlocks(footprint).reverse())
    footprint=footprint.slice(0,pad.start)+relativePadAngle(pad.text,angle)+footprint.slice(pad.end);
  return footprint;
}


// Converter pad lists include separate, unnumbered solder-paste apertures.
// Only copper pads are pins. Accept bare or quoted layer atoms, but never
// ignore an unnumbered copper pad or a paste pad carrying a net.
function serializedPad(block){
  const head=block.match(/^\(pad\s+"([^"]*)"\s+smd\s+/);
  const layerLists=[...block.matchAll(/\(layers\s+([^()]*)\)/g)];
  if(!head||layerLists.length!==1)throw new Error("Qualified KiCad: unsupported pad syntax");
  const layers=layerLists[0][1].trim().split(/\s+/).map(l=>l.replace(/^"([^"]+)"$/,"$1"));
  const unique=new Set(layers);
  if(unique.size!==layers.length)throw new Error("Qualified KiCad: duplicate pad layer");
  const pin=head[1];
  if(pin===""){
    if(layers.length!==1||layers[0]!=="F.Paste"||/\(net(?:\s|\))/.test(block))
      throw new Error("Qualified KiCad: invalid unnumbered paste aperture");
    return {kind:"paste",pin,block};
  }
  if(!/^[1-9]\d*$/.test(pin)||!unique.has("F.Cu")||layers.some(l=>!["F.Cu","F.Mask","F.Paste"].includes(l)))
    throw new Error("Qualified KiCad: unsupported pad layer or number "+pin);
  return {kind:"copper",pin,block};
}

// Check the actual serialized pads against the independently audited engine
// ports, planned neutral net names and placed world coordinates. Never move
// pads or traces to make an inconsistent result pass.
export function auditQualifiedKicadPads(pcbText,json,plan,blocks){
  const refs=scopedFootprintPlacements(plan).map(p=>p.name);
  const footprints=blocks(pcbText,"(footprint");
  let count=0;
  for(const ref of refs){
    const placement=one(plan.placements.filter(p=>p.name===ref),ref+" placement");
    const fp=one(footprints.filter(b=>b.text.match(/\(property\s+"Reference"\s+"([^"]+)"/)?.[1]===ref),ref+" footprint").text;
    if(fp.match(/^\(footprint\s+"([^"]+)"/)?.[1]!==qualifiedFootprintId(placement))
      throw new Error("Qualified KiCad: footprint identity mismatch "+ref);
    const origin=at(fp,ref),a=origin.angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
    if(Math.abs(angleDelta(origin.angle,placement.pcbRotation))>1e-5)
      throw new Error("Qualified KiCad: footprint rotation mismatch "+ref);
    const component=one(json.filter(e=>e.type==="source_component"&&e.name===ref),ref+" source component");
    const ports=json.filter(e=>e.type==="source_port"&&e.source_component_id===component.source_component_id);
    const serialized=qualifiedPadBlocks(fp).map(b=>serializedPad(b.text));
    const actual=serialized.filter(p=>p.kind==="copper");
    const apertures=serialized.filter(p=>p.kind==="paste");
    const renderedIds=new Set(),componentIds=new Set();
    const world=block=>{const local=at(block,ref);return {x:origin.x+c*local.x+s*local.y,y:origin.y-s*local.x+c*local.y};};
    if(actual.length!==ports.length)throw new Error("Qualified KiCad: pad count mismatch "+ref+" (expected "+ports.length+", serialized "+actual.length+")");
    const seen=new Set();
    for(const source of ports){
      const pin=String(source.pin_number??source.name?.replace(/^pin/,""));
      if(!/^[1-9]\d*$/.test(pin)||seen.has(pin))throw new Error("Qualified KiCad: invalid source pin "+ref);
      seen.add(pin);
      const label=ref+":"+pin;
      const pad=one(actual.filter(p=>p.pin===pin),label+" pad").block;
      const port=one(json.filter(e=>e.type==="pcb_port"&&e.source_port_id===source.source_port_id),label+" port");
      const rendered=one(json.filter(e=>e.type==="pcb_smtpad"&&e.pcb_port_id===port.pcb_port_id),label+" rendered pad");
      if(rendered.pcb_smtpad_id)renderedIds.add(rendered.pcb_smtpad_id);
      if(port.pcb_component_id)componentIds.add(port.pcb_component_id);
      // KiCad local XY uses down-positive Y and the board angle is CCW.
      const actualWorld=world(pad);
      if(!near(actualWorld,{x:100+rendered.x,y:100-rendered.y}))
        throw new Error("Qualified KiCad: serialized pad position mismatch "+label);
      const net=one(plan.traces.filter(t=>t.from==="."+ref+" > .pin"+pin),label+" planned net").to;
      const actualNet=pad.match(/\(net\s+([1-9]\d*)\s+"([^"]+)"\s*\)/);
      if(!net.startsWith("net.")||actualNet?.[2]!=="/"+net.slice(4))
        throw new Error("Qualified KiCad: serialized pad net mismatch "+label);
      count++;
    }
    // Match paste apertures independently, one-to-one, without altering copper.
    const expectedPaste=json.filter(e=>e.type==="pcb_solder_paste"&&(renderedIds.has(e.pcb_smtpad_id)||componentIds.has(e.pcb_component_id)));
    if(apertures.length!==expectedPaste.length)throw new Error("Qualified KiCad: paste count mismatch "+ref);
    const unused=[...apertures];
    for(const paste of expectedPaste){
      if(paste.layer!=="top")throw new Error("Qualified KiCad: unsupported rendered paste layer "+ref);
      const match=one(unused.filter(p=>near(world(p.block),{x:100+paste.x,y:100-paste.y})),ref+" paste aperture");
      unused.splice(unused.indexOf(match),1);
    }
  }
  return {components:refs.length,pins:count,orderReady:false};
}

// Do not redirect an already connected endpoint to its neighboring label.
export function snapTargetForWireEndpoint(point,labels,protectedPoints=[]){
  const near=(a,b)=>Math.abs(a.x-b.x)<=0.01&&Math.abs(a.y-b.y)<=0.01;
  if(labels.some(l=>near(l,point))||protectedPoints.some(p=>near(p,point)))return null;
  const candidates=labels.filter(l=>{
    const dx=Math.abs(l.x-point.x),dy=Math.abs(l.y-point.y);
    return (dx<=0.01&&Math.abs(dy-2.54)<=0.01)||(dy<=0.01&&Math.abs(dx-2.54)<=0.01);
  });
  return candidates.length===1?candidates[0]:null;
}
// Preserve the exact catalog value on both schematic and PCB instances.
export function setQualifiedValue(block,value){
  if(typeof value!=="string"||!value.trim()||/[\r\n\x00]/.test(value))throw Error("Invalid qualified part value");
  const property=/\(property\s+"Value"\s+"(?:\\.|[^"\\])*"/g;
  if([...block.matchAll(property)].length!==1)throw Error("Qualified KiCad: expected one Value property");
  return block.replace(property,()=>'(property "Value" "'+value.replace(/\\/g,"\\\\").replace(/"/g,'\\"')+'"');
}
// Keep the exact IC routing target separate from the independently checked
// fabrication rule. The converter otherwise copies the planning target into
// the KiCad default net class. Preserve the last actual 0.22 mm DRC rule.
const icPlanningClearance=0.30, icFabricationClearance=0.22;
function hasFinePitchIC(plan){
  return Boolean(plan?.qualifiedChips?.length&&plan.placements?.some(p=>p.lcsc==="C23654"&&plan.qualifiedChips.includes(p.name)));
}
// Match the independent copper rule in the conservative mixed-route audit.
export function qualifiedMixedClearance(plan){return hasFinePitchIC(plan)?icFabricationClearance:.2;}
export function qualifiedAutoRoutingProps(plan){
  if(!plan.qualifiedChips?.length)return {};
  return {minViaPadDiameter:0.6,minViaHoleDiameter:0.3,minTraceToPadEdgeClearance:hasFinePitchIC(plan)?icPlanningClearance:0.2};
}
// Only the project-settings converter receives this shallow copy. Copper,
// original Circuit JSON, routing metadata and the PCB converter are untouched.
export function qualifiedFabricationRuleInput(json,plan){
  if(!hasFinePitchIC(plan))return json;
  verifyQualifiedRoutingProfile(json,plan);
  return json.map(e=>e.type==="pcb_board"?{...e,min_trace_to_pad_edge_clearance:icFabricationClearance}:e);
}
export function verifyQualifiedFabricationRule(projectText,plan){
  if(!hasFinePitchIC(plan))return null;
  const classes=JSON.parse(projectText)?.net_settings?.classes;
  if(!Array.isArray(classes)||classes.length!==1||classes[0]?.name!=="Default"||classes[0].clearance!==icFabricationClearance)
    throw Error("Qualified IC: unexpected independent KiCad clearance rule");
  return {planningClearanceMm:icPlanningClearance,fabricationClearanceMm:icFabricationClearance,orderReady:false};
}
export function verifyQualifiedRoutingProfile(json,plan){
  if(!plan.qualifiedChips?.length)return null;
  const profile=qualifiedAutoRoutingProps(plan);
  const boards=json.filter(e=>e.type==="pcb_board"),b=boards[0];
  const near=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<1e-6;
  if(boards.length!==1||!near(b.min_via_pad_diameter,profile.minViaPadDiameter)||!near(b.min_via_hole_diameter,profile.minViaHoleDiameter)||!near(b.min_trace_to_pad_edge_clearance,profile.minTraceToPadEdgeClearance))
    throw Error("Qualified routing profile not applied by engine");
  const vias=json.filter(e=>e.type==="pcb_via");
  if(vias.some(v=>!Number.isFinite(v.outer_diameter)||!Number.isFinite(v.hole_diameter)||v.outer_diameter<0.6-1e-6||v.hole_diameter<0.3-1e-6||v.outer_diameter-v.hole_diameter<0.3-1e-6))
    throw Error("Qualified routing via outside review profile");
  return {profile,vias:vias.length,orderReady:false};
}
