// Actual KiCad netlist and ERC candidate regression. Never assert ERC approval.
import assert from "node:assert/strict";
import {shapedCatalogBomPreflight,shapedExplicitThtBomPreflight,shapedThtBindingChoices,encodeShapedThtBindings,decodeShapedThtBindings} from "../site/shaped-catalog-bom-preflight.js";
import {registeredRoundThtReference} from "../site/registered-round-tht.js";
import {buildRoundThtReviewBoard} from "../site/round-tht-board.js";
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";
import {functionalShapedFixtures} from "./fixtures/shaped-functional-circuits.mjs";
import {renderShapedSchematic} from "../scripts/shaped-kicad-schematic.js";
import {randomUUID,createHash} from "node:crypto";
import {summarizeErc} from "../scripts/shaped-kicad-erc.mjs";
import {summarizeDrc} from "../scripts/shaped-combined-diagnostic.mjs";
import {exportShapedReview,electricalExportEvidence,explicitThtExportEvidence} from "../scripts/shaped-plated-review-export.mjs";
import {validateShapedCatalogBomEvidence} from "../site/shaped-catalog-bom-preflight.js";
import {parseKicadBoard} from "../scripts/imported-kicad-outlines.js";
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),"utf8"));
const catalog=read("../library/catalog.json");
const cases=functionalShapedFixtures(read("./fixtures/ti-independent-land-patterns.json"),read("./fixtures/uniroyal-independent-land-pattern.json"));
const valid={kicad_version:"10.0.5",sheets:[{path:"/",violations:[]}]};
assert.deepEqual(summarizeErc(valid),{total:0,error:0,warning:0,other:0});
assert.deepEqual(summarizeErc({...valid,sheets:[{path:"/",violations:[{type:"a",severity:"error"},{type:"b",severity:"warning"},{type:"c",severity:"exclusion"}]}]}),{total:3,error:1,warning:1,other:1});
for(const v of [null,{},[],{...valid,sheets:[]},{...valid,sheets:[{}]},{...valid,sheets:[{path:"/",violations:[{}]}]},{...valid,sheets:[{path:"/x",violations:[]}]},{...valid,sheets:[{path:"/",violations:[]},{path:"/2",violations:[]}]},{...valid,kicad_version:""}])assert.throws(()=>summarizeErc(v));
const digest=x=>createHash("sha256").update(x).digest("hex");

// Separate opt-in THT selection sidecar: actual catalog identities, nominal
// registered geometry, no supplier/geometry/assembly approval.
for(const version of [1,2]){
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-tht-binding-"));
  try{
    const doc={format:"pcbwb-detached-round-tht-board",version,components:[
      {ref:"J1",reference:registeredRoundThtReference("C158012")},
      {ref:"J2",reference:registeredRoundThtReference("C144395")},
      {ref:"J3",reference:registeredRoundThtReference("C158012")} ]};
    const raw=JSON.stringify(doc),h=digest(raw),input=join(dir,"design.json"),cat=join(dir,"catalog.json"),file=join(dir,"binding.json");
    writeFileSync(input,raw);writeFileSync(cat,JSON.stringify(catalog));
    const binding={format:"pcbwb-tht-supplier-bindings",version:1,designSha256:h,
      bindings:[{ref:"J1",lcsc:"C158012"},{ref:"J2",lcsc:"C144395"},{ref:"J3",lcsc:"C158012"}]};
    assert.deepEqual(shapedThtBindingChoices(doc,catalog).map(r=>[r.ref,r.choices]),[["J1",["C158012"]],["J2",["C144395"]],["J3",["C158012"]]]);
    const browserRaw=JSON.stringify(doc,null,2),browserBinding=await encodeShapedThtBindings(doc,catalog,binding.bindings);
    assert.deepEqual(browserBinding,{...binding,designSha256:digest(browserRaw)});
    assert.deepEqual(await decodeShapedThtBindings(doc,catalog,JSON.stringify(browserBinding)),binding.bindings);
    const wrongDesign=structuredClone(doc);wrongDesign.components.reverse();
    for(const [model,sidecar] of [[wrongDesign,browserBinding],
      [doc,{...browserBinding,extra:true}],
      [doc,{...browserBinding,bindings:[{...binding.bindings[0],extra:true}]}],
      [doc,{...browserBinding,bindings:[binding.bindings[0],binding.bindings[0]]}],
      [doc,{...browserBinding,bindings:[{ref:"J1",lcsc:"C144395"}]}],
      [doc,{...browserBinding,bindings:[]}]]){
      await assert.rejects(decodeShapedThtBindings(model,catalog,JSON.stringify(sidecar)));
    }
    await assert.rejects(decodeShapedThtBindings(doc,catalog," ".repeat(65537)));
    await assert.rejects(decodeShapedThtBindings(doc,catalog,"{"));
    await assert.rejects(decodeShapedThtBindings(doc,{...catalog,parts:catalog.parts.filter(p=>p.lcsc!=="C158012")},JSON.stringify(browserBinding)));
    assert.equal(shapedExplicitThtBomPreflight(doc,catalog,browserBinding,digest(browserRaw)).matched,3);
    await assert.rejects(encodeShapedThtBindings(doc,catalog,[{ref:"J1",lcsc:"C144395"}]));
    await assert.rejects(encodeShapedThtBindings(doc,catalog,[{ref:"J1",lcsc:"C999999999"}]));
    await assert.rejects(encodeShapedThtBindings(doc,catalog,[]));
    const partial=await encodeShapedThtBindings(doc,catalog,[binding.bindings[0]]);
    assert.equal(shapedExplicitThtBomPreflight(doc,catalog,partial,digest(browserRaw)).matched,1);
    const noPin=structuredClone(doc);noPin.components[0].reference.pads.pop();
    assert.deepEqual(shapedThtBindingChoices(noPin,catalog)[0].choices,[]);
    await assert.rejects(encodeShapedThtBindings(noPin,catalog,[binding.bindings[0]]));
    assert.equal(JSON.stringify(doc),raw);
    const run=b=>shapedExplicitThtBomPreflight(doc,catalog,b,h);
    const exact=Buffer.from(browserRaw),sidecar=Buffer.from(JSON.stringify(browserBinding));
    const explicit=explicitThtExportEvidence(doc,catalog,exact,sidecar);
    assert.deepEqual(explicit,{...shapedExplicitThtBomPreflight(doc,catalog,browserBinding,digest(exact)),
      bindingFileSha256:digest(sidecar),catalogSnapshotSha256:digest(JSON.stringify(catalog))});
    const selectedMap=new Map(browserBinding.bindings.map(b=>[b.ref,b.lcsc]));
    assert.equal(validateShapedCatalogBomEvidence(explicit,doc,digest(exact),explicit.catalogSnapshotSha256,selectedMap).matched,3);
    assert.throws(()=>validateShapedCatalogBomEvidence(explicit,doc,digest(exact),explicit.catalogSnapshotSha256));
    for(const report of [{...explicit,orderReady:true},{...explicit,matched:0},{...explicit,matchedGroups:[]},
      {...explicit,rows:explicit.rows.map((r,i)=>i?r:{...r,declaredLcsc:"C999999"})}]){
      assert.throws(()=>validateShapedCatalogBomEvidence(report,doc,digest(exact),explicit.catalogSnapshotSha256,selectedMap));
    }
    for(const bad of [{...browserBinding,designSha256:"0".repeat(64)},
      {...browserBinding,bindings:[]},{...browserBinding,bindings:[{ref:"J1",lcsc:"C144395"}]},
      {...browserBinding,bindings:[{ref:"J99",lcsc:"C158012"}]},
      {...browserBinding,bindings:[browserBinding.bindings[0],browserBinding.bindings[0]]}]){
      assert.throws(()=>explicitThtExportEvidence(doc,catalog,exact,Buffer.from(JSON.stringify(bad))));
    }
    assert.throws(()=>explicitThtExportEvidence(doc,catalog,Buffer.from(raw),sidecar));
    assert.throws(()=>explicitThtExportEvidence(doc,catalog,exact,Buffer.alloc(65537,32)));
    assert.throws(()=>explicitThtExportEvidence(doc,catalog,exact,Buffer.from([0xff])));
    assert.throws(()=>exportShapedReview(input,join(dir,"blocked"),{thtBindingsPath:file}),/requires assembly/);
    const expected=run(binding);
    assert.equal(expected.matched,3);assert.equal(expected.unresolved,0);
    assert.equal(expected.matchedGroups[0].quantity,2);
    assert.equal(expected.matchedGroups[1].quantity,1);
    assert.equal(expected.orderReady,false);assert.equal(expected.footprintQualified,false);
    assert.equal(shapedCatalogBomPreflight(doc,catalog).matched,0);
    writeFileSync(file,JSON.stringify(binding));
    const report=JSON.parse(execFileSync(process.execPath,["scripts/shaped-catalog-bom-preflight.mjs",input,cat,file],{timeout:30000}));
    assert.deepEqual(report,{...expected,catalogFileSha256:digest(JSON.stringify(catalog)),bindingFileSha256:digest(JSON.stringify(binding))});
    const bad=structuredClone(binding);bad.bindings[0].lcsc="C144395";
    assert.equal(run(bad).rows[0].status,"identity-mismatch");
    bad.bindings[0].lcsc="C999999999";assert.equal(run(bad).rows[0].status,"not-in-snapshot");
    const invalidPins=structuredClone(doc);invalidPins.components[0].reference.pads.pop();
    assert.equal(shapedExplicitThtBomPreflight(invalidPins,catalog,binding,h).rows[0].status,"pin-inventory-mismatch");
    for(const b of [{...binding,designSha256:"0".repeat(64)},{...binding,bindings:[binding.bindings[0],binding.bindings[0]]},
      {...binding,bindings:[{ref:"J99",lcsc:"C158012"}]}]){
      assert.throws(()=>run(b),/Invalid or stale/);
      writeFileSync(file,JSON.stringify(b));
      assert.throws(()=>execFileSync(process.execPath,["scripts/shaped-catalog-bom-preflight.mjs",input,cat,file],{timeout:30000,stdio:"pipe"}),e=>e.status===1&&e.stdout.length===0);
    }
    assert.equal(readFileSync(input,"utf8"),raw);
  }finally{rmSync(dir,{recursive:true,force:true});}
}

for(const {id,doc} of cases){
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-schematic-"));
  try{
    const input=join(dir,"design.json"),cat=join(dir,"catalog.json"),sch=join(dir,"review.kicad_sch"),xml=join(dir,"review.xml"),erc=join(dir,"erc.json");
    const original=JSON.stringify(doc);
    writeFileSync(input,original);writeFileSync(cat,JSON.stringify(catalog));
    // Snapshot identity preflight must not promote synthetic contacts or a
    // catalog match to stock, geometry or assembly approval.
    const preflight=JSON.parse(execFileSync(process.execPath,["scripts/shaped-catalog-bom-preflight.mjs",input,cat],{timeout:30000,maxBuffer:1024*1024}));
    assert.equal(preflight.designSha256,digest(original));
    assert.equal(preflight.catalogFileSha256,digest(JSON.stringify(catalog)));
    assert.equal(preflight.matched,id.startsWith("schmitt")?2:1);
    assert.equal(preflight.unresolved,2);
    assert.equal(preflight.copperLayers,doc.version===2?4:2);
    assert.equal(preflight.matchedGroups.reduce((n,g)=>n+g.quantity,0),preflight.matched);
    assert.equal(preflight.rows.filter(r=>r.status==="explicit-supplier-binding-required").length,2);
    for(const k of ["allSnapshotIdentitiesMatch","supplierAuthenticated","stockVerified","footprintQualified","centroidVerified","rotationQualified","assemblyVerified","orderReady"])assert.equal(preflight[k],false);
    const wrongIdentity=structuredClone(doc);
    wrongIdentity.components[0].reference.manufacturerPart="Unknown";
    assert.equal(shapedCatalogBomPreflight(wrongIdentity,catalog).rows[0].status,"identity-mismatch");
    wrongIdentity.components[0].reference.lcsc="C999999999";
    assert.equal(shapedCatalogBomPreflight(wrongIdentity,catalog).rows[0].status,"not-in-snapshot");
    wrongIdentity.components[0].reference.lcsc="bad";
    assert.equal(shapedCatalogBomPreflight(wrongIdentity,catalog).rows[0].status,"missing-lcsc");
    wrongIdentity.components[1].ref=wrongIdentity.components[0].ref.toLowerCase();
    assert.throws(()=>shapedCatalogBomPreflight(wrongIdentity,catalog),/duplicate design/);
    assert.throws(()=>shapedCatalogBomPreflight(doc,{...catalog,parts:[...catalog.parts,catalog.parts[0]]}),/duplicate catalog/);
    assert.equal(readFileSync(input,"utf8"),original);
    console.log(id+" snapshot BOM identity preflight: "+preflight.matched+"/"+preflight.count+"; no approval");

    const result=renderShapedSchematic(doc,catalog,randomUUID);
    assert.equal(result.coverage.knownPins,id.startsWith("schmitt")?5:8);
    assert.ok(result.coverage.unknownPins>0);assert.equal(result.ercPassed,false);
    assert.equal(JSON.stringify(doc),original);
    const invalid=structuredClone(doc);invalid.nets[0].name="BUS[0..3]";
    assert.throws(()=>renderShapedSchematic(invalid,catalog,randomUUID),/Unsupported/);
    const wrong=structuredClone(doc);wrong.components[0].reference.manufacturerPart="Unknown";
    assert.equal(renderShapedSchematic(wrong,catalog,randomUUID).coverage.knownPins,0);
    const bytes=execFileSync(process.execPath,["scripts/shaped-kicad-schematic.mjs",input,cat],{maxBuffer:4*1024*1024});
    writeFileSync(sch,bytes);
    assert.equal(readFileSync(input,"utf8"),original);
    execFileSync("kicad-cli",["sch","export","netlist","--format","kicadxml","-o",xml,sch],{timeout:60000});
    // Compare all named logical nets, and reject any unexpected multi-pin net.
    // KiCad emits synthetic single-pin names for otherwise open pins.
    const py="import json,sys,xml.etree.ElementTree as E\n"+
      "d=json.load(open(sys.argv[1])); r=E.parse(sys.argv[2]).getroot()\n"+
      "expected={'/'+n['name']:sorted((p['ref'],p['pin']) for p in n['pins']) for n in d['nets']}\n"+
      "actual={n.attrib['name']:sorted((p.attrib['ref'],p.attrib['pin']) for p in n.findall('node')) for n in r.findall('./nets/net')}\n"+
      "assert all(actual.get(k)==v for k,v in expected.items()), (expected,actual)\n"+
      "assert all(len(v)==1 for k,v in actual.items() if k not in expected), actual\n"+
      "openpins={(c['ref'],p['pin']) for c in d['components'] for p in c['reference']['pads']}-{p for v in expected.values() for p in v}\n"+
      "assert all(set(v)<=openpins for k,v in actual.items() if k not in expected), actual\n";
    execFileSync("python3",["-c",py,input,xml],{timeout:60000});
    execFileSync("kicad-cli",["sch","erc","--format","json","--severity-all","-o",erc,sch],{timeout:60000});
    const report=JSON.parse(readFileSync(erc,"utf8"));
    assert.ok(report&&typeof report==="object"&&!Array.isArray(report));
    const bound=JSON.parse(execFileSync(process.execPath,["scripts/shaped-kicad-erc.mjs",input,cat],{maxBuffer:8*1024*1024,timeout:180000}));
    assert.equal(bound.format,"pcbwb-bound-kicad-erc-diagnostic");
    assert.equal(bound.designSha256,digest(original));
    assert.equal(bound.catalogSha256,digest(JSON.stringify(catalog)));
    for(const key of ["schematicSha256","netlistSha256","ercReportSha256"])assert.match(bound[key],/^[0-9a-f]{64}$/);
    assert.deepEqual(bound.coverage,result.coverage);
    assert.equal(bound.netlistParity,true);
    assert.equal(bound.netlist.namedNets,doc.nets.length);
    assert.equal(bound.netlist.connectedPins,doc.nets.reduce((n,x)=>n+x.pins.length,0));
    assert.equal(bound.ercExecuted,true);
    assert.deepEqual(bound.counts,summarizeErc(bound.report));
    assert.equal(bound.ercPassed,false);assert.equal(bound.orderReady,false);
    assert.equal(bound.sourceAuthenticated,false);
    assert.equal(readFileSync(input,"utf8"),original);
    assert.equal(readFileSync(cat,"utf8"),JSON.stringify(catalog));
    writeFileSync(join(dir,"invalid.json"),JSON.stringify(invalid));
    assert.throws(()=>execFileSync(process.execPath,["scripts/shaped-kicad-erc.mjs",join(dir,"invalid.json"),cat],{timeout:60000,stdio:"pipe"}),e=>e.status===1&&e.stdout.length===0);
    // Compare the source against the actual serialized PCB, then independently
    // run KiCad on the schematic. Check complete pad inventory, including open pins.
    const pcb=buildRoundThtReviewBoard(doc,{allowFourLayer:true,allowVias:true,editingOnly:true,
      allowShapedPlated:true,includeShapedReviewBoard:true,includePreview:true,includeRouteIdentity:true});
    const board=pcb.shapedReviewBoard,boardPath=join(dir,"reference.kicad_pcb");
    assert.equal(typeof board,"string");
    const mapped=buildRoundThtReviewBoard(doc,{allowFourLayer:true,allowVias:true,editingOnly:true,
      allowShapedPlated:true,includeShapedReviewBoard:true,includePreview:true,includeRouteIdentity:true,includeShapedObjectIdentities:true});
    assert.equal(mapped.shapedReviewBoard,board); // no changes to actual copper or UUID allocation
    assert.equal(pcb.objectIdentities,undefined);
    const child=(node,key)=>node.filter(e=>Array.isArray(e)&&e[0]===key);
    const idOf=node=>JSON.parse(child(node,"uuid")[0][1]);
    const parsed=parseKicadBoard(board),expected=[];
    for(const fp of child(parsed,"footprint")){
      const ref=JSON.parse(child(fp,"fp_text").find(x=>x[1]==="reference")[2]);
      expected.push({uuid:idOf(fp),kind:"footprint",ref});
      for(const pad of child(fp,"pad"))expected.push({uuid:idOf(pad),kind:"pad",ref,pin:JSON.parse(pad[1])});
    }
    const tracks=child(parsed,"segment");
    assert.equal(tracks.length,pcb.clearanceSegments.length);
    const routeOrdinals=new Map();
    for(const [i,track] of tracks.entries()){
      const routeId=pcb.clearanceSegments[i].routeId,index=routeOrdinals.get(routeId)??0;
      routeOrdinals.set(routeId,index+1);expected.push({uuid:idOf(track),kind:"segment",routeId,index});
    }
    assert.equal(child(parsed,"via").length,0); // current functional fixtures are planar
    assert.deepEqual(mapped.objectIdentities,expected);
    assert.equal(new Set(expected.map(x=>x.uuid)).size,expected.length);
    writeFileSync(boardPath,board);
    const cross=JSON.parse(execFileSync(process.execPath,["scripts/shaped-schematic-pcb.mjs",input,cat,boardPath],{timeout:180000,maxBuffer:8*1024*1024}));
    assert.equal(cross.schematicPcbParity,true);
    assert.equal(cross.boardSha256,digest(board));
    assert.equal(cross.erc.designSha256,digest(original));
    assert.equal(cross.topology.pads,doc.components.reduce((n,c)=>n+c.reference.pads.length,0));
    assert.equal(cross.topology.openPins,cross.topology.pads-bound.netlist.connectedPins);
    assert.equal(cross.topology.namedNets,doc.nets.length);
    assert.equal(cross.orderReady,false);assert.equal(cross.physicalContinuityVerified,false);
    const firstPad=board.indexOf("(pad ");
    assert.ok(firstPad>0);
    const tampered=board.slice(0,firstPad)+board.slice(firstPad).replace(/\(net\s+[1-9]\d*\s+"[^"]+"\)/,"");
    assert.notEqual(tampered,board);
    writeFileSync(boardPath,tampered);
    assert.throws(()=>execFileSync(process.execPath,["scripts/shaped-schematic-pcb.mjs",input,cat,boardPath],{timeout:60000,stdio:"pipe"}),e=>e.status===1&&e.stdout.length===0);
    assert.equal(readFileSync(input,"utf8"),original);
    assert.equal(readFileSync(boardPath,"utf8"),tampered);
    const combined=JSON.parse(execFileSync(process.execPath,["scripts/shaped-combined-diagnostic.mjs",input,cat],{timeout:240000,maxBuffer:12*1024*1024+1024}));
    assert.equal(combined.format,"pcbwb-shaped-combined-diagnostic");
    assert.equal(combined.copperLayers,doc.version===2?4:2);
    assert.equal(combined.schematicPcb.erc.designSha256,digest(original));
    assert.equal(combined.schematicPcb.schematicPcbParity,true);
    assert.equal(combined.drc.executed,true);
    assert.equal(combined.drc.boardSha256,combined.schematicPcb.boardSha256);
    for(const key of ["boardSha256","rulesSha256","reportSha256"])assert.match(combined.drc[key],/^[0-9a-f]{64}$/);
    assert.deepEqual(combined.drc.counts,summarizeDrc(combined.drc.report));
    assert.deepEqual(combined.drc.objectIdentities,mapped.objectIdentities);
    const pcbIds=new Set(mapped.objectIdentities.map(x=>x.uuid));
    const findings=[...combined.drc.report.violations,...combined.drc.report.unconnected_items];
    console.log(id+" actual DRC UUID finding coverage: "+findings.filter(x=>x.items?.some(i=>pcbIds.has(i.uuid))).length+"/"+findings.length);
    for(const key of ["ercPassed","drcPassed","physicalContinuityVerified","manufacturingQualified","orderReady"])assert.equal(combined[key],false);
    assert.equal(readFileSync(input,"utf8"),original);
    assert.equal(readFileSync(cat,"utf8"),JSON.stringify(catalog));
    // One export runs the ERC/netlist diagnostic against the same staged PCB
    // and binds the actual fabrication DRC report, without rerunning DRC.
    const out=join(dir,"electrical-export");
    const exported=exportShapedReview(input,out,{assemblyReference:true,electricalCatalogPath:cat});
    const get=name=>readFileSync(join(out,name));
    const rawEvidence=get("electrical-diagnostic.json"),evidence=JSON.parse(rawEvidence);
    const bom=evidence.catalogBomPreflight;
    const {designSha256:originalDesignHash,catalogFileSha256:originalCatalogHash,...expectedBom}=preflight;
    assert.deepEqual(bom,{...expectedBom,designSha256:digest(get("design.json")),catalogSnapshotSha256:digest(JSON.stringify(catalog))});
    assert.deepEqual(validateShapedCatalogBomEvidence(bom,doc,bom.designSha256,bom.catalogSnapshotSha256),{matched:preflight.matched,unresolved:2});
    for(const change of [b=>b.orderReady=true,b=>b.rows[0].ref="U999",b=>b.matched++,
      b=>b.matchedGroups[0].quantity++,b=>b.catalogSnapshotSha256="0".repeat(64)]){
      const bad=structuredClone(bom);change(bad);
      assert.throws(()=>validateShapedCatalogBomEvidence(bad,doc,bom.designSha256,bom.catalogSnapshotSha256),/Invalid catalog BOM evidence/);
    }
    assert.equal(exported.electricalDiagnostic.singleExportExecution,true);
    assert.equal(exported.electricalDiagnostic.catalogFileSha256,digest(readFileSync(cat)));
    // Package the exact real KiCad output and reject tampered evidence even
    // if its outer manifest file record is recomputed.
    const deliveryTest=`import hashlib,io,json,sys,zipfile
from pathlib import Path
from scripts.hosted_shaped_review import package_shaped_review
d=Path(sys.argv[1]); doc=json.loads((d/"design.json").read_bytes())
h=sys.argv[2]; p=d/"electrical-diagnostic.json"; m=d/"review-manifest.json"
original=p.read_bytes(); manifest=m.read_bytes()
def package(key):
    return package_shaped_review(d,doc,32*1024*1024,assembly_reference=True,electrical_catalog_sha256=key)
with zipfile.ZipFile(io.BytesIO(package(h))) as z:
    assert z.read(p.name)==original
    assert z.read("reference.kicad_pcb")== (d/"reference.kicad_pcb").read_bytes()
for key in (None,"0"*64):
    try: package(key)
    except ValueError: pass
    else: raise AssertionError("Unexpected electrical export admission")
try:
    for key in ("board", "bom-approval", "bom-count", "bom-row", "bom-catalog", "bom-group"):
        e=json.loads(original)
        if key=="board": e["boardSha256"]="0"*64
        if key=="bom-approval": e["catalogBomPreflight"]["orderReady"]=True
        if key=="bom-count": e["catalogBomPreflight"]["matched"]+=1
        if key=="bom-row": e["catalogBomPreflight"]["rows"][0]["ref"]="U999"
        if key=="bom-catalog": e["catalogBomPreflight"]["catalogSnapshotSha256"]="0"*64
        if key=="bom-group": e["catalogBomPreflight"]["matchedGroups"][0]["quantity"]+=1
        raw=json.dumps(e).encode(); p.write_bytes(raw)
        data=json.loads(manifest); data["files"][p.name]={"bytes":len(raw),"sha256":hashlib.sha256(raw).hexdigest()}
        m.write_text(json.dumps(data))
        try: package(h)
        except ValueError: pass
        else: raise AssertionError("Tampered electrical evidence admitted: "+key)
finally:
    p.write_bytes(original); m.write_bytes(manifest)
`;
    execFileSync("python3",["-c",deliveryTest,out,exported.electricalDiagnostic.catalogFileSha256],{timeout:60000});
    assert.equal(exported.files["electrical-diagnostic.json"].sha256,digest(rawEvidence));
    assert.equal(evidence.singleExportExecution,true);
    assert.equal(evidence.copperLayers,doc.version===2?4:2);
    assert.equal(evidence.designSha256,digest(get("design.json")));
    assert.equal(evidence.boardSha256,digest(get("reference.kicad_pcb")));
    assert.equal(evidence.rulesSha256,digest(get("reference.kicad_dru")));
    assert.equal(evidence.drcReportSha256,digest(get("drc.json")));
    assert.deepEqual(evidence.drcCounts,summarizeDrc(JSON.parse(get("drc.json"))));
    assert.equal(evidence.schematicPcb.boardSha256,evidence.boardSha256);
    assert.equal(evidence.schematicPcb.schematicPcbParity,true);
    assert.equal(evidence.schematicPcb.erc.designSha256,digest(original));
    assert.equal(evidence.schematicPcb.erc.catalogSha256,digest(JSON.stringify(catalog)));
    for(const key of ["ercPassed","manufacturingQualified","orderReady"])assert.equal(evidence[key],false);
    assert.equal(exported.orderReady,false);
    const sourceFiles=Object.fromEntries(["design.json","reference.kicad_pcb","reference.kicad_dru"].map(n=>[n,get(n)]));
    assert.deepEqual(electricalExportEvidence(doc,catalog,sourceFiles,get("drc.json"),evidence.schematicPcb),evidence);
    assert.throws(()=>electricalExportEvidence(doc,catalog,{...sourceFiles,"reference.kicad_pcb":Buffer.from("changed")},get("drc.json"),evidence.schematicPcb),/identity mismatch/);
    assert.throws(()=>electricalExportEvidence(doc,{},sourceFiles,get("drc.json"),evidence.schematicPcb),/identity mismatch/);
    assert.equal(readFileSync(input,"utf8"),original);
    console.log(id+" single export electrical/fabrication evidence bound to exact files");
    // A separate opt-in export uses a real registered nominal connector
    // alongside the existing synthetic shaped contacts. The extra connector
    // is an unconnected test placement, not a supplier-qualified footprint.
    if(id.startsWith("schmitt")){
      const candidate=structuredClone(doc);
      // Rotate the added test connector with the functional four-layer fixture.
      // Keeping (0,12) in the rotated board places its pads next to J2.
      const placement=doc.version===2?{x:-12,y:0,rotation:90}:{x:0,y:12,rotation:0};
      candidate.components.push({ref:"J3",reference:registeredRoundThtReference("C158012"),pcb:placement});
      if(doc.version===2){
        const collision=structuredClone(candidate);
        collision.components.at(-1).pcb={x:0,y:12,rotation:0};
        const collisionInput=join(dir,"colliding-bound-design.json"),collisionBinding=join(dir,"colliding-bound-sidecar.json"),collisionOut=join(dir,"colliding-bound-export");
        const selection=await encodeShapedThtBindings(collision,catalog,[{ref:"J3",lcsc:"C158012"}]);
        writeFileSync(collisionInput,JSON.stringify(collision,null,2));
        writeFileSync(collisionBinding,JSON.stringify(selection,null,2));
        assert.throws(()=>exportShapedReview(collisionInput,collisionOut,{assemblyReference:true,electricalCatalogPath:cat,thtBindingsPath:collisionBinding}),/Independent DRC rejected mixed review/);
        assert.equal(existsSync(collisionOut),false);
      }
      const candidateRaw=JSON.stringify(candidate,null,2),candidatePath=join(dir,"bound-design.json"),bindingPath=join(dir,"bound-sidecar.json"),boundOut=join(dir,"bound-export");
      const selected=await encodeShapedThtBindings(candidate,catalog,[{ref:"J3",lcsc:"C158012"}]);
      const selectedRaw=JSON.stringify(selected,null,2);
      writeFileSync(candidatePath,candidateRaw);
      writeFileSync(bindingPath,JSON.stringify({...selected,designSha256:"0".repeat(64)}));
      assert.throws(()=>exportShapedReview(candidatePath,boundOut,{assemblyReference:true,electricalCatalogPath:cat,thtBindingsPath:bindingPath}),/stale/);
      writeFileSync(bindingPath,selectedRaw);
      const bound=JSON.parse(execFileSync(process.execPath,["scripts/shaped-plated-review-export.mjs",candidatePath,boundOut,
        "--assembly-reference","--electrical-catalog",cat,"--tht-bindings",bindingPath],{timeout:240000,maxBuffer:4*1024*1024}));
      const boundGet=name=>readFileSync(join(boundOut,name));
      assert.equal(boundGet("design.json").toString("utf8"),candidateRaw);
      assert.equal(boundGet("tht-supplier-bindings.json").toString("utf8"),selectedRaw);
      const rawReport=boundGet("tht-bom-evidence.json"),boundReport=JSON.parse(rawReport);
      assert.deepEqual(boundReport,explicitThtExportEvidence(candidate,catalog,Buffer.from(candidateRaw),Buffer.from(selectedRaw)));
      assert.equal(boundReport.rows.find(r=>r.ref==="J3").status,"snapshot-match");
      assert.equal(boundReport.unresolved,2);
      for(const name of ["design.json","tht-supplier-bindings.json","tht-bom-evidence.json"])
        assert.equal(bound.files[name].sha256,digest(boundGet(name)));
      assert.equal(bound.explicitThtBomEvidence.orderReady,false);
      assert.equal(bound.orderReady,false);
      assert.equal(JSON.parse(boundGet("electrical-diagnostic.json")).designSha256,digest(candidateRaw));
      assert.equal(readFileSync(candidatePath,"utf8"),candidateRaw);
      assert.equal(readFileSync(bindingPath,"utf8"),selectedRaw);
      // A detached sidecar export must not be accepted by the existing hosted scope.
      execFileSync("python3",["-c",`import json,sys
from pathlib import Path
from scripts.hosted_shaped_review import package_shaped_review
d=Path(sys.argv[1]); doc=json.loads((d/"design.json").read_bytes())
try: package_shaped_review(d,doc,32*1024*1024,assembly_reference=True,electrical_catalog_sha256=sys.argv[2])
except ValueError: pass
else: raise AssertionError("Detached sidecar admitted by legacy hosted scope")
import hashlib,io,zipfile
design=(d/"design.json").read_bytes()
sidecar=(d/"tht-supplier-bindings.json").read_bytes()
def deliver(a=design,b=sidecar):
    return package_shaped_review(d,doc,32*1024*1024,assembly_reference=True,
        electrical_catalog_sha256=sys.argv[2],explicit_tht_inputs=(a,b))
with zipfile.ZipFile(io.BytesIO(deliver())) as z:
    assert z.read("design.json")==design and z.read("tht-supplier-bindings.json")==sidecar
    assert z.read("tht-bom-evidence.json")== (d/"tht-bom-evidence.json").read_bytes()
def reject(fn):
    try: fn()
    except ValueError: pass
    else: raise AssertionError("Invalid explicit THT delivery accepted")
reject(lambda: deliver(design+b" "))
reject(lambda: deliver(design,sidecar+b" "))
p=d/"tht-bom-evidence.json"; m=d/"review-manifest.json"
original=p.read_bytes(); manifest=m.read_bytes()
for field,value in (("orderReady",True),("bindingCount",0),("bindingFileSha256","0"*64),
                    ("matched",0),("catalogSnapshotSha256","0"*64)):
    try:
        report=json.loads(original); report[field]=value
        raw=json.dumps(report).encode(); p.write_bytes(raw)
        meta=json.loads(manifest); meta["files"][p.name]={"bytes":len(raw),"sha256":hashlib.sha256(raw).hexdigest()}
        m.write_text(json.dumps(meta))
        reject(deliver)
    finally:
        p.write_bytes(original); m.write_bytes(manifest)
`,boundOut,bound.electricalDiagnostic.catalogFileSha256],{timeout:60000});
      console.log(id+" detached explicit THT sidecar evidence verified");
    }
    if(id===cases[0].id){
      const unrouted=structuredClone(doc);unrouted.routes=[];
      const draft=join(dir,"unrouted.json");writeFileSync(draft,JSON.stringify(unrouted));
      const report=JSON.parse(execFileSync(process.execPath,["scripts/shaped-combined-diagnostic.mjs",draft,cat],{timeout:240000,maxBuffer:12*1024*1024+1024}));
      assert.ok(report.draftRatlines>0);
      assert.ok(report.drc.counts.unconnected>0||report.drc.counts.error>0);
      assert.equal(report.orderReady,false);
      assert.equal(readFileSync(draft,"utf8"),JSON.stringify(unrouted));
      assert.throws(()=>execFileSync(process.execPath,["scripts/shaped-combined-diagnostic.mjs",join(dir,"invalid.json"),cat],{timeout:60000,stdio:"pipe"}),e=>e.status===1&&e.stdout.length===0);
    }
    console.log(id+" independent schematic netlist parity and bound diagnostic ERC executed; counts="+JSON.stringify(bound.counts)+"; no approval");
  }finally{rmSync(dir,{recursive:true,force:true});}
}
