import {appendShapedCircuitBlock,replaceShapedCircuitBlock,addSelectedShapedRoute,moveShapedComponent,addShapedComponent,shapedLogicalPinView,disconnectShapedPin,removeShapedComponent,removeShapedRoute,editShapedRoute,recordShapedHistory,stepShapedHistory,renameShapedNet} from "../../site/shaped-circuit-block.js";
import {buildRoundThtReviewBoard} from "../../site/round-tht-board.js";
import {appendFootprintReferences,encodeFootprintLibrary,decodeFootprintLibrary} from "../../site/shaped-footprint-library.js";
import {auditCircuitTopology} from "../../site/shaped-topology-contract.js";
export function exerciseCircuitBlock(doc,contract,assert){
  const copy=v=>JSON.parse(JSON.stringify(v));
  const empty={...copy(doc),components:[],nets:[],routes:[]};
  const first={components:doc.components,nets:[],routes:[]};
  const second={components:[],nets:doc.nets,routes:[]};
  const third={components:[],nets:[],routes:doc.routes};
  const raw=JSON.stringify(doc),blank=JSON.stringify(empty);
  const placed=doc.components.reduce((draft,c)=>addShapedComponent(draft,c.ref,c.reference,c.pcb),empty);
  assert.deepEqual(placed,appendShapedCircuitBlock(empty,first));
  assert.equal(JSON.stringify(empty),blank);
  const probe=doc.components[0],before=JSON.stringify(placed);
  const refs=doc.components.map(c=>c.reference),library=appendFootprintReferences([],refs);
  assert.deepEqual(library,[...new Map(refs.map(ref=>[JSON.stringify(ref),ref])).values()]);
  assert.deepEqual(appendFootprintReferences(library,[refs[0]]),library);
  assert.throws(()=>appendFootprintReferences(library,[refs[0],{}]));
  assert.throws(()=>appendFootprintReferences([],Array(65).fill(refs[0])));
  assert.throws(()=>appendFootprintReferences([],[]));
  assert.throws(()=>appendFootprintReferences([], [{...refs[0],pads:[]}]));
  const libPlaced=doc.components.reduce((draft,c)=>addShapedComponent(draft,c.ref,library.find(ref=>JSON.stringify(ref)===JSON.stringify(c.reference)),c.pcb),empty);
  assert.deepEqual(libPlaced,placed);
  const snapshot=encodeFootprintLibrary(library);
  assert.deepEqual(decodeFootprintLibrary(snapshot),library);
  const restored=decodeFootprintLibrary(snapshot);
  restored[0].pads[0].x=99;
  assert.deepEqual(decodeFootprintLibrary(snapshot),library);
  for(const bad of [null,"{"," ".repeat(2000001),JSON.stringify({...JSON.parse(snapshot),version:2}),
    JSON.stringify({...JSON.parse(snapshot),extra:true}),JSON.stringify({...JSON.parse(snapshot),references:[]}),
    JSON.stringify({...JSON.parse(snapshot),references:[library[0],{}]})]){
    assert.throws(()=>decodeFootprintLibrary(bad));
    assert.deepEqual(decodeFootprintLibrary(snapshot),library);
  }
  assert.throws(()=>encodeFootprintLibrary([]));
  assert.throws(()=>encodeFootprintLibrary([{}]));
  library[0].pads[0].x=99;
  assert.equal(JSON.stringify(doc),raw);
  for(const [ref,reference,pcb] of [
    [probe.ref,probe.reference,probe.pcb],
    ["X99",{...probe.reference,format:"unknown"},probe.pcb],
    ["X99",probe.reference,{...probe.pcb,x:100}],
    ["X99",probe.reference,{...probe.pcb,rotation:45}],
    ["X99",probe.reference,{...probe.pcb,side:"bottom"}],
    ["X99",null,probe.pcb]
  ]){
    assert.throws(()=>addShapedComponent(placed,ref,reference,pcb));
    assert.equal(JSON.stringify(placed),before);
  }
  const lone=addShapedComponent(empty,probe.ref,probe.reference,probe.pcb);
  lone.components[0].reference.pads[0].x=99;
  assert.equal(JSON.stringify(doc),raw);
  const connected=appendShapedCircuitBlock(placed,second);
  assert.deepEqual(placed.nets,[]);
  assert.deepEqual(connected.routes,[]);
  assert.equal(auditCircuitTopology(connected,contract).allMatch,true);
  const logical=shapedLogicalPinView(connected);
  assert.deepEqual(logical.map(c=>c.ref),doc.components.map(c=>c.ref));
  assert.equal(logical.flatMap(c=>c.pins).length,doc.components.reduce((n,c)=>n+c.reference.pads.length,0));
  for(const p of logical.flatMap(c=>c.pins))
    assert.equal(p.net,doc.nets.find(n=>n.pins.some(q=>q.ref===p.ref&&q.pin===p.pin))?.name??null);
  const pin=doc.routes[0].from,old=JSON.stringify(connected);
  const disconnected=disconnectShapedPin(connected,pin);
  assert.equal(shapedLogicalPinView(disconnected).flatMap(c=>c.pins).find(p=>p.ref===pin.ref&&p.pin===pin.pin).net,null);
  assert.deepEqual(disconnected.components,connected.components);
  assert.deepEqual(disconnected.routes,[]);
  assert.throws(()=>disconnectShapedPin(disconnected,pin));
  assert.throws(()=>disconnectShapedPin(doc,pin));
  assert.equal(JSON.stringify(connected),old);
  assert.equal(JSON.stringify(doc),raw);
  const target=connected.components[0],beforeMove=JSON.stringify(connected);
  const changedPcb={x:8,y:8,rotation:(target.pcb.rotation+90)%360};
  const moved=moveShapedComponent(connected,target.ref,changedPcb);
  assert.deepEqual(moved.components[0].pcb,changedPcb);
  assert.deepEqual(moved.components.slice(1),connected.components.slice(1));
  assert.deepEqual(moved.nets,connected.nets);
  assert.deepEqual(moved.routes,[]);
  assert.equal(auditCircuitTopology(moved,contract).allMatch,true);
  assert.deepEqual(moveShapedComponent(moved,target.ref,target.pcb),connected);
  for(const bad of [{...changedPcb,x:100},{...changedPcb,y:NaN},{...changedPcb,rotation:45},{...changedPcb,side:"bottom"}]){
    assert.throws(()=>moveShapedComponent(connected,target.ref,bad));
    assert.equal(JSON.stringify(connected),beforeMove);
  }
  assert.throws(()=>moveShapedComponent(connected,"MISSING",changedPcb));
  assert.throws(()=>moveShapedComponent(doc,target.ref,changedPcb));
  assert.equal(JSON.stringify(doc),raw);
  moved.components[0].pcb.x=99;
  assert.equal(JSON.stringify(connected),beforeMove);
  const firstRoute=doc.routes[0], {net,from,to,...routeRequest}=firstRoute;
  const authored=addSelectedShapedRoute(connected,from,to,routeRequest);
  assert.deepEqual(authored.routes,[firstRoute]);
  assert.deepEqual(authored.nets,connected.nets);
  assert.deepEqual(connected.routes,[]);
  assert.deepEqual(appendShapedCircuitBlock(authored,{components:[],nets:[],routes:doc.routes.slice(1)}),doc);
  assert.throws(()=>addSelectedShapedRoute(authored,to,from,{...routeRequest,id:"DUPLICATE"}));
  for(const request of [{...routeRequest,width:0},{...routeRequest,layer:"invalid"},{...routeRequest,waypoints:[{x:200,y:0}]},{...routeRequest,net:"OTHER"}]){
    assert.throws(()=>addSelectedShapedRoute(connected,from,to,request));
    assert.deepEqual(connected.routes,[]);
  }
  assert.throws(()=>addSelectedShapedRoute(connected,from,from,routeRequest));
  assert.throws(()=>addSelectedShapedRoute(connected,from,{ref:"MISSING",pin:"1"},routeRequest));
  assert.throws(()=>addSelectedShapedRoute(connected,from,doc.nets.find(n=>n.name!==net).pins[0],routeRequest));
  const routed=appendShapedCircuitBlock(connected,third);
  const oldNet=routed.nets[0].name,newNet="NET_RENAME_TEST",oldRaw=JSON.stringify(routed);
  const renamed=renameShapedNet(routed,oldNet,newNet);
  assert.deepEqual(renamed.components,routed.components);
  assert.deepEqual(renamed.nets,routed.nets.map(n=>n.name===oldNet?{...n,name:newNet}:n));
  assert.deepEqual(renamed.routes,routed.routes.map(r=>r.net===oldNet?{...r,net:newNet}:r));
  assert.equal(auditCircuitTopology(renamed,contract).allMatch,true);
  assert.deepEqual(buildRoundThtReviewBoard(renamed,{allowFourLayer:true,allowVias:true,editingOnly:true,allowShapedPlated:true,includePreview:true}).preview.ratlines,[]);
  assert.deepEqual(renameShapedNet(renamed,newNet,oldNet),routed);
  for(const invalid of [oldNet,routed.nets[1].name,"","BAD-NET",null,"X".repeat(33)])
    assert.throws(()=>renameShapedNet(routed,oldNet,invalid));
  assert.throws(()=>renameShapedNet(routed,"MISSING",newNet));
  assert.equal(JSON.stringify(routed),oldRaw);
  renamed.nets[0].pins[0].pin="999";
  assert.equal(JSON.stringify(routed),oldRaw);
  assert.deepEqual(routed,doc);
  assert.deepEqual(buildRoundThtReviewBoard(routed,{allowFourLayer:true,allowVias:true,editingOnly:true,allowShapedPlated:true,includePreview:true}).preview.ratlines,[]);
  assert.deepEqual(appendShapedCircuitBlock(empty,{...first,nets:doc.nets,routes:doc.routes}),doc);
  assert.equal(JSON.stringify(empty),blank);
  assert.equal(JSON.stringify(doc),raw);
  const saved=JSON.stringify(connected);
  for(const bad of [
    {components:[],nets:[],routes:[]},
    {...first,extra:true},
    {components:[doc.components[0]],nets:[],routes:[]},
    {components:[],nets:[doc.nets[0]],routes:[]},
    {components:[],nets:[{name:"BAD",pins:[doc.nets[0].pins[0]]}],routes:[]},
    {components:[],nets:[{name:"BAD",pins:[{ref:"UNKNOWN",pin:"1"}]}],routes:[]},
    {components:[{...doc.components[0],ref:"X9",pcb:{x:100,y:0,rotation:0}}],nets:[],routes:[]},
    {components:[],nets:[],routes:[{...doc.routes[0],from:{ref:"UNKNOWN",pin:"1"}}]},
  ]){assert.throws(()=>appendShapedCircuitBlock(connected,bad));assert.equal(JSON.stringify(connected),saved);}
  assert.throws(()=>appendShapedCircuitBlock(routed,third));
  const isolated=appendShapedCircuitBlock(empty,first);
  isolated.components[0].pcb.x=99;
  assert.equal(JSON.stringify(doc),raw);
  const none=()=>({components:[],nets:[],routes:[]});
  const removeAll={components:doc.components.map(c=>c.ref),nets:doc.nets.map(n=>n.name),routes:doc.routes.map(r=>r.id)};
  const wiped=replaceShapedCircuitBlock(routed,{remove:removeAll,add:none()});
  assert.deepEqual(wiped,empty);
  const rebuilt=replaceShapedCircuitBlock(routed,{remove:removeAll,add:{components:doc.components,nets:doc.nets,routes:doc.routes}});
  assert.deepEqual(rebuilt,doc);
  const last=doc.routes.at(-1);
  const cut=replaceShapedCircuitBlock(routed,{remove:{...none(),routes:[last.id]},add:none()});
  assert.deepEqual(cut.routes,doc.routes.slice(0,-1));
  assert.deepEqual(cut.nets,doc.nets);
  assert.equal(auditCircuitTopology(cut,contract).allMatch,true);
  assert.deepEqual(replaceShapedCircuitBlock(cut,{remove:none(),add:{...none(),routes:[last]}}),doc);
  const original=JSON.stringify(routed);
  assert.deepEqual(removeShapedComponent(addShapedComponent(empty,probe.ref,probe.reference,probe.pcb),probe.ref),empty);
  assert.throws(()=>removeShapedComponent(routed,probe.ref));
  assert.throws(()=>removeShapedComponent(routed,"MISSING"));
  assert.deepEqual(removeShapedRoute(routed,last.id),cut);
  assert.throws(()=>removeShapedRoute(routed,"MISSING"));
  const edited=editShapedRoute(routed,last.id,{width:.23,waypoints:last.waypoints});
  assert.deepEqual(edited.routes,[...doc.routes.slice(0,-1),{...last,width:.23}]);
  assert.deepEqual(edited.nets,doc.nets);
  assert.deepEqual(edited.components,doc.components);
  assert.deepEqual(editShapedRoute(edited,last.id,{width:last.width,waypoints:last.waypoints}),doc);
  for(const request of [{width:0,waypoints:last.waypoints},{width:.23,waypoints:[{x:200,y:0}]},{width:.23,waypoints:last.waypoints,net:"OTHER"}]){
    assert.throws(()=>editShapedRoute(routed,last.id,request));
    assert.equal(JSON.stringify(routed),original);
  }
  assert.throws(()=>editShapedRoute(routed,"MISSING",{width:.23,waypoints:[]}));
  // The same history functions used by the browser preserve whole accepted board snapshots.
  const firstSnapshot=JSON.stringify(routed),secondSnapshot=JSON.stringify(edited),thirdSnapshot=JSON.stringify(cut);
  const h0=recordShapedHistory(null,firstSnapshot),h1=recordShapedHistory(h0,secondSnapshot);
  const h2=recordShapedHistory(h1,thirdSnapshot),back=stepShapedHistory(h2,-1);
  assert.deepEqual(JSON.parse(back.entries[back.index]),edited);
  assert.deepEqual(JSON.parse(stepShapedHistory(back,-1).entries[0]),routed);
  assert.deepEqual(stepShapedHistory(back,1),h2);
  assert.equal(stepShapedHistory(h2,1),null);
  assert.equal(stepShapedHistory(h0,-1),null);
  assert.equal(recordShapedHistory(back,secondSnapshot),back);
  const fork=recordShapedHistory(back,JSON.stringify(empty));
  assert.equal(stepShapedHistory(fork,1),null);
  assert.equal(h2.entries[2],thirdSnapshot);
  assert.deepEqual(recordShapedHistory(h2,firstSnapshot,true),h0);
  let boundedHistory=h0;
  for(let i=0;i<25;i++)boundedHistory=recordShapedHistory(boundedHistory,String(i));
  assert.equal(boundedHistory.entries.length,21);
  assert.equal(boundedHistory.entries[0],"4");
  assert.equal(boundedHistory.index,20);
  assert.throws(()=>recordShapedHistory(h0,""));
  assert.throws(()=>recordShapedHistory(h0,"x".repeat(2000001)));
  edited.routes[0].width=5;
  assert.equal(JSON.stringify(routed),original);
  for(const request of [
    {remove:none(),add:none()},
    {remove:{...none(),components:[doc.components[0].ref]},add:none()},
    {remove:{...none(),nets:[doc.routes[0].net]},add:none()},
    {remove:{...none(),routes:["UNKNOWN"]},add:none()},
    {remove:{...none(),routes:[last.id,last.id]},add:none()},
    {remove:{...none(),routes:[last.id]},add:{...none(),routes:[{...last,width:0}]}},
    {remove:none(),add:{...none(),components:[doc.components[0]]}},
    {remove:removeAll,add:{...none(),routes:doc.routes}}
  ]){assert.throws(()=>replaceShapedCircuitBlock(routed,request));assert.equal(JSON.stringify(routed),original);}
  rebuilt.components[0].pcb.x=99;
  assert.equal(JSON.stringify(routed),original);
  return replaceShapedCircuitBlock(cut,{remove:none(),add:{...none(),routes:[last]}});
}
