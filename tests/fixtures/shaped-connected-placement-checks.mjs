// Shared regression: rebuild the actual IC placement and logical bindings in a
// two- or four-layer functional fixture, then restore its explicit test copper.
import {removeReviewComponent} from "../../site/round-tht-edit.js";
import {placeConnectedReviewComponent} from "../../site/shaped-connected-component.js";
import {auditCircuitTopology} from "../../site/shaped-topology-contract.js";
export function exerciseConnectedPlacement(doc,contract,assert){
  const before=JSON.stringify(doc),ic=doc.components.find(c=>c.ref==="U1");
  const draft=removeReviewComponent(doc,"U1",true),snapshot=JSON.stringify(draft);
  const bindings=doc.nets.flatMap(n=>n.pins.filter(p=>p.ref==="U1").map(p=>({pin:p.pin,net:n.name})));
  const request={ref:ic.ref,reference:ic.reference,...ic.pcb,bindings};
  const placed=placeConnectedReviewComponent(draft,request);
  assert.deepEqual(placed.components.at(-1),ic);
  assert.deepEqual(placed.routes,draft.routes);
  assert.equal(auditCircuitTopology(placed,contract).allMatch,true);
  assert.equal(JSON.stringify(draft),snapshot);
  assert.equal(JSON.stringify(doc),before);
  for(const invalid of [
    {...request,ref:draft.components[0].ref},
    {...request,rotation:45},
    {...request,x:100},
    {...request,bindings:[]},
    {...request,bindings:[...bindings,bindings[0]]},
    {...request,bindings:[...bindings,{pin:"99",net:bindings[0].net}]},
    {...request,bindings:[...bindings.slice(0,-1),{...bindings.at(-1),net:"UNKNOWN"}]},
    {...request,bindings:[{...bindings[0],unexpected:true}]},
  ])assert.throws(()=>placeConnectedReviewComponent(draft,invalid));
  assert.equal(JSON.stringify(draft),snapshot);
  assert.equal(JSON.stringify(doc),before);
  return {...placed,routes:structuredClone(doc.routes)};
}
