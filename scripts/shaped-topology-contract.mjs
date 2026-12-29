// Independent, explicitly supplied topology contract; no design modification.
import {readJson} from "./workspace-json.mjs";
import {auditCircuitTopology} from "../site/shaped-topology-contract.js";
try{
  if(process.argv.length!==4)throw Error("Usage: node scripts/shaped-topology-contract.mjs DESIGN.json CONTRACT.json");
  const result=auditCircuitTopology(readJson(process.argv[2]),readJson(process.argv[3]));
  console.log(JSON.stringify(result,null,2));
  if(!result.allMatch)process.exitCode=1;
}catch(e){console.error(e.message);process.exitCode=1;}
