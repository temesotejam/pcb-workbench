import { readFileSync } from "node:fs";
import { importReviewedPart } from "../library/reviewed-part-import.js";

const paths = process.argv.slice(2);
try {
  if (paths.length !== 3 || paths.some(p => p.startsWith("--")))
    throw new Error("Usage: node scripts/import-reviewed-part.mjs CATALOG.json REQUEST.json CANDIDATE.json");
  const [catalog, request, candidate] = paths.map(p => JSON.parse(readFileSync(p, "utf8")));
  // stdout only; caller explicitly reviews the proposed catalog diff.
  console.log(JSON.stringify(importReviewedPart(catalog, request, candidate), null, 2));
} catch (error) {
  console.error("Reviewed draft import rejected: " + error.message);
  process.exitCode = 1;
}
