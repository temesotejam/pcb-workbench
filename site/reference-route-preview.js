import {referenceRouteFootprints,resolveWorkspace,workspaceDocument,workspaceEditingFootprints} from "./draft-workspace.js";
import {routeEndpoint,routeCopper} from "./route-geometry.js";
import {validateProject,applyEdit,canEditDraftRoute} from "./project-model.js";

// Revision binding is not authentication or DRC. Adoption is an explicit,
// draft-only edit, separate from detached plan visualization and fabrication.
const keys=(o,k)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===k;
const samePin=(a,b)=>a?.ref===b.ref&&a?.pin===b.pin;
const same=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)<1e-6;
const point=p=>keys(p,"x,y")&&Number.isFinite(p.x)&&Number.isFinite(p.y);
export async function referenceRevision(value,cryptoProvider=globalThis.crypto){
  const bytes=new TextEncoder().encode(JSON.stringify(value));
  const hash=await cryptoProvider.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("");
}
export async function inspectReferenceRoutePlan(base,doc,report,cryptoProvider=globalThis.crypto,baseFootprints){
  const fail=m=>{throw Error("Reference route preview: "+m)};
  const mixed=report?.version===2;
  const registered=doc?.schemaVersion===1;
  const required="catalogSha256,clearanceMm,edgeClearanceMm,format,geometryReviewed,independentDrc,orderReady,paths,planned,"+(mixed?"registeredFootprintsSha256,":"")+"requested,scope,units,version,workspaceSha256";
  if(!keys(report,required)||
     report.format!=="pcbwb-reference-route-plan"||![1,2].includes(report.version)||report.units!=="mm"||
     !(mixed?["untrusted-registered-preview-only","untrusted-mixed-preview-only"]:["untrusted-local-preview-only"]).includes(report.scope)||report.geometryReviewed!==false||
     report.independentDrc!==false||report.orderReady!==false||report.clearanceMm!==.22||report.edgeClearanceMm!==.5)
    fail("invalid report format or approval flags");
  const [catalogHash,workspaceHash]=await Promise.all([referenceRevision(base,cryptoProvider),referenceRevision(doc,cryptoProvider)]);
  if(report.catalogSha256!==catalogHash||report.workspaceSha256!==workspaceHash)fail("catalog/workspace revision mismatch");
  const p=registered?validateProject(doc,base):doc.project;
  if((!registered&&(doc.format!=="pcbwb-draft-workspace"||!Array.isArray(doc.evidence)))||!p||p.routes?.length||p.zones?.length||
     p.components.length<2||p.components.length>16||p.nets.length<1||p.nets.length>8||
     p.nets.some(n=>n.pins.length<2||n.pins.length>8)||report.requested!==p.nets.length||report.planned!==p.nets.length||
     !Array.isArray(report.paths)||report.paths.length>16||report.paths.length!==p.nets.reduce((sum,n)=>sum+n.pins.length-1,0))fail("unsupported workspace or incomplete paths");
  const {parts,registeredCount,localCount}=referenceRouteFootprints(base,p,registered?[]:doc.evidence,baseFootprints);
  // Scope reflects the pads actually used, not the presence of unused
  // frozen snapshots in a portable workspace envelope.
  const scope=registeredCount?(localCount?"untrusted-mixed-preview-only":"untrusted-registered-preview-only"):"untrusted-local-preview-only";
  if(mixed!==(registeredCount>0)||registered&&!mixed||report.scope!==scope)fail("scope does not match workspace");
  if(mixed&&report.registeredFootprintsSha256!==await referenceRevision(baseFootprints,cryptoProvider))fail("registered footprint revision mismatch");
  const fits=(q,w)=>Number.isFinite(q.x)&&Number.isFinite(q.y)&&Math.abs(q.x)+w/2+.5<=p.board.width/2+1e-6&&Math.abs(q.y)+w/2+.5<=p.board.height/2+1e-6;
  // Independent endpoint graph check: every net must be a spanning tree.
  // Counting branches alone could admit a disconnected cycle.
  const graphs=new Map(p.nets.map(n=>[n.name,n.pins.map((_,i)=>i)]));
  const root=(parents,i)=>{while(parents[i]!==i)i=parents[i];return i};
  for(const path of report.paths){
    if(!keys(path,"from,net,segments,to,vias,width"))fail("invalid path");
    const n=p.nets.find(n=>n.name===path.net);
    if(!n||!keys(path.from,"pin,ref")||!keys(path.to,"pin,ref")||samePin(path.from,path.to)||
       !n.pins.some(q=>samePin(q,path.from))||!n.pins.some(q=>samePin(q,path.to))||
       !Number.isFinite(path.width)||path.width<.2||path.width>5||
       !Array.isArray(path.segments)||path.segments.length<1||path.segments.length>101||
       !Array.isArray(path.vias)||path.vias.length>100)fail("invalid path endpoints or geometry count");
    const parents=graphs.get(path.net),a=root(parents,n.pins.findIndex(q=>samePin(q,path.from))),b=root(parents,n.pins.findIndex(q=>samePin(q,path.to)));
    if(a===b)fail("duplicate or cyclic net branch");
    parents[b]=a;
    const start=routeEndpoint(p,{parts},path.from),end=routeEndpoint(p,{parts},path.to);
    let prior=start,layer="top",vi=0;
    for(const s of path.segments){
      if(!keys(s,"from,layer,to,width")||!point(s.from)||!point(s.to)||s.width!==path.width||
         !fits(s.from,s.width)||!fits(s.to,s.width)||same(s.from,s.to)||!same(prior,s.from)||
         !["top","bottom"].includes(s.layer))fail("invalid/discontinuous segment");
      if(s.layer!==layer){
        const v=path.vias[vi++];
        if(!keys(v,"diameter,drill,x,y")||!same(v,s.from)||!Number.isFinite(v.diameter)||!Number.isFinite(v.drill)||
           v.drill<.1||v.diameter>5||v.diameter<path.width||v.diameter-v.drill<.1-1e-9||!fits(v,v.diameter))
          fail("invalid layer transition or via");
        layer=s.layer;
      }
      prior=s.to;
    }
    if(layer!=="top"||vi!==path.vias.length||!same(prior,end))fail("invalid terminal or via coverage");
  }
  for(const parents of graphs.values())if(parents.some((_,i)=>root(parents,i)!==root(parents,0)))fail("incomplete net connectivity");
  return report;
}
// All placed parts must explicitly permit editing; detached registered
// previews must not enable the adoption button.
export function canAdoptWorkspacePlan(project,evidence,catalog){
  const local=new Map(evidence.map(e=>[e.candidate.lcsc,e]));
  return project.components.every(c=>(!local.has(c.lcsc)||local.get(c.lcsc).editableDraft===true)&&
    (!catalog||canEditDraftRoute(catalog.parts.find(p=>p.lcsc===c.lcsc),catalog)));
}
export async function adoptRegisteredRoutePlan(base,doc,report,cryptoProvider=globalThis.crypto,footprints){
  if(doc?.schemaVersion!==1)throw Error("Only registered projects can adopt draft copper");
  return adoptWorkspaceRoutePlan(base,doc,report,cryptoProvider,footprints,null);
}
export async function adoptWorkspaceRoutePlan(base,doc,report,cryptoProvider=globalThis.crypto,footprints,importer){
  // Snapshot caller inputs before asynchronous digest checks and rederive capabilities.
  const [snapshot,document,plan,registeredFp]=JSON.parse(JSON.stringify([base,doc,report,footprints]));
  const {project,catalog,evidence}=resolveWorkspace(snapshot,document,importer);
  if(!canAdoptWorkspacePlan(project,evidence,catalog))
    throw Error("All placed parts must explicitly permit draft copper");
  await inspectReferenceRoutePlan(snapshot,document,plan,cryptoProvider,registeredFp);
  const fp=workspaceEditingFootprints(registeredFp,evidence);
  let next=project;
  for(const path of plan.paths){
    const waypoints=[];let vi=0;
    for(let i=0;i<path.segments.length-1;i++){
      const s=path.segments[i],following=path.segments[i+1];
      const point={...s.to};
      if(s.layer!==following.layer){const {diameter,drill}=path.vias[vi++];point.via={diameter,drill};}
      waypoints.push(point);
    }
    const edit={type:"add-route",from:path.from,to:path.to,width:path.width,waypoints};
    const copper=routeCopper(next,fp,edit);
    // Allow only the endpoint precision already accepted by the plan inspector.
    if(copper.segments.length!==path.segments.length||copper.vias.length!==path.vias.length||
       copper.segments.some((s,i)=>s.layer!==path.segments[i].layer||s.width!==path.segments[i].width||!same(s.from,path.segments[i].from)||!same(s.to,path.segments[i].to))||
       copper.vias.some((v,i)=>!same(v,path.vias[i])||v.diameter!==path.vias[i].diameter||v.drill!==path.vias[i].drill))
      throw Error("Editable route geometry mismatch");
    next=applyEdit(next,edit,catalog);
  }
  return workspaceDocument(next,evidence);
}

// Display-only statistics for already inspected geometry. Length sums
// individual branch segments (shared copper may be counted twice).
export function referenceRouteMetrics(report,net=null){
  const paths=(report?.paths??[]).filter(p=>net===null||p.net===net);
  const metrics={nets:new Set(paths.map(p=>p.net)).size,branches:paths.length,segments:0,vias:0,topMm:0,bottomMm:0};
  for(const path of paths){
    metrics.vias+=path.vias.length;
    for(const s of path.segments){
      metrics.segments++;
      metrics[s.layer==="top"?"topMm":"bottomMm"]+=Math.hypot(s.to.x-s.from.x,s.to.y-s.from.y);
    }
  }
  return metrics;
}

export function drawReferenceRoutePlan(svg,report,net=null){
  svg.querySelector("[data-reference-route-plan]")?.remove();
  if(!report)return;
  const ns="http://www.w3.org/2000/svg";
  const node=(tag,attrs,parent)=>{
    const e=svg.ownerDocument.createElementNS(ns,tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));
    parent.append(e);return e;
  };
  const group=node("g",{"data-reference-route-plan":"","pointer-events":"none","aria-label":"Reference-only routing candidates"},svg);
  for(const path of report.paths){
    if(net!==null&&path.net!==net)continue;
    for(const s of path.segments){
      const line=node("line",{x1:s.from.x,y1:-s.from.y,x2:s.to.x,y2:-s.to.y,stroke:s.layer==="top"?"#e879f9":"#22d3ee",
        "stroke-width":s.width,"stroke-dasharray":".7 .35","stroke-linecap":"round","data-reference-segment":s.layer},group);
      node("title",{},line).textContent=path.net+" / reference only / "+s.layer;
    }
    for(const v of path.vias)node("circle",{cx:v.x,cy:-v.y,r:v.diameter/2,fill:"none",stroke:"#e879f9","stroke-width":.12,"data-reference-via":""},group);
  }
}
