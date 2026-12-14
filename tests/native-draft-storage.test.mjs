import test from "node:test";
import assert from "node:assert/strict";
import {createNativeDraftStore,nativeDraftKey,createNativeProjectStore,nativeProjectsKey,createMixedProjectStore,mixedProjectsKey} from "../site/native-draft-storage.js";
function env(){
  const values=new Map([["legacy","unchanged"]]);
  let queue=Promise.resolve();
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
  const locks={request:(name,options,fn)=>{assert.equal(name,nativeDraftKey);assert.equal(options.mode,"exclusive");const p=queue.then(fn);queue=p.catch(()=>{});return p}};
  return {values,storage,locks,store:()=>createNativeDraftStore(()=>storage,locks)};
}
const project=name=>({schemaVersion:2,board:{copperLayerCount:4},name});
test("serialized snapshots and v1 isolation",async()=>{
  const e=env(),s=e.store();s.begin(s.read());const p=project("first");
  const a=s.save(p);p.name="second";const b=s.save(p);
  assert.equal(s.pending,2);assert.throws(()=>s.begin(null),/pending/);
  await Promise.all([a,b]);assert.equal(s.pending,0);assert.deepEqual(JSON.parse(s.read()),p);assert.equal(e.values.get("legacy"),"unchanged");
});
test("two tabs cannot overwrite each other and queued stale edits fail",async()=>{
  const e=env(),a=e.store(),b=e.store();a.begin(a.read());b.begin(b.read());
  const p=a.save(project("winner")),q=b.save(project("stale")),r=b.save(project("queued"));
  await p;await assert.rejects(q,/another tab/);await assert.rejects(r,/blocked/);
  assert.equal(JSON.parse(a.read()).name,"winner");await assert.rejects(b.save(project("again")),/unavailable/);
  b.begin(b.read());await b.save(project("restored"));assert.equal(JSON.parse(a.read()).name,"restored");
  await assert.rejects(a.save(project("old")),/another tab/);
});
test("external removal, quota failure and unavailable locks fail closed",async()=>{
  const e=env(),s=e.store();s.begin(null);await s.save(project("one"));e.values.delete(nativeDraftKey);
  await assert.rejects(s.save(project("two")),/another tab/);assert.equal(s.read(),null);
  s.begin(null);e.storage.setItem=()=>{throw Error("quota")};await assert.rejects(s.save(project("three")),/quota/);await assert.rejects(s.save(project("four")),/unavailable/);
  const noLocks=createNativeDraftStore(()=>e.storage,null);noLocks.begin(null);await assert.rejects(noLocks.save(project("five")),/unavailable/);
});
test("reject legacy, oversized and unknown baseline",async()=>{
  const e=env(),s=e.store();s.begin(null);await assert.rejects(s.save({schemaVersion:1}),/version 2/);
  await assert.rejects(s.save(project("x".repeat(4*1024*1024))),/4 MiB/);assert.equal(s.read(),null);
  s.begin(undefined);await assert.rejects(s.save(project("unknown")),/unavailable/);
});

function namedEnv(){
  const values=new Map([[nativeDraftKey,"shared draft"],["legacy","unchanged"]]);
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
  let queue=Promise.resolve();
  const locks={request:(key,options,fn)=>{assert.equal(key,nativeProjectsKey);assert.equal(options.mode,"exclusive");const p=queue.then(fn);queue=p.catch(()=>{});return p}};
  return {values,storage,locks,store:()=>createNativeProjectStore(()=>storage,locks)};
}
const namedId=n=>String(n).padStart(8,"0")+"-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
test("named snapshots are independent, rename keeps identity, unrelated tabs preserve changes",async()=>{
  const e=namedEnv(),a=e.store(),b=e.store(),p=project("RR");
  const pending=a.save(namedId(1),null,p);p.name="changed later";
  await Promise.all([pending,b.save(namedId(2),null,project("RC"))]);
  assert.deepEqual(a.read().map(e=>e.project.name),["RR","RC"]);
  const saved=await a.save(namedId(1),1,project("RR renamed"));assert.equal(saved.revision,2);
  await b.save(namedId(2),1,project("RC updated"));
  assert.deepEqual(a.read().map(e=>e.project.name),["RR renamed","RC updated"]);
  assert.equal(e.values.get(nativeDraftKey),"shared draft");assert.equal(e.values.get("legacy"),"unchanged");
});
test("named stale or duplicate IDs, malformed archive and quota fail without data loss",async()=>{
  const e=namedEnv(),a=e.store(),b=e.store(),id=namedId(1);
  await a.save(id,null,project("first"));await a.save(id,1,project("winner"));
  await assert.rejects(b.save(id,1,project("stale")),/another tab/);
  await assert.rejects(b.save(id,null,project("duplicate")),/another tab/);
  assert.equal(a.read()[0].project.name,"winner");
  const raw=e.values.get(nativeProjectsKey);e.values.set(nativeProjectsKey,"{}");
  await assert.rejects(b.save(id,2,project("bad")),/Invalid project archive/);
  assert.equal(e.values.get(nativeProjectsKey),"{}");e.values.set(nativeProjectsKey,raw);
  e.storage.setItem=()=>{throw Error("quota")};
  await assert.rejects(b.save(id,2,project("bad")),/quota/);assert.equal(e.values.get(nativeProjectsKey),raw);
});
test("named archive limits, invalid projects and missing locks",async()=>{
  const e=namedEnv(),a=e.store();
  await assert.rejects(a.save(namedId(1),null,{schemaVersion:1}),/Invalid/);
  await assert.rejects(a.save(namedId(1),null,project(" ")),/Invalid/);
  await assert.rejects(createNativeProjectStore(()=>e.storage,null).save(namedId(1),null,project("one")),/unavailable/);
  for(let i=1;i<=20;i++)await a.save(namedId(i),null,project("P"+i));
  await assert.rejects(a.save(namedId(21),null,project("over")),/limit/);
  const raw=e.values.get(nativeProjectsKey);
  await assert.rejects(a.save(namedId(1),1,{...project("large"),extra:"x".repeat(4*1024*1024)}),/4 MiB/);
  assert.equal(e.values.get(nativeProjectsKey),raw);
});

test("named removal rejects stale backups and preserves unrelated and legacy data",async()=>{
  const e=namedEnv(),a=e.store(),b=e.store(),id=namedId(1),other=namedId(2);
  await a.save(id,null,project("RR"));await a.save(other,null,project("RC"));
  const backup=a.read()[0];
  await b.save(id,1,project("winner"));
  const raw=e.values.get(nativeProjectsKey);
  await assert.rejects(a.remove(id,backup.revision),/another tab/);
  await assert.rejects(a.remove(id,null),/Invalid/);
  assert.equal(e.values.get(nativeProjectsKey),raw);
  await a.remove(id,2);
  assert.deepEqual(a.read().map(e=>e.id),[other]);
  await assert.rejects(b.save(id,2,project("stale")),/another tab/);
  await assert.rejects(b.remove(id,2),/another tab/);
  assert.equal(e.values.get(nativeDraftKey),"shared draft");assert.equal(e.values.get("legacy"),"unchanged");
  await a.save(namedId(3),null,backup.project);
  assert.equal(a.read().find(e=>e.id===namedId(3)).project.name,"RR");
});
test("named removal quota failure, missing locks and corrupt archives fail closed",async()=>{
  const e=namedEnv(),a=e.store(),id=namedId(1);
  await a.save(id,null,project("RR"));
  const raw=e.values.get(nativeProjectsKey);
  await assert.rejects(createNativeProjectStore(()=>e.storage,null).remove(id,1),/unavailable/);
  e.storage.setItem=()=>{throw Error("quota")};
  await assert.rejects(a.remove(id,1),/quota/);assert.equal(e.values.get(nativeProjectsKey),raw);
  e.values.set(nativeProjectsKey,"{}");
  await assert.rejects(a.remove(id,1),/Invalid project archive/);
  assert.equal(e.values.get(nativeProjectsKey),"{}");
});

test("mixed named snapshots keep frozen evidence and reject stale revisions without touching other archives",async()=>{
  const values=new Map([[nativeProjectsKey,"native"],[nativeDraftKey,"draft"],["legacy","ordinary"]]);
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
  let tail=Promise.resolve();
  const locks={request:(key,options,fn)=>{assert.equal(key,mixedProjectsKey);assert.equal(options.mode,"exclusive");const p=tail.then(fn);tail=p.catch(()=>{});return p}};
  const a=createMixedProjectStore(()=>storage,locks),b=createMixedProjectStore(()=>storage,locks);
  const doc={format:"pcbwb-persistent-mixed-review",version:1,project:{schemaVersion:3,name:"First",routes:[{id:"T1"}]},evidence:[{frozen:"example"}]};
  const original=structuredClone(doc),pending=a.save(namedId(1),null,doc);
  doc.project.name="Second";
  await pending;await b.save(namedId(2),null,doc);
  assert.deepEqual(a.read()[0].project,original);
  await a.save(namedId(1),1,doc);
  await assert.rejects(b.save(namedId(1),1,original),/another tab/);
  await assert.rejects(a.save(namedId(3),null,project("native")),/Invalid/);
  await assert.rejects(createMixedProjectStore(()=>storage,null).save(namedId(3),null,doc),/unavailable/);
  assert.equal(a.read()[0].revision,2);assert.equal(a.read().length,2);
  assert.equal(values.get(nativeProjectsKey),"native");assert.equal(values.get(nativeDraftKey),"draft");assert.equal(values.get("legacy"),"ordinary");
});

test("mixed archive deletion is revision guarded, keeps unrelated entries and permits backup restore",async()=>{
  const values=new Map([[nativeProjectsKey,"native"],[nativeDraftKey,"draft"],["legacy","ordinary"]]);
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
  let tail=Promise.resolve();
  const locks={request:(key,options,fn)=>{assert.equal(key,mixedProjectsKey);assert.equal(options.mode,"exclusive");const p=tail.then(fn);tail=p.catch(()=>{});return p}};
  const a=createMixedProjectStore(()=>storage,locks),b=createMixedProjectStore(()=>storage,locks);
  const doc={format:"pcbwb-persistent-mixed-review",version:1,project:{schemaVersion:3,name:"First",routes:[{id:"T1"}]},evidence:[{frozen:"example"}]};
  const id=namedId(1),other=namedId(2);
  await a.save(id,null,doc);await a.save(other,null,doc);
  const backup=a.read()[0];
  await b.save(id,1,{...doc,project:{...doc.project,name:"Winner"}});
  const raw=values.get(mixedProjectsKey);
  await assert.rejects(a.remove(id,backup.revision),/another tab/);
  assert.equal(values.get(mixedProjectsKey),raw);
  const latest=a.read()[0];
  await a.remove(id,latest.revision);
  assert.deepEqual(a.read().map(e=>e.id),[other]);
  await assert.rejects(b.save(id,2,doc),/another tab/);
  await a.save(namedId(3),null,latest.project);
  assert.deepEqual(a.read().find(e=>e.id===namedId(3)).project,latest.project);
  assert.equal(values.get(nativeProjectsKey),"native");assert.equal(values.get(nativeDraftKey),"draft");assert.equal(values.get("legacy"),"ordinary");
});
