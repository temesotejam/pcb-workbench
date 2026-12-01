import { openSync, closeSync, fstatSync, readSync, constants } from "node:fs";
import { createHash } from "node:crypto";
import { resolveWorkspace, workspaceDocument } from "../site/draft-workspace.js";
import { importReviewedPart } from "../library/reviewed-part-import.js";
import { applyTransaction, exportLogicalNetlist, inspectProject } from "../site/project-model.js";

// AI handoff only. No physical editing or manufacturing approval.
const LIMIT = 4 * 1024 * 1024;
function readJson(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > LIMIT) throw Error("Expected a regular JSON file of at most 4 MiB");
    const buffer = Buffer.alloc(LIMIT + 1);
    let size = 0;
    while (size < buffer.length) {
      const count = readSync(fd, buffer, size, buffer.length - size, null);
      if (!count) break;
      size += count;
    }
    if (size > LIMIT) throw Error("JSON exceeds 4 MiB");
    return JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(buffer.subarray(0, size)));
  } finally { closeSync(fd); }
}
const logicalEdits = new Set(["rename", "add-component", "remove-component", "add-net", "remove-net", "assign-pin", "connect-pins", "place"]);
const usage = "Usage: node scripts/workspace-logical.mjs inspect|template|apply CATALOG.json WORKSPACE.json [TRANSACTION.json]";
try {
  const [mode, catalogPath, workspacePath, transactionPath, ...extra] = process.argv.slice(2);
  if (!["inspect","template","apply"].includes(mode) || !catalogPath || !workspacePath ||
      extra.length || (mode === "apply") !== Boolean(transactionPath)) throw Error(usage);
  const base = readJson(catalogPath);
  if (base?.version !== 1 || !Array.isArray(base.parts)) throw Error("Invalid base catalog");
  const baseCatalogSha256 = createHash("sha256").update(JSON.stringify(base)).digest("hex");
  const data = readJson(workspacePath);
  const {project, catalog, evidence} = resolveWorkspace(base, data, importReviewedPart);
  const snapshot = workspaceDocument(project, evidence);
  let output;
  if (mode === "inspect") {
    output = {
      format: "pcbwb-workspace-inspection", version: 1, orderReady: false,
      localParts: evidence.map(e => e.candidate.lcsc),
      logical: inspectProject(project, catalog),
      netlist: exportLogicalNetlist(project, catalog)
    };
  } else if (mode === "template") {
    output = {format:"pcbwb-logical-workspace-transaction",version:1,baseWorkspace:snapshot,baseCatalogSha256,edits:[]};
  } else {
    const transaction = readJson(transactionPath);
    if (transaction?.format !== "pcbwb-logical-workspace-transaction" || transaction.version !== 1 ||
        Object.keys(transaction).sort().join(",") !== "baseCatalogSha256,baseWorkspace,edits,format,version" || transaction.baseCatalogSha256 !== baseCatalogSha256 ||
        JSON.stringify(transaction.baseWorkspace) !== JSON.stringify(snapshot))
      throw Error("Stale or invalid base workspace");
    if (!Array.isArray(transaction.edits) || transaction.edits.some(e => !logicalEdits.has(e?.type) || (e.type === "place" && e.view !== "schematic")))
      throw Error("Only logical edits and schematic placement are permitted");
    const next = applyTransaction(project,{version:1,baseProject:project,edits:transaction.edits},catalog);
    output = workspaceDocument(next, evidence);
  }
  const serialized = JSON.stringify(output,null,2);
  if (Buffer.byteLength(serialized) > LIMIT) throw Error("Output exceeds 4 MiB");
  console.log(serialized);
} catch (error) {
  console.error("Workspace logical command rejected: " + error.message);
  process.exitCode = 1;
}
