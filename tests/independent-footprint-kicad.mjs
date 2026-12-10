// Synthetic geometry only; never a manufacturer-qualified library.
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
import {auditIndependentKicadModule} from "../scripts/imported-kicad-outlines.js";
const ref={format:"pcbwb-exact-footprint-reference",version:1,units:"mm",lcsc:"C999999999",
  manufacturerPart:"SYNTHETIC",package:"SYNTHETIC-3",source:"https://example.invalid/drawing",
  drawing:"Synthetic only",datum:"body center top view +Y up",
  pads:[{pin:"1",x:-1.2,y:.5,width:.9,height:.6,rotation:0,shape:"rect"},
    {pin:"2",x:-1.2,y:-.5,width:.9,height:.6,rotation:0,shape:"rect"},
    {pin:"3",x:1.2,y:0,width:1,height:.5,rotation:90,shape:"pill",radius:.2}]};
const eight={...ref,lcsc:"C999999998",package:"SYNTHETIC-8",
  pads:Array.from({length:8},(_,i)=>({pin:String(i+1),x:i<4?-2:2,
    y:Number(((i%4)*1.27+.5).toFixed(6)),width:1.4,height:.6,rotation:i%2?37:270,shape:"rect"}))};
const dir=mkdtempSync(join(tmpdir(),"pcbwb-independent-test-"));
try{
  for(const reference of [ref,eight]){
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
}finally{rmSync(dir,{recursive:true,force:true});}
