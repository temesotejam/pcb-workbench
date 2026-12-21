import {routeCopper,routeDraftCopper} from "./route-geometry.js";
import {completePinPads,placedPadGeometry} from "./footprint-preview.js";

// Advisory geometry only: capsule tracks, via disks and optionally exact SMD rectangles/disks.
// Never replace independent KiCad ERC/DRC or infer pad connectivity.
export function scanCopperClearance(items,clearance=.2,{maxComparisons=150000,maxItems=5000,maxFindings=100,copperLayerCount=2,boardEdge=null,trackClearance=null,holeClearance=null,draftOnly=false}={}){
  if(!Number.isFinite(clearance)||clearance<0||clearance>5)throw new Error("Invalid draft clearance");
  if(trackClearance!==null&&(!Number.isFinite(trackClearance)||trackClearance<0||trackClearance>5))throw Error("Invalid reference track spacing");
  if(holeClearance!==null&&(!Number.isFinite(holeClearance)||holeClearance<0||holeClearance>5))throw Error("Invalid reference hole-to-copper spacing");
  if(![maxItems,maxComparisons,maxFindings].every(n=>Number.isSafeInteger(n)&&n>=0))throw Error("Invalid copper scan limit");
  const searchGap=Math.max(clearance,trackClearance??clearance,holeClearance??clearance);
  if(copperLayerCount!==2&&copperLayerCount!==4)throw new Error("Invalid draft copper stack");
  if(boardEdge!==null&&(!Number.isFinite(boardEdge.width)||!Number.isFinite(boardEdge.height)||boardEdge.width<=0||boardEdge.height<=0))throw Error("Invalid rectangular board dimensions");
  const layers=copperLayerCount===4?["top","inner1","inner2","bottom"]:["top","bottom"];
  const result={findings:[],checkedPairs:0,totalFindings:0,complete:true,clearance,orderReady:false};
  if(items.length>maxItems)return {...result,complete:false,reason:"primitive limit"};
  const finitePoint=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
  const dist=(p,a,b)=>{
    const dx=b.x-a.x,dy=b.y-a.y,l=dx*dx+dy*dy;
    const t=l?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/l)):0;
    return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
  };
  const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  const opposite=(a,b)=>(a>0&&b<0)||(a<0&&b>0);
  const separation=(a,b,c,d)=>{
    // A proper interior intersection has zero centerline distance. Endpoint
    // and collinear cases (including zero-length via disks) use projections.
    if(opposite(cross(a,b,c),cross(a,b,d))&&opposite(cross(c,d,a),cross(c,d,b)))return 0;
    return Math.min(dist(a,c,d),dist(b,c,d),dist(c,a,b),dist(d,a,b));
  };
  const edges=vertices=>vertices.map((p,i)=>[p,vertices[(i+1)%vertices.length]]);
  const inside=(p,polygon)=>edges(polygon).every(([a,b])=>cross(a,b,p)>=0);
  const gapBetween=(a,b)=>{
    if(!a.vertices&&!b.vertices)return separation(a.a,a.b,b.a,b.b)-a.radius-b.radius;
    if(!a.vertices)[a,b]=[b,a];
    if(b.vertices){
      if(inside(a.vertices[0],b.vertices)||inside(b.vertices[0],a.vertices))return 0;
      return Math.min(...edges(a.vertices).flatMap(([p,q])=>edges(b.vertices).map(([u,v])=>separation(p,q,u,v))));
    }
    if(inside(b.a,a.vertices)||inside(b.b,a.vertices))return -b.radius;
    return Math.min(...edges(a.vertices).map(([p,q])=>separation(p,q,b.a,b.b)))-b.radius;
  };
  const shapes=items.map(s=>{
    if(s.rectangle!==undefined){
      const {width,height,rotation}=s.rectangle;
      if(!finitePoint(s.a)||![width,height,rotation].every(Number.isFinite)||width<=0||height<=0||!layers.includes(s.layer)||typeof s.net!=="string"||!s.net)throw Error("Invalid draft copper rectangle");
      const angle=rotation*Math.PI/180,c=Math.cos(angle),sin=Math.sin(angle);
      const vertices=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>({x:s.a.x+u*width/2*c-v*height/2*sin,y:s.a.y+u*width/2*sin+v*height/2*c}));
      return {...s,vertices,minX:Math.min(...vertices.map(p=>p.x)),maxX:Math.max(...vertices.map(p=>p.x)),minY:Math.min(...vertices.map(p=>p.y)),maxY:Math.max(...vertices.map(p=>p.y))};
    }
    if(!finitePoint(s.a)||!finitePoint(s.b)||!Number.isFinite(s.radius)||s.radius<=0||!layers.includes(s.layer)||typeof s.net!=="string"||!s.net)throw new Error("Invalid draft copper primitive");
    return {...s,minX:Math.min(s.a.x,s.b.x)-s.radius,maxX:Math.max(s.a.x,s.b.x)+s.radius,minY:Math.min(s.a.y,s.b.y)-s.radius,maxY:Math.max(s.a.y,s.b.y)+s.radius};
  }).sort((a,b)=>a.minX-b.minX);
  const eps=1e-9;
  // Exact extrema of disks/capsules and oriented rectangles against the
  // centered rectangular board. A through-via is reported per copper layer.
  if(boardEdge!==null)for(const a of shapes){
    if(a.hole===true||(draftOnly&&!a.draft))continue;
    const gaps=[["left",a.minX+boardEdge.width/2],["right",boardEdge.width/2-a.maxX],["bottom",a.minY+boardEdge.height/2],["top",boardEdge.height/2-a.maxY]];
    for(const [edge,gap] of gaps){
      if(gap>eps&&gap+eps>=clearance)continue;
      result.totalFindings++;
      if(result.findings.length<maxFindings)result.findings.push({a:a.id,b:"board-edge:"+edge,netA:a.net,netB:"",layer:a.layer,gapMm:gap,kind:"board-edge"});
    }
  }
  for(let i=0;i<shapes.length;i++){
    const a=shapes[i];
    for(let j=i+1;j<shapes.length;j++){
      const b=shapes[j];
      if(b.minX>a.maxX+searchGap+eps)break;
      if(result.checkedPairs>=maxComparisons)return {...result,complete:false,reason:"comparison limit"};
      result.checkedPairs++;
      if(draftOnly&&Boolean(a.draft)===Boolean(b.draft))continue;
      const holePair=a.hole===true||b.hole===true;
      if(holePair&&(holeClearance===null||(a.hole===true&&b.hole===true)))continue;
      const minimum=holePair?holeClearance:trackClearance!==null&&a.track===true&&b.track===true?trackClearance:clearance;
      if(a.layer!==b.layer||(!a.unassigned&&!b.unassigned&&a.net===b.net)||b.minY>a.maxY+minimum+eps||a.minY>b.maxY+minimum+eps)continue;
      const gap=gapBetween(a,b);
      if(gap>eps&&gap+eps>=minimum)continue;
      result.totalFindings++;
      if(result.findings.length<maxFindings)result.findings.push({a:a.id,b:b.id,netA:a.net,netB:b.net,layer:a.layer,gapMm:gap,kind:holePair?"hole-copper":gap<=eps?"overlap":"clearance",...(trackClearance!==null||holePair?{minimumMm:minimum}:{})});
    }
  }
  return result;
}

export function inspectDraftClearance(project,footprints,clearance=.2,{allowBottom=false,padPinsByRef=null,includeBoardEdge=false,trackClearance=null,holeClearance=null}={}){
  const copperLayerCount=project.schemaVersion===2&&project.board?.copperLayerCount===4?4:2;
  const layers=copperLayerCount===4?["top","inner1","inner2","bottom"]:["top","bottom"];
  const items=[],unavailable=[];
  for(const route of project.routes??[]){
    let copper;
    try{copper=routeCopper(project,footprints,route,{allowBottom:allowBottom&&copperLayerCount===4})}catch(e){unavailable.push({id:route.id,message:e.message});continue}
    for(const [i,s] of copper.segments.entries())items.push({id:route.id+":S"+(i+1),net:route.net,layer:s.layer,a:s.from,b:s.to,radius:s.width/2,track:true});
    for(const [i,v] of copper.vias.entries())for(const layer of layers){
      const id=route.id+":V"+(i+1);
      items.push({id,net:route.net,layer,a:v,b:v,radius:v.diameter/2});
      if(holeClearance!==null)items.push({id:id+":hole",net:route.net,layer,a:v,b:v,radius:v.drill/2,hole:true});
    }
    if(items.length>5000)break;
  }
  if(padPinsByRef!==null&&items.length<=5000){
    const byPin=new Map();
    for(const net of project.nets??[])for(const pin of net.pins)byPin.set(pin.ref+":"+pin.pin,net.name);
    for(const component of project.components){
      const pins=padPinsByRef.get(component.ref);
      const pads=Array.isArray(pins)&&pins.length?completePinPads(footprints?.parts?.[component.lcsc]?.pads,pins):null;
      if(!pads){unavailable.push({id:component.ref,message:"Exact pad set unavailable"});continue}
      for(const pad of pads){
        const id=component.ref+":"+pad.pin;
        try{
          const a=placedPadGeometry(component.pcb,pad);
          if(a.layer==="bottom"&&(!allowBottom||copperLayerCount!==4))throw Error("Bottom pad requires side-aware geometry");
          const net=byPin.get(id);
          items.push({id:"pad:"+id,net:net??"未割当",unassigned:net===undefined,layer:a.layer,a,b:a,...(pad.shape==="circle"?{radius:pad.radius}:{rectangle:{width:pad.width,height:pad.height,rotation:a.rotation}})});
        }catch(e){unavailable.push({id,message:e.message})}
      }
      if(items.length>5000)break;
    }
  }
  const result=scanCopperClearance(items,clearance,{copperLayerCount,boardEdge:includeBoardEdge?project.board:null,trackClearance,holeClearance});
  return {...result,complete:result.complete&&!unavailable.length,unavailable,...(trackClearance!==null?{trackClearance}:{}),...(holeClearance!==null?{holeClearance}:{}),scope:(padPinsByRef===null?"different-net manual track and via copper only; excludes pads":"manual track, via and exact SMD pad copper; includes unassigned pads")+(includeBoardEdge?"; includes rectangular board edge":"; excludes board edge")+(holeClearance!==null?"; includes manual through-via drill to different-net copper":"; excludes holes")+"; excludes zones, other board rules and connectivity"};
}

// Bounded advisory: incomplete scans never read as a pass.
export function formatSideClearance(result){
  const lines=[(result.complete?"確認完了":"検査未完了")+": "+result.totalFindings+" 件 / "+result.clearance+" mm"];
  if(result.trackClearance!==undefined)lines.push("異ネット配線同士の参考間隔 "+result.trackClearance+" mm（その他・基板端は従来値）");
  if(result.holeClearance!==undefined)lines.push("貫通ビア穴と異ネット銅箔の参考間隔 "+result.holeClearance+" mm");
  for(const f of result.findings.slice(0,20))lines.push(f.layer+" "+f.a+" ("+f.netA+") / "+f.b+" ("+f.netB+"): "+(f.kind==="hole-copper"?"穴と銅箔の間隔不足":f.kind==="board-edge"?"基板端間隔不足・越境":f.kind==="overlap"?"銅箔接触・重なり":"クリアランス不足")+" "+f.gapMm.toFixed(3)+" mm");
  if(result.totalFindings>20)lines.push("他 "+(result.totalFindings-20)+" 件");
  if(!result.complete)lines.push("比較上限・形状未取得等: "+(result.reason??"")+" / 形状未取得 "+result.unavailable.length+" 件");
  return lines.join("\n");
}

// Selected rigid-PCB through-via figures, not a complete fabrication rule profile.
// JLCPCB Capabilities / Drilling, checked 2026-12-09:
// https://jlcpcb.com/capabilities/Capabilities
// Preferred drill 0.2 mm and preferred diameter difference 0.15 mm;
// radial annular width is half the difference. Via-hole gap 0.2 mm.
export const jlcViaReference=Object.freeze({minDrill:.2,minAnnular:.075,minGap:.2});
export function applyJlcViaReference(getField){
  for(const [key,value] of Object.entries(jlcViaReference))getField(key).value=String(value);
}

// Reference checks for committed circular through-vias only, independent of net and layer.
export function scanViaHoles(vias,{minDrill=.3,minAnnular=.15,minGap=.25,maxItems=5000,maxComparisons=150000,maxFindings=100}={}){
  if(![minDrill,minAnnular,minGap].every(n=>Number.isFinite(n)&&n>=0&&n<=5))throw Error("Invalid reference via rule");
  if(![maxItems,maxComparisons,maxFindings].every(n=>Number.isSafeInteger(n)&&n>=0))throw Error("Invalid via scan limit");
  const result={findings:[],totalFindings:0,checkedPairs:0,complete:true,viaCount:vias.length,orderReady:false,rules:{minDrill,minAnnular,minGap}};
  if(vias.length>maxItems)return {...result,complete:false,reason:"via limit"};
  const eps=1e-9;
  const add=(kind,a,b,actualMm,minimumMm)=>{
    result.totalFindings++;
    if(result.findings.length<maxFindings)result.findings.push({kind,a:a.id,b:b?.id??null,actualMm,minimumMm});
  };
  const sorted=vias.map(v=>{
    if(typeof v.id!=="string"||!v.id||![v.x,v.y,v.diameter,v.drill].every(Number.isFinite)||v.drill<=0||v.diameter<=v.drill)throw Error("Invalid through-via geometry");
    return {...v,left:v.x-v.drill/2,right:v.x+v.drill/2};
  }).sort((a,b)=>a.left-b.left);
  for(const v of sorted){
    if(v.drill+eps<minDrill)add("drill",v,null,v.drill,minDrill);
    const annular=(v.diameter-v.drill)/2;
    if(annular+eps<minAnnular)add("annular",v,null,annular,minAnnular);
  }
  for(let i=0;i<sorted.length;i++){
    const a=sorted[i];
    for(let j=i+1;j<sorted.length;j++){
      const b=sorted[j];
      if(b.left>a.right+minGap+eps)break;
      if(result.checkedPairs>=maxComparisons)return {...result,complete:false,reason:"via comparison limit"};
      result.checkedPairs++;
      const gap=Math.hypot(a.x-b.x,a.y-b.y)-(a.drill+b.drill)/2;
      if(gap<=eps||gap+eps<minGap)add("hole-gap",a,b,gap,minGap);
    }
  }
  return result;
}
export function inspectDraftViaHoles(project,footprints,{allowBottom=false,...rules}={}){
  const vias=[],unavailable=[];
  const sideAware=allowBottom&&project.schemaVersion===2&&project.board?.copperLayerCount===4;
  for(const route of project.routes??[]){
    try{
      const copper=routeCopper(project,footprints,route,{allowBottom:sideAware});
      for(const [i,v] of copper.vias.entries())vias.push({...v,id:route.id+":V"+(i+1)});
    }catch(e){unavailable.push({id:route.id,message:e.message})}
    if(vias.length>(rules.maxItems??5000))break;
  }
  const report=scanViaHoles(vias,rules);
  return {...report,complete:report.complete&&!unavailable.length,unavailable};
}
export function formatViaHoles(report){
  const {minDrill,minAnnular,minGap}=report.rules;
  const lines=["貫通ビア穴（参考・手動配線のみ）: "+(report.complete?"確認完了":"検査未完了")+" / "+report.viaCount+" 穴 / "+report.totalFindings+" 件",
    "最小穴径 "+minDrill+" / 環幅 "+minAnnular+" / 穴間隔 "+minGap+" mm（製造規則ではありません）"];
  const labels={drill:"穴径不足",annular:"環幅不足","hole-gap":"穴間隔不足・接触"};
  for(const f of report.findings.slice(0,20))lines.push(f.a+(f.b?" / "+f.b:"")+": "+labels[f.kind]+" "+f.actualMm.toFixed(3)+" mm (参考 "+f.minimumMm+" mm)");
  if(report.totalFindings>20)lines.push("他 "+(report.totalFindings-20)+" 件");
  if(!report.complete)lines.push((report.reason??"配線形状未取得")+" / 形状未取得 "+(report.unavailable?.length??0)+" 件");
  return lines.join("\n");
}

// Every committed manual route currently has a single width for all its segments.
// Inspect the declared width once per route; no claim about generated copper or geometry.
export function inspectDraftTrackWidths(project,{minWidth=.2,maxRoutes=5000,maxFindings=100}={}){
  if(!Number.isFinite(minWidth)||minWidth<0||minWidth>5)throw Error("Invalid reference track width");
  if(![maxRoutes,maxFindings].every(n=>Number.isSafeInteger(n)&&n>=0))throw Error("Invalid track width scan limit");
  const routes=project.routes??[];
  const report={minWidth,routeCount:routes.length,checkedRoutes:0,totalFindings:0,findings:[],unavailable:0,complete:true,orderReady:false};
  if(routes.length>maxRoutes)return {...report,complete:false,reason:"route limit"};
  for(const route of routes){
    if(typeof route.id!=="string"||!route.id||!Number.isFinite(route.width)||route.width<.05||route.width>5){
      report.unavailable++;report.complete=false;continue;
    }
    report.checkedRoutes++;
    if(route.width+1e-9<minWidth){
      report.totalFindings++;
      if(report.findings.length<maxFindings)report.findings.push({id:route.id,net:route.net,actualMm:route.width,minimumMm:minWidth});
    }
  }
  return report;
}
export function formatTrackWidths(report){
  const lines=["手動配線幅（参考）: "+(report.complete?"確認完了":"検査未完了")+" / "+report.checkedRoutes+" / "+report.routeCount+" 配線 / "+report.totalFindings+" 件",
    "参考最小配線幅 "+report.minWidth+" mm（製造規則ではありません）"];
  for(const f of report.findings.slice(0,20))lines.push(f.id+" ("+f.net+"): 配線幅不足 "+f.actualMm.toFixed(3)+" mm");
  if(report.totalFindings>20)lines.push("他 "+(report.totalFindings-20)+" 件");
  if(!report.complete)lines.push((report.reason??"配線幅未取得")+" / 未取得 "+report.unavailable+" 件");
  return lines.join("\n");
}

// Selected rigid-board track width/spacing values only; not a process qualification.
// JLCPCB Capabilities / Traces, checked 2026-12-09.
// https://jlcpcb.com/capabilities/Capabilities
export function jlcTrackReference(copperLayerCount,oz){
  const values=copperLayerCount===2?new Map([[1,.10],[2,.16],[2.5,.20],[3.5,.25],[4.5,.30]]):copperLayerCount===4?new Map([[1,.09],[2,.15]]):null;
  if(!values?.has(oz))throw Error("Unsupported JLC reference layer/weight");
  const mm=values.get(oz);
  return {minWidth:mm,minSpacing:mm};
}

// Committed common-model preview only. Rounded SMD pads are deliberately
// omitted rather than approximated as exact copper. Zones are not filled here.
export function inspectCommonPreviewClearance(project,preview,clearance=.2,{draft=null}={}){
  const copperLayerCount=project.schemaVersion===4?4:2;
  const layers=copperLayerCount===4?["top","inner1","inner2","bottom"]:["top","bottom"];
  const items=[],unavailable=[];
  const owners=new Map(project.nets.flatMap(n=>n.pins.map(p=>[JSON.stringify([p.ref,p.pin]),n.name])));
  for(const [i,s] of preview.segments.entries())
    items.push({id:s.routeId+":S"+(i+1),net:s.net,layer:s.layer,a:s.from,b:s.to,radius:s.width/2,track:true});
  for(const [i,v] of (preview.vias??[]).entries())for(const layer of layers)
    items.push({id:"via:"+(i+1),net:v.net,layer,a:v,b:v,radius:v.diameter/2});
  for(const p of preview.pads){
    const id="pad:"+p.ref+":"+p.pin,net=owners.get(JSON.stringify([p.ref,p.pin]));
    if(p.shape!=="circle"&&p.shape!=="rect"&&p.shape!=="rotated_rect"){unavailable.push({id,message:"Unsupported exact pad contour"});continue;}
    for(const layer of p.drill!==undefined?layers:[p.layer])
      items.push({id,net:net??"未割当",unassigned:net===undefined,layer,a:p,b:p,
        ...(p.shape==="circle"?{radius:p.radius}:{rectangle:{width:p.width,height:p.height,rotation:p.rotation}})});
  }
  if(draft){
    for(const [i,s] of draft.path.segments.entries())
      items.push({id:"draft-segment:"+i,net:draft.net,layer:s.layer,a:s.from,b:s.to,radius:s.width/2,track:true,draft:true});
    for(const [i,v] of draft.path.vias.entries())for(const layer of layers)
      items.push({id:"draft-via:"+i,net:draft.net,layer,a:v,b:v,radius:v.diameter/2,draft:true});
  }
  const report=scanCopperClearance(items,clearance,{copperLayerCount,boardEdge:project.board,
    ...(draft?{draftOnly:true,maxComparisons:20000,maxFindings:40}:{})});
  return {...report,complete:report.complete&&!unavailable.length,unavailable};
}


// Ephemeral path versus committed copper and board edge. No existing/existing
// findings consume the display budget, and no path is admitted or modified.
export function inspectCommonRouteDraftClearance(project,preview,path,net,clearance=.2){
  if(!Number.isFinite(clearance)||clearance<0||clearance>5)throw Error("Invalid draft clearance");
  if(project.schemaVersion!==4||typeof net!=="string"||!net)throw Error("Invalid four-layer draft identity");
  const empty={findings:[],checkedPairs:0,totalFindings:0,complete:true,clearance,orderReady:false,unavailable:[]};
  if(clearance===0||(!path.segments.length&&!path.vias.length))return empty;
  const count=preview.segments.length+4*(preview.vias??[]).length+
    preview.pads.reduce((n,p)=>n+(p.drill===undefined?1:4),0)+path.segments.length+4*path.vias.length;
  if(count>5000)return {...empty,complete:false,reason:"primitive limit"};
  return inspectCommonPreviewClearance(project,preview,clearance,{draft:{path,net}});
}

// Optional interactive admission checks the exact final endpoint, not the
// snapped cursor preview. A bounded/incomplete scan is never a clean result.
export function requireCommonDraftClearance(project,preview,draft,endpoint,clearance){
  if(!Number.isFinite(clearance)||clearance<=0||clearance>5)
    throw Error("配線確定保護には 0 より大きい 5 mm 以下の参考間隔が必要です");
  if(!Number.isFinite(endpoint?.x)||!Number.isFinite(endpoint?.y))
    throw Error("配線終点の座標が不正です");
  const path=routeDraftCopper(draft,endpoint);
  if(!path.segments.length)throw Error("配線形状がありません");
  const report=inspectCommonRouteDraftClearance(project,preview,path,draft.net,clearance);
  if(!report.complete)throw Error("参考間隔の検査未完了（配線確定保護）");
  if(report.totalFindings)throw Error("参考間隔の干渉候補 "+report.totalFindings+" 件（配線確定保護）");
  return report;
}

// Common schema 3/4 route waypoints contain the exact declared through-via
// coordinates. Inspect each physical hole once, not once per copper layer.
// This is a model-only advisory, not an Excellon or component-hole audit.
export function inspectCommonViaHoles(project,rules={}){
  if(![3,4].includes(project.schemaVersion)||!Array.isArray(project.routes))throw Error("Invalid common via review project");
  const vias=[],unavailable=[];
  for(const route of project.routes){
    if(typeof route.id!=="string"||!route.id||!Array.isArray(route.waypoints)){
      unavailable.push({id:route.id??"",message:"Invalid route waypoints"});continue;
    }
    for(const [index,point] of route.waypoints.entries()){
      if(point?.via===undefined)continue;
      const id=route.id+":W"+(index+1);
      const {x,y}=point,{diameter,drill}=point.via??{};
      if(![x,y,diameter,drill].every(Number.isFinite)||drill<=0||diameter<=drill){
        unavailable.push({id,message:"Invalid through-via geometry"});continue;
      }
      vias.push({id,x,y,diameter,drill});
      if(vias.length>(rules.maxItems??5000))break;
    }
    if(vias.length>(rules.maxItems??5000))break;
  }
  const report=scanViaHoles(vias,rules);
  return {...report,complete:report.complete&&!unavailable.length,unavailable};
}


// Common side-aware four-layer preview: only committed track/via copper.
// Reuse the shared sweep/geometry kernel. Via pairs are counted per layer.
export function inspectSideRoutedCopper(segments,vias,clearance=.2){
  if(!Number.isFinite(clearance)||clearance<0||clearance>5)throw Error("Invalid draft clearance");
  const layers=["top","inner1","inner2","bottom"],items=[];
  let unavailable=0;
  const finite=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
  const positive=n=>Number.isFinite(n)&&n>0;
  const result=()=>({findings:[],checkedPairs:0,totalFindings:0,complete:true,clearance,orderReady:false});
  if(clearance===0)return result();
  if(segments.length+4*vias.length>5000)return {...result(),complete:false,reason:"primitive limit"};
  const identity=(id,net)=>({id,net:typeof net==="string"&&net?net:"未割当",unassigned:typeof net!=="string"||!net});
  for(const [i,s] of segments.entries()){
    if(!s||!finite(s.from)||!finite(s.to)||!positive(s.width)||!layers.includes(s.layer)){unavailable++;continue;}
    items.push({...identity("segment:"+i,s.net),layer:s.layer,a:s.from,b:s.to,radius:s.width/2,track:true});
  }
  for(const [i,v] of vias.entries()){
    if(!finite(v)||!positive(v.diameter)||!positive(v.drill)||v.drill>=v.diameter){unavailable++;continue;}
    for(const layer of layers)items.push({...identity("via:"+i,v.net),layer,a:v,b:v,radius:v.diameter/2});
  }
  const report=scanCopperClearance(items,clearance,{copperLayerCount:4,maxComparisons:100000,maxFindings:40});
  return {...report,complete:report.complete&&!unavailable,unavailable};
}
