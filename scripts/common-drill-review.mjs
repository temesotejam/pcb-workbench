// Independent drill parity for any nonempty supported schema-3 board.
// Optional Gerber parity, independent DRC and review-only ZIP on the same snapshot; no manufacturing approval.
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,readdirSync,lstatSync,copyFileSync,constants,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readJson} from "./workspace-json.mjs";
import {openPersistentMixedReviewDocument,prepareCommonSingleMountReviewBoard,prepareLocalThtFabricationReview,prepareLocalThtFourLayerFabricationReview,exportLocalThtAssemblyReview} from "../site/round-tht-migration.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {checkMixedReviewDrc} from "./mixed-review-export.mjs";
import {commonAssemblyReviewTables,commonSingleMountFourLayerAssemblyReviewTables} from "../site/assembly-review.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {resolveWorkspace,workspaceDocument} from "../site/draft-workspace.js";

const root=fileURLToPath(new URL("../",import.meta.url));
const sha=v=>createHash("sha256").update(v).digest("hex");
export function commonDrillExpectations(report){
  const components=report.expectedDrills,vias=report.expectedVias??[];
  if(!Array.isArray(components)||!Array.isArray(vias))throw Error("Missing common drill expectations");
  const holeClass=components.length?(vias.length?"mixed":"component-only"):(vias.length?"via-only":"drill-free");
  return {components,vias,holeClass};
}
// Fixed input basename and combined Excellon export: accept only the actual plot name.
export function checkCommonDrillAudit(drill,expected){
  if(!drill||drill.holeClass!==expected.holeClass||drill.platedComponentHoles!==expected.components.length||
     drill.platedViaHoles!==expected.vias.length||drill.orderReady!==false||drill.platingQualified!==false||
     drill.file!=="reference.drl")throw Error("Common drill audit mismatch");
}
// Bind the independent auditor's geometry summary to this validated model.
export function checkCommonGerberAudit(result,preview,{fourLayer=false,mixedSides=false}={}){
  if(typeof fourLayer!=="boolean"||typeof mixedSides!=="boolean"||(mixedSides&&!fourLayer))throw Error("Invalid common Gerber layer option");
  const layers=fourLayer?["F.Cu","In1.Cu","In2.Cu","B.Cu"]:["F.Cu","B.Cu"];
  if(Object.keys(result?.layers??{}).sort().join(",")!==layers.slice().sort().join(","))
    throw Error("Unexpected common copper layer inventory");
  const tht=preview.pads.filter(p=>p.drill!==undefined).length,smd=preview.pads.length-tht;
  const mountClass=tht?(smd?"mixed":"tht-only"):"smd-only",vias=preview.vias?.length??0;
  const bottomSmd=mixedSides?preview.pads.filter(p=>p.drill===undefined&&p.layer==="bottom").length:0;
  const topSmd=smd-bottomSmd;
  if(mixedSides&&(preview.pads.some(p=>p.drill===undefined&&!["top","bottom"].includes(p.layer))||
     result?.frontPasteGeometry?.side!=="Top"||result?.backPasteGeometry?.side!=="Bot"||
     result?.backPasteGeometry?.padFlashes!==bottomSmd||result?.backPasteGeometry?.stencilQualified!==false||
     result?.backPasteGeometry?.orderReady!==false))throw Error("Common dual-side paste audit mismatch");
  if(!smd&&!tht||result?.mountClass!==mountClass||result.orderReady!==false||
     result.outlineGeometryVerified!==true||result.frontPasteGeometry?.padFlashes!==topSmd||
     result.frontPasteGeometry?.stencilQualified!==false||result.frontPasteGeometry?.orderReady!==false)
    throw Error("Common Gerber audit mismatch");
  for(const [layer,mask,side,sideTag,expectedSmd] of [
    ["F.Cu","F.Mask","top","Top",topSmd],["B.Cu","B.Mask","bottom","Bot",bottomSmd]]){
    const copper=result.layers?.[layer],opening=result.maskGeometry?.[mask];
    if(copper?.smdPadFlashes!==expectedSmd||copper.platedPadFlashes!==tht||copper.viaFlashes!==vias||
       copper.tracks!==preview.segments.filter(s=>s.layer===side).length||
       opening?.smdPadOpenings!==expectedSmd||opening.platedPadOpenings!==tht||opening.viaOpenings!==0||
       opening.side!==sideTag||opening.viaPolicy!=="tented"||opening.maskQualified!==false||opening.orderReady!==false)
      throw Error("Common Gerber audit mismatch: "+layer);
  }
  if(fourLayer)for(const [layer,side] of [["In1.Cu","inner1"],["In2.Cu","inner2"]]){
    const copper=result.layers[layer];
    if(copper?.smdPadFlashes!==0||copper.platedPadFlashes!==tht||copper.viaFlashes!==vias||
       copper.tracks!==preview.segments.filter(s=>s.layer===side).length)
      throw Error("Common Gerber audit mismatch: "+layer);
  }
}
export function parseCommonReviewOptions(extra){
  if(!Array.isArray(extra)||new Set(extra).size!==extra.length||extra.some(v=>!["--gerbers","--drc","--parts-review","--local-evidence","--local-tht","--local-tht-four-layer"].includes(v)))
    throw Error("Invalid common review options");
  return {includeGerbers:extra.includes("--gerbers"),includeDrc:extra.includes("--drc"),...(extra.includes("--parts-review")?{partsReview:true}:{}),...(extra.includes("--local-evidence")?{localEvidence:true}:{}),...(extra.includes("--local-tht")?{localTht:true}:{}),...(extra.includes("--local-tht-four-layer")?{localThtFourLayer:true}:{})};
}
// Retain the existing strict gate; expose the KiCad finding types on rejection.
// Do not return a successful report or omit physical violations.
export function checkCommonReviewDrc(report){
  try{return checkMixedReviewDrc(report);}
  catch(error){
    if(error.message!=="Independent DRC rejected mixed review")throw error;
    const counts=new Map();
    for(const v of report.violations){
      const key=v.severity+":"+v.type;
      counts.set(key,(counts.get(key)??0)+1);
    }
    const types=[...counts].sort(([a],[b])=>a.localeCompare(b)).map(([key,count])=>key+"="+count).join(", ");
    throw Error("Independent DRC rejected common review (unconnected="+report.unconnected_items.length+
      "; findings: "+types+")",{cause:error});
  }
}
// Only the seven independently audited plot files may enter the review archive.
export function commonReviewPlotInventory(drill,gerber,entries,{fourLayer=false,mixedSides=false}={}){
  if(typeof fourLayer!=="boolean"||typeof mixedSides!=="boolean"||(mixedSides&&!fourLayer))throw Error("Invalid common plot layer option");
  const count=mixedSides?10:fourLayer?9:7;
  const plots=[drill,gerber?.outlineIdentity,gerber?.frontPasteGeometry,...(mixedSides?[gerber?.backPasteGeometry]:[]),
    ...Object.values(gerber?.layers??{}),...Object.values(gerber?.maskGeometry??{})];
  const names=plots.map(p=>p?.file);
  if(plots.length!==count||new Set(names).size!==count||
     plots.some(p=>typeof p?.file!=="string"||!/^reference[A-Za-z0-9_.-]*$/.test(p.file)||
       typeof p.sha256!=="string"||!/^[0-9a-f]{64}$/.test(p.sha256))||
     !Array.isArray(entries)||names.some(n=>!entries.includes(n))||
     entries.some(n=>!names.includes(n)&&n!=="reference-job.gbrjob"))
    throw Error("Unexpected common plot inventory");
  return Object.fromEntries(plots.map(p=>["plots/"+p.file,p.sha256]));
}
// Bind the existing independent KiCad anchor report to this exact common snapshot.
export function checkCommonAssemblyAudit(anchor,expected){
  if(anchor?.format!=="pcbwb-detached-review-anchor-audit"||anchor.version!==1||
     anchor.revisionSha256!==expected.revision||anchor.boardSha256!==expected.boardSha256||
     anchor.reviewPartsSha256!==expected.partsSha256||anchor.placementSha256!==expected.placementSha256||
     anchor.reviewPartsCount!==expected.count||anchor.reviewPartsPlacementParity!==true||
     !Array.isArray(anchor.placements)||anchor.placements.length!==expected.count||
     anchor.anchorParity!==true||anchor.modelAngleParity!==true||
     ["centroidVerified","rotationVerified","assemblyVerified","orderReady"].some(k=>anchor[k]!==false))
    throw Error("Common review anchor audit mismatch");
}
export function reviewCommonDrills(inputPath,{includeGerbers=false,includeDrc=false,outputPath,partsReview=false,localEvidence=false,singleMountFourLayer=false,localTht=false,localThtFourLayer=false}={}){
  if(typeof includeGerbers!=="boolean"||typeof includeDrc!=="boolean"||typeof partsReview!=="boolean"||typeof localEvidence!=="boolean"||typeof singleMountFourLayer!=="boolean"||typeof localTht!=="boolean"||typeof localThtFourLayer!=="boolean")throw Error("Invalid common review option");
  if(localThtFourLayer&&(!includeGerbers||!includeDrc||localTht||localEvidence||singleMountFourLayer))
    throw Error("Four-layer local THT offline review requires Gerbers and DRC; no other mode");
  if(localTht&&(!includeGerbers||!includeDrc||localEvidence||singleMountFourLayer))
    throw Error("Local THT fabrication review requires Gerbers and DRC; no other identity mode");
  if(singleMountFourLayer&&(!includeGerbers||!includeDrc||localEvidence))throw Error("Single-mount four-layer review requires Gerbers and DRC, registered parts only");
  if(outputPath!==undefined&&(typeof outputPath!=="string"||!outputPath.trim()||
     !outputPath.endsWith(".zip")||!includeGerbers||!includeDrc))throw Error("Common ZIP requires Gerber and DRC review");
  // Explicit offline review only. Local parts/anchors use a distinct, non-hosted scope.
  if(localEvidence&&(!includeGerbers||!includeDrc))throw Error("Local evidence requires Gerber and DRC review");
  if(partsReview&&outputPath===undefined)throw Error("Parts review requires common ZIP output");
  const output=outputPath===undefined?undefined:resolve(outputPath);
  if(output!==undefined&&existsSync(output))throw Error("Refusing existing review output");
  const catalogBytes=readFileSync(join(root,"library/catalog.json"));
  const catalog=JSON.parse(catalogBytes.toString("utf8"));
  const source=readJson(inputPath);
  const {document,report,partIds}=localThtFourLayer?prepareLocalThtFourLayerFabricationReview(catalog,source):localTht?prepareLocalThtFabricationReview(catalog,source):singleMountFourLayer?prepareCommonSingleMountReviewBoard(catalog,source):openPersistentMixedReviewDocument(catalog,source,{includeSingleMountBoard:true,
    ...(localEvidence?{localImporter:importReviewedPart}:{})});
  const board=singleMountFourLayer?report.singleMountReviewBoard:report.board;
  const layerOptions={fourLayer:singleMountFourLayer||localThtFourLayer,mixedSides:singleMountFourLayer};
  const usedIds=new Set(document.project.components.map(c=>c.lcsc));
  const localPartIds=document.evidence.filter(e=>e.registeredDraft!==true&&usedIds.has(e.candidate.lcsc)).map(e=>e.candidate.lcsc).sort();
  if(localEvidence&&!localPartIds.length)throw Error("Local evidence review requires a used design-local part");
  if(!board||!report.components)throw Error("Common drill review requires a nonempty board");
  if(report.preview.ratlines.length)throw Error("Unrouted common drill review");
  const expected=commonDrillExpectations(report);
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-common-drill-"));
  try{
    const plot=join(dir,"plots");mkdirSync(plot);
    writeFileSync(join(dir,"reference.kicad_pcb"),board);
    const run=(cmd,args,options={})=>execFileSync(cmd,args,{cwd:dir,timeout:60000,maxBuffer:4*1024*1024,
      encoding:"utf8",env:{...process.env,QT_QPA_PLATFORM:"offscreen"},...options});
    let drc;
    if(includeDrc){
      writeFileSync(join(dir,"reference.kicad_dru"),referenceReviewRules);
      run("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"]);
      const raw=readFileSync(join(dir,"drc.json"));
      drc={...checkCommonReviewDrc(JSON.parse(raw.toString("utf8"))),sha256:sha(raw),rulesSha256:sha(referenceReviewRules)};
    }
    run("kicad-cli",["pcb","export","drill","--format","excellon","--drill-origin","absolute",
      "--excellon-units","mm","--excellon-zeros-format","decimal","-o",plot+"/","reference.kicad_pcb"]);
    const drill=JSON.parse(run("python3",[join(root,"scripts/verify_round_tht_drills.py"),plot],{input:JSON.stringify(layerOptions.fourLayer?{...expected,copperLayers:4}:expected)}));
    checkCommonDrillAudit(drill,expected);
    let gerber;
    if(includeGerbers){
      run("kicad-cli",["pcb","export","gerbers","--layers",singleMountFourLayer?"F.Cu,In1.Cu,In2.Cu,B.Cu,Edge.Cuts,F.Paste,B.Paste,F.Mask,B.Mask":localThtFourLayer?"F.Cu,In1.Cu,In2.Cu,B.Cu,Edge.Cuts,F.Paste,F.Mask,B.Mask":"F.Cu,B.Cu,Edge.Cuts,F.Paste,F.Mask,B.Mask",
        "-o",plot+"/","reference.kicad_pcb"]);
      gerber=JSON.parse(run("python3",["-m","scripts.mixed_copper_audit",plot,...((singleMountFourLayer||localTht||localThtFourLayer)?[join(dir,"reference.kicad_pcb")]:[])],{cwd:root,
        input:JSON.stringify({board:{width:document.project.board.width,height:document.project.board.height},preview:report.preview,
          verifyPaste:true,verifyMask:true,commonMountReview:true,...(layerOptions.fourLayer?{fourLayer:true}:{}),...(singleMountFourLayer?{verifyBackPaste:true}:{})})}));
      checkCommonGerberAudit(gerber,report.preview,layerOptions);
      // Both explicit zone-free modes pass the exact serialized board to the
      // region auditor. Missing counts are not equivalent to zero.
      if((singleMountFourLayer||localTht||localThtFourLayer)&&Object.values(gerber.layers).some(layer=>layer.regions!==0))
        throw Error("Unexpected or missing copper region count in zone-free review");
    }
    if(sha(readFileSync(join(dir,"reference.kicad_pcb")))!==sha(board))throw Error("Reviewed board bytes changed");
    let netAudit;
    if(singleMountFourLayer||localTht||localThtFourLayer){
      // Independently compare actual serialized pad/track/via net identities and geometry.
      const preview={...report.preview,vias:report.preview.vias??[]};
      netAudit=JSON.parse(run("python3",["-c",`import json,sys
from pathlib import Path
from scripts.detached_net_audit import audit_detached_net_assignments
r=json.load(sys.stdin)
print(json.dumps(audit_detached_net_assignments(Path(sys.argv[1]).read_text(),r["model"],r["preview"],r["segmentNets"],allow_mixed=True)))
`,join(dir,"reference.kicad_pcb")],{cwd:root,input:JSON.stringify({model:document.project,preview,
        segmentNets:report.clearanceSegments.map(s=>s.net)})}));
      if(netAudit?.serializedNetAssignmentsVerified!==true||netAudit.orderReady!==false||
         netAudit.gerberNetAttributesVerified!==false||netAudit.pads!==preview.pads.length||
         netAudit.tracks!==preview.segments.length||netAudit.vias!==preview.vias.length)
        throw Error("Serialized net audit mismatch");
    }
    const result={format:localThtFourLayer?"pcbwb-local-tht-four-layer-fabrication-audit":localTht?"pcbwb-local-tht-fabrication-audit":singleMountFourLayer?"pcbwb-common-single-mount-four-layer-drill-review":"pcbwb-common-drill-review",version:1,documentSha256:sha(JSON.stringify(document)),
      boardSha256:sha(board),...((localTht||localThtFourLayer)?{localThtReview:{partIds,sourceAuthenticityVerified:false,partIdentityVerified:false,assemblyVerified:false,orderReady:false}}:{}),...(localEvidence?{localEvidenceReview:{partIds:localPartIds,sourceAuthenticityVerified:false,partIdentityVerified:false,assemblyVerified:false,orderReady:false}}:{}),drill:{...drill,sha256:sha(readFileSync(join(plot,drill.file)))},
      ...(includeGerbers?{gerber}:{}),...(includeDrc?{drc}:{}),...(netAudit?{netAudit}:{}),independentDrcExecuted:includeDrc,manufacturingQualified:false,orderReady:false};
    if(output===undefined)return result;
    const plotHashes=commonReviewPlotInventory(result.drill,gerber,readdirSync(plot),layerOptions);
    writeFileSync(join(dir,"design.json"),JSON.stringify(document));
    const expectedHashes={"design.json":result.documentSha256,
      "reference.kicad_pcb":result.boardSha256,"reference.kicad_dru":drc.rulesSha256,
      "drc.json":drc.sha256,...plotHashes};
    let assemblyReview;
    if(partsReview){
      const revision=result.documentSha256;
      // Derive the effective catalog from the already re-admitted evidence, never from caller-supplied catalog data.
      const partsCatalog=localEvidence?resolveWorkspace(catalog,workspaceDocument({...document.project,schemaVersion:1,routes:[]},document.evidence),
        importReviewedPart,false,{allowIndependentLocal:true}).catalog:catalog;
      const tables=(localTht||localThtFourLayer)?(()=>{const local=exportLocalThtAssemblyReview(catalog,document);
        return {bom:local.partsCsv,placement:local.placementCsv,count:document.project.components.length};
      })():(singleMountFourLayer?commonSingleMountFourLayerAssemblyReviewTables:commonAssemblyReviewTables)(document.project,partsCatalog,revision);
      const bom="REVIEW_ONLY-parts.csv",placement="REVIEW_ONLY-placement.csv",audit="REVIEW_ONLY-anchor-audit.json";
      writeFileSync(join(dir,bom),tables.bom);
      writeFileSync(join(dir,placement),tables.placement);
      const anchor=(localTht||localThtFourLayer)?JSON.parse(run("python3",["-c",`import json,sys
from pathlib import Path
from scripts.local_tht_assembly_position import audit_local_files
print(json.dumps(audit_local_files(*(Path(p) for p in sys.argv[1:5]),sys.argv[5],four_layer=sys.argv[6]=="4")))`,
        join(dir,"reference.kicad_pcb"),join(dir,bom),join(dir,placement),join(dir,"design.json"),revision,localThtFourLayer?"4":"2"],{cwd:root})):
        JSON.parse(run("python3",["-m","scripts.workspace_assembly_position","--detached",
        join(dir,"reference.kicad_pcb"),join(dir,bom),join(dir,placement),revision,String(tables.count)],{cwd:root}));
      checkCommonAssemblyAudit(anchor,{revision,boardSha256:result.boardSha256,
        partsSha256:sha(tables.bom),placementSha256:sha(tables.placement),count:tables.count});
      const auditBytes=JSON.stringify(anchor,null,2)+"\n";
      writeFileSync(join(dir,audit),auditBytes);
      Object.assign(expectedHashes,{[bom]:sha(tables.bom),[placement]:sha(tables.placement),[audit]:sha(auditBytes)});
      assemblyReview={scope:(localTht||localThtFourLayer)?"local-tht-model-datum-only-not-jlcpcb-cpl":localEvidence?"local-evidence-model-datum-only-not-jlcpcb-cpl":"model-datum-only-not-jlcpcb-cpl",revisionSha256:revision,count:tables.count,
        ...((localEvidence||localTht||localThtFourLayer)?{sourceAuthenticityVerified:false,partIdentityVerified:false}:{}),
        anchorParity:true,modelAngleParity:true,centroidVerified:false,rotationVerified:false,assemblyVerified:false,orderReady:false,
        files:[bom,placement,audit]};
    }
    const paths=Object.keys(expectedHashes).sort();
    const files=Object.fromEntries(paths.map(p=>{
      const path=join(dir,p),stat=lstatSync(path);
      if(!stat.isFile()||!stat.size||stat.size>32*1024*1024)throw Error("Invalid common review file: "+p);
      const hash=sha(readFileSync(path));
      if(hash!==expectedHashes[p])throw Error("Audited common review file changed: "+p);
      return [p,{bytes:stat.size,sha256:hash}];
    }));
    const manifest={...result,format:localThtFourLayer?(partsReview?"pcbwb-local-tht-four-layer-parts-review":"pcbwb-local-tht-four-layer-fabrication-review"):localTht?(partsReview?"pcbwb-local-tht-parts-review":"pcbwb-local-tht-fabrication-review"):singleMountFourLayer?(partsReview?"pcbwb-common-single-mount-four-layer-parts-review":"pcbwb-common-single-mount-four-layer-fabrication-review"):"pcbwb-common-fabrication-review",status:"review-only",
      catalogSha256:sha(catalogBytes),files,...(assemblyReview?{assemblyReview}:{}),limitations:["No silkscreen or zone export",
        partsReview?"Review parts/model anchors only; no production BOM/CPL or assembly qualification":"No production BOM/CPL or assembly qualification","Unaudited Gerber job metadata omitted",
        "DRC warnings retained",...((localEvidence||localTht||localThtFourLayer)?["Design-local evidence is caller-supplied; source authenticity and part identity not independently verified"]:[]),"No production or order approval"]};
    writeFileSync(join(dir,"review-manifest.json"),JSON.stringify(manifest,null,2)+"\n");
    // Standard-library ZIP; explicit names only, never overwrite a user file.
    const archive=join(dir,"review.zip");
    // Reopen the finished archive and recheck its actual bytes before publication.
    run("python3",["-c","import sys, zipfile, hashlib, json\narchive, *paths = sys.argv[1:]\nwith open('review-manifest.json', 'rb') as f:\n manifest_bytes = f.read()\nmanifest = json.loads(manifest_bytes)\nexpected = manifest['files']\nif len(paths) != len(set(paths)) or set(paths) != set(expected) | {'review-manifest.json'}:\n raise ValueError('Common review ZIP inventory mismatch')\nwith zipfile.ZipFile(archive, 'x', zipfile.ZIP_DEFLATED) as z:\n for p in paths: z.write(p, p)\nwith zipfile.ZipFile(archive) as z:\n if sorted(z.namelist()) != sorted(paths) or z.read('review-manifest.json') != manifest_bytes:\n  raise ValueError('Common review ZIP inventory or manifest changed')\n for p, info in expected.items():\n  data = z.read(p)\n  if len(data) != info['bytes'] or hashlib.sha256(data).hexdigest() != info['sha256']:\n   raise ValueError('Common review ZIP payload changed: ' + p)\n if z.testzip() is not None:\n  raise ValueError('Common review ZIP CRC mismatch')\n",archive,...paths,"review-manifest.json"]);
    copyFileSync(archive,output,constants.COPYFILE_EXCL);
    return manifest;
  }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const [input,...extra]=process.argv.slice(2);
  if(!input)throw Error("Usage: node scripts/common-drill-review.mjs INPUT.json [--gerbers] [--drc] [--parts-review] [--local-evidence] [--local-tht] [--local-tht-four-layer] [--single-mount-four-layer] [--zip NEW.zip]");
  const i=extra.indexOf("--zip");
  let outputPath;
  if(i!==-1){
    if(i!==extra.length-2)throw Error("--zip NEW.zip must be the final option");
    outputPath=extra[i+1];extra.splice(i,2);
  }
  const singleMountFourLayer=extra.includes("--single-mount-four-layer");
  if(singleMountFourLayer)extra.splice(extra.indexOf("--single-mount-four-layer"),1);
  console.log(JSON.stringify(reviewCommonDrills(input,{...parseCommonReviewOptions(extra),outputPath,singleMountFourLayer}),null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
