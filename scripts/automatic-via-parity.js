// Audit the final automatic through-vias against the serialized KiCad board.
// The input is post-repair Circuit JSON, not the PCB or drill file.
export function auditAutomaticViaParity(json,pcbText,viaBlocks){
  const of=type=>json.filter(e=>e.type===type);
  if(of("pcb_plated_hole").length||of("pcb_hole").length)
    throw Error("Automatic via parity: non-via holes unsupported");
  const traces=of("pcb_trace"),vias=of("pcb_via"),sourceTraces=of("source_trace"),nets=of("source_net");
  const fail=reason=>{throw Error("Automatic via parity: "+reason)};
  const one=(items,label)=>items.length===1?items[0]:fail(label);
  const finite=(...v)=>v.every(Number.isFinite);
  const same=(a,b)=>finite(a.x,a.y,b.x,b.y)&&Math.hypot(a.x-b.x,a.y-b.y)<1e-7;
  const q=v=>{if(!Number.isFinite(v))fail("non-finite geometry");return Math.round(v*1e5)||0};
  const sig=(x,y,size,drill,net)=>{
    if(!finite(x,y,size,drill)||!(size>drill&&drill>0)||!Number.isInteger(net)||net<=0)fail("invalid geometry or net");
    return [q(x),q(y),q(size),q(drill),net].join("|");
  };
  const netIds=new Map();
  for(const m of pcbText.matchAll(/\(net\s+(\d+)\s+"([^"]*)"\s*\)/g)){
    const id=Number(m[1]),name=m[2];
    if(netIds.has(name)&&netIds.get(name)!==id)fail("ambiguous net name");
    netIds.set(name,id);
  }
  if(traces.some(t=>!Array.isArray(t.route)))fail("missing trace route");
  const used=new Set(),ids=new Set(),expected=[],drills=[];
  for(const v of vias){
    if(typeof v.pcb_via_id!=="string"||!v.pcb_via_id||ids.has(v.pcb_via_id))fail("missing or duplicate via ID");
    ids.add(v.pcb_via_id);
    if(v.layers?.length!==2||!v.layers.includes("top")||!v.layers.includes("bottom"))fail("not a through-via");
    const t=one(traces.filter(t=>t.pcb_trace_id===v.pcb_trace_id),"via trace identity");
    const i=one(t.route.flatMap((p,i)=>p.route_type==="via"&&same(p,v)?[i]:[]),"via route identity");
    const key=t.pcb_trace_id+":"+i;
    if(used.has(key))fail("duplicate route via");
    used.add(key);
    const p=t.route[i];
    if([p.from_layer,p.to_layer].sort().join("|")!=="bottom|top")fail("invalid layer transition");
    for(const [a,b] of [[p.via_diameter,v.outer_diameter],[p.via_hole_diameter,v.hole_diameter]])
      if(a!==undefined&&(!Number.isFinite(a)||Math.abs(a-b)>1e-7))fail("route via dimension mismatch");
    const st=one(sourceTraces.filter(s=>s.source_trace_id===t.source_trace_id),"source trace identity");
    if(st.connected_source_net_ids?.length!==1)fail("ambiguous source net");
    const n=one(nets.filter(n=>n.source_net_id===st.connected_source_net_ids[0]),"source net identity");
    if(typeof n.name!=="string"||!n.name)fail("missing net name");
    expected.push(sig(100+v.x,100-v.y,v.outer_diameter,v.hole_diameter,netIds.get("/"+n.name)));
    drills.push({x:v.x,y:v.y,drill:v.hole_diameter});
  }
  if(used.size!==traces.reduce((n,t)=>n+t.route.filter(p=>p.route_type==="via").length,0))fail("unmatched route via");
  const field=(b,re)=>one([...b.matchAll(re)],"missing or duplicate serialized via field");
  const actual=viaBlocks.map(b=>{
    if(/^\(via\s+(blind|micro)\b/.test(b))fail("not a serialized through-via");
    const layers=field(b,/\(layers\s+([^()]+)\)/g)[1].trim().split(/\s+/).map(s=>s.replace(/^"|"$/g,"")).sort();
    if(layers.join("|")!=="B.Cu|F.Cu")fail("wrong serialized layers");
    const at=field(b,/\(at\s+([^\s()]+)\s+([^\s()]+)\s*\)/g);
    const size=field(b,/\(size\s+([^\s()]+)\s*\)/g)[1],drill=field(b,/\(drill\s+([^\s()]+)\s*\)/g)[1],net=field(b,/\(net\s+(\d+)\s*\)/g)[1];
    return sig(Number(at[1]),Number(at[2]),Number(size),Number(drill),Number(net));
  });
  expected.sort();actual.sort();
  if(expected.length!==actual.length||expected.some((v,i)=>v!==actual[i]))fail("serialized via multiset mismatch");
  return {vias:expected.length,expectedViaDrills:drills,coordinateResolutionMm:.00001,physicalDrcVerified:false,orderReady:false};
}
