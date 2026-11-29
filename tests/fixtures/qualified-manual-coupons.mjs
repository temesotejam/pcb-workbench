// Two deterministic, fully explicit routing coupons built using actual imported
// pad geometry. No router, nominal footprint, or guessed pad assignment.
import {readFileSync} from "node:fs";
import {completePinPads,padPoint} from "../../site/footprint-preview.js";
import {routeCopper,routeEndpoint} from "../../site/route-geometry.js";
import {validateProject} from "../../site/project-model.js";
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),"utf8"));
const catalog=read("../../library/catalog.json"),footprints=read("../../dist/footprint-preview.json");
const width=.25;
function chooseAxis(pads){
  const half=(p,k)=>{
    if(p.shape==="circle")return p.radius;
    const a=p.rotation*Math.PI/180,c=Math.abs(Math.cos(a)),s=Math.abs(Math.sin(a));
    return (k==="x"?p.width*c+p.height*s:p.width*s+p.height*c)/2;
  };
  const margin=k=>Math.min(...pads.flatMap((a,i)=>pads.slice(i+1).map(b=>Math.abs(a[k]-b[k])-Math.max(half(a,k),half(b,k))-width/2)));
  const x=margin("x"),y=margin("y");
  if(Math.max(x,y)<.2)throw Error("Coupon cannot establish separated straight-route lanes using exact pads");
  return x>=y?{x:0,y:1}:{x:1,y:0};
}
function pair(project,lcsc,prefix,pinCount,center,rotation,schY,netNames){
  const pins=Array.from({length:pinCount},(_,i)=>String(i+1));
  const pads=completePinPads(footprints.parts[lcsc]?.pads,pins);
  if(!pads)throw Error("Missing exact imported coupon pads: "+lcsc);
  const local=chooseAxis(pads),a=rotation*Math.PI/180;
  const dx=Math.round(local.x*Math.cos(a)-local.y*Math.sin(a))*8;
  const dy=Math.round(local.x*Math.sin(a)+local.y*Math.cos(a))*8;
  for(const [i,sign] of [-1,1].entries()){
    project.components.push({ref:prefix+(i+1),lcsc,schematic:{x:sign*9,y:schY,rotation:0},
      pcb:{x:center.x+sign*dx,y:center.y+sign*dy,rotation}});
  }
  for(const [i,pin] of pins.entries()){
    const net=netNames[i],from={ref:prefix+"1",pin},to={ref:prefix+"2",pin};
    project.nets.push({name:net,pins:[from,to]});
    const route={id:"T"+(project.routes.length+1),net,layer:"top",width,from,to,waypoints:[]};
    // A numeric user waypoint on the middle of one route exercises serialized
    // geometry parity independently of its two placed endpoints.
    if(project.components.length===4&&i===0){
      const pad=pads.find(p=>p.pin===pin);
      const mid=padPoint({x:center.x,y:center.y,rotation},pad);
      route.waypoints=[{x:mid.x,y:-mid.y}];
    }
    project.routes.push(route);
  }
}
function make(id,mixed){
  const project={schemaVersion:1,name:id,board:{width:60,height:60},components:[],nets:[],routes:[]};
  pair(project,"C65189","Q",3,{x:0,y:mixed?-13:0},mixed?90:0,mixed?-12:0,["GATE","SOURCE","DRAIN"]);
  if(mixed)pair(project,"C17414","R",2,{x:0,y:13},0,12,["AUX_A","AUX_B"]);
  if(process.argv.includes("--vias")||(process.argv.includes("--zones")&&mixed)){
    id+="-vias";project.name=id;
    // Use the first exact pad-to-pad lane; its middle third goes on B.Cu.
    // Quantize via coordinates to the independent Excellon audit resolution.
    const route=project.routes[0],a=routeEndpoint(project,footprints,route.from),b=routeEndpoint(project,footprints,route.to);
    const point=(t,diameter,drill)=>({x:Math.round((a.x+t*(b.x-a.x))*1000)/1000,y:Math.round((a.y+t*(b.y-a.y))*1000)/1000,via:{diameter,drill}});
    route.waypoints=[point(1/3,.6,.3),point(2/3,.7,.4)];
    if(routeCopper(project,footprints,route).segments.map(s=>s.layer).join(",")!=="top,bottom,top")throw Error("Expected two-layer coupon");
  }
  if(process.argv.includes("--mixed-vias")){
    if(!process.argv.includes("--vias"))throw Error("Mixed-vias fixture requires --vias");
    // Keep the via-bearing route; leave a different whole net untouched.
    project.routes.splice(1,1);id+="-mixed";project.name=id;
  }
  if(process.argv.includes("--zones")){
    id="qualified-zone-"+(mixed?2:1);project.name=id;
    const route=project.routes[0],a=routeEndpoint(project,footprints,route.from),b=routeEndpoint(project,footprints,route.to);
    const x=Math.round((a.x+b.x)*500)/1000,y=Math.round((a.y+b.y)*500)/1000;
    project.zones=[{id:"Z1",net:route.net,layer:mixed?"bottom":"top",clearance:.25,
      bounds:{xMin:x-4,yMin:y-4,xMax:x+4,yMax:y+4}}];
  }
  validateProject(project,catalog);
  for(const route of project.routes)routeCopper(project,footprints,route);
  return {id,project};
}
function forced(base,index){
  // Retain the already independently exercised narrow passive crossing.
  // Add a separated qualified MOSFET pair in the upper region; preserve width
  // so the crossing still requires a layer transition.
  const project=read(base);
  const id="qualified-forced-auto-via-"+index;
  project.name=id;project.board.height=84;
  const pads=completePinPads(footprints.parts.C65189?.pads,["1","2","3"]);
  if(!pads)throw Error("Missing qualified exact pads");
  const rotation=chooseAxis(pads).x?90:0;
  pair(project,"C65189","Q",3,{x:0,y:30},rotation,24,["GATE","SOURCE","DRAIN"]);
  if(index===2){
    const route=project.routes.find(r=>r.net==="GATE"),a=routeEndpoint(project,footprints,route.from),b=routeEndpoint(project,footprints,route.to);
    route.waypoints=[1/3,2/3].map(t=>({x:Math.round((a.x+t*(b.x-a.x))*1000)/1000,y:Math.round((a.y+t*(b.y-a.y))*1000)/1000,via:{diameter:.6,drill:.3}}));
  }
  validateProject(project,catalog);
  for(const route of project.routes)routeCopper(project,footprints,route);
  return {id,project};
}
function mixedZone(index){
  const {project}=index===1?make("qualified-manual-1",false):forced("./obstacle-two-layer-multi.json",2);
  const id="qualified-mixed-zone-"+index;
  project.name=id;
  if(index===1)project.routes.splice(1,1);
  const route=project.routes.find(r=>r.net==="GATE");
  const a=routeEndpoint(project,footprints,route.from),b=routeEndpoint(project,footprints,route.to);
  const x=Math.round((a.x+b.x)*500)/1000,y=Math.round((a.y+b.y)*500)/1000;
  const halfWidth=Math.min(4,project.board.width/2-.5-Math.abs(x));
  if(halfWidth<1)throw Error("Insufficient zone width for coupon");
  project.zones=[{id:"Z1",net:route.net,layer:index===1?"top":"bottom",clearance:.25,
    bounds:{xMin:x-halfWidth,yMin:y-4,xMax:x+halfWidth,yMax:y+4}}];
  validateProject(project,catalog);
  return {id,project};
}
console.log(JSON.stringify(process.argv.includes("--mixed-zones")?
  [mixedZone(1),mixedZone(2)]:process.argv.includes("--forced-auto-vias")?
  [forced("./obstacle-two-layer.json",1),forced("./obstacle-two-layer-multi.json",2)]:
  [make("qualified-manual-1",false),make("qualified-manual-2",true)]));
