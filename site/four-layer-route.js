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
