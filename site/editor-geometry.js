function modelToSvg(p){return {x:p.x,y:-p.y}}

function moveFromDrag(position,start,end,step=.5){
  const snap=n=>Math.max(-10000,Math.min(10000,Math.round(n/step)*step))||0;
  return {x:snap(position.x+end.x-start.x),y:snap(position.y-end.y+start.y),rotation:position.rotation};
}

function fitView(project,view){
  const xs=[-10,10],ys=[-8,8];
  if(view==="pcb"){xs.push(-project.board.width/2,project.board.width/2);ys.push(-project.board.height/2,project.board.height/2)}
  for(const c of project.components){const p=modelToSvg(c[view]);xs.push(p.x);ys.push(p.y)}
  if(view==="schematic")for(const n of project.nets??[])for(const w of n.schematicWires??[])for(const p of w.waypoints){xs.push(p.x);ys.push(-p.y)}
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
    const key=p=>p.ref+":"+p.pin,parents=new Map(pins.map(p=>[key(p),key(p)]));
    const root=k=>{while(parents.get(k)!==k)k=parents.get(k);return k};
    const unite=(a,b)=>{const x=root(key(a)),y=root(key(b));if(x===y)return false;parents.set(y,x);return true};
    for(const w of net.schematicWires??[]){
      if(!parents.has(key(w.from))||!parents.has(key(w.to)))continue;
      unite(w.from,w.to);
      links.push({name:net.name,from:w.from,to:w.to,wireId:w.id,waypoints:w.waypoints});
    }
    // Dashed fallback links show still-undrawn logical connections only.
    for(let i=1;i<pins.length;i++)if(unite(pins[0],pins[i]))links.push({name:net.name,from:pins[0],to:pins[i]});
  }
  return links;
}
export {modelToSvg,moveFromDrag,fitView,logicalLinks,schematicPinOffset,schematicPinPoint,schematicLinks};
