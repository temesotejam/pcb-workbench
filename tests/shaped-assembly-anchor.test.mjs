import assert from "node:assert/strict";
import {verifyShapedPositionRows} from "../scripts/shaped-assembly-anchor-audit.mjs";
for(const version of [1,2])for(const rotation of [0,90,180,270]){
  const model={version,components:[{ref:"J1",pcb:{x:-4.25,y:3.125,rotation}},
    {ref:"R1",pcb:{x:14,y:-3,rotation:0}}]};
  const actual={J1:{Ref:"J1",PosX:"95.75",PosY:"-96.875",Rot:String(rotation===270?-90:rotation),Side:"top"},
    R1:{Ref:"R1",PosX:"114",PosY:"-103",Rot:"0",Side:"front"}};
  const result=verifyShapedPositionRows(model,actual);
  assert.equal(result.length,2);
  assert.equal(result[0].modelRotationDeg,rotation);
  assert.equal(result[1].kiCadYmm,-103);
  for(const change of [
    p=>delete p.J1,p=>p.X1=p.R1,p=>{p.X1=p.J1;delete p.J1},p=>p.J1.Ref="J2",
    p=>p.J1.Side="bottom",p=>p.J1.PosX="95.751",p=>p.J1.PosY="96.875",
    p=>p.J1.Rot=String(rotation+1),p=>p.J1.PosX="",p=>p.J1.PosX="NaN",
    p=>p.J1.PosY="Infinity",p=>p.J1.Rot="1e3"
  ]){
    const bad=JSON.parse(JSON.stringify(actual));change(bad);
    assert.throws(()=>verifyShapedPositionRows(model,bad));
  }
}
console.log("120 shaped independent position assertions passed");
