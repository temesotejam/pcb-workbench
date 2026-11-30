import {qualifiedAutoChipProps} from "../library/numbered-chip.js";
import {qualifiedManualManufacturingPart,qualifiedManualDraftPart} from "../site/pin-functions.js";
import {validateProject,inspectProject,designPartSpec,importLogicalNetlist} from "../site/project-model.js";
import {splitManualProject} from "./mixed-route-export.js";

// Limit initial multi-zone support to separated rectangles. KiCad retains
// responsibility for actual copper clearance, connectivity and fill.
export function validateZoneSeparation(zones){
  if(zones.length>16)throw new Error("Zone fill supports at most 16 rectangles");
  for(let i=0;i<zones.length;i++)for(let j=0;j<i;j++){
    const a=zones[i],b=zones[j];
    if(a.layer!==b.layer)continue;
    const dx=Math.max(0,a.bounds.xMin-b.bounds.xMax,b.bounds.xMin-a.bounds.xMax);
    const dy=Math.max(0,a.bounds.yMin-b.bounds.yMax,b.bounds.yMin-a.bounds.yMax);
    // Allow rounding at the six-decimal KiCad coordinate boundary only.
    if(Math.hypot(dx,dy)+1e-6<Math.max(a.clearance,b.clearance))
      throw new Error("Same-layer zones overlap or lack outline separation: "+a.id+" / "+b.id);
  }
}

// Explicit input modes prevent a logical import from silently replacing a physical design.
export function buildProjectInput(mode,data,catalog){
  if(mode==="--project-json"||mode==="--qualified-project-json")return validateProject(data,catalog);
  if(mode==="--logical-netlist")return importLogicalNetlist(data,catalog);
  throw new Error("Unsupported build input mode: "+mode);
}

// Whitelist the fields consumed by the renderer; never execute imported text.
export function projectToCircuitPlan(project,catalog,{allowManual=false,allowZones=false,allowQualifiedAuto=false,allowQualifiedManual=false}={}){
  validateProject(project,catalog);
  const qualifiedChips=[];
  let restrictedManual=false;
  for(const c of project.components){
    const part=catalog.parts.find(p=>p.lcsc===c.lcsc);
    if(!designPartSpec(part).designOnly)continue;
    if(!allowQualifiedAuto)throw new Error("Draft-only component cannot be manufactured: "+c.ref);
    qualifiedAutoChipProps(part);
    qualifiedChips.push(c.ref);
    if(!qualifiedManualManufacturingPart(part)){
      if(!qualifiedManualDraftPart(part))throw new Error("Unqualified exact chip identity");
      restrictedManual=true;
    }
  }
  // Exact five-pin IC: admit fully explicit manual copper only. Mixed routing
  // and zones still cannot inherit the MOSFET path, even if routes touch only passives.
  if(restrictedManual&&project.zones?.length)
    throw new Error("Qualified auto-only/fully-manual IC does not support zones");
  if(restrictedManual&&project.routes?.length&&splitManualProject(project).automaticNets.length)
    throw new Error("Qualified auto-only/fully-manual IC does not support mixed routing");
  // Qualified zone designs must contain explicit manual copper. Whole-net
  // mixed routing must finish and pass exact copper parity before KiCad fill;
  // zones never act as a substitute for routed connectivity.
  if(qualifiedChips.length&&project.zones?.length&&!project.routes?.length)
    throw new Error("Qualified chip copper zones remain blocked without explicit manual routing");
  if(qualifiedChips.length&&project.routes?.length){
    if(!allowQualifiedManual)throw new Error("Qualified chip manual routing requires explicit opt-in");
    if(!allowManual)throw new Error("Manual PCB routes cannot yet be exported; refusing to substitute autorouting");
    // Manual two-layer copper is allowed in mixed designs. The existing top-only
    // solver treats its through-vias as foreign obstacles on both layers.
    // Manual vias live inside pcb_trace routes, so audit their model dimensions.
    const {automaticNets}=splitManualProject(project);
    const vias=project.routes.flatMap(t=>t.waypoints.filter(p=>p.via!==undefined).map(p=>p.via));
    if(vias.some(v=>v.diameter<.6-1e-6||v.drill<.3-1e-6||v.diameter-v.drill<.3-1e-6))
      throw new Error("Qualified manual via outside review profile");
    if(project.nets.some(n=>automaticNets.includes(n.name)&&n.pins.length!==2))
      throw new Error("Qualified mixed routing requires untouched two-terminal automatic nets");
  }
  if(project.zones?.length&&!allowZones)throw new Error("Copper zones cannot yet be exported; refusing to omit unfilled zones");
  if(project.routes?.length&&!allowManual)throw new Error("Manual PCB routes cannot yet be exported; refusing to substitute autorouting");
  const zones=project.zones?.length?structuredClone(project.zones):null;
  if(zones){
    validateZoneSeparation(zones);
    // Routing is still complete without zone copper; only the independent KiCad stage may fill it.
    project={...project,zones:[]};
  }
  const candidateIssues=new Set(qualifiedChips.map(ref=>"Draft-only component; manufacturing unsupported: "+ref));
  const issues=inspectProject(project.routes?.length?{...project,routes:[]}:project,catalog).issues.filter(issue=>!candidateIssues.has(issue));
  if(issues.length)throw new Error("Logical design incomplete: "+issues.join("; "));
  return {
    name:project.name,
    board:{width:project.board.width,height:project.board.height},
    parts:project.components.map(c=>({ref:c.ref,lcsc:c.lcsc,rotationOffset:null,reviewed:false})),
    placements:project.components.map(c=>({name:c.ref,lcsc:c.lcsc,pcbX:c.pcb.x,pcbY:c.pcb.y,pcbRotation:c.pcb.rotation,schX:c.schematic.x,schY:c.schematic.y,schRotation:c.schematic.rotation})),
    nets:project.nets.map(n=>n.name),
    traces:project.nets.flatMap(n=>n.pins.map(pin=>({from:"."+pin.ref+" > .pin"+pin.pin,to:"net."+n.name}))),
    ...(project.routes?.length?{manualProject:structuredClone(project),mixedRouting:splitManualProject(project).automaticNets.length>0}:{}),
    ...(zones?{zones}:{}),
    ...(qualifiedChips.length?{qualifiedChips}:{}),
    orderReady:false
  };
}
export function planMetadata(plan,id){
  return {id,name:plan.name,revision:"schema-v1",purpose:"Independent JSON design; unreviewed preview",release:false,assemblyProfile:"Candidate only",layers:["F.Cu","B.Cu","F.Paste","B.Paste","F.Mask","B.Mask","F.SilkS","B.SilkS","Edge.Cuts"],parts:plan.parts,expectedNets:plan.nets,allowedWarnings:[],...(plan.zones?{expectedZones:plan.zones}:{})};
}

// Schema v1 names are logical local nets, not implicit power declarations.
// The renderer may recognize GND/VCC/etc and synthesize power symbols.
// Use collision-free neutral engine names, then restore exact user names
// after conversion. Never invent a power source or suppress ERC.
export function neutralEnginePlan(plan){
  let prefix="PCBWB_INTERNAL_NET_";
  while(plan.nets.some(name=>name.startsWith(prefix)))prefix+="_";
  const aliases=new Map(plan.nets.map((name,i)=>[prefix+(i+1),name]));
  const byName=new Map([...aliases].map(([alias,name])=>[name,alias]));
  return {
    aliases,
    plan:{...plan,nets:[...aliases.keys()],traces:plan.traces.map(t=>{
      const alias=byName.get(t.to.slice(4));
      if(!t.to.startsWith("net.")||!alias)throw new Error("Unknown logical net selector: "+t.to);
      return {...t,to:"net."+alias};
    })}
  };
}
export function restoreEngineNetNames(text,aliases){
  if(!aliases.size)return text;
  // All aliases consist of ASCII letters, underscores and digits.
  const pattern=new RegExp("\\b(?:"+[...aliases.keys()].join("|")+")\\b","g");
  return text.replace(pattern,alias=>aliases.get(alias));
}

// One policy controls both engine rendering and subsequent copper injection.
export function nativeRoutingPolicy(plan, privateOutput, env){
  const manual=Boolean(plan?.manualProject);
  const mixed=manual&&Boolean(plan.mixedRouting);
  // Qualified mixed designs always preserve explicit copper as obstacles.
  // Qualified builds try top-only first, then audited two-layer fallback in build.tsx.
  if(mixed&&plan.qualifiedChips?.length)return {routingDisabled:true,obstacleMode:true,twoLayerMode:false,retryReverse:false};
  const obstacleMode=(env.PCBWB_OBSTACLE_ROUTER==="1"||privateOutput)&&mixed;
  const twoLayerMode=privateOutput?obstacleMode:env.PCBWB_OBSTACLE_TWO_LAYER==="1";
  if(twoLayerMode&&!obstacleMode)throw new Error("Two-layer obstacle mode requires opt-in mixed routing");
  const retryReverse=privateOutput?twoLayerMode:env.PCBWB_OBSTACLE_REVERSE_RETRY==="1";
  if(retryReverse&&!twoLayerMode)throw new Error("Reverse retry requires opt-in two-layer routing");
  return {routingDisabled:manual&&(!mixed||obstacleMode),obstacleMode,twoLayerMode,retryReverse};
}

// Verify the rendered logical-to-physical chain for every numbered native pin,
// including automatic routing. This is structural parity, not electrical
// datasheet qualification or independent DRC.
export function verifyNativePinParity(json,plan,catalog){
  const of=type=>json.filter(e=>e.type===type);
  const one=(items,label)=>{
    if(items.length!==1)throw new Error("Native pin parity: "+label+" (found "+items.length+")");
    return items[0];
  };
  const id=(item,key,label)=>{
    const value=item[key];
    if(typeof value!=="string"||!value)throw new Error("Native pin parity: missing "+label);
    return value;
  };
  const source=of("source_component"),sourcePorts=of("source_port"),pcb=of("pcb_component"),
    ports=of("pcb_port"),pads=of("pcb_smtpad"),traces=of("source_trace"),nets=of("source_net");
  const usedPads=new Set(),usedPorts=new Set(),usedSourcePorts=new Set();
  let pinCount=0;
  for(const placement of plan.placements){
    const spec=designPartSpec(catalog.parts.find(p=>p.lcsc===placement.lcsc));
    if(!spec)throw new Error("Native pin parity: unknown catalog part "+placement.name);
    const ref=placement.name;
    const c=one(source.filter(e=>e.name===ref),ref+" source component");
    const cId=id(c,"source_component_id",ref+" component ID");
    const b=one(pcb.filter(e=>e.source_component_id===cId),ref+" PCB component");
    const bId=id(b,"pcb_component_id",ref+" PCB component ID");
    const ownPorts=sourcePorts.filter(e=>e.source_component_id===cId);
    const ownPads=pads.filter(e=>e.pcb_component_id===bId);
    if(ownPorts.length!==spec.pins.length||ownPads.length!==spec.pins.length)
      throw new Error("Native pin parity: "+ref+" pin/pad count mismatch");
    for(const pin of spec.pins){
      const key=ref+":"+pin;
      const s=one(ownPorts.filter(e=>e.pin_number===Number(pin)||(e.pin_number==null&&e.name==="pin"+pin)),key+" source pin");
      const sId=id(s,"source_port_id",key+" source port ID");
      const p=one(ports.filter(e=>e.source_port_id===sId),key+" PCB port");
      const pId=id(p,"pcb_port_id",key+" PCB port ID");
      const pad=one(ownPads.filter(e=>e.pcb_port_id===pId),key+" physical pad");
      const padId=id(pad,"pcb_smtpad_id",key+" pad ID");
      if(usedSourcePorts.has(sId)||usedPorts.has(pId)||usedPads.has(padId)||pad.layer!=="top"||!p.layers?.includes("top"))
        throw new Error("Native pin parity: "+key+" reused ID or unsupported layer");
      if(![p.x,p.y,pad.x,pad.y].every(Number.isFinite)||Math.hypot(p.x-pad.x,p.y-pad.y)>1e-5)
        throw new Error("Native pin parity: "+key+" port/pad position mismatch");
      const target=one(plan.traces.filter(t=>t.from==="."+ref+" > .pin"+pin),key+" planned net").to;
      if(!target.startsWith("net."))throw new Error("Native pin parity: invalid net selector "+key);
      const net=one(nets.filter(e=>e.name===target.slice(4)),key+" named net");
      const netId=id(net,"source_net_id",key+" net ID");
      const actual=traces.filter(t=>t.connected_source_port_ids?.includes(sId));
      if(!actual.length||actual.some(t=>!Array.isArray(t.connected_source_net_ids)||t.connected_source_net_ids.length!==1||t.connected_source_net_ids[0]!==netId))
        throw new Error("Native pin parity: "+key+" source net mismatch");
      usedSourcePorts.add(sId);usedPorts.add(pId);usedPads.add(padId);pinCount++;
    }
  }
  if(pinCount!==plan.traces.length)throw new Error("Native pin parity: planned trace count mismatch");
  return {components:plan.placements.length,pins:pinCount,orderReady:false};
}
