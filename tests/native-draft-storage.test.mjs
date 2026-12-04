import test from "node:test";
import assert from "node:assert/strict";
import {createNativeDraftStore,nativeDraftKey} from "../site/native-draft-storage.js";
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
