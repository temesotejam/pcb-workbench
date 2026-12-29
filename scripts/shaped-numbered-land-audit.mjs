// Read-only, explicit independent land-pattern comparison for shaped review archives.
import {readFileSync,lstatSync} from "node:fs";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
import {auditNativeIndependentOutlines} from "./imported-kicad-outlines.js";

export function auditShapedNumberedLands(model,board,references){
  if(model?.format!=="pcbwb-detached-round-tht-board"||![1,2].includes(model.version)||
     !Array.isArray(model.components)||!model.components.length||model.components.length>64||
     typeof board!=="string"||board.length>32*1024*1024||
     !Array.isArray(references)||!references.length||references.length>100)
    throw Error("Invalid shaped land audit inputs");
  const byId=new Map();
  for(const reference of references){
    const c=createIndependentFootprintCandidate(reference);
    if(byId.has(c.lcsc))throw Error("Duplicate independent supplier reference");
    byId.set(c.lcsc,c);
  }
  const seen=new Set(),entries=[],unreviewed=[];
  for(const {ref,reference:r,pcb} of model.components){
    if(typeof ref!=="string"||!ref||seen.has(ref)||!r)throw Error("Invalid component identity");
    seen.add(ref);
    const c=r.format==="pcbwb-exact-footprint-reference"?byId.get(r.lcsc):null;
    if(!c){unreviewed.push(ref);continue;}
    if(c.manufacturerPart!==r.manufacturerPart||c.package!==r.package)
      throw Error("Independent part identity mismatch: "+ref);
    entries.push({ref,placement:pcb,candidate:c});
  }
  if(!entries.length)throw Error("No independently selected SMD instances");
  const comparison=auditNativeIndependentOutlines(board,entries);
  return {format:"pcbwb-shaped-numbered-land-audit",version:1,...comparison,
    selectedComponents:entries.length,totalComponents:model.components.length,
    unreviewedComponents:unreviewed,allComponentsReviewed:unreviewed.length===0,
    referenceSources:entries.map(({ref,candidate:c})=>({ref,lcsc:c.lcsc,source:c.source,drawing:c.drawing,datum:c.datum})),
    sourceAuthenticated:false,centroidVerified:false,assemblyVerified:false,orderReady:false};
}
const sha=b=>createHash("sha256").update(b).digest("hex");
const decode=b=>new TextDecoder("utf-8",{fatal:true}).decode(b);
function read(path,limit){
  const st=lstatSync(path);
  if(!st.isFile()||!st.size||st.size>limit)throw Error("Invalid land audit file");
  const b=readFileSync(path);
  if(b.length!==st.size)throw Error("Land audit file changed");
  return b;
}
export function auditShapedLandDirectory(directory,referencePath){
  const raw=read(join(directory,"review-manifest.json"),4*1024*1024),m=JSON.parse(decode(raw));
  const bare=m.format==="pcbwb-shaped-plated-fabrication-review";
  if(!bare&&!["pcbwb-shaped-zone-plot-review","pcbwb-shaped-zone-assembly-review","pcbwb-shaped-zone-fill-review"].includes(m.format))
    throw Error("Unsupported shaped review manifest");
  if(m.version!==1||m.status!=="review-only"||m.orderReady!==false||m.manufacturingQualified!==false||
     m.independentDrcExecuted!==true||m.drc?.errors!==0||m.drc?.unconnected!==0)
    throw Error("Expected independent review-only DRC evidence");
  const get=name=>{
    const b=read(join(directory,name),32*1024*1024),record=m.files?.[name];
    if(record?.bytes!==b.length||record?.sha256!==sha(b))throw Error("Shaped land audit file identity mismatch: "+name);
    return b;
  };
  const design=get("design.json"),board=get("reference.kicad_pcb"),refs=read(referencePath,4*1024*1024);
  const parsed=JSON.parse(decode(design)),model=bare?parsed:parsed.design;
  if(m.copperLayers!==(model?.version===2?4:2))throw Error("Shaped land audit layer mismatch");
  return {...auditShapedNumberedLands(model,decode(board),JSON.parse(decode(refs))),
    designSha256:sha(design),boardSha256:sha(board),manifestSha256:sha(raw),referencesSha256:sha(refs),
    archiveAuthenticated:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    if(process.argv.length!==4)throw Error("Usage: node scripts/shaped-numbered-land-audit.mjs REVIEW_DIRECTORY REFERENCES.json");
    const result=auditShapedLandDirectory(process.argv[2],process.argv[3]);
    console.log(JSON.stringify(result,null,2));
    if(!result.allSelectedMatch)process.exitCode=1;
  }catch(e){console.error(e.message);process.exitCode=1;}
}
