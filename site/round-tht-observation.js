// Detached observation only. Do not expose these pads to routing or manufacture.
export function roundThtObservation(part,elements){
 const fail=m=>{throw Error("Round THT observation: "+m)};
 if(part?.assembly!=="tht"||!/^C[1-9][0-9]{0,11}$/.test(part.lcsc)||
    part.footprint!=="jlcpcb:"+part.lcsc||!Number.isInteger(part.pinCount)||
    part.pinCount<2||part.pinCount>64||
    ![part.manufacturerPart,part.package].every(v=>typeof v==="string"&&v.trim()&&v.length<=200))fail("invalid catalog identity");
 if(!Array.isArray(elements)||elements.length>10000||elements.some(e=>!e||typeof e.type!=="string"))fail("invalid elements");
 const physical=elements.filter(e=>["pcb_smtpad","pcb_plated_hole","pcb_hole"].includes(e.type));
 if(physical.length!==part.pinCount)fail("physical pad count mismatch");
 const pads=physical.map(e=>{
  if(e.type!=="pcb_plated_hole"||e.shape!=="circle")fail("only circular plated copper and drill supported");
  const pins=[...new Set((Array.isArray(e.port_hints)?e.port_hints:[]).filter(h=>typeof h==="string").map(h=>h.match(/^(?:pin)?([1-9][0-9]*)$/i)?.[1]).filter(Boolean))];
  if(pins.length!==1||Number(pins[0])>part.pinCount)fail("ambiguous pin");
  if(![e.x,e.y,e.outer_diameter,e.hole_diameter].every(n=>Number.isFinite(n)&&Math.abs(n)<=100)||
    e.hole_diameter<=0||e.outer_diameter<=e.hole_diameter)fail("invalid dimensions");
  return {pin:pins[0],x:e.x,y:e.y,diameter:e.outer_diameter,drill:e.hole_diameter};
 }).sort((a,b)=>Number(a.pin)-Number(b.pin));
 if(new Set(pads.map(p=>p.pin)).size!==part.pinCount||
    new Set(pads.map(p=>p.x+","+p.y)).size!==part.pinCount)fail("duplicate pins or centers");
 return {format:"pcbwb-round-tht-observation",version:1,lcsc:part.lcsc,
  manufacturerPart:part.manufacturerPart,package:part.package,source:"exact LCSC footprint resolver",
  units:"mm",pads,geometryReviewed:false,sourceAuthenticated:false,orderReady:false};
}
