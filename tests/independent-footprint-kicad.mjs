// Synthetic geometry only; never a manufacturer-qualified library.
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,rmSync,readFileSync,readdirSync,existsSync} from "node:fs";
import {createHash} from "node:crypto";
import {auditReviewLibrary} from "../scripts/audit-independent-review-library.mjs";
import {buildReviewLibrary} from "../scripts/independent-review-library.mjs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {createIndependentFootprintCandidate,reorientIndependentFootprintReference} from "../site/independent-footprint.js";
import {reorientIndependentReferences} from "../scripts/reorient-independent-references.mjs";
import {auditIndependentKicadModule,auditNativeIndependentOutlines} from "../scripts/imported-kicad-outlines.js";
const ref={format:"pcbwb-exact-footprint-reference",version:1,units:"mm",lcsc:"C999999999",
  manufacturerPart:"SYNTHETIC",package:"SYNTHETIC-3",source:"https://example.invalid/drawing",
  drawing:"Synthetic only",datum:"body center top view +Y up",
  pads:[{pin:"1",x:-1.2,y:.5,width:.9,height:.6,rotation:0,shape:"rect"},
    {pin:"2",x:-1.2,y:-.5,width:.9,height:.6,rotation:0,shape:"rect"},
    {pin:"3",x:1.2,y:0,width:1,height:.5,rotation:90,shape:"pill",radius:.2}]};
const eight={...ref,lcsc:"C999999998",package:"SYNTHETIC-8",
  pads:Array.from({length:8},(_,i)=>({pin:String(i+1),x:i<4?-2:2,
    y:Number(((i%4)*1.27+.5).toFixed(6)),width:1.4,height:.6,rotation:i%2?37:270,shape:"rect"}))};
import {createDualRowReference,dualRowTiExample} from "../site/independent-footprint.js";
const dualRow=createDualRowReference(dualRowTiExample());
const dir=mkdtempSync(join(tmpdir(),"pcbwb-independent-test-"));
try{
  for(const reference of [ref,eight,dualRow]){
    const path=join(dir,reference.lcsc+".json");
    writeFileSync(path,JSON.stringify(reference));
    const result=spawnSync(process.execPath,["scripts/verify-independent-footprint.mjs",path],
      {encoding:"utf8",timeout:90000,maxBuffer:4*1024*1024});
    assert.equal(result.status,0,result.stderr||String(result.error));
    const report=JSON.parse(result.stdout);
    assert.match(report.kicadVersion,/^10\./);
    assert.equal(report.parity.expected,reference.pads.length);
    assert.equal(report.parity.matched,reference.pads.length);
    assert.deepEqual(report.parity.issues,[]);
    assert.notEqual(report.candidateSha256,report.upgradedSha256);
    assert.equal(report.orderReady,false);
    assert.equal(report.geometryReviewed,false);
    assert.equal(report.sourceAuthenticated,false);
    assert.equal(report.maskPasteReviewed,false);
    const c=createIndependentFootprintCandidate(reference);
    const damaged=report.upgradedModuleText.replace(/\(size\s+[-.\d]+\s+[-.\d]+\)/g,"(size 0.001 0.001)");
    // Mutate a copper pad rather than depending on KiCad's line wrapping.
    const missing=report.upgradedModuleText.replace(/\(pad\s+"1"/,'(pad "999"');
    assert.ok(auditIndependentKicadModule(damaged,c).issues.length);
    assert.ok(auditIndependentKicadModule(missing,c).issues.length);
    console.log(JSON.stringify({lcsc:reference.lcsc,parity:report.parity,kicadVersion:report.kicadVersion}));
  }
  // Published exact-source reference is also exercised through real KiCad.
  const mosfet=JSON.parse(readFileSync("site/reference-c65189.json","utf8"));
  const mosfetCandidate=createIndependentFootprintCandidate(mosfet);
  assert.deepEqual(mosfetCandidate.pads.map(p=>[p.pin,p.x,p.y,p.width,p.height]),[
    ["1",-.95,-1,.6,.7],["2",.95,-1,.6,.7],["3",0,1,.6,.7]]);
  const mosfetOutput=join(dir,"mosfet-reference-library");
  const mosfetLibrary=buildReviewLibrary([mosfet],mosfetOutput);
  assert.equal(mosfetLibrary.orderReady,false);
  assert.deepEqual(auditReviewLibrary([mosfet],mosfetOutput).parts.map(p=>p.matchedPads),[3]);
  assert.equal(mosfetCandidate.sourceAuthenticated,false);
  // Exact TI part identity with the published nominal DBV example geometry.
  const tristate=JSON.parse(readFileSync("site/reference-c23654.json","utf8"));
  const tristateCandidate=createIndependentFootprintCandidate(tristate);
  assert.deepEqual(tristateCandidate.pads.map(p=>[p.pin,p.x,p.y,p.width,p.height,p.radius]),[
    ["1",-1.3,.95,1.1,.6,.05],["2",-1.3,0,1.1,.6,.05],["3",-1.3,-.95,1.1,.6,.05],
    ["4",1.3,-.95,1.1,.6,.05],["5",1.3,.95,1.1,.6,.05]]);
  const tristateOutput=join(dir,"tristate-reference-library");
  assert.equal(buildReviewLibrary([tristate],tristateOutput).orderReady,false);
  assert.deepEqual(auditReviewLibrary([tristate],tristateOutput).parts.map(p=>p.matchedPads),[5]);
  assert.equal(tristateCandidate.sourceAuthenticated,false);
  const output=join(dir,"library-bundle");
  const source=join(dir,"references.json");
  writeFileSync(source,JSON.stringify([ref,eight]));
  const run=spawnSync(process.execPath,["scripts/independent-review-library.mjs",source,output],
    {encoding:"utf8",timeout:180000,maxBuffer:4*1024*1024});
  assert.equal(run.status,0,run.stderr||String(run.error));
  const manifest=JSON.parse(readFileSync(join(output,"manifest.json"),"utf8"));
  assert.deepEqual(JSON.parse(run.stdout),manifest);
  assert.equal(manifest.orderReady,false);
  assert.equal(manifest.sourceAuthenticated,false);
  assert.equal(manifest.geometryReviewed,false);
  assert.equal(manifest.maskPasteReviewed,false);
  assert.equal(manifest.parts.length,2);
  const lib=join(output,manifest.library);
  assert.deepEqual(readdirSync(lib).sort(),manifest.parts.map(p=>p.file).sort());
  for(const [i,part] of manifest.parts.entries()){
    const c=createIndependentFootprintCandidate([ref,eight][i]);
    const bytes=readFileSync(join(lib,part.file));
    assert.equal(part.upgradedSha256,createHash("sha256").update(bytes).digest("hex"));
    assert.equal(part.referenceSha256,createHash("sha256").update(JSON.stringify([ref,eight][i])).digest("hex"));
    assert.deepEqual(auditIndependentKicadModule(bytes.toString("utf8"),c).issues,[]);
    assert.equal(part.orderReady,false);
  }
  const report=auditReviewLibrary([ref,eight],output);
  assert.deepEqual(report.parts.map(p=>p.matchedPads),[3,8]);
  assert.equal(report.orderReady,false);
  const cli=spawnSync(process.execPath,["scripts/audit-independent-review-library.mjs",source,output],{encoding:"utf8"});
  assert.equal(cli.status,0,cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout),report);
  assert.throws(()=>auditReviewLibrary([ref],output),/manifest/);
  assert.throws(()=>auditReviewLibrary([ref,{...eight,datum:"changed"}],output),/scope mismatch/);
  assert.throws(()=>auditReviewLibrary([ref,ref],output),/duplicate/);
  const modulePath=join(lib,manifest.parts[0].file);
  const originalModule=readFileSync(modulePath,"utf8");
  const changedModule=originalModule.replace(/\(size\s+[-.\d]+\s+[-.\d]+\)/g,"(size 0.001 0.001)");
  assert.notEqual(originalModule,changedModule);
  writeFileSync(modulePath,changedModule);
  assert.throws(()=>auditReviewLibrary([ref,eight],output),/hash mismatch/);
  const manifestPath=join(output,"manifest.json");
  const original=readFileSync(manifestPath,"utf8");
  const forged=JSON.parse(original);
  forged.parts[0].upgradedSha256=createHash("sha256").update(changedModule).digest("hex");
  writeFileSync(manifestPath,JSON.stringify(forged));
  assert.throws(()=>auditReviewLibrary([ref,eight],output),/copper parity/);
  writeFileSync(modulePath,originalModule);
  writeFileSync(manifestPath,original);
  const extra=join(lib,"unexpected.kicad_mod");
  writeFileSync(extra,originalModule);
  assert.throws(()=>auditReviewLibrary([ref,eight],output),/directory entries/);
  rmSync(extra);
  const promoted=JSON.parse(original);promoted.orderReady=true;
  writeFileSync(manifestPath,JSON.stringify(promoted));
  assert.throws(()=>auditReviewLibrary([ref,eight],output),/review scope/);
  writeFileSync(manifestPath,original);
  assert.deepEqual(auditReviewLibrary([ref,eight],output),report);
  console.log("Independent review library transfer audit: positive, reference, hash, copper and scope gates passed");
  // Existing directory must remain untouched even when the new inputs are valid.
  assert.throws(()=>buildReviewLibrary([ref],output),/EEXIST/);
  assert.equal(readFileSync(join(output,"manifest.json"),"utf8"),original);
  const absent=join(dir,"must-not-exist");
  assert.throws(()=>buildReviewLibrary([ref,ref],absent,()=>assert.fail("KiCad must not run")),/Duplicate/);
  assert.throws(()=>buildReviewLibrary([ref,{...eight,datum:""}],absent,()=>assert.fail("KiCad must not run")),/explicit source/);
  assert.throws(()=>buildReviewLibrary([ref],absent,()=>({})),/Incomplete/);
  assert.throws(()=>buildReviewLibrary([ref],absent,()=>{throw Error("synthetic KiCad failure");}),/synthetic KiCad failure/);
  assert.equal(existsSync(absent),false);
  console.log("Independent review library: two modules, hashes, no-overwrite and failure gates passed");

  // Actual part identities, nominal example geometry transcribed from TI
  // drawings (not source authentication or production qualification).
  const ti=JSON.parse(readFileSync("tests/fixtures/ti-independent-land-patterns.json","utf8"));
  const tiOut=join(dir,"ti-review-library");
  const tiManifest=buildReviewLibrary(ti,tiOut);
  assert.deepEqual(tiManifest.parts.map(p=>p.lcsc),["C5423","C7836"]);
  assert.deepEqual(auditReviewLibrary(ti,tiOut).parts.map(p=>p.matchedPads),[8,5]);
  // Explicit coordinate convention changes create new review-only references.
  // These angles are hypotheses from real supplier center diagnostics, not
  // authenticated component/assembly datum or permission to replace a board.
  const rotations=[{lcsc:"C7836",rotationDeg:180},{lcsc:"C5423",rotationDeg:90}];
  const tiBefore=JSON.stringify(ti);
  const rotated=reorientIndependentReferences(ti,rotations);
  assert.equal(JSON.stringify(ti),tiBefore);
  assert.deepEqual(rotated.map(x=>x.pads.length),[8,5]);
  assert.deepEqual(rotated[0].pads[0],{...ti[0].pads[0],x:-1.905,y:-2.7,rotation:90});
  assert.deepEqual(rotated[1].pads[0],{...ti[1].pads[0],x:1.3,y:-.95,rotation:180});
  for(const [i,r] of rotated.entries()){
    assert.equal(r.source,ti[i].source);
    assert.equal(r.drawing,ti[i].drawing);
    assert.match(r.datum,/review only; not authenticated/);
    assert.equal(createIndependentFootprintCandidate(r).orderReady,false);
  }
  for(const angle of [0,90,180,270]){
    const d=reorientIndependentFootprintReference(eight,angle);
    const back=reorientIndependentFootprintReference(d,(360-angle)%360);
    assert.deepEqual(back.pads,createIndependentFootprintCandidate(eight).pads);
  }
  for(const angle of [-90,45,"90",null,NaN])
    assert.throws(()=>reorientIndependentFootprintReference(ref,angle),/quarter-turn/);
  assert.throws(()=>reorientIndependentReferences(ti,[rotations[0],rotations[0]]),/duplicate/);
  assert.throws(()=>reorientIndependentReferences(ti,[rotations[0],{lcsc:"C123",rotationDeg:90}]),/Missing/);
  assert.throws(()=>reorientIndependentReferences(ti,[rotations[0],{...rotations[1],reflectedX:true}]),/Invalid/);
  const rotationPath=join(dir,"rotations.json"),rotatedPath=join(dir,"rotated-ti.json");
  writeFileSync(rotationPath,JSON.stringify(rotations));
  const rotateCli=()=>spawnSync(process.execPath,["scripts/reorient-independent-references.mjs",
    "tests/fixtures/ti-independent-land-patterns.json",rotationPath,rotatedPath],{encoding:"utf8"});
  const firstRotation=rotateCli();
  assert.equal(firstRotation.status,0,firstRotation.stderr);
  assert.deepEqual(JSON.parse(readFileSync(rotatedPath,"utf8")),rotated);
  const rotatedBytes=readFileSync(rotatedPath,"utf8");
  assert.notEqual(rotateCli().status,0);
  assert.equal(readFileSync(rotatedPath,"utf8"),rotatedBytes);
  const rotatedOut=join(dir,"ti-rotated-review-library");
  const rotatedManifest=buildReviewLibrary(rotated,rotatedOut);
  assert.equal(rotatedManifest.orderReady,false);
  assert.deepEqual(auditReviewLibrary(rotated,rotatedOut).parts.map(p=>p.matchedPads),[8,5]);
  assert.throws(()=>auditReviewLibrary(ti,rotatedOut),/scope mismatch/);
  console.log("Explicitly rotated review library: 13 pads; original references unchanged; no overwrite or approval");
  const entries=ti.map((r,i)=>({ref:"U"+(i+1),placement:{x:i*10,y:2,rotation:i*90},candidate:createIndependentFootprintCandidate(r)}));
  const board="(kicad_pcb "+entries.map(({ref,placement:p,candidate:c})=>
    '(footprint "PCBWB:ReferenceOnly" (layer "F.Cu") (at '+(100+p.x)+' '+(100-p.y)+' '+p.rotation+') (fp_text reference "'+ref+'") '+
    c.pads.map(q=>'(pad "'+q.pin+'" smd roundrect (at '+q.x+' '+(-q.y)+' '+(p.rotation+q.rotation)+') (size '+q.width+' '+q.height+') (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio '+(q.radius/Math.min(q.width,q.height))+'))').join(" ")+')').join(" ")+")";
  const positive=auditNativeIndependentOutlines(board,entries);
  assert.equal(positive.allSelectedMatch,true);
  assert.deepEqual(positive.instances.map(p=>p.matched),[8,5]);
  for(const p of positive.instances){
    assert.equal(p.padDeltas.length,p.expected);
    assert.equal(p.centerSummary.complete,true);
    assert.equal(p.centerSummary.uniformNonzeroOffset,false);
    assert.ok(p.centerSummary.maxCenterDistanceMm<1e-10);
  }
  // Signed zero must survive the CLI JSON round trip without changing the report.
  assert.deepEqual(JSON.parse(JSON.stringify(positive)),positive);
  const frameOf=(result,i=0)=>result.instances[i].frameDiagnostic;
  const frame=(result,angle,reflected=false,i=0)=>frameOf(result,i).hypotheses.find(h=>h.rotationDeg===angle&&h.reflectedX===reflected);
  assert.equal(frameOf(positive).hypotheses.length,8);
  assert.ok(frame(positive,0).maxResidualMm<1e-10);
  assert.ok(frame(positive,180).maxResidualMm>1);
  // Transform all numbered centers, preserving pin identity. Never adopt a fit.
  const transformCenters=fn=>board.replace(/(\(pad "\d+" smd roundrect \(at )([-\d.]+) ([-\d.]+)/g,
    (_,prefix,x,y)=>{const [u,v]=fn(Number(x),-Number(y));return prefix+u+" "+(-v);});
  const quarter=auditNativeIndependentOutlines(transformCenters((x,y)=>[-y+.25,x-.5]),entries);
  assert.equal(quarter.allSelectedMatch,false);
  assert.equal(quarter.orderReady,false);
  assert.ok(frame(quarter,90).maxResidualMm<1e-10);
  assert.ok(Math.abs(frame(quarter,90).offsetMm.x-.25)<1e-10);
  assert.ok(Math.abs(frame(quarter,90).offsetMm.y+.5)<1e-10);
  const mirror=auditNativeIndependentOutlines(transformCenters((x,y)=>[-x,y]),entries);
  assert.ok(frame(mirror,0,true).rmsResidualMm<1e-10);
  assert.equal(mirror.allSelectedMatch,false);
  assert.deepEqual(JSON.parse(JSON.stringify(mirror)),mirror);
  // Shift all U1 copper centers in local axes and also resize its first pad.
  // Strict matching must still fail, while the report retains both differences.
  const offset=board.replace(/(\(pad "\d+" smd roundrect \(at )([-\d.]+) ([-\d.]+)/g,
    (_,prefix,x,y)=>prefix+(Number(x)+.2)+" "+(Number(y)-.3))
    .replace("(size 1.55 0.6)","(size 1.5 0.6)");
  const shifted=auditNativeIndependentOutlines(offset,entries);
  assert.equal(shifted.allSelectedMatch,false);
  for(const p of shifted.instances){
    assert.equal(p.matched,0);
    assert.equal(p.centerSummary.uniformNonzeroOffset,true);
    assert.ok(Math.abs(p.centerSummary.meanLocalOffsetMm.x-.2)<1e-10);
    assert.ok(Math.abs(p.centerSummary.meanLocalOffsetMm.y-.3)<1e-10);
    assert.ok(p.centerSummary.maxResidualMm<1e-10);
  }
  assert.equal(shifted.instances[0].padDeltas[0].observed.width,1.5);
  assert.equal(shifted.instances[0].padDeltas[0].expected.width,1.55);
  const nonuniform=offset.replace(/(\(pad "1" smd roundrect \(at )([-\d.]+)/,
    (_,prefix,x)=>prefix+(Number(x)+.1));
  assert.equal(auditNativeIndependentOutlines(nonuniform,entries).instances[0].centerSummary.uniformNonzeroOffset,false);
  const missingPin=auditNativeIndependentOutlines(board.replace('(pad "1"','(pad "999"'),entries);
  assert.equal(missingPin.instances[0].centerSummary.complete,false);
  assert.equal(missingPin.allSelectedMatch,false);
  assert.equal(frameOf(missingPin).complete,false);

  for(const modified of [
    board.replace("(size 1.55 0.6)","(size 1.5 0.6)"),
    board.replace('reference "U1"','reference "U9"'),
    board.replace("(at 110 98 90)","(at 110 98 0)"),
    board.replace('(layer "F.Cu")','(layer "B.Cu")'),
    board.replace('(pad "1"','(pad "9"'),
    board.replace("(at 100 98 0)","(at 100.01 98 0)"),
    board.replace('(fp_text reference "U1")','(fp_text reference "U1") (property "Reference" "X")')
  ])assert.equal(auditNativeIndependentOutlines(modified,entries).allSelectedMatch,false);
  assert.throws(()=>auditNativeIndependentOutlines(board,[entries[0],entries[0]]),/Invalid independent board selection/);
  assert.equal(auditNativeIndependentOutlines(board,[{...entries[0],placement:{...entries[0].placement,side:"bottom"}}]).allSelectedMatch,false);
  console.log("TI nominal example library: 13 pads; placed-board positive and rejection checks passed; review only");
}finally{rmSync(dir,{recursive:true,force:true});}
