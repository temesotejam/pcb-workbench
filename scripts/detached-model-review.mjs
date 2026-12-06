// Detached native JSON -> verified four-layer review bundle. Not workspace admission.
import {lstatSync,mkdtempSync,readFileSync,writeFileSync,renameSync,rmSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {validateDetachedSideProject} from "../site/project-model.js";
import {referenceRouteFootprints} from "../site/draft-workspace.js";
import {serializeSideAwareReferenceBoard,referenceReviewRules} from "../site/reference-review-board.js";
const sha=v=>createHash("sha256").update(v).digest("hex");
const absent=p=>{try{lstatSync(p);return false}catch(e){if(e.code==="ENOENT")return true;throw e}};
export function detachedModelReview(catalog,project,footprints,out){
  out=resolve(out);
  if(!absent(out))throw Error("Refusing existing detached model output");
  if(catalog?.version!==1||!Array.isArray(catalog.parts))throw Error("Invalid base catalog");
  validateDetachedSideProject(project,catalog);
  if(!project.components.length||project.components.length>100||project.nets.length>200||project.zones?.length)
    throw Error("Detached model review requires 1–100 components, at most 200 nets, no zones");
  if((project.routes??[]).reduce((n,r)=>n+r.waypoints.length+1+r.waypoints.filter(p=>p.via).length,0)>10000)
    throw Error("Detached model copper limit exceeded");
  const {parts}=referenceRouteFootprints(catalog,project,[],footprints);
  const board=serializeSideAwareReferenceBoard(project,parts);
  const inputs={"model.json":JSON.stringify(project,null,2)+"\n","catalog.json":JSON.stringify(catalog,null,2)+"\n","footprints.json":JSON.stringify(footprints,null,2)+"\n","reference-4layer.kicad_pcb":board,"reference-4layer.kicad_dru":referenceReviewRules};
  if(Object.values(inputs).some(v=>Buffer.byteLength(v)>LIMIT))throw Error("Detached review input exceeds 4 MiB");
  const temp=mkdtempSync(join(dirname(out),".detached-model-"));
  try{
    for(const [name,data] of Object.entries(inputs))writeFileSync(join(temp,name),data,{flag:"wx"});
    const review=join(temp,"review");
    const report=JSON.parse(execFileSync("python3",["-m","scripts.detached_review_plot",join(temp,"reference-4layer.kicad_pcb"),join(temp,"reference-4layer.kicad_dru"),review],{encoding:"utf8",timeout:180000}));
    if(report.orderReady!==false||report.independentDrcExecuted!==true||
       report.inputSha256.board!==sha(board)||report.inputSha256.rules!==sha(referenceReviewRules))
      throw Error("Detached review result does not match model-generated board");
    for(const [name,data] of Object.entries(inputs))writeFileSync(join(review,name),data,{flag:"wx"});
    const provenance={format:"pcbwb-detached-model-review",version:1,
      scope:"validated native model and registered footprint snapshot; serialized geometry review only",
      inputs:Object.fromEntries(Object.entries(inputs).map(([name,data])=>[name,sha(data)])),
      reviewManifestSha256:sha(readFileSync(join(review,"manifest.json"))),
      sourceModelParityVerified:false,assemblyVerified:false,orderReady:false};
    writeFileSync(join(review,"model-provenance.json"),JSON.stringify(provenance,null,2)+"\n",{flag:"wx"});
    if(!absent(out))throw Error("Refusing existing detached model output");
    renameSync(review,out);
    return provenance;
  }finally{rmSync(temp,{recursive:true,force:true})}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [catalog,model,footprints,out,...extra]=process.argv.slice(2);
    if(!catalog||!model||!footprints||!out||extra.length)throw Error("Usage: node scripts/detached-model-review.mjs CATALOG.json MODEL.json FOOTPRINTS.json NEW_DIRECTORY");
    console.log(JSON.stringify(detachedModelReview(readJson(catalog),readJson(model),readJson(footprints),out),null,2));
  }catch(e){console.error(e.message);process.exitCode=1}
}
