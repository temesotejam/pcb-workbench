import { readFileSync } from "node:fs";
import { appendDraftCatalog } from "../library/draft-catalog.js";

if (process.argv.length !== 4) {
  console.error("Usage: node scripts/import-draft-catalog.mjs CATALOG.json CANDIDATES.json");
  process.exitCode = 1;
} else {
  try {
    const [catalog,candidates] = process.argv.slice(2).map(path=>JSON.parse(readFileSync(path,"utf8")));
    // stdout only: review the diff before replacing the source catalog.
    console.log(JSON.stringify(appendDraftCatalog(catalog,candidates),null,2));
  } catch (error) {
    console.error("Draft catalog import rejected: "+error.message);
    process.exitCode = 1;
  }
}
