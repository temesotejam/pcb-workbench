import test from "node:test";
import assert from "node:assert/strict";
import {auditImportedKicadOutlines,auditImportedKicadAssemblyLayers,rectangularPasteCoverage,requireCompleteCopperOutline} from "../scripts/imported-kicad-outlines.js";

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

import {filledZoneGeometry,readFilledZonePreview,filledTrackViaGeometry,filledPadGeometry} from "../library/native-zone-preview.js";
import {zipSync} from "fflate";
import {createHash} from "node:crypto";
test("filled zone preview uses actual KiCad contour coordinates, not the zone rectangle",async()=>{
  const project={zones:[{id:"Z1",net:"GND",layer:"inner1",bounds:{xMin:-4,xMax:4,yMin:-4,yMax:4}}]};
  const parity=[{id:"Z1",net:"GND",layer:"In1.Cu",filledPolygons:1}];
  const board='(kicad_pcb (zone (name "Z1") (layer "In1.Cu") (filled_polygon (layer "In1.Cu") (pts (xy 99 98) (xy 102 99) (xy 99 102)))))';
  const expected=[{id:"Z1",net:"GND",layer:"inner1",contours:[[[-1,2],[2,1],[-1,-2]]]}];
  assert.deepEqual(filledZoneGeometry(board,project,parity),expected);
  for(const altered of [board.replace('xy 99 98','xy 90 98'),board.replace('name "Z1"','name "Z2"'),board.replace('filled_polygon (layer "In1.Cu")','filled_polygon (layer "B.Cu")'),board.slice(0,-1)])
    assert.throws(()=>filledZoneGeometry(altered,project,parity));
  assert.throws(()=>filledZoneGeometry(board,project,[{...parity[0],filledPolygons:2}]));
  const enc=s=>new TextEncoder().encode(s),hash=async b=>createHash("sha256").update(b).digest("hex");
  const source=enc(JSON.stringify(project)),pcb=enc(board);
  const report={orderReady:false,zoneFiles:{"filled-4layer.kicad_pcb":await hash(pcb)},zoneParity:parity};
  const bundle=zipSync({"source-project.json":source,"review/manifest.json":enc(JSON.stringify(report)),"review/filled-4layer.kicad_pcb":pcb});
  assert.deepEqual(await readFilledZonePreview(bundle,project,await hash(source),hash),expected);
  await assert.rejects(readFilledZonePreview(bundle,project,"0".repeat(64),hash));
  const bad=zipSync({"source-project.json":source,"review/manifest.json":enc(JSON.stringify(report)),"review/filled-4layer.kicad_pcb":enc(board+" ")});
  await assert.rejects(readFilledZonePreview(bad,project,await hash(source),hash));
});

test("filled copper overlay uses serialized layer, width and through-via dimensions",()=>{
  const project={board:{width:20,height:20}};
  const board='(kicad_pcb (segment (start 98 97) (end 102 103) (width 0.2) (layer "In1.Cu")) (via (at 102 103) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu")))';
  assert.deepEqual(filledTrackViaGeometry(board,project),{segments:[{layer:"inner1",from:[-2,3],to:[2,-3],width:0.2}],vias:[{at:[2,-3],diameter:0.6,drill:0.3}]});
  for(const invalid of [board.replace("In1.Cu","F.Mask"),board.replace("start 98 97","start 80 97"),board.replace("width 0.2","width 0"),board.replace("drill 0.3","drill 0.6"),board.replace('"F.Cu" "B.Cu"','"F.Cu" "In1.Cu"'),board.replace("(segment ","(arc ")])
    assert.throws(()=>filledTrackViaGeometry(invalid,project));
  assert.deepEqual(filledTrackViaGeometry("(kicad_pcb)",project),{segments:[],vias:[]});
});

test("filled pad overlay uses exact board-instance angle and rotated local center",()=>{
  const project={board:{width:20,height:20},components:[{ref:"U1"}]};
  const board='(kicad_pcb (footprint "probe" (layer "F.Cu") (at 103 96 90) (property "Reference" "U1") '+copper.join(" ")+'))';
  const actual=filledPadGeometry(board,project);
  assert.deepEqual(actual,[
    {ref:"U1",pin:"1",layer:"top",at:[1,5],width:1.2,height:.5,radius:0,angle:90},
    {ref:"U1",pin:"2",layer:"top",at:[3,3],width:1.2,height:.5,radius:.25,angle:90},
    {ref:"U1",pin:"3",layer:"top",at:[5,4],width:.8,height:.8,radius:.4,angle:0}
  ]);
  const round=board.replace("smd oval","smd roundrect").replace('(layers "F.Cu" "F.Mask")','(layers "F.Cu" "F.Mask") (roundrect_rratio .3)');
  assert.equal(filledPadGeometry(round,project)[1].radius,.15);
  for(const invalid of [
    board.replace('Reference" "U1','Reference" "U2'),board.replace('(layer "F.Cu")','(layer "B.Cu")'),
    board.replace("layers F.Cu F.Mask","layers B.Cu F.Mask"),board.replace("smd oval","smd custom"),
    board.replace("size 1.2 .5","size 0 .5"),board.replace("at 1 -2 90","at 100 -2 90"),
    board.replace(copper[1],copper[0]),board.replace("size .8 .8","size .8 .7"),
    board.replace("smd circle","thru_hole circle"),round.replace("rratio .3","rratio .6"),
    board.replace("(size .8 .8)","(size .8 .8) (offset 1 0)"),board.slice(0,-1)
  ])assert.throws(()=>filledPadGeometry(invalid,project));
  assert.deepEqual(filledPadGeometry('(kicad_pcb)',{...project,components:[]}),[]);
});

test("assembly layer inventory matches independent rendered paste centers without claiming stencil approval",()=>{
  for(const angle of [0,90,180,270]){
    const placement={...p,pcbRotation:angle};
    const localPads=pads.slice(0,2).map(p=>({...p,shape:"rect"}));
    const copper=localPads.map(p=>`(pad "${p.pin}" smd rect (at ${p.x} ${-p.y} ${angle}) (size 1.2 .5) (layers F.Cu F.Mask))`).join(" ");
    const board=`(kicad_pcb (footprint "probe" (at 103 96 ${angle}) (property "Reference" "U1") ${copper} ${aperture}))`;
    const t=angle*Math.PI/180,x=3+Math.cos(t)-2*Math.sin(t),y=4+Math.sin(t)+2*Math.cos(t);
    const json=[{type:"source_component",name:"U1",source_component_id:"s"},{type:"pcb_component",source_component_id:"s",pcb_component_id:"b"},{type:"pcb_smtpad",pcb_component_id:"b",pcb_smtpad_id:"p"},{type:"pcb_solder_paste",pcb_smtpad_id:"p",layer:"top",x,y}];
    const before=JSON.stringify(json),g=auditImportedKicadAssemblyLayers(board,json,[placement],localPads);
    assert.deepEqual(g.issues,[]);
    assert.equal(g.components[0].matchedPasteCenters,1);
    assert.equal(g.components[0].maskPins.length,2);
    const mask=g.components[0].mask;
    assert.deepEqual(mask.map(a=>a.pin),["1","2"]);
    for(let i=0;i<mask.length;i++){
      const q=localPads[i],a=mask[i];
      assert.equal(a.shape,"rect");
      assert.equal(a.rotation,angle);
      assert.equal(a.width,1.2);
      assert.equal(a.height,.5);
      assert.ok(Math.abs(a.x-(3+Math.cos(t)*q.x-Math.sin(t)*q.y))<1e-8);
      assert.ok(Math.abs(a.y-(4+Math.sin(t)*q.x+Math.cos(t)*q.y))<1e-8);
    }
    assert.equal(g.assemblyVerified,false);
    assert.equal(g.orderReady,false);
    assert.equal(JSON.stringify(json),before);
    for(const bad of [board.replace("F.Cu F.Mask","F.Cu"),board.replace(aperture,""),board.replace(aperture,aperture+aperture),board.replace("size .8 .3","size 0 .3"),board.slice(0,-1)])
      assert.ok(auditImportedKicadAssemblyLayers(bad,json,[placement],localPads).issues.length);
    assert.ok(auditImportedKicadAssemblyLayers(board,json.slice(0,-1),[placement],localPads).issues.length);
    assert.ok(auditImportedKicadAssemblyLayers(board,[...json,{...json.at(-1)}],[placement],localPads).issues.length);
  }
});

test("nominal rectangular paste coverage is per pin and orientation aware, not approval",()=>{
  for(const angle of [0,90,180,270]){
    const placement={...p,pcbRotation:angle};
    const rects=pads.slice(0,2).map(q=>({...q,shape:"rect",width:1.1,height:.6}));
    const t=angle*Math.PI/180;
    const apertures=rects.map(q=>({pin:null,shape:"rect",width:.77,height:.42,rotation:angle,
      x:placement.pcbX+Math.cos(t)*q.x-Math.sin(t)*q.y,y:placement.pcbY+Math.sin(t)*q.x+Math.cos(t)*q.y}));
    const before=JSON.stringify({placement,rects,apertures});
    const g=rectangularPasteCoverage(placement,rects,apertures);
    assert.equal(g.complete,true);
    assert.equal(g.rows.length,2);
    assert.ok(g.rows.every(q=>Math.abs(q.areaRatio-.49)<1e-10));
    assert.equal(g.assemblyVerified,false);
    assert.equal(g.orderReady,false);
    assert.equal(JSON.stringify({placement,rects,apertures}),before);
    const swapped=rectangularPasteCoverage(placement,rects,apertures.map(a=>({...a,width:a.height,height:a.width,rotation:a.rotation+90})));
    assert.deepEqual(swapped,g);
    for(const bad of [apertures.slice(1),[...apertures,apertures[0]],apertures.map(a=>({...a,x:a.x+.01})),
      apertures.map(a=>({...a,rotation:a.rotation+45})),apertures.map(a=>({...a,shape:"oval"})),
      apertures.map(a=>({...a,width:0})),apertures.map(a=>({...a,pin:"9"}))]){
      assert.equal(rectangularPasteCoverage(placement,rects,bad).complete,false);
    }
    assert.equal(rectangularPasteCoverage(placement,rects.map(q=>({...q,shape:"pill"})),apertures).complete,false);
  }
});

import {shapedAssemblyReference} from "../scripts/shaped-assembly-reference.mjs";

test("shaped assembly reference preserves signed anchors, rotation and scope; rejects altered instances",()=>{
  const revision="ab".repeat(32);
  const model={components:[
    {ref:"J1",reference:{format:"pcbwb-shaped-tht-reference",manufacturerPart:"=2+2",package:'2"pin',
      source:"https://example.invalid/tht",drawing:" @SUM(1)",datum:"Top view"},pcb:{x:-3,y:4,rotation:90}},
    {ref:"R1",reference:{format:"pcbwb-exact-footprint-reference",lcsc:"C123",manufacturerPart:"SYNTHETIC",
      package:"0603",source:"https://example.invalid/smd",drawing:"Synthetic",datum:"Top view"},pcb:{x:5,y:-2,rotation:270}}
  ]};
  const j='(footprint "J" (layer "F.Cu") (at 97 96 90) (attr through_hole) (fp_text reference "J1"))';
  const r='(footprint "R" (layer "F.Cu") (at 105 102 270) (attr smd) (fp_text reference "R1"))';
  const board='(kicad_pcb '+j+' '+r+')';
  const before=JSON.stringify(model),result=shapedAssemblyReference(model,board,revision);
  assert.equal(result.components,2);
  assert.equal(result.designSha256,revision);
  assert.equal(result.serializedAnchorParity,true);
  for(const flag of ["orderReady","supplierAuthenticated","centroidVerified","rotationQualified"])assert.equal(result[flag],false);
  assert.ok(result.partsCsv.includes('"J1","","\'=2+2","2""pin","THT"'));
  assert.ok(result.partsCsv.includes('"\' @SUM(1)"'));
  assert.ok(result.partsCsv.includes('"R1","C123","SYNTHETIC","0603","SMD"'));
  assert.ok(result.placementCsv.includes('"J1","-3","4","90","97","96","90","Top"'));
  assert.ok(result.placementCsv.includes('"R1","5","-2","270","105","102","270","Top"'));
  for(const table of [result.partsCsv,result.placementCsv]){
    assert.equal(table.split("\r\n").length,4);
    assert.equal(table.split("DO_NOT_ORDER_REFERENCE_ONLY").length,3);
  }
  assert.deepEqual(shapedAssemblyReference(model,'(kicad_pcb '+r+' '+j+')',revision),result);
  for(const bad of [
    board.replace("(at 97 96 90)","(at 97.01 96 90)"),
    board.replace("(at 97 96 90)","(at 97 96 0)"),
    board.replace('(layer "F.Cu")','(layer "B.Cu")'),
    board.replace("(attr through_hole)","(attr smd)"),
    board.replace('reference "J1"','reference "R1"'),
    board.replace('reference "J1"','reference "X1"'),
    board.replace(j,""), board.replace(j,j+" "+j),
    board.replace("(at 97 96 90)","(at NaN 96 90)"),
    board.replace("(at 97 96 90)","(at 97 96 90) (at 97 96 90)")
  ])assert.throws(()=>shapedAssemblyReference(model,bad,revision));
  assert.throws(()=>shapedAssemblyReference(model,board,"not-a-digest"));
  assert.equal(JSON.stringify(model),before);
});
