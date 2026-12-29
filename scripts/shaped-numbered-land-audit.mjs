// Read-only, explicit independent land-pattern comparison for shaped review archives.
import {readFileSync,lstatSync} from "node:fs";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {boundShapedNumberedLands} from "../library/shaped-numbered-land-audit.js";
export {auditShapedNumberedLands} from "../library/shaped-numbered-land-audit.js";

const sha=b=>createHash("sha256").update(b).digest("hex");
const decode=b=>new TextDecoder("utf-8",{fatal:true}).decode(b);
function read(path,limit){
  const st=lstatSync(path);
  if(!st.isFile()||!st.size||st.size>limit)throw Error("Invalid land audit file");
  const b=readFileSync(path);
  if(b.length!==st.size)throw Error("Land audit file changed");
  return b;
}
export function auditShapedLandDirectory(directory,referencePath){
  const raw=read(join(directory,"review-manifest.json"),4*1024*1024),m=JSON.parse(decode(raw));
  const bare=m.format==="pcbwb-shaped-plated-fabrication-review";
  if(!bare&&!["pcbwb-shaped-zone-plot-review","pcbwb-shaped-zone-assembly-review","pcbwb-shaped-zone-fill-review"].includes(m.format))
    throw Error("Unsupported shaped review manifest");
  if(m.version!==1||m.status!=="review-only"||m.orderReady!==false||m.manufacturingQualified!==false||
     m.independentDrcExecuted!==true||m.drc?.errors!==0||m.drc?.unconnected!==0)
    throw Error("Expected independent review-only DRC evidence");
  const get=name=>{
    const b=read(join(directory,name),32*1024*1024),record=m.files?.[name];
    if(record?.bytes!==b.length||record?.sha256!==sha(b))throw Error("Shaped land audit file identity mismatch: "+name);
    return b;
  };
  const design=get("design.json"),board=get("reference.kicad_pcb"),refs=read(referencePath,4*1024*1024);
  const parsed=JSON.parse(decode(design)),model=bare?parsed:parsed.design;
  if(m.copperLayers!==(model?.version===2?4:2))throw Error("Shaped land audit layer mismatch");
  return boundShapedNumberedLands(model,decode(board),JSON.parse(decode(refs)),{
    designSha256:sha(design),boardSha256:sha(board),manifestSha256:sha(raw),referencesSha256:sha(refs)});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    if(process.argv.length!==4)throw Error("Usage: node scripts/shaped-numbered-land-audit.mjs REVIEW_DIRECTORY REFERENCES.json");
    const result=auditShapedLandDirectory(process.argv[2],process.argv[3]);
    console.log(JSON.stringify(result,null,2));
    if(!result.allSelectedMatch)process.exitCode=1;
  }catch(e){console.error(e.message);process.exitCode=1;}
}
