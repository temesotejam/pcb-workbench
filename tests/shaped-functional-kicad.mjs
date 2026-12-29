// Actual independent KiCad end-to-end coverage for functional circuit topology.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
import {auditCircuitTopology} from "../site/shaped-topology-contract.js";
import {auditShapedPinConnections} from "../site/shaped-pin-connections.js";
import {exportShapedReview} from "../scripts/shaped-plated-review-export.mjs";
import {auditShapedLandDirectory} from "../scripts/shaped-numbered-land-audit.mjs";
import {functionalShapedFixtures} from "./fixtures/shaped-functional-circuits.mjs";
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),"utf8"));
const references=read("./fixtures/ti-independent-land-patterns.json"),resistor=read("./fixtures/uniroyal-independent-land-pattern.json"),catalog=read("../library/catalog.json");
for(const {id,doc,contract} of functionalShapedFixtures(references,resistor)){
  const result=auditCircuitTopology(doc,contract);
  assert.equal(result.allMatch,true);assert.equal(result.orderReady,false);
  const renamed=structuredClone(doc);renamed.nets.forEach((n,i)=>n.name="NET_"+i);
  assert.equal(auditCircuitTopology(renamed,contract).allMatch,true);
  const split=structuredClone(doc);const pin=split.nets[0].pins.pop();
  split.nets.push({name:"BROKEN",pins:[pin]});
  assert.equal(auditCircuitTopology(split,contract).allMatch,false);
  const short=structuredClone(doc);short.nets[0].pins.push(...short.nets.splice(1,1)[0].pins);
  assert.equal(auditCircuitTopology(short,contract).allMatch,false);
  const incomplete=structuredClone(contract);incomplete.groups.pop();
  assert.throws(()=>auditCircuitTopology(doc,incomplete),/every pad/);
  const duplicate=structuredClone(contract);duplicate.unconnected.push(duplicate.groups[0][0]);
  assert.throws(()=>auditCircuitTopology(doc,duplicate),/repeated endpoint/);
  const absent=structuredClone(doc);absent.nets[0].pins[0]={ref:"UNKNOWN",pin:"1"};
  assert.throws(()=>auditCircuitTopology(absent,contract),/unknown/);
  if(contract.unconnected.length){
    const nc=structuredClone(doc);nc.nets[0].pins.push(contract.unconnected[0]);
    assert.deepEqual(auditCircuitTopology(nc,contract).connectedExpectedOpen,["U1:1"]);
  }
  const model=buildRoundThtReviewBoard(doc,{allowFourLayer:true,allowVias:true,editingOnly:true,
    allowShapedPlated:true,includeShapedReviewBoard:true,includePreview:true,includeRouteIdentity:true});
  assert.equal(model.board,null);assert.deepEqual(model.preview.ratlines,[]);
  const pins=auditShapedPinConnections(doc,catalog);
  assert.equal(pins.rows.find(r=>r.ref==="U1").status,"documented");assert.equal(pins.advisoryCount,0);
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-functional-"));
  try{
    const input=join(dir,"design.json"),output=join(dir,"output"),referencePath=join(dir,"independent.json");
    writeFileSync(input,JSON.stringify(doc));writeFileSync(referencePath,JSON.stringify([...references,resistor]));
    const review=exportShapedReview(input,output,{assemblyReference:true});
    assert.equal(review.orderReady,false);assert.equal(review.independentDrcExecuted,true);
    assert.equal(review.drc.errors,0);assert.equal(review.drc.unconnected,0);
    assert.equal(review.copperLayers,doc.version===2?4:2);
    const saved=JSON.parse(readFileSync(join(output,"design.json"),"utf8"));
    assert.deepEqual(auditCircuitTopology(saved,contract),result);
    const lands=auditShapedLandDirectory(output,referencePath);
    assert.equal(lands.allSelectedMatch,true);
    assert.equal(lands.selectedComponents,id.startsWith("schmitt")?2:1);
    assert.deepEqual(lands.unreviewedComponents,["J1","J2"]);
    assert.equal(lands.orderReady,false);
    console.log(id+" functional topology and independent manufacturing review passed");
  }finally{rmSync(dir,{recursive:true,force:true});}
}
