import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
import {auditIndependentKicadModule,requireCompleteCopperOutline} from "./imported-kicad-outlines.js";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,statSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";

const sha=value=>createHash("sha256").update(value).digest("hex");
// KiCad can assign random UUIDs to generated standalone footprint items.
// Normalize only full UUID declarations after the real parser/writer round
// trip. Generated review modules have no groups or cross-item references.
export function stableStandaloneUuids(text,candidateText){
  let index=0;
  const seed=sha(candidateText);
  return text.replace(/^([ \t]*\(uuid[ \t]+)(?:"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"|[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})([ \t]*\))$/gm,(_match,before,after)=>{
    const h=sha(seed+":"+index++);
    const id=h.slice(0,8)+"-"+h.slice(8,12)+"-8"+h.slice(13,16)+"-8"+h.slice(17,20)+"-"+h.slice(20,32);
    return before+'"'+id+'"'+after;
  });
}
function kicad(args){
  const result=spawnSync("kicad-cli",args,{encoding:"utf8",timeout:60000,maxBuffer:LIMIT,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
  if(result.error)throw result.error;
  if(result.status!==0)throw Error("KiCad failed: "+String(result.stderr||result.stdout).slice(0,2000));
  return result.stdout.trim();
}
export function verifyIndependentFootprint(reference){
  const candidate=createIndependentFootprintCandidate(reference);
  const version=kicad(["version"]);
  if(!/^10\./.test(version))throw Error("KiCad 10 required");
  const temp=mkdtempSync(join(tmpdir(),"pcbwb-independent-"));
  try{
    const library=join(temp,"PCBWB_Review.pretty");
    mkdirSync(library);
    const file=join(library,candidate.moduleName+".kicad_mod");
    writeFileSync(file,candidate.moduleText,{flag:"wx"});
    // Force a real parser/writer round trip, not merely acceptance of the text.
    kicad(["fp","upgrade","--force",library]);
    if(statSync(file).size>LIMIT)throw Error("Upgraded footprint exceeds limit");
    const raw=readFileSync(file,"utf8");
    if(raw===candidate.moduleText)throw Error("KiCad did not rewrite footprint");
    requireCompleteCopperOutline(auditIndependentKicadModule(raw,candidate),"raw standalone footprint");
    const upgraded=stableStandaloneUuids(raw,candidate.moduleText);
    const parity=requireCompleteCopperOutline(auditIndependentKicadModule(upgraded,candidate),"standalone footprint");
    return {format:"pcbwb-independent-footprint-roundtrip",version:1,kicadVersion:version,
      lcsc:candidate.lcsc,manufacturerPart:candidate.manufacturerPart,moduleName:candidate.moduleName,
      referenceSha256:sha(JSON.stringify(reference)),candidateSha256:sha(candidate.moduleText),
      upgradedSha256:sha(upgraded),upgradedModuleText:upgraded,parity,
      sourceAuthenticated:false,geometryReviewed:false,maskPasteReviewed:false,orderReady:false};
  }finally{rmSync(temp,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const [path,...extra]=process.argv.slice(2);
  if(!path||extra.length)throw Error("Usage: node scripts/verify-independent-footprint.mjs EXACT_REFERENCE.json");
  const output=JSON.stringify(verifyIndependentFootprint(readJson(path)),null,2);
  if(Buffer.byteLength(output)>LIMIT)throw Error("Report exceeds 4 MiB");
  console.log(output);
}catch(e){console.error(e.message);process.exitCode=1;}
