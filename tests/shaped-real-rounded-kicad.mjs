// Real TI drawing-based SMD lands plus explicitly synthetic plated fanout contacts.
// Test geometry, not a functional circuit or a qualified connector.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
import {exportShapedReview} from "../scripts/shaped-plated-review-export.mjs";
import {auditShapedPinConnections} from "../site/shaped-pin-connections.js";
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),"utf8"));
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
    }finally{rmSync(dir,{recursive:true,force:true});}
  }
}
