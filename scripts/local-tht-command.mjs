// Explicit CLI, stdout only. Redirect to a NEW file, not the source document.
// Usage: node scripts/local-tht-command.mjs CATALOG COMMAND [CURRENT] [--board|--logical|--parts-review|--placement-review]
import {exportLocalThtLogicalBundle,exportLocalThtAssemblyReview} from "../site/round-tht-migration.js";
import {readFileSync,statSync} from "node:fs";
import {parseLocalCommand,runLocalCommand,LOCAL_COMMAND_LIMIT} from "../site/local-tht-command.js";
function readJson(path){
  if(!statSync(path).isFile()||statSync(path).size>LOCAL_COMMAND_LIMIT)throw Error("Expected JSON file <= 2 MB");
  return parseLocalCommand(readFileSync(path,"utf8"));
}
try{
  const args=process.argv.slice(2),board=args.at(-1)==="--board",logical=args.at(-1)==="--logical",parts=args.at(-1)==="--parts-review",placement=args.at(-1)==="--placement-review";
  if(board||logical||parts||placement)args.pop();
  if(args.length<2||args.length>3)throw Error("Usage: node scripts/local-tht-command.mjs CATALOG COMMAND [CURRENT] [--board|--logical|--parts-review|--placement-review]");
  const [catalogPath,commandPath,currentPath]=args;
  const catalog=readJson(catalogPath),command=readJson(commandPath);
  if(["edit","upgrade-four-layer"].includes(command?.type)!==Boolean(currentPath))throw Error("CURRENT is required only for edit or upgrade-four-layer");
  const state=runLocalCommand(catalog,currentPath?readJson(currentPath):null,command);
  if(board&&!state.report.board)throw Error("No KiCad review board available");
  if(parts||placement){
    const review=exportLocalThtAssemblyReview(catalog,state.document);
    process.stdout.write(parts?review.partsCsv:review.placementCsv);
  }else process.stdout.write(board?state.report.board:JSON.stringify(logical?exportLocalThtLogicalBundle(catalog,state.document):state.document,null,2)+"\n");
}catch(e){console.error("Local THT review rejected: "+e.message);process.exitCode=1}
