// Explicit one-way copy from the ordinary logical/placement model.
// No catalog registration, physical approval, copper migration or source mutation.
import {validateProject,designPartSpec} from "./project-model.js";
import {buildRoundThtReviewBoard} from "./round-tht-board.js";
import {registeredRoundThtReference} from "./registered-round-tht.js";

const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const copy=v=>JSON.parse(JSON.stringify(v));
const fail=m=>{throw Error("THT workspace import: "+m);};

export function migrateRoundThtProject(bundle){
  if(!exact(bundle,"additionalTht,catalog,format,project,references,version")||
     bundle.format!=="pcbwb-round-tht-import"||bundle.version!==1)
    fail("explicit version 1 import bundle required");
  const {project,catalog,references,additionalTht}=bundle;
  const allowed=new Set(["schemaVersion","name","board","components","nets","routes","zones","silkscreen","silkLabels"]);
  if(!project||project.schemaVersion!==1||Object.keys(project).some(k=>!allowed.has(k))||
     !exact(project.board,"height,width")||!Array.isArray(project.components)||project.components.length>64||
     !Array.isArray(project.nets)||project.nets.length>128)
    fail("ordinary two-layer project required");
  for(const k of ["routes","zones","silkscreen","silkLabels"])
    if(project[k]!==undefined&&(!Array.isArray(project[k])||project[k].length))
      fail("existing copper or artwork cannot be migrated: "+k);
  if(catalog?.version!==1||!Array.isArray(catalog.parts)||catalog.parts.length>10000||
     catalog.parts.some(p=>!p||typeof p.lcsc!=="string")||
     new Set(catalog.parts.map(p=>p.lcsc)).size!==catalog.parts.length)
    fail("unique catalog snapshot required");
  if(!Array.isArray(references)||references.length!==project.components.length||
     !Array.isArray(additionalTht)||project.components.length+additionalTht.length>64)
    fail("one explicit reference per placed component and bounded THT additions required");
  validateProject(project,catalog);
  const byRef=new Map();
  for(const entry of references){
    if(!(exact(entry,"ref,reference")||exact(entry,"ref,registeredTht"))||typeof entry.ref!=="string"||byRef.has(entry.ref))
      fail("invalid or duplicate component reference binding");
    byRef.set(entry.ref,entry);
  }
  const components=project.components.map(c=>{
    if(!exact(c,"lcsc,pcb,ref,schematic")||
       !(exact(c.pcb,"rotation,x,y")||(exact(c.pcb,"rotation,side,x,y")&&c.pcb.side==="top")))
      fail("unsupported component fields: "+c.ref);
    const part=catalog.parts.find(p=>p.lcsc===c.lcsc),spec=designPartSpec(part),binding=byRef.get(c.ref);
    if(binding&&Object.hasOwn(binding,"registeredTht")&&binding.registeredTht!==c.lcsc)fail("registered THT catalog code mismatch: "+c.ref);
    const reference=binding&&Object.hasOwn(binding,"registeredTht")?registeredRoundThtReference(binding.registeredTht):binding?.reference;
    if(!reference||reference.manufacturerPart!==part.manufacturerPart||reference.package!==part.package||
       !Array.isArray(reference.pads)||reference.pads.length!==spec.pins.length||
       new Set(reference.pads.map(p=>p?.pin)).size!==spec.pins.length||
       !reference.pads.every(p=>spec.pins.includes(p?.pin)))
      fail("reference identity or pin set mismatch: "+c.ref);
    if(reference.format==="pcbwb-round-tht-reference"){
      if(part.kind!=="connector"||part.designOnly!==true||part.assembly!=="tht")
        fail("placed THT requires explicit logical-only THT catalog identity: "+c.ref);
    }else if(reference.format!=="pcbwb-exact-footprint-reference"||
             reference.lcsc!==c.lcsc||part.assembly!=="smd")
      fail("SMD identity or mounting type mismatch: "+c.ref);
    return {ref:c.ref,reference:copy(reference),pcb:{x:c.pcb.x,y:c.pcb.y,rotation:c.pcb.rotation}};
  });
  for(const c of additionalTht){
    if(!exact(c,"pcb,ref,reference")||c.reference?.format!=="pcbwb-round-tht-reference")
      fail("new component must be an explicit round THT reference");
    components.push(copy(c));
  }
  // Logical membership is preserved exactly. Schematic drawing coordinates and
  // labels remain in the original project; this detached format has no schematic.
  const doc={format:"pcbwb-detached-round-tht-board",version:1,board:copy(project.board),
    components,nets:project.nets.map(n=>({name:n.name,pins:n.pins.map(p=>({ref:p.ref,pin:p.pin}))})),routes:[]};
  buildRoundThtReviewBoard(doc);
  return doc;
}
