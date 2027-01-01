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
