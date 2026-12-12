// Catalog evidence only; project files cannot override pin functions.
export function documentedPinFunctions(part){
  const e=part?.pinoutEvidence;
  if(!e)return null;
  if(e.lcsc!==part.lcsc||e.manufacturer!==part.manufacturer||e.manufacturerPart!==part.manufacturerPart||
    e.package!==part.package||!Number.isInteger(part.pinCount)||part.pinCount<(part.kind==="connector"&&part.assembly==="tht"?2:3)||part.pinCount>16||
    ![e.datasheetUrl,e.orderingUrl].every(s=>typeof s==="string"&&/^https:\/\/[^\s]+$/.test(s))||
    typeof e.reference!=="string"||!e.reference.trim()||!e.pins||typeof e.pins!=="object"||Array.isArray(e.pins))
    throw new Error("Invalid pinout evidence identity: "+part.lcsc);
  const numbers=Array.from({length:part.pinCount},(_,i)=>String(i+1));
  if(Object.keys(e.pins).length!==numbers.length||!numbers.every(n=>Object.hasOwn(e.pins,n)&&typeof e.pins[n]==="string"&&/^[A-Za-z][A-Za-z0-9_]{0,11}$/.test(e.pins[n])))
    throw new Error("Incomplete or invalid pinout evidence: "+part.lcsc);
  return Object.fromEntries(numbers.map(n=>[n,e.pins[n]]));
}
export function pinDisplay(part,pin){
  const role=documentedPinFunctions(part)?.[pin];
  return role?pin+" "+role:pin;
}

// Exact identity of the independently verified manual manufacturing candidate.
// This policy deliberately remains narrower than editor draft routing.
export function qualifiedManualManufacturingPart(part){
  if(part?.lcsc!=="C65189"||part.manufacturer!=="Nexperia"||part.manufacturerPart!=="2N7002,215"||
    part.package!=="SOT-23"||part.kind!=="mosfet"||part.designOnly!==true||part.assembly!=="smd"||
    part.pinCount!==3||part.footprint!=="jlcpcb:C65189")return false;
  try{return JSON.stringify(documentedPinFunctions(part))===JSON.stringify({"1":"G","2":"S","3":"D"})}
  catch{return false}
}

// The exact five-pin IC passed imported pad/rotation and automatic manufacturing
// verification. Permit editable drafts only; do not expand the fabrication gate.
export function qualifiedManualDraftPart(part){
  if(qualifiedManualManufacturingPart(part))return true;
  if(part?.lcsc!=="C23654"||part.manufacturer!=="Texas Instruments"||part.manufacturerPart!=="SN74LVC1G125DBVR"||
    part.package!=="SOT-23-5"||part.kind!=="ic"||part.designOnly!==true||part.assembly!=="smd"||
    part.pinCount!==5||part.footprint!=="jlcpcb:C23654")return false;
  try{return JSON.stringify(documentedPinFunctions(part))===JSON.stringify({"1":"OE_N","2":"A","3":"GND","4":"Y","5":"VCC"})}
  catch{return false}
}
