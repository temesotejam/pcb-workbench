// Explicit detached four-layer mixed mounting fabrication review. No production approval.
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,readdirSync,lstatSync,copyFileSync,constants,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readJson} from "./workspace-json.mjs";
import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
import {openCommonMixedSideFourLayerReviewDocument} from "../site/round-tht-migration.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {checkMixedReviewDrc} from "./mixed-review-export.mjs";
import {commonMixedFourLayerAssemblyReviewTables} from "../site/assembly-review.js";
import {commonDrillExpectations,checkCommonDrillAudit} from "./common-drill-review.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const sha=b=>createHash("sha256").update(b).digest("hex");
const json=v=>JSON.stringify(v,null,2)+"\n";
const layers=["F.Cu","In1.Cu","In2.Cu","B.Cu","Edge.Cuts","F.Paste","B.Paste","F.Mask","B.Mask"];
export function prepareDetachedMixedReview(doc,{includeRouteIdentity=false}={}){
  const report=buildRoundThtReviewBoard(doc,{allowFourLayer:true,allowMixedSides:true,allowVias:true,includePreview:true,includeRouteIdentity});
  return requireCompleteMixedReview(report);
}
export function prepareCommonMixedReview(base,doc,{includeRouteIdentity=false}={}){
  // Re-admit the entire frozen document, never bypass the common evidence gate.
  const opened=openCommonMixedSideFourLayerReviewDocument(base,doc,{includeRouteIdentity});
  return requireCompleteMixedReview(opened.report);
}
function requireCompleteMixedReview(report){
  if(!report.board||!report.expectedDrills.length||!report.preview.pads.some(p=>p.drill===undefined)||report.preview.ratlines.length)
    throw Error("Complete mixed mounting review with no unrouted links required");
  return report;
}
export function reviewDetachedMixedFourLayer(doc,outputPath){
  const report=prepareDetachedMixedReview(doc,{includeRouteIdentity:true});
  return writeMixedReview(doc,doc.board,report,outputPath);
}
export function reviewCommonMixedFourLayer(base,doc,outputPath,{partsReview=false}={}){
  if(typeof partsReview!=="boolean")throw Error("Invalid parts review option");
  const opened=openCommonMixedSideFourLayerReviewDocument(base,doc,{includeRouteIdentity:true,includeCatalog:partsReview});
  const report=requireCompleteMixedReview(opened.report);
  return writeMixedReview(doc,doc.project.board,report,outputPath,base,partsReview?opened.catalog:null);
}
function writeMixedReview(doc,board,report,outputPath,base=null,assemblyCatalog=null){
  if(typeof outputPath!=="string"||!outputPath.trim())throw Error("Explicit new review output directory required");
  const output=resolve(outputPath);
  if(existsSync(output))throw Error("Refusing existing review output");
  const expected=commonDrillExpectations(report);
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-detached-mixed-four-"));
  let created=false;
  try{
    const plot=join(dir,"plots");mkdirSync(plot);
    writeFileSync(join(dir,"design.json"),json(doc));
    if(base!==null)writeFileSync(join(dir,"catalog.json"),json(base));
    writeFileSync(join(dir,"reference.kicad_pcb"),report.board);
    writeFileSync(join(dir,"reference.kicad_dru"),referenceReviewRules);
    const run=(cmd,args,options={})=>execFileSync(cmd,args,{cwd:dir,timeout:60000,maxBuffer:16*1024*1024,
      encoding:"utf8",env:{...process.env,QT_QPA_PLATFORM:"offscreen"},...options});
    run("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"]);
    const drc=checkMixedReviewDrc(readJson(join(dir,"drc.json")));
    const model=base===null?doc:doc.project;
    const preview={...report.preview,vias:report.preview.vias??[]};
    const segmentNets=report.clearanceSegments.map(s=>s.net);
    const netAudit=JSON.parse(run("python3",["-c",`import json,sys
from pathlib import Path
from scripts.detached_net_audit import audit_detached_net_assignments
request=json.load(sys.stdin)
print(json.dumps(audit_detached_net_assignments(Path(sys.argv[1]).read_text(),
    request["model"],request["preview"],request["segmentNets"],allow_mixed=True)))
`,join(dir,"reference.kicad_pcb")],{cwd:root,input:json({model,preview,segmentNets})}));
    if(netAudit.serializedNetAssignmentsVerified!==true||netAudit.gerberNetAttributesVerified!==false||
       netAudit.orderReady!==false||netAudit.nets!==model.nets.length||
       netAudit.pads!==preview.pads.length||netAudit.tracks!==preview.segments.length||
       netAudit.vias!==preview.vias.length)
      throw Error("Incomplete mixed net assignment audit");
    run("kicad-cli",["pcb","export","drill","--format","excellon","--drill-origin","absolute","--excellon-units","mm","--excellon-zeros-format","decimal","-o",plot+"/","reference.kicad_pcb"]);
    const drill=JSON.parse(run("python3",[join(root,"scripts/verify_round_tht_drills.py"),plot],
      {input:json({...expected,copperLayers:4})}));
    checkCommonDrillAudit(drill,expected);
    drill.sha256=sha(readFileSync(join(plot,drill.file)));
    run("kicad-cli",["pcb","export","gerbers","--layers",layers.join(","),"-o",plot+"/","reference.kicad_pcb"]);
    const gerber=JSON.parse(run("python3",["-m","scripts.mixed_copper_audit",plot,join(dir,"reference.kicad_pcb")],{cwd:root,
      input:json({board:{width:board.width,height:board.height},preview:report.preview,
        verifyPaste:true,verifyMask:true,commonMountReview:true,fourLayer:true,verifyBackPaste:true})}));
    // The four-layer auditor requires exact board evidence for region parity.
    // This detached schema does not admit zones; every layer must report zero regions.
    if(gerber.mountClass!=="mixed"||gerber.orderReady!==false||gerber.outlineGeometryVerified!==true||
       Object.keys(gerber.layers??{}).sort().join(",")!=="B.Cu,F.Cu,In1.Cu,In2.Cu"||
       Object.values(gerber.layers).some(layer=>layer.regions!==0))
      throw Error("Unexpected mixed Gerber audit scope");
    const plots=[drill,gerber.outlineIdentity,gerber.frontPasteGeometry,gerber.backPasteGeometry,
      ...Object.values(gerber.layers),...Object.values(gerber.maskGeometry)];
    const names=plots.map(p=>p?.file);
    if(plots.length!==10||new Set(names).size!==10||
       plots.some(p=>typeof p?.file!=="string"||!/^reference[A-Za-z0-9_.-]*$/.test(p.file)||!(/^[0-9a-f]{64}$/).test(p.sha256))||
       readdirSync(plot).some(n=>!names.includes(n)&&n!=="reference-job.gbrjob"))
      throw Error("Unexpected detached mixed plot inventory");
    const paths=["design.json",...(base!==null?["catalog.json"]:[]),"reference.kicad_pcb","reference.kicad_dru","drc.json",...names.map(n=>"plots/"+n)];
    let assemblyReview;
    if(assemblyCatalog!==null){
      const revision=sha(readFileSync(join(dir,"design.json")));
      const tables=commonMixedFourLayerAssemblyReviewTables(model,assemblyCatalog,revision);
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
        throw Error("Mixed four-layer review anchor audit mismatch");
      writeFileSync(join(dir,audit),json(anchor));
      paths.push(bom,placement,audit);
      assemblyReview={scope:"model-datum-only-not-jlcpcb-cpl",revisionSha256:revision,count:tables.count,
        anchorParity:true,modelAngleParity:true,centroidVerified:false,rotationVerified:false,assemblyVerified:false,orderReady:false,
        files:[bom,placement,audit]};
    }
    const files=Object.fromEntries(paths.map(p=>{
      const file=join(dir,p),stat=lstatSync(file);
      if(!stat.isFile()||!stat.size||stat.size>32*1024*1024)throw Error("Invalid review output: "+p);
      return [p,{bytes:stat.size,sha256:sha(readFileSync(file))}];
    }));
    if(plots.some(p=>files["plots/"+p.file].sha256!==p.sha256))throw Error("Audited plot changed");
    const manifest={format:base!==null?"pcbwb-common-mixed-four-layer-fabrication-review":"pcbwb-detached-mixed-four-layer-fabrication-review",version:1,status:"review-only",
      orderReady:false,manufacturingQualified:false,drc,drill,gerber,netAudit,files,...(assemblyReview?{assemblyReview}:{}),
      ...(base!==null?{commonDocumentSha256:files["design.json"].sha256,catalogSha256:files["catalog.json"].sha256}:{}),
      limitations:[base!==null?"Frozen common evidence re-admitted; source authenticity, inventory and part suitability not independently verified":"Detached model only; no authenticated part evidence","Serialized board net parity only; no Gerber net attribute verification",assemblyReview?"Review parts/model anchors only; no silkscreen, zones, production BOM/CPL or assembly qualification":"No silkscreen, zones, BOM/CPL or assembly qualification","No production or order approval"]};
    writeFileSync(join(dir,"review-manifest.json"),json(manifest));
    mkdirSync(output);created=true;mkdirSync(join(output,"plots"));
    for(const p of [...paths,"review-manifest.json"])copyFileSync(join(dir,p),join(output,p),constants.COPYFILE_EXCL);
    return manifest;
  }catch(error){
    if(created)rmSync(output,{recursive:true,force:true});
    throw error;
  }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const [input,output,...extra]=process.argv.slice(2);
  if(!input||!output||!(extra.length===0||(extra[0]==="--common-frozen"&&(extra.length===1||(extra.length===2&&extra[1]==="--parts-review")))))throw Error("Usage: node scripts/detached-mixed-four-layer-review.mjs INPUT.json NEW_OUTPUT_DIR [--common-frozen [--parts-review]]");
  const doc=readJson(input);
  console.log(json(extra.length?reviewCommonMixedFourLayer(readJson(join(root,"library/catalog.json")),doc,output,{partsReview:extra.length===2}):reviewDetachedMixedFourLayer(doc,output)));
}catch(e){console.error(e.message);process.exitCode=1;}
