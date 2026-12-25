// CI: independent KiCad review using the exact frozen common document.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync,renameSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {zipSync,unzipSync} from "fflate";
import {hostedCommonSingleFourZonedSilkPartsSummary,hostedCommonSingleFourZonedSilkCorrectionSummary,hostedCommonSingleFourZonedSilkCombinedSummary,hostedCommonSingleFourZonedSilkPlotSummary,hostedCommonSingleFourZonedCorrectionSummary,hostedCommonSingleFourZonedCombinedSummary,hostedCommonSingleFourZonePlotSummary,hostedCommonSingleFourCombinedSummary,hostedCommonSingleFourCorrectionSummary,hostedCommonSingleFourPartsSummary,hostedCommonSingleFourPlotSummary,hostedCommonMixedZonedCombinedSummary,hostedCommonMixedZonedSilkCorrectionSummary,hostedCommonCorrectionSummary,hostedCommonMixedFourZonedSilkPartsSummary,hostedCommonMixedFourZonedSilkPlotSummary,hostedCommonZonedSilkPlotSummary,hostedCommonMixedFourZonePlotSummary,hostedCommonZonePlotSummary,hostedCommonMixedFourAssemblySummary,hostedCommonMixedFourPlotSummary,hostedCommonSideModelPlotSummary,hostedDetachedModelPlotSummary,hostedCommonSideAssemblySummary,hostedCommonSideCombinedSummary} from "../library/browser-independent-review-project.js";
import {enableIndependentRegisteredDraftBatch} from "../site/draft-workspace.js";
import {openCommonSideAwareReviewDocument,editCommonSideAwareReviewDocument} from "../site/common-side-aware-review.js";
import {commonSideModelReview} from "../scripts/detached-model-review.mjs";
import {createBlankMixedReviewDocument,openCommonMixedSideFourLayerReviewDocument,editCommonMixedSideFourLayerReviewDocument,prepareCommonSingleMountReviewBoard,prepareCommonSingleMountZoneReview} from "../site/round-tht-migration.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {checkMixedReviewDrc} from "../scripts/mixed-review-export.mjs";
import {reviewCommonDrills} from "../scripts/common-drill-review.mjs";
import {prepareCommonMixedReview} from "../scripts/detached-mixed-four-layer-review.mjs";
import {openMixedZonedSilkEditorDocument,editMixedZonedSilkEditorDocument} from "../site/common-silk-review.js";
import {commonFourLayerZoneInput,commonZoneSilkInput,commonSingleMountZoneSilkInput,reviewCommonZones} from "../scripts/common-zone-review.mjs";
import {appendRouteWaypoint,routeDraftCopper} from "../site/route-geometry.js";
const read=p=>JSON.parse(readFileSync(p,"utf8"));
const sha=p=>createHash("sha256").update(readFileSync(p)).digest("hex");
const base=read("library/catalog.json"),root=mkdtempSync(join(tmpdir(),"pcbwb-common-side-"));
const pin=(ref,pin)=>({ref,pin});
try{
  for(const [label,code,ref] of [["rr","C17414","R2"],["rc","C14663","C1"]]){
    const project={schemaVersion:1,name:"Synthetic common "+label,board:{width:40,height:30},
      components:[["R1","C17414",-6],[ref,code,6]].map(([ref,lcsc,y])=>({ref,lcsc,
        schematic:{x:0,y,rotation:0},pcb:{x:0,y,rotation:0}})),
      nets:[{name:"SIGNAL",pins:[pin("R1","1"),pin(ref,"1")]},
        {name:"RETURN",pins:[pin("R1","2"),pin(ref,"2")]}],routes:[]};
    const refs=[...new Set(["C17414",code])].map(lcsc=>{
      const part=base.parts.find(p=>p.lcsc===lcsc);
      return {format:"pcbwb-exact-footprint-reference",version:1,units:"mm",lcsc,
        manufacturerPart:part.manufacturerPart,package:part.package,
        source:"https://example.invalid/smd",drawing:"Synthetic fixture",datum:"Top view",
        pads:[{pin:"1",x:-1,y:.25,width:.8,height:1.1,shape:"rect",rotation:0},
          {pin:"2",x:1,y:-.5,width:1,height:.9,shape:"rect",rotation:0}]};
    });
    const source={format:"pcbwb-persistent-mixed-review",version:1,
      evidence:enableIndependentRegisteredDraftBatch(base,project,[],refs),
      project:{...project,schemaVersion:4,board:{...project.board,copperLayerCount:4}}};
    const snapshot=JSON.stringify(source);
    const flipped=editCommonSideAwareReviewDocument(base,source,{type:"place",view:"pcb",ref,x:0,y:6,rotation:180,side:"bottom"}).document;
    let document=flipped;
    for(const [p,x] of [["1",-1],["2",1]]){
      document=editCommonSideAwareReviewDocument(base,document,{type:"add-route",from:pin("R1",p),to:pin(ref,p),layer:"top",width:.25,
        waypoints:[{x,y:0,via:{diameter:.7,drill:.3,toLayer:"bottom"}}]}).document;
    }
    // Atomic board settings preserve center, all copper and frozen evidence.
    const beforeResize=JSON.stringify(document),oldPreview=openCommonSideAwareReviewDocument(base,document).report.preview;
    const settings={type:"board-settings",name:"Resized "+label,width:48,height:36};
    const resized=editCommonSideAwareReviewDocument(base,document,settings);
    assert.equal(resized.document.project.name,settings.name);
    assert.deepEqual(resized.document.project.board,{width:48,height:36,copperLayerCount:4});
    for(const key of ["components","nets","routes"])assert.deepEqual(resized.document.project[key],document.project[key]);
    assert.deepEqual(resized.document.evidence,document.evidence);
    assert.deepEqual(resized.report.preview,oldPreview);
    assert.match(resized.report.board,/\(gr_rect \(start 76 82\) \(end 124 118\)/);
    assert.equal(resized.report.orderReady,false);
    assert.throws(()=>editCommonSideAwareReviewDocument(base,document,{...settings,height:4}));
    assert.throws(()=>editCommonSideAwareReviewDocument(base,document,{...settings,width:0}));
    assert.throws(()=>editCommonSideAwareReviewDocument(base,document,{...settings,name:" "}));
    assert.throws(()=>editCommonSideAwareReviewDocument(base,document,{...settings,copperLayerCount:2}));
    const wideRoute=editCommonSideAwareReviewDocument(base,document,{type:"update-route",id:document.project.routes[0].id,layer:"top",width:.25,
      waypoints:[{x:17,y:0,via:{diameter:.7,drill:.3,toLayer:"bottom"}}]}).document;
    assert.throws(()=>editCommonSideAwareReviewDocument(base,wideRoute,{...settings,width:34.3}));
    assert.equal(JSON.stringify(document),beforeResize);
    assert.deepEqual(editCommonSideAwareReviewDocument(base,resized.document,{type:"board-settings",name:document.project.name,width:40,height:30}).document,document);
    // Use the resized board for the existing complete independent manufacturing flow below.
    document=resized.document;
    // Schematic-only drawing/placement on both routed faces must preserve the exact PCB.
    const drawing=editCommonSideAwareReviewDocument(base,document,{type:"connect-pins",from:pin("R1","1"),to:pin(ref,"1"),waypoints:[{x:-5,y:0}]},{includeCatalog:true});
    assert.ok(drawing.catalog.parts.some(p=>p.lcsc===code));
    assert.equal(drawing.document.project.nets[0].schematicWires.length,1);
    assert.deepEqual(drawing.document.project.routes,document.project.routes);
    assert.equal(drawing.report.board,openCommonSideAwareReviewDocument(base,document).report.board);
    const moved=editCommonSideAwareReviewDocument(base,drawing.document,{type:"place",view:"schematic",ref,x:12,y:7,rotation:90});
    assert.deepEqual(moved.document.project.components.find(c=>c.ref===ref).schematic,{x:12,y:7,rotation:90});
    assert.deepEqual(moved.document.project.components.find(c=>c.ref===ref).pcb,document.project.components.find(c=>c.ref===ref).pcb);
    assert.equal(moved.report.board,drawing.report.board);
    const labelled=editCommonSideAwareReviewDocument(base,moved.document,{type:"set-schematic-label",...pin(ref,"1"),name:"SIGNAL"});
    assert.deepEqual(labelled.document.project.nets[0].schematicLabels,[pin(ref,"1")]);
    const wire=labelled.document.project.nets[0].schematicWires[0].id;
    const revised=editCommonSideAwareReviewDocument(base,labelled.document,{type:"update-schematic-wire",id:wire,waypoints:[{x:-7,y:1}]});
    assert.deepEqual(revised.document.project.nets[0].schematicWires[0].waypoints,[{x:-7,y:1}]);
    assert.equal(revised.report.board,drawing.report.board);
    const erased=editCommonSideAwareReviewDocument(base,revised.document,{type:"remove-schematic-wire",id:wire});
    assert.equal(erased.document.project.nets[0].schematicWires,undefined);
    assert.deepEqual(erased.document.project.nets[0].pins,document.project.nets[0].pins);
    assert.throws(()=>editCommonSideAwareReviewDocument(base,revised.document,{type:"split-schematic-wire",id:wire,newName:"OTHER"}),/Remove PCB routes/);
    assert.throws(()=>editCommonSideAwareReviewDocument(base,revised.document,{type:"place",view:"schematic",ref,x:12,y:7,rotation:90,side:"bottom"}));
    assert.throws(()=>editCommonSideAwareReviewDocument(base,revised.document,{type:"set-schematic-label",...pin(ref,"1"),name:"RETURN"}),/different net/);
    assert.equal(revised.report.orderReady,false);
    // Explicit net lifecycle on the routed copy; geometry and frozen evidence stay intact.
    const change=(doc,edit)=>editCommonSideAwareReviewDocument(base,doc,edit);
    const beforeNetEdit=JSON.stringify(revised.document);
    const renamed=change(revised.document,{type:"rename-net",name:"SIGNAL",newName:"INPUT"});
    assert.equal(renamed.document.project.nets[0].name,"INPUT");
    assert.deepEqual(renamed.document.project.nets[0].schematicWires,revised.document.project.nets[0].schematicWires);
    assert.deepEqual(renamed.document.project.nets[0].schematicLabels,revised.document.project.nets[0].schematicLabels);
    assert.deepEqual(renamed.document.project.routes,revised.document.project.routes.map(r=>({...r,net:r.net==="SIGNAL"?"INPUT":r.net})));
    assert.deepEqual(renamed.document.evidence,revised.document.evidence);
    assert.throws(()=>change(revised.document,{type:"rename-net",name:"SIGNAL",newName:"RETURN"}),/already exists/);
    assert.throws(()=>change(revised.document,{type:"rename-net",name:"SIGNAL",newName:"bad name"}),/Invalid net name/);
    assert.throws(()=>change(revised.document,{type:"remove-net",name:"SIGNAL"}),/remove routes/);
    assert.throws(()=>change(revised.document,{type:"merge-net",name:"SIGNAL",target:"SIGNAL"}),/different existing/);
    const merged=change(renamed.document,{type:"merge-net",name:"INPUT",target:"RETURN"});
    assert.equal(merged.document.project.nets.length,1);
    assert.equal(merged.document.project.nets[0].pins.length,4);
    assert.deepEqual(merged.document.project.nets[0].schematicWires,renamed.document.project.nets[0].schematicWires);
    assert.deepEqual(merged.document.project.routes,renamed.document.project.routes.map(r=>({...r,net:"RETURN"})));
    assert.equal(merged.report.preview.ratlines.length,1);
    assert.equal(merged.report.orderReady,false);
    assert.equal(JSON.stringify(revised.document),beforeNetEdit);
    const removed=change(flipped,{type:"remove-net",name:"SIGNAL"});
    assert.deepEqual(removed.document.project.nets,flipped.project.nets.slice(1));
    assert.equal(removed.report.preview.ratlines.length,1);
    assert.equal(removed.report.orderReady,false);
    assert.throws(()=>change(flipped,{type:"remove-net",name:"MISSING"}));
    // A new disconnected object joins the shared schematic/PCB model on either
    // face using the already frozen evidence, without touching existing copper.
    for(const side of ["top","bottom"]){
      const edit={type:"add-component",lcsc:"C17414",x:10,y:0,rotation:90,side};
      const added=editCommonSideAwareReviewDocument(base,document,edit);
      const c=added.document.project.components.at(-1);
      assert.equal(c.lcsc,"C17414");
      assert.deepEqual(c.schematic,{x:0,y:0,rotation:0});
      assert.deepEqual(c.pcb,{x:10,y:0,rotation:90,side});
      assert.deepEqual(added.document.project.routes,document.project.routes);
      assert.deepEqual(added.document.project.nets,document.project.nets);
      assert.deepEqual(added.document.evidence,document.evidence);
      assert.equal(added.report.preview.pads.filter(p=>p.ref===c.ref&&p.layer===side).length,2);
      assert.equal(added.report.orderReady,false);
      const endpoint=pin(c.ref,"1"),beforeConnect=JSON.stringify(added.document);
      const joined=editCommonSideAwareReviewDocument(base,added.document,{type:"connect-pins",from:endpoint,to:pin("R1","1")});
      assert.ok(joined.document.project.nets.find(n=>n.name==="SIGNAL").pins.some(p=>p.ref===c.ref&&p.pin==="1"));
      assert.equal(joined.report.preview.ratlines.length,1);
      assert.deepEqual(joined.document.project.routes,document.project.routes);
      assert.deepEqual(joined.document.evidence,document.evidence);
      assert.equal(joined.report.orderReady,false);
      assert.throws(()=>editCommonSideAwareReviewDocument(base,joined.document,{type:"connect-pins",from:endpoint,to:pin("R1","2")}),/different nets/);
      assert.throws(()=>editCommonSideAwareReviewDocument(base,joined.document,{type:"disconnect-schematic-pin",...pin("R1","1")}),/attached PCB routes/);
      assert.throws(()=>editCommonSideAwareReviewDocument(base,joined.document,{type:"remove-component",ref:c.ref}),/disconnect/);
      assert.deepEqual(editCommonSideAwareReviewDocument(base,joined.document,{type:"disconnect-schematic-pin",...endpoint}).document,added.document);
      assert.equal(JSON.stringify(added.document),beforeConnect);
      assert.deepEqual(editCommonSideAwareReviewDocument(base,added.document,{type:"remove-component",ref:c.ref}).document,document);
      assert.throws(()=>editCommonSideAwareReviewDocument(base,document,{...edit,x:100}));
      assert.throws(()=>editCommonSideAwareReviewDocument(base,document,{...edit,lcsc:"C000000000"}));
      assert.throws(()=>editCommonSideAwareReviewDocument(base,document,{...edit,side:"inner1"}));
    }
    assert.throws(()=>editCommonSideAwareReviewDocument(base,document,{type:"remove-component",ref:"R1"}),/disconnect/);
    assert.throws(()=>editCommonSideAwareReviewDocument(base,flipped,{type:"remove-component",ref:"R1"}),/disconnect/);
    const admitted=openCommonSideAwareReviewDocument(base,document);
    assert.equal(admitted.report.preview.ratlines.length,0);
    assert.equal(admitted.report.preview.vias.length,2);
    const raw=JSON.stringify(document),input=join(root,label+".json"),out=join(root,label);
    writeFileSync(input,raw);
    const result=JSON.parse(execFileSync("node",["scripts/common-side-model-review.mjs",input,out,"--parts-review"],{encoding:"utf8",timeout:240000}));
    const manifest=read(join(out,"manifest.json")),audit=read(join(out,"model-gerber-audit.json"));
    assert.equal(manifest.independentDrcExecuted,true);
    assert.equal(Object.keys(manifest.layers).length,11);
    assert.deepEqual(read(join(out,"common-design.json")),document);
    assert.equal(readFileSync(join(out,"reference-4layer.kicad_pcb"),"utf8"),admitted.report.board);
    const actualFootprints=read(join(out,"footprints.json")).parts;
    for(const reference of refs){
      const pads=actualFootprints[reference.lcsc].pads;
      assert.equal(pads.find(p=>p.pin==="1").width,.8);
      assert.equal(pads.find(p=>p.pin==="2").height,.9);
    }
    assert.equal(result.commonDocumentSha256,sha(join(out,"common-design.json")));
    assert.equal(result.inputs["common-design.json"],result.commonDocumentSha256);
    assert.equal(result.modelGerberAuditSha256,sha(join(out,"model-gerber-audit.json")));
    assert.equal(audit.audit.modelDrillParity.platedViaHoles,2);
    assert.equal(audit.audit.modelNetParity.nets,2);
    assert.equal(audit.audit.modelNetParity.pads,4);
    assert.equal(audit.audit.frontPasteGeometry.padFlashes,2);
    assert.equal(audit.audit.backPasteGeometry.padFlashes,2);
    for(const report of [result,manifest,audit])assert.equal(report.orderReady,false);
    assert.equal(result.assemblyVerified,false);
    assert.equal(result.sourceModelParityVerified,false);
    assert.equal(readFileSync(input,"utf8"),raw);
    assert.equal(JSON.stringify(source),snapshot);
    assert.throws(()=>commonSideModelReview(base,document,out),/existing/);
    const blocked=join(root,label+"-blocked");
    assert.throws(()=>commonSideModelReview(base,flipped,blocked),/fully routed/);
    assert.equal(existsSync(blocked),false);
    const bad=structuredClone(document);bad.evidence.pop();
    assert.throws(()=>commonSideModelReview(base,bad,blocked));
    assert.equal(existsSync(blocked),false);
    // The CLI opt-in shares exact board/provenance with the independent plots.
    const assembly=join(out,"assembly-review"),anchor=read(join(assembly,"anchor-audit.json"));
    assert.equal(anchor.boardSha256,sha(join(out,"reference-4layer.kicad_pcb")));
    assert.equal(anchor.modelProvenanceSha256,sha(join(out,"model-provenance.json")));
    assert.equal(anchor.reviewManifestSha256,sha(join(out,"manifest.json")));
    assert.equal(anchor.revisionSha256,sha(join(out,"model.json")));
    assert.equal(anchor.footprintsSha256,sha(join(out,"footprints.json")));
    assert.equal(anchor.catalogSha256,sha(join(out,"catalog.json")));
    assert.equal(anchor.reviewPartsSha256,sha(join(assembly,"review-parts.csv")));
    assert.equal(anchor.placementSha256,sha(join(assembly,"review-placement.csv")));
    assert.equal(anchor.reviewPartsCount,2);
    assert.equal(anchor.reviewPartsPlacementParity,true);
    assert.equal(anchor.anchorParity,true);
    assert.equal(anchor.modelAngleParity,true);
    for(const key of ["centroidVerified","rotationVerified","assemblyVerified","orderReady"])
      assert.equal(anchor[key],false);
    for(const [name,side,angle,y] of [["R1","Top",0,-6],[ref,"Bottom",180,6]]){
      const p=anchor.placements.find(p=>p.ref===name);
      assert.equal(p.side,side);
      assert.equal(p.modelRotationDeg,angle);
      assert.equal(p.kiCadXmm,100);
      assert.equal(p.kiCadYmm,y-100);
      assert.equal((p.kiCadRotationDeg+360)%360,angle);
    }
    assert.throws(()=>commonSideModelReview(base,document,blocked,{partsReview:"yes"}),/Invalid common parts review/);
    assert.equal(existsSync(blocked),false);
    assert.throws(()=>commonSideModelReview(base,flipped,blocked,{partsReview:true}),/fully routed/);
    assert.equal(existsSync(blocked),false);
    // Corrections bind the entire common document and frozen footprint snapshot.
    const correctionPath=join(root,label+"-corrections.json");
    const correctionCommand=["-m","scripts.common_side_assembly_candidate",out];
    const corrections=JSON.parse(execFileSync("python3",correctionCommand,{encoding:"utf8",timeout:120000}));
    assert.equal(corrections.commonDocumentSha256,result.commonDocumentSha256);
    assert.equal(corrections.modelGerberAuditSha256,result.modelGerberAuditSha256);
    assert.equal(corrections.footprintsSha256,anchor.footprintsSha256);
    assert.equal(corrections.placements.length,2);
    for(const p of corrections.placements){
      assert.equal(p.offsetXmm,null);assert.equal(p.angleOffsetDeg,null);
      assert.equal(p.datumSource,null);
    }
    const applyCorrections=(e,extra=[])=>{
      writeFileSync(correctionPath,JSON.stringify(e));
      return JSON.parse(execFileSync("python3",[...correctionCommand,"--corrections",correctionPath,...extra],
        {encoding:"utf8",timeout:120000,stdio:["ignore","pipe","pipe"]}));
    };
    assert.throws(()=>applyCorrections(corrections),/Missing evidence description/);
    for(const p of corrections.placements)Object.assign(p,{offsetXmm:.3,offsetYmm:-.2,
      angleOffsetDeg:15,datumSource:"Synthetic asymmetric offset",orientationSource:"Synthetic side-specific angle"});
    const corrected=applyCorrections(corrections);
    for(const [name,side,y,angle] of [["R1","Top",-106.2,15],[ref,"Bottom",-93.8,195]]){
      const p=corrected.placements.find(p=>p.ref===name);
      assert.equal(p.side,side);assert.equal(p.candidateXmm,100.3);
      assert.equal(p.candidateYmm,y);assert.equal(p.candidateRotationDeg,angle);
    }
    assert.equal(corrected.freshIndependentPosAudit,true);
    for(const key of ["centroidVerified","rotationVerified","assemblyVerified","orderReady",
      "partIdentityVerified","stockVerified","freshIndependentDrc","freshGerberAudit"])
      assert.equal(corrected[key],false);
    assert.throws(()=>applyCorrections({...corrections,commonDocumentSha256:"0".repeat(64)}),/snapshot/);
    assert.throws(()=>applyCorrections({...corrections,footprintsSha256:"0".repeat(64)}),/snapshot/);
    const framed=applyCorrections(corrections,["--verify-origin"]);
    assert.equal(framed.freshGerberOutlineAudit,true);
    assert.equal(framed.freshGerberAudit,false);
    assert.equal(framed.gerberOutlineFrame.posAndGerberOutlineFrameVerified,true);
    assert.equal(framed.gerberOutlineFrame.factoryOriginVerified,false);
    assert.deepEqual(framed.gerberOutlineFrame.modelCenterInPosAndGerberMm,[100,-100]);
    assert.deepEqual(framed.placements,corrected.placements);
    // Export explicit standard-header previews only after the fresh origin audit.
    const previewDir=join(root,label+"-jlcpcb-preview");
    assert.throws(()=>applyCorrections(corrections,["--jlcpcb-preview-dir",previewDir]),/requires explicit corrections and --verify-origin/);
    assert.equal(existsSync(previewDir),false);
    const preview=applyCorrections(corrections,["--verify-origin","--jlcpcb-preview-dir",previewDir]);
    assert.equal(preview.status,"REVIEW_ONLY_DO_NOT_ORDER");
    assert.equal(preview.referenceCount,2);
    assert.equal(preview.commonDocumentSha256,result.commonDocumentSha256);
    for(const key of ["orderReady","assemblyVerified","factoryOriginVerified","partIdentityVerified","stockVerified"])
      assert.equal(preview[key],false);
    assert.deepEqual(read(join(previewDir,"preview-manifest.json")),preview);
    for(const [name,digest] of Object.entries(preview.files))assert.equal(sha(join(previewDir,name)),digest);
    const bomCsv=readFileSync(join(previewDir,"REVIEW_ONLY-JLCPCB-BOM.csv"),"utf8");
    const cplCsv=readFileSync(join(previewDir,"REVIEW_ONLY-JLCPCB-CPL.csv"),"utf8");
    assert.ok(bomCsv.startsWith("Comment,Designator,Footprint,LCSC Part #\r\n"));
    assert.ok(bomCsv.includes(",R1,")&&bomCsv.includes(","+ref+","));
    assert.ok(bomCsv.includes("C17414")&&bomCsv.includes(code));
    assert.ok(cplCsv.startsWith("Designator,Mid X,Mid Y,Layer,Rotation\r\n"));
    assert.ok(cplCsv.includes("R1,100.3,-106.2,Top,15"));
    assert.ok(cplCsv.includes(ref+",100.3,-93.8,Bottom,195"));
    assert.deepEqual(read(join(previewDir,"corrections-review.json")),framed);
    assert.throws(()=>applyCorrections(corrections,["--verify-origin","--jlcpcb-preview-dir",previewDir]));
    assert.equal(readFileSync(join(previewDir,"REVIEW_ONLY-JLCPCB-CPL.csv"),"utf8"),cplCsv);
    const outside=structuredClone(corrections);
    outside.placements[0].offsetXmm=90;
    const outsideDir=join(root,label+"-outside");
    assert.throws(()=>applyCorrections(outside,["--verify-origin","--jlcpcb-preview-dir",outsideDir]),/outside preview scope/);
    assert.equal(existsSync(outsideDir),false);
    console.log("Frozen common "+label+" JLCPCB-header review-only BOM/CPL preview passed");
    const profile=join(out,"plots",manifest.layers["Edge.Cuts"].file),profileBytes=readFileSync(profile);
    assert.equal(framed.gerberOutlineFrame.sha256,sha(profile));
    try{
      writeFileSync(profile,Buffer.concat([profileBytes,Buffer.from("\nG04 modified profile*\n")]));
      assert.throws(()=>applyCorrections(corrections,["--verify-origin"]),/Origin audit input digest mismatch/);
    }finally{writeFileSync(profile,profileBytes)}
    // A translated outline must still fail after every affected digest is rebound.
    const manifestPath=join(out,"manifest.json"),gerberAuditPath=join(out,"model-gerber-audit.json"),
      provenancePath=join(out,"model-provenance.json");
    const saved=[manifestPath,gerberAuditPath,provenancePath].map(p=>[p,readFileSync(p)]);
    try{
      const original=profileBytes.toString("ascii");
      const shifted=original.replace(/^X(-?[0-9]+)/gm,(_,x)=>"X"+(Number(x)+1000000));
      assert.notEqual(shifted,original);
      writeFileSync(profile,shifted);
      const m=read(manifestPath),identity=m.layers["Edge.Cuts"];
      identity.sha256=sha(profile);m.files[identity.file]=identity.sha256;
      writeFileSync(manifestPath,JSON.stringify(m));
      const a=read(gerberAuditPath);
      a.reviewManifestSha256=sha(manifestPath);a.audit.outlineIdentity=identity;
      writeFileSync(gerberAuditPath,JSON.stringify(a));
      const provenance=read(provenancePath);
      provenance.reviewManifestSha256=sha(manifestPath);
      provenance.modelGerberAuditSha256=sha(gerberAuditPath);
      writeFileSync(provenancePath,JSON.stringify(provenance));
      const rebound={...corrections,reviewManifestSha256:sha(manifestPath),
        modelGerberAuditSha256:sha(gerberAuditPath),modelProvenanceSha256:sha(provenancePath)};
      assert.throws(()=>applyCorrections(rebound,["--verify-origin"]),/Gerber board outline geometry mismatch/);
    }finally{
      writeFileSync(profile,profileBytes);
      for(const [p,bytes] of saved)writeFileSync(p,bytes);
    }
    console.log("Frozen common "+label+" fresh POS/Gerber profile frame review passed");
    const docPath=join(out,"common-design.json"),docBytes=readFileSync(docPath);
    try{
      writeFileSync(docPath,JSON.stringify({...document,project:{...document.project,name:"changed"}}));
      assert.throws(()=>applyCorrections(corrections),/provenance mismatch/);
    }finally{writeFileSync(docPath,docBytes)}
    assert.equal(sha(docPath),result.commonDocumentSha256);
    assert.equal(sha(join(assembly,"review-placement.csv")),anchor.placementSha256);
    console.log("Frozen common "+label+" bound side-aware correction review passed");
    // Keep the older plot-only transport fixture inventory exactly as before.
    renameSync(assembly,join(root,label+"-assembly-review"));
    console.log("Frozen common "+label+" independent assembly anchor review passed");
    execFileSync("python3",["-m","tests.common_side_hosted",input,out],{stdio:"inherit",timeout:1200000});
    const hosted=new Uint8Array(readFileSync(join(root,label+"-hosted.zip")));
    const request=new Uint8Array(readFileSync(join(root,label+"-request.json")));
    const summary=await hostedCommonSideModelPlotSummary(hosted,request);
    assert.equal(summary.layers,11);
    assert.equal(summary.orderReady,false);
    await assert.rejects(()=>hostedDetachedModelPlotSummary(hosted,request));
    await assert.rejects(()=>hostedCommonSideModelPlotSummary(hosted,new TextEncoder().encode("{}")));
    const alter=async change=>{
      const entries=unzipSync(hosted);change(entries);
      await assert.rejects(()=>hostedCommonSideModelPlotSummary(zipSync(entries),request));
    };
    const enc=new TextEncoder(),dec=new TextDecoder();
    const json=(entries,n)=>JSON.parse(dec.decode(entries[n]));
    const put=(entries,n,v)=>{entries[n]=enc.encode(JSON.stringify(v));};
    const hash=b=>createHash("sha256").update(b).digest("hex");
    await alter(e=>{delete e["review/common-design.json"];});
    await alter(e=>{e["assembly-review/review-parts.csv"]=enc.encode("unexpected");});
    await alter(e=>{const n=Object.keys(e).find(n=>n.startsWith("review/plots/"));e[n][0]^=1;});
    await alter(e=>{
      const n="review/common-design.json",p="review/model-provenance.json";
      const d=json(e,n);d.project.name+=" altered";put(e,n,d);
      const prov=json(e,p);prov.commonDocumentSha256=prov.inputs["common-design.json"]=hash(e[n]);put(e,p,prov);
    });
    await alter(e=>{
      const p="review/model-provenance.json",prov=json(e,p);
      prov.orderReady=true;put(e,p,prov);
    });
    for(const phase of ["template","assembly"]){
      const zip=new Uint8Array(readFileSync(join(root,label+"-"+phase+"-hosted.zip")));
      const raw=new Uint8Array(readFileSync(join(root,label+"-"+phase+"-request.json")));
      const result=await hostedCommonSideAssemblySummary(zip,raw);
      assert.equal(result.count,2);assert.equal(result.orderReady,false);
      if(phase==="template")assert.ok(result.template.placements.every(p=>p.offsetXmm===null));
      await assert.rejects(()=>hostedCommonSideAssemblySummary(zip,enc.encode("{}")));
      const corrupt=async fn=>{
        const entries=unzipSync(zip);fn(entries);
        await assert.rejects(()=>hostedCommonSideAssemblySummary(zipSync(entries),raw));
      };
      await corrupt(e=>{e["extra.json"]=enc.encode("{}");});
      await corrupt(e=>{e["source-request.json"]=enc.encode("{}");});
      if(phase==="template"){
        await corrupt(e=>{const n="corrections-template.json",t=json(e,n);t.placements[0].offsetXmm=0;put(e,n,t);});
        await corrupt(e=>{const n="corrections-template.json",t=json(e,n);t.placements[0].side=t.placements[0].side==="Top"?"Bottom":"Top";put(e,n,t);});
      }else{
        await corrupt(e=>{const n="REVIEW_ONLY-JLCPCB-CPL.csv";e[n][0]^=1;});
        await corrupt(e=>{const n="preview-manifest.json",m=json(e,n);m.orderReady=true;put(e,n,m);});
        // Even rehashing a translated CPL must not pass coordinate parity.
        await corrupt(e=>{
          const n="REVIEW_ONLY-JLCPCB-CPL.csv",m="preview-manifest.json",manifest=json(e,m);
          e[n]=enc.encode(dec.decode(e[n]).replace(",100.3,",",101.3,"));
          manifest.files[n]=hash(e[n]);put(e,m,manifest);
        });
      }
    }
    const combined=new Uint8Array(readFileSync(join(root,label+"-combined-hosted.zip")));
    const combinedRequest=new Uint8Array(readFileSync(join(root,label+"-combined-request.json")));
    const combinedSummary=await hostedCommonSideCombinedSummary(combined,combinedRequest);
    assert.equal(combinedSummary.count,2);
    assert.equal(combinedSummary.layers,11);
    assert.equal(combinedSummary.orderReady,false);
    await assert.rejects(()=>hostedCommonSideCombinedSummary(combined,request));
    await assert.rejects(()=>hostedCommonSideModelPlotSummary(combined,combinedRequest));
    await assert.rejects(()=>hostedCommonSideAssemblySummary(combined,combinedRequest));
    const corruptCombined=async (fn,rehash=true)=>{
      const e=unzipSync(combined);fn(e);
      if(rehash){
        const m=json(e,"combined-manifest.json");
        m.files=Object.fromEntries(Object.keys(e).filter(n=>n!=="combined-manifest.json").map(n=>[n,hash(e[n])]));
        put(e,"combined-manifest.json",m);
      }
      await assert.rejects(()=>hostedCommonSideCombinedSummary(zipSync(e),combinedRequest));
    };
    await corruptCombined(e=>{e["extra.txt"]=enc.encode("unexpected");});
    await corruptCombined(e=>{delete e["assembly-review/anchor-audit.json"];});
    await corruptCombined(e=>{const n="combined-manifest.json",m=json(e,n);m.orderReady=true;put(e,n,m);});
    await corruptCombined(e=>{const n="review/reference-4layer.kicad_pcb";e[n][0]^=1;});
    await corruptCombined(e=>{
      const n="assembly-preview/corrections-review.json",p="assembly-preview/preview-manifest.json",v=json(e,n),m=json(e,p);
      v.boardSha256="0".repeat(64);put(e,n,v);
      m.files["corrections-review.json"]=hash(e[n]);put(e,p,m);
    });
    await corruptCombined(e=>{
      const n="assembly-preview/REVIEW_ONLY-JLCPCB-CPL.csv",p="assembly-preview/preview-manifest.json",m=json(e,p);
      const old=dec.decode(e[n]),changed=old.replace(",100.3,",",101.3,");
      assert.notEqual(old,changed);e[n]=enc.encode(changed);
      m.files["REVIEW_ONLY-JLCPCB-CPL.csv"]=hash(e[n]);put(e,p,m);
    });
    console.log("Actual hosted common "+label+" combined browser ZIP verification and cross-snapshot rejection passed");
    console.log("Actual hosted common "+label+" assembly ZIP verifier and negative cases passed");
    console.log("Actual hosted common "+label+" ZIP browser verifier and negative cases passed");
    console.log("Frozen common "+label+" DRC, Gerber, drill and net audit passed");
  }

 // Frozen mixed THT + bottom SMD uses the same physical audit as the detached CLI,
 // with exact common source and catalog snapshots retained. Synthetic references only.
 for(const [label,code,ref,rotation,inner] of [["mixed-rr","C17414","R1",0,"inner1"],["mixed-rc","C14663","C1",180,"inner2"]]){
   const part=base.parts.find(p=>p.lcsc===code);
   const project={schemaVersion:1,name:"Synthetic "+label,board:{width:40,height:30},
     components:[["J1","C158012",-7],[ref,code,7]].map(([ref,lcsc,x])=>({ref,lcsc,
       schematic:{x,y:0,rotation:0},pcb:{x,y:0,rotation:0}})),
     nets:[{name:"SIGNAL",pins:[pin("J1","1"),pin(ref,"1")]}],routes:[]};
   const reference={format:"pcbwb-exact-footprint-reference",version:1,units:"mm",lcsc:code,
     manufacturerPart:part.manufacturerPart,package:part.package,source:"https://example.invalid/smd",
     drawing:"Synthetic fixture",datum:"Top view",pads:[
       {pin:"1",x:0,y:-1.27,width:1,height:.8,shape:"rect",rotation:0},
       {pin:"2",x:0,y:1.27,width:1,height:.8,shape:"rect",rotation:0}]};
   let source={format:"pcbwb-persistent-mixed-review",version:1,
     evidence:enableIndependentRegisteredDraftBatch(base,project,[],[reference]),
     project:{...project,schemaVersion:4,board:{...project.board,copperLayerCount:4}}};
   source.project.components[1].pcb={x:7,y:0,rotation,side:"bottom"};
   source.project.routes=[{id:"T1",net:"SIGNAL",from:pin("J1","1"),to:pin(ref,"1"),
     layer:inner,width:.25,waypoints:[{x:0,y:rotation===0?-1.27:1.27,
       via:{diameter:.7,drill:.3,toLayer:"bottom"}}]}];
   // A fresh four-layer mixed working copy may pass through empty and
   // single-mount states; strict manufacturing admission must still refuse them.
   const draftOptions={allowIncompleteMixedDraft:true,includeCatalog:true,includeRouteIdentity:true};
   const {document:empty}=createBlankMixedReviewDocument(base,"Blank "+label,40,30,source.evidence);
   empty.project.schemaVersion=4;empty.project.board.copperLayerCount=4;
   const emptySnapshot=JSON.stringify(empty);
   const blank=openMixedZonedSilkEditorDocument(base,empty,draftOptions);
   assert.equal(blank.report.board,null);
   assert.equal(blank.report.orderReady,false);
   assert.deepEqual(blank.report.preview.pads,[]);
   assert.throws(()=>openCommonMixedSideFourLayerReviewDocument(base,empty));
   // Reserve exact geometry without any previous frozen references.
   const noEvidence={...empty,evidence:[]};
   const noEvidenceSnapshot=JSON.stringify(noEvidence);
   const reserved=editMixedZonedSilkEditorDocument(base,noEvidence,{type:"add-independent-references",references:[reference]},draftOptions);
   assert.deepEqual(reserved.document.evidence,source.evidence);
   assert.deepEqual(reserved.document.project,noEvidence.project);
   assert.equal(reserved.report.board,null);
   assert.equal(JSON.stringify(noEvidence),noEvidenceSnapshot);
   assert.throws(()=>editMixedZonedSilkEditorDocument(base,reserved.document,{type:"add-independent-references",references:[reference]},draftOptions));
   assert.throws(()=>editMixedZonedSilkEditorDocument(base,noEvidence,{type:"add-independent-references",references:[reference,{...reference,lcsc:"C999999999999"}]},draftOptions));
   assert.equal(JSON.stringify(noEvidence),noEvidenceSnapshot);
   // Independent DRC and serialized net assignment parity for single-mount
   // candidates, using no dummy components and the exact frozen source.
   for(const mount of ["smd","tht","smd-no-via"]){
     const isSmd=mount!=="tht",withVia=mount==="smd",singleCode=isSmd?code:"C158012";
     let single=reserved;
     for(const [index,d] of [-7,7].entries()){
       single=editMixedZonedSilkEditorDocument(base,single.document,{type:"add-component",lcsc:singleCode,
         x:isSmd?d:0,y:isSmd?0:d,rotation:0,side:withVia&&index===1?"bottom":"top"},draftOptions);
     }
     const [a,b]=single.document.project.components.map(c=>pin(c.ref,"1"));
     single=editMixedZonedSilkEditorDocument(base,single.document,{type:"connect-pins",from:a,to:b},draftOptions);
     assert.throws(()=>prepareCommonSingleMountReviewBoard(base,single.document));
     single=editMixedZonedSilkEditorDocument(base,single.document,{type:"add-route",from:a,to:b,width:.25,
       layer:isSmd?"top":inner,waypoints:withVia?[{x:0,y:-1.27,via:{diameter:.7,drill:.3,toLayer:"bottom"}}]:[]},draftOptions);
     const report=prepareCommonSingleMountReviewBoard(base,single.document).report;
     const prefix=join(root,label+"-single-"+mount),pcb=prefix+".kicad_pcb";
     writeFileSync(pcb,report.singleMountReviewBoard);
     writeFileSync(prefix+".kicad_dru",referenceReviewRules);
     execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o",prefix+".json",pcb],
       {timeout:60000,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
     assert.equal(checkMixedReviewDrc(read(prefix+".json")).errors,0);
     const preview={...report.preview,vias:report.preview.vias??[]};
     const audit=JSON.parse(execFileSync("python3",["-c",`import json,sys
from pathlib import Path
from scripts.detached_net_audit import audit_detached_net_assignments
r=json.load(sys.stdin)
print(json.dumps(audit_detached_net_assignments(Path(sys.argv[1]).read_text(),r["model"],r["preview"],r["segmentNets"],allow_mixed=True)))
`,pcb],{encoding:"utf8",input:JSON.stringify({model:single.document.project,preview,segmentNets:report.clearanceSegments.map(s=>s.net)})}));
     assert.equal(audit.serializedNetAssignmentsVerified,true);
     assert.equal(audit.pads,preview.pads.length);
     assert.equal(audit.tracks,preview.segments.length);
     assert.equal(audit.vias,preview.vias.length);
     assert.equal(report.orderReady,false);
     assert.throws(()=>prepareCommonMixedReview(base,single.document));
     console.log("Independent single-mount candidate DRC/net audit: "+label+" "+mount);
     const input=prefix+"-design.json",zip=prefix+"-plots.zip";
     writeFileSync(input,JSON.stringify(single.document));
     const opts={singleMountFourLayer:true,includeGerbers:true,includeDrc:true,outputPath:zip};
     assert.throws(()=>reviewCommonDrills(input,{...opts,includeDrc:false}));
     assert.throws(()=>reviewCommonDrills(input,{...opts,localEvidence:true}));
     assert.throws(()=>reviewCommonDrills(input,{...opts,partsReview:true,outputPath:undefined}));
     assert.throws(()=>reviewCommonDrills(input,{includeGerbers:true,includeDrc:true}));
     const result=reviewCommonDrills(input,opts);
     assert.equal(result.format,"pcbwb-common-single-mount-four-layer-fabrication-review");
     assert.equal(result.orderReady,false);
     assert.equal(result.manufacturingQualified,false);
     assert.equal(result.drill.holeClass,isSmd?(withVia?"via-only":"drill-free"):"component-only");
     assert.equal(result.gerber.mountClass,isSmd?"smd-only":"tht-only");
     assert.equal(result.gerber.frontPasteGeometry.padFlashes,isSmd?(withVia?2:4):0);
     assert.equal(result.gerber.backPasteGeometry.padFlashes,withVia?2:0);
     assert.equal(Object.keys(result.gerber.layers).length,4);
     assert.ok(Object.values(result.gerber.layers).every(layer=>layer.regions===0));
     assert.deepEqual(result.netAudit,audit);
     const files=unzipSync(readFileSync(zip));
     assert.deepEqual(JSON.parse(Buffer.from(files["review-manifest.json"])).netAudit,audit);
     assert.equal(Object.keys(files).length,15);
     assert.equal(Buffer.from(files["design.json"]).toString("utf8"),JSON.stringify(single.document));
     for(const [name,info] of Object.entries(result.files)){
       assert.equal(files[name].length,info.bytes);
       assert.equal(createHash("sha256").update(files[name]).digest("hex"),info.sha256);
     }
     // Explicit zone scope: complete existing routes, then independent refill.
     const singleZone=structuredClone(single.document);
     singleZone.project.zones=[{id:"Z1",net:singleZone.project.routes[0].net,
       layer:isSmd?"top":inner,clearance:.2,bounds:{xMin:-2,yMin:-2,xMax:2,yMax:2}}];
     const zoneSnapshot=JSON.stringify(singleZone);
     const zonedEditorOptions={...draftOptions,allowZones:true,allowSingleMountZones:true};
     const editedZone=editMixedZonedSilkEditorDocument(base,single.document,{type:"add-zone",net:singleZone.project.zones[0].net,layer:singleZone.project.zones[0].layer,clearance:.2,bounds:singleZone.project.zones[0].bounds},zonedEditorOptions);
     assert.equal(editedZone.report.board,null);
     assert.equal(editedZone.document.project.zones.length,1);
     const removedZone=editMixedZonedSilkEditorDocument(base,editedZone.document,{type:"remove-zone",id:editedZone.document.project.zones[0].id},zonedEditorOptions);
     assert.deepEqual(removedZone.document.project.routes,single.document.project.routes);
     // Single-mount artwork requires its explicit manufacturing scope.
     let art=editMixedZonedSilkEditorDocument(base,singleZone,{type:"add-silk-line",layer:"top",
       from:{x:-3,y:10},to:{x:3,y:10},width:.2},zonedEditorOptions);
     assert.equal(art.report.board,null);
     assert.equal(art.document.project.silkscreen.length,1);
     const lineId=art.document.project.silkscreen[0].id;
     art=editMixedZonedSilkEditorDocument(base,art.document,{type:"add-silk-label",layer:"bottom",
       text:"R1",at:{x:-12,y:-10},height:1.2,width:.15},zonedEditorOptions);
     assert.equal(art.document.project.silkLabels.length,1);
     const reopened=openMixedZonedSilkEditorDocument(base,JSON.parse(JSON.stringify(art.document)),zonedEditorOptions);
     assert.deepEqual(reopened.document,art.document);
     for(const key of ["components","routes","nets","zones"])assert.deepEqual(art.document.project[key],singleZone.project[key]);
     assert.deepEqual(art.document.evidence,singleZone.evidence);
     assert.throws(()=>openMixedZonedSilkEditorDocument(base,art.document));
     assert.throws(()=>prepareCommonSingleMountZoneReview(base,art.document));
     assert.throws(()=>editMixedZonedSilkEditorDocument(base,art.document,{type:"add-silk-line",layer:"top",
       from:{x:100,y:0},to:{x:101,y:0},width:.2},zonedEditorOptions));
     const unlabeled=editMixedZonedSilkEditorDocument(base,art.document,{type:"remove-silk-label",
       id:art.document.project.silkLabels[0].id},zonedEditorOptions);
     const restored=editMixedZonedSilkEditorDocument(base,unlabeled.document,{type:"remove-silk-line",id:lineId},zonedEditorOptions);
     assert.deepEqual(restored.document,singleZone);
     assert.equal(JSON.stringify(singleZone),zoneSnapshot);
     const zonedInput=prepareCommonSingleMountZoneReview(base,singleZone);
     assert.equal(zonedInput.board,report.singleMountReviewBoard);
     assert.equal(zonedInput.report.board,null);
     assert.equal(zonedInput.report.singleMountReviewBoard,null);
     assert.deepEqual(zonedInput.document,singleZone);
     assert.equal(JSON.stringify(singleZone),zoneSnapshot);
     assert.throws(()=>prepareCommonSingleMountReviewBoard(base,singleZone));
     assert.throws(()=>prepareCommonSingleMountZoneReview(base,single.document));
     const invalidZone=structuredClone(singleZone);
     invalidZone.project.zones[0].bounds.xMax=100;
     assert.throws(()=>prepareCommonSingleMountZoneReview(base,invalidZone));
     invalidZone.project.zones[0].bounds.xMax=2;
     invalidZone.project.zones[0].net="UNKNOWN";
     assert.throws(()=>prepareCommonSingleMountZoneReview(base,invalidZone));
     const singleZonePath=prefix+"-zone.json",singleZoneZip=prefix+"-zone.zip";
     writeFileSync(singleZonePath,zoneSnapshot);
     const singleZoneOpts={singleMountFourLayer:true,fourLayer:true,includeGerbers:true};
     for(const bad of [{fourLayer:false},{includeGerbers:false},{mixedSides:true},{localEvidence:true},{partsReview:true,includeGerbers:false},{includeSilk:true},{partsReview:true,includeSilk:true},{partsReview:true,localEvidence:true}]){
       assert.throws(()=>reviewCommonZones(singleZonePath,singleZoneZip,{...singleZoneOpts,...bad}));
       assert.equal(existsSync(singleZoneZip),false);
     }
     const singleZoneResult=reviewCommonZones(singleZonePath,singleZoneZip,singleZoneOpts);
     assert.equal(singleZoneResult.format,"pcbwb-common-single-mount-four-layer-zone-plot-review");
     assert.equal(singleZoneResult.orderReady,false);
     assert.equal(singleZoneResult.gerberVerified,true);
     assert.equal(singleZoneResult.drc.errors,0);
     assert.equal(singleZoneResult.drc.unconnected,0);
     assert.equal(singleZoneResult.zoneParity.length,1);
     assert.ok(singleZoneResult.zoneParity[0].filledPolygons>0);
     assert.equal(singleZoneResult.plotEvidence.gerber.mountClass,isSmd?"smd-only":"tht-only");
     const singleZoneFiles=unzipSync(readFileSync(singleZoneZip));
     assert.equal(Object.keys(singleZoneFiles).length,17);
     const zoneRequest=new TextEncoder().encode(JSON.stringify({document:singleZone,localEvidence:false}));
     const zoneArchive=new Uint8Array(readFileSync(singleZoneZip));
     const zoneSummary=await hostedCommonSingleFourZonePlotSummary(zoneArchive,zoneRequest);
     assert.equal(zoneSummary.zoneCount,1);
     await assert.rejects(()=>hostedCommonMixedFourZonePlotSummary(zoneArchive,zoneRequest));
     await assert.rejects(()=>hostedCommonSingleFourZonePlotSummary(zoneArchive,new TextEncoder().encode(JSON.stringify({document:singleZone,localEvidence:true}))));
     const wrongMount=structuredClone(singleZoneResult);wrongMount.plotEvidence.gerber.mountClass="mixed";
     await assert.rejects(()=>hostedCommonSingleFourZonePlotSummary(zipSync({...singleZoneFiles,"review-manifest.json":new TextEncoder().encode(JSON.stringify(wrongMount))}),zoneRequest));
     assert.deepEqual(JSON.parse(Buffer.from(singleZoneFiles["design.json"])),singleZone);
     for(const [name,info] of Object.entries(singleZoneResult.files)){
       assert.equal(singleZoneFiles[name].length,info.bytes);
       assert.equal(createHash("sha256").update(singleZoneFiles[name]).digest("hex"),info.sha256);
     }
     assert.throws(()=>reviewCommonZones(singleZonePath,singleZoneZip,singleZoneOpts),/existing/);
     const artPath=prefix+"-zone-silk.json",artZip=prefix+"-zone-silk.zip";
     const artSnapshot=JSON.stringify(art.document);
     writeFileSync(artPath,artSnapshot);
     const artInput=commonSingleMountZoneSilkInput(base,art.document);
     assert.deepEqual(artInput.document,art.document);
     assert.equal(artInput.report.board,null);
     assert.equal(artInput.silkStrokes.top,1);
     assert.ok(artInput.silkStrokes.bottom>0);
     for(const invalid of [{includeSilk:false},{mixedSides:true},{partsReview:true,localEvidence:true},{localEvidence:true},{partsReview:true,includeGerbers:false}]){
       assert.throws(()=>reviewCommonZones(artPath,artZip,{...singleZoneOpts,includeSilk:true,...invalid}));
       assert.equal(existsSync(artZip),false);
     }
     const badArt=structuredClone(art.document);badArt.project.silkscreen[0].from.x=100;
     assert.throws(()=>commonSingleMountZoneSilkInput(base,badArt));
     const artResult=reviewCommonZones(artPath,artZip,{...singleZoneOpts,includeSilk:true});
     const artFiles=unzipSync(readFileSync(artZip));
     assert.equal(artResult.format,"pcbwb-common-single-mount-four-layer-zoned-silk-review");
     assert.equal(artResult.scope,"filled-board-silk-plot-review-only");
     assert.equal(artResult.orderReady,false);
     assert.equal(artResult.silkQualified,false);
     assert.equal(artResult.drc.errors,0);
     assert.equal(artResult.drc.unconnected,0);
     assert.equal(artResult.plotEvidence.gerber.mountClass,isSmd?"smd-only":"tht-only");
     assert.equal(artResult.plotEvidence.silkscreenParity.Top.strokes,artInput.silkStrokes.top);
     assert.equal(artResult.plotEvidence.silkscreenParity.Bot.strokes,artInput.silkStrokes.bottom);
     assert.equal(Object.keys(artFiles).length,19);
     assert.deepEqual(JSON.parse(Buffer.from(artFiles["design.json"])),art.document);
     for(const [name,info] of Object.entries(artResult.files)){
       assert.equal(artFiles[name].length,info.bytes);
       assert.equal(createHash("sha256").update(artFiles[name]).digest("hex"),info.sha256);
     }
     await assert.rejects(()=>hostedCommonSingleFourZonePlotSummary(new Uint8Array(readFileSync(artZip)),
       new TextEncoder().encode(JSON.stringify({document:art.document,localEvidence:false}))));
     const artBytes=new Uint8Array(readFileSync(artZip));
     const artRequest=new TextEncoder().encode(JSON.stringify({document:art.document,localEvidence:false}));
     const artSummary=await hostedCommonSingleFourZonedSilkPlotSummary(artBytes,artRequest);
     assert.equal(artSummary.zoneCount,1);
     assert.deepEqual(artSummary.silkStrokes,artInput.silkStrokes);
     assert.equal(artSummary.localEvidence,false);
     await assert.rejects(()=>hostedCommonSingleFourZonedSilkPlotSummary(zoneArchive,zoneRequest));
     await assert.rejects(()=>hostedCommonMixedFourZonedSilkPlotSummary(artBytes,artRequest));
     await assert.rejects(()=>hostedCommonSingleFourZonedSilkPlotSummary(artBytes,new TextEncoder().encode(JSON.stringify({document:art.document,localEvidence:true}))));
     await assert.rejects(()=>hostedCommonSingleFourZonedSilkPlotSummary(artBytes,zoneRequest));
     const corruptArt=structuredClone(artResult);
     corruptArt.plotEvidence.silkscreenParity.Bot.strokes++;
     await assert.rejects(()=>hostedCommonSingleFourZonedSilkPlotSummary(zipSync({...artFiles,"review-manifest.json":new TextEncoder().encode(JSON.stringify(corruptArt))}),artRequest));
     assert.equal(JSON.stringify(art.document),artSnapshot);
     execFileSync("python3",["-c",`
import json, sys
from pathlib import Path
from scripts.manufacturing_server import common_zone_plot_delivery, Rejected
archive, source = map(Path, sys.argv[1:])
doc = json.loads(source.read_bytes())
assert common_zone_plot_delivery(archive,doc,False,four_layer=True,single_mount=True,include_silk=True)==archive.read_bytes()
for scope in (dict(single_mount=True),dict(mixed_sides=True,include_silk=True),dict(single_mount=True,include_silk=True,include_parts=True)):
    try:
        common_zone_plot_delivery(archive,doc,False,four_layer=True,**scope)
    except Rejected:
        continue
    raise AssertionError("Wrong artwork scope accepted")
`,artZip,artPath]);
     execFileSync("python3",["-c",`
import json, sys
from pathlib import Path
from scripts.manufacturing_server import common_zone_plot_delivery, Rejected
archive, source = map(Path, sys.argv[1:])
doc = json.loads(source.read_bytes())
assert common_zone_plot_delivery(archive,doc,False,four_layer=True,single_mount=True)==archive.read_bytes()
for scope in (dict(four_layer=True,mixed_sides=True),dict(four_layer=True),dict(four_layer=True,single_mount=True,include_parts=True)):
    try:
        common_zone_plot_delivery(archive,doc,False,**scope)
    except Rejected:
        continue
    raise AssertionError("Wrong zone scope accepted")
`,singleZoneZip,singleZonePath]);
     // Explicit scope: anchor tables bind full artwork and filled board.
      const artPartsZip=prefix+"-zone-silk-parts.zip";
      const artParts=reviewCommonZones(artPath,artPartsZip,{...singleZoneOpts,includeSilk:true,partsReview:true});
      const artPartsFiles=unzipSync(readFileSync(artPartsZip));
      const artHash=name=>createHash("sha256").update(artPartsFiles[name]).digest("hex");
      assert.equal(artParts.format,"pcbwb-common-single-mount-four-layer-zoned-silk-parts-review");
      assert.equal(artParts.scope,"filled-board-plot-anchor-review-only");
      assert.equal(Object.keys(artPartsFiles).length,22);
      assert.deepEqual(JSON.parse(Buffer.from(artPartsFiles["design.json"])),art.document);
      assert.equal(artParts.drc.errors,0);
      assert.equal(artParts.drc.unconnected,0);
      assert.equal(artParts.plotEvidence.gerber.mountClass,isSmd?"smd-only":"tht-only");
      assert.equal(artParts.plotEvidence.silkscreenParity.Top.strokes,artInput.silkStrokes.top);
      assert.equal(artParts.plotEvidence.silkscreenParity.Bot.strokes,artInput.silkStrokes.bottom);
      const artAnchor=JSON.parse(Buffer.from(artPartsFiles["REVIEW_ONLY-anchor-audit.json"]));
      assert.equal(artParts.assemblyReview.count,art.document.project.components.length);
      assert.equal(artAnchor.boardSha256,artHash("reference.kicad_pcb"));
      assert.equal(artAnchor.boardSha256,artParts.plotEvidence.filledBoardSha256);
      assert.notEqual(artAnchor.boardSha256,artHash("bare.kicad_pcb"));
      assert.equal(artAnchor.revisionSha256,artHash("design.json"));
      assert.equal(artAnchor.reviewPartsSha256,artHash("REVIEW_ONLY-parts.csv"));
      assert.equal(artAnchor.placementSha256,artHash("REVIEW_ONLY-placement.csv"));
      assert.equal(artAnchor.anchorParity,true);
      assert.equal(artAnchor.modelAngleParity,true);
      assert.equal(artParts.silkQualified,false);
      assert.equal(artParts.orderReady,false);
      for(const key of ["orderReady","centroidVerified","rotationVerified","assemblyVerified"]){
        assert.equal(artParts.assemblyReview[key],false);
        assert.equal(artAnchor[key],false);
      }
      for(const c of art.document.project.components){
        const pos=artAnchor.placements.find(p=>p.ref===c.ref);
        assert.equal(pos.side,c.pcb.side==="bottom"?"Bottom":"Top");
        assert.ok(Math.abs(pos.kiCadXmm-(100+c.pcb.x))<.000002);
        assert.ok(Math.abs(pos.kiCadYmm-(c.pcb.y-100))<.000002);
        assert.equal((pos.kiCadRotationDeg+360)%360,c.pcb.rotation);
      }
      for(const [name,info] of Object.entries(artParts.files)){
        assert.equal(artPartsFiles[name].length,info.bytes);
        assert.equal(artHash(name),info.sha256);
      }
      assert.equal(JSON.stringify(art.document),artSnapshot);
      assert.throws(()=>reviewCommonZones(artPath,artPartsZip,{...singleZoneOpts,includeSilk:true,partsReview:true}),/existing/);
      await assert.rejects(()=>hostedCommonSingleFourZonedSilkPlotSummary(new Uint8Array(readFileSync(artPartsZip)),artRequest));
      const artPartsSummary=await hostedCommonSingleFourZonedSilkPartsSummary(new Uint8Array(readFileSync(artPartsZip)),artRequest);
      assert.equal(artPartsSummary.partsCount,art.document.project.components.length);
      assert.deepEqual(artPartsSummary.silkStrokes,artInput.silkStrokes);
      assert.equal(artPartsSummary.localEvidence,false);
      await assert.rejects(()=>hostedCommonMixedFourZonedSilkPartsSummary(new Uint8Array(readFileSync(artPartsZip)),artRequest));
      const staleArt=JSON.parse(JSON.stringify(art.document));
      staleArt.project.name+=" stale";
      await assert.rejects(()=>hostedCommonSingleFourZonedSilkPartsSummary(new Uint8Array(readFileSync(artPartsZip)),new TextEncoder().encode(JSON.stringify({document:staleArt,localEvidence:false}))));
      await assert.rejects(()=>hostedCommonSingleFourZonedSilkPartsSummary(new Uint8Array(readFileSync(artPartsZip)),new TextEncoder().encode(JSON.stringify({document:art.document,localEvidence:true}))));
      // Verify the hosted boundary against the real KiCad archive, including
      // independent anchor binding, and keep all earlier scopes distinct.
      execFileSync("python3",["-c",`
import json, sys, zipfile
from pathlib import Path
from scripts.manufacturing_server import common_zone_plot_delivery, Rejected
from scripts.common_single_four_assembly_candidate import _calculate_fresh_parts, SILK_ANCHOR
archive, source = map(Path, sys.argv[1:3])
doc = json.loads(source.read_bytes())
body = archive.read_bytes()
assert common_zone_plot_delivery(archive, doc, False, four_layer=True, single_mount=True, include_silk=True, include_parts=True) == body
template = _calculate_fresh_parts(body, zoned=True, silk=True)
assert template["format"] == SILK_ANCHOR
assert len(template["placements"]) == len(doc["project"]["components"])
for flags in (dict(single_mount=True,include_silk=True),dict(single_mount=True,include_parts=True),dict(mixed_sides=True,include_silk=True,include_parts=True)):
    try:
        common_zone_plot_delivery(archive,doc,False,four_layer=True,**flags)
    except Rejected:
        continue
    raise AssertionError("Cross-scope artwork anchor accepted")
for kwargs in (dict(zoned=True),dict(silk=True),dict(zoned=True,silk=True,evidence=template)):
    try:
        _calculate_fresh_parts(body,**kwargs)
    except ValueError:
        continue
    raise AssertionError("Unsupported correction accepted")
# An explicit correction mode gets a separate template and output identity.
import copy,csv,hashlib
from scripts.common_single_four_assembly_candidate import review, SILK_INPUT, SILK_OUTPUT, ZONE_INPUT
from scripts.common_side_jlcpcb_preview import BOM_NAME, CPL_NAME, preview_files
flags = dict(zoned=True, silk=True, silk_correction=True)
correction = _calculate_fresh_parts(body, **flags)
assert correction["format"] == SILK_INPUT
assert {k:v for k,v in correction.items() if k!="format"} == {k:v for k,v in template.items() if k!="format"}
def rejects(value, **kwargs):
    try:
        _calculate_fresh_parts(body, value, **kwargs)
    except ValueError:
        return
    raise AssertionError("Unsafe artwork correction accepted")
rejects(correction, **flags)
for row in correction["placements"]:
    row.update(offsetXmm=0.125,offsetYmm=-0.125,angleOffsetDeg=15,
               datumSource="synthetic regression only",orientationSource="synthetic regression only")
for wrong_format in (SILK_ANCHOR, ZONE_INPUT):
    bad = {**correction, "format": wrong_format}
    rejects(bad, **flags)
for field in ("catalogSha256","revisionSha256","boardSha256","bomSha256","placementSha256"):
    rejects({**correction,field:"0"*64}, **flags)
rejects(correction,zoned=True,silk=True)
rejects(correction,zoned=True,silk_correction=True)
bad = copy.deepcopy(correction)
bad["placements"][0]["offsetXmm"] = 100
rejects(bad, **flags)
dest = archive.with_name(archive.stem+"-jlcpcb-preview")
report = _calculate_fresh_parts(body,correction,preview_directory=dest,**flags)
assert report["format"] == SILK_OUTPUT
assert report["freshSilkscreenParity"] is True and report["silkQualified"] is False
assert report["freshIndependentPosAudit"] and report["freshGerberOutlineAudit"]
assert all(report[k] is False for k in ("orderReady","centroidVerified","rotationVerified","stockVerified","sourceAuthenticated"))
preview = report["jlcpcbCsvPreview"]
assert preview["format"] == "pcbwb-common-single-mount-four-layer-zoned-silk-jlcpcb-csv-preview"
assert preview["freshSilkscreenParity"] is True and preview["silkQualified"] is False
with (dest/CPL_NAME).open(newline="") as f:
    cpl = {p["Designator"]:p for p in csv.DictReader(f)}
with (dest/BOM_NAME).open(newline="") as f:
    bom = {p["Designator"]:p["LCSC Part #"] for p in csv.DictReader(f)}
assert set(cpl)==set(bom)=={p["ref"] for p in report["placements"]}
with zipfile.ZipFile(archive) as z:
    anchors = {p["ref"]:p for p in json.loads(z.read("REVIEW_ONLY-anchor-audit.json"))["placements"]}
for pos in report["placements"]:
    anchor = anchors[pos["ref"]]
    dx = -0.125 if pos["side"]=="Bottom" else 0.125
    dy = -0.125
    k = anchor["modelRotationDeg"]//90
    rx,ry = ((dx,dy),(-dy,dx),(-dx,-dy),(dy,-dx))[k]
    assert abs(pos["candidateXmm"]-(anchor["kiCadXmm"]+rx))<0.000002
    assert abs(pos["candidateYmm"]-(anchor["kiCadYmm"]+ry))<0.000002
    assert pos["candidateRotationDeg"]==(anchor["modelRotationDeg"]+15)%360
    row = cpl[pos["ref"]]
    assert abs(float(row["Mid X"])-pos["candidateXmm"])<0.000002
    assert abs(float(row["Mid Y"])-pos["candidateYmm"])<0.000002
    assert float(row["Rotation"])==pos["candidateRotationDeg"]
    assert row["Layer"]==pos["side"] and bom[pos["ref"]]==pos["lcsc"]
for name,sha in preview["files"].items():
    assert hashlib.sha256((dest/name).read_bytes()).hexdigest()==sha
with zipfile.ZipFile(archive) as z:
    raw_bom,raw_pos = z.read("REVIEW_ONLY-parts.csv"),z.read("REVIEW_ONLY-placement.csv")
for variant,options in ((report,dict(single_four=True,zoned=True)),
        ({**report,"freshSilkscreenParity":False},dict(single_four=True,zoned=True,silk=True)),
        ({**report,"silkQualified":True},dict(single_four=True,zoned=True,silk=True))):
    try:
        preview_files(variant,raw_bom,raw_pos,**options)
    except ValueError:
        continue
    raise AssertionError("Wrong CSV artwork scope accepted")
if sys.argv[3]=="tht":
    # Exercise regeneration from the actual design, not a caller's ZIP.
    assert review(source,zoned=True,silk=True)=={**correction,"placements":template["placements"]}
# Hosted artwork correction and combined delivery reuse the real audited archive.
from unittest.mock import patch
from scripts.manufacturing_server import (common_single_four_correction_preview, common_single_four_combined_review,
    common_single_four_combined_files, Rejected)
import io
def request(evidence, **options):
    return json.dumps({"document":doc,"corrections":evidence,**options}).encode()
def rejects_hosted(raw, combined=False):
    try:
        (common_single_four_combined_review if combined else common_single_four_correction_preview)(raw)
    except Rejected:
        return
    raise AssertionError("Unsafe hosted artwork correction accepted")
# Check the actual public builder's envelope, even when substituting the
# independently generated fixture archive to avoid repeated KiCad builds.
from scripts.manufacturing_server import common_zone_request
def fixture_artwork_build(raw):
    envelope, document, _, _ = common_zone_request(raw, four_layer=True)
    assert envelope["localEvidence"] is False and document == doc
    return common_zone_plot_delivery(archive,document,False,
        four_layer=True,single_mount=True,include_silk=True,include_parts=True)
if sys.argv[3]=="tht":
    # Exercise the actual correction endpoint through fresh KiCad generation,
    # not a direct call that bypasses the correction-to-zone request adapter.
    fresh_raw=request(None,zoned=True,silk=True)
    with zipfile.ZipFile(io.BytesIO(common_single_four_correction_preview(fresh_raw))) as z:
        assert z.read("source-request.json")==fresh_raw
        fresh_template=json.loads(z.read("corrections-template.json"))
        assert {k:v for k,v in fresh_template.items() if k!="inputDocumentSha256"}=={**correction,"placements":template["placements"]}
with patch("scripts.manufacturing_server.common_single_four_zoned_silk_parts_review",
           side_effect=fixture_artwork_build) as build:
    raw=request(None,zoned=True,silk=True)
    template_zip=common_single_four_correction_preview(raw)
    archive.with_suffix(".template.zip").write_bytes(template_zip)
    with zipfile.ZipFile(io.BytesIO(template_zip)) as z:
        assert set(z.namelist())=={"corrections-template.json","source-request.json"}
        assert z.read("source-request.json")==raw
        hosted=json.loads(z.read("corrections-template.json"))
    assert {k:v for k,v in hosted.items() if k!="inputDocumentSha256"}=={**correction,"placements":template["placements"]}
    finished={**correction,"inputDocumentSha256":hosted["inputDocumentSha256"]}
    raw=request(finished,zoned=True,silk=True)
    correction_zip=common_single_four_correction_preview(raw)
    archive.with_suffix(".correction.zip").write_bytes(correction_zip)
    with zipfile.ZipFile(io.BytesIO(correction_zip)) as z:
        assert set(z.namelist())=={BOM_NAME,CPL_NAME,"corrections-review.json","preview-manifest.json","source-request.json"}
        assert z.read(BOM_NAME)==(dest/BOM_NAME).read_bytes()
        assert z.read(CPL_NAME)==(dest/CPL_NAME).read_bytes()
        assert json.loads(z.read("preview-manifest.json"))==preview
        correction_files={n:z.read(n) for n in z.namelist()}
    combined_zip=common_single_four_combined_review(raw)
    archive.with_suffix(".combined.zip").write_bytes(combined_zip)
    with zipfile.ZipFile(io.BytesIO(combined_zip)) as z, zipfile.ZipFile(archive) as original:
        manifest=json.loads(z.read("combined-manifest.json"))
        assert manifest["format"]=="pcbwb-common-single-mount-four-layer-zoned-silk-combined-review"
        assert len(z.namelist())==28
        assert set(z.namelist())==set(manifest["files"])|{"combined-manifest.json"}
        assert manifest["freshSilkscreenParity"] is True and manifest["silkQualified"] is False
        assert all(manifest[k] is False for k in ("orderReady","manufacturingQualified","assemblyVerified"))
        assert manifest["boardSha256"]==preview["boardSha256"]
        for n in original.namelist():
            assert z.read(n)==original.read(n)
        for n,record in manifest["files"].items():
            assert record=={"bytes":len(z.read(n)),"sha256":hashlib.sha256(z.read(n)).hexdigest()}
        for n,data in correction_files.items():
            assert z.read(n)==data
    for field,value in (("boardSha256","bad"),("catalogSha256","bad"),("outlineSha256","bad"),
                        ("commonDocumentSha256","bad"),("format","bad"),("silkQualified",True),
                        ("freshSilkscreenParity",False),("orderReady",True)):
        bad=dict(correction_files)
        altered=json.loads(bad["preview-manifest.json"])
        altered[field]=value
        bad["preview-manifest.json"]=json.dumps(altered).encode()
        try:
            common_single_four_combined_files(body,bad,finished["inputDocumentSha256"],zoned=True,silk=True)
        except ValueError:
            pass
        else:
            raise AssertionError("Invalid artwork combined binding: "+field)
    before=build.call_count
    for value in (False,1,"true",None):
        rejects_hosted(request(None,zoned=True,silk=value))
        rejects_hosted(request(None,zoned=value,silk=True))
    rejects_hosted(request(None,silk=True))
    rejects_hosted(request(None,zoned=True,silk=True),combined=True)
    rejects_hosted(request({**finished,"inputDocumentSha256":"0"*64},zoned=True,silk=True))
    assert build.call_count==before
    rejects_hosted(request({**finished,"format":SILK_ANCHOR},zoned=True,silk=True))
 `,artPartsZip,artPath,isSmd?"smd":"tht"]);
       {
         const load=kind=>new Uint8Array(readFileSync(artPartsZip.slice(0,-4)+"."+kind+".zip"));
         const t=load("template"),c=load("correction"),b=load("combined");
         const tr=unzipSync(t)["source-request.json"],cr=unzipSync(c)["source-request.json"];
         const template=await hostedCommonSingleFourZonedSilkCorrectionSummary(t,tr);
         assert.equal(template.count,art.document.project.components.length);
         assert.equal(template.count,artParts.assemblyReview.count);
         assert.equal(template.orderReady,false);
         const corrected=await hostedCommonSingleFourZonedSilkCorrectionSummary(c,cr);
         assert.equal(corrected.count,template.count);
         assert.equal(corrected.orderReady,false);
         const checked=await hostedCommonSingleFourZonedSilkCombinedSummary(b,cr);
         assert.equal(checked.count,template.count);
         assert.equal(checked.layers,4);
         assert.deepEqual(checked.silkStrokes,artInput.silkStrokes);
         await assert.rejects(()=>hostedCommonSingleFourZonedCorrectionSummary(t,tr));
         await assert.rejects(()=>hostedCommonSingleFourZonedCombinedSummary(b,cr));
         await assert.rejects(()=>hostedCommonSingleFourZonedSilkCombinedSummary(b,tr));
         const decoder=new TextDecoder(),encoder=new TextEncoder();
         for(const [name,field,value] of [
           ["combined-manifest.json","silkQualified",true],
           ["combined-manifest.json","freshSilkscreenParity",false],
           ["review-manifest.json","silkQualified",true],
           ["preview-manifest.json","freshSilkscreenParity",false]
         ]){
           const entries=unzipSync(b),m=JSON.parse(decoder.decode(entries[name]));
           m[field]=value;
           entries[name]=encoder.encode(JSON.stringify(m));
           if(name!=="combined-manifest.json"){
             const outer=JSON.parse(decoder.decode(entries["combined-manifest.json"]));
             outer.files[name]={bytes:entries[name].length,sha256:createHash("sha256").update(entries[name]).digest("hex")};
             entries["combined-manifest.json"]=encoder.encode(JSON.stringify(outer));
           }
           await assert.rejects(()=>hostedCommonSingleFourZonedSilkCombinedSummary(zipSync(entries),cr));
         }
         const entries=unzipSync(b),legend=Object.keys(entries).find(n=>n.startsWith("legend/"));
         assert.ok(legend);
         entries[legend][0]^=1;
         await assert.rejects(()=>hostedCommonSingleFourZonedSilkCombinedSummary(zipSync(entries),cr));
         const wrong=JSON.parse(decoder.decode(tr));wrong.silk=false;
         await assert.rejects(()=>hostedCommonSingleFourZonedSilkCorrectionSummary(t,encoder.encode(JSON.stringify(wrong))));
       }
      // The separate zoned parts archive binds the anchor audit to the filled
     // board and complete zoned design, never the bare projection.
     const zonedPartsZip=prefix+"-zone-parts.zip";
     const zonedParts=reviewCommonZones(singleZonePath,zonedPartsZip,{...singleZoneOpts,partsReview:true});
     const zonedPartsFiles=unzipSync(readFileSync(zonedPartsZip));
     const zoneHash=name=>createHash("sha256").update(zonedPartsFiles[name]).digest("hex");
     assert.equal(zonedParts.format,"pcbwb-common-single-mount-four-layer-zone-parts-review");
     assert.equal(zonedParts.scope,"filled-board-plot-anchor-review-only");
     assert.equal(Object.keys(zonedPartsFiles).length,20);
     assert.deepEqual(JSON.parse(Buffer.from(zonedPartsFiles["design.json"])),singleZone);
     assert.equal(zonedParts.drc.errors,0);
     assert.equal(zonedParts.drc.unconnected,0);
     assert.equal(zonedParts.plotEvidence.gerber.mountClass,isSmd?"smd-only":"tht-only");
     assert.equal(zonedParts.zoneParity.length,1);
     assert.ok(zonedParts.zoneParity[0].filledPolygons>0);
     const zonedAnchor=JSON.parse(Buffer.from(zonedPartsFiles["REVIEW_ONLY-anchor-audit.json"]));
     assert.equal(zonedParts.assemblyReview.count,singleZone.project.components.length);
     assert.equal(zonedAnchor.boardSha256,zoneHash("reference.kicad_pcb"));
     assert.equal(zonedAnchor.boardSha256,zonedParts.plotEvidence.filledBoardSha256);
     assert.notEqual(zonedAnchor.boardSha256,zoneHash("bare.kicad_pcb"));
     assert.equal(zonedAnchor.revisionSha256,zoneHash("design.json"));
     assert.equal(zonedAnchor.reviewPartsSha256,zoneHash("REVIEW_ONLY-parts.csv"));
     assert.equal(zonedAnchor.placementSha256,zoneHash("REVIEW_ONLY-placement.csv"));
     assert.equal(zonedAnchor.anchorParity,true);
     assert.equal(zonedAnchor.modelAngleParity,true);
     for(const key of ["orderReady","centroidVerified","rotationVerified","assemblyVerified"]){
       assert.equal(zonedParts.assemblyReview[key],false);
       assert.equal(zonedAnchor[key],false);
     }
     for(const c of singleZone.project.components){
       const pos=zonedAnchor.placements.find(p=>p.ref===c.ref);
       assert.equal(pos.side,c.pcb.side==="bottom"?"Bottom":"Top");
       assert.ok(Math.abs(pos.kiCadXmm-(100+c.pcb.x))<.000002);
       assert.ok(Math.abs(pos.kiCadYmm-(c.pcb.y-100))<.000002);
       assert.equal((pos.kiCadRotationDeg+360)%360,c.pcb.rotation);
     }
     for(const [name,info] of Object.entries(zonedParts.files)){
       assert.equal(zonedPartsFiles[name].length,info.bytes);
       assert.equal(zoneHash(name),info.sha256);
     }
     assert.equal(JSON.stringify(singleZone),zoneSnapshot);
     assert.throws(()=>reviewCommonZones(singleZonePath,zonedPartsZip,{...singleZoneOpts,partsReview:true}),/existing/);
     await assert.rejects(()=>hostedCommonSingleFourZonePlotSummary(new Uint8Array(readFileSync(zonedPartsZip)),zoneRequest));
     // Reuse actual filled-board anchor and plot audit; no caller ZIP in public review.
     execFileSync("python3",["-c",`
import copy,csv,hashlib,json,sys,zipfile
from pathlib import Path
from scripts.common_single_four_assembly_candidate import _calculate_fresh_parts, review, INPUT, ZONE_INPUT, ZONE_OUTPUT
from scripts.common_side_jlcpcb_preview import BOM_NAME,CPL_NAME
archive,source=map(Path,sys.argv[1:3])
body=archive.read_bytes()
template=_calculate_fresh_parts(body,zoned=True)
assert template["format"]==ZONE_INPUT
with zipfile.ZipFile(archive) as z:
    assert template["revisionSha256"]==hashlib.sha256(z.read("design.json")).hexdigest()
    assert json.loads(z.read("design.json"))==json.loads(source.read_bytes())
assert all(p["offsetXmm"] is None and p["orientationSource"] is None for p in template["placements"])
def rejects(value,**kwargs):
    try:
        _calculate_fresh_parts(body,value,**kwargs)
    except ValueError:
        return
    raise AssertionError("Unsafe zoned correction accepted")
rejects(None)
rejects(template,zoned=True)
evidence=copy.deepcopy(template)
for row in evidence["placements"]:
    row.update(offsetXmm=0.125,offsetYmm=-0.125,angleOffsetDeg=15,
               datumSource="synthetic regression only",orientationSource="synthetic regression only")
for field in ("catalogSha256","revisionSha256","boardSha256","bomSha256","placementSha256"):
    bad=copy.deepcopy(evidence)
    bad[field]="0"*64
    rejects(bad,zoned=True)
bad=copy.deepcopy(evidence)
bad["format"]=INPUT
rejects(bad,zoned=True)
bad=copy.deepcopy(evidence)
bad["placements"][0]["offsetXmm"]=100
rejects(bad,zoned=True)
dest=archive.with_name(archive.stem+"-jlcpcb-preview")
result=_calculate_fresh_parts(body,evidence,zoned=True,preview_directory=dest)
assert result["format"]==ZONE_OUTPUT
assert all(result[k] is False for k in ("orderReady","centroidVerified","rotationVerified","stockVerified","sourceAuthenticated"))
assert result["freshGerberOutlineAudit"] and result["freshIndependentPosAudit"]
assert result["jlcpcbCsvPreview"]["format"]=="pcbwb-common-single-mount-four-layer-zone-jlcpcb-csv-preview"
with (dest/CPL_NAME).open(newline="") as f:
    cpl={p["Designator"]:p for p in csv.DictReader(f)}
with (dest/BOM_NAME).open(newline="") as f:
    bom={p["Designator"]:p["LCSC Part #"] for p in csv.DictReader(f)}
assert set(cpl)==set(bom)=={p["ref"] for p in result["placements"]}
for p in result["placements"]:
    assert abs(float(cpl[p["ref"]]["Mid X"])-p["candidateXmm"])<0.000002
    assert abs(float(cpl[p["ref"]]["Mid Y"])-p["candidateYmm"])<0.000002
    assert float(cpl[p["ref"]]["Rotation"])==p["candidateRotationDeg"]
    assert cpl[p["ref"]]["Layer"]==p["side"] and bom[p["ref"]]==p["lcsc"]
for name,sha in result["jlcpcbCsvPreview"]["files"].items():
    assert hashlib.sha256((dest/name).read_bytes()).hexdigest()==sha
# Rebuild from design. Deterministic refill must preserve template binding.
assert review(source,zoned=True)==template
# Exercise both hosted correction and combined paths using the real filled
# archive, and the full fresh hosted builder for THT fixtures.
from unittest.mock import patch
from scripts.manufacturing_server import (common_zone_plot_delivery,
    common_single_four_zone_parts_review, common_single_four_correction_preview,
    common_single_four_combined_review, common_single_four_combined_files, Rejected)
import io
doc=json.loads(source.read_bytes())
def request(corrections,document=doc,**extra):
    return json.dumps({"document":document,"corrections":corrections,**extra}).encode()
assert common_zone_plot_delivery(archive,doc,False,four_layer=True,single_mount=True,include_parts=True)==body
if sys.argv[3]=="tht":
    fresh=common_single_four_zone_parts_review(source.read_bytes())
    assert _calculate_fresh_parts(fresh,zoned=True)==template
def rejects_hosted(raw,combined=False):
    try:
        (common_single_four_combined_review if combined else common_single_four_correction_preview)(raw)
    except Rejected:
        return
    raise AssertionError("Unsafe hosted zoned correction accepted")
with patch("scripts.manufacturing_server.common_single_four_zone_parts_review",
           side_effect=lambda raw: common_zone_plot_delivery(archive,json.loads(raw),False,
                 four_layer=True,single_mount=True,include_parts=True)) as build:
    raw=request(None,zoned=True)
    template_bytes=common_single_four_correction_preview(raw)
    archive.with_suffix(".template.zip").write_bytes(template_bytes)
    with zipfile.ZipFile(io.BytesIO(template_bytes)) as z:
        assert set(z.namelist())=={"corrections-template.json","source-request.json"}
        assert z.read("source-request.json")==raw
        hosted=json.loads(z.read("corrections-template.json"))
    assert {k:v for k,v in hosted.items() if k!="inputDocumentSha256"}==template
    finished={**evidence,"inputDocumentSha256":hosted["inputDocumentSha256"]}
    raw=request(finished,zoned=True)
    correction_bytes=common_single_four_correction_preview(raw)
    archive.with_suffix(".correction.zip").write_bytes(correction_bytes)
    with zipfile.ZipFile(io.BytesIO(correction_bytes)) as z:
        assert set(z.namelist())=={BOM_NAME,CPL_NAME,"corrections-review.json","preview-manifest.json","source-request.json"}
        assert z.read(BOM_NAME)==(dest/BOM_NAME).read_bytes()
        assert z.read(CPL_NAME)==(dest/CPL_NAME).read_bytes()
        preview=json.loads(z.read("preview-manifest.json"))
        assert preview==result["jlcpcbCsvPreview"]
        correction_files={n:z.read(n) for n in z.namelist()}
    combined_bytes=common_single_four_combined_review(raw)
    archive.with_suffix(".combined.zip").write_bytes(combined_bytes)
    with zipfile.ZipFile(io.BytesIO(combined_bytes)) as z, zipfile.ZipFile(archive) as original:
        manifest=json.loads(z.read("combined-manifest.json"))
        assert manifest["format"]=="pcbwb-common-single-mount-four-layer-zone-combined-review"
        assert len(z.namelist())==26
        assert set(z.namelist())==set(manifest["files"])|{"combined-manifest.json"}
        assert manifest["orderReady"] is False and manifest["manufacturingQualified"] is False
        assert manifest["boardSha256"]==preview["boardSha256"]
        for n in original.namelist():
            assert z.read(n)==original.read(n)
        for n,record in manifest["files"].items():
            assert record=={"bytes":len(z.read(n)),"sha256":hashlib.sha256(z.read(n)).hexdigest()}
        assert z.read(BOM_NAME)==(dest/BOM_NAME).read_bytes()
        assert z.read(CPL_NAME)==(dest/CPL_NAME).read_bytes()
    for field in ("boardSha256","catalogSha256","outlineSha256","commonDocumentSha256","format"):
        bad=dict(correction_files)
        bad_preview=json.loads(bad["preview-manifest.json"])
        bad_preview[field]="invalid"
        bad["preview-manifest.json"]=json.dumps(bad_preview).encode()
        try:
            common_single_four_combined_files(body,bad,finished["inputDocumentSha256"],zoned=True)
        except ValueError:
            pass
        else:
            raise AssertionError("Invalid zoned combined binding: "+field)
    before=build.call_count
    for flag in (False,1,"true",None):
        rejects_hosted(request(None,zoned=flag))
    rejects_hosted(request(None,zoned=True),combined=True)
    stale=copy.deepcopy(doc)
    stale["project"]["name"]+=" stale"
    rejects_hosted(request(finished,stale,zoned=True))
    assert build.call_count==before
    rejects_hosted(request({**finished,"format":INPUT},zoned=True))
    rejects_hosted(request({**finished,"boardSha256":"0"*64},zoned=True))
 `,zonedPartsZip,singleZonePath,mount]);
     {
       const load=kind=>new Uint8Array(readFileSync(zonedPartsZip.slice(0,-4)+"."+kind+".zip"));
       const t=load("template"),c=load("correction"),b=load("combined");
       const tr=unzipSync(t)["source-request.json"],cr=unzipSync(c)["source-request.json"];
       assert.equal((await hostedCommonSingleFourZonedCorrectionSummary(t,tr)).count,singleZone.project.components.length);
       assert.equal((await hostedCommonSingleFourZonedCorrectionSummary(c,cr)).orderReady,false);
       const checked=await hostedCommonSingleFourZonedCombinedSummary(b,cr);
       assert.equal(checked.count,singleZone.project.components.length);
       assert.equal(checked.layers,4);
       // Rehash the outer manifest so a scope-only substitution reaches the
       // nested fabrication verifier instead of failing just its outer digest.
       for(const scope of ["filled-board-plot-review-only","filled-board-silk-plot-anchor-review-only"]){
         const bad=unzipSync(b),decoder=new TextDecoder(),encoder=new TextEncoder();
         const inner=JSON.parse(decoder.decode(bad["review-manifest.json"]));
         assert.equal(inner.scope,"filled-board-plot-anchor-review-only");
         inner.scope=scope;
         const replacement=encoder.encode(JSON.stringify(inner));
         bad["review-manifest.json"]=replacement;
         const outer=JSON.parse(decoder.decode(bad["combined-manifest.json"]));
         outer.files["review-manifest.json"]={bytes:replacement.length,sha256:createHash("sha256").update(replacement).digest("hex")};
         bad["combined-manifest.json"]=encoder.encode(JSON.stringify(outer));
         await assert.rejects(()=>hostedCommonSingleFourZonedCombinedSummary(zipSync(bad),cr),/銅箔参考ZIPの内容照合/);
       }
       await assert.rejects(()=>hostedCommonSingleFourCorrectionSummary(t,tr));
       await assert.rejects(()=>hostedCommonSingleFourCombinedSummary(b,cr));
       await assert.rejects(()=>hostedCommonSingleFourZonedCombinedSummary(b,tr));
       const entries=unzipSync(b);
       entries["DO_NOT_ORDER.txt"]=new TextEncoder().encode("tampered");
       await assert.rejects(()=>hostedCommonSingleFourZonedCombinedSummary(zipSync(entries),cr));
       const request=JSON.parse(new TextDecoder().decode(cr));request.zoned=false;
       await assert.rejects(()=>hostedCommonSingleFourZonedCombinedSummary(b,new TextEncoder().encode(JSON.stringify(request))));
     }
     // Explicit parts scope keeps the legacy 15-file geometry ZIP unchanged.
     const partsZip=prefix+"-parts.zip";
     const partsResult=reviewCommonDrills(input,{...opts,outputPath:partsZip,partsReview:true});
     const partsFiles=unzipSync(readFileSync(partsZip));
     const decode=name=>Buffer.from(partsFiles[name]).toString("utf8");
     assert.equal(partsResult.format,"pcbwb-common-single-mount-four-layer-parts-review");
     assert.equal(Object.keys(partsFiles).length,18);
     assert.equal(partsResult.documentSha256,result.documentSha256);
     assert.equal(partsResult.boardSha256,result.boardSha256);
     assert.equal(decode("design.json"),JSON.stringify(single.document));
     assert.deepEqual(partsResult.netAudit,audit);
     assert.equal(partsResult.assemblyReview.count,single.document.project.components.length);
     assert.equal(partsResult.assemblyReview.scope,"model-datum-only-not-jlcpcb-cpl");
     const partsAnchor=JSON.parse(decode("REVIEW_ONLY-anchor-audit.json"));
     assert.equal(partsAnchor.boardSha256,partsResult.boardSha256);
     assert.equal(partsAnchor.revisionSha256,partsResult.documentSha256);
     assert.equal(partsAnchor.reviewPartsSha256,partsResult.files["REVIEW_ONLY-parts.csv"].sha256);
     assert.equal(partsAnchor.placementSha256,partsResult.files["REVIEW_ONLY-placement.csv"].sha256);
     assert.equal(partsAnchor.anchorParity,true);
     assert.equal(partsAnchor.modelAngleParity,true);
     for(const field of ["centroidVerified","rotationVerified","assemblyVerified","orderReady"]){
       assert.equal(partsAnchor[field],false);
       assert.equal(partsResult.assemblyReview[field],false);
     }
     for(const c of single.document.project.components){
       const pos=partsAnchor.placements.find(p=>p.ref===c.ref);
       assert.equal(pos.side,c.pcb.side==="bottom"?"Bottom":"Top");
       assert.ok(Math.abs(pos.kiCadXmm-(100+c.pcb.x))<.000002);
       assert.ok(Math.abs(pos.kiCadYmm-(c.pcb.y-100))<.000002);
       assert.equal((pos.kiCadRotationDeg+360)%360,c.pcb.rotation);
     }
     for(const [name,info] of Object.entries(partsResult.files)){
       assert.equal(partsFiles[name].length,info.bytes);
       assert.equal(createHash("sha256").update(partsFiles[name]).digest("hex"),info.sha256);
     }
     assert.throws(()=>reviewCommonDrills(input,{...opts,outputPath:partsZip,partsReview:true}),/existing/);
     // Real KiCad parts archive must pass only the explicit hosted parts scope.
     execFileSync("python3",["-c",`import json,sys,zipfile,hashlib
from pathlib import Path
from scripts.manufacturing_server import common_single_four_delivery, Rejected
parts,geometry,source_path=map(Path,sys.argv[1:])
source=source_path.read_bytes()
assert common_single_four_delivery(parts,source,parts_review=True)==parts.read_bytes()
def rejected(path,raw=source,scope=True):
    try:
        common_single_four_delivery(path,raw,parts_review=scope)
    except Rejected:
        return
    raise AssertionError("wrong single-mount parts scope or evidence accepted")
# Exercise the actual independently generated ZIP, not a fabricated anchor.
import copy,csv
from scripts.common_single_four_assembly_candidate import _calculate_fresh_parts, review
from scripts.common_side_jlcpcb_preview import BOM_NAME,CPL_NAME
body=common_single_four_delivery(parts,source,parts_review=True)
template=_calculate_fresh_parts(body)
assert all(p["offsetXmm"] is None and p["orientationSource"] is None for p in template["placements"])
def correction_rejected(value):
    try:
        _calculate_fresh_parts(body,value)
    except ValueError:
        return
    raise AssertionError("Unsafe correction accepted")
correction_rejected(template)
evidence=copy.deepcopy(template)
for row in evidence["placements"]:
    row.update(offsetXmm=0.125,offsetYmm=-0.125,angleOffsetDeg=15,
               datumSource="synthetic regression only",orientationSource="synthetic regression only")
for field in ("catalogSha256","revisionSha256","boardSha256","bomSha256","placementSha256"):
    bad=copy.deepcopy(evidence)
    bad[field]="0"*64
    correction_rejected(bad)
bad=copy.deepcopy(evidence)
bad["placements"][0]["side"]="Bottom" if bad["placements"][0]["side"]=="Top" else "Top"
correction_rejected(bad)
bad=copy.deepcopy(evidence)
bad["placements"].pop()
correction_rejected(bad)
bad=copy.deepcopy(evidence)
bad["placements"][0]["offsetXmm"]=100
correction_rejected(bad)
dest=parts.with_name(parts.stem+"-jlcpcb-preview")
result=_calculate_fresh_parts(body,evidence,preview_directory=dest)
assert result["freshIndependentPosAudit"] and result["freshGerberOutlineAudit"]
assert all(result[key] is False for key in ("orderReady","centroidVerified","rotationVerified","stockVerified","sourceAuthenticated"))
assert result["jlcpcbCsvPreview"]["format"]=="pcbwb-common-single-mount-four-layer-jlcpcb-csv-preview"
with (dest/CPL_NAME).open(newline="") as f:
    cpl={p["Designator"]:p for p in csv.DictReader(f)}
for p in result["placements"]:
    a=next(a for a in result["anchorAudit"]["placements"] if a["ref"]==p["ref"])
    dx=-0.125 if p["side"]=="Bottom" else 0.125
    dy=-0.125
    x,y=[(dx,dy),(-dy,dx),(-dx,-dy),(dy,-dx)][int(a["modelRotationDeg"]//90)]
    assert abs(float(cpl[p["ref"]]["Mid X"])-a["kiCadXmm"]-x)<0.000002
    assert abs(float(cpl[p["ref"]]["Mid Y"])-a["kiCadYmm"]-y)<0.000002
    assert float(cpl[p["ref"]]["Rotation"])==(a["modelRotationDeg"]+15)%360
    assert cpl[p["ref"]]["Layer"]==p["side"]
with (dest/BOM_NAME).open(newline="") as f:
    bom={p["Designator"]:p["LCSC Part #"] for p in csv.DictReader(f)}
assert bom=={p["ref"]:p["lcsc"] for p in result["placements"]}
assert source_path.read_bytes()==source
for name,sha in result["jlcpcbCsvPreview"]["files"].items():
    assert hashlib.sha256((dest/name).read_bytes()).hexdigest()==sha
try:
    _calculate_fresh_parts(body,evidence,preview_directory=dest)
except FileExistsError:
    pass
else:
    raise AssertionError("Existing preview overwritten")
# A fresh public entrypoint invocation on the actual design must yield
# the same revision-bound template (without relying on a caller ZIP).
assert review(source_path)==template
# Exercise the hosted packaging and admission with the actual audited fixture
# archive. The fresh builder is separately exercised by review() above.
from unittest.mock import patch
from scripts.manufacturing_server import common_single_four_correction_preview, common_single_four_combined_review, common_single_four_combined_files
import io
doc=json.loads(source)
def request(corrections,document=doc):
    return json.dumps({"document":document,"corrections":corrections}).encode()
with patch("scripts.manufacturing_server.common_single_four_parts_review",
           side_effect=lambda raw: common_single_four_delivery(parts,raw,parts_review=True)) as build:
    raw=request(None)
    hosted_bytes=common_single_four_correction_preview(raw)
    parts.with_name(parts.stem+"-host-template.zip").write_bytes(hosted_bytes)
    with zipfile.ZipFile(io.BytesIO(hosted_bytes)) as z:
        assert set(z.namelist())=={"corrections-template.json","source-request.json"}
        assert z.read("source-request.json")==raw
        hosted=json.loads(z.read("corrections-template.json"))
    assert {k:v for k,v in hosted.items() if k!="inputDocumentSha256"}==template
    # The builder requires original nested member order, but the public
    # correction binding is the canonical sorted JSON digest, not the raw
    # builder byte digest. Verify both independently.
    snapshot=json.dumps(doc,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode("utf8")
    canonical=json.dumps(doc,ensure_ascii=False,allow_nan=False,sort_keys=True,separators=(",",":")).encode("utf8")
    assert build.call_args.args[0]==snapshot
    assert hosted["inputDocumentSha256"]==hashlib.sha256(canonical).hexdigest()
    finished={**evidence,"inputDocumentSha256":hosted["inputDocumentSha256"]}
    raw=request(finished)
    hosted_bytes=common_single_four_correction_preview(raw)
    parts.with_name(parts.stem+"-host-correction.zip").write_bytes(hosted_bytes)
    with zipfile.ZipFile(io.BytesIO(hosted_bytes)) as z:
        assert set(z.namelist())=={BOM_NAME,CPL_NAME,"corrections-review.json","preview-manifest.json","source-request.json"}
        assert z.read("source-request.json")==raw
        preview_manifest=json.loads(z.read("preview-manifest.json"))
        assert preview_manifest==result["jlcpcbCsvPreview"]
        assert all(hashlib.sha256(z.read(name)).hexdigest()==sha
                   for name,sha in preview_manifest["files"].items())
        assert z.read(CPL_NAME)==(dest/CPL_NAME).read_bytes()
        assert z.read(BOM_NAME)==(dest/BOM_NAME).read_bytes()
    before=build.call_count
    combined_bytes=common_single_four_combined_review(raw)
    parts.with_name(parts.stem+"-host-combined.zip").write_bytes(combined_bytes)
    assert build.call_count==before+1
    with zipfile.ZipFile(io.BytesIO(combined_bytes)) as z, zipfile.ZipFile(parts) as original:
        combined_manifest=json.loads(z.read("combined-manifest.json"))
        assert len(z.namelist())==24
        assert set(z.namelist())==set(combined_manifest["files"])|{"combined-manifest.json"}
        assert combined_manifest["orderReady"] is False
        assert combined_manifest["manufacturingQualified"] is False
        assert combined_manifest["independentDrcExecuted"] is True
        assert combined_manifest["inputDocumentSha256"]==finished["inputDocumentSha256"]
        assert combined_manifest["boardSha256"]==preview_manifest["boardSha256"]
        for name,record in combined_manifest["files"].items():
            assert record=={"bytes":len(z.read(name)),"sha256":hashlib.sha256(z.read(name)).hexdigest()}
        for name in original.namelist():
            assert z.read(name)==original.read(name)
        assert z.read(CPL_NAME)==(dest/CPL_NAME).read_bytes()
        assert z.read(BOM_NAME)==(dest/BOM_NAME).read_bytes()
        assert z.read("source-request.json")==raw
        correction_files={n:z.read(n) for n in (BOM_NAME,CPL_NAME,"corrections-review.json","preview-manifest.json","source-request.json")}
    for field in ("boardSha256","catalogSha256","outlineSha256","commonDocumentSha256"):
        bad_files=dict(correction_files)
        bad_manifest=json.loads(bad_files["preview-manifest.json"])
        bad_manifest[field]="0"*64
        bad_files["preview-manifest.json"]=json.dumps(bad_manifest).encode()
        try:
            common_single_four_combined_files(body,bad_files,finished["inputDocumentSha256"])
        except ValueError:
            pass
        else:
            raise AssertionError("Mismatched combined binding accepted: "+field)
    bad_files=dict(correction_files)
    bad_files[CPL_NAME]+=b"tamper"
    try:
        common_single_four_combined_files(body,bad_files,finished["inputDocumentSha256"])
    except ValueError:
        pass
    else:
        raise AssertionError("Tampered CPL accepted")
    before=build.call_count
    try:
        common_single_four_combined_review(request(None))
    except Rejected:
        pass
    else:
        raise AssertionError("Incomplete combined correction accepted")
    assert build.call_count==before
    def reject_hosted(raw):
        try:
            common_single_four_correction_preview(raw)
        except Rejected:
            return
        raise AssertionError("Unsafe hosted correction accepted")
    reject_hosted(request(hosted))
    reject_hosted(request({**finished,"boardSha256":"0"*64}))
    stale=copy.deepcopy(doc)
    stale["project"]["name"]+=" stale"
    before=build.call_count
    reject_hosted(request(finished,stale))
    assert build.call_count==before
    assert source_path.read_bytes()==source
print("Independent single-mount correction and JLCPCB review table parity")
rejected(parts,scope=False)
rejected(geometry)
changed=json.loads(source)
changed["project"]["name"]+=" stale"
rejected(parts,json.dumps(changed).encode())
with zipfile.ZipFile(parts) as z:
    payload={n:z.read(n) for n in z.namelist()}
for field in ("centroidVerified","revisionSha256","scope","position"):
    files=dict(payload)
    manifest=json.loads(files["review-manifest.json"])
    if field=="centroidVerified":
        manifest["assemblyReview"][field]=True
    elif field=="revisionSha256":
        manifest["assemblyReview"][field]="0"*64
    elif field=="scope":
        manifest["assemblyReview"][field]="production"
    else:
        name="REVIEW_ONLY-anchor-audit.json"
        anchor=json.loads(files[name])
        anchor["placements"][0]["kiCadXmm"]+=1
        files[name]=json.dumps(anchor).encode()
        manifest["files"][name]={"bytes":len(files[name]),"sha256":hashlib.sha256(files[name]).hexdigest()}
    files["review-manifest.json"]=json.dumps(manifest).encode()
    path=parts.with_name(parts.stem+"-host-bad-"+field+".zip")
    with zipfile.ZipFile(path,"w") as z:
        for name,data in files.items():
            z.writestr(name,data)
    rejected(path)
`,partsZip,zip,input],{timeout:60000});
     await assert.rejects(()=>hostedCommonSingleFourPlotSummary(new Uint8Array(readFileSync(partsZip)),new TextEncoder().encode(JSON.stringify(single.document))));
     assert.equal(readFileSync(input,"utf8"),JSON.stringify(single.document));
     // Check the browser against the same real KiCad archive and raw request.
     const raw=new TextEncoder().encode(JSON.stringify(single.document));
     const encoder=new TextEncoder(),decoder=new TextDecoder();
     const templateBytes=new Uint8Array(readFileSync(partsZip.replace(/\.zip$/,"-host-template.zip")));
     const correctedBytes=new Uint8Array(readFileSync(partsZip.replace(/\.zip$/,"-host-correction.zip")));
     const templateFiles=unzipSync(templateBytes),correctedFiles=unzipSync(correctedBytes);
     const templateRequest=templateFiles["source-request.json"],correctedRequest=correctedFiles["source-request.json"];
     const browserTemplate=await hostedCommonSingleFourCorrectionSummary(templateBytes,templateRequest);
     assert.equal(browserTemplate.count,single.document.project.components.length);
     assert.equal(browserTemplate.orderReady,false);
     assert.ok(browserTemplate.template.placements.every(p=>p.offsetXmm===null));
     const browserCorrection=await hostedCommonSingleFourCorrectionSummary(correctedBytes,correctedRequest);
     assert.equal(browserCorrection.count,browserTemplate.count);
     assert.equal(browserCorrection.orderReady,false);
     await assert.rejects(()=>hostedCommonSingleFourCorrectionSummary(correctedBytes,templateRequest));
     const wrong=JSON.parse(decoder.decode(templateRequest));wrong.document.project.name+=" stale";
     await assert.rejects(()=>hostedCommonSingleFourCorrectionSummary(templateBytes,encoder.encode(JSON.stringify(wrong))));
     const altered=JSON.parse(decoder.decode(templateFiles["corrections-template.json"]));altered.placements[0].offsetXmm=0;
     await assert.rejects(()=>hostedCommonSingleFourCorrectionSummary(zipSync({...templateFiles,"corrections-template.json":encoder.encode(JSON.stringify(altered))}),templateRequest));
     const reportName="corrections-review.json",manifestName="preview-manifest.json";
     const alteredReport=JSON.parse(decoder.decode(correctedFiles[reportName]));alteredReport.placements[0].candidateXmm+=0.25;
     const reportBytes=encoder.encode(JSON.stringify(alteredReport));
     const alteredCorrectionManifest=JSON.parse(decoder.decode(correctedFiles[manifestName]));alteredCorrectionManifest.files[reportName]=createHash("sha256").update(reportBytes).digest("hex");
     await assert.rejects(()=>hostedCommonSingleFourCorrectionSummary(zipSync({...correctedFiles,[reportName]:reportBytes,[manifestName]:encoder.encode(JSON.stringify(alteredCorrectionManifest))}),correctedRequest));
     await assert.rejects(()=>hostedCommonSingleFourCorrectionSummary(zipSync({...correctedFiles,"unexpected.txt":encoder.encode("unexpected")}),correctedRequest));
     const combinedBytes=new Uint8Array(readFileSync(partsZip.replace(/\.zip$/,"-host-combined.zip")));
     const combinedFiles=unzipSync(combinedBytes);
     const combinedRequest=combinedFiles["source-request.json"];
     const combinedResult=await hostedCommonSingleFourCombinedSummary(combinedBytes,combinedRequest);
     assert.equal(combinedResult.count,browserCorrection.count);
     assert.equal(combinedResult.layers,9);
     assert.equal(combinedResult.orderReady,false);
     await assert.rejects(()=>hostedCommonSingleFourCombinedSummary(combinedBytes,templateRequest));
     await assert.rejects(()=>hostedCommonSingleFourCombinedSummary(correctedBytes,correctedRequest));
     const rejectCombined=async (mutate,rehash=false)=>{
       const files=unzipSync(combinedBytes);
       mutate(files);
       if(rehash){
         const m=JSON.parse(decoder.decode(files["combined-manifest.json"]));
         m.files=Object.fromEntries(Object.entries(files).filter(([n])=>n!=="combined-manifest.json").map(([n,b])=>[n,{bytes:b.length,sha256:createHash("sha256").update(b).digest("hex")}]));
         files["combined-manifest.json"]=encoder.encode(JSON.stringify(m));
       }
       await assert.rejects(()=>hostedCommonSingleFourCombinedSummary(zipSync(files),combinedRequest));
     };
     for(const mutate of [
       m=>{m.files["design.json"].sha256="A".repeat(64);},
       m=>{m.files["design.json"].bytes=String(m.files["design.json"].bytes);},
       m=>{m.files["design.json"].unexpected=true;},
       m=>{m.files["other.json"]=m.files["design.json"];delete m.files["design.json"];}
     ]){
       await rejectCombined(e=>{const m=JSON.parse(decoder.decode(e["combined-manifest.json"]));mutate(m);e["combined-manifest.json"]=encoder.encode(JSON.stringify(m));});
     }
     await rejectCombined(e=>{e["REVIEW_ONLY-JLCPCB-CPL.csv"][0]^=1;});
     await rejectCombined(e=>{e["REVIEW_ONLY-JLCPCB-CPL.csv"][0]^=1;},true);
     await rejectCombined(e=>{const m=JSON.parse(decoder.decode(e["combined-manifest.json"]));m.orderReady=true;e["combined-manifest.json"]=encoder.encode(JSON.stringify(m));});
     await rejectCombined(e=>{e["unexpected.txt"]=encoder.encode("unexpected");},true);
     // Inventory checks must reject a missing required member even at the expected count.
     await rejectCombined(e=>{e["plots/reference-extra.gbr"]=e["design.json"];delete e["design.json"];},true);
     await rejectCombined(e=>{e["design.json"]=new Uint8Array(0);},true);
     await rejectCombined(e=>{e["plots/../escape"]=e["design.json"];delete e["design.json"];},true);
     await rejectCombined(e=>{const m=JSON.parse(decoder.decode(e["preview-manifest.json"]));m.outlineSha256="0".repeat(64);e["preview-manifest.json"]=encoder.encode(JSON.stringify(m));},true);
     const browserParts=await hostedCommonSingleFourPartsSummary(new Uint8Array(readFileSync(partsZip)),raw);
     assert.equal(browserParts.partsCount,single.document.project.components.length);
     assert.equal(browserParts.orderReady,false);
     await assert.rejects(()=>hostedCommonSingleFourPartsSummary(new Uint8Array(readFileSync(zip)),raw));
     for(const mutate of [m=>m.assemblyReview.centroidVerified=true,m=>m.assemblyReview.revisionSha256="0".repeat(64),m=>m.assemblyReview.scope="production"]){
       const bad=JSON.parse(decode("review-manifest.json"));mutate(bad);
       await assert.rejects(()=>hostedCommonSingleFourPartsSummary(zipSync({...partsFiles,"review-manifest.json":new TextEncoder().encode(JSON.stringify(bad))}),raw));
     }
     const staleParts=JSON.parse(JSON.stringify(single.document));staleParts.project.name+=" stale";
     await assert.rejects(()=>hostedCommonSingleFourPartsSummary(new Uint8Array(readFileSync(partsZip)),new TextEncoder().encode(JSON.stringify(staleParts))));
     const alteredAnchor=JSON.parse(decode("REVIEW_ONLY-anchor-audit.json"));
     alteredAnchor.placements[0].kiCadXmm+=1;
     const anchorBytes=new TextEncoder().encode(JSON.stringify(alteredAnchor));
     const alteredManifest=JSON.parse(decode("review-manifest.json"));
     alteredManifest.files["REVIEW_ONLY-anchor-audit.json"]={bytes:anchorBytes.length,sha256:createHash("sha256").update(anchorBytes).digest("hex")};
     await assert.rejects(()=>hostedCommonSingleFourPartsSummary(zipSync({...partsFiles,"REVIEW_ONLY-anchor-audit.json":anchorBytes,"review-manifest.json":new TextEncoder().encode(JSON.stringify(alteredManifest))}),raw));
     const browser=await hostedCommonSingleFourPlotSummary(new Uint8Array(readFileSync(zip)),raw);
     assert.equal(browser.layers,9);
     assert.equal(browser.platedComponentHoles,result.drill.platedComponentHoles);
     assert.equal(browser.platedViaHoles,result.drill.platedViaHoles);
     const stale=JSON.parse(JSON.stringify(single.document));stale.project.name+=" stale";
     await assert.rejects(()=>hostedCommonSingleFourPlotSummary(new Uint8Array(readFileSync(zip)),new TextEncoder().encode(JSON.stringify(stale))));
     for(const mutate of [m=>m.orderReady=true,m=>m.netAudit.tracks++,m=>m.gerber.layers["In1.Cu"].regions=1,m=>m.boardSha256="0".repeat(64)]){
       const bad=JSON.parse(Buffer.from(files["review-manifest.json"]));mutate(bad);
       await assert.rejects(()=>hostedCommonSingleFourPlotSummary(zipSync({...files,"review-manifest.json":new TextEncoder().encode(JSON.stringify(bad))}),raw));
     }
     // The actual independently generated ZIP must pass the hosted delivery boundary.
     execFileSync("python3",["-c",`import io,json,sys,zipfile
from pathlib import Path
from scripts.manufacturing_server import common_single_four_delivery, Rejected
zip_path, input_path = map(Path,sys.argv[1:])
source = input_path.read_bytes()
assert common_single_four_delivery(zip_path,source) == zip_path.read_bytes()
def rejected(path,source):
    try:
        common_single_four_delivery(path,source)
    except Rejected:
        return
    raise AssertionError("unsafe single-mount delivery accepted")
changed = json.loads(source)
changed["project"]["name"] += " stale"
rejected(zip_path,json.dumps(changed).encode())
with zipfile.ZipFile(zip_path) as z:
    files = {n:z.read(n) for n in z.namelist()}
for field in ("orderReady","netAudit","gerber","boardSha256"):
    bad = json.loads(files["review-manifest.json"])
    if field == "orderReady": bad[field] = True
    elif field == "netAudit": bad[field]["tracks"] += 1
    elif field == "gerber": bad[field]["layers"]["In1.Cu"]["regions"] = 1
    else: bad[field] = "0"*64
    bad_path = zip_path.with_name(zip_path.stem+"-bad-"+field+".zip")
    with zipfile.ZipFile(bad_path,"w") as z:
        for n,data in files.items():
            z.writestr(n,json.dumps(bad).encode() if n=="review-manifest.json" else data)
    rejected(bad_path,source)
`,zip,input],{timeout:60000});
     assert.throws(()=>reviewCommonDrills(input,opts));
     console.log("Independent single-mount plot and ZIP audit: "+label+" "+mount);
   }
   const additions=[{type:"add-component",lcsc:"C158012",x:-7,y:0,rotation:0,side:"top"},
     {type:"add-component",lcsc:code,x:7,y:0,rotation,side:"bottom"}];
   if(rotation===180)additions.reverse();
   const one=editMixedZonedSilkEditorDocument(base,reserved.document,additions[0],draftOptions);
   assert.equal(one.document.project.components.length,1);
   assert.equal(one.report.board,null);
   assert.throws(()=>openCommonMixedSideFourLayerReviewDocument(base,one.document));
   assert.deepEqual(openMixedZonedSilkEditorDocument(base,JSON.parse(JSON.stringify(one.document)),draftOptions).document,one.document);
   const back=editMixedZonedSilkEditorDocument(base,one.document,{type:"remove-component",ref:one.document.project.components[0].ref},draftOptions);
   assert.equal(back.document.project.components.length,0);
   const two=editMixedZonedSilkEditorDocument(base,one.document,additions[1],draftOptions);
   assert.ok(openCommonMixedSideFourLayerReviewDocument(base,two.document).report.board);
   const connectedBlank=editMixedZonedSilkEditorDocument(base,two.document,{type:"connect-pins",from:pin("J1","1"),to:pin(ref,"1")},draftOptions);
   assert.equal(connectedBlank.report.preview.ratlines.length,1);
   const routedBlank=editMixedZonedSilkEditorDocument(base,connectedBlank.document,{type:"add-route",from:pin("J1","1"),to:pin(ref,"1"),
     layer:inner,width:.25,waypoints:source.project.routes[0].waypoints},draftOptions);
   assert.equal(routedBlank.report.preview.ratlines.length,0);
   assert.equal(routedBlank.report.orderReady,false);
   assert.deepEqual(routedBlank.document.evidence,source.evidence);
   assert.ok(openCommonMixedSideFourLayerReviewDocument(base,routedBlank.document).report.board);
   const otherCode=code==="C17414"?"C14663":"C17414";
   const otherPart=base.parts.find(p=>p.lcsc===otherCode);
   const otherReference={...reference,lcsc:otherCode,manufacturerPart:otherPart.manufacturerPart,package:otherPart.package};
   const withExtra=editMixedZonedSilkEditorDocument(base,routedBlank.document,{type:"add-independent-references",references:[otherReference]},draftOptions);
   assert.deepEqual(withExtra.document.project,routedBlank.document.project);
   assert.equal(withExtra.document.evidence.length,2);
   assert.equal(withExtra.report.board,routedBlank.report.board);
   assert.equal(JSON.stringify(empty),emptySnapshot);
   const beforeEdit=JSON.stringify(source);
   const edited=editCommonMixedSideFourLayerReviewDocument(base,source,{type:"update-route",id:"T1",layer:inner,width:.3,waypoints:source.project.routes[0].waypoints});
   assert.equal(JSON.stringify(source),beforeEdit);
   source=editCommonMixedSideFourLayerReviewDocument(base,edited.document,{type:"board-settings",name:"Edited "+label,width:44,height:34}).document;
   assert.equal(source.project.routes[0].width,.3);
   // Manufacture the logically edited copy, not merely the original fixture.
   const changed=editCommonMixedSideFourLayerReviewDocument(base,source,{type:"add-component",lcsc:code,x:12,y:6,rotation:90,side:"top"});
   const newRef=changed.document.project.components.at(-1).ref;
   const connected=editCommonMixedSideFourLayerReviewDocument(base,changed.document,{type:"connect-pins",from:pin(newRef,"1"),to:pin("J1","1")});
   assert.equal(connected.report.preview.ratlines.length,1);
   const disconnected=editCommonMixedSideFourLayerReviewDocument(base,connected.document,{type:"disconnect-schematic-pin",ref:newRef,pin:"1"});
   const removed=editCommonMixedSideFourLayerReviewDocument(base,disconnected.document,{type:"remove-component",ref:newRef});
   source=editCommonMixedSideFourLayerReviewDocument(base,removed.document,{type:"rename-net",name:"SIGNAL",newName:"INPUT"}).document;
   assert.equal(source.project.routes[0].net,"INPUT");
   const copper=JSON.stringify(source.project.routes);
   source=editCommonMixedSideFourLayerReviewDocument(base,source,{type:"place",view:"schematic",ref,x:9,y:6,rotation:90}).document;
   source=editCommonMixedSideFourLayerReviewDocument(base,source,{type:"connect-pins",from:pin("J1","1"),to:pin(ref,"1"),waypoints:[{x:0,y:6}]}).document;
   assert.equal(source.project.nets[0].schematicWires.length,1);
   assert.equal(JSON.stringify(source.project.routes),copper);
   // Promote a schematic waypoint to a labelled junction without changing
   // electrical membership or physical copper, then manufacture this document.
   source=editCommonMixedSideFourLayerReviewDocument(base,source,{type:"set-schematic-wire-label",id:source.project.nets[0].schematicWires[0].id,waypointIndex:0,name:"INPUT"}).document;
   const junction=source.project.nets[0].schematicJunctions[0].id;
   source=editCommonMixedSideFourLayerReviewDocument(base,source,{type:"move-schematic-junction",id:junction,x:1,y:7}).document;
   assert.equal(source.project.nets[0].schematicWires.length,2);
   assert.deepEqual(source.project.nets[0].schematicLabels,[{junction}]);
   assert.equal(JSON.stringify(source.project.routes),copper);
   // Exercise the actual graphical waypoint helper and the same atomic route
   // commit used by the browser, then manufacture the resulting snapshot.
   const removedRoute=editCommonMixedSideFourLayerReviewDocument(base,source,{type:"remove-route",id:"T1"});
   const start=removedRoute.report.preview.pads.find(p=>p.ref==="J1"&&p.pin==="1");
   const y=rotation===0?-1.25:1.25;
   const draft=appendRouteWaypoint({...removedRoute.document.project,schemaVersion:2},
     {from:pin("J1","1"),net:"INPUT",start:{x:start.x,y:start.y},startLayer:inner,width:.3,fourLayer:true,waypoints:[]},
     {x:0,y:-y},{diameter:.7,drill:.3,toLayer:"bottom"});
   assert.equal(routeDraftCopper(draft).layer,"bottom");
   source=editCommonMixedSideFourLayerReviewDocument(base,removedRoute.document,{type:"add-route",from:draft.from,
     to:pin(ref,"1"),layer:draft.startLayer,width:draft.width,waypoints:draft.waypoints}).document;
   assert.deepEqual(source.project.routes[0].waypoints,[{x:0,y,via:{diameter:.7,drill:.3,toLayer:"bottom"}}]);
   // Manufacture a newly added registered THT component as well, not only
   // the original connector. Unassigned pads are intentionally left open.
   const thtCode=code==="C17414"?"C158012":"C144395",thtCount=thtCode==="C158012"?2:4;
   source=editCommonMixedSideFourLayerReviewDocument(base,source,{type:"add-component",lcsc:thtCode,x:-7,y:-8,rotation:0,side:"top"}).document;
   const snapshot=JSON.stringify(source);
   const admitted=openCommonMixedSideFourLayerReviewDocument(base,source).report;
   assert.deepEqual(prepareCommonMixedReview(base,source),admitted);
   assert.equal(admitted.preview.ratlines.length,0);
   // Explicit zoned mixed-side copy: keep routes, both mounting faces and
   // frozen evidence unchanged; do not expose an unfilled nominal board.
   const zoneEdit={type:"add-zone",net:"INPUT",layer:inner,clearance:.2,bounds:{xMin:-4,yMin:-4,xMax:4,yMax:4}};
   const zoneOptions={allowZones:true};
   const zoned=editCommonMixedSideFourLayerReviewDocument(base,source,zoneEdit,zoneOptions);
   assert.equal(zoned.report.board,null);
   assert.deepEqual(zoned.document.project.routes,source.project.routes);
   assert.deepEqual(zoned.document.project.components,source.project.components);
   assert.deepEqual(zoned.document.evidence,source.evidence);
   assert.equal(JSON.stringify(source),snapshot);
   assert.throws(()=>openCommonMixedSideFourLayerReviewDocument(base,zoned.document));
   assert.throws(()=>prepareCommonMixedReview(base,zoned.document));
   assert.throws(()=>commonFourLayerZoneInput(base,zoned.document));
   const resizedZ=editCommonMixedSideFourLayerReviewDocument(base,zoned.document,{type:"board-settings",name:"Expanded "+label,width:48,height:36},zoneOptions);
   assert.deepEqual(resizedZ.document.project.board,{width:48,height:36,copperLayerCount:4});
   assert.equal(resizedZ.report.board,null);
   for(const k of ["components","routes","nets","zones"])assert.deepEqual(resizedZ.document.project[k],zoned.document.project[k]);
   assert.throws(()=>editCommonMixedSideFourLayerReviewDocument(base,zoned.document,{type:"board-settings",name:"Bad",width:1,height:1},zoneOptions));
   assert.throws(()=>editCommonMixedSideFourLayerReviewDocument(base,source,{...zoneEdit,net:"UNKNOWN"},zoneOptions));
   assert.throws(()=>editCommonMixedSideFourLayerReviewDocument(base,source,{...zoneEdit,bounds:{...zoneEdit.bounds,xMax:100}},zoneOptions));
   const updated=editCommonMixedSideFourLayerReviewDocument(base,zoned.document,{...zoneEdit,type:"update-zone",id:"Z1",clearance:.25},zoneOptions);
   assert.equal(updated.document.project.zones[0].clearance,.25);
   assert.deepEqual(editCommonMixedSideFourLayerReviewDocument(base,updated.document,{type:"remove-zone",id:"Z1"},zoneOptions).document,source);
   const zoneInput=commonFourLayerZoneInput(base,zoned.document,{mixedSides:true});
   assert.equal(zoneInput.board,admitted.board);
   assert.deepEqual(zoneInput.document,zoned.document);
   const zonePath=join(root,label+"-zone.json"),zoneZip=join(root,label+"-zone.zip");
   writeFileSync(zonePath,JSON.stringify(zoned.document));
   const fillOptions={fourLayer:true,mixedSides:true};
   assert.throws(()=>reviewCommonZones(zonePath,zoneZip,{...fillOptions,fourLayer:false,includeGerbers:true}),/require four-layer/);
   assert.equal(existsSync(zoneZip),false);
   const filled=reviewCommonZones(zonePath,zoneZip,fillOptions);
   assert.equal(filled.format,"pcbwb-common-mixed-four-layer-zone-fill-review");
   assert.equal(filled.orderReady,false);assert.equal(filled.gerberVerified,false);
   assert.equal(filled.drc.unconnected,0);assert.equal(filled.zoneParity.length,1);
   assert.equal(filled.zoneParity[0].layer,inner==="inner1"?"In1.Cu":"In2.Cu");
   assert.ok(filled.zoneParity[0].filledPolygons>0);
   assert.deepEqual(JSON.parse(Buffer.from(unzipSync(readFileSync(zoneZip))["design.json"]).toString()),zoned.document);
   assert.throws(()=>reviewCommonZones(zonePath,zoneZip,fillOptions),/existing/);
   const plotZip=join(root,label+"-zoned-plots.zip");
   const plotted=reviewCommonZones(zonePath,plotZip,{...fillOptions,includeGerbers:true});
   const plotFiles=unzipSync(readFileSync(plotZip));
   assert.equal(plotted.format,filled.format);
   assert.equal(plotted.scope,"filled-board-plot-review-only");
   assert.equal(plotted.gerberVerified,true);
   for(const flag of ["orderReady","sourceModelParityVerified","partIdentityVerified","assemblyVerified"])
     assert.equal(plotted[flag],false);
   assert.equal(plotted.drc.unconnected,0);
   assert.equal(plotted.plotEvidence.drill.platedComponentHoles,2+thtCount);
   assert.equal(plotted.plotEvidence.drill.platedViaHoles,1);
   assert.equal(plotted.plotEvidence.gerber.frontPasteGeometry.padFlashes,0);
   assert.equal(plotted.plotEvidence.gerber.backPasteGeometry.padFlashes,2);
   assert.equal(plotted.plotEvidence.gerber.maskGeometry["B.Mask"].smdPadOpenings,2);
   assert.equal(plotted.plotEvidence.gerber.layers["B.Cu"].smdPadFlashes,2);
   for(const layer of ["F.Cu","In1.Cu","In2.Cu","B.Cu"])
     assert.equal(plotted.plotEvidence.gerber.layers[layer].regions,
       plotted.zoneParity.filter(z=>z.layer===layer).reduce((n,z)=>n+z.filledPolygons,0));
   assert.equal(Object.keys(plotted.files).filter(p=>p.startsWith("plots/")).length,10);
   assert.equal(Object.keys(plotFiles).length,Object.keys(plotted.files).length+1);
   for(const [name,info] of Object.entries(plotted.files)){
     assert.equal(plotFiles[name].length,info.bytes);
     assert.equal(createHash("sha256").update(plotFiles[name]).digest("hex"),info.sha256);
   }
   assert.equal(plotted.plotEvidence.filledBoardSha256,plotted.files["reference.kicad_pcb"].sha256);
   assert.deepEqual(JSON.parse(Buffer.from(plotFiles["design.json"]).toString()),zoned.document);
   assert.throws(()=>reviewCommonZones(zonePath,plotZip,{...fillOptions,includeGerbers:true}),/existing/);
   assert.throws(()=>execFileSync("python3",["-m","scripts.common_zone_preview",plotZip,"--four-layer","--mixed-sides"],{stdio:["ignore","pipe","pipe"]}));
   // Combined mixed zone + dual-side silk is an explicit CLI-only review.
   // Keep the artwork away from pads, board edges and the zone boundary.
   const silkZone=structuredClone(zoned.document);
   silkZone.project.silkscreen=[
     {id:"S1",layer:"top",from:{x:-3,y:10},to:{x:3,y:10},width:.2},
     {id:"S2",layer:"bottom",from:{x:-3,y:-10},to:{x:3,y:-10},width:.2}
   ];
   const silkOptions={allowZones:true,includeCatalog:true,includeRouteIdentity:true};
   let silkEdited=zoned.document;
   for(const {id,...line} of silkZone.project.silkscreen)
     silkEdited=editMixedZonedSilkEditorDocument(base,silkEdited,{type:"add-silk-line",...line},silkOptions).document;
   assert.deepEqual(silkEdited,silkZone);
   const openedSilk=openMixedZonedSilkEditorDocument(base,silkEdited,silkOptions);
   assert.equal(openedSilk.report.board,null);
   assert.deepEqual(openedSilk.report.silkStrokes,{top:1,bottom:1});
   assert.deepEqual(openedSilk.document.evidence,source.evidence);
   assert.deepEqual(openedSilk.document.project.routes,source.project.routes);
   const beforeSilk=JSON.stringify(silkEdited);
   const changedSilk=editMixedZonedSilkEditorDocument(base,silkEdited,{type:"update-silk-line",...silkZone.project.silkscreen[0],width:.25},silkOptions);
   assert.equal(changedSilk.document.project.silkscreen[0].width,.25);
   assert.throws(()=>editMixedZonedSilkEditorDocument(base,silkEdited,{type:"update-silk-line",...silkZone.project.silkscreen[0],layer:"inner1"},silkOptions));
   const resizeArtwork=(d,e)=>editMixedZonedSilkEditorDocument(base,d,e,silkOptions);
   // Real label objects retain exact generated strokes, including mirrored bottom text.
   const frontLabel={type:"add-silk-label",text:"R1",layer:"top",at:{x:-12,y:11},height:1.2,width:.15};
   const backLabel={...frontLabel,text:"C1",layer:"bottom",at:{x:12,y:-13}};
   const front=resizeArtwork(silkEdited,frontLabel);
   const both=resizeArtwork(front.document,backLabel);
   assert.equal(both.report.board,null);
   const [fl,bl]=both.document.project.silkLabels;
   assert.deepEqual([fl.id,bl.id],["L1","L2"]);
   const owned=(d,l)=>d.project.silkscreen.filter(s=>l.lineIds.includes(s.id));
   assert.ok(owned(both.document,fl).every(s=>s.layer==="top"&&s.from.x>=fl.at.x&&s.to.x>=fl.at.x));
   assert.ok(owned(both.document,bl).every(s=>s.layer==="bottom"&&s.from.x<=bl.at.x&&s.to.x<=bl.at.x));
   assert.deepEqual(openMixedZonedSilkEditorDocument(base,JSON.parse(JSON.stringify(both.document)),silkOptions).document,both.document);
   for(const k of ["components","routes","nets","zones","board"])assert.deepEqual(both.document.project[k],silkEdited.project[k]);
   assert.deepEqual(both.document.evidence,silkEdited.evidence);
   assert.throws(()=>resizeArtwork(both.document,{type:"remove-silk-line",id:bl.lineIds[0]}),/owning silk label/);
   const tamperedLabelDocument=structuredClone(both.document);
   tamperedLabelDocument.project.silkLabels[1].text="X";
   assert.throws(()=>openMixedZonedSilkEditorDocument(base,tamperedLabelDocument,silkOptions));
   assert.throws(()=>resizeArtwork(both.document,{...backLabel,at:{x:999,y:0}}),/outside board/);
   const updatedLabel=resizeArtwork(both.document,{...backLabel,type:"update-silk-label",id:"L2",text:"GND"});
   assert.equal(updatedLabel.document.project.silkLabels[1].text,"GND");
   assert.deepEqual(updatedLabel.document.project.silkLabels[0],fl);
   assert.deepEqual(resizeArtwork(updatedLabel.document,{type:"remove-silk-label",id:"L2"}).document,front.document);
   assert.deepEqual(resizeArtwork(front.document,{type:"remove-silk-label",id:"L1"}).document,silkEdited);
   assert.deepEqual(resizeArtwork(resizeArtwork(zoned.document,frontLabel).document,{type:"remove-silk-label",id:"L1"}).document,zoned.document);
   assert.equal(JSON.stringify(silkEdited),beforeSilk);
   const expanded=resizeArtwork(silkEdited,{type:"board-settings",name:"Expanded "+label,width:48,height:36});
   assert.deepEqual(expanded.document.project.board,{width:48,height:36,copperLayerCount:4});
   assert.equal(expanded.report.board,null);
   for(const k of ["components","routes","nets","zones","silkscreen"])assert.deepEqual(expanded.document.project[k],silkEdited.project[k]);
   assert.deepEqual(expanded.document.evidence,silkEdited.evidence);
   const outerSilk=resizeArtwork(expanded.document,{type:"add-silk-line",layer:"top",from:{x:23,y:10},to:{x:23,y:11},width:.2});
   assert.throws(()=>resizeArtwork(outerSilk.document,{type:"board-settings",name:"Bad",width:44,height:34}),/Silkscreen stroke outside board/);
   const outerZone=resizeArtwork(expanded.document,{...zoneEdit,type:"update-zone",id:"Z1",bounds:{...zoneEdit.bounds,xMax:23}});
   assert.throws(()=>resizeArtwork(outerZone.document,{type:"board-settings",name:"Bad",width:44,height:34}),/Zone outside board/);
   assert.throws(()=>resizeArtwork(silkEdited,{type:"board-settings",name:"Bad",width:1,height:1}));
   const layoutNet=expanded.document.project.nets.find(n=>n.name==="INPUT");
   const layoutJunction=layoutNet.schematicJunctions[0].id;
   const layoutWire=layoutNet.schematicWires[0].id;
   const layoutMoved=resizeArtwork(expanded.document,{type:"move-schematic-junction",id:layoutJunction,x:2,y:8});
   assert.deepEqual(layoutMoved.document.project.nets.find(n=>n.name==="INPUT").schematicJunctions[0],{id:layoutJunction,x:2,y:8});
   const layoutWireUpdated=resizeArtwork(layoutMoved.document,{type:"update-schematic-wire",id:layoutWire,waypoints:[{x:-2,y:5}]});
   assert.deepEqual(layoutWireUpdated.document.project.nets.find(n=>n.name==="INPUT").schematicWires[0].waypoints,[{x:-2,y:5}]);
   const layoutLabel=resizeArtwork(layoutWireUpdated.document,{type:"set-schematic-label",name:"INPUT",ref:"J1",pin:"1"});
   assert.ok(layoutLabel.document.project.nets.find(n=>n.name==="INPUT").schematicLabels.some(l=>l.ref==="J1"&&l.pin==="1"));
   assert.deepEqual(resizeArtwork(layoutLabel.document,{type:"remove-schematic-label",ref:"J1",pin:"1"}).document,layoutWireUpdated.document);
   assert.throws(()=>resizeArtwork(layoutWireUpdated.document,{type:"split-schematic-wire",id:layoutWire,newName:"CUT"}),/routes and zones/);
   assert.throws(()=>resizeArtwork(layoutWireUpdated.document,{type:"set-schematic-label",name:"OTHER",ref:"J1",pin:"1"}));
   for(const k of ["components","routes","zones","silkscreen","board"])assert.deepEqual(layoutWireUpdated.document.project[k],expanded.document.project[k]);
   assert.deepEqual(layoutWireUpdated.document.evidence,expanded.document.evidence);
   assert.equal(layoutWireUpdated.report.board,null);
   // Independently manufacture the actual resized and re-drawn design, not a stripped copy.
   const resizedPath=join(root,label+"-resized-artwork.json"),resizedZip=join(root,label+"-resized-artwork.zip");
   const labelledManufacturing=resizeArtwork(resizeArtwork(layoutWireUpdated.document,frontLabel).document,backLabel).document;
   writeFileSync(resizedPath,JSON.stringify(labelledManufacturing));
   const resizedManufacturing=reviewCommonZones(resizedPath,resizedZip,{...fillOptions,includeSilk:true,includeGerbers:true});
   assert.equal(resizedManufacturing.gerberVerified,true);
   assert.equal(resizedManufacturing.orderReady,false);
   assert.equal(resizedManufacturing.drc.unconnected,0);
   assert.deepEqual(JSON.parse(Buffer.from(unzipSync(readFileSync(resizedZip))["design.json"]).toString()),labelledManufacturing);
   for(const [side,layer] of [["Top","top"],["Bot","bottom"]])
     assert.equal(resizedManufacturing.plotEvidence.silkscreenParity[side].strokes,labelledManufacturing.project.silkscreen.filter(s=>s.layer===layer).length);
   assert.equal(JSON.stringify(silkEdited),beforeSilk);
   // Physical edits must not require deleting artwork or zone outlines.
   const oldRoute=silkEdited.project.routes[0];
   const {id:routeId,from,to,layer,width,waypoints}=oldRoute;
   const cut=editMixedZonedSilkEditorDocument(base,silkEdited,{type:"remove-route",id:routeId},silkOptions);
   assert.equal(cut.report.board,null);
   assert.equal(cut.document.project.routes.length,silkEdited.project.routes.length-1);
   assert.deepEqual(cut.document.project.zones,silkEdited.project.zones);
   assert.deepEqual(cut.document.project.silkscreen,silkEdited.project.silkscreen);
   assert.deepEqual(cut.document.evidence,silkEdited.evidence);
   assert.deepEqual(cut.document.project.components,silkEdited.project.components);
   const rejoined=editMixedZonedSilkEditorDocument(base,cut.document,{type:"add-route",from,to,layer,width,waypoints},silkOptions);
   assert.equal(rejoined.report.preview.ratlines.length,0);
   assert.deepEqual(rejoined.document.project.silkscreen,silkEdited.project.silkscreen);
   const sameRoute=editMixedZonedSilkEditorDocument(base,silkEdited,{type:"update-route",id:routeId,layer,width,waypoints},silkOptions);
   assert.deepEqual(sameRoute.document,silkEdited);
   assert.throws(()=>editMixedZonedSilkEditorDocument(base,silkEdited,{type:"update-route",id:routeId,layer:"invalid",width,waypoints},silkOptions));
   const attached=silkEdited.project.components.find(c=>c.ref===from.ref);
   assert.throws(()=>editMixedZonedSilkEditorDocument(base,silkEdited,{type:"place",view:"pcb",ref:attached.ref,...attached.pcb,side:attached.pcb.side??"top"},silkOptions),/attached routes/);
   const free=silkEdited.project.components.find(c=>!silkEdited.project.routes.some(r=>r.from.ref===c.ref||r.to.ref===c.ref));
   assert.ok(free);
   const moved=editMixedZonedSilkEditorDocument(base,silkEdited,{type:"place",view:"pcb",ref:free.ref,x:free.pcb.x+.1,y:free.pcb.y,rotation:free.pcb.rotation,side:free.pcb.side??"top"},silkOptions);
   assert.equal(moved.document.project.components.find(c=>c.ref===free.ref).pcb.x,free.pcb.x+.1);
   assert.deepEqual(moved.document.project.routes,silkEdited.project.routes);
   assert.deepEqual(moved.document.project.zones,silkEdited.project.zones);
   assert.deepEqual(moved.document.project.silkscreen,silkEdited.project.silkscreen);
   assert.equal(moved.report.board,null);
   assert.equal(JSON.stringify(silkEdited),beforeSilk);
   // Component and logical edits retain mixed mounting, physical copper and
   // artwork. The shared four-layer net editor still owns zone membership.
   const editLogical=(d,e)=>editMixedZonedSilkEditorDocument(base,d,e,silkOptions);
   const addedZ=editLogical(silkEdited,{type:"add-component",lcsc:code,x:12,y:6,rotation:90,side:"top"});
   const addedRef=addedZ.document.project.components.at(-1).ref;
   assert.equal(addedZ.document.project.components.length,silkEdited.project.components.length+1);
   assert.deepEqual(addedZ.document.project.components.at(-1).pcb,{x:12,y:6,rotation:90,side:"top"});
   for(const k of ["routes","zones","silkscreen","nets"])
     assert.deepEqual(addedZ.document.project[k],silkEdited.project[k]);
   assert.deepEqual(addedZ.document.evidence,silkEdited.evidence);
   assert.equal(addedZ.report.board,null);
   assert.deepEqual(editLogical(addedZ.document,{type:"remove-component",ref:addedRef}).document,silkEdited);
   const joinedZ=editLogical(addedZ.document,{type:"connect-pins",from:pin(addedRef,"1"),to:pin("J1","1")});
   assert.ok(joinedZ.document.project.nets.find(n=>n.name==="INPUT").pins.some(p=>p.ref===addedRef));
   assert.throws(()=>editLogical(joinedZ.document,{type:"remove-component",ref:addedRef}),/disconnect/);
   assert.throws(()=>editLogical(joinedZ.document,{type:"disconnect-schematic-pin",ref:addedRef,pin:"1"}),/zones/);
   assert.throws(()=>editLogical(joinedZ.document,{type:"remove-net",name:"INPUT"}),/zones/);
   const renamedZ=editLogical(silkEdited,{type:"rename-net",name:"INPUT",newName:"POWER"});
   assert.equal(renamedZ.document.project.zones[0].net,"POWER");
   assert.equal(renamedZ.document.project.routes[0].net,"POWER");
   assert.deepEqual(renamedZ.document.project.silkscreen,silkEdited.project.silkscreen);
   assert.deepEqual(editLogical(renamedZ.document,{type:"rename-net",name:"POWER",newName:"INPUT"}).document,silkEdited);
   // An independent unzoned net may be disconnected or deleted; merging it
   // explicitly into a zoned net preserves the existing copper owner.
   const separateZ=editLogical(addedZ.document,{type:"connect-pins",from:pin(addedRef,"1"),to:pin(addedRef,"2")});
   const separateName=separateZ.document.project.nets.find(n=>n.pins.some(p=>p.ref===addedRef)).name;
   const detachedZ=editLogical(separateZ.document,{type:"disconnect-schematic-pin",ref:addedRef,pin:"1"});
   assert.equal(detachedZ.document.project.nets.find(n=>n.name===separateName).pins.length,1);
   const deletedZ=editLogical(detachedZ.document,{type:"remove-net",name:separateName});
   assert.deepEqual(editLogical(deletedZ.document,{type:"remove-component",ref:addedRef}).document,silkEdited);
   const mergedZ=editLogical(separateZ.document,{type:"merge-net",name:"INPUT",target:separateName});
   assert.equal(mergedZ.document.project.zones[0].net,separateName);
   assert.equal(mergedZ.document.project.routes[0].net,separateName);
   assert.deepEqual(mergedZ.document.project.silkscreen,silkEdited.project.silkscreen);
   assert.equal(mergedZ.report.board,null);
   assert.equal(JSON.stringify(silkEdited),beforeSilk);
   const zoneChanged=editMixedZonedSilkEditorDocument(base,silkEdited,{...zoneEdit,type:"update-zone",id:"Z1",clearance:.25},silkOptions);
   assert.deepEqual(zoneChanged.document.project.silkscreen,silkZone.project.silkscreen);
   const noZone=editMixedZonedSilkEditorDocument(base,silkEdited,{type:"remove-zone",id:"Z1"},silkOptions);
   assert.equal(noZone.report.board,null);
   for(const id of ["S1","S2"])
     silkEdited=editMixedZonedSilkEditorDocument(base,silkEdited,{type:"remove-silk-line",id},silkOptions).document;
   assert.deepEqual(silkEdited,zoned.document);
   const silkSnapshot=JSON.stringify(silkZone);
   const combinedInput=commonZoneSilkInput(base,silkZone,fillOptions);
   assert.deepEqual(combinedInput.document,silkZone);
   assert.deepEqual(combinedInput.silkStrokes,{top:1,bottom:1});
   assert.deepEqual(combinedInput.report.preview,zoneInput.report.preview);
   assert.equal(JSON.stringify(silkZone),silkSnapshot);
   assert.throws(()=>commonZoneSilkInput(base,silkZone,{fourLayer:true}));
   assert.throws(()=>commonZoneSilkInput(base,silkZone,{...fillOptions,localEvidence:true}));
   for(const mutate of [d=>d.project.silkscreen[0].layer="inner1",
     d=>d.project.silkscreen[0].to.x=100,d=>d.project.silkscreen[0].extra=true,
     d=>d.project.silkscreen[1].id="S1"]){
     const bad=structuredClone(silkZone);mutate(bad);
     assert.throws(()=>commonZoneSilkInput(base,bad,fillOptions));
   }
   const silkZonePath=join(root,label+"-zoned-silk.json"),silkZoneZip=join(root,label+"-zoned-silk.zip");
   writeFileSync(silkZonePath,silkSnapshot);
   assert.throws(()=>reviewCommonZones(silkZonePath,silkZoneZip,{...fillOptions,includeSilk:true}));
   assert.throws(()=>reviewCommonZones(silkZonePath,silkZoneZip,{...fillOptions,includeGerbers:true,partsReview:true}));
   assert.throws(()=>reviewCommonZones(silkZonePath,silkZoneZip,{...fillOptions,includeSilk:true,includeGerbers:true,partsReview:true,localEvidence:true}));
   assert.equal(existsSync(silkZoneZip),false);
   // Explicit preview-only scope retains both artwork faces while independently refilling copper.
   const silkFillZip=join(root,label+"-zoned-silk-fill.zip");
   const silkFillOptions={...fillOptions,includeSilk:true,silkPreview:true};
   for(const bad of [{includeSilk:false},{mixedSides:false},{fourLayer:false},
     {includeGerbers:true},{partsReview:true},{localEvidence:true},{silkPreview:"true"}]){
     assert.throws(()=>reviewCommonZones(silkZonePath,silkFillZip,{...silkFillOptions,...bad}));
     assert.equal(existsSync(silkFillZip),false);
   }
   const silkFill=reviewCommonZones(silkZonePath,silkFillZip,silkFillOptions);
   const silkFillEntries=unzipSync(readFileSync(silkFillZip));
   assert.equal(silkFill.format,"pcbwb-common-mixed-four-layer-zoned-silk-fill-review");
   assert.equal(silkFill.scope,"filled-board-silk-preview-only");
   assert.equal(silkFill.silkQualified,false);
   assert.equal(silkFill.gerberVerified,false);
   assert.equal(silkFill.orderReady,false);
   assert.equal(Object.keys(silkFillEntries).length,7);
   assert.deepEqual(JSON.parse(Buffer.from(silkFillEntries["design.json"]).toString()),silkZone);
   const silkPreviewArgs=["-m","scripts.common_zone_preview",silkFillZip,"--four-layer","--mixed-sides"];
   assert.throws(()=>execFileSync("python3",silkPreviewArgs,{stdio:["ignore","pipe","pipe"]}));
   const silkPreview=JSON.parse(execFileSync("python3",[...silkPreviewArgs,"--silk-preview"],{encoding:"utf8"}));
   assert.equal(silkPreview.format,"pcbwb-common-mixed-four-layer-zoned-silk-preview");
   assert.equal(silkPreview.orderReady,false);
   assert.equal(silkPreview.designSha256,silkFill.files["design.json"].sha256);
   assert.equal(silkPreview.filledBoardSha256,silkFill.files["reference.kicad_pcb"].sha256);
   assert.equal(silkPreview.zones.length,1);
   assert.equal(silkPreview.zones[0].layer,inner);
   assert.equal(silkPreview.zones[0].contours.length,silkFill.zoneParity[0].filledPolygons);
   assert.throws(()=>execFileSync("python3",["-m","scripts.common_zone_preview",zoneZip,"--four-layer","--mixed-sides","--silk-preview"],{stdio:["ignore","pipe","pipe"]}));
   const badSilkFill=join(root,label+"-tampered-zoned-silk-fill.zip");
   const badSilkManifest={...silkFill,silkQualified:true};
   writeFileSync(badSilkFill,zipSync({...silkFillEntries,"review-manifest.json":new TextEncoder().encode(JSON.stringify(badSilkManifest))}));
   assert.throws(()=>execFileSync("python3",["-m","scripts.common_zone_preview",badSilkFill,"--four-layer","--mixed-sides","--silk-preview"],{stdio:["ignore","pipe","pipe"]}));
   assert.equal(readFileSync(silkZonePath,"utf8"),silkSnapshot);
   const combined=reviewCommonZones(silkZonePath,silkZoneZip,{...fillOptions,includeGerbers:true,includeSilk:true});
   const combinedEntries=unzipSync(readFileSync(silkZoneZip));
   assert.equal(combined.format,"pcbwb-common-mixed-four-layer-zoned-silk-review");
   assert.equal(combined.scope,"filled-board-silk-plot-review-only");
   assert.equal(combined.copperLayers,4);assert.equal(combined.silkQualified,false);
   assert.equal(combined.gerberVerified,true);assert.equal(combined.orderReady,false);
   assert.equal(combined.drc.unconnected,0);
   assert.equal(combined.plotEvidence.gerber.backPasteGeometry.padFlashes,2);
   assert.equal(Object.keys(combined.files).filter(p=>p.startsWith("plots/")).length,10);
   assert.equal(Object.keys(combinedEntries).length,19);
   for(const side of ["Top","Bot"]){
     const audit=combined.plotEvidence.silkscreenParity[side];
     assert.equal(audit.side,side);assert.equal(audit.strokes,1);
     assert.equal(audit.silkQualified,false);assert.equal(audit.orderReady,false);
     assert.equal(audit.sha256,combined.files[audit.file].sha256);
   }
   for(const [name,info] of Object.entries(combined.files)){
     assert.equal(combinedEntries[name].length,info.bytes);
     assert.equal(createHash("sha256").update(combinedEntries[name]).digest("hex"),info.sha256);
   }
   assert.deepEqual(JSON.parse(Buffer.from(combinedEntries["design.json"]).toString()),silkZone);
   assert.equal(readFileSync(silkZonePath,"utf8"),silkSnapshot);
   assert.equal(JSON.stringify(source),snapshot);
   // Separate scope: both-face footprint anchors, never JLCPCB centroids/rotations.
   const partsZoneZip=join(root,label+"-zoned-silk-parts.zip");
   const partsZone=reviewCommonZones(silkZonePath,partsZoneZip,{...fillOptions,includeGerbers:true,includeSilk:true,partsReview:true});
   const partsZoneEntries=unzipSync(readFileSync(partsZoneZip));
   assert.equal(partsZone.format,"pcbwb-common-mixed-four-layer-zoned-silk-parts-review");
   assert.equal(partsZone.scope,"filled-board-silk-plot-anchor-review-only");
   assert.equal(Object.keys(partsZoneEntries).length,22);
   assert.equal(partsZone.drc.unconnected,0);
   assert.equal(partsZone.gerberVerified,true);
   assert.equal(partsZone.silkQualified,false);
   const az=partsZone.assemblyReview;
   assert.equal(az.scope,"model-datum-only-not-jlcpcb-cpl");
   assert.equal(az.count,silkZone.project.components.length);
   assert.equal(az.revisionSha256,partsZone.files["design.json"].sha256);
   assert.equal(az.boardSha256,partsZone.files["reference.kicad_pcb"].sha256);
   assert.equal(az.boardSha256,partsZone.plotEvidence.filledBoardSha256);
   const anchorZone=JSON.parse(Buffer.from(partsZoneEntries["REVIEW_ONLY-anchor-audit.json"]).toString());
   assert.equal(anchorZone.boardSha256,az.boardSha256);
   assert.equal(anchorZone.reviewPartsSha256,partsZone.files["REVIEW_ONLY-parts.csv"].sha256);
   assert.equal(anchorZone.placementSha256,partsZone.files["REVIEW_ONLY-placement.csv"].sha256);
   for(const a of [az,anchorZone]){
     assert.equal(a.anchorParity,true);assert.equal(a.modelAngleParity,true);
     for(const flag of ["centroidVerified","rotationVerified","assemblyVerified","orderReady"])assert.equal(a[flag],false);
   }
   for(const c of silkZone.project.components){
     const p=anchorZone.placements.find(p=>p.ref===c.ref);
     assert.ok(p);
     assert.equal(p.side,c.pcb.side==="bottom"?"Bottom":"Top");
     assert.equal(p.modelRotationDeg,c.pcb.rotation);
     assert.equal(p.modelXmm,c.pcb.x);assert.equal(p.modelYmm,c.pcb.y);
   }
   for(const [name,info] of Object.entries(partsZone.files)){
     assert.equal(partsZoneEntries[name].length,info.bytes);
     assert.equal(createHash("sha256").update(partsZoneEntries[name]).digest("hex"),info.sha256);
   }
   assert.deepEqual(JSON.parse(Buffer.from(partsZoneEntries["design.json"]).toString()),silkZone);
   assert.equal(readFileSync(silkZonePath,"utf8"),silkSnapshot);
   assert.throws(()=>execFileSync("python3",["-m","scripts.common_zone_preview",partsZoneZip,"--four-layer","--mixed-sides","--silk-preview"],{stdio:["ignore","pipe","pipe"]}));
   {
   // Explicit mixed-side correction scope; offsets below are synthetic tests only.
   const correctionArgs=["-m","scripts.common_artwork_assembly_candidate",partsZoneZip];
   const runCorrection=(args)=>JSON.parse(execFileSync("python3",[...correctionArgs,"--mixed-sides",...args],{encoding:"utf8",timeout:120000}));
   assert.throws(()=>execFileSync("python3",correctionArgs,{stdio:["ignore","pipe","pipe"]}));
   assert.throws(()=>execFileSync("python3",["-m","scripts.common_artwork_assembly_candidate",silkZoneZip,"--mixed-sides"],{stdio:["ignore","pipe","pipe"]}));
   const template=runCorrection([]);
   const browserPartsForCorrection=await hostedCommonMixedFourZonedSilkPartsSummary(readFileSync(partsZoneZip),new TextEncoder().encode(JSON.stringify({document:silkZone,localEvidence:false})));
   assert.deepEqual(browserPartsForCorrection.correctionTemplate,template);
   assert.equal(template.reviewManifestSha256,createHash("sha256").update(partsZoneEntries["review-manifest.json"]).digest("hex"));
   assert.equal(template.placements.length,az.count);
   assert.ok(template.placements.some(p=>p.side==="Bottom"));
   assert.ok(template.placements.some(p=>p.side==="Top"));
   for(const p of template.placements){
     for(const key of ["offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"])assert.equal(p[key],null);
   }
   const correctionPath=join(root,label+"-mixed-zone-corrections.json");
   const tableZip=join(root,label+"-mixed-zone-corrected-review.zip");
   writeFileSync(correctionPath,JSON.stringify(template));
   assert.throws(()=>execFileSync("python3",[...correctionArgs,"--mixed-sides","--corrections",correctionPath],{stdio:["ignore","pipe","pipe"]}));
   for(const p of template.placements)Object.assign(p,{offsetXmm:0.25,offsetYmm:0.5,angleOffsetDeg:15,datumSource:"synthetic test datum",orientationSource:"synthetic test orientation"});
   writeFileSync(correctionPath,JSON.stringify(template));
   const correctionReport=runCorrection(["--corrections",correctionPath,"--verify-origin","--jlcpcb-review-zip",tableZip]);
   assert.equal(correctionReport.mixedSides,true);
   assert.equal(correctionReport.freshIndependentPosAudit,true);
   assert.equal(correctionReport.gerberOutlineFrame.posAndGerberOutlineFrameVerified,true);
   for(const p of correctionReport.placements){
     const a=anchorZone.placements.find(x=>x.ref===p.ref);
     const dx=p.side==="Bottom"?-0.25:0.25,dy=0.5;
     const [rx,ry]=[[dx,dy],[-dy,dx],[-dx,-dy],[dy,-dx]][a.modelRotationDeg/90];
     assert.equal(p.side,a.side);
     assert.ok(Math.abs(p.candidateXmm-a.kiCadXmm-rx)<1e-6);
     assert.ok(Math.abs(p.candidateYmm-a.kiCadYmm-ry)<1e-6);
     assert.equal(p.candidateRotationDeg,(a.modelRotationDeg+15)%360);
   }
   // Hosted correction uses the exact cached archive, not a regenerated board.
   const hostedTable=execFileSync("python3",["-c",`import hashlib, json, sys
from pathlib import Path
from scripts.hosted_common_correction import CorrectionSession
archive = Path(sys.argv[1]).read_bytes()
source = json.dumps({"bundleSha256": hashlib.sha256(archive).hexdigest(),
                     "corrections": json.loads(Path(sys.argv[2]).read_text())}).encode()
slot = CorrectionSession()
slot.remember(archive, mixed_sides=True)
try:
    slot.submit(source)
except ValueError:
    pass
else:
    raise AssertionError("Legacy correction accepted mixed scope")
sys.stdout.buffer.write(slot.submit(source, mixed_sides=True))
`,partsZoneZip,correctionPath],{timeout:120000,maxBuffer:8*1024*1024});
   const combinedSource=Buffer.from(JSON.stringify({bundleSha256:createHash("sha256").update(readFileSync(partsZoneZip)).digest("hex"),corrections:JSON.parse(readFileSync(correctionPath,"utf8"))}));
   const hostedCombined=execFileSync("python3",["-c",`import sys
from pathlib import Path
from scripts.hosted_common_correction import CorrectionSession
archive = Path(sys.argv[1]).read_bytes()
slot = CorrectionSession()
slot.remember(archive, mixed_sides=True)
sys.stdout.buffer.write(slot.submit(sys.stdin.buffer.read(), mixed_sides=True, combined=True))
`,partsZoneZip],{input:combinedSource,timeout:120000,maxBuffer:32*1024*1024});
   const zonedCombinedEntries=unzipSync(hostedCombined);
   const zonedCombinedManifest=JSON.parse(Buffer.from(zonedCombinedEntries["combined-manifest.json"]).toString());
   assert.equal(zonedCombinedManifest.format,"pcbwb-mixed-zoned-combined-review");
   for(const flag of ["orderReady","assemblyVerified","manufacturingQualified","freshIndependentDrc","freshGerberAudit"])
     assert.equal(zonedCombinedManifest[flag],false);
   assert.equal(zonedCombinedManifest.partsBundleSha256,createHash("sha256").update(readFileSync(partsZoneZip)).digest("hex"));
   const originalEntries=unzipSync(readFileSync(partsZoneZip));
   for(const name of Object.keys(originalEntries))assert.deepEqual(zonedCombinedEntries["fabrication/"+name],originalEntries[name]);
   for(const name of ["REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv"])
     assert.deepEqual(zonedCombinedEntries["assembly/"+name],unzipSync(hostedTable)[name]);
   assert.equal(Object.keys(zonedCombinedManifest.files).length,Object.keys(zonedCombinedEntries).length-1);
   for(const [name,entry] of Object.entries(zonedCombinedManifest.files)){
     assert.equal(entry.bytes,zonedCombinedEntries[name].length);
     assert.equal(entry.sha256,createHash("sha256").update(zonedCombinedEntries[name]).digest("hex"));
   }
   const hostedTableEntries=unzipSync(hostedTable);
   const snapshot=browserPartsForCorrection.correctionSnapshot;
   const combinedCache={snapshot,bundleSha256:createHash("sha256").update(readFileSync(partsZoneZip)).digest("hex")};
   assert.deepEqual(await hostedCommonMixedZonedCombinedSummary(hostedCombined,combinedSource,combinedCache),{count:template.placements.length,orderReady:false});
   await assert.rejects(()=>hostedCommonMixedZonedCombinedSummary(hostedCombined,Buffer.concat([combinedSource,Buffer.from(" ")]),combinedCache));
   await assert.rejects(()=>hostedCommonMixedZonedCombinedSummary(hostedCombined,combinedSource,{...combinedCache,snapshot:{...snapshot,reviewManifestSha256:"0".repeat(64)}}));
   for(const name of ["fabrication/design.json","assembly/REVIEW_ONLY-JLCPCB-CPL.csv"]){
     const changedEntries=unzipSync(hostedCombined),outer=JSON.parse(Buffer.from(changedEntries["combined-manifest.json"]).toString());
     changedEntries[name]=Buffer.concat([changedEntries[name],Buffer.from(" ")]);
     outer.files[name]={bytes:changedEntries[name].length,sha256:createHash("sha256").update(changedEntries[name]).digest("hex")};
     changedEntries["combined-manifest.json"]=Buffer.from(JSON.stringify(outer));
     await assert.rejects(()=>hostedCommonMixedZonedCombinedSummary(zipSync(changedEntries),combinedSource,combinedCache));
   }
   for(const mutate of [
     m=>{m.files["fabrication/design.json"].sha256="g".repeat(64);},
     m=>{m.files["fabrication/design.json"].bytes=String(m.files["fabrication/design.json"].bytes);},
     m=>{m.files["fabrication/design.json"].unexpected=true;},
     m=>{m.files["fabrication/other.json"]=m.files["fabrication/design.json"];delete m.files["fabrication/design.json"];}
   ]){
     const entries=unzipSync(hostedCombined),outer=JSON.parse(Buffer.from(entries["combined-manifest.json"]).toString());
     mutate(outer);
     entries["combined-manifest.json"]=Buffer.from(JSON.stringify(outer));
     await assert.rejects(()=>hostedCommonMixedZonedCombinedSummary(zipSync(entries),combinedSource,combinedCache));
   }
   const extraEntries=unzipSync(hostedCombined);extraEntries["fabrication/extra.txt"]=Buffer.from("unexpected");
   await assert.rejects(()=>hostedCommonMixedZonedCombinedSummary(zipSync(extraEntries),combinedSource,combinedCache));
   for(const mutate of [
     e=>{e["fabrication/plots/reference-extra.gbr"]=e["fabrication/design.json"];delete e["fabrication/design.json"];},
     e=>{e["fabrication/design.json"]=new Uint8Array(0);},
     e=>{e["fabrication/plots/../escape"]=e["fabrication/design.json"];delete e["fabrication/design.json"];}
   ]){
     const entries=unzipSync(hostedCombined);
     mutate(entries);
     const outer=JSON.parse(Buffer.from(entries["combined-manifest.json"]).toString());
     outer.files=Object.fromEntries(Object.entries(entries).filter(([n])=>n!=="combined-manifest.json").map(([n,b])=>[n,{bytes:b.length,sha256:createHash("sha256").update(b).digest("hex")}]));
     entries["combined-manifest.json"]=Buffer.from(JSON.stringify(outer));
     await assert.rejects(()=>hostedCommonMixedZonedCombinedSummary(zipSync(entries),combinedSource,combinedCache));
   }
   assert.deepEqual(await hostedCommonMixedZonedSilkCorrectionSummary(hostedTable,template,snapshot),{count:template.placements.length,orderReady:false});
   await assert.rejects(()=>hostedCommonCorrectionSummary(hostedTable,template,snapshot));
   await assert.rejects(()=>hostedCommonMixedZonedSilkCorrectionSummary(hostedTable,template,{...snapshot,mixedSides:false}));
   const invalid=structuredClone(template);invalid.placements[0].offsetXmm=null;
   await assert.rejects(()=>hostedCommonMixedZonedSilkCorrectionSummary(hostedTable,invalid,snapshot));
   const tampered=unzipSync(hostedTable),report=JSON.parse(new TextDecoder().decode(tampered["correction-review.json"]));
   const bottom=report.placements.find(p=>p.side==="Bottom");
   bottom.candidateXmm+=0.25;
   const manifest=JSON.parse(new TextDecoder().decode(tampered["review-manifest.json"]));
   const changed=new TextEncoder().encode(JSON.stringify(report));
   tampered["correction-review.json"]=changed;
   manifest.files["correction-review.json"]={bytes:changed.length,sha256:createHash("sha256").update(changed).digest("hex")};
   tampered["review-manifest.json"]=new TextEncoder().encode(JSON.stringify(manifest));
   await assert.rejects(()=>hostedCommonMixedZonedSilkCorrectionSummary(zipSync(tampered),template,snapshot));
   const tableEntries=unzipSync(readFileSync(tableZip));
   assert.deepEqual(Object.keys(hostedTableEntries).sort(),Object.keys(tableEntries).sort());
   for(const name of ["REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv"])
     assert.deepEqual(hostedTableEntries[name],tableEntries[name]);
   const hostedTableManifest=JSON.parse(Buffer.from(hostedTableEntries["review-manifest.json"]).toString());
   assert.equal(hostedTableManifest.mixedSides,true);
   assert.equal(hostedTableManifest.reviewManifestSha256,template.reviewManifestSha256);
   assert.equal(hostedTableManifest.orderReady,false);
   assert.equal(Object.keys(tableEntries).length,5);
   const tableManifest=JSON.parse(Buffer.from(tableEntries["review-manifest.json"]).toString());
   assert.equal(tableManifest.mixedSides,true);
   const cplText=Buffer.from(tableEntries["REVIEW_ONLY-JLCPCB-CPL.csv"]).toString();
   assert.ok(cplText.startsWith("Designator,Mid X,Mid Y,Layer,Rotation"));
   for(const p of correctionReport.placements)assert.ok(cplText.includes(p.ref+","+p.candidateXmm.toFixed(6)+","+p.candidateYmm.toFixed(6)+","+p.side+","+p.candidateRotationDeg.toFixed(6)));
   for(const flags of [correctionReport,tableManifest])for(const k of ["centroidVerified","rotationVerified","assemblyVerified","orderReady"])assert.equal(flags[k],false);
   const wrong=structuredClone(template);wrong.placements[0].side=wrong.placements[0].side==="Top"?"Bottom":"Top";
   writeFileSync(correctionPath,JSON.stringify(wrong));
   assert.throws(()=>execFileSync("python3",[...correctionArgs,"--mixed-sides","--corrections",correctionPath],{stdio:["ignore","pipe","pipe"]}));
   assert.equal(readFileSync(silkZonePath,"utf8"),silkSnapshot);
   }
   const silkRequest=JSON.stringify({document:silkZone,localEvidence:false});
   const servedParts=execFileSync("python3",["-c",`import sys
from scripts.manufacturing_server import common_mixed_four_zoned_silk_parts_review
sys.stdout.buffer.write(common_mixed_four_zoned_silk_parts_review(sys.stdin.buffer.read()))
`],{input:silkRequest,timeout:240000,maxBuffer:32*1024*1024});
   const servedPartsEntries=unzipSync(servedParts);
   const servedPartsManifest=JSON.parse(Buffer.from(servedPartsEntries["review-manifest.json"]).toString());
   assert.equal(servedPartsManifest.format,partsZone.format);
   assert.equal(servedPartsManifest.scope,partsZone.scope);
   assert.equal(Object.keys(servedPartsEntries).length,22);
   assert.deepEqual(JSON.parse(Buffer.from(servedPartsEntries["design.json"]).toString()),silkZone);
   for(const [name,info] of Object.entries(servedPartsManifest.files)){
     assert.equal(servedPartsEntries[name].length,info.bytes);
     assert.equal(createHash("sha256").update(servedPartsEntries[name]).digest("hex"),info.sha256);
   }
   const servedAnchor=JSON.parse(Buffer.from(servedPartsEntries["REVIEW_ONLY-anchor-audit.json"]).toString());
   assert.deepEqual(servedAnchor.placements,anchorZone.placements);
   assert.equal(servedAnchor.boardSha256,servedPartsManifest.files["reference.kicad_pcb"].sha256);
   for(const flag of ["centroidVerified","rotationVerified","assemblyVerified","orderReady"])assert.equal(servedAnchor[flag],false);
   assert.equal(servedPartsManifest.orderReady,false);
   {
   const requestBytes=new TextEncoder().encode(silkRequest);
   const browserParts=await hostedCommonMixedFourZonedSilkPartsSummary(servedParts,requestBytes);
   assert.equal(browserParts.partCount,silkZone.project.components.length);
   await assert.rejects(()=>hostedCommonMixedFourZonedSilkPlotSummary(servedParts,requestBytes));
   await assert.rejects(()=>hostedCommonZonedSilkPlotSummary(servedParts,requestBytes,{fourLayer:true}));
   const wrongRequest=new TextEncoder().encode(JSON.stringify({document:silkZone,localEvidence:true}));
   await assert.rejects(()=>hostedCommonMixedFourZonedSilkPartsSummary(servedParts,wrongRequest));
   const tamperParts=async (change)=>{
     const entries=unzipSync(servedParts),m=structuredClone(servedPartsManifest),a=structuredClone(servedAnchor);
     change(m,a,entries);
     const bytes=new TextEncoder().encode(JSON.stringify(a));
     entries["REVIEW_ONLY-anchor-audit.json"]=bytes;
     m.files["REVIEW_ONLY-anchor-audit.json"]={bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};
     entries["review-manifest.json"]=new TextEncoder().encode(JSON.stringify(m));
     await assert.rejects(()=>hostedCommonMixedFourZonedSilkPartsSummary(zipSync(entries),requestBytes));
   };
   await tamperParts(m=>{m.assemblyReview.boardSha256="0".repeat(64)});
   await tamperParts(m=>{m.assemblyReview.sourceAuthenticityVerified=true});
   await tamperParts((m,a)=>{a.placements[0].side=a.placements[0].side==="Top"?"Bottom":"Top"});
   await tamperParts((m,a)=>{a.placements[0].kiCadXmm+=1});
   await tamperParts((m,a)=>{a.centroidVerified=true});
   await tamperParts((m,a,entries)=>{
     const name="REVIEW_ONLY-placement.csv",text=new TextDecoder().decode(entries[name]);
     const altered=text.replace(/,"(?:Top|Bottom)"\r\n/,match=>match.includes("Top")?',"Bottom"\r\n':',"Top"\r\n');
     assert.notEqual(altered,text);
     entries[name]=new TextEncoder().encode(altered);
     const hash=createHash("sha256").update(entries[name]).digest("hex");
     m.files[name]={bytes:entries[name].length,sha256:hash};a.placementSha256=hash;
   });
   }
   assert.equal(JSON.stringify(silkZone),silkSnapshot);

   const hostedSilkPreview=JSON.parse(execFileSync("python3",["-c",`import sys
from scripts.manufacturing_server import common_mixed_four_zoned_silk_preview
sys.stdout.buffer.write(common_mixed_four_zoned_silk_preview(sys.stdin.buffer.read()))
`],{input:silkRequest,encoding:"utf8",timeout:240000,maxBuffer:8*1024*1024}));
   assert.equal(hostedSilkPreview.format,silkPreview.format);
   assert.equal(hostedSilkPreview.requestSha256,createHash("sha256").update(silkRequest).digest("hex"));
   assert.equal(hostedSilkPreview.localEvidence,false);
   assert.equal(hostedSilkPreview.orderReady,false);
   assert.equal(hostedSilkPreview.zones.length,1);
   assert.equal(hostedSilkPreview.zones[0].layer,inner);
   assert.equal(hostedSilkPreview.zones[0].contours.length,silkPreview.zones[0].contours.length);
   const servedSilk=execFileSync("python3",["-c",`import sys
from scripts.manufacturing_server import common_mixed_four_zoned_silk_plots
sys.stdout.buffer.write(common_mixed_four_zoned_silk_plots(sys.stdin.buffer.read()))
`],{input:silkRequest,timeout:240000,maxBuffer:32*1024*1024});
   const requestBytes=new TextEncoder().encode(silkRequest),servedBytes=new Uint8Array(servedSilk);
   const combinedSummary=await hostedCommonMixedFourZonedSilkPlotSummary(servedBytes,requestBytes);
   assert.equal(combinedSummary.zoneCount,1);
   assert.equal(combinedSummary.localEvidence,false);
   assert.deepEqual(combinedSummary.silkStrokes,{top:1,bottom:1});
   await assert.rejects(()=>hostedCommonMixedFourZonePlotSummary(servedBytes,requestBytes));
   await assert.rejects(()=>hostedCommonZonedSilkPlotSummary(servedBytes,requestBytes,{fourLayer:true}));
   await assert.rejects(()=>hostedCommonMixedFourZonedSilkPlotSummary(servedBytes,
     new TextEncoder().encode(JSON.stringify({document:silkZone,localEvidence:true}))));
   const servedEntries=unzipSync(servedBytes);
   const servedManifest=JSON.parse(Buffer.from(servedEntries["review-manifest.json"]).toString());
   const silkFile=servedManifest.plotEvidence.silkscreenParity.Bot.file;
   await assert.rejects(()=>hostedCommonMixedFourZonedSilkPlotSummary(
     zipSync({...servedEntries,[silkFile]:new TextEncoder().encode("tampered")}),requestBytes));
   assert.equal(JSON.stringify(silkZone),silkSnapshot);
   console.log("Mixed "+label+" combined filled copper and dual-side legend review passed");
   // The mixed preview must explicitly admit the distinct fill manifest.
   const previewArgs=["-m","scripts.common_zone_preview",zoneZip,"--four-layer"];
   assert.throws(()=>execFileSync("python3",previewArgs,{stdio:["ignore","pipe","pipe"]}));
   const zonePreview=JSON.parse(execFileSync("python3",[...previewArgs,"--mixed-sides"],{encoding:"utf8"}));
   assert.equal(zonePreview.format,"pcbwb-common-mixed-four-layer-zone-preview");
   assert.equal(zonePreview.orderReady,false);
   assert.equal(zonePreview.zones.length,1);
   assert.equal(zonePreview.zones[0].layer,inner);
   assert.equal(zonePreview.zones[0].net,"INPUT");
   assert.equal(zonePreview.zones[0].contours.length,filled.zoneParity[0].filledPolygons);
   const zoneRequest=JSON.stringify({document:zoned.document,localEvidence:false});
   const hostedZone=JSON.parse(execFileSync("python3",["-c",`import sys
from scripts.manufacturing_server import common_mixed_four_zone_preview
sys.stdout.buffer.write(common_mixed_four_zone_preview(sys.stdin.buffer.read()))
`],{input:zoneRequest,encoding:"utf8",timeout:240000,maxBuffer:8*1024*1024}));
   assert.equal(hostedZone.format,zonePreview.format);
   assert.equal(hostedZone.requestSha256,createHash("sha256").update(zoneRequest).digest("hex"));
   assert.equal(hostedZone.localEvidence,false);
   assert.equal(hostedZone.orderReady,false);
   assert.equal(hostedZone.zones[0].contours.length,zonePreview.zones[0].contours.length);
   assert.equal(hostedZone.zones[0].layer,inner);
   const hostedPlotBytes=execFileSync("python3",["-c",`import sys
from scripts.manufacturing_server import common_mixed_four_zone_plots
sys.stdout.buffer.write(common_mixed_four_zone_plots(sys.stdin.buffer.read()))
`],{input:zoneRequest,timeout:240000,maxBuffer:32*1024*1024});
   const hostedPlots=unzipSync(hostedPlotBytes);
   const hostedManifest=JSON.parse(Buffer.from(hostedPlots["review-manifest.json"]).toString());
   assert.equal(hostedManifest.format,plotted.format);
   assert.equal(hostedManifest.scope,"filled-board-plot-review-only");
   assert.equal(hostedManifest.orderReady,false);
   assert.equal(hostedManifest.gerberVerified,true);
   assert.equal(hostedManifest.plotEvidence.gerber.backPasteGeometry.padFlashes,2);
   assert.equal(Object.keys(hostedManifest.files).filter(p=>p.startsWith("plots/")).length,10);
   assert.deepEqual(JSON.parse(Buffer.from(hostedPlots["design.json"]).toString()),zoned.document);
   for(const [name,info] of Object.entries(hostedManifest.files))
     assert.equal(createHash("sha256").update(hostedPlots[name]).digest("hex"),info.sha256);

   const zonedRequestBytes=new TextEncoder().encode(zoneRequest);
   const zonedSummary=await hostedCommonMixedFourZonePlotSummary(new Uint8Array(hostedPlotBytes),zonedRequestBytes);
   assert.equal(zonedSummary.zoneCount,1);
   assert.equal(zonedSummary.localEvidence,false);
   await assert.rejects(()=>hostedCommonZonePlotSummary(new Uint8Array(hostedPlotBytes),zonedRequestBytes,{fourLayer:true}));
   await assert.rejects(()=>hostedCommonMixedFourZonePlotSummary(new Uint8Array(hostedPlotBytes),
     new TextEncoder().encode(JSON.stringify({document:updated.document,localEvidence:false}))));
   await assert.rejects(()=>hostedCommonMixedFourZonePlotSummary(new Uint8Array(hostedPlotBytes),
     new TextEncoder().encode(JSON.stringify({document:zoned.document,localEvidence:true}))));
   const backName="plots/"+hostedManifest.plotEvidence.gerber.backPasteGeometry.file;
   const corrupt=hostedPlots[backName].slice();corrupt[0]^=1;
   await assert.rejects(()=>hostedCommonMixedFourZonePlotSummary(zipSync({...hostedPlots,[backName]:corrupt}),zonedRequestBytes));
   const badSide=structuredClone(hostedManifest);badSide.plotEvidence.gerber.backPasteGeometry.side="Top";
   const badManifest=new TextEncoder().encode(JSON.stringify(badSide));
   await assert.rejects(()=>hostedCommonMixedFourZonePlotSummary(zipSync({...hostedPlots,"review-manifest.json":badManifest}),zonedRequestBytes));
   assert.equal(readFileSync(zonePath,"utf8"),JSON.stringify(zoned.document));
   const input=join(root,label+".json"),output=join(root,label),rejected=join(root,label+"-rejected");
   writeFileSync(input,snapshot);
   const run=(dest,...flags)=>execFileSync(process.execPath,["scripts/detached-mixed-four-layer-review.mjs",input,dest,...flags],
     {encoding:"utf8",timeout:120000,stdio:["ignore","pipe","pipe"]});
   const manifest=JSON.parse(run(output,"--common-frozen"));
   assert.equal(manifest.format,"pcbwb-common-mixed-four-layer-fabrication-review");
   assert.deepEqual(manifest,read(join(output,"review-manifest.json")));
   assert.deepEqual(read(join(output,"design.json")),source);
   assert.deepEqual(read(join(output,"catalog.json")),base);
   assert.equal(readFileSync(join(output,"reference.kicad_pcb"),"utf8"),admitted.board);
   assert.deepEqual(manifest.netAudit,{nets:1,pads:4+thtCount,unassignedPads:2+thtCount,tracks:2,vias:1,
     serializedNetAssignmentsVerified:true,gerberNetAttributesVerified:false,orderReady:false});
   const identity=prepareCommonMixedReview(base,source,{includeRouteIdentity:true});
   const audit=(board,allowMixed=true)=>JSON.parse(execFileSync("python3",["-c",`import json,sys
from scripts.detached_net_audit import audit_detached_net_assignments
r=json.load(sys.stdin)
print(json.dumps(audit_detached_net_assignments(r["board"],r["model"],r["preview"],r["segmentNets"],allow_mixed=r["allowMixed"])))
`],{encoding:"utf8",stdio:["pipe","pipe","pipe"],timeout:60000,input:JSON.stringify({
     board,model:source.project,preview:identity.preview,segmentNets:identity.clearanceSegments.map(s=>s.net),allowMixed})}));
   assert.deepEqual(audit(admitted.board),manifest.netAudit);
   assert.throws(()=>audit(admitted.board,false));
   for(const changed of [
     admitted.board.replace(/(\(pad "1" thru_hole[^\n]*) \(net 1 "INPUT"\)/,"$1"),
     admitted.board.replace('(layers "*.Cu" "*.Mask")','(layers "F.Cu" "*.Mask")'),
     admitted.board.replace(/(\(segment [^\n]*?)\(net 1\)/,"$1(net 999)"),
     admitted.board.replace(/(\(via [^\n]*?)\(net 1\)/,"$1(net 999)")
   ]){
     assert.notEqual(changed,admitted.board);
     assert.throws(()=>audit(changed));
   }
   assert.equal(manifest.commonDocumentSha256,sha(join(output,"design.json")));
   assert.equal(manifest.catalogSha256,sha(join(output,"catalog.json")));
   assert.equal(manifest.orderReady,false);assert.equal(manifest.manufacturingQualified,false);
   assert.equal(manifest.drc.unconnected,0);
   assert.equal(manifest.drill.platedComponentHoles,2+thtCount);assert.equal(manifest.drill.platedViaHoles,1);
   assert.equal(manifest.gerber.frontPasteGeometry.padFlashes,0);
   assert.equal(manifest.gerber.backPasteGeometry.padFlashes,2);
   assert.deepEqual(Object.keys(manifest.gerber.layers).sort(),["B.Cu","F.Cu","In1.Cu","In2.Cu"]);
   assert.equal(Object.keys(manifest.files).filter(p=>p.startsWith("plots/")).length,10);
   for(const [file,info] of Object.entries(manifest.files)){
     assert.equal(readFileSync(join(output,file)).length,info.bytes);
     assert.equal(sha(join(output,file)),info.sha256);
   }
   // Explicit CLI parts review must audit the exact same board, not a second projection.
   const partsOutput=join(root,label+"-parts");
   const partsManifest=JSON.parse(run(partsOutput,"--common-frozen","--parts-review"));
   assert.equal(partsManifest.orderReady,false);
   assert.equal(partsManifest.manufacturingQualified,false);
   assert.deepEqual(partsManifest.netAudit,manifest.netAudit);
   assert.equal(partsManifest.files["reference.kicad_pcb"].sha256,manifest.files["reference.kicad_pcb"].sha256);
   assert.equal(partsManifest.files["design.json"].sha256,manifest.files["design.json"].sha256);
   assert.equal(Object.keys(partsManifest.files).length,Object.keys(manifest.files).length+3);
   const anchor=read(join(partsOutput,"REVIEW_ONLY-anchor-audit.json"));
   assert.equal(anchor.boardSha256,sha(join(partsOutput,"reference.kicad_pcb")));
   assert.equal(anchor.revisionSha256,sha(join(partsOutput,"design.json")));
   assert.equal(anchor.reviewPartsSha256,sha(join(partsOutput,"REVIEW_ONLY-parts.csv")));
   assert.equal(anchor.placementSha256,sha(join(partsOutput,"REVIEW_ONLY-placement.csv")));
   assert.equal(anchor.reviewPartsCount,source.project.components.length);
   assert.equal(anchor.anchorParity,true);assert.equal(anchor.modelAngleParity,true);
   for(const k of ["centroidVerified","rotationVerified","assemblyVerified","orderReady"])assert.equal(anchor[k],false);
   for(const c of source.project.components){
     const p=anchor.placements.find(p=>p.ref===c.ref);
     assert.ok(p);
     assert.equal(p.side,c.pcb.side==="bottom"?"Bottom":"Top");
     assert.equal(p.modelRotationDeg,c.pcb.rotation);
     assert.equal(p.modelXmm,c.pcb.x);assert.equal(p.modelYmm,c.pcb.y);
   }
   for(const [file,info] of Object.entries(partsManifest.files)){
     assert.equal(readFileSync(join(partsOutput,file)).length,info.bytes);
     assert.equal(sha(join(partsOutput,file)),info.sha256);
   }
   // Fresh mixed correction input and side-aware candidate. Values are
   // deliberately synthetic regression evidence, never real part qualification.
   const correctionCommand=["-m","scripts.common_mixed_four_assembly_candidate",input];
   const template=JSON.parse(execFileSync("python3",correctionCommand,{encoding:"utf8",timeout:240000}));
   assert.equal(template.format,"pcbwb-common-mixed-four-layer-correction-input");
   assert.equal(template.boardSha256,anchor.boardSha256);
   assert.equal(template.revisionSha256,anchor.revisionSha256);
   assert.equal(template.catalogSha256,partsManifest.catalogSha256);
   assert.equal(template.placements.length,source.project.components.length);
   const corrections=structuredClone(template);
   for(const p of corrections.placements){
     assert.equal(p.offsetXmm,null);assert.equal(p.orientationSource,null);
     Object.assign(p,{offsetXmm:.3,offsetYmm:.2,angleOffsetDeg:15,
       datumSource:"synthetic fixture offset only",orientationSource:"synthetic fixture angle only"});
   }
   const correctionPath=join(root,label+"-mixed-corrections.json");
   writeFileSync(correctionPath,JSON.stringify(corrections));
   const csvDirectory=join(root,label+"-mixed-jlcpcb-preview");
   const candidate=JSON.parse(execFileSync("python3",[...correctionCommand,"--corrections",correctionPath,
     "--jlcpcb-preview-dir",csvDirectory],
     {encoding:"utf8",timeout:240000}));
   assert.equal(candidate.format,"pcbwb-common-mixed-four-layer-correction-review");
   assert.equal(candidate.freshIndependentPosAudit,true);
   assert.equal(candidate.freshIndependentFabricationReview,true);
   assert.equal(candidate.boardSha256,anchor.boardSha256);
   for(const flag of ["centroidVerified","rotationVerified","assemblyVerified","orderReady",
     "sourceAuthenticated","stockVerified","factoryOriginVerified"])assert.equal(candidate[flag],false);
   for(const p of candidate.placements){
     const a=anchor.placements.find(q=>q.ref===p.ref);
     const x=a.side==="Bottom"?-.3:.3,y=.2;
     const [dx,dy]=[[x,y],[-y,x],[-x,-y],[y,-x]][a.modelRotationDeg/90];
     assert.equal(p.side,a.side);
     assert.ok(Math.abs(p.candidateXmm-a.kiCadXmm-dx)<1e-6);
     assert.ok(Math.abs(p.candidateYmm-a.kiCadYmm-dy)<1e-6);
     assert.equal(p.candidateRotationDeg,(a.modelRotationDeg+15)%360);
   }
   assert.equal(candidate.freshGerberOutlineAudit,true);
   assert.deepEqual(candidate.gerberOutlineFrame.modelCenterInPosAndGerberMm,[100,-100]);
   assert.equal(candidate.gerberOutlineFrame.posAndGerberOutlineFrameVerified,true);
   // Fresh KiCad exports can contain timestamps; geometry, not byte identity,
   // must agree across separate runs.
   assert.deepEqual(candidate.gerberOutlineFrame.outlineGeometry,partsManifest.gerber.outlineGeometry);
   assert.match(candidate.gerberOutlineFrame.sha256,/^[0-9a-f]{64}$/);
   const csvManifest=JSON.parse(readFileSync(join(csvDirectory,"preview-manifest.json"),"utf8"));
   assert.deepEqual(csvManifest,candidate.jlcpcbCsvPreview);
   assert.equal(csvManifest.format,"pcbwb-common-mixed-four-layer-jlcpcb-csv-preview");
   assert.equal(csvManifest.boardSha256,anchor.boardSha256);
   assert.equal(csvManifest.catalogSha256,partsManifest.catalogSha256);
   assert.equal(csvManifest.outlineSha256,candidate.gerberOutlineFrame.sha256);
   assert.equal(csvManifest.referenceCount,candidate.placements.length);
   for(const flag of ["centroidVerified","rotationVerified","assemblyVerified","orderReady",
     "sourceAuthenticated","stockVerified","factoryOriginVerified"])assert.equal(csvManifest[flag],false);
   assert.deepEqual(Object.keys(csvManifest.files).sort(),["REVIEW_ONLY-JLCPCB-BOM.csv",
     "REVIEW_ONLY-JLCPCB-CPL.csv","corrections-review.json"].sort());
   for(const [name,hash] of Object.entries(csvManifest.files))assert.equal(sha(join(csvDirectory,name)),hash);
   const tables=JSON.parse(execFileSync("python3",["-c",`import csv,json,sys,pathlib
root=pathlib.Path(sys.argv[1])
print(json.dumps([list(csv.DictReader((root/n).open(newline="",encoding="utf8"))) for n in ("REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv")]))`,csvDirectory],{encoding:"utf8"}));
   const [bomRows,cplRows]=tables;
   assert.equal(bomRows.length,candidate.placements.length);
   assert.equal(cplRows.length,candidate.placements.length);
   for(const p of candidate.placements){
     const b=bomRows.find(q=>q.Designator===p.ref), q=cplRows.find(q=>q.Designator===p.ref);
     assert.equal(b["LCSC Part #"],p.lcsc);assert.equal(b.Footprint,p.correction.package);
     assert.equal(q.Layer,p.side);assert.equal(Number(q["Mid X"]),p.candidateXmm);
     assert.equal(Number(q["Mid Y"]),p.candidateYmm);assert.equal(Number(q.Rotation),p.candidateRotationDeg);
   }
   const sameDirectory=()=>execFileSync("python3",["-c",`import json,sys
from pathlib import Path
from scripts.common_mixed_four_assembly_candidate import calculate
calculate(Path(sys.argv[1]),json.load(sys.stdin),preview_directory=Path(sys.argv[2]))
`,partsOutput,csvDirectory],{input:JSON.stringify(corrections),stdio:["pipe","pipe","pipe"],timeout:60000});
   assert.throws(sameDirectory);
   for(const [name,hash] of Object.entries(csvManifest.files))assert.equal(sha(join(csvDirectory,name)),hash);
   {
   const badPreview=join(root,label+"-mixed-jlcpcb-rejected");
   const outlineName=partsManifest.gerber.outlineIdentity.file;
   const outlinePath=join(partsOutput,"plots",outlineName), manifestPath=join(partsOutput,"review-manifest.json");
   const originalPlot=readFileSync(outlinePath), originalManifest=readFileSync(manifestPath);
   try {
     const changed=originalPlot.toString("ascii").replace(/TF\.FileFunction,Profile,(?:NP|P)\*/,"TF.FileFunction,Copper,L1*");
     // Keep archive hashes consistent while corrupting the actual profile identity.
     assert.notEqual(changed,originalPlot.toString("ascii"));
     writeFileSync(outlinePath,changed);
     const altered=structuredClone(partsManifest);
     altered.gerber.outlineIdentity.sha256=sha(outlinePath);
     altered.files["plots/"+outlineName]={bytes:Buffer.byteLength(changed),sha256:sha(outlinePath)};
     writeFileSync(manifestPath,JSON.stringify(altered));
     assert.throws(()=>execFileSync("python3",["-c",`import json,sys
from pathlib import Path
from scripts.common_mixed_four_assembly_candidate import calculate
calculate(Path(sys.argv[1]),json.load(sys.stdin),preview_directory=Path(sys.argv[2]))
`,partsOutput,badPreview],{input:JSON.stringify(corrections),stdio:["pipe","pipe","pipe"],timeout:60000}));
     assert.equal(existsSync(badPreview),false);
   } finally {writeFileSync(outlinePath,originalPlot);writeFileSync(manifestPath,originalManifest)}
   }
   // Exercise rejection on the fresh private review data without repeating
   // KiCad for every intentionally invalid input.
   const rejectCorrection=e=>assert.throws(()=>execFileSync("python3",["-c",`import json,sys
from pathlib import Path
from scripts.common_mixed_four_assembly_candidate import calculate
calculate(Path(sys.argv[1]),json.load(sys.stdin))
`,partsOutput],{input:JSON.stringify(e),stdio:["pipe","pipe","pipe"],timeout:60000}));
   rejectCorrection(template);
   const staleCorrection=structuredClone(corrections);staleCorrection.catalogSha256="0".repeat(64);rejectCorrection(staleCorrection);
   const wrongSide=structuredClone(corrections);wrongSide.placements[0].side=wrongSide.placements[0].side==="Top"?"Bottom":"Top";rejectCorrection(wrongSide);
   const outside=structuredClone(corrections);outside.placements[0].offsetXmm=100;rejectCorrection(outside);
   const promotedCorrection=structuredClone(corrections);promotedCorrection.orderReady=true;rejectCorrection(promotedCorrection);
   assert.equal(manifest.assemblyReview,undefined);
   assert.throws(()=>run(partsOutput,"--common-frozen","--parts-review"));
   assert.throws(()=>run(rejected,"--parts-review"));
   assert.equal(existsSync(rejected),false);
   console.log("Frozen common "+label+" mixed four-layer parts and anchor review passed");
   // The hosted assembly endpoint regenerates a fresh mixed review and packages
   // its exact Gerbers, drills and CSVs together; no uploaded archive is trusted.
   const assemblyRequest=(e)=>JSON.stringify({document:source,localEvidence:false,corrections:e});
   const assemblyRunner=(request)=>execFileSync("python3",["-c",`import sys
from scripts.manufacturing_server import common_mixed_four_assembly_preview
sys.stdout.buffer.write(common_mixed_four_assembly_preview(sys.stdin.buffer.read()))
`],{input:request,timeout:240000,maxBuffer:32*1024*1024});
   const templateRequest=assemblyRequest(null);
   const templateZip=unzipSync(assemblyRunner(templateRequest));
   assert.deepEqual(Object.keys(templateZip).sort(),["corrections-template.json","source-request.json"]);
   assert.equal(Buffer.from(templateZip["source-request.json"]).toString(),templateRequest);
   assert.deepEqual(JSON.parse(Buffer.from(templateZip["corrections-template.json"])),template);
   const correctedRequest=assemblyRequest(corrections);
   const assemblyZip=unzipSync(assemblyRunner(correctedRequest));
   assert.equal(Object.keys(assemblyZip).length,24);
   assert.equal(Buffer.from(assemblyZip["source-request.json"]).toString(),correctedRequest);
   assert.deepEqual(JSON.parse(Buffer.from(assemblyZip["design.json"])),source);
   const mixedAssemblyManifest=JSON.parse(Buffer.from(assemblyZip["assembly-preview/preview-manifest.json"]));
   const mixedAssemblyReport=JSON.parse(Buffer.from(assemblyZip["assembly-preview/corrections-review.json"]));
   const mixedFabManifest=JSON.parse(Buffer.from(assemblyZip["review-manifest.json"]));
   const shaEntry=name=>createHash("sha256").update(assemblyZip[name]).digest("hex");
   assert.equal(mixedAssemblyManifest.boardSha256,shaEntry("reference.kicad_pcb"));
   assert.equal(mixedAssemblyManifest.catalogSha256,shaEntry("catalog.json"));
   assert.equal(mixedAssemblyManifest.commonDocumentSha256,shaEntry("design.json"));
   assert.equal(mixedAssemblyManifest.outlineSha256,shaEntry("plots/"+mixedFabManifest.gerber.outlineIdentity.file));
   assert.deepEqual(mixedAssemblyReport.placements,candidate.placements);
   assert.deepEqual(mixedAssemblyReport.gerberOutlineFrame.outlineGeometry,candidate.gerberOutlineFrame.outlineGeometry);
   for(const [name,hash] of Object.entries(mixedAssemblyManifest.files))assert.equal(shaEntry("assembly-preview/"+name),hash);
   for(const [name,record] of Object.entries(mixedFabManifest.files))assert.equal(shaEntry(name),record.sha256);
   for(const flag of ["orderReady","assemblyVerified","centroidVerified","rotationVerified","sourceAuthenticated",
     "stockVerified","factoryOriginVerified","partIdentityVerified"])assert.equal(mixedAssemblyManifest[flag],false);
   for(const name of ["REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv"])
     assert.deepEqual(Buffer.from(assemblyZip["assembly-preview/"+name]),readFileSync(join(csvDirectory,name)));
   const templateBytes=new TextEncoder().encode(templateRequest),correctedBytes=new TextEncoder().encode(correctedRequest);
   const browserTemplate=await hostedCommonMixedFourAssemblySummary(zipSync(templateZip),templateBytes,base);
   assert.deepEqual(browserTemplate.template,template);
   const browserCombined=await hostedCommonMixedFourAssemblySummary(zipSync(assemblyZip),correctedBytes,base);
   assert.equal(browserCombined.count,corrections.placements.length);
   assert.equal(browserCombined.layers,9);
   await assert.rejects(()=>hostedCommonMixedFourAssemblySummary(zipSync(assemblyZip),templateBytes,base));
   await assert.rejects(()=>hostedCommonMixedFourAssemblySummary(zipSync(assemblyZip),correctedBytes,{}));
   await assert.rejects(()=>hostedCommonMixedFourAssemblySummary(zipSync({...assemblyZip,"extra.txt":new Uint8Array([1])}),correctedBytes,base));
   const badCplName="assembly-preview/REVIEW_ONLY-JLCPCB-CPL.csv";
   const badCpl=Buffer.from(assemblyZip[badCplName]).toString().replace(/(,Top,|,Bottom,)/,m=>m===",Top,"?",Bottom,":",Top,");
   assert.notEqual(badCpl,Buffer.from(assemblyZip[badCplName]).toString());
   const badCsvManifest=structuredClone(mixedAssemblyManifest);
   badCsvManifest.files["REVIEW_ONLY-JLCPCB-CPL.csv"]=createHash("sha256").update(badCpl).digest("hex");
   await assert.rejects(()=>hostedCommonMixedFourAssemblySummary(zipSync({...assemblyZip,[badCplName]:Buffer.from(badCpl),
      "assembly-preview/preview-manifest.json":Buffer.from(JSON.stringify(badCsvManifest))}),correctedBytes,base));
   console.log("Frozen common "+label+" hosted combined assembly preview passed");
   // Exercise the real hosted service runner on both edited mixed coupons.
   const hosted=execFileSync("python3",["-c",`import sys
from scripts.manufacturing_server import common_mixed_four_plots
sys.stdout.buffer.write(common_mixed_four_plots(sys.stdin.buffer.read()))
`],{input:JSON.stringify({document:source,localEvidence:false}),timeout:240000,maxBuffer:32*1024*1024});
   const entries=unzipSync(hosted),hostManifest=JSON.parse(Buffer.from(entries["review-manifest.json"]));
   assert.equal(Object.keys(entries).length,16);
   assert.deepEqual(JSON.parse(Buffer.from(entries["design.json"])),source);
   assert.deepEqual(hostManifest.netAudit,manifest.netAudit);
   assert.equal(hostManifest.orderReady,false);
   assert.equal(hostManifest.manufacturingQualified,false);
   const browserRequest=new TextEncoder().encode(JSON.stringify({document:source,localEvidence:false}));
   const browserSummary=await hostedCommonMixedFourPlotSummary(new Uint8Array(hosted),browserRequest,base);
   assert.equal(browserSummary.layers,9);
   assert.equal(browserSummary.plotFiles,10);
   assert.equal(browserSummary.platedComponentHoles,2+thtCount);
   assert.equal(browserSummary.platedViaHoles,1);
   assert.equal(browserSummary.orderReady,false);
   const staleBrowser=structuredClone(source);staleBrowser.project.name+=" stale";
   await assert.rejects(()=>hostedCommonMixedFourPlotSummary(new Uint8Array(hosted),
     new TextEncoder().encode(JSON.stringify({document:staleBrowser,localEvidence:false})),base));
   await assert.rejects(()=>hostedCommonMixedFourPlotSummary(new Uint8Array(hosted),browserRequest,{}));
   await assert.rejects(()=>hostedCommonMixedFourPlotSummary(zipSync({...entries,"extra.txt":new Uint8Array([1])}),browserRequest,base));
   const tamperedName=Object.keys(entries).find(n=>n.startsWith("plots/"));
   const tampered=entries[tamperedName].slice();tampered[0]^=1;
   await assert.rejects(()=>hostedCommonMixedFourPlotSummary(zipSync({...entries,[tamperedName]:tampered}),browserRequest,base));
   const promoted=new TextEncoder().encode(JSON.stringify({...hostManifest,orderReady:true}));
   await assert.rejects(()=>hostedCommonMixedFourPlotSummary(zipSync({...entries,"review-manifest.json":promoted}),browserRequest,base));
   const badAudit=new TextEncoder().encode(JSON.stringify({...hostManifest,netAudit:{...hostManifest.netAudit,serializedNetAssignmentsVerified:false}}));
   await assert.rejects(()=>hostedCommonMixedFourPlotSummary(zipSync({...entries,"review-manifest.json":badAudit}),browserRequest,base));

   for(const [name,record] of Object.entries(hostManifest.files)){
     assert.equal(entries[name].length,record.bytes);
     assert.equal(createHash("sha256").update(entries[name]).digest("hex"),record.sha256);
   }
   // Reuse the previous real review directory to test rejection of stale and corrupted output.
   const delivery=(doc)=>execFileSync("python3",["-c",`import sys,json
from pathlib import Path
from scripts.manufacturing_server import common_mixed_four_delivery
sys.stdout.buffer.write(common_mixed_four_delivery(Path(sys.argv[1]),json.load(sys.stdin)))
`,output],{input:JSON.stringify(doc),timeout:60000,maxBuffer:32*1024*1024,stdio:["pipe","pipe","pipe"]});
   assert.equal(Object.keys(unzipSync(delivery(source))).length,16);
   const stale=structuredClone(source);stale.project.name+=" stale";
   assert.throws(()=>delivery(stale));
   const manifestPath=join(output,"review-manifest.json"),originalManifest=readFileSync(manifestPath);
   try{
     writeFileSync(manifestPath,JSON.stringify({...manifest,orderReady:true}));
     assert.throws(()=>delivery(source));
   }finally{writeFileSync(manifestPath,originalManifest);}
   const plotName=Object.keys(manifest.files).find(n=>n.startsWith("plots/")),plotPath=join(output,plotName);
   const originalPlot=readFileSync(plotPath);
   try{
     writeFileSync(plotPath,Buffer.concat([originalPlot,Buffer.from("corruption")]));
     assert.throws(()=>delivery(source));
   }finally{writeFileSync(plotPath,originalPlot);}
   assert.throws(()=>run(output,"--common-frozen"));
   assert.throws(()=>run(rejected));
   assert.throws(()=>run(rejected,"--common-frozen","--common-frozen"));
   assert.equal(readFileSync(input,"utf8"),snapshot);
   for(const mutate of [d=>d.evidence=[],d=>d.project.routes=[],d=>d.project.components[0].pcb.side="bottom"]){
     const bad=structuredClone(source);mutate(bad);
     assert.throws(()=>prepareCommonMixedReview(base,bad));
     writeFileSync(input,JSON.stringify(bad));
     assert.throws(()=>run(rejected,"--common-frozen"));
     assert.equal(existsSync(rejected),false);
   }
   assert.deepEqual(manifest,read(join(output,"review-manifest.json")));
   assert.equal(JSON.stringify(source),snapshot);
   console.log("Frozen common "+label+" DRC, Gerber, drill and snapshot hash review passed");
 }
}finally{rmSync(root,{recursive:true,force:true})}
