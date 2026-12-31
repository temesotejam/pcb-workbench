// Redirect stdout to review.kicad_sch; no source file is changed.
import {randomUUID} from "node:crypto";
import {readJson} from "./workspace-json.mjs";
import {renderShapedSchematic} from "./shaped-kicad-schematic.js";
try{
  const args=process.argv.slice(2);
  if(args.length!==2)throw Error("Usage: node scripts/shaped-kicad-schematic.mjs DESIGN.json CATALOG.json > review.kicad_sch");
  const {text,coverage}=renderShapedSchematic(readJson(args[0]),readJson(args[1]),randomUUID);
  if(Buffer.byteLength(text)>4*1024*1024)throw Error("Schematic exceeds 4 MiB");
  process.stderr.write(JSON.stringify({coverage,ercPassed:false,orderReady:false})+"\n");
  process.stdout.write(text);
}catch(e){console.error("Schematic candidate rejected: "+e.message);process.exitCode=1;}
