// Cross-check the native KiCad POS frame against a hash-bound saved-board
// Gerber outline. Never produces CPL, authenticates sources or grants approval.
import {lstatSync,readFileSync} from "node:fs";
import {join,basename} from "node:path";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {auditOutline} from "./assembly-outline-frame.mjs";

const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const safeRead=(root,name)=>{
  if(typeof name!=="string"||name!==basename(name)||!name||name==="."||name===".."||/[\\/]/.test(name))throw Error("Unsafe file name");
  const path=join(root,name),s=lstatSync(path);
  if(!s.isFile()||s.size<1||s.size>4*1024*1024)throw Error("Invalid review file: "+name);
  const data=readFileSync(path);
  if(data.length!==s.size)throw Error("Review file changed: "+name);
  return data;
};
try{
  const [assemblyDir,plotDir,...extra]=process.argv.slice(2);
  if(!assemblyDir||!plotDir||extra.length)throw Error("Usage: node scripts/workspace-assembly-frame.mjs ASSEMBLY_REVIEW_DIRECTORY PLOT_REVIEW_DIRECTORY");
  const aRaw=safeRead(assemblyDir,"review-manifest.json"),pRaw=safeRead(plotDir,"manifest.json");
  const a=JSON.parse(aRaw),p=JSON.parse(pRaw);
  if(a.format!=="pcbwb-saved-workspace-review-export"||a.version!==1||a.orderReady!==false||
    !["pcbwb-saved-workspace-copper-review","pcbwb-saved-workspace-mask-paste-review","pcbwb-saved-workspace-silkscreen-review"].includes(p.format)||
    p.version!==1||p.orderReady!==false||p.assemblyVerified!==false||p.independentDrcExecuted!==true||
    !/^10\./.test(p.kicadVersion)||a.assemblyReview?.rotationEncoding!=="native-footprint-v1")
    throw Error("Unsupported review bundles");
  for(const k of ["workspaceSha256","catalogSha256","boardSha256","rulesSha256","registeredFootprintsSha256"]){
    if(k==="registeredFootprintsSha256"&&a[k]===undefined&&p[k]===undefined)continue;
    if(!/^[0-9a-f]{64}$/.test(a[k])||a[k]!==p[k])throw Error("Review bundle identity mismatch: "+k);
  }
  const board=safeRead(assemblyDir,"reference.kicad_pcb"),plottedBoard=safeRead(plotDir,"reference.kicad_pcb");
  if(digest(board)!==a.boardSha256||digest(plottedBoard)!==a.boardSha256||
    p.files?.["reference.kicad_pcb"]!==a.boardSha256)throw Error("Board hash mismatch");
  const outline=p.layers?.outline;
  if(!outline||typeof outline.file!=="string"||! /\.(gbr|gm1)$/i.test(outline.file)||
    !/^[0-9a-f]{64}$/.test(outline.sha256)||p.files?.[outline.file]!==outline.sha256)
    throw Error("Missing outline hash");
  const bytes=safeRead(plotDir,outline.file);
  if(digest(bytes)!==outline.sha256)throw Error("Gerber outline hash mismatch");
  if(bytes.some(b=>b>127))throw Error("Non-ASCII Gerber outline");
  const frame=auditOutline(board.toString("utf8"),bytes.toString("ascii"));
  const helper=fileURLToPath(new URL("./workspace_assembly_position.py",import.meta.url));
  const anchor=JSON.parse(execFileSync("python3",[helper,assemblyDir],{encoding:"utf8",timeout:100000,maxBuffer:4*1024*1024}));
  if(anchor.anchorParity!==true||anchor.modelAngleParity!==true||anchor.orderReady!==false||
    anchor.boardSha256!==a.boardSha256||anchor.manifestSha256!==digest(aRaw))
    throw Error("Native POS audit identity mismatch");
  if(digest(safeRead(assemblyDir,"review-manifest.json"))!==digest(aRaw)||
    digest(safeRead(plotDir,"manifest.json"))!==digest(pRaw)||
    digest(safeRead(assemblyDir,"reference.kicad_pcb"))!==a.boardSha256||
    digest(safeRead(plotDir,"reference.kicad_pcb"))!==a.boardSha256||
    digest(safeRead(plotDir,outline.file))!==outline.sha256)
    throw Error("Review bundle changed during audit");
  console.log(JSON.stringify({format:"pcbwb-assembly-outline-frame-review",version:1,
    ...frame,boardSha256:a.boardSha256,assemblyManifestSha256:digest(aRaw),plotManifestSha256:digest(pRaw),
    outlineSha256:outline.sha256,anchorAudit:anchor,scope:"rectangular-outline-and-native-pos-only",
    allGerberLayersVerified:false,centroidVerified:false,rotationVerified:false,assemblyVerified:false,orderReady:false},null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
