// Explicit independent logical connectivity contract for a detached board.
// A matching partition is not ERC, physical continuity, simulation or approval.
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const refName=v=>typeof v==="string"&&/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(v);
const pinName=v=>typeof v==="string"&&/^[1-9][0-9]?$/.test(v);
const fail=m=>{throw Error("Circuit topology contract: "+m);};
const endpoint=p=>exact(p,"pin,ref")&&refName(p.ref)&&pinName(p.pin);
const key=p=>p.ref+":"+p.pin;
const signature=xs=>JSON.stringify([...xs].sort());
export function auditCircuitTopology(model,contract){
  if(model?.format!=="pcbwb-detached-round-tht-board"||![1,2].includes(model.version)||
    !Array.isArray(model.components)||!model.components.length||model.components.length>64||
    !Array.isArray(model.nets)||model.nets.length>128||
    !exact(contract,"format,groups,unconnected,version")||contract.format!=="pcbwb-circuit-topology-contract"||
    contract.version!==1||!Array.isArray(contract.groups)||contract.groups.length>128||
    !Array.isArray(contract.unconnected)||contract.unconnected.length>4096)fail("invalid inputs");
  const inventory=new Set(),refs=new Set();
  for(const c of model.components){
    const pads=c?.reference?.pads;
    if(!refName(c?.ref)||refs.has(c.ref)||!Array.isArray(pads)||!pads.length||pads.length>64)fail("invalid component inventory");
    refs.add(c.ref);
    for(const p of pads){
      const k=c.ref+":"+p?.pin;
      if(!pinName(p?.pin)||inventory.has(k))fail("duplicate or invalid pad");
      inventory.add(k);
    }
  }
  const assign=(p,seen)=>{
    if(!endpoint(p)||!inventory.has(key(p))||seen.has(key(p)))fail("unknown, invalid or repeated endpoint");
    const k=key(p);seen.add(k);return k;
  };
  const expectedSeen=new Set();
  const expected=contract.groups.map(g=>{
    if(!Array.isArray(g)||g.length<2||g.length>256)fail("invalid expected group");
    return signature(g.map(p=>assign(p,expectedSeen)));
  });
  const unconnected=contract.unconnected.map(p=>assign(p,expectedSeen));
  if(expectedSeen.size!==inventory.size)fail("contract must account for every pad explicitly");
  const actualSeen=new Set(),netNames=new Set();
  const actual=model.nets.map(n=>{
    if(!refName(n?.name)||netNames.has(n.name)||!Array.isArray(n.pins)||!n.pins.length||n.pins.length>256)fail("invalid actual net");
    netNames.add(n.name);
    return {name:n.name,pins:signature(n.pins.map(p=>assign(p,actualSeen)))};
  });
  const actualGroups=new Set(actual.map(n=>n.pins)),expectedGroups=new Set(expected);
  const missingGroups=expected.filter(s=>!actualGroups.has(s)).map(s=>JSON.parse(s));
  const unexpectedGroups=actual.filter(n=>!expectedGroups.has(n.pins)).map(n=>({name:n.name,pins:JSON.parse(n.pins)}));
  const connectedExpectedOpen=unconnected.filter(k=>actualSeen.has(k)).sort();
  return {format:"pcbwb-circuit-topology-diagnostic",version:1,allMatch:!missingGroups.length&&!unexpectedGroups.length&&!connectedExpectedOpen.length,
    coveredPads:inventory.size,expectedGroups:expected.length,actualGroups:actual.length,missingGroups,unexpectedGroups,connectedExpectedOpen,
    scope:"explicit-complete-logical-pin-partition",ercPassed:false,electricalFunctionVerified:false,orderReady:false};
}
