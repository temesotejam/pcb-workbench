// Explicit four-layer KiCad review geometry export; no fabrication admission.
import {mkdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {savedWorkspaceReviewGeometry} from "../site/saved-workspace-review.js";
import {remapFourLayerPaths,inspectFourLayerBundle} from "../site/four-layer-route.js";
import {serializeReferenceBoard,referenceReviewRules} from "../site/reference-review-board.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";

const sha=v=>createHash("sha256").update(v).digest("hex");
try{
  const args=process.argv.slice(2),bundled=args[0]==="--bundle";
  if(bundled)args.shift();
  const [cp,wp,third,fourth,fifth,...extra]=args;
  const out=bundled?third:fourth,fp=bundled?fourth:fifth;
  if(!cp||!wp||!third||!out||extra.length||(bundled&&fifth))
    throw Error("Usage: node scripts/workspace-four-layer-export.mjs CATALOG.json WORKSPACE.json ROUTE_MAP.json NEW_DIRECTORY [FOOTPRINTS.json] or --bundle CATALOG.json BUNDLE.json NEW_DIRECTORY [FOOTPRINTS.json]");
  const base=readJson(cp),input=readJson(wp),footprints=fp?readJson(fp):undefined;
  const doc=bundled?input?.workspace:input;
  if(!doc)throw Error("Four-layer workspace missing source document");
  const workspaceSha256=sha(JSON.stringify(doc));
  const map=bundled?inspectFourLayerBundle(input,workspaceSha256,sha(JSON.stringify(base)),sha(JSON.stringify(footprints??null))).routeMap:readJson(third);
  const g=savedWorkspaceReviewGeometry(base,doc,footprints,importReviewedPart);
  const remapped=remapFourLayerPaths(g.project,g.paths,map,workspaceSha256);
  const board=serializeReferenceBoard(g.project,g.parts,remapped,undefined,4);
  const layers=["F.Cu","In1.Cu","In2.Cu","B.Cu"];
  const manifest={format:"pcbwb-four-layer-route-review-export",version:1,
    scope:"explicit-inner-layer-routing-review-only",workspaceSha256,catalogSha256:sha(JSON.stringify(base)),
    ...(g.registeredCount?{registeredFootprintsSha256:sha(JSON.stringify(footprints))}:{}),
    routeMapSha256:sha(JSON.stringify(map)),...(bundled?{bundleSha256:sha(JSON.stringify(input))}:{}),boardSha256:sha(board),rulesSha256:sha(referenceReviewRules),
    copperLayers:layers,routes:g.routes,segments:g.segments,vias:g.vias,innerSegments:remapped.innerSegments,
    independentDrcExecuted:false,stackupQualified:false,geometryReviewed:false,orderReady:false};
  const files=[["reference-4layer.kicad_pcb",board],["reference-4layer.kicad_dru",referenceReviewRules],
    ["route-map.json",JSON.stringify(map)],["review-manifest.json",JSON.stringify(manifest,null,2)+"\n"]];
  if(files.some(([,data])=>Buffer.byteLength(data)>LIMIT))throw Error("Review export exceeds 4 MiB per file");
  mkdirSync(out);
  for(const [name,data] of files)writeFileSync(join(out,name),data,{encoding:"utf8",flag:"wx"});
  console.log(JSON.stringify(manifest,null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
