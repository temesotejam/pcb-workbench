// Generate the two established manual integration geometries from blank
// independent projects exclusively through the public edit transaction.
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {createProject,applyTransaction} from "../site/project-model.js";
const catalog=JSON.parse(readFileSync(new URL("../library/catalog.json",import.meta.url),"utf8"));
const fixtures=[];
for(const [id,lcsc,ref,names,title] of [
  ["native-resistors-manual","C17414","R2",["SUPPLY","RETURN"],"Independent resistor pair — explicit manual routing"],
  ["native-rc-manual","C14663","C1",["SIGNAL","GND"],"Independent parallel RC — explicit manual routing"]
]){
  const base=createProject(title,20,15);
  const edits=[{type:"add-component",lcsc:"C17414"},{type:"add-component",lcsc}];
  for(const [r,x,y] of [["R1",-5,-4],[ref,5,4]]){
    edits.push({type:"place",ref:r,view:"schematic",x,y:0,rotation:0},
      {type:"place",ref:r,view:"pcb",x:0,y,rotation:0});
  }
  for(const [i,name] of names.entries()){
    const pin=String(i+1),from={ref:"R1",pin},to={ref,pin};
    edits.push({type:"add-net",name},{type:"assign-pin",...from,name},
      {type:"assign-pin",...to,name},{type:"add-route",from,to,width:.25,waypoints:[]});
  }
  const project=applyTransaction(base,{version:1,baseProject:base,edits},catalog);
  const expected=JSON.parse(readFileSync(new URL("../projects/"+id+"/native.json",import.meta.url),"utf8"));
  assert.deepEqual(project,expected);
  fixtures.push({id:"transaction-"+id,project});
}
// Exercise all four newly registered identities using the same verified
// placement topology; exact footprint geometry is independently rechecked.
for(const [source,first,second] of [[0,"C21190","C23162"],[1,"C25803","C19702"]]){
  const old=fixtures[source].project, base=createProject(old.name+" / expanded catalog",old.board.width,old.board.height);
  const edits=[{type:"add-component",lcsc:first},{type:"add-component",lcsc:second}];
  for(const c of old.components)for(const view of ["schematic","pcb"])edits.push({type:"place",ref:c.ref,view,...c[view]});
  for(const n of old.nets){
    edits.push({type:"add-net",name:n.name});
    for(const pin of n.pins)edits.push({type:"assign-pin",...pin,name:n.name});
  }
  for(const r of old.routes)edits.push({type:"add-route",from:r.from,to:r.to,width:r.width,waypoints:r.waypoints});
  const project=applyTransaction(base,{version:1,baseProject:base,edits},catalog);
  assert.deepEqual(project.components.map(c=>c.lcsc),[first,second]);
  fixtures.push({id:"expanded-"+fixtures[source].id,project});
}
console.log(JSON.stringify(fixtures));
