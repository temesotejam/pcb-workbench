import {appendShapedCircuitBlock} from "./shaped-circuit-block.js";
import {buildRoundThtReviewBoard} from "./round-tht-board.js";
const $=id=>document.getElementById(id);
const LIMIT=2000000, options={allowFourLayer:true,allowVias:true,editingOnly:true,allowShapedPlated:true,includePreview:true};
let current=null,epoch=0;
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
function accept({doc,raw,report}){
  current=doc;epoch++;
  $("current").value=raw;$("save").disabled=$("apply").disabled=false;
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
$("save").onclick=()=>{
  if(!current)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(current,null,2)],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download="DO_NOT_ORDER-circuit-block.json";
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
