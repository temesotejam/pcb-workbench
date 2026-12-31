// Compare full numbered-pad inventory and exact named logical nets.
// No geometric/physical-continuity or electrical-function claim.
export function comparePadNetModels(design,board){
  const fail=message=>{throw Error("Schematic/PCB parity: "+message);};
  function index(model){
    if(model?.format!=="pcbwb-detached-round-tht-board"||![1,2].includes(model.version)||
      !Array.isArray(model.components)||!Array.isArray(model.nets))fail("invalid model");
    const refs=new Map(),nets=new Map(),assigned=new Set();
    for(const c of model.components){
      if(typeof c.ref!=="string"||!c.ref||refs.has(c.ref)||!Array.isArray(c.reference?.pads)||!c.reference.pads.length)
        fail("invalid or duplicate component");
      const pins=new Set();
      for(const p of c.reference.pads){
        if(typeof p.pin!=="string"||!p.pin||pins.has(p.pin))fail("invalid or duplicate pad");
        pins.add(p.pin);
      }
      refs.set(c.ref,[...pins].sort());
    }
    if(!refs.size)fail("empty component inventory");
    for(const n of model.nets){
      if(typeof n.name!=="string"||!n.name||nets.has(n.name)||!Array.isArray(n.pins)||!n.pins.length)
        fail("invalid or duplicate net");
      const pins=[];
      for(const p of n.pins){
        if(!refs.get(p.ref)?.includes(p.pin))fail("unknown net endpoint");
        const key=JSON.stringify([p.ref,p.pin]);
        if(assigned.has(key))fail("repeated net endpoint");
        assigned.add(key);pins.push(key);
      }
      nets.set(n.name,pins.sort());
    }
    return {refs,nets,assigned};
  }
  const a=index(design),b=index(board);
  const equal=(x,y)=>x.size===y.size&&[...x].every(([k,v])=>JSON.stringify(v)===JSON.stringify(y.get(k)));
  if(design.version!==board.version||!equal(a.refs,b.refs))fail("component/pad inventory mismatch");
  if(!equal(a.nets,b.nets))fail("named net assignment mismatch");
  const pads=[...a.refs.values()].reduce((n,p)=>n+p.length,0);
  return {components:a.refs.size,pads,namedNets:a.nets.size,connectedPins:a.assigned.size,openPins:pads-a.assigned.size};
}
