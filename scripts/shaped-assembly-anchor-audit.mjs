// Independent KiCad position audit of an existing detached shaped assembly reference.
// Read-only, deliberately not a JLCPCB centroid, rotation or supplier qualification.
import {readFileSync,lstatSync} from "node:fs";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {shapedAssemblyReference} from "./shaped-assembly-reference.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const sha=data=>createHash("sha256").update(data).digest("hex");
const limit=4*1024*1024;
const number=value=>{
  if(typeof value!=="string"||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value))throw Error("Invalid KiCad position number");
  const n=Number(value);
  if(!Number.isFinite(n)||Math.abs(n)>10100)throw Error("Invalid KiCad position number");
  return n;
};
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=.000002;
const angleNear=(a,b)=>Math.min(((a-b)%360+360)%360,((b-a)%360+360)%360)<=.000002;

export function verifyShapedPositionRows(model,actual){
  if(![1,2].includes(model?.version)||!Array.isArray(model.components)||!model.components.length||
     model.components.length>64||!actual||typeof actual!=="object"||Array.isArray(actual)||
     Object.keys(actual).length!==model.components.length)throw Error("Shaped position count mismatch");
  const seen=new Set(),positions=[];
  for(const {ref,pcb} of model.components){
    if(typeof ref!=="string"||seen.has(ref)||!Object.hasOwn(actual,ref)||!pcb||
       !Number.isFinite(pcb.x)||!Number.isFinite(pcb.y)||![0,90,180,270].includes(pcb.rotation))
      throw Error("Shaped position reference mismatch");
    seen.add(ref);
    const p=actual[ref];
    if(!p||p.Ref!==ref||!["top","front"].includes(String(p.Side).toLowerCase()))
      throw Error("Shaped position side/reference mismatch: "+ref);
    const x=number(p.PosX),y=number(p.PosY),angle=number(p.Rot);
    if(!near(x,100+pcb.x)||!near(y,pcb.y-100)||!angleNear(angle,pcb.rotation))
      throw Error("Shaped KiCad position mismatch: "+ref);
    positions.push({ref,modelXmm:pcb.x,modelYmm:pcb.y,modelRotationDeg:pcb.rotation,
      kiCadXmm:x,kiCadYmm:y,kiCadRotationDeg:angle,side:"Top"});
  }
  return positions;
}

function readBounded(dir,name){
  const path=join(dir,name),st=lstatSync(path);
  if(!st.isFile()||!st.size||st.size>limit)throw Error("Invalid shaped assembly audit input: "+name);
  const b=readFileSync(path);
  if(b.length!==st.size)throw Error("Shaped assembly input changed: "+name);
  return b;
}
const decode=b=>new TextDecoder("utf-8",{fatal:true}).decode(b);
const equalFields=(a,b)=>a&&typeof a==="object"&&Object.keys(a).length===Object.keys(b).length&&
  Object.entries(b).every(([k,v])=>Object.hasOwn(a,k)&&a[k]===v);

// Shared independent position adapter for both bare and filled review boards.
export function auditShapedPositionBoard(model,board){
  if(!Buffer.isBuffer(board)||!board.length||board.length>32*1024*1024)throw Error("Invalid shaped position board");
  // Reuse the independent KiCad CLI adapter, not the board serializer or JS anchor parser.
  const result=JSON.parse(execFileSync("python3",["-c",
    "import json,sys; from scripts.workspace_assembly_position import export_positions,rows,POS_HEADER,digest; v,b=export_positions(sys.stdin.buffer.read()); print(json.dumps({'version':v,'positions':rows(b,POS_HEADER),'sha256':digest(b)}))"],
    {cwd:root,input:board,encoding:"utf8",timeout:90000,maxBuffer:limit,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}}));
  if(!/^10\./.test(result.version)||!/^[a-f0-9]{64}$/.test(result.sha256))throw Error("Invalid KiCad position evidence");
  const positions=verifyShapedPositionRows(model,result.positions);
  return {positions,kiCadVersion:result.version,kiCadPositionsSha256:result.sha256};
}

export function auditShapedAssemblyDirectory(directory){
  const raw=readBounded(directory,"review-manifest.json"),manifest=JSON.parse(decode(raw));
  if(manifest.format!=="pcbwb-shaped-plated-fabrication-review"||manifest.version!==1||
     manifest.status!=="review-only"||manifest.orderReady!==false||manifest.manufacturingQualified!==false||
     manifest.independentDrcExecuted!==true||manifest.drc?.errors!==0||manifest.drc?.unconnected!==0||
     !manifest.assemblyReference)throw Error("Explicit shaped assembly reference review required");
  const get=name=>{
    const b=readBounded(directory,name);
    if(!equalFields(manifest.files?.[name],{bytes:b.length,sha256:sha(b)}))
      throw Error("Shaped assembly file identity mismatch: "+name);
    return b;
  };
  const design=get("design.json"),model=JSON.parse(decode(design)),board=get("reference.kicad_pcb");
  const parts=get("REFERENCE_ONLY-parts.csv"),placement=get("REFERENCE_ONLY-placement.csv");
  const revision=sha(design);
  if(manifest.copperLayers!==(model.version===2?4:2))throw Error("Shaped assembly layer mismatch");
  const {partsCsv,placementCsv,...expected}=shapedAssemblyReference(model,decode(board),revision);
  if(!equalFields(manifest.assemblyReference,expected)||decode(parts)!==partsCsv||decode(placement)!==placementCsv)
    throw Error("Shaped assembly reference differs from design and board");
  const {positions,kiCadVersion,kiCadPositionsSha256}=auditShapedPositionBoard(model,board);
  return {format:"pcbwb-shaped-independent-anchor-audit",version:1,designSha256:revision,boardSha256:sha(board),
    manifestSha256:sha(raw),partsSha256:sha(parts),placementSha256:sha(placement),kiCadPositionsSha256,
    kiCadVersion,components:positions.length,positions,anchorParity:true,modelAngleParity:true,
    supplierAuthenticated:false,centroidVerified:false,rotationQualified:false,assemblyVerified:false,orderReady:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    if(process.argv.length!==3)throw Error("Usage: node scripts/shaped-assembly-anchor-audit.mjs REVIEW_DIRECTORY");
    console.log(JSON.stringify(auditShapedAssemblyDirectory(process.argv[2]),null,2));
  }catch(e){console.error(e.message);process.exitCode=1;}
}
