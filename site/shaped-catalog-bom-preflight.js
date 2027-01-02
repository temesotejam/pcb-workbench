import {csv} from "./shaped-jlcpcb-preview.js";
// Read-only exact catalog identity preflight. Not supplier or assembly qualification.
const code=x=>typeof x==="string"&&/^C[1-9][0-9]{0,11}$/.test(x);
const label=x=>typeof x==="string"&&x.length>0&&x.length<=256&&x.trim()===x&&!/[\u0000-\u001f\u007f]/u.test(x);
export function shapedCatalogBomPreflight(model,catalog){
  if(model?.format!=="pcbwb-detached-round-tht-board"||![1,2].includes(model.version)||
     !Array.isArray(model.components)||!model.components.length||model.components.length>64||
     catalog?.version!==1||!Array.isArray(catalog.parts)||catalog.parts.length>50000)
    throw Error("Invalid shaped catalog BOM input");
  const byId=new Map(),refs=new Set(),groups=new Map(),rows=[];
  for(const p of catalog.parts){
    if(!code(p?.lcsc)||byId.has(p.lcsc)||!label(p.manufacturerPart)||!label(p.package)||
       !["smd","tht"].includes(p.assembly))throw Error("Invalid or duplicate catalog identity");
    byId.set(p.lcsc,p);
  }
  for(const c of model.components){
    const part=c?.reference;
    if(typeof c?.ref!=="string"||!/^[A-Za-z]+[1-9][0-9]{0,5}$/.test(c.ref)||refs.has(c.ref.toUpperCase())||
       !label(part?.manufacturerPart)||!label(part.package))
      throw Error("Invalid or duplicate design identity");
    refs.add(c.ref.toUpperCase());
    const mount=part.format==="pcbwb-exact-footprint-reference"?"smd":
      ["pcbwb-round-tht-reference","pcbwb-shaped-tht-reference"].includes(part.format)?"tht":null;
    if(!mount)throw Error("Unsupported component identity");
    const declared=mount==="smd"&&code(part.lcsc)?part.lcsc:null;
    const p=byId.get(declared);
    let status=mount==="tht"?"explicit-supplier-binding-required":!declared?"missing-lcsc":
      !p?"not-in-snapshot":p.manufacturerPart!==part.manufacturerPart||p.package!==part.package||
      p.assembly!==mount?"identity-mismatch":"snapshot-match";
    const row={ref:c.ref,mount,manufacturerPart:part.manufacturerPart,package:part.package,
      declaredLcsc:declared,status,snapshotIdentityChecked:status==="snapshot-match"&&label(p.identityChecked)?p.identityChecked:null};
    rows.push(row);
    if(status==="snapshot-match"){
      if(!groups.has(declared))groups.set(declared,{lcsc:declared,manufacturerPart:p.manufacturerPart,package:p.package,mount,designators:[],quantity:0});
      const g=groups.get(declared);g.designators.push(c.ref);g.quantity++;
    }
  }
  const matched=rows.filter(r=>r.status==="snapshot-match").length;
  return {format:"pcbwb-shaped-catalog-bom-preflight",version:1,copperLayers:model.version===2?4:2,
    count:rows.length,matched,unresolved:rows.length-matched,allSnapshotIdentitiesMatch:matched===rows.length,
    rows,matchedGroups:[...groups.values()],supplierAuthenticated:false,stockVerified:false,
    footprintQualified:false,centroidVerified:false,rotationQualified:false,assemblyVerified:false,orderReady:false};
}

 // Browser hashes the explicitly defined serialized snapshots, not the fetched
 // catalog's original file bytes. The CLI continues to hash exact input files.
export async function encodeShapedCatalogBomSnapshot(model,catalog){
  const report=shapedCatalogBomPreflight(model,catalog);
  const encode=v=>new TextEncoder().encode(JSON.stringify(v,null,2));
  const design=encode(model),parts=encode(catalog);
  if(design.length>2*1024*1024||parts.length>2*1024*1024)throw Error("Snapshot exceeds 2 MiB");
  const sha=async bytes=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
  const [designSha256,catalogSnapshotSha256]=await Promise.all([sha(design),sha(parts)]);
  return {...report,inputEncoding:"UTF-8 JSON.stringify(value,null,2), no trailing newline",designSha256,catalogSnapshotSha256};
}

// Structural parity against the archived design, not independent supplier lookup.
export function validateShapedCatalogBomEvidence(b,model,designSha256,catalogSnapshotSha256,selections=null){
  const fail=()=>{throw Error("Invalid catalog BOM evidence");};
  if(b?.format!==(selections?"pcbwb-shaped-explicit-tht-bom-preflight":"pcbwb-shaped-catalog-bom-preflight")||b.version!==1||
     b.designSha256!==designSha256||b.catalogSnapshotSha256!==catalogSnapshotSha256||
     b.copperLayers!==(model.version===2?4:2)||
     ["supplierAuthenticated","stockVerified","footprintQualified","centroidVerified","rotationQualified","assemblyVerified","orderReady"].some(k=>b[k]!==false)||
     !Array.isArray(b.rows)||b.rows.length!==model.components.length||b.count!==b.rows.length||
     !Array.isArray(b.matchedGroups))fail();
  const groups=new Map();
  for(let i=0;i<b.rows.length;i++){
    const row=b.rows[i],c=model.components[i],p=c.reference;
    const mount=p.format==="pcbwb-exact-footprint-reference"?"smd":"tht";
    const selected=selections?.has(c.ref);
    if(selected&&mount!=="tht")fail();
    const declared=selected?selections.get(c.ref):mount==="smd"&&code(p.lcsc)?p.lcsc:null;
    const statuses=selected?["snapshot-match"]:mount==="tht"?["explicit-supplier-binding-required"]:declared?["not-in-snapshot","identity-mismatch","snapshot-match"]:["missing-lcsc"];
    if(row?.ref!==c.ref||row.mount!==mount||row.manufacturerPart!==p.manufacturerPart||
       row.package!==p.package||row.declaredLcsc!==declared||!statuses.includes(row.status)||
       (row.snapshotIdentityChecked!==null&&(!label(row.snapshotIdentityChecked)||row.status!=="snapshot-match")))fail();
    if(row.status==="snapshot-match"){
      if(!groups.has(declared))groups.set(declared,{lcsc:declared,manufacturerPart:p.manufacturerPart,package:p.package,mount,designators:[],quantity:0});
      const g=groups.get(declared);
      if(g.manufacturerPart!==p.manufacturerPart||g.package!==p.package)fail();
      g.designators.push(c.ref);g.quantity++;
    }
  }
  const matched=b.rows.filter(r=>r.status==="snapshot-match").length;
  if(b.matched!==matched||b.unresolved!==b.count-matched||b.allSnapshotIdentitiesMatch!==(matched===b.count)||
     b.matchedGroups.length!==groups.size)fail();
  for(const [i,g] of [...groups.values()].entries()){
    const actual=b.matchedGroups[i];
    if(!actual||["lcsc","manufacturerPart","package","mount","quantity"].some(k=>actual[k]!==g[k])||
       !Array.isArray(actual.designators)||actual.designators.length!==g.designators.length||
       actual.designators.some((v,j)=>v!==g.designators[j]))fail();
  }
  return {matched,unresolved:b.unresolved};
}

/**
 * Explicit, revision-bound THT supplier selections. Separate report format:
 * a selection and a catalog match are not geometry, stock or assembly approval.
 * The caller must supply the digest of the exact design bytes.
 */
export function shapedExplicitThtBomPreflight(model,catalog,binding,designSha256){
  const report=shapedCatalogBomPreflight(model,catalog);
  const fail=()=>{throw Error("Invalid or stale THT supplier binding");};
  if(typeof designSha256!=="string"||!/^[a-f0-9]{64}$/.test(designSha256)||
     binding?.format!=="pcbwb-tht-supplier-bindings"||binding.version!==1||
     Object.keys(binding).length!==4||binding.designSha256!==designSha256||
     !Array.isArray(binding.bindings)||binding.bindings.length>report.count)fail();
  const byRef=new Map(report.rows.map(r=>[r.ref,r])),byId=new Map(catalog.parts.map(p=>[p.lcsc,p]));
  const selected=new Map();
  for(const b of binding.bindings){
    if(!b||Object.keys(b).length!==2||typeof b.ref!=="string"||!code(b.lcsc)||
       byRef.get(b.ref)?.mount!=="tht"||selected.has(b.ref))fail();
    selected.set(b.ref,b.lcsc);
  }
  const groups=new Map();
  const rows=report.rows.map((r,i)=>{
    if(r.mount==="tht"&&selected.has(r.ref)){
      const lcsc=selected.get(r.ref),p=byId.get(lcsc),pads=model.components[i].reference.pads;
      const status=!p?"not-in-snapshot":p.assembly!=="tht"||
        p.manufacturerPart!==r.manufacturerPart||p.package!==r.package?"identity-mismatch":
        !hasNumberedPins(p,pads)?
        "pin-inventory-mismatch":"snapshot-match";
      r={...r,declaredLcsc:lcsc,status,snapshotIdentityChecked:status==="snapshot-match"&&label(p.identityChecked)?p.identityChecked:null};
    }
    if(r.status==="snapshot-match"){
      const p=byId.get(r.declaredLcsc);
      if(!groups.has(r.declaredLcsc))groups.set(r.declaredLcsc,{lcsc:r.declaredLcsc,
        manufacturerPart:p.manufacturerPart,package:p.package,mount:r.mount,designators:[],quantity:0});
      const g=groups.get(r.declaredLcsc);g.designators.push(r.ref);g.quantity++;
    }
    return r;
  });
  const matched=rows.filter(r=>r.status==="snapshot-match").length;
  return {...report,format:"pcbwb-shaped-explicit-tht-bom-preflight",designSha256,
    bindingCount:selected.size,rows,matched,unresolved:rows.length-matched,
    allSnapshotIdentitiesMatch:matched===rows.length,matchedGroups:[...groups.values()]};
}

function hasNumberedPins(p,pads){
  return Number.isSafeInteger(p.pinCount)&&p.pinCount>=1&&Array.isArray(pads)&&
    pads.length===p.pinCount&&new Set(pads.map(x=>x?.pin)).size===p.pinCount&&
    Array.from({length:p.pinCount},(_,j)=>String(j+1)).every(pin=>pads.some(x=>x?.pin===pin));
}

// Only exact catalog identity and numbered-pin matches are offered; no auto-selection.
export function shapedThtBindingChoices(model,catalog){
  const report=shapedCatalogBomPreflight(model,catalog);
  return report.rows.flatMap((row,i)=>row.mount!=="tht"?[]:[{ref:row.ref,
    manufacturerPart:row.manufacturerPart,package:row.package,
    choices:catalog.parts.filter(p=>p.assembly==="tht"&&p.manufacturerPart===row.manufacturerPart&&
      p.package===row.package&&hasNumberedPins(p,model.components[i].reference.pads)).map(p=>p.lcsc)}]);
}

// Match the exact pretty JSON bytes downloaded by the authoring editor.
export async function encodeShapedThtBindings(model,catalog,selections){
  const design=new TextEncoder().encode(JSON.stringify(model,null,2));
  if(design.length>2000000||!Array.isArray(selections)||!selections.length)throw Error("Missing or oversized THT binding");
  const bindings=selections.map(b=>({ref:b.ref,lcsc:b.lcsc}));
  const designSha256=Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",design)),x=>x.toString(16).padStart(2,"0")).join("");
  const binding={format:"pcbwb-tht-supplier-bindings",version:1,designSha256,bindings};
  const report=shapedExplicitThtBomPreflight(model,catalog,binding,designSha256);
  if(bindings.some(b=>!report.rows.some(r=>r.ref===b.ref&&r.declaredLcsc===b.lcsc&&r.status==="snapshot-match")))throw Error("THT selection does not match catalog identity and pin inventory");
  return binding;
}


// Read an explicitly supplied sidecar without normalizing away invalid fields.
// Recompute the current editor snapshot hash and revalidate every selection.
export async function decodeShapedThtBindings(model,catalog,text){
  if(typeof text!=="string"||text.length>65536||new TextEncoder().encode(text).length>65536)
    throw Error("Invalid or oversized THT supplier sidecar");
  const binding=JSON.parse(text);
  if(!Array.isArray(binding?.bindings)||!binding.bindings.length)
    throw Error("Missing THT supplier selections");
  const encoded=await encodeShapedThtBindings(model,catalog,binding.bindings);
  const report=shapedExplicitThtBomPreflight(model,catalog,binding,encoded.designSha256);
  if(binding.bindings.some(b=>!report.rows.some(r=>r.ref===b.ref&&r.declaredLcsc===b.lcsc&&r.status==="snapshot-match")))
    throw Error("THT selection no longer matches catalog");
  return encoded.bindings;
}

/** Standard-header BOM mapping of complete catalog identities only.
 * No placement output, geometric validation, DNP filtering or supplier approval.
 * Recompute from inputs rather than trusting a caller-provided report.
 */
export function shapedCatalogBomTable(model,catalog,binding=null,designSha256=null){
  const report=binding===null?shapedCatalogBomPreflight(model,catalog):
    shapedExplicitThtBomPreflight(model,catalog,binding,designSha256);
  if(!report.allSnapshotIdentitiesMatch||report.unresolved!==0||report.matched!==report.count)
    throw Error("Complete catalog identity matches required for BOM table preview");
  const safeCell=s=>label(s)&&! /^[\s\uFEFF]*[=+@-]/u.test(s);
  const groups=[...report.matchedGroups].sort((a,b)=>a.lcsc<b.lcsc?-1:a.lcsc>b.lcsc?1:0);
  const rows=[["Comment","Designator","Footprint","LCSC Part #"]],refs=new Set();
  for(const g of groups){
    if(!code(g.lcsc)||!safeCell(g.manufacturerPart)||!safeCell(g.package)||
       !g.designators.length||g.quantity!==g.designators.length)
      throw Error("Unsafe BOM preview identity");
    const ds=[...g.designators].sort();
    for(const d of ds){
      if(!/^[A-Za-z]+[1-9][0-9]{0,5}$/.test(d)||refs.has(d.toUpperCase()))
        throw Error("Duplicate or invalid BOM preview designator");
      refs.add(d.toUpperCase());
    }
    rows.push([g.manufacturerPart,ds.join(","),g.package,g.lcsc]);
  }
  if(refs.size!==report.count)throw Error("Incomplete BOM preview coverage");
  return {format:"pcbwb-shaped-catalog-bom-table-preview",version:1,
    scope:"catalog-identity-only-not-for-order",count:refs.size,groupCount:groups.length,
    allSnapshotIdentitiesMatch:true,includesAllComponents:true,
    supplierAuthenticated:false,stockVerified:false,footprintQualified:false,
    centroidVerified:false,rotationQualified:false,assemblyVerified:false,orderReady:false,
    files:{"REVIEW_ONLY-catalog-identity-BOM.csv":csv(rows)}};
}

/** Compare the independently validated placement identities with a freshly
 * computed complete catalog BOM. The caller supplies the checked design digest.
 * This is identity parity only, never a stock or assembly qualification.
 */
export function crossCheckShapedCatalogPlacement(model,catalog,binding,designSha256,report){
  return checkCatalogPlacement(model,catalog,binding,designSha256,report,false);
}

// Archive-only parity is explicitly separate from fresh CLI verification.
export function crossCheckArchivedShapedCatalogPlacement(model,catalog,binding,designSha256,report){
  return checkCatalogPlacement(model,catalog,binding,designSha256,report,true);
}
function checkCatalogPlacement(model,catalog,binding,designSha256,report,archived){
  const fail=()=>{throw Error("Catalog BOM and placement identity mismatch");};
  if(!/^[a-f0-9]{64}$/.test(designSha256??"")||
     report?.format!=="pcbwb-shaped-assembly-evidence-review"||
     report.version!==1||report.designSha256!==designSha256||
     (archived?!(report.archiveIntegrityChecked===true&&report.archivedPosEvidenceOnly===true&&
       report.archiveAuthenticated===false&&report.freshIndependentPosAudit===false&&
       report.freshIndependentDrc===false&&report.freshGerberAudit===false):
       report.freshIndependentPosAudit!==true)||
     ["supplierAuthenticated","stockVerified","centroidVerified","rotationQualified","assemblyVerified","orderReady"].some(k=>report[k]!==false)||
     !Array.isArray(report.placements))fail();
  const evidence=binding===null?shapedCatalogBomPreflight(model,catalog):
    shapedExplicitThtBomPreflight(model,catalog,binding,designSha256);
  const table=shapedCatalogBomTable(model,catalog,binding,designSha256);
  const placements=new Map(report.placements.map(p=>[p?.ref,p]));
  if(report.placements.length!==evidence.count||placements.size!==evidence.count)fail();
  for(const row of evidence.rows){
    const p=placements.get(row.ref);
    if(!p||row.status!=="snapshot-match"||p.supplierLcsc!==row.declaredLcsc||
       p.manufacturerPart!==row.manufacturerPart||p.package!==row.package||
       p.mount!==row.mount.toUpperCase()||p.side!=="Top")fail();
  }
  return {...table,format:archived?"pcbwb-shaped-archived-catalog-placement-parity":"pcbwb-shaped-catalog-placement-parity",designSha256,
    scope:archived?"archived-catalog-placement-identity-parity-only-not-for-order":"catalog-placement-identity-parity-only-not-for-order",
    ...(archived?{archiveIntegrityChecked:true,archivedPosEvidenceOnly:true,archiveAuthenticated:false,
      freshIndependentPosAudit:false,freshIndependentDrc:false,freshGerberAudit:false}:{}),
    catalogPlacementIdentityParity:true};
}

// For a checked archive, use the exact archived design digest, not a
// reserialization of the model. All THT choices must be explicitly supplied.
export function archivedShapedThtBindings(model,catalog,designSha256,selections){
  const fail=()=>{throw Error("Complete explicit THT selections for this archive required");};
  if(!/^[a-f0-9]{64}$/.test(designSha256??"")||!Array.isArray(selections))fail();
  const rows=shapedThtBindingChoices(model,catalog),byRef=new Map(rows.map(r=>[r.ref,r]));
  if(selections.length!==rows.length)fail();
  const seen=new Set();
  for(const s of selections){
    if(!s||Object.keys(s).length!==2||seen.has(s.ref)||!byRef.get(s.ref)?.choices.includes(s.lcsc))fail();
    seen.add(s.ref);
  }
  if(!rows.length)return null;
  const binding={format:"pcbwb-tht-supplier-bindings",version:1,designSha256,
    bindings:rows.map(r=>({ref:r.ref,lcsc:selections.find(s=>s.ref===r.ref).lcsc}))};
  const report=shapedExplicitThtBomPreflight(model,catalog,binding,designSha256);
  if(report.rows.some(r=>r.mount==="tht"&&r.status!=="snapshot-match"))fail();
  return binding;
}
