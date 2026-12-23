// Discovery is read-only. Design admission and the exact operation-specific
// capability checks remain the caller's responsibility.
export function selectManufacturingCapability(registry,path,responseType){
  if(!registry||registry.service!=="pcbwb-manufacturing-capabilities-v1"||
     registry.orderReady!==false||!Array.isArray(registry.endpoints)||
     !registry.endpoints.length||registry.endpoints.length>256)
    throw Error("未対応の製造機能一覧");
  const seen=new Set();
  let selected;
  for(const entry of registry.endpoints){
    if(!entry||typeof entry.path!=="string"||!/^\/api\/[a-z0-9-]+$/.test(entry.path)||
       seen.has(entry.path)||!["json","zip"].includes(entry.response)||
       !entry.capability||typeof entry.capability.service!=="string"||
       entry.capability.orderReady!==false)
      throw Error("不正な製造機能一覧");
    seen.add(entry.path);
    if(entry.path===path){
      if(entry.response!==responseType)throw Error("製造機能の出力形式が一致しません");
      selected=entry.capability;
    }
  }
  if(!selected)throw Error("この設計の製造機能はサーバー未対応です");
  return selected;
}

export async function readManufacturingCapability(endpoint,responseType,opts,valid,readJson,fetcher=fetch){
  if(!valid())throw Error("設計変更");
  const response=await fetcher("/api/manufacturing-capabilities",opts);
  if(!valid()){await response.body?.cancel();throw Error("設計変更");}
  // Older hosted deployments do not have discovery. Preserve the exact
  // legacy GET check only on 404; malformed or incomplete registries fail closed.
  if(response.status===404){
    await response.body?.cancel();
    if(!valid())throw Error("設計変更");
    return readJson(await fetcher(endpoint,opts),8192,valid);
  }
  const registry=await readJson(response,65536,valid);
  if(!valid())throw Error("設計変更");
  return selectManufacturingCapability(registry,endpoint.pathname,responseType);
}
