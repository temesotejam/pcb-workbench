// Exact snapshot-bound identity report for an independent design; no order files.
import {readFileSync,lstatSync} from "node:fs";
import {createHash} from "node:crypto";
import {shapedCatalogBomPreflight,shapedExplicitThtBomPreflight,shapedCatalogBomTable} from "../site/shaped-catalog-bom-preflight.js";
const read=path=>{
  const st=lstatSync(path);
  if(!st.isFile()||!st.size||st.size>8*1024*1024)throw Error("Invalid input file");
  const raw=readFileSync(path);
  if(raw.length!==st.size)throw Error("Input changed while reading");
  return {data:JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)),sha256:createHash("sha256").update(raw).digest("hex")};
};
try{
  const args=process.argv.slice(2),table=args.at(-1)==="--review-bom";
  if(table)args.pop();
  if(![2,3].includes(args.length)||args.some(a=>a.startsWith("--")))throw Error("Usage: node scripts/shaped-catalog-bom-preflight.mjs DESIGN.json CATALOG.json [THT_BINDINGS.json] [--review-bom]");
  const design=read(args[0]),catalog=read(args[1]);
  const binding=args.length===3?read(args[2]):null;
  const report=binding?shapedExplicitThtBomPreflight(design.data,catalog.data,binding.data,design.sha256):shapedCatalogBomPreflight(design.data,catalog.data);
  console.log(JSON.stringify({...report,designSha256:design.sha256,catalogFileSha256:catalog.sha256,...(binding?{bindingFileSha256:binding.sha256}:{}),...(table?{bomPreview:shapedCatalogBomTable(design.data,catalog.data,binding?.data??null,design.sha256)}:{})},null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
