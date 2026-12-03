import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildProjectInput,projectToCircuitPlan,planMetadata,neutralEnginePlan,restoreEngineNetNames,nativeRoutingPolicy,verifyNativePinParity} from "../scripts/project-adapter.js";
import {exportLogicalNetlist} from "../site/project-model.js";
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),"utf8"));
const catalog=read("../library/catalog.json");
for(const id of ["native-resistors","native-rc"]){
  test(id+" preserves exact identities, positions and named pin assignments",()=>{
    const p=read("../projects/"+id+"/native.json"),before=JSON.stringify(p);
    const plan=projectToCircuitPlan(p,catalog);
    assert.deepEqual(plan.board,p.board);
    assert.deepEqual(plan.parts.map(x=>[x.ref,x.lcsc]),p.components.map(x=>[x.ref,x.lcsc]));
    assert.deepEqual(plan.placements.map(x=>[x.pcbX,x.pcbY,x.pcbRotation,x.schX,x.schY,x.schRotation]),p.components.map(x=>[x.pcb.x,x.pcb.y,x.pcb.rotation,x.schematic.x,x.schematic.y,x.schematic.rotation]));
    assert.deepEqual(plan.nets,p.nets.map(n=>n.name));
    for(const n of p.nets)for(const pin of n.pins)assert.ok(plan.traces.some(t=>t.from==="."+pin.ref+" > .pin"+pin.pin&&t.to==="net."+n.name));
    assert.equal(plan.traces.length,4);assert.equal(plan.orderReady,false);
    const meta=planMetadata(plan,id);assert.equal(meta.release,false);assert.equal(meta.parts.every(x=>!x.reviewed&&x.rotationOffset===null),true);
    assert.equal(JSON.stringify(p),before);
  });
}
test("invalid and incomplete models fail closed",()=>{
  const p=read("../projects/native-rc/native.json");
  p.nets[0].pins.pop();assert.throws(()=>projectToCircuitPlan(p,catalog),/Logical design incomplete/);
  p.components[0].lcsc="C999999";assert.throws(()=>projectToCircuitPlan(p,catalog),/Unsupported/);
});

test("neutral engine names preserve explicit local GND/VCC and avoid alias collisions",()=>{
  const p=read("../projects/native-rc/native.json");
  p.nets[0].name="VCC";
  const plan=projectToCircuitPlan(p,catalog);
  const engine=neutralEnginePlan(plan);
  assert.deepEqual([...engine.aliases.values()],["VCC","GND"]);
  assert.equal(engine.plan.nets.length,2);
  assert.ok(engine.plan.nets.every(n=>!/(GND|VCC)/.test(n)));
  assert.deepEqual(engine.plan.traces.map(t=>t.to),[...engine.plan.nets.flatMap(n=>["net."+n,"net."+n])]);
  const [a,b]=engine.plan.nets;
  assert.equal(restoreEngineNetNames('(label "'+a+'") (net 2 "/'+b+'") '+a+'0',engine.aliases),'(label "VCC") (net 2 "/GND") '+a+'0');
  assert.deepEqual(plan.nets,["VCC","GND"]);
  p.nets[0].name="PCBWB_INTERNAL_NET_2";
  const collision=neutralEnginePlan(projectToCircuitPlan(p,catalog));
  assert.ok(!collision.aliases.has(p.nets[0].name));
  assert.equal(restoreEngineNetNames(collision.plan.nets.join(" "),collision.aliases),"PCBWB_INTERNAL_NET_2 GND");
});

test("zone drafts never disappear silently during conversion of either generic board",()=>{
  for(const id of ["native-resistors","native-rc"]){
    const p=read("../projects/"+id+"/native.json");
    p.zones=[{id:"Z1",net:p.nets[0].name,layer:"bottom",clearance:.2,bounds:{xMin:-2,yMin:-2,xMax:2,yMax:2}}];
    assert.throws(()=>projectToCircuitPlan(p,catalog),/Copper zones cannot yet be exported/);
    assert.throws(()=>projectToCircuitPlan(p,catalog,{allowManual:true}),/Copper zones cannot yet be exported/);
    p.zones=[];assert.equal(projectToCircuitPlan(p,catalog).orderReady,false);
  }
});

test("opt-in zones are retained for independent fill and never fed to routing",()=>{
  for(const id of ["native-resistors","native-rc"]){
    const p=read("../projects/"+id+"-manual/native.json");
    p.zones=[{id:"Z1",net:p.nets[0].name,layer:"top",clearance:.25,bounds:{xMin:-8,yMin:-6,xMax:8,yMax:6}}];
    const before=JSON.stringify(p);
    const plan=projectToCircuitPlan(p,catalog,{allowManual:true,allowZones:true});
    assert.deepEqual(plan.zones,p.zones);assert.deepEqual(plan.manualProject.zones,[]);
    assert.deepEqual(planMetadata(plan,id).expectedZones,p.zones);
    assert.equal(JSON.stringify(p),before);
    p.zones.push({...p.zones[0],id:"Z2"});
    assert.throws(()=>projectToCircuitPlan(p,catalog,{allowManual:true,allowZones:true}),/Same-layer zones overlap/);
  }
});

test("separated zones can share a layer, including simultaneous opposite-side zones",()=>{
  const p=read("../tests/fixtures/obstacle-two-layer-multi.json");
  const z=(id,net,layer,yMin,yMax)=>({id,net,layer,clearance:.25,bounds:{xMin:-3.8,xMax:3.8,yMin,yMax}});
  p.zones=[z("Z1","SUPPLY","top",-14.5,-1),z("Z2","SUPPLY_B","top",1,14.5),z("Z3","RETURN","bottom",-14.5,-1),z("Z4","RETURN_B","bottom",1,14.5)];
  const before=JSON.stringify(p);
  const plan=projectToCircuitPlan(p,catalog,{allowManual:true,allowZones:true});
  assert.deepEqual(plan.zones,p.zones);
  assert.deepEqual(plan.manualProject.zones,[]);
  assert.deepEqual(planMetadata(plan,"native").expectedZones,p.zones);
  assert.equal(JSON.stringify(p),before);
  p.zones[1].bounds.yMin=-.9;
  assert.throws(()=>projectToCircuitPlan(p,catalog,{allowManual:true,allowZones:true}),/outline separation/);
  p.zones[1].bounds.yMin=-.75;
  assert.equal(projectToCircuitPlan(p,catalog,{allowManual:true,allowZones:true}).zones.length,4);
});

test("native routing policy agrees for private HTTP and explicit CLI obstacle routing",()=>{
  const plan=id=>projectToCircuitPlan(read("../projects/"+id+"/native.json"),catalog,{allowManual:true});
  const manual=plan("native-resistors-manual"), mixed=plan("native-resistors-mixed"), automatic=plan("native-resistors");
  const mode=(p,priv,env={})=>Object.values(nativeRoutingPolicy(p,priv,env));
  const full={PCBWB_OBSTACLE_ROUTER:"1",PCBWB_OBSTACLE_TWO_LAYER:"1",PCBWB_OBSTACLE_REVERSE_RETRY:"1"};
  assert.deepEqual(mode(mixed,true),[true,true,true,true]);
  assert.deepEqual(mode(mixed,false,full),mode(mixed,true));
  assert.deepEqual(mode(mixed,false,{PCBWB_OBSTACLE_ROUTER:"1"}),[true,true,false,false]);
  assert.deepEqual(mode(mixed,false),[false,false,false,false]);
  for(const priv of [false,true]){
    assert.deepEqual(mode(manual,priv),[true,false,false,false]);
    assert.deepEqual(mode(automatic,priv),[false,false,false,false]);
  }
  assert.throws(()=>mode(mixed,false,{PCBWB_OBSTACLE_TWO_LAYER:"1"}),/Two-layer obstacle mode/);
  assert.throws(()=>mode(mixed,false,{PCBWB_OBSTACLE_REVERSE_RETRY:"1"}),/Reverse retry/);
});

test("multi-pin schematic draft cannot enter manufacturing even with all pins assigned",()=>{
  const p={schemaVersion:1,name:"Draft",board:{width:20,height:20},components:[{ref:"Q1",lcsc:"C8545",pcb:{x:0,y:0,rotation:0},schematic:{x:0,y:0,rotation:0}}],nets:[{name:"N",pins:["1","2","3"].map(pin=>({ref:"Q1",pin}))}]};
  assert.throws(()=>projectToCircuitPlan(p,catalog,{allowManual:true,allowZones:true}),/Draft-only component cannot be manufactured: Q1/);
});

test("explicit logical build mode reconstructs two supported boards without inheriting copper",()=>{
  for(const id of ["native-resistors","native-rc"]){
    const original=read("../projects/"+id+"/native.json"),logical=exportLogicalNetlist(original,catalog),before=JSON.stringify(logical);
    const restored=buildProjectInput("--logical-netlist",logical,catalog),plan=projectToCircuitPlan(restored,catalog);
    assert.deepEqual(exportLogicalNetlist(restored,catalog),logical);
    assert.equal(JSON.stringify(logical),before);
    assert.equal(restored.routes,undefined);assert.equal(restored.zones,undefined);
    assert.equal(plan.manualProject,undefined);assert.equal(plan.orderReady,false);
    assert.equal(plan.traces.length,4);
    assert.deepEqual(buildProjectInput("--project-json",original,catalog),original);
    assert.throws(()=>buildProjectInput("--project-json",logical,catalog),/Unsupported project schema/);
    assert.throws(()=>buildProjectInput("--logical-netlist",original,catalog),/Unsupported logical netlist/);
    assert.throws(()=>buildProjectInput("--unknown",logical,catalog),/Unsupported build input mode/);
    assert.throws(()=>buildProjectInput("--logical-netlist",{...logical,orderReady:true},catalog),/release flag/);
  }
});
test("logical build still rejects unqualified components before generating output",()=>{
  const p={schemaVersion:1,name:"Draft",board:{width:20,height:20},components:[{ref:"Q1",lcsc:"C8545",pcb:{x:0,y:0,rotation:0},schematic:{x:0,y:0,rotation:0}}],nets:[{name:"N",pins:["1","2","3"].map(pin=>({ref:"Q1",pin}))}]};
  const restored=buildProjectInput("--logical-netlist",exportLogicalNetlist(p,catalog),catalog);
  assert.throws(()=>projectToCircuitPlan(restored,catalog),/Draft-only component cannot be manufactured: Q1/);
});

function nativePinParityFixture(){
  const plan={placements:[{name:"Q1",lcsc:"C8545"}],traces:[1,2,3].map(n=>({from:".Q1 > .pin"+n,to:"net.N"+n}))};
  const json=[{type:"source_component",name:"Q1",source_component_id:"c"},{type:"pcb_component",source_component_id:"c",pcb_component_id:"b"}];
  for(let n=1;n<=3;n++)json.push(
    {type:"source_port",source_component_id:"c",source_port_id:"s"+n,pin_number:n},
    {type:"pcb_port",source_port_id:"s"+n,pcb_port_id:"p"+n,layers:["top"],x:n,y:0},
    {type:"pcb_smtpad",pcb_component_id:"b",pcb_port_id:"p"+n,pcb_smtpad_id:"d"+n,layer:"top",x:n,y:0},
    {type:"source_net",name:"N"+n,source_net_id:"n"+n},
    {type:"source_trace",connected_source_port_ids:["s"+n],connected_source_net_ids:["n"+n]});
  return {plan,json};
}
test("native structural parity checks numbered multi-pin chains without qualifying the part",()=>{
  const {plan,json}=nativePinParityFixture();
  const before=JSON.stringify(json);
  assert.deepEqual(verifyNativePinParity(json,plan,catalog),{components:1,pins:3,orderReady:false});
  assert.equal(JSON.stringify(json),before);
});
test("native structural parity rejects missing, crossed, displaced or reused physical pins",()=>{
  const cases=[
    [j=>j.splice(j.findIndex(e=>e.pcb_smtpad_id==="d1"),1),/count mismatch/],
    [j=>j.find(e=>e.connected_source_port_ids?.includes("s1")).connected_source_net_ids=["n2"],/source net mismatch/],
    [j=>j.find(e=>e.pcb_smtpad_id==="d1").x+=.01,/position mismatch/],
    [j=>j.find(e=>e.pcb_smtpad_id==="d2").pcb_smtpad_id="d1",/reused ID/],
    [j=>j.find(e=>e.pcb_smtpad_id==="d1").layer="bottom",/unsupported layer/],
    [j=>j.find(e=>e.pcb_smtpad_id==="d1").pcb_port_id="p2",/physical pad/]
  ];
  for(const [mutate,pattern] of cases){const {json,plan}=nativePinParityFixture();mutate(json);assert.throws(()=>verifyNativePinParity(json,plan,catalog),pattern);}
});

import {pinDisplay} from "../site/pin-functions.js";
test("documented chip opt-in permits only exact auto-routing candidates",()=>{
  const boards=[1,2].map(i=>read("./fixtures/qualified-chip-"+i+".json"));
  for(const p of boards){
    const before=JSON.stringify(p);
    assert.throws(()=>projectToCircuitPlan(p,catalog),/Draft-only/);
    const plan=projectToCircuitPlan(p,catalog,{allowQualifiedAuto:true});
    assert.deepEqual(plan.qualifiedChips,p.components.filter(c=>c.lcsc==="C65189").map(c=>c.ref));
    assert.equal(plan.orderReady,false);assert.equal(JSON.stringify(p),before);
    const bad=structuredClone(p);bad.components[0].lcsc="C8545";
    assert.throws(()=>projectToCircuitPlan(bad,catalog,{allowQualifiedAuto:true}),/no qualified/);
    const b=structuredClone(catalog);b.parts.find(c=>c.lcsc==="C65189").pinoutEvidence.pins["1"]="D";
    assert.throws(()=>projectToCircuitPlan(p,b,{allowQualifiedAuto:true}),/pin functions mismatch/);
    const incomplete=structuredClone(p);incomplete.nets[0].pins.pop();
    assert.throws(()=>projectToCircuitPlan(incomplete,catalog,{allowQualifiedAuto:true}),/Logical design incomplete/);
  }
  const p=structuredClone(boards[0]);p.zones=[{id:"Z1",net:"GATE",layer:"top",clearance:.25,bounds:{xMin:-5,yMin:-5,xMax:5,yMax:5}}];
  assert.throws(()=>projectToCircuitPlan(p,catalog,{allowQualifiedAuto:true,allowZones:true}),/copper zones remain blocked/);
  assert.equal(pinDisplay(catalog.parts.find(c=>c.lcsc==="C65189"),"2"),"2 S");
  assert.equal(pinDisplay(catalog.parts.find(c=>c.lcsc==="C8545"),"2"),"2");
});

test("qualified manual two-layer and whole-net mixed routing is opt-in and immutable",()=>{
  const p=read("./fixtures/qualified-chip-1.json");
  p.routes=p.nets.map((n,i)=>({id:"T"+(i+1),net:n.name,layer:"top",width:.25,from:n.pins[0],to:n.pins[1],waypoints:[]}));
  const opts={allowManual:true,allowQualifiedAuto:true,allowQualifiedManual:true};
  const before=JSON.stringify(p);
  assert.throws(()=>projectToCircuitPlan(p,catalog,{allowManual:true,allowQualifiedAuto:true}),/explicit opt-in/);
  assert.throws(()=>projectToCircuitPlan(p,catalog,{...opts,allowManual:false}),/Manual PCB routes/);
  assert.throws(()=>projectToCircuitPlan(p,catalog,{...opts,allowQualifiedAuto:false}),/Draft-only/);
  const plan=projectToCircuitPlan(p,catalog,opts);
  assert.deepEqual(plan.manualProject,p);
  assert.equal(plan.mixedRouting,false);
  assert.equal(plan.orderReady,false);
  assert.deepEqual(nativeRoutingPolicy(plan,true,{}),{routingDisabled:true,obstacleMode:false,twoLayerMode:false,retryReverse:false});
  assert.equal(JSON.stringify(p),before);
  const missing=structuredClone(p);missing.routes.pop();
  const mixed=projectToCircuitPlan(missing,catalog,opts);
  assert.equal(mixed.mixedRouting,true);
  assert.deepEqual(mixed.manualProject,missing);
  for(const privateOutput of [true,false])assert.deepEqual(nativeRoutingPolicy(mixed,privateOutput,{}),{routingDisabled:true,obstacleMode:true,twoLayerMode:false,retryReverse:false});
  const partial=structuredClone(p);
  const moved=partial.nets.pop();partial.nets[0].pins.push(...moved.pins);partial.routes.pop();
  assert.throws(()=>projectToCircuitPlan(partial,catalog,opts),/Manual net incomplete/);
  partial.routes=partial.routes.filter(r=>r.net!==partial.nets[0].name);
  assert.throws(()=>projectToCircuitPlan(partial,catalog,opts),/two-terminal/);
  const via=structuredClone(p);
  via.routes[0].waypoints=[{x:-2,y:0,via:{diameter:.6,drill:.3}},{x:2,y:0,via:{diameter:.6,drill:.3}}];
  const viaBefore=JSON.stringify(via),viaPlan=projectToCircuitPlan(via,catalog,opts);
  assert.deepEqual(viaPlan.manualProject,via);
  assert.equal(JSON.stringify(via),viaBefore);
  assert.equal(viaPlan.orderReady,false);
  assert.deepEqual(nativeRoutingPolicy(viaPlan,true,{}),{routingDisabled:true,obstacleMode:false,twoLayerMode:false,retryReverse:false});
  const mixedVia=structuredClone(via);mixedVia.routes.pop();
  const mixedViaBefore=JSON.stringify(mixedVia),mixedViaPlan=projectToCircuitPlan(mixedVia,catalog,opts);
  assert.equal(mixedViaPlan.mixedRouting,true);
  assert.deepEqual(mixedViaPlan.manualProject,mixedVia);
  assert.equal(JSON.stringify(mixedVia),mixedViaBefore);
  assert.equal(mixedViaPlan.orderReady,false);
  for(const privateOutput of [true,false])assert.deepEqual(nativeRoutingPolicy(mixedViaPlan,privateOutput,{}),{routingDisabled:true,obstacleMode:true,twoLayerMode:false,retryReverse:false});
  const invalidMixedVia=structuredClone(mixedVia);invalidMixedVia.routes[0].waypoints[0].via.drill=.2;
  assert.throws(()=>projectToCircuitPlan(invalidMixedVia,catalog,opts),/outside review profile/);
  for(const dims of [{diameter:.5,drill:.3},{diameter:.6,drill:.2},{diameter:.6,drill:.4}]){
    const invalid=structuredClone(via);invalid.routes[0].waypoints[0].via=dims;
    assert.throws(()=>projectToCircuitPlan(invalid,catalog,opts),/outside review profile/);
  }
  const odd=structuredClone(via);odd.routes[0].waypoints.pop();
  assert.throws(()=>projectToCircuitPlan(odd,catalog,opts),/even|transition|top/i);
  const zoned=structuredClone(p);
  zoned.zones=[{id:"Z1",net:"GATE",layer:"top",clearance:.25,bounds:{xMin:-5,yMin:-5,xMax:5,yMax:5}}];
  const zonedBefore=JSON.stringify(zoned);
  assert.throws(()=>projectToCircuitPlan(zoned,catalog,opts),/Copper zones cannot yet be exported/);
  const zonePlan=projectToCircuitPlan(zoned,catalog,{...opts,allowZones:true});
  assert.deepEqual(zonePlan.zones,zoned.zones);
  assert.deepEqual(zonePlan.manualProject.zones,[]);
  assert.deepEqual(zonePlan.manualProject.routes,zoned.routes);
  assert.deepEqual(planMetadata(zonePlan,"native").expectedZones,zoned.zones);
  assert.equal(zonePlan.orderReady,false);
  assert.equal(JSON.stringify(zoned),zonedBefore);
  const mixedZoned=structuredClone(zoned);mixedZoned.routes.pop();
  const mixedZonedBefore=JSON.stringify(mixedZoned);
  const mixedZonePlan=projectToCircuitPlan(mixedZoned,catalog,{...opts,allowZones:true});
  assert.equal(mixedZonePlan.mixedRouting,true);
  assert.deepEqual(mixedZonePlan.manualProject,{...mixedZoned,zones:[]});
  assert.deepEqual(planMetadata(mixedZonePlan,"native").expectedZones,mixedZoned.zones);
  assert.deepEqual(nativeRoutingPolicy(mixedZonePlan,true,{}),{routingDisabled:true,obstacleMode:true,twoLayerMode:false,retryReverse:false});
  assert.equal(mixedZonePlan.orderReady,false);
  assert.equal(JSON.stringify(mixedZoned),mixedZonedBefore);
  assert.throws(()=>projectToCircuitPlan(mixedZoned,catalog,opts),/Copper zones cannot yet be exported/);
  assert.throws(()=>projectToCircuitPlan(mixedZoned,catalog,{...opts,allowZones:true,allowQualifiedManual:false}),/explicit opt-in/);
  const partialZoned=structuredClone(partial);partialZoned.zones=structuredClone(zoned.zones);
  assert.throws(()=>projectToCircuitPlan(partialZoned,catalog,{...opts,allowZones:true}),/two-terminal/);
  const overlap=structuredClone(zoned);overlap.zones.push({...overlap.zones[0],id:"Z2"});
  assert.throws(()=>projectToCircuitPlan(overlap,catalog,{...opts,allowZones:true}),/Same-layer zones overlap/);
  const viaZoned=structuredClone(via);viaZoned.zones=structuredClone(zoned.zones);
  viaZoned.zones[0].layer="bottom";
  const viaZonePlan=projectToCircuitPlan(viaZoned,catalog,{...opts,allowZones:true});
  assert.deepEqual(viaZonePlan.manualProject.routes,via.routes);
  assert.equal(viaZonePlan.zones[0].layer,"bottom");
  viaZoned.routes.pop();
  const mixedViaZonePlan=projectToCircuitPlan(viaZoned,catalog,{...opts,allowZones:true});
  assert.equal(mixedViaZonePlan.mixedRouting,true);
  assert.deepEqual(mixedViaZonePlan.manualProject.routes,viaZoned.routes);
  assert.deepEqual(mixedViaZonePlan.manualProject.zones,[]);
  assert.deepEqual(mixedViaZonePlan.zones,viaZoned.zones);
  viaZoned.routes[0].waypoints[0].via.drill=.2;
  assert.throws(()=>projectToCircuitPlan(viaZoned,catalog,{...opts,allowZones:true}),/outside review profile/);
});

test("exact documented five-pin IC supports auto, complete manual and mixed review candidates",()=>{
  const opts={allowQualifiedAuto:true,allowQualifiedManual:true,allowManual:true,allowZones:true};
  for(const i of [1,2]){
    const p=read("./fixtures/qualified-ic-"+i+".json"),before=JSON.stringify(p);
    assert.throws(()=>projectToCircuitPlan(p,catalog),/Draft-only/);
    const plan=projectToCircuitPlan(p,catalog,opts);
    assert.deepEqual(plan.qualifiedChips,p.components.filter(c=>c.lcsc==="C23654").map(c=>c.ref));
    assert.equal(plan.traces.length,i===1?15:14);
    assert.equal(plan.orderReady,false);
    assert.equal(JSON.stringify(p),before);
    for(const field of ["manufacturerPart","package","manufacturer","footprint"]){
      const b=structuredClone(catalog);b.parts.find(c=>c.lcsc==="C23654")[field]="invalid";
      assert.throws(()=>projectToCircuitPlan(p,b,opts));
    }
    const wrong=structuredClone(catalog);wrong.parts.find(c=>c.lcsc==="C23654").pinoutEvidence.pins["4"]="A";
    assert.throws(()=>projectToCircuitPlan(p,wrong,opts),/pin functions mismatch/);
    const incomplete=structuredClone(p);incomplete.nets[0].pins.pop();
    assert.throws(()=>projectToCircuitPlan(incomplete,catalog,opts),/Logical design incomplete/);
    const zoned=structuredClone(p);zoned.zones=[{id:"Z1",net:p.nets[0].name,layer:"top",clearance:.25,bounds:{xMin:-5,yMin:-5,xMax:5,yMax:5}}];
    assert.throws(()=>projectToCircuitPlan(zoned,catalog,opts),/copper zones remain blocked/);
    const routed=structuredClone(p),n=routed.nets.find(n=>n.pins.filter(p=>p.ref.startsWith("R")).length>=2);
    const [from,to]=n.pins.filter(p=>p.ref.startsWith("R"));
    routed.routes=[{id:"T1",net:n.name,layer:"top",width:.25,from,to,waypoints:[]}];
    assert.throws(()=>projectToCircuitPlan(routed,catalog,opts),/mixed routing|Manual net incomplete/);
    const icRouted=structuredClone(p),icNet=icRouted.nets.find(n=>n.pins.some(pin=>pin.ref.startsWith("U"))&&n.pins.length>=2);
    const icFrom=icNet.pins.find(pin=>pin.ref.startsWith("U")),icTo=icNet.pins.find(pin=>pin!==icFrom);
    icRouted.routes=[{id:"T1",net:icNet.name,layer:"top",width:.25,from:icFrom,to:icTo,waypoints:[]}];
    assert.throws(()=>projectToCircuitPlan(icRouted,catalog,opts),/mixed routing|Manual net incomplete/);
    // Logical graph only here; the real imported-pad fixtures independently
    // verify exact copper and DRC in manufacturing CI.
    const full=structuredClone(p);
    full.routes=full.nets.flatMap(n=>n.pins.slice(1).map(to=>({net:n.name,layer:"top",width:.2,from:n.pins[0],to,waypoints:[]}))).map((t,j)=>({id:"T"+(j+1),...t}));
    const snapshot=JSON.stringify(full),manual=projectToCircuitPlan(full,catalog,opts);
    assert.equal(manual.mixedRouting,false);
    assert.deepEqual(manual.manualProject,full);
    assert.equal(manual.orderReady,false);
    assert.equal(nativeRoutingPolicy(manual,true,{}).routingDisabled,true);
    assert.equal(JSON.stringify(full),snapshot);
    assert.throws(()=>projectToCircuitPlan(full,catalog,{...opts,allowQualifiedManual:false}),/explicit opt-in/);
    assert.throws(()=>projectToCircuitPlan(full,catalog,{...opts,allowManual:false}),/refusing to substitute/);
    const withZone={...full,zones:zoned.zones};
    const zoneBefore=JSON.stringify(withZone),zp=projectToCircuitPlan(withZone,catalog,opts);
    assert.deepEqual(zp.zones,withZone.zones);
    assert.deepEqual(zp.manualProject,{...withZone,zones:[]});
    assert.deepEqual(planMetadata(zp,"native").expectedZones,withZone.zones);
    assert.equal(zp.mixedRouting,false);
    assert.equal(zp.orderReady,false);
    assert.equal(JSON.stringify(withZone),zoneBefore);
    assert.throws(()=>projectToCircuitPlan(withZone,catalog,{...opts,allowZones:false}),/Copper zones cannot yet be exported/);
    assert.throws(()=>projectToCircuitPlan(withZone,catalog,{...opts,allowQualifiedManual:false}),/explicit opt-in/);
    const overlap={...withZone,zones:[...withZone.zones,{...withZone.zones[0],id:"Z2"}]};
    assert.throws(()=>projectToCircuitPlan(overlap,catalog,opts),/Same-layer zones overlap/);
    const partial=structuredClone(full),multi=full.nets.find(n=>n.pins.length>2);
    partial.routes.splice(partial.routes.findIndex(t=>t.net===multi.name),1);
    assert.throws(()=>projectToCircuitPlan(partial,catalog,opts),/Manual net incomplete/);
    const untouched={...full,routes:full.routes.filter(t=>t.net!==multi.name)};
    assert.throws(()=>projectToCircuitPlan(untouched,catalog,opts),/two-terminal automatic nets/);
    const mixed={...full,routes:full.routes.filter(t=>t.net!==full.nets.find(n=>n.pins.length===2).name)};
    const saved=JSON.stringify(mixed),candidate=projectToCircuitPlan(mixed,catalog,opts);
    assert.equal(candidate.mixedRouting,true);
    assert.deepEqual(candidate.manualProject,mixed);
    assert.deepEqual(nativeRoutingPolicy(candidate,true,{}),{routingDisabled:true,obstacleMode:true,twoLayerMode:false,retryReverse:false});
    assert.equal(candidate.orderReady,false);
    assert.equal(JSON.stringify(mixed),saved);
    assert.throws(()=>projectToCircuitPlan(mixed,catalog,{...opts,allowQualifiedManual:false}),/explicit opt-in/);
    const mixedZoned={...mixed,zones:zoned.zones},mz=projectToCircuitPlan(mixedZoned,catalog,opts);
    assert.equal(mz.mixedRouting,true);
    assert.deepEqual(mz.manualProject,{...mixedZoned,zones:[]});
    assert.deepEqual(planMetadata(mz,"native").expectedZones,zoned.zones);
    assert.equal(mz.orderReady,false);
    assert.throws(()=>projectToCircuitPlan({...partial,zones:zoned.zones},catalog,opts),/Manual net incomplete/);
    assert.throws(()=>projectToCircuitPlan({...untouched,zones:zoned.zones},catalog,opts),/two-terminal automatic nets/);
    const via=structuredClone(full);
    via.routes[0].waypoints=[{x:0,y:2,via:{diameter:.6,drill:.3}},{x:0,y:4,via:{diameter:.6,drill:.3}}];
    assert.deepEqual(projectToCircuitPlan(via,catalog,opts).manualProject.routes,via.routes);
    via.routes[0].waypoints[0].via.drill=.2;
    assert.throws(()=>projectToCircuitPlan(via,catalog,opts),/outside review profile/);
  }
});

test("unqualified eight-pin catalog draft cannot enter any manufacturing mode",()=>{
  const p={schemaVersion:1,name:"Eight pin draft",board:{width:40,height:30},components:[{
    ref:"U1",lcsc:"C5423",schematic:{x:0,y:0,rotation:0},pcb:{x:0,y:0,rotation:0}
  }],nets:[]};
  const before=JSON.stringify(p);
  assert.throws(()=>projectToCircuitPlan(p,catalog),/Draft-only/);
  assert.throws(()=>projectToCircuitPlan(p,catalog,{allowManual:true,allowZones:true,allowQualifiedAuto:true,allowQualifiedManual:true}),/no qualified/);
  assert.equal(JSON.stringify(p),before);
});

test("native manufacturing refuses to silently omit silkscreen on two generic boards",()=>{
  for(const id of ["native-resistors","native-rc"]){
    const p=read("../projects/"+id+"/native.json");
    p.silkscreen=[{id:"S1",layer:"top",width:.15,from:{x:-1,y:3},to:{x:1,y:3}}];
    assert.throws(()=>projectToCircuitPlan(p,catalog),/Silkscreen manufacturing export unsupported/);
  }
});
