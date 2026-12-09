import { test, expect } from "bun:test"
import { part,resolveParts,assertSourceParity } from "./parts"

const p=()=>resolveParts([{ref:"R1",lcsc:"C17414",rotationOffset:null,reviewed:false}])
const source={type:"source_component",source_component_id:"src1",name:"R1",supplier_part_numbers:{jlcpcb:["C17414"]}}
const pcb={type:"pcb_component",source_component_id:"src1",pcb_component_id:"pcb1"}
const pads=[{type:"pcb_smtpad",pcb_component_id:"pcb1"},{type:"pcb_smtpad",pcb_component_id:"pcb1"}]
test("exact catalog identity is resolved and remains unreviewed",()=>{
  const r=p()[0];expect(r.manufacturerPart).toBe("0805W8F1002T5E");expect(r.footprint).toBe("jlcpcb:C17414");expect(r.reviewed).toBe(false)
})
test("unregistered part rejected",()=>expect(()=>part("C9999999999999")).toThrow())
test("duplicate reference rejected",()=>expect(()=>resolveParts([{ref:"R1",lcsc:"C17414",rotationOffset:null,reviewed:false},{ref:"R1",lcsc:"C17414",rotationOffset:null,reviewed:false}])).toThrow())
test("source reference and part number parity",()=>expect(()=>assertSourceParity([source,pcb,...pads],p())).not.toThrow())
test("wrong supplier number rejected",()=>expect(()=>assertSourceParity([{...source,supplier_part_numbers:{jlcpcb:["C25804"]}},pcb,...pads],p())).toThrow())
test("missing physical pads rejected",()=>expect(()=>assertSourceParity([source,pcb],p())).toThrow())

import { probeNumberedChip } from "../scripts/probe-numbered-chip"
import { numberedChipProps, verifyNumberedPlacement, qualifiedAutoChipProps, auditNumberedPlacementGeometry } from "./numbered-chip.js"
import { qualifiedManualDraftPart } from "../site/pin-functions.js"

test("numbered chip probe rejects unsupported parts and preserves exact supplier identity",()=>{
  const p=part("C8545")
  expect(numberedChipProps(p)).toEqual({footprint:"jlcpcb:C8545",supplierPartNumbers:{jlcpcb:["C8545"]},pinLabels:{pin1:"P1",pin2:"P2",pin3:"P3"}})
  for(const patch of [{designOnly:false},{pinCount:17},{footprint:"generic"},{assembly:"tht"}])
    expect(()=>numberedChipProps({...p,...patch})).toThrow()
  expect(()=>numberedChipProps(part("C17414"))).toThrow()
})
test("numbered chip probe detects mismatch with exact imported pad centers",()=>{
  const p={name:"U1",pcbX:3,pcbY:4,pcbRotation:90}
  const pads=[{pin:"1",x:1,y:2},{pin:"2",x:-1,y:0},{pin:"3",x:0,y:-2}]
  const json=[{type:"source_component",name:"U1",source_component_id:"c"},{type:"pcb_component",source_component_id:"c",pcb_component_id:"b"},
    ...pads.flatMap(p=>[{type:"source_port",source_component_id:"c",source_port_id:"s"+p.pin,pin_number:Number(p.pin)},
      {type:"pcb_port",source_port_id:"s"+p.pin,pcb_port_id:"p"+p.pin},
      {type:"pcb_smtpad",pcb_component_id:"b",pcb_port_id:"p"+p.pin,x:3-p.y,y:4+p.x}])]
  expect(verifyNumberedPlacement(json,p,pads)).toBe(3)
  const displaced=structuredClone(json)
  const pad=displaced.find(e=>e.type==="pcb_smtpad"&&e.pcb_port_id==="p1")!
  pad.x+=.1
  expect(()=>verifyNumberedPlacement(displaced,p,pads)).toThrow(/imported pad position mismatch/)
})
test("real exact numbered SMD chip renders two distinct layouts without manufacturing",async()=>{
  const report=await probeNumberedChip("C8545")
  expect(report.orderReady).toBe(false)
  expect(report.reports.map(r=>[r.components,r.pins,r.importedPadCenters])).toEqual([[2,6,6],[2,6,6]])
  expect(report.reports.map(r=>r.obstacleProbe)).toEqual(Array(2).fill({padObstacles:6,automaticNets:2,ownedPadObstacles:4,orderReady:false}))
  expect(report.reports.map(r=>r.importedPadGeometry.matched)).toEqual([6,6])
  expect(report.reports.map(r=>r.serializedPadGeometry.expected)).toEqual([6,6])
  expect(report.reports.map(r=>r.serializedPadGeometry.matched)).toEqual([6,6])
  expect(report.reports.every(r=>r.serializedPadGeometry.issues.length===0)).toBe(true)
  expect(report.reports.every(r=>r.serializedPadGeometry.orderReady===false)).toBe(true)
  console.log("numbered chip probe",JSON.stringify(report))
},120000)

test("exact TI five-pin buffer resolves two structural layouts without manufacturing",async()=>{
  const p=part("C23654");
  expect(numberedChipProps(p)).toEqual({footprint:"jlcpcb:C23654",supplierPartNumbers:{jlcpcb:["C23654"]},pinLabels:{pin1:"P1",pin2:"P2",pin3:"P3",pin4:"P4",pin5:"P5"}})
  const report=await probeNumberedChip("C23654")
  expect(report.orderReady).toBe(false)
  expect(report.reports.map(r=>[r.components,r.pins,r.importedPadCenters])).toEqual([[2,10,10],[2,10,10]])
  expect(report.reports.map(r=>r.obstacleProbe)).toEqual(Array(2).fill({padObstacles:10,automaticNets:4,ownedPadObstacles:8,orderReady:false}))
  expect(report.reports.map(r=>r.importedPadGeometry.matched)).toEqual([10,10])
  expect(report.reports.map(r=>r.serializedPadGeometry.expected)).toEqual([10,10])
  expect(report.reports.map(r=>r.serializedPadGeometry.matched)).toEqual([10,10])
  expect(report.reports.every(r=>r.serializedPadGeometry.issues.length===0)).toBe(true)
  expect(report.reports.every(r=>r.serializedPadGeometry.orderReady===false)).toBe(true)
  console.log("five-pin IC probe",JSON.stringify(report))
},120000)

test("exact eight-pin LM358DR resolves two structural layouts without manufacturing",async()=>{
  const p=part("C5423");
  expect(Object.keys(numberedChipProps(p).pinLabels)).toEqual(Array.from({length:8},(_,i)=>"pin"+(i+1)));
  expect(qualifiedManualDraftPart(p)).toBe(false);
  expect(()=>qualifiedAutoChipProps(p)).toThrow(/no qualified/);
  const report=await probeNumberedChip("C5423",{route:true});
  expect(report.orderReady).toBe(false);
  expect(report.reports.map(r=>[r.components,r.pins,r.importedPadCenters])).toEqual([[2,16,16],[2,16,16]]);
  for(const layout of report.reports){
    expect(layout.obstacleProbe).toEqual({padObstacles:16,automaticNets:7,ownedPadObstacles:14,orderReady:false});
    const routing=layout.routingProbe!;
    expect(routing.requested).toBe(8);
    expect(routing.padObstacles).toBe(16);
    expect(routing.orderReady).toBe(false);
    if(routing.error===null){
      expect(routing.accepted).toBe(8);
      expect(routing.segments).toBeGreaterThanOrEqual(8);
    }else{
      expect(routing.accepted).toBe(0);
      expect(routing.segments).toBe(0);
      expect(routing.vias).toBe(0);
      expect(routing.error).toMatch(/^Obstacle router:/);
    }
    expect(layout.importedPadGeometry.expected).toBe(16);
    expect(layout.importedPadGeometry.matched).toBe(16);
    expect(layout.importedPadGeometry.issues).toEqual([]);
    expect(layout.importedPadGeometry.orderReady).toBe(false);
    expect(layout.serializedPadGeometry.expected).toBe(16);
    expect(layout.serializedPadGeometry.matched).toBe(16);
    expect(layout.serializedPadGeometry.issues).toEqual([]);
    expect(layout.serializedPadGeometry.orderReady).toBe(false);
  }
  console.log("eight-pin IC probe",JSON.stringify(report));
},180000)

test("numbered pad outline audit accepts equivalent rotations but detects unchanged-center copper corruption",()=>{
  const placement={name:"U1",pcbX:3,pcbY:4,pcbRotation:90};
  const pads=[
    {pin:"1",x:1,y:2,shape:"rect",width:1.2,height:.5,rotation:0},
    {pin:"2",x:-1,y:0,shape:"pill",width:1.2,height:.5,radius:.25,rotation:0},
    {pin:"3",x:0,y:-2,shape:"circle",radius:.4,rotation:0}
  ];
  const outlines=[{shape:"rect",width:.5,height:1.2},{shape:"rotated_pill",width:1.2,height:.5,radius:.25,ccw_rotation:270},{shape:"circle",radius:.4}];
  const json=[{type:"source_component",name:"U1",source_component_id:"c"},{type:"pcb_component",source_component_id:"c",pcb_component_id:"b"},
    ...pads.flatMap((p,i)=>[{type:"source_port",source_component_id:"c",source_port_id:"s"+p.pin,pin_number:Number(p.pin)},
      {type:"pcb_port",source_port_id:"s"+p.pin,pcb_port_id:"p"+p.pin},
      {type:"pcb_smtpad",pcb_component_id:"b",pcb_port_id:"p"+p.pin,x:3-p.y,y:4+p.x,layer:"top",...outlines[i]}])];
  expect(auditNumberedPlacementGeometry(json,placement,pads)).toEqual({matched:3,expected:3,issues:[],orderReady:false});
  for(const [pin,patch] of [
    ["1",{width:.6}],["1",{width:1.2,height:.5}],["1",{shape:"rotated_rect",ccw_rotation:NaN}],
    ["2",{radius:.2}],["2",{shape:"rect"}],["2",{ccw_rotation:0}],["2",{layer:"bottom"}],
    ["2",{ccw_rotation:undefined}],["2",{ccw_rotation:NaN}],["2",{shape:"pill"}],["2",{width:.7}],
    ["3",{radius:0}],["3",{shape:"unknown"}]
  ] as const){
    const copy=structuredClone(json);
    Object.assign(copy.find(e=>e.type==="pcb_smtpad"&&"pcb_port_id" in e&&e.pcb_port_id==="p"+pin)!,patch);
    expect(verifyNumberedPlacement(copy,placement,pads)).toBe(3);
    const report=auditNumberedPlacementGeometry(copy,placement,pads);
    expect(report.matched).toBe(2);
    expect(report.issues.map(i=>i.ref)).toEqual(["U1:"+pin]);
    expect(report.orderReady).toBe(false);
  }
  expect(auditNumberedPlacementGeometry(json,placement,pads).matched).toBe(3);
});

import {mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createProject} from "../site/project-model.js";
import {workspaceDocument} from "../site/draft-workspace.js";
import {partReviewRequest,searchResults} from "../site/live-part-search.js";
import {reviewedDraftFootprintPreview} from "./footprints";
import {auditLandPattern} from "../scripts/land-pattern-audit.mjs";

test("workspace-local exact preview CLI retrieves eight pads, not routing or approval",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-footprint-"));
  try {
    const [candidate]=JSON.parse(readFileSync(new URL("./candidates/lm358dr.json",import.meta.url),"utf8"));
    const base={version:1,parts:[]};
    const [hit]=searchResults({components:[{lcsc:5423,mfr:"LM358DR",package:"soic-8"}]},"C5423",base);
    const request=partReviewRequest(hit,"C5423","2026-12-01T04:30:00.000Z");
    const doc=workspaceDocument(createProject(),[{request,candidate}]);
    const cp=join(dir,"catalog.json"),wp=join(dir,"workspace.json");
    writeFileSync(cp,JSON.stringify(base));writeFileSync(wp,JSON.stringify(doc));
    const run=(id:string)=>spawnSync(process.execPath,["run",fileURLToPath(new URL("../scripts/workspace-footprint.ts",import.meta.url)),cp,wp,id],{encoding:"utf8",timeout:60000});
    const bad=run("C17414");expect(bad.status).toBe(1);expect(bad.stdout).toBe("");
    const result=run("C5423");
    if(result.status!==0)throw new Error(result.stderr||String(result.error));
    const preview=JSON.parse(result.stdout);
    expect(preview.lcsc).toBe("C5423");
    expect(preview.manufacturerPart).toBe("LM358DR");
    expect(preview.previewPads.map((p:any)=>p.pin)).toEqual(Array.from({length:8},(_,i)=>String(i+1)));
    expect(preview.pads).toEqual([]);
    expect(preview.orderReady).toBe(false);
    expect(preview.geometryReviewed).toBe(false);
    expect(preview.scope).toBe("reference-only");
    expect(readFileSync(wp,"utf8")).toBe(JSON.stringify(doc));
    expect(readFileSync(cp,"utf8")).toBe(JSON.stringify(base));
    console.log("workspace draft preview",JSON.stringify(preview));
    // A manufacturer example is a diagnostic reference, not a fabrication gate.
    const reference=JSON.parse(readFileSync(new URL("../tests/fixtures/ti-d0008a-land-example.json",import.meta.url),"utf8"));
    const diagnostic=auditLandPattern(preview,reference);
    expect(diagnostic.rows.length).toBe(8);
    expect(Number.isFinite(diagnostic.maxCenterErrorMm)).toBe(true);
    expect(Number.isFinite(diagnostic.maxDimensionErrorMm)).toBe(true);
    expect(diagnostic.orderReady).toBe(false);
    expect(diagnostic.geometryReviewed).toBe(false);
    console.log("independent land-pattern diagnostic",JSON.stringify(diagnostic));
    // Actual retrieved local preview, two different user-project placements.
    // Route only in a detached report; do not qualify or modify the workspace.
    const pads=preview.previewPads;
    const right=[...pads].sort((a,b)=>b.x-a.x||b.y-a.y)[0];
    const left=[...pads].sort((a,b)=>a.x-b.x||a.y-b.y)[0];
    for(const rotation of [0,180]){
      const target=rotation===0?left:right;
      const pos=(x:number,y:number,rotation=0)=>({x,y,rotation});
      const project={schemaVersion:1,name:"Reference route "+rotation,board:{width:50,height:40},
        components:[{ref:"U1",lcsc:"C5423",pcb:pos(-10,0),schematic:pos(-10,0)},
          {ref:"U2",lcsc:"C5423",pcb:pos(10,right.y-(rotation===0?target.y:-target.y),rotation),schematic:pos(10,0)}],
        nets:[{name:"LINK",pins:[{ref:"U1",pin:right.pin},{ref:"U2",pin:target.pin}]}]};
      const placed=workspaceDocument(project,[{request,candidate,preview}]);
      writeFileSync(wp,JSON.stringify(placed));
      const route=spawnSync(process.execPath,["run",fileURLToPath(new URL("../scripts/workspace-reference-route.mjs",import.meta.url)),cp,wp],{encoding:"utf8",timeout:90000});
      if(route.status!==0)throw Error(route.stderr||String(route.error));
      const planned=JSON.parse(route.stdout);
      expect(planned.format).toBe("pcbwb-reference-route-plan");
      expect(planned.planned).toBe(1);
      expect(planned.paths[0].segments.length).toBeGreaterThan(0);
      expect(planned.orderReady).toBe(false);
      expect(planned.independentDrc).toBe(false);
      expect(planned.workspaceSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(readFileSync(wp,"utf8")).toBe(JSON.stringify(placed));
      console.log("local reference route",rotation,JSON.stringify(planned));
    }
    await expect(reviewedDraftFootprintPreview({...part("C5423"),geometryReviewed:true})).rejects.toThrow();
  } finally {rmSync(dir,{recursive:true,force:true})}
},150000);

test("C7836 exact Schmitt buffer structural probe on two layouts, no fabrication admission",async()=>{
  const p=part("C7836");
  expect(qualifiedManualDraftPart(p)).toBe(false);
  expect(()=>qualifiedAutoChipProps(p)).toThrow(/no qualified/);
  const report=await probeNumberedChip("C7836",{route:true});
  expect(report.orderReady).toBe(false);
  expect(report.reports.map(r=>[r.components,r.pins,r.importedPadCenters])).toEqual([[2,10,10],[2,10,10]]);
  for(const layout of report.reports){
    expect(layout.importedPadGeometry.matched).toBe(10);
    expect(layout.importedPadGeometry.issues).toEqual([]);
    expect(layout.serializedPadGeometry.matched).toBe(10);
    expect(layout.serializedPadGeometry.issues).toEqual([]);
    const assembly=layout.serializedAssemblyLayers;
    expect(assembly.assemblyVerified).toBe(false);
    expect(assembly.orderReady).toBe(false);
    expect(assembly.components.map(c=>c.ref)).toEqual(["U1","U2"]);
    for(const component of assembly.components){
      expect([...component.maskPins,...component.missingMaskPins].sort()).toEqual(["1","2","3","4","5"]);
      expect(component.expectedPasteCenters).toBe(5);
      expect(component.matchedPasteCenters).toBe(5);
      expect(component.missingMaskPins).toEqual([]);
      const coverage=component.rectangularCoverage;
      expect(coverage.complete).toBe(true);
      expect(coverage.rows.map(r=>r.pin).sort()).toEqual(["1","2","3","4","5"]);
      expect(coverage.rows.every(r=>Math.abs(r.areaRatio-.49)<.0001)).toBe(true);
      expect(coverage.assemblyVerified).toBe(false);
      expect(coverage.orderReady).toBe(false);
    }
    expect(assembly.issues).toEqual([]);
    const routing=layout.routingProbe!;
    expect(routing.requested).toBe(5);
    expect(routing.orderReady).toBe(false);
    expect(routing.accepted).toBe(routing.error===null?5:0);
    console.log("C7836 route diagnostic",JSON.stringify({rotations:layout.rotations,...routing}));
    console.log("C7836 serialized assembly layer diagnostic",JSON.stringify({rotations:layout.rotations,...assembly}));
  }
},120000)


import {c7836Reference} from "../site/part-reference-c7836.js";
import {auditPinout} from "../site/part-diagnostics.js";
test("C7836 TI nominal reference compares actual retrieved footprint without approval",async()=>{
  const p=part("C7836"), ref=c7836Reference.parts[0];
  const preview=await reviewedDraftFootprintPreview(p);
  const pin=auditPinout(p,ref.pinout), land=auditLandPattern(preview,ref.landPattern);
  expect(pin.matchedCount).toBe(5);
  expect(land.rows.length).toBe(5);
  expect(Number.isFinite(land.maxCenterErrorMm)).toBe(true);
  expect(Number.isFinite(land.maxDimensionErrorMm)).toBe(true);
  expect(land.geometryReviewed).toBe(false);
  expect(land.orderReady).toBe(false);
  console.log("C7836 independent nominal diagnostic",JSON.stringify(land));
},120000);
