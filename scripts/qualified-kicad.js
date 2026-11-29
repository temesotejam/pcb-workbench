// Review-only, instance-scoped KiCad libraries for the opt-in numbered chips.
// Generic converter names ("chip") are not a package identity.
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

// Check the actual serialized pads against the independently audited engine
// ports, planned neutral net names and placed world coordinates. Never move
// pads or traces to make an inconsistent result pass.
export function auditQualifiedKicadPads(pcbText,json,plan,blocks){
  const refs=plan.qualifiedChips??[];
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
    const actual=qualifiedPadBlocks(fp).map(b=>b.text);
    if(actual.length!==ports.length)throw new Error("Qualified KiCad: pad count mismatch "+ref+" (expected "+ports.length+", serialized "+actual.length+")");
    const seen=new Set();
    for(const source of ports){
      const pin=String(source.pin_number??source.name?.replace(/^pin/,""));
      if(!/^[1-9]\d*$/.test(pin)||seen.has(pin))throw new Error("Qualified KiCad: invalid source pin "+ref);
      seen.add(pin);
      const label=ref+":"+pin;
      const pad=one(actual.filter(b=>b.match(/^\(pad\s+"([^"]+)"/)?.[1]===pin),label+" pad");
      if(!/^\(pad\s+"[^"]+"\s+smd\s+/.test(pad)||!/\(layers\s+[^)]*"F\.Cu"/.test(pad))
        throw new Error("Qualified KiCad: unsupported pad layer "+label);
      const port=one(json.filter(e=>e.type==="pcb_port"&&e.source_port_id===source.source_port_id),label+" port");
      const rendered=one(json.filter(e=>e.type==="pcb_smtpad"&&e.pcb_port_id===port.pcb_port_id),label+" rendered pad");
      const local=at(pad,label);
      // KiCad local XY uses down-positive Y and the board angle is CCW.
      const actualWorld={x:origin.x+c*local.x+s*local.y,y:origin.y-s*local.x+c*local.y};
      if(!near(actualWorld,{x:100+rendered.x,y:100-rendered.y}))
        throw new Error("Qualified KiCad: serialized pad position mismatch "+label);
      const net=one(plan.traces.filter(t=>t.from==="."+ref+" > .pin"+pin),label+" planned net").to;
      const actualNet=pad.match(/\(net\s+([1-9]\d*)\s+"([^"]+)"\s*\)/);
      if(!net.startsWith("net.")||actualNet?.[2]!=="/"+net.slice(4))
        throw new Error("Qualified KiCad: serialized pad net mismatch "+label);
      count++;
    }
  }
  return {components:refs.length,pins:count,orderReady:false};
}
