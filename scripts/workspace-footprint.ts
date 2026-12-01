import { readJson, LIMIT } from "./workspace-json.mjs";
import { resolveWorkspace } from "../site/draft-workspace.js";
import { importReviewedPart } from "../library/reviewed-part-import.js";
import { reviewedDraftFootprintPreview } from "../library/footprints";

try {
  const [catalogPath, workspacePath, id, ...extra] = process.argv.slice(2);
  if (!catalogPath || !workspacePath || !/^C[1-9][0-9]{0,11}$/.test(id??"") || extra.length)
    throw Error("Usage: bun run scripts/workspace-footprint.ts CATALOG.json WORKSPACE.json C-number");
  const base = readJson(catalogPath);
  if (base?.version !== 1 || !Array.isArray(base.parts)) throw Error("Invalid base catalog");
  const {catalog,evidence} = resolveWorkspace(base,readJson(workspacePath),importReviewedPart);
  if (!evidence.some((e:any)=>e.candidate.lcsc===id)) throw Error("Part is not a local reviewed draft");
  const draft = catalog.parts.find((p:any)=>p.lcsc===id);
  const report = await reviewedDraftFootprintPreview(draft);
  const serialized = JSON.stringify(report,null,2);
  if (Buffer.byteLength(serialized)>LIMIT) throw Error("Output exceeds 4 MiB");
  console.log(serialized);
} catch(error) {
  console.error("Workspace footprint command rejected: "+(error as Error).message);
  process.exitCode=1;
}
