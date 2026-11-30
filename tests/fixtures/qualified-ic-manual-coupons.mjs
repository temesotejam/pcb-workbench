// Generate two explicit fanout coupons from actual imported pads, never nominal geometry.
// The second rotates the complete layout and uses a two-via return on B.Cu.
import {readFileSync} from "node:fs";
import {completePinPads,padPoint} from "../../site/footprint-preview.js";
import {routeCopper,routeEndpoint} from "../../site/route-geometry.js";
import {validateProject} from "../../site/project-model.js";
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),"utf8"));
const catalog=read("../../library/catalog.json"),footprints=read("../../dist/footprint-preview.json");
const pins=["1","2","3","4","5"],ic=completePinPads(footprints.parts.C23654?.pads,pins),
  resistor=completePinPads(footprints.parts.C17414?.pads,["1","2"]);
if(!ic||!resistor)throw Error("Missing exact imported IC/resistor pads");
const clean=n=>Math.round(n*1e9)/1e9||0;
const local=(pad,rotation)=>{
  const p=padPoint({x:0,y:0,rotation},pad);return {x:p.x,y:-p.y};
};
const icRotation=[0,90].find(rotation=>{
  const pp=ic.map(p=>local(p,rotation));
  const sides=[-1,1].map(sign=>pp.filter(p=>sign*p.x>.1));
  return sides.map(s=>s.length).sort().join(",")==="2,3"&&sides.every(s=>
    Math.max(...s.map(p=>p.x))-Math.min(...s.map(p=>p.x))<.1&&
    s.every((p,i)=>s.slice(i+1).every(q=>Math.abs(p.y-q.y)>.5)));
});
if(icRotation===undefined)throw Error("Unsupported exact IC pad row geometry");
const pos=(x,y,rotation=0)=>({x:clean(x),y:clean(y),rotation});
const endpoint=(ref,pin)=>({ref,pin});
function make(index){
  const id="qualified-ic-manual-"+index;
  const p={schemaVersion:1,name:id,board:{width:60,height:60},components:[
    {ref:"U1",lcsc:"C23654",schematic:pos(0,0),pcb:pos(0,0,icRotation)}
  ],nets:[],routes:[]};
  const add=(net,from,to,waypoints=[])=>p.routes.push({id:"T"+(p.routes.length+1),net,layer:"top",width:.20,from,to,waypoints});
  const returns=[[],[]];
  for(const [i,pin] of pins.entries()){
    const from=endpoint("U1",pin),a=routeEndpoint(p,footprints,from),sign=Math.sign(a.x),ref="R"+(i+1);
    const rotation=[0,90,180,270].find(rot=>{
      const u=local(resistor.find(q=>q.pin==="1"),rot),v=local(resistor.find(q=>q.pin==="2"),rot);
      return sign*(v.x-u.x)>.5&&Math.abs(v.y-u.y)<1e-5;
    });
    if(rotation===undefined)throw Error("Unsupported resistor pin axis");
    const near=local(resistor.find(q=>q.pin==="1"),rotation);
    // Escape straight out of the fine pitch row before widening the lanes.
    const target={x:sign*12,y:a.y*5};
    p.components.push({ref,lcsc:"C17414",schematic:pos(sign*12,a.y*10),pcb:pos(target.x-near.x,target.y-near.y,rotation)});
    const to=endpoint(ref,"1"),net="SIGNAL_"+pin;
    p.nets.push({name:net,pins:[from,to]});
    add(net,from,to,[{x:clean(a.x+sign*3),y:clean(a.y)}]);
    returns[sign===-1?0:1].push(endpoint(ref,"2"));
  }
  const point=q=>routeEndpoint(p,footprints,q);
  for(const side of returns)side.sort((a,b)=>point(a).y-point(b).y);
  const net="RETURN_TEST";
  p.nets.push({name:net,pins:returns.flat()});
  for(const side of returns)for(let i=1;i<side.length;i++)add(net,side[i-1],side[i]);
  const from=returns[0].at(-1),to=returns[1].at(-1),a=point(from),b=point(to);
  const y=Math.ceil(Math.max(a.y,b.y))+4;
  const w=[{x:clean(a.x),y}];
  if(index===2)for(const t of [1/3,2/3])w.push({x:Math.round((a.x+(b.x-a.x)*t)*1000)/1000,y,via:{diameter:.6,drill:.3}});
  w.push({x:clean(b.x),y});add(net,from,to,w);
  if(index===2){
    for(const c of p.components)c.pcb=pos(-c.pcb.y,c.pcb.x,(c.pcb.rotation+90)%360);
    for(const r of p.routes)r.waypoints=r.waypoints.map(w=>({...w,x:clean(-w.y),y:clean(w.x)}));
  }
  validateProject(p,catalog);
  for(const r of p.routes)routeCopper(p,footprints,r);
  return {id,project:p};
}
// Zone fixtures retain exact manual geometry. Anchor the top zone to a real
// return pad, and the bottom zone to both real route-defined through-vias.
function zoned(index,mixed){
  const {project:p}=make(index),route=p.routes.at(-1);
  if(route.net!=="RETURN_TEST")throw Error("Expected return route");
  const anchors=index===1?[routeEndpoint(p,footprints,route.from)]:route.waypoints.filter(w=>w.via);
  if(anchors.length!==(index===1?1:2))throw Error("Missing zone anchor geometry");
  const bounds={xMin:clean(Math.min(...anchors.map(w=>w.x))-3),xMax:clean(Math.max(...anchors.map(w=>w.x))+3),
    yMin:clean(Math.min(...anchors.map(w=>w.y))-3),yMax:clean(Math.max(...anchors.map(w=>w.y))+3)};
  p.zones=[{id:"Z1",net:route.net,layer:index===1?"top":"bottom",clearance:.25,bounds}];
  if(mixed){
    const count=p.routes.length;
    p.routes=p.routes.filter(t=>t.net!=="SIGNAL_5");
    if(p.routes.length!==count-1)throw Error("Expected one untouched net");
  }
  const id="qualified-ic-"+(mixed?"mixed-zone-":"zone-")+index;p.name=id;
  validateProject(p,catalog);
  return {id,project:p};
}
const fixtures=process.argv.includes("--mixed-zones")?[zoned(1,true),zoned(2,true)]:
  process.argv.includes("--zones")?[zoned(1,false),zoned(2,false)]:[make(1),make(2)];
console.log(JSON.stringify(fixtures));
