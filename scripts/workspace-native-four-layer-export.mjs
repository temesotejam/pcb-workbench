// Independent native schema-v2 review board export, never manufacturing approval.
import {mkdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {assemblyReviewTables} from "../site/assembly-review.js";
import {resolveWorkspace} from "../site/draft-workspace.js";
import {nativeFourLayerReview,nativeFourLayerZoneInput} from "../site/native-four-layer.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
const sha=v=>createHash("sha256").update(v).digest("hex");
try{
  const args=process.argv.slice(2),assembly=["--assembly-review","--zone-fill-assembly-review"].includes(args[0]);
  const zoneInput=["--zone-fill-input","--zone-fill-assembly-review"].includes(args[0]);
  if(assembly||zoneInput)args.shift();
  const [cp,wp,out,fp,...extra]=args;
  if(!cp||!wp||!out||extra.length)throw Error("Usage: node scripts/workspace-native-four-layer-export.mjs [--assembly-review|--zone-fill-input|--zone-fill-assembly-review] CATALOG.json WORKSPACE.json NEW_DIRECTORY [FOOTPRINTS.json]");
  const base=readJson(cp),doc=readJson(wp),footprints=fp?readJson(fp):undefined;
  const g=(zoneInput?nativeFourLayerZoneInput:nativeFourLayerReview)(base,doc,footprints,importReviewedPart);
  const manifest={format:"pcbwb-native-four-layer-review-export",version:1,scope:"review-only",workspaceSha256:sha(JSON.stringify(doc)),catalogSha256:sha(JSON.stringify(base)),footprintsSha256:sha(JSON.stringify(footprints??null)),boardSha256:sha(g.source),rulesSha256:sha(referenceReviewRules),copperLayers:["F.Cu","In1.Cu","In2.Cu","B.Cu"],maskViaPolicy:"tented",routes:g.routes,segments:g.segments,vias:g.vias,innerSegments:g.innerSegments,expectedViaDrills:g.paths.flatMap(p=>p.vias.map(v=>({x:v.x,y:v.y,drill:v.drill}))),independentDrcExecuted:false,stackupQualified:false,orderReady:false};
  if(zoneInput){manifest.format="pcbwb-native-four-layer-zone-fill-input";manifest.expectedZones=g.zones;manifest.innerSegments=g.paths.reduce((n,p)=>n+p.segments.filter(s=>s.layer==="inner1"||s.layer==="inner2").length,0);}
  const files=[["reference-4layer.kicad_pcb",g.source],["reference-4layer.kicad_dru",referenceReviewRules]];
  if(assembly){
    const {project,catalog}=resolveWorkspace(base,doc,importReviewedPart,true);
    const revision=sha(JSON.stringify({workspace:doc,catalog}));
    const tables=assemblyReviewTables(project,catalog,revision);
    const reviewFiles=[["REVIEW_ONLY-parts.csv",tables.bom],["REVIEW_ONLY-placement.csv",tables.placement]];
    files.push(...reviewFiles);
    manifest.assemblyReview={revisionSha256:revision,count:tables.count,scope:"model-datum-only-not-jlcpcb-cpl",rotationEncoding:"native-footprint-v1",centroidVerified:false,rotationVerified:false,assemblyVerified:false,files:Object.fromEntries(reviewFiles.map(([name,data])=>[name,sha(data)]))};
  }
  files.push(["review-manifest.json",JSON.stringify(manifest,null,2)+"\n"]);
  if(files.some(([,data])=>Buffer.byteLength(data)>LIMIT))throw Error("Review export exceeds 4 MiB per file");
  mkdirSync(out);
  for(const [name,data] of files)writeFileSync(join(out,name),data,{encoding:"utf8",flag:"wx"});
  console.log(JSON.stringify(manifest,null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
