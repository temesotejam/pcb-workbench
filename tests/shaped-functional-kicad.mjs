// Actual independent KiCad end-to-end coverage for functional circuit topology.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {auditShapedTopologyDirectory} from "../scripts/shaped-serialized-topology-audit.mjs";
import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
import {auditCircuitTopology} from "../site/shaped-topology-contract.js";
import {auditShapedPinConnections} from "../site/shaped-pin-connections.js";
import {exportShapedReview} from "../scripts/shaped-plated-review-export.mjs";
import {auditShapedLandDirectory} from "../scripts/shaped-numbered-land-audit.mjs";
import {functionalShapedFixtures} from "./fixtures/shaped-functional-circuits.mjs";
import {exerciseCircuitBlock} from "./fixtures/shaped-circuit-block-checks.mjs";
import {exerciseConnectedPlacement} from "./fixtures/shaped-connected-placement-checks.mjs";
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),"utf8"));
const references=read("./fixtures/ti-independent-land-patterns.json"),resistor=read("./fixtures/uniroyal-independent-land-pattern.json"),catalog=read("../library/catalog.json");
for(const {id,doc:original,contract} of functionalShapedFixtures(references,resistor)){
  const doc=exerciseCircuitBlock(exerciseConnectedPlacement(original,contract,assert),contract,assert);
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
    // The separate contract must match actual serialized pad ownership, not
    // just the original source. Hashes are evidence binding, not authenticity.
    const contractPath=join(dir,"contract.json");
    writeFileSync(contractPath,JSON.stringify(contract));
    const topology=auditShapedTopologyDirectory(output,contractPath);
    assert.equal(topology.allMatch,true);
    assert.deepEqual(topology.design,result);
    assert.equal(topology.serialized.coveredPads,result.coveredPads);
    assert.equal(topology.physicalContinuityVerified,false);
    assert.equal(topology.orderReady,false);
    const sha=b=>createHash("sha256").update(b).digest("hex");
    const boardPath=join(output,"reference.kicad_pcb"),manifestPath=join(output,"review-manifest.json");
    const board=readFileSync(boardPath,"utf8"),manifestRaw=readFileSync(manifestPath,"utf8");
    assert.equal(topology.boardSha256,sha(board));
    assert.equal(topology.manifestSha256,sha(manifestRaw));
    assert.equal(topology.contractSha256,sha(readFileSync(contractPath)));
    const alteredContract=structuredClone(contract);
    alteredContract.unconnected.push(alteredContract.groups[0].pop());
    writeFileSync(contractPath,JSON.stringify(alteredContract));
    assert.equal(auditShapedTopologyDirectory(output,contractPath).allMatch,false);
    writeFileSync(contractPath,JSON.stringify(contract));
    // Remove one real pad assignment without touching the net table/tracks.
    // Even a modified manifest with matching file digest cannot hide this.
    const firstPad=board.indexOf("(pad ");
    assert.ok(firstPad>0);
    const changed=board.slice(0,firstPad)+board.slice(firstPad).replace(/\(net\s+[1-9]\d*\s+"[^"]+"\)/,"");
    assert.notEqual(changed,board);
    writeFileSync(boardPath,changed);
    assert.throws(()=>auditShapedTopologyDirectory(output,contractPath),/file identity mismatch/);
    const changedManifest=JSON.parse(manifestRaw);
    changedManifest.files["reference.kicad_pcb"]={bytes:Buffer.byteLength(changed),sha256:sha(changed)};
    writeFileSync(manifestPath,JSON.stringify(changedManifest));
    const mismatch=auditShapedTopologyDirectory(output,contractPath);
    assert.equal(mismatch.design.allMatch,true);
    assert.equal(mismatch.serialized.allMatch,false);
    assert.equal(mismatch.allMatch,false);
    console.log(id+" independent exported pad topology contract passed");

    console.log(id+" functional topology and independent manufacturing review passed");
  }finally{rmSync(dir,{recursive:true,force:true});}
}
