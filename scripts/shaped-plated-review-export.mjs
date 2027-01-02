// Explicit detached shaped-pad fabrication REVIEW ONLY. No hosted admission.
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,readdirSync,lstatSync,copyFileSync,constants} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {compareShapedSchematicPcb} from "./shaped-schematic-pcb.mjs";
import {summarizeDrc} from "./shaped-combined-diagnostic.mjs";
import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {checkMixedReviewDrc} from "./mixed-review-export.mjs";
import {shapedAssemblyReference} from "./shaped-assembly-reference.mjs";
import {shapedCatalogBomPreflight,shapedExplicitThtBomPreflight} from "../site/shaped-catalog-bom-preflight.js";
import {auditShapedAssemblyDirectory} from "./shaped-assembly-anchor-audit.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const json=v=>JSON.stringify(v,null,2)+"\n";
function fileRecord(path){
  const st=lstatSync(path);
  if(!st.isFile()||!st.size||st.size>32*1024*1024)throw Error("Invalid review file");
  const bytes=readFileSync(path);
  if(bytes.length!==st.size)throw Error("Review file changed while reading");
  return {bytes:bytes.length,sha256:sha(bytes)};
}
// Bind every audited plot to the exact staged bytes, rejecting missing/extra files.
export function shapedPlotNames(audit,records,four){
  const g=audit.gerber, layers=four?["F.Cu","In1.Cu","In2.Cu","B.Cu"]:["F.Cu","B.Cu"];
  if(audit.format!=="pcbwb-shaped-plated-parity"||audit.version!==1||audit.orderReady!==false||
     audit.nets?.serializedNetAssignmentsVerified!==true||audit.nets.gerberNetAttributesVerified!==false||
     audit.drills?.orderReady!==false||g?.orderReady!==false||g.outlineGeometryVerified!==true||
     Object.keys(g.layers??{}).sort().join()!==layers.slice().sort().join()||
     Object.keys(g.maskGeometry??{}).sort().join()!=="B.Mask,F.Mask")
    throw Error("Invalid shaped review audit");
  const items=[g.outlineIdentity,g.frontPasteGeometry,...layers.map(k=>g.layers[k]),
    g.maskGeometry["F.Mask"],g.maskGeometry["B.Mask"]];
  const names=[audit.drills.file,...items.map(p=>p?.file)];
  if(new Set(names).size!==(four?9:7)||names.some(n=>typeof n!=="string"||!/^reference[\w.-]*$/.test(n)||!Object.hasOwn(records,n))||
     !names[0].endsWith(".drl")||items.some(p=>p.sha256!==records[p.file].sha256)||
     Object.keys(records).some(n=>!names.includes(n)&&n!=="reference-job.gbrjob"))
    throw Error("Unexpected or changed shaped plot inventory");
  return names;
}
// Bind the ERC/netlist diagnostic to the actual staged board and the one DRC
// report used by the fabrication gate. This is evidence, not an ERC pass.
export function electricalExportEvidence(model,catalog,sources,drcRaw,cross){
  if(cross?.schematicPcbParity!==true||cross.boardSha256!==sha(sources["reference.kicad_pcb"])||
     cross.erc?.ercExecuted!==true||cross.erc?.netlistParity!==true||
     cross.erc.designSha256!==sha(JSON.stringify(model))||
     cross.erc.catalogSha256!==sha(JSON.stringify(catalog))||
     cross.orderReady!==false||cross.erc.ercPassed!==false)
    throw Error("Electrical export diagnostic identity mismatch");
  const counts=summarizeDrc(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(drcRaw)));
  return {format:"pcbwb-shaped-electrical-fabrication-evidence",version:1,
    singleExportExecution:true,copperLayers:model.version===2?4:2,
    designSha256:sha(sources["design.json"]),boardSha256:cross.boardSha256,
    rulesSha256:sha(sources["reference.kicad_dru"]),drcReportSha256:sha(drcRaw),
    drcCounts:counts,schematicPcb:cross,
    catalogBomPreflight:{...shapedCatalogBomPreflight(model,catalog),
      designSha256:sha(sources["design.json"]),catalogSnapshotSha256:cross.erc.catalogSha256},
    ercPassed:false,manufacturingQualified:false,orderReady:false};
}
// Detached opt-in only: exact original design bytes and explicit sidecar
// must travel together. No changes to the legacy hosted export inventory.
export function explicitThtExportEvidence(model,catalog,designRaw,bindingRaw){
  if(!designRaw.length||designRaw.length>LIMIT||!bindingRaw.length||bindingRaw.length>65536)
    throw Error("Invalid THT export input size");
  const decode=bytes=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  if(JSON.stringify(decode(designRaw))!==JSON.stringify(model))throw Error("THT export design mismatch");
  const binding=decode(bindingRaw);
  if(!Array.isArray(binding?.bindings)||!binding.bindings.length)throw Error("Missing THT export selections");
  const report=shapedExplicitThtBomPreflight(model,catalog,binding,sha(designRaw));
  if(binding.bindings.some(b=>!report.rows.some(r=>r.ref===b.ref&&r.declaredLcsc===b.lcsc&&r.status==="snapshot-match")))
    throw Error("THT export selection does not match catalog");
  return {...report,bindingFileSha256:sha(bindingRaw),catalogSnapshotSha256:sha(JSON.stringify(catalog))};
}
function boundedExportBytes(path,max){
  const st=lstatSync(path);
  if(!st.isFile()||!st.size||st.size>max)throw Error("Invalid THT export file size");
  const raw=readFileSync(path);
  if(raw.length!==st.size)throw Error("THT export file changed while reading");
  return raw;
}
export function exportShapedReview(inputPath,outputPath,{assemblyReference=false,electricalCatalogPath,thtBindingsPath}={}){
  if(thtBindingsPath!==undefined&&(electricalCatalogPath===undefined||assemblyReference!==true))
    throw Error("THT export requires assembly reference and electrical catalog");
  const catalogFileSha256=electricalCatalogPath===undefined?undefined:fileRecord(electricalCatalogPath).sha256;
  const catalog=electricalCatalogPath===undefined?undefined:readJson(electricalCatalogPath);
  if(catalog!==undefined&&fileRecord(electricalCatalogPath).sha256!==catalogFileSha256)
    throw Error("Electrical catalog changed while reading");
  const designRaw=thtBindingsPath===undefined?undefined:boundedExportBytes(inputPath,LIMIT);
  const bindingRaw=thtBindingsPath===undefined?undefined:boundedExportBytes(thtBindingsPath,65536);
  const model=readJson(inputPath);
  const explicit= bindingRaw===undefined?undefined:explicitThtExportEvidence(model,catalog,designRaw,bindingRaw);
  const report=buildRoundThtReviewBoard(model,{allowFourLayer:true,allowVias:true,editingOnly:true,
    allowShapedPlated:true,includeShapedReviewBoard:true,includePreview:true,includeRouteIdentity:true});
  if(report.board!==null||typeof report.shapedReviewBoard!=="string"||report.preview.ratlines.length)
    throw Error("Fully routed shaped plated review required");
  // Match the independent net audit scope before starting KiCad. A shaped
  // reference tag alone does not imply any noncircular plated copper.
  if(!report.preview.pads.some(p=>p.drill!==undefined&&["rect","pill"].includes(p.shape)))
    throw Error("Expected shaped plated net inventory (rectangular or oval plated pad required)");
  const four=model.version===2,output=resolve(outputPath);
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-shaped-export-"));
  let created=false;
  try{
    const plot=join(dir,"plots");mkdirSync(plot);
    const sources={"design.json":designRaw??json(model),"reference.kicad_pcb":report.shapedReviewBoard,
      "reference.kicad_dru":referenceReviewRules};
    for(const [name,content] of Object.entries(sources))writeFileSync(join(dir,name),content);
    const run=(cmd,args,options={})=>execFileSync(cmd,args,{cwd:dir,timeout:60000,
      maxBuffer:16*1024*1024,encoding:"utf8",env:{...process.env,QT_QPA_PLATFORM:"offscreen"},...options});
    run("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"]);
    const drcPath=join(dir,"drc.json"),drcStat=lstatSync(drcPath);
    if(!drcStat.isFile()||!drcStat.size||drcStat.size>LIMIT)throw Error("Invalid review DRC report");
    const drcRaw=readFileSync(drcPath);
    if(drcRaw.length!==drcStat.size)throw Error("DRC report changed while reading");
    const drc=checkMixedReviewDrc(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(drcRaw)));
    run("kicad-cli",["pcb","export","gerbers","--layers",
      four?"F.Cu,In1.Cu,In2.Cu,B.Cu,Edge.Cuts,F.Paste,F.Mask,B.Mask":"F.Cu,B.Cu,Edge.Cuts,F.Paste,F.Mask,B.Mask",
      "-o",plot+"/","reference.kicad_pcb"]);
    run("kicad-cli",["pcb","export","drill","--format","excellon","--drill-origin","absolute",
      "--excellon-units","mm","--excellon-zeros-format","decimal","-o",plot+"/","reference.kicad_pcb"]);
    const inventory=()=>Object.fromEntries(readdirSync(plot).sort().map(n=>[n,fileRecord(join(plot,n))]));
    const before=inventory();
    const audit=JSON.parse(run("python3",["-m","scripts.shaped_plated_review_audit",plot],{cwd:root,
      input:json({source:report.shapedReviewBoard,model,preview:report.preview,segmentNets:report.clearanceSegments.map(s=>s.net)})}));
    const names=shapedPlotNames(audit,before,four);
    if(json(inventory())!==json(before)||Object.entries(sources).some(([n,v])=>sha(v)!==fileRecord(join(dir,n)).sha256)||
       audit.drills.platedComponentHoles!==report.expectedDrills.length||
       audit.drills.platedViaHoles!==(report.expectedVias?.length??0)||
       audit.nets.pads!==report.preview.pads.length||audit.nets.tracks!==report.segments||
       audit.nets.vias!==(report.expectedVias?.length??0))
      throw Error("Shaped review parity or file identity mismatch");
    let assembly;
    const assemblyPaths=[];
    if(assemblyReference===true){
      const {partsCsv,placementCsv,...summary}=shapedAssemblyReference(model,sources["reference.kicad_pcb"],sha(sources["design.json"]));
      assembly=summary;
      for(const [name,content] of Object.entries({"REFERENCE_ONLY-parts.csv":partsCsv,"REFERENCE_ONLY-placement.csv":placementCsv})){
        writeFileSync(join(dir,name),content);assemblyPaths.push(name);
      }
    }
    const electricalPaths=[];
    if(catalog!==undefined){
      const board=readFileSync(join(dir,"reference.kicad_pcb"));
      const cross=compareShapedSchematicPcb(model,catalog,board);
      const evidence=electricalExportEvidence(model,catalog,sources,drcRaw,cross);
      const bytes=json(evidence);
      if(Buffer.byteLength(bytes)>12*1024*1024)throw Error("Electrical evidence exceeds 12 MiB");
      writeFileSync(join(dir,"electrical-diagnostic.json"),bytes);
      electricalPaths.push("electrical-diagnostic.json");
    }
    if(explicit!==undefined){
      for(const [name,bytes] of Object.entries({"tht-supplier-bindings.json":bindingRaw,"tht-bom-evidence.json":json(explicit)})){
        writeFileSync(join(dir,name),bytes);electricalPaths.push(name);
      }
      if(fileRecord(inputPath).sha256!==explicit.designSha256||fileRecord(thtBindingsPath).sha256!==explicit.bindingFileSha256||
         explicit.catalogSnapshotSha256!==sha(JSON.stringify(catalog)))
        throw Error("THT export inputs changed");
    }
    if((catalog!==undefined&&fileRecord(electricalCatalogPath).sha256!==catalogFileSha256)||
       sha(drcRaw)!==fileRecord(drcPath).sha256||
       Object.entries(sources).some(([n,v])=>sha(v)!==fileRecord(join(dir,n)).sha256)||
       json(inventory())!==json(before))throw Error("Review input changed after diagnostic");
    const paths=[...Object.keys(sources),"drc.json",...names.map(n=>"plots/"+n),...assemblyPaths,...electricalPaths];
    const files=Object.fromEntries(paths.sort().map(n=>[n,fileRecord(join(dir,n))]));
    // Check the actual staged archive records, not just the input paths.
    if(explicit!==undefined&&(files["design.json"].sha256!==explicit.designSha256||
       files["tht-supplier-bindings.json"].sha256!==explicit.bindingFileSha256||
       files["tht-bom-evidence.json"].sha256!==sha(json(explicit))))
      throw Error("Staged THT export evidence changed");
    const manifest={format:"pcbwb-shaped-plated-fabrication-review",version:1,status:"review-only",
      orderReady:false,manufacturingQualified:false,independentDrcExecuted:true,copperLayers:four?4:2,
      drc,audit,files,...(assembly?{assemblyReference:assembly}:{}),
      ...(explicit?{explicitThtBomEvidence:{file:"tht-bom-evidence.json",bindingFile:"tht-supplier-bindings.json",orderReady:false}}:{}),
      ...(electricalPaths.length?{electricalDiagnostic:{file:"electrical-diagnostic.json",singleExportExecution:true,ercPassed:false,catalogFileSha256}}:{}),limitations:["No Gerber X2 net attribute verification","No filled zones, bottom SMD or silkscreen export",
        "No JLCPCB upload BOM/CPL or supplier, plating, stackup, assembly or order qualification","Unaudited Gerber job metadata omitted"]};
    writeFileSync(join(dir,"review-manifest.json"),json(manifest));
    if(assemblyReference===true){
      // Audit the staged exact board/CSVs before publishing any output. Omit the
      // preliminary manifest digest to avoid a self-referential final manifest.
      const {manifestSha256:stagedManifestSha256,...evidence}=auditShapedAssemblyDirectory(dir);
      if(stagedManifestSha256!==fileRecord(join(dir,"review-manifest.json")).sha256||
         evidence.boardSha256!==files["reference.kicad_pcb"].sha256||
         evidence.designSha256!==files["design.json"].sha256||
         evidence.partsSha256!==files["REFERENCE_ONLY-parts.csv"].sha256||
         evidence.placementSha256!==files["REFERENCE_ONLY-placement.csv"].sha256)
        throw Error("Shaped independent anchor evidence changed");
      manifest.independentAnchorEvidence=evidence;
      writeFileSync(join(dir,"review-manifest.json"),json(manifest));
    }
    writeFileSync(join(dir,"DO_NOT_ORDER.txt"),"REVIEW ONLY — no manufacturing or order approval.\n");
    mkdirSync(output);created=true;mkdirSync(join(output,"plots"));
    for(const n of [...paths,"review-manifest.json","DO_NOT_ORDER.txt"])
      copyFileSync(join(dir,n),join(output,n),constants.COPYFILE_EXCL);
    for(const n of paths)if(json(fileRecord(join(output,n)))!==json(files[n]))throw Error("Copied review file changed");
    return manifest;
  }catch(e){
    if(created)rmSync(output,{recursive:true,force:true});
    throw e;
  }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const options={};
  for(let i=4;i<process.argv.length;i++){
    if(process.argv[i]==="--assembly-reference"&&!options.assemblyReference)options.assemblyReference=true;
    else if(process.argv[i]==="--electrical-catalog"&&options.electricalCatalogPath===undefined&&
      process.argv[i+1]&&!process.argv[i+1].startsWith("--"))options.electricalCatalogPath=process.argv[++i];
    else if(process.argv[i]==="--tht-bindings"&&options.thtBindingsPath===undefined&&
      process.argv[i+1]&&!process.argv[i+1].startsWith("--"))options.thtBindingsPath=process.argv[++i];
    else throw Error("Invalid shaped review option");
  }
  if(process.argv.length<4)throw Error("Usage: node scripts/shaped-plated-review-export.mjs DESIGN.json NEW_DIRECTORY [--assembly-reference] [--electrical-catalog CATALOG.json] [--tht-bindings BINDINGS.json]");
  console.log(json(exportShapedReview(process.argv[2],process.argv[3],options)));
}catch(e){console.error(e.message);process.exitCode=1;}
