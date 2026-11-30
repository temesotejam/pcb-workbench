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
function numberedPlacementPairs(json,placement,expectedPads){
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
  return expectedPads.map(pad=>{
    const label=ref+":"+pad.pin;
    const pin=one(json.filter(e=>e.type==="source_port"&&e.source_component_id===source.source_component_id&&
      (e.pin_number===Number(pad.pin)||(e.pin_number==null&&e.name==="pin"+pad.pin))),label+" source pin");
    const port=one(json.filter(e=>e.type==="pcb_port"&&e.source_port_id===pin.source_port_id),label+" PCB port");
    const rendered=one(actual.filter(e=>e.pcb_port_id===port.pcb_port_id),label+" pad");
    const x=placement.pcbX+pad.x*c-pad.y*s,y=placement.pcbY+pad.x*s+pad.y*c;
    if(![rendered.x,rendered.y,x,y].every(Number.isFinite)||Math.hypot(rendered.x-x,rendered.y-y)>1e-5)
      throw new Error("Numbered chip probe: imported pad position mismatch "+label);
    return {pad,rendered,label};
  });
}

export function verifyNumberedPlacement(json,placement,expectedPads){
  return numberedPlacementPairs(json,placement,expectedPads).length;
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

// Separate, conservative copper geometry audit. Center parity alone does not
// establish the pad outline. Orthogonal dimension swaps and 180-degree shape
// symmetry are accepted, never a different shape or an unknown rotation.
export function auditNumberedPlacementGeometry(json,placement,expectedPads){
  const pairs=numberedPlacementPairs(json,placement,expectedPads);
  const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-5;
  const positive=n=>Number.isFinite(n)&&n>0;
  const angleNear=(a,b,period)=>Number.isFinite(a)&&Number.isFinite(b)&&
    Math.abs(((a-b+period/2)%period+period)%period-period/2)<=1e-5;
  const kind=s=>s==="rect"||s==="rotated_rect"?"rect":s==="rotated_pill"?"pill":s;
  const issues=[];
  let matched=0;
  for(const {pad,rendered:e,label} of pairs){
    const shape=kind(pad.shape);
    let ok=e.layer==="top"&&kind(e.shape)===shape;
    if(shape==="circle"){
      ok=ok&&positive(pad.radius)&&positive(e.radius)&&near(pad.radius,e.radius);
    }else if(shape==="rect"||shape==="pill"){
      const expectedAngle=pad.rotation+placement.pcbRotation;
      const rotated=e.shape==="rotated_rect"||e.shape==="rotated_pill";
      const actualAngle=rotated?e.ccw_rotation:(e.ccw_rotation??0);
      const dimensions=[pad.width,pad.height,e.width,e.height].every(positive);
      // The actual engine emits rotated_rect and rotated_pill with explicit CCW angles.
      // Do not silently default a missing rotated-pad angle or infer it from placement.
      const rotationValid=rotated?Number.isFinite(actualAngle):angleNear(actualAngle,0,180);
      const direct=near(pad.width,e.width)&&near(pad.height,e.height)&&angleNear(expectedAngle,actualAngle,180);
      const swapped=near(pad.width,e.height)&&near(pad.height,e.width)&&angleNear(expectedAngle,actualAngle+90,180);
      ok=ok&&dimensions&&rotationValid&&(direct||swapped);
      if(shape==="pill")ok=ok&&positive(pad.radius)&&positive(e.radius)&&near(pad.radius,e.radius)&&
        pad.radius<=Math.min(pad.width,pad.height)/2+1e-8&&e.radius<=Math.min(e.width,e.height)/2+1e-8;
    }else ok=false;
    if(ok)matched++;
    else issues.push({ref:label,expected:{shape:pad.shape,width:pad.width,height:pad.height,radius:pad.radius,rotation:pad.rotation+placement.pcbRotation},
      rendered:{shape:e.shape,width:e.width,height:e.height,radius:e.radius,rotation:e.ccw_rotation,layer:e.layer}});
  }
  return {matched,expected:pairs.length,issues,orderReady:false};
}
