// Strict subset of exact imported Circuit JSON: numbered rectangular or circular top SMD pads; pill pads only for reference previews.
 // Unsupported or ambiguous data must never become fabricated pad geometry.
export function normalizeFootprint(elements,expectedPins=2,{allowPill=false}={}){
  if(!Number.isInteger(expectedPins)||expectedPins<2||expectedPins>16)throw new Error("Unsupported expected pin count");
  if(!Array.isArray(elements))throw new Error("Invalid footprint elements");
  const physical=elements.filter(e=>e.type==="pcb_smtpad"||e.type==="pcb_plated_hole"||e.type==="pcb_hole");
  if(physical.length!==expectedPins||physical.some(e=>e.type!=="pcb_smtpad"||e.layer!=="top"))throw new Error("Unsupported footprint pad count or layer");
  const pads=physical.map(e=>{
    const pins=[...new Set((Array.isArray(e.port_hints)?e.port_hints:[]).map(h=>String(h).match(/^(?:pin)?([1-9][0-9]*)$/i)?.[1]).filter(Boolean))];
    if(pins.length!==1||Number(pins[0])>expectedPins||!Number.isFinite(e.x)||!Number.isFinite(e.y))throw new Error("Ambiguous pad identity or position");
    const p={pin:pins[0],x:e.x,y:e.y,shape:e.shape,rotation:0};
    if(e.shape==="rect"||e.shape==="rotated_rect"){
      if(!Number.isFinite(e.width)||e.width<=0||!Number.isFinite(e.height)||e.height<=0)throw new Error("Invalid rectangular pad dimensions");
      if(e.shape==="rotated_rect"){
        if(!Number.isFinite(e.ccw_rotation))throw new Error("Missing pad rotation");
        p.rotation=e.ccw_rotation;
      }
      return {...p,width:e.width,height:e.height};
    }
    if(allowPill&&e.shape==="pill"){
      if(![e.width,e.height,e.radius].every(n=>Number.isFinite(n)&&n>0)||e.radius>Math.min(e.width,e.height)/2+1e-8||!(e.ccw_rotation===undefined||Number.isFinite(e.ccw_rotation)))throw new Error("Invalid pill pad dimensions or rotation");
      return {...p,width:e.width,height:e.height,radius:e.radius,rotation:e.ccw_rotation??0};
    }
    if(e.shape==="circle"&&Number.isFinite(e.radius)&&e.radius>0)return {...p,radius:e.radius};
    throw new Error("Unsupported pad shape: "+e.shape);
  });
  if(new Set(pads.map(p=>p.pin)).size!==expectedPins)throw new Error("Duplicate pad pin");
  return pads.sort((a,b)=>Number(a.pin)-Number(b.pin));
}
// Canonical top-view model: flip the local X axis first, then rotate CCW.
// This is a model convention, not a JLCPCB placement-angle conversion.
export function pcbPlacementSide(position){
  const side=position?.side===undefined?"top":position.side;
  if(side!=="top"&&side!=="bottom")throw Error("Unsupported PCB placement side");
  return side;
}
export function placedPadGeometry(position,pad){
  const layer=pcbPlacementSide(position);
  if(![position.x,position.y,position.rotation,pad.x,pad.y].every(Number.isFinite)||
     !(pad.rotation===undefined||Number.isFinite(pad.rotation)))throw Error("Invalid placed pad geometry");
  const mirror=layer==="bottom"?-1:1;
  const a=position.rotation*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  const clean=n=>Math.abs(n)<1e-12?0:n;
  const angle=position.rotation+mirror*(pad.rotation??0);
  return {x:clean(position.x+mirror*pad.x*c-pad.y*s),
    y:clean(position.y+mirror*pad.x*s+pad.y*c),
    rotation:((angle%360)+360)%360,layer};
}
// Existing public/native design paths remain top-only until all consumers support both sides.
export function padPoint(position,pad){
  if(pcbPlacementSide(position)!=="top")throw Error("Bottom pad placement requires explicit side-aware geometry");
  const {x,y}=placedPadGeometry(position,pad);
  return {x,y:-y||0};
}
// No center-based fallback: absence of a verified geometry is visibly incomplete.
// Only routes successfully rendered by the caller count as draft connectivity.
// This is graph bookkeeping, NOT physical clearance/short/continuity verification.
// Optional explicit draft-part pins permit reference-only links; never route targets.
export function pcbPadLinks(project,footprints,renderedRoutes=[],previewPinsByRef=new Map()){
  const byRef=new Map(project.components.map(c=>[c.ref,c]));
  const links=[];
  const key=p=>p.ref+":"+p.pin;
  const previewByRef=new Map();
  for(const [ref,pins] of previewPinsByRef){
    const component=byRef.get(ref);
    if(!component)continue;
    const pads=completePinPads(footprints?.parts?.[component.lcsc]?.previewPads,pins,true);
    if(pads)previewByRef.set(ref,new Map(pads.map(p=>[p.pin,p])));
  }
  const byNet=new Map();
  for(const route of renderedRoutes){
    if(!byNet.has(route.net))byNet.set(route.net,[]);
    byNet.get(route.net).push(route);
  }
  for(const net of project.nets){
    const endpoints=net.pins.map(p=>{
      const component=byRef.get(p.ref),preview=previewPinsByRef.has(p.ref);
      const pad=preview?previewByRef.get(p.ref)?.get(p.pin):footprints?.parts?.[component?.lcsc]?.pads?.find(q=>q.pin===p.pin);
      return pad?{...p,pad,...(preview?{preview:true}:{})}:null;
    });
    if(endpoints.some(p=>!p))continue;
    if(endpoints.length<2)continue;
    const parent=new Map(endpoints.map(p=>[key(p),key(p)]));
    const find=id=>{
      let root=id;
      while(parent.get(root)!==root)root=parent.get(root);
      while(id!==root){const next=parent.get(id);parent.set(id,root);id=next}
      return root;
    };
    for(const route of byNet.get(net.name)??[]){
      const a=key(route.from),b=key(route.to);
      if(parent.has(a)&&parent.has(b)&&!previewPinsByRef.has(route.from.ref)&&!previewPinsByRef.has(route.to.ref))parent.set(find(b),find(a));
    }
    // Draw one link between each distinct routed group, retaining the stable
    // net pin order. Avoid implying that an unrenderable route is connected.
    const groups=new Map();
    for(const endpoint of endpoints){
      const root=find(key(endpoint));
      if(!groups.has(root))groups.set(root,endpoint);
    }
    const reps=[...groups.values()];
    const preview=endpoints.some(p=>p.preview);
    for(let i=1;i<reps.length;i++)links.push({name:net.name,from:reps[0],to:reps[i],...(preview?{preview:true}:{})});
  }
  return links;
}

// Require a complete and unambiguous pin set before drawing reference links.
export function completePinPads(raw,pins,allowPill=false){
  const allowed=new Set(pins);
  const good=p=>p&&allowed.has(p.pin)&&[p.x,p.y,p.rotation].every(Number.isFinite)&&(
    (p.shape==="circle"&&Number.isFinite(p.radius)&&p.radius>0)||
    (["rect","rotated_rect"].includes(p.shape)&&[p.width,p.height].every(n=>Number.isFinite(n)&&n>0))||
    (allowPill&&p.shape==="pill"&&[p.width,p.height,p.radius].every(n=>Number.isFinite(n)&&n>0)&&p.radius<=Math.min(p.width,p.height)/2+1e-8));
  const complete=Array.isArray(raw)&&raw.length===pins.length&&raw.every(good)&&new Set(raw.map(p=>p.pin)).size===pins.length;
  return complete?raw:null;
}

// Read-only logical/physical pin correspondence. Never promotes preview geometry to routable pads.
export function inspectPinGeometry(component,pins,nets,footprint,designOnly){
  const pads=completePinPads(designOnly?footprint?.previewPads:footprint?.pads,pins,designOnly);
  const byPin=new Map((pads??[]).map(p=>[p.pin,p]));
  const byNet=new Map();
  for(const net of nets)for(const p of net.pins)if(p.ref===component.ref)byNet.set(p.pin,net.name);
  return pins.map(pin=>{
    const pad=byPin.get(pin),net=byNet.get(pin)??null;
    if(!pad)return {pin,net,status:"unavailable"};
    const point=padPoint(component.pcb,pad);
    return {pin,net,status:designOnly?"preview-only":"imported",local:{x:pad.x,y:pad.y},board:{x:point.x,y:-point.y},rotation:((component.pcb.rotation+pad.rotation)%360+360)%360,
      shape:pad.shape,...(pad.shape==="circle"?{diameter:2*pad.radius}:{width:pad.width,height:pad.height,...(pad.shape==="pill"?{radius:pad.radius}:{})})};
  });
}

const positiveRoutingDimension=n=>Number.isFinite(n)&&n>0;
// The pinned rectangle-only solver uses an oriented OUTER bound, not a
// substitute copper pad. Its centered inscribed disk remains inside every
// supported rounded rectangle. Never shrink the bound to gain routability.
export function padObstacle(pad,center,componentRotation,connectedTo=[],{allowPill=false}={}){
  if(!pad||![center?.x,center?.y,componentRotation].every(Number.isFinite)||
     !Array.isArray(connectedTo))throw Error("Invalid routing pad geometry");
  let width,height,rotation;
  if(pad.shape==="circle"&&positiveRoutingDimension(pad.radius)){
    width=height=2*pad.radius;rotation=0;
  }else if((["rect","rotated_rect"].includes(pad.shape)||(allowPill&&pad.shape==="pill"))&&
      positiveRoutingDimension(pad.width)&&positiveRoutingDimension(pad.height)&&Number.isFinite(pad.rotation)){
    if(pad.shape==="pill"&&(!positiveRoutingDimension(pad.radius)||pad.radius>Math.min(pad.width,pad.height)/2+1e-8))
      throw Error("Invalid rounded routing pad radius");
    width=pad.width;height=pad.height;rotation=componentRotation+pad.rotation;
  }else throw Error("Unsupported routing pad geometry");
  if(![width,height,rotation].every(Number.isFinite))throw Error("Invalid routing pad geometry");
  return {type:"rect",layers:["top"],center:{x:center.x,y:center.y},width,height,ccwRotationDegrees:rotation,connectedTo:[...connectedTo]};
}
