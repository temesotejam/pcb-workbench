// Explicit isolated mixed-side copper fill. Never a manufacturing or assembly bundle.
import {lstatSync,mkdtempSync,readFileSync,writeFileSync,renameSync,rmSync,mkdirSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {validateDetachedSideProject} from "../site/project-model.js";
import {referenceRouteFootprints} from "../site/draft-workspace.js";
import {serializeSideAwareReferenceBoard,referenceReviewRules} from "../site/reference-review-board.js";
import {routeCopper} from "../site/route-geometry.js";
const sha=v=>createHash("sha256").update(v).digest("hex");
const absent=p=>{try{lstatSync(p);return false}catch(e){if(e.code==="ENOENT")return true;throw e}};
const json=v=>JSON.stringify(v,null,2)+"\n";
export function detachedZoneFill(catalog,project,footprints,out){
  out=resolve(out);
  if(!absent(out))throw Error("Refusing existing detached zone output");
  if(catalog?.version!==1||!Array.isArray(catalog.parts))throw Error("Invalid base catalog");
  validateDetachedSideProject(project,catalog);
  if(!project.components.length||project.components.length>100||project.nets.length>200||
     !Array.isArray(project.zones)||!project.zones.length||project.zones.length>16)
    throw Error("Detached fill requires 1–100 components, at most 200 nets and 1–16 zones");
  if((project.routes??[]).reduce((n,r)=>n+r.waypoints.length+1+r.waypoints.filter(p=>p.via).length,0)>10000)
    throw Error("Detached model copper limit exceeded");
  const {parts}=referenceRouteFootprints(catalog,project,[],footprints);
  // Strip only the zone outlines for the existing strict zone-free serializer.
  // The full validated model and exact outlines remain bound to the fill input.
  const bare={...project,zones:[]};
  const board=serializeSideAwareReferenceBoard(bare,parts);
  const expectedViaDrills=(bare.routes??[]).flatMap(r=>routeCopper(bare,{parts},r,{allowBottom:true}).vias.map(v=>({x:v.x,y:v.y,drill:v.drill})));
  const inputs={"model.json":json(project),"catalog.json":json(catalog),"footprints.json":json(footprints),
    "unfilled-4layer.kicad_pcb":board,"reference-4layer.kicad_dru":referenceReviewRules};
  const manifest={format:"pcbwb-native-four-layer-zone-fill-input",version:1,scope:"review-only",
    copperLayers:["F.Cu","In1.Cu","In2.Cu","B.Cu"],maskViaPolicy:"tented",
    expectedViaDrills,vias:expectedViaDrills.length,expectedZones:project.zones,
    boardSha256:sha(board),rulesSha256:sha(referenceReviewRules),modelSha256:sha(inputs["model.json"]),
    orderReady:false};
  inputs["review-manifest.json"]=json(manifest);
  if(Object.values(inputs).some(v=>Buffer.byteLength(v)>LIMIT))throw Error("Detached zone input exceeds 4 MiB");
  const temp=mkdtempSync(join(dirname(out),".detached-zone-"));
  try{
    const source=join(temp,"source"),filled=join(temp,"filled");
    mkdirSync(source);
    const engineInputs={"reference-4layer.kicad_pcb":board,"reference-4layer.kicad_dru":referenceReviewRules,
      "review-manifest.json":inputs["review-manifest.json"]};
    for(const [name,data] of Object.entries(engineInputs))writeFileSync(join(source,name),data,{flag:"wx"});
    const report=JSON.parse(execFileSync("python3",["-m","scripts.native_zone_fill",source,filled],
      {encoding:"utf8",timeout:180000}));
    if(report.format!=="pcbwb-native-four-layer-zone-fill-review"||report.version!==1||
       report.orderReady!==false||report.gerberVerified!==false||report.stackupQualified!==false||
       Object.entries(engineInputs).some(([name,data])=>report.inputSha256?.[name]!==sha(data))||
       report.filledBoardSha256!==sha(readFileSync(join(filled,"reference-4layer.kicad_pcb")))||
       report.drcSha256!==sha(readFileSync(join(filled,"drc.json")))||
       sha(readFileSync(join(filled,"reference-4layer.kicad_dru")))!==sha(referenceReviewRules)||
       !Array.isArray(report.zoneParity)||report.zoneParity.length!==project.zones.length)
      throw Error("Detached zone fill result mismatch");
    const layer={top:"F.Cu",inner1:"In1.Cu",inner2:"In2.Cu",bottom:"B.Cu"};
    for(const z of project.zones){
      const rows=report.zoneParity.filter(row=>row.id===z.id);
      if(rows.length!==1||rows[0].net!==z.net||rows[0].layer!==layer[z.layer]||
         !Number.isFinite(rows[0].polygonAreaMm2)||rows[0].polygonAreaMm2<=0)
        throw Error("Detached zone parity mismatch: "+z.id);
    }
    for(const [name,data] of Object.entries(inputs)){
      if(name!=="reference-4layer.kicad_dru")writeFileSync(join(filled,name),data,{flag:"wx"});
    }
    const provenance={format:"pcbwb-detached-zone-fill-review",version:1,
      scope:"KiCad filled board and bounded polygon audit only",
      inputs:Object.fromEntries(Object.entries(inputs).map(([name,data])=>[name,sha(data)])),
      filledBoardSha256:report.filledBoardSha256,drcSha256:report.drcSha256,
      fillReportSha256:sha(readFileSync(join(filled,"zone-fill-review.json"))),
      zoneParity:report.zoneParity,gerberVerified:false,sourceModelParityVerified:false,
      assemblyVerified:false,stackupQualified:false,orderReady:false};
    writeFileSync(join(filled,"zone-provenance.json"),json(provenance),{flag:"wx"});
    if(!absent(out))throw Error("Refusing existing detached zone output");
    renameSync(filled,out);
    return provenance;
  }finally{rmSync(temp,{recursive:true,force:true})}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [catalog,model,footprints,out,...extra]=process.argv.slice(2);
    if(!catalog||!model||!footprints||!out||extra.length)throw Error("Usage: node scripts/detached-zone-fill.mjs CATALOG.json MODEL.json FOOTPRINTS.json NEW_DIRECTORY");
    console.log(json(detachedZoneFill(readJson(catalog),readJson(model),readJson(footprints),out)));
  }catch(e){console.error(e.message);process.exitCode=1}
}
