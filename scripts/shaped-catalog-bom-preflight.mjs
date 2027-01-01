// Exact snapshot-bound identity report for an independent design; no order files.
import {readFileSync,lstatSync} from "node:fs";
import {createHash} from "node:crypto";
import {shapedCatalogBomPreflight,shapedExplicitThtBomPreflight} from "../site/shaped-catalog-bom-preflight.js";
const read=path=>{
  const st=lstatSync(path);
  if(!st.isFile()||!st.size||st.size>8*1024*1024)throw Error("Invalid input file");
  const raw=readFileSync(path);
  if(raw.length!==st.size)throw Error("Input changed while reading");
  return {data:JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)),sha256:createHash("sha256").update(raw).digest("hex")};
};
try{
  if(![4,5].includes(process.argv.length))throw Error("Usage: node scripts/shaped-catalog-bom-preflight.mjs DESIGN.json CATALOG.json [THT_BINDINGS.json]");
  const design=read(process.argv[2]),catalog=read(process.argv[3]);
  const binding=process.argv.length===5?read(process.argv[4]):null;
  const report=binding?shapedExplicitThtBomPreflight(design.data,catalog.data,binding.data,design.sha256):shapedCatalogBomPreflight(design.data,catalog.data);
  console.log(JSON.stringify({...report,designSha256:design.sha256,catalogFileSha256:catalog.sha256,...(binding?{bindingFileSha256:binding.sha256}:{})},null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
