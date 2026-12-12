import {schematicPinPoint,insertSchematicWaypoint,modelToSvg} from "./editor-geometry.js";
import {qualifiedManualDraftPart,qualifiedManualManufacturingPart,documentedPinFunctions} from "./pin-functions.js";
import {renameComponentReference,renameNet} from "./rename-identifiers.mjs";

function check(condition,message){if(!condition)throw new Error(message)}

function isObject(v){return v!==null&&typeof v==="object"&&!Array.isArray(v)}

function nameOk(v){return typeof v==="string"&&/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(v)}

function coord(v){return typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=10000}

function dimensions(board){return isObject(board)&&[board.width,board.height].every(n=>typeof n==="number"&&Number.isFinite(n)&&n>=1&&n<=1000)}

// Legacy passive entries retain their exact two-pin behavior. Explicit draft entries
// may expose numbered logical pins but cannot be manufactured until a renderer is qualified.
function designPartSpec(p){
  if(!p)return null;
  if(p.kind==="resistor"||p.kind==="capacitor")return {prefix:p.kind==="resistor"?"R":"C",pins:["1","2"],designOnly:false};
  const prefix=({mosfet:"Q",transistor:"Q",ic:"U",connector:"J"})[p.kind];
  if(!prefix||p.designOnly!==true||!Number.isInteger(p.pinCount)||p.pinCount<(p.kind==="connector"&&p.assembly==="tht"?2:3)||p.pinCount>16)return null;
  return {prefix,pins:Array.from({length:p.pinCount},(_,i)=>String(i+1)),designOnly:true};
}
function canDraftRoute(part){const spec=designPartSpec(part);return Boolean(spec&&(!spec.designOnly||qualifiedManualDraftPart(part)))}
// Process-local capability; never read from serialized catalog or project flags.
const localDraftRoutes=new WeakMap();
function withLocalDraftRoutes(catalog,ids){
  const next={...catalog};localDraftRoutes.set(next,new Set(ids));return next;
}
function canEditDraftRoute(part,catalog){return canDraftRoute(part)||Boolean(designPartSpec(part)?.designOnly&&localDraftRoutes.get(catalog)?.has(part.lcsc))}
function partFor(catalog,lcsc){const p=catalog.parts.find(p=>p.lcsc===lcsc&&designPartSpec(p));check(p,"Unsupported or unregistered part: "+lcsc);return p}
function pinExists(project,catalog,pin){const c=project.components.find(c=>c.ref===pin?.ref);return Boolean(c&&designPartSpec(partFor(catalog,c.lcsc)).pins.includes(pin.pin))}

// Version 2 is explicitly opt-in: old consumers must never flatten inner copper.
function validateProject(p,catalog,allowFourLayer=false){
  return validateProjectInternal(p,catalog,allowFourLayer,false);
}

// Detached review only: ordinary workspace/edit/export validation stays top-only.
export function validateDetachedSideProject(p,catalog){
  check(p?.schemaVersion===2&&p.board?.copperLayerCount===4,"Detached side review requires schema version 2");
  return validateProjectInternal(p,catalog,true,true);
}
function validateProjectInternal(p,catalog,allowFourLayer,allowBottom){
  const multi=p?.schemaVersion===2;
  check(isObject(p)&&(p.schemaVersion===1||(allowFourLayer===true&&multi)),"Unsupported project schema");
  check(multi?p.board?.copperLayerCount===4:p.board?.copperLayerCount===undefined,"Invalid or unsupported copper stack");
  check(typeof p.name==="string"&&p.name.trim().length>0&&p.name.length<=100,"Invalid project name");
  check(dimensions(p.board),"Board dimensions must be 1–1000 mm");
  check(Array.isArray(p.components)&&Array.isArray(p.nets)&&p.components.length<=1000&&p.nets.length<=2000,"Invalid project collections");
  const refs=new Set(),names=new Set(),pins=new Set(),pinSets=new Map();
  for(const c of p.components){
    check(isObject(c)&&typeof c.ref==="string"&&/^[RCQUJ][1-9][0-9]{0,5}$/.test(c.ref)&&!refs.has(c.ref),"Invalid or duplicate component reference");
    const part=partFor(catalog,c.lcsc);
    const spec=designPartSpec(part);
    check(c.ref[0]===spec.prefix,"Reference prefix does not match part kind");
    pinSets.set(c.ref,new Set(spec.pins));
    for(const position of [c.schematic,c.pcb])check(isObject(position)&&coord(position.x)&&coord(position.y)&&[0,90,180,270].includes(position.rotation),"Invalid position or rotation");
    check(c.pcb.side===undefined||c.pcb.side==="top"||(allowBottom&&c.pcb.side==="bottom"),"Bottom or unknown component side is not supported by this project schema");
    refs.add(c.ref);
  }
  for(const n of p.nets){
    check(isObject(n)&&nameOk(n.name)&&!names.has(n.name)&&Array.isArray(n.pins),"Invalid or duplicate net");
    names.add(n.name);
    for(const pin of n.pins){
      check(isObject(pin)&&pinSets.get(pin.ref)?.has(pin.pin),"Unknown component pin");
      const key=pin.ref+":"+pin.pin;
      check(!pins.has(key),"Pin is assigned more than once: "+key);pins.add(key);
    }
  }
  // Pin- or junction-attached net labels are explicit drawing metadata. Electrical membership
  // remains authoritative; labels may never refer to a different net.
  let labelCount=0;
  for(const n of p.nets){
    if(n.schematicLabels===undefined)continue;
    check(Array.isArray(n.schematicLabels)&&n.schematicLabels.length<=2000,"Invalid schematic label collection");
    const members=new Set(n.pins.map(q=>q.ref+":"+q.pin)),seen=new Set();
    for(const label of n.schematicLabels){
      check(isObject(label),"Invalid schematic label");
      const key=schematicEndpointKey(label);
      const valid=Object.hasOwn(label,"junction")
        ? Object.keys(label).length===1&&typeof label.junction==="string"&&Array.isArray(n.schematicJunctions)&&n.schematicJunctions.some(j=>j?.id===label.junction)
        : typeof label.ref==="string"&&typeof label.pin==="string"&&members.has(key);
      check(valid&&!seen.has(key),"Schematic label must reference a unique member pin or junction");
      seen.add(key);check(++labelCount<=2000,"Schematic label limit");
    }
  }
  // Explicit schematic drawing paths are optional and do not replace the logical netlist.
  // A crossing or coincident coordinate never creates a connection.
  const wireIds=new Set(),junctionIds=new Set();let wirePoints=0;
  for(const n of p.nets){
    const junctions=n.schematicJunctions??[];
    check(n.schematicJunctions===undefined||Array.isArray(n.schematicJunctions),"Invalid schematic junction collection");
    const local=new Set(),used=new Set();
    for(const j of junctions){
      check(isObject(j)&&typeof j.id==="string"&&/^J[1-9][0-9]{0,5}$/.test(j.id)&&!junctionIds.has(j.id)&&coord(j.x)&&coord(j.y),"Invalid or duplicate schematic junction");
      local.add(j.id);junctionIds.add(j.id);check(junctionIds.size<=2000,"Schematic junction limit");
    }
    if(n.schematicWires===undefined){check(!local.size,"Unused schematic junction");continue}
    check(Array.isArray(n.schematicWires)&&n.schematicWires.length<=2000,"Invalid schematic wire collection");
    const pairs=new Set(),member=pin=>{
      if(!isObject(pin))return false;
      if(Object.hasOwn(pin,"junction")){
        if(Object.keys(pin).length!==1||!local.has(pin.junction))return false;
        used.add(pin.junction);return true;
      }
      return typeof pin.ref==="string"&&typeof pin.pin==="string"&&n.pins.some(q=>q.ref===pin.ref&&q.pin===pin.pin);
    };
    const endpointKey=p=>p.junction!==undefined?"junction:"+p.junction:p.ref+":"+p.pin;
    for(const w of n.schematicWires){
      check(isObject(w)&&typeof w.id==="string"&&/^W[1-9][0-9]{0,5}$/.test(w.id)&&!wireIds.has(w.id),"Invalid or duplicate schematic wire ID");
      wireIds.add(w.id);
      check(wireIds.size<=2000&&member(w.from)&&member(w.to),"Schematic wire endpoints must belong to their logical net");
      const a=endpointKey(w.from),b=endpointKey(w.to),pair=[a,b].sort().join("|");
      check(a!==b&&!pairs.has(pair),"Duplicate or identical schematic wire endpoints");pairs.add(pair);
      check(Array.isArray(w.waypoints)&&w.waypoints.length<=100,"Invalid schematic wire waypoints");
      wirePoints+=w.waypoints.length;
      check(wirePoints<=5000,"Schematic wire waypoint limit");
      let prev=null;
      for(const pt of w.waypoints){
        check(isObject(pt)&&coord(pt.x)&&coord(pt.y),"Invalid schematic wire coordinate");
        check(!prev||prev.x!==pt.x||prev.y!==pt.y,"Repeated schematic wire waypoint");prev=pt;
      }
    }
    check(used.size===local.size,"Unused schematic junction");
  }
  if(p.routes!==undefined){
    check(Array.isArray(p.routes)&&p.routes.length<=2000,"Invalid route collection");
    const ids=new Set(),pairs=new Set();
    for(const route of p.routes){
      check(isObject(route)&&/^T[1-9][0-9]{0,5}$/.test(route.id)&&!ids.has(route.id),"Invalid or duplicate route ID");
      ids.add(route.id);
      const side=pin=>allowBottom?(p.components.find(c=>c.ref===pin?.ref)?.pcb.side??"top"):"top";
      check(route.layer===side(route.from)&&typeof route.width==="number"&&Number.isFinite(route.width)&&route.width>=.05&&route.width<=5,"Invalid route layer or width");
      const n=p.nets.find(n=>n.name===route.net);
      check(n,"Route references an unknown net; delete the route first");
      const endpoint=pin=>isObject(pin)&&n.pins.some(q=>q.ref===pin.ref&&q.pin===pin.pin);
      check(endpoint(route.from)&&endpoint(route.to),"Route endpoint is not on its net; delete the route first");
      for(const pin of [route.from,route.to])check(canEditDraftRoute(partFor(catalog,p.components.find(c=>c.ref===pin.ref).lcsc),catalog),"Draft-only component cannot be physically routed");
      const a=route.from.ref+":"+route.from.pin,b=route.to.ref+":"+route.to.pin;
      check(a!==b,"Route needs two different pads");
      const pair=[a,b].sort().join("|");
      check(!pairs.has(pair),"Duplicate pad pair");pairs.add(pair);
      check(Array.isArray(route.waypoints)&&route.waypoints.length<=100,"Invalid route waypoints");
      let prev=null,transitions=0,layer=side(route.from);
      for(const pt of route.waypoints){
        check(isObject(pt)&&coord(pt.x)&&coord(pt.y)&&Math.abs(pt.x)+route.width/2<=p.board.width/2&&Math.abs(pt.y)+route.width/2<=p.board.height/2,"Route waypoint outside board");
        check(!prev||prev.x!==pt.x||prev.y!==pt.y,"Repeated route waypoint");prev=pt;
        if(pt.via!==undefined){
          const v=pt.via;
          check(isObject(v)&&Number.isFinite(v.diameter)&&Number.isFinite(v.drill)&&v.drill>=.1&&v.diameter<=5&&v.diameter>=route.width&&v.diameter-v.drill>=.1-1e-9,"Invalid through-via diameter, drill or annular ring");
          check(Math.abs(pt.x)+v.diameter/2<=p.board.width/2&&Math.abs(pt.y)+v.diameter/2<=p.board.height/2,"Via outside board");
          if(multi){
            check(["top","inner1","inner2","bottom"].includes(v.toLayer)&&v.toLayer!==layer,"Invalid explicit through-via destination");
            layer=v.toLayer;
          }else check(v.toLayer===undefined,"Explicit via layer requires schema version 2");
          transitions++;
        }
      }
      check(multi?layer===side(route.to):transitions%2===0,multi?(allowBottom?"Route must finish on destination SMD copper":"Top SMD endpoints require return to top copper"):"Top SMD endpoints require an even number of layer transitions");
    }
  }
  if(p.silkscreen!==undefined){
    check(Array.isArray(p.silkscreen)&&p.silkscreen.length<=500,"Invalid silkscreen collection");
    const ids=new Set(),grid=v=>coord(v)&&Math.round(v*1000)/1000===v;
    for(const line of p.silkscreen){
      check(isObject(line)&&/^S[1-9][0-9]{0,5}$/.test(line.id)&&typeof line.id==="string"&&!ids.has(line.id),"Invalid or duplicate silkscreen ID");
      ids.add(line.id);
      check(["top","bottom"].includes(line.layer)&&grid(line.width)&&line.width>=.1&&line.width<=2,"Invalid silkscreen layer or width");
      for(const pt of [line.from,line.to]){
        check(isObject(pt)&&grid(pt.x)&&grid(pt.y),"Silkscreen coordinates require 1 µm resolution");
        check(Math.abs(pt.x)+line.width/2<=p.board.width/2+1e-9&&Math.abs(pt.y)+line.width/2<=p.board.height/2+1e-9,"Silkscreen stroke outside board");
      }
      check(line.from.x!==line.to.x||line.from.y!==line.to.y,"Silkscreen line needs distinct endpoints");
    }
  }
  // Label metadata is optional; old schema-v1 stroke-only designs remain valid.
  // All generated strokes remain in the existing geometry collection for exporters.
  if(p.silkLabels!==undefined){
    check(Array.isArray(p.silkLabels)&&p.silkLabels.length<=500,"Invalid silk label collection");
    const ids=new Set(),claimed=new Set(),byId=new Map((p.silkscreen??[]).map(l=>[l.id,l]));
    for(const label of p.silkLabels){
      check(isObject(label)&&typeof label.id==="string"&&/^L[1-9][0-9]{0,5}$/.test(label.id)&&!ids.has(label.id),"Invalid or duplicate silk label ID");
      ids.add(label.id);
      const expected=silkTextLines(label);
      check(Array.isArray(label.lineIds)&&label.lineIds.length===expected.length,"Invalid silk label stroke count");
      for(const [i,id] of label.lineIds.entries()){
        const line=byId.get(id),e=expected[i];
        check(line&&!claimed.has(id)&&line.layer===e.layer&&line.width===e.width&&line.from.x===e.from.x&&line.from.y===e.from.y&&line.to.x===e.to.x&&line.to.y===e.to.y,"Silk label stroke mismatch");
        claimed.add(id);
      }
    }
  }
  if(p.zones!==undefined){
    check(Array.isArray(p.zones)&&p.zones.length<=100,"Invalid zone collection");
    const ids=new Set();
    for(const z of p.zones){
      check(isObject(z)&&typeof z.id==="string"&&/^Z[1-9][0-9]{0,5}$/.test(z.id)&&!ids.has(z.id),"Invalid or duplicate zone ID");
      ids.add(z.id);
      check(names.has(z.net),"Zone references an unknown net; delete the zone first");
      check((multi?["top","inner1","inner2","bottom"]:["top","bottom"]).includes(z.layer),"Invalid zone layer");
      check(typeof z.clearance==="number"&&Number.isFinite(z.clearance)&&z.clearance>=.05&&z.clearance<=5,"Invalid draft zone clearance");
      const b=z.bounds;
      check(isObject(b)&&[b.xMin,b.yMin,b.xMax,b.yMax].every(coord)&&b.xMax-b.xMin>=.05&&b.yMax-b.yMin>=.05,"Invalid rectangular zone bounds");
      check(b.xMin>=-p.board.width/2&&b.xMax<=p.board.width/2&&b.yMin>=-p.board.height/2&&b.yMax<=p.board.height/2,"Zone outside board");
    }
  }
  return p;
}

function createProject(name="Untitled",width=40,height=30){
  const p={schemaVersion:1,name,board:{width,height},components:[],nets:[]};
  return validateProject(p,{parts:[]});
}

// Original simple 4×6 stroke alphabet; no browser font metrics or third-party font.
// Coordinates are digit pairs, +Y up. Each whitespace-separated path is a polyline.
const silkGlyphs=Object.freeze({
  A:"00 06 46 40  02 42", B:"00 06 36 45 44 33 03  33 42 41 30 00",
  C:"46 16 05 01 10 40", D:"00 06 26 45 41 20 00",
  E:"46 06 00 40  03 33", F:"00 06 46  03 33",
  G:"46 16 05 01 10 40 43 23", H:"00 06  40 46  03 43",
  I:"06 46  26 20  00 40", J:"06 46  36 31 20 10 01",
  K:"00 06  03 46  03 40", L:"06 00 40",
  M:"00 06 23 46 40", N:"00 06 40 46",
  O:"10 01 05 16 36 45 41 30 10", P:"00 06 36 45 44 33 03",
  Q:"10 01 05 16 36 45 41 30 10  22 40", R:"00 06 36 45 44 33 03  23 40",
  S:"46 16 05 04 13 33 42 41 30 00", T:"06 46  26 20",
  U:"06 01 10 30 41 46", V:"06 20 46",
  W:"06 00 23 40 46", X:"06 40  00 46",
  Y:"06 23 46  23 20", Z:"06 46 00 40",
  0:"10 01 05 16 36 45 41 30 10  01 45", 1:"15 26 20  00 40",
  2:"05 16 36 45 44 00 40", 3:"06 36 45 44 33 13  33 42 41 30 00",
  4:"06 03 43  46 40", 5:"46 06 03 33 42 41 30 00",
  6:"46 16 05 01 10 30 41 42 33 03", 7:"06 46 20",
  8:"13 04 05 16 36 45 44 33 13 02 01 10 30 41 42 33",
  9:"43 13 04 05 16 36 45 41 30 00",
  "-":"03 43", "+":"03 43  21 25", ".":"20 21", "/":"00 46", "_":"00 40", " ":""
});
// Expand labels into the already-supported exact line model, atomically.
// Bottom labels are mirrored in the top-view coordinate system around their anchor.
function silkTextLines(edit){
  check(typeof edit.text==="string"&&/^[A-Z0-9 +.\/_-]{1,24}$/.test(edit.text)&&edit.text.trim(),"Use 1–24 uppercase ASCII label characters");
  const {height,width,layer,at}=edit,grid=v=>coord(v)&&Math.round(v*1000)/1000===v;
  check(["top","bottom"].includes(layer)&&isObject(at)&&grid(at.x)&&grid(at.y),"Invalid label anchor or layer");
  check(grid(height)&&height>=.8&&height<=10&&grid(width)&&width>=.1&&width<=2&&width<=height/3,"Invalid label height or stroke width");
  const dir=layer==="top"?1:-1,round=v=>Math.round(v*1000)/1000,lines=[];
  for(const [i,ch] of Array.from(edit.text).entries()){
    const point=p=>({x:round(at.x+dir*(i*5+Number(p[0]))*height/6),y:round(at.y+Number(p[1])*height/6)});
    for(const path of silkGlyphs[ch].split("  ").filter(Boolean)){
      const pts=path.split(" ").map(point);
      for(let j=1;j<pts.length;j++)lines.push({layer,width,from:pts[j-1],to:pts[j]});
    }
  }
  return lines;
}

function applyEdit(project,edit,catalog,allowFourLayer=false){
  return applyEditInternal(project,edit,catalog,allowFourLayer,false);
}

// Explicit detached API; ordinary workspaces must not silently opt into bottom placement.
export function applyDetachedSideEdit(project,edit,catalog){
  return applyEditInternal(project,edit,catalog,true,true);
}
function applyEditInternal(project,edit,catalog,allowFourLayer,allowBottom){
  const validate=p=>allowBottom?validateDetachedSideProject(p,catalog):validateProject(p,catalog,allowFourLayer);
  validate(project);
  const multi=project.schemaVersion===2;
  const waypoint=q=>({x:q?.x,y:q?.y,...(q?.via!==undefined?{via:{diameter:q.via?.diameter,drill:q.via?.drill,...(q.via?.toLayer!==undefined?{toLayer:q.via.toLayer}:{})}}:{})});
  check(isObject(edit),"Invalid edit");
  const p=JSON.parse(JSON.stringify(project));
  const component=()=>{const c=p.components.find(x=>x.ref===edit.ref);check(c,"Unknown component: "+edit.ref);return c};
  const net=()=>{const n=p.nets.find(x=>x.name===edit.name);check(n,"Unknown net: "+edit.name);return n};
  switch(edit.type){
    case "board": p.board={width:edit.width,height:edit.height,...(multi?{copperLayerCount:4}:{})};break;
    case "rename":p.name=edit.name;break;
    case "add-component":{
      const part=partFor(catalog,edit.lcsc),prefix=designPartSpec(part).prefix;
      let i=1;while(p.components.some(c=>c.ref===prefix+i))i++;
      p.components.push({ref:prefix+i,lcsc:part.lcsc,schematic:{x:0,y:0,rotation:0},pcb:{x:0,y:0,rotation:0}});break;
    }
    case "rename-component":renameComponentReference(p,edit.ref,edit.newRef);break;
    case "remove-component":
      component();p.components=p.components.filter(c=>c.ref!==edit.ref);
      for(const n of p.nets)n.pins=n.pins.filter(pin=>pin.ref!==edit.ref);break;
    case "place":{
      const c=component();check(["schematic","pcb"].includes(edit.view),"Invalid view");
      check(edit.side===undefined||(edit.view==="pcb"&&(edit.side==="top"||(allowBottom&&edit.side==="bottom"))),"Bottom or unknown component side is not supported by this project schema");
      const old=c[edit.view];
      const side=allowBottom&&edit.view==="pcb"?(edit.side??old.side):undefined;
      if(edit.view==="pcb"&&(old.x!==edit.x||old.y!==edit.y||old.rotation!==edit.rotation||
          (allowBottom&&(old.side??"top")!==(side??"top"))))
        check(!(p.routes??[]).some(t=>t.from.ref===c.ref||t.to.ref===c.ref),allowBottom?"Delete attached routes before moving or flipping this PCB component":"Delete attached routes before moving this PCB component");
      c[edit.view]={x:edit.x,y:edit.y,rotation:edit.rotation,...(side===undefined?{}:{side})};break;
    }
    case "add-route":{
      const routes=p.routes??(p.routes=[]);
      let i=1;while(routes.some(t=>t.id==="T"+i))i++;
      const pin=q=>({ref:q?.ref,pin:q?.pin});
      const from=pin(edit.from),to=pin(edit.to);
      const n=p.nets.find(n=>[from,to].every(q=>n.pins.some(p=>p.ref===q.ref&&p.pin===q.pin)));
      check(n,"Route pads must be on the same logical net");
      check(Array.isArray(edit.waypoints),"Invalid route waypoints");
      const layer=allowBottom?(p.components.find(c=>c.ref===from.ref)?.pcb.side??"top"):"top";
      if(allowBottom)check(edit.layer===undefined||edit.layer===layer,"Route must start on source SMD copper");
      routes.push({id:"T"+i,net:n.name,layer,width:edit.width,from,to,waypoints:edit.waypoints.map(waypoint)});break;
    }
    case "update-route":{
      const route=(p.routes??[]).find(t=>t.id===edit.id);
      check(route,"Unknown route");
      if(allowBottom)check(edit.layer===undefined||edit.layer===route.layer,"Route must start on source SMD copper");
      check(Array.isArray(edit.waypoints),"Invalid route waypoints");
      route.width=edit.width;
      route.waypoints=edit.waypoints.map(waypoint);
      break;
    }
    case "remove-net-routes":
      net();
      check((p.routes??[]).some(t=>t.net===edit.name),"Net has no routes");
      p.routes=p.routes.filter(t=>t.net!==edit.name);break;
    case "remove-route":
      check((p.routes??[]).some(t=>t.id===edit.id),"Unknown route");
      p.routes=p.routes.filter(t=>t.id!==edit.id);break;
    case "add-silk-text":{
      const lines=p.silkscreen??(p.silkscreen=[]),added=silkTextLines(edit);
      check(lines.length+added.length<=500,"Invalid silkscreen collection: label exceeds 500 lines");
      const ids=new Set(lines.map(l=>l.id));let i=1;
      for(const line of added){while(ids.has("S"+i))i++;const id="S"+i++;ids.add(id);lines.push({id,...line});}
      break;
    }
    case "add-silk-label":
    case "update-silk-label":{
      const labels=p.silkLabels??(p.silkLabels=[]);
      let id=edit.id;
      const old=labels.find(l=>l.id===id);
      if(edit.type==="update-silk-label")check(old,"Unknown silk label");
      else{let i=1;while(labels.some(l=>l.id==="L"+i))i++;id="L"+i;}
      const {text,layer,height,width}=edit,at={x:edit.at?.x,y:edit.at?.y};
      const added=silkTextLines({text,layer,height,width,at});
      const owned=new Set(edit.type==="update-silk-label"?old.lineIds:[]);
      const lines=(p.silkscreen??[]).filter(l=>!owned.has(l.id));
      check(lines.length+added.length<=500,"Invalid silkscreen collection: label exceeds 500 lines");
      const used=new Set(lines.map(l=>l.id)),lineIds=[];let i=1;
      for(const line of added){while(used.has("S"+i))i++;const id="S"+i++;used.add(id);lineIds.push(id);lines.push({id,...line});}
      const label={id,text,layer,height,width,at,lineIds};
      if(edit.type==="update-silk-label")labels[labels.indexOf(old)]=label;else labels.push(label);
      p.silkscreen=lines;break;
    }
    case "remove-silk-label":{
      const label=(p.silkLabels??[]).find(l=>l.id===edit.id);
      check(label,"Unknown silk label");
      const owned=new Set(label.lineIds);
      p.silkscreen=p.silkscreen.filter(l=>!owned.has(l.id));
      p.silkLabels=p.silkLabels.filter(l=>l.id!==edit.id);break;
    }
    case "add-silk-line":
    case "update-silk-line":{
      const lines=p.silkscreen??(p.silkscreen=[]);
      let id=edit.id;
      if(edit.type==="add-silk-line"){
        let i=1;while(lines.some(l=>l.id==="S"+i))i++;id="S"+i;
      }else{
        check(lines.some(l=>l.id===id),"Unknown silkscreen line");
        check(!(p.silkLabels??[]).some(l=>l.lineIds.includes(id)),"Edit the owning silk label instead");
      }
      const point=q=>({x:q?.x,y:q?.y});
      const line={id,layer:edit.layer,width:edit.width,from:point(edit.from),to:point(edit.to)};
      if(edit.type==="add-silk-line")lines.push(line);
      else lines[lines.findIndex(l=>l.id===id)]=line;
      break;
    }
    case "remove-silk-line":
      check((p.silkscreen??[]).some(l=>l.id===edit.id),"Unknown silkscreen line");
      check(!(p.silkLabels??[]).some(l=>l.lineIds.includes(edit.id)),"Edit the owning silk label instead");
      p.silkscreen=p.silkscreen.filter(l=>l.id!==edit.id);break;
    case "add-zone":
    case "update-zone":{
      const zones=p.zones??(p.zones=[]);
      let id=edit.id;
      if(edit.type==="add-zone"){
        let i=1;while(zones.some(z=>z.id==="Z"+i))i++;id="Z"+i;
      }else check(zones.some(z=>z.id===id),"Unknown zone");
      const b=edit.bounds;
      const zone={id,net:edit.net,layer:edit.layer,clearance:edit.clearance,bounds:{xMin:b?.xMin,yMin:b?.yMin,xMax:b?.xMax,yMax:b?.yMax}};
      if(edit.type==="add-zone")zones.push(zone);
      else zones[zones.findIndex(z=>z.id===id)]=zone;
      break;
    }
    case "remove-zone":
      check((p.zones??[]).some(z=>z.id===edit.id),"Unknown zone");
      p.zones=p.zones.filter(z=>z.id!==edit.id);break;
    case "add-net":p.nets.push({name:edit.name,pins:[]});break;
    case "rename-net":renameNet(p,edit.name,edit.newName);break;
    // Deliberate logical merge, not automatic routing or a physical connectivity claim.
    case "merge-net":{
      const source=net(),target=p.nets.find(n=>n.name===edit.target);
      check(target&&target!==source,"Choose a different existing target net");
      target.pins.push(...source.pins);
      if(source.schematicWires?.length)target.schematicWires=[...(target.schematicWires??[]),...source.schematicWires];
      if(source.schematicJunctions?.length)target.schematicJunctions=[...(target.schematicJunctions??[]),...source.schematicJunctions];
      if(source.schematicLabels?.length)target.schematicLabels=[...(target.schematicLabels??[]),...source.schematicLabels];
      for(const route of p.routes??[])if(route.net===source.name)route.net=target.name;
      for(const zone of p.zones??[])if(zone.net===source.name)zone.net=target.name;
      p.nets=p.nets.filter(n=>n!==source);
      break;
    }
    case "remove-net":
      check(!(net().schematicWires?.length),"Delete schematic wire layouts before deleting this net");
      check(!(net().schematicLabels?.length),"Delete schematic labels before deleting this net");
      p.nets=p.nets.filter(n=>n.name!==edit.name);break;
    case "set-schematic-label":{
      const pin={ref:edit.ref,pin:edit.pin};
      check(pinExists(p,catalog,pin),"Unknown component pin");
      check(nameOk(edit.name),"Invalid net name");
      const same=q=>q.ref===pin.ref&&q.pin===pin.pin;
      const current=p.nets.find(n=>n.pins.some(same));
      check(!current||current.name===edit.name,"Pin belongs to a different net; merge or reassign explicitly");
      let target=p.nets.find(n=>n.name===edit.name);
      if(!target){target={name:edit.name,pins:[]};p.nets.push(target)}
      if(!current)target.pins.push(pin);
      const labels=target.schematicLabels??(target.schematicLabels=[]);
      if(!labels.some(same))labels.push({...pin});
      break;
    }
    case "set-schematic-junction-label":
    case "remove-schematic-junction-label":{
      const owner=p.nets.find(n=>n.schematicJunctions?.some(j=>j.id===edit.id));
      check(owner,"Unknown schematic junction");
      const same=q=>q.junction===edit.id;
      if(edit.type==="set-schematic-junction-label"){
        check(edit.name===owner.name,"Junction belongs to a different net; rename or merge explicitly");
        const labels=owner.schematicLabels??(owner.schematicLabels=[]);
        if(!labels.some(same))labels.push({junction:edit.id});
      }else{
        check(owner.schematicLabels?.some(same),"Unknown schematic junction label");
        owner.schematicLabels=owner.schematicLabels.filter(q=>!same(q));
        if(!owner.schematicLabels.length)delete owner.schematicLabels;
      }
      break;
    }
    case "remove-schematic-label":{
      const same=q=>q.ref===edit.ref&&q.pin===edit.pin;
      const owner=p.nets.find(n=>n.schematicLabels?.some(same));
      check(owner,"Unknown schematic label");
      owner.schematicLabels=owner.schematicLabels.filter(q=>!same(q));
      if(!owner.schematicLabels.length)delete owner.schematicLabels;
      break;
    }
    // Branch from a real pin into an explicitly selected wire or junction. No
    // intersection inference, no implicit net merge, no changes to PCB geometry.
    case "set-schematic-wire-label":
    case "branch-schematic-wire":
    case "connect-schematic-junction":{
      const labelOnly=edit.type==="set-schematic-wire-label";
      const pin={ref:edit.ref,pin:edit.pin};
      if(!labelOnly)check(pinExists(p,catalog,pin),"Unknown component pin");
      const split=labelOnly||edit.type==="branch-schematic-wire";
      const target=p.nets.find(n=>split?n.schematicWires?.some(w=>w.id===edit.id):n.schematicJunctions?.some(j=>j.id===edit.id));
      check(target,"Unknown schematic wire or junction");
      const current=p.nets.find(n=>n.pins.some(q=>q.ref===pin.ref&&q.pin===pin.pin));
      if(labelOnly)check(edit.name===target.name,"Wire belongs to a different net; rename or merge explicitly");
      else{
        check(!current||current===target,"Pin belongs to a different net; merge explicitly");
        check(Array.isArray(edit.waypoints)&&edit.waypoints.length<=100,"Invalid schematic wire waypoints");
      }
      const wires=target.schematicWires;
      const wireIds=new Set(p.nets.flatMap(n=>(n.schematicWires??[]).map(w=>w.id)));
      const nextId=(ids,prefix)=>{let i=1;while(ids.has(prefix+i))i++;const id=prefix+i;ids.add(id);return id};
      let junction=edit.id;
      if(split){
        const w=wires.find(w=>w.id===edit.id);
        if(!labelOnly)check(![w.from,w.to].some(q=>q.ref===pin.ref&&q.pin===pin.pin),"Choose a pin other than the wire endpoints");
        const endpoint=q=>{
          if(q.junction)return modelToSvg(target.schematicJunctions.find(j=>j.id===q.junction));
          const c=p.components.find(c=>c.ref===q.ref);
          return schematicPinPoint(c.schematic,q.pin,designPartSpec(partFor(catalog,c.lcsc)).pins);
        };
        // An explicitly selected waypoint is promoted, not duplicated. A cursor
        // still selects only an interior segment; never infer a junction from a crossing.
        let index,at,remaining;
        if(Object.hasOwn(edit,"waypointIndex")){
          check(!Object.hasOwn(edit,"cursor"),"Choose a waypoint or a branch cursor, not both");
          index=edit.waypointIndex;
          check(Number.isInteger(index)&&index>=0&&index<w.waypoints.length,"Invalid schematic branch waypoint index");
          at=w.waypoints[index];remaining=w.waypoints.slice(index+1);
        }else{
          const cursor=edit.cursor;
          check(isObject(cursor)&&coord(cursor.x)&&coord(cursor.y),"Invalid branch cursor");
          const inserted=insertSchematicWaypoint(endpoint(w.from),w.waypoints,endpoint(w.to),cursor);
          check(inserted,"Select an interior wire segment away from existing vertices");
          index=inserted.index;at=inserted.waypoints[index];
          check(Math.hypot(at.x-cursor.x,-at.y-cursor.y)<=.75,"Branch cursor is not on the selected wire");
          remaining=w.waypoints.slice(index);
        }
        const ids=new Set(p.nets.flatMap(n=>(n.schematicJunctions??[]).map(j=>j.id)));
        junction=nextId(ids,"J");
        (target.schematicJunctions??(target.schematicJunctions=[])).push({id:junction,...at});
        const end=w.to;
        w.to={junction};w.waypoints=w.waypoints.slice(0,index);
        wires.push({id:nextId(wireIds,"W"),from:{junction},to:end,waypoints:remaining});
      }
      if(labelOnly){
        (target.schematicLabels??(target.schematicLabels=[])).push({junction});
        break;
      }
      check(!wires.some(w=>[w.from,w.to].some(q=>q.junction===junction)&&[w.from,w.to].some(q=>q.ref===pin.ref&&q.pin===pin.pin)),"Schematic branch already exists");
      if(!current)target.pins.push(pin);
      wires.push({id:nextId(wireIds,"W"),from:pin,to:{junction},waypoints:edit.waypoints.map(q=>({x:q?.x,y:q?.y}))});
      break;
    }
    case "move-schematic-junction":{
      const junction=p.nets.flatMap(n=>n.schematicJunctions??[]).find(j=>j.id===edit.id);
      check(junction,"Unknown schematic junction");
      check(coord(edit.x)&&coord(edit.y),"Invalid schematic junction position");
      junction.x=edit.x;junction.y=edit.y;
      break;
    }
    case "update-schematic-wire":{
      const wire=p.nets.flatMap(n=>n.schematicWires??[]).find(w=>w.id===edit.id);
      check(wire,"Unknown schematic wire");
      check(Array.isArray(edit.waypoints)&&edit.waypoints.length<=100,"Invalid schematic wire waypoints");
      wire.waypoints=edit.waypoints.map(q=>({x:q?.x,y:q?.y}));
      break;
    }
    case "remove-schematic-wire":{
      const owner=p.nets.find(n=>n.schematicWires?.some(w=>w.id===edit.id));
      check(owner,"Unknown schematic wire");
      owner.schematicWires=owner.schematicWires.filter(w=>w.id!==edit.id);
      if(!owner.schematicWires.length)delete owner.schematicWires;
      if(owner.schematicJunctions){
        const used=new Set((owner.schematicWires??[]).flatMap(w=>[w.from.junction,w.to.junction]));
        owner.schematicJunctions=owner.schematicJunctions.filter(j=>used.has(j.id));
        if(!owner.schematicJunctions.length)delete owner.schematicJunctions;
      }
      break;
    }
    // Explicit electrical split. Legacy implicit membership is not enough to
    // infer a partition; require a complete drawing graph before cutting.
    case "split-schematic-wire":{
      const owner=p.nets.find(n=>n.schematicWires?.some(w=>w.id===edit.id));
      check(owner,"Unknown schematic wire");
      check(nameOk(edit.newName)&&!p.nets.some(n=>n.name===edit.newName),"Choose an unused valid net name");
      check(!(p.routes??[]).some(t=>t.net===owner.name)&&!(p.zones??[]).some(z=>z.net===owner.name),"Remove PCB routes and zones on this net before splitting");
      const key=schematicEndpointKey;
      const labels=owner.schematicLabels??[], junctions=owner.schematicJunctions??[];
      const groups=wires=>schematicNetGroups(owner,wires);
      check(groups(owner.schematicWires).length===1,"Existing net has implicit or disconnected schematic membership; complete its drawing first");
      const remaining=owner.schematicWires.filter(w=>w.id!==edit.id);
      const partitions=groups(remaining);
      check(partitions.length===2&&partitions.every(g=>owner.pins.some(q=>g.has(key(q)))),"Selected wire does not separate two pin-bearing groups");
      // Keep the existing name on the labelled group, otherwise on the group
      // containing the first pin in the existing logical net.
      const anchor=key(labels[0]??owner.pins[0]);
      const first=partitions.find(g=>g.has(anchor)), second=partitions.find(g=>g!==first);
      const build=(name,g)=>{
        const pins=owner.pins.filter(q=>g.has(key(q)));
        const wires=remaining.filter(w=>g.has(key(w.from)));
        const js=junctions.filter(j=>g.has("junction:"+j.id));
        const ls=labels.filter(q=>g.has(key(q)));
        return {name,pins,...(wires.length?{schematicWires:wires}:{}),...(js.length?{schematicJunctions:js}:{}),...(ls.length?{schematicLabels:ls}:{})};
      };
      p.nets[p.nets.indexOf(owner)]=build(owner.name,first);
      p.nets.push(build(edit.newName,second));
      break;
    }
    case "connect-pins":{
      const endpoints=[edit.from,edit.to];
      for(const pin of endpoints)check(isObject(pin)&&pinExists(p,catalog,pin),"Unknown component pin");
      const same=(a,b)=>a.ref===b.ref&&a.pin===b.pin;
      check(!same(...endpoints),"Choose two different pins");
      const [a,b]=endpoints.map(pin=>p.nets.find(n=>n.pins.some(x=>same(x,pin))));
      check(!a||!b||a===b,"Pins belong to different nets; merge explicitly in the net editor");
      let target=a||b;
      if(!target){
        let i=1;while(p.nets.some(n=>n.name==="Net_"+i))i++;
        target={name:"Net_"+i,pins:[]};p.nets.push(target);
      }
      for(const pin of endpoints)if(!target.pins.some(x=>same(x,pin)))target.pins.push({ref:pin.ref,pin:pin.pin});
      if(edit.waypoints!==undefined){
        check(Array.isArray(edit.waypoints)&&edit.waypoints.length<=100,"Invalid schematic wire waypoints");
        const wires=target.schematicWires??(target.schematicWires=[]);
        check(!wires.some(w=>(same(w.from,endpoints[0])&&same(w.to,endpoints[1]))||(same(w.to,endpoints[0])&&same(w.from,endpoints[1]))),"Schematic wire already exists; delete its layout first");
        const ids=new Set(p.nets.flatMap(n=>(n.schematicWires??[]).map(w=>w.id)));
        let i=1;while(ids.has("W"+i))i++;
        const pin=q=>({ref:q.ref,pin:q.pin});
        wires.push({id:"W"+i,from:pin(endpoints[0]),to:pin(endpoints[1]),waypoints:edit.waypoints.map(q=>({x:q?.x,y:q?.y}))});
      }
      break;
    }
    // Explicit electrical detach, unlike deleting a drawn wire. Preserve other
    // logical members and copper; never infer a net split from a drawing.
    case "disconnect-schematic-pin":{
      const pin={ref:edit.ref,pin:edit.pin};
      check(pinExists(p,catalog,pin),"Unknown component pin");
      const same=q=>q.ref===pin.ref&&q.pin===pin.pin;
      const owner=p.nets.find(n=>n.pins.some(same));
      check(owner,"Pin is not assigned to a net");
      check(!(p.routes??[]).some(t=>same(t.from)||same(t.to)),"Delete attached PCB routes before disconnecting this pin");
      check(!(p.zones??[]).some(z=>z.net===owner.name),"Delete copper zones on this net before disconnecting this pin");
      owner.pins=owner.pins.filter(q=>!same(q));
      if(owner.schematicLabels){
        owner.schematicLabels=owner.schematicLabels.filter(q=>!same(q));
        if(!owner.schematicLabels.length)delete owner.schematicLabels;
      }
      if(owner.schematicWires){
        owner.schematicWires=owner.schematicWires.filter(w=>!same(w.from)&&!same(w.to));
        if(!owner.schematicWires.length)delete owner.schematicWires;
      }
      if(owner.schematicJunctions){
        const used=new Set((owner.schematicWires??[]).flatMap(w=>[w.from.junction,w.to.junction]));
        owner.schematicJunctions=owner.schematicJunctions.filter(j=>used.has(j.id));
        if(!owner.schematicJunctions.length)delete owner.schematicJunctions;
      }
      break;
    }
    case "assign-pin":{
      component();check(pinExists(p,catalog,edit),"Unknown pin");
      const target=edit.name===null?null:net();
      for(const n of p.nets)n.pins=n.pins.filter(x=>x.ref!==edit.ref||x.pin!==edit.pin);
      if(target)target.pins.push({ref:edit.ref,pin:edit.pin});break;
    }
    default:throw new Error("Unsupported edit: "+edit.type);
  }
  return validate(p);
}

// Shared explicit topology. Coordinate coincidence never creates a connection.
const schematicEndpointKey=q=>q.junction!==undefined?"junction:"+q.junction:q.ref+":"+q.pin;
function schematicNetGroups(net,wires=net.schematicWires??[]){
  const key=schematicEndpointKey, labels=net.schematicLabels??[];
  const nodes=[...net.pins.map(key),...(net.schematicJunctions??[]).map(j=>"junction:"+j.id)];
  const adj=new Map(nodes.map(n=>[n,[]]));
  const link=(a,b)=>{adj.get(a).push(b);adj.get(b).push(a)};
  for(const w of wires)link(key(w.from),key(w.to));
  for(let i=1;i<labels.length;i++)link(key(labels[0]),key(labels[i]));
  const seen=new Set(), result=[];
  for(const n of nodes){
    if(seen.has(n))continue;
    const members=new Set([n]), queue=[n];seen.add(n);
    for(let i=0;i<queue.length;i++)for(const v of adj.get(queue[i])){
      if(!seen.has(v)){seen.add(v);members.add(v);queue.push(v)}
    }
    result.push(members);
  }
  return result;
}

// Shared read-only report for AI and browser; not ERC.
export function inspectSchematicConnectivity(project,catalog){
  if(project?.schemaVersion===2)validateDetachedSideProject(project,catalog);
  else validateProject(project,catalog);
  const nets=project.nets.map(n=>{
    const groups=schematicNetGroups(n).map(g=>Array.from(g));
    const hasDrawing=Boolean(n.schematicWires?.length||n.schematicLabels?.length);
    const state=n.pins.length===0?(groups.length?"partial":"empty"):
      groups.length===1?(n.pins.length===1?"single":"complete"):
      hasDrawing?"partial":"implicit";
    return {name:n.name,state,pinCount:n.pins.length,groups};
  });
  return {nets,orderReady:false,scope:"explicit schematic graph only; logical membership unchanged; not ERC/DRC"};
}


// Preliminary electrical advisories, not a complete ERC. Never infer a role
// from a pin name or project-supplied metadata. Exact catalog identities
// and documented pin maps gate each supported active device independently.
export function inspectSchematicElectrical(project,catalog){
  if(project?.schemaVersion===2)validateDetachedSideProject(project,catalog);
  else validateProject(project,catalog);
  const roles=new Map(), membership=new Map(), findings=[];
  const counts={classified:0,unknown:0},supplyPairs=[];
  for(const c of project.components){
    const part=partFor(catalog,c.lcsc), spec=designPartSpec(part);
    const buffer=part.lcsc==="C23654"&&qualifiedManualDraftPart(part);
    const mosfet=qualifiedManualManufacturingPart(part);
    let schmitt=false;
    if(part.lcsc==="C7836"&&part.manufacturer==="Texas Instruments"&&part.manufacturerPart==="SN74LVC1G17DBVR"&&
      part.package==="SOT-23-5"&&part.kind==="ic"&&part.designOnly===true&&part.assembly==="smd"&&
      part.pinCount===5&&part.footprint==="jlcpcb:C7836"){
      try{schmitt=JSON.stringify(documentedPinFunctions(part))===JSON.stringify({"1":"NC","2":"A","3":"GND","4":"Y","5":"VCC"})}
      catch{}
    }
    let opamp=false;
    if(part.lcsc==="C5423"&&part.manufacturer==="Texas Instruments"&&part.manufacturerPart==="LM358DR"&&
      part.package==="SOIC-8"&&part.kind==="ic"&&part.designOnly===true&&part.assembly==="smd"&&
      part.pinCount===8&&part.footprint==="jlcpcb:C5423"){
      try{opamp=JSON.stringify(documentedPinFunctions(part))===JSON.stringify({"1":"OUT1","2":"IN1_N","3":"IN1_P","4":"V_N","5":"IN2_P","6":"IN2_N","7":"OUT2","8":"V_P"})}
      catch{}
    }
    if(buffer||opamp||schmitt)supplyPairs.push({ref:c.ref,pins:opamp?["4","8"]:["3","5"]});
    for(const pin of spec.pins){
      const role=buffer?({"1":"input","2":"input","3":"supply","4":"tri-state-output","5":"supply"})[pin]:
        schmitt?({"1":"no-connect","2":"input","3":"supply","4":"push-pull-output","5":"supply"})[pin]:
        opamp?({"1":"analog-output","2":"input","3":"input","4":"supply","5":"input","6":"input","7":"analog-output","8":"supply"})[pin]:
        mosfet?({"1":"gate","2":"source","3":"drain"})[pin]:
        (part.kind==="resistor"||part.kind==="capacitor")?"passive":"unknown";
      const endpoint=c.ref+":"+pin;
      roles.set(endpoint,role);
      counts[role==="unknown"?"unknown":"classified"]++;
    }
  }
  for(const n of project.nets)for(const pin of n.pins)membership.set(schematicEndpointKey(pin),n);
  for(const [endpoint,role] of roles){
    if(role!=="input"&&role!=="supply"&&role!=="gate")continue;
    const n=membership.get(endpoint);
    if(!n||n.pins.length===1)findings.push({code:"unconnected-required-pin",severity:"advisory",endpoint,role,net:n?.name??null});
  }
  for(const {ref,pins} of supplyPairs){
    const endpoints=pins.map(pin=>ref+":"+pin),n=membership.get(endpoints[0]);
    if(n&&membership.get(endpoints[1])===n)
      findings.push({code:"same-device-supply-net",severity:"advisory",net:n.name,endpoints});
  }
  for(const n of project.nets){
    const keys=n.pins.map(schematicEndpointKey);
    // Only fully classified, load-only signal nets are candidates. A passive,
    // unknown pin, supply, or transistor conduction terminal may be part of
    // an intentional drive path; never infer that path from a net name.
    if(keys.length>1&&keys.every(k=>["input","gate"].includes(roles.get(k))))
      findings.push({code:"input-only-net",severity:"advisory",net:n.name,endpoints:keys});
    const nc=keys.filter(k=>roles.get(k)==="no-connect");
    if(keys.length>1&&nc.length)findings.push({code:"connected-nc-pin",severity:"advisory",net:n.name,endpoints:nc});
    const outputs=keys.filter(k=>["tri-state-output","analog-output","push-pull-output"].includes(roles.get(k)));
    // OE can deliberately arbitrate a bus. Do not report this as a proven short.
    if(outputs.length>1){
      const active=outputs.some(k=>roles.get(k)!=="tri-state-output");
      findings.push({code:active?"shared-active-outputs":"shared-tristate-outputs",severity:"advisory",net:n.name,endpoints:outputs});
    }
  }
  return {counts,findings,orderReady:false,scope:"logical pin-role advisories; no drive, voltage, OE timing, physical connectivity or manufacturing verification"};
}

function inspectProject(p,catalog){
  validateProject(p,catalog);
  const issues=[],assigned=new Set(p.nets.flatMap(n=>n.pins.map(x=>x.ref+":"+x.pin)));
  if(!p.components.length)issues.push("No components");
  for(const c of p.components){
    const spec=designPartSpec(partFor(catalog,c.lcsc));
    if(spec.designOnly)issues.push("Draft-only component; manufacturing unsupported: "+c.ref);
    for(const pin of spec.pins)if(!assigned.has(c.ref+":"+pin))issues.push("Unassigned pin: "+c.ref+":"+pin);
    if(Math.abs(c.pcb.x)>p.board.width/2||Math.abs(c.pcb.y)>p.board.height/2)issues.push("Component center outside board: "+c.ref);
  }
  for(const n of p.nets)if(n.pins.length<2)issues.push("Net has fewer than two pins: "+n.name);
  if(p.silkscreen?.length)issues.push("Silkscreen lines are review geometry; production export unsupported");
  if(p.zones?.length)issues.push("Copper zone outlines are unfilled drafts; independent fill and clearance verification required");
  if(p.routes?.length)issues.push("Manual routes require independent physical connectivity and clearance verification");
  if(p.routes?.some(t=>t.waypoints.some(q=>q.via!==undefined)))issues.push("Two-layer routes require serialized via parity and independent KiCad verification");
  return {issues,orderReady:false,scope:"logical connectivity and center bounds only; no ERC/DRC or footprint verification"};
}

// AI and human edits share the same immutable model and validation gates.
// A transaction binds to an exact ordered JSON snapshot, not merely a project name.
function applyTransaction(project,transaction,catalog,allowFourLayer=false){
  return applyTransactionInternal(project,transaction,catalog,allowFourLayer,false);
}

export function applyDetachedSideTransaction(project,transaction,catalog){
  return applyTransactionInternal(project,transaction,catalog,true,true);
}
function applyTransactionInternal(project,transaction,catalog,allowFourLayer,allowBottom){
  if(allowBottom)validateDetachedSideProject(project,catalog);
  else validateProject(project,catalog,allowFourLayer);
  check(isObject(transaction)&&transaction.version===1,"Unsupported edit transaction version");
  check(isObject(transaction.baseProject)&&JSON.stringify(transaction.baseProject)===JSON.stringify(project),"Stale or different base project");
  check(Array.isArray(transaction.edits)&&transaction.edits.length>=1&&transaction.edits.length<=128,"Transaction requires 1–128 edits");
  check(JSON.stringify(transaction).length<=2000000,"Transaction exceeds size limit");
  let next=project;
  for(let i=0;i<transaction.edits.length;i++){
    try{next=applyEditInternal(next,transaction.edits[i],catalog,allowFourLayer,allowBottom)}
    catch(e){throw new Error("Edit "+(i+1)+": "+e.message)}
  }
  return next;
}

// Search only design-supported registered identities, not live availability.
function searchDesignParts(catalog,query="",kind=""){
  const normalize=v=>String(v).normalize("NFKC").toLowerCase().replace(/[µμ]/g,"u");
  const tokens=normalize(query).trim().split(/\s+/).filter(Boolean);
  return catalog.parts.filter(p=>{
    if(!designPartSpec(p)||(kind&&p.kind!==kind))return false;
    const fields=[p.lcsc,p.manufacturer,p.manufacturerPart,p.kind,p.value,p.package,p.description].map(normalize).join(" ");
    return tokens.every(token=>fields.includes(token));
  });
}
// Portable logical netlist for review and AI/tool handoff. Never a PCB or ERC result.
function exportLogicalNetlist(project,catalog){
  validateProject(project,catalog);
  return serializeLogicalNetlist(project,catalog);
}

export function exportDetachedLogicalNetlist(project,catalog){
  validateDetachedSideProject(project,catalog);
  return serializeLogicalNetlist(project,catalog);
}

function serializeLogicalNetlist(project,catalog){
  const byPin=new Map();
  for(const n of project.nets)for(const p of n.pins)byPin.set(p.ref+":"+p.pin,n.name);
  const cmp=(a,b)=>a<b?-1:a>b?1:0;
  const components=project.components.map(c=>{
    const p=partFor(catalog,c.lcsc),spec=designPartSpec(p);
    return {ref:c.ref,lcsc:c.lcsc,kind:p.kind,manufacturer:p.manufacturer,manufacturerPart:p.manufacturerPart,value:p.value,package:p.package,
      designOnly:spec.designOnly,pins:spec.pins.map(pin=>({pin,net:byPin.get(c.ref+":"+pin)??null}))};
  }).sort((a,b)=>cmp(a.ref,b.ref));
  const nets=project.nets.map(n=>({name:n.name,pins:n.pins.map(p=>({ref:p.ref,pin:p.pin})).sort((a,b)=>cmp(a.ref,b.ref)||Number(a.pin)-Number(b.pin))})).sort((a,b)=>cmp(a.name,b.name));
  return {format:"pcbwb-logical-netlist",version:1,projectName:project.name,orderReady:false,scope:"Logical connectivity only; no electrical pin functions, physical mapping, ERC or DRC verified",components,nets};
}

// Reconstruct a new logical design only. Placement is provisional; no copper or
// manufacturing approval is imported. Both redundant pin representations must agree.
function importLogicalNetlist(data,catalog){
  check(isObject(data)&&data.format==="pcbwb-logical-netlist"&&data.version===1&&data.orderReady===false,"Unsupported logical netlist format or release flag");
  check(Array.isArray(data.components)&&data.components.length<=1000&&Array.isArray(data.nets)&&data.nets.length<=2000,"Invalid logical netlist collections");
  const p=createProject(data.projectName);
  check(typeof data.projectName==="string","Missing logical project name");
  const columns=Math.max(1,Math.ceil(Math.sqrt(data.components.length))),rows=Math.max(1,Math.ceil(data.components.length/columns));
  p.board={width:Math.max(40,columns*12+12),height:Math.max(30,rows*12+12)};
  const pinClaims=new Map();
  for(const [i,c] of data.components.entries()){
    check(isObject(c),"Invalid logical component");
    const part=partFor(catalog,c.lcsc),spec=designPartSpec(part);
    for(const key of ["kind","manufacturer","manufacturerPart","value","package"])
      check(c[key]===part[key],"Catalog identity mismatch: "+c.ref+" / "+key);
    check(c.designOnly===spec.designOnly,"Catalog design-only status mismatch: "+c.ref);
    check(Array.isArray(c.pins)&&c.pins.length===spec.pins.length,"Incomplete logical pin list: "+c.ref);
    for(const pin of c.pins){
      check(isObject(pin)&&spec.pins.includes(pin.pin)&&(pin.net===null||nameOk(pin.net)),"Invalid logical pin claim");
      const key=c.ref+":"+pin.pin;
      check(!pinClaims.has(key),"Duplicate logical pin claim: "+key);
      pinClaims.set(key,pin.net);
    }
    const x=(i%columns-(columns-1)/2)*12,y=((rows-1)/2-Math.floor(i/columns))*12;
    p.components.push({ref:c.ref,lcsc:c.lcsc,schematic:{x,y,rotation:0},pcb:{x,y,rotation:0}});
  }
  p.nets=data.nets.map(n=>{
    check(isObject(n)&&Array.isArray(n.pins)&&n.pins.length<=16000,"Invalid logical net");
    return {name:n.name,pins:n.pins.map(pin=>{
      check(isObject(pin),"Invalid logical net pin");
      return {ref:pin.ref,pin:pin.pin};
    })};
  });
  validateProject(p,catalog);
  const actual=new Map();
  for(const n of p.nets)for(const pin of n.pins)actual.set(pin.ref+":"+pin.pin,n.name);
  for(const [key,net] of pinClaims)check((actual.get(key)??null)===net,"Conflicting logical pin/net membership: "+key);
  return p;
}

export { importLogicalNetlist, exportLogicalNetlist, designPartSpec, canDraftRoute, canEditDraftRoute, withLocalDraftRoutes, createProject, validateProject, applyEdit, inspectProject, applyTransaction, searchDesignParts };

// In-memory immutable snapshot history. Reset at project replacement, never persisted.
export function projectHistory(history,action,project,limit=32){
  if(!Number.isInteger(limit)||limit<1||limit>128)throw Error("Invalid history limit");
  if(action==="reset")return {past:[],current:project,future:[]};
  if(action==="edit")return {past:[...history.past,history.current].slice(-limit),current:project,future:[]};
  if(action==="undo"){
    if(!history.past.length)return history;
    return {past:history.past.slice(0,-1),current:history.past.at(-1),future:[history.current,...history.future].slice(0,limit)};
  }
  if(action==="redo"){
    if(!history.future.length)return history;
    return {past:[...history.past,history.current].slice(-limit),current:history.future[0],future:history.future.slice(1)};
  }
  throw Error("Unknown history action");
}

