// Read-only transfer audit. Integrity and copper parity are not source authentication.
import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
import {auditIndependentKicadModule} from "./imported-kicad-outlines.js";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {openSync,closeSync,fstatSync,readSync,lstatSync,readdirSync,constants} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
const sha=value=>createHash("sha256").update(value).digest("hex");
const library="PCBWB_Review.pretty";
const flags=["sourceAuthenticated","geometryReviewed","maskPasteReviewed","orderReady"];
const reviewOnly=o=>o&&flags.every(k=>o[k]===false);
function requireThat(ok,message){if(!ok)throw Error("Review library audit: "+message);}
function readRegular(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NONBLOCK|constants.O_NOFOLLOW);
  try{
    const s=fstatSync(fd);
    requireThat(s.isFile()&&s.size<=LIMIT,"expected bounded regular file");
    const buf=Buffer.alloc(LIMIT+1);let n=0;
    while(n<buf.length){const count=readSync(fd,buf,n,buf.length-n,null);if(!count)break;n+=count;}
    requireThat(n<=LIMIT,"file exceeds limit");
    return buf.subarray(0,n);
  }finally{closeSync(fd);}
}
const decode=bytes=>new TextDecoder("utf-8",{fatal:true}).decode(bytes);
function exactDirectory(path,names){
  requireThat(lstatSync(path).isDirectory(),"expected non-symlink directory");
  const actual=readdirSync(path).sort();
  requireThat(JSON.stringify(actual)===JSON.stringify([...names].sort()),"unexpected or missing directory entries");
}
export function auditReviewLibrary(references,root){
  requireThat(Array.isArray(references)&&references.length>=1&&references.length<=16,"expected 1–16 references");
  const candidates=references.map(create=>createIndependentFootprintCandidate(create));
  requireThat(new Set(candidates.map(c=>c.moduleName)).size===candidates.length,"duplicate reference identity");
  exactDirectory(root,["manifest.json",library]);
  const manifestBytes=readRegular(join(root,"manifest.json"));
  const manifest=JSON.parse(decode(manifestBytes));
  requireThat(reviewOnly(manifest)&&manifest.format==="pcbwb-independent-review-library"&&
    manifest.version===1&&manifest.library===library&&manifest.scope==="review-only-smd-copper-roundtrip"&&
    Array.isArray(manifest.parts)&&manifest.parts.length===candidates.length,"invalid manifest or review scope");
  const folder=join(root,library);
  exactDirectory(folder,candidates.map(c=>c.moduleName+".kicad_mod"));
  const parts=candidates.map((c,i)=>{
    const file=c.moduleName+".kicad_mod";
    const matches=manifest.parts.filter(p=>p?.file===file);
    requireThat(matches.length===1,"missing or duplicate manifest entry "+file);
    const p=matches[0];
    requireThat(reviewOnly(p)&&p.format==="pcbwb-independent-footprint-roundtrip"&&p.version===1&&
      typeof p.kicadVersion==="string"&&/^10\./.test(p.kicadVersion)&&
      ["lcsc","manufacturerPart","moduleName","package","source","drawing","datum"].every(k=>p[k]===c[k])&&
      p.referenceSha256===sha(JSON.stringify(references[i]))&&p.candidateSha256===sha(c.moduleText)&&
      p.parity?.scope==="standalone-copper-outline-parity"&&p.parity.orderReady===false&&
      p.parity.expected===c.pads.length&&p.parity.matched===c.pads.length&&
      Array.isArray(p.parity.issues)&&p.parity.issues.length===0,"manifest reference or scope mismatch "+file);
    const bytes=readRegular(join(folder,file));
    const upgradedSha256=sha(bytes);
    requireThat(p.upgradedSha256===upgradedSha256,"module hash mismatch "+file);
    const parity=auditIndependentKicadModule(decode(bytes),c);
    requireThat(parity.matched===c.pads.length&&parity.expected===c.pads.length&&!parity.issues.length,
      "module copper parity failed "+file);
    return {lcsc:c.lcsc,file,upgradedSha256,matchedPads:parity.matched};
  });
  return {format:"pcbwb-independent-review-library-audit",version:1,manifestSha256:sha(manifestBytes),
    parts,scope:"read-only-bundle-integrity-and-copper-parity",sourceAuthenticated:false,
    geometryReviewed:false,maskPasteReviewed:false,orderReady:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
  const [input,root,...extra]=process.argv.slice(2);
  if(!input||!root||extra.length)throw Error("Usage: node scripts/audit-independent-review-library.mjs REFERENCES.json BUNDLE_DIRECTORY");
  console.log(JSON.stringify(auditReviewLibrary(readJson(input),root),null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
