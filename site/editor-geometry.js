function modelToSvg(p){return {x:p.x,y:-p.y}}

function moveFromDrag(position,start,end,step=.5){
  const snap=n=>Math.max(-10000,Math.min(10000,Math.round(n/step)*step))||0;
  return {x:snap(position.x+end.x-start.x),y:snap(position.y-end.y+start.y),rotation:position.rotation};
}

function fitView(project,view){
  const xs=[-10,10],ys=[-8,8];
  if(view==="pcb"){xs.push(-project.board.width/2,project.board.width/2);ys.push(-project.board.height/2,project.board.height/2)}
  for(const c of project.components){const p=modelToSvg(c[view]);xs.push(p.x);ys.push(p.y)}
  if(view==="schematic")for(const n of project.nets??[])for(const j of n.schematicJunctions??[]){xs.push(j.x);ys.push(-j.y)}
  if(view==="schematic")for(const n of project.nets??[])for(const w of n.schematicWires??[])for(const p of w.waypoints){xs.push(p.x);ys.push(-p.y)}
  if(view==="schematic"){
    const byRef=new Map(project.components.map(c=>[c.ref,c]));
    for(const n of project.nets??[])for(const p of n.schematicLabels??[]){
      const at=p.junction!==undefined
        ? (n.schematicJunctions??[]).find(j=>j.id===p.junction)
        : byRef.get(p.ref)?.schematic;
      if(!at)continue;
      const reach=9+n.name.length;
      xs.push(at.x-reach,at.x+reach);
      ys.push(-at.y-9,-at.y+9);
    }
  }
  const margin=view==="schematic"?10:4;
  const x=Math.min(...xs)-margin,y=Math.min(...ys)-margin;
  return [x,y,Math.max(...xs)+margin-x,Math.max(...ys)+margin-y];
}

function logicalLinks(project){
  const refs=new Set(project.components.map(c=>c.ref)),links=[];
  for(const net of project.nets){
    const connected=[...new Set(net.pins.map(p=>p.ref))].filter(ref=>refs.has(ref));
    for(let i=1;i<connected.length;i++)links.push({name:net.name,from:connected[0],to:connected[i]});
  }
  return links;
}
// Schematic symbol anchors only; never use as physical PCB pad coordinates.
function schematicPinOffset(pin,pins=["1","2"]){
  const i=pins.indexOf(pin);
  if(i<0)throw new Error("Unknown schematic pin");
  if(pins.length===2)return {x:i===0?-3:3,y:0};
  const left=Math.ceil(pins.length/2),isLeft=i<left,count=isLeft?left:pins.length-left,j=isLeft?i:i-left;
  return {x:isLeft?-5:5,y:(j-(count-1)/2)*1.5};
}
function schematicPinPoint(position,pin,pins=["1","2"]){
  const {x,y}=schematicPinOffset(pin,pins);
  const offsets={0:[x,y],90:[y,-x],180:[-x,-y],270:[-y,x]};
  const offset=offsets[position.rotation];
  if(!offset)throw new Error("Invalid schematic rotation");
  return {x:position.x+offset[0],y:-position.y+offset[1]};
}
function schematicLinks(project){
  const refs=new Set(project.components.map(c=>c.ref)),links=[];
  for(const net of project.nets){
    const pins=net.pins.filter(p=>refs.has(p.ref));
    const key=p=>p.junction!==undefined?"junction:"+p.junction:p.ref+":"+p.pin,parents=new Map(pins.map(p=>[key(p),key(p)]));
    for(const j of net.schematicJunctions??[])parents.set(key({junction:j.id}),key({junction:j.id}));
    const root=k=>{while(parents.get(k)!==k)k=parents.get(k);return k};
    const unite=(a,b)=>{const x=root(key(a)),y=root(key(b));if(x===y)return false;parents.set(y,x);return true};
    for(const w of net.schematicWires??[]){
      if(!parents.has(key(w.from))||!parents.has(key(w.to)))continue;
      unite(w.from,w.to);
      links.push({name:net.name,from:w.from,to:w.to,wireId:w.id,waypoints:w.waypoints});
    }
    // A matching explicit net label represents a connection without a drawn wire.
    const labels=(net.schematicLabels??[]).filter(p=>parents.has(key(p)));
    for(let i=1;i<labels.length;i++)unite(labels[0],labels[i]);
    // Dashed fallback links show still-undrawn logical connections only.
    for(let i=1;i<pins.length;i++)if(unite(pins[0],pins[i]))links.push({name:net.name,from:pins[0],to:pins[i]});
  }
  return links;
}

// Insert a layout-only vertex at the nearest point on an existing SVG segment.
// Projection (rather than grid snapping) preserves the drawn shape, including diagonals.
function insertSchematicWaypoint(a,waypoints,b,cursor){
  const finite=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
  if(!Array.isArray(waypoints)||waypoints.length>=100||![a,b,cursor,...waypoints].every(finite))return null;
  const points=[a,...waypoints.map(modelToSvg),b];
  let best=null;
  for(let i=0;i<points.length-1;i++){
    const p=points[i],q=points[i+1],dx=q.x-p.x,dy=q.y-p.y,len2=dx*dx+dy*dy;
    if(!len2)continue;
    const t=Math.max(0,Math.min(1,((cursor.x-p.x)*dx+(cursor.y-p.y)*dy)/len2));
    const x=p.x+t*dx,y=p.y+t*dy,d2=(x-cursor.x)**2+(y-cursor.y)**2;
    if(!best||d2<best.d2)best={i,t,x,y,d2,len2};
  }
  // Avoid effectively duplicate adjacent vertices, even on short segments.
  if(!best||Math.min(best.t,1-best.t)*Math.sqrt(best.len2)<.25||Math.abs(best.x)>10000||Math.abs(best.y)>10000)return null;
  const next=waypoints.map(p=>({x:p.x,y:p.y}));
  next.splice(best.i,0,{x:best.x||0,y:-best.y||0});
  return {index:best.i,waypoints:next};
}
export {modelToSvg,moveFromDrag,fitView,logicalLinks,schematicPinOffset,schematicPinPoint,schematicLinks,insertSchematicWaypoint};

// Bounded advisory: cardinal rectangles and plated outer circles, not DRC.
// Optional reference gap: known same-net pairs are exempt; unassigned pins
// are conservative candidates. This is not a fabrication/netclass rule.
export function sidePadContacts(pads,{pairLimit=100000,reportLimit=40,clearance=0,netByPin=new Map()}={}){
  if(!Number.isFinite(clearance)||clearance<0||clearance>5)throw Error("Invalid advisory clearance");
  const shapes=[],contacts=[],clearances=[];
  let incomplete=false,checked=0,total=0,clearanceTotal=0;
  const positive=n=>Number.isFinite(n)&&n>0;
  for(const p of pads){
    if(!Number.isFinite(p.x)||!Number.isFinite(p.y)){incomplete=true;continue;}
    if(p.shape==="circle"&&positive(p.radius)&&positive(p.drill)){
      shapes.push({...p,kind:"circle",all:true});continue;
    }
    if(p.shape==="rect"&&p.drill===undefined&&["top","bottom"].includes(p.layer)&&
       positive(p.width)&&positive(p.height)&&Number.isFinite(p.rotation)&&p.rotation%90===0){
      const swap=Math.abs(p.rotation%180)===90;
      shapes.push({...p,kind:"rect",hx:(swap?p.height:p.width)/2,hy:(swap?p.width:p.height)/2});
      continue;
    }
    incomplete=true;
  }
  const touches=(a,b)=>{
    const dx=Math.abs(a.x-b.x),dy=Math.abs(a.y-b.y),eps=1e-9;
    if(a.kind==="rect"&&b.kind==="rect")return dx<=a.hx+b.hx+eps&&dy<=a.hy+b.hy+eps;
    if(a.kind==="circle"&&b.kind==="circle")return Math.hypot(dx,dy)<=a.radius+b.radius+eps;
    const c=a.kind==="circle"?a:b,q=a.kind==="rect"?a:b;
    return Math.hypot(Math.max(0,dx-q.hx),Math.max(0,dy-q.hy))<=c.radius+eps;
  };
  const gap=(a,b)=>{
    const dx=Math.abs(a.x-b.x),dy=Math.abs(a.y-b.y);
    if(a.kind==="rect"&&b.kind==="rect")return Math.hypot(Math.max(0,dx-a.hx-b.hx),Math.max(0,dy-a.hy-b.hy));
    if(a.kind==="circle"&&b.kind==="circle")return Math.max(0,Math.hypot(dx,dy)-a.radius-b.radius);
    const c=a.kind==="circle"?a:b,q=a.kind==="rect"?a:b;
    return Math.max(0,Math.hypot(Math.max(0,dx-q.hx),Math.max(0,dy-q.hy))-c.radius);
  };
  scan: for(let i=0;i<shapes.length;i++)for(let j=i+1;j<shapes.length;j++){
    if(checked>=pairLimit){incomplete=true;break scan;}
    checked++;
    const a=shapes[i],b=shapes[j];
    if(!a.all&&!b.all&&a.layer!==b.layer)continue;
    const ka=a.ref+":"+a.pin,kb=b.ref+":"+b.pin;
    if(a.ref!==b.ref&&touches(a,b)){
      total++;
      if(contacts.length<reportLimit)contacts.push({a:ka,b:kb});
    }
    if(clearance>0){
      const na=netByPin.get(ka),nb=netByPin.get(kb);
      if(na&&na===nb)continue;
      const distance=gap(a,b);
      if(distance<clearance-1e-9){
        clearanceTotal++;
        if(clearances.length<reportLimit)clearances.push({a:ka,b:kb,gap:distance});
      }
    }
  }
  return {contacts,total,checked,incomplete,...(clearance>0?{clearances,clearanceTotal}:{})};
}

// Pad-to-track/via reference clearance. Track copper is a round-ended capsule;
// plated pad/via holes are deliberately not subtracted. No physical DRC.
export function sidePadRouteClearances(pads,segments,vias,{clearance=0,netByPin=new Map(),pairLimit=100000,reportLimit=40}={}){
  if(!Number.isFinite(clearance)||clearance<0||clearance>5)throw Error("Invalid advisory clearance");
  const findings=[],shapes=[],copper=[];let total=0,checked=0,incomplete=false;
  if(clearance===0)return {findings,total,checked,incomplete};
  const finite=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
  const positive=n=>Number.isFinite(n)&&n>0;
  const layers=["top","inner1","inner2","bottom"];
  for(const p of pads){
    if(!finite(p)){incomplete=true;continue;}
    if(p.shape==="circle"&&positive(p.radius)&&positive(p.drill)){
      shapes.push({...p,all:true});continue;
    }
    if(p.shape==="rect"&&p.drill===undefined&&["top","bottom"].includes(p.layer)&&positive(p.width)&&positive(p.height)&&Number.isFinite(p.rotation)&&p.rotation%90===0){
      const swap=Math.abs(p.rotation%180)===90;
      shapes.push({...p,hx:(swap?p.height:p.width)/2,hy:(swap?p.width:p.height)/2});continue;
    }
    incomplete=true;
  }
  for(const [index,s] of segments.entries()){
    if(!finite(s.from)||!finite(s.to)||!positive(s.width)||!layers.includes(s.layer)){incomplete=true;continue;}
    copper.push({kind:"segment",index,from:s.from,to:s.to,r:s.width/2,layer:s.layer,net:s.net});
  }
  for(const [index,v] of vias.entries()){
    if(!finite(v)||!positive(v.diameter)||!positive(v.drill)){incomplete=true;continue;}
    copper.push({kind:"via",index,from:v,to:v,r:v.diameter/2,all:true,net:v.net});
  }
  const pointSegment=(p,a,b)=>{
    const dx=b.x-a.x,dy=b.y-a.y,len2=dx*dx+dy*dy;
    const t=len2?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/len2)):0;
    return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
  };
  const rectSegment=(p,a,b)=>{
    // Slab clipping: a centerline intersecting the rectangle has zero distance.
    let lo=0,hi=1,intersects=true;
    for(const [axis,half] of [["x",p.hx],["y",p.hy]]){
      const start=a[axis]-p[axis],delta=b[axis]-a[axis];
      if(delta===0){if(Math.abs(start)>half)intersects=false;continue;}
      const t0=(-half-start)/delta,t1=(half-start)/delta;
      lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));
      if(lo>hi)intersects=false;
    }
    if(intersects)return 0;
    // For disjoint convex segments/rectangle, a closest pair includes a vertex.
    const pointRect=q=>Math.hypot(Math.max(0,Math.abs(q.x-p.x)-p.hx),Math.max(0,Math.abs(q.y-p.y)-p.hy));
    let distance=Math.min(pointRect(a),pointRect(b));
    for(const dx of [-p.hx,p.hx])for(const dy of [-p.hy,p.hy])
      distance=Math.min(distance,pointSegment({x:p.x+dx,y:p.y+dy},a,b));
    return distance;
  };
  scan:for(const p of shapes)for(const c of copper){
    if(checked>=pairLimit){incomplete=true;break scan;}
    checked++;
    if(!p.all&&!c.all&&p.layer!==c.layer)continue;
    const pin=p.ref+":"+p.pin,net=netByPin.get(pin);
    if(net&&net===c.net)continue;
    const gap=Math.max(0,(p.all?pointSegment(p,c.from,c.to)-p.radius:rectSegment(p,c.from,c.to))-c.r);
    if(gap<clearance-1e-9){
      total++;if(findings.length<reportLimit)findings.push({pin,kind:c.kind,index:c.index,gap});
    }
  }
  return {findings,total,checked,incomplete};
}
