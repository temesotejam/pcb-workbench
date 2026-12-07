// One private fill + plot run, with exact evidence bindings. Review only.
import {lstatSync,mkdtempSync,readFileSync,writeFileSync,renameSync,rmSync,readdirSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readJson} from "./workspace-json.mjs";
import {detachedZoneFill} from "./detached-zone-fill.mjs";

const sha=v=>createHash("sha256").update(v).digest("hex");
const absent=p=>{try{lstatSync(p);return false}catch(e){if(e.code==="ENOENT")return true;throw e}};
const digest=p=>{
  const s=lstatSync(p);
  if(!s.isFile()||!s.size||s.size>32*1024*1024)throw Error("Invalid detached zone review evidence");
  return sha(readFileSync(p));
};
const layers=["F.Cu","In1.Cu","In2.Cu","B.Cu"];
const allLayers=[...layers,"F.Mask","B.Mask","F.Paste","B.Paste","F.SilkS","B.SilkS","Edge.Cuts"];
const inputNames=["model.json","catalog.json","footprints.json","unfilled-4layer.kicad_pcb","reference-4layer.kicad_dru","review-manifest.json"];
const sameKeys=(obj,keys)=>obj&&Object.keys(obj).sort().join("|")===[...keys].sort().join("|");

export function detachedZoneReview(catalog,project,footprints,out){
  out=resolve(out);
  if(!absent(out))throw Error("Refusing existing detached zone review output");
  const temp=mkdtempSync(join(dirname(out),".detached-zone-review-"));
  try{
    const fill=join(temp,"fill"),review=join(temp,"review");
    const f=detachedZoneFill(catalog,project,footprints,fill);
    const original=join(fill,"unfilled-4layer.kicad_pcb"),filled=join(fill,"reference-4layer.kicad_pcb"),
      rules=join(fill,"reference-4layer.kicad_dru");
    const verifyFill=()=>{
      if(f.format!=="pcbwb-detached-zone-fill-review"||f.version!==1||f.orderReady!==false||
         f.gerberVerified!==false||f.assemblyVerified!==false||f.stackupQualified!==false||
         !sameKeys(f.inputs,inputNames)||inputNames.some(n=>digest(join(fill,n))!==f.inputs[n])||
         digest(filled)!==f.filledBoardSha256||digest(join(fill,"drc.json"))!==f.drcSha256||
         digest(join(fill,"zone-fill-review.json"))!==f.fillReportSha256||
         JSON.stringify(readJson(join(fill,"zone-provenance.json")))!==JSON.stringify(f))
        throw Error("Detached fill evidence mismatch");
    };
    verifyFill();
    const p=JSON.parse(execFileSync("python3",["-m","scripts.detached_review_plot","--filled",filled,original,rules,review],
      {encoding:"utf8",timeout:180000}));
    verifyFill();
    if(p.format!=="pcbwb-detached-filled-four-layer-review"||p.version!==1||
       p.orderReady!==false||p.assemblyVerified!==false||p.stackupQualified!==false||
       p.sourceModelParityVerified!==false||p.independentDrcExecuted!==true||
       p.inputSha256?.board!==f.inputs["unfilled-4layer.kicad_pcb"]||
       p.inputSha256?.rules!==f.inputs["reference-4layer.kicad_dru"]||
       p.inputSha256?.filledBoard!==f.filledBoardSha256||p.filledBoardSha256!==f.filledBoardSha256||
       digest(join(review,"filled-4layer.kicad_pcb"))!==f.filledBoardSha256||
       digest(join(review,"drc.json"))!==p.drcSha256||
       JSON.stringify(readJson(join(review,"manifest.json")))!==JSON.stringify(p)||
       !sameKeys(p.layers,allLayers)||!sameKeys(p.stackParity?.zoneCopperParity,layers))
      throw Error("Detached filled plot evidence mismatch");
    for(const layer of layers){
      const count=f.zoneParity.filter(z=>z.layer===layer).reduce((n,z)=>n+z.filledPolygons,0);
      if(!Number.isSafeInteger(count)||p.stackParity.zoneCopperParity[layer].regions!==count)
        throw Error("Detached fill/plot contour count mismatch: "+layer);
    }
    const plots=join(review,"plots"),names=readdirSync(plots);
    if(!sameKeys(p.files,names)||names.some(n=>digest(join(plots,n))!==p.files[n])||
       allLayers.some(l=>p.files[p.layers[l].file]!==p.layers[l].sha256))
      throw Error("Detached plot file evidence mismatch");
    const evidence={format:"pcbwb-detached-zone-model-review",version:1,
      scope:"private model-to-fill-to-plot review; no factory or source semantic qualification",
      inputs:f.inputs,filledBoardSha256:f.filledBoardSha256,
      fillProvenanceSha256:digest(join(fill,"zone-provenance.json")),
      reviewManifestSha256:digest(join(review,"manifest.json")),
      zoneParity:f.zoneParity,gerberVerified:true,sourceModelParityVerified:false,
      assemblyVerified:false,stackupQualified:false,orderReady:false};
    writeFileSync(join(temp,"zone-model-review.json"),JSON.stringify(evidence,null,2)+"\n",{flag:"wx"});
    if(!absent(out))throw Error("Refusing existing detached zone review output");
    renameSync(temp,out);
    return evidence;
  }finally{rmSync(temp,{recursive:true,force:true})}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [catalog,model,footprints,out,...extra]=process.argv.slice(2);
    if(!catalog||!model||!footprints||!out||extra.length)
      throw Error("Usage: node scripts/detached-zone-review.mjs CATALOG.json MODEL.json FOOTPRINTS.json NEW_DIRECTORY");
    console.log(JSON.stringify(detachedZoneReview(readJson(catalog),readJson(model),readJson(footprints),out),null,2));
  }catch(e){console.error(e.message);process.exitCode=1}
}
