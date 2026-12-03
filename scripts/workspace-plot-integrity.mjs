// Offline review bundle integrity, not Gerber geometry or manufacturing approval.
import {openSync,closeSync,fstatSync,readSync,readdirSync,lstatSync,constants} from "node:fs";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";

const MAX=32*1024*1024, JSON_MAX=4*1024*1024;
const digest=b=>createHash("sha256").update(b).digest("hex");
const hex=s=>typeof s==="string"&&/^[0-9a-f]{64}$/.test(s);
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const nameOK=s=>typeof s==="string"&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,179}$/.test(s);
const required=["reference.kicad_pcb","reference.kicad_dru","drc.json"];
const reject=message=>{throw Error(message)};
function boundedRead(path,limit=MAX){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NONBLOCK|constants.O_NOFOLLOW);
  try{
    const stat=fstatSync(fd);
    if(!stat.isFile()||stat.size<1||stat.size>limit)reject("Invalid review file: "+path);
    const chunks=[];let total=0;
    for(;;){const b=Buffer.alloc(Math.min(65536,limit+1-total));const n=readSync(fd,b,0,b.length,null);if(!n)break;
      chunks.push(b.subarray(0,n));total+=n;if(total>limit)reject("Review file exceeds limit: "+path);}
    if(total!==stat.size)reject("Review file changed while reading: "+path);
    return Buffer.concat(chunks,total);
  }finally{closeSync(fd);}
}
const json=b=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));
const ascii=b=>{if(b.some(x=>x>127))reject("Non-ASCII plot");return b.toString("ascii")};

export function verifyPlotIntegrity(root,expected){
  if(!lstatSync(root).isDirectory())reject("Expected non-symlink review directory");
  const m=json(boundedRead(join(root,"manifest.json"),JSON_MAX));
  const silk=m?.format==="pcbwb-saved-workspace-silkscreen-review";
  const mask=silk||m?.format==="pcbwb-saved-workspace-mask-paste-review";
  const explicit=expected.maskPasteSettingsSha256!==undefined;
  if(!obj(m)||(!mask&&m.format!=="pcbwb-saved-workspace-copper-review")||m.version!==1||
    m.scope!==(silk?"copper-outline-drill-mask-paste-silkscreen-review-only":mask?"copper-outline-drill-mask-paste-review-only":"copper-outline-drill-review-only")||
    m.orderReady!==false||m.assemblyVerified!==false||m.geometryReviewed!==false||m.independentDrcExecuted!==true||
    (mask&&(m.maskPasteGeometryVerified!==false||m.maskPasteSource!==(explicit?"explicit-reference-pad-margins":"synthetic-reference-pad-defaults")||m.silkscreenIncluded!==silk)))
    reject("Unsupported or unsafe review manifest");
  if((expected.hasSilkscreen&&!silk)||(silk?m.silkscreenGeometryVerified!==false:m.silkscreenGeometryVerified!==undefined))reject("Invalid silkscreen review manifest");
  if((explicit&&!mask)||m.maskPasteSettingsSha256!==expected.maskPasteSettingsSha256||
    !isDeepStrictEqual(m.maskPasteSettings,expected.maskPasteSettings))reject("Review mask/paste settings mismatch");
  for(const k of ["workspaceSha256","catalogSha256","registeredFootprintsSha256","boardSha256","rulesSha256","routes","segments","vias"])
    if(m[k]!==expected[k])reject("Review source mismatch: "+k);
  if(!obj(m.files)||!obj(m.layers)||!obj(m.drillParity))reject("Missing review file metadata");
  const names=Object.keys(m.files);
  if(names.length>(silk?14:12)||names.some(n=>!nameOK(n)||!hex(m.files[n]))||required.some(n=>!names.includes(n))||
    names.some(n=>["manifest.json","DO_NOT_ORDER.txt"].includes(n)))reject("Invalid review file table");
  const actual=readdirSync(root).sort(), declared=[...names,"manifest.json","DO_NOT_ORDER.txt"].sort();
  if(!isDeepStrictEqual(actual,declared))reject("Unexpected or missing review files");
  const marker=boundedRead(join(root,"DO_NOT_ORDER.txt"),4096).toString("utf8");
  if(!marker.startsWith("REVIEW ONLY."))reject("Missing review-only warning");
  const functions={top:[/^Copper,L1,Top(?:,[^*]*)?$/,".gtl"],bottom:[/^Copper,L2,Bot(?:,[^*]*)?$/,".gbl"],outline:[/^Profile,(?:NP|P)$/,".gm1"]};
  if(mask)Object.assign(functions,{topMask:[/^Soldermask,Top$/,".gts"],bottomMask:[/^Soldermask,Bot$/,".gbs"],topPaste:[/^Paste,Top$/,".gtp"]});
  if(silk)Object.assign(functions,{topSilk:[/^Legend,Top$/,".gto"],bottomSilk:[/^Legend,Bot$/,".gbo"]});
  if(!isDeepStrictEqual(Object.keys(m.layers).sort(),Object.keys(functions).sort()))reject("Incomplete review layers");
  const layerNames=new Set();
  for(const [key,layer] of Object.entries(m.layers)){
    if(!obj(layer)||!names.includes(layer.file)||layerNames.has(layer.file)||layer.sha256!==m.files[layer.file])reject("Invalid layer table");
    const [pattern,suffix]=functions[key],file=layer.file.toLowerCase();
    if(!file.endsWith(".gbr")&&!file.endsWith(suffix))reject("Gerber suffix mismatch");
    layerNames.add(layer.file);
  }
  const drill=m.drillParity.file;
  if(!names.includes(drill)||typeof drill!=="string"||!drill.toLowerCase().endsWith(".drl")||m.drillParity.platedViaHoles!==expected.vias||m.drillParity.resolutionMm!==.001)reject("Invalid drill table");
  let jobs=0;
  for(const n of names){
    const b=boundedRead(join(root,n),n==="drc.json"?JSON_MAX:MAX);
    if(digest(b)!==m.files[n])reject("Review file hash mismatch: "+n);
    if(required.includes(n)){
      const key={"reference.kicad_pcb":"boardSha256","reference.kicad_dru":"rulesSha256","drc.json":"drcSha256"}[n];
      if(m[key]!==m.files[n])reject("Review source hash mismatch: "+n);
      if(n==="drc.json"){
        const d=json(b);
        if(!Array.isArray(d?.violations)||!Array.isArray(d?.unconnected_items)||d.unconnected_items.length||m.findings!==d.violations.length||d.violations.some(v=>v?.severity!=="warning"||v.type!=="lib_footprint_issues"||v.description!=="The current configuration does not include the footprint library 'PCBWB'"))reject("Blocking or inconsistent saved DRC findings");
      }
    }else if(layerNames.has(n)){
      const data=ascii(b),tags=[...data.matchAll(/TF\.FileFunction,([^*]+)\*/g)];
      const key=Object.keys(m.layers).find(k=>m.layers[k].file===n);
      if(tags.length!==1||!functions[key][0].test(tags[0][1])||!data.trimEnd().endsWith("M02*"))reject("Invalid Gerber function or terminator: "+n);
    }else if(n===drill){
      // The existing strict Excellon audit is independently rerun by the CLI.
    }else if(n.toLowerCase().endsWith(".gbrjob")&&++jobs===1){
      // KiCad job metadata is hash-bound but not used to infer layers.
    }else reject("Unexpected review output: "+n);
  }
  return {format:m.format,files:names.length,layers:layerNames.size,vias:expected.vias,findings:m.findings,
    sourceMatched:true,hashesMatched:true,drillFile:drill,orderReady:false};
}
