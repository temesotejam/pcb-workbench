import {readFileSync} from "node:fs";
import {migrateRoundThtProject} from "../site/round-tht-migration.js";
try{
  if(process.argv.length!==3)throw Error("Usage: node scripts/workspace-round-tht.mjs IMPORT.json");
  const raw=readFileSync(process.argv[2],"utf8");
  if(raw.length>2000000)throw Error("Import exceeds 2 million characters");
  process.stdout.write(JSON.stringify(migrateRoundThtProject(JSON.parse(raw)),null,2)+"\n");
}catch(e){console.error(e.message);process.exitCode=1;}
