// Untrusted imported display geometry. Never a manufacturing approval or edit.
export const PREVIEW_LIMIT=4*1024*1024;
const shaPattern=/^[a-f0-9]{64}$/;
export async function previewSnapshotHash(value){
  const bytes=new TextEncoder().encode(JSON.stringify(value,null,2)+"\n");
  return Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
}
export async function inspectDetachedZonePreview(data,project,catalog,footprints){
  if(data?.format!=="pcbwb-detached-zone-preview"||data.version!==1||data.orderReady!==false||
     !shaPattern.test(data.filledBoardSha256??""))throw Error("銅箔プレビュー形式不正");
  const [model,catalogHash,fp]=await Promise.all([project,catalog,footprints].map(previewSnapshotHash));
  if(data.modelSha256!==model||data.catalogSha256!==catalogHash||data.footprintsSha256!==fp)
    throw Error("設計または部品データのリビジョン不一致");
  return inspectZoneContours(data,project);
}

export function inspectCommonZonePreview(data, document, requestHash, localEvidence, {fourLayer=false,mixedSides=false,silkPreview=false}={}) {
  if(typeof fourLayer!=="boolean"||typeof mixedSides!=="boolean"||typeof silkPreview!=="boolean"||(mixedSides&&(!fourLayer||localEvidence!==false))||(silkPreview&&!mixedSides))throw Error("銅箔層・部品資料指定不正");
  if(silkPreview&&(!Array.isArray(document?.project?.silkscreen)||!document.project.silkscreen.length))throw Error("シルク付きプレビューには線分が必要です");
  const allowed=fourLayer?["top","inner1","inner2","bottom"]:["top","bottom"];
  const isHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  if (data?.format !== (silkPreview?"pcbwb-common-mixed-four-layer-zoned-silk-preview":mixedSides?"pcbwb-common-mixed-four-layer-zone-preview":fourLayer?"pcbwb-common-four-layer-zone-preview":"pcbwb-common-zone-preview") || data.version !== 1 ||
      data.orderReady !== false || typeof localEvidence !== "boolean" ||
      data.localEvidence !== localEvidence || !isHash(requestHash) ||
      data.requestSha256 !== requestHash ||
      !["designSha256","filledBoardSha256","manifestSha256"].every(key => isHash(data[key])) ||
      document?.project?.schemaVersion !== (fourLayer?4:3) ||
      !Array.isArray(document.project.zones) || !document.project.zones.every(z => allowed.includes(z.layer)))
    throw Error("共通銅箔プレビュー形式または送信リビジョン不一致");
  return inspectZoneContours(data, document.project);
}

function inspectZoneContours(data,project){
  const expected=new Map((project.zones??[]).map(z=>[z.id,z]));
  if(!expected.size||expected.size>16||!Array.isArray(data.zones)||data.zones.length!==expected.size)
    throw Error("銅箔ゾーン数不一致");
  let total=0;
  const rows=data.zones.map(z=>{
    const spec=expected.get(z?.id);
    if(!spec||spec.net!==z.net||spec.layer!==z.layer||!Array.isArray(z.contours)||!z.contours.length)
      throw Error("銅箔ゾーン識別不一致");
    expected.delete(z.id);
    const b=spec.bounds,tol=1e-5;
    const contours=z.contours.map(ps=>{
      if(!Array.isArray(ps)||ps.length<3||(total+=ps.length)>100000)throw Error("銅箔頂点数不正");
      let twiceArea=0;
      const pts=ps.map(p=>{
        if(!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||
           p[0]<b.xMin-tol||p[0]>b.xMax+tol||p[1]<b.yMin-tol||p[1]>b.yMax+tol)
          throw Error("銅箔頂点がゾーン外または不正");
        return [p[0],p[1]];
      });
      for(let i=0;i<pts.length;i++){const [x,y]=pts[i],[u,v]=pts[(i+1)%pts.length];twiceArea+=x*v-y*u}
      if(Math.abs(twiceArea)<=1e-12)throw Error("銅箔輪郭面積不正");
      return pts;
    });
    return {id:z.id,net:z.net,layer:z.layer,contours};
  });
  return rows;
}
export function zoneContourPath(contours){
  return contours.map(ps=>ps.map(([x,y],i)=>(i?"L":"M")+x+" "+(-y)).join(" ")+" Z").join(" ");
}
