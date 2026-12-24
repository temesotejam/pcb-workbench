import test from "node:test";
import assert from "node:assert/strict";
import {selectManufacturingCapability,readManufacturingCapability} from "../site/manufacturing-capabilities.js";
const path="/api/common-single-mount-four-layer-parts";
const entry=(p=path,response="zip")=>({path:p,response,capability:{service:"pcbwb-test-v1",orderReady:false}});
const registry=(endpoints=[entry()])=>({service:"pcbwb-manufacturing-capabilities-v1",orderReady:false,endpoints});
test("registry selection is exact and fail-closed",()=>{
  assert.deepEqual(selectManufacturingCapability(registry(),path,"zip"),entry().capability);
  assert.deepEqual(selectManufacturingCapability(registry([entry("/api/fill","json")]),"/api/fill","json"),entry().capability);
  for(const [data,p,kind] of [
    [registry(),path,"json"],[registry(),"/api/missing","zip"],
    [registry([entry(),entry()]),path,"zip"],[registry([entry("/api/a?b")]),"/api/a?b","zip"],
    [{...registry(),orderReady:true},path,"zip"],[registry([]),path,"zip"],
    [registry([{...entry(),capability:{service:"x",orderReady:true}}]),path,"zip"],
    [registry([entry("https://other.example/api/parts")]),path,"zip"]
  ])assert.throws(()=>selectManufacturingCapability(data,p,kind));
});
test("same-origin discovery, legacy 404 only, cancellation and no POST",async()=>{
  const ep=new URL(path,"https://pcb.example.test"),opts={cache:"no-store",redirect:"error",credentials:"same-origin"};
  const calls=[];
  const read=async(response,max,valid)=>{assert.ok(valid());assert.ok(response.status===200);assert.ok(max===65536||max===8192);return response.data;};
  const fetcher=async(url,options)=>{calls.push(url);assert.equal(options,opts);return {status:200,data:registry()};};
  assert.deepEqual(await readManufacturingCapability(ep,"zip",opts,()=>true,read,fetcher),entry().capability);
  assert.deepEqual(calls,["/api/manufacturing-capabilities"]);
  calls.length=0;let cancelled=0;
  const legacy=async(url)=>{calls.push(url);return calls.length===1?{status:404,body:{cancel:async()=>{cancelled++;}}}:{status:200,data:entry().capability};};
  assert.deepEqual(await readManufacturingCapability(ep,"zip",opts,()=>true,read,legacy),entry().capability);
  assert.deepEqual(calls,["/api/manufacturing-capabilities",ep]);assert.equal(cancelled,1);
  for(const status of [403,500]){
    calls.length=0;
    await assert.rejects(readManufacturingCapability(ep,"zip",opts,()=>true,read,async(url)=>{calls.push(url);return {status};}));
    assert.equal(calls.length,1);
  }
  calls.length=0;
  await assert.rejects(readManufacturingCapability(ep,"zip",opts,()=>true,read,async(url)=>{calls.push(url);return {status:200,data:registry([entry("/api/other")])};}));
  assert.equal(calls.length,1);
  await assert.rejects(readManufacturingCapability(ep,"zip",opts,()=>false,read,fetcher));
  let active=true;
  await assert.rejects(readManufacturingCapability(ep,"zip",opts,()=>active,read,async()=>{active=false;return {status:200,body:{cancel:async()=>{cancelled++;}}};}));
  assert.equal(cancelled,2);
});

import {zoneReviewManifestIdentity} from "../library/zone-review-manifest.js";
function checkZoneIdentities(check){
  let admitted=0,rejected=0;
  for(let bits=0;bits<128;bits++){
    const [fourLayer,mixedSides,singleMount,includeSilk,includeParts,includeGerbers,silkPreview]=Array.from({length:7},(_,i)=>!!(bits&(1<<i)));
    const flags={fourLayer,mixedSides,singleMount,includeSilk,includeParts,includeGerbers,silkPreview};
    // Frozen producer admission and identities, including non-plot CLI scope.
    const invalid=(singleMount&&(!fourLayer||mixedSides||silkPreview||!includeGerbers))||
      (mixedSides&&!fourLayer)||(includeParts&&!singleMount&&(!includeSilk||!includeGerbers))||
      (silkPreview&&(!mixedSides||!fourLayer||!includeSilk||includeGerbers||includeParts))||
      (includeSilk&&!includeGerbers&&!silkPreview);
    let actual;try{actual=zoneReviewManifestIdentity(flags);}catch{}
    if(invalid){check(actual===undefined,`reject ${bits}`);rejected++;continue;}
    const format=singleMount?(includeSilk?(includeParts?"pcbwb-common-single-mount-four-layer-zoned-silk-parts-review":"pcbwb-common-single-mount-four-layer-zoned-silk-review"):includeParts?"pcbwb-common-single-mount-four-layer-zone-parts-review":"pcbwb-common-single-mount-four-layer-zone-plot-review"):silkPreview?"pcbwb-common-mixed-four-layer-zoned-silk-fill-review":mixedSides?(includeSilk?(includeParts?"pcbwb-common-mixed-four-layer-zoned-silk-parts-review":"pcbwb-common-mixed-four-layer-zoned-silk-review"):"pcbwb-common-mixed-four-layer-zone-fill-review"):includeSilk?"pcbwb-common-zoned-silk-review":fourLayer?"pcbwb-common-four-layer-zone-fill-review":"pcbwb-common-zone-fill-review";
    const scope=singleMount&&includeParts?"filled-board-plot-anchor-review-only":silkPreview?"filled-board-silk-preview-only":mixedSides&&includeParts?"filled-board-silk-plot-anchor-review-only":includeSilk?"filled-board-silk-plot-review-only":includeGerbers?"filled-board-plot-review-only":"filled-board-review-only";
    check(actual?.format===format&&actual?.scope===scope,`identity ${bits}`);admitted++;
    // The browser's preexisting admitted plot combinations must stay exact.
    if(includeGerbers&&!silkPreview){
      const browserFormat=singleMount?(includeSilk?(includeParts?"pcbwb-common-single-mount-four-layer-zoned-silk-parts-review":"pcbwb-common-single-mount-four-layer-zoned-silk-review"):includeParts?"pcbwb-common-single-mount-four-layer-zone-parts-review":"pcbwb-common-single-mount-four-layer-zone-plot-review"):includeSilk?(mixedSides?(includeParts?"pcbwb-common-mixed-four-layer-zoned-silk-parts-review":"pcbwb-common-mixed-four-layer-zoned-silk-review"):"pcbwb-common-zoned-silk-review"):mixedSides?"pcbwb-common-mixed-four-layer-zone-fill-review":fourLayer?"pcbwb-common-four-layer-zone-fill-review":"pcbwb-common-zone-fill-review";
      const browserScope=singleMount&&includeParts?"filled-board-plot-anchor-review-only":mixedSides&&includeParts?"filled-board-silk-plot-anchor-review-only":includeSilk?"filled-board-silk-plot-review-only":"filled-board-plot-review-only";
      check(actual.format===browserFormat&&actual.scope===browserScope,`browser identity ${bits}`);
    }
  }
  for(const key of ["fourLayer","mixedSides","singleMount","includeSilk","includeParts","includeGerbers","silkPreview"]){
    for(const value of [1,"true",null]){
      let accepted=false;try{zoneReviewManifestIdentity({[key]:value});accepted=true;}catch{}
      check(!accepted,`non-boolean ${key}`);
    }
  }
  return {admitted,rejected};
}
test("zone review manifest contract preserves producer and browser identities across all flag combinations",()=>{
  assert.deepEqual(checkZoneIdentities((ok,msg)=>assert.ok(ok,msg)), {"admitted":17,"rejected":111});
});
