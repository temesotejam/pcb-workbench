import assert from "node:assert/strict";
import {prepareDetachedMixedReview} from "../scripts/detached-mixed-four-layer-review.mjs";
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,existsSync,readdirSync} from "node:fs";
import {createHash} from "node:crypto";
import {checkMixedReviewDrc,exportMixedReview} from "../scripts/mixed-review-export.mjs";
import {mixedAssemblyReviewTables,assemblyReviewTables} from "../site/assembly-review.js";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {buildRoundThtReviewBoard} from "../scripts/round-tht-review-board.mjs";
import {parseKicadBoard} from "../scripts/imported-kicad-outlines.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {migrateRoundThtProject} from "../site/round-tht-migration.js";
import {createBlankReviewBoard,resizeReviewBoard,addExplicitReviewComponent,connectReviewPins,addReviewRoute} from "../site/round-tht-edit.js";
import {tryMixedForestEdges} from "../scripts/mixed-route-plan.js";
// Bounded alternate-edge search: actual production helper, no solver dependency.
{
  const edges=[{id:"far",distance:9},{id:"near",distance:1},{id:"tie",distance:1},{id:"mid",distance:4},{id:"last",distance:10}];
  const frozen=JSON.stringify(edges),attempts=[];
  let clock=0;
  const result=tryMixedForestEdges(edges,(e,limit)=>{
    attempts.push([e.id,limit]);clock=limit;
    if(e.id==="near")throw Error("Obstacle router: solver budget exhausted");
    return e.id;
  },100,()=>clock);
  assert.equal(result,"tie");
  assert.deepEqual(attempts,[["near",50],["tie",66]]);
  assert.equal(JSON.stringify(edges),frozen);
  let failures=0;
  assert.throws(()=>tryMixedForestEdges(edges,()=>{failures++;throw Error("Obstacle router: copper clearance")},100,()=>0),/copper clearance/);
  assert.equal(failures,4);
  failures=0;
  assert.throws(()=>tryMixedForestEdges(edges,()=>{failures++;throw Error("malformed route")},100,()=>0),/malformed route/);
  assert.equal(failures,1);
  assert.throws(()=>tryMixedForestEdges(edges,()=>{throw Error("must not run")},100,()=>100),/budget exhausted/);
  assert.equal(tryMixedForestEdges([edges[0]],(e,limit)=>limit,100,()=>0),100);
  console.log("Mixed alternate-edge bounded retry regressions passed");
}

const ref={format:"pcbwb-round-tht-reference",version:1,units:"mm",manufacturerPart:"SYNTHETIC",
  package:"2pin",source:"https://example.invalid/drawing",drawing:"Synthetic only",datum:"top view +Y up",
  pads:[{pin:"1",x:0,y:-1.27,diameter:1.8,drill:1},{pin:"2",x:0,y:1.27,diameter:1.8,drill:.8}]};
const passive=JSON.parse(readFileSync(new URL("./fixtures/uniroyal-independent-land-pattern.json",import.meta.url),"utf8"));
const pin=(ref,pin)=>({ref,pin});
const c=(ref,reference,x,y,rotation=0)=>({ref,reference,pcb:{x,y,rotation}});
const route=(id,net,from,to,layer="top")=>({id,net,from,to,layer,width:.3,waypoints:[]});
const doc={format:"pcbwb-detached-round-tht-board",version:1,board:{width:30,height:25},
  components:[c("J1",ref,-6,0),c("J2",ref,6,0)],
  nets:[{name:"N1",pins:[pin("J1","1"),pin("J2","1")]},{name:"N2",pins:[pin("J1","2"),pin("J2","2")]}],
  routes:[route("T1","N1",pin("J1","1"),pin("J2","1")),route("T2","N2",pin("J1","2"),pin("J2","2"),"bottom")]};
const mixed={...doc,components:[c("J1",ref,-6,0,90),c("R1",passive,6,0)],
  nets:[{name:"N1",pins:[pin("J1","1"),pin("R1","1")]}],
  routes:[route("T1","N1",pin("J1","1"),pin("R1","1"))]};
const child=(v,k)=>v.filter(a=>Array.isArray(a)&&a[0]===k);
const physical=new Set(["shorting_items","clearance","copper_edge_clearance","track_width","tracks_crossing","hole_clearance","hole_to_hole","annular_width"]);
const catalog=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
function migrationCoupon(code,rotation){
  const ordinary=(ref,lcsc,x,y,rotation=0)=>({ref,lcsc,pcb:{x,y,rotation},schematic:{x,y,rotation}});
  const existing=route("T1","N1",pin("R1","1"),pin("R2","2"));
  existing.waypoints=[{x:-3,y:-4},{x:3,y:-4}];
  const f={format:"pcbwb-round-tht-import",version:2,catalog,
    project:{schemaVersion:1,name:"Planar migration coupon",board:{width:30,height:25},
      components:[ordinary("R1",passive.lcsc,-6,0,rotation),ordinary("R2",passive.lcsc,6,0,180),ordinary("J1",code,0,6)],
      nets:[{name:"N1",pins:[pin("R1","1"),pin("R2","2")]}],routes:[existing]},
    footprints:{parts:{[passive.lcsc]:{pads:passive.pads}}},
    references:[{ref:"R1",reference:passive},{ref:"R2",reference:passive},{ref:"J1",registeredTht:code}],additionalTht:[]};
  const migrated=migrateRoundThtProject(f);
  assert.deepEqual(migrated.routes,f.project.routes);
  return migrated;
}
// Two new board coupons via the same explicit component-creation function as the browser.
const customTht={...ref,manufacturerPart:"Synthetic three-pin custom",package:"3pin",
  pads:[1,2,3].map((p,i)=>({pin:String(p),x:(i-1)*2.5,y:0,diameter:1.8,drill:1}))};
const authoredTht=addExplicitReviewComponent(doc,JSON.stringify(customTht),"J3",0,7);
const authoredMixed=addExplicitReviewComponent(mixed,JSON.stringify(passive),"R2",0,7);
for(const [old,next] of [[doc,authoredTht],[mixed,authoredMixed]]){
  assert.deepEqual(next.components.slice(0,-1),old.components);
  assert.deepEqual(next.nets,old.nets);assert.deepEqual(next.routes,old.routes);
}
// Build two fully connected coupons from an empty board through the editing API.
function authorFromBlank(target){
  let next=createBlankReviewBoard(40,35);
  const empty=buildRoundThtReviewBoard(next,{editingOnly:true,includePreview:true});
  assert.equal(empty.board,null);assert.equal(empty.preview.pads.length,0);
  assert.throws(()=>buildRoundThtReviewBoard(next));
  const order=target===mixed?[...target.components].reverse():target.components;
  for(const item of order){
    next=addExplicitReviewComponent(next,JSON.stringify(item.reference),item.ref,item.pcb.x,item.pcb.y);
    next.components.at(-1).pcb.rotation=item.pcb.rotation;
    const draft=buildRoundThtReviewBoard(next,{editingOnly:true,includePreview:true});
    if(!draft.expectedDrills.length)assert.equal(draft.board,null);
  }
  for(const n of target.nets)next=connectReviewPins(next,n.pins[0],n.pins[1],n.name);
  for(const r of target.routes)next=addReviewRoute(next,r.from,r.to,r.layer,r.width);
  const before=JSON.stringify(next);
  assert.throws(()=>buildRoundThtReviewBoard(resizeReviewBoard(next,5,5),{editingOnly:true}));
  assert.equal(JSON.stringify(next),before);
  next=resizeReviewBoard(next,target.board.width,target.board.height);
  next.components.sort((a,b)=>target.components.findIndex(c=>c.ref===a.ref)-target.components.findIndex(c=>c.ref===b.ref));
  assert.deepEqual(next,target);
  return next;
}
const coupons=[authorFromBlank(doc),authorFromBlank(mixed),migrationCoupon("C158012",90),migrationCoupon("C144395",90),authoredTht,authoredMixed];
for(const [index,input] of coupons.entries()){
  const before=JSON.stringify(input),report=buildRoundThtReviewBoard(input);
  assert.equal(JSON.stringify(input),before);
  assert.equal(report.orderReady,false);
  const preview=buildRoundThtReviewBoard(input,{includePreview:true});
  assert.equal(preview.board,report.board);
  assert.equal("preview" in report,false);
  assert.equal(preview.preview.pads.length,[4,4,6,8,7,6][index]);
  assert.equal(preview.preview.segments.length,report.segments);
  assert.equal(preview.preview.pads.filter(p=>p.drill!==undefined).length,report.expectedDrills.length);
  for(const drill of report.expectedDrills){
    const p=preview.preview.pads.find(p=>p.ref===drill.ref&&p.pin===drill.pin);
    assert.ok(Math.abs(p.x-drill.x)<1e-6&&Math.abs(p.y-drill.y)<1e-6);
    assert.equal(p.drill,drill.drill);
  }
  assert.equal(report.expectedDrills.length,[4,2,2,4,7,2][index]);
  assert.equal(report.segments,[2,1,3,3,2,1][index]);
  assert.equal(report.board,buildRoundThtReviewBoard(input).board);
  const board=parseKicadBoard(report.board);
  const pads=child(board,"footprint").flatMap(f=>child(f,"pad"));
  const plated=pads.filter(p=>p[2]==="thru_hole");
  assert.equal(plated.length,report.expectedDrills.length);
  assert.ok(plated.every(p=>child(p,"layers")[0].slice(1).join(",")==='"*.Cu","*.Mask"'));
  assert.ok(plated.every(p=>child(p,"drill").length===1));
  assert.equal(pads.filter(p=>p[2]==="smd").length,[0,2,4,4,0,4][index]);
  assert.equal(child(board,"segment").filter(s=>child(s,"layer")[0][1]==='"B.Cu"').length,(index===0||index===4)?1:0);
  if(index===1)assert.deepEqual(report.expectedDrills.map(p=>[p.x,p.y,p.drill]),[[-4.73,0,1],[-7.27,0,.8]]);
  if(!process.argv.includes("--geometry-only")){
    const dir=mkdtempSync(join(tmpdir(),"pcbwb-tht-board-"));
    try{
      writeFileSync(join(dir,"reference.kicad_pcb"),report.board);
      writeFileSync(join(dir,"reference.kicad_dru"),referenceReviewRules);
      execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"],
        {cwd:dir,timeout:60000,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
      const drc=JSON.parse(readFileSync(join(dir,"drc.json"),"utf8"));
      assert.equal(drc.unconnected_items.length,0);
      assert.deepEqual(drc.violations.filter(v=>v.severity==="error"||physical.has(v.type)),[]);
      const plot=join(dir,"plots");
      mkdirSync(plot);
      // Explicit default-like settings, no plot-origin offsets or zero suppression.
      execFileSync("kicad-cli",["pcb","export","drill","--format","excellon","--drill-origin","absolute",
        "--excellon-units","mm","--excellon-zeros-format","decimal","-o",plot+"/","reference.kicad_pcb"],
        {cwd:dir,timeout:60000,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
      const auditScript=fileURLToPath(new URL("../scripts/verify_round_tht_drills.py",import.meta.url));
      const audit=expected=>JSON.parse(execFileSync("python3",[auditScript,plot],
        {input:JSON.stringify(expected),encoding:"utf8",timeout:15000,stdio:["pipe","pipe","pipe"]}));
      const checked=audit(report.expectedDrills);
      assert.equal(checked.platedComponentHoles,[4,2,2,4,7,2][index]);
      assert.equal(checked.orderReady,false);
      assert.equal(checked.platingQualified,false);
      const drillPath=join(plot,checked.file),original=readFileSync(drillPath,"ascii");
      const rejectPlot=changed=>{
        assert.notEqual(changed,original);
        writeFileSync(drillPath,changed);
        try{assert.throws(()=>audit(report.expectedDrills));}
        finally{writeFileSync(drillPath,original);}
      };
      rejectPlot(original.replace("Plated,PTH,ComponentDrill","Plated,PTH,ViaDrill"));
      rejectPlot(original.replace("Plated,PTH,ComponentDrill","NonPlated,NPTH,ComponentDrill"));
      rejectPlot(original.replace(/(^X[^\r\n]+)\r?\n/m,""));
      const altered=JSON.parse(JSON.stringify(report.expectedDrills));
      altered[0].x+=.01;assert.throws(()=>audit(altered));
      altered[0].x-=.01;altered[0].drill+=.01;assert.throws(()=>audit(altered));
      assert.throws(()=>audit([...report.expectedDrills,report.expectedDrills[0]]));
      assert.deepEqual(audit(report.expectedDrills),checked);
      console.log(JSON.stringify({detachedRoundTht:index,drills:report.expectedDrills.length,
        actualComponentDrillParity:checked,findings:drc.violations.length,unconnected:0,orderReady:false}));
    }finally{rmSync(dir,{recursive:true,force:true});}
  }
}
const clone=d=>JSON.parse(JSON.stringify(d));
for(const mutate of [
  d=>{d.components[0].pcb.x=14.5},d=>{d.components[1].ref="J1"},
  d=>{d.routes[0].net="N2"},d=>{d.nets[1].pins[0]=pin("J1","1")},
  d=>{d.routes[0].to=pin("J2","9")},d=>{d.routes[0].waypoints=[{x:0,y:0,via:{drill:.4}}]},
  d=>{d.components[0].reference.pads[0].drill=1.7},d=>{d.routes[1].id="T1"}
]){
  const d=clone(doc);mutate(d);assert.throws(()=>buildRoundThtReviewBoard(d));
}
const bad=clone(mixed);bad.routes[0].layer="bottom";
assert.throws(()=>buildRoundThtReviewBoard(bad),/bottom routing/);
console.log("Detached round THT board geometry regressions passed");

 // Explicit four-layer mixed top-datum THT + bottom SMD geometry.
 {
   const options={allowFourLayer:true,allowMixedSides:true,allowVias:true,includePreview:true};
   for(const [rotation,inner,width] of [[0,"inner1",30],[180,"inner2",34]]){
     const smd={format:"pcbwb-exact-footprint-reference",version:1,units:"mm",lcsc:"C17414",
       manufacturerPart:"SYNTHETIC",package:"2pin",source:"https://example.invalid/drawing",
       drawing:"Synthetic only",datum:"top view +Y up",
       pads:[{pin:"1",x:0,y:-1.27,width:1,height:.8,shape:"rect",rotation:0},
         {pin:"2",x:0,y:1.27,width:1,height:.8,shape:"rect",rotation:0}]};
     const input={format:"pcbwb-detached-round-tht-board",version:2,board:{width,height:25,copperLayerCount:4},
       components:[c("J1",ref,-6,0,rotation),{...c("R1",smd,6,0,rotation),pcb:{x:6,y:0,rotation,side:"bottom"}}],
       nets:[{name:"N1",pins:[pin("J1","1"),pin("R1","1")]},{name:"N2",pins:[pin("R1","2"),pin("J1","2")]}],
       routes:[route("T1","N1",pin("J1","1"),pin("R1","1"),"bottom"),
         {...route("T2","N2",pin("R1","2"),pin("J1","2"),"bottom"),waypoints:[{x:0,y:rotation===0?1.27:-1.27,via:{diameter:.7,drill:.3,toLayer:inner}}]}]};
     const snapshot=JSON.stringify(input),report=buildRoundThtReviewBoard(input,options);
     assert.deepEqual(prepareDetachedMixedReview(input),report);
     const unrouted=JSON.parse(snapshot);unrouted.routes.pop();
     assert.throws(()=>prepareDetachedMixedReview(unrouted),/no unrouted links/);
     assert.throws(()=>prepareDetachedMixedReview(doc));
     assert.equal(JSON.stringify(input),snapshot);
     assert.equal(report.orderReady,false);
     assert.equal(report.independentDrcExecuted,false);
     assert.equal(report.expectedDrills.length,2);
     assert.equal(report.expectedVias.length,1);
     assert.equal(report.preview.ratlines.length,0);
     assert.deepEqual(report.preview.segments.map(s=>s.layer),["bottom","bottom",inner]);
     assert.equal(report.preview.pads.filter(p=>p.ref==="R1"&&p.layer==="bottom").length,2);
     assert.equal(report.board.split('(layers "*.Cu" "*.Mask")').length-1,2);
     assert.equal(report.board.split('(layers "B.Cu" "B.Paste" "B.Mask")').length-1,2);
     assert.throws(()=>buildRoundThtReviewBoard(input,{...options,allowMixedSides:false}));
     assert.throws(()=>buildRoundThtReviewBoard(input,{...options,allowFourLayer:false}));
     const bad=JSON.parse(snapshot);bad.components[0].pcb.side="bottom";
     assert.throws(()=>buildRoundThtReviewBoard(bad,options));
     const wrongStart=JSON.parse(snapshot);wrongStart.routes[1].layer="top";
     assert.throws(()=>buildRoundThtReviewBoard(wrongStart,options));
     const wrongEnd=JSON.parse(snapshot);wrongEnd.routes[0].layer=inner;
     assert.throws(()=>buildRoundThtReviewBoard(wrongEnd,options));
     
     // The same explicit opt-in is available to external CLI/AI callers.
     const cliDir=mkdtempSync(join(tmpdir(),"pcbwb-mixed-cli-"));
     try{
       const script=fileURLToPath(new URL("../scripts/round-tht-review-board.mjs",import.meta.url));
       const file=join(cliDir,"input.json");
       writeFileSync(file,snapshot);
       const run=(...flags)=>execFileSync(process.execPath,[script,file,...flags],{encoding:"utf8",timeout:15000,stdio:["ignore","pipe","pipe"]});
       assert.deepEqual(JSON.parse(run("--four-layer-mixed-sides")),report);
       assert.throws(()=>run());
       assert.throws(()=>run("--four-layer-mixed-sides","--four-layer-mixed-sides"));
       assert.throws(()=>run("--unknown"));
       writeFileSync(file,JSON.stringify(doc));
       assert.equal(JSON.parse(run()).board,buildRoundThtReviewBoard(doc).board);
       assert.throws(()=>run("--four-layer-mixed-sides"));
     }finally{rmSync(cliDir,{recursive:true,force:true});}

     if(!process.argv.includes("--geometry-only")){
       const dir=mkdtempSync(join(tmpdir(),"pcbwb-mixed-sides-"));
       try{
         writeFileSync(join(dir,"reference.kicad_pcb"),report.board);
         writeFileSync(join(dir,"reference.kicad_dru"),referenceReviewRules);
         execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"],{cwd:dir,timeout:60000,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
         const drc=JSON.parse(readFileSync(join(dir,"drc.json"),"utf8"));
         assert.equal(drc.unconnected_items.length,0);
         assert.deepEqual(drc.violations.filter(v=>v.severity==="error"||physical.has(v.type)),[]);
         const plot=join(dir,"plots");mkdirSync(plot);
         execFileSync("kicad-cli",["pcb","export","drill","--format","excellon","--drill-origin","absolute","--excellon-units","mm","--excellon-zeros-format","decimal","-o",plot+"/","reference.kicad_pcb"],{cwd:dir,timeout:60000,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
         const script=fileURLToPath(new URL("../scripts/verify_round_tht_drills.py",import.meta.url));
         const checked=JSON.parse(execFileSync("python3",[script,plot],{input:JSON.stringify({components:report.expectedDrills,vias:report.expectedVias,holeClass:"mixed",copperLayers:4}),encoding:"utf8",timeout:15000}));
         assert.equal(checked.holeClass,"mixed");assert.equal(checked.platedComponentHoles,2);assert.equal(checked.platedViaHoles,1);
         console.log(JSON.stringify({mixedSideFourLayer:rotation,inner,unconnected:0,drill:checked,orderReady:false}));
         const reviewScript=fileURLToPath(new URL("../scripts/detached-mixed-four-layer-review.mjs",import.meta.url));
         const inputPath=join(dir,"input.json"),output=join(dir,"review");
         writeFileSync(inputPath,snapshot);
         const review=(dest)=>execFileSync(process.execPath,[reviewScript,inputPath,dest],{encoding:"utf8",timeout:120000,stdio:["ignore","pipe","pipe"]});
         const manifest=JSON.parse(review(output));
         assert.deepEqual(manifest,JSON.parse(readFileSync(join(output,"review-manifest.json"),"utf8")));
         assert.equal(manifest.orderReady,false);assert.equal(manifest.drc.unconnected,0);
         assert.equal(manifest.gerber.mountClass,"mixed");
         assert.equal(manifest.gerber.frontPasteGeometry.padFlashes,0);
         assert.equal(manifest.gerber.backPasteGeometry.padFlashes,2);
         assert.deepEqual(Object.keys(manifest.gerber.layers).sort(),["B.Cu","F.Cu","In1.Cu","In2.Cu"]);
         for(const layer of Object.values(manifest.gerber.layers))assert.equal(layer.regions,0);
         // The four-layer auditor must still fail closed without the exact board evidence.
         const auditRequest=JSON.stringify({board:{width:input.board.width,height:input.board.height},preview:report.preview,
           verifyPaste:true,verifyMask:true,commonMountReview:true,fourLayer:true,verifyBackPaste:true});
         assert.throws(()=>execFileSync("python3",["-m","scripts.mixed_copper_audit",join(output,"plots")],
           {cwd:fileURLToPath(new URL("../",import.meta.url)),input:auditRequest,encoding:"utf8",timeout:15000,stdio:["pipe","pipe","pipe"]}),
           /Explicit common four-layer filled review required/);
         assert.equal(Object.keys(manifest.files).filter(p=>p.startsWith("plots/")).length,10);
         for(const [file,info] of Object.entries(manifest.files)){
           const bytes=readFileSync(join(output,file));assert.equal(bytes.length,info.bytes);
           assert.equal(createHash("sha256").update(bytes).digest("hex"),info.sha256);
         }
         assert.throws(()=>review(output));
         assert.deepEqual(manifest,JSON.parse(readFileSync(join(output,"review-manifest.json"),"utf8")));
         writeFileSync(inputPath,JSON.stringify(unrouted));
         const rejected=join(dir,"rejected");assert.throws(()=>review(rejected));assert.equal(existsSync(rejected),false);
         console.log(JSON.stringify({detachedMixedFabrication:rotation,plots:10,orderReady:false}));
       }finally{rmSync(dir,{recursive:true,force:true});}
     }

   }
 }



// Schema-3 browser-document path, not a detached geometry-only fixture.
import {createBlankMixedReviewDocument,editPersistentMixedReviewDocument,openPersistentMixedReviewDocument} from "../site/round-tht-migration.js";
for(const [code,points,count,boardSize] of [["C158012",[0],2,{width:30,height:25}],["C144395",[-2,1,4],4,{width:34.2,height:24.6}],["C158012",[],2,{width:27,height:22}]]){
  const ordinary=(ref,lcsc,x,y)=>({ref,lcsc,pcb:{x,y,rotation:0},schematic:{x,y,rotation:0}});
  const p={schemaVersion:1,name:"Persistent mixed drill coupon "+code+" vias "+points.length,board:boardSize,
    components:[ordinary("J1",code,-8,0),ordinary("R1",passive.lcsc,8,0)],
    nets:[{name:"SIGNAL",pins:[pin("J1","1"),pin("R1","1")]}]};
  let initial=createBlankMixedReviewDocument(catalog,p.name,boardSize.width,boardSize.height);
  assert.equal(initial.document.evidence.length,0);
  assert.equal(initial.report.board,null);
  const blankDir=mkdtempSync(join(tmpdir(),"pcbwb-blank-reject-"));
  try{
    const input=join(blankDir,"input.json"),out=join(blankDir,"output");
    writeFileSync(input,JSON.stringify(initial.document));
    assert.throws(()=>exportMixedReview(input,out),/explicit plated pads/);
    assert.equal(existsSync(out),false);
    initial=editPersistentMixedReviewDocument(catalog,initial.document,{type:"add-independent-references",references:[passive]});
    assert.equal(initial.document.evidence.length,1);
    assert.equal(initial.report.board,null);
    const smd=editPersistentMixedReviewDocument(catalog,initial.document,{type:"add-component",lcsc:passive.lcsc,x:8,y:0,rotation:0});
    writeFileSync(input,JSON.stringify(smd.document));
    assert.throws(()=>exportMixedReview(input,out),/explicit plated pads/);
    assert.equal(existsSync(out),false);
  }finally{rmSync(blankDir,{recursive:true,force:true});}
  for(const component of p.components){
    initial=editPersistentMixedReviewDocument(catalog,initial.document,{type:"add-component",lcsc:component.lcsc,...component.pcb});
  }
  initial=editPersistentMixedReviewDocument(catalog,initial.document,{type:"connect-pins",from:pin("J1","1"),to:pin("R1","1"),waypoints:[]});
  assert.equal(initial.report.preview.ratlines.length,1);
  const edited=editPersistentMixedReviewDocument(catalog,initial.document,{type:"add-route",from:pin("J1","1"),to:pin("R1","1"),layer:points.length?"bottom":"top",width:.3,
    waypoints:points.map(x=>({x,y:0,via:{diameter:.8,drill:.4}}))});
  // Exercise the evidence lifecycle before the exact document is handed to
  // the same independent KiCad/hosted manufacturing checks below.
  const unusedReference=JSON.parse(readFileSync(new URL("../site/reference-c65189.json",import.meta.url),"utf8"));
  const extended=editPersistentMixedReviewDocument(catalog,edited.document,{type:"add-independent-references",references:[unusedReference]});
  assert.deepEqual(extended.report,edited.report);
  const cleaned=editPersistentMixedReviewDocument(catalog,extended.document,{type:"remove-unused-independent-references",ids:[unusedReference.lcsc]});
  assert.deepEqual(cleaned,edited);
  const {document:saved,report}=openPersistentMixedReviewDocument(catalog,JSON.parse(JSON.stringify(cleaned.document)));
  assert.equal(report.expectedDrills.length,count);
  assert.equal((report.expectedVias??[]).length,points.length);
  assert.deepEqual((report.expectedVias??[]).map(v=>v.x),points);
  assert.equal(report.preview.ratlines.length,0);
  assert.equal(report.orderReady,false);
  const fixtureArg=process.argv.indexOf("--mixed-fixture-dir");
  if(fixtureArg!==-1){
    assert.ok(process.argv.includes("--geometry-only")&&process.argv[fixtureArg+1]);
    writeFileSync(join(process.argv[fixtureArg+1],`mixed-${code}-${points.length}.json`),JSON.stringify(saved),{flag:"wx"});
  }
  const rev="a".repeat(64),tables=mixedAssemblyReviewTables(saved.project,catalog,rev);
  assert.equal(tables.count,2);
  assert.throws(()=>assemblyReviewTables(saved.project,catalog,rev));
  assert.throws(()=>mixedAssemblyReviewTables({...saved.project,schemaVersion:1},catalog,rev));
  assert.throws(()=>mixedAssemblyReviewTables({...saved.project,components:[saved.project.components[1]]},catalog,rev));
  assert.throws(()=>mixedAssemblyReviewTables(saved.project,{...catalog,parts:[...catalog.parts,catalog.parts.find(p=>p.lcsc===code)]},rev));
  assert.throws(()=>mixedAssemblyReviewTables(saved.project,{...catalog,parts:catalog.parts.map(p=>p.lcsc===code?{...p,value:"=1+1"}:p)},rev));
  const rotated=clone(saved.project);rotated.components[0].pcb.rotation=90;
  assert.ok(mixedAssemblyReviewTables(rotated,catalog,rev).placement.includes('"-8","0","90","Top"'));
  if(process.argv.includes("--geometry-only"))continue;
  // Actual existing solver via Bun, then independent KiCad fabrication of
  // the returned schema-3 document. Use independent unrouted board layouts.
  {
    const autoDir=mkdtempSync(join(tmpdir(),"pcbwb-mixed-auto-"));
    try{
      const cli=fileURLToPath(new URL("../scripts/workspace-mixed-route.mjs",import.meta.url));
      const exporter=fileURLToPath(new URL("../scripts/mixed-review-export.mjs",import.meta.url));
      const input=clone(initial.document);
      const old=JSON.stringify(input);
      const runAuto=(doc)=>{
        const source=join(autoDir,"input.json");
        writeFileSync(source,JSON.stringify(doc));
        const output=JSON.parse(execFileSync("bun",["run",cli,source],{encoding:"utf8",timeout:75000,maxBuffer:4*1024*1024}));
        assert.equal(readFileSync(source,"utf8"),JSON.stringify(doc));
        return output;
      };
      const direct=runAuto(input);
      // Same-origin HTTP uses the actual Bun solver, then fabricate its returned
      // candidate rather than treating the JSON response as independent DRC.
      const sourcePath=join(autoDir,"input.json");
      const hostedRoute=JSON.parse(execFileSync("python3",["-c",`
import hashlib, json, pathlib, sys, threading, urllib.request
from http.server import HTTPServer
from scripts.manufacturing_server import make_handler, MIXED_ROUTE_API
source = pathlib.Path(sys.argv[1]).read_bytes()
with HTTPServer(("127.0.0.1", 0), make_handler("http://127.0.0.1:0", pathlib.Path("."))) as server:
    origin = "http://127.0.0.1:" + str(server.server_port)
    server.RequestHandlerClass = make_handler(origin, pathlib.Path("."))
    worker = threading.Thread(target=server.serve_forever)
    worker.start()
    try:
        with urllib.request.urlopen(origin + MIXED_ROUTE_API, timeout=10) as response:
            info = json.load(response)
            assert info["candidateOnly"] is True and info["independentDrc"] is False
        request = urllib.request.Request(origin + MIXED_ROUTE_API, source,
                   {"Origin": origin, "Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=195) as response:
            result = json.load(response)
            assert result["sourceSha256"] == hashlib.sha256(source).hexdigest()
            assert result["independentDrc"] is False and result["orderReady"] is False
        print(json.dumps(result))
    finally:
        server.shutdown()
        worker.join()
`,sourcePath],{cwd:fileURLToPath(new URL("../",import.meta.url)),encoding:"utf8",timeout:210000,maxBuffer:4*1024*1024}));
      assert.equal(hostedRoute.format,"pcbwb-mixed-route-candidate");
      assert.equal(hostedRoute.version,1);
      assert.equal(hostedRoute.addedRoutes,1);
      assert.equal(hostedRoute.sourceSha256,createHash("sha256").update(readFileSync(sourcePath)).digest("hex"));
      const routed=hostedRoute.candidate;
      assert.equal(direct.project.routes.length,routed.project.routes.length);
      assert.equal(openPersistentMixedReviewDocument(catalog,direct).report.preview.ratlines.length,0);
      assert.equal(readFileSync(sourcePath,"utf8"),old);
      console.log(JSON.stringify({mixedHostedRoute:code,boardSize,addedRoutes:hostedRoute.addedRoutes,orderReady:false}));
      assert.equal(JSON.stringify(input),old);
      assert.deepEqual(routed.project.components,input.project.components);
      assert.deepEqual(routed.project.nets,input.project.nets);
      assert.deepEqual(routed.evidence,input.evidence);
      assert.equal(routed.project.routes.length,1);
      assert.equal(openPersistentMixedReviewDocument(catalog,routed).report.preview.ratlines.length,0);
      const routedFile=join(autoDir,"routed.json");
      writeFileSync(routedFile,JSON.stringify(routed));
      const manifest=JSON.parse(execFileSync("node",[exporter,routedFile,join(autoDir,"fab"),"--parts-review"],
        {encoding:"utf8",timeout:180000,maxBuffer:4*1024*1024}));
      assert.equal(manifest.drc.errors,0);assert.equal(manifest.drc.unconnected,0);assert.equal(manifest.orderReady,false);
      assert.equal(manifest.drill.platedComponentHoles,count);
      assert.throws(()=>runAuto(routed),/untouched two-terminal/);
      if(points.length===0){
        // Four-terminal shared net and a partially routed variant: the model
        // must preserve the manual path and connect every remaining group.
        const shared=clone(input);
        for(const [ref,y] of [["R2",6],["R3",-6]]){
          shared.project.components.push(ordinary(ref,passive.lcsc,8,y));
          shared.project.nets[0].pins.push(pin(ref,"1"));
        }
        const sharedAll=runAuto(shared);
        assert.equal(sharedAll.project.routes.length,3);
        const sharedPartial=clone(shared);
        sharedPartial.project.routes=[clone(sharedAll.project.routes[0])];
        const sharedCompleted=runAuto(sharedPartial);
        assert.deepEqual(sharedCompleted.project.routes.slice(0,1),sharedPartial.project.routes);
        assert.equal(sharedCompleted.project.routes.length,3);
        for(const [label,doc] of [["shared-all",sharedAll],["shared-partial",sharedCompleted]]){
          assert.equal(openPersistentMixedReviewDocument(catalog,doc).report.preview.ratlines.length,0);
          const file=join(autoDir,label+".json");writeFileSync(file,JSON.stringify(doc));
          const m=JSON.parse(execFileSync("node",[exporter,file,join(autoDir,label+"-fab"),"--parts-review"],
            {encoding:"utf8",timeout:180000,maxBuffer:4*1024*1024}));
          assert.equal(m.drc.errors,0);assert.equal(m.drc.unconnected,0);assert.equal(m.orderReady,false);
          console.log(JSON.stringify({mixedAutoShared:label,routes:doc.project.routes.length,drc:m.drc,orderReady:false}));
        }
        // A top-layer wall reaches both edge-clearance corridors. The
        // signal must use bottom copper and plated vias, not cross the wall.
        for(const multi of [false,true]){
          const crossed=clone(input);
          for(const [ref,y] of [["R2",-9.8],["R3",9.8]])
            crossed.project.components.push(ordinary(ref,passive.lcsc,1,y));
          crossed.project.nets.push({name:"WALL",pins:[pin("R2","1"),pin("R3","1")]});
          if(multi){
            crossed.project.components.push(ordinary("R4",passive.lcsc,8,4));
            crossed.project.nets[0].pins.push(pin("R4","1"));
          }
          const manual=editPersistentMixedReviewDocument(catalog,crossed,{type:"add-route",
            from:pin("R2","1"),to:pin("R3","1"),layer:"top",width:.3,waypoints:[]}).document;
          const result=runAuto(manual);
          assert.deepEqual(result.project.routes.slice(0,1),manual.project.routes);
          const review=openPersistentMixedReviewDocument(catalog,result).report;
          assert.equal(review.preview.ratlines.length,0);
          assert.ok(review.expectedVias.length>=2);
          assert.ok(review.preview.segments.some(s=>s.layer==="bottom"));
          const label=multi?"forced-via-multi":"forced-via-pair";
          const file=join(autoDir,label+".json");writeFileSync(file,JSON.stringify(result));
          const m=JSON.parse(execFileSync("node",[exporter,file,join(autoDir,label+"-fab"),"--parts-review"],
            {encoding:"utf8",timeout:180000,maxBuffer:4*1024*1024}));
          assert.equal(m.drc.errors,0);assert.equal(m.drc.unconnected,0);
          assert.equal(m.drill.platedViaHoles,review.expectedVias.length);assert.equal(m.orderReady,false);
          console.log(JSON.stringify({mixedAutoForcedVia:label,vias:m.drill.platedViaHoles,drc:m.drc,orderReady:false}));
        }
        // Distinct two-net board: pin rows parallel and same order. Check
        // both complete automatic routing and retaining a pre-existing route.
        const pair=clone(input);
        pair.project.components[0].pcb.rotation=90;
        pair.project.components[1].pcb.rotation=270;
        pair.project.nets.push({name:"RETURN",pins:[pin("J1","2"),pin("R1","2")]});
        const all=runAuto(pair);
        assert.equal(all.project.routes.length,2);
        assert.equal(openPersistentMixedReviewDocument(catalog,all).report.preview.ratlines.length,0);
        const manual=editPersistentMixedReviewDocument(catalog,pair,{type:"add-route",from:pin("J1","1"),to:pin("R1","1"),
          layer:"top",width:.3,waypoints:[]}).document;
        const completed=runAuto(manual);
        assert.deepEqual(completed.project.routes.slice(0,1),manual.project.routes);
        assert.equal(completed.project.routes.length,2);
        for(const [label,doc] of [["all",all],["preserved",completed]]){
          const file=join(autoDir,label+".json");writeFileSync(file,JSON.stringify(doc));
          const m=JSON.parse(execFileSync("node",[exporter,file,join(autoDir,label+"-fab"),"--parts-review"],
            {encoding:"utf8",timeout:180000,maxBuffer:4*1024*1024}));
          assert.equal(m.drc.errors,0);assert.equal(m.drc.unconnected,0);assert.equal(m.orderReady,false);
          console.log(JSON.stringify({mixedAutoMulti:label,routes:doc.project.routes.length,drc:m.drc,orderReady:false}));
        }
      }
      console.log(JSON.stringify({mixedAutoRoute:code,boardSize,routes:routed.project.routes.length,
        drc:manifest.drc,files:Object.keys(manifest.files).length,orderReady:false}));
    }finally{rmSync(autoDir,{recursive:true,force:true});}
  }
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-mixed-drills-"));
  try{
    writeFileSync(join(dir,"reference.kicad_pcb"),report.board);
    writeFileSync(join(dir,"reference.kicad_dru"),referenceReviewRules);
    const run=args=>execFileSync("kicad-cli",args,{cwd:dir,timeout:60000,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
    run(["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"]);
    const drc=JSON.parse(readFileSync(join(dir,"drc.json"),"utf8"));
    assert.equal(drc.unconnected_items.length,0);
    assert.deepEqual(drc.violations.filter(v=>v.severity==="error"||physical.has(v.type)),[]);
    const plot=join(dir,"plots");mkdirSync(plot);
    run(["pcb","export","drill","--format","excellon","--drill-origin","absolute","--excellon-units","mm","--excellon-zeros-format","decimal","-o",plot+"/","reference.kicad_pcb"]);
    const script=fileURLToPath(new URL("../scripts/verify_round_tht_drills.py",import.meta.url));
    const expected=points.length?{components:report.expectedDrills,vias:report.expectedVias}:report.expectedDrills;
    const audit=e=>JSON.parse(execFileSync("python3",[script,plot],{input:JSON.stringify(e),encoding:"utf8",timeout:15000,stdio:["pipe","pipe","pipe"]}));
    const checked=audit(expected);
    assert.equal(checked.platedComponentHoles,count);
    assert.equal(checked.platedViaHoles??0,points.length);
    assert.equal(checked.orderReady,false);
    assert.equal(checked.platingQualified,false);
    const altered=JSON.parse(JSON.stringify(expected));
    (points.length?altered.vias:altered)[0].x+=.01;
    assert.throws(()=>audit(altered));
    const drillPath=join(plot,checked.file),original=readFileSync(drillPath,"ascii");
    const changed=points.length?original.replace("Plated,PTH,ViaDrill","Plated,PTH,ComponentDrill"):
      original.replace("Plated,PTH,ComponentDrill","Plated,PTH,ViaDrill");
    assert.notEqual(changed,original);
    writeFileSync(drillPath,changed);
    try{assert.throws(()=>audit(expected));}finally{writeFileSync(drillPath,original);}
    assert.deepEqual(audit(expected),checked);
    // Compare real plotted copper directly with the independently projected model.
    run(["pcb","export","gerbers","--layers","F.Cu,B.Cu,Edge.Cuts,F.Paste,F.Mask,B.Mask","-o",plot+"/","reference.kicad_pcb"]);
    const root=fileURLToPath(new URL("../",import.meta.url));
    const copper=(preview,board=saved.project.board)=>JSON.parse(execFileSync("python3",["-m","scripts.mixed_copper_audit",plot],
      {cwd:root,input:JSON.stringify({preview,board,verifyPaste:true,verifyMask:true}),encoding:"utf8",timeout:15000,stdio:["pipe","pipe","pipe"]}));
    const copperReport=copper(report.preview);
    for(const [side,layer] of [["top","F.Cu"],["bottom","B.Cu"]]){
      const layerReport=copperReport.layers[layer];
      assert.equal(layerReport.tracks,report.preview.segments.filter(s=>s.layer===side).length);
      assert.equal(layerReport.platedPadFlashes,count);
      assert.equal(layerReport.viaFlashes,points.length);
      assert.equal(layerReport.smdPadFlashes,side==="top"?2:0);
    }
    assert.equal(copperReport.orderReady,false);
    assert.equal(copperReport.outlineGeometryVerified,true);
    assert.equal(copperReport.outlineGeometry.segments,4);
    assert.equal(Number(copperReport.outlineGeometry.widthMm),boardSize.width);
    assert.equal(Number(copperReport.outlineGeometry.heightMm),boardSize.height);
    assert.throws(()=>copper(report.preview,{...boardSize,width:boardSize.width+.02}));
    assert.throws(()=>copper(report.preview,null));
    const outlinePath=join(plot,copperReport.outlineIdentity.file);
    const outlinePlot=readFileSync(outlinePath,"ascii");
    for(const corrupt of [
      outlinePlot.replace(/(^X-?\d+Y-?\d+D01\*)\r?\n/m,""),
      outlinePlot.replace(/X(-?\d+)(Y-?\d+D01\*)/,(_,x,tail)=>"X"+(Number(x)+10000)+tail),
      outlinePlot.replace(/Profile,(?:NP|P)\*/,"Profile,Invalid*")
    ]){
      assert.notEqual(corrupt,outlinePlot);
      writeFileSync(outlinePath,corrupt);
      try{assert.throws(()=>copper(report.preview));}finally{writeFileSync(outlinePath,outlinePlot);}
    }
    const badModel=clone(report.preview);
    if(points.length)badModel.vias[0].diameter+=.01;
    else badModel.pads.find(p=>p.drill!==undefined).radius+=.01;
    assert.throws(()=>copper(badModel));
    const topPath=join(plot,copperReport.layers["F.Cu"].file);
    const topPlot=readFileSync(topPath,"ascii");
    for(const corrupt of [
      topPlot.replace(/(^X-?\d+Y-?\d+D03\*)\r?\n/m,""),
      topPlot.replace("Copper,L1,Top","Copper,L2,Bot"),
      topPlot.replace("%LPD*%","%LPC*%")
    ]){
      assert.notEqual(corrupt,topPlot);
      writeFileSync(topPath,corrupt);
      try{assert.throws(()=>copper(report.preview));}finally{writeFileSync(topPath,topPlot);}
    }
    const paste=copperReport.frontPasteGeometry;
    assert.equal(paste.padFlashes,2);
    assert.equal(paste.pasteExpansionMm,0);
    assert.equal(paste.stencilQualified,false);
    assert.equal(paste.orderReady,false);
    const pastePath=join(plot,paste.file),pastePlot=readFileSync(pastePath,"ascii");
    for(const corrupt of [
      pastePlot.replace(/(^X-?\d+Y-?\d+D03\*)\r?\n/m,""),
      pastePlot.replace(/(^X-?\d+Y-?\d+D03\*)\r?\n/m,"$1\n$1\n"),
      pastePlot.replace(/X(-?\d+)(Y-?\d+D03\*)/,(_,x,tail)=>"X"+(Number(x)+10000)+tail),
      pastePlot.replace("Paste,Top","Paste,Bot"),
      pastePlot.replace("%LPD*%","%LPC*%")
    ]){
      assert.notEqual(corrupt,pastePlot);
      writeFileSync(pastePath,corrupt);
      try{assert.throws(()=>copper(report.preview));}finally{writeFileSync(pastePath,pastePlot);}
    }
    rmSync(pastePath);
    try{assert.throws(()=>copper(report.preview));}finally{writeFileSync(pastePath,pastePlot);}
    for(const [layer,side,smd] of [["F.Mask","Top",2],["B.Mask","Bot",0]]){
      const mask=copperReport.maskGeometry[layer];
      assert.equal(mask.side,side);
      assert.equal(mask.smdPadOpenings,smd);
      assert.equal(mask.platedPadOpenings,count);
      assert.equal(mask.viaOpenings,0);
      assert.equal(mask.viaPolicy,"tented");
      assert.equal(mask.maskExpansionMm,0);
      assert.equal(mask.maskQualified,false);
      assert.equal(mask.orderReady,false);
      const path=join(plot,mask.file),raw=readFileSync(path,"ascii");
      for(const corrupt of [
        raw.replace("FilePolarity,Negative","FilePolarity,Positive"),
        raw.replace(/(^X-?\d+Y-?\d+D03\*)\r?\n/m,""),
        raw.replace(/X(-?\d+)(Y-?\d+D03\*)/,(_,x,tail)=>"X"+(Number(x)+10000)+tail),
        raw.replace("Soldermask,"+side,"Soldermask,"+(side==="Top"?"Bot":"Top"))
      ]){
        assert.notEqual(corrupt,raw);
        writeFileSync(path,corrupt);
        try{assert.throws(()=>copper(report.preview));}finally{writeFileSync(path,raw);}
      }
      rmSync(path);
      try{assert.throws(()=>copper(report.preview));}finally{writeFileSync(path,raw);}
    }
    assert.deepEqual(copper(report.preview),copperReport);
    // Exercise the independent CLI on the same saved browser document.
    const inputPath=join(dir,"saved.json"),out=join(dir,"review");
    const originalInput=JSON.stringify(saved);
    writeFileSync(inputPath,originalInput);
    const cli=fileURLToPath(new URL("../scripts/mixed-review-export.mjs",import.meta.url));
    const invoke=(input,output,...options)=>JSON.parse(execFileSync(process.execPath,[cli,input,output,...options],
      {encoding:"utf8",timeout:240000,stdio:["pipe","pipe","pipe"]}));
    const manifest=invoke(inputPath,out);
    assert.equal(manifest.orderReady,false);
    assert.equal(manifest.manufacturingQualified,false);
    assert.equal(manifest.status,"review-only");
    const boundDrill={...checked,platedViaHoles:points.length,sha256:createHash("sha256").update(readFileSync(join(out,"plots",checked.file))).digest("hex")};
    assert.deepEqual(manifest.drill,boundDrill);
    assert.equal(manifest.gerber.outlineGeometry.widthMm,copperReport.outlineGeometry.widthMm);
    assert.equal(manifest.gerber.maskGeometry["F.Mask"].platedPadOpenings,count);
    assert.equal(manifest.drc.unconnected,0);
    assert.equal(Object.keys(manifest.files).length,11);
    assert.equal(readdirSync(join(out,"plots")).length,7);
    for(const [name,entry] of Object.entries(manifest.files)){
      const bytes=readFileSync(join(out,name));
      assert.equal(bytes.length,entry.bytes);
      assert.equal(createHash("sha256").update(bytes).digest("hex"),entry.sha256);
    }
    assert.deepEqual(JSON.parse(readFileSync(join(out,"review-manifest.json"),"utf8")),manifest);
    assert.deepEqual(JSON.parse(readFileSync(join(out,"design.json"),"utf8")),saved);
    assert.equal(readFileSync(inputPath,"utf8"),originalInput);
    assert.throws(()=>invoke(inputPath,out));
    assert.deepEqual(JSON.parse(readFileSync(join(out,"review-manifest.json"),"utf8")),manifest);
    const unrouted=clone(saved);unrouted.project.routes=[];
    const badInput=join(dir,"unrouted.json"),badOut=join(dir,"rejected-review");
    writeFileSync(badInput,JSON.stringify(unrouted));
    assert.throws(()=>invoke(badInput,badOut));
    assert.equal(existsSync(badOut),false);
    // Optional CLI parts/anchor review, with actual KiCad POS audit on SMD and THT.
    const partsOut=join(dir,"parts-review"),partsManifest=invoke(inputPath,partsOut,"--parts-review");
    const review=partsManifest.assemblyReview;
    assert.equal(review.count,saved.project.components.length);
    assert.equal(review.scope,"model-datum-only-not-jlcpcb-cpl");
    assert.equal(review.anchorParity,true);
    assert.equal(review.modelAngleParity,true);
    for(const key of ["centroidVerified","rotationVerified","assemblyVerified","orderReady"])assert.equal(review[key],false);
    assert.equal(Object.keys(partsManifest.files).length,14);
    const hash=name=>createHash("sha256").update(readFileSync(join(partsOut,name))).digest("hex");
    for(const [name,record] of Object.entries(partsManifest.files)){
      assert.equal(hash(name),record.sha256);
      assert.equal(readFileSync(join(partsOut,name)).length,record.bytes);
    }
    assert.equal(review.revisionSha256,hash("design.json"));
    const anchor=JSON.parse(readFileSync(join(partsOut,"REVIEW_ONLY-anchor-audit.json"),"utf8"));
    assert.equal(anchor.boardSha256,hash("reference.kicad_pcb"));
    assert.equal(anchor.reviewPartsSha256,hash("REVIEW_ONLY-parts.csv"));
    assert.equal(anchor.placementSha256,hash("REVIEW_ONLY-placement.csv"));
    assert.equal(anchor.reviewPartsPlacementParity,true);
    assert.equal(anchor.reviewPartsCount,2);
    assert.deepEqual(anchor.placements.map(p=>p.ref),["J1","R1"]);
    for(const p of anchor.placements){
      const component=saved.project.components.find(c=>c.ref===p.ref);
      assert.equal(p.modelXmm,component.pcb.x);
      assert.equal(p.modelYmm,component.pcb.y);
      assert.equal(p.modelRotationDeg,component.pcb.rotation);
    }
    const parts=readFileSync(join(partsOut,"REVIEW_ONLY-parts.csv"),"utf8");
    assert.ok(parts.includes('"'+code+'"')&&parts.includes('"'+passive.lcsc+'"'));
    assert.throws(()=>invoke(inputPath,partsOut,"--parts-review"));
    assert.equal(readFileSync(inputPath,"utf8"),originalInput);
    assert.equal(manifest.assemblyReview,undefined);
    console.log(JSON.stringify({mixedPartsReview:code,viaCount:points.length,parts:review.count,files:14,anchorParity:true,orderReady:false}));
    // Exercise the actual same-origin HTTP service with a fresh independent KiCad export.
    const hosted=JSON.parse(execFileSync("python3",["-c",`
import hashlib, io, json, pathlib, sys, threading, urllib.request, zipfile
from http.server import HTTPServer
from scripts.manufacturing_server import make_handler, MIXED_API, MIXED_FILENAME, MIXED_PARTS_API, MIXED_PARTS_FILENAME
source = pathlib.Path(sys.argv[1]).read_bytes()
with HTTPServer(("127.0.0.1", 0), make_handler("http://127.0.0.1:0", pathlib.Path("."))) as server:
    origin = "http://127.0.0.1:" + str(server.server_port)
    server.RequestHandlerClass = make_handler(origin, pathlib.Path("."))
    worker = threading.Thread(target=server.serve_forever)
    worker.start()
    try:
        request = urllib.request.Request(origin + MIXED_API, source,
                   {"Origin": origin, "Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=160) as reply:
            data = reply.read()
            assert reply.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(source).hexdigest()
            assert reply.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(data).hexdigest()
            assert MIXED_FILENAME in reply.headers["Content-Disposition"]
        pathlib.Path(sys.argv[2]).write_bytes(data)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            assert archive.testzip() is None
            manifest = json.loads(archive.read("review-manifest.json"))
            assert manifest["orderReady"] is False and manifest["manufacturingQualified"] is False
            assert archive.read("submitted-design.json") == source
            assert json.loads(archive.read("design.json")) == json.loads(source)
            assert set(archive.namelist()) == set(manifest["files"]) | {"review-manifest.json", "submitted-design.json", "DO_NOT_ORDER.txt"}
            for name, record in manifest["files"].items():
                payload = archive.read(name)
                assert len(payload) == record["bytes"]
                assert hashlib.sha256(payload).hexdigest() == record["sha256"]
            assert "assemblyReview" not in manifest
        with urllib.request.urlopen(origin + MIXED_PARTS_API, timeout=10) as reply:
            assert json.load(reply)["manifestFiles"] == 14
        request = urllib.request.Request(origin + MIXED_PARTS_API, source,
                   {"Origin": origin, "Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=160) as reply:
            parts_data = reply.read()
            assert reply.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(source).hexdigest()
            assert reply.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(parts_data).hexdigest()
            assert MIXED_PARTS_FILENAME in reply.headers["Content-Disposition"]
        pathlib.Path(sys.argv[3]).write_bytes(parts_data)
        with zipfile.ZipFile(io.BytesIO(parts_data)) as archive:
            assert archive.testzip() is None
            review = json.loads(archive.read("review-manifest.json"))
            assert review["orderReady"] is False and review["manufacturingQualified"] is False
            assert archive.read("submitted-design.json") == source
            assert json.loads(archive.read("design.json")) == json.loads(source)
            assert len(review["files"]) == 14 and len(archive.namelist()) == 17
            assert set(archive.namelist()) == set(review["files"]) | {"review-manifest.json", "submitted-design.json", "DO_NOT_ORDER.txt"}
            for name, record in review["files"].items():
                payload = archive.read(name)
                assert len(payload) == record["bytes"]
                assert hashlib.sha256(payload).hexdigest() == record["sha256"]
            assembly = review["assemblyReview"]
            assert assembly["count"] == len(json.loads(source)["project"]["components"])
            assert assembly["anchorParity"] is True and assembly["modelAngleParity"] is True
            assert all(assembly[k] is False for k in ("orderReady", "assemblyVerified", "centroidVerified", "rotationVerified"))
        print(json.dumps({"files": len(manifest["files"]), "drc": manifest["drc"], "drill": manifest["drill"], "partsFiles": len(review["files"]), "partsCount": assembly["count"]}))
    finally:
        server.shutdown()
        worker.join()
`,inputPath,join(dir,"hosted.zip"),join(dir,"hosted-parts.zip")],{cwd:fileURLToPath(new URL("../",import.meta.url)),encoding:"utf8",timeout:380000,stdio:["pipe","pipe","pipe"]}));
    const {hostedMixedReviewSummary}=await import("../library/browser-independent-review-project.js");
    const {unzipSync,zipSync}=await import("fflate");
    const zip=readFileSync(join(dir,"hosted.zip")),source=readFileSync(inputPath);
    assert.deepEqual(await hostedMixedReviewSummary(zip,source),{findings:hosted.drc.findings,files:11,componentHoles:count,viaHoles:points.length});
    for(const key of ["sha256","platedViaHoles","platedComponentHoles"]){
      const altered=unzipSync(zip),m=JSON.parse(new TextDecoder().decode(altered["review-manifest.json"]));
      m.drill[key]=key==="sha256"?"0".repeat(64):m.drill[key]+1;
      altered["review-manifest.json"]=new TextEncoder().encode(JSON.stringify(m));
      await assert.rejects(()=>hostedMixedReviewSummary(zipSync(altered),source));
    }
    await assert.rejects(()=>hostedMixedReviewSummary(zip,new TextEncoder().encode("{}")));
    const changedZip=unzipSync(zip);
    changedZip["reference.kicad_pcb"][0]^=1;
    await assert.rejects(()=>hostedMixedReviewSummary(zipSync(changedZip),source));
    delete changedZip["reference.kicad_pcb"];
    await assert.rejects(()=>hostedMixedReviewSummary(zipSync(changedZip),source));
    assert.equal(hosted.files,11);
    assert.equal(hosted.partsFiles,14);
    assert.equal(hosted.partsCount,2);
    const partsZip=readFileSync(join(dir,"hosted-parts.zip"));
    assert.deepEqual(await hostedMixedReviewSummary(partsZip,source,true),
      {findings:hosted.drc.findings,files:14,componentHoles:count,viaHoles:points.length,partsCount:2});
    await assert.rejects(()=>hostedMixedReviewSummary(partsZip,source));
    await assert.rejects(()=>hostedMixedReviewSummary(zip,source,true));
    for(const mutate of [
      a=>{a.placements[0].kiCadXmm+=1},
      a=>{a.placements[0].modelRotationDeg=45},
      a=>{a.centroidVerified=true},
      a=>{a.reviewPartsCount=1},
    ]){
      const entries=unzipSync(partsZip),name="REVIEW_ONLY-anchor-audit.json";
      const a=JSON.parse(new TextDecoder().decode(entries[name]));
      mutate(a);
      entries[name]=new TextEncoder().encode(JSON.stringify(a));
      const m=JSON.parse(new TextDecoder().decode(entries["review-manifest.json"]));
      m.files[name]={bytes:entries[name].length,sha256:createHash("sha256").update(entries[name]).digest("hex")};
      entries["review-manifest.json"]=new TextEncoder().encode(JSON.stringify(m));
      await assert.rejects(()=>hostedMixedReviewSummary(zipSync(entries),source,true));
    }
    console.log(JSON.stringify({mixedBrowserPartsVerifier:code,viaCount:points.length,partsCount:2,negativeCases:6,orderReady:false}));
    assert.deepEqual({...hosted.drill,sha256:undefined},{...boundDrill,sha256:undefined});
    assert.equal(hosted.drill.sha256,createHash("sha256").update(unzipSync(zip)["plots/"+hosted.drill.file]).digest("hex"));
    assert.equal(hosted.drc.unconnected,0);
    assert.equal(readFileSync(inputPath,"utf8"),originalInput);
    console.log(JSON.stringify({mixedHostedZip:code,viaCount:points.length,...hosted,orderReady:false}));
    console.log(JSON.stringify({mixedReviewCli:code,files:Object.keys(manifest.files).length,orderReady:false,drc:manifest.drc}));
    console.log(JSON.stringify({persistentMixedCoupon:code,actualMixedDrillParity:checked,actualMixedCopperParity:copperReport,findings:drc.violations.length,unconnected:0,orderReady:false}));
  }finally{rmSync(dir,{recursive:true,force:true});}
}

// Standalone fail-closed DRC gate regression (also runs with --geometry-only).
assert.deepEqual(checkMixedReviewDrc({violations:[{type:"review_warning",severity:"warning"}],unconnected_items:[]}),{findings:1,errors:0,unconnected:0});
for(const d of [null,{}, {violations:[],unconnected_items:[{}]},
  {violations:[{type:"clearance",severity:"warning"}],unconnected_items:[]},
  {violations:[{type:"anything",severity:"error"}],unconnected_items:[]},
  {violations:[{type:"anything",severity:"unknown"}],unconnected_items:[]}])
  assert.throws(()=>checkMixedReviewDrc(d));


// Common schema-3 drill review from blank: no dummy mounting family.
// Default browser and manufacturing admission stay unchanged.
import {commonDrillExpectations,checkCommonDrillAudit,checkCommonGerberAudit,reviewCommonDrills,parseCommonReviewOptions,checkCommonReviewDrc,commonReviewPlotInventory,checkCommonAssemblyAudit} from "../scripts/common-drill-review.mjs";
import {commonAssemblyReviewTables,commonZonedSilkAssemblyReviewTables} from "../site/assembly-review.js";
// Isolated table regression: synthetic identities, not catalog qualification.
{
  const revision="a".repeat(64),parts={parts:[
    {lcsc:"C123",assembly:"smd",manufacturerPart:"X",value:"1k",package:"0603"},
    {lcsc:"C124",assembly:"tht",manufacturerPart:"Y",value:"Header",package:"2-pin"}]};
  const source={schemaVersion:3,zones:[{}],silkscreen:[{}],components:[
    {ref:"R1",lcsc:"C123",pcb:{x:2,y:-1,rotation:90}},
    {ref:"J1",lcsc:"C124",pcb:{x:5,y:3,rotation:180}}]};
  const snapshot=JSON.stringify(source),a=commonZonedSilkAssemblyReviewTables(source,parts,revision);
  assert.equal(a.count,2);
  assert.ok(a.bom.includes('"C124"'));
  assert.ok(a.placement.includes('"2","-1","90","Top"'));
  assert.deepEqual(commonZonedSilkAssemblyReviewTables({...source,schemaVersion:4},parts,revision),a);
  assert.equal(JSON.stringify(source),snapshot);
  for(const mutate of [p=>p.zones=[],p=>p.silkscreen=[],p=>p.schemaVersion=2,
    p=>p.components[1].ref="r1",p=>p.components[1].pcb.side="bottom",
    p=>p.components[1].lcsc="C999",p=>p.components[1].pcb.rotation=45]){
    const bad=structuredClone(source);mutate(bad);
    assert.throws(()=>commonZonedSilkAssemblyReviewTables(bad,parts,revision));
  }
}
for(const [args,g,d] of [[[],false,false],[["--gerbers"],true,false],[["--drc"],false,true],
  [["--gerbers","--drc"],true,true],[["--drc","--gerbers"],true,true]])
  assert.deepEqual(parseCommonReviewOptions(args),{includeGerbers:g,includeDrc:d});
for(const args of [null,["--foo"],["--drc","--drc"],["--gerbers","--gerbers"],[1]])
  assert.throws(()=>parseCommonReviewOptions(args),/Invalid common review options/);
assert.throws(()=>reviewCommonDrills("unused",{includeDrc:"true"}),/Invalid common review option/);
assert.throws(()=>reviewCommonDrills("unused",{partsReview:true}),/Parts review requires common ZIP/);
assert.throws(()=>reviewCommonDrills("unused",{partsReview:"true"}),/Invalid common review option/);
assert.deepEqual(parseCommonReviewOptions(["--gerbers","--drc","--parts-review"]),{includeGerbers:true,includeDrc:true,partsReview:true});
assert.throws(()=>parseCommonReviewOptions(["--parts-review","--parts-review"]),/Invalid common review options/);
{
  const expected={revision:"a",boardSha256:"b",partsSha256:"c",placementSha256:"d",count:2};
  const anchor={format:"pcbwb-detached-review-anchor-audit",version:1,revisionSha256:"a",boardSha256:"b",
    reviewPartsSha256:"c",placementSha256:"d",reviewPartsCount:2,reviewPartsPlacementParity:true,
    placements:[{},{}],anchorParity:true,modelAngleParity:true,centroidVerified:false,rotationVerified:false,
    assemblyVerified:false,orderReady:false};
  assert.doesNotThrow(()=>checkCommonAssemblyAudit(anchor,expected));
  for(const changed of [{version:2},{revisionSha256:"bad"},{boardSha256:"bad"},{reviewPartsSha256:"bad"},
    {placementSha256:"bad"},{reviewPartsCount:1},{reviewPartsPlacementParity:false},{placements:[{}]},
    {anchorParity:false},{modelAngleParity:false},{centroidVerified:true},{rotationVerified:true},
    {assemblyVerified:true},{orderReady:true}])
    assert.throws(()=>checkCommonAssemblyAudit({...anchor,...changed},expected),/Common review anchor audit mismatch/);
}
for(const options of [{outputPath:"x.zip"},{includeGerbers:true,outputPath:"x.zip"},
  {includeGerbers:true,includeDrc:true,outputPath:"x.txt"}])
  assert.throws(()=>reviewCommonDrills("unused",options),/Common ZIP requires/);
{
  const p=n=>({file:"reference-"+n,sha256:"a".repeat(64)});
  const drill=p("drill"),gerber={outlineIdentity:p("edge"),frontPasteGeometry:p("paste"),
    layers:{"F.Cu":p("top"),"B.Cu":p("bottom")},maskGeometry:{"F.Mask":p("fmask"),"B.Mask":p("bmask")}};
  const plots=[drill,gerber.outlineIdentity,gerber.frontPasteGeometry,...Object.values(gerber.layers),...Object.values(gerber.maskGeometry)];
  const names=plots.map(v=>v.file),expected=Object.fromEntries(plots.map(v=>["plots/"+v.file,v.sha256]));
  assert.deepEqual(commonReviewPlotInventory(drill,gerber,names),expected);
  assert.deepEqual(commonReviewPlotInventory(drill,gerber,[...names,"reference-job.gbrjob"]),expected);
  for(const [d,g,e] of [[drill,gerber,names.slice(1)],[drill,gerber,[...names,"unknown.gbr"]],
    [drill,{...gerber,outlineIdentity:drill},names],[{...drill,file:"../reference.drl"},gerber,names],
    [{...drill,sha256:"bad"},gerber,names],[drill,{...gerber,maskGeometry:{}},names]])
    assert.throws(()=>commonReviewPlotInventory(d,g,e),/Unexpected common plot inventory/);
}
// Synthetic side-aware plot summary binding; physical plots are checked separately.
{
  const p=n=>({file:"reference-"+n,sha256:"a".repeat(64)});
  const preview={pads:[{layer:"top",drill:.6},{layer:"top"},{layer:"bottom"},{layer:"bottom"}],
    segments:[{layer:"bottom"},{layer:"inner1"}],vias:[{}]};
  const copper=(n,smd,tracks)=>({...p(n),smdPadFlashes:smd,platedPadFlashes:1,viaFlashes:1,tracks});
  const paste=(n,side,padFlashes)=>({...p(n),side,padFlashes,stencilQualified:false,orderReady:false});
  const mask=(n,side,smdPadOpenings)=>({...p(n),side,smdPadOpenings,platedPadOpenings:1,viaOpenings:0,viaPolicy:"tented",maskQualified:false,orderReady:false});
  const result={mountClass:"mixed",orderReady:false,outlineGeometryVerified:true,outlineIdentity:p("edge"),
    frontPasteGeometry:paste("fp","Top",1),backPasteGeometry:paste("bp","Bot",2),
    layers:{"F.Cu":copper("f",1,0),"B.Cu":copper("b",2,1),"In1.Cu":copper("i1",0,1),"In2.Cu":copper("i2",0,0)},
    maskGeometry:{"F.Mask":mask("fm","Top",1),"B.Mask":mask("bm","Bot",2)}};
  const opts={fourLayer:true,mixedSides:true},drill=p("drill");
  const names=[drill,result.outlineIdentity,result.frontPasteGeometry,result.backPasteGeometry,
    ...Object.values(result.layers),...Object.values(result.maskGeometry)].map(v=>v.file);
  const snapshot=JSON.stringify({result,preview});
  assert.doesNotThrow(()=>checkCommonGerberAudit(result,preview,opts));
  assert.equal(Object.keys(commonReviewPlotInventory(drill,result,names,opts)).length,10);
  assert.equal(Object.keys(commonReviewPlotInventory(drill,result,[...names,"reference-job.gbrjob"],opts)).length,10);
  for(const mutate of [g=>delete g.backPasteGeometry,g=>g.backPasteGeometry.side="Top",
    g=>g.backPasteGeometry.padFlashes=1,g=>g.frontPasteGeometry.padFlashes=3,
    g=>g.backPasteGeometry.stencilQualified=true,g=>g.backPasteGeometry.orderReady=true,
    g=>g.layers["B.Cu"].smdPadFlashes=0,g=>g.layers["In2.Cu"].smdPadFlashes=1,
    g=>g.maskGeometry["B.Mask"].smdPadOpenings=0,g=>g.maskGeometry["B.Mask"].viaOpenings=1]){
    const bad=structuredClone(result);mutate(bad);
    assert.throws(()=>checkCommonGerberAudit(bad,preview,opts));
  }
  for(const [g,entries] of [[result,names.slice(1)],[result,[...names,"extra.gbr"]],
    [{...result,backPasteGeometry:result.frontPasteGeometry},names],
    [{...result,backPasteGeometry:{...result.backPasteGeometry,sha256:"bad"}},names]]){
    assert.throws(()=>commonReviewPlotInventory(drill,g,entries,opts));
  }
  assert.throws(()=>checkCommonGerberAudit(result,preview,{fourLayer:true}));
  assert.throws(()=>checkCommonGerberAudit(result,preview,{mixedSides:true}));
  assert.throws(()=>commonReviewPlotInventory(drill,result,names,{mixedSides:true}));
  assert.equal(JSON.stringify({result,preview}),snapshot);
}
assert.deepEqual(checkCommonReviewDrc({violations:[{type:"review_warning",severity:"warning"}],unconnected_items:[]}),{findings:1,errors:0,unconnected:0});
assert.throws(()=>checkCommonReviewDrc({violations:[{type:"shorting_items",severity:"error"},{type:"shorting_items",severity:"error"}],unconnected_items:[]}),/Independent DRC rejected common review.*error:shorting_items=2/);
assert.throws(()=>checkCommonReviewDrc({violations:[],unconnected_items:[{}]}),/unconnected=1/);
assert.throws(()=>checkCommonReviewDrc({violations:[{type:"clearance",severity:"warning"}],unconnected_items:[]}),/warning:clearance=1/);
assert.throws(()=>checkCommonReviewDrc({violations:[{type:"clearance",severity:"unknown"}],unconnected_items:[]}),/Invalid independent DRC report/);
// A real combined KiCad plot must bind to the fixed board basename, not a path.
for(const [components,vias] of [[[],[]],[[{}],[]],[[],[{}]],[[{}],[{}]]]){
  const expected=commonDrillExpectations({expectedDrills:components,expectedVias:vias});
  const report={file:"reference.drl",holeClass:expected.holeClass,platedComponentHoles:components.length,
    platedViaHoles:vias.length,orderReady:false,platingQualified:false};
  assert.doesNotThrow(()=>checkCommonDrillAudit(report,expected));
  for(const file of ["../reference.drl","reference/other.drl","reference-NPTH.drl","reference.drl\n","referenceXdr l","reference\\.drl",null])
    assert.throws(()=>checkCommonDrillAudit({...report,file},expected),/audit mismatch/);
  for(const altered of [{holeClass:"wrong"},{platedComponentHoles:components.length+1},
    {platedViaHoles:vias.length+1},{orderReady:true},{platingQualified:true}])
    assert.throws(()=>checkCommonDrillAudit({...report,...altered},expected),/audit mismatch/);
}
console.log("Common drill report binding: 52 assertions passed");
for(const [holeClass,first,second,layer,points] of [
  ["drill-free",passive.lcsc,passive.lcsc,"top",[]],
  ["via-only",passive.lcsc,passive.lcsc,"top",[-2,2]],
  ["component-only","C158012","C158012","top",[]],
  ["mixed","C158012",passive.lcsc,"bottom",[0]]
]){
  let state=createBlankMixedReviewDocument(catalog,"Common "+holeClass,30,25);
  state=editPersistentMixedReviewDocument(catalog,state.document,{type:"add-independent-references",references:[passive]});
  // Pin 1 faces the center on both ends: the resistor's pin 1 is left,
  // whereas the JST pin 1 is right. A straight trace must not cross pin 2.
  for(const [lcsc,x,rotation] of [[first,-8,first===passive.lcsc?180:0],[second,8,second===passive.lcsc?0:180]])
    state=editPersistentMixedReviewDocument(catalog,state.document,{type:"add-component",lcsc,x,y:0,rotation});
  const [a,b]=state.document.project.components;
  const from=pin(a.ref,"1"),to=pin(b.ref,"1");
  state=editPersistentMixedReviewDocument(catalog,state.document,{type:"connect-pins",from,to,waypoints:[]});
  state=editPersistentMixedReviewDocument(catalog,state.document,{type:"add-route",from,to,layer,width:.3,
    waypoints:points.map(x=>({x,y:0,via:{diameter:.8,drill:.4}}))});
  const original=JSON.stringify(state.document);
  const {report}=openPersistentMixedReviewDocument(catalog,state.document,{includeSingleMountBoard:true});
  assert.equal(JSON.stringify(state.document),original);
  assert.ok(report.board);
  assert.equal(report.preview.ratlines.length,0);
  assert.equal(commonDrillExpectations(report).holeClass,holeClass);
  assert.equal(commonDrillExpectations(report).vias.length,points.length);
  assert.equal(commonDrillExpectations(report).components.length,first===passive.lcsc?0:second===passive.lcsc?2:4);
  assert.equal(Boolean(state.report.board),first!==passive.lcsc);
  const commonFixtureArg=process.argv.indexOf("--mixed-fixture-dir");
  if(commonFixtureArg>=0){
    assert.ok(process.argv.includes("--geometry-only")&&process.argv[commonFixtureArg+1]);
    writeFileSync(join(process.argv[commonFixtureArg+1],"common-"+holeClass+".json"),original);
  }
  if(process.argv.includes("--geometry-only"))continue;
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-common-drill-fixture-"));
  try{
    const input=join(dir,"input.json");
    writeFileSync(input,original);
    const result=reviewCommonDrills(input);
    assert.equal(readFileSync(input,"utf8"),original);
    assert.equal(result.drill.holeClass,holeClass);
    assert.equal(result.drill.platedViaHoles,points.length);
    assert.equal(result.drill.platedComponentHoles,report.expectedDrills.length);
    assert.equal(result.boardSha256,createHash("sha256").update(report.board).digest("hex"));
    assert.equal(result.orderReady,false);
    assert.equal(result.independentDrcExecuted,false);
    assert.equal(result.gerber,undefined);
    assert.equal(result.drc,undefined);
    const gerberOnly=reviewCommonDrills(input,{includeGerbers:true});
    assert.equal(gerberOnly.independentDrcExecuted,false);
    assert.equal(gerberOnly.drc,undefined);
    const output=join(dir,"common-review.zip");
    const options={includeGerbers:true,includeDrc:true,outputPath:output};
    const combined=reviewCommonDrills(input,options);
    assert.equal(combined.format,"pcbwb-common-fabrication-review");
    assert.equal(combined.status,"review-only");
    assert.equal(Object.keys(combined.files).length,11);
    assert.equal(combined.assemblyReview,undefined);
    const assemblyZip=join(dir,"common-parts-review.zip");
    const assembly=reviewCommonDrills(input,{...options,partsReview:true,outputPath:assemblyZip});
    assert.equal(Object.keys(assembly.files).length,14);
    assert.equal(assembly.documentSha256,combined.documentSha256);
    assert.equal(assembly.boardSha256,combined.boardSha256);
    const ar=assembly.assemblyReview;
    assert.equal(ar.count,2);
    assert.equal(ar.revisionSha256,combined.documentSha256);
    assert.equal(ar.scope,"model-datum-only-not-jlcpcb-cpl");
    assert.equal(ar.anchorParity,true);
    assert.equal(ar.modelAngleParity,true);
    for(const key of ["centroidVerified","rotationVerified","assemblyVerified","orderReady"])assert.equal(ar[key],false);
    const expectedTables=commonAssemblyReviewTables(state.document.project,catalog,ar.revisionSha256);
    assert.equal(assembly.files["REVIEW_ONLY-parts.csv"].sha256,createHash("sha256").update(expectedTables.bom).digest("hex"));
    assert.equal(assembly.files["REVIEW_ONLY-placement.csv"].sha256,createHash("sha256").update(expectedTables.placement).digest("hex"));
    const assemblyAudit=JSON.parse(execFileSync("python3",["-c",`import sys, zipfile, hashlib, json
with zipfile.ZipFile(sys.argv[1]) as z:
 m = json.loads(z.read("review-manifest.json"))
 assert sorted(z.namelist()) == sorted([*m["files"], "review-manifest.json"])
 for p, info in m["files"].items():
  data = z.read(p)
  assert len(data) == info["bytes"] and hashlib.sha256(data).hexdigest() == info["sha256"]
 assert z.testzip() is None
 print(z.read("REVIEW_ONLY-anchor-audit.json").decode())`,assemblyZip],{encoding:"utf8"}));
    assert.equal(assemblyAudit.reviewPartsCount,2);
    assert.equal(assemblyAudit.boardSha256,combined.boardSha256);
    assert.equal(assemblyAudit.orderReady,false);
    // Fresh real KiCad HTTP common export for every supported hole class.
    const hostedCommon=JSON.parse(execFileSync("python3",["-c",`
import hashlib, io, json, pathlib, sys, threading, urllib.request, urllib.error, zipfile
from http.server import HTTPServer
from scripts.manufacturing_server import make_handler, COMMON_API, COMMON_FILENAME, common_review_delivery, Rejected
source = pathlib.Path(sys.argv[1]).read_bytes()
archive_path = pathlib.Path(sys.argv[2])
assert common_review_delivery(archive_path, source) == archive_path.read_bytes()
with zipfile.ZipFile(archive_path) as z:
    files = {name: z.read(name) for name in z.namelist()}
def reject(changed, submitted=source):
    bad = archive_path.with_name("bad-delivery.zip")
    with zipfile.ZipFile(bad, "w") as z:
        for name, data in changed.items():
            z.writestr(name, data)
    try:
        common_review_delivery(bad, submitted)
    except Rejected:
        return
    raise AssertionError("accepted invalid common archive")
reject(dict(files, **{"design.json": b"{}"}))
reject(dict(files, **{"unexpected.txt": b"extra"}))
reject({k:v for k,v in files.items() if k != "drc.json"})
for field, value in (("orderReady", True), ("independentDrcExecuted", False), ("documentSha256", "0"*64)):
    m = json.loads(files["review-manifest.json"])
    m[field] = value
    reject(dict(files, **{"review-manifest.json": json.dumps(m).encode()}))
changed_source = json.loads(source)
changed_source["project"]["components"][0]["pcb"]["x"] += 1
reject(files, json.dumps(changed_source).encode())
with HTTPServer(("127.0.0.1", 0), make_handler("http://127.0.0.1:0", pathlib.Path("."))) as server:
    origin = "http://127.0.0.1:" + str(server.server_port)
    server.RequestHandlerClass = make_handler(origin, pathlib.Path("."))
    worker = threading.Thread(target=server.serve_forever)
    worker.start()
    try:
        with urllib.request.urlopen(origin + COMMON_API, timeout=10) as reply:
            assert json.load(reply)["manifestFiles"] == 14
        with urllib.request.urlopen(urllib.request.Request(origin + COMMON_API, method="HEAD"), timeout=10) as reply:
            assert reply.read() == b""
        request = urllib.request.Request(origin + COMMON_API, source,
                   {"Origin": origin, "Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=160) as reply:
            data = reply.read()
            assert reply.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(source).hexdigest()
            assert reply.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(data).hexdigest()
            assert COMMON_FILENAME in reply.headers["Content-Disposition"]
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            m = json.loads(z.read("review-manifest.json"))
            assert json.loads(z.read("design.json")) == json.loads(source)
            assert len(z.namelist()) == 15 and z.testzip() is None
            assert m["assemblyReview"]["orderReady"] is False
        for body, sender, status in ((source, "https://other.test", 403), (b"{}", origin, 422)):
            try:
                urllib.request.urlopen(urllib.request.Request(origin + COMMON_API, body,
                    {"Origin": sender, "Content-Type": "application/json"}), timeout=10)
            except urllib.error.HTTPError as exc:
                assert exc.code == status
            else:
                raise AssertionError("accepted invalid HTTP request")
        print(json.dumps(m))
    finally:
        server.shutdown()
        worker.join()
`,input,assemblyZip],{encoding:"utf8",maxBuffer:4*1024*1024}));
    assert.equal(hostedCommon.documentSha256,assembly.documentSha256);
    assert.equal(hostedCommon.boardSha256,assembly.boardSha256);
    assert.equal(hostedCommon.drill.holeClass,holeClass);
    assert.equal(hostedCommon.assemblyReview.count,2);
    assert.equal(hostedCommon.orderReady,false);
    console.log(JSON.stringify({commonHostedReview:holeClass,files:15,anchorParity:true,orderReady:false}));
    // Browser verifier uses actual KiCad-generated archive bytes, not a synthetic success.
    const {hostedCommonReviewSummary,hostedMixedReviewSummary}=await import("../library/browser-independent-review-project.js");
    const {unzipSync,zipSync}=await import("fflate");
    const source=new TextEncoder().encode(original),archive=new Uint8Array(readFileSync(assemblyZip));
    assert.deepEqual(await hostedCommonReviewSummary(archive,source),{findings:assembly.drc.findings,files:14,
      componentHoles:report.expectedDrills.length,viaHoles:points.length,partsCount:2});
    await assert.rejects(()=>hostedMixedReviewSummary(archive,source,true));
    await assert.rejects(()=>hostedCommonReviewSummary(new Uint8Array(readFileSync(output)),source));
    const stale=JSON.parse(original);stale.project.name+=" changed";
    await assert.rejects(()=>hostedCommonReviewSummary(archive,new TextEncoder().encode(JSON.stringify(stale))));
    for(const mutate of [
      m=>{m.orderReady=true},m=>{m.independentDrcExecuted=false},m=>{m.documentSha256="0".repeat(64)},
      m=>{m.drill.holeClass="wrong"},m=>{m.gerber.mountClass="wrong"},
      m=>{m.gerber.layers["F.Cu"].smdPadFlashes++},m=>{m.assemblyReview.centroidVerified=true}
    ]){
      const entries=unzipSync(archive),name="review-manifest.json",m=JSON.parse(new TextDecoder().decode(entries[name]));
      mutate(m);entries[name]=new TextEncoder().encode(JSON.stringify(m));
      await assert.rejects(()=>hostedCommonReviewSummary(zipSync(entries),source));
    }
    for(const mode of ["missing","changed","extra"]){
      const entries=unzipSync(archive);
      if(mode==="missing")delete entries["drc.json"];
      if(mode==="changed")entries["drc.json"][0]^=1;
      if(mode==="extra")entries["unexpected.txt"]=new Uint8Array([1]);
      await assert.rejects(()=>hostedCommonReviewSummary(zipSync(entries),source));
    }
    console.log("Browser common archive verification passed: "+holeClass);

    const zipAudit=JSON.parse(execFileSync("python3",["-c",`import sys, zipfile, hashlib, json
with zipfile.ZipFile(sys.argv[1]) as z:
 names = z.namelist()
 m = json.loads(z.read("review-manifest.json"))
 assert sorted(names) == sorted([*m["files"], "review-manifest.json"])
 for p, info in m["files"].items():
  data = z.read(p)
  assert len(data) == info["bytes"] and hashlib.sha256(data).hexdigest() == info["sha256"]
 assert z.testzip() is None
 print(json.dumps(m))`,output],{encoding:"utf8"}));
    assert.deepEqual(zipAudit,combined);
    const originalZip=readFileSync(output);
    assert.throws(()=>reviewCommonDrills(input,options),/Refusing existing review output/);
    assert.deepEqual(readFileSync(output),originalZip);
    assert.equal(combined.documentSha256,result.documentSha256);
    assert.equal(combined.boardSha256,result.boardSha256);
    assert.equal(combined.drill.holeClass,holeClass);
    assert.equal(combined.independentDrcExecuted,true);
    assert.equal(combined.drc.errors,0);
    assert.equal(combined.drc.unconnected,0);
    assert.ok(Number.isInteger(combined.drc.findings)&&combined.drc.findings>=0);
    assert.match(combined.drc.sha256,/^[0-9a-f]{64}$/);
    assert.equal(combined.drc.rulesSha256,createHash("sha256").update(referenceReviewRules).digest("hex"));
    if(holeClass==="drill-free"){
      const drcOnly=reviewCommonDrills(input,{includeDrc:true});
      assert.equal(drcOnly.boardSha256,result.boardSha256);
      assert.equal(drcOnly.independentDrcExecuted,true);
      assert.equal(drcOnly.drc.errors,0);
      assert.equal(drcOnly.gerber,undefined);
      const narrow=JSON.parse(original);
      narrow.project.routes[0].width=.1;
      const bad=join(dir,"narrow.json");
      const badSource=JSON.stringify(narrow);
      writeFileSync(bad,badSource);
      // Model-level geometry admits this width, reference DRC minimum is 0.2 mm.
      assert.equal(reviewCommonDrills(bad).independentDrcExecuted,false);
      assert.throws(()=>reviewCommonDrills(bad,{includeDrc:true}),/Independent DRC rejected/);
      const failedZip=join(dir,"narrow.zip");
      assert.throws(()=>reviewCommonDrills(bad,{...options,outputPath:failedZip}),/Independent DRC rejected/);
      assert.equal(existsSync(failedZip),false);
      assert.equal(readFileSync(bad,"utf8"),badSource);
    }
    assert.equal(combined.manufacturingQualified,false);
    assert.equal(combined.orderReady,false);
    const gerber=combined.gerber;
    const smd=report.preview.pads.length-report.expectedDrills.length;
    assert.equal(gerber.mountClass,first===passive.lcsc?"smd-only":second===passive.lcsc?"mixed":"tht-only");
    assert.equal(gerber.frontPasteGeometry.padFlashes,smd);
    assert.equal(gerber.maskGeometry["F.Mask"].smdPadOpenings,smd);
    assert.equal(gerber.maskGeometry["B.Mask"].smdPadOpenings,0);
    for(const item of [gerber.outlineIdentity,gerber.frontPasteGeometry,...Object.values(gerber.layers),...Object.values(gerber.maskGeometry)])
      assert.match(item.sha256,/^[0-9a-f]{64}$/);
    for(const changed of [{...gerber,mountClass:"wrong"},{...gerber,orderReady:true},
      {...gerber,frontPasteGeometry:{...gerber.frontPasteGeometry,padFlashes:smd+1}},
      {...gerber,maskGeometry:{...gerber.maskGeometry,"B.Mask":{...gerber.maskGeometry["B.Mask"],viaOpenings:1}}},
      {...gerber,layers:{...gerber.layers,"F.Cu":{...gerber.layers["F.Cu"],viaFlashes:points.length+1}}}])
      assert.throws(()=>checkCommonGerberAudit(changed,report.preview),/Common Gerber audit mismatch/);
    assert.equal(readFileSync(input,"utf8"),original);
    console.log(JSON.stringify({commonDrillReview:holeClass,drill:result.drill,commonGerberReview:gerber.mountClass,
      pasteFlashes:smd,drc:combined.drc,orderReady:false}));
  }finally{rmSync(dir,{recursive:true,force:true});}
}

 
import {localThtZoneInput,commonZoneInput,commonFourLayerZoneInput,commonZoneSilkInput,reviewCommonZones} from "../scripts/common-zone-review.mjs";
// Synthetic-only local identity; no assertion about any actual supplier part.
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {partReviewRequest,searchResults} from "../site/live-part-search.js";
{
  const lcsc="C999999999999", manufacturer="Synthetic fixture", manufacturerPart="PCBWB-FIXTURE-8", pkg="SOIC-8";
  assert.ok(!catalog.parts.some(p=>p.lcsc===lcsc));
  const candidate={lcsc,manufacturer,manufacturerPart,kind:"ic",value:"FIXTURE",package:pkg,tier:"Extended",
    description:"Synthetic test identity only; never order",identityChecked:"2026-12-15",pinCount:8,
    pinoutEvidence:{lcsc,manufacturer,manufacturerPart,package:pkg,datasheetUrl:"https://example.invalid/drawing",
      orderingUrl:"https://example.invalid/fixture",reference:"Synthetic only",
      pins:Object.fromEntries(Array.from({length:8},(_,i)=>[String(i+1),"P"+(i+1)]))}};
  const [hit]=searchResults({components:[{lcsc:999999999999,mfr:manufacturerPart,package:pkg}]},lcsc,catalog);
  const request=partReviewRequest(hit,lcsc,"2026-12-15T12:00:00.000Z");
  const reference={format:"pcbwb-exact-footprint-reference",version:1,units:"mm",lcsc,manufacturerPart,package:pkg,
    source:"https://example.invalid/drawing",drawing:"Synthetic test only",datum:"Synthetic datum",
    pads:Array.from({length:8},(_,i)=>({pin:String(i+1),x:i<4?-2:2,y:(i%4-1.5)*1.27,width:1,height:.6,rotation:0,shape:"rect"}))};
  const localImporter=importReviewedPart, opts={localImporter};
  assert.deepEqual(parseCommonReviewOptions(["--local-evidence","--gerbers","--drc"]),{localEvidence:true,includeGerbers:true,includeDrc:true});
  assert.throws(()=>parseCommonReviewOptions(["--local-evidence","--local-evidence"]),/Invalid common review options/);
  for(const options of [{localEvidence:true},{localEvidence:true,includeDrc:true},
    {localEvidence:true,includeGerbers:true,includeDrc:true,partsReview:true},{localEvidence:"true"}])
    assert.throws(()=>reviewCommonDrills("unused",options),/Local evidence requires|Invalid common review option|Parts review requires common ZIP output/);
  const reviewOptions={localEvidence:true,includeGerbers:true,includeDrc:true};
  for(const mixed of [false,true]){
    let state=createBlankMixedReviewDocument(catalog,"Synthetic local "+mixed,40,30);
    const blank=JSON.stringify(state.document);
    state=editPersistentMixedReviewDocument(catalog,state.document,{type:"add-local-independent-part",request,candidate,reference},opts);
    state=editPersistentMixedReviewDocument(catalog,state.document,{type:"add-component",lcsc,x:-8,y:0,rotation:0},opts);
    state=editPersistentMixedReviewDocument(catalog,state.document,{type:"add-component",lcsc:mixed?"C158012":lcsc,x:8,y:0,rotation:mixed?180:0},opts);
    const [a,b]=state.document.project.components;
    const from=pin(a.ref,"5"),to=pin(b.ref,"1");
    state=editPersistentMixedReviewDocument(catalog,state.document,{type:"connect-pins",from,to,waypoints:[]},opts);
    state=editPersistentMixedReviewDocument(catalog,state.document,{type:"add-route",from,to,layer:"top",width:.25},opts);
    const original=JSON.stringify(state.document);
    const {report}=openPersistentMixedReviewDocument(catalog,state.document,{includeSingleMountBoard:true,...opts});
    assert.equal(report.preview.ratlines.length,0);
    assert.equal(report.preview.pads.length,mixed?10:16);
    assert.ok(report.board);
    const fixtureArg=process.argv.indexOf("--mixed-fixture-dir");
    if(fixtureArg!==-1){
      assert.ok(process.argv.includes("--geometry-only")&&process.argv[fixtureArg+1]);
      writeFileSync(join(process.argv[fixtureArg+1],mixed?"local-mixed.json":"local-smd.json"),original,{flag:"wx"});
    }
    const dir=mkdtempSync(join(tmpdir(),"pcbwb-local-review-test-"));
    try{
      const input=join(dir,"input.json"), outputPath=join(dir,"review.zip");
      writeFileSync(input,original);
      assert.throws(()=>reviewCommonDrills(input),/registered evidence/);
      const invalid=JSON.parse(original); invalid.evidence[0].preview.previewPads[0].x+=.1;
      writeFileSync(input,JSON.stringify(invalid));
      assert.throws(()=>reviewCommonDrills(input,reviewOptions));
      writeFileSync(input,blank);
      assert.throws(()=>reviewCommonDrills(input,reviewOptions),/requires a used design-local part/);
      writeFileSync(input,original);
      // Explicit four-layer common projection: same pads, logical membership and
      // frozen evidence, with an independently checked inner-layer track.
      const {upgradeCommonFourLayerReviewDocument,openCommonFourLayerReviewDocument}=await import("../site/round-tht-migration.js");
      const four=upgradeCommonFourLayerReviewDocument(catalog,state.document,opts);
      const inner=JSON.parse(JSON.stringify(four.document));
      const start=report.preview.pads.find(p=>p.ref===from.ref&&p.pin===from.pin);
      const finish=report.preview.pads.find(p=>p.ref===to.ref&&p.pin===to.pin);
      inner.project.routes[0].waypoints=[
        {x:-3,y:Number(start.y.toFixed(6)),via:{diameter:.7,drill:.3,toLayer:"inner1"}},
        {x:3,y:Number(finish.y.toFixed(6)),via:{diameter:.7,drill:.3,toLayer:"top"}}
      ];
      const innerReport=openCommonFourLayerReviewDocument(catalog,inner,opts).report;
      assert.deepEqual(innerReport.preview.segments.map(s=>s.layer),["top","inner1","top"]);
      assert.equal(innerReport.expectedVias.length,2);
      assert.equal(innerReport.orderReady,false);
      // Common silk edits reuse the ordinary model without replacing copper.
      const {openCommonSilkReviewDocument,editCommonSilkReviewDocument,openCommonZonedSilkEditorDocument,editCommonZonedSilkEditorDocument,batchCommonZonedSilkEditorDocument}=await import("../site/common-silk-review.js");
      const {reviewCommonSilk}=await import("../scripts/common-silk-review.mjs");
      for(const source of [state.document,inner]){
        const before=JSON.stringify(source);
        const edit=(doc,change)=>editCommonSilkReviewDocument(catalog,doc,change,opts);
        const line={type:"add-silk-line",layer:"bottom",width:.2,from:{x:10,y:-8},to:{x:13,y:-8}};
        let artwork=edit(source,line);
        artwork=edit(artwork.document,{type:"add-silk-label",text:"R1",layer:"top",height:1.2,width:.2,at:{x:-12,y:8}});
        assert.equal(artwork.report.silkStrokes.bottom,1);
        assert.ok(artwork.report.silkStrokes.top>0);
        assert.deepEqual(artwork.document.project.routes,source.project.routes);
        assert.deepEqual(artwork.document.evidence,source.evidence);
        assert.equal(JSON.stringify(source),before);
        assert.equal(openCommonSilkReviewDocument(catalog,artwork.document,opts).report.board,artwork.report.board);
        assert.throws(()=>source.project.schemaVersion===4?openCommonFourLayerReviewDocument(catalog,artwork.document,opts):
          openPersistentMixedReviewDocument(catalog,artwork.document,opts),/existing copper or artwork/);
        assert.throws(()=>edit(artwork.document,{...line,from:{x:100,y:0}}),/outside board/);
        const label=artwork.document.project.silkLabels[0];
        assert.throws(()=>edit(artwork.document,{type:"remove-silk-line",id:label.lineIds[0]}),/owning silk label/);
        const bad=structuredClone(artwork.document);bad.project.silkscreen.find(l=>l.id===label.lineIds[0]).width=.3;
        assert.throws(()=>openCommonSilkReviewDocument(catalog,bad,opts),/stroke mismatch/);
        const changed=edit(artwork.document,{type:"update-silk-label",id:label.id,text:"R2",layer:"top",height:1.2,width:.2,at:{x:-12,y:8}});
        assert.equal(changed.document.project.silkLabels[0].text,"R2");
        const removed=edit(changed.document,{type:"remove-silk-label",id:label.id});
        assert.deepEqual(removed.report.silkStrokes,{top:0,bottom:1});
        assert.deepEqual(edit(removed.document,{type:"remove-silk-line",id:removed.document.project.silkscreen[0].id}).report.silkStrokes,{top:0,bottom:0});
        if(!process.argv.includes("--geometry-only")){
          const silkInput=join(dir,"common-silk-"+source.project.schemaVersion+".json");
          const silkOut=join(dir,"common-silk-"+source.project.schemaVersion);
          const silkBefore=JSON.stringify(artwork.document);
          writeFileSync(silkInput,silkBefore);
          const manifest=reviewCommonSilk(silkInput,silkOut,{localEvidence:true});
          assert.equal(manifest.copperLayers,source.project.schemaVersion===4?4:2);
          assert.equal(manifest.drc.errors,0);assert.equal(manifest.drc.unconnected,0);
          assert.equal(manifest.silkscreenParity.Top.strokes,artwork.report.silkStrokes.top);
          assert.equal(manifest.silkscreenParity.Bot.strokes,1);
          assert.equal(manifest.orderReady,false);
          for(const [file,record] of Object.entries(manifest.files)){
            const bytes=readFileSync(join(silkOut,file));assert.equal(bytes.length,record.bytes);
            assert.equal(createHash("sha256").update(bytes).digest("hex"),record.sha256);
          }
          assert.equal(readFileSync(silkInput,"utf8"),silkBefore);
          assert.throws(()=>reviewCommonSilk(silkInput,silkOut,{localEvidence:true}),/Refusing existing/);
          console.log("Common silk plot parity passed:",mixed?"mixed":"SMD only",manifest.copperLayers);
        }
      }
      // Both inner planes anchor to the same plated through-via. Geometry
      // admission alone is not evidence that the copper actually connects.
      const plane=structuredClone(inner), anchor=inner.project.routes[0].waypoints[0];
      plane.project.zones=["inner1","inner2"].map((layer,i)=>({id:"Z"+(i+1),
        net:inner.project.routes[0].net,layer,clearance:.3,
        bounds:{xMin:anchor.x-1.2,xMax:anchor.x+1.2,yMin:anchor.y-1.2,yMax:anchor.y+1.2}}));
      // Same exact source snapshot for both copper and artwork, both stacks.
      const verifyCombined=async(source,fourLayer)=>{
        const original=JSON.stringify(source),suffix=fourLayer?"4":"2";
        const bare=structuredClone(source);delete bare.project.zones;
        let artwork=editCommonSilkReviewDocument(catalog,bare,{type:"add-silk-line",layer:"bottom",width:.2,from:{x:10,y:-8},to:{x:13,y:-8}},opts);
        artwork=editCommonSilkReviewDocument(catalog,artwork.document,{type:"add-silk-label",text:"R1",layer:"top",height:1.2,width:.2,at:{x:-12,y:8}},opts);
        const full=structuredClone(artwork.document);full.project.zones=structuredClone(source.project.zones);
        const snapshot=JSON.stringify(full),options={localEvidence:true,fourLayer,includeGerbers:true,includeSilk:true};
        // The browser model edits either feature without discarding the other.
        const opened=openCommonZonedSilkEditorDocument(catalog,full,opts);
        assert.deepEqual(opened.document,full);assert.equal(opened.report.board,null);
        const route=full.project.routes.at(-1);
        const physicalEdit=(doc,change)=>editCommonZonedSilkEditorDocument(catalog,doc,change,opts);
        const keepArtwork=doc=>{
          for(const k of ["zones","silkscreen","silkLabels","nets"])assert.deepEqual(doc.project[k],full.project[k]);
          assert.deepEqual(doc.evidence,full.evidence);
        };
        const updated=physicalEdit(full,{type:"update-route",id:route.id,layer:route.layer,width:route.width,waypoints:route.waypoints});
        assert.deepEqual(updated.document,full);
        const removedRoute=physicalEdit(full,{type:"remove-route",id:route.id});
        keepArtwork(removedRoute.document);
        assert.equal(removedRoute.document.project.routes.length,full.project.routes.length-1);
        assert.equal(removedRoute.report.board,null);
        const restoredRoute=physicalEdit(removedRoute.document,{type:"add-route",from:route.from,to:route.to,
          layer:route.layer,width:route.width,waypoints:route.waypoints});
        keepArtwork(restoredRoute.document);
        const {id:oldRouteId,...oldGeometry}=route,{id:newRouteId,...newGeometry}=restoredRoute.document.project.routes.at(-1);
        assert.deepEqual(newGeometry,oldGeometry);
        assert.deepEqual(restoredRoute.report.preview,opened.report.preview);
        assert.throws(()=>physicalEdit(full,{type:"update-route",id:route.id,layer:"inner3",width:route.width,waypoints:route.waypoints}));
        assert.throws(()=>physicalEdit(full,{type:"update-route",id:route.id,layer:route.layer,width:0,waypoints:route.waypoints}));
        assert.throws(()=>physicalEdit(full,{type:"add-route",from:route.from,to:route.from,layer:route.layer,width:route.width,waypoints:[]}));
        const c=full.project.components.find(c=>c.ref===route.from.ref);
        const place={type:"place",ref:c.ref,view:"pcb",...c.pcb};
        assert.throws(()=>physicalEdit(full,place),/Remove attached routes/);
        let detached=full;
        for(const r of full.project.routes.filter(r=>r.from.ref===c.ref||r.to.ref===c.ref))
          detached=physicalEdit(detached,{type:"remove-route",id:r.id}).document;
        const moved=physicalEdit(detached,{...place,x:c.pcb.x*.99});
        keepArtwork(moved.document);
        assert.equal(moved.document.project.components.find(v=>v.ref===c.ref).pcb.x,c.pcb.x*.99);
        assert.deepEqual(moved.document.project.routes,detached.project.routes);
        assert.equal(JSON.stringify(full),snapshot);
        const zone=full.project.zones[0];
        const changed=editCommonZonedSilkEditorDocument(catalog,full,{type:"update-zone",...zone,clearance:.35},opts);
        assert.deepEqual(changed.document.project.silkscreen,full.project.silkscreen);
        assert.deepEqual(changed.document.project.silkLabels,full.project.silkLabels);
        assert.equal(changed.document.project.zones[0].clearance,.35);
        const restored=editCommonZonedSilkEditorDocument(catalog,changed.document,{type:"update-zone",...zone},opts);
        assert.deepEqual(restored.document,full);
        const newLine={type:"add-silk-line",layer:"top",width:.2,from:{x:-3,y:8},to:{x:0,y:8}};
        const batchEdits=[{type:"remove-route",id:route.id},newLine];
        const batched=batchCommonZonedSilkEditorDocument(catalog,full,batchEdits,opts);
        assert.deepEqual(batched,physicalEdit(physicalEdit(full,batchEdits[0]).document,newLine));
        assert.deepEqual(batched.document.evidence,full.evidence);
        assert.deepEqual(batched.document.project.zones,full.project.zones);
        assert.throws(()=>batchCommonZonedSilkEditorDocument(catalog,full,[batchEdits[0],{type:"remove-route",id:"missing"}],opts),/edit 2 rejected/);
        assert.throws(()=>batchCommonZonedSilkEditorDocument(catalog,full,[],opts));
        assert.throws(()=>batchCommonZonedSilkEditorDocument(catalog,full,Array(17).fill(newLine),opts));
        assert.throws(()=>batchCommonZonedSilkEditorDocument(catalog,full,[{type:"bad",text:"x".repeat(64000)}],opts));
        assert.equal(JSON.stringify(full),snapshot);
        const edited=editCommonZonedSilkEditorDocument(catalog,full,newLine,opts);
        assert.deepEqual(edited.document.project.zones,full.project.zones);
        assert.deepEqual(edited.document.project.routes,full.project.routes);
        assert.deepEqual(edited.document.evidence,full.evidence);
        const last=edited.document.project.silkscreen.at(-1);
        assert.deepEqual(editCommonZonedSilkEditorDocument(catalog,edited.document,{type:"remove-silk-line",id:last.id},opts).document,full);
        assert.throws(()=>editCommonZonedSilkEditorDocument(catalog,full,{type:"update-zone",...zone,net:"NONEXISTENT"},opts));
        assert.throws(()=>editCommonZonedSilkEditorDocument(catalog,full,{...newLine,to:{x:100,y:8}},opts));
        let noZones=full;
        for(const z of full.project.zones)noZones=editCommonZonedSilkEditorDocument(catalog,noZones,{type:"remove-zone",id:z.id},opts).document;
        assert.equal(noZones.project.zones,undefined);
        assert.equal(typeof openCommonZonedSilkEditorDocument(catalog,noZones,opts).report.board,"string");
        const {id:zoneId,...zoneFields}=zone;
        const readded=editCommonZonedSilkEditorDocument(catalog,noZones,{type:"add-zone",...zoneFields},opts);
        assert.equal(readded.document.project.zones.length,1);
        assert.deepEqual(readded.document.project.silkscreen,full.project.silkscreen);
        assert.equal(readded.report.board,null);
        assert.equal(JSON.stringify(full),snapshot);
        const admitted=commonZoneSilkInput(catalog,full,options);
        assert.deepEqual(admitted.document,full);assert.equal(admitted.board,artwork.report.board);
        assert.deepEqual(admitted.silkStrokes,artwork.report.silkStrokes);
        assert.throws(()=>commonZoneSilkInput(catalog,source,options),/nonempty artwork/);
        const broken=structuredClone(full);broken.project.silkscreen[0].from.x=100;
        assert.throws(()=>commonZoneSilkInput(catalog,broken,options));
        assert.throws(()=>commonZoneSilkInput(catalog,full,{...options,fourLayer:!fourLayer}));
        assert.equal(JSON.stringify(full),snapshot);assert.equal(JSON.stringify(source),original);
        if(process.argv.includes("--geometry-only"))return;
        const file=join(dir,"combined-"+suffix+".json"),zip=join(dir,"combined-"+suffix+".zip");
        writeFileSync(file,snapshot);
        assert.throws(()=>reviewCommonZones(file,zip,{...options,includeGerbers:false}),/requires Gerber/);
        assert.throws(()=>reviewCommonZones(file,zip,{...options,includeSilk:false}));
        assert.equal(existsSync(zip),false);
        const manifest=reviewCommonZones(file,zip,options);
        assert.equal(manifest.format,"pcbwb-common-zoned-silk-review");
        assert.equal(manifest.copperLayers,fourLayer?4:2);
        assert.equal(manifest.drc.errors,0);assert.equal(manifest.drc.unconnected,0);
        assert.equal(manifest.orderReady,false);assert.equal(manifest.silkQualified,false);
        assert.equal(manifest.plotEvidence.silkscreenParity.Top.strokes,admitted.silkStrokes.top);
        assert.equal(manifest.plotEvidence.silkscreenParity.Bot.strokes,admitted.silkStrokes.bottom);
        assert.equal(manifest.plotEvidence.filledBoardSha256,manifest.files["reference.kicad_pcb"].sha256);
        assert.equal(Object.keys(manifest.files).filter(p=>p.startsWith("plots/")).length,fourLayer?9:7);
        assert.equal(Object.keys(manifest.files).filter(p=>p.startsWith("legend/")).length,2);
        for(const record of Object.values(manifest.plotEvidence.silkscreenParity))
          assert.equal(record.sha256,manifest.files[record.file].sha256);
        assert.equal(readFileSync(file,"utf8"),snapshot);
        assert.throws(()=>reviewCommonZones(file,zip,options),/Refusing existing/);
        // Exercise delivery on the actual KiCad-generated combined archive.
        const delivered=execFileSync("python3",["-c",
          "import json,sys; from pathlib import Path; from scripts.manufacturing_server import common_zone_plot_delivery; sys.stdout.buffer.write(common_zone_plot_delivery(Path(sys.argv[1]),json.load(open(sys.argv[2])),True,four_layer=sys.argv[3]=='4',include_silk=True))",
          zip,file,suffix],{maxBuffer:80*1024*1024});
        assert.deepEqual(delivered,readFileSync(zip));
        assert.throws(()=>execFileSync("python3",["-c",
          "import json,sys; from pathlib import Path; from scripts.manufacturing_server import common_zone_plot_delivery; common_zone_plot_delivery(Path(sys.argv[1]),json.load(open(sys.argv[2])),True,four_layer=sys.argv[3]=='4')",
          zip,file,suffix],{stdio:"pipe"}));
        const {hostedCommonZonedSilkPlotSummary,hostedCommonZonePlotSummary}=await import("../library/browser-independent-review-project.js");
        const bytes=new Uint8Array(delivered),encode=v=>new TextEncoder().encode(JSON.stringify(v));
        const request=encode({document:full,localEvidence:true});
        const summary=await hostedCommonZonedSilkPlotSummary(bytes,request,{fourLayer});
        assert.equal(summary.zoneCount,full.project.zones.length);
        assert.deepEqual(summary.silkStrokes,admitted.silkStrokes);
        await assert.rejects(()=>hostedCommonZonePlotSummary(bytes,request,{fourLayer}));
        await assert.rejects(()=>hostedCommonZonedSilkPlotSummary(bytes,request,{fourLayer:!fourLayer}));
        await assert.rejects(()=>hostedCommonZonedSilkPlotSummary(bytes,encode({document:full,localEvidence:false}),{fourLayer}));
        const {unzipSync,zipSync}=await import("fflate");
        for(const mutate of [
          (files,m)=>{m.silkQualified=true;},
          (files,m)=>{m.plotEvidence.silkscreenParity.Top.strokes++;},
          (files,m)=>{m.plotEvidence.silkscreenParity.Bot.file=m.plotEvidence.silkscreenParity.Top.file;},
          (files,m)=>{m.plotEvidence.silkscreenParity.Bot.side="Top";},
          (files,m)=>{files[m.plotEvidence.silkscreenParity.Top.file][0]^=1;},
          (files,m)=>{delete files[m.plotEvidence.silkscreenParity.Top.file];},
          (files,m)=>{m.orderReady=true;},
        ]){
          const files=unzipSync(bytes),m=JSON.parse(new TextDecoder().decode(files["review-manifest.json"]));
          mutate(files,m);files["review-manifest.json"]=encode(m);
          await assert.rejects(()=>hostedCommonZonedSilkPlotSummary(zipSync(files),request,{fourLayer}));
        }
        // Separate opt-in assembly archive; the existing hosted inventory stays unchanged.
        const assemblyZip=join(dir,"combined-parts-"+suffix+".zip");
        assert.throws(()=>reviewCommonZones(file,assemblyZip,{...options,partsReview:true,includeGerbers:false}),/requires silk and Gerber/);
        assert.throws(()=>reviewCommonZones(file,assemblyZip,{...options,partsReview:true,includeSilk:false}),/requires silk and Gerber/);
        assert.equal(existsSync(assemblyZip),false);
        assert.equal(manifest.assemblyReview,undefined);
        const assembly=reviewCommonZones(file,assemblyZip,{...options,partsReview:true});
        const ar=assembly.assemblyReview;
        assert.equal(ar.count,full.project.components.length);
        assert.equal(ar.revisionSha256,assembly.files["design.json"].sha256);
        assert.equal(ar.boardSha256,assembly.files["reference.kicad_pcb"].sha256);
        assert.equal(ar.boardSha256,assembly.plotEvidence.filledBoardSha256);
        assert.equal(ar.anchorParity,true);assert.equal(ar.modelAngleParity,true);
        for(const key of ["centroidVerified","rotationVerified","partIdentityVerified","sourceAuthenticityVerified","assemblyVerified","orderReady"])
          assert.equal(ar[key],false);
        const assemblyFiles=unzipSync(new Uint8Array(readFileSync(assemblyZip)));
        const audit=JSON.parse(new TextDecoder().decode(assemblyFiles["REVIEW_ONLY-anchor-audit.json"]));
        assert.equal(audit.boardSha256,ar.boardSha256);
        assert.equal(audit.reviewPartsCount,ar.count);
        assert.equal(audit.reviewPartsSha256,assembly.files["REVIEW_ONLY-parts.csv"].sha256);
        assert.equal(audit.placementSha256,assembly.files["REVIEW_ONLY-placement.csv"].sha256);
        assert.equal(audit.orderReady,false);
        assert.deepEqual(audit.placements.map(p=>p.ref).sort(),full.project.components.map(p=>p.ref).sort());
        for(const [name,record] of Object.entries(assembly.files)){
          assert.equal(assemblyFiles[name].length,record.bytes);
          assert.equal(createHash("sha256").update(assemblyFiles[name]).digest("hex"),record.sha256);
        }
        assert.throws(()=>reviewCommonZones(file,assemblyZip,{...options,partsReview:true}),/Refusing existing/);
        assert.equal(readFileSync(file,"utf8"),snapshot);
        assert.equal(JSON.stringify(full),snapshot);
        await assert.rejects(()=>hostedCommonZonedSilkPlotSummary(new Uint8Array(readFileSync(assemblyZip)),request,{fourLayer}));
        const {hostedCommonArtworkPartsSummary}=await import("../library/browser-independent-review-project.js");
        const partsBytes=new Uint8Array(readFileSync(assemblyZip));
        const browserParts=await hostedCommonArtworkPartsSummary(partsBytes,request,{fourLayer});
        assert.equal(browserParts.partCount,ar.count);
        assert.equal(browserParts.zoneCount,full.project.zones.length);
        await assert.rejects(()=>hostedCommonArtworkPartsSummary(bytes,request,{fourLayer}));
        await assert.rejects(()=>hostedCommonArtworkPartsSummary(partsBytes,request,{fourLayer:!fourLayer}));
        await assert.rejects(()=>hostedCommonArtworkPartsSummary(partsBytes,encode({document:full,localEvidence:false}),{fourLayer}));
        for(const mode of ["missing","promoted","rehashed-ref","rehashed-board","rehashed-bom"]){
          const changed=unzipSync(partsBytes);
          const manifest=JSON.parse(new TextDecoder().decode(changed["review-manifest.json"]));
          const auditName="REVIEW_ONLY-anchor-audit.json";
          if(mode==="missing")delete changed[auditName];
          if(mode==="promoted")manifest.assemblyReview.centroidVerified=true;
          if(mode==="rehashed-bom"){
            const name="REVIEW_ONLY-parts.csv";
            const raw=new TextDecoder().decode(changed[name]);
            // Synthetic fixtures may already use the maximum valid-looking LCSC ID.
            const changedText=raw.replace(/"C[1-9][0-9]*"/,id=>id==='"C999999999999"'?'"C999999999998"':'"C999999999999"');
            assert.notEqual(changedText,raw);
            changed[name]=new TextEncoder().encode(changedText);
            const sha=createHash("sha256").update(changed[name]).digest("hex");
            manifest.files[name]={bytes:changed[name].length,sha256:sha};
            const a=JSON.parse(new TextDecoder().decode(changed[auditName]));
            a.reviewPartsSha256=sha;
            changed[auditName]=encode(a);
            manifest.files[auditName]={bytes:changed[auditName].length,sha256:createHash("sha256").update(changed[auditName]).digest("hex")};
          }else if(mode.startsWith("rehashed")){
            const a=JSON.parse(new TextDecoder().decode(changed[auditName]));
            if(mode==="rehashed-ref")a.placements[0].ref="UNEXPECTED";
            else a.boardSha256="0".repeat(64);
            changed[auditName]=encode(a);
            manifest.files[auditName]={bytes:changed[auditName].length,sha256:createHash("sha256").update(changed[auditName]).digest("hex")};
          }
          changed["review-manifest.json"]=encode(manifest);
          await assert.rejects(()=>hostedCommonArtworkPartsSummary(zipSync(changed),request,{fourLayer}),mode);
        }
        console.log("Combined browser parts review archive passed:",mixed?"mixed":"SMD only",suffix);
        // Separate authenticated parts ZIP: fresh server generation and delivery.
        const partsHost=JSON.parse(execFileSync("python3",["-c",`
import base64, hashlib, io, json, pathlib, sys, threading, urllib.request, urllib.error, zipfile
from http.server import HTTPServer
from scripts.manufacturing_server import make_handler, COMMON_ARTWORK_PARTS_API, COMMON_ARTWORK_CORRECTION_API, COMMON_ARTWORK_VARIANT_API
doc = json.loads(pathlib.Path(sys.argv[1]).read_bytes())
source = json.dumps({"document":doc,"localEvidence":True}).encode()
password = "x"*32
auth = "Basic " + base64.b64encode(("pcbwb:"+password).encode()).decode()
with HTTPServer(("127.0.0.1",0),make_handler("http://unused",pathlib.Path("."))) as server:
    origin = "http://127.0.0.1:"+str(server.server_port)
    server.RequestHandlerClass = make_handler(origin,pathlib.Path("."),password=password)
    worker = threading.Thread(target=server.serve_forever)
    worker.start()
    try:
        url = origin+COMMON_ARTWORK_PARTS_API
        def rejected(req, code):
            try:
                urllib.request.urlopen(req,timeout=10)
            except urllib.error.HTTPError as exc:
                assert exc.code == code, (exc.code, code)
            else:
                raise AssertionError("Unexpected admission")
        rejected(urllib.request.Request(url),401)
        headers = {"Authorization":auth}
        with urllib.request.urlopen(urllib.request.Request(url,headers=headers),timeout=10) as reply:
            info = json.load(reply)
            assert info["partsReview"] is True and info["correctionsRequired"] is True
            assert info["orderReady"] is False and info["assemblyVerified"] is False
        with urllib.request.urlopen(urllib.request.Request(url,headers=headers,method="HEAD"),timeout=10) as reply:
            assert reply.status == 200 and reply.read() == b""
        headers.update({"Origin":"https://wrong.invalid","Content-Type":"application/json"})
        rejected(urllib.request.Request(url,source,headers),403)
        headers["Origin"] = origin
        rejected(urllib.request.Request(url,b"{}",headers),422)
        with urllib.request.urlopen(urllib.request.Request(url,source,headers),timeout=200) as reply:
            assert reply.headers.get_content_type() == "application/zip"
            assert "DO-NOT-ORDER" in reply.headers["Content-Disposition"]
            assert reply.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(source).hexdigest()
            data = reply.read()
            assert reply.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(data).hexdigest()
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            m = json.loads(z.read("review-manifest.json"))
            assert len(z.namelist()) == (21 if doc["project"]["schemaVersion"] == 4 else 19)
            assert json.loads(z.read("design.json")) == doc
            assert m["orderReady"] is False and m["localEvidence"] is True
            assert m["drc"]["errors"] == m["drc"]["unconnected"] == 0
            assert set(z.namelist()) == set(m["files"]) | {"review-manifest.json"}
            for name, record in m["files"].items():
                assert hashlib.sha256(z.read(name)).hexdigest() == record["sha256"]
        correction_url = origin+COMMON_ARTWORK_CORRECTION_API
        rejected(urllib.request.Request(correction_url),401)
        with urllib.request.urlopen(urllib.request.Request(correction_url,headers=headers),timeout=10) as reply:
            capability = json.load(reply)
            assert capability["requiresLatestPartsSnapshot"] is True and capability["orderReady"] is False
        with urllib.request.urlopen(urllib.request.Request(correction_url,headers=headers,method="HEAD"),timeout=10) as reply:
            assert reply.status == 200 and reply.read() == b""
        from scripts.common_artwork_assembly_candidate import review
        import tempfile, csv
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp)/"source.zip"
            path.write_bytes(data)
            evidence = review(path)
            for row in evidence["placements"]:
                row.update(offsetXmm=.1,offsetYmm=-.2,angleOffsetDeg=15,
                           datumSource="Synthetic test datum",orientationSource="Synthetic test rotation")
            expected_zip = pathlib.Path(tmp)/"expected.zip"
            expected = review(path,evidence,verify_origin=True,jlcpcb_review_zip=expected_zip)
            request = {"bundleSha256":hashlib.sha256(data).hexdigest(),"corrections":evidence}
            payload = json.dumps(request).encode()
            rejected(urllib.request.Request(correction_url,payload,{**headers,"Origin":"https://wrong.invalid"}),403)
            rejected(urllib.request.Request(correction_url,payload,{"Origin":origin,"Content-Type":"application/json"}),401)
            rejected(urllib.request.Request(correction_url,json.dumps({**request,"bundleSha256":"0"*64}).encode(),headers),422)
            rejected(urllib.request.Request(correction_url,json.dumps({**request,"archive":"client PCB"}).encode(),headers),422)
            for key in ("boardSha256","revisionSha256","reviewManifestSha256"):
                bad = {**evidence,key:"0"*64}
                rejected(urllib.request.Request(correction_url,json.dumps({**request,"corrections":bad}).encode(),headers),422)
            with urllib.request.urlopen(urllib.request.Request(correction_url,payload,headers),timeout=200) as reply:
                assert reply.headers.get_content_type() == "application/zip"
                assert "DO-NOT-ORDER" in reply.headers["Content-Disposition"]
                assert reply.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(payload).hexdigest()
                tables = reply.read()
                assert reply.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(tables).hexdigest()
            with zipfile.ZipFile(io.BytesIO(tables)) as z, zipfile.ZipFile(expected_zip) as local:
                assert len(z.namelist()) == 5 and set(z.namelist()) == set(local.namelist())
                assert all(z.read(n) == local.read(n) for n in z.namelist())
                review_report = json.loads(z.read("correction-review.json"))
                assert review_report["freshIndependentPosAudit"] is True
                assert review_report["freshGerberOutlineAudit"] is True and review_report["orderReady"] is False
                cpl = list(csv.DictReader(io.StringIO(z.read("REVIEW_ONLY-JLCPCB-CPL.csv").decode())))
                assert len(cpl) == len(expected["placements"])
            variant_url = origin+COMMON_ARTWORK_VARIANT_API
            rejected(urllib.request.Request(variant_url),401)
            with urllib.request.urlopen(urllib.request.Request(variant_url,headers=headers),timeout=10) as reply:
                cap = json.load(reply)
                assert cap["service"] == "pcbwb-common-artwork-variant-v1"
                assert cap["requiresLatestPartsSnapshot"] is True and cap["pasteAdjusted"] is False
            with urllib.request.urlopen(urllib.request.Request(variant_url,headers=headers,method="HEAD"),timeout=10) as reply:
                assert reply.status == 200 and reply.read() == b""
            omitted = expected["placements"][0]["ref"]
            selection = {"format":"pcbwb-common-artwork-assembly-variant-input","version":1,
                         **{k:evidence[k] for k in ("revisionSha256","boardSha256","reviewManifestSha256")},
                         "excludedRefs":[omitted]}
            variant_request = {**request,"selection":selection}
            variant_payload = json.dumps(variant_request).encode()
            rejected(urllib.request.Request(variant_url,variant_payload,{**headers,"Origin":"https://wrong.invalid"}),403)
            rejected(urllib.request.Request(variant_url,variant_payload,{"Origin":origin,"Content-Type":"application/json"}),401)
            rejected(urllib.request.Request(variant_url,payload,headers),422)
            rejected(urllib.request.Request(correction_url,variant_payload,headers),422)
            rejected(urllib.request.Request(variant_url,json.dumps({**variant_request,"bundleSha256":"0"*64}).encode(),headers),422)
            rejected(urllib.request.Request(variant_url,json.dumps({**variant_request,"selection":{**selection,"boardSha256":"0"*64}}).encode(),headers),422)
            with urllib.request.urlopen(urllib.request.Request(variant_url,variant_payload,headers),timeout=200) as reply:
                assert reply.headers.get_content_type() == "application/zip"
                assert "VARIANT-DO-NOT-ORDER" in reply.headers["Content-Disposition"]
                assert reply.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(variant_payload).hexdigest()
                variant_data = reply.read()
                assert reply.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(variant_data).hexdigest()
            with zipfile.ZipFile(io.BytesIO(variant_data)) as z, zipfile.ZipFile(expected_zip) as local:
                vm = json.loads(z.read("review-manifest.json"))
                assert vm["format"] == "pcbwb-common-jlcpcb-variant-review"
                assert vm["excludedRefs"] == [omitted]
                assert vm["sourceCount"] == len(expected["placements"]) and vm["count"] == vm["sourceCount"]-1
                assert all(vm[k] is False for k in ("orderReady","assemblyVerified","pasteAdjusted","physicalDesignChanged"))
                assert set(z.namelist()) == set(vm["files"]) | {"review-manifest.json"}
                assert all(hashlib.sha256(z.read(n)).hexdigest() == rec["sha256"] and len(z.read(n)) == rec["bytes"] for n,rec in vm["files"].items())
                assert json.loads(z.read("assembly-variant.json")) == selection
                assert z.read("correction-review.json") == local.read("correction-review.json")
                for table in ("REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv"):
                    parse = lambda src: list(csv.DictReader(io.StringIO(src.read(table).decode())))
                    assert parse(z) == [row for row in parse(local) if row["Designator"] != omitted]
                    assert vm["fullTableSha256"][table] == hashlib.sha256(local.read(table)).hexdigest()
            # A new parts attempt invalidates the previous slot even on rejection.
            rejected(urllib.request.Request(url,b"{}",headers),422)
            rejected(urllib.request.Request(correction_url,payload,headers),422)
            rejected(urllib.request.Request(variant_url,variant_payload,headers),422)
            assert path.read_bytes() == data
        print(json.dumps(m))
    finally:
        server.shutdown()
        worker.join()
`,file],{encoding:"utf8",timeout:360000,maxBuffer:5*1024*1024}));
        assert.equal(partsHost.assemblyReview.count,ar.count);
        assert.equal(partsHost.assemblyReview.anchorParity,true);
        assert.equal(partsHost.assemblyReview.modelAngleParity,true);
        assert.equal(partsHost.assemblyReview.centroidVerified,false);
        assert.equal(partsHost.assemblyReview.rotationVerified,false);
        assert.equal(partsHost.assemblyReview.orderReady,false);
        const deliveryScript="import json,sys; from pathlib import Path; from scripts.manufacturing_server import common_zone_plot_delivery; sys.stdout.buffer.write(common_zone_plot_delivery(Path(sys.argv[1]),json.load(open(sys.argv[2])),True,four_layer=sys.argv[3]=='4',include_silk=True,include_parts=sys.argv[4]=='parts'))";
        const delivery=(path,mode)=>execFileSync("python3",["-c",deliveryScript,path,file,suffix,mode],{stdio:"pipe",timeout:120000,maxBuffer:80*1024*1024});
        assert.deepEqual(delivery(assemblyZip,"parts"),readFileSync(assemblyZip));
        assert.throws(()=>delivery(zip,"parts"));
        assert.throws(()=>delivery(assemblyZip,"ordinary"));
        const partsTampered=unzipSync(new Uint8Array(readFileSync(assemblyZip)));
        const partsManifest=JSON.parse(new TextDecoder().decode(partsTampered["review-manifest.json"]));
        partsManifest.assemblyReview.centroidVerified=true;
        partsTampered["review-manifest.json"]=encode(partsManifest);
        const partsTamperedPath=join(dir,"parts-host-tamper-"+suffix+".zip");
        writeFileSync(partsTamperedPath,zipSync(partsTampered));
        assert.throws(()=>delivery(partsTamperedPath,"parts"));
        console.log("Combined hosted parts-review archive passed:",mixed?"mixed":"SMD only",suffix);
        // Fresh POS audit and explicit correction review on the same immutable archive.
        const beforeCorrection=readFileSync(assemblyZip);
        const correctionPath=join(dir,"combined-corrections-"+suffix+".json");
        const runCorrection=(zip=assemblyZip,extra=[])=>JSON.parse(execFileSync("python3",
          ["-m","scripts.common_artwork_assembly_candidate",zip,...extra],{cwd:fileURLToPath(new URL("../",import.meta.url)),encoding:"utf8",stdio:"pipe",timeout:120000}));
        const template=runCorrection();
        assert.deepEqual(browserParts.correctionTemplate,template);
        assert.equal(template.format,"pcbwb-common-artwork-assembly-correction-input");
        assert.equal(template.reviewManifestSha256,createHash("sha256").update(assemblyFiles["review-manifest.json"]).digest("hex"));
        assert.equal(template.boardSha256,ar.boardSha256);
        assert.equal(template.revisionSha256,ar.revisionSha256);
        assert.equal(template.placements.length,ar.count);
        for(const row of template.placements){
          for(const key of ["offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"])assert.equal(row[key],null);
          Object.assign(row,{offsetXmm:.1,offsetYmm:-.2,angleOffsetDeg:15,
            datumSource:"Synthetic regression datum",orientationSource:"Synthetic regression orientation"});
        }
        writeFileSync(correctionPath,JSON.stringify(template));
        const corrected=runCorrection(assemblyZip,["--corrections",correctionPath]);
        assert.equal(corrected.format,"pcbwb-common-artwork-assembly-correction-review");
        assert.equal(corrected.freshIndependentPosAudit,true);
        for(const key of ["freshIndependentDrc","freshGerberAudit","centroidVerified","rotationVerified","sourceAuthenticated","partIdentityVerified","assemblyVerified","orderReady"])
          assert.equal(corrected[key],false);
        for(const row of corrected.placements){
          const p=audit.placements.find(a=>a.ref===row.ref);
          const [dx,dy]=[[.1,-.2],[.2,.1],[-.1,.2],[-.2,-.1]][p.modelRotationDeg/90];
          assert.ok(Math.abs(row.candidateXmm-p.kiCadXmm-dx)<.000001);
          assert.ok(Math.abs(row.candidateYmm-p.kiCadYmm-dy)<.000001);
          assert.equal(row.candidateRotationDeg,(p.modelRotationDeg+15)%360);
        }
        const framed=runCorrection(assemblyZip,["--corrections",correctionPath,"--verify-origin"]);
        assert.equal(framed.freshGerberOutlineAudit,true);
        assert.equal(framed.freshGerberAudit,false);
        assert.equal(framed.orderReady,false);
        assert.deepEqual(framed.placements,corrected.placements);
        const frame=framed.gerberOutlineFrame;
        assert.equal(frame.posAndGerberOutlineFrameVerified,true);
        assert.equal(frame.factoryOriginVerified,false);
        assert.deepEqual(frame.modelCenterInPosAndGerberMm,[100,-100]);
        assert.equal(frame.sha256,assembly.files[frame.file].sha256);
        assert.equal(Number(frame.outlineGeometry.widthMm),full.project.board.width);
        assert.equal(Number(frame.outlineGeometry.heightMm),full.project.board.height);
        assert.throws(()=>runCorrection(assemblyZip,["--verify-origin"]),/Origin audit requires explicit corrections/);
        // Standard headers, actual CSV parsing, source and output bindings.
        const jlcZip=join(dir,"DO-NOT-ORDER-jlcpcb-"+suffix+".zip");
        assert.throws(()=>runCorrection(assemblyZip,["--corrections",correctionPath,"--jlcpcb-review-zip",jlcZip]),/requires corrections and --verify-origin/);
        assert.equal(existsSync(jlcZip),false);
        const jlc=runCorrection(assemblyZip,["--corrections",correctionPath,"--verify-origin","--jlcpcb-review-zip",jlcZip]);
        const jlcBytes=readFileSync(jlcZip), jf=unzipSync(new Uint8Array(jlcBytes));
        assert.deepEqual(Object.keys(jf).sort(),["DO_NOT_ORDER.txt","REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv","correction-review.json","review-manifest.json"].sort());
        const jm=JSON.parse(new TextDecoder().decode(jf["review-manifest.json"]));
        assert.deepEqual(jm,jlc.jlcpcbTableReview);
        assert.equal(jm.format,"pcbwb-common-jlcpcb-table-review");
        assert.equal(jm.reviewManifestSha256,framed.reviewManifestSha256);
        assert.equal(jm.boardSha256,ar.boardSha256);
        assert.equal(jm.revisionSha256,ar.revisionSha256);
        assert.equal(jm.sourceBomSha256,framed.bomSha256);
        assert.equal(jm.sourcePlacementSha256,framed.placementSha256);
        assert.equal(jm.count,ar.count);
        for(const key of ["centroidVerified","rotationVerified","assemblyVerified","orderReady","partIdentityVerified","sourceAuthenticated","factoryOriginVerified","stockVerified"])assert.equal(jm[key],false);
        assert.deepEqual(Object.keys(jm.files).sort(),Object.keys(jf).filter(n=>n!=="review-manifest.json").sort());
        for(const [name,record] of Object.entries(jm.files)){
          assert.equal(record.bytes,jf[name].length);
          assert.equal(record.sha256,createHash("sha256").update(jf[name]).digest("hex"));
        }
        assert.deepEqual(JSON.parse(new TextDecoder().decode(jf["correction-review.json"])),framed);
        const {hostedCommonCorrectionSummary,hostedCommonVariantSummary}=await import("../library/browser-independent-review-project.js");
        const tableBytes=new Uint8Array(jlcBytes);
        assert.deepEqual(await hostedCommonCorrectionSummary(tableBytes,template,browserParts.correctionSnapshot),{count:ar.count,orderReady:false});
        const wrong=structuredClone(template);wrong.placements[0].offsetXmm+=1;
        await assert.rejects(()=>hostedCommonCorrectionSummary(tableBytes,wrong,browserParts.correctionSnapshot));
        for(const mode of ["missing","promoted","rehashed-cpl","rehashed-bom","rehashed-report"]){
          const changed=unzipSync(tableBytes), manifest=JSON.parse(new TextDecoder().decode(changed["review-manifest.json"]));
          if(mode==="missing")delete changed["DO_NOT_ORDER.txt"];
          else if(mode==="promoted")manifest.orderReady=true;
          else{
            const name=mode==="rehashed-cpl"?"REVIEW_ONLY-JLCPCB-CPL.csv":mode==="rehashed-bom"?"REVIEW_ONLY-JLCPCB-BOM.csv":"correction-review.json";
            const raw=new TextDecoder().decode(changed[name]);
            if(mode==="rehashed-cpl")changed[name]=new TextEncoder().encode(raw.replace(/,(-?\d+\.\d{6}),/,(_,x)=>","+(Number(x)+1).toFixed(6)+","));
            if(mode==="rehashed-bom")changed[name]=new TextEncoder().encode(raw.replace(/C[1-9][0-9]*\r?\n/,id=>id.startsWith("C999999999999")?"C999999999998\r\n":"C999999999999\r\n"));
            if(mode==="rehashed-report"){
              const p=JSON.parse(raw);p.placements[0].candidateXmm+=1;changed[name]=encode(p);
            }
            assert.notEqual(new TextDecoder().decode(changed[name]),raw,mode);
            manifest.files[name]={bytes:changed[name].length,sha256:createHash("sha256").update(changed[name]).digest("hex")};
          }
          changed["review-manifest.json"]=encode(manifest);
          await assert.rejects(()=>hostedCommonCorrectionSummary(zipSync(changed),template,browserParts.correctionSnapshot),mode);
        }
        console.log("Browser corrected tables admission passed:",mixed?"mixed":"SMD only",suffix);
        const [sourceParts,bomTable,cplTable]=JSON.parse(execFileSync("python3",["-c",
          "import csv,io,json,sys,zipfile; read=lambda p,n:list(csv.reader(io.StringIO(zipfile.ZipFile(p).read(n).decode('utf-8')))); print(json.dumps([read(sys.argv[1],'REVIEW_ONLY-parts.csv'),read(sys.argv[2],'REVIEW_ONLY-JLCPCB-BOM.csv'),read(sys.argv[2],'REVIEW_ONLY-JLCPCB-CPL.csv')]))",
          assemblyZip,jlcZip],{encoding:"utf8",timeout:10000}));
        assert.deepEqual(bomTable[0],["Comment","Designator","Footprint","JLCPCB Part #"]);
        assert.deepEqual(cplTable[0],["Designator","Mid X","Mid Y","Layer","Rotation"]);
        assert.equal(bomTable.length,ar.count+1);assert.equal(cplTable.length,ar.count+1);
        const sourceRows=sourceParts.slice(1);
        assert.deepEqual(bomTable.slice(1).map(row=>row[1]).sort(),framed.placements.map(p=>p.ref).sort());
        assert.deepEqual(cplTable.slice(1).map(row=>row[0]).sort(),framed.placements.map(p=>p.ref).sort());
        for(const [value,ref,pkg,lcsc] of bomTable.slice(1)){
          const original=sourceRows.find(row=>row[2]===ref);
          assert.deepEqual([value,pkg,lcsc],[original[5],original[6],original[3]]);
        }
        for(const [ref,x,y,side,angle] of cplTable.slice(1)){
          const p=framed.placements.find(p=>p.ref===ref);
          assert.equal(Number(x),p.candidateXmm);assert.equal(Number(y),p.candidateYmm);
          assert.equal(side,p.side);assert.equal(Number(angle),p.candidateRotationDeg);
        }
        assert.throws(()=>runCorrection(assemblyZip,["--corrections",correctionPath,"--verify-origin","--jlcpcb-review-zip",jlcZip]));
        assert.deepEqual(readFileSync(jlcZip),jlcBytes);
        console.log("Combined JLCPCB-header review BOM/CPL passed:",mixed?"mixed":"SMD only",suffix);

        // DNP is an explicit assembly variant; physical design and complete corrected
        // review remain untouched. Run against the same four real KiCad fixtures.
        const dnpRef=framed.placements[0].ref;
        const selection={format:"pcbwb-common-artwork-assembly-variant-input",version:1,
          revisionSha256:framed.revisionSha256,boardSha256:framed.boardSha256,
          reviewManifestSha256:framed.reviewManifestSha256,excludedRefs:[dnpRef]};
        const selectionPath=join(dir,"combined-variant-"+suffix+".json"), variantZip=join(dir,"DO-NOT-ORDER-variant-"+suffix+".zip");
        const runVariant=()=>JSON.parse(execFileSync("python3",["-m","scripts.common_artwork_variant",
          assemblyZip,correctionPath,selectionPath,variantZip],
          {cwd:fileURLToPath(new URL("../",import.meta.url)),encoding:"utf8",stdio:"pipe",timeout:120000}));
        writeFileSync(selectionPath,JSON.stringify({...selection,boardSha256:"f".repeat(64)}));
        assert.throws(runVariant,/Assembly variant snapshot mismatch/);
        assert.equal(existsSync(variantZip),false);
        writeFileSync(selectionPath,JSON.stringify(selection));
        const vm=runVariant(), variantBytes=readFileSync(variantZip), vf=unzipSync(new Uint8Array(variantBytes));
        assert.equal(vm.format,"pcbwb-common-jlcpcb-variant-review");
        assert.equal(vm.sourceCount,ar.count);assert.equal(vm.count,ar.count-1);
        assert.deepEqual(vm.excludedRefs,[dnpRef]);
        for(const key of ["orderReady","assemblyVerified","physicalDesignChanged","pasteAdjusted"])assert.equal(vm[key],false);
        assert.deepEqual(JSON.parse(new TextDecoder().decode(vf["review-manifest.json"])),vm);
        assert.deepEqual(JSON.parse(new TextDecoder().decode(vf["assembly-variant.json"])),selection);
        assert.deepEqual(JSON.parse(new TextDecoder().decode(vf["correction-review.json"])),framed);
        for(const [name,record] of Object.entries(vm.files)){
          assert.equal(record.bytes,vf[name].length);
          assert.equal(record.sha256,createHash("sha256").update(vf[name]).digest("hex"));
        }
        for(const [name,sha] of Object.entries(vm.fullTableSha256))
          assert.equal(sha,createHash("sha256").update(jf[name]).digest("hex"));
        const [variantBom,variantCpl]=JSON.parse(execFileSync("python3",["-c",
          "import csv,io,json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps([list(csv.reader(io.StringIO(z.read(n).decode('utf-8')))) for n in ['REVIEW_ONLY-JLCPCB-BOM.csv','REVIEW_ONLY-JLCPCB-CPL.csv']]))",
          variantZip],{encoding:"utf8",timeout:10000}));
        assert.deepEqual(variantBom,bomTable.filter((row,i)=>i===0||row[1]!==dnpRef));
        assert.deepEqual(variantCpl,cplTable.filter((row,i)=>i===0||row[0]!==dnpRef));
        const vb=new Uint8Array(variantBytes), snap=browserParts.correctionSnapshot;
        assert.deepEqual(await hostedCommonVariantSummary(vb,template,snap,selection),{count:ar.count-1,orderReady:false});
        await assert.rejects(()=>hostedCommonCorrectionSummary(vb,template,snap));
        await assert.rejects(()=>hostedCommonVariantSummary(tableBytes,template,snap,selection));
        await assert.rejects(()=>hostedCommonVariantSummary(vb,template,snap,{...selection,excludedRefs:[framed.placements[1].ref]}));
        for(const mode of ["paste","selection","restore-bom","restore-cpl","omitted-report","retained-cpl"]){
          const changed=unzipSync(vb), manifest=JSON.parse(new TextDecoder().decode(changed["review-manifest.json"]));
          const alter=(name,data)=>{changed[name]=data;manifest.files[name]={bytes:data.length,sha256:createHash("sha256").update(data).digest("hex")};};
          if(mode==="paste")manifest.pasteAdjusted=true;
          if(mode==="selection")alter("assembly-variant.json",encode({...selection,excludedRefs:[framed.placements[1].ref]}));
          if(mode==="restore-bom")alter("REVIEW_ONLY-JLCPCB-BOM.csv",jf["REVIEW_ONLY-JLCPCB-BOM.csv"]);
          if(mode==="restore-cpl")alter("REVIEW_ONLY-JLCPCB-CPL.csv",jf["REVIEW_ONLY-JLCPCB-CPL.csv"]);
          if(mode==="omitted-report"){
            const report=structuredClone(framed);report.placements.find(p=>p.ref===dnpRef).candidateXmm+=1;
            alter("correction-review.json",encode(report));
          }
          if(mode==="retained-cpl"){
            const name="REVIEW_ONLY-JLCPCB-CPL.csv",raw=new TextDecoder().decode(changed[name]);
            const edited=raw.replace(/,(-?\d+\.\d{6}),/,(_,x)=>","+(Number(x)+1).toFixed(6)+",");
            assert.notEqual(edited,raw);alter(name,new TextEncoder().encode(edited));
          }
          changed["review-manifest.json"]=encode(manifest);
          await assert.rejects(()=>hostedCommonVariantSummary(zipSync(changed),template,snap,selection),mode);
        }
        console.log("Browser DNP variant admission passed:",mixed?"mixed":"SMD only",suffix);
        assert.throws(runVariant);
        assert.deepEqual(readFileSync(variantZip),variantBytes);
        assert.deepEqual(readFileSync(assemblyZip),beforeCorrection);
        assert.deepEqual(readFileSync(jlcZip),jlcBytes);
        console.log("Combined explicit DNP variant passed:",mixed?"mixed":"SMD only",suffix);


        // Translate every outline stroke by 1 mm in X and recompute all the
        // affected digests, including the evidence manifest binding.
        const shiftedFiles=unzipSync(new Uint8Array(beforeCorrection));
        const shiftedManifest=JSON.parse(new TextDecoder().decode(shiftedFiles["review-manifest.json"]));
        const outline=new TextDecoder().decode(shiftedFiles[frame.file]);
        const format=outline.match(/%FSLAX[1-6]([3-6])Y[1-6][3-6]\*%/);
        assert.ok(format);
        let count=0;
        const shifted=outline.replace(/^((?:G01)?X)(-?\d+)(Y-?\d+D0[12]\*)/gm,(_,prefix,x,tail)=>{
          count++;return prefix+(Number(x)+10**Number(format[1]))+tail;
        });
        assert.ok(count>=5);
        // Gerber is raw ASCII text, not a JSON value. Keep its header and
        // line structure intact so this negative test reaches geometry parity.
        shiftedFiles[frame.file]=new TextEncoder().encode(shifted);
        assert.equal(new TextDecoder().decode(shiftedFiles[frame.file]),shifted);
        const shiftedHash=createHash("sha256").update(shiftedFiles[frame.file]).digest("hex");
        shiftedManifest.files[frame.file]={bytes:shiftedFiles[frame.file].length,sha256:shiftedHash};
        shiftedManifest.plotEvidence.gerber.outlineIdentity.sha256=shiftedHash;
        shiftedFiles["review-manifest.json"]=encode(shiftedManifest);
        const shiftedZip=join(dir,"shifted-assembly-"+suffix+".zip");
        writeFileSync(shiftedZip,zipSync(shiftedFiles));
        const shiftedEvidence=structuredClone(template);
        shiftedEvidence.reviewManifestSha256=createHash("sha256").update(shiftedFiles["review-manifest.json"]).digest("hex");
        const shiftedCorrection=join(dir,"shifted-correction-"+suffix+".json");
        writeFileSync(shiftedCorrection,JSON.stringify(shiftedEvidence));
        assert.throws(()=>runCorrection(shiftedZip,["--corrections",shiftedCorrection,"--verify-origin"]),/Gerber board outline geometry mismatch/);
        const rejectedJlcZip=join(dir,"rejected-jlcpcb-"+suffix+".zip");
        assert.throws(()=>runCorrection(shiftedZip,["--corrections",shiftedCorrection,"--verify-origin","--jlcpcb-review-zip",rejectedJlcZip]),/Gerber board outline geometry mismatch/);
        assert.equal(existsSync(rejectedJlcZip),false);
        console.log("Combined POS/Gerber outline coordinate frame review passed:",fourLayer?4:2);
        const stale=structuredClone(template);stale.reviewManifestSha256="0".repeat(64);
        writeFileSync(correctionPath,JSON.stringify(stale));
        assert.throws(()=>runCorrection(assemblyZip,["--corrections",correctionPath]));
        const incomplete=structuredClone(template);incomplete.placements[0].offsetXmm=null;
        writeFileSync(correctionPath,JSON.stringify(incomplete));
        assert.throws(()=>runCorrection(assemblyZip,["--corrections",correctionPath]));
        const tamperZip=join(dir,"combined-tampered-parts-"+suffix+".zip");
        writeFileSync(tamperZip,zipSync({...assemblyFiles,"REVIEW_ONLY-parts.csv":new TextEncoder().encode("tampered")}));
        assert.throws(()=>runCorrection(tamperZip));
        assert.deepEqual(readFileSync(assemblyZip),beforeCorrection);
        console.log("Combined filled-board explicit correction review passed:",mixed?"mixed":"SMD only",suffix);
        console.log("Combined filled-board assembly anchor review passed:",mixed?"mixed":"SMD only",suffix);
        console.log("Combined copper/zone/silk review passed:",mixed?"mixed":"SMD only",suffix);
      };
      await verifyCombined(plane,true);
      const planeBefore=JSON.stringify(plane);
      const planeInput=commonFourLayerZoneInput(catalog,plane,{localEvidence:true});
      assert.deepEqual(planeInput.document,plane);
      assert.equal(planeInput.board,innerReport.board);
      assert.equal(JSON.stringify(plane),planeBefore);
      assert.equal(openCommonFourLayerReviewDocument(catalog,plane,opts).report.board,null);
      assert.throws(()=>commonFourLayerZoneInput(catalog,plane));
      assert.throws(()=>commonFourLayerZoneInput(catalog,inner,{localEvidence:true}),/nonempty/);
      assert.throws(()=>commonZoneInput(catalog,plane,{localEvidence:true}));
      for(const mutate of [
        v=>v.project.zones[0].layer="inner3",
        v=>v.project.zones[0].net="NONEXISTENT",
        v=>v.project.zones[0].bounds.xMax=100,
        v=>v.project.zones[0].extra=true]){
        const invalid=structuredClone(plane);mutate(invalid);
        assert.throws(()=>commonFourLayerZoneInput(catalog,invalid,{localEvidence:true}));
      }
      assert.equal(JSON.stringify(state.document),original);
      if(!process.argv.includes("--geometry-only")){
        // Route the same two independent mounting-family fixtures from an
        // unrouted common document, then run real KiCad on the result.
        const {routeCommonFourLayerDocument}=await import("../scripts/common-four-layer-route-plan.js");
        const {AutoroutingPipelineSolver}=await import("pcbwb-capacity-autorouter");
        const unrouted=structuredClone(four.document);unrouted.project.routes=[];
        const unroutedBefore=JSON.stringify(unrouted);
        const routed=routeCommonFourLayerDocument(catalog,unrouted,AutoroutingPipelineSolver,opts);
        const hostSource=JSON.stringify({document:unrouted,localEvidence:true});
        const host=JSON.parse(execFileSync("python3",["-c",
          "import sys; from scripts.manufacturing_server import common_four_layer_route; sys.stdout.buffer.write(common_four_layer_route(sys.stdin.buffer.read()))"],
          {input:hostSource,encoding:"utf8",timeout:200000,maxBuffer:4*1024*1024}));
        assert.equal(host.format,"pcbwb-common-four-layer-route-candidate");
        assert.equal(host.sourceSha256,createHash("sha256").update(hostSource).digest("hex"));
        assert.equal(host.localEvidence,true);
        assert.equal(host.independentDrc,false);
        assert.equal(host.orderReady,false);
        assert.equal(host.addedRoutes,host.candidate.project.routes.length);
        assert.deepEqual({...host.candidate,project:{...host.candidate.project,routes:[]}},unrouted);
        const hostedReport=openCommonFourLayerReviewDocument(catalog,host.candidate,opts).report;
        assert.equal(hostedReport.preview.ratlines.length,0);
        const routedReport=openCommonFourLayerReviewDocument(catalog,routed,opts).report;
        assert.equal(routedReport.preview.ratlines.length,0);
        assert.equal(routedReport.orderReady,false);
        assert.equal(JSON.stringify(unrouted),unroutedBefore);
        const autoBoardPath=join(dir,"auto-four-layer.kicad_pcb"),autoDrcPath=join(dir,"auto-four-layer-drc.json");
        writeFileSync(autoBoardPath,hostedReport.board);
        writeFileSync(join(dir,"auto-four-layer.kicad_dru"),referenceReviewRules);
        execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o",autoDrcPath,autoBoardPath],{encoding:"utf8",timeout:120000});
        const autoDrc=checkCommonReviewDrc(JSON.parse(readFileSync(autoDrcPath,"utf8")));
        assert.equal(autoDrc.errors,0);assert.equal(autoDrc.unconnected,0);
        console.log("Common four-layer automatic routing DRC passed:",mixed?"mixed":"SMD only");
        const boardPath=join(dir,"common-four-layer.kicad_pcb");
        const drcPath=join(dir,"common-four-layer-drc.json");
        writeFileSync(boardPath,innerReport.board);
        writeFileSync(join(dir,"common-four-layer.kicad_dru"),referenceReviewRules);
        execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o",drcPath,boardPath],{encoding:"utf8",timeout:120000});
        const checked=checkCommonReviewDrc(JSON.parse(readFileSync(drcPath,"utf8")));
        assert.equal(checked.errors,0);assert.equal(checked.unconnected,0);
        console.log("Common four-layer inner copper DRC passed:",mixed?"mixed":"SMD only");
        const planePath=join(dir,"four-layer-zones.json"),planeZip=join(dir,"four-layer-zones.zip");
        writeFileSync(planePath,planeBefore);
        const fill=reviewCommonZones(planePath,planeZip,{fourLayer:true,localEvidence:true});
        assert.equal(fill.format,"pcbwb-common-four-layer-zone-fill-review");
        assert.equal(fill.drc.errors,0);
        assert.equal(fill.drc.unconnected,0);
        assert.equal(fill.orderReady,false);
        assert.equal(fill.gerberVerified,false);
        assert.equal(fill.sourceModelParityVerified,false);
        assert.deepEqual(fill.zoneParity.map(z=>z.layer).sort(),["In1.Cu","In2.Cu"]);
        assert.ok(fill.zoneParity.every(z=>z.filledPolygons>0&&z.polygonAreaMm2>0));
        assert.equal(readFileSync(planePath,"utf8"),planeBefore);
        assert.throws(()=>reviewCommonZones(planePath,planeZip,{fourLayer:true,localEvidence:true}),/Refusing existing/);
        const plotZip=join(dir,"four-layer-zone-plots.zip");
        const plotted=reviewCommonZones(planePath,plotZip,{fourLayer:true,localEvidence:true,includeGerbers:true});
        assert.equal(plotted.format,fill.format);
        assert.equal(plotted.scope,"filled-board-plot-review-only");
        assert.equal(plotted.gerberVerified,true);
        assert.equal(plotted.orderReady,false);
        assert.equal(plotted.sourceModelParityVerified,false);
        assert.equal(plotted.assemblyVerified,false);
        assert.equal(plotted.drc.unconnected,0);
        const audit=plotted.plotEvidence.gerber;
        assert.deepEqual(Object.keys(audit.layers).sort(),["B.Cu","F.Cu","In1.Cu","In2.Cu"]);
        assert.equal(audit.layers["In1.Cu"].tracks,1);
        assert.equal(audit.layers["In2.Cu"].tracks,0);
        for(const layer of ["In1.Cu","In2.Cu"]){
          assert.equal(audit.layers[layer].viaFlashes,2);
          assert.equal(audit.layers[layer].smdPadFlashes,0);
          assert.equal(audit.layers[layer].platedPadFlashes,innerReport.expectedDrills.length);
          assert.ok(audit.layers[layer].regions>0);
        }
        assert.equal(plotted.plotEvidence.drill.platedViaHoles,2);
        assert.equal(plotted.plotEvidence.drill.platedComponentHoles,innerReport.expectedDrills.length);
        assert.equal(Object.keys(plotted.files).filter(p=>p.startsWith("plots/")).length,9);
        assert.equal(readFileSync(planePath,"utf8"),planeBefore);
        assert.throws(()=>reviewCommonZones(planePath,plotZip,{fourLayer:true,localEvidence:true,includeGerbers:true}),/Refusing existing/);
        const innerPreview=JSON.parse(execFileSync("python3",["-m","scripts.common_zone_preview",planeZip,"--four-layer"],{encoding:"utf8"}));
        assert.equal(innerPreview.format,"pcbwb-common-four-layer-zone-preview");
        assert.equal(innerPreview.orderReady,false);
        assert.equal(innerPreview.designSha256,fill.files["design.json"].sha256);
        assert.equal(innerPreview.filledBoardSha256,fill.files["reference.kicad_pcb"].sha256);
        assert.deepEqual(new Set(innerPreview.zones.map(z=>z.layer)),new Set(["inner1","inner2"]));
        assert.ok(innerPreview.zones.every(z=>z.contours.length>0));
        // Browser's actual parser, with request binding fields supplied by the host.
        const {inspectCommonZonePreview:inspectFourPreview}=await import("../site/detached-zone-preview.js");
        const submitted=JSON.parse(planeBefore);
        const requestHash=createHash("sha256").update(JSON.stringify({document:submitted,localEvidence:true})).digest("hex");
        const bound={...innerPreview,localEvidence:true,requestSha256:requestHash};
        const rows=inspectFourPreview(bound,submitted,requestHash,true,{fourLayer:true});
        assert.deepEqual(rows,bound.zones);
        assert.throws(()=>inspectFourPreview(bound,submitted,requestHash,true),/不一致/);
        assert.throws(()=>inspectFourPreview({...bound,requestSha256:"0".repeat(64)},submitted,requestHash,true,{fourLayer:true}),/不一致/);
        const invalid=structuredClone(bound);
        invalid.zones[0].contours[0][0][0]=10000;
        assert.throws(()=>inspectFourPreview(invalid,submitted,requestHash,true,{fourLayer:true}),/ゾーン外/);
        assert.throws(()=>execFileSync("python3",["-m","scripts.common_zone_preview",planeZip],{stdio:"pipe"}));
        assert.throws(()=>execFileSync("python3",["-m","scripts.common_zone_preview",plotZip,"--four-layer"],{stdio:"pipe"}));
        const delivered=execFileSync("python3",["-c",
          "import json,sys; from pathlib import Path; from scripts.manufacturing_server import common_zone_plot_delivery; sys.stdout.buffer.write(common_zone_plot_delivery(Path(sys.argv[1]),json.load(open(sys.argv[2])),True,four_layer=True))",
          plotZip,planePath],{maxBuffer:80*1024*1024});
        assert.deepEqual(delivered,readFileSync(plotZip));
        const {hostedCommonZonePlotSummary:inspectFourPlots}=await import("../library/browser-independent-review-project.js");
        const fourBytes=new Uint8Array(delivered),fourSource=new TextEncoder().encode(JSON.stringify({document:submitted,localEvidence:true}));
        const summary=await inspectFourPlots(fourBytes,fourSource,{fourLayer:true});
        assert.equal(summary.zoneCount,2);
        assert.equal(summary.localEvidence,true);
        await assert.rejects(()=>inspectFourPlots(fourBytes,fourSource));
        await assert.rejects(()=>inspectFourPlots(fourBytes,new TextEncoder().encode(JSON.stringify({document:submitted,localEvidence:false})),{fourLayer:true}));
        const {unzipSync:unzipFour,zipSync:zipFour}=await import("fflate");
        for(const mutate of [
          (files,m)=>m.orderReady=true,
          (files,m)=>delete m.plotEvidence.gerber.layers["In1.Cu"],
          (files,m)=>m.plotEvidence.gerber.layers["In2.Cu"].regions++,
          (files,m)=>m.zoneParity[0].layer="F.Cu",
          (files,m)=>delete files["plots/"+m.plotEvidence.gerber.layers["In1.Cu"].file],
          (files,m)=>files["plots/"+m.plotEvidence.gerber.layers["In2.Cu"].file][0]^=1,
        ]){
          const files=unzipFour(fourBytes),m=JSON.parse(new TextDecoder().decode(files["review-manifest.json"]));
          mutate(files,m);
          files["review-manifest.json"]=new TextEncoder().encode(JSON.stringify(m));
          await assert.rejects(()=>inspectFourPlots(zipFour(files),fourSource,{fourLayer:true}));
        }
        console.log("Common four-layer inner zone plots, preview and delivery passed:",mixed?"mixed":"SMD only");
      }
            // Common zone input is explicit and does not alter the ordinary export.
      const zoned=JSON.parse(original), net=zoned.project.nets[0].name;
      // Fill a narrow rectangle alongside the known routed first pad.
      const p=report.preview.pads.find(p=>p.ref===a.ref&&p.pin==="5");
      assert.ok(p&&Number.isFinite(p.x)&&Number.isFinite(p.y));
      zoned.project.zones=[{id:"Z1",net,layer:"top",clearance:.25,
        bounds:{xMin:p.x-.8,xMax:p.x+3,yMin:p.y-1.2,yMax:p.y+.5}}];
      const zoneOpts={...opts,allowZones:true};
      const {id:zoneId,...zoneFields}=zoned.project.zones[0];
      const added=editPersistentMixedReviewDocument(catalog,state.document,{type:"add-zone",...zoneFields},zoneOpts);
      assert.deepEqual(added.document.project.zones,zoned.project.zones);
      assert.equal(added.report.board,null);
      assert.equal(JSON.stringify(state.document),original);
      assert.deepEqual(openPersistentMixedReviewDocument(catalog,JSON.parse(JSON.stringify(added.document)),zoneOpts).document,added.document);
      assert.throws(()=>openPersistentMixedReviewDocument(catalog,added.document,opts));
      const withZoneBefore=JSON.stringify(added.document);
      const unrouted=editPersistentMixedReviewDocument(catalog,added.document,{type:"remove-route",id:state.document.project.routes[0].id},zoneOpts);
      assert.equal(unrouted.document.project.routes.length,0);
      assert.ok(unrouted.report.preview.ratlines.length>0);
      assert.deepEqual(unrouted.document.project.zones,added.document.project.zones);
      assert.equal(unrouted.report.board,null);
      const rerouted=editPersistentMixedReviewDocument(catalog,unrouted.document,{type:"add-route",from,to,layer:"top",width:.25},zoneOpts);
      assert.equal(rerouted.report.preview.ratlines.length,0);
      assert.deepEqual(rerouted.document.project.zones,added.document.project.zones);
      assert.deepEqual(rerouted.document.evidence,added.document.evidence);
      assert.equal(rerouted.report.board,null);
      const grown=editPersistentMixedReviewDocument(catalog,rerouted.document,{type:"board-settings",name:"Larger zoned board",width:42,height:32},zoneOpts);
      assert.deepEqual(grown.document.project.board,{width:42,height:32});
      assert.deepEqual(grown.document.project.zones,added.document.project.zones);
      const edge=editPersistentMixedReviewDocument(catalog,added.document,{type:"update-zone",id:zoneId,...zoneFields,bounds:{...zoneFields.bounds,xMax:19.5}},zoneOpts);
      const edgeBefore=JSON.stringify(edge.document);
      assert.throws(()=>editPersistentMixedReviewDocument(catalog,edge.document,{type:"board-settings",name:"Too narrow for zone",width:38,height:30},zoneOpts),/Zone outside board/);
      assert.equal(JSON.stringify(edge.document),edgeBefore);
      assert.throws(()=>editPersistentMixedReviewDocument(catalog,added.document,{type:"disconnect-schematic-pin",ref:a.ref,pin:"5"},zoneOpts),/remove common zones/);
      assert.equal(JSON.stringify(added.document),withZoneBefore);
      const updated=editPersistentMixedReviewDocument(catalog,added.document,{type:"update-zone",id:zoneId,...zoneFields,clearance:.3},zoneOpts);
      assert.equal(updated.document.project.zones[0].clearance,.3);
      assert.equal(added.document.project.zones[0].clearance,.25);
      const removed=editPersistentMixedReviewDocument(catalog,updated.document,{type:"remove-zone",id:zoneId},zoneOpts);
      assert.deepEqual(removed.document.project.routes,state.document.project.routes);
      assert.deepEqual(removed.document.project.components,state.document.project.components);
      assert.equal(removed.document.project.zones,undefined);
      assert.throws(()=>editPersistentMixedReviewDocument(catalog,added.document,{type:"update-zone",id:zoneId,...zoneFields,layer:"inner1"},zoneOpts));
      assert.throws(()=>editPersistentMixedReviewDocument(catalog,added.document,{type:"add-zone",...zoneFields,net:"NONEXISTENT"},zoneOpts));
      await verifyCombined(zoned,false);
      const zoneBefore=JSON.stringify(zoned);
      const admitted=commonZoneInput(catalog,zoned,{localEvidence:true});
      assert.deepEqual(admitted.document.project.zones,zoned.project.zones);
      assert.equal(admitted.board,report.board);
      assert.equal(JSON.stringify(zoned),zoneBefore);
      assert.throws(()=>commonZoneInput(catalog,zoned));
      for(const mutate of [
        v=>v.project.zones[0].layer="inner1",
        v=>v.project.zones[0].net="NONEXISTENT",
        v=>v.project.zones[0].bounds.xMax=1000,
        v=>v.project.zones.push(structuredClone(v.project.zones[0])),
        v=>v.project.zones[0].filled=true,
      ]){
        const invalid=structuredClone(zoned);mutate(invalid);
        assert.throws(()=>commonZoneInput(catalog,invalid,{localEvidence:true}));
      }
      const zonePath=join(dir,"zoned.json"),zoneZip=join(dir,"zoned-review.zip");
      writeFileSync(zonePath,zoneBefore);
      if(fixtureArg!==-1)writeFileSync(join(process.argv[fixtureArg+1],mixed?"zoned-mixed.json":"zoned-smd.json"),zoneBefore,{flag:"wx"});
      assert.throws(()=>reviewCommonDrills(zonePath,reviewOptions));
      // Remove the physical route: a zone on the same net is only a candidate.
      const dependent=structuredClone(unrouted.document);
      dependent.project.zones[0].bounds={xMin:-18,xMax:18,yMin:-13,yMax:13};
      const candidateInput=commonZoneInput(catalog,dependent,{localEvidence:true});
      assert.ok(candidateInput.report.preview.ratlines.length>0);
      assert.equal(candidateInput.document.project.routes.length,0);
      assert.deepEqual(candidateInput.document,dependent);
      const unrelated=structuredClone(dependent);
      unrelated.project.nets.push({name:"OTHER",pins:[pin(a.ref,"6"),pin(b.ref,"2")]});
      assert.throws(()=>commonZoneInput(catalog,unrelated,{localEvidence:true}),/Unrouted net without a matching copper zone/);
      if(process.argv.includes("--geometry-only"))continue;
      const dependentInput=join(dir,"zone-dependent.json"),dependentZip=join(dir,"zone-dependent.zip");
      const dependentBefore=JSON.stringify(dependent);
      writeFileSync(dependentInput,dependentBefore);
      const connected=reviewCommonZones(dependentInput,dependentZip,{localEvidence:true,includeGerbers:true});
      assert.equal(connected.drc.unconnected,0);
      assert.equal(connected.drc.errors,0);
      assert.equal(connected.gerberVerified,true);
      assert.equal(connected.orderReady,false);
      assert.equal(connected.plotEvidence.gerber.layers["F.Cu"].tracks,0);
      assert.equal(connected.plotEvidence.gerber.layers["B.Cu"].tracks,0);
      assert.ok(connected.plotEvidence.gerber.layers["F.Cu"].regions>0);
      assert.equal(readFileSync(dependentInput,"utf8"),dependentBefore);
      // Same zone net but insufficient coverage must fail real post-fill DRC.
      const narrowPath=join(dir,"zone-insufficient.json"),narrowZip=join(dir,"zone-insufficient.zip");
      writeFileSync(narrowPath,JSON.stringify(unrouted.document));
      assert.throws(()=>reviewCommonZones(narrowPath,narrowZip,{localEvidence:true}),/Independent DRC rejected common review/);
      console.log(JSON.stringify({zoneDependentConnectivity:mixed?"mixed":"smd",drc:connected.drc,orderReady:false}));
      const zoneResult=reviewCommonZones(zonePath,zoneZip,{localEvidence:true});
      assert.equal(zoneResult.drc.errors,0);
      assert.equal(zoneResult.drc.unconnected,0);
      assert.equal(zoneResult.zoneParity.length,1);
      assert.equal(zoneResult.zoneParity[0].id,"Z1");
      assert.ok(zoneResult.zoneParity[0].polygonAreaMm2>0);
      assert.equal(zoneResult.gerberVerified,false);
      assert.equal(zoneResult.orderReady,false);
      const zonePreview=JSON.parse(execFileSync("python3",["-m","scripts.common_zone_preview",zoneZip],{encoding:"utf8"}));
      assert.equal(zonePreview.format,"pcbwb-common-zone-preview");
      assert.equal(zonePreview.orderReady,false);
      assert.equal(zonePreview.designSha256,zoneResult.files["design.json"].sha256);
      assert.equal(zonePreview.filledBoardSha256,zoneResult.files["reference.kicad_pcb"].sha256);
      assert.equal(zonePreview.zones.length,1);
      const contour=zonePreview.zones[0];
      assert.equal(contour.id,"Z1");
      assert.equal(contour.net,net);
      assert.equal(contour.layer,"top");
      assert.equal(contour.contours.length,zoneResult.zoneParity[0].filledPolygons);
      for(const points of contour.contours){
        assert.ok(points.length>=3);
        const bounds=zoned.project.zones[0].bounds;
        for(const [x,y] of points)assert.ok(x>=bounds.xMin-1e-5&&x<=bounds.xMax+1e-5&&y>=bounds.yMin-1e-5&&y<=bounds.yMax+1e-5);
      }
      // Exercise the actual fresh fill via the authenticated same-origin hosted endpoint.
      const hostedZone=JSON.parse(execFileSync("python3",["-c",`
import base64, hashlib, json, pathlib, sys, threading, urllib.request, urllib.error
from http.server import HTTPServer
from scripts.manufacturing_server import make_handler, COMMON_ZONE_API
doc = json.loads(pathlib.Path(sys.argv[1]).read_bytes())
source = json.dumps({"document":doc,"localEvidence":True}).encode()
password = "x"*32
auth = "Basic " + base64.b64encode(("pcbwb:"+password).encode()).decode()
with HTTPServer(("127.0.0.1",0),make_handler("http://unused",pathlib.Path("."))) as server:
    origin = "http://127.0.0.1:"+str(server.server_port)
    server.RequestHandlerClass = make_handler(origin,pathlib.Path("."),password=password)
    worker = threading.Thread(target=server.serve_forever)
    worker.start()
    try:
        url = origin+COMMON_ZONE_API
        headers = {"Authorization":auth}
        with urllib.request.urlopen(urllib.request.Request(url,headers=headers),timeout=10) as reply:
            info = json.load(reply)
            assert info["previewOnly"] and info["localEvidenceOptIn"] and not info["orderReady"]
        headers.update({"Origin":origin,"Content-Type":"application/json"})
        try:
            with urllib.request.urlopen(urllib.request.Request(url,source,headers),timeout=180) as reply:
                assert reply.headers.get_content_type() == "application/json"
                assert reply.headers.get("Content-Disposition") is None
                preview = json.load(reply)
        except urllib.error.HTTPError as exc:
            raise AssertionError(f"Zone preview HTTP {exc.code}: {exc.read(4096)!r}") from exc
        assert preview["requestSha256"] == hashlib.sha256(source).hexdigest()
        assert preview["localEvidence"] is True and preview["orderReady"] is False
        print(json.dumps(preview))
    finally:
        server.shutdown()
        worker.join()
`,zonePath],{encoding:"utf8",timeout:240000,maxBuffer:5*1024*1024}));
      assert.equal(hostedZone.format,zonePreview.format);
      assert.equal(hostedZone.designSha256,zonePreview.designSha256);
      assert.deepEqual(hostedZone.zones,zonePreview.zones);
      const plottedZip=join(dir,"zoned-plots-review.zip");
      const plotted=reviewCommonZones(zonePath,plottedZip,{localEvidence:true,includeGerbers:true});
      // Exercise the real fresh zoned plot export over the authenticated HTTP boundary.
      const hostedPlot=JSON.parse(execFileSync("python3",["-c",`
import base64, hashlib, io, json, pathlib, sys, threading, urllib.request, urllib.error, zipfile
from http.server import HTTPServer
from scripts.manufacturing_server import make_handler, COMMON_ZONE_PLOT_API
doc = json.loads(pathlib.Path(sys.argv[1]).read_bytes())
source = json.dumps({"document":doc,"localEvidence":True}).encode()
password = "x"*32
auth = "Basic " + base64.b64encode(("pcbwb:"+password).encode()).decode()
with HTTPServer(("127.0.0.1",0),make_handler("http://unused",pathlib.Path("."))) as server:
    origin = "http://127.0.0.1:"+str(server.server_port)
    server.RequestHandlerClass = make_handler(origin,pathlib.Path("."),password=password)
    worker = threading.Thread(target=server.serve_forever)
    worker.start()
    try:
        url = origin+COMMON_ZONE_PLOT_API
        headers = {"Authorization":auth}
        with urllib.request.urlopen(urllib.request.Request(url,headers=headers),timeout=10) as reply:
            info = json.load(reply)
            assert info["gerberLayers"] == 6 and info["localEvidenceOptIn"] and not info["orderReady"]
        headers.update({"Origin":origin,"Content-Type":"application/json"})
        try:
            with urllib.request.urlopen(urllib.request.Request(url,source,headers),timeout=180) as reply:
                assert reply.headers.get_content_type() == "application/zip"
                assert reply.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(source).hexdigest()
                data = reply.read()
                assert reply.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(data).hexdigest()
        except urllib.error.HTTPError as exc:
            raise AssertionError(f"Zone plot HTTP {exc.code}: {exc.read(4096)!r}") from exc
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            assert len(z.namelist()) == 14
            assert json.loads(z.read("design.json")) == doc
            manifest = json.loads(z.read("review-manifest.json"))
            assert manifest["localEvidence"] is True and manifest["orderReady"] is False
            assert manifest["gerberVerified"] is True
            for name, record in manifest["files"].items():
                assert hashlib.sha256(z.read(name)).hexdigest() == record["sha256"]
            print(json.dumps(manifest))
    finally:
        server.shutdown()
        worker.join()
`,zonePath],{encoding:"utf8",timeout:240000,maxBuffer:5*1024*1024}));
      const {hostedCommonZonePlotSummary}=await import("../library/browser-independent-review-project.js");
      const plotBytes=new Uint8Array(readFileSync(plottedZip)),plotSource=new TextEncoder().encode(JSON.stringify({document:zoned,localEvidence:true}));
      const zoneSummary=await hostedCommonZonePlotSummary(plotBytes,plotSource);
      assert.equal(zoneSummary.zoneCount,1);
      assert.equal(zoneSummary.localEvidence,true);
      await assert.rejects(()=>hostedCommonZonePlotSummary(plotBytes,new TextEncoder().encode(JSON.stringify({document:zoned,localEvidence:false}))));
      {
        const {unzipSync,zipSync}=await import("fflate");
        for(const mutate of [
          (files,m)=>m.orderReady=true,
          (files,m)=>m.zoneParity[0].net="WRONG",
          (files,m)=>m.plotEvidence.gerber.layers["F.Cu"].regions++,
          (files,m)=>m.plotEvidence.filledBoardSha256="0".repeat(64),
          (files,m)=>delete files["DO_NOT_ORDER.txt"],
          (files,m)=>files["reference.kicad_pcb"][0]^=1,
        ]){
          const files=unzipSync(plotBytes),m=JSON.parse(new TextDecoder().decode(files["review-manifest.json"]));
          mutate(files,m);
          files["review-manifest.json"]=new TextEncoder().encode(JSON.stringify(m));
          await assert.rejects(()=>hostedCommonZonePlotSummary(zipSync(files),plotSource));
        }
      }
      assert.deepEqual(hostedPlot.zoneParity,plotted.zoneParity);
      assert.equal(hostedPlot.plotEvidence.gerber.layers["F.Cu"].regions,plotted.zoneParity[0].filledPolygons);
      assert.equal(plotted.gerberVerified,true);
      assert.equal(plotted.sourceModelParityVerified,false);
      assert.equal(plotted.orderReady,false);
      assert.equal(plotted.drc.errors,0);
      assert.equal(plotted.drc.unconnected,0);
      assert.equal(plotted.scope,"filled-board-plot-review-only");
      assert.equal(plotted.plotEvidence.filledBoardSha256,plotted.files["reference.kicad_pcb"].sha256);
      assert.equal(plotted.plotEvidence.gerber.layers["F.Cu"].regions,plotted.zoneParity[0].filledPolygons);
      assert.equal(plotted.plotEvidence.gerber.layers["B.Cu"].regions,0);
      assert.equal(Object.keys(plotted.files).filter(p=>p.startsWith("plots/")).length,7);
      assert.throws(()=>reviewCommonZones(zonePath,plottedZip,{localEvidence:true,includeGerbers:true}),/Refusing existing/);
      // The preview-only decoder must not silently accept a different archive scope.
      assert.throws(()=>execFileSync("python3",["-m","scripts.common_zone_preview",plottedZip],{encoding:"utf8",stdio:"pipe"}));
      // Remove the actual first Gerber region while retaining all pad and track commands.
      // The independent auditor must reject missing filled copper.
      const tamper=join(dir,"zone-plot-tamper");mkdirSync(tamper);
      const filledPath=join(tamper,"filled.kicad_pcb"),tamperPlots=join(tamper,"plots");
      const topFile=plotted.plotEvidence.gerber.layers["F.Cu"].file;
      execFileSync("python3",["-c",`import sys,zipfile,pathlib,re
with zipfile.ZipFile(sys.argv[1]) as z:
    root=pathlib.Path(sys.argv[2])
    (root/"filled.kicad_pcb").write_bytes(z.read("reference.kicad_pcb"))
    (root/"plots").mkdir()
    for name in z.namelist():
        if name.startswith("plots/"):
            (root/"plots"/pathlib.Path(name).name).write_bytes(z.read(name))
    p=root/"plots"/sys.argv[3]
    changed,n=re.subn(r"G36\\*.*?G37\\*", "", p.read_text(), count=1, flags=re.S)
    if n!=1: raise ValueError("No region to remove")
    p.write_text(changed)
`,plottedZip,tamper,topFile],{encoding:"utf8"});
      assert.throws(()=>execFileSync("python3",["-m","scripts.mixed_copper_audit",tamperPlots,filledPath],{
        input:JSON.stringify({board:zoned.project.board,preview:report.preview,verifyPaste:true,verifyMask:true,commonMountReview:true}),
        encoding:"utf8",stdio:"pipe"}),e=>String(e.stderr).includes("Common filled polygon mismatch"));
      console.log(JSON.stringify({commonZonePlots:mixed?"mixed":"smd",plotEvidence:plotted.plotEvidence,orderReady:false}));
      assert.equal(readFileSync(zonePath,"utf8"),zoneBefore);
      assert.throws(()=>reviewCommonZones(zonePath,zoneZip,{localEvidence:true}),/Refusing existing/);
      console.log(JSON.stringify({commonZone:mixed?"mixed":"smd",zoneParity:zoneResult.zoneParity,orderReady:false}));
      const result=reviewCommonDrills(input,{...reviewOptions,outputPath});
      assert.equal(result.independentDrcExecuted,true);
      assert.equal(result.drc.errors,0);
      assert.equal(result.drc.unconnected,0);
      assert.equal(result.drill.holeClass,mixed?"component-only":"drill-free");
      assert.equal(result.gerber.mountClass,mixed?"mixed":"smd-only");
      assert.equal(result.boardSha256,createHash("sha256").update(report.board).digest("hex"));
      assert.deepEqual(result.localEvidenceReview,{partIds:[lcsc],sourceAuthenticityVerified:false,partIdentityVerified:false,assemblyVerified:false,orderReady:false});
      assert.equal(result.orderReady,false);
      assert.equal(result.manufacturingQualified,false);
      assert.equal(Object.keys(result.files).length,11);
      assert.ok(existsSync(outputPath));
      assert.equal(readFileSync(input,"utf8"),original);
      const partsZip=join(dir,"local-parts.zip");
      const withParts=reviewCommonDrills(input,{...reviewOptions,partsReview:true,outputPath:partsZip});
      assert.equal(withParts.documentSha256,result.documentSha256);
      assert.equal(withParts.boardSha256,result.boardSha256);
      assert.deepEqual(withParts.localEvidenceReview,result.localEvidenceReview);
      assert.equal(Object.keys(withParts.files).length,14);
      const ar=withParts.assemblyReview;
      assert.equal(ar.scope,"local-evidence-model-datum-only-not-jlcpcb-cpl");
      assert.equal(ar.count,2);
      assert.equal(ar.revisionSha256,result.documentSha256);
      assert.equal(ar.anchorParity,true);
      assert.equal(ar.modelAngleParity,true);
      for(const key of ["sourceAuthenticityVerified","partIdentityVerified","centroidVerified","rotationVerified","assemblyVerified","orderReady"])assert.equal(ar[key],false);
      const checked=JSON.parse(execFileSync("python3",["-c",`import csv, io, json, pathlib, sys, zipfile
from scripts.manufacturing_server import common_review_delivery, Rejected
archive = pathlib.Path(sys.argv[1])
source = pathlib.Path(sys.argv[2]).read_bytes()
try:
 common_review_delivery(archive, source)
except Rejected:
 pass
else:
 raise AssertionError("offline local review accepted by registered delivery")
with zipfile.ZipFile(archive) as z:
 assert len(z.namelist()) == 15 and z.testzip() is None
 rows = list(csv.DictReader(io.StringIO(z.read("REVIEW_ONLY-parts.csv").decode())))
 print(json.dumps({"rows": rows, "audit": json.loads(z.read("REVIEW_ONLY-anchor-audit.json"))}))`,partsZip,input],{encoding:"utf8"}));
      assert.equal(checked.rows.length,2);
      for(const row of checked.rows.filter(r=>r.LCSC===lcsc)){
        assert.equal(row["Manufacturer part"],manufacturerPart);
        assert.equal(row.Status,"REVIEW_ONLY_DO_NOT_ORDER");
        assert.equal(row["Revision SHA-256"],result.documentSha256);
      }
      assert.equal(checked.rows.filter(r=>r.LCSC===lcsc).length,mixed?1:2);
      assert.equal(checked.audit.boardSha256,result.boardSha256);
      assert.equal(checked.audit.reviewPartsCount,2);
      assert.equal(checked.audit.orderReady,false);
      const {hostedCommonReviewSummary,hostedCommonLocalReviewSummary}=await import("../library/browser-independent-review-project.js");
      const localBytes=new Uint8Array(readFileSync(partsZip)),localSource=new TextEncoder().encode(original);
      await assert.rejects(()=>hostedCommonReviewSummary(localBytes,localSource));
      const browserLocal=await hostedCommonLocalReviewSummary(localBytes,localSource);
      assert.deepEqual(browserLocal.localPartIds,[lcsc]);
      assert.equal(browserLocal.partsCount,2);
      const {unzipSync,zipSync}=await import("fflate");
      for(const change of [
        m=>delete m.localEvidenceReview,
        m=>m.localEvidenceReview.partIds=[],
        m=>m.localEvidenceReview.partIds=["C1"],
        m=>m.localEvidenceReview.sourceAuthenticityVerified=0,
        m=>m.localEvidenceReview.orderReady=true,
        m=>m.assemblyReview.partIdentityVerified=true,
        m=>m.assemblyReview.scope="model-datum-only-not-jlcpcb-cpl"
      ]){
        const files=unzipSync(localBytes),manifest=JSON.parse(new TextDecoder().decode(files["review-manifest.json"]));
        change(manifest);
        files["review-manifest.json"]=new TextEncoder().encode(JSON.stringify(manifest));
        await assert.rejects(()=>hostedCommonLocalReviewSummary(zipSync(files),localSource));
      }
      // Fresh same-origin HTTP export through the distinct local-evidence endpoint.
      const hostedLocal=JSON.parse(execFileSync("python3",["-c",`
import hashlib, io, json, pathlib, sys, threading, urllib.request, urllib.error, zipfile
from http.server import HTTPServer
from scripts.manufacturing_server import (make_handler, COMMON_API, COMMON_LOCAL_API,
    COMMON_LOCAL_FILENAME, common_review_delivery, Rejected)
source = pathlib.Path(sys.argv[1]).read_bytes()
archive = pathlib.Path(sys.argv[2])
assert common_review_delivery(archive, source, local_evidence=True) == archive.read_bytes()
with zipfile.ZipFile(archive) as z:
    files = {name: z.read(name) for name in z.namelist()}
def reject_manifest(edit):
    manifest = json.loads(files["review-manifest.json"])
    edit(manifest)
    bad = archive.with_name("bad-local-delivery.zip")
    with zipfile.ZipFile(bad, "w") as z:
        for name, data in files.items():
            z.writestr(name, json.dumps(manifest).encode() if name == "review-manifest.json" else data)
    try:
        common_review_delivery(bad, source, local_evidence=True)
    except Rejected:
        return
    raise AssertionError("accepted invalid local scope")
reject_manifest(lambda m: m.pop("localEvidenceReview"))
reject_manifest(lambda m: m["localEvidenceReview"].update(partIds=[]))
reject_manifest(lambda m: m["localEvidenceReview"].update(sourceAuthenticityVerified=0))
reject_manifest(lambda m: m["assemblyReview"].update(partIdentityVerified=True))
reject_manifest(lambda m: m["assemblyReview"].update(scope="model-datum-only-not-jlcpcb-cpl"))
with HTTPServer(("127.0.0.1", 0), make_handler("http://127.0.0.1:0", pathlib.Path("."))) as server:
    origin = "http://127.0.0.1:" + str(server.server_port)
    server.RequestHandlerClass = make_handler(origin, pathlib.Path("."))
    worker = threading.Thread(target=server.serve_forever)
    worker.start()
    try:
        with urllib.request.urlopen(origin + COMMON_LOCAL_API, timeout=10) as reply:
            info = json.load(reply)
            assert info["service"] == "pcbwb-common-local-evidence-review-v1"
            assert info["sourceAuthenticityVerified"] is False and info["partIdentityVerified"] is False
        with urllib.request.urlopen(urllib.request.Request(origin + COMMON_LOCAL_API, method="HEAD"), timeout=10) as reply:
            assert reply.read() == b""
        request = urllib.request.Request(origin + COMMON_LOCAL_API, source,
                   {"Origin": origin, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=160) as reply:
                data = reply.read()
                assert reply.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(source).hexdigest()
                assert reply.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(data).hexdigest()
                assert COMMON_LOCAL_FILENAME in reply.headers["Content-Disposition"]
        except urllib.error.HTTPError as exc:
            raise AssertionError(f"Local review HTTP {exc.code}: {exc.read(4096)!r}") from exc
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            manifest = json.loads(z.read("review-manifest.json"))
            assert json.loads(z.read("design.json")) == json.loads(source)
            assert len(z.namelist()) == 15 and z.testzip() is None
        for endpoint, body, sender, status in ((COMMON_LOCAL_API, source, "https://other.test", 403),
                (COMMON_LOCAL_API, b"{}", origin, 422), (COMMON_API, source, origin, 422)):
            try:
                urllib.request.urlopen(urllib.request.Request(origin + endpoint, body,
                    {"Origin": sender, "Content-Type": "application/json"}), timeout=160)
            except urllib.error.HTTPError as exc:
                assert exc.code == status
            else:
                raise AssertionError("accepted invalid local HTTP request")
        print(json.dumps(manifest))
    finally:
        server.shutdown()
        worker.join()
`,input,partsZip],{encoding:"utf8",maxBuffer:4*1024*1024}));
      assert.equal(hostedLocal.documentSha256,withParts.documentSha256);
      assert.equal(hostedLocal.boardSha256,withParts.boardSha256);
      assert.deepEqual(hostedLocal.localEvidenceReview,withParts.localEvidenceReview);
      assert.deepEqual(hostedLocal.assemblyReview,withParts.assemblyReview);
      console.log("Hosted local-evidence HTTP review passed:",mixed?"mixed":"SMD only");
      assert.equal(readFileSync(input,"utf8"),original);
      console.log("Synthetic design-local KiCad review and parts/model anchors passed:",mixed?"mixed":"SMD only");
    }finally{rmSync(dir,{recursive:true,force:true});}
  }
}

import {createLocalThtCommonReviewDocument,openLocalThtCommonReviewDocument,editLocalThtCommonReviewDocument,prepareLocalThtFabricationReview,prepareLocalThtFourLayerFabricationReview,upgradeLocalThtFourLayerDraft,prepareLocalThtZoneConnectivityReview} from "../site/round-tht-migration.js";
import {enableUnusedIndependentRegisteredDraftBatch} from "../site/draft-workspace.js";
// Independent KiCad DRC and actual Excellon parity on common local-part authoring.
for(const target of [doc,mixed]){
  let state=createLocalThtCommonReviewDocument(catalog,"Common local coupon",30,25);
  if(target===mixed){
    const evidence=enableUnusedIndependentRegisteredDraftBatch(catalog,{...state.document.project,schemaVersion:1},[],[passive]);
    state=openLocalThtCommonReviewDocument(catalog,{...state.document,evidence});
  }
  const edit=e=>{state=editLocalThtCommonReviewDocument(catalog,state.document,e)};
  edit({type:"register-local-tht",id:"local-header",reference:ref});
  for(const item of target.components)edit(item.reference===ref?
    {type:"add-local-component",id:"local-header",...item.pcb}:
    {type:"add-component",lcsc:passive.lcsc,...item.pcb});
  for(const n of target.nets)edit({type:"connect-pins",from:n.pins[0],to:n.pins[1],waypoints:[]});
  const unrouted=JSON.parse(JSON.stringify(state.document));
  assert.throws(()=>prepareLocalThtFabricationReview(catalog,unrouted),/unrouted local THT/);
  for(const r of target.routes)edit({type:"add-route",from:r.from,to:r.to,layer:r.layer,width:r.width,waypoints:r.waypoints});
  const {report}=openLocalThtCommonReviewDocument(catalog,JSON.parse(JSON.stringify(state.document)));
  const snapshot=JSON.stringify(state.document);
  const identityFixtureArg=process.argv.indexOf("--mixed-fixture-dir");
  if(identityFixtureArg!==-1){
    assert.ok(process.argv.includes("--geometry-only")&&process.argv[identityFixtureArg+1]);
    writeFileSync(join(process.argv[identityFixtureArg+1],target===mixed?"identity-tht-mixed.json":"identity-tht-only.json"),snapshot,{flag:"wx"});
  }
  const prepared=prepareLocalThtFabricationReview(catalog,state.document);
  assert.deepEqual(prepared.partIds,["local-header"]);
  assert.equal(prepared.report.board,report.board);
  assert.equal(prepared.report.clearanceSegments.length,report.segments);
  assert.equal(JSON.stringify(state.document),snapshot);
  // Explicit four-layer offline scope, built from the same two new-design coupons.
  let four=upgradeLocalThtFourLayerDraft(catalog,state.document);
  const first=four.document.project.routes[0];
  const segment=four.report.preview.segments[0];
  const at=(t,toLayer)=>({x:Number((segment.from.x+(segment.to.x-segment.from.x)*t).toFixed(6)),
    y:Number((segment.from.y+(segment.to.y-segment.from.y)*t).toFixed(6)),via:{diameter:.8,drill:.4,toLayer}});
  four=editLocalThtCommonReviewDocument(catalog,four.document,{type:"remove-route",id:first.id});
  const incomplete=four.document;
  assert.throws(()=>prepareLocalThtFourLayerFabricationReview(catalog,incomplete),/unrouted local THT/);
  four=editLocalThtCommonReviewDocument(catalog,four.document,{type:"add-route",from:first.from,to:first.to,
    layer:"top",width:.3,waypoints:[at(.25,"inner1"),at(.5,"inner2"),...(target===mixed?[at(.75,"top")]:[])]});
  const fourSnapshot=JSON.stringify(four.document);
  const fourPrepared=prepareLocalThtFourLayerFabricationReview(catalog,four.document);
  assert.equal(fourPrepared.report.board,four.report.board);
  assert.deepEqual(fourPrepared.partIds,["local-header"]);
  assert.equal(four.report.expectedVias.length,target===mixed?3:2);
  assert.ok(four.report.preview.segments.some(s=>s.layer==="inner1"));
  assert.ok(four.report.preview.segments.some(s=>s.layer==="inner2"));
  assert.throws(()=>prepareLocalThtFabricationReview(catalog,four.document),/two-layer/);
  assert.throws(()=>prepareLocalThtFourLayerFabricationReview(catalog,state.document),/four-layer/);
  assert.equal(JSON.stringify(state.document),snapshot);
  assert.equal(JSON.stringify(four.document),fourSnapshot);
  // Preserve ratlines before independent fill, and never admit the bare unrouted board.
  for(const [source,isFour] of [[state.document,false],[four.document,true]]){
    const first=source.project.routes[0];
    const open=editLocalThtCommonReviewDocument(catalog,source,{type:"remove-route",id:first.id}).document;
    const zoned=editLocalThtCommonReviewDocument(catalog,open,{type:"add-zone",net:first.net,
      layer:"top",clearance:.2,bounds:{xMin:-13,xMax:13,yMin:-10.5,yMax:10.5}}).document;
    const before=JSON.stringify(zoned);
    const admitted=prepareLocalThtZoneConnectivityReview(catalog,zoned);
    assert.deepEqual(admitted.document,zoned);
    assert.ok(admitted.report.preview.ratlines.length>0);
    assert.equal(admitted.report.orderReady,false);
    assert.equal(admitted.report.independentDrcExecuted,false);
    assert.equal(JSON.stringify(zoned),before);
    const strict=isFour?prepareLocalThtFourLayerFabricationReview:prepareLocalThtFabricationReview;
    assert.throws(()=>strict(catalog,open),/unrouted/);
    assert.throws(()=>strict(catalog,zoned),/fill verification/);
    assert.throws(()=>prepareLocalThtZoneConnectivityReview(catalog,open),/zones required/);
    if(target===doc){
      const missing={...zoned,project:{...zoned.project,routes:[]}};
      assert.throws(()=>prepareLocalThtZoneConnectivityReview(catalog,missing),/Unrouted net without a matching copper zone/);
    }
  }
  const baseline=buildRoundThtReviewBoard(target,{includePreview:true});
  assert.deepEqual(report.expectedDrills,baseline.expectedDrills);
  assert.equal(report.segments,baseline.segments);
  assert.equal(report.preview.ratlines.length,0);assert.equal(report.orderReady,false);
  const board=parseKicadBoard(report.board);
  assert.equal(child(board,"footprint").flatMap(f=>child(f,"pad")).filter(p=>p[2]==="thru_hole").length,report.expectedDrills.length);
  if(!process.argv.includes("--geometry-only")){
    const dir=mkdtempSync(join(tmpdir(),"pcbwb-common-local-tht-"));
    try{
      writeFileSync(join(dir,"reference.kicad_pcb"),report.board);
      writeFileSync(join(dir,"reference.kicad_dru"),referenceReviewRules);
      const opts={cwd:dir,timeout:60000,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}};
      execFileSync("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"],opts);
      const drc=JSON.parse(readFileSync(join(dir,"drc.json"),"utf8"));
      assert.equal(drc.unconnected_items.length,0);
      assert.deepEqual(drc.violations.filter(v=>v.severity==="error"||physical.has(v.type)),[]);
      const plot=join(dir,"plots");mkdirSync(plot);
      execFileSync("kicad-cli",["pcb","export","drill","--format","excellon","--drill-origin","absolute",
        "--excellon-units","mm","--excellon-zeros-format","decimal","-o",plot+"/","reference.kicad_pcb"],opts);
      const audit=JSON.parse(execFileSync("python3",[fileURLToPath(new URL("../scripts/verify_round_tht_drills.py",import.meta.url)),plot],
        {input:JSON.stringify(report.expectedDrills),encoding:"utf8",timeout:15000}));
      assert.equal(audit.platedComponentHoles,report.expectedDrills.length);assert.equal(audit.orderReady,false);
      const input=join(dir,"input.json"),output=join(dir,"DO_NOT_ORDER-local-tht.zip");
      writeFileSync(input,snapshot);
      const options={localTht:true,includeDrc:true,includeGerbers:true,outputPath:output};
      for(const invalid of [{includeDrc:false},{includeGerbers:false},{localEvidence:true},{singleMountFourLayer:true}]){
        assert.throws(()=>reviewCommonDrills(input,{...options,...invalid}),/Local THT fabrication review requires/);
        assert.equal(existsSync(output),false);
      }
      writeFileSync(input,JSON.stringify(unrouted));
      assert.throws(()=>reviewCommonDrills(input,options),/unrouted local THT/);
      assert.equal(existsSync(output),false);
      writeFileSync(input,snapshot);
      const fourInput=join(dir,"four-input.json"),fourZip=join(dir,"DO_NOT_ORDER-local-tht-four-layer.zip");
      const fourOpts={localThtFourLayer:true,includeGerbers:true,includeDrc:true,outputPath:fourZip};
      writeFileSync(fourInput,fourSnapshot);
      for(const bad of [{includeDrc:false},{includeGerbers:false},{localTht:true},{localEvidence:true},
        {singleMountFourLayer:true}]){
        assert.throws(()=>reviewCommonDrills(fourInput,{...fourOpts,...bad}),/Four-layer local THT offline review requires/);
        assert.equal(existsSync(fourZip),false);
      }
      assert.throws(()=>reviewCommonDrills(fourInput,{...options,outputPath:fourZip}),/two-layer/);
      assert.throws(()=>reviewCommonDrills(input,fourOpts),/four-layer/);
      assert.equal(existsSync(fourZip),false);
      const fourManifest=reviewCommonDrills(fourInput,fourOpts);
      assert.equal(fourManifest.format,"pcbwb-local-tht-four-layer-fabrication-review");
      assert.equal(fourManifest.orderReady,false);
      assert.equal(fourManifest.manufacturingQualified,false);
      assert.equal(fourManifest.independentDrcExecuted,true);
      assert.equal(fourManifest.netAudit.serializedNetAssignmentsVerified,true);
      assert.equal(fourManifest.netAudit.tracks,four.report.segments);
      assert.equal(fourManifest.drill.platedComponentHoles,four.report.expectedDrills.length);
      assert.equal(fourManifest.drill.platedViaHoles,four.report.expectedVias.length);
      assert.deepEqual(Object.keys(fourManifest.gerber.layers).sort(),["B.Cu","F.Cu","In1.Cu","In2.Cu"]);
      assert.ok(fourManifest.gerber.layers["In1.Cu"].tracks>0&&fourManifest.gerber.layers["In2.Cu"].tracks>0);
      assert.equal(Object.keys(fourManifest.files).filter(p=>p.startsWith("plots/")).length,9);
      assert.equal(readFileSync(fourInput,"utf8"),fourSnapshot);
      // Real KiCad filled-zone plot review on both generic local identity boards,
      // in both layer counts. Existing bare export must continue to refuse.
      for(const [source,isFour] of [[state.document,false],[four.document,true]]){
        const zoned=editLocalThtCommonReviewDocument(catalog,source,{type:"add-zone",
          net:source.project.routes[0].net,layer:isFour?"inner1":"top",clearance:.2,
          bounds:{xMin:-13,xMax:13,yMin:-10.5,yMax:10.5}}).document;
        const zoneBefore=JSON.stringify(zoned);
        const zPath=join(dir,isFour?"local-zone-four.json":"local-zone-two.json");
        const zZip=join(dir,isFour?"local-zone-four.zip":"local-zone-two.zip");
        const zOpts={localTht:true,fourLayer:isFour,includeGerbers:true};
        writeFileSync(zPath,zoneBefore);
        const candidate=localThtZoneInput(catalog,zoned,zOpts);
        assert.deepEqual(candidate.document,zoned);
        assert.equal(candidate.board,isFour?fourPrepared.report.board:prepared.report.board);
        assert.throws(()=>localThtZoneInput(catalog,zoned,{fourLayer:!isFour}));
        assert.throws(()=>localThtZoneInput(catalog,source,zOpts));
        if(target===doc)assert.throws(()=>localThtZoneInput(catalog,{...zoned,project:{...zoned.project,routes:[]}},zOpts),/Unrouted net/);
        // A real pour must connect the removed route; top copper reaches both
        // plated and SMD endpoints. A remote same-net outline must still fail.
        const zoneOnly={...zoned,project:{...zoned.project,
          routes:zoned.project.routes.slice(1),zones:zoned.project.zones.map(z=>({...z,layer:"top"}))}};
        const zoneOnlyPath=join(dir,isFour?"zone-connect-four.json":"zone-connect-two.json");
        const zoneOnlyZip=join(dir,isFour?"zone-connect-four.zip":"zone-connect-two.zip");
        const noContact={...zoneOnly,project:{...zoneOnly.project,zones:zoneOnly.project.zones.map(z=>({...z,
          bounds:{xMin:-2,xMax:2,yMin:7,yMax:10}}))}};
        writeFileSync(zoneOnlyPath,JSON.stringify(noContact));
        assert.ok(localThtZoneInput(catalog,noContact,zOpts).report.preview.ratlines.length);
        assert.throws(()=>reviewCommonZones(zoneOnlyPath,zoneOnlyZip,zOpts));
        assert.equal(existsSync(zoneOnlyZip),false);
        writeFileSync(zoneOnlyPath,JSON.stringify(zoneOnly));
        const connected=reviewCommonZones(zoneOnlyPath,zoneOnlyZip,zOpts);
        assert.equal(connected.drc.errors,0);
        assert.equal(connected.drc.unconnected,0);
        assert.equal(connected.orderReady,false);
        assert.equal(connected.gerberVerified,true);
        assert.equal(readFileSync(zoneOnlyPath,"utf8"),JSON.stringify(zoneOnly));
        for(const bad of [{includeGerbers:false},{localEvidence:true},{partsReview:true},{includeSilk:true},{mixedSides:true}]){
          assert.throws(()=>reviewCommonZones(zPath,zZip,{...zOpts,...bad}),/Gerber-only/);
          assert.equal(existsSync(zZip),false);
        }
        assert.throws(()=>reviewCommonDrills(zPath,{...(isFour?fourOpts:options),outputPath:join(dir,"forbidden-zoned-bare.zip")}),/fill verification/);
        const filled=reviewCommonZones(zPath,zZip,zOpts);
        assert.equal(filled.format,isFour?"pcbwb-local-tht-four-layer-zone-plot-review":"pcbwb-local-tht-zone-plot-review");
        assert.equal(filled.localTht,true);
        assert.equal(filled.copperLayers,isFour?4:2);
        assert.equal(filled.drc.errors,0);
        assert.equal(filled.drc.unconnected,0);
        assert.equal(filled.gerberVerified,true);
        assert.equal(filled.sourceModelParityVerified,false);
        assert.equal(filled.orderReady,false);
        assert.equal(filled.zoneParity.length,1);
        assert.ok(filled.zoneParity[0].polygonAreaMm2>0);
        assert.ok(filled.plotEvidence.gerber.layers[isFour?"In1.Cu":"F.Cu"].regions>0);
        const {hostedLocalThtZonePlotSummary,hostedCommonZonePlotSummary}=await import("../library/browser-independent-review-project.js");
        const {zipSync:zoneZipSync,unzipSync:zoneUnzipSync}=await import("fflate");
        const zData=new Uint8Array(readFileSync(zZip)),zSource=new TextEncoder().encode(zoneBefore);
        const zSummary=await hostedLocalThtZonePlotSummary(zData,zSource,{fourLayer:isFour});
        assert.equal(zSummary.zoneCount,1);
        assert.equal(zSummary.localEvidence,false);
        const geometry=await hostedLocalThtZonePlotSummary(zData,zSource,{fourLayer:isFour,withGeometry:true});
        assert.equal(geometry.filledZones.length,1);
        assert.equal(geometry.filledZones[0].id,zoned.project.zones[0].id);
        assert.equal(geometry.filledZones[0].net,zoned.project.zones[0].net);
        assert.equal(geometry.filledZones[0].layer,isFour?"inner1":"top");
        assert.equal(geometry.filledZones[0].contours.length,filled.zoneParity[0].filledPolygons);
        assert.ok(geometry.filledZones[0].contours.every(p=>p.length>=3&&p.every(v=>v.length===2&&v.every(Number.isFinite))));
        const alteredPreview=zoneUnzipSync(zData);
        const alteredManifest=JSON.parse(new TextDecoder().decode(alteredPreview["review-manifest.json"]));
        alteredPreview["reference.kicad_pcb"]=new TextEncoder().encode("(kicad_pcb)");
        const previewHash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",alteredPreview["reference.kicad_pcb"])),b=>b.toString(16).padStart(2,"0")).join("");
        alteredManifest.files["reference.kicad_pcb"]={bytes:alteredPreview["reference.kicad_pcb"].length,sha256:previewHash};
        alteredManifest.plotEvidence.filledBoardSha256=previewHash;
        alteredPreview["review-manifest.json"]=new TextEncoder().encode(JSON.stringify(alteredManifest));
        await assert.rejects(()=>hostedLocalThtZonePlotSummary(zoneZipSync(alteredPreview),zSource,{fourLayer:isFour,withGeometry:true}),/Missing filled zone/);
        await assert.rejects(()=>hostedLocalThtZonePlotSummary(zData,zSource,{fourLayer:!isFour}));
        await assert.rejects(()=>hostedCommonZonePlotSummary(zData,new TextEncoder().encode(JSON.stringify({document:zoned,localEvidence:false})),{fourLayer:isFour}));
        await assert.rejects(()=>hostedLocalThtZonePlotSummary(zData,new TextEncoder().encode(JSON.stringify(source)),{fourLayer:isFour}));
        for(const mutate of [m=>m.localTht=false,m=>m.copperLayers=isFour?2:4,m=>m.orderReady=true,m=>m.zoneParity[0].filledPolygons=0]){
          const files=zoneUnzipSync(zData),m=JSON.parse(new TextDecoder().decode(files["review-manifest.json"]));
          mutate(m);files["review-manifest.json"]=new TextEncoder().encode(JSON.stringify(m));
          await assert.rejects(()=>hostedLocalThtZonePlotSummary(zoneZipSync(files),zSource,{fourLayer:isFour}));
        }
        const changedZoneFiles=zoneUnzipSync(zData);
        changedZoneFiles["reference.kicad_pcb"][0]^=1;
        await assert.rejects(()=>hostedLocalThtZonePlotSummary(zoneZipSync(changedZoneFiles),zSource,{fourLayer:isFour}));
        assert.equal(readFileSync(zPath,"utf8"),zoneBefore);
        assert.throws(()=>reviewCommonZones(zPath,zZip,zOpts),/existing/);
        execFileSync("python3",["-c",`
import hashlib, io, json, pathlib, sys, threading, urllib.request, urllib.error, zipfile
from http.server import HTTPServer
from scripts.manufacturing_server import (make_handler, LOCAL_THT_ZONE_API, LOCAL_THT_FOUR_ZONE_API,
    common_zone_plot_delivery, Rejected)
source = pathlib.Path(sys.argv[1]).read_bytes()
offline = pathlib.Path(sys.argv[2])
four = sys.argv[3] == "4"
document = json.loads(source)
api = LOCAL_THT_FOUR_ZONE_API if four else LOCAL_THT_ZONE_API
other = LOCAL_THT_ZONE_API if four else LOCAL_THT_FOUR_ZONE_API
assert common_zone_plot_delivery(offline, document, False, four_layer=four, local_tht=True) == offline.read_bytes()
with HTTPServer(("127.0.0.1", 0), make_handler("http://127.0.0.1:0", pathlib.Path("."))) as server:
    origin = "http://127.0.0.1:" + str(server.server_port)
    server.RequestHandlerClass = make_handler(origin, pathlib.Path("."))
    worker = threading.Thread(target=server.serve_forever)
    worker.start()
    try:
        with urllib.request.urlopen(origin + api, timeout=10) as response:
            info = json.load(response)
            assert info["orderReady"] is False and info["zoneFill"] is True
            assert info["copperLayers"] == (4 if four else 2)
        headers = {"Origin": origin, "Content-Type": "application/json"}
        def reject(path, body, expected, origin_header=origin):
            try:
                urllib.request.urlopen(urllib.request.Request(origin + path, body,
                    {"Origin": origin_header, "Content-Type": "application/json"}), timeout=30)
            except urllib.error.HTTPError as exc:
                assert exc.code == expected, exc.code
            else:
                raise AssertionError("Unexpected admission")
        reject(other, source, 422)
        bare = json.loads(source)
        del bare["project"]["zones"]
        reject(api, json.dumps(bare).encode(), 422)
        reject(api, source, 403, "https://invalid.example")
        with urllib.request.urlopen(urllib.request.Request(origin + api, source, headers), timeout=390) as response:
            data = response.read()
            assert response.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(source).hexdigest()
            assert response.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(data).hexdigest()
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            manifest = json.loads(z.read("review-manifest.json"))
            assert manifest["localTht"] is True and manifest["orderReady"] is False
            assert manifest["copperLayers"] == (4 if four else 2)
            assert json.loads(z.read("design.json")) == document
            assert len(manifest["files"]) == info["manifestFiles"]
            payload = {name: z.read(name) for name in z.namelist()}
        manifest["localTht"] = False
        payload["review-manifest.json"] = json.dumps(manifest).encode()
        tampered = offline.with_name("tampered-" + offline.name)
        with zipfile.ZipFile(tampered, "w") as z:
            for name, data in payload.items():
                z.writestr(name, data)
        try:
            common_zone_plot_delivery(tampered, document, False, four_layer=four, local_tht=True)
        except Rejected:
            pass
        else:
            raise AssertionError("Wrong scope accepted")
    finally:
        server.shutdown()
        worker.join()
`,zPath,zZip,isFour?"4":"2"],{timeout:420000,stdio:"pipe"});
        console.log("Local identity zone fill and plot:",target===mixed?"mixed":"THT",isFour?"4 layer":"2 layer");
      }
      const manifest=reviewCommonDrills(input,options);
      assert.equal(manifest.format,"pcbwb-local-tht-fabrication-review");
      assert.equal(manifest.orderReady,false);
      assert.equal(manifest.manufacturingQualified,false);
      assert.deepEqual(manifest.localThtReview.partIds,["local-header"]);
      assert.equal(manifest.localThtReview.sourceAuthenticityVerified,false);
      assert.equal(manifest.netAudit.serializedNetAssignmentsVerified,true);
      assert.equal(manifest.netAudit.pads,report.preview.pads.length);
      assert.equal(manifest.netAudit.tracks,report.segments);
      assert.equal(manifest.drill.platedComponentHoles,report.expectedDrills.length);
      assert.equal(manifest.gerber.mountClass,target===mixed?"mixed":"tht-only");
      assert.deepEqual(Object.keys(manifest.gerber.layers).sort(),["B.Cu","F.Cu"]);
      for(const layer of Object.values(manifest.gerber.layers))assert.equal(layer.regions,0);
      assert.equal(Object.keys(manifest.files).filter(p=>p.startsWith("plots/")).length,7);
      assert.ok(!Object.keys(manifest.files).some(p=>/BOM|CPL/i.test(p)));
      const originalZip=readFileSync(output);
      const {hostedLocalThtReviewSummary,hostedLocalThtPartsReviewSummary,hostedCommonReviewSummary,hostedLocalThtFourLayerReviewSummary,hostedLocalThtFourLayerPartsReviewSummary}=await import("../library/browser-independent-review-project.js");
      const {zipSync,unzipSync,strToU8}=await import("fflate");
      const sourceBytes=new TextEncoder().encode(snapshot);
      const fourBytes=new TextEncoder().encode(fourSnapshot),fourData=readFileSync(fourZip);
      // Separate four-layer parts archive: admit only the matching explicit browser scope.
      assert.throws(()=>reviewCommonDrills(fourInput,{...fourOpts,partsReview:true,outputPath:undefined}),/Parts review requires/);
      const fourPartsPath=join(dir,"DO_NOT_ORDER-local-tht-four-layer-tables.zip");
      const fourParts=reviewCommonDrills(fourInput,{...fourOpts,partsReview:true,outputPath:fourPartsPath});
      assert.equal(fourParts.format,"pcbwb-local-tht-four-layer-parts-review");
      assert.equal(fourParts.orderReady,false);
      assert.equal(fourParts.manufacturingQualified,false);
      assert.equal(fourParts.independentDrcExecuted,true);
      assert.equal(Object.keys(fourParts.files).length,16);
      assert.equal(fourParts.assemblyReview.count,four.document.project.components.length);
      assert.equal(fourParts.assemblyReview.anchorParity,true);
      assert.equal(fourParts.assemblyReview.modelAngleParity,true);
      for(const flag of ["centroidVerified","rotationVerified","assemblyVerified","orderReady","sourceAuthenticityVerified","partIdentityVerified"])
        assert.equal(fourParts.assemblyReview[flag],false);
      const fourPartsData=readFileSync(fourPartsPath),fourPayload=unzipSync(fourPartsData);
      const fourAnchor=JSON.parse(new TextDecoder().decode(fourPayload["REVIEW_ONLY-anchor-audit.json"]));
      assert.equal(fourAnchor.revisionSha256,fourParts.documentSha256);
      assert.equal(fourAnchor.boardSha256,fourParts.boardSha256);
      assert.equal(fourAnchor.placements.length,fourParts.assemblyReview.count);
      for(const name of fourParts.assemblyReview.files)
        assert.equal(createHash("sha256").update(fourPayload[name]).digest("hex"),fourParts.files[name].sha256);
      assert.equal(readFileSync(fourInput,"utf8"),fourSnapshot);
      assert.throws(()=>reviewCommonDrills(fourInput,{...fourOpts,partsReview:true,outputPath:fourPartsPath}),/Refusing existing/);
      assert.deepEqual(readFileSync(fourPartsPath),fourPartsData);
      await assert.rejects(()=>hostedLocalThtFourLayerReviewSummary(fourPartsData,fourBytes));
      await assert.rejects(()=>hostedLocalThtPartsReviewSummary(fourPartsData,fourBytes,{}));
      const {exportLocalThtAssemblyReview:fourTablesFor}=await import("../site/round-tht-migration.js");
      const fourTables=fourTablesFor(catalog,four.document);
      const fourPartsSummary=await hostedLocalThtFourLayerPartsReviewSummary(fourPartsData,fourBytes,fourTables);
      assert.equal(fourPartsSummary.partsCount,four.document.project.components.length);
      assert.equal(fourPartsSummary.copperLayers,4);
      assert.equal(fourPartsSummary.files,16);
      await assert.rejects(()=>hostedLocalThtFourLayerPartsReviewSummary(fourData,fourBytes,fourTables));
      await assert.rejects(()=>hostedLocalThtFourLayerPartsReviewSummary(fourPartsData,sourceBytes,fourTables));
      await assert.rejects(()=>hostedLocalThtFourLayerPartsReviewSummary(fourPartsData,fourBytes,{...fourTables,placementCsv:"wrong"}));
      const mutatedParts=unzipSync(fourPartsData);
      const mutatedAnchor=JSON.parse(new TextDecoder().decode(mutatedParts["REVIEW_ONLY-anchor-audit.json"]));
      mutatedAnchor.placements[0].modelXmm++;
      const changedAnchor=strToU8(JSON.stringify(mutatedAnchor));
      mutatedParts["REVIEW_ONLY-anchor-audit.json"]=changedAnchor;
      const mutatedManifest=JSON.parse(new TextDecoder().decode(mutatedParts["review-manifest.json"]));
      mutatedManifest.files["REVIEW_ONLY-anchor-audit.json"]={bytes:changedAnchor.length,sha256:createHash("sha256").update(changedAnchor).digest("hex")};
      mutatedParts["review-manifest.json"]=strToU8(JSON.stringify(mutatedManifest));
      await assert.rejects(()=>hostedLocalThtFourLayerPartsReviewSummary(zipSync(mutatedParts),fourBytes,fourTables));
      const fourSummary=await hostedLocalThtFourLayerReviewSummary(fourData,fourBytes);
      assert.equal(fourSummary.copperLayers,4);
      assert.equal(fourSummary.files,13);
      assert.equal(fourSummary.componentHoles,four.report.expectedDrills.length);
      assert.equal(fourSummary.viaHoles,four.report.expectedVias.length);
      await assert.rejects(()=>hostedLocalThtReviewSummary(fourData,fourBytes));
      await assert.rejects(()=>hostedLocalThtFourLayerReviewSummary(originalZip,sourceBytes));
      await assert.rejects(()=>hostedLocalThtFourLayerReviewSummary(fourData,sourceBytes));
      for(const mutate of [
        m=>delete m.gerber.layers["In2.Cu"],
        m=>m.gerber.layers["In1.Cu"].smdPadFlashes=1,
        m=>m.gerber.layers["In1.Cu"].viaFlashes++,
        m=>m.gerber.layers["In2.Cu"].regions=1,
        m=>m.gerber.layers["In2.Cu"].tracks=-1,
        m=>m.orderReady=true,
        m=>m.localThtReview.partIds=["wrong"]
      ]){
        const f=unzipSync(fourData),m=JSON.parse(new TextDecoder().decode(f["review-manifest.json"]));
        mutate(m);f["review-manifest.json"]=strToU8(JSON.stringify(m));
        await assert.rejects(()=>hostedLocalThtFourLayerReviewSummary(zipSync(f),fourBytes));
      }
      const alteredFour=unzipSync(fourData);
      const innerFile="plots/"+fourManifest.gerber.layers["In1.Cu"].file;
      alteredFour[innerFile][0]^=1;
      await assert.rejects(()=>hostedLocalThtFourLayerReviewSummary(zipSync(alteredFour),fourBytes));
      // Explicit offline archive; the ordinary hosted format must remain unchanged.
      assert.throws(()=>reviewCommonDrills(input,{...options,partsReview:true,outputPath:undefined}),/Parts review requires/);
      const tablesOutput=join(dir,"DO_NOT_ORDER-local-tht-tables.zip");
      const tablesManifest=reviewCommonDrills(input,{...options,partsReview:true,outputPath:tablesOutput});
      assert.equal(tablesManifest.format,"pcbwb-local-tht-parts-review");
      assert.equal(tablesManifest.orderReady,false);
      assert.equal(tablesManifest.assemblyReview.count,state.document.project.components.length);
      assert.equal(tablesManifest.assemblyReview.anchorParity,true);
      assert.equal(tablesManifest.assemblyReview.modelAngleParity,true);
      for(const flag of ["centroidVerified","rotationVerified","assemblyVerified","orderReady","sourceAuthenticityVerified","partIdentityVerified"])
        assert.equal(tablesManifest.assemblyReview[flag],false);
      const tablesZip=readFileSync(tablesOutput),payload=unzipSync(tablesZip);
      const anchor=JSON.parse(new TextDecoder().decode(payload["REVIEW_ONLY-anchor-audit.json"]));
      assert.equal(anchor.revisionSha256,tablesManifest.documentSha256);
      assert.equal(anchor.reviewPartsCount,state.document.project.components.length);
      assert.equal(anchor.placements.length,anchor.reviewPartsCount);
      for(const name of tablesManifest.assemblyReview.files)
        assert.equal(createHash("sha256").update(payload[name]).digest("hex"),tablesManifest.files[name].sha256);
      assert.ok(new TextDecoder().decode(payload["REVIEW_ONLY-parts.csv"]).includes('"local","local-header",""'));
      await assert.rejects(()=>hostedLocalThtReviewSummary(tablesZip,sourceBytes));
      const {exportLocalThtAssemblyReview}=await import("../site/round-tht-migration.js");
      const expectedTables=exportLocalThtAssemblyReview(catalog,state.document);
      const partsSummary=await hostedLocalThtPartsReviewSummary(tablesZip,sourceBytes,expectedTables);
      assert.equal(partsSummary.partsCount,state.document.project.components.length);
      await assert.rejects(()=>hostedLocalThtPartsReviewSummary(originalZip,sourceBytes,expectedTables));
      await assert.rejects(()=>hostedLocalThtPartsReviewSummary(tablesZip,sourceBytes,{...expectedTables,partsCsv:"wrong"}));
      const altered=unzipSync(tablesZip),alteredReport=JSON.parse(new TextDecoder().decode(altered["REVIEW_ONLY-anchor-audit.json"]));
      alteredReport.placements[0].modelXmm++;
      altered["REVIEW_ONLY-anchor-audit.json"]=strToU8(JSON.stringify(alteredReport));
      const alteredManifest=JSON.parse(new TextDecoder().decode(altered["review-manifest.json"]));
      const data=altered["REVIEW_ONLY-anchor-audit.json"];
      alteredManifest.files["REVIEW_ONLY-anchor-audit.json"]={bytes:data.length,sha256:createHash("sha256").update(data).digest("hex")};
      altered["review-manifest.json"]=strToU8(JSON.stringify(alteredManifest));
      await assert.rejects(()=>hostedLocalThtPartsReviewSummary(zipSync(altered),sourceBytes,expectedTables));
      const summary=await hostedLocalThtReviewSummary(originalZip,sourceBytes);
      assert.deepEqual(summary.localPartIds,["local-header"]);
      assert.equal(summary.componentHoles,report.expectedDrills.length);
      await assert.rejects(()=>hostedCommonReviewSummary(originalZip,sourceBytes));
      for(const mutate of [
        m=>m.localThtReview.partIds=["other"],m=>m.localThtReview.orderReady=true,
        m=>m.netAudit.tracks++,m=>delete m.gerber.layers["F.Cu"].regions
      ]){
        const payload=unzipSync(originalZip),changed=JSON.parse(new TextDecoder().decode(payload["review-manifest.json"]));
        mutate(changed);
        payload["review-manifest.json"]=strToU8(JSON.stringify(changed));
        await assert.rejects(()=>hostedLocalThtReviewSummary(zipSync(payload),sourceBytes));
      }
      assert.throws(()=>reviewCommonDrills(input,options),/Refusing existing/);
      assert.deepEqual(readFileSync(output),originalZip);
      assert.equal(readFileSync(input,"utf8"),snapshot);
      const hosted=JSON.parse(execFileSync("python3",["-c",`
import hashlib, io, json, pathlib, sys, threading, urllib.request, urllib.error, zipfile
from http.server import HTTPServer
from scripts.manufacturing_server import make_handler, LOCAL_THT_API, LOCAL_THT_FILENAME, COMMON_API, LOCAL_THT_PARTS_API, LOCAL_THT_PARTS_FILENAME, LOCAL_THT_FOUR_API, LOCAL_THT_FOUR_FILENAME, LOCAL_THT_FOUR_PARTS_API, LOCAL_THT_FOUR_PARTS_FILENAME, common_review_delivery, Rejected
source = pathlib.Path(sys.argv[1]).read_bytes()
four_source = pathlib.Path(sys.argv[2]).read_bytes()
with HTTPServer(("127.0.0.1", 0), make_handler("http://127.0.0.1:0", pathlib.Path("."))) as server:
    origin = "http://127.0.0.1:" + str(server.server_port)
    server.RequestHandlerClass = make_handler(origin, pathlib.Path("."))
    worker = threading.Thread(target=server.serve_forever)
    worker.start()
    try:
        with urllib.request.urlopen(origin + LOCAL_THT_FOUR_API, timeout=10) as response:
            info = json.load(response)
            assert info["service"] == "pcbwb-local-tht-four-layer-fabrication-review-v1"
            assert info["orderReady"] is False and info["partsReview"] is False
            assert info["copperLayers"] == 4 and info["gerberLayers"] == 8 and info["manifestFiles"] == 13
        with urllib.request.urlopen(origin + LOCAL_THT_FOUR_PARTS_API, timeout=10) as response:
            info = json.load(response)
            assert info["service"] == "pcbwb-local-tht-four-layer-parts-review-v1"
            assert info["orderReady"] is False and info["partsReview"] is True
            assert info["copperLayers"] == 4 and info["gerberLayers"] == 8 and info["manifestFiles"] == 16
        with urllib.request.urlopen(origin + LOCAL_THT_API, timeout=10) as response:
            info = json.load(response)
            assert info["service"] == "pcbwb-local-tht-fabrication-review-v1"
            assert info["orderReady"] is False and info["partsReview"] is False
        with urllib.request.urlopen(origin + LOCAL_THT_PARTS_API, timeout=10) as response:
            info = json.load(response)
            assert info["service"] == "pcbwb-local-tht-parts-review-v1"
            assert info["orderReady"] is False and info["partsReview"] is True and info["manifestFiles"] == 14
        def post(endpoint, body, sender):
            return urllib.request.urlopen(urllib.request.Request(origin + endpoint, body,
                {"Origin": sender, "Content-Type": "application/json"}), timeout=190)
        for endpoint, body, sender, status in ((LOCAL_THT_API, source, "https://other.test", 403),
                (LOCAL_THT_API, b"{}", origin, 422), (COMMON_API, source, origin, 422),
                (LOCAL_THT_PARTS_API, b"{}", origin, 422), (LOCAL_THT_PARTS_API, source, "https://other.test", 403),
                (LOCAL_THT_FOUR_API, source, origin, 422), (LOCAL_THT_API, four_source, origin, 422),
                (LOCAL_THT_PARTS_API, four_source, origin, 422), (LOCAL_THT_FOUR_API, four_source, "https://other.test", 403),
                (LOCAL_THT_FOUR_PARTS_API, source, origin, 422), (LOCAL_THT_FOUR_PARTS_API, b"{}", origin, 422),
                (LOCAL_THT_FOUR_PARTS_API, four_source, "https://other.test", 403)):
            try:
                with post(endpoint, body, sender):
                    raise AssertionError("accepted invalid local THT HTTP request")
            except urllib.error.HTTPError as error:
                assert error.code == status
        with post(LOCAL_THT_FOUR_API, four_source, origin) as response:
            four_data = response.read()
            assert LOCAL_THT_FOUR_FILENAME in response.headers["Content-Disposition"]
            assert response.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(four_source).hexdigest()
            assert response.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(four_data).hexdigest()
        with zipfile.ZipFile(io.BytesIO(four_data)) as z:
            assert len(z.namelist()) == 14 and z.testzip() is None
            assert json.loads(z.read("design.json")) == json.loads(four_source)
            four_manifest = json.loads(z.read("review-manifest.json"))
            assert four_manifest["format"] == "pcbwb-local-tht-four-layer-fabrication-review"
            assert four_manifest["orderReady"] is False and four_manifest["manufacturingQualified"] is False
            assert set(four_manifest["gerber"]["layers"]) == {"F.Cu", "In1.Cu", "In2.Cu", "B.Cu"}
            assert four_manifest["netAudit"]["serializedNetAssignmentsVerified"] is True
            assert "assemblyReview" not in four_manifest
            four_payload = {name: z.read(name) for name in z.namelist()}
        four_temp = pathlib.Path(sys.argv[2]).with_name("hosted-four-test.zip")
        def reject_four(**opts):
            try:
                common_review_delivery(four_temp, four_source, **opts)
            except Rejected:
                return
            raise AssertionError("accepted invalid four-layer delivery")
        four_temp.write_bytes(four_data)
        reject_four(local_tht=True)
        reject_four(local_tht=True, local_tht_four=True, local_tht_parts=True)
        assert common_review_delivery(four_temp, four_source, local_tht=True, local_tht_four=True) == four_data
        for key, value in (("smdPadFlashes", 1), ("regions", 1), ("viaFlashes", 999), ("tracks", -1)):
            altered = json.loads(four_payload["review-manifest.json"])
            altered["gerber"]["layers"]["In1.Cu"][key] = value
            with zipfile.ZipFile(four_temp, "w") as z:
                for name, content in four_payload.items():
                    z.writestr(name, json.dumps(altered).encode() if name == "review-manifest.json" else content)
            reject_four(local_tht=True, local_tht_four=True)
        with post(LOCAL_THT_FOUR_PARTS_API, four_source, origin) as response:
            four_parts_data = response.read()
            assert LOCAL_THT_FOUR_PARTS_FILENAME in response.headers["Content-Disposition"]
            assert response.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(four_source).hexdigest()
            assert response.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(four_parts_data).hexdigest()
        with zipfile.ZipFile(io.BytesIO(four_parts_data)) as z:
            assert len(z.namelist()) == 17 and z.testzip() is None
            assert json.loads(z.read("design.json")) == json.loads(four_source)
            four_parts_manifest = json.loads(z.read("review-manifest.json"))
            assert four_parts_manifest["format"] == "pcbwb-local-tht-four-layer-parts-review"
            assert four_parts_manifest["orderReady"] is False and four_parts_manifest["manufacturingQualified"] is False
            assert set(four_parts_manifest["gerber"]["layers"]) == {"F.Cu", "In1.Cu", "In2.Cu", "B.Cu"}
            assert four_parts_manifest["netAudit"]["serializedNetAssignmentsVerified"] is True
            assert four_parts_manifest["assemblyReview"]["anchorParity"] is True
            assert four_parts_manifest["assemblyReview"]["centroidVerified"] is False
            four_parts_payload = {name: z.read(name) for name in z.namelist()}
        four_temp.write_bytes(four_parts_data)
        reject_four(local_tht=True, local_tht_four=True)
        reject_four(local_tht=True, local_tht_parts=True)
        assert common_review_delivery(four_temp, four_source, local_tht=True, local_tht_four=True, local_tht_parts=True) == four_parts_data
        for key, value in (("modelXmm", 999), ("kiCadRotationDeg", 123), ("side", "Bottom")):
            contents = dict(four_parts_payload)
            changed = json.loads(contents["REVIEW_ONLY-anchor-audit.json"])
            changed["placements"][0][key] = value
            raw = json.dumps(changed).encode()
            contents["REVIEW_ONLY-anchor-audit.json"] = raw
            altered = json.loads(contents["review-manifest.json"])
            altered["files"]["REVIEW_ONLY-anchor-audit.json"] = {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
            contents["review-manifest.json"] = json.dumps(altered).encode()
            with zipfile.ZipFile(four_temp, "w") as z:
                for name, content in contents.items():
                    z.writestr(name, content)
            reject_four(local_tht=True, local_tht_four=True, local_tht_parts=True)
        four_temp.unlink()
        with post(LOCAL_THT_API, source, origin) as response:
            data = response.read()
            assert LOCAL_THT_FILENAME in response.headers["Content-Disposition"]
            assert response.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(source).hexdigest()
            assert response.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(data).hexdigest()
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            assert len(z.namelist()) == 12 and z.testzip() is None
            assert json.loads(z.read("design.json")) == json.loads(source)
            manifest = json.loads(z.read("review-manifest.json"))
        with post(LOCAL_THT_PARTS_API, source, origin) as response:
            parts_data = response.read()
            assert LOCAL_THT_PARTS_FILENAME in response.headers["Content-Disposition"]
            assert response.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(source).hexdigest()
            assert response.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(parts_data).hexdigest()
        with zipfile.ZipFile(io.BytesIO(parts_data)) as z:
            assert len(z.namelist()) == 15 and z.testzip() is None
            assert json.loads(z.read("design.json")) == json.loads(source)
            parts_manifest = json.loads(z.read("review-manifest.json"))
            assert parts_manifest["format"] == "pcbwb-local-tht-parts-review"
            assert parts_manifest["orderReady"] is False
            assert parts_manifest["assemblyReview"]["anchorParity"] is True
            assert parts_manifest["assemblyReview"]["centroidVerified"] is False
            payload = {name: z.read(name) for name in z.namelist()}
        # Expanded archive must not pass the old Gerber-only delivery scope.
        temp = pathlib.Path(sys.argv[1]).with_name("hosted-parts-test.zip")
        temp.write_bytes(parts_data)
        def reject_delivery(**opts):
            try:
                common_review_delivery(temp, source, **opts)
            except Rejected:
                return
            raise AssertionError("accepted invalid delivery")
        reject_delivery(local_tht=True)
        assert common_review_delivery(temp, source, local_tht=True, local_tht_parts=True) == parts_data
        # Even an internally rehashed report must not change model anchors or approval.
        for key, value in (("modelXmm", 999), ("kiCadRotationDeg", 123), ("side", "Bottom")):
            changed = json.loads(payload["REVIEW_ONLY-anchor-audit.json"])
            changed["placements"][0][key] = value
            contents = dict(payload)
            raw = json.dumps(changed).encode()
            contents["REVIEW_ONLY-anchor-audit.json"] = raw
            altered = json.loads(payload["review-manifest.json"])
            altered["files"]["REVIEW_ONLY-anchor-audit.json"] = {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
            contents["review-manifest.json"] = json.dumps(altered).encode()
            with zipfile.ZipFile(temp, "w") as z:
                for name, content in contents.items():
                    z.writestr(name, content)
            reject_delivery(local_tht=True, local_tht_parts=True)
        temp.unlink()
        print(json.dumps(manifest))
    finally:
        server.shutdown()
        worker.join()
`,input,fourInput],{encoding:"utf8",timeout:800000,maxBuffer:4*1024*1024}));
      assert.equal(hosted.documentSha256,manifest.documentSha256);
      assert.equal(hosted.boardSha256,manifest.boardSha256);
      assert.deepEqual(hosted.localThtReview,manifest.localThtReview);
      assert.deepEqual(hosted.netAudit,manifest.netAudit);
      assert.equal(readFileSync(input,"utf8"),snapshot);
      console.log("Hosted local THT HTTP review passed:",target===mixed?"mixed":"THT");
      console.log(JSON.stringify({commonLocalTht:target===mixed?"mixed":"THT",actualDrillParity:audit,netAudit:manifest.netAudit,unconnected:0,orderReady:false}));
    }finally{rmSync(dir,{recursive:true,force:true})}
  }
}
