import test from "node:test";
import assert from "node:assert/strict";
import {normalizeFootprint,padPoint,pcbPadLinks,inspectPinGeometry,completePinPads} from "../site/footprint-preview.js";
const pad=(pin,x,extra={})=>({type:"pcb_smtpad",layer:"top",shape:"rect",x,y:.2,width:.7,height:.8,port_hints:[pin],...extra});
test("preserve exact rectangular and rotated pad geometry",()=>{
 const p=normalizeFootprint([pad("pin2",1,{shape:"rotated_rect",ccw_rotation:30}),pad("1",-1)]);
 assert.deepEqual(p,[{pin:"1",x:-1,y:.2,shape:"rect",rotation:0,width:.7,height:.8},{pin:"2",x:1,y:.2,shape:"rotated_rect",rotation:30,width:.7,height:.8}]);
});
test("unsupported shape, missing dimensions, layers, pin mapping and holes fail closed",()=>{
 for(const other of [pad("1",1),pad("unknown",1),pad("2",1,{width:0}),pad("2",1,{shape:"polygon"}),pad("2",1,{layer:"bottom"}),pad("2",1,{type:"pcb_plated_hole"}),pad("2",1,{port_hints:["1","2"]}),pad("2",1,{shape:"rotated_rect"})]){
  assert.throws(()=>normalizeFootprint([pad("1",-1),other]));
 }
 assert.throws(()=>normalizeFootprint([pad("1",-1),pad("2",1),pad("2",2)]));
});
test("pad anchors rotate with PCB placement, y is inverted",()=>{
 const p={x:2,y:1};
 for(const [rotation,expected] of [[0,{x:12,y:-6}],[90,{x:9,y:-7}],[180,{x:8,y:-4}],[270,{x:11,y:-3}]])
  {const a=padPoint({x:10,y:5,rotation},p);assert.ok(Math.abs(a.x-expected.x)<1e-10&&Math.abs(a.y-expected.y)<1e-10);}
});
test("pin-level PCB links use correct pad, keep same component connections, skip unresolved nets",()=>{
 const pads=normalizeFootprint([pad("1",-1),pad("2",1)]),f={parts:{C1:{pads}}};
 const p={components:[{ref:"R1",lcsc:"C1"},{ref:"C1",lcsc:"C2"}],nets:[{name:"local",pins:[{ref:"R1",pin:"1"},{ref:"R1",pin:"2"}]},{name:"missing",pins:[{ref:"R1",pin:"1"},{ref:"C1",pin:"2"}]}]};
 const links=pcbPadLinks(p,f);assert.equal(links.length,1);assert.equal(links[0].from.pad.x,-1);assert.equal(links[0].to.pad.x,1);
});

test("draft ratsnest groups transitive routes, restores links after deletion, ignores foreign endpoints",()=>{
 const pads=normalizeFootprint([pad("1",-1),pad("2",1)]),f={parts:{C1:{pads}}};
 const pins=["R1","R2","R3","R4"].map(ref=>({ref,pin:"1"}));
 const p={components:pins.map(({ref})=>({ref,lcsc:"C1"})),nets:[{name:"N",pins}]};
 const a={net:"N",from:pins[0],to:pins[1]},b={net:"N",from:pins[1],to:pins[2]},c={net:"N",from:pins[2],to:pins[3]};
 assert.equal(pcbPadLinks(p,f).length,3);
 assert.equal(pcbPadLinks(p,f,[a,b]).length,1);
 assert.equal(pcbPadLinks(p,f,[a,b,c]).length,0);
 assert.equal(pcbPadLinks(p,f,[a,c]).length,1);
 assert.equal(pcbPadLinks(p,f,[a]).length,2);
 assert.equal(pcbPadLinks(p,f,[{...a,net:"Other"},{...b,to:{ref:"R5",pin:"1"}}]).length,3);
});
test("unrendered routes cannot hide ratlines and unknown pad nets remain explicitly unavailable",()=>{
 const pads=normalizeFootprint([pad("1",-1),pad("2",1)]),f={parts:{C1:{pads}}};
 const from={ref:"R1",pin:"1"},to={ref:"R2",pin:"2"},route={net:"N",from,to};
 const p={components:[{ref:"R1",lcsc:"C1"},{ref:"R2",lcsc:"C1"}],nets:[{name:"N",pins:[from,to]}],routes:[route]};
 assert.equal(pcbPadLinks(p,f).length,1);
 assert.equal(pcbPadLinks(p,f,[route]).length,0);
 assert.deepEqual(pcbPadLinks(p,{parts:{}}),[]);
});

test("numbered multi-pin geometry requires exact complete distinct pin identities",()=>{
 const pads=normalizeFootprint([pad("pin3",1),pad("1",-1),pad("2",0)],3);
 assert.deepEqual(pads.map(p=>p.pin),["1","2","3"]);
 assert.deepEqual(normalizeFootprint(Array.from({length:16},(_,i)=>pad(String(16-i),i)),16).map(p=>p.pin),Array.from({length:16},(_,i)=>String(i+1)));
 for(const invalid of [[pad("1",0),pad("2",1),pad("4",2)],[pad("1",0),pad("1",1),pad("3",2)],[pad("1",0),pad("2",1),pad("3",2,{port_hints:["3","4"]})],[pad("1",0),pad("2",1),pad("3",2,{layer:"bottom"})]]){
  assert.throws(()=>normalizeFootprint(invalid,3));
 }
 assert.throws(()=>normalizeFootprint([pad("1",0),pad("2",1),pad("3",2)]));
 assert.throws(()=>normalizeFootprint([],17));
});
test("informational multi-pin geometry cannot produce PCB ratlines",()=>{
 const previewPads=normalizeFootprint([pad("1",0),pad("2",1),pad("3",2)],3);
 const project={components:[{ref:"Q1",lcsc:"C8545"}],nets:[{name:"N",pins:[{ref:"Q1",pin:"1"},{ref:"Q1",pin:"3"}]}]};
 assert.deepEqual(pcbPadLinks(project,{parts:{C8545:{pads:[],previewPads}}}),[]);
});

test("pin inspector preserves logical nets and rotates exact reference-only pads without exposing routing",()=>{
  const c={ref:"Q1",pcb:{x:10,y:5,rotation:90}},pins=["1","2","3"];
  const nets=[{name:"N",pins:[{ref:"Q1",pin:"2"}]}];
  const previewPads=normalizeFootprint([pad("1",-1,{y:0}),pad("2",0,{y:0}),pad("3",1,{y:0})],3);
  const data={previewPads,pads:[]},before=JSON.stringify(data);
  const rows=inspectPinGeometry(c,pins,nets,data,true);
  assert.deepEqual(rows.map(x=>x.status),["preview-only","preview-only","preview-only"]);
  assert.deepEqual(rows.map(x=>x.net),[null,"N",null]);
  assert.deepEqual(rows[0].board,{x:10,y:4});
  assert.deepEqual(rows[2].board,{x:10,y:6});
  assert.equal(rows[0].rotation,90);
  assert.equal(JSON.stringify(data),before);
  for(const broken of [undefined,{pads:previewPads},{previewPads:previewPads.slice(0,2)},{previewPads:[previewPads[0],previewPads[0],previewPads[2]]},{previewPads:previewPads.map(p=>({...p,width:0}))}]){
    assert.ok(inspectPinGeometry(c,pins,nets,broken,true).every(x=>x.status==="unavailable"));
  }
  const passive=inspectPinGeometry({...c,ref:"R1"},["1","2"],[],{pads:previewPads.slice(0,2)},false);
  assert.ok(passive.every(x=>x.status==="imported"));
});

test("explicit reference links use complete numbered preview pads and never accept preview routes",()=>{
 const previewPads=normalizeFootprint([pad("1",0),pad("2",1),pad("3",2)],3);
 const pads=normalizeFootprint([pad("1",-1),pad("2",1)]);
 const pins=[{ref:"Q1",pin:"3"},{ref:"R1",pin:"1"},{ref:"R2",pin:"2"}];
 const project={components:[{ref:"Q1",lcsc:"C8545"},{ref:"R1",lcsc:"C1"},{ref:"R2",lcsc:"C1"}],nets:[{name:"N",pins}]};
 const f={parts:{C8545:{pads:[],previewPads},C1:{pads}}};
 const policy=new Map([["Q1",["1","2","3"]]]);
 const before=JSON.stringify({project,f});
 assert.deepEqual(pcbPadLinks(project,f),[]);
 const links=pcbPadLinks(project,f,[],policy);
 assert.equal(links.length,2);assert.ok(links.every(l=>l.preview));
 assert.equal(links[0].from.pad.x,2);
 assert.equal(pcbPadLinks(project,f,[{net:"N",from:pins[0],to:pins[1]}],policy).length,2);
 assert.equal(pcbPadLinks(project,f,[{net:"N",from:pins[1],to:pins[2]}],policy).length,1);
 assert.equal(JSON.stringify({project,f}),before);
 for(const bad of [[],previewPads.slice(0,2),[previewPads[0],previewPads[0],previewPads[2]],previewPads.map(p=>({...p,width:0}))]){
   assert.deepEqual(pcbPadLinks(project,{parts:{...f.parts,C8545:{pads:[],previewPads:bad}}},[],policy),[]);
 }
});

test("pill pad import is opt-in for reference display and never qualifies route geometry",()=>{
  const raw=[pad("1",-1,{shape:"pill",width:1.2,height:.6,radius:.3,ccw_rotation:30}),pad("2",1)];
  assert.throws(()=>normalizeFootprint(raw),/Unsupported pad shape/);
  const previewPads=normalizeFootprint(raw,2,{allowPill:true});
  assert.deepEqual(previewPads[0],{pin:"1",x:-1,y:.2,shape:"pill",rotation:30,width:1.2,height:.6,radius:.3});
  assert.equal(completePinPads(previewPads,["1","2"]),null);
  assert.deepEqual(completePinPads(previewPads,["1","2"],true),previewPads);
  const component={ref:"U1",lcsc:"C1",pcb:{x:3,y:4,rotation:90}};
  const rows=inspectPinGeometry(component,["1","2"],[],{previewPads,pads:[]},true);
  assert.equal(rows[0].status,"preview-only");assert.equal(rows[0].rotation,120);assert.equal(rows[0].radius,.3);
  assert.equal(inspectPinGeometry(component,["1","2"],[],{pads:previewPads},false)[0].status,"unavailable");
  for(const patch of [{radius:0},{radius:.31},{radius:undefined},{width:0},{ccw_rotation:NaN},{layer:"bottom"}])
    assert.throws(()=>normalizeFootprint([{...raw[0],...patch},raw[1]],2,{allowPill:true}));
  const pins=[{ref:"U1",pin:"1"},{ref:"U1",pin:"2"}];
  const project={components:[component],nets:[{name:"N",pins}]};
  const links=pcbPadLinks(project,{parts:{C1:{pads:[],previewPads}}},[],new Map([["U1",["1","2"]]]));
  assert.equal(links.length,1);assert.equal(links[0].preview,true);
});

import {readFileSync} from "node:fs";
import {auditLandPattern} from "../scripts/land-pattern-audit.mjs";
const tiExample=JSON.parse(readFileSync(new URL("./fixtures/ti-d0008a-land-example.json",import.meta.url),"utf8"));
const nominalPreview=()=>({format:"pcbwb-draft-footprint-preview",version:1,lcsc:tiExample.lcsc,
  manufacturerPart:tiExample.manufacturerPart,package:tiExample.package,pinCount:8,
  source:"exact LCSC footprint resolver",scope:"reference-only",orderReady:false,geometryReviewed:false,pads:[],
  previewPads:tiExample.pads.map(p=>({...p,shape:"rect"}))});
test("independent land pattern nominal comparison accepts translation and proper rotation without approval",()=>{
  const preview=nominalPreview(),before=JSON.stringify(preview);
  const exact=auditLandPattern(preview,tiExample);
  assert.equal(exact.withinExampleTolerance,true);
  assert.equal(exact.orderReady,false);assert.equal(exact.geometryReviewed,false);assert.equal(exact.sourceAuthenticated,false);
  assert.equal(JSON.stringify(preview),before);
  const turned={...preview,previewPads:preview.previewPads.map(p=>({...p,x:10-p.y,y:20+p.x,rotation:90}))};
  const result=auditLandPattern(turned,tiExample);
  assert.equal(result.rotationDegrees,270);assert.equal(result.withinExampleTolerance,true);
  assert.equal(result.rows.length,8);
});
test("nominal land pattern comparison reports mirrored numbering and unchanged-center dimensional differences",()=>{
  const p=nominalPreview();
  const mirror={...p,previewPads:p.previewPads.map(p=>({...p,x:-p.x}))};
  assert.equal(auditLandPattern(mirror,tiExample).withinExampleTolerance,false);
  const enlarged={...p,previewPads:p.previewPads.map(p=>({...p,width:1.95}))};
  const r=auditLandPattern(enlarged,tiExample);
  assert.ok(r.maxDimensionErrorMm>.39);assert.ok(r.maxCenterErrorMm<1e-8);
  assert.equal(r.withinExampleTolerance,false);assert.equal(r.orderReady,false);
});
test("land pattern comparison rejects malformed or unsupported data",()=>{
  const p=nominalPreview();
  for(const bad of [{...p,orderReady:true},{...p,lcsc:"C1"},{...p,pads:[{}]},
    {...p,previewPads:p.previewPads.map(p=>({...p,pin:"1"}))},
    {...p,previewPads:p.previewPads.map(p=>({...p,rotation:45}))},
    {...p,previewPads:p.previewPads.map(p=>({...p,width:Infinity}))},
    {...p,previewPads:p.previewPads.map(p=>({...p,x:0,y:0}))}])
    assert.throws(()=>auditLandPattern(bad,tiExample),/Land pattern audit/);
  assert.throws(()=>auditLandPattern(p,{...tiExample,orderReady:true}));
});

import {serializeReferenceBoard,normalizeReferenceMaskPaste} from "../site/reference-review-board.js";
test("reference mask/paste settings are explicit and do not change copper",()=>{
  const project={components:[{ref:"R1",lcsc:"C1",pcb:{x:0,y:0,rotation:0}}],nets:[],board:{width:20,height:20}};
  const parts={C1:{pads:[{pin:"1",shape:"rect",x:0,y:0,width:.6,height:.8,rotation:0},{pin:"2",shape:"pill",x:2,y:0,width:1,height:.6,radius:.3,rotation:0}]}};
  const report={paths:[]},before=JSON.stringify({project,parts,report});
  const plain=serializeReferenceBoard(project,parts,report);
  const settings={pasteExpansionMm:-.025,maskExpansionMm:.05};
  const adjusted=serializeReferenceBoard(project,parts,report,settings);
  assert.equal((adjusted.match(/\(solder_mask_margin 0\.05\)/g)||[]).length,2);
  assert.equal((adjusted.match(/\(solder_paste_margin -0\.025\)/g)||[]).length,2);
  assert.equal(adjusted.replaceAll(" (solder_mask_margin 0.05) (solder_paste_margin -0.025)",""),plain);
  assert.equal(JSON.stringify({project,parts,report}),before);
  assert.deepEqual(normalizeReferenceMaskPaste(settings),{maskExpansionMm:.05,pasteExpansionMm:-.025});
  for(const invalid of [null,{},[],{...settings,x:1},{...settings,maskExpansionMm:-.01},{...settings,maskExpansionMm:.251},{...settings,pasteExpansionMm:-.251},{...settings,pasteExpansionMm:"0"},{...settings,pasteExpansionMm:.0001},{...settings,pasteExpansionMm:Infinity}])
    assert.throws(()=>serializeReferenceBoard(project,parts,report,invalid));
  const tiny={C1:{pads:[{...parts.C1.pads[0],width:.04}]}};
  assert.throws(()=>serializeReferenceBoard(project,tiny,report,settings),/paste opening too small/);
});


test("reference footprint rotation preserves board-space pads and their absolute angles",()=>{
  const pads=[
    {pin:"1",shape:"pill",x:-2.125,y:.625,width:1.1,height:.4,radius:.2,rotation:30},
    {pin:"2",shape:"rotated_rect",x:.75,y:-.125,width:.7,height:1.2,rotation:45},
    {pin:"3",shape:"circle",x:.5,y:1.25,radius:.3,rotation:0}
  ];
  const parts={C1:{pads},C2:{pads:pads.slice(1)}};
  for(const ids of [["C1","C1"],["C1","C2"]])for(const rotation of [0,90,180,270]){
    const project={board:{width:30,height:20},components:ids.map((lcsc,i)=>({ref:"U"+(i+1),lcsc,pcb:{x:8*i-4,y:2+i,rotation}})),nets:[]};
    const report={paths:[]},before=JSON.stringify({project,parts,report});
    const source=serializeReferenceBoard(project,parts,report);
    const blocks=source.split('(footprint "PCBWB:ReferenceOnly"').slice(1);
    assert.equal(blocks.length,2);
    for(const [i,c] of project.components.entries()){
      const block=blocks[i],anchor=block.match(/\(at ([^ ]+) ([^ )]+)(?: ([^)]+))?\)/);
      assert.deepEqual(anchor.slice(1,3).map(Number),[100+c.pcb.x,100-c.pcb.y]);
      assert.equal(Number(anchor[3]??0),rotation);
      const lines=[...block.matchAll(/\(pad "(\d+)" smd (\w+) \(at ([^ ]+) ([^ ]+) ([^)]+)\)/g)];
      assert.equal(lines.length,parts[c.lcsc].pads.length);
      for(const [j,p] of parts[c.lcsc].pads.entries()){
        const [,pin,,rawX,rawY,rawAngle]=lines[j],x=Number(rawX),y=Number(rawY);
        assert.equal(pin,p.pin);
        assert.equal(x,p.x);
        assert.equal(y,-p.y);
        const rad=rotation*Math.PI/180;
        const px=x*Math.cos(rad)+y*Math.sin(rad),py=-x*Math.sin(rad)+y*Math.cos(rad);
        const expected=padPoint({x:0,y:0,rotation},p);
        assert.ok(Math.abs(px-expected.x)<1e-6&&Math.abs(py-expected.y)<1e-6);
        assert.equal(Number(rawAngle),(rotation+p.rotation)%360);
      }
    }
    assert.equal(JSON.stringify({project,parts,report}),before);
  }
});

import {ordinaryDisplayFootprint,ordinaryDisplayFootprints} from "../site/registered-round-tht.js";

test("registered THT ordinary display is an isolated, non-routable projection",()=>{
 const candidates=JSON.parse(readFileSync(new URL("../library/candidates/jst-xh-tht.json",import.meta.url),"utf8"));
 for(const candidate of candidates){
   const p={...candidate,designOnly:true},n=p.pinCount,pins=Array.from({length:n},(_,i)=>String(i+1));
   const real={pads:[],previewPads:[]},fp={version:1,parts:{[p.lcsc]:real}},before=JSON.stringify(fp);
   const view=ordinaryDisplayFootprints({parts:[p]},fp),g=view.parts[p.lcsc];
   assert.equal(g.roundThtReview,true);
   assert.deepEqual(g.pads,[]);
   assert.equal(g.previewPads.length,n);
   assert.equal(g.previewPads[0].x,(n-1)*1.25);
   assert.equal(g.previewPads.at(-1).x,-(n-1)*1.25);
   assert.ok(g.previewPads.every(q=>q.radius===.9&&q.drill===(n===2?1:.9)));
   assert.equal(JSON.stringify(fp),before);
   assert.equal(fp.parts[p.lcsc],real);
   const c={ref:"J1",lcsc:p.lcsc,pcb:{x:10,y:5,rotation:90}};
   const endpoints=[{ref:c.ref,pin:"1"},{ref:c.ref,pin:String(n)}],project={components:[c],nets:[{name:"N",pins:endpoints}]};
   const rows=inspectPinGeometry(c,pins,project.nets,g,true);
   assert.ok(rows.every(q=>q.status==="preview-only"));
   assert.equal(rows[0].board.x,10);
   assert.equal(rows[0].board.y,5+(n-1)*1.25);
   assert.equal(pcbPadLinks(project,fp).length,0);
   assert.equal(pcbPadLinks(project,view).length,0);
   const policy=new Map([[c.ref,pins]]);
   const links=pcbPadLinks(project,view,[],policy);
   assert.equal(links.length,1);assert.equal(links[0].preview,true);
   assert.equal(pcbPadLinks(project,view,[{net:"N",from:endpoints[0],to:endpoints[1]}],policy).length,1);
   for(const bad of [{lcsc:"C999"},{manufacturer:"Other"},{manufacturerPart:"Other"},{package:"Other"},{pinCount:n+1},{designOnly:false},{kind:"ic"}])
     assert.equal(ordinaryDisplayFootprint({...p,...bad},real),undefined);
   assert.equal(ordinaryDisplayFootprint({...p,assembly:"smd"},real),real);
 }
});


import {createDualRowReference,dualRowTiExample,createIndependentFootprintCandidate as dualRowCandidate} from "../site/independent-footprint.js";
test("explicit dual-row copper references preserve numbered top-view geometry",()=>{
  const input=dualRowTiExample(),before=JSON.stringify(input),ref=createDualRowReference(input);
  assert.equal(JSON.stringify(input),before);
  assert.equal(ref.pads.length,14);
  const expected=[[-2.9,1.95],[-2.9,1.3],[-2.9,.65],[-2.9,0],[-2.9,-.65],[-2.9,-1.3],[-2.9,-1.95],
    [2.9,-1.95],[2.9,-1.3],[2.9,-.65],[2.9,0],[2.9,.65],[2.9,1.3],[2.9,1.95]];
  assert.deepEqual(ref.pads.map(p=>[p.x,p.y]),expected);
  assert.deepEqual(ref.pads.map(p=>p.pin),Array.from({length:14},(_,i)=>String(i+1)));
  assert.ok(ref.pads.every(p=>p.width===1.5&&p.height===.45&&p.radius===.05&&p.shape==="pill"&&p.rotation===0));
  const ti=JSON.parse(readFileSync(new URL("./fixtures/ti-independent-land-patterns.json",import.meta.url),"utf8"))[0];
  const soic=createDualRowReference({...input,lcsc:ti.lcsc,manufacturerPart:ti.manufacturerPart,package:ti.package,
    source:ti.source,drawing:ti.drawing,pinCount:8,pitch:1.27,rowSpan:5.4,padWidth:1.55,padHeight:.6});
  assert.deepEqual(soic.pads,ti.pads);
  for(const n of [4,6,8,14,16,32,64]){
    const q=createDualRowReference({...input,pinCount:n,cornerRadius:0});
    assert.equal(q.pads.length,n);
    assert.equal(q.pads[0].x,-2.9);
    assert.equal(q.pads[n-1].y,q.pads[0].y);
    assert.ok(q.pads.every(p=>p.shape==="rect"&&!Object.hasOwn(p,"radius")));
    assert.equal(dualRowCandidate(q).orderReady,false);
  }
  for(const bad of [{pinCount:3},{pinCount:65},{pinCount:9},{pinCount:"14"},{pitch:.45},{pitch:0},
    {rowSpan:1.5},{padWidth:0},{padHeight:-1},{cornerRadius:-1},{cornerRadius:.23},{pitch:"0.65"},
    {pitch:Infinity},{rowSpan:5.800001},{pinCount:8,pitch:.650001},{padHeight:.4500001},
    {source:"http://example.com"},{lcsc:""},{manufacturerPart:""},{drawing:""},{orderReady:true},{format:"other"}]){
    assert.throws(()=>createDualRowReference({...input,...bad}),/Independent footprint candidate/);
  }
});
