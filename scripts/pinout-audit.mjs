// Independent nominal pin label diagnostic. No electrical, routing or manufacturing admission.
import { documentedPinFunctions } from "../site/pin-functions.js";
import { readJson } from "./workspace-json.mjs";
import { pathToFileURL } from "node:url";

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

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [catalogPath,referencePath,...extra]=process.argv.slice(2);
    if(!catalogPath||!referencePath||extra.length)throw Error("Usage: node scripts/pinout-audit.mjs CATALOG.json REFERENCE.json");
    const catalog=readJson(catalogPath),reference=readJson(referencePath);
    if(catalog?.version!==1||!Array.isArray(catalog.parts))throw Error("Invalid catalog");
    const matches=catalog.parts.filter(p=>p?.lcsc===reference?.lcsc);
    if(matches.length!==1)throw Error("Missing or duplicate catalog identity");
    const report=auditPinout(matches[0],reference);
    console.log(JSON.stringify(report,null,2));
    if(!report.allMatch)process.exitCode=2;
  }catch(e){console.error(e.message);process.exitCode=1}
}
