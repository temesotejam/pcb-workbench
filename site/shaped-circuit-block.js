// Add an explicit circuit block to a detached editable board, in one transaction.
// No implicit nets, copper, component replacement, or manufacturing approval.
import {buildRoundThtReviewBoard} from "./round-tht-board.js";
import {documentedShapedPinTypes} from "./shaped-pin-connections.js";
import {disconnectReviewPin,removeReviewComponent,removeReviewRoute} from "./round-tht-edit.js";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const options={allowFourLayer:true,allowVias:true,editingOnly:true,allowShapedPlated:true};
export function appendShapedCircuitBlock(doc,request){
  buildRoundThtReviewBoard(doc,options);
  if(!exact(request,"components,nets,routes")||
     !["components","nets","routes"].every(k=>Array.isArray(request[k]))||
     !["components","nets","routes"].some(k=>request[k].length)||
     doc.components.length+request.components.length>64||
     doc.nets.length+request.nets.length>128||
     doc.routes.length+request.routes.length>256)
    throw Error("Invalid or oversized circuit block");
  // The shared validator rejects duplicate references/net names/route IDs,
  // repeated or unknown endpoints, out-of-bounds pads and invalid layer paths.
  const candidate={...doc,components:[...doc.components,...request.components],
    nets:[...doc.nets,...request.nets],routes:[...doc.routes,...request.routes]};
  buildRoundThtReviewBoard(candidate,options);
  return structuredClone(candidate);
}

// Explicit atomic replacement, including pure deletion. No cascading removal,
// implicit net merge or validation of a half-completed intermediate snapshot.
export function replaceShapedCircuitBlock(doc,request){
  buildRoundThtReviewBoard(doc,options);
  if(!exact(request,"add,remove")||!exact(request.remove,"components,nets,routes")||
     !exact(request.add,"components,nets,routes"))throw Error("Invalid replacement block");
  const keys=["components","nets","routes"], identity={components:"ref",nets:"name",routes:"id"};
  const candidate={...doc};
  let count=0;
  for(const k of keys){
    const remove=request.remove[k],add=request.add[k];
    if(!Array.isArray(remove)||!Array.isArray(add)||remove.length>doc[k].length||
       !remove.every(id=>typeof id==="string")||new Set(remove).size!==remove.length)
      throw Error("Invalid removal list: "+k);
    const existing=new Set(doc[k].map(x=>x[identity[k]]));
    if(remove.some(id=>!existing.has(id)))throw Error("Unknown removal identity: "+k);
    const removed=new Set(remove);
    candidate[k]=[...doc[k].filter(x=>!removed.has(x[identity[k]])),...add];
    count+=remove.length+add.length;
  }
  if(!count||candidate.components.length>64||candidate.nets.length>128||candidate.routes.length>256)
    throw Error("Empty or oversized replacement block");
  // Final validation rejects any remaining references to removed identities.
  // Same-identity replacement is explicit and allowed, but never inferred.
  buildRoundThtReviewBoard(candidate,options);
  return structuredClone(candidate);
}

// Manual route authoring from selected pad identities. The net is derived
// from the current snapshot, not from an independently entered name.
export function addSelectedShapedRoute(doc,from,to,request){
  const endpoint=p=>exact(p,"pin,ref")&&typeof p.ref==="string"&&typeof p.pin==="string";
  const same=(a,b)=>a.ref===b.ref&&a.pin===b.pin;
  if(!endpoint(from)||!endpoint(to)||same(from,to)||!exact(request,"id,layer,waypoints,width"))
    throw Error("Invalid selected route");
  const net=doc.nets.find(n=>[from,to].every(p=>n.pins.some(q=>same(p,q))));
  if(!net)throw Error("Select two pads on the same logical net");
  if(doc.routes.some(r=>r.layer===request.layer&&((same(r.from,from)&&same(r.to,to))||(same(r.from,to)&&same(r.to,from)))))
    throw Error("A route between these pads already exists on this start layer");
  return appendShapedCircuitBlock(doc,{components:[],nets:[],routes:[{
    id:request.id,net:net.name,from,to,layer:request.layer,width:request.width,waypoints:request.waypoints
  }]});
}

// Reposition an existing component without changing logical identities.
// Existing copper is deliberately not stretched or deleted implicitly.
export function moveShapedComponent(doc,ref,pcb){
  buildRoundThtReviewBoard(doc,options);
  if(typeof ref!=="string"||!doc.components.some(c=>c.ref===ref)||!exact(pcb,"rotation,x,y"))
    throw Error("Invalid component placement");
  if(doc.routes.some(r=>r.from.ref===ref||r.to.ref===ref))
    throw Error("Remove incident routes explicitly before moving a component");
  const candidate={...doc,components:doc.components.map(c=>c.ref===ref?{...c,pcb}:c)};
  buildRoundThtReviewBoard(candidate,options);
  return structuredClone(candidate);
}

 // Explicit new component from a standalone footprint reference, not a catalog claim.
export function addShapedComponent(doc,ref,reference,pcb){
  if(typeof ref!=="string"||!exact(pcb,"rotation,x,y")||
     !reference||!["pcbwb-exact-footprint-reference","pcbwb-round-tht-reference","pcbwb-shaped-tht-reference"].includes(reference.format))
    throw Error("Invalid component or standalone reference");
  return appendShapedCircuitBlock(doc,{components:[{ref,reference,pcb}],nets:[],routes:[]});
}

// Logical pin-label view: one projection of the accepted board, independent of PCB positions.
// Physical pin numbers are not inferred electrical functions or symbol definitions.
export function shapedLogicalPinView(doc){
  const owners=new Map();
  for(const n of doc.nets)for(const p of n.pins)owners.set(p.ref+":"+p.pin,n.name);
  return doc.components.map(c=>({ref:c.ref,part:c.reference.manufacturerPart,
    pins:c.reference.pads.map(p=>({ref:c.ref,pin:p.pin,net:owners.get(c.ref+":"+p.pin)??null}))}));
}
// Never remove copper implicitly. Validate the full result before accepting.
export function disconnectShapedPin(doc,p){
  buildRoundThtReviewBoard(doc,options);
  if(!exact(p,"pin,ref"))throw Error("Invalid selected pin");
  const next=disconnectReviewPin(doc,p);
  buildRoundThtReviewBoard(next,options);
  return next;
}

// Explicit non-cascading object edits. Retain the shared board validation gate.
export function removeShapedComponent(doc,ref){
  buildRoundThtReviewBoard(doc,options);
  const next=removeReviewComponent(doc,ref);
  buildRoundThtReviewBoard(next,options);
  return next;
}
export function removeShapedRoute(doc,id){
  buildRoundThtReviewBoard(doc,options);
  const next=removeReviewRoute(doc,id);
  buildRoundThtReviewBoard(next,options);
  return next;
}
// Preserve route identity, layer, endpoints, order and net; edit only width and intermediate points.
export function editShapedRoute(doc,id,request){
  buildRoundThtReviewBoard(doc,options);
  if(!exact(request,"waypoints,width")||!doc.routes.some(r=>r.id===id))
    throw Error("Invalid route edit");
  const candidate={...doc,routes:doc.routes.map(r=>r.id===id?{...r,width:request.width,waypoints:request.waypoints}:r)};
  buildRoundThtReviewBoard(candidate,options);
  return structuredClone(candidate);
}

// Bounded session-only history of already accepted serialized board snapshots.
// Each entry is immutable text; navigation does not modify the source history.
export function recordShapedHistory(history,raw,reset=false){
  if(typeof raw!=="string"||!raw.length||raw.length>2000000)throw Error("Invalid history snapshot");
  if(reset||!history)return {entries:[raw],index:0};
  if(history.entries[history.index]===raw)return history;
  const entries=[...history.entries.slice(0,history.index+1),raw].slice(-21);
  return {entries,index:entries.length-1};
}
export function stepShapedHistory(history,delta){
  if(!history||!(delta===-1||delta===1))return null;
  const index=history.index+delta;
  if(index<0||index>=history.entries.length)return null;
  return {entries:history.entries,index};
}

 // Rename one explicit logical net, including every physical route referencing it.
 // No merge, net membership change, or geometry mutation is allowed.
export function renameShapedNet(doc,oldName,newName){
  buildRoundThtReviewBoard(doc,options);
  if(typeof oldName!=="string"||typeof newName!=="string"||oldName===newName||
     !doc.nets.some(n=>n.name===oldName)||doc.nets.some(n=>n.name===newName))
    throw Error("Invalid or duplicate net name");
  const candidate={...doc,nets:doc.nets.map(n=>n.name===oldName?{...n,name:newName}:n),
    routes:doc.routes.map(r=>r.net===oldName?{...r,net:newName}:r)};
  buildRoundThtReviewBoard(candidate,options);
  return structuredClone(candidate);
}

// User-declared informational pin map; never changes connectivity or authorizes ERC.
export function parseShapedSymbolMaps(value){
  const exact=(x,keys)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).sort().join(",")===keys;
  const label=(x,max)=>typeof x==="string"&&x.length>0&&x.length<=max&&x.trim()===x&&!/[\u0000-\u001f\u007f]/.test(x);
  if(!exact(value,"format,maps,version")||value.format!=="pcbwb-symbol-pin-map"||value.version!==1||
    !Array.isArray(value.maps)||value.maps.length>64)throw Error("Invalid symbol map collection");
  const ids=new Set();
  for(const m of value.maps){
    if(!exact(m,"lcsc,manufacturerPart,package,pins,source")||!label(m.manufacturerPart,160)||!label(m.package,160)||
       !(m.lcsc===null||typeof m.lcsc==="string"&&/^C[0-9]+$/.test(m.lcsc))||!label(m.source,500)||
       !Array.isArray(m.pins)||!m.pins.length||m.pins.length>256)throw Error("Invalid symbol identity or source");
    const id=JSON.stringify([m.manufacturerPart,m.package,m.lcsc]);
    if(ids.has(id))throw Error("Duplicate symbol identity");ids.add(id);
    const pins=new Set();
    for(const p of m.pins){
      if(!exact(p,"name,pin,type")||!label(p.pin,32)||!label(p.name,80)||
        !["input","output","bidirectional","passive","power_in","power_out","open_collector","open_emitter","no_connect","unknown"].includes(p.type)||
        pins.has(p.pin))throw Error("Invalid or duplicate symbol pin");
      pins.add(p.pin);
    }
  }
  return JSON.parse(JSON.stringify(value.maps));
}
export function matchShapedSymbolMap(reference,maps){
  const match=maps.find(m=>m.manufacturerPart===reference.manufacturerPart&&m.package===reference.package&&m.lcsc===(reference.lcsc??null));
  if(!match)return null;
  const pads=new Set(reference.pads.map(p=>p.pin));
  if(pads.size!==match.pins.length||match.pins.some(p=>!pads.has(p.pin)))return null;
  return match;
}

 // Advisory checks on accepted connectivity; declared maps take precedence.
 // Catalog rows must originate from auditShapedPinConnections for this document.
 // Never an ERC pass, manufacturing gate, or source authentication.
export function inspectShapedElectrical(doc,maps,catalogRows){
  const types=new Map();
  let total=0,known=0,declaredKnown=0,catalogKnown=0;
  for(const c of doc.components){
    const mapping=matchShapedSymbolMap(c.reference,maps);
    const declared=new Map((mapping?.pins??[]).map(p=>[p.pin,p.type]));
    const row=catalogRows?.get(c.ref),a=c.reference;
    const catalog=!mapping&&a.format==="pcbwb-exact-footprint-reference"&&
      row?.ref===c.ref&&row.lcsc===a.lcsc&&row.manufacturerPart===a.manufacturerPart&&row.package===a.package&&
      Array.isArray(row.pins)&&row.pins.length===a.pads.length&&a.pads.every(p=>row.pins.some(q=>q.pin===p.pin))
      ?documentedShapedPinTypes(row):null;
    for(const p of a.pads){
      total++;
      const type=(mapping?declared.get(p.pin):catalog?.get(p.pin))??"unknown";
      if(type!=="unknown"){
        known++;
        if(mapping)declaredKnown++;else catalogKnown++;
        types.set(JSON.stringify([c.ref,p.pin]),type);
      }
    }
  }
  const issues=[];
  let incompleteNets=0;
  for(const n of doc.nets){
    const pins=n.pins.map(p=>({ref:p.ref,pin:p.pin,type:types.get(JSON.stringify([p.ref,p.pin]))??"unknown"}));
    const unknown=pins.some(p=>p.type==="unknown");
    if(unknown)incompleteNets++;
    const nc=pins.filter(p=>p.type==="no_connect");
    if(nc.length)issues.push({code:"connected-nc",net:n.name,pins:nc});
    const drivers=pins.filter(p=>p.type==="output"||p.type==="power_out");
    if(drivers.length>1)issues.push({code:"multiple-declared-outputs",net:n.name,pins:drivers});
    if(pins.length&&!unknown&&pins.every(p=>p.type==="input"||p.type==="power_in"))
      issues.push({code:"input-only-net",net:n.name,pins});
  }
  return {total,known,incompleteNets,totalNets:doc.nets.length,issues,...(catalogRows===undefined?{}:{declaredKnown,catalogKnown})};
}

// Explicit schematic presentation sidecar. Never changes PCB coordinates or connectivity.
const schematicWidth=440, schematicLimit=30000;
export function parseShapedSchematicLayout(doc,value){
  const exact=(x,keys)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).sort().join(",")===keys;
  const v3=value?.version===3,hasWires=v3||value?.version===2;
  if(!exact(value,v3?"format,positions,presentation,version,wires":hasWires?"format,positions,version,wires":"format,positions,version")||
     value.format!=="pcbwb-schematic-layout"||(!hasWires&&value.version!==1)||(v3&&value.presentation!=="documented")||
     !Array.isArray(value.positions)||value.positions.length!==doc.components.length)
    throw Error("Invalid schematic layout");
  const heights=new Map(doc.components.map(c=>[c.ref,58+c.reference.pads.length*30]));
  const seen=new Set(),boxes=[];
  for(const p of value.positions){
    if(!exact(p,"ref,x,y")||!heights.has(p.ref)||seen.has(p.ref)||
       !Number.isSafeInteger(p.x)||!Number.isSafeInteger(p.y)||p.x<0||p.y<0||
       p.x+schematicWidth>schematicLimit||p.y+heights.get(p.ref)>schematicLimit)
      throw Error("Invalid schematic position");
    seen.add(p.ref);
    const box={x:p.x,y:p.y,w:schematicWidth,h:heights.get(p.ref)};
    if(boxes.some(b=>box.x<b.x+b.w&&b.x<box.x+box.w&&box.y<b.y+b.h&&b.y<box.y+box.h))
      throw Error("Overlapping schematic blocks");
    boxes.push(box);
  }
  const accepted={format:value.format,version:value.version,positions:value.positions.map(p=>({...p}))};
  if(!hasWires)return accepted;
  if(v3)accepted.presentation=value.presentation;
  if(!Array.isArray(value.wires)||value.wires.length>256)throw Error("Invalid schematic wires");
  const owners=new Map();
  for(const n of doc.nets)for(const p of n.pins)owners.set(schematicPinId(p),n.name);
  const pairs=new Set();
  accepted.wires=value.wires.map(w=>{
    if(!exact(w,"from,to,waypoints")||!exact(w.from,"pin,ref")||!exact(w.to,"pin,ref")||
       ![w.from,w.to].every(p=>typeof p.pin==="string"&&typeof p.ref==="string")||
       !Array.isArray(w.waypoints)||w.waypoints.length>64)throw Error("Invalid schematic wire");
    const a=schematicPinId(w.from),b=schematicPinId(w.to),pair=schematicPairId(w.from,w.to);
    if(a===b||!owners.has(a)||owners.get(a)!==owners.get(b)||pairs.has(pair))
      throw Error("Schematic wire endpoints must be distinct members of one existing net");
    pairs.add(pair);
    for(const p of w.waypoints){
      if(!exact(p,"x,y")||!Number.isSafeInteger(p.x)||!Number.isSafeInteger(p.y)||
         p.x<0||p.y<0||p.x>=schematicLimit||p.y>=schematicLimit)throw Error("Invalid schematic wire waypoint");
    }
    return {from:{...w.from},to:{...w.to},waypoints:w.waypoints.map(p=>({...p}))};
  });
  return accepted;
}
export function defaultShapedSchematicLayout(doc){
  let y=0;
  const positions=doc.components.map(c=>{
    const p={ref:c.ref,x:0,y};y+=58+c.reference.pads.length*30+12;return p;
  });
  return parseShapedSchematicLayout(doc,{format:"pcbwb-schematic-layout",version:1,positions});
}
// v3 stores the explicit documented-symbol preference, not the catalog or glyphs.
export function setShapedSchematicPresentation(doc,layout,enabled){
  const accepted=parseShapedSchematicLayout(doc,layout);
  if(typeof enabled!=="boolean")throw Error("Invalid schematic presentation option");
  if(enabled)return parseShapedSchematicLayout(doc,{...accepted,version:3,presentation:"documented",wires:accepted.wires??[]});
  if(accepted.version!==3)return accepted;
  const {presentation,...legacy}=accepted;
  return parseShapedSchematicLayout(doc,{...legacy,version:2});
}
export function moveShapedSchematicBlock(doc,layout,ref,x,y){
  const accepted=parseShapedSchematicLayout(doc,layout);
  if(!accepted.positions.some(p=>p.ref===ref))throw Error("Unknown schematic component");
  return parseShapedSchematicLayout(doc,{...accepted,positions:accepted.positions.map(p=>p.ref===ref?{ref,x,y}:p)});
}

// Convert a sheet-space click to an explicit, validated integer block position.
// No PCB geometry, connectivity or input layout mutation.
export function placeShapedSchematicBlockAt(doc,layout,ref,x,y){
  if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0)throw Error("Invalid schematic click coordinates");
  return moveShapedSchematicBlock(doc,layout,ref,Math.round(x),Math.round(y));
}

// Geometry only: the accepted board is the sole authority for connectivity.
// A v1 layout is upgraded by an explicit wire edit or presentation choice.
function schematicPinId(p){return JSON.stringify([p.ref,p.pin]);}
function schematicPairId(a,b){return JSON.stringify([schematicPinId(a),schematicPinId(b)].sort());}
export function editShapedSchematicWire(doc,layout,from,to,waypoints){
  const accepted=parseShapedSchematicLayout(doc,layout);
  if(!exact(from,"pin,ref")||!exact(to,"pin,ref"))throw Error("Invalid schematic endpoints");
  const pair=schematicPairId(from,to);
  const wires=accepted.wires??[];
  if(waypoints===null&&!wires.some(w=>schematicPairId(w.from,w.to)===pair))
    throw Error("Unknown schematic wire");
  const next=wires.filter(w=>schematicPairId(w.from,w.to)!==pair);
  if(waypoints!==null)next.push({from,to,waypoints});
  return parseShapedSchematicLayout(doc,{...accepted,version:accepted.version===3?3:2,wires:next});
}
// Append a snapped sheet-space waypoint to the unsaved draft only after validating
// the entire prospective display wire against the accepted logical net.
export function appendShapedSchematicWaypoint(doc,layout,from,to,waypoints,x,y){
  if(!Array.isArray(waypoints)||!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0)
    throw Error("Invalid schematic waypoint click");
  const next=[...waypoints,{x:Math.round(x),y:Math.round(y)}];
  editShapedSchematicWire(doc,layout,from,to,next);
  return next.map(p=>({...p}));
}

// Derive pin coordinates from current component order and layout, not saved copies.
function schematicAnchors(doc,accepted,offsets=new Map()){
  const anchors=new Map(),positions=new Map(accepted.positions.map(p=>[p.ref,p]));
  if(!(offsets instanceof Map)||[...offsets.keys()].some(ref=>!positions.has(ref)))throw Error("Invalid schematic anchor overrides");
  for(const c of doc.components){
    const p=positions.get(c.ref),custom=offsets.get(c.ref),height=58+c.reference.pads.length*30;
    if(offsets.has(c.ref)&&(!(custom instanceof Map)||custom.size!==c.reference.pads.length||
      c.reference.pads.some(pad=>{const q=custom.get(pad.pin);return !q||!Number.isFinite(q.x)||!Number.isFinite(q.y)||q.x<0||q.x>=schematicWidth||q.y<0||q.y>=height;})))
      throw Error("Invalid schematic anchor overrides");
    c.reference.pads.forEach((pad,i)=>{
      const q=custom?.get(pad.pin)??{x:220,y:56+i*30};
      anchors.set(schematicPinId({ref:c.ref,pin:pad.pin}),{x:p.x+q.x,y:p.y+q.y});
    });
  }
  return anchors;
}
export function shapedSchematicWirePaths(doc,layout,offsets){
  const accepted=parseShapedSchematicLayout(doc,layout),anchors=schematicAnchors(doc,accepted,offsets);
  return (accepted.wires??[]).map(w=>({from:{...w.from},to:{...w.to},
    points:[anchors.get(schematicPinId(w.from)),...w.waypoints,anchors.get(schematicPinId(w.to))]}));
}

// Display graph coverage is derived from endpoint identities only. A geometric
// crossing or coincident waypoint never connects two paths or changes the netlist.
export function inspectShapedSchematicCoverage(doc,layout){
  const accepted=parseShapedSchematicLayout(doc,layout),neighbors=new Map();
  for(const net of doc.nets)for(const pin of net.pins)neighbors.set(schematicPinId(pin),new Set());
  for(const wire of accepted.wires??[]){
    const a=schematicPinId(wire.from),b=schematicPinId(wire.to);
    neighbors.get(a).add(b);neighbors.get(b).add(a);
  }
  return doc.nets.map(net=>{
    const seen=new Set(),groups=[],sharedPins=[];
    for(const pin of net.pins){
      const id=schematicPinId(pin);
      if(neighbors.get(id).size>1)sharedPins.push({...pin});
      if(seen.has(id))continue;
      const queue=[id];seen.add(id);
      for(let i=0;i<queue.length;i++)for(const next of neighbors.get(queue[i])){
        if(!seen.has(next)){seen.add(next);queue.push(next);}
      }
      const groupIds=new Set(queue);
      groups.push(net.pins.filter(p=>groupIds.has(schematicPinId(p))).map(p=>({...p})));
    }
    return {net:net.name,groups,sharedPins};
  });
}

// Explicitly fill the gaps of one accepted logical net with straight display
// paths. Existing hand-drawn paths are preserved; no geometry implies a junction.
export function completeShapedSchematicNet(doc,layout,netName,offsets){
  const accepted=parseShapedSchematicLayout(doc,layout);
  const target=inspectShapedSchematicCoverage(doc,accepted).find(n=>n.net===netName);
  if(!target)throw Error("Unknown schematic net");
  if(target.groups.length<=1)return accepted;
  const wires=[...(accepted.wires??[])];
  if(wires.length+target.groups.length-1>256)throw Error("Schematic wire limit exceeded");
  // Prim on existing connected groups: minimize total new straight-line length.
  // Keep all existing paths, and break equal-distance ties by original group/pin order.
  const anchors=schematicAnchors(doc,accepted,offsets),groups=target.groups;
  const points=groups.map(g=>g.map(pin=>{
    const point=anchors.get(schematicPinId(pin));
    if(!point)throw Error("Missing schematic pin anchor");
    return {pin,point};
  }));
  const joined=new Set([0]),best=new Map();
  function consider(i){
    for(let j=0;j<groups.length;j++){
      if(joined.has(j))continue;
      for(const a of points[i])for(const b of points[j]){
        const cost=(a.point.x-b.point.x)**2+(a.point.y-b.point.y)**2;
        if(!best.has(j)||cost<best.get(j).cost)best.set(j,{from:a.pin,to:b.pin,cost});
      }
    }
  }
  consider(0);
  while(joined.size<groups.length){
    let chosen=-1,edge=null;
    for(let j=0;j<groups.length;j++){
      if(joined.has(j))continue;
      const candidate=best.get(j);
      if(candidate&&(!edge||candidate.cost<edge.cost)){chosen=j;edge=candidate;}
    }
    if(!edge)throw Error("Cannot complete schematic display net");
    wires.push({from:edge.from,to:edge.to,waypoints:[]});
    joined.add(chosen);best.delete(chosen);consider(chosen);
  }
  return parseShapedSchematicLayout(doc,{...accepted,version:accepted.version===3?3:2,wires});
}
