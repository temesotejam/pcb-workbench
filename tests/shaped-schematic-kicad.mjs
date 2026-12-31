// Actual KiCad netlist and ERC candidate regression. Never assert ERC approval.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";
import {functionalShapedFixtures} from "./fixtures/shaped-functional-circuits.mjs";
import {renderShapedSchematic} from "../scripts/shaped-kicad-schematic.js";
import {randomUUID} from "node:crypto";
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),"utf8"));
const catalog=read("../library/catalog.json");
const cases=functionalShapedFixtures(read("./fixtures/ti-independent-land-patterns.json"),read("./fixtures/uniroyal-independent-land-pattern.json"));
for(const {id,doc} of cases){
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-schematic-"));
  try{
    const input=join(dir,"design.json"),cat=join(dir,"catalog.json"),sch=join(dir,"review.kicad_sch"),xml=join(dir,"review.xml"),erc=join(dir,"erc.json");
    const original=JSON.stringify(doc);
    writeFileSync(input,original);writeFileSync(cat,JSON.stringify(catalog));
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
    console.log(id+" independent schematic netlist parity and diagnostic ERC executed; no approval");
  }finally{rmSync(dir,{recursive:true,force:true});}
}
