// Independent read-only audit of placed round plated pads on a review board.
import {parseKicadBoard} from "./imported-kicad-outlines.js";
import {createRoundThtCandidate} from "./independent-round-tht.mjs";
const kids=(n,k)=>n.filter(v=>Array.isArray(v)&&v[0]===k);
const one=(a,k)=>{if(a.length!==1)throw Error("Expected one "+k);return a[0];};
const atom=v=>typeof v==="string"&&v.startsWith('"')?JSON.parse(v):v;
const number=v=>typeof v==="string"&&/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(v)?Number(v):NaN;
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-5;
function at(n){const a=one(kids(n,"at"),"at");if(![3,4].includes(a.length))throw Error("Invalid at");const v=[number(a[1]),number(a[2]),a.length===4?number(a[3]):0];if(!v.every(Number.isFinite))throw Error("Invalid position");return v;}
const key=(ref,pin)=>JSON.stringify([ref,pin]);
// Model coordinates are +Y up; KiCad board coordinates are +Y down.
export function placedRoundThtPads(reference,placement){
  const c=createRoundThtCandidate(reference);
  if(!placement||![placement.x,placement.y,placement.rotation].every(Number.isFinite)||
     Math.abs(placement.x)>10000||Math.abs(placement.y)>10000||
     ![0,90,180,270].includes(placement.rotation)||
     (placement.side!==undefined&&placement.side!=="top"))throw Error("Unsupported round THT placement");
  const a=placement.rotation*Math.PI/180,cos=Math.cos(a),sin=Math.sin(a);
  return c.pads.map(p=>({...p,x:placement.x+cos*p.x-sin*p.y,y:placement.y+sin*p.x+cos*p.y,
    layers:["F.Cu","B.Cu"]}));
}
// Only the selected THT components are covered; no DRC, via, SMD or plot claim.
export function auditPlacedRoundTht(boardText,project,references){
  const report={expected:0,matched:0,issues:[],pads:[],independentDrcExecuted:false,platingQualified:false,orderReady:false};
  try{
    if(typeof boardText!=="string"||boardText.length>4*1024*1024||!(references instanceof Map)||!references.size)throw Error("Invalid board audit input");
    const board=parseKicadBoard(boardText),fps=kids(board,"footprint"),owners=new Map(),ids=new Map();
    const names=new Set();
    for(const n of project.nets){
      if(typeof n.name!=="string"||!n.name||names.has(n.name))throw Error("Invalid or duplicate net");
      names.add(n.name);
      for(const p of n.pins){const k=key(p.ref,p.pin);if(owners.has(k))throw Error("Duplicate net endpoint");owners.set(k,n.name);}
    }
    for(const n of kids(board,"net")){
      const id=number(n[1]),name=atom(n[2]);
      if(n.length!==3||!Number.isInteger(id)||id<0||ids.has(name)||[...ids.values()].includes(id))throw Error("Ambiguous board net");
      ids.set(name,id);
    }
    const refOf=fp=>one([...kids(fp,"fp_text").filter(v=>atom(v[1])==="reference"),...kids(fp,"property").filter(v=>atom(v[1])==="Reference")],"reference")[2];
    const actual=fps.map(fp=>({fp,ref:atom(refOf(fp))}));
    if(new Set(actual.map(v=>v.ref)).size!==actual.length||new Set(project.components.map(v=>v.ref)).size!==project.components.length)throw Error("Duplicate footprint reference");
    const components=project.components.filter(c=>references.has(c.lcsc));
    if(!components.length||[...references.keys()].some(id=>!components.some(c=>c.lcsc===id)))throw Error("Unused or missing round THT reference");
    const expectedRefs=new Set(components.map(c=>c.ref));
    if(actual.some(v=>!expectedRefs.has(v.ref)&&kids(v.fp,"pad").some(p=>["thru_hole","np_thru_hole"].includes(atom(p[2])))))throw Error("Uncovered through-hole footprint");
    for(const c of components){
      const local=createRoundThtCandidate(references.get(c.lcsc)).pads;
      const world=placedRoundThtPads(references.get(c.lcsc),c.pcb);
      report.expected+=world.length;
      const fp=one(actual.filter(v=>v.ref===c.ref),"footprint").fp;
      const [ox,oy,angle]=at(fp),a=angle*Math.PI/180,cos=Math.cos(a),sin=Math.sin(a);
      if(!near(ox,100+c.pcb.x)||!near(oy,100-c.pcb.y)||!near(((angle-c.pcb.rotation+180)%360+360)%360-180,0)||
         one(kids(fp,"layer"),"layer").map(atom).join(",")!=="layer,F.Cu"||
         one(kids(fp,"attr"),"attr").map(atom).join(",")!=="attr,through_hole")throw Error("Footprint placement/type mismatch "+c.ref);
      const pads=kids(fp,"pad");
      if(pads.length!==world.length)throw Error("Pad count mismatch "+c.ref);
      for(const p of world){
        const source=local.find(v=>v.pin===p.pin),pad=one(pads.filter(v=>atom(v[1])===p.pin),"pin "+p.pin);
        const [x,y]=at(pad),size=one(kids(pad,"size"),"size"),drill=one(kids(pad,"drill"),"drill"),layers=one(kids(pad,"layers"),"layers");
        const pn=kids(pad,"net"),name=owners.get(key(c.ref,p.pin));
        if(atom(pad[2])!=="thru_hole"||atom(pad[3])!=="circle"||
           !near(x,source.x)||!near(y,-source.y)||!near(ox+cos*x+sin*y,100+p.x)||!near(oy-sin*x+cos*y,100-p.y)||
           size.length!==3||!near(number(size[1]),p.diameter)||!near(number(size[2]),p.diameter)||
           drill.length!==2||!near(number(drill[1]),p.drill)||layers.slice(1).map(atom).sort().join(",")!=="*.Cu,*.Mask"||
           ["padstack","zone_layer_connections","offset"].some(k=>kids(pad,k).length)||
           kids(pad,"remove_unused_layers").length>1||kids(pad,"remove_unused_layers").some(v=>v.length!==2||atom(v[1])!=="no")||
           (name===undefined?pn.length!==0:pn.length!==1||pn[0].length!==3||!ids.get(name)||number(pn[0][1])!==ids.get(name)||atom(pn[0][2])!==name))
          throw Error("Copper/drill/net mismatch "+c.ref+":"+p.pin);
        report.pads.push({ref:c.ref,pin:p.pin,x:p.x,y:p.y,diameter:p.diameter,drill:p.drill,net:name??null});report.matched++;
      }
    }
  }catch(e){report.issues.push(String(e.message??e));}
  return report;
}
