import {savedWorkspaceReviewBoard} from "./saved-workspace-review.js";
import {referenceRouteFootprints} from "./draft-workspace.js";
import {inspectReferenceRoutePlan,referenceRevision} from "./reference-route-preview.js";
import {serializeReferenceBoard,referenceReviewRules} from "./reference-review-board.js";

const shaText=async (value,cryptoProvider)=>{
  const digest=await cryptoProvider.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("");
};
const record=o=>o!==null&&typeof o==="object"&&!Array.isArray(o);
const finding=o=>record(o)&&typeof o.type==="string"&&o.type.length>0&&
  typeof o.severity==="string"&&o.severity.length>0&&typeof o.description==="string";

// Same detached board as the independent CLI. A valid plan is not editable copper.
export async function referencePlanReviewBoard(base,doc,plan,cryptoProvider=globalThis.crypto,footprints){
  await inspectReferenceRoutePlan(base,doc,plan,cryptoProvider,footprints);
  const project=doc.schemaVersion===1?doc:doc.project;
  const {parts}=referenceRouteFootprints(base,project,doc.schemaVersion===1?[]:doc.evidence,footprints);
  const source=serializeReferenceBoard(project,parts,plan);
  if(new TextEncoder().encode(source).length>4*1024*1024)throw Error("Reference board exceeds 4 MiB");
  return source;
}

// Hashes bind the exact inputs, NOT the authenticity or execution of KiCad.
// Imported reports can be forged. Never change project or fabrication flags.
export async function inspectReferenceDrc(base,doc,plan,report,cryptoProvider=globalThis.crypto,footprints){
  const fail=m=>{throw Error("Reference DRC report: "+m)};
  if(!record(report)||report.format!=="pcbwb-reference-drc-report"||report.version!==1||
     report.scope!=="untrusted-reference-geometry-only"||report.independentDrcExecuted!==true||
     report.geometryReviewed!==false||report.orderReady!==false||
     typeof report.kicadVersion!=="string"||!report.kicadVersion.trim()||report.kicadVersion.length>100)
    fail("invalid format or approval flags");
  await inspectReferenceRoutePlan(base,doc,plan,cryptoProvider,footprints);
  if(report.workspaceSha256!==plan.workspaceSha256||report.catalogSha256!==plan.catalogSha256||
     (plan.version===2?report.registeredFootprintsSha256!==plan.registeredFootprintsSha256:
       Object.hasOwn(report,"registeredFootprintsSha256")))fail("input revision mismatch");
  const project=doc.schemaVersion===1?doc:doc.project;
  const {parts}=referenceRouteFootprints(base,project,doc.schemaVersion===1?[]:doc.evidence,footprints);
  const [planHash,boardHash,rulesHash]=await Promise.all([
    referenceRevision(plan,cryptoProvider),
    shaText(serializeReferenceBoard(project,parts,plan),cryptoProvider),
    shaText(referenceReviewRules,cryptoProvider)]);
  if(report.planSha256!==planHash||report.boardSha256!==boardHash||report.rulesSha256!==rulesHash)
    fail("plan/board/rules revision mismatch");
  return diagnosticSummary(report,fail);
}

// KiCad reports item positions in board coordinates (+Y down). The reference
// serializer uses a fixed 100 mm origin; expose model coordinates (+Y up).
// Optional malformed item details never hide the parent finding.
function diagnosticItems(value){
  if(!Array.isArray(value))return {items:[],omittedItems:0};
  const items=value.slice(0,8).map(item=>{
    const p=item?.pos;
    const position=record(p)&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&
      Math.abs(p.x)<=10100&&Math.abs(p.y)<=10100?
      {x:Math.round((p.x-100)*1000)/1000,y:Math.round((100-p.y)*1000)/1000}:null;
    return {description:typeof item?.description==="string"?item.description.slice(0,500):"",position};
  });
  return {items,omittedItems:Math.max(0,value.length-8)};
}
function diagnosticSummary(report,fail){
  const drc=report.drc;
  if(!record(drc)||!Array.isArray(drc.violations)||!Array.isArray(drc.unconnected_items))
    fail("missing findings arrays");
  const rows=[...drc.violations,...drc.unconnected_items];
  if(rows.length>10000||rows.some(o=>!finding(o))||report.findings!==rows.length||
     report.status!==(rows.length?"findings":"no-reported-findings"))fail("invalid findings or summary");
  return {kicadVersion:report.kicadVersion,violations:drc.violations.length,
    unconnected:drc.unconnected_items.length,rows:rows.slice(0,200).map(o=>({
      type:o.type,severity:o.severity,description:o.description.slice(0,1000),...diagnosticItems(o.items)})),omitted:Math.max(0,rows.length-200),
    authenticated:false,geometryReviewed:false,orderReady:false};
}

// The saved copper report is independent of reference route candidates.
export async function inspectSavedWorkspaceDrc(base,doc,report,cryptoProvider=globalThis.crypto,footprints,importer,settings){
  const fail=m=>{throw Error("Saved workspace DRC report: "+m)};
  if(!record(report)||report.format!=="pcbwb-saved-workspace-drc-report"||report.version!==1||
     report.scope!=="untrusted-saved-copper-geometry-only"||report.independentDrcExecuted!==true||
     report.geometryReviewed!==false||report.orderReady!==false||Object.hasOwn(report,"planSha256")||
     typeof report.kicadVersion!=="string"||!report.kicadVersion.trim()||report.kicadVersion.length>100)
    fail("invalid format or approval flags");
  const review=savedWorkspaceReviewBoard(base,doc,footprints,importer,settings);
  const [workspaceHash,catalogHash,boardHash,rulesHash,fpHash]=await Promise.all([
    referenceRevision(doc,cryptoProvider),referenceRevision(base,cryptoProvider),
    shaText(review.source,cryptoProvider),shaText(referenceReviewRules,cryptoProvider),
    review.registeredCount?referenceRevision(footprints,cryptoProvider):null]);
  if(report.workspaceSha256!==workspaceHash||report.catalogSha256!==catalogHash||
     report.boardSha256!==boardHash||report.rulesSha256!==rulesHash||
     (review.registeredCount?report.registeredFootprintsSha256!==fpHash:Object.hasOwn(report,"registeredFootprintsSha256")))
    fail("input/board/rules revision mismatch");
  if(report.routes!==review.routes||report.segments!==review.segments||report.vias!==review.vias)
    fail("copper count mismatch");
  return {...diagnosticSummary(report,fail),routes:review.routes,segments:review.segments,vias:review.vias};
}

// A detached handoff is not a workspace and cannot be used as editable copper.
// On restore, always re-run the plan and (if present) report validators.
export function referenceReviewBundle(plan,drcReport=null){
  const bundle={format:"pcbwb-reference-review-bundle",version:1,orderReady:false,plan,drcReport};
  if(new TextEncoder().encode(JSON.stringify(bundle)).length>4*1024*1024)
    throw Error("Reference review bundle exceeds 4 MiB");
  return bundle;
}
export async function inspectReferenceReviewBundle(base,doc,bundle,cryptoProvider=globalThis.crypto,footprints){
  if(!record(bundle)||Object.keys(bundle).sort().join(",")!=="drcReport,format,orderReady,plan,version"||
     bundle.format!=="pcbwb-reference-review-bundle"||bundle.version!==1||bundle.orderReady!==false||
     !record(bundle.plan)||(bundle.drcReport!==null&&!record(bundle.drcReport)))
    throw Error("Invalid reference review bundle");
  referenceReviewBundle(bundle.plan,bundle.drcReport);
  const plan=await inspectReferenceRoutePlan(base,doc,bundle.plan,cryptoProvider,footprints);
  const diagnostic=bundle.drcReport===null?null:
    await inspectReferenceDrc(base,doc,plan,bundle.drcReport,cryptoProvider,footprints);
  return {plan,drcReport:bundle.drcReport,diagnostic};
}

// Display the selected, already revision-checked finding only. The raw
 // report remains unauthenticated; this overlay is not an independent check.
export function drawDrcFinding(svg,row,source){
  svg.querySelector("[data-drc-finding]")?.remove();
  if(!row||!["reference","saved"].includes(source))return;
  const items=row.items.filter(item=>item.position&&Number.isFinite(item.position.x)&&Number.isFinite(item.position.y)).slice(0,8);
  if(!items.length)return;
  const node=(tag,attrs,parent)=>{
    const e=svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [key,value] of Object.entries(attrs))e.setAttribute(key,String(value));
    parent.append(e);return e;
  };
  const group=node("g",{"data-drc-finding":source,"pointer-events":"none","aria-label":"Untrusted DRC finding locations"},svg);
  const color=row.severity==="error"?"#ff6565":"#f5c451";
  for(const item of items){
    const {x,y}=item.position;
    const marker=node("g",{"data-drc-marker":"","transform":"translate("+x+" "+(-y)+")"},group);
    const style={fill:"none",stroke:color,"stroke-width":"2","vector-effect":"non-scaling-stroke"};
    node("circle",{...style,cx:0,cy:0,r:1},marker);
    node("path",{...style,d:"M -1.5 0 H -.5 M .5 0 H 1.5 M 0 -1.5 V -.5 M 0 .5 V 1.5"},marker);
    node("title",{},marker).textContent=row.type+" / "+(item.description||"Target");
  }
}
