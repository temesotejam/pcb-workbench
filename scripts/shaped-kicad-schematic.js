// Detached logical schematic candidate; never a manufacturing approval.
// KiCad format: https://dev-docs.kicad.org/en/file-formats/sexpr-schematic/
import {auditShapedPinConnections,documentedShapedPinTypes} from "../site/shaped-pin-connections.js";
const q=JSON.stringify;
const mm=n=>String(Number(n.toFixed(6))||0);
const font="(effects (font (size 1.0 1.0)))";
const hidden="(effects (font (size 1.0 1.0)) (hide yes))";
const typeSet=new Set(["input","output","power_in","power_out","no_connect"]);
export function renderShapedSchematic(doc,catalog,makeUuid){
  if(doc?.format!=="pcbwb-detached-round-tht-board")throw Error("Expected detached board");
  const audit=auditShapedPinConnections(doc,catalog);
  if(audit.rows.length>32||audit.rows.some(r=>! /^[A-Za-z]+[1-9][0-9]{0,5}$/.test(r.ref)||r.manufacturerPart.length>80)||
     doc.nets.some(n=>! /^[A-Za-z0-9_][A-Za-z0-9_.+-]{0,63}$/.test(n.name)))
    throw Error("Unsupported schematic reference, net name or sheet capacity");
  const used=new Set();
  const uuid=()=>{const s=makeUuid();if(typeof s!=="string"||! /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s)||used.has(s))throw Error("Invalid schematic UUID");used.add(s);return q(s);};
  const root=uuid(),libs=[],symbols=[],wires=[],labels=[],objectIdentities=[];
  const objectUuid=(ref,pin=null)=>{const id=uuid();objectIdentities.push({uuid:JSON.parse(id),ref,pin});return id;};
  let knownPins=0,totalPins=0;
  for(const [i,row] of audit.rows.entries()){
    const name="PCBWB_"+row.ref,libId="PCBWB:"+name;
    const x=76.2+139.7*(i%8),y=25.4+190.5*Math.floor(i/8);
    const types=documentedShapedPinTypes(row),pins=[];
    const prop=(k,v,a,b,e=font)=>"(property "+q(k)+" "+q(v)+" (at "+mm(a)+" "+mm(b)+" 0) "+e+")";
    for(const [j,p] of row.pins.entries()){
      const type=types?.get(p.pin),electrical=typeSet.has(type)?type:"unspecified";
      totalPins++;if(electrical!=="unspecified")knownPins++;
      pins.push("(pin "+electrical+" line (at -12.7 "+mm(-2.54*j)+" 0) (length 5.08) (name "+q(p.role??"~")+" "+font+") (number "+q(p.pin)+" "+font+"))");
      if(p.net!==null){
        const px=mm(x-12.7),lx=mm(x-20.32),py=mm(y+2.54*j);
        wires.push("(wire (pts (xy "+px+" "+py+") (xy "+lx+" "+py+")) (stroke (width 0) (type default)) (uuid "+uuid()+"))");
        labels.push("(label "+q(p.net)+" (at "+lx+" "+py+" 180) (effects (font (size 1.0 1.0)) (justify right bottom)) (uuid "+uuid()+"))");
      }
    }
    libs.push("(symbol "+q(libId)+" (pin_names (offset 0.508)) (in_bom yes) (on_board yes) "+
      prop("Reference",row.ref.replace(/[0-9]+$/,""),0,5.08)+" "+prop("Value",row.manufacturerPart,0,-2.54*row.pins.length-5.08)+" "+
      prop("Footprint","",0,0,hidden)+" "+prop("Datasheet","",0,0,hidden)+" "+
      "(symbol "+q(name+"_0_1")+" (rectangle (start -7.62 2.54) (end 20.32 "+mm(-2.54*row.pins.length)+") (stroke (width 0.254) (type default)) (fill (type background)))) "+
      "(symbol "+q(name+"_1_1")+" "+pins.join("\n")+"))");
    symbols.push("(symbol (lib_id "+q(libId)+") (at "+mm(x)+" "+mm(y)+" 0) (unit 1) (in_bom yes) (on_board yes) (dnp no) (uuid "+objectUuid(row.ref)+") "+
      prop("Reference",row.ref,x,y-5.08)+" "+prop("Value",row.manufacturerPart,x,y+2.54*row.pins.length+5.08)+" "+
      prop("Footprint","",x,y,hidden)+" "+prop("Datasheet","",x,y,hidden)+" "+
      row.pins.map(p=>"(pin "+q(p.pin)+" (uuid "+objectUuid(row.ref,p.pin)+"))").join(" ")+" "+
      "(instances (project \"review\" (path "+q("/"+JSON.parse(root))+" (reference "+q(row.ref)+") (unit 1)))))");
  }
  const text="(kicad_sch (version 20250114) (generator \"pcb_workbench\") (uuid "+root+") (paper \"A0\")\n"+
    "(lib_symbols\n"+libs.join("\n")+")\n"+[...wires,...labels,...symbols].join("\n")+
    "\n(sheet_instances (path \"/\" (page \"1\")))\n(embedded_fonts no)\n)\n";
  return {text,objectIdentities,coverage:{knownPins,totalPins,unknownPins:totalPins-knownPins},ercPassed:false,orderReady:false};
}
