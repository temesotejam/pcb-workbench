import {pinDisplay} from "./pin-functions.js";
import {ordinaryDisplayFootprints} from "./registered-round-tht.js";
import {modelToSvg,moveFromDrag,fitView,logicalLinks,schematicPinOffset,schematicPinPoint,schematicLinks,insertSchematicWaypoint} from "./editor-geometry.js";
import {padPoint,pcbPadLinks,completePinPads} from "./footprint-preview.js";
import {routeCopper,beginRouteDraft,appendRouteWaypoint,finishRouteDraft,snapRoutePoint,routeDraftCopper} from "./route-geometry.js";
import {designPartSpec,canEditDraftRoute,inspectSchematicConnectivity,inspectSchematicElectrical} from "./project-model.js";
// Bound displayed details for large imported designs.
export function schematicConnectivityText(project,catalog){
  const {nets}=inspectSchematicConnectivity(project,catalog);
  const counts={complete:0,partial:0,implicit:0,single:0,empty:0};
  for(const n of nets)counts[n.state]++;
  const lines=["明示接続完了 "+counts.complete+" / 部分接続 "+counts.partial+" / 論理接続のみ "+counts.implicit+" / 単独ピン "+counts.single+" / 空ネット "+counts.empty,
    "論理ネットは保持されます。座標の交差・一致は接続とみなしません。ERC/DRC・製造可否は未確認。"];
  const pending=nets.filter(n=>n.state!=="complete");
  const labels={partial:"部分接続",implicit:"論理接続のみ",single:"単独ピン",empty:"空ネット"};
  for(const n of pending.slice(0,20)){
    const groups=n.groups.slice(0,6).map(g=>g.slice(0,8).join(", ")+(g.length>8?" …":""));
    lines.push(n.name+": "+labels[n.state]+" ("+n.groups.length+" グループ)"+(groups.length?" — "+groups.join(" | "):"")+(n.groups.length>6?" …":""));
  }
  if(pending.length>20)lines.push("詳細は先頭20ネットのみ表示");
  const electrical=inspectSchematicElectrical(project,catalog);
  lines.push("ピン属性の参考検査（完全なERCではありません）: 分類済み "+electrical.counts.classified+" / 未分類 "+electrical.counts.unknown+" / 指摘 "+electrical.findings.length);
  for(const finding of electrical.findings.slice(0,20)){
    if(finding.code==="unconnected-required-pin")lines.push(finding.endpoint+": "+({supply:"電源端子",gate:"ゲート端子",input:"入力端子"})[finding.role]+" の接続先なし");
    else {
      const description=({ "shared-tristate-outputs":"複数の三状態出力（OE制御を確認）",
        "shared-active-outputs":"複数の能動出力（出力競合を確認）",
        "connected-nc-pin":"NC端子が他の端子に接続（意図を確認）",
        "input-only-net":"入力・ゲート端子のみ（信号源・外部接続を確認）",
        "same-device-supply-net":"同一ICの正負電源が同一ネット（意図を確認）" })[finding.code]??finding.code;
      lines.push(finding.net+": "+description+" "+finding.endpoints.slice(0,8).join(", ")+(finding.endpoints.length>8?" …":""));
    }
  }
  if(electrical.findings.length>20)lines.push("ピン属性の指摘は先頭20件のみ表示");
  return lines.join("\n");
}

const NS="http://www.w3.org/2000/svg";
const routeColors={top:"#db8251",inner1:"#62d4ad",inner2:"#c1a1ff",bottom:"#75a7f5"};
const routeNames={top:"F.Cu",inner1:"In1.Cu",inner2:"In2.Cu",bottom:"B.Cu"};
function node(tag,attrs,parent,content){
  const e=document.createElementNS(NS,tag);
  for(const [key,value] of Object.entries(attrs))e.setAttribute(key,String(value));
  if(content!==undefined)e.textContent=content;
  if(parent)parent.append(e);
  return e;
}
function label(parent,x,y,text,size=1.4,anchor="middle"){
  return node("text",{x,y,"font-size":size,"text-anchor":anchor,fill:"currentColor","pointer-events":"none"},parent,text);
}
function transform(p){const {x,y}=modelToSvg(p);return "translate("+x+" "+y+")"}
function short(s){return s.length>14?s.slice(0,13)+"…":s}
function drawComponent(parent,c,p,view,netNames,footprint,catalog){
  const pos=c[view],g=node("g",{transform:transform(pos),"data-ref":c.ref,tabindex:0,role:"button","aria-label":c.ref+" "+p.value+" "+view+" placement"},parent);
  node("title",{},g,c.ref+" / "+p.lcsc+" / "+p.value);
  const body=node("g",{transform:"rotate("+(-pos.rotation)+")"},g);
  const spec=designPartSpec(p);
  if(spec.designOnly){
    if(view==="schematic"){
      const half=Math.max(1.5,Math.ceil(spec.pins.length/2)*.75);
      node("rect",{x:-3.5,y:-half,width:7,height:half*2,fill:"#19232e",stroke:"currentColor","stroke-width":.18},body);
      for(const pin of spec.pins){
        const {x,y}=schematicPinOffset(pin,spec.pins),inner=Math.sign(x)*3.5;
        node("line",{x1:inner,y1:y,x2:x,y2:y,stroke:"currentColor","stroke-width":.18},body);
        const net=netNames[Number(pin)-1],display=pinDisplay(p,pin);
        const hit=node("circle",{cx:x,cy:y,r:.55,fill:"#61d1b3",stroke:"#16332e","stroke-width":.12,"data-pin":pin,tabindex:0,role:"button","aria-label":c.ref+" pin "+display+" "+net},body);
        node("title",{},hit,c.ref+":"+display+" / "+net);
        label(body,Math.sign(x)*2.7,y+.3,display,.9).setAttribute("transform","rotate("+pos.rotation+" "+(Math.sign(x)*2.7)+" "+(y+.3)+")");
      }
      // Fixed-size center labels avoid overlap with pins at 90/270 degrees.
      label(g,0,-Math.max(half,5)-.8,c.ref+" "+p.value,1.1);
      label(g,0,Math.max(half,5)+1.3,"論理ピンのみ・未検証",.95);
    }else{
      // Only explicitly qualified draft parts may use real pad route targets.
      // No nominal package body or guessed land pattern.
      const routable=p.assembly!=="tht"&&canEditDraftRoute(p,catalog);
      const pads=completePinPads(routable?footprint?.pads:footprint?.previewPads,spec.pins,!routable||Boolean(footprint?.localDraftOnly));
      if(pads){
        for(const pad of pads){
          const attrs={fill:routable?"#d3a552":"#a98a56",stroke:"#ffe0a0","stroke-width":.06,...(routable?{"data-pad":pad.pin,tabindex:0,role:"button","aria-label":c.ref+" pad "+pad.pin+" "+netNames[Number(pad.pin)-1]}:{"data-preview-pad":pad.pin})};
          const shape=pad.shape==="circle"?node("circle",{...attrs,cx:pad.x,cy:-pad.y,r:pad.radius},body):
            node("rect",{...attrs,...(pad.shape==="pill"?{rx:pad.radius,ry:pad.radius}:{}),x:pad.x-pad.width/2,y:-pad.y-pad.height/2,width:pad.width,height:pad.height,transform:"rotate("+(-pad.rotation)+" "+pad.x+" "+(-pad.y)+")"},body);
          node("title",{},shape,c.ref+":"+pad.pin+(routable?" / manual design draft; manufacture blocked":" / imported geometry only; routing disabled"));
          if(footprint?.roundThtReview)node("circle",{cx:pad.x,cy:-pad.y,r:pad.drill/2,fill:"#16332e","pointer-events":"none","data-preview-drill":pad.pin},body);
          const pinY=-pad.y+(footprint?.roundThtReview?-1.15:.2);
          label(body,pad.x,pinY,pad.pin,.55).setAttribute("transform","rotate("+pos.rotation+" "+pad.x+" "+pinY+")");
        }
        label(g,0,-2.6,c.ref+(footprint?.roundThtReview?" / THT参考形状・配線不可":routable?" / 仮配線可":" / 未検証パッド"),1.05);
      }else{
        node("path",{d:"M -1 0 H 1 M 0 -1 V 1",stroke:"#f0c780","stroke-width":.2},body);
        label(g,0,-1.8,c.ref+" ?pad",1.05);
      }
    }
    return g;
  }
  if(view==="schematic"){
    node("rect",{x:-3.5,y:-2,width:7,height:4,fill:"transparent"},body);
    node("path",{d:"M -3 0 H -1.5 M 1.5 0 H 3",stroke:"currentColor","stroke-width":.18,fill:"none"},body);
    if(p.kind==="resistor")node("rect",{x:-1.5,y:-.65,width:3,height:1.3,fill:"#19232e",stroke:"currentColor","stroke-width":.18},body);
    else node("path",{d:"M -1.5 0 H -.35 M .35 0 H 1.5 M -.35 -1.1 V 1.1 M .35 -1.1 V 1.1",stroke:"currentColor","stroke-width":.2,fill:"none"},body);
    // Logical pin labels, not a physical wire representation.
    for(const [i,x] of [[1,-3],[2,3]]){
      const hit=node("circle",{cx:x,cy:0,r:.6,fill:"#61d1b3",stroke:"#16332e","stroke-width":.12,"data-pin":String(i),tabindex:0,role:"button","aria-label":c.ref+" pin "+i+" "+netNames[i-1]},body);
      node("title",{},hit,c.ref+":"+i+" / "+netNames[i-1]);
      const pin=label(body,x,-.65,String(i),.95);
      pin.setAttribute("transform","rotate("+pos.rotation+" "+x+" -.65)");
    }
    label(g,0,-3.7,c.ref+" "+p.value);
    label(g,0,4.2,"1:"+short(netNames[0])+" / 2:"+short(netNames[1]),1.05);
  }else{
    // Nominal body dimensions only: no fabricated pad geometry.
    const [w,h]=p.package==="0805"?[2,1.25]:[1.6,.8];
    node("rect",{x:-w/2,y:-h/2,width:w,height:h,rx:.12,fill:"#315a55",stroke:"#9be4d0","stroke-width":.12},body);
    node("path",{d:"M 0 0 H "+w/2,stroke:"#9be4d0","stroke-width":.12},body);
    node("circle",{cx:0,cy:0,r:.12,fill:"#f0c780"},body);
    for(const pad of footprint?.pads??[]){
      const attrs={fill:"#d3a552",stroke:"#ffe0a0","stroke-width":.06,"data-pad":pad.pin,tabindex:0,role:"button","aria-label":c.ref+" pad "+pad.pin+" "+netNames[Number(pad.pin)-1]};
      const shape=pad.shape==="circle"?node("circle",{...attrs,cx:pad.x,cy:-pad.y,r:pad.radius},body):
        node("rect",{...attrs,x:pad.x-pad.width/2,y:-pad.y-pad.height/2,width:pad.width,height:pad.height,transform:"rotate("+(-pad.rotation)+" "+pad.x+" "+(-pad.y)+")"},body);
      node("title",{},shape,c.ref+":"+pad.pin+" / "+netNames[Number(pad.pin)-1]);
      const pin=label(body,pad.x,-pad.y+.2,pad.pin,.55);
      pin.setAttribute("transform","rotate("+pos.rotation+" "+pad.x+" "+(-pad.y+.2)+")");
    }
    label(g,0,-1.8,c.ref+(footprint?.pads?.length===2?"":" ?pad"),1.05);
  }
  return g;
}
export function attachGraphicEditor(svg,view,onEdit,onStatus=()=>{},routing=null){
  let project,footprintData,drag=null,selected=null,draft=null,overlay=null,schematicDraft=null;
  let schematicPoints=[];
  if(view==="schematic")svg.setAttribute("tabindex","0");
  const polyPoints=(a,waypoints,b)=>[a,...waypoints.map(modelToSvg),...(b?[b]:[])].map(p=>p.x+","+p.y).join(" ");
  function drawSchematicDraft(){
    schematicDraft?.remove();schematicDraft=null;
    if(!selected||!schematicPoints.length)return;
    const c=project.components.find(c=>c.ref===selected.pin.ref);
    const a=schematicPinPoint(c.schematic,selected.pin.pin,pinsByRef.get(c.ref));
    schematicDraft=node("polyline",{points:polyPoints(a,schematicPoints),fill:"none",stroke:"#ffd166","stroke-width":.23,"stroke-dasharray":".4 .2","pointer-events":"none","data-schematic-draft":"true"},svg);
  }
  const pinsByRef=new Map();
  const routeMode=()=>view==="pcb"&&Boolean(routing?.enabled());
  function clearDraft(){
    draft=null;overlay?.remove();overlay=null;
    routing?.clearVia?.();
  }
  function drawDraft(cursor){
    overlay?.remove();overlay=null;
    if(!draft)return;
    overlay=node("g",{"pointer-events":"none","data-route-draft":"true"},svg);
    const copper=routeDraftCopper(draft,cursor);
    for(const s of copper.segments){
      const a=modelToSvg(s.from),b=modelToSvg(s.to);
      node("line",{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:s.layer==="top"?"#ffd166":routeColors[s.layer],"data-draft-layer":s.layer,"stroke-width":s.width,"stroke-dasharray":".5 .25","stroke-linecap":"round"},overlay);
    }
    for(const p of [draft.start,...draft.waypoints].filter(p=>!p.via)){
      const q=modelToSvg(p);node("circle",{cx:q.x,cy:q.y,r:Math.max(.18,draft.width/2),fill:"#fff0aa"},overlay);
    }
    for(const via of copper.vias){
      const q=modelToSvg(via);
      node("circle",{cx:q.x,cy:q.y,r:via.diameter/2,fill:"#d3a552",stroke:"#fff0aa","stroke-width":.05},overlay);
      node("circle",{cx:q.x,cy:q.y,r:via.drill/2,fill:"#16332e"},overlay);
    }
  }
  function draftStatus(){
    const {layer}=routeDraftCopper(draft);
    onStatus("経由点 "+draft.waypoints.length+" 個 · "+(layer==="top"?"表面 F.Cu（同一ネットのパッドで確定）":routeNames[layer]+"（ビアで表面へ戻ってから確定）")+" · Backspaceで最後の点を取消");
  }
  function choosePad(element){
    const pin={ref:element.closest("[data-ref]").dataset.ref,pin:element.dataset.pad};
    try{
      if(!draft){
        draft=beginRouteDraft(project,footprintData,pin,routing.width());drawDraft();
        onStatus(pin.ref+":"+pin.pin+" / "+draft.net+" — 表面 F.Cu。Shift+クリックまたはビア指定で層を切替（Escで解除）");
      }else{
        const edit=finishRouteDraft(project,footprintData,draft,pin);
        if(routing.commit(edit))clearDraft();
      }
    }catch(e){onStatus(e.message)}
  }
  function clearPin(){
    if(selected)selected.element.removeAttribute("data-selected");
    selected=null;schematicPoints=[];schematicDraft?.remove();schematicDraft=null;
  }
  function choosePin(element){
    const pin={ref:element.closest("[data-ref]").dataset.ref,pin:element.dataset.pin};
    if(!selected){
      selected={pin,element};element.setAttribute("data-selected","true");
      onStatus(pin.ref+":"+pin.pin+" を選択。Shift+空白クリックで経由点、接続先ピン・配線途中・接続点で確定。Lでネットラベル、Shift+Lでラベル削除、Shift+Deleteで電気的接続解除（Escで解除）");
      return;
    }
    const from=selected.pin,waypoints=schematicPoints.slice();clearPin();
    if(from.ref===pin.ref&&from.pin===pin.pin){onStatus("ピン選択を解除しました");return}
    onEdit({type:"connect-pins",from,to:pin,...(waypoints.length?{waypoints}:{})});
  }
  const groups=new Map(),edges=[];
  function redrawLinks(ref,pos){
    for(const edge of edges){
      for(const [endpoint,suffix] of [[edge.from,"1"],[edge.to,"2"]]){
        if(endpoint.ref!==ref)continue;
        const p=view==="schematic"?schematicPinPoint(pos,endpoint.pin,pinsByRef.get(endpoint.ref)):padPoint(pos,endpoint.pad);
        if(edge.wireId){
          if(suffix==="1")edge.a=p;else edge.b=p;
          edge.line.setAttribute("points",polyPoints(edge.a,edge.waypoints,edge.b));
        }else{edge.line.setAttribute("x"+suffix,p.x);edge.line.setAttribute("y"+suffix,p.y)}
      }
    }
  }
  function point(e){
    const m=svg.getScreenCTM();
    if(!m)return null;
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(m.inverse());
    return Number.isFinite(p.x)&&Number.isFinite(p.y)?p:null;
  }
  function group(e){const g=e.target.closest?.("[data-ref]");return g&&svg.contains(g)?g:null}
  function preview(d,pos){
    if(d.junction){
      const q=modelToSvg(pos);
      d.handle.setAttribute("cx",q.x);d.handle.setAttribute("cy",q.y);
      for(const edge of d.incident){
        const a=edge.from.junction===d.junction?q:edge.a;
        const b=edge.to.junction===d.junction?q:edge.b;
        edge.line.setAttribute("points",polyPoints(a,edge.waypoints,b));
      }
      return;
    }
    if(d.waypoint){
      const points=d.edge.waypoints.map((p,i)=>i===d.index?pos:p),q=modelToSvg(pos);
      d.edge.line.setAttribute("points",polyPoints(d.edge.a,points,d.edge.b));
      d.handle.setAttribute("x",q.x-.27);d.handle.setAttribute("y",q.y-.27);
      return;
    }
    groups.get(d.ref)?.setAttribute("transform",transform(pos));
    redrawLinks(d.ref,pos);
  }
  function cancel(e){
    if(!drag||(e&&e.pointerId!==drag.id))return;
    const d=drag;drag=null;preview(d,d.position);
    if(svg.hasPointerCapture(d.id))svg.releasePointerCapture(d.id);
  }
  svg.addEventListener("pointerdown",e=>{
    if(drag||e.button!==0||!project)return;
    if(routeMode())return;
    const junction=e.target.closest?.("[data-schematic-junction]");
    if(view==="schematic"&&junction&&svg.contains(junction)){
      // A pending pin connection takes precedence over moving the junction.
      if(selected)return;
      const id=junction.dataset.schematicJunction;
      const position=project.nets.flatMap(n=>n.schematicJunctions??[]).find(j=>j.id===id),p=point(e);
      if(!position||!p)return;
      const incident=edges.filter(edge=>edge.wireId&&(edge.from.junction===id||edge.to.junction===id));
      e.preventDefault();junction.focus();svg.setPointerCapture(e.pointerId);
      drag={junction:id,incident,handle:junction,id:e.pointerId,position,start:p,moved:false};
      onStatus("接続点をドラッグで移動（Escで取消）");return;
    }
    const handle=e.target.closest?.("[data-schematic-waypoint]");
    if(view==="schematic"&&handle&&svg.contains(handle)){
      if(selected)return;
      const [id,indexText]=handle.dataset.schematicWaypoint.split(":"),index=Number(indexText);
      const edge=edges.find(edge=>edge.wireId===id),position=edge?.waypoints[index],p=point(e);
      if(!position||!p)return;
      clearPin();e.preventDefault();handle.focus();svg.setPointerCapture(e.pointerId);
      drag={waypoint:true,edge,index,handle,id:e.pointerId,position,start:p,moved:false};
      onStatus("経由点をドラッグで移動（Escで取消）");return;
    }
    if(view==="schematic"&&(e.target.closest?.("[data-pin],[data-schematic-wire],[data-schematic-waypoint],[data-schematic-label],[data-schematic-junction]")||(selected&&e.shiftKey&&e.target===svg)))return;
    clearPin();
    const g=group(e),p=point(e);if(!g||!p)return;
    const c=project.components.find(c=>c.ref===g.dataset.ref);if(!c)return;
    e.preventDefault();g.focus();svg.setPointerCapture(e.pointerId);
    drag={ref:c.ref,id:e.pointerId,position:c[view],start:p,moved:false};
  });
  svg.addEventListener("pointermove",e=>{
    if(routeMode()&&draft){
      const p=point(e);if(p)drawDraft(snapRoutePoint(p));return;
    }
    if(!drag||drag.id!==e.pointerId)return;
    const p=point(e);if(!p)return;
    if(Math.hypot(p.x-drag.start.x,p.y-drag.start.y)<.1&&!drag.moved)return;
    drag.moved=true;preview(drag,moveFromDrag(drag.position,drag.start,p));
  });
  svg.addEventListener("pointerup",e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const d=drag,p=point(e);drag=null;
    preview(d,d.position);
    if(d.moved&&p){
      const pos=moveFromDrag(d.position,d.start,p);
      if(d.junction){
        if(pos.x!==d.position.x||pos.y!==d.position.y)onEdit({type:"move-schematic-junction",id:d.junction,x:pos.x,y:pos.y});
        svg.querySelector('[data-schematic-junction="'+d.junction+'"]')?.focus();
      }else if(d.waypoint){
        if(pos.x!==d.position.x||pos.y!==d.position.y){
          const waypoints=d.edge.waypoints.map((q,i)=>i===d.index?{x:pos.x,y:pos.y}:q);
          onEdit({type:"update-schematic-wire",id:d.edge.wireId,waypoints});
        }
        svg.querySelector('[data-schematic-waypoint="'+d.edge.wireId+':'+d.index+'"]')?.focus();
      }else{onEdit({type:"place",ref:d.ref,view,...pos});groups.get(d.ref)?.focus()}
    }
  });
  svg.addEventListener("pointercancel",cancel);
  svg.addEventListener("lostpointercapture",cancel);
  svg.addEventListener("pointerleave",()=>{if(routeMode()&&draft)drawDraft()});
  svg.addEventListener("click",e=>{
    if(routeMode()){
      const pad=e.target.closest?.("[data-pad]");
      if(pad&&svg.contains(pad)){pad.focus();choosePad(pad);return}
      if(draft&&e.target.hasAttribute?.("data-board")){
        svg.focus();
        const p=point(e);if(!p)return;
        try{
          const via=(e.shiftKey||routing.viaEnabled?.())?routing.viaDimensions?.():undefined;
          draft=appendRouteWaypoint(project,draft,p,via);
          if(via!==undefined)routing.clearVia?.();
          drawDraft();
          draftStatus();
        }catch(err){onStatus(err.message)}
      }
      return;
    }
    if(view==="schematic"&&selected&&e.shiftKey&&e.target===svg){
      const p=point(e);if(!p)return;
      const q={x:Math.round(p.x*2)/2,y:Math.round(-p.y*2)/2},last=schematicPoints.at(-1);
      if(schematicPoints.length>=100){onStatus("経由点は最大100個");return}
      if(Math.abs(q.x)>10000||Math.abs(q.y)>10000||(last&&last.x===q.x&&last.y===q.y))return;
      schematicPoints.push(q);drawSchematicDraft();svg.focus();
      onStatus("回路図経由点 "+schematicPoints.length+" 個 · ピンで確定、Backspaceで取消");return;
    }
    const netLabel=e.target.closest?.("[data-schematic-label]");
    if(view==="schematic"&&netLabel&&svg.contains(netLabel)){clearPin();netLabel.focus();onStatus("Deleteでラベル表示のみ削除（論理ネットは保持）");return}
    const handle=e.target.closest?.("[data-schematic-waypoint]");
    if(view==="schematic"&&handle&&svg.contains(handle)){
      if(selected){const [id,index]=handle.dataset.schematicWaypoint.split(":"),pin=selected.pin,waypoints=schematicPoints.slice();clearPin();onEdit({type:"branch-schematic-wire",...pin,id,waypointIndex:Number(index),waypoints});return}
      handle.focus();onStatus("ドラッグ・矢印キーで経由点移動、Lでネットラベル、Deleteで経由点のみ削除");return;
    }
    const junction=e.target.closest?.("[data-schematic-junction]");
    if(view==="schematic"&&junction&&svg.contains(junction)){
      if(selected){const pin=selected.pin,waypoints=schematicPoints.slice();clearPin();onEdit({type:"connect-schematic-junction",...pin,id:junction.dataset.schematicJunction,waypoints})}
      else{junction.focus();onStatus("接続点：ドラッグ・矢印キーで移動、Lでネットラベル、Shift+Lで削除、ピン選択で分岐追加")}
      return;
    }
    const wire=e.target.closest?.("[data-schematic-wire]");
    if(view==="schematic"&&wire&&svg.contains(wire)){
      if(selected){const cursor=point(e);if(!cursor)return;const pin=selected.pin,waypoints=schematicPoints.slice();clearPin();onEdit({type:"branch-schematic-wire",...pin,id:wire.dataset.schematicWire,cursor:{x:cursor.x,y:cursor.y},waypoints});return}
      if(e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
        const cursor=point(e),id=wire.dataset.schematicWire;
        const owner=project.nets.find(n=>n.schematicWires?.some(w=>w.id===id));
        if(cursor&&owner)onEdit({type:"set-schematic-wire-label",id,name:owner.name,cursor:{x:cursor.x,y:cursor.y}});
        svg.querySelector('[data-schematic-wire="'+id+'"]')?.focus();
        return;
      }
      clearPin();wire.focus();onStatus("Shift+クリックでネットラベル、ダブルクリックで経由点追加、Deleteで描画のみ削除、Shift+Deleteで電気的ネット分割");return}
    const pin=e.target.closest?.("[data-pin]");
    if(view==="schematic"&&pin&&svg.contains(pin)&&!drag){choosePin(pin);e.stopPropagation()}
  });
  svg.addEventListener("dblclick",e=>{
    if(view!=="schematic"||drag||!project||e.shiftKey)return;
    const wire=e.target.closest?.("[data-schematic-wire]");
    if(!wire||!svg.contains(wire))return;
    const edge=edges.find(edge=>edge.wireId===wire.dataset.schematicWire),cursor=point(e);
    if(!edge||!cursor)return;
    e.preventDefault();clearPin();
    const added=insertSchematicWaypoint(edge.a,edge.waypoints,edge.b,cursor);
    if(!added){onStatus("経由点を追加できません（端点付近または上限100点）");return}
    onEdit({type:"update-schematic-wire",id:edge.wireId,waypoints:added.waypoints});
    svg.querySelector('[data-schematic-waypoint="'+edge.wireId+':'+added.index+'"]')?.focus();
  });
  svg.addEventListener("keydown",e=>{
    if(routeMode()){
      if(e.key==="Escape"){e.preventDefault();clearDraft();onStatus("配線選択を解除しました");return}
      if(e.key==="Backspace"&&draft){
        e.preventDefault();
        draft={...draft,waypoints:draft.waypoints.slice(0,-1)};
        routing.clearVia?.();drawDraft();draftStatus();return;
      }
      const pad=e.target.closest?.("[data-pad]");
      if(pad&&(e.key==="Enter"||e.key===" ")){e.preventDefault();choosePad(pad)}
      return;
    }
    if(e.key==="Escape"&&selected){clearPin();onStatus("ピン選択を解除しました");return}
    if(view==="schematic"&&selected&&e.key==="Backspace"&&schematicPoints.length){e.preventDefault();schematicPoints.pop();drawSchematicDraft();return}
    if(drag){if(e.key==="Escape"){e.preventDefault();cancel()}return}
    const handle=e.target.closest?.("[data-schematic-waypoint]");
    if(view==="schematic"&&handle){
      const [id,indexText]=handle.dataset.schematicWaypoint.split(":"),index=Number(indexText);
      const w=project.nets.flatMap(n=>n.schematicWires??[]).find(w=>w.id===id);
      if(!w||!w.waypoints[index])return;
      if(selected){
        if(e.key==="Enter"||e.key===" "){e.preventDefault();const pin=selected.pin,waypoints=schematicPoints.slice();clearPin();onEdit({type:"branch-schematic-wire",...pin,id,waypointIndex:index,waypoints})}
        return;
      }
      if(e.key.toLowerCase()==="l"&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.repeat){
        const owner=project.nets.find(n=>n.schematicWires?.some(w=>w.id===id));
        if(!owner)return;
        e.preventDefault();
        onEdit({type:"set-schematic-wire-label",id,name:owner.name,waypointIndex:index});
        svg.querySelector('[data-schematic-wire="'+id+'"]')?.focus();
        return;
      }
      const step=e.shiftKey?2:.5,points=w.waypoints.map(p=>({...p})),p=points[index];
      switch(e.key){
        case "ArrowLeft":p.x-=step;break;
        case "ArrowRight":p.x+=step;break;
        case "ArrowUp":p.y+=step;break;
        case "ArrowDown":p.y-=step;break;
        case "Delete":points.splice(index,1);break;
        default:return;
      }
      e.preventDefault();
      onEdit({type:"update-schematic-wire",id,waypoints:points});
      const current=svg.querySelector('[data-schematic-waypoint="'+id+':'+Math.min(index,points.length-1)+'"]');
      (current??svg.querySelector('[data-schematic-wire="'+id+'"]'))?.focus();
      return;
    }
    const netLabel=e.target.closest?.("[data-schematic-label]");
    if(view==="schematic"&&netLabel){
      if(e.key==="Delete"){
        e.preventDefault();clearPin();
        if(netLabel.dataset.schematicJunctionLabel){
          const id=netLabel.dataset.schematicJunctionLabel;
          onEdit({type:"remove-schematic-junction-label",id});
          svg.querySelector('[data-schematic-junction="'+id+'"]')?.focus();
          return;
        }
        const ref=netLabel.closest("[data-ref]").dataset.ref,pin=netLabel.dataset.schematicLabel.split(":")[1];
        onEdit({type:"remove-schematic-label",ref,pin});
        svg.querySelector('[data-ref="'+ref+'"] [data-pin="'+pin+'"]')?.focus();
      }
      return;
    }
    const wire=e.target.closest?.("[data-schematic-wire]");
    if(view==="schematic"&&wire&&e.key==="Delete"){
      e.preventDefault();
      if(e.ctrlKey||e.metaKey||e.altKey||e.repeat||selected)return;
      const id=wire.dataset.schematicWire;
      if(e.shiftKey){
        const owner=project.nets.find(n=>n.schematicWires?.some(w=>w.id===id));
        if(!owner)return;
        const newName=window.prompt("配線を電気的に切断し、分離側に新しいネット名を付けます。既存ラベル側（ラベルなしなら先頭ピン側）は元の名前を保持します。既存PCB配線・銅箔は削除しません。新しいネット名：","");
        if(newName!==null)onEdit({type:"split-schematic-wire",id,newName:newName.trim()});
      }else onEdit({type:"remove-schematic-wire",id});
      return;
    }
    const junction=e.target.closest?.("[data-schematic-junction]");
    if(view==="schematic"&&junction){
      if(selected&&(e.key==="Enter"||e.key===" ")){
        e.preventDefault();const pin=selected.pin,waypoints=schematicPoints.slice();clearPin();
        onEdit({type:"connect-schematic-junction",...pin,id:junction.dataset.schematicJunction,waypoints});
        return;
      }
      if(selected)return;
      const id=junction.dataset.schematicJunction;
      if(e.key.toLowerCase()==="l"&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.repeat){
        e.preventDefault();
        const owner=project.nets.find(n=>n.schematicJunctions?.some(j=>j.id===id));
        if(!owner)return;
        onEdit(e.shiftKey?{type:"remove-schematic-junction-label",id}:{type:"set-schematic-junction-label",id,name:owner.name});
        svg.querySelector('[data-schematic-junction="'+id+'"]')?.focus();
        return;
      }
      const position=project.nets.flatMap(n=>n.schematicJunctions??[]).find(j=>j.id===id);
      if(!position)return;
      let {x,y}=position;const step=e.shiftKey?2:.5;
      switch(e.key){
        case "ArrowLeft":x-=step;break;
        case "ArrowRight":x+=step;break;
        case "ArrowUp":y+=step;break;
        case "ArrowDown":y-=step;break;
        default:return;
      }
      e.preventDefault();
      onEdit({type:"move-schematic-junction",id,x,y});
      svg.querySelector('[data-schematic-junction="'+id+'"]')?.focus();
      return;
    }
    const pin=e.target.closest?.("[data-pin]");
    if(pin){
      if(view==="schematic"&&e.key==="Delete"&&e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
        e.preventDefault();
        if(e.repeat)return;
        const endpoint={ref:pin.closest("[data-ref]").dataset.ref,pin:pin.dataset.pin};
        clearPin();
        const current=project.nets.find(n=>n.pins.some(q=>q.ref===endpoint.ref&&q.pin===endpoint.pin));
        if(!current){onStatus("このピンは未接続です");return}
        if(window.confirm(endpoint.ref+":"+endpoint.pin+" を "+current.name+" から電気的に切り離しますか？ このピンの回路図配線・ラベルも削除します。PCB配線・銅箔は自動削除しません。")){
          onEdit({type:"disconnect-schematic-pin",...endpoint});
          svg.querySelector('[data-ref="'+endpoint.ref+'"] [data-pin="'+endpoint.pin+'"]')?.focus();
        }
        return;
      }
      if(view==="schematic"&&e.key.toLowerCase()==="l"&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
        e.preventDefault();
        const endpoint={ref:pin.closest("[data-ref]").dataset.ref,pin:pin.dataset.pin};
        clearPin();
        if(e.shiftKey){onEdit({type:"remove-schematic-label",...endpoint});return}
        const current=project.nets.find(n=>n.pins.some(q=>q.ref===endpoint.ref&&q.pin===endpoint.pin));
        const name=window.prompt("ネットラベル名（英字から始まる英数字・_、最大64文字。別ネットの暗黙マージは不可）",current?.name??"");
        if(name!==null)onEdit({type:"set-schematic-label",...endpoint,name:name.trim()});
        return;
      }
      if(e.key==="Enter"||e.key===" "){e.preventDefault();choosePin(pin)}
      return;
    }
    const g=group(e);if(!g||drag)return;
    const c=project.components.find(c=>c.ref===g.dataset.ref);if(!c)return;
    let {x,y,rotation}=c[view],step=e.shiftKey?2:.5;
    switch(e.key){
      case "ArrowLeft":x-=step;break;case "ArrowRight":x+=step;break;
      case "ArrowUp":y+=step;break;case "ArrowDown":y-=step;break;
      case "r":case "R":rotation=(rotation+90)%360;break;
      default:return;
    }
    e.preventDefault();
    x=Math.max(-10000,Math.min(10000,x));y=Math.max(-10000,Math.min(10000,y));
    onEdit({type:"place",ref:c.ref,view,x,y,rotation});groups.get(c.ref)?.focus();
  });
  return function render(next,catalog,footprints){
    cancel();clearPin();clearDraft();project=next;footprintData=footprints;svg.replaceChildren();groups.clear();edges.length=0;pinsByRef.clear();
    for(const c of project.components)pinsByRef.set(c.ref,designPartSpec(catalog.parts.find(p=>p.lcsc===c.lcsc)).pins);
    svg.setAttribute("viewBox",fitView(project,view).join(" "));
    const displayFootprints=view==="pcb"?ordinaryDisplayFootprints(catalog,footprints):footprints;
    if(view==="pcb"){
      const {width,height}=project.board;
      node("rect",{x:-width/2,y:-height/2,width,height,fill:"#16332e",stroke:"#61d1b3","stroke-width":.16,"data-board":"true"},svg);
      for(const z of project.zones??[]){
        const b=z.bounds,color=z.layer==="top"?"#f0a06d":routeColors[z.layer];
        const outline=node("rect",{x:b.xMin,y:-b.yMax,width:b.xMax-b.xMin,height:b.yMax-b.yMin,fill:"none",stroke:color,"stroke-width":.18,"stroke-dasharray":".55 .3","pointer-events":"none","data-zone":z.id,"data-zone-layer":z.layer},svg);
        node("title",{},outline,z.id+" / "+z.net+" / unfilled "+z.layer+" zone");
        label(svg,(b.xMin+b.xMax)/2,-b.yMax+.9,z.id+" "+z.net+" (未充填)",.8);
      }
      for(const l of project.silkscreen??[]){
        const a=modelToSvg(l.from),b=modelToSvg(l.to);
        const line=node("line",{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:l.layer==="top"?"#ffffff":"#c4b5fd","stroke-width":l.width,"stroke-linecap":"round","pointer-events":"none","data-silk-line":l.id,"data-silk-layer":l.layer},svg);
        node("title",{},line,l.id+" / "+l.layer+" silkscreen");
      }
      const renderedRoutes=[];
      for(const route of project.routes??[]){
        try{
          const copper=routeCopper(project,footprints,route);
          for(const s of copper.segments){
            const a=modelToSvg(s.from),b=modelToSvg(s.to);
            const line=node("line",{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:routeColors[s.layer],"data-route-layer":s.layer,"stroke-width":s.width,"stroke-linecap":"round","pointer-events":"none"},svg);
            node("title",{},line,route.id+" / "+route.net+" / draft "+s.layer+" copper");
          }
          for(const via of copper.vias){
            const p=modelToSvg(via);
            const ring=node("circle",{cx:p.x,cy:p.y,r:via.diameter/2,fill:"#d3a552","pointer-events":"none"},svg);
            node("title",{},ring,route.id+" / "+route.net+" / through-via");
            node("circle",{cx:p.x,cy:p.y,r:via.drill/2,fill:"#16332e","pointer-events":"none"},svg);
          }
          renderedRoutes.push(route);
        }catch{/* unavailable route is reported in the route table */}
      }
      const byRef=new Map(project.components.map(c=>[c.ref,c]));
      const previewPins=new Map(project.components.flatMap(c=>(!canEditDraftRoute(catalog.parts.find(p=>p.lcsc===c.lcsc),catalog)||catalog.parts.find(p=>p.lcsc===c.lcsc)?.assembly==="tht")?[[c.ref,pinsByRef.get(c.ref)]]:[]));
      for(const link of pcbPadLinks(project,displayFootprints,renderedRoutes,previewPins)){
        const a=padPoint(byRef.get(link.from.ref).pcb,link.from.pad),b=padPoint(byRef.get(link.to.ref).pcb,link.to.pad);
        const line=node("line",{x1:a.x,y1:a.y,x2:b.x,y2:b.y,[link.preview?"data-preview-ratline":"data-ratline"]:link.name,stroke:link.preview?"#b8a9f1":"#f0c780","stroke-width":.12,"stroke-dasharray":link.preview?".18 .35":".45 .3","pointer-events":"none"},svg);
        if(link.preview)node("title",{},line,link.name+" / reference-only logical link; not copper");
        edges.push({...link,line});
      }
    }
    if(view==="schematic"){
      const byRef=new Map(project.components.map(c=>[c.ref,c]));
      const junctions=new Map(project.nets.flatMap(n=>(n.schematicJunctions??[]).map(j=>[j.id,j])));
      const endpoint=q=>q.junction?modelToSvg(junctions.get(q.junction)):schematicPinPoint(byRef.get(q.ref).schematic,q.pin,pinsByRef.get(q.ref));
      for(const link of schematicLinks(project)){
        const a=endpoint(link.from),b=endpoint(link.to);
        if(link.wireId){
          const line=node("polyline",{points:polyPoints(a,link.waypoints,b),fill:"none",stroke:"#61d1b3","stroke-width":.24,"pointer-events":"stroke","data-schematic-wire":link.wireId,tabindex:0,role:"button","aria-label":link.wireId+" "+link.name+" schematic layout; Shift-click adds net label; double-click adds waypoint; Delete removes layout only; Shift+Delete splits electrical net"},svg);
          node("title",{},line,link.name+" / explicit drawing; crossings do not connect");edges.push({...link,line,a,b});
          for(const [index,p] of link.waypoints.entries()){
            const q=modelToSvg(p);
            const handle=node("rect",{x:q.x-.27,y:q.y-.27,width:.54,height:.54,fill:"#ffd166",stroke:"#24333b","stroke-width":.07,tabindex:0,role:"button","data-schematic-waypoint":link.wireId+":"+index,"aria-label":link.wireId+" waypoint "+(index+1)+"; drag or arrow keys move, L adds net label, Delete removes; select a pin first to branch"},svg);
            node("title",{},handle,"経由点 "+(index+1)+" · ドラッグまたは矢印で移動 / Deleteで削除");
          }
        }else{
          const line=node("line",{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:"#61d1b3","stroke-width":.16,"stroke-dasharray":".5 .3","pointer-events":"none"},svg);
          node("title",{},line,link.name);edges.push({...link,line});
        }
      }
      for(const [id,j] of junctions){
        const q=modelToSvg(j),dot=node("circle",{cx:q.x,cy:q.y,r:.43,fill:"#61d1b3",stroke:"#16332e","stroke-width":.08,tabindex:0,role:"button","data-schematic-junction":id,"aria-label":id+" explicit junction; drag or arrow keys to move, select a pin first to branch"},svg);
        node("title",{},dot,id+" / explicit junction; no crossing inference");
        const owner=project.nets.find(n=>n.schematicLabels?.some(p=>p.junction===id));
        if(owner){
          const t=label(svg,q.x+.7,q.y-.7,owner.name,1.0,"start");
          t.setAttribute("data-schematic-label","junction:"+id);
          t.setAttribute("data-schematic-junction-label",id);
          t.setAttribute("pointer-events","auto");
          t.setAttribute("tabindex","0");
          t.setAttribute("role","button");
          t.setAttribute("aria-label",id+" "+owner.name+" net label; Delete removes label only");
          t.setAttribute("fill","#61d1b3");
        }
      }
    }
    const [x,y,w,h]=fitView(project,view);
    node("path",{d:"M "+x+" 0 H "+(x+w)+" M 0 "+y+" V "+(y+h),stroke:"#708090","stroke-width":.08,"stroke-dasharray":".5 .5","pointer-events":"none"},svg);
    const partById=new Map(catalog.parts.map(p=>[p.lcsc,p]));
    const netByPin=new Map(project.nets.flatMap(n=>n.pins.map(p=>[p.ref+":"+p.pin,n.name])));
    const labelsByRef=new Map();
    if(view==="schematic")for(const n of project.nets)for(const p of n.schematicLabels??[]){
      if(p.junction!==undefined)continue;
      if(!labelsByRef.has(p.ref))labelsByRef.set(p.ref,[]);
      labelsByRef.get(p.ref).push({pin:p.pin,name:n.name});
    }
    for(const c of project.components){
      const names=pinsByRef.get(c.ref).map(pin=>netByPin.get(c.ref+":"+pin)??"NC");
      const g=drawComponent(svg,c,partById.get(c.lcsc),view,names,displayFootprints?.parts?.[c.lcsc],catalog);
      groups.set(c.ref,g);
      for(const item of labelsByRef.get(c.ref)??[]){
        const pins=pinsByRef.get(c.ref),rotation=c.schematic.rotation;
        const a=schematicPinPoint({x:0,y:0,rotation},item.pin,pins);
        const side=Math.sign(schematicPinOffset(item.pin,pins).x);
        const [dx,dy]=({0:[side,0],90:[0,-side],180:[-side,0],270:[0,side]})[rotation];
        const x=a.x+dx*1.6,y=a.y+dy*1.6;
        node("line",{x1:a.x,y1:a.y,x2:x,y2:y,stroke:"#61d1b3","stroke-width":.18,"pointer-events":"none"},g);
        const text=label(g,x+(dx||1)*.2,y+(dy<0?-.3:.4),item.name,1.0,dx<0?"end":"start");
        text.setAttribute("data-schematic-label",c.ref+":"+item.pin);
        text.setAttribute("pointer-events","auto");
        text.setAttribute("tabindex","0");
        text.setAttribute("role","button");
        text.setAttribute("aria-label",c.ref+":"+item.pin+" "+item.name+" net label; Delete removes label only");
        text.setAttribute("fill","#61d1b3");
      }
    }
  }
}

// Read-only view of the same remapped paths used by four-layer KiCad export.
// No fabricated footprint bodies; actual top pads and through-vias only.
export function drawFourLayerPreview(svg,g,view){
  svg.replaceChildren();
  if(!g||!view){svg.removeAttribute("viewBox");return}
  const {width,height}=g.project.board;
  const colors={top:"#db8251",inner1:"#62d4ad",inner2:"#c1a1ff",bottom:"#75a7f5"};
  svg.setAttribute("viewBox",[-width/2-1,-height/2-1,width+2,height+2].join(" "));
  node("rect",{x:-width/2,y:-height/2,width,height,fill:"#16332e",stroke:"#61d1b3","stroke-width":.16},svg);
  for(const path of view.paths){
    for(const s of path.segments){
      const a=modelToSvg(s.from),b=modelToSvg(s.to);
      const line=node("line",{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:colors[s.layer],"stroke-width":s.width,"stroke-linecap":"round","data-four-layer-segment":s.layer},svg);
      node("title",{},line,path.net+" / "+s.layer);
    }
  }
  if(view.showTopPads)for(const c of g.project.components){
    for(const p of g.parts[c.lcsc].pads){
      const a=padPoint(c.pcb,p),attrs={fill:"#d3a552","data-four-layer-pad":c.ref+":"+p.pin};
      const pad=p.shape==="circle"?node("circle",{...attrs,cx:a.x,cy:a.y,r:p.radius},svg):
        node("rect",{...attrs,x:a.x-p.width/2,y:a.y-p.height/2,width:p.width,height:p.height,
          ...(p.shape==="pill"?{rx:p.radius,ry:p.radius}:{}),
          transform:"rotate("+(-(c.pcb.rotation+p.rotation))+" "+a.x+" "+a.y+")"},svg);
      node("title",{},pad,c.ref+":"+p.pin+" / F.Cu");
    }
  }
  for(const path of view.paths)for(const v of path.vias){
    const a=modelToSvg(v);
    const ring=node("circle",{cx:a.x,cy:a.y,r:v.diameter/2,fill:"#d3a552","data-four-layer-via":path.net},svg);
    node("title",{},ring,path.net+" / through-via");
    node("circle",{cx:a.x,cy:a.y,r:v.drill/2,fill:"#16332e"},svg);
  }
}
