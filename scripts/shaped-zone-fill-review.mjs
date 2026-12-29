// Explicit detached shaped plated + rectangular zone fill review. No manufacturing admission.
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,readdirSync,lstatSync,copyFileSync,constants} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readJson} from "./workspace-json.mjs";
import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {checkMixedReviewDrc} from "./mixed-review-export.mjs";
import {shapedPlotNames} from "./shaped-plated-review-export.mjs";
import {shapedAssemblyReference} from "./shaped-assembly-reference.mjs";
import {auditShapedPositionBoard} from "./shaped-assembly-anchor-audit.mjs";
import {checkCommonZoneConnectivityCandidate} from "../site/round-tht-migration.js";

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
  if(report.board!==null||typeof report.shapedReviewBoard!=="string")
    throw Error("Explicit shaped zone candidate required");
  const zones=validateShapedZoneIntent(design,input.zones);
  // Matching net is only an admission condition. Keep gaps in the preview;
  // the independent DRC below must establish actual post-fill connectivity.
  checkCommonZoneConnectivityCandidate(zones,report.preview.ratlines);
  return {design,zones,report};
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
export function exportShapedZoneReview(inputPath,outputPath,{includeGerbers=false,assemblyReference=false}={}){
  if(typeof includeGerbers!=="boolean"||typeof assemblyReference!=="boolean"||(assemblyReference&&!includeGerbers))
    throw Error("Explicit shaped zone plot and assembly options required");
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
    const filledRouteParity=JSON.parse(run("python3",["-c",
      "import json; from pathlib import Path; from scripts.detached_net_audit import audit_filled_route_parity; print(json.dumps(audit_filled_route_parity(Path('bare.kicad_pcb').read_text(),Path('reference.kicad_pcb').read_text())))"]));
    if(filledRouteParity.serializedRouteParityVerified!==true||filledRouteParity.orderReady!==false||
       filledRouteParity.tracks!==nets.tracks||filledRouteParity.vias!==nets.vias||
       sha(bounded(join(dir,"reference.kicad_pcb")))!==filledHash||
       sha(bounded(join(dir,"bare.kicad_pcb")))!==sha(sources["bare.kicad_pcb"]))
      throw Error("Filled shaped route parity mismatch");
    const filledPadParity=JSON.parse(run("python3",["-c",
      "import json; from pathlib import Path; from scripts.detached_net_audit import audit_filled_pad_parity; print(json.dumps(audit_filled_pad_parity(Path('bare.kicad_pcb').read_text(),Path('reference.kicad_pcb').read_text(),allow_rounded_smd=True)))"]));
    if(filledPadParity.serializedPadParityVerified!==true||filledPadParity.orderReady!==false||
       filledPadParity.pads!==nets.pads||filledPadParity.unassignedPads!==nets.unassignedPads||
       filledPadParity.footprints!==design.components.length||
       sha(bounded(join(dir,"reference.kicad_pcb")))!==filledHash||
       sha(bounded(join(dir,"bare.kicad_pcb")))!==sha(sources["bare.kicad_pcb"]))
      throw Error("Filled shaped pad parity mismatch");
    const filledOutlineParity=JSON.parse(run("python3",["-c",
      "import sys,json; from pathlib import Path; from scripts.filled_outline_audit import audit_filled_outline_parity; print(json.dumps(audit_filled_outline_parity(Path('bare.kicad_pcb').read_text(),Path('reference.kicad_pcb').read_text(),json.load(sys.stdin))))"],{input:json(design.board)}));
    if(filledOutlineParity.serializedOutlineParityVerified!==true||filledOutlineParity.orderReady!==false||
       filledOutlineParity.outlineCount!==1||
       sha(bounded(join(dir,"reference.kicad_pcb")))!==filledHash||
       sha(bounded(join(dir,"bare.kicad_pcb")))!==sha(sources["bare.kicad_pcb"]))
      throw Error("Filled shaped outline parity mismatch");
    const paths=[...Object.keys(sources),"reference.kicad_pcb","drc.json"];
    const record=n=>{const b=bounded(join(dir,n));return {bytes:b.length,sha256:sha(b)};};
    let plotEvidence;
    if(includeGerbers){
      const before=Object.fromEntries(paths.map(n=>[n,record(n)]));
      const four=design.version===2,plot=join(dir,"plots");mkdirSync(plot);
      run("kicad-cli",["pcb","export","gerbers","--layers",four?
        "F.Cu,In1.Cu,In2.Cu,B.Cu,Edge.Cuts,F.Paste,F.Mask,B.Mask":
        "F.Cu,B.Cu,Edge.Cuts,F.Paste,F.Mask,B.Mask","-o",plot+"/","reference.kicad_pcb"]);
      run("kicad-cli",["pcb","export","drill","--format","excellon","--drill-origin","absolute",
        "--excellon-units","mm","--excellon-zeros-format","decimal","-o",plot+"/","reference.kicad_pcb"]);
      const inventory=()=>Object.fromEntries(readdirSync(plot).sort().map(n=>[n,record("plots/"+n)]));
      const plots=inventory();
      const audit=JSON.parse(run("python3",["-c",`
import json,sys
from pathlib import Path
from scripts.drill_audit import audit_classified_drills
from scripts.mixed_copper_audit import audit_mixed_copper
r=json.load(sys.stdin); preview=r["preview"]; four=r["four"]
paths=list(Path("plots").iterdir())
components=[{k:p[k] for k in ("ref","pin","x","y","drill")} for p in preview["pads"] if "drill" in p]
vias=preview["vias"]
drills=audit_classified_drills(paths,components,vias,hole_class="mixed" if vias else "component-only",copper_layers=4 if four else 2)
gerber=audit_mixed_copper(preview,[p for p in paths if p.suffix.lower()!=".drl"],board=r["board"],
    verify_paste=True,verify_mask=True,common_mount_review=True,filled_board=Path("reference.kicad_pcb").read_text(),
    four_layer=four,allow_shaped_plated=True,allow_shaped_filled=True,allow_shaped_zone_connectivity=True)
print(json.dumps({"format":"pcbwb-shaped-plated-parity","version":1,"nets":r["nets"],"drills":drills,"gerber":gerber,"orderReady":False}))
`],{input:json({preview:{...report.preview,vias:report.preview.vias??[]},four,nets,
        board:{width:design.board.width,height:design.board.height}})}));
      const names=shapedPlotNames(audit,plots,four);
      if(audit.drills.platedComponentHoles!==report.expectedDrills.length||
         audit.drills.platedViaHoles!==(report.expectedVias?.length??0))throw Error("Shaped zone drill parity mismatch");
      for(const [layer,entry] of Object.entries(audit.gerber.layers)){
        const expected=parity.filter(z=>z.layer===layer).reduce((n,z)=>n+z.filledPolygons,0);
        if(entry.regions!==expected)throw Error("Shaped zone region count mismatch: "+layer);
      }
      if(json(inventory())!==json(plots)||Object.entries(before).some(([n,v])=>json(record(n))!==json(v)))
        throw Error("Shaped zone plot or source identity mismatch");
      paths.push(...names.map(n=>"plots/"+n));
      plotEvidence={drill:{...audit.drills,sha256:plots[audit.drills.file].sha256},gerber:audit.gerber,filledBoardSha256:filledHash};
    }
    // Use the already verified bare footprint datum for the reference CSVs.
    // The saved filled board has passed pad/route parity and its actual KiCad
    // positions must independently agree with the design, not the bare parser.
    let assembly,independentAnchorEvidence;
    if(assemblyReference){
      const board=bounded(join(dir,"reference.kicad_pcb")),bare=bounded(join(dir,"bare.kicad_pcb"));
      const revision=sha(sources["design.json"]);
      if(sha(board)!==filledHash||sha(bare)!==sha(sources["bare.kicad_pcb"]))
        throw Error("Shaped zone assembly board identity mismatch");
      const {partsCsv,placementCsv,...summary}=shapedAssemblyReference(design,bare.toString("utf8"),revision);
      const {positions,kiCadVersion,kiCadPositionsSha256}=auditShapedPositionBoard(design,board);
      for(const [name,content] of Object.entries({"REFERENCE_ONLY-parts.csv":partsCsv,"REFERENCE_ONLY-placement.csv":placementCsv})){
        writeFileSync(join(dir,name),content);paths.push(name);
      }
      if(sha(bounded(join(dir,"reference.kicad_pcb")))!==filledHash||
         Object.entries(sources).some(([n,v])=>record(n).sha256!==sha(v)))
        throw Error("Shaped zone assembly source changed");
      assembly=summary;
      independentAnchorEvidence={format:"pcbwb-shaped-filled-independent-anchor-audit",version:1,
        designSha256:revision,boardSha256:filledHash,bareBoardSha256:sha(bare),
        partsSha256:record("REFERENCE_ONLY-parts.csv").sha256,placementSha256:record("REFERENCE_ONLY-placement.csv").sha256,
        kiCadVersion,kiCadPositionsSha256,components:positions.length,positions,
        anchorParity:true,modelAngleParity:true,supplierAuthenticated:false,centroidVerified:false,
        rotationQualified:false,assemblyVerified:false,orderReady:false};
    }
    const files=Object.fromEntries(paths.map(n=>[n,record(n)]));
    const manifest={format:assemblyReference?"pcbwb-shaped-zone-assembly-review":includeGerbers?"pcbwb-shaped-zone-plot-review":"pcbwb-shaped-zone-fill-review",version:1,status:"review-only",orderReady:false,manufacturingQualified:false,
      copperLayers:design.version===2?4:2,independentDrcExecuted:true,bareNetParity:nets,filledRouteParity:{...filledRouteParity,filledBoardSha256:filledHash},filledPadParity:{...filledPadParity,filledBoardSha256:filledHash},filledOutlineParity:{...filledOutlineParity,filledBoardSha256:filledHash},zoneParity:parity,drc,files,
      ...(plotEvidence?{plotEvidence}:{}),...(assembly?{assemblyReference:assembly,independentAnchorEvidence}:{}),limitations:[includeGerbers?"Nominal plots, filled contours and saved route/pad/rectangular outline parity; no post-fill full-board geometry/net parity":"No Gerber or drill output; saved route/pad/rectangular outline parity, no post-fill full-board geometry parity","Detached top-side design; matching zone names are admission only, connectivity checked by independent filled-board DRC","No supplier, assembly or order qualification"]};
    writeFileSync(join(dir,"review-manifest.json"),json(manifest));
    writeFileSync(join(dir,"DO_NOT_ORDER.txt"),"REVIEW ONLY — no manufacturing or order approval.\n");
    mkdirSync(output);created=true;if(includeGerbers)mkdirSync(join(output,"plots"));
    for(const n of [...paths,"review-manifest.json","DO_NOT_ORDER.txt"])copyFileSync(join(dir,n),join(output,n),constants.COPYFILE_EXCL);
    for(const n of paths)if(sha(bounded(join(output,n)))!==files[n].sha256)throw Error("Copied shaped zone review changed");
    return manifest;
  }catch(e){if(created)rmSync(output,{recursive:true,force:true});throw e;}
  finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const mode=process.argv[4];
  if(process.argv.length!==4&&!(process.argv.length===5&&["--gerbers","--assembly-reference"].includes(mode)))
    throw Error("Usage: node scripts/shaped-zone-fill-review.mjs INPUT.json NEW_DIRECTORY [--gerbers|--assembly-reference]");
  console.log(json(exportShapedZoneReview(process.argv[2],process.argv[3],{includeGerbers:mode!==undefined,assemblyReference:mode==="--assembly-reference"})));
}catch(e){console.error(e.message);process.exitCode=1;}
