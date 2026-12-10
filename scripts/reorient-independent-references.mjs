// Convert explicitly chosen reference frames into a NEW review-only JSON file.
import {reorientIndependentFootprintReference} from "../site/independent-footprint.js";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";

export function reorientIndependentReferences(references,rotations){
  if(!Array.isArray(references)||references.length<1||references.length>16||
     !Array.isArray(rotations)||rotations.length!==references.length)
    throw Error("Expected one explicit rotation for each of 1–16 references");
  const byPart=new Map();
  for(const item of rotations){
    if(!item||Object.keys(item).sort().join(",")!=="lcsc,rotationDeg"||
       typeof item.lcsc!=="string"||!/^C[1-9]\d{0,11}$/.test(item.lcsc)||
       byPart.has(item.lcsc)||![0,90,180,270].includes(item.rotationDeg))
      throw Error("Invalid or duplicate explicit rotation");
    byPart.set(item.lcsc,item.rotationDeg);
  }
  const result=references.map(reference=>{
    if(!byPart.has(reference?.lcsc))throw Error("Missing explicit rotation");
    const angle=byPart.get(reference.lcsc);
    byPart.delete(reference.lcsc);
    return reorientIndependentFootprintReference(reference,angle);
  });
  if(byPart.size)throw Error("Unused explicit rotation");
  return result;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const [input,rotations,output,...extra]=process.argv.slice(2);
  if(!input||!rotations||!output||extra.length)
    throw Error("Usage: node scripts/reorient-independent-references.mjs REFERENCES.json ROTATIONS.json NEW_REFERENCES.json");
  const result=JSON.stringify(reorientIndependentReferences(readJson(input),readJson(rotations)),null,2)+"\n";
  if(Buffer.byteLength(result)>LIMIT)throw Error("Output exceeds 4 MiB");
  writeFileSync(output,result,{flag:"wx"});
}catch(e){console.error(e.message);process.exitCode=1;}
