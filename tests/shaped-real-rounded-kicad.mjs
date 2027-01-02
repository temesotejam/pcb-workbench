// Real TI drawing-based SMD lands plus explicitly synthetic plated fanout contacts.
// Test geometry, not a functional circuit or a qualified connector.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
import {exportShapedReview} from "../scripts/shaped-plated-review-export.mjs";
import {exportShapedZoneReview} from "../scripts/shaped-zone-fill-review.mjs";
import {execFileSync} from "node:child_process";
import {auditShapedLandDirectory,auditShapedNumberedLands} from "../scripts/shaped-numbered-land-audit.mjs";
import {auditShapedPinConnections} from "../site/shaped-pin-connections.js";
import {zipSync} from "fflate";
import {importShapedAssemblyEvidence} from "../library/browser-independent-review-project.js";
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),"utf8"));
const referencePath=new URL("./fixtures/ti-independent-land-patterns.json",import.meta.url);
const references=read("./fixtures/ti-independent-land-patterns.json"),catalog=read("../library/catalog.json");
const clean=x=>Number(x.toFixed(6))||0;
for(const reference of references){
  for(const version of [1,2]){
    const rotation=version===2?90:0,turn=(x,y)=>rotation?{x:clean(-y),y:clean(x)}:{x:clean(x),y:clean(y)};
    const doc={format:"pcbwb-detached-round-tht-board",version,
      board:{width:36,height:30,...(version===2?{copperLayerCount:4}:{})},
      components:[{ref:"U1",reference,pcb:{x:0,y:0,rotation}}],nets:[],routes:[]};
    for(const sign of [-1,1]){
      const side=reference.pads.filter(p=>Math.sign(p.x)===sign).sort((a,b)=>a.y-b.y);
      assert.ok(side.length>=2);
      const ref=sign<0?"J1":"J2",pitch=reference.lcsc==="C7836"?.95:1.27;
      const pads=side.map((p,i)=>({pin:String(i+1),x:0,y:clean(p.y*2.54/pitch),
        width:1.8,height:1.6,drill:.8,shape:"rect"}));
      doc.components.push({ref,pcb:{...turn(sign*10,0),rotation},reference:{
        format:"pcbwb-shaped-tht-reference",version:1,units:"mm",
        manufacturerPart:"SYNTHETIC_TEST_CONTACTS",package:"Nominal fanout test contacts",
        source:"https://github.com/temesotejam/pcb-workbench",drawing:"Synthetic 2.54 mm test contacts; not a supplier part",
        datum:"Top view X right Y up",pads}});
      side.forEach((p,i)=>{
        if(reference.lcsc==="C7836"&&p.pin==="1")return; // documented NC
        const from={ref:"U1",pin:p.pin},to={ref,pin:pads[i].pin},net="PIN_"+p.pin;
        doc.nets.push({name:net,pins:[from,to]});
        doc.routes.push({id:"T"+p.pin,net,from,to,layer:"top",width:.22,
          waypoints:[turn(p.x+sign*2,p.y)]});
      });
    }
    const model=buildRoundThtReviewBoard(doc,{allowFourLayer:true,allowVias:true,editingOnly:true,
      allowShapedPlated:true,includeShapedReviewBoard:true,includePreview:true,includeRouteIdentity:true});
    assert.equal(model.board,null);assert.deepEqual(model.preview.ratlines,[]);
    assert.equal(model.preview.pads.filter(p=>p.ref==="U1"&&p.shape==="pill").length,reference.pads.length);
    const pins=auditShapedPinConnections(doc,catalog);
    assert.equal(pins.documentedComponents,1);assert.equal(pins.advisoryCount,0);
    assert.equal(pins.rows[0].pins.length,reference.pads.length);
    const dir=mkdtempSync(join(tmpdir(),"pcbwb-real-rounded-"));
    try{
      const input=join(dir,"design.json");writeFileSync(input,JSON.stringify(doc));
      const report=exportShapedReview(input,join(dir,"output"),{assemblyReference:true});
      assert.equal(report.orderReady,false);assert.equal(report.independentDrcExecuted,true);
      assert.equal(report.drc.errors,0);assert.equal(report.drc.unconnected,0);
      assert.equal(report.audit.gerber.layers["F.Cu"].smdPadFlashes,reference.pads.length);
      assert.equal(report.audit.gerber.frontPasteGeometry.padFlashes,reference.pads.length);
      assert.equal(report.audit.gerber.maskGeometry["F.Mask"].smdPadOpenings,reference.pads.length);
      assert.equal(report.audit.drills.platedComponentHoles,reference.pads.length);
      assert.equal(report.copperLayers,version===2?4:2);
      assert.equal(report.assemblyReference.centroidVerified,false);
      console.log(reference.lcsc+" "+report.copperLayers+"-layer rounded SMD review passed");
      // Add an isolated layer plane around a connected through contact. Keep the
      // previously verified traces intact; independent refill DRC must pass again.
      const net=doc.nets[0], endpoint=net.pins[1];
      const contact=model.preview.pads.find(p=>p.ref===endpoint.ref&&p.pin===endpoint.pin);
      assert.ok(contact);
      const zone={id:"Z1",net:net.name,layer:version===2?"inner1":"bottom",clearance:.25,
        bounds:{xMin:clean(contact.x-4),xMax:clean(contact.x+4),yMin:clean(contact.y-4),yMax:clean(contact.y+4)}};
      const zi=join(dir,"zone-design.json"),zo=join(dir,"zone-output");
      writeFileSync(zi,JSON.stringify({format:"pcbwb-shaped-zone-review",version:1,design:doc,zones:[zone]}));
      const filled=exportShapedZoneReview(zi,zo,{includeGerbers:true,assemblyReference:true});
      assert.equal(filled.orderReady,false);
      assert.equal(filled.drc.errors,0);assert.equal(filled.drc.unconnected,0);
      assert.equal(filled.filledPadParity.serializedPadParityVerified,true);
      assert.equal(filled.filledPadParity.pads,model.preview.pads.length);
      assert.equal(filled.plotEvidence.gerber.layers["F.Cu"].smdPadFlashes,reference.pads.length);
      assert.equal(filled.plotEvidence.gerber.frontPasteGeometry.padFlashes,reference.pads.length);
      assert.equal(filled.plotEvidence.gerber.maskGeometry["F.Mask"].smdPadOpenings,reference.pads.length);
      assert.ok(filled.zoneParity[0].filledPolygons>0);
      // The saved KiCad radius must be compared, not merely pad shape or bounds.
      execFileSync("python3",["-c",String.raw`
import re,sys
from pathlib import Path
from scripts.detached_net_audit import audit_filled_pad_parity
p=Path(sys.argv[1]); bare=(p/"bare.kicad_pcb").read_text(); filled=(p/"reference.kicad_pcb").read_text()
def reject(fn):
    try: fn()
    except ValueError: return
    raise AssertionError("Invalid rounded filled pad admitted")
assert audit_filled_pad_parity(bare,filled,allow_rounded_smd=True)["serializedPadParityVerified"]
reject(lambda: audit_filled_pad_parity(bare,filled))
for value in ["0.10", "0", "0.5"]:
    bad,n=re.subn(r'\(roundrect_rratio\s+[0-9.]+\)',"(roundrect_rratio "+value+")",filled,count=1)
    assert n==1
    reject(lambda: audit_filled_pad_parity(bare,bad,allow_rounded_smd=True))
bad,n=re.subn(r'\(roundrect_rratio\s+[0-9.]+\)',"",filled,count=1)
assert n==1
reject(lambda: audit_filled_pad_parity(bare,bad,allow_rounded_smd=True))
`,zo],{cwd:new URL("../",import.meta.url)});
      console.log(reference.lcsc+" "+filled.copperLayers+"-layer filled rounded SMD review passed");
      for(const output of [join(dir,"output"),zo]){
        const result=auditShapedLandDirectory(output,referencePath);
        assert.equal(result.allSelectedMatch,true);
        assert.equal(result.selectedComponents,1);
        assert.equal(result.instances[0].matched,reference.pads.length);
        assert.deepEqual(result.unreviewedComponents,["J1","J2"]);
        assert.equal(result.allComponentsReviewed,false);
        assert.equal(result.orderReady,false);
        assert.equal(result.archiveAuthenticated,false);
        for(const k of ["designSha256","boardSha256","manifestSha256","referencesSha256"])
          assert.match(result[k],/^[a-f0-9]{64}$/);
        // Browser session consumes the same exact independently verified archive.
        const manifest=JSON.parse(readFileSync(join(output,"review-manifest.json"),"utf8"));
        const zip=zipSync(Object.fromEntries([...Object.keys(manifest.files),"review-manifest.json","DO_NOT_ORDER.txt"]
          .map(n=>[n,readFileSync(join(output,n))])));
        const session=await importShapedAssemblyEvidence(zip);
        const independent=readFileSync(referencePath);
        assert.deepEqual(await session.numberedLands(independent),result);
        const alteredRefs=JSON.parse(independent.toString("utf8"));
        alteredRefs.find(r=>r.lcsc===reference.lcsc).pads[0].radius=.1;
        const alteredResult=await session.numberedLands(new TextEncoder().encode(JSON.stringify(alteredRefs)));
        assert.equal(alteredResult.allSelectedMatch,false);
        assert.notEqual(alteredResult.referencesSha256,result.referencesSha256);
        assert.equal(alteredResult.boardSha256,result.boardSha256);
        await assert.rejects(()=>session.numberedLands(new TextEncoder().encode("[]")));
        await assert.rejects(()=>session.numberedLands(new Uint8Array(4*1024*1024+1)));
        const path=join(output,"reference.kicad_pcb"),text=readFileSync(path,"utf8");
        const altered=text.replace(/\(roundrect_rratio\s+[0-9.]+\)/,"(roundrect_rratio 0.1)");
        assert.notEqual(altered,text);
        assert.equal(auditShapedNumberedLands(doc,altered,references).allSelectedMatch,false);
        const swapped=text.replace('(pad "1" smd','(pad "2" smd');
        assert.notEqual(swapped,text);
        assert.equal(auditShapedNumberedLands(doc,swapped,references).allSelectedMatch,false);
        writeFileSync(path,altered);
        assert.throws(()=>auditShapedLandDirectory(output,referencePath),/file identity mismatch/);
        writeFileSync(path,text);
      }
      console.log(reference.lcsc+" "+filled.copperLayers+"-layer independent numbered land audit passed");
    }finally{rmSync(dir,{recursive:true,force:true});}
  }
}

// Run functional topology cases in the same real manufacturing CI step.
await import("./shaped-functional-kicad.mjs");


// New 14-pin narrow-pitch example, separate from catalog qualification.
// Connect every pad to its own synthetic lab contact; test both layer stacks.
import {createDualRowReference,dualRowTiExample} from "../site/independent-footprint.js";
import {addShapedComponent} from "../site/shaped-circuit-block.js";
for(const version of [1,2]){
  const reference=createDualRowReference(dualRowTiExample()),rotation=version===2?90:0;
  const turn=(x,y)=>rotation?{x:clean(-y),y:clean(x)}:{x:clean(x),y:clean(y)};
  let doc={format:"pcbwb-detached-round-tht-board",version,
    board:{width:36,height:36,...(version===2?{copperLayerCount:4}:{})},components:[],nets:[],routes:[]};
  doc=addShapedComponent(doc,"U1",reference,{x:0,y:0,rotation});
  for(const sign of [-1,1]){
    const side=reference.pads.filter(p=>Math.sign(p.x)===sign).sort((a,b)=>a.y-b.y),ref=sign<0?"J1":"J2";
    const pads=side.map((p,i)=>({pin:String(i+1),x:0,y:clean((i-3)*2.54),width:1.8,height:1.6,drill:.8,shape:"rect"}));
    doc=addShapedComponent(doc,ref,{format:"pcbwb-shaped-tht-reference",version:1,units:"mm",
      manufacturerPart:"SYNTHETIC_TEST_CONTACTS",package:"Nominal fanout test contacts",
      source:"https://github.com/temesotejam/pcb-workbench",drawing:"Synthetic test contacts; not a supplier part",
      datum:"Top view X right Y up",pads},{...turn(sign*12,0),rotation});
    side.forEach((p,i)=>{
      const from={ref:"U1",pin:p.pin},to={ref,pin:pads[i].pin},net="PIN_"+p.pin;
      doc.nets.push({name:net,pins:[from,to]});
      doc.routes.push({id:"T"+p.pin,net,from,to,layer:"top",width:.2,waypoints:[turn(p.x+sign*2,p.y)]});
    });
  }
  const model=buildRoundThtReviewBoard(doc,{allowFourLayer:true,allowVias:true,editingOnly:true,
    allowShapedPlated:true,includeShapedReviewBoard:true,includePreview:true,includeRouteIdentity:true});
  assert.deepEqual(model.preview.ratlines,[]);
  assert.equal(model.preview.pads.filter(p=>p.ref==="U1"&&p.shape==="pill").length,14);
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-dual-row-"));
  try{
    const input=join(dir,"design.json"),out=join(dir,"output"),refs=join(dir,"independent.json");
    writeFileSync(input,JSON.stringify(doc));writeFileSync(refs,JSON.stringify([reference]));
    const report=exportShapedReview(input,out,{assemblyReference:true});
    assert.equal(report.orderReady,false);
    assert.equal(report.drc.errors,0);assert.equal(report.drc.unconnected,0);
    assert.equal(report.copperLayers,version===2?4:2);
    assert.equal(report.audit.gerber.layers["F.Cu"].smdPadFlashes,14);
    assert.equal(report.audit.gerber.frontPasteGeometry.padFlashes,14);
    assert.equal(report.audit.drills.platedComponentHoles,14);
    const result=auditShapedLandDirectory(out,refs);
    assert.equal(result.allSelectedMatch,true);assert.equal(result.instances[0].matched,14);
    console.log("C6807 "+report.copperLayers+"-layer dual-row fanout independent review passed");
  }finally{rmSync(dir,{recursive:true,force:true});}
}
