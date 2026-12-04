import assert from "node:assert/strict";
import {test} from "node:test";
import {remapFourLayerPaths,initialFourLayerRows,fourLayerWorkspaceHash,makeFourLayerMap,fourLayerView,makeFourLayerBundle,inspectFourLayerBundle} from "../site/four-layer-route.js";
import {createHash,webcrypto} from "node:crypto";
import {serializeReferenceBoard} from "../site/reference-review-board.js";

const hash="a".repeat(64);
const project={board:{width:20,height:15},components:[],nets:[{name:"N",pins:[]}],
  routes:[{id:"T1",net:"N",waypoints:[{via:{}},{},{via:{}}]},{id:"T2",net:"N",waypoints:[]}]};
const seg=(x,layer)=>({from:{x,y:0},to:{x:x+1,y:0},layer,width:.25});
const paths=[{net:"N",segments:[seg(0,"top"),seg(1,"bottom"),seg(2,"bottom"),seg(3,"top")],
  vias:[{x:1,y:0,diameter:.8,drill:.4},{x:3,y:0,diameter:.8,drill:.4}]},
  {net:"N",segments:[seg(5,"top")],vias:[]}];
const map=(targets=["inner1","top"])=>({format:"pcbwb-four-layer-route-map",version:1,workspaceSha256:hash,routes:[{id:"T1",toLayers:targets}]});
test("inner routes preserve every coordinate and via",()=>{
  const before=JSON.stringify({project,paths});
  for(const layer of ["inner1","inner2"]){
    const r=remapFourLayerPaths(project,paths,map([layer,"top"]),hash);
    assert.equal(r.innerSegments,2);
    assert.deepEqual(r.paths[0].segments.map(s=>s.layer),["top",layer,layer,"top"]);
    assert.deepEqual(r.paths[0].segments.map(({layer,...s})=>s),paths[0].segments.map(({layer,...s})=>s));
    assert.deepEqual(r.paths[0].vias,paths[0].vias);
    assert.deepEqual(r.paths[1],paths[1]);
  }
  assert.equal(JSON.stringify({project,paths}),before);
});
test("reject stale, missing, invalid or unused transitions",()=>{
  for(const m of [{...map(),workspaceSha256:"b".repeat(64)},map(["inner1"]),map(["top","top"]),
    map(["inner1","bottom"]),map(["bottom","top"]),map(["bogus","top"]),
    {...map(),routes:[]},{...map(),routes:[...map().routes,...map().routes]},
    {...map(),routes:[...map().routes,{id:"T2",toLayers:[]}]},
    {...map(),routes:[...map().routes,{id:"T9",toLayers:[]}]}])
    assert.throws(()=>remapFourLayerPaths(project,paths,m,hash),/Four-layer review/);
});
test("four-layer KiCad serialization is explicit; two-layer serializer rejects inner copper",()=>{
  const legacy=serializeReferenceBoard(project,{}, {paths});
  assert.ok(!legacy.includes("In1.Cu"));
  for(const [layer,kicad] of [["inner1","In1.Cu"],["inner2","In2.Cu"]]){
    const r=remapFourLayerPaths(project,paths,map([layer,"top"]),hash);
    const board=serializeReferenceBoard(project,{},r,undefined,4);
    assert.ok(board.includes('(1 "In1.Cu" signal) (2 "In2.Cu" signal)'));
    assert.equal(board.split('(layer "'+kicad+'")').length-1,2);
    assert.equal(board.split('(layers "F.Cu" "B.Cu")').length-1,2);
    assert.throws(()=>serializeReferenceBoard(project,{},r),/Unsupported review copper layer/);
  }
  assert.throws(()=>serializeReferenceBoard(project,{}, {paths},undefined,3),/Unsupported review copper stack/);
});

test("browser map rows and SHA-256 are compatible with the CLI",async()=>{
  const before=JSON.stringify({project,paths});
  const rows=initialFourLayerRows(project);
  assert.deepEqual(rows,[{id:"T1",toLayers:["bottom","top"]}]);
  const expected=createHash("sha256").update(JSON.stringify(project)).digest("hex");
  assert.equal(await fourLayerWorkspaceHash(project,webcrypto),expected);
  assert.throws(()=>makeFourLayerMap(project,paths,rows,expected),/inner-layer segment/);
  rows[0].toLayers[0]="inner2";
  const {map,geometry}=makeFourLayerMap(project,paths,rows,expected);
  assert.equal(map.workspaceSha256,expected);
  assert.deepEqual(geometry.paths[0].segments.map(s=>s.layer),["top","inner2","inner2","top"]);
  assert.deepEqual(remapFourLayerPaths(project,paths,JSON.parse(JSON.stringify(map)),expected),geometry);
  rows[0].toLayers[0]="inner1";
  assert.equal(map.routes[0].toLayers[0],"inner2");
  assert.throws(()=>remapFourLayerPaths(project,paths,map,"0".repeat(64)),/stale/);
  assert.equal(JSON.stringify({project,paths}),before);
});

test("view layer filtering preserves through-vias and does not alter export",()=>{
  for(const inner of ["inner1","inner2"]){
    const geometry=remapFourLayerPaths(project,paths,map([inner,"top"]),hash);
    const before=JSON.stringify(geometry),board=serializeReferenceBoard(project,{},geometry,undefined,4);
    const counts={all:5,top:3,inner1:inner==="inner1"?2:0,inner2:inner==="inner2"?2:0,bottom:0};
    for(const [layer,count] of Object.entries(counts)){
      const view=fourLayerView(geometry,layer);
      assert.equal(view.segmentCount,count);
      assert.equal(view.viaCount,2);
      assert.equal(view.showTopPads,layer==="all"||layer==="top");
      assert.ok(view.paths.flatMap(p=>p.segments).every(s=>layer==="all"||s.layer===layer));
      assert.equal(JSON.stringify(geometry),before);
      assert.equal(serializeReferenceBoard(project,{},geometry,undefined,4),board);
    }
  }
  assert.throws(()=>fourLayerView({paths:[]},"bad"),/Invalid preview copper layer/);
});

test("portable four-layer workspace roundtrips and binds external snapshots",async()=>{
  const doc={schemaVersion:1,...project};
  const h=await fourLayerWorkspaceHash(doc,webcrypto),cat=await fourLayerWorkspaceHash({parts:[]},webcrypto),fp=await fourLayerWorkspaceHash(null,webcrypto);
  for(const layer of ["inner1","inner2"]){
    const m={...map([layer,"top"]),workspaceSha256:h};
    const bundle=makeFourLayerBundle(doc,m,h,cat,fp);
    assert.notEqual(bundle.workspace,doc);
    assert.notEqual(bundle.routeMap,m);
    const copy=JSON.parse(JSON.stringify(bundle));
    const restored=inspectFourLayerBundle(copy,h,cat,fp);
    const direct=remapFourLayerPaths(doc,paths,m,h);
    const fromBundle=remapFourLayerPaths(restored.workspace,paths,restored.routeMap,h);
    assert.deepEqual(fromBundle,direct);
    assert.equal(serializeReferenceBoard(doc,{},fromBundle,undefined,4),serializeReferenceBoard(doc,{},direct,undefined,4));
    for(const bad of [{...copy,version:2},{...copy,orderReady:true},{...copy,workspace:{}},
      {...copy,catalogSha256:h},{...copy,footprintsSha256:h},{...copy,routeMap:{...m,workspaceSha256:fp}}])
      assert.throws(()=>inspectFourLayerBundle(bad,h,cat,fp),/invalid or stale/);
    assert.throws(()=>inspectFourLayerBundle(copy,fp,cat,fp),/stale/);
    assert.throws(()=>inspectFourLayerBundle(copy,h,fp,fp),/stale/);
    assert.throws(()=>inspectFourLayerBundle(copy,h,cat,cat),/stale/);
  }
});
