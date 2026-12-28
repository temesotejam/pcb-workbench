// Explicit detached shaped plated + rectangular zone fill review. No manufacturing admission.
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,lstatSync,copyFileSync,constants} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readJson} from "./workspace-json.mjs";
import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {checkMixedReviewDrc} from "./mixed-review-export.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const mm=v=>Number.isFinite(v)&&Math.abs(v)<=100&&Number(v.toFixed(6))===v;
const json=v=>JSON.stringify(v,null,2)+"\n";
const sha=v=>createHash("sha256").update(v).digest("hex");

export function validateShapedZoneIntent(design,zones){
  if(!Array.isArray(zones)||zones.length<1||zones.length>16)throw Error("Expected 1–16 shaped review zones");
  const four=design.version===2, ids=new Set(), nets=new Set(design.nets.map(n=>n.name));
  const layers=four?["top","inner1","inner2","bottom"]:["top","bottom"];
  const {width,height}=design.board;
  for(const z of zones){
    if(!exact(z,"bounds,clearance,id,layer,net")||typeof z.id!=="string"||!/^Z[1-9][0-9]{0,5}$/.test(z.id)||
       ids.has(z.id)||!nets.has(z.net)||!layers.includes(z.layer)||!mm(z.clearance)||z.clearance<.05||z.clearance>5||
       !exact(z.bounds,"xMax,xMin,yMax,yMin"))throw Error("Invalid shaped zone identity, layer or clearance");
    const {xMin,xMax,yMin,yMax}=z.bounds;
    if(![xMin,xMax,yMin,yMax].every(mm)||xMax-xMin<.05||yMax-yMin<.05||
       xMin< -width/2||xMax>width/2||yMin< -height/2||yMax>height/2)
      throw Error("Invalid shaped zone bounds");
    ids.add(z.id);
  }
  return JSON.parse(JSON.stringify(zones));
}
export function prepareShapedZoneReview(input){
  if(!exact(input,"design,format,version,zones")||input.format!=="pcbwb-shaped-zone-review"||input.version!==1)
    throw Error("Explicit shaped zone review input required");
  const design=input.design;
  const report=buildRoundThtReviewBoard(design,{allowFourLayer:true,allowVias:true,editingOnly:true,
    allowShapedPlated:true,includeShapedReviewBoard:true,includePreview:true,includeRouteIdentity:true});
  if(report.board!==null||typeof report.shapedReviewBoard!=="string"||report.preview.ratlines.length)
    throw Error("Fully routed shaped zone candidate required");
  return {design,zones:validateShapedZoneIntent(design,input.zones),report};
}
// Preserve the independent rejection gate while exposing bounded, non-design diagnostics.
export function checkShapedZoneDrc(drc){
  try{return checkMixedReviewDrc(drc);}
  catch(error){
    const violations=Array.isArray(drc?.violations)?drc.violations:[];
    const unconnected=Array.isArray(drc?.unconnected_items)?drc.unconnected_items.length:null;
    const counts=new Map();
    for(const v of violations){
      const type=typeof v?.type==="string"&&/^[a-z][a-z0-9_]{0,79}$/.test(v.type)?v.type:"invalid_type";
      const severity=["error","warning"].includes(v?.severity)?v.severity:"invalid_severity";
      const key=severity+":"+type;
      if(counts.has(key)||counts.size<32)counts.set(key,(counts.get(key)??0)+1);
    }
    const detail=Array.from(counts,([key,n])=>key+"="+n).join(", ");
    throw Error("Independent shaped zone DRC rejected (unconnected="+(unconnected??"invalid")+
      "; violations="+violations.length+(detail?"; "+detail:"")+")",{cause:error});
  }
}

function bounded(path){
  const s=lstatSync(path);
  if(!s.isFile()||!s.size||s.size>32*1024*1024)throw Error("Invalid shaped zone review file");
  const b=readFileSync(path);
  if(b.length!==s.size)throw Error("Shaped zone review file changed");
  return b;
}
export function exportShapedZoneReview(inputPath,outputPath){
  const input=readJson(inputPath),{design,zones,report}=prepareShapedZoneReview(input);
  const output=resolve(outputPath),dir=mkdtempSync(join(tmpdir(),"pcbwb-shaped-zone-"));
  let created=false;
  try{
    const sources={"design.json":json(input),"bare.kicad_pcb":report.shapedReviewBoard,"reference.kicad_dru":referenceReviewRules};
    for(const [n,v] of Object.entries(sources))writeFileSync(join(dir,n),v);
    const run=(cmd,args,extra={})=>execFileSync(cmd,args,{cwd:dir,timeout:120000,encoding:"utf8",maxBuffer:16*1024*1024,
      env:{...process.env,PYTHONPATH:root,QT_QPA_PLATFORM:"offscreen"},...extra});
    const nets=JSON.parse(run("python3",["-c",
      "import sys,json; from pathlib import Path; from scripts.detached_net_audit import audit_detached_net_assignments; r=json.load(sys.stdin); print(json.dumps(audit_detached_net_assignments(Path('bare.kicad_pcb').read_text(),r['model'],r['preview'],r['segmentNets'],allow_mixed=True,allow_shaped_plated=True)))"],
      {input:json({model:design,preview:{...report.preview,vias:report.preview.vias??[]},segmentNets:report.clearanceSegments.map(s=>s.net)})}));
    if(nets.serializedNetAssignmentsVerified!==true||nets.orderReady!==false||nets.pads!==report.preview.pads.length||
       nets.tracks!==report.segments||nets.vias!==(report.expectedVias?.length??0))throw Error("Bare shaped net parity mismatch");
    run("python3",["-c","import sys,json; from pathlib import Path; from scripts.zone_fill import inject_zones; Path('reference.kicad_pcb').write_text(inject_zones(Path('bare.kicad_pcb').read_text(),json.load(sys.stdin),native_four_layer=True,deterministic_ids=True),encoding='utf8')"],{input:json(zones)});
    run("kicad-cli",["pcb","drc","--severity-all","--format","json","--refill-zones","--save-board","-o","drc.json","reference.kicad_pcb"]);
    const filledHash=sha(bounded(join(dir,"reference.kicad_pcb")));
    const drc=checkShapedZoneDrc(JSON.parse(bounded(join(dir,"drc.json"))));
    const parity=JSON.parse(run("python3",["-c","import sys,json; from pathlib import Path; from scripts.zone_fill import audit_filled_zones; print(json.dumps(audit_filled_zones(Path('reference.kicad_pcb').read_text(),json.load(sys.stdin),native_four_layer=True)))"],{input:json(zones)}));
    if(!Array.isArray(parity)||parity.length!==zones.length||sha(bounded(join(dir,"reference.kicad_pcb")))!==filledHash||
       Object.entries(sources).some(([n,v])=>sha(bounded(join(dir,n)))!==sha(v)))throw Error("Shaped zone parity or source mismatch");
    const paths=[...Object.keys(sources),"reference.kicad_pcb","drc.json"];
    const files=Object.fromEntries(paths.map(n=>{const b=bounded(join(dir,n));return [n,{bytes:b.length,sha256:sha(b)}];}));
    const manifest={format:"pcbwb-shaped-zone-fill-review",version:1,status:"review-only",orderReady:false,manufacturingQualified:false,
      copperLayers:design.version===2?4:2,independentDrcExecuted:true,bareNetParity:nets,zoneParity:parity,drc,files,
      limitations:["No Gerber or drill output; no post-fill full-board geometry parity","Fully routed detached top-side design only","No supplier, assembly or order qualification"]};
    writeFileSync(join(dir,"review-manifest.json"),json(manifest));
    writeFileSync(join(dir,"DO_NOT_ORDER.txt"),"REVIEW ONLY — no manufacturing or order approval.\n");
    mkdirSync(output);created=true;
    for(const n of [...paths,"review-manifest.json","DO_NOT_ORDER.txt"])copyFileSync(join(dir,n),join(output,n),constants.COPYFILE_EXCL);
    for(const n of paths)if(sha(bounded(join(output,n)))!==files[n].sha256)throw Error("Copied shaped zone review changed");
    return manifest;
  }catch(e){if(created)rmSync(output,{recursive:true,force:true});throw e;}
  finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  if(process.argv.length!==4)throw Error("Usage: node scripts/shaped-zone-fill-review.mjs INPUT.json NEW_DIRECTORY");
  console.log(json(exportShapedZoneReview(process.argv[2],process.argv[3])));
}catch(e){console.error(e.message);process.exitCode=1;}
