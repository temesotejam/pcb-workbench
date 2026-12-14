// Review-only vertical export of a saved browser schema-3 document.
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,readdirSync,lstatSync,copyFileSync,constants,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readJson} from "./workspace-json.mjs";
import {openPersistentMixedReviewDocument} from "../site/round-tht-migration.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {mixedAssemblyReviewTables} from "../site/assembly-review.js";

const root=fileURLToPath(new URL("../",import.meta.url));
const physical=new Set(["shorting_items","clearance","copper_edge_clearance","track_width","tracks_crossing","hole_clearance","hole_to_hole","annular_width"]);
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const json=v=>JSON.stringify(v,null,2)+"\n";
const layers="F.Cu,B.Cu,Edge.Cuts,F.Paste,F.Mask,B.Mask";
export function checkMixedReviewDrc(drc){
  if(!drc||!Array.isArray(drc.violations)||!Array.isArray(drc.unconnected_items)||
     drc.violations.some(v=>!v||typeof v.type!=="string"||!["warning","error"].includes(v.severity)))
    throw Error("Invalid independent DRC report");
  if(drc.unconnected_items.length||drc.violations.some(v=>v.severity==="error"||physical.has(v.type)))
    throw Error("Independent DRC rejected mixed review");
  return {findings:drc.violations.length,unconnected:0,errors:0};
}
export function exportMixedReview(inputPath,outputPath,{partsReview=false}={}){
  if(typeof partsReview!=="boolean")throw Error("Invalid parts review option");
  const catalogBytes=readFileSync(join(root,"library/catalog.json"));
  const {document,report}=openPersistentMixedReviewDocument(JSON.parse(catalogBytes),readJson(inputPath));
  if(typeof report.board!=="string"||!report.board)throw Error("Mixed export requires explicit plated pads");
  if(report.preview.ratlines.length)throw Error("Unrouted mixed review");
  if(!report.preview.pads.some(p=>p.drill===undefined))throw Error("Mixed export requires supported SMD pads");
  const output=resolve(outputPath);
  if(existsSync(output))throw Error("Refusing existing review output");
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-mixed-export-"));
  let created=false;
  try{
    const plot=join(dir,"plots");mkdirSync(plot);
    writeFileSync(join(dir,"reference.kicad_pcb"),report.board);
    writeFileSync(join(dir,"reference.kicad_dru"),referenceReviewRules);
    writeFileSync(join(dir,"design.json"),json(document));
    const run=(cmd,args,options={})=>execFileSync(cmd,args,{cwd:dir,timeout:60000,
      maxBuffer:16*1024*1024,encoding:"utf8",env:{...process.env,QT_QPA_PLATFORM:"offscreen"},...options});
    run("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"]);
    const drc=checkMixedReviewDrc(readJson(join(dir,"drc.json")));
    run("kicad-cli",["pcb","export","drill","--format","excellon","--drill-origin","absolute",
      "--excellon-units","mm","--excellon-zeros-format","decimal","-o",plot+"/","reference.kicad_pcb"]);
    const expected=report.expectedVias?.length?{components:report.expectedDrills,vias:report.expectedVias}:report.expectedDrills;
    const drill=JSON.parse(run("python3",[join(root,"scripts/verify_round_tht_drills.py"),plot],{input:json(expected)}));
    // Normalize the component-only case and bind the independently audited drill bytes.
    drill.platedViaHoles??=0;
    if(!/^reference[\w.-]*\.drl$/.test(drill.file)||drill.platedComponentHoles!==report.expectedDrills.length||
       drill.platedViaHoles!==(report.expectedVias?.length??0))throw Error("Mixed drill report mismatch");
    drill.sha256=sha(readFileSync(join(plot,drill.file)));
    run("kicad-cli",["pcb","export","gerbers","--layers",layers,"-o",plot+"/","reference.kicad_pcb"]);
    const gerber=JSON.parse(run("python3",["-m","scripts.mixed_copper_audit",plot],
      {cwd:root,input:json({board:document.project.board,preview:report.preview,verifyPaste:true,verifyMask:true})}));
    const names=[drill.file,gerber.outlineIdentity.file,gerber.frontPasteGeometry.file,
      ...Object.values(gerber.layers).map(v=>v.file),...Object.values(gerber.maskGeometry).map(v=>v.file)];
    if(new Set(names).size!==7||names.some(n=>typeof n!=="string"||!/^reference[\w.-]*$/.test(n))||
       readdirSync(plot).some(n=>!names.includes(n)&&n!=="reference-job.gbrjob"))
      throw Error("Unexpected mixed plot inventory");
    const paths=["design.json","reference.kicad_pcb","reference.kicad_dru","drc.json",...names.map(n=>"plots/"+n)];
    let assemblyReview;
    if(partsReview){
      const revision=sha(readFileSync(join(dir,"design.json")));
      const tables=mixedAssemblyReviewTables(document.project,JSON.parse(catalogBytes),revision);
      const bom="REVIEW_ONLY-parts.csv",placement="REVIEW_ONLY-placement.csv",audit="REVIEW_ONLY-anchor-audit.json";
      writeFileSync(join(dir,bom),tables.bom);
      writeFileSync(join(dir,placement),tables.placement);
      const anchor=JSON.parse(run("python3",["-m","scripts.workspace_assembly_position","--detached",
        join(dir,"reference.kicad_pcb"),join(dir,bom),join(dir,placement),revision,String(tables.count)],{cwd:root}));
      if(anchor.format!=="pcbwb-detached-review-anchor-audit"||anchor.version!==1||
         anchor.revisionSha256!==revision||anchor.boardSha256!==sha(readFileSync(join(dir,"reference.kicad_pcb")))||
         anchor.reviewPartsSha256!==sha(tables.bom)||anchor.placementSha256!==sha(tables.placement)||
         anchor.reviewPartsCount!==tables.count||anchor.reviewPartsPlacementParity!==true||
         !Array.isArray(anchor.placements)||anchor.placements.length!==tables.count||
         anchor.anchorParity!==true||anchor.modelAngleParity!==true||
         ["centroidVerified","rotationVerified","assemblyVerified","orderReady"].some(k=>anchor[k]!==false))
        throw Error("Mixed review anchor audit mismatch");
      writeFileSync(join(dir,audit),json(anchor));
      paths.push(bom,placement,audit);
      assemblyReview={scope:"model-datum-only-not-jlcpcb-cpl",revisionSha256:revision,count:tables.count,
        anchorParity:true,modelAngleParity:true,centroidVerified:false,rotationVerified:false,assemblyVerified:false,orderReady:false,
        files:[bom,placement,audit]};
    }
    const files=Object.fromEntries(paths.sort().map(p=>{
      const path=join(dir,p),stat=lstatSync(path);
      if(!stat.isFile()||!stat.size||stat.size>32*1024*1024)throw Error("Invalid output file: "+p);
      return [p,{bytes:stat.size,sha256:sha(readFileSync(path))}];
    }));
    if(drill.sha256!==files["plots/"+drill.file]?.sha256)throw Error("Audited drill changed after verification");
    const manifest={format:"pcbwb-mixed-fabrication-review",version:1,
      status:"review-only",orderReady:false,manufacturingQualified:false,
      catalogSha256:sha(catalogBytes),drc,drill,gerber,files,...(assemblyReview?{assemblyReview}:{}),
      limitations:["No silkscreen verification or export","Unaudited Gerber job metadata omitted",partsReview?"Review parts/model anchors only; no production BOM/CPL or assembly qualification":"No BOM/CPL or assembly qualification","DRC warnings retained","No production or order approval"]};
    writeFileSync(join(dir,"review-manifest.json"),json(manifest));
    // Exclusive destination; never replace an existing design or output.
    mkdirSync(output);created=true;
    mkdirSync(join(output,"plots"));
    for(const p of [...paths,"review-manifest.json"])copyFileSync(join(dir,p),join(output,p),constants.COPYFILE_EXCL);
    return manifest;
  }catch(e){
    if(created)rmSync(output,{recursive:true,force:true});
    throw e;
  }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const [input,output,...extra]=process.argv.slice(2);
  if(!input||!output||extra.length>1||(extra.length&&extra[0]!=="--parts-review"))
    throw Error("Usage: node scripts/mixed-review-export.mjs INPUT.json NEW_OUTPUT_DIR [--parts-review]");
  console.log(json(exportMixedReview(input,output,{partsReview:extra.length===1})));
}catch(e){console.error(e.message);process.exitCode=1;}
