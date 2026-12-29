// Independent expected pin partition versus serialized bare shaped review board.
// Only numbered SMD/PTH pads and indexed nets of our detached export are admitted.
import {parseKicadBoard} from "../scripts/imported-kicad-outlines.js";
import {auditCircuitTopology} from "../site/shaped-topology-contract.js";
const children=(node,key)=>node.filter(e=>Array.isArray(e)&&e[0]===key);
const fail=m=>{throw Error("Serialized circuit topology: "+m);};
const atom=s=>typeof s==="string"?(s.startsWith('"')?JSON.parse(s):s):fail("invalid atom");
const one=(node,key)=>{const a=children(node,key);if(a.length!==1)fail("invalid "+key+" count");return a[0];};
const name=s=>typeof s==="string"&&/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(s);
const pin=s=>typeof s==="string"&&/^[1-9][0-9]?$/.test(s);
export function serializedTopologyModel(board,version){
  if(typeof board!=="string"||!board.length||board.length>4*1024*1024||![1,2].includes(version))
    fail("invalid bare board input");
  const root=parseKicadBoard(board);
  if(children(root,"zone").length)fail("filled boards not supported");
  const table=new Map(),names=new Set();
  for(const n of children(root,"net")){
    const id=n[1],label=atom(n[2]);
    if(n.length!==3||typeof id!=="string"||!/^[1-9][0-9]*$/.test(id)||!name(label)||table.has(id)||names.has(label))
      fail("invalid or duplicate net declaration");
    table.set(id,{name:label,pins:[]});names.add(label);
  }
  if(table.size>128)fail("too many nets");
  const components=[],refs=new Set();
  for(const fp of children(root,"footprint")){
    const refFields=children(fp,"fp_text").filter(t=>t[1]==="reference");
    if(refFields.length!==1)fail("missing or ambiguous reference");
    const ref=atom(refFields[0][2]);
    const side=one(fp,"layer");
    if(!name(ref)||refs.has(ref)||side.length!==2||atom(side[1])!=="F.Cu")fail("invalid footprint identity or side");
    refs.add(ref);
    const pads=[],seen=new Set();
    for(const p of children(fp,"pad")){
      const number=atom(p[1]),mount=p[2],layers=one(p,"layers").slice(1).map(atom).sort().join(",");
      if(!pin(number)||seen.has(number)||
         !((mount==="smd"&&layers==="F.Cu,F.Mask,F.Paste")||(mount==="thru_hole"&&layers==="*.Cu,*.Mask")))
        fail("invalid numbered copper pad");
      seen.add(number);pads.push({pin:number});
      const fields=children(p,"net");
      if(!fields.length)continue;
      if(fields.length!==1)fail("ambiguous pad net");
      const n=fields[0],net=table.get(n[1]);
      if(n.length!==3||!net||atom(n[2])!==net.name)fail("unknown or inconsistent pad net");
      net.pins.push({ref,pin:number});
    }
    if(!pads.length||pads.length>64)fail("invalid pad count");
    components.push({ref,reference:{pads}});
  }
  if(!components.length||components.length>64||[...table.values()].some(n=>!n.pins.length))
    fail("invalid footprint or net inventory");
  return {format:"pcbwb-detached-round-tht-board",version,components,nets:[...table.values()]};
}
export function auditSerializedCircuitTopology(model,board,contract){
  const design=auditCircuitTopology(model,contract);
  const serialized=auditCircuitTopology(serializedTopologyModel(board,model.version),contract);
  return {format:"pcbwb-serialized-circuit-topology-diagnostic",version:1,
    allMatch:design.allMatch&&serialized.allMatch,design,serialized,
    scope:"bare-shaped-board-numbered-pad-net-partition",
    physicalContinuityVerified:false,ercPassed:false,electricalFunctionVerified:false,orderReady:false};
}
