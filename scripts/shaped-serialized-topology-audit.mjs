// Read-only independent topology check of an existing bare shaped review directory.
import {readFileSync,lstatSync} from "node:fs";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {auditSerializedCircuitTopology} from "../library/shaped-serialized-topology.js";
const sha=b=>createHash("sha256").update(b).digest("hex");
const decode=b=>new TextDecoder("utf-8",{fatal:true}).decode(b);
const read=path=>{
  const s=lstatSync(path);
  if(!s.isFile()||!s.size||s.size>4*1024*1024)throw Error("Invalid topology audit file");
  const b=readFileSync(path);
  if(b.length!==s.size)throw Error("Topology audit file changed");
  return b;
};
export function auditShapedTopologyDirectory(directory,contractPath){
  const raw=read(join(directory,"review-manifest.json")),m=JSON.parse(decode(raw));
  if(m.format!=="pcbwb-shaped-plated-fabrication-review"||m.version!==1||m.status!=="review-only"||
    m.orderReady!==false||m.manufacturingQualified!==false||m.independentDrcExecuted!==true||
    m.drc?.errors!==0||m.drc?.unconnected!==0)throw Error("Expected bare shaped review-only DRC record");
  const get=name=>{
    const b=read(join(directory,name)),f=m.files?.[name];
    if(f?.bytes!==b.length||f?.sha256!==sha(b))throw Error("Topology audit file identity mismatch: "+name);
    return b;
  };
  const design=get("design.json"),board=get("reference.kicad_pcb"),contract=read(contractPath);
  const model=JSON.parse(decode(design));
  if(m.copperLayers!==(model.version===2?4:2))throw Error("Topology audit layer mismatch");
  return {...auditSerializedCircuitTopology(model,decode(board),JSON.parse(decode(contract))),
    designSha256:sha(design),boardSha256:sha(board),manifestSha256:sha(raw),contractSha256:sha(contract),
    archiveAuthenticated:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)try{
  if(process.argv.length!==4)throw Error("Usage: node scripts/shaped-serialized-topology-audit.mjs REVIEW_DIRECTORY CONTRACT.json");
  const result=auditShapedTopologyDirectory(process.argv[2],process.argv[3]);
  console.log(JSON.stringify(result,null,2));
  if(!result.allMatch)process.exitCode=1;
}catch(e){console.error(e.message);process.exitCode=1;}
