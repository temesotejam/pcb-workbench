import {test} from "node:test";
import assert from "node:assert/strict";
import {migrateRoundThtProject} from "../site/round-tht-migration.js";
import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
const c=(ref,lcsc,x,y,rotation=0)=>({ref,lcsc,schematic:{x,y,rotation},pcb:{x,y,rotation}});
const pin=(ref,pin)=>({ref,pin});
const pad=(pin,x)=>({pin,x,y:0,width:1,height:1,shape:"rect",rotation:0});
const smd={format:"pcbwb-exact-footprint-reference",version:1,units:"mm",lcsc:"C99999999991",
  manufacturerPart:"TEST_R",package:"0805",source:"https://example.invalid/smd",drawing:"Synthetic fixture",datum:"Top view",
  pads:[pad("1",-1),pad("2",1)]};
const tht={format:"pcbwb-round-tht-reference",version:1,units:"mm",manufacturerPart:"TEST_J",package:"TEST_3",
  source:"https://example.invalid/tht",drawing:"Synthetic fixture",datum:"Top view",
  pads:[1,2,3].map((n,i)=>({pin:String(n),x:0,y:(i-1)*2.54,diameter:1.8,drill:1}))};
const catalog={version:1,parts:[
  {lcsc:smd.lcsc,kind:"resistor",manufacturerPart:smd.manufacturerPart,package:smd.package,assembly:"smd"},
  {lcsc:"C99999999992",kind:"connector",manufacturerPart:tht.manufacturerPart,package:tht.package,assembly:"tht",designOnly:true,pinCount:3}
]};
const fixture={format:"pcbwb-round-tht-import",version:1,catalog,
  project:{schemaVersion:1,name:"synthetic",board:{width:40,height:30},components:[c("R1",smd.lcsc,-7,0,90),c("R2",smd.lcsc,7,0)],
    nets:[{name:"N1",pins:[pin("R1","1"),pin("R2","2")]}]},
  references:[{ref:"R1",reference:smd},{ref:"R2",reference:smd}],
  additionalTht:[{ref:"J1",reference:tht,pcb:{x:0,y:6,rotation:90}}]};
const clone=v=>JSON.parse(JSON.stringify(v));
test("copy ordinary SMD project and append explicit unconnected THT",()=>{
  const before=JSON.stringify(fixture),doc=migrateRoundThtProject(fixture);
  assert.equal(doc.components.length,3);assert.deepEqual(doc.nets,fixture.project.nets);
  assert.deepEqual(doc.components[0].pcb,fixture.project.components[0].pcb);
  assert.deepEqual(doc.routes,[]);assert.equal(buildRoundThtReviewBoard(doc).expectedDrills.length,3);
  assert.equal(buildRoundThtReviewBoard(doc).orderReady,false);
  doc.components[0].reference.pads[0].x=9;assert.equal(JSON.stringify(fixture),before);
});
test("copy already placed explicit logical-only THT connector with net membership",()=>{
  const f=clone(fixture);f.project.components=[c("J1","C99999999992",-6,0,180),c("R1",smd.lcsc,6,0)];
  f.project.nets=[{name:"SIGNAL",pins:[pin("J1","3"),pin("R1","1")]}];
  f.references=[{ref:"J1",reference:tht},{ref:"R1",reference:smd}];f.additionalTht=[];
  const doc=migrateRoundThtProject(f);
  assert.deepEqual(doc.nets,f.project.nets);assert.equal(doc.components[0].pcb.rotation,180);
  assert.equal(buildRoundThtReviewBoard(doc).expectedDrills.length,3);
  f.catalog.parts[1].assembly="smd";assert.throws(()=>migrateRoundThtProject(f),/mounting|THT/);
});
test("unsupported or inconsistent snapshots fail closed without source changes",()=>{
  const mutations=[
    f=>f.project.routes=[{}],f=>f.project.zones=[{}],f=>f.project.silkscreen=[{}],f=>f.project.silkLabels=[{}],
    f=>f.project.schemaVersion=2,f=>f.project.board.copperLayerCount=4,
    f=>f.references.pop(),f=>f.references[1].ref="R1",f=>f.references[0].reference.lcsc="C12",
    f=>f.references[0].reference.manufacturerPart="OTHER",f=>f.references[0].reference.pads[0].pin="2",
    f=>f.project.nets[0].pins[0].pin="3",f=>f.additionalTht[0].ref="R1",
    f=>f.additionalTht[0].pcb.x=100,f=>f.additionalTht=[],f=>f.catalog.parts.push(f.catalog.parts[0]),
    f=>f.project.components[0].pcb.side="bottom",f=>f.additionalTht[0].reference=smd
  ];
  for(const mutate of mutations){const f=clone(fixture);mutate(f);const before=JSON.stringify(f);
    assert.throws(()=>migrateRoundThtProject(f));assert.equal(JSON.stringify(f),before);}
});
