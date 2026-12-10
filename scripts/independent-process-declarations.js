// Read-only declarations audit, not a Gerber/aperture or process qualification.
import {parseKicadBoard} from "./imported-kicad-outlines.js";
import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
const children=(n,k)=>n.filter(v=>Array.isArray(v)&&v[0]===k);
const atom=v=>typeof v==="string"?(v.startsWith('"')?JSON.parse(v):v):undefined;
function requireThat(ok,reason){if(!ok)throw Error("Independent process declarations: "+reason);}
function one(n,k){const rows=children(n,k);requireThat(rows.length===1,"expected one "+k);return rows[0];}
const margins=["solder_mask_margin","solder_paste_margin","solder_paste_margin_ratio","pad_to_mask_clearance","pad_to_paste_clearance","pad_to_paste_clearance_ratio"];
function zeroOverrides(n){
  for(const k of margins){
    const rows=children(n,k);
    requireThat(rows.length<=1&&rows.every(v=>v.length===2&&typeof v[1]==="string"&&/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(v[1])&&Number(v[1])===0),"nonzero or invalid "+k);
  }
}
function auditPads(fp,c){
  const side=one(fp,"layer");
  requireThat(side.length===2&&atom(side[1])==="F.Cu","unsupported footprint side");
  zeroOverrides(fp);
  const pads=children(fp,"pad");
  requireThat(pads.length===c.pads.length,"unexpected extra or missing pad/aperture");
  for(const expected of c.pads){
    const matches=pads.filter(p=>atom(p[1])===expected.pin);
    requireThat(matches.length===1,"missing or duplicate pin "+expected.pin);
    const p=matches[0];
    requireThat(atom(p[2])==="smd","non-SMD pin "+expected.pin);
    const layers=one(p,"layers").slice(1).map(atom).sort();
    requireThat(layers.join(",")==="F.Cu,F.Mask,F.Paste","missing or unexpected mask/paste layer at pin "+expected.pin);
    zeroOverrides(p);
  }
  return pads.length;
}
export function auditIndependentProcessDeclarations(boardText,references,covered,moduleTexts){
  requireThat(Array.isArray(references)&&references.length>=1&&references.length<=16&&Array.isArray(covered)&&covered.length>=1,"invalid coverage");
  const candidates=references.map(r=>createIndependentFootprintCandidate(r)),byId=new Map(candidates.map(c=>[c.lcsc,c]));
  requireThat(byId.size===candidates.length&&new Set(covered.map(c=>c.ref)).size===covered.length,"duplicate identity");
  requireThat(moduleTexts instanceof Map&&moduleTexts.size===byId.size,"incomplete module set");
  const board=parseKicadBoard(boardText);
  zeroOverrides(one(board,"setup"));
  const footprints=children(board,"footprint");
  const modules=candidates.map(c=>{
    const text=moduleTexts.get(c.lcsc);
    requireThat(typeof text==="string","missing module "+c.lcsc);
    const parsed=parseKicadBoard("(kicad_pcb "+text+")"),fp=one(parsed,"footprint");
    requireThat(parsed.length===2&&atom(fp[1])===c.moduleName,"module identity mismatch");
    return {lcsc:c.lcsc,pads:auditPads(fp,c)};
  });
  const instances=covered.map(({ref,lcsc})=>{
    const c=byId.get(lcsc);
    requireThat(c&&typeof ref==="string"&&ref.length,"unknown covered identity");
    const matches=footprints.filter(fp=>[
      ...children(fp,"fp_text").filter(v=>atom(v[1])==="reference"),
      ...children(fp,"property").filter(v=>atom(v[1])==="Reference")
    ].some(v=>atom(v[2])===ref));
    requireThat(matches.length===1,"missing or duplicate footprint "+ref);
    const fp=matches[0];
    requireThat(atom(fp[1])==="PCBWB_Review:"+c.moduleName,"board module identity mismatch "+ref);
    return {ref,lcsc,pads:auditPads(fp,c)};
  });
  requireThat(candidates.every(c=>instances.some(i=>i.lcsc===c.lcsc)),"unused module");
  return {scope:"covered-top-smd-layer-and-zero-explicit-margin-declarations-only",
    modules,instances,coveredPads:instances.reduce((n,i)=>n+i.pads,0),
    allComponentsCovered:instances.length===footprints.length,
    gerberGeometryVerified:false,maskPasteReviewed:false,orderReady:false};
}
