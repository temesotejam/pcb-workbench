// Portable KiCad review project with project-local independent footprint library.
// Explicit manufacturer references are review geometry, never production approval.
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,cpSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {resolveWorkspace,INDEPENDENT_PREVIEW_SOURCE} from "../site/draft-workspace.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {savedWorkspaceReviewGeometry} from "../site/saved-workspace-review.js";
import {serializeReferenceBoard,referenceReviewRules} from "../site/reference-review-board.js";
import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
import {buildReviewLibrary} from "./independent-review-library.mjs";
import {auditReviewLibrary} from "./audit-independent-review-library.mjs";
const sha=v=>createHash("sha256").update(v).digest("hex");
export const localLibraryTable='(fp_lib_table (version 7) (lib (name "PCBWB_Review") (type "KiCad") (uri "${KIPRJMOD}/library/PCBWB_Review.pretty") (options "") (descr "Independent reference review only")))\n';

export function independentReviewProjectInput(base,doc,footprints){
  const {project,evidence}=resolveWorkspace(base,doc,importReviewedPart);
  const references=evidence.filter(e=>e.preview?.source===INDEPENDENT_PREVIEW_SOURCE&&
    project.components.some(c=>c.lcsc===e.candidate.lcsc)).map(e=>e.preview.independentReference);
  if(!references.length)throw Error("No placed independent reference geometry");
  const libraryIds=new Map(references.map(r=>[r.lcsc,"PCBWB_Review:"+createIndependentFootprintCandidate(r).moduleName]));
  const {parts,paths}=savedWorkspaceReviewGeometry(base,doc,footprints,importReviewedPart);
  const board=serializeReferenceBoard(project,parts,{paths},undefined,2,libraryIds);
  if(Buffer.byteLength(board)>LIMIT)throw Error("Board exceeds review limit");
  return {board,references,covered:project.components.filter(c=>libraryIds.has(c.lcsc)).map(c=>({ref:c.ref,lcsc:c.lcsc})),
    uncovered:project.components.filter(c=>!libraryIds.has(c.lcsc)).map(c=>({ref:c.ref,lcsc:c.lcsc}))};
}

export function exportIndependentReviewProject(base,doc,footprints,output){
  if(existsSync(output))throw Error("Refusing existing review project directory");
  const {board,references,covered,uncovered}=independentReviewProjectInput(base,doc,footprints);
  const stage=mkdtempSync(join(tmpdir(),"pcbwb-independent-project-"));
  try{
    const library=join(stage,"library");
    buildReviewLibrary(references,library);
    const audit=auditReviewLibrary(references,library);
    const files={"reference.kicad_pcb":board,"reference.kicad_dru":referenceReviewRules,
      "reference.kicad_pro":"{}\n","fp-lib-table":localLibraryTable,
      "references.json":JSON.stringify(references,null,2)+"\n",
      "DO_NOT_ORDER.txt":"REVIEW ONLY. Not authenticated, no assembly, solder mask or paste qualification. Do not order.\n"};
    for(const [name,content] of Object.entries(files))writeFileSync(join(stage,name),content,{flag:"wx"});
    const p=spawnSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"],
      {cwd:stage,encoding:"utf8",timeout:60000,maxBuffer:4*1024*1024,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
    if(p.error||p.status!==0)throw Error("KiCad project DRC failed: "+[p.error?.message,p.stderr,p.stdout].filter(Boolean).join("\n").slice(0,8192));
    const drc=readJson(join(stage,"drc.json"));
    if(!Array.isArray(drc.violations)||!Array.isArray(drc.unconnected_items))throw Error("Missing DRC findings");
    for(const [name,content] of Object.entries(files))
      if(sha(readFileSync(join(stage,name)))!==sha(content))throw Error("Review input changed during DRC: "+name);
    if(JSON.stringify(auditReviewLibrary(references,library))!==JSON.stringify(audit))throw Error("Review library changed during DRC");
    const manifest={format:"pcbwb-independent-review-project",version:1,scope:"portable-review-only",
      workspaceSha256:sha(JSON.stringify(doc)),catalogSha256:sha(JSON.stringify(base)),
      footprintsSha256:footprints===undefined?null:sha(JSON.stringify(footprints)),
      covered,uncovered,library:audit,files:Object.fromEntries([...Object.keys(files),"drc.json"].map(name=>[name,sha(readFileSync(join(stage,name)))])),
      findings:drc.violations.length+drc.unconnected_items.length,independentDrcExecuted:true,
      sourceAuthenticated:false,geometryReviewed:false,maskPasteReviewed:false,orderReady:false};
    const manifestText=JSON.stringify(manifest,null,2)+"\n";
    if(Buffer.byteLength(manifestText)>LIMIT)throw Error("Manifest exceeds review limit");
    mkdirSync(output);
    try{
      for(const name of [...Object.keys(files),"drc.json","library"])
        cpSync(join(stage,name),join(output,name),{recursive:name==="library",force:false,errorOnExist:true});
      writeFileSync(join(output,"manifest.json"),manifestText,{flag:"wx"});
    }catch(e){rmSync(output,{recursive:true,force:true});throw e;}
    return manifest;
  }finally{rmSync(stage,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const [cp,wp,out,fp,...extra]=process.argv.slice(2);
  if(!cp||!wp||!out||extra.length)throw Error("Usage: node scripts/workspace-independent-review-project.mjs CATALOG.json WORKSPACE.json NEW_DIRECTORY [FOOTPRINTS.json]");
  console.log(JSON.stringify(exportIndependentReviewProject(readJson(cp),readJson(wp),fp?readJson(fp):undefined,resolve(out)),null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
