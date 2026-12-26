// Explicit common zone review. Four-layer fill is a separate opt-in; no manufacturing or browser approval.
import {readFileSync,writeFileSync,mkdtempSync,rmSync,lstatSync,copyFileSync,mkdirSync,readdirSync,constants} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {openCommonSilkReviewDocument} from "../site/common-silk-review.js";
import {readJson} from "./workspace-json.mjs";
import {openPersistentMixedReviewDocument,openCommonFourLayerReviewDocument,openCommonMixedSideFourLayerReviewDocument,prepareCommonSingleMountReviewBoard,prepareCommonSingleMountZoneReview,checkCommonZoneConnectivityCandidate,openLocalThtCommonReviewDocument,prepareLocalThtFabricationReview,prepareLocalThtFourLayerFabricationReview} from "../site/round-tht-migration.js";
import {resolveWorkspace,workspaceDocument} from "../site/draft-workspace.js";
import {validateProject} from "../site/project-model.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {zoneReviewManifestIdentity} from "../library/zone-review-manifest.js";
import {referenceReviewRules,appendReferenceSilkscreen} from "../site/reference-review-board.js";
import {commonZonedSilkAssemblyReviewTables,commonMixedFourLayerAssemblyReviewTables,commonSingleMountFourLayerAssemblyReviewTables} from "../site/assembly-review.js";
import {checkCommonAssemblyAudit,checkCommonReviewDrc,commonDrillExpectations,checkCommonDrillAudit,checkCommonGerberAudit,commonReviewPlotInventory} from "./common-drill-review.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const sha=v=>createHash("sha256").update(v).digest("hex");
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===keys;

// Zones are accepted only by this explicitly selected route. The existing
// common manufacturing exporter still rejects the original zoned document.
export function commonZoneInput(catalog,source,{localEvidence=false}={}){
  if(typeof localEvidence!=="boolean"||source?.project?.schemaVersion!==3)
    throw Error("Explicit common zone document required");
  const zones=source.project.zones;
  if(!Array.isArray(zones)||zones.length<1||zones.length>16||
     zones.some(z=>!exact(z,"bounds,clearance,id,layer,net")||
       !exact(z.bounds,"xMax,xMin,yMax,yMin")||!["top","bottom"].includes(z.layer)))
    throw Error("Expected 1–16 two-layer rectangular zones");
  const bare=structuredClone(source);
  delete bare.project.zones;
  const options=localEvidence?{localImporter:importReviewedPart}:{};
  const {document,report}=openPersistentMixedReviewDocument(catalog,bare,{includeSingleMountBoard:true,...options});
  const logical={...document.project,schemaVersion:1,routes:[],zones};
  const active=resolveWorkspace(catalog,workspaceDocument({...logical,zones:[]},document.evidence),
    options.localImporter??null,false,{allowIndependentLocal:localEvidence});
  validateProject(logical,active.catalog);
  const used=new Set(document.project.components.map(c=>c.lcsc));
  if(localEvidence&&!document.evidence.some(e=>e.registeredDraft!==true&&used.has(e.candidate.lcsc)))
    throw Error("Local evidence requires a used design-local part");
  // Only zone-bearing nets may have missing trace links. This is not a
  // connectivity assertion: the fresh filled-board DRC below remains mandatory.
  if(!report.board||!report.components)
    throw Error("Zone review requires a nonempty common board");
  checkCommonZoneConnectivityCandidate(zones,report.preview.ratlines);
  return {document:{...document,project:{...document.project,zones:structuredClone(zones)}},board:report.board,report};
}

// Schema 4 uses the existing common four-layer admission twice: first with
// zones (validates all bounds/net/layer fields), then without (exposes the
// identical unfilled board only to this explicitly selected fill path).
export function commonFourLayerZoneInput(catalog,source,{localEvidence=false,mixedSides=false}={}){
  if(typeof localEvidence!=="boolean"||typeof mixedSides!=="boolean"||source?.project?.schemaVersion!==4)
    throw Error("Explicit common four-layer zone document required");
  const open=mixedSides?openCommonMixedSideFourLayerReviewDocument:openCommonFourLayerReviewDocument;
  const admission={...(localEvidence?{localImporter:importReviewedPart}:{}),...(mixedSides?{allowZones:true}:{})};
  const {document}=open(catalog,source,admission);
  const zones=document.project.zones;
  if(!Array.isArray(zones)||!zones.length)
    throw Error("Expected nonempty four-layer rectangular zones");
  const used=new Set(document.project.components.map(c=>c.lcsc));
  if(localEvidence&&!document.evidence.some(e=>e.registeredDraft!==true&&used.has(e.candidate.lcsc)))
    throw Error("Local evidence requires a used design-local part");
  const bare=structuredClone(document);
  delete bare.project.zones;
  const {report}=open(catalog,bare,admission);
  if(!report.board||!report.components)
    throw Error("Zone review requires a nonempty common board");
  checkCommonZoneConnectivityCandidate(zones,report.preview.ratlines);
  return {document,board:report.board,report};
}

// Explicit combined admission: validate each restricted projection and require
// identical normalized copper/evidence before restoring both feature sets.
export function commonZoneSilkInput(catalog,source,{localEvidence=false,fourLayer=false,mixedSides=false}={}){
  if(typeof mixedSides!=="boolean"||(mixedSides&&(!fourLayer||localEvidence)))
    throw Error("Mixed zoned silk requires four-layer frozen evidence");
  if(typeof localEvidence!=="boolean"||typeof fourLayer!=="boolean"||
     source?.project?.schemaVersion!==(fourLayer?4:3)||
     !Array.isArray(source.project.silkscreen)||!source.project.silkscreen.length)
    throw Error("Explicit zoned silk document with nonempty artwork required");
  const zonesOnly=structuredClone(source),silkOnly=structuredClone(source);
  delete zonesOnly.project.silkscreen;delete zonesOnly.project.silkLabels;
  delete silkOnly.project.zones;
  const zone=(fourLayer?commonFourLayerZoneInput:commonZoneInput)(catalog,zonesOnly,{localEvidence,mixedSides});
  const silk=openCommonSilkReviewDocument(catalog,silkOnly,{mixedSides,...(localEvidence?{localImporter:importReviewedPart}:{})});
  const a=structuredClone(zone.document),b=structuredClone(silk.document);
  delete a.project.zones;delete b.project.silkscreen;delete b.project.silkLabels;
  if(!isDeepStrictEqual(a,b))throw Error("Combined review projections disagree");
  const board=appendReferenceSilkscreen(zone.board,silk.document.project.silkscreen);
  if(board!==silk.report.board)throw Error("Combined review board projections disagree");
  const document=structuredClone(zone.document);
  for(const key of ["silkscreen","silkLabels"])
    if(Object.hasOwn(silk.document.project,key))document.project[key]=silk.document.project[key];
  if(Buffer.byteLength(JSON.stringify(document))>2000000)throw Error("Combined review exceeds 2 MB");
  return {document,board,report:zone.report,silkStrokes:silk.report.silkStrokes};
}

// Strict bare single-mount admission remains authoritative for physical routing.
// Validate artwork separately and compare normalized physical projections.
export function commonSingleMountZoneSilkInput(catalog,source){
  if(source?.project?.schemaVersion!==4||!Array.isArray(source.project.silkscreen)||!source.project.silkscreen.length||
     Buffer.byteLength(JSON.stringify(source))>2000000)
    throw Error("Explicit single-mount zoned silk document required");
  const zoneOnly=structuredClone(source),silkOnly=structuredClone(source);
  delete zoneOnly.project.silkscreen;delete zoneOnly.project.silkLabels;
  delete silkOnly.project.zones;
  const zone=prepareCommonSingleMountZoneReview(catalog,zoneOnly);
  const silk=openCommonSilkReviewDocument(catalog,silkOnly,{mixedSides:true,allowIncompleteMixedDraft:true,includeRouteIdentity:true});
  const a=structuredClone(zone.document),b=structuredClone(silk.document);
  delete a.project.zones;delete b.project.silkscreen;delete b.project.silkLabels;
  if(!isDeepStrictEqual(a,b))throw Error("Single-mount zoned silk projections disagree");
  const bare=prepareCommonSingleMountReviewBoard(catalog,b);
  if(bare.report.singleMountReviewBoard!==zone.board||silk.report.board!==null)
    throw Error("Single-mount zoned silk board projections disagree");
  const document=structuredClone(zone.document);
  for(const key of ["silkscreen","silkLabels"])
    if(Object.hasOwn(silk.document.project,key))document.project[key]=silk.document.project[key];
  if(Buffer.byteLength(JSON.stringify(document))>2000000)throw Error("Combined review exceeds 2 MB");
  return {document,board:appendReferenceSilkscreen(zone.board,document.project.silkscreen),report:zone.report,silkStrokes:silk.report.silkStrokes};
}

// Local identities stay in a separate opt-in review scope. Require complete
// routed copper before adding zones; do not infer connections from outlines.
export function localThtZoneInput(catalog,source,{fourLayer=false}={}){
  if(typeof fourLayer!=="boolean"||source?.version!==(fourLayer?2:1)||
     source?.format!=="pcbwb-local-tht-common-review"||!Array.isArray(source.project?.zones)||!source.project.zones.length)
    throw Error("Explicit local THT zoned review document required");
  const {document}=openLocalThtCommonReviewDocument(catalog,source);
  const bare=structuredClone(document);
  delete bare.project.zones;
  const admitted=(fourLayer?prepareLocalThtFourLayerFabricationReview:prepareLocalThtFabricationReview)(catalog,bare);
  if(!isDeepStrictEqual(admitted.document,bare))throw Error("Local THT zoned projection changed");
  return {document,board:admitted.report.board,report:admitted.report};
}

export function reviewCommonZones(inputPath,outputPath,options={}){
  if(typeof outputPath!=="string"||!outputPath.endsWith(".zip"))throw Error("New review ZIP path required");
  if(options.includeGerbers!==undefined&&typeof options.includeGerbers!=="boolean")throw Error("Invalid zone plot option");
  if(options.fourLayer!==undefined&&typeof options.fourLayer!=="boolean")throw Error("Invalid four-layer zone option");
  const fourLayer=options.fourLayer===true;
  if(options.localTht!==undefined&&typeof options.localTht!=="boolean")throw Error("Invalid local THT zone option");
  const localTht=options.localTht===true;
  if(localTht&&(options.localEvidence===true||options.mixedSides===true||options.singleMountFourLayer===true||
    options.includeSilk===true||options.silkPreview===true||options.partsReview===true||options.includeGerbers!==true))
    throw Error("Local THT zones require explicit Gerber-only review");
  if(options.includeSilk!==undefined&&typeof options.includeSilk!=="boolean")throw Error("Invalid combined silk option");
  const includeSilk=options.includeSilk===true;
  if(options.silkPreview!==undefined&&typeof options.silkPreview!=="boolean")throw Error("Invalid silk preview option");
  const silkPreview=options.silkPreview===true;
  if(options.partsReview!==undefined&&typeof options.partsReview!=="boolean")throw Error("Invalid parts review option");
  const partsReview=options.partsReview===true;
  if(options.mixedSides!==undefined&&typeof options.mixedSides!=="boolean")throw Error("Invalid mixed side zone option");
  const mixedSides=options.mixedSides===true;
  if(options.singleMountFourLayer!==undefined&&typeof options.singleMountFourLayer!=="boolean")throw Error("Invalid single-mount zone option");
  const singleMountFourLayer=options.singleMountFourLayer===true;
  if(singleMountFourLayer&&(!fourLayer||mixedSides||silkPreview||options.localEvidence===true||options.includeGerbers!==true))
    throw Error("Single-mount zones require explicit four-layer Gerber review with frozen evidence only");
  const dualSidePlots=mixedSides||singleMountFourLayer;
  if(mixedSides&&!fourLayer)
    throw Error("Mixed side zones require four-layer review");
  if(mixedSides&&partsReview&&options.localEvidence===true)
    throw Error("Mixed zoned assembly requires frozen evidence");
  if(mixedSides&&includeSilk&&options.localEvidence===true)
    throw Error("Mixed zoned silk requires frozen evidence");
  if(partsReview&&!singleMountFourLayer&&(!includeSilk||options.includeGerbers!==true))throw Error("Combined parts review requires silk and Gerber export");
  if(silkPreview&&(!mixedSides||!fourLayer||!includeSilk||options.includeGerbers===true||partsReview||options.localEvidence===true))
    throw Error("Silk fill preview requires explicit mixed four-layer frozen artwork without plots or assembly");
  if(includeSilk&&options.includeGerbers!==true&&!silkPreview)throw Error("Combined silk review requires Gerber export");
  const output=resolve(outputPath);
  try{lstatSync(output);throw Error("Refusing existing zone review output");}catch(e){if(e.code!=="ENOENT")throw e;}
  const catalogBytes=readFileSync(join(root,"library/catalog.json"));
  const {document,board,report,silkStrokes}=(localTht?localThtZoneInput:singleMountFourLayer?(includeSilk?commonSingleMountZoneSilkInput:prepareCommonSingleMountZoneReview):includeSilk?commonZoneSilkInput:fourLayer?commonFourLayerZoneInput:commonZoneInput)(JSON.parse(catalogBytes),readJson(inputPath),options);
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-common-zone-"));
  try{
    const run=(cmd,args,extra={})=>execFileSync(cmd,args,{cwd:dir,encoding:"utf8",timeout:120000,
      maxBuffer:4*1024*1024,env:{...process.env,QT_QPA_PLATFORM:"offscreen"},...extra});
    const boardPath=join(dir,"reference.kicad_pcb"),rulesPath=join(dir,"reference.kicad_dru");
    writeFileSync(join(dir,"design.json"),JSON.stringify(document));
    writeFileSync(join(dir,"bare.kicad_pcb"),board);
    writeFileSync(rulesPath,referenceReviewRules);
    // Existing adapter's native naming mode uses literal (not slash-prefixed)
    // net names. Layer restriction was already checked by commonZoneInput.
    const pythonEnv={...process.env,PYTHONPATH:root,QT_QPA_PLATFORM:"offscreen"};
    const zones=JSON.stringify(document.project.zones);
    run("python3",["-c","import sys,json; from pathlib import Path; from scripts.zone_fill import inject_zones; Path('reference.kicad_pcb').write_text(inject_zones(Path('bare.kicad_pcb').read_text(),json.load(sys.stdin),native_four_layer=True,deterministic_ids=True),encoding='utf8')"],{input:zones,env:pythonEnv});
    run("kicad-cli",["pcb","drc","--severity-all","--format","json","--refill-zones","--save-board","-o","drc.json","reference.kicad_pcb"]);
    const bounded=p=>{const s=lstatSync(p);if(!s.isFile()||!s.size||s.size>32*1024*1024)throw Error("Invalid zone review file");return readFileSync(p);};
    bounded(boardPath);
    const drc=checkCommonReviewDrc(JSON.parse(bounded(join(dir,"drc.json"))));
    const parity=JSON.parse(run("python3",["-c","import sys,json; from pathlib import Path; from scripts.zone_fill import audit_filled_zones; print(json.dumps(audit_filled_zones(Path('reference.kicad_pcb').read_text(),json.load(sys.stdin),native_four_layer=True)))"],{input:zones,env:pythonEnv}));
    if(!Array.isArray(parity)||parity.length!==document.project.zones.length)throw Error("Incomplete zone parity");
    if(sha(bounded(rulesPath))!==sha(referenceReviewRules)||sha(bounded(join(dir,"bare.kicad_pcb")))!==sha(board))
      throw Error("Zone review source changed");
    if(sha(bounded(join(dir,"design.json")))!==sha(JSON.stringify(document)))throw Error("Zone review design changed");
    const paths=["design.json","bare.kicad_pcb","reference.kicad_pcb","reference.kicad_dru","drc.json","DO_NOT_ORDER.txt"];
    let plotEvidence;
    if(options.includeGerbers===true){
      const before=Object.fromEntries(paths.filter(p=>p!=="DO_NOT_ORDER.txt").map(p=>[p,sha(bounded(join(dir,p)))]));
      const plot=join(dir,"plots");mkdirSync(plot);
      run("kicad-cli",["pcb","export","gerbers","--layers",dualSidePlots?"F.Cu,In1.Cu,In2.Cu,B.Cu,Edge.Cuts,F.Paste,B.Paste,F.Mask,B.Mask":fourLayer?"F.Cu,In1.Cu,In2.Cu,B.Cu,Edge.Cuts,F.Paste,F.Mask,B.Mask":"F.Cu,B.Cu,Edge.Cuts,F.Paste,F.Mask,B.Mask",
        "-o",plot+"/","reference.kicad_pcb"]);
      run("kicad-cli",["pcb","export","drill","--format","excellon","--drill-origin","absolute",
        "--excellon-units","mm","--excellon-zeros-format","decimal","-o",plot+"/","reference.kicad_pcb"]);
      const expected=commonDrillExpectations(report);
      const drill=JSON.parse(run("python3",[join(root,"scripts/verify_round_tht_drills.py"),plot],{input:JSON.stringify(fourLayer?{...expected,copperLayers:4}:expected)}));
      checkCommonDrillAudit(drill,expected);
      const gerber=JSON.parse(run("python3",["-m","scripts.mixed_copper_audit",plot,boardPath],{
        env:pythonEnv,input:JSON.stringify({board:{width:document.project.board.width,height:document.project.board.height},preview:report.preview,
          verifyPaste:true,verifyMask:true,commonMountReview:true,...(fourLayer?{fourLayer:true}:{}),...(dualSidePlots?{verifyBackPaste:true}:{})})}));
      checkCommonGerberAudit(gerber,report.preview,{fourLayer,mixedSides:dualSidePlots});
      for(const layer of (fourLayer?["F.Cu","In1.Cu","In2.Cu","B.Cu"]:["F.Cu","B.Cu"])){
        const expectedRegions=parity.filter(z=>z.layer===layer).reduce((n,z)=>n+z.filledPolygons,0);
        if(gerber.layers[layer].regions!==expectedRegions)throw Error("Common zone region count mismatch: "+layer);
      }
      const drillWithHash={...drill,sha256:sha(bounded(join(plot,drill.file)))};
      const hashes=commonReviewPlotInventory(drillWithHash,gerber,readdirSync(plot),{fourLayer,mixedSides:dualSidePlots});
      for(const [p,h] of Object.entries({...before,...hashes}))
        if(sha(bounded(join(dir,p)))!==h)throw Error("Audited zone plot evidence changed: "+p);
      paths.push(...Object.keys(hashes));
      plotEvidence={drill:drillWithHash,gerber,filledBoardSha256:before["reference.kicad_pcb"]};
      if(includeSilk){
        // Plot the same filled/DRC-checked board, but compare legend against
        // the validated pre-fill reference: KiCad rewrites board formatting.
        const legend=join(dir,"legend");mkdirSync(legend);
        run("kicad-cli",["pcb","export","gerbers","--layers","F.SilkS,B.SilkS",
          "--exclude-refdes","--exclude-value","-o",legend+"/","reference.kicad_pcb"]);
        const entries=readdirSync(legend).filter(n=>n!=="reference-job.gbrjob");
        if(entries.length!==2||entries.some(n=>!/^reference[A-Za-z0-9_.-]*$/.test(n)))throw Error("Unexpected combined silk inventory");
        const silkParity={};
        for(const [side,layer] of [["Top","top"],["Bot","bottom"]]){
          const names=entries.filter(n=>bounded(join(legend,n)).includes(Buffer.from("TF.FileFunction,Legend,"+side+"*")));
          if(names.length!==1)throw Error("Missing or duplicate combined silk plot: "+side);
          const p="legend/"+names[0],digest=sha(bounded(join(dir,p)));
          // Mixed admission has already checked mounting sides; permit only the
          // auditor’s existing exact hidden mirrored metadata on the bare board.
          const audit=JSON.parse(run("python3",["-m","scripts.silkscreen_audit","bare.kicad_pcb",p,"--side",side,...(dualSidePlots?["--detached-outer"]:[])],{env:pythonEnv}));
          if(audit.side!==side||audit.strokes!==silkStrokes[layer]||audit.silkQualified!==false||
             audit.orderReady!==false||sha(bounded(join(dir,p)))!==digest)
            throw Error("Combined silk plot parity mismatch: "+side);
          silkParity[side]={...audit,file:p,sha256:digest};paths.push(p);
        }
        for(const [p,h] of Object.entries({...before,...hashes}))
          if(sha(bounded(join(dir,p)))!==h)throw Error("Combined plot evidence changed: "+p);
        plotEvidence.silkscreenParity=silkParity;
      }
    }
    let assemblyReview;
    if(partsReview){
      const revision=sha(bounded(join(dir,"design.json")));
      const filledHash=sha(bounded(boardPath));
      if(revision!==sha(JSON.stringify(document))||filledHash!==plotEvidence.filledBoardSha256)
        throw Error("Combined assembly input changed");
      const catalog=JSON.parse(catalogBytes);
      const localEvidence=options.localEvidence===true;
      // Re-admit exact evidence; preserve mounting sides, angles and routes.
      // Only already-validated artwork is projected out for the existing
      // mixed anchor-table generator; revision and audit bind the full design
      // and the actual filled board.
      let tables;
      if(singleMountFourLayer){
        // Frozen single-mount admission already checked the complete routed
        // design. Strip validated zones and artwork for the existing anchor
        // table generator; bind to the full revision and actual filled board.
        const bare=structuredClone(document);
        delete bare.project.zones;delete bare.project.silkscreen;delete bare.project.silkLabels;
        const admitted=prepareCommonSingleMountReviewBoard(JSON.parse(catalogBytes),bare);
        if(!isDeepStrictEqual(admitted.document,bare))throw Error("Single-mount assembly projection changed");
        tables=commonSingleMountFourLayerAssemblyReviewTables(admitted.document.project,catalog,revision);
      }else if(mixedSides){
        const bare=structuredClone(document);
        delete bare.project.zones;delete bare.project.silkscreen;delete bare.project.silkLabels;
        const admitted=openCommonMixedSideFourLayerReviewDocument(catalog,bare,{includeCatalog:true});
        if(!isDeepStrictEqual(admitted.document,bare))throw Error("Mixed assembly projection changed");
        tables=commonMixedFourLayerAssemblyReviewTables(admitted.document.project,admitted.catalog,revision);
      }else{
        const logical=structuredClone(document.project);
        logical.schemaVersion=1;logical.routes=[];
        delete logical.zones;delete logical.silkscreen;delete logical.silkLabels;
        delete logical.board.copperLayerCount;
        const {catalog:partsCatalog}=resolveWorkspace(catalog,workspaceDocument(logical,document.evidence),
          localEvidence?importReviewedPart:null,false,{allowIndependentLocal:localEvidence});
        tables=commonZonedSilkAssemblyReviewTables(document.project,partsCatalog,revision);
      }
      const bom="REVIEW_ONLY-parts.csv",placement="REVIEW_ONLY-placement.csv",audit="REVIEW_ONLY-anchor-audit.json";
      writeFileSync(join(dir,bom),tables.bom,{flag:"wx"});
      writeFileSync(join(dir,placement),tables.placement,{flag:"wx"});
      const anchor=JSON.parse(run("python3",["-m","scripts.workspace_assembly_position","--detached",
        boardPath,join(dir,bom),join(dir,placement),revision,String(tables.count)],{env:pythonEnv}));
      checkCommonAssemblyAudit(anchor,{revision,boardSha256:filledHash,partsSha256:sha(tables.bom),
        placementSha256:sha(tables.placement),count:tables.count});
      const auditBytes=JSON.stringify(anchor,null,2)+"\n";
      writeFileSync(join(dir,audit),auditBytes,{flag:"wx"});
      for(const [p,h] of Object.entries({"design.json":revision,"reference.kicad_pcb":filledHash,
        [bom]:sha(tables.bom),[placement]:sha(tables.placement),[audit]:sha(auditBytes)}))
        if(sha(bounded(join(dir,p)))!==h)throw Error("Audited assembly evidence changed: "+p);
      paths.push(bom,placement,audit);
      assemblyReview={scope:"model-datum-only-not-jlcpcb-cpl",revisionSha256:revision,boardSha256:filledHash,
        count:tables.count,anchorParity:true,modelAngleParity:true,centroidVerified:false,rotationVerified:false,
        partIdentityVerified:false,sourceAuthenticityVerified:false,assemblyVerified:false,orderReady:false,
        files:[bom,placement,audit]};
    }
    writeFileSync(join(dir,"DO_NOT_ORDER.txt"),plotEvidence?
      "REVIEW ONLY: nominal plotted geometry and DRC; no full-board model parity, process or assembly approval.\n":
      "REVIEW ONLY: no Gerber or independent full-board parity.\n");
    const files=Object.fromEntries(paths.map(p=>{const data=bounded(join(dir,p));return [p,{bytes:data.length,sha256:sha(data)}]}));
    const identity=localTht?{format:fourLayer?"pcbwb-local-tht-four-layer-zone-plot-review":"pcbwb-local-tht-zone-plot-review",scope:"filled-board-plot-review-only"}:zoneReviewManifestIdentity({fourLayer,mixedSides,singleMount:singleMountFourLayer,includeSilk,includeParts:partsReview,includeGerbers:!!plotEvidence,silkPreview});
    const manifest={...identity,version:1,
      ...(includeSilk?{copperLayers:fourLayer?4:2,silkQualified:false}:{}),
      ...(localTht?{localTht:true,copperLayers:fourLayer?4:2}:{}),
      catalogSha256:sha(catalogBytes),localEvidence:options.localEvidence===true,drc,zoneParity:parity,files,
      ...(plotEvidence?{plotEvidence}:{}),...(assemblyReview?{assemblyReview}:{}),gerberVerified:!!plotEvidence,sourceModelParityVerified:false,partIdentityVerified:false,assemblyVerified:false,orderReady:false};
    writeFileSync(join(dir,"review-manifest.json"),JSON.stringify(manifest,null,2)+"\n");
    const archive=join(dir,"review.zip");
    run("python3",["-c",`import sys,json,zipfile,hashlib
from pathlib import Path
paths=sys.argv[1:]
with zipfile.ZipFile("review.zip","x",zipfile.ZIP_DEFLATED) as z:
    for p in paths: z.write(p,p)
with zipfile.ZipFile("review.zip") as z:
    if sorted(z.namelist())!=sorted(paths) or z.testzip() is not None or z.read("review-manifest.json")!=Path("review-manifest.json").read_bytes():
        raise ValueError("Zone review archive inventory or manifest mismatch")
    manifest=json.loads(z.read("review-manifest.json"))
    if set(manifest["files"])!=set(paths)-{"review-manifest.json"}:
        raise ValueError("Zone review manifest inventory mismatch")
    for p,v in manifest["files"].items():
        data=z.read(p)
        if len(data)!=v["bytes"] or hashlib.sha256(data).hexdigest()!=v["sha256"]:
            raise ValueError("Zone review archive mismatch: "+p)
`,...paths,"review-manifest.json"]);
    copyFileSync(archive,output,constants.COPYFILE_EXCL);
    return manifest;
  }finally{rmSync(dir,{recursive:true,force:true});}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [input,output,...extra]=process.argv.slice(2);
  if(!input||!output||new Set(extra).size!==extra.length||extra.some(v=>!["--local-evidence","--local-tht","--gerbers","--four-layer","--silk","--parts-review","--mixed-sides","--silk-preview","--single-mount-four-layer"].includes(v)))
    throw Error("Usage: node scripts/common-zone-review.mjs INPUT.json NEW.zip [--local-evidence] [--local-tht] [--gerbers] [--four-layer] [--silk] [--parts-review] [--mixed-sides] [--silk-preview] [--single-mount-four-layer]");
  console.log(JSON.stringify(reviewCommonZones(input,output,{localTht:extra.includes("--local-tht"),localEvidence:extra.includes("--local-evidence"),includeGerbers:extra.includes("--gerbers"),fourLayer:extra.includes("--four-layer"),mixedSides:extra.includes("--mixed-sides"),singleMountFourLayer:extra.includes("--single-mount-four-layer"),includeSilk:extra.includes("--silk")||extra.includes("--silk-preview"),silkPreview:extra.includes("--silk-preview"),partsReview:extra.includes("--parts-review")}),null,2));
}
