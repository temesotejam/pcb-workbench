import { readFileSync } from "node:fs";
import { appendDraftCatalog, verifyDraftCatalog } from "../library/draft-catalog.js";

const args = process.argv.slice(2);
const check = args[0] === "--check";
const paths = check ? args.slice(1) : args;
if (paths.length !== 2 || paths.some(p=>p.startsWith("--"))) {
  console.error("Usage: node scripts/import-draft-catalog.mjs [--check] CATALOG.json CANDIDATES.json");
  process.exitCode = 1;
} else {
  try {
    const [catalog,candidates] = paths.map(path=>JSON.parse(readFileSync(path,"utf8")));
    // stdout only: never overwrite the source catalog.
    const result = check ? verifyDraftCatalog(catalog,candidates) : appendDraftCatalog(catalog,candidates);
    console.log(JSON.stringify(result,null,2));
  } catch (error) {
    console.error("Draft catalog "+(check?"verification":"import")+" rejected: "+error.message);
    process.exitCode = 1;
  }
}
