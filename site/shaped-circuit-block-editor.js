import {appendShapedCircuitBlock,replaceShapedCircuitBlock} from "./shaped-circuit-block.js";
import {buildRoundThtReviewBoard} from "./round-tht-board.js";
import {offerShapedReview} from "./shaped-review-handoff.js";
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
