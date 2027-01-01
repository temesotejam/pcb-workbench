// Exact snapshot-bound identity report for an independent design; no order files.
import {readFileSync,lstatSync} from "node:fs";
import {createHash} from "node:crypto";
import {shapedCatalogBomPreflight} from "../site/shaped-catalog-bom-preflight.js";
const read=path=>{
  const st=lstatSync(path);
  if(!st.isFile()||!st.size||st.size>8*1024*1024)throw Error("Invalid input file");
  const raw=readFileSync(path);
  if(raw.length!==st.size)throw Error("Input changed while reading");
  return {data:JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)),sha256:createHash("sha256").update(raw).digest("hex")};
};
try{
  if(process.argv.length!==4)throw Error("Usage: node scripts/shaped-catalog-bom-preflight.mjs DESIGN.json CATALOG.json");
  const design=read(process.argv[2]),catalog=read(process.argv[3]);
  const report=shapedCatalogBomPreflight(design.data,catalog.data);
  console.log(JSON.stringify({...report,designSha256:design.sha256,catalogFileSha256:catalog.sha256},null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
