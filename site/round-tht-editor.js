import {buildRoundThtReviewBoard} from "./round-tht-board.js";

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
let accepted=null,epoch=0;
function invalidate(message="入力が変更されました。再検証してください。"){
  accepted=null;$("save").disabled=$("board").disabled=true;
  $("preview").replaceChildren();$("status").textContent=message;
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
  for(const p of report.preview.pads){
    const plated=p.drill!==undefined;
    if(!plated&&layer==="bottom")continue;
    const common={fill:"#d7b773","data-pad":p.ref+":"+p.pin};
    if(plated){
      svg("circle",{...common,cx:p.x,cy:-p.y,r:p.radius});
      svg("circle",{cx:p.x,cy:-p.y,r:p.drill/2,fill:"#19232e","data-drill":p.ref+":"+p.pin});
    }else{
      svg("rect",{...common,x:p.x-p.width/2,y:-p.y-p.height/2,width:p.width,height:p.height,rx:p.shape==="pill"?p.radius:0,transform:"rotate("+(-p.rotation)+" "+p.x+" "+(-p.y)+")"});
    }
    svg("text",{x:p.x,y:-p.y-(plated?p.radius:.6)-.2,fill:"#fff","font-size":.55,"text-anchor":"middle","pointer-events":"none"},p.ref+":"+p.pin);
  }
}
function validate(){
  invalidate();
  try{
    if($("input").value.length>LIMIT)throw Error("入力上限200万文字");
    const doc=JSON.parse($("input").value),report=buildRoundThtReviewBoard(doc,{includePreview:true});
    if(report.board.length>4*1024*1024)throw Error("参考基板が大きすぎます");
    accepted={doc,report};draw();$("save").disabled=$("board").disabled=false;
    $("status").textContent="形状検証済み（DRC未実行・発注不可）：部品 "+report.components+" / 穴 "+report.expectedDrills.length+" / 配線区間 "+report.segments;
  }catch(e){invalidate("検証失敗： "+e.message);}
}
function download(name,body){
  const url=URL.createObjectURL(new Blob([body],{type:"application/octet-stream"})),a=document.createElement("a");
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function load(doc){epoch++;$("input").value=JSON.stringify(doc,null,2);validate();}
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
$("validate").onclick=()=>{epoch++;validate();};
$("layer").onchange=draw;
$("save").onclick=()=>{if(accepted)download("round-tht-review.json",JSON.stringify(accepted.doc,null,2));};
$("board").onclick=()=>{if(accepted)download("DO_NOT_ORDER-round-tht-review.kicad_pcb",accepted.report.board);};
load(base);
