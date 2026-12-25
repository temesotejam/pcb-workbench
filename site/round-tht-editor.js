import {migrateRoundThtProject} from "./round-tht-migration.js";
import {addRegisteredRoundTht} from "./registered-round-tht.js";
import {buildRoundThtReviewBoard} from "./round-tht-board.js";
import {createBlankReviewBoard,resizeReviewBoard,addExplicitReviewComponent,duplicateReviewComponent,removeReviewComponent,connectReviewPins,disconnectReviewPin,addReviewRoute,removeReviewRoute,appendReviewWaypoint,removeLastReviewWaypoint} from "./round-tht-edit.js";
import {snapRoutePoint} from "./route-geometry.js";

const $=id=>document.getElementById(id);
const NS="http://www.w3.org/2000/svg",LIMIT=2000000;
const pin=(ref,pin)=>({ref,pin});
const component=(ref,reference,x,y,rotation=0)=>({ref,reference,pcb:{x,y,rotation}});
const route=(id,net,from,to,layer="top")=>({id,net,from,to,layer,width:.3,waypoints:[]});
const tht={format:"pcbwb-round-tht-reference",version:1,units:"mm",manufacturerPart:"SYNTHETIC",
  package:"2pin",source:"https://example.invalid/drawing",drawing:"Synthetic only",datum:"top view +Y up",
  pads:[{pin:"1",x:0,y:-1.27,diameter:1.8,drill:1},{pin:"2",x:0,y:1.27,diameter:1.8,drill:.8}]};
// Existing nominal passive reference, no stock or assembly approval.
const smd={
  "format": "pcbwb-exact-footprint-reference",
  "version": 1,
  "units": "mm",
  "lcsc": "C17414",
  "manufacturerPart": "0805W8F1002T5E",
  "package": "0805",
  "source": "https://www.uni-royal.cn/en/images/userfile/file/1668661899c56505e6d9ab55c7.pdf",
  "drawing": "SMD-SP-001 V.7 Oct 13 2022 page 8 section 11.3, 0805 nominal soldering pads A=1.0 B=1.0 C=1.3 D=3.0 mm; dimensions have +/-0.1 mm tolerance",
  "datum": "Top view, symmetry center, X right Y up; arbitrary nonpolar terminal numbering left=1 right=2, assembly datum not authenticated",
  "pads": [
    {
      "pin": "1",
      "x": -1,
      "y": 0,
      "width": 1,
      "height": 1.3,
      "rotation": 0,
      "shape": "rect"
    },
    {
      "pin": "2",
      "x": 1,
      "y": 0,
      "width": 1,
      "height": 1.3,
      "rotation": 0,
      "shape": "rect"
    }
  ]
};
const base={format:"pcbwb-detached-round-tht-board",version:1,board:{width:30,height:25},
  components:[component("J1",tht,-6,0),component("J2",tht,6,0)],
  nets:[{name:"N1",pins:[pin("J1","1"),pin("J2","1")]},{name:"N2",pins:[pin("J1","2"),pin("J2","2")]}],
  routes:[route("T1","N1",pin("J1","1"),pin("J2","1")),route("T2","N2",pin("J1","2"),pin("J2","2"),"bottom")]};
let accepted=null,epoch=0,placementArmed=false,pinPick="",waypointArmed=false;
function armWaypoint(armed=false){
  waypointArmed=armed;
  $("route-waypoint-add").setAttribute("aria-pressed",String(armed));
  $("preview").style.cursor=armed||placementArmed||pinPick?"crosshair":"";
}
function syncWaypointControls(){
  const r=accepted?.doc.routes.find(r=>r.id===$("route-select").value);
  $("route-waypoint-add").disabled=!r||r.waypoints.length>=128;
  $("route-waypoint-remove").disabled=!r||!r.waypoints.length;
  $("route-waypoint-count").textContent=String(r?.waypoints.length??0);
  armWaypoint();
}
function armPinPick(which=""){
  if(which)armWaypoint();
  pinPick=which;
  for(const side of ["a","b"])$("net-pick-"+side).setAttribute("aria-pressed",String(side===which));
  $("preview").style.cursor=which||placementArmed||waypointArmed?"crosshair":"";
}
function syncNetControls(){
  const hasPads=Boolean(accepted?.report.preview.pads.length);
  for(const side of ["a","b"]){
    const select=$("net-pin-"+side),previous=select.value;
    select.replaceChildren();
    const blank=document.createElement("option");blank.value="";blank.textContent="端子を選択";select.append(blank);
    for(const p of accepted?.report.preview.pads??[]){
      const option=document.createElement("option");
      option.value=JSON.stringify({ref:p.ref,pin:p.pin});
      const owner=accepted.doc.nets.find(n=>n.pins.some(q=>q.ref===p.ref&&q.pin===p.pin));
      option.textContent=p.ref+":"+p.pin+(owner?" ["+owner.name+"]":"");select.append(option);
    }
    if(Array.from(select.options).some(o=>o.value===previous))select.value=previous;
    select.disabled=$("net-pick-"+side).disabled=!hasPads;
  }
  for(const id of ["net-name","net-connect","net-disconnect","net-cascade"])$(id).disabled=!hasPads;
  $("net-cascade").checked=false;armPinPick();
  const routeSelect=$("route-select"),previous=routeSelect.value;
  routeSelect.replaceChildren();
  const blank=document.createElement("option");blank.value="";blank.textContent="配線を選択";routeSelect.append(blank);
  for(const r of accepted?.doc.routes??[]){
    const option=document.createElement("option");option.value=r.id;option.textContent=r.id+" ["+r.net+"] "+r.layer;routeSelect.append(option);
  }
  if(Array.from(routeSelect.options).some(o=>o.value===previous))routeSelect.value=previous;
  for(const id of ["route-layer","route-width","route-add"])$(id).disabled=!hasPads;
  for(const id of ["route-select","route-remove"])$(id).disabled=!accepted?.doc.routes.length;
  syncWaypointControls();
}
function editNets(change,message,statusId="net-status"){
  if(!accepted)return;
  armPinPick();armPlacement(false);armWaypoint();
  try{
    const doc=change(accepted.doc),report=checkedReport(doc),raw=JSON.stringify(doc,null,2);
    if(raw.length>LIMIT)throw Error("入力上限200万文字");
    epoch++;$("input").value=raw;showAccepted(doc,report,$("placement-ref").value);
    $(statusId).textContent=message+"（DRC未実行）";
  }catch(e){$(statusId).textContent="変更を拒否しました（元の設計を保持）："+e.message;}
}
function selectedPin(side){
  const value=$("net-pin-"+side).value;
  if(!value)throw Error("端子を選択してください");
  return JSON.parse(value);
}
function armPlacement(armed){
  if(armed){armPinPick();armWaypoint();}
  placementArmed=armed;
  $("placement-move").setAttribute("aria-pressed",String(armed));
  $("preview").style.cursor=armed||pinPick||waypointArmed?"crosshair":"";
}
function syncPlacement(preferred=""){
  const select=$("placement-ref");
  select.replaceChildren();
  for(const c of accepted?.doc.components??[]){
    const option=document.createElement("option");
    option.value=c.ref;option.textContent=c.ref;select.append(option);
  }
  if(accepted?.doc.components.some(c=>c.ref===preferred))select.value=preferred;
  select.disabled=$("placement-move").disabled=$("placement-rotate").disabled=!accepted?.doc.components.length;
  for(const id of ["component-new-ref","component-x","component-y","component-add","component-remove","component-cascade","registered-tht","registered-tht-add","explicit-part-json","explicit-part-add"])$(id).disabled=!accepted;
  for(const id of ["component-add","component-remove","component-cascade"])$(id).disabled=!accepted?.doc.components.length;
  $("component-cascade").checked=false;
  armPlacement(false);syncNetControls();
}
const placementHint="配線端点は部品に追従します。中継点は固定。移動後もDRCは未実行です。";
function invalidate(message="入力が変更されました。再検証してください。"){
  accepted=null;$("save").disabled=$("board").disabled=$("resize-board").disabled=true;
  $("preview").replaceChildren();$("status").textContent=message;
  syncPlacement();$("placement-status").textContent=placementHint;$("component-status").textContent="";$("net-status").textContent="";$("route-status").textContent="";
}
function svg(tag,attrs,text){
  const e=document.createElementNS(NS,tag);
  for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));
  if(text!==undefined)e.textContent=text;
  $("preview").append(e);return e;
}
function draw(){
  $("preview").replaceChildren();
  if(!accepted)return;
  const {doc,report}=accepted,{width:w,height:h}=doc.board,layer=$("layer").value;
  $("preview").setAttribute("viewBox",[-w/2-1,-h/2-1,w+2,h+2].join(" "));
  svg("rect",{x:-w/2,y:-h/2,width:w,height:h,fill:"#254b3b",stroke:"#9cb8a6","stroke-width":.08});
  for(const p of report.preview.segments){
    if(layer!=="all"&&p.layer!==layer)continue;
    svg("line",{x1:p.from.x,y1:-p.from.y,x2:p.to.x,y2:-p.to.y,stroke:p.layer==="top"?"#f19a54":"#72a8ef","stroke-width":p.width,"stroke-linecap":"round","data-layer":p.layer});
  }
  if(layer==="all")for(const l of report.preview.ratlines){
    svg("line",{x1:l.from.x,y1:-l.from.y,x2:l.to.x,y2:-l.to.y,stroke:"#f0e6ae","stroke-width":.12,"stroke-dasharray":".45 .3","pointer-events":"none","data-ratline":l.net});
  }
  const selected=doc.routes.find(r=>r.id===$("route-select").value);
  if(selected&&(layer==="all"||layer===selected.layer))for(const [i,p] of selected.waypoints.entries()){
    svg("circle",{cx:p.x,cy:-p.y,r:.24,fill:"#fff",stroke:"#19232e","stroke-width":.08,"pointer-events":"none","data-waypoint":i});
  }
  for(const p of report.preview.pads){
    const plated=p.drill!==undefined;
    if(!plated&&layer==="bottom")continue;
    const common={fill:"#d7b773","data-pad":p.ref+":"+p.pin,
      ...(p.ref===$("placement-ref").value?{stroke:"#fff","stroke-width":.09}:{})};
    if(plated){
      svg("circle",{...common,cx:p.x,cy:-p.y,r:p.radius});
      svg("circle",{cx:p.x,cy:-p.y,r:p.drill/2,fill:"#19232e","data-drill":p.ref+":"+p.pin});
    }else{
      svg("rect",{...common,x:p.x-p.width/2,y:-p.y-p.height/2,width:p.width,height:p.height,rx:p.shape==="pill"?p.radius:0,transform:"rotate("+(-p.rotation)+" "+p.x+" "+(-p.y)+")"});
    }
    svg("text",{x:p.x,y:-p.y-(plated?p.radius:.6)-.2,fill:"#fff","font-size":.55,"text-anchor":"middle","pointer-events":"none"},p.ref+":"+p.pin);
  }
}
function checkedReport(doc){
  const report=buildRoundThtReviewBoard(doc,{includePreview:true,editingOnly:true});
  if(report.board!==null&&report.board.length>4*1024*1024)throw Error("参考基板が大きすぎます");
  return report;
}
function showAccepted(doc,report,preferred){
  accepted={doc,report};syncPlacement(preferred);draw();
  $("save").disabled=false;$("board").disabled=typeof report.board!=="string";
  $("resize-board").disabled=false;$("draft-width").value=doc.board.width;$("draft-height").value=doc.board.height;
  $("status").textContent="形状検証済み（DRC未実行・発注不可）：部品 "+report.components+" / 穴 "+report.expectedDrills.length+" / 配線区間 "+report.segments;
}
function validate(){
  const preferred=$("placement-ref").value;
  invalidate();
  try{
    if($("input").value.length>LIMIT)throw Error("入力上限200万文字");
    const doc=JSON.parse($("input").value);
    showAccepted(doc,checkedReport(doc),preferred);
  }catch(e){invalidate("検証失敗： "+e.message);}
}
// Transactional edit: preserve the last accepted document and downloads on rejection.
function placeComponent(change){
  if(!accepted)return;
  const ref=$("placement-ref").value;
  armPlacement(false);
  try{
    const doc=structuredClone(accepted.doc),c=doc.components.find(c=>c.ref===ref);
    if(!c)throw Error("部品を選択してください");
    c.pcb={...c.pcb,...change(c.pcb,doc.board)};
    const report=checkedReport(doc),raw=JSON.stringify(doc,null,2);
    if(raw.length>LIMIT)throw Error("入力上限200万文字");
    epoch++;$("input").value=raw;
    showAccepted(doc,report,ref);
    $("placement-status").textContent=ref+" を更新しました。"+placementHint;
  }catch(e){$("placement-status").textContent="配置変更を拒否しました（元の設計を保持）："+e.message;}
}
// Component creation/removal is committed only after complete detached geometry validation.
function editComponents(change,preferred,message){
  if(!accepted)return;
  armPlacement(false);armWaypoint();
  try{
    const doc=change(accepted.doc),report=checkedReport(doc),raw=JSON.stringify(doc,null,2);
    if(raw.length>LIMIT)throw Error("入力上限200万文字");
    epoch++;$("input").value=raw;showAccepted(doc,report,preferred);
    $("placement-status").textContent=placementHint;
    $("component-status").textContent=message+"（DRC未実行）";
  }catch(e){$("component-status").textContent="変更を拒否しました（元の設計を保持）："+e.message;}
}
function download(name,body){
  const url=URL.createObjectURL(new Blob([body],{type:"application/octet-stream"})),a=document.createElement("a");
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function load(doc){epoch++;$("input").value=JSON.stringify(doc,null,2);validate();}
const dimension=id=>$(id).value.trim()===""?NaN:Number($(id).value);
$("new-blank").onclick=()=>{
  try{
    const doc=createBlankReviewBoard(dimension("draft-width"),dimension("draft-height"));
    checkedReport(doc);
    if($("input").value.trim()&&!window.confirm("現在の作業コピーを置き換えます。必要なら先にJSONを保存してください。"))return;
    load(doc);$("board-settings-status").textContent="空の作業コピーを作成しました。";
  }catch(e){$("board-settings-status").textContent="変更を拒否しました："+e.message;}
};
$("resize-board").onclick=()=>{
  if(!accepted)return;
  try{
    const doc=resizeReviewBoard(accepted.doc,dimension("draft-width"),dimension("draft-height"));
    const report=checkedReport(doc),raw=JSON.stringify(doc,null,2);
    if(raw.length>LIMIT)throw Error("入力上限200万文字");
    armWaypoint();epoch++;$("input").value=raw;showAccepted(doc,report,$("placement-ref").value);
    $("board-settings-status").textContent="基板寸法を更新しました（DRC未実行）。";
  }catch(e){$("board-settings-status").textContent="変更を拒否しました（元の設計を保持）："+e.message;}
};
$("example-tht").onclick=()=>load(base);
$("example-mixed").onclick=()=>load({...base,components:[component("J1",tht,-6,0,90),component("R1",smd,6,0)],nets:[{name:"N1",pins:[pin("J1","1"),pin("R1","1")]}],routes:[route("T1","N1",pin("J1","1"),pin("R1","1"))]});
$("input").addEventListener("input",()=>{epoch++;invalidate();});
$("file").addEventListener("change",async()=>{
  const file=$("file").files[0],token=++epoch;
  if(!file)return;
  invalidate("読込中");
  try{
    if(file.size>LIMIT)throw Error("入力上限2 MB");
    const raw=await file.text();
    if(token!==epoch)return;
    $("input").value=raw;validate();
  }catch(e){if(token===epoch)invalidate("読込失敗： "+e.message);}
  finally{$("file").value="";}
});
$("migration-file").addEventListener("change",async()=>{
  const input=$("migration-file"),file=input.files[0],token=++epoch;
  if(!file)return;
  try{
    if(file.size>LIMIT)throw Error("入力上限2 MB");
    const raw=await file.text();
    if(token!==epoch)return;
    const doc=migrateRoundThtProject(JSON.parse(raw)),report=checkedReport(doc),output=JSON.stringify(doc,null,2);
    if(output.length>LIMIT)throw Error("出力上限200万文字");
    epoch++;$("input").value=output;showAccepted(doc,report,"");
    $("migration-status").textContent="コピー完了：元の通常設計は変更していません。DRC未実行。";
  }catch(e){if(token===epoch)$("migration-status").textContent="コピー拒否（元の設計を保持）："+e.message;}
  finally{input.value="";}
});
$("validate").onclick=()=>{epoch++;validate();};
$("layer").onchange=()=>{armWaypoint();draw();};
$("placement-ref").onchange=()=>{armPlacement(false);$("placement-status").textContent=placementHint;$("component-cascade").checked=false;$("component-status").textContent="";draw();};
$("component-add").onclick=()=>{
  const ref=$("component-new-ref").value.trim();
  const number=id=>$(id).value.trim()===""?NaN:Number($(id).value);
  editComponents(doc=>duplicateReviewComponent(doc,$("placement-ref").value,ref,number("component-x"),number("component-y")),ref,ref+" を未接続部品として追加しました");
};
$("registered-tht-add").onclick=()=>{
  const ref=$("component-new-ref").value.trim();
  const number=id=>$(id).value.trim()===""?NaN:Number($(id).value);
  editComponents(doc=>addRegisteredRoundTht(doc,$("registered-tht").value,ref,number("component-x"),number("component-y")),ref,ref+" を登録済みTHT参考形状として追加しました");
};
$("explicit-part-add").onclick=()=>{
  const ref=$("component-new-ref").value.trim();
  const number=id=>$(id).value.trim()===""?NaN:Number($(id).value);
  editComponents(doc=>addExplicitReviewComponent(doc,$("explicit-part-json").value,ref,number("component-x"),number("component-y")),ref,ref+" を独立参考形状として追加しました");
};
$("component-remove").onclick=()=>{
  const ref=$("placement-ref").value;
  editComponents(doc=>removeReviewComponent(doc,ref,$("component-cascade").checked),"",ref+" を削除しました");
};
$("placement-rotate").onclick=()=>placeComponent(p=>({rotation:(p.rotation+90)%360}));
$("placement-move").onclick=()=>{
  if(!accepted)return;
  armPlacement(!placementArmed);
  $("placement-status").textContent=placementArmed?"配置中心を基板上でクリックしてください（0.25 mm刻み）。":placementHint;
};
$("net-pin-a").onchange=()=>{$("net-cascade").checked=false;};
for(const side of ["a","b"])$("net-pick-"+side).onclick=()=>{
  if(!accepted)return;
  armPlacement(false);armPinPick(pinPick===side?"":side);
  $("net-status").textContent=pinPick?"基板上の端子をクリックしてください。":"端子選択を解除しました。";
};
$("net-connect").onclick=()=>editNets(doc=>connectReviewPins(doc,selectedPin("a"),selectedPin("b"),$("net-name").value.trim()),"論理ネットを更新しました。銅箔は追加していません");
$("net-disconnect").onclick=()=>editNets(doc=>disconnectReviewPin(doc,selectedPin("a"),$("net-cascade").checked),"端子Aの論理接続を解除しました");
$("route-add").onclick=()=>editNets(doc=>addReviewRoute(doc,selectedPin("a"),selectedPin("b"),$("route-layer").value,$("route-width").value.trim()===""?NaN:Number($("route-width").value)),"直線配線を追加しました","route-status");
$("route-select").onchange=()=>{syncWaypointControls();draw();};
$("route-waypoint-add").onclick=()=>{
  if(!accepted)return;
  const wasArmed=waypointArmed;
  armPinPick();armPlacement(false);armWaypoint(!wasArmed);
  $("route-status").textContent=waypointArmed?"基板上をクリックして終点の手前に中継点を追加（0.25 mm刻み）。":"中継点追加を中止しました。";
};
$("route-waypoint-remove").onclick=()=>editNets(doc=>removeLastReviewWaypoint(doc,$("route-select").value),"最後の中継点を削除しました","route-status");
$("route-remove").onclick=()=>editNets(doc=>removeReviewRoute(doc,$("route-select").value),"配線を削除しました。論理ネットは保持しています","route-status");
$("preview").addEventListener("click",event=>{
  if(!accepted)return;
  if(waypointArmed){
    const id=$("route-select").value;
    editNets(doc=>{
      const matrix=$("preview").getScreenCTM();
      if(!matrix)throw Error("表示座標を取得できません");
      const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
      if(Math.abs(p.x)>doc.board.width/2||Math.abs(p.y)>doc.board.height/2)throw Error("基板外です");
      return appendReviewWaypoint(doc,id,snapRoutePoint(p));
    },"中継点を追加しました","route-status");
    return;
  }
  if(pinPick){
    const target=event.target.closest("[data-pad],[data-drill]");
    const id=target?.getAttribute("data-pad")??target?.getAttribute("data-drill");
    const p=accepted.report.preview.pads.find(p=>p.ref+":"+p.pin===id);
    if(p){
      $("net-pin-"+pinPick).value=JSON.stringify({ref:p.ref,pin:p.pin});
      if(pinPick==="a")$("net-cascade").checked=false;
      armPinPick();$("net-status").textContent="端子を選択しました。";
    }
    return;
  }
  if(!placementArmed)return;
  placeComponent((_,board)=>{
    const matrix=$("preview").getScreenCTM();
    if(!matrix)throw Error("表示座標を取得できません");
    const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
    const x=Math.round(p.x*4)/4,y=Math.round(-p.y*4)/4;
    if(Math.abs(p.x)>board.width/2||Math.abs(p.y)>board.height/2||
       Math.abs(x)>board.width/2||Math.abs(y)>board.height/2)throw Error("基板外です");
    return {x,y};
  });
});
document.addEventListener("keydown",event=>{
  if(event.key==="Escape"&&waypointArmed){armWaypoint();$("route-status").textContent="中継点追加を中止しました。";}
  if(event.key==="Escape"&&pinPick){armPinPick();$("net-status").textContent="端子選択を中止しました。";}
  if(event.key==="Escape"&&placementArmed){armPlacement(false);$("placement-status").textContent=placementHint;}
});
$("save").onclick=()=>{if(accepted)download("round-tht-review.json",JSON.stringify(accepted.doc,null,2));};
$("board").onclick=()=>{if(typeof accepted?.report.board==="string")download("DO_NOT_ORDER-round-tht-review.kicad_pcb",accepted.report.board);};
load(base);
