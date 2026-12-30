import {appendShapedCircuitBlock} from "../../site/shaped-circuit-block.js";
import {buildRoundThtReviewBoard} from "../../site/round-tht-board.js";
import {auditCircuitTopology} from "../../site/shaped-topology-contract.js";
export function exerciseCircuitBlock(doc,contract,assert){
  const copy=v=>JSON.parse(JSON.stringify(v));
  const empty={...copy(doc),components:[],nets:[],routes:[]};
  const first={components:doc.components,nets:[],routes:[]};
  const second={components:[],nets:doc.nets,routes:[]};
  const third={components:[],nets:[],routes:doc.routes};
  const raw=JSON.stringify(doc),blank=JSON.stringify(empty);
  const placed=appendShapedCircuitBlock(empty,first);
  const connected=appendShapedCircuitBlock(placed,second);
  assert.deepEqual(placed.nets,[]);
  assert.deepEqual(connected.routes,[]);
  assert.equal(auditCircuitTopology(connected,contract).allMatch,true);
  const routed=appendShapedCircuitBlock(connected,third);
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
  return routed;
}
