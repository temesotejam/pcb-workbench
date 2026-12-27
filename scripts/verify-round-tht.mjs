import {createRoundThtCandidate,auditRoundThtModule,createShapedThtCandidate,auditShapedThtModule} from "./independent-round-tht.mjs";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {stableStandaloneUuids} from "./verify-independent-footprint.mjs";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,statSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
const sha=v=>createHash("sha256").update(v).digest("hex");
function kicad(args){
  const result=spawnSync("kicad-cli",args,{encoding:"utf8",timeout:60000,maxBuffer:LIMIT,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
  if(result.error)throw result.error;
  if(result.status!==0)throw Error("KiCad failed: "+String(result.stderr||result.stdout).slice(0,2000));
  return result.stdout.trim();
}
function requireParity(text,reference,audit){
  const p=audit(text,reference);
  if(p.matched!==p.expected||p.issues.length)throw Error("Round THT parity failed: "+JSON.stringify(p));
  return p;
}
export function verifyRoundTht(reference){
  return verifyPlated(reference,createRoundThtCandidate,auditRoundThtModule,"pcbwb-round-tht-roundtrip");
}
export function verifyShapedTht(reference){
  return verifyPlated(reference,createShapedThtCandidate,auditShapedThtModule,"pcbwb-shaped-tht-roundtrip");
}
function verifyPlated(reference,create,audit,format){
  const c=create(reference);
  const version=kicad(["version"]);
  if(!/^10\./.test(version))throw Error("KiCad 10 required");
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-tht-"));
  try{
    const lib=join(dir,"Review.pretty");mkdirSync(lib);
    const file=join(lib,c.moduleName+".kicad_mod");
    writeFileSync(file,c.moduleText,{flag:"wx"});
    kicad(["fp","upgrade","--force",lib]);
    if(statSync(file).size>LIMIT)throw Error("Upgraded module exceeds limit");
    const raw=readFileSync(file,"utf8");
    if(raw===c.moduleText)throw Error("KiCad did not rewrite footprint");
    requireParity(raw,reference,audit);
    const upgraded=stableStandaloneUuids(raw,c.moduleText);
    const parity=requireParity(upgraded,reference,audit);
    return {format,version:1,kicadVersion:version,
      referenceSha256:sha(JSON.stringify(reference)),candidateSha256:sha(c.moduleText),
      upgradedSha256:sha(upgraded),upgradedModuleText:upgraded,parity,
      sourceAuthenticated:false,geometryReviewed:false,platingQualified:false,orderReady:false};
  }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const [path,...extra]=process.argv.slice(2);
  if(!path||extra.length)throw Error("Usage: node scripts/verify-round-tht.mjs REFERENCE.json");
  const reference=readJson(path);
  const output=JSON.stringify(reference?.format==="pcbwb-shaped-tht-reference"?verifyShapedTht(reference):verifyRoundTht(reference),null,2);
  if(Buffer.byteLength(output)>LIMIT)throw Error("Report exceeds 4 MiB");
  console.log(output);
}catch(e){console.error(e.message);process.exitCode=1;}
