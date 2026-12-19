// Detached native JSON -> verified four-layer review bundle. Not workspace admission.
import {lstatSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,renameSync,rmSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {validateDetachedSideProject} from "../site/project-model.js";
import {referenceRouteFootprints} from "../site/draft-workspace.js";
import {serializeSideAwareReferenceBoard,referenceReviewRules} from "../site/reference-review-board.js";
import {routeCopper} from "../site/route-geometry.js";
import {resolveCommonSideAwareReviewGeometry} from "../site/common-side-aware-review.js";
import {detachedAssemblyAudit} from "./detached-assembly-audit.mjs";
const sha=v=>createHash("sha256").update(v).digest("hex");
const absent=p=>{try{lstatSync(p);return false}catch(e){if(e.code==="ENOENT")return true;throw e}};
// Independent cardinal model pad projection; do not parse the serialized PCB
// for expected coordinates or paste dimensions. Existing route kernel supplies
// the model path geometry; independent DRC remains mandatory.
// KiCad stores integer nanometres. Round the model's serialization inputs,
// not the actual Gerber or the final comparison. Local pad offsets and the
// absolute footprint anchor are serialized separately; preserve that distinction.
const nm=v=>{
  if(!Number.isFinite(v)||Math.abs(v)>10000)throw Error("Invalid detached Gerber coordinate/dimension");
  return Math.round(Number(v.toFixed(6))*1e6);
};
const sizeMm=v=>{
  const n=nm(v);
  if(n<=0)throw Error("Detached Gerber size below serialization resolution");
  return n/1e6;
};
const boardPoint=p=>({x:(nm(100+p.x)-100000000)/1e6,y:(100000000-nm(100-p.y))/1e6});
export function detachedGerberPreview(project,parts){
  const pads=[];
  for(const c of project.components){
    const side=c.pcb.side??"top",angle=c.pcb.rotation;
    const cardinal={0:[1,0],90:[0,1],180:[-1,0],270:[0,-1]}[angle];
    if(!cardinal||!["top","bottom"].includes(side))throw Error("Unsupported detached Gerber placement");
    const [cos,sin]=cardinal,mirror=side==="bottom"?-1:1;
    for(const p of parts[c.lcsc].pads){
      if(p.drill!==undefined||!["rect","rotated_rect","circle"].includes(p.shape))
        throw Error("Detached model Gerber audit requires rectangular or circular SMD pads");
      if(![0,90,180,270].includes(((p.rotation??0)%360+360)%360))
        throw Error("Detached model Gerber audit requires cardinal pad angles");
      const lx=nm(mirror*p.x),ly=-nm(-p.y);
      const ax=nm(100+c.pcb.x)-100000000,ay=100000000-nm(100-c.pcb.y);
      pads.push({ref:c.ref,pin:p.pin,x:(ax+lx*cos-ly*sin)/1e6,
        y:(ay+lx*sin+ly*cos)/1e6,layer:side,
        rotation:((angle+mirror*(p.rotation??0))%360+360)%360,shape:p.shape,
        ...(p.shape==="circle"?{radius:sizeMm(2*p.radius)/2}:{width:sizeMm(p.width),height:sizeMm(p.height)})});
    }
  }
  const segments=[],vias=[];
  for(const route of project.routes??[]){
    const path=routeCopper(project,{parts},route,{allowBottom:true});
    segments.push(...path.segments.map(s=>({...s,from:boardPoint(s.from),to:boardPoint(s.to),width:sizeMm(s.width)})));
    vias.push(...path.vias.map(v=>({...boardPoint(v),diameter:sizeMm(v.diameter),drill:sizeMm(v.drill),net:route.net})));
  }
  // The caller has already required actual KiCad DRC with no unconnected items.
  return {pads,segments,vias,ratlines:[]};
}
export function detachedModelReview(catalog,project,footprints,out,{auditModelGerbers=false}={}){
  if(typeof auditModelGerbers!=="boolean")throw Error("Invalid model Gerber audit option");
  out=resolve(out);
  if(!absent(out))throw Error("Refusing existing detached model output");
  if(catalog?.version!==1||!Array.isArray(catalog.parts))throw Error("Invalid base catalog");
  validateDetachedSideProject(project,catalog);
  if(!project.components.length||project.components.length>100||project.nets.length>200||project.zones?.length)
    throw Error("Detached model review requires 1–100 components, at most 200 nets, no zones");
  if((project.routes??[]).reduce((n,r)=>n+r.waypoints.length+1+r.waypoints.filter(p=>p.via).length,0)>10000)
    throw Error("Detached model copper limit exceeded");
  const {parts}=referenceRouteFootprints(catalog,project,[],footprints);
  return reviewResolved(catalog,project,footprints,parts,out,{auditModelGerbers});
}

// The common document's frozen evidence (including explicit local evidence)
// is re-admitted; the caller cannot substitute a supplier footprint map or
// pass precomputed board/preview geometry. The source is bound to the output.
export function commonSideModelReview(base,source,out,options={}){
  const {partsReview=false}=options;
  if(typeof partsReview!=="boolean")throw Error("Invalid common parts review option");
  out=resolve(out);
  if(!absent(out))throw Error("Refusing existing common side model output");
  const {document,report,catalog,project,parts}=resolveCommonSideAwareReviewGeometry(base,source,options);
  if(!project.components.length||project.components.length>100||project.nets.length>200||
     !project.nets.length||report.preview.ratlines.length||
     (project.routes??[]).reduce((n,r)=>n+r.waypoints.length+1+r.waypoints.filter(p=>p.via).length,0)>10000)
    throw Error("Common side model review requires bounded nonempty fully routed design");
  if(partsReview&&new Set(project.components.map(c=>c.ref.toUpperCase())).size!==project.components.length)
    throw Error("Case-insensitive duplicate assembly reference");
  const footprints={parts};
  if(serializeSideAwareReferenceBoard(project,parts)!==report.board)
    throw Error("Common side admitted board mismatch");
  return reviewResolved(catalog,project,footprints,parts,out,{auditModelGerbers:true,commonDocument:document,partsReview});
}

function reviewResolved(catalog,project,footprints,parts,out,{auditModelGerbers,commonDocument,partsReview=false}){
  const preview=auditModelGerbers?detachedGerberPreview(project,parts):null;
  const board=serializeSideAwareReferenceBoard(project,parts);
  const inputs={"model.json":JSON.stringify(project,null,2)+"\n","catalog.json":JSON.stringify(catalog,null,2)+"\n","footprints.json":JSON.stringify(footprints,null,2)+"\n","reference-4layer.kicad_pcb":board,"reference-4layer.kicad_dru":referenceReviewRules};
  if(commonDocument)inputs["common-design.json"]=JSON.stringify(commonDocument,null,2)+"\n";
  if(Object.values(inputs).some(v=>Buffer.byteLength(v)>LIMIT))throw Error("Detached review input exceeds 4 MiB");
  const temp=mkdtempSync(join(dirname(out),".detached-model-"));
  try{
    for(const [name,data] of Object.entries(inputs))writeFileSync(join(temp,name),data,{flag:"wx"});
    const review=join(temp,"review");
    const report=JSON.parse(execFileSync("python3",["-m","scripts.detached_review_plot",join(temp,"reference-4layer.kicad_pcb"),join(temp,"reference-4layer.kicad_dru"),review],{encoding:"utf8",timeout:180000}));
    if(report.orderReady!==false||report.independentDrcExecuted!==true||
       report.inputSha256.board!==sha(board)||report.inputSha256.rules!==sha(referenceReviewRules))
      throw Error("Detached review result does not match model-generated board");
    let modelGerberAuditSha256;
    if(preview){
      // Existing plot manifest positively identifies the nine audited layers.
      // Preserve original silk/drill/DRC checks, and recheck file hashes.
      // Net names must originate in the logical model, not serialized net IDs.
      const segmentNets=(project.routes??[]).flatMap(route=>
        routeCopper(project,{parts},route,{allowBottom:true}).segments.map(()=>route.net));
      const request={board:{width:project.board.width,height:project.board.height},preview,
        model:project,segmentNets};
      const audit=JSON.parse(execFileSync("python3",["-c",`import sys,json
from pathlib import Path
from scripts.mixed_copper_audit import audit_mixed_copper
from scripts.probe_copper_plot import sha
from scripts.drill_audit import audit_detached_model_via_drills
from scripts.detached_net_audit import audit_detached_net_assignments
root=Path(sys.argv[1])
source=Path(sys.argv[2])
manifest=json.loads((root/"manifest.json").read_text())
request=json.load(sys.stdin)
layers=("F.Cu","In1.Cu","In2.Cu","B.Cu","Edge.Cuts","F.Mask","B.Mask","F.Paste","B.Paste")
paths=[]
for layer in layers:
    item=manifest["layers"][layer]
    name=item["file"]
    if Path(name).name != name:
        raise ValueError("Invalid model Gerber filename")
    path=root/"plots"/name
    if path.is_symlink() or sha(path)!=item["sha256"]:
        raise ValueError("Model Gerber input digest mismatch")
    paths.append(path)
if sha(source)!=manifest["inputSha256"]["board"]:
    raise ValueError("Model Gerber board digest mismatch")
result=audit_mixed_copper(request["preview"],paths,board=request["board"],
    verify_paste=True,verify_mask=True,common_mount_review=True,
    four_layer=True,verify_back_paste=True,filled_board=source.read_text())
# Compare the actual complete drill inventory against the same projected model,
# not against via holes read back from the serialized PCB.
drills=[p for p in (root/"plots").iterdir() if p.suffix.lower()==".drl"]
declared={name for name in manifest["files"] if name.lower().endswith(".drl")}
if {p.name for p in drills}!=declared:
    raise ValueError("Detached model drill inventory mismatch")
for path in drills:
    if path.is_symlink() or not path.is_file() or sha(path)!=manifest["files"][path.name]:
        raise ValueError("Detached model drill digest mismatch")
result["modelDrillParity"]=audit_detached_model_via_drills(drills,request["preview"]["vias"])
result["modelNetParity"]=audit_detached_net_assignments(source.read_text(),
    request["model"],request["preview"],request["segmentNets"])
print(json.dumps(result))
`,review,join(temp,"reference-4layer.kicad_pcb")],{input:JSON.stringify(request),encoding:"utf8",timeout:60000}));
      if(audit.orderReady!==false||audit.outlineGeometryVerified!==true||
         audit.frontPasteGeometry?.padFlashes!==preview.pads.filter(p=>p.layer==="top").length||
         audit.backPasteGeometry?.padFlashes!==preview.pads.filter(p=>p.layer==="bottom").length||
         Object.keys(audit.layers??{}).length!==4||
         audit.modelDrillParity?.platedViaHoles!==preview.vias.length||
         audit.modelDrillParity?.noDrillFileEmitted!==(preview.vias.length===0)||
         audit.modelDrillParity?.orderReady!==false||
         audit.modelNetParity?.serializedNetAssignmentsVerified!==true||
         audit.modelNetParity?.gerberNetAttributesVerified!==false||
         audit.modelNetParity?.orderReady!==false||
         audit.modelNetParity?.nets!==project.nets.length||
         audit.modelNetParity?.pads!==preview.pads.length||
         audit.modelNetParity?.tracks!==preview.segments.length||
         audit.modelNetParity?.vias!==preview.vias.length)
        throw Error("Incomplete detached model Gerber audit");
      for(const [name,digest] of Object.entries(report.files)){
        if(name!==name.split("/").pop()||name.includes("\\")||
           sha(readFileSync(join(review,"plots",name)))!==digest)
          throw Error("Detached model plot changed during audit");
      }
      const evidence={format:"pcbwb-detached-model-gerber-audit",version:1,
        modelSha256:sha(inputs["model.json"]),footprintsSha256:sha(inputs["footprints.json"]),
        boardSha256:sha(board),reviewManifestSha256:sha(readFileSync(join(review,"manifest.json"))),
        modelGerberGeometryVerified:true,modelDrillInventoryVerified:true,modelNetAssignmentsVerified:true,sourceModelParityVerified:false,assemblyVerified:false,orderReady:false,audit};
      const data=JSON.stringify(evidence,null,2)+"\n";
      writeFileSync(join(review,"model-gerber-audit.json"),data,{flag:"wx"});
      modelGerberAuditSha256=sha(data);
    }
    for(const [name,data] of Object.entries(inputs))writeFileSync(join(review,name),data,{flag:"wx"});
    const provenance={format:"pcbwb-detached-model-review",version:1,
      scope:commonDocument?"re-admitted common document and frozen pad snapshot; serialized geometry review only":"validated native model and registered footprint snapshot; serialized geometry review only",
      ...(commonDocument?{commonDocumentSha256:sha(inputs["common-design.json"])}:{}),
      inputs:Object.fromEntries(Object.entries(inputs).map(([name,data])=>[name,sha(data)])),
      reviewManifestSha256:sha(readFileSync(join(review,"manifest.json"))),
      ...(modelGerberAuditSha256?{modelGerberGeometryVerified:true,modelDrillInventoryVerified:true,modelNetAssignmentsVerified:true,modelGerberAuditSha256}:{}),
      sourceModelParityVerified:false,assemblyVerified:false,orderReady:false};
    writeFileSync(join(review,"model-provenance.json"),JSON.stringify(provenance,null,2)+"\n",{flag:"wx"});
    // Explicit common CLI opt-in only: audit the exact same board and model
    // bytes before publishing. Existing hosted plot-only inventory is unchanged.
    if(partsReview){
      const assembly=join(review,"assembly-review");
      mkdirSync(assembly);
      detachedAssemblyAudit(review,assembly);
    }
    if(!absent(out))throw Error("Refusing existing detached model output");
    renameSync(review,out);
    return provenance;
  }finally{rmSync(temp,{recursive:true,force:true})}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [catalog,model,footprints,out,...extra]=process.argv.slice(2);
    if(!catalog||!model||!footprints||!out||extra.length>1||(extra.length===1&&extra[0]!=="--audit-model-gerbers"))throw Error("Usage: node scripts/detached-model-review.mjs CATALOG.json MODEL.json FOOTPRINTS.json NEW_DIRECTORY [--audit-model-gerbers]");
    console.log(JSON.stringify(detachedModelReview(readJson(catalog),readJson(model),readJson(footprints),out,{auditModelGerbers:extra.length===1}),null,2));
  }catch(e){console.error(e.message);process.exitCode=1}
}
