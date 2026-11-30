import test from "node:test";
import assert from "node:assert/strict";
import {auditImportedKicadOutlines,requireCompleteCopperOutline} from "../scripts/imported-kicad-outlines.js";

const p={name:"U1",pcbX:3,pcbY:4,pcbRotation:90};
const pads=[
  {pin:"1",x:1,y:2,shape:"rect",width:1.2,height:.5,rotation:0},
  {pin:"2",x:-1,y:0,shape:"pill",width:1.2,height:.5,radius:.25,rotation:0},
  {pin:"3",x:0,y:-2,shape:"circle",radius:.4,rotation:0}
];
const copper=[
  '(pad "1" smd rect (at 1 -2 90) (size 1.2 .5) (layers F.Cu F.Mask))',
  '(pad "2" smd oval (at -1 0 90) (size 1.2 .5) (layers "F.Cu" "F.Mask"))',
  '(pad "3" smd circle (at 0 2) (size .8 .8) (layers F.Cu))'
];
const aperture='(pad "" smd rect (at 1 -2) (size .8 .3) (layers F.Paste))';
const pcb='(kicad_pcb (footprint "probe" (at 103 96 90) (property "Reference" "U1") (property "Comment" "fake (pad 9)") '+copper.join(" ")+" "+aperture+"))";
test("actual board-instance angle, outline, aperture and world-center comparison",()=>{
  assert.deepEqual(auditImportedKicadOutlines(pcb,[p],pads),{matched:3,expected:3,issues:[],orderReady:false});
  const swapped=pcb.replace("(at 1 -2 90) (size 1.2 .5)","(at 1 -2 180) (size .5 1.2)");
  assert.equal(auditImportedKicadOutlines(swapped,[p],pads).matched,3);
  const round=pcb.replace("smd oval","smd roundrect").replace('(layers "F.Cu" "F.Mask")','(layers "F.Cu" "F.Mask") (roundrect_rratio .5)');
  assert.equal(auditImportedKicadOutlines(round,[p],pads).matched,3);
  assert.equal(auditImportedKicadOutlines(round.replace("rratio .5","rratio .3"),[p],pads).matched,2);
});
test("unchanged centers are insufficient; corrupt and ambiguous serialized copper fails",()=>{
  for(const bad of [
    pcb.replace("size 1.2 .5","size 1.1 .5"),
    pcb.replace("at 1 -2 90","at 1 -2 0"),
    pcb.replace("at 1 -2 90","at 1 -3 90"),
    pcb.replace("smd oval","smd rect"),
    pcb.replace("smd circle","smd rect"),
    pcb.replace("layers F.Cu F.Mask","layers B.Cu F.Mask"),
    pcb.replace("layers F.Cu F.Mask","layers F.Cu F.Cu"),
    pcb.replace(copper[1],""),
    pcb.replace(copper[1],copper[1]+copper[1]),
    pcb.replace("at 103 96 90","at 103 96 0"),
    pcb.replace(aperture,aperture.replace("F.Paste","F.Cu")),
    pcb.replace(aperture,aperture.replace("(layers F.Paste)","(layers F.Paste) (net 1)")),
    pcb.slice(0,-1),
  ]){
    const result=auditImportedKicadOutlines(bad,[p],pads);
    assert.ok(result.matched<result.expected);
    assert.ok(result.issues.length);
    assert.equal(result.orderReady,false);
  }
});

test("qualified outline gate blocks incomplete or malformed evidence before export",()=>{
  const good=auditImportedKicadOutlines(pcb,[p],pads);
  assert.equal(requireCompleteCopperOutline(good,"U1"),good);
  for(const report of [null,{...good,expected:0,matched:0},{...good,matched:2},{...good,issues:[{ref:"U1:1"}]},
    {...good,issues:undefined},{...good,orderReady:true},auditImportedKicadOutlines(pcb.replace("size 1.2 .5","size 1.1 .5"),[p],pads)]){
    assert.throws(()=>requireCompleteCopperOutline(report,"U1"),/Qualified copper outline parity failed U1/);
  }
});
