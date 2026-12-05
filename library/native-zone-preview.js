// Read-only preview from the verified hosted ZIP; never modifies the design.
import {unzipSync} from "fflate";
import {parseKicadBoard} from "../scripts/imported-kicad-outlines.js";
const limit=8*1024*1024;
const layers={top:"F.Cu",inner1:"In1.Cu",inner2:"In2.Cu",bottom:"B.Cu"};
const children=(n,k)=>n.filter(v=>Array.isArray(v)&&v[0]===k);
const one=(n,k)=>{const a=children(n,k);if(a.length!==1)throw Error("Invalid "+k);return a[0]};
const atom=s=>typeof s==="string"?s.replace(/^"|"$/g,""):null;
const numeric=s=>{if(typeof s!=="string"||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)||!Number.isFinite(Number(s)))throw Error("Invalid zone coordinate");return Number(s)};
export function filledZoneGeometry(text,project,parity){
  if(typeof text!=="string"||text.length>limit||!Array.isArray(project.zones)||!Array.isArray(parity)||parity.length!==project.zones.length)throw Error("Invalid fill preview input");
  const zones=new Map(project.zones.map(z=>[z.id,z]));
  const evidence=new Map(parity.map(z=>[z.id,z]));
  if(zones.size!==project.zones.length||evidence.size!==zones.size)throw Error("Duplicate zone identity");
  const output=[];let total=0;
  for(const z of children(parseKicadBoard(text),"zone")){
    const id=atom(one(z,"name")[1]),expected=zones.get(id),p=evidence.get(id);
    const layer=atom(one(z,children(z,"layer").length?"layer":"layers")[1]);
    if(!expected||!p||layer!==layers[expected.layer]||p.layer!==layer||p.net!==expected.net)throw Error("Zone preview identity mismatch");
    const polygons=children(z,"filled_polygon");
    if(!polygons.length||polygons.length!==p.filledPolygons)throw Error("Zone polygon count mismatch");
    const contours=polygons.map(poly=>{
      if(atom(one(poly,"layer")[1])!==layer)throw Error("Zone polygon layer mismatch");
      const pts=one(poly,"pts"),xy=children(pts,"xy");
      total+=xy.length;
      if(total>100000||xy.length<3||xy.length!==pts.length-1)throw Error("Zone preview geometry limit");
      return xy.map(q=>{
        if(q.length!==3)throw Error("Invalid zone vertex");
        const x=numeric(q[1])-100,y=100-numeric(q[2]),b=expected.bounds,e=1e-5;
        if(x<b.xMin-e||x>b.xMax+e||y<b.yMin-e||y>b.yMax+e)throw Error("Zone vertex outside design bounds");
        return [x,y];
      });
    });
    output.push({id,net:expected.net,layer:expected.layer,contours});
    zones.delete(id);
  }
  if(zones.size)throw Error("Missing filled zone");
  return output;
}
// Display actual serialized copper from the same hash-verified board.
// This is a read-only track/via overlay, not another DRC or pad audit.
export function filledTrackViaGeometry(text,project){
  if(typeof text!=="string"||text.length>limit)throw Error("Invalid copper preview input");
  const {width,height}=project.board??{};
  if(![width,height].every(v=>Number.isFinite(v)&&v>0))throw Error("Invalid preview board dimensions");
  const board=parseKicadBoard(text),segments=children(board,"segment"),vias=children(board,"via");
  if(children(board,"arc").length||segments.length+vias.length>10000)throw Error("Unsupported copper overlay geometry");
  const layerMap=new Map(Object.entries(layers).map(([k,v])=>[v,k]));
  const point=(n,k)=>{
    const p=one(n,k);
    if(p.length!==3)throw Error("Invalid copper point");
    const x=numeric(p[1])-100,y=100-numeric(p[2]);
    if(Math.abs(x)>width/2+1e-5||Math.abs(y)>height/2+1e-5)throw Error("Copper point outside board");
    return [x,y];
  };
  const size=(n,k)=>{
    const a=one(n,k),v=numeric(a[1]);
    if(a.length!==2||v<=0||v>Math.max(width,height))throw Error("Invalid copper dimension");
    return v;
  };
  return {
    segments:segments.map(n=>{
      const a=one(n,"layer"),layer=layerMap.get(atom(a[1]));
      if(a.length!==2||!layer)throw Error("Invalid copper layer");
      return {layer,from:point(n,"start"),to:point(n,"end"),width:size(n,"width")};
    }),
    vias:vias.map(n=>{
      const a=one(n,"layers").slice(1).map(atom);
      if(a.length!==2||a[0]!=="F.Cu"||a[1]!=="B.Cu"||n.includes("blind")||n.includes("micro"))throw Error("Unsupported via span");
      const diameter=size(n,"size"),drill=size(n,"drill");
      if(drill>=diameter)throw Error("Invalid via annulus");
      return {at:point(n,"at"),diameter,drill};
    })
  };
}
export async function readFilledZonePreview(bytes,project,sourceHash,hash,withCopper=false){
  const wanted=new Set(["source-project.json","review/manifest.json","review/filled-4layer.kicad_pcb"]);
  const seen=new Set();
  let total=0;
  const entries=unzipSync(bytes,{filter(f){
    if(!wanted.has(f.name))return false;
    total+=f.originalSize;
    if(seen.has(f.name)||f.originalSize<=0||f.originalSize>limit||total>2*limit)throw Error("Invalid preview archive size");
    seen.add(f.name);return true;
  }});
  if(seen.size!==wanted.size||Object.keys(entries).length!==wanted.size)throw Error("Missing preview evidence");
  const source=entries["source-project.json"],board=entries["review/filled-4layer.kicad_pcb"];
  const decode=b=>new TextDecoder("utf-8",{fatal:true}).decode(b);
  const report=JSON.parse(decode(entries["review/manifest.json"]));
  if(await hash(source)!==sourceHash||report.orderReady!==false||report.zoneFiles?.["filled-4layer.kicad_pcb"]!==await hash(board))throw Error("Zone preview hash mismatch");
  const boardText=decode(board),zones=filledZoneGeometry(boardText,project,report.zoneParity);
  return withCopper?{zones,...filledTrackViaGeometry(boardText,project)}:zones;
}
