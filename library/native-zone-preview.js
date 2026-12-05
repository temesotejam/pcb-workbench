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
// Actual SMD copper outlines from the saved KiCad board, never inferred from a catalog.
// Current native projects are top-side only. Reject unknown geometry instead of drawing a plausible substitute.
export function filledPadGeometry(text,project){
  if(typeof text!=="string"||text.length>limit)throw Error("Invalid pad preview input");
  const {width,height}=project.board??{};
  if(![width,height].every(v=>Number.isFinite(v)&&v>0)||!Array.isArray(project.components))throw Error("Invalid pad preview project");
  const remaining=new Set(project.components.map(c=>c.ref));
  if(remaining.size!==project.components.length)throw Error("Duplicate preview component");
  const footprints=children(parseKicadBoard(text),"footprint"),out=[];
  if(footprints.length!==remaining.size)throw Error("Footprint preview count mismatch");
  const at=n=>{
    const a=one(n,"at");
    if(a.length!==3&&a.length!==4)throw Error("Invalid pad placement");
    const x=numeric(a[1]),y=numeric(a[2]),angle=a.length===4?numeric(a[3]):0;
    if(Math.abs(angle)>360)throw Error("Invalid pad angle");
    return {x,y,angle};
  };
  const clean=v=>Math.abs(v)<1e-12?0:v;
  for(const fp of footprints){
    const refFields=[...children(fp,"property").filter(p=>atom(p[1])==="Reference"),...children(fp,"fp_text").filter(p=>atom(p[1])==="reference")];
    if(refFields.length!==1)throw Error("Invalid footprint reference");
    const ref=atom(refFields[0][2]);
    if(!remaining.delete(ref)||atom(one(fp,"layer")[1])!=="F.Cu")throw Error("Unsupported footprint reference or side");
    const origin=at(fp),a=origin.angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
    const pins=new Set(),pads=children(fp,"pad");
    if(!pads.length||out.length+pads.length>10000)throw Error("Pad preview geometry limit");
    for(const p of pads){
      const pin=atom(p[1]),shape=atom(p[3]),ls=one(p,"layers").slice(1).map(atom);
      if(!/^[1-9][0-9]*$/.test(pin??"")||pins.has(pin)||atom(p[2])!=="smd"||
        !ls.includes("F.Cu")||new Set(ls).size!==ls.length||ls.some(l=>!["F.Cu","F.Mask","F.Paste"].includes(l))||
        ["drill","offset","rect_delta","chamfer","chamfer_ratio","primitives"].some(k=>children(p,k).length))
        throw Error("Unsupported SMD pad geometry");
      pins.add(pin);
      const loc=at(p),sz=one(p,"size"),w=numeric(sz[1]),h=numeric(sz[2]);
      if(sz.length!==3||w<=0||h<=0||Math.max(w,h)>Math.max(width,height))throw Error("Invalid pad dimensions");
      let radius=0;
      if(shape==="circle"){
        if(Math.abs(w-h)>1e-5)throw Error("Invalid circular pad");
        radius=Math.min(w,h)/2;
      }else if(shape==="oval")radius=Math.min(w,h)/2;
      else if(shape==="roundrect"){
        const rr=one(p,"roundrect_rratio"),ratio=numeric(rr[1]);
        if(rr.length!==2||ratio<=0||ratio>.5)throw Error("Invalid roundrect ratio");
        radius=Math.min(w,h)*ratio;
      }else if(shape!=="rect")throw Error("Unsupported pad shape");
      // Footprint-local KiCad offsets use Y down; board-instance pad angle is already absolute CCW.
      const x=clean(origin.x+c*loc.x+s*loc.y-100),y=clean(100-origin.y+s*loc.x-c*loc.y);
      if(Math.abs(x)>width/2+1e-5||Math.abs(y)>height/2+1e-5)throw Error("Pad center outside board");
      out.push({ref,pin,layer:"top",at:[x,y],width:w,height:h,radius,angle:loc.angle});
    }
  }
  if(remaining.size)throw Error("Missing preview footprint");
  return out;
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
  return withCopper?{zones,...filledTrackViaGeometry(boardText,project),pads:filledPadGeometry(boardText,project)}:zones;
}
