// Audit actual KiCad positions of the exact independent-library board.
import {openSync,closeSync,fstatSync,readSync,constants,mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {independentReviewProjectInput} from "./workspace-independent-review-project.mjs";
import {resolveWorkspace} from "../site/draft-workspace.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {assemblyReviewTables} from "../site/assembly-review.js";
const sha=data=>createHash("sha256").update(data).digest("hex");
const json=data=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));
function bounded(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NONBLOCK|constants.O_NOFOLLOW);
  try{
    if(!fstatSync(fd).isFile())throw Error("Expected regular review file");
    const bytes=Buffer.alloc(LIMIT+1);let n=0;
    while(n<bytes.length){const k=readSync(fd,bytes,n,bytes.length-n,null);if(!k)break;n+=k;}
    if(!n||n>LIMIT)throw Error("Invalid review file size");
    return bytes.subarray(0,n);
  }finally{closeSync(fd)}
}
export function verifyAnchorInputs(manifest,expected,hashes,drc){
  if(manifest.format!=="pcbwb-independent-review-project"||manifest.version!==1||
     manifest.scope!=="portable-review-only"||manifest.orderReady!==false||
     manifest.independentDrcExecuted!==true||manifest.findings!==0||
     !Array.isArray(manifest.uncovered)||manifest.uncovered.length||
     expected.uncovered.length||manifest.processDeclarations?.allComponentsCovered!==true||
     !Array.isArray(drc.violations)||drc.violations.length||
     !Array.isArray(drc.unconnected_items)||drc.unconnected_items.length)
    throw Error("Complete zero-finding independent review required");
  if(manifest.workspaceSha256!==hashes.workspace||manifest.catalogSha256!==hashes.catalog||
     manifest.footprintsSha256!==hashes.footprints||
     manifest.files?.["reference.kicad_pcb"]!==hashes.board||
     manifest.files?.["drc.json"]!==hashes.drc||
     JSON.stringify(manifest.covered)!==JSON.stringify(expected.covered))
    throw Error("Independent review source or board mismatch");
}
export function independentAnchorAudit(base,doc,footprints,directory,output){
  const manifestBytes=bounded(join(directory,"manifest.json")),manifest=json(manifestBytes);
  const board=bounded(join(directory,"reference.kicad_pcb")),drcBytes=bounded(join(directory,"drc.json"));
  const expected=independentReviewProjectInput(base,doc,footprints);
  const hashes={workspace:sha(JSON.stringify(doc)),catalog:sha(JSON.stringify(base)),
    footprints:footprints===undefined?null:sha(JSON.stringify(footprints)),board:sha(board),drc:sha(drcBytes)};
  verifyAnchorInputs(manifest,expected,hashes,json(drcBytes));
  // Compare reserialized bytes, not just hashes provided in the manifest.
  if(hashes.board!==sha(expected.board))throw Error("Independent review source or board mismatch");
  const {project,catalog}=resolveWorkspace(base,doc,importReviewedPart);
  const revision=sha(JSON.stringify({workspace:doc,catalog}));
  const tables=assemblyReviewTables(project,catalog,revision);
  const temp=mkdtempSync(join(tmpdir(),"pcbwb-independent-anchor-"));
  try{
    const paths=["reference.kicad_pcb","parts.csv","placement.csv"].map(n=>join(temp,n));
    [board,tables.bom,tables.placement].forEach((data,i)=>writeFileSync(paths[i],data,{flag:"wx"}));
    const result=JSON.parse(execFileSync("python3",["-m","scripts.workspace_assembly_position","--detached",...paths,revision,String(tables.count)],
      {encoding:"utf8",timeout:90000,maxBuffer:LIMIT}));
    if(result.format!=="pcbwb-detached-review-anchor-audit"||result.revisionSha256!==revision||
       result.boardSha256!==hashes.board||result.reviewPartsSha256!==sha(tables.bom)||
       result.placementSha256!==sha(tables.placement)||result.reviewPartsCount!==tables.count||
       result.reviewPartsPlacementParity!==true||result.anchorParity!==true||result.modelAngleParity!==true||
       !Array.isArray(result.placements)||result.placements.length!==tables.count||
       ["orderReady","centroidVerified","rotationVerified","assemblyVerified"].some(k=>result[k]!==false))
      throw Error("Independent anchor audit output mismatch");
    if(!manifestBytes.equals(bounded(join(directory,"manifest.json")))||
       !board.equals(bounded(join(directory,"reference.kicad_pcb")))||
       !drcBytes.equals(bounded(join(directory,"drc.json"))))
      throw Error("Independent review input changed during audit");
    const report={...result,format:"pcbwb-independent-review-anchor-audit",
      reviewManifestSha256:sha(manifestBytes),workspaceSha256:hashes.workspace,catalogSha256:hashes.catalog,
      footprintsSha256:hashes.footprints,scope:"model-anchor-and-angle-only-not-jlcpcb-cpl",
      sourceAuthenticated:false,drcRerun:false};
    // No overwrite; publish report last. An interrupted output is incomplete.
    if(output!==undefined){
      mkdirSync(output);
      writeFileSync(join(output,"REVIEW_ONLY-parts.csv"),tables.bom,{flag:"wx"});
      writeFileSync(join(output,"REVIEW_ONLY-placement.csv"),tables.placement,{flag:"wx"});
      writeFileSync(join(output,"anchor-audit.json"),JSON.stringify(report,null,2)+"\n",{flag:"wx"});
    }
    return report;
  }finally{rmSync(temp,{recursive:true,force:true})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const [cp,wp,review,out,fp,...extra]=process.argv.slice(2);
  if(!cp||!wp||!review||!out||extra.length)throw Error("Usage: node scripts/independent-review-anchor-audit.mjs CATALOG.json WORKSPACE.json REVIEW_DIRECTORY NEW_OUTPUT_DIRECTORY [FOOTPRINTS.json]");
  console.log(JSON.stringify(independentAnchorAudit(readJson(cp),readJson(wp),fp?readJson(fp):undefined,resolve(review),resolve(out)),null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
