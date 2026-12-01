// CI integration: exact live-resolved pads from the normal build, not nominal geometry.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {searchResults,partReviewRequest} from "../site/live-part-search.js";
import {routeEndpoint} from "../site/route-geometry.js";

const read=p=>JSON.parse(readFileSync(p,"utf8"));
const full=read("dist/catalog.json"),fp=read("dist/footprint-preview.json");
const base={...full,parts:full.parts.filter(p=>p.lcsc!=="C5423")};
const [candidate]=read("library/candidates/lm358dr.json");
const [hit]=searchResults({components:[{lcsc:5423,mfr:"LM358DR",package:"soic-8"}]},"C5423",base);
const request=partReviewRequest(hit,"C5423","2026-12-01T04:30:00.000Z");
const preview={format:"pcbwb-draft-footprint-preview",version:1,lcsc:"C5423",
  manufacturerPart:candidate.manufacturerPart,package:candidate.package,pinCount:8,
  source:"exact LCSC footprint resolver",scope:"reference-only",geometryReviewed:false,orderReady:false,
  pads:[],previewPads:fp.parts.C5423.previewPads};
const pads=preview.previewPads;
const side=sign=>pads.filter(p=>sign*p.x>0).sort((a,b)=>a.y-b.y);
const right=side(1),left=side(-1);
assert.equal(right.length,4);assert.equal(left.length,4);
const pos=(x,y)=>({x,y,rotation:0});
const physical=new Set(["shorting_items","clearance","copper_edge_clearance","track_width","tracks_crossing","hole_clearance"]);
const dir=mkdtempSync(join(tmpdir(),"pcbwb-drc-fixtures-"));
try{
  const cp=join(dir,"catalog.json"),wp=join(dir,"workspace.json"),rp=join(dir,"plan.json"),fpp=join(dir,"footprints.json");
  writeFileSync(cp,JSON.stringify(base));writeFileSync(fpp,JSON.stringify(fp));
  const invoke=(exe,args)=>JSON.parse(execFileSync(exe,args,{encoding:"utf8",timeout:150000,maxBuffer:8*1024*1024}));
  for(const mixed of [false,true]){
    const target=mixed?[...fp.parts.C17414.pads].sort((a,b)=>a.x-b.x)[0]:left[0];
    const ref=mixed?"R1":"U2";
    const project={schemaVersion:1,name:"Reference DRC coupon",board:{width:50,height:40},
      components:[{ref:"U1",lcsc:"C5423",pcb:pos(-10,0),schematic:pos(-10,0)},
        {ref,lcsc:mixed?"C17414":"C5423",pcb:pos(10,right[0].y-target.y),schematic:pos(10,0)}],
      nets:[{name:"LINK",pins:[{ref:"U1",pin:right[0].pin},{ref,pin:target.pin}]}]};
    if(!mixed)project.nets.push({name:"OTHER",pins:[{ref:"U1",pin:right[1].pin},{ref,pin:left[1].pin}]});
    const doc={format:"pcbwb-draft-workspace",version:1,project,evidence:[{request,candidate,preview}]};
    writeFileSync(wp,JSON.stringify(doc));
    const plan=invoke("bun",["run","scripts/workspace-reference-route.mjs",cp,wp,...(mixed?[fpp]:[])]);
    writeFileSync(rp,JSON.stringify(plan));
    const run=()=>invoke("node",["scripts/workspace-reference-drc.mjs",cp,wp,rp,...(mixed?[fpp]:[])]);
    const result=run();
    assert.equal(result.independentDrcExecuted,true);assert.equal(result.orderReady,false);
    assert.equal(result.geometryReviewed,false);
    assert.equal(result.drc.unconnected_items.length,0,JSON.stringify(result.drc.unconnected_items));
    assert.deepEqual(result.drc.violations.filter(v=>physical.has(v.type)),[],JSON.stringify(result.drc.violations));
    console.log(JSON.stringify({mixed,kicadVersion:result.kicadVersion,findings:result.findings,types:result.drc.violations.map(v=>v.type)}));
    if(!mixed){
      const bad=structuredClone(plan),path=bad.paths.find(p=>p.net==="LINK");
      const target=routeEndpoint(project,{parts:{C5423:{pads}}},project.nets[1].pins[0]);
      path.segments=[{from:path.segments[0].from,to:target,width:path.width,layer:"top"},
        {from:target,to:path.segments.at(-1).to,width:path.width,layer:"top"}];path.vias=[];
      writeFileSync(rp,JSON.stringify(bad));
      const rejected=run();
      assert.ok(rejected.drc.violations.some(v=>["shorting_items","clearance","tracks_crossing"].includes(v.type)),JSON.stringify(rejected.drc));
      console.log("Independent DRC detected intentional foreign-net copper collision");
    }
  }
}finally{rmSync(dir,{recursive:true,force:true});}
