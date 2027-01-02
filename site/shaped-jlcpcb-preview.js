// Explicit review-only standard-header tables, never a factory release.
// The CLI must derive the report and outline frame from one checked archive.
export const csv=rows=>rows.map(row=>row.map(v=>{
  let s=String(v??"");
  if(typeof v==="string"&&/^[\s\uFEFF]*[=+\-@]/u.test(s))s="'"+s;
  return '"'+s.replace(/"/g,'""')+'"';
}).join(",")).join("\r\n")+"\r\n";

const referenceCsv=csv;
const hashes=["designSha256","boardSha256","manifestSha256","evidenceSha256"];
const flags=["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady"];
const hash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const safe=x=>typeof x==="string"&&x.length<=256&&x.trim()===x&&x.length>0&&!/[\u0000-\u001f\u007f]/u.test(x)&&! /^[\s\uFEFF]*[=+@-]/u.test(x);
const fail=()=>{throw Error("Invalid or incomplete JLCPCB-shaped table preview");};
// Independent recomputation from the model datum and explicit corrections.
// Allow the POS audit's 0.000002 mm tolerance and six-decimal rounding.
function candidateMatches(c,p){
 const a=c?.pcb;
 if(![0,90,180,270].includes(a?.rotation)||
    ![a.x,a.y,p.offsetXmm,p.offsetYmm,p.angleOffsetDeg].every(Number.isFinite)||
    Math.abs(p.offsetXmm)>100||Math.abs(p.offsetYmm)>100||Math.abs(p.angleOffsetDeg)>360)return false;
 const theta=a.rotation*Math.PI/180,cos=Math.cos(theta),sin=Math.sin(theta);
 const x=100+a.x+cos*p.offsetXmm-sin*p.offsetYmm;
 const y=a.y-100+sin*p.offsetXmm+cos*p.offsetYmm;
 const angle=((a.rotation+p.angleOffsetDeg)%360+360)%360;
 const diff=Math.abs(p.candidateRotationDeg-angle);
 return Math.abs(p.candidateXmm-x)<=0.000003&&Math.abs(p.candidateYmm-y)<=0.000003&&
   Math.min(diff,360-diff)<=0.000001;
}
function preview(report,model,frame,archived){
 const scopeOk=archived?report?.archiveIntegrityChecked===true&&report.archivedPosEvidenceOnly===true&&report.archiveAuthenticated===false&&report.freshIndependentPosAudit===false&&report.freshIndependentDrc===false&&report.freshGerberAudit===false&&frame?.archivedOutlineRecordOnly===true&&frame.posAndGerberOutlineFrameVerified===false:report?.freshIndependentPosAudit===true&&frame?.posAndGerberOutlineFrameVerified===true;
 const g=report?.footprintComparison;
 if(report?.format!=="pcbwb-shaped-assembly-evidence-review"||report.version!==1||
    report.userSuppliedEvidenceOnly!==true||!scopeOk||
    flags.some(k=>report[k]!==false)||!hashes.every(k=>hash(report[k]))||
    g?.format!=="pcbwb-shaped-footprint-comparison"||g.version!==1||
    g.allNumericMatches!==true||!hash(g.geometryEvidenceSha256)||
    hashes.some(k=>g[k]!==report[k])||
    [...flags,"independentSourceAuthenticated","physicalDatumAuthenticated","geometryReviewed"].some(k=>g[k]!==false)||
    frame?.factoryOriginVerified!==false||
    !hash(frame.sha256)||hashes.slice(0,3).some(k=>frame[k]!==report[k])||
    frame.outlineGeometry?.segments!==4||!Array.isArray(frame.modelCenterInPosAndGerberMm)||
    frame.modelCenterInPosAndGerberMm.join(",")!=="100,-100")fail();
 const w=model?.board?.width,h=model?.board?.height;
 if(![w,h].every(n=>Number.isFinite(n)&&n>=5&&n<=100)||
    Number(frame.outlineGeometry.widthMm)!==w||Number(frame.outlineGeometry.heightMm)!==h||
    !Array.isArray(model.components)||!model.components.length||model.components.length>64||
    ![report.placements,g.comparisons].every(a=>Array.isArray(a)&&a.length===model.components.length))fail();
 const placements=new Map(report.placements.map(p=>[p?.ref,p])),comparisons=new Map(g.comparisons.map(p=>[p?.ref,p]));
 if(placements.size!==model.components.length||comparisons.size!==model.components.length)fail();
 const bom=[["Comment","Designator","Footprint","LCSC Part #"]],cpl=[["Designator","Mid X","Mid Y","Layer","Rotation"]];
 const refs=new Set(),ids=new Map(),points=[];
 for(const c of [...model.components].sort((a,b)=>a.ref<b.ref?-1:a.ref>b.ref?1:0)){
  const p=placements.get(c.ref),q=comparisons.get(c.ref),part=c.reference;
  const mount=part?.format==="pcbwb-exact-footprint-reference"?"SMD":
    ["pcbwb-round-tht-reference","pcbwb-shaped-tht-reference"].includes(part?.format)?"THT":null;
  if(typeof c.ref!=="string"||!/^[A-Za-z]+[0-9]+$/.test(c.ref)||refs.has(c.ref.toUpperCase())||
     !p||!q||!mount||p.mount!==mount||p.side!=="Top"||
     !safe(p.manufacturerPart)||!safe(p.package)||p.manufacturerPart!==part.manufacturerPart||p.package!==part.package||
     typeof p.supplierLcsc!=="string"||!/^C[1-9][0-9]{0,11}$/.test(p.supplierLcsc)||
     (mount==="SMD"&&p.supplierLcsc!==part.lcsc)||q.supplierLcsc!==p.supplierLcsc||
     q.status!=="numeric-match"||!Array.isArray(q.differences)||q.differences.length||
     ![p.candidateXmm,p.candidateYmm,p.candidateRotationDeg].every(Number.isFinite)||
     p.candidateRotationDeg<0||p.candidateRotationDeg>=360||!candidateMatches(c,p))fail();
  refs.add(c.ref.toUpperCase());
  const id=JSON.stringify([p.manufacturerPart,p.package,mount]);
  if(ids.has(p.supplierLcsc)&&ids.get(p.supplierLcsc)!==id)fail();
  ids.set(p.supplierLcsc,id);
  const x=Number(p.candidateXmm.toFixed(6)),y=Number(p.candidateYmm.toFixed(6)),angle=Number(p.candidateRotationDeg.toFixed(6))%360;
  if(Math.abs(x-100)>w/2||Math.abs(y+100)>h/2||points.some(([a,b])=>Math.hypot(x-a,y-b)<.2-1e-9))fail();
  points.push([x,y]);
  bom.push([p.manufacturerPart,c.ref,p.package,p.supplierLcsc]);
  cpl.push([c.ref,x,y,"Top",angle]);
 }
 return {format:archived?"pcbwb-shaped-archived-jlcpcb-table-preview":"pcbwb-shaped-jlcpcb-table-preview",version:1,
   ...Object.fromEntries(hashes.map(k=>[k,report[k]])),geometryEvidenceSha256:g.geometryEvidenceSha256,
   outlineSha256:frame.sha256,referenceParity:true,count:refs.size,
   files:{"REVIEW_ONLY-JLCPCB-BOM.csv":referenceCsv(bom),"REVIEW_ONLY-JLCPCB-CPL.csv":referenceCsv(cpl)},
   scope:archived?"archived-standard-header-preview-only-not-for-order":"standard-header-preview-only-not-for-order",factoryOriginVerified:false,
   ...(archived?{archiveIntegrityChecked:true,archivedPosEvidenceOnly:true,archivedOutlineRecordOnly:true,archiveAuthenticated:false,freshIndependentPosAudit:false,freshIndependentDrc:false,freshGerberAudit:false,freshGerberOutlineAudit:false}:{}),
   ...Object.fromEntries(flags.map(k=>[k,false]))};
}

export function shapedJlcpcbPreview(report,model,frame){return preview(report,model,frame,false);}
export function archivedShapedJlcpcbPreview(report,model,frame){return preview(report,model,frame,true);}
