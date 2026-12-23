// Review tables only. The model datum is NOT a verified component centroid
// and the model angle is NOT a JLCPCB placement angle. Never upload these files.
const quote=v=>'"'+String(v).replaceAll('"','""')+'"';
const textCell=v=>{
  if(typeof v!=="string"||!v.trim()||v.length>256||/[\u0000-\u001f\u007f]/.test(v)||/^\s*[=+@-]/u.test(v))
    throw Error("Invalid or spreadsheet-unsafe part text");
  return v;
};
const csv=(header,rows)=>[header,...rows].map(row=>row.map(quote).join(",")).join("\r\n")+"\r\n";
export function assemblyReviewTables(project,catalog,revision){
  return reviewTables(project,catalog,revision,false);
}
// Explicit opt-in for detached four-layer design; angles remain top-view model values.
export function detachedAssemblyReviewTables(project,catalog,revision){
  if(project?.schemaVersion!==2||project.board?.copperLayerCount!==4||project.zones?.length)
    throw Error("Detached assembly review requires zone-free four-layer model");
  return reviewTables(project,catalog,revision,true);
}
// Explicit zoned candidate; no change to the ordinary detached table gate.
export function detachedZonedAssemblyReviewTables(project,catalog,revision){
  if(project?.schemaVersion!==2||project.board?.copperLayerCount!==4||
     !Array.isArray(project.zones)||!project.zones.length||project.zones.length>16)
    throw Error("Detached zoned assembly review requires 1–16 zones");
  return reviewTables(project,catalog,revision,true);
}
// Mixed schema-3 review is explicit; legacy SMD and detached gates are unchanged.
// These are design parts and footprint anchors, NOT an assembly BOM or CPL.
export function mixedAssemblyReviewTables(project,catalog,revision){
  if(project?.schemaVersion!==3||!Array.isArray(project.components)||
     !Array.isArray(catalog?.parts)||project.board?.copperLayerCount!==undefined||
     project.zones?.length)
    throw Error("Mixed assembly review requires a schema-3 two-layer model");
  const kinds=new Set(project.components.map(c=>catalog.parts.find(p=>p.lcsc===c.lcsc)?.assembly));
  if(!kinds.has("smd")||!kinds.has("tht"))throw Error("Mixed assembly review requires SMD and THT");
  return reviewTables(project,catalog,revision,false,true);
}
// Common review admits either supported mounting family, without changing legacy gates.
export function commonAssemblyReviewTables(project,catalog,revision){
  if(project?.schemaVersion!==3||!Array.isArray(project.components)||
     !Array.isArray(catalog?.parts)||project.board?.copperLayerCount!==undefined||
     project.zones?.length)
    throw Error("Common assembly review requires a schema-3 two-layer model");
  return reviewTables(project,catalog,revision,false,true);
}
// Combined artwork review: callers must first admit the full zoned/silk model.
// Keep the existing common schema-3 entry and detached bottom-side gate unchanged.
export function commonZonedSilkAssemblyReviewTables(project,catalog,revision){
  if(![3,4].includes(project?.schemaVersion)||!Array.isArray(project.components)||
     !Array.isArray(project.zones)||!project.zones.length||project.zones.length>16||
     !Array.isArray(project.silkscreen)||!project.silkscreen.length)
    throw Error("Combined assembly review requires zoned common artwork");
  const refs=project.components.map(c=>String(c.ref).toUpperCase());
  if(new Set(refs).size!==refs.length)throw Error("Case-insensitive duplicate assembly reference");
  return reviewTables(project,catalog,revision,false,true);
}
// Explicit four-layer mixed mounting review; model anchor only, never a CPL.
export function commonMixedFourLayerAssemblyReviewTables(project,catalog,revision){
  if(project?.schemaVersion!==4||project.board?.copperLayerCount!==4||
     !Array.isArray(project.components)||!Array.isArray(catalog?.parts)||
     project.zones?.length||project.silkscreen?.length)
    throw Error("Mixed four-layer assembly review requires zone-free common model");
  const refs=project.components.map(c=>String(c.ref).toUpperCase());
  if(new Set(refs).size!==refs.length)throw Error("Case-insensitive duplicate assembly reference");
  const kinds=new Set(project.components.map(c=>{
    const kind=catalog.parts.find(p=>p.lcsc===c.lcsc)?.assembly;
    if(kind==="tht"&&c.pcb?.side==="bottom")throw Error("THT placement requires top datum");
    return kind;
  }));
  if(!kinds.has("smd")||!kinds.has("tht"))throw Error("Mixed assembly review requires SMD and THT");
  return reviewTables(project,catalog,revision,true,true);
}
// Explicit four-layer single-mount review. The caller must separately admit
// the frozen design and audit the actual board; these are not factory centroids.
export function commonSingleMountFourLayerAssemblyReviewTables(project,catalog,revision){
  if(project?.schemaVersion!==4||project.board?.copperLayerCount!==4||
     !Array.isArray(project.components)||!Array.isArray(catalog?.parts)||
     project.zones?.length||project.silkscreen?.length)
    throw Error("Single-mount four-layer assembly review requires zone-free common model");
  const refs=project.components.map(c=>String(c.ref).toUpperCase());
  if(new Set(refs).size!==refs.length)throw Error("Case-insensitive duplicate assembly reference");
  const kinds=new Set(project.components.map(c=>{
    const kind=catalog.parts.find(p=>p.lcsc===c.lcsc)?.assembly;
    if(kind==="tht"&&c.pcb?.side==="bottom")throw Error("THT placement requires top datum");
    return kind;
  }));
  if(kinds.size!==1||(!kinds.has("smd")&&!kinds.has("tht")))
    throw Error("Single-mount assembly review requires exactly one supported mounting family");
  return reviewTables(project,catalog,revision,true,true);
}
function reviewTables(project,catalog,revision,allowBottom,allowTht=false){
  if(!/^[0-9a-f]{64}$/.test(revision)||!Array.isArray(project?.components)||
     !project.components.length||project.components.length>100||!Array.isArray(catalog?.parts))
    throw Error("Assembly review requires 1–100 placed components and a revision");
  const bom=[],placement=[],refs=new Set(),scope="REVIEW_ONLY_DO_NOT_ORDER";
  for(const c of [...project.components].sort((a,b)=>a.ref<b.ref?-1:a.ref>b.ref?1:0)){
    if(typeof c.ref!=="string"||! /^[A-Za-z]+[0-9]+$/.test(c.ref)||refs.has(c.ref))
      throw Error("Invalid or duplicate assembly reference");
    refs.add(c.ref);
    const matches=catalog.parts.filter(p=>p.lcsc===c.lcsc);
    const p=matches[0];
    if(matches.length!==1||!/^C[1-9][0-9]{0,11}$/.test(c.lcsc)||(p.assembly!=="smd"&&!(allowTht&&p.assembly==="tht")))
      throw Error("Missing or unsupported assembly identity: "+c.ref);
    const {x,y,rotation}=c.pcb??{};
    if(![x,y].every(v=>Number.isFinite(v)&&Math.abs(v)<=10000)||![0,90,180,270].includes(rotation))
      throw Error("Invalid model placement: "+c.ref);
    const side=c.pcb.side===undefined?"top":c.pcb.side;
    if(side!=="top"&&!(allowBottom&&side==="bottom"))throw Error("Unsupported assembly placement side: "+c.ref);
    bom.push([scope,revision,c.ref,c.lcsc,textCell(p.manufacturerPart),textCell(p.value),textCell(p.package),1]);
    placement.push([scope,revision,c.ref,c.lcsc,x,y,rotation,side==="bottom"?"Bottom":"Top"]);
  }
  return {
    bom:csv(["Status","Revision SHA-256","Reference","LCSC","Manufacturer part","Value","Package","Quantity"],bom),
    placement:csv(["Status","Revision SHA-256","Reference","LCSC","Model X mm (board center)","Model Y mm (up)","Model rotation deg (NOT JLCPCB)","Model side"],placement),
    count:refs.size
  };
}
