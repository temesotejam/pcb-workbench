// Explicit four-copper-layer transition map for an existing saved route geometry.
// Separate from schema-v1 two-layer projects; never changes their layer meaning.
export function remapFourLayerPaths(project,paths,map,workspaceSha256){
  const fail=m=>{throw Error("Four-layer review: "+m)};
  if(!map||Array.isArray(map)||Object.keys(map).sort().join(",")!=="format,routes,version,workspaceSha256"||
    map.format!=="pcbwb-four-layer-route-map"||map.version!==1||!(/^[0-9a-f]{64}$/.test(workspaceSha256))||
    map.workspaceSha256!==workspaceSha256||!Array.isArray(map.routes)||map.routes.length>2000)
    fail("invalid or stale route map");
  const routes=project.routes??[];
  if(routes.length!==paths.length)fail("saved route count mismatch");
  const claims=new Map();
  for(const row of map.routes){
    if(!row||Object.keys(row).sort().join(",")!=="id,toLayers"||typeof row.id!=="string"||
      claims.has(row.id)||!Array.isArray(row.toLayers)||row.toLayers.length>100)fail("invalid or duplicate route entry");
    claims.set(row.id,row.toLayers);
  }
  let innerSegments=0;
  const result=routes.map((route,i)=>{
    const p=paths[i],viaCount=route.waypoints.filter(w=>w.via!==undefined).length;
    if(p.net!==route.net||p.segments.length!==route.waypoints.length+1||p.vias.length!==viaCount)
      fail("saved geometry mismatch: "+route.id);
    const targets=claims.get(route.id);
    if(viaCount?(!targets||targets.length!==viaCount):claims.has(route.id))fail("explicit target required at each through-via: "+route.id);
    if(targets)claims.delete(route.id);
    let layer="top",j=0;
    const segments=p.segments.map((s,k)=>{
      const next={...s,layer};
      if(layer==="inner1"||layer==="inner2")innerSegments++;
      if(route.waypoints[k]?.via!==undefined){
        const target=targets[j++];
        if(!["top","inner1","inner2","bottom"].includes(target)||target===layer)
          fail("invalid layer transition: "+route.id);
        layer=target;
      }
      return next;
    });
    if(layer!=="top")fail("top SMD endpoint requires return to top: "+route.id);
    return {...p,segments};
  });
  if(claims.size)fail("unknown route entry");
  if(!innerSegments)fail("at least one inner-layer segment required");
  return {paths:result,innerSegments};
}

export const fourLayerNames=Object.freeze(["top","inner1","inner2","bottom"]);

// Start from the original two-layer geometry; never infer inner-layer choices.
// Draft rows may be edited before being validated by remapFourLayerPaths.
export function initialFourLayerRows(project){
  return (project.routes??[]).flatMap(route=>{
    const n=route.waypoints.filter(w=>w.via!==undefined).length;
    return n?[{id:route.id,toLayers:Array.from({length:n},(_,i)=>i%2===0?"bottom":"top")}]:[];
  });
}

// One shared browser/CLI map format. A map cannot be applied to a different
// workspace revision and the original workspace is never rewritten.
export async function fourLayerWorkspaceHash(doc,crypto=globalThis.crypto){
  const bytes=new TextEncoder().encode(JSON.stringify(doc));
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}
export function makeFourLayerMap(project,paths,rows,workspaceSha256){
  const map={format:"pcbwb-four-layer-route-map",version:1,workspaceSha256,
    routes:rows.map(r=>({id:r.id,toLayers:[...r.toLayers]}))};
  const geometry=remapFourLayerPaths(project,paths,map,workspaceSha256);
  return {map,geometry};
}

// View-only filtering: through-vias remain visible on every copper layer.
export function fourLayerView(geometry,layer="all"){
  if(layer!=="all"&&!fourLayerNames.includes(layer))throw Error("Invalid preview copper layer");
  const paths=geometry.paths.map(p=>({...p,segments:p.segments.filter(s=>layer==="all"||s.layer===layer)}));
  return {paths,showTopPads:layer==="all"||layer==="top",
    segmentCount:paths.reduce((n,p)=>n+p.segments.length,0),
    viaCount:paths.reduce((n,p)=>n+p.vias.length,0)};
}


// Portable, explicitly four-layer reference workspace. A distinct envelope is
// deliberately rejected by the ordinary schema-v1 two-layer editor/exporter.
// Hashes bind the exact source document and external geometry snapshots.
export function inspectFourLayerBundle(bundle,workspaceSha256,catalogSha256,footprintsSha256){
  const fail=()=>{throw Error("Four-layer workspace: invalid or stale bundle")};
  if(!bundle||Array.isArray(bundle)||Object.keys(bundle).sort().join(",")!=="catalogSha256,footprintsSha256,format,routeMap,version,workspace"||
    bundle.format!=="pcbwb-four-layer-workspace"||bundle.version!==1||
    !bundle.workspace||Array.isArray(bundle.workspace)||typeof bundle.workspace!=="object"||
    !(bundle.workspace.schemaVersion===1||bundle.workspace.format==="pcbwb-draft-workspace")||
    ![workspaceSha256,catalogSha256,footprintsSha256].every(h=>typeof h==="string"&&/^[0-9a-f]{64}$/.test(h))||
    bundle.catalogSha256!==catalogSha256||bundle.footprintsSha256!==footprintsSha256||
    bundle.routeMap?.format!=="pcbwb-four-layer-route-map"||bundle.routeMap.version!==1||
    bundle.routeMap.workspaceSha256!==workspaceSha256)fail();
  // The caller must reconstruct and remap actual saved copper before use.
  return {workspace:bundle.workspace,routeMap:bundle.routeMap};
}
export function makeFourLayerBundle(workspace,routeMap,workspaceSha256,catalogSha256,footprintsSha256){
  const bundle={format:"pcbwb-four-layer-workspace",version:1,workspace,routeMap,catalogSha256,footprintsSha256};
  inspectFourLayerBundle(bundle,workspaceSha256,catalogSha256,footprintsSha256);
  return JSON.parse(JSON.stringify(bundle));
}
