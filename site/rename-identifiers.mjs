// Internal identifier changes on the private project clone owned by applyEdit.
// Geometry, part identities, pins, and object IDs are never regenerated.
export function renameComponentReference(p,ref,newRef){
  const c=p.components.find(c=>c.ref===ref);
  if(!c)throw Error("Unknown component: "+ref);
  if(typeof newRef!=="string"||!/^[RCQUJ][1-9][0-9]{0,5}$/.test(newRef)||newRef[0]!==c.ref[0])throw Error("Invalid component reference or prefix");
  if(newRef===ref)return;
  if(p.components.some(x=>x.ref===newRef))throw Error("Component reference already exists: "+newRef);
  c.ref=newRef;
  for(const n of p.nets)for(const pin of n.pins)if(pin.ref===ref)pin.ref=newRef;
  for(const route of p.routes??[])for(const pin of [route.from,route.to])if(pin.ref===ref)pin.ref=newRef;
  for(const n of p.nets)for(const wire of n.schematicWires??[])for(const pin of [wire.from,wire.to])if(pin.ref===ref)pin.ref=newRef;
  for(const n of p.nets)for(const pin of n.schematicLabels??[])if(pin.ref===ref)pin.ref=newRef;
}

export function renameNet(p,name,newName){
  const n=p.nets.find(n=>n.name===name);
  if(!n)throw Error("Unknown net: "+name);
  if(typeof newName!=="string"||!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(newName))throw Error("Invalid net name");
  if(newName===name)return;
  if(p.nets.some(x=>x.name===newName))throw Error("Net name already exists: "+newName);
  n.name=newName;
  for(const route of p.routes??[])if(route.net===name)route.net=newName;
  for(const zone of p.zones??[])if(zone.net===name)zone.net=newName;
}
