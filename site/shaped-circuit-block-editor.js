import {appendShapedCircuitBlock,replaceShapedCircuitBlock} from "./shaped-circuit-block.js";
import {buildRoundThtReviewBoard} from "./round-tht-board.js";
import {connectReviewPins} from "./round-tht-edit.js";
import {offerShapedReview} from "./shaped-review-handoff.js";
const $=id=>document.getElementById(id);
const LIMIT=2000000, options={allowFourLayer:true,allowVias:true,editingOnly:true,allowShapedPlated:true,includePreview:true};
let current=null,epoch=0,acceptedReport=null,selectedPins=[];
const status=message=>{$("status").textContent=message;};
function bounded(raw){
  if(raw.length>LIMIT||new TextEncoder().encode(raw).length>LIMIT)throw Error("JSON上限2 MB");
  return JSON.parse(raw);
}
function prepare(doc){
  const report=buildRoundThtReviewBoard(doc,options),raw=JSON.stringify(doc,null,2);
  bounded(raw);
  return {doc,raw,report};
}
// Exact model preview, not a physical DRC or a footprint-body drawing.
// Reuse the placed geometry, routed segments and ratlines from the validator.
const NS="http://www.w3.org/2000/svg",layerColor={top:"#e99b51",inner1:"#d68de6",inner2:"#72d6a4",bottom:"#79b4f2"};
function svg(tag,attrs,text){
  const node=document.createElementNS(NS,tag);
  for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));
  if(text!==undefined)node.textContent=text;
  $("block-preview").append(node);return node;
}
function pinKey(p){return p.ref+":"+p.pin;}
function syncPinSelection(){
  $("pin-selection").textContent=selectedPins.map(pinKey).join(" → ")||"未選択";
  $("connect-pins").disabled=selectedPins.length!==2;
  $("clear-pins").disabled=!selectedPins.length;
  for(const node of $("block-preview").querySelectorAll("[data-pad]")){
    const selected=selectedPins.some(p=>pinKey(p)===node.getAttribute("data-pad"));
    node.setAttribute("stroke",selected?"#fff":"#332a1e");
    node.setAttribute("stroke-width",selected?.16:.04);
    node.setAttribute("aria-pressed",String(selected));
  }
}
function pickPin(p){
  const id=pinKey(p);
  if(selectedPins.some(q=>pinKey(q)===id))selectedPins=selectedPins.filter(q=>pinKey(q)!==id);
  else selectedPins=[...selectedPins.slice(-1),{ref:p.ref,pin:p.pin}];
  syncPinSelection();
}
function drawPreview(){
  $("block-preview").replaceChildren();
  if(!current||!acceptedReport)return;
  const {width:w,height:h}=current.board,{pads,segments,ratlines,vias=[]}=acceptedReport.preview;
  $("block-preview").setAttribute("viewBox",[-w/2-1,-h/2-1,w+2,h+2].join(" "));
  svg("rect",{x:-w/2,y:-h/2,width:w,height:h,fill:"#254b3b",stroke:"#9cb8a6","stroke-width":.08});
  for(const p of segments)svg("line",{x1:p.from.x,y1:-p.from.y,x2:p.to.x,y2:-p.to.y,stroke:layerColor[p.layer],"stroke-width":p.width,"stroke-linecap":"round","data-layer":p.layer});
  for(const p of ratlines)svg("line",{x1:p.from.x,y1:-p.from.y,x2:p.to.x,y2:-p.to.y,stroke:"#f0e6ae","stroke-width":.12,"stroke-dasharray":".45 .3","data-ratline":p.net});
  for(const p of vias){
    svg("circle",{cx:p.x,cy:-p.y,r:p.diameter/2,fill:"#d7b773","data-via":p.net});
    svg("circle",{cx:p.x,cy:-p.y,r:p.drill/2,fill:"#19232e"});
  }
  for(const p of pads){
    const id=pinKey(p),attrs={fill:"#d7b773","data-pad":id,tabindex:0,role:"button","aria-label":id};
    const node=p.shape==="circle"?svg("circle",{...attrs,cx:p.x,cy:-p.y,r:p.radius}):
      svg("rect",{...attrs,x:p.x-p.width/2,y:-p.y-p.height/2,width:p.width,height:p.height,
        rx:p.shape==="pill"?p.radius:0,transform:"rotate("+(-p.rotation)+" "+p.x+" "+(-p.y)+")"});
    node.addEventListener("click",()=>pickPin(p));
    node.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();pickPin(p);}});
    if(p.drill!==undefined)svg("circle",{cx:p.x,cy:-p.y,r:p.drill/2,fill:"#19232e","pointer-events":"none","data-drill":id});
    svg("text",{x:p.x,y:-p.y-.6,fill:"#fff","font-size":.5,"text-anchor":"middle","pointer-events":"none"},id);
  }
  syncPinSelection();
}
$("clear-pins").onclick=()=>{selectedPins=[];syncPinSelection();};
$("connect-pins").onclick=()=>{
  if(!current||selectedPins.length!==2)return;
  epoch++;
  try{
    const next=prepare(connectReviewPins(current,selectedPins[0],selectedPins[1],$("pin-net").value.trim()));
    accept(next);status("端子を論理ネットに接続しました（銅箔未追加・独立DRC未実行）。");
  }catch(e){status("変更を拒否しました（元の設計を保持）："+e.message);}
};

function accept({doc,raw,report}){
  current=doc;acceptedReport=report;selectedPins=[];epoch++;drawPreview();
  $("current").value=raw;$("save").disabled=$("apply").disabled=$("replace-block").disabled=false;
  $("review-handoff").disabled=!(doc.nets.length&&report.shapedPlatedPreview&&report.preview.ratlines.length===0);
  $("summary").textContent=(doc.version===2?4:2)+"層 / 部品 "+doc.components.length+" / ネット "+doc.nets.length+
    " / 配線 "+doc.routes.length+" / 未配線リンク "+report.preview.ratlines.length+"（独立DRC未実行・発注不可）";
}
function replace(next){
  if(current&&!window.confirm("現在の作業コピーを置き換えます。必要なら先にJSONを保存してください。"))return;
  accept(next);status("作業コピーを検証して読み込みました。");
}
const dimension=id=>$(id).value.trim()===""?NaN:Number($(id).value);
$("new").onclick=()=>{
  epoch++;
  try{
    const four=$("layers").value==="4";
    replace(prepare({format:"pcbwb-detached-round-tht-board",version:four?2:1,
      board:{width:dimension("width"),height:dimension("height"),...(four?{copperLayerCount:4}:{})},components:[],nets:[],routes:[]}));
  }catch(e){status("変更を拒否しました（元の設計を保持）："+e.message);}
};
$("load").onchange=async()=>{
  const file=$("load").files[0],token=++epoch;
  $("load").value="";
  if(!file)return;
  try{
    if(file.size>LIMIT)throw Error("JSON上限2 MB");
    const raw=await file.text();
    if(token!==epoch)return;
    replace(prepare(bounded(raw)));
  }catch(e){if(token===epoch)status("読込を拒否しました（元の設計を保持）："+e.message);}
};
$("apply").onclick=()=>{
  if(!current)return;
  epoch++;
  try{
    const next=appendShapedCircuitBlock(current,bounded($("block").value));
    accept(prepare(next));status("回路ブロックを追加しました（独立DRC未実行）。");
  }catch(e){status("変更を拒否しました（元の設計を保持）："+e.message);}
};
$("replace-block").onclick=()=>{
  if(!current)return;
  epoch++;
  try{
    const next=prepare(replaceShapedCircuitBlock(current,bounded($("block").value)));
    if(!window.confirm("指定した部品・ネット・配線の削除と追加を一括反映します。続行しますか？"))return;
    accept(next);status("回路ブロックを更新しました（独立DRC未実行）。");
  }catch(e){status("変更を拒否しました（元の設計を保持）："+e.message);}
};
$("save").onclick=()=>{
  if(!current)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(current,null,2)],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download="DO_NOT_ORDER-circuit-block.json";
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
};

// Only an accepted, fully routed shaped draft can stage a separate review tab.
// The receiver still requires explicit confirmation before contacting the server.
$("review-handoff").onclick=()=>{
  if(!current)return;
  try{
    const report=buildRoundThtReviewBoard(current,{...options,includeShapedReviewBoard:true,includeRouteIdentity:true});
    if(!current.nets.length||report.board!==null||typeof report.shapedReviewBoard!=="string"||report.preview.ratlines.length)
      throw Error("論理ネットがあり、完全配線済みの新パッド形状設計が必要です");
    offerShapedReview(prepare(current).raw);
    status("独立レビュー画面を開きました。受信確認後に新規検証を実行してください（未送信・発注不可）。");
  }catch(e){status("引き継ぎ不可（元の設計を保持）："+e.message);}
};
