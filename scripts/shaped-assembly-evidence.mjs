// Offline read-only consumer for explicit shaped assembly directories.
import {readFileSync,lstatSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {isDeepStrictEqual} from "node:util";
import {shapedAssemblyReference} from "./shaped-assembly-reference.mjs";
import {auditShapedPositionBoard} from "./shaped-assembly-anchor-audit.mjs";
import {shapedEvidenceTemplate,shapedEvidenceReview} from "../site/shaped-assembly-evidence.js";
import {observeShapedSuppliers} from "../site/shaped-supplier-observation.js";
import {compareShapedFootprintEvidence} from "../site/shaped-footprint-evidence.js";
import {observeShapedDatasheets} from "./shaped-datasheet-observation.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const sha=v=>createHash("sha256").update(v).digest("hex");
const fail=()=>{throw Error("Shaped assembly evidence source mismatch");};
function readEvidence(path){
 const stat=lstatSync(path);
 if(!stat.isFile()||stat.size<1||stat.size>4*1024*1024)fail();
 const bytes=readFileSync(path);
 if(bytes.length!==stat.size)fail();
 return bytes;
}
export function freshShapedEvidenceSnapshot(directory){
 // Reuse existing inventory, digests, DRC-record and archived anchor checks.
 // Read the actual packaged snapshot, rather than reopening checked files.
 const data=JSON.parse(execFileSync("python3",["-c","import io,json,sys,zipfile\nfrom pathlib import Path\nfrom scripts.hosted_shaped_review import package_shaped_review\nfrom scripts.workspace_assembly_position import read_bounded\nd=Path(sys.argv[1])\ndoc=json.loads(read_bounded(d/\"design.json\"))\nfilled=doc.get(\"format\")==\"pcbwb-shaped-zone-review\"\narchive=package_shaped_review(d,doc,32*1024*1024,assembly_reference=True,filled_zone=filled)\nnames=[\"design.json\",\"reference.kicad_pcb\",\"review-manifest.json\",\"REFERENCE_ONLY-parts.csv\",\"REFERENCE_ONLY-placement.csv\"]\nif filled: names.append(\"bare.kicad_pcb\")\nwith zipfile.ZipFile(io.BytesIO(archive)) as z:\n    print(json.dumps({n:z.read(n).decode(\"utf-8\") for n in names},ensure_ascii=False))\n",resolve(directory)],{cwd:root,encoding:"utf8",timeout:120000,maxBuffer:96*1024*1024}));
 const document=JSON.parse(data["design.json"]),m=JSON.parse(data["review-manifest.json"]);
 const filledZone=document.format==="pcbwb-shaped-zone-review",model=filledZone?document.design:document;
 const board=Buffer.from(data["reference.kicad_pcb"],"utf8");
 const bare=filledZone?data["bare.kicad_pcb"]:data["reference.kicad_pcb"];
 const binding={designSha256:sha(data["design.json"]),boardSha256:sha(board),
   manifestSha256:sha(data["review-manifest.json"]),partsSha256:sha(data["REFERENCE_ONLY-parts.csv"]),
   placementSha256:sha(data["REFERENCE_ONLY-placement.csv"]),bareBoardSha256:filledZone?sha(bare):null,filledZone};
 const {partsCsv,placementCsv,...summary}=shapedAssemblyReference(model,bare,binding.designSha256);
 if(!isDeepStrictEqual(summary,m.assemblyReference)||partsCsv!==data["REFERENCE_ONLY-parts.csv"]||
    placementCsv!==data["REFERENCE_ONLY-placement.csv"])fail();
 // Fresh actual POS on the exact board, not an archived verification claim.
 const fresh=auditShapedPositionBoard(model,board);
 if(!isDeepStrictEqual(JSON.parse(JSON.stringify(fresh.positions)),m.independentAnchorEvidence.positions))fail();
 return {model,binding,positions:fresh.positions,kiCadVersion:fresh.kiCadVersion,kiCadPositionsSha256:fresh.kiCadPositionsSha256};
}
export function reviewShapedEvidence(directory,evidencePath,geometryPath){
 const s=freshShapedEvidenceSnapshot(directory);
 if(evidencePath===undefined){
   if(geometryPath!==undefined)fail();
   return shapedEvidenceTemplate(s.model,s.binding);
 }
 const raw=readEvidence(evidencePath);
 const result=shapedEvidenceReview(s.model,s.binding,s.positions,JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)));
 const report={...result,evidenceSha256:sha(raw),freshIndependentPosAudit:true,kiCadVersion:s.kiCadVersion,
   kiCadPositionsSha256:s.kiCadPositionsSha256,freshIndependentDrc:false,freshGerberAudit:false};
 if(geometryPath!==undefined){
   const geometry=readEvidence(geometryPath);
   report.footprintComparison={...compareShapedFootprintEvidence(s.model,report,JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(geometry))),geometryEvidenceSha256:sha(geometry)};
 }
 return report;
}
// Limit the optional network operation; no credentials, redirects or unbounded body.
async function boundedSupplierFetch(url,options){
 const signal=AbortSignal.any([options.signal,AbortSignal.timeout(6000)].filter(Boolean));
 const response=await fetch(url,{...options,signal,redirect:"error"});
 if(!response.ok)return {ok:false,status:response.status};
 const reader=response.body?.getReader();
 if(!reader)throw Error("Missing supplier response body");
 const chunks=[];let size=0;
 try{
   while(true){
     const {done,value}=await reader.read();if(done)break;
     size+=value.byteLength;
     if(size>1024*1024)throw Error("Supplier response too large");
     chunks.push(Buffer.from(value));
   }
 }finally{await reader.cancel().catch(()=>{});}
 const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)));
 return {ok:true,json:async()=>data};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)try{
 const args=process.argv.slice(2), datasheets=args.at(-1)==="--fetch-datasheets";
 if(datasheets)args.pop();
 const observe=args.at(-1)==="--observe-suppliers";
 if(observe)args.pop();
 let geometryPath;
 if(args.length===4&&args[2]==="--compare-footprints")geometryPath=args.splice(2,2)[1];
 if(![1,2].includes(args.length)||((observe||geometryPath!==undefined)&&args.length!==2)||args.some(x=>x.startsWith("--"))||geometryPath?.startsWith("--")||(datasheets&&geometryPath===undefined))
   throw Error("Usage: node scripts/shaped-assembly-evidence.mjs REVIEW_DIRECTORY [EVIDENCE.json [--compare-footprints GEOMETRY.json] [--observe-suppliers] [--fetch-datasheets]]");
 const report=reviewShapedEvidence(args[0],args[1],geometryPath);
 if(observe)report.supplierObservation=await observeShapedSuppliers(report,{
   fetcher:boundedSupplierFetch,signal:AbortSignal.timeout(45000)});
 if(datasheets)report.datasheetObservation=await observeShapedDatasheets(report);
 console.log(JSON.stringify(report,null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
