import {documentedPinFunctions} from "../site/pin-functions.js";
// Structural candidate only: never infer electrical pin functions from pad numbers.
export function numberedChipProps(part){
  if(!part||part.designOnly!==true||!["mosfet","transistor","ic","connector"].includes(part.kind)||
    part.assembly!=="smd"||!Number.isInteger(part.pinCount)||part.pinCount<3||part.pinCount>16||
    !/^C[1-9][0-9]*$/.test(part.lcsc)||part.footprint!=="jlcpcb:"+part.lcsc)
    throw new Error("Unsupported numbered chip probe part");
  return {footprint:part.footprint,supplierPartNumbers:{jlcpcb:[part.lcsc]},
    pinLabels:Object.fromEntries(Array.from({length:part.pinCount},(_,i)=>["pin"+(i+1),"P"+(i+1)]))};
}

// Independently compare imported local pad centers with rendered physical
// positions. No inference from PCB port coordinates alone.
export function verifyNumberedPlacement(json,placement,expectedPads){
  const one=(items,label)=>{
    if(items.length!==1)throw new Error("Numbered chip probe: "+label+" (found "+items.length+")");
    return items[0];
  };
  const ref=placement.name;
  const source=one(json.filter(e=>e.type==="source_component"&&e.name===ref),ref+" component");
  const body=one(json.filter(e=>e.type==="pcb_component"&&e.source_component_id===source.source_component_id),ref+" PCB component");
  const actual=json.filter(e=>e.type==="pcb_smtpad"&&e.pcb_component_id===body.pcb_component_id);
  if(actual.length!==expectedPads.length)throw new Error("Numbered chip probe: pad count mismatch");
  const a=placement.pcbRotation*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  for(const pad of expectedPads){
    const label=ref+":"+pad.pin;
    const pin=one(json.filter(e=>e.type==="source_port"&&e.source_component_id===source.source_component_id&&
      (e.pin_number===Number(pad.pin)||(e.pin_number==null&&e.name==="pin"+pad.pin))),label+" source pin");
    const port=one(json.filter(e=>e.type==="pcb_port"&&e.source_port_id===pin.source_port_id),label+" PCB port");
    const rendered=one(actual.filter(e=>e.pcb_port_id===port.pcb_port_id),label+" pad");
    const x=placement.pcbX+pad.x*c-pad.y*s,y=placement.pcbY+pad.x*s+pad.y*c;
    if(![rendered.x,rendered.y,x,y].every(Number.isFinite)||Math.hypot(rendered.x-x,rendered.y-y)>1e-5)
      throw new Error("Numbered chip probe: imported pad position mismatch "+label);
  }
  return expectedPads.length;
}

 // Explicit opt-in candidate list, not release eligibility.
export function qualifiedAutoChipProps(part){
  const mosfet=part?.lcsc==="C65189"&&part.manufacturer==="Nexperia"&&part.manufacturerPart==="2N7002,215"&&part.package==="SOT-23"&&part.kind==="mosfet"&&part.pinCount===3;
  const buffer=part?.lcsc==="C23654"&&part.manufacturer==="Texas Instruments"&&part.manufacturerPart==="SN74LVC1G125DBVR"&&part.package==="SOT-23-5"&&part.kind==="ic"&&part.pinCount===5;
  if(!mosfet&&!buffer)throw new Error("Part has no qualified auto-routing candidate");
  const expected=mosfet?{"1":"G","2":"S","3":"D"}:{"1":"OE_N","2":"A","3":"GND","4":"Y","5":"VCC"};
  if(JSON.stringify(documentedPinFunctions(part))!==JSON.stringify(expected))
    throw new Error("Candidate pin functions mismatch");
  // Preserve numbered engine selectors; electrical ERC types are not qualified.
  return numberedChipProps(part);
}
