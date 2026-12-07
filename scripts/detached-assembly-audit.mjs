// Read-only independent assembly anchor audit of a detached review directory.
import {openSync,closeSync,fstatSync,readSync,constants,mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {LIMIT} from "./workspace-json.mjs";
import {validateDetachedSideProject} from "../site/project-model.js";
import {detachedAssemblyReviewTables,detachedZonedAssemblyReviewTables} from "../site/assembly-review.js";
const sha=data=>createHash("sha256").update(data).digest("hex");
function bounded(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NONBLOCK|constants.O_NOFOLLOW);
  try{
    if(!fstatSync(fd).isFile())throw Error("Not a regular review file");
    const data=Buffer.alloc(LIMIT+1);let n=0;
    while(n<data.length){const k=readSync(fd,data,n,data.length-n,null);if(!k)break;n+=k;}
    if(!n||n>LIMIT)throw Error("Invalid review file size");
    return data.subarray(0,n);
  }finally{closeSync(fd)}
}
const json=data=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));
export function detachedAssemblyAudit(directory,outputDirectory){
  const get=name=>bounded(join(directory,name));
  const provenanceBytes=get("model-provenance.json"),provenance=json(provenanceBytes);
  const manifestBytes=get("manifest.json"),manifest=json(manifestBytes);
  if(provenance.format!=="pcbwb-detached-model-review"||provenance.version!==1||
     provenance.orderReady!==false||provenance.assemblyVerified!==false||
     manifest.format!=="pcbwb-detached-four-layer-review"||manifest.orderReady!==false||
     manifest.assemblyVerified!==false||manifest.independentDrcExecuted!==true||
     provenance.reviewManifestSha256!==sha(manifestBytes))
    throw Error("Unsupported detached review provenance");
  const inputs={};
  for(const name of ["model.json","catalog.json","footprints.json","reference-4layer.kicad_pcb","reference-4layer.kicad_dru"]){
    const bytes=get(name);
    if(sha(bytes)!==provenance.inputs?.[name])throw Error("Detached input hash mismatch: "+name);
    inputs[name]=bytes;
  }
  const board=inputs["reference-4layer.kicad_pcb"],revision=sha(inputs["model.json"]);
  if(manifest.inputSha256?.board!==sha(board)||manifest.inputSha256?.rules!==sha(inputs["reference-4layer.kicad_dru"]))
    throw Error("Detached board/rules manifest mismatch");
  return auditTables(inputs,board,revision,provenanceBytes,manifestBytes,outputDirectory,false);
}

// Explicit zoned entry: audit the very filled board used for Gerber generation,
// not an unrelated zone-free projection. Bind the complete private run.
export function detachedZonedAssemblyAudit(directory,outputDirectory){
  const get=(sub,name)=>bounded(join(directory,sub,name));
  const evidenceBytes=get("","zone-model-review.json"),e=json(evidenceBytes);
  const fillBytes=get("fill","zone-provenance.json"),f=json(fillBytes);
  const manifestBytes=get("review","manifest.json"),m=json(manifestBytes);
  const falseFlags=(obj,keys)=>keys.every(k=>obj?.[k]===false);
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const names=["model.json","catalog.json","footprints.json","unfilled-4layer.kicad_pcb","reference-4layer.kicad_dru","review-manifest.json"];
  if(e.format!=="pcbwb-detached-zone-model-review"||e.version!==1||e.gerberVerified!==true||
     !falseFlags(e,["orderReady","assemblyVerified","stackupQualified","sourceModelParityVerified"])||
     f.format!=="pcbwb-detached-zone-fill-review"||f.version!==1||
     !falseFlags(f,["orderReady","assemblyVerified","stackupQualified","sourceModelParityVerified","gerberVerified"])||
     m.format!=="pcbwb-detached-filled-four-layer-review"||m.version!==1||m.independentDrcExecuted!==true||
     !falseFlags(m,["orderReady","assemblyVerified","stackupQualified","sourceModelParityVerified"])||
     e.fillProvenanceSha256!==sha(fillBytes)||e.reviewManifestSha256!==sha(manifestBytes)||
     !same(e.inputs,f.inputs)||!same(e.zoneParity,f.zoneParity)||
     Object.keys(f.inputs??{}).sort().join("|")!==names.slice().sort().join("|"))
    throw Error("Unsupported detached zoned review provenance");
  const inputs={};
  for(const name of names){
    inputs[name]=get("fill",name);
    if(sha(inputs[name])!==f.inputs[name])throw Error("Detached zoned input hash mismatch: "+name);
  }
  const board=get("review","filled-4layer.kicad_pcb"),revision=sha(inputs["model.json"]),boardHash=sha(board);
  if(boardHash!==sha(get("fill","reference-4layer.kicad_pcb"))||
     boardHash!==e.filledBoardSha256||boardHash!==f.filledBoardSha256||
     boardHash!==m.filledBoardSha256||boardHash!==m.inputSha256?.filledBoard||
     m.inputSha256?.board!==f.inputs["unfilled-4layer.kicad_pcb"]||
     m.inputSha256?.rules!==f.inputs["reference-4layer.kicad_dru"]||
     sha(get("review","drc.json"))!==m.drcSha256||
     sha(get("fill","drc.json"))!==f.drcSha256||
     sha(get("fill","zone-fill-review.json"))!==f.fillReportSha256)
    throw Error("Detached zoned board/evidence hash mismatch");
  return auditTables(inputs,board,revision,evidenceBytes,manifestBytes,outputDirectory,true);
}

function auditTables(inputs,board,revision,provenanceBytes,manifestBytes,outputDirectory,zoned){
  const catalog=json(inputs["catalog.json"]),project=json(inputs["model.json"]);
  validateDetachedSideProject(project,catalog);
  const tables=(zoned?detachedZonedAssemblyReviewTables:detachedAssemblyReviewTables)(project,catalog,revision);
  const temp=mkdtempSync(join(tmpdir(),"pcbwb-detached-assembly-"));
  try{
    const paths=["reference.kicad_pcb","parts.csv","placement.csv"].map(n=>join(temp,n));
    [board,tables.bom,tables.placement].forEach((data,i)=>writeFileSync(paths[i],data,{flag:"wx"}));
    const report=JSON.parse(execFileSync("python3",["-m","scripts.workspace_assembly_position","--detached",...paths,revision,String(tables.count)],{encoding:"utf8",timeout:90000}));
    if(report.format!=="pcbwb-detached-review-anchor-audit"||report.revisionSha256!==revision||
       report.boardSha256!==sha(board)||report.reviewPartsSha256!==sha(tables.bom)||
       report.placementSha256!==sha(tables.placement)||report.anchorParity!==true||
       report.modelAngleParity!==true||report.orderReady!==false||report.assemblyVerified!==false)
      throw Error("Detached assembly audit output mismatch");
    const result={...report,...(zoned?{format:"pcbwb-detached-zoned-review-anchor-audit",zoneModelReviewSha256:sha(provenanceBytes)}:{modelProvenanceSha256:sha(provenanceBytes)}),reviewManifestSha256:sha(manifestBytes),
      catalogSha256:sha(inputs["catalog.json"]),footprintsSha256:sha(inputs["footprints.json"]),
      sourceModelParityVerified:false};
    // Only emit the exact audited bytes, into a caller-owned private directory.
    // Exclusive creation avoids overwriting any existing design or review files.
    if(outputDirectory!==undefined){
      writeFileSync(join(outputDirectory,"review-parts.csv"),tables.bom,{flag:"wx"});
      writeFileSync(join(outputDirectory,"review-placement.csv"),tables.placement,{flag:"wx"});
      writeFileSync(join(outputDirectory,"anchor-audit.json"),JSON.stringify(result,null,2)+"\n",{flag:"wx"});
    }
    return result;
  }finally{rmSync(temp,{recursive:true,force:true})}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const args=process.argv.slice(2),zoned=args[0]==="--zoned";
    if(zoned)args.shift();
    if(![1,2].includes(args.length))throw Error("Usage: node scripts/detached-assembly-audit.mjs [--zoned] REVIEW_DIRECTORY [PRIVATE_OUTPUT_DIRECTORY]");
    console.log(JSON.stringify((zoned?detachedZonedAssemblyAudit:detachedAssemblyAudit)(...args),null,2));
  }catch(e){console.error(e.message);process.exitCode=1}
}
