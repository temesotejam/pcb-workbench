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
import {observeShapedSuppliers,boundedShapedSupplierFetcher} from "../site/shaped-supplier-observation.js";
import {compareShapedFootprintEvidence} from "../site/shaped-footprint-evidence.js";
import {observeShapedDatasheets} from "./shaped-datasheet-observation.mjs";
import {auditShapedPinConnections} from "../site/shaped-pin-connections.js";
import {shapedJlcpcbPreview} from "./shaped-jlcpcb-preview.mjs";
import {crossCheckShapedCatalogPlacement} from "../site/shaped-catalog-bom-preflight.js";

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
export function freshShapedEvidenceSnapshot(directory,{verifyOutline=false}={}){
 // Reuse existing inventory, digests, DRC-record and archived anchor checks.
 // Read the actual packaged snapshot, rather than reopening checked files.
 const data=JSON.parse(execFileSync("python3",["-c","import io,json,sys,zipfile\nfrom pathlib import Path\nfrom scripts.hosted_shaped_review import package_shaped_review\nfrom scripts.workspace_assembly_position import read_bounded\nd=Path(sys.argv[1])\ndoc=json.loads(read_bounded(d/\"design.json\"))\nfilled=doc.get(\"format\")==\"pcbwb-shaped-zone-review\"\narchive=package_shaped_review(d,doc,32*1024*1024,assembly_reference=True,filled_zone=filled)\nnames=[\"design.json\",\"reference.kicad_pcb\",\"review-manifest.json\",\"REFERENCE_ONLY-parts.csv\",\"REFERENCE_ONLY-placement.csv\"]\nif filled: names.append(\"bare.kicad_pcb\")\nwith zipfile.ZipFile(io.BytesIO(archive)) as z:\n    data={n:z.read(n).decode(\"utf-8\") for n in names}\n    if sys.argv[2]==\"yes\":\n        from scripts.mixed_copper_audit import audit_mixed_outline\n        import hashlib,re\n        m=json.loads(data[\"review-manifest.json\"])\n        g=m[\"plotEvidence\"][\"gerber\"] if filled else m[\"audit\"][\"gerber\"]\n        name=\"plots/\"+g[\"outlineIdentity\"][\"file\"]\n        raw=z.read(name); h=hashlib.sha256(raw).hexdigest()\n        gerber=raw.decode(\"ascii\")\n        tags=re.findall(r\"TF[.]FileFunction,([^*]+)[*]\",gerber)\n        if h!=g[\"outlineIdentity\"][\"sha256\"] or len(tags)!=1 or not re.fullmatch(r\"Profile,(?:NP|P)\",tags[0]): raise ValueError(\"Shaped outline identity mismatch\")\n        model=doc[\"design\"] if filled else doc\n        geometry=audit_mixed_outline({k:model[\"board\"][k] for k in (\"width\",\"height\")},gerber)\n        if geometry!=g[\"outlineGeometry\"]: raise ValueError(\"Shaped outline geometry mismatch\")\n        data[\"outlineFrame\"]={\"sha256\":h,\"file\":name,\"outlineGeometry\":geometry,\"modelCenterInPosAndGerberMm\":[100,-100],\"posAndGerberOutlineFrameVerified\":True,\"factoryOriginVerified\":False}\n    print(json.dumps(data,ensure_ascii=False))\n",resolve(directory),verifyOutline?"yes":"no"],{cwd:root,encoding:"utf8",timeout:120000,maxBuffer:96*1024*1024}));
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
 return {model,binding,positions:fresh.positions,kiCadVersion:fresh.kiCadVersion,kiCadPositionsSha256:fresh.kiCadPositionsSha256,
   ...(verifyOutline?{outlineFrame:{...data.outlineFrame,designSha256:binding.designSha256,boardSha256:binding.boardSha256,manifestSha256:binding.manifestSha256}}:{})};
}
export function reviewShapedEvidence(directory,evidencePath,geometryPath,{preview=false,auditPins=false,matchCatalog=false,thtBindingsPath=undefined}={}){
 if((matchCatalog&&!preview)||(thtBindingsPath!==undefined&&!matchCatalog))fail();
 if((preview&&(evidencePath===undefined||geometryPath===undefined))||(auditPins&&evidencePath===undefined))fail();
 const s=freshShapedEvidenceSnapshot(directory,{verifyOutline:preview});
 if(evidencePath===undefined){
   if(geometryPath!==undefined)fail();
   return shapedEvidenceTemplate(s.model,s.binding);
 }
 const raw=readEvidence(evidencePath);
 const result=shapedEvidenceReview(s.model,s.binding,s.positions,JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)));
 const report={...result,evidenceSha256:sha(raw),freshIndependentPosAudit:true,kiCadVersion:s.kiCadVersion,
   kiCadPositionsSha256:s.kiCadPositionsSha256,freshIndependentDrc:false,freshGerberAudit:false};
 if(auditPins)report.pinConnections={...auditShapedPinConnections(s.model,JSON.parse(readFileSync(resolve(root,"library/catalog.json"),"utf8"))),designSha256:s.binding.designSha256,boardSha256:s.binding.boardSha256};
 if(geometryPath!==undefined){
   const geometry=readEvidence(geometryPath);
   report.footprintComparison={...compareShapedFootprintEvidence(s.model,report,JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(geometry))),geometryEvidenceSha256:sha(geometry)};
 }
 if(preview){
   report.gerberOutlineFrame=s.outlineFrame;
   report.freshGerberOutlineAudit=true;
   report.jlcpcbPreview=shapedJlcpcbPreview(report,s.model,s.outlineFrame);
   if(matchCatalog){
     // Sidecars are bound to the exact detached design, not a filled-zone wrapper.
     if(s.binding.filledZone)fail();
     const catalogRaw=readEvidence(resolve(root,"library/catalog.json"));
     const bindingRaw=thtBindingsPath===undefined?null:readEvidence(thtBindingsPath);
     const parse=bytes=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
     report.catalogBomParity={...crossCheckShapedCatalogPlacement(s.model,parse(catalogRaw),bindingRaw===null?null:parse(bindingRaw),s.binding.designSha256,report),
       catalogFileSha256:sha(catalogRaw),bindingFileSha256:bindingRaw===null?null:sha(bindingRaw)};
   }
 }
 return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)try{
 const args=process.argv.slice(2);
 let thtBindingsPath;
 if(args.at(-2)==="--tht-bindings")thtBindingsPath=args.splice(-2,2)[1];
 if(thtBindingsPath?.startsWith("--"))fail();
 const matchCatalog=args.at(-1)==="--match-catalog";
 if(matchCatalog)args.pop();
 const auditPins=args.at(-1)==="--audit-pin-connections";
 if(auditPins)args.pop();
 const preview=args.at(-1)==="--preview-jlcpcb";
 if(preview)args.pop();
 const datasheets=args.at(-1)==="--fetch-datasheets";
 if(datasheets)args.pop();
 const observe=args.at(-1)==="--observe-suppliers";
 if(observe)args.pop();
 let geometryPath;
 if(args.length===4&&args[2]==="--compare-footprints")geometryPath=args.splice(2,2)[1];
 if(![1,2].includes(args.length)||((observe||geometryPath!==undefined)&&args.length!==2)||args.some(x=>x.startsWith("--"))||geometryPath?.startsWith("--")||((datasheets||preview)&&geometryPath===undefined))
   throw Error("Usage: node scripts/shaped-assembly-evidence.mjs REVIEW_DIRECTORY [EVIDENCE.json [--compare-footprints GEOMETRY.json] [--observe-suppliers] [--fetch-datasheets] [--preview-jlcpcb] [--audit-pin-connections] [--match-catalog [--tht-bindings BINDINGS.json]]]");
 const report=reviewShapedEvidence(args[0],args[1],geometryPath,{preview,auditPins,matchCatalog,thtBindingsPath});
 if(observe)report.supplierObservation=await observeShapedSuppliers(report,{
   fetcher:boundedShapedSupplierFetcher(),signal:AbortSignal.timeout(45000)});
 if(datasheets)report.datasheetObservation=await observeShapedDatasheets(report);
 console.log(JSON.stringify(report,null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
