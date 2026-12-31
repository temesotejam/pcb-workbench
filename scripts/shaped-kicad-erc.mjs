// Run independent KiCad diagnostics from a detached design snapshot.
// Success means the diagnostic ran and logical connectivity matched, not ERC approval.
// https://docs.kicad.org/10.0/en/cli/cli.html
import {createHash,randomUUID} from "node:crypto";
import {mkdtempSync,writeFileSync,readFileSync,statSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {renderShapedSchematic} from "./shaped-kicad-schematic.js";

const digest=value=>createHash("sha256").update(value).digest("hex");
export function summarizeErc(report){
  if(!report||typeof report.kicad_version!=="string"||!report.kicad_version||
    !Array.isArray(report.sheets)||report.sheets.length!==1||
    report.sheets[0]?.path!=="/"||!Array.isArray(report.sheets[0].violations))
    throw Error("Unsupported KiCad ERC report shape");
  const violations=report.sheets[0].violations;
  const counts={error:0,warning:0,other:0};
  for(const v of violations){
    if(!v||typeof v.type!=="string"||typeof v.severity!=="string")throw Error("Invalid ERC violation");
    counts[v.severity==="error"?"error":v.severity==="warning"?"warning":"other"]++;
  }
  return {total:violations.length,...counts};
}

// Use the independent XML export, not the serializer's own internal connectivity.
// Reject missing/extra named nets, duplicate nets, duplicate pins and unexpected connections.
const parity=String.raw`import json,sys,xml.etree.ElementTree as E
d=json.load(open(sys.argv[1],encoding='utf-8'))
r=E.parse(sys.argv[2]).getroot()
expected={'/'+n['name']:sorted((p['ref'],p['pin']) for p in n['pins']) for n in d['nets']}
actual={}
seen=set()
for n in r.findall('./nets/net'):
    k=n.attrib['name']
    v=sorted((p.attrib['ref'],p.attrib['pin']) for p in n.findall('node'))
    if k in actual or not v or len(set(v))!=len(v) or seen.intersection(v):
        raise ValueError('Duplicate or empty exported net/pin')
    actual[k]=v
    seen.update(v)
if any(actual.get(k)!=v for k,v in expected.items()):
    raise ValueError('Named net mismatch')
openpins={(c['ref'],p['pin']) for c in d['components'] for p in c['reference']['pads']}-{p for v in expected.values() for p in v}
if any(len(v)!=1 or not set(v)<=openpins for k,v in actual.items() if k not in expected):
    raise ValueError('Unexpected exported connection')
print(json.dumps({'namedNets':len(expected),'connectedPins':sum(map(len,expected.values()))}))
`;
export function runBoundErc(doc,catalog){
  const design=JSON.stringify(doc),parts=JSON.stringify(catalog);
  const {text,coverage,objectIdentities}=renderShapedSchematic(doc,catalog,randomUUID);
  if(Buffer.byteLength(text)>LIMIT)throw Error("Schematic exceeds 4 MiB");
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-bound-erc-"));
  const run=(cmd,args)=>execFileSync(cmd,args,{cwd:dir,timeout:60000,maxBuffer:LIMIT,env:{...process.env,QT_QPA_PLATFORM:"offscreen"}});
  try{
    writeFileSync(join(dir,"design.json"),design);
    writeFileSync(join(dir,"review.kicad_sch"),text);
    run("kicad-cli",["sch","export","netlist","--format","kicadxml","-o","review.xml","review.kicad_sch"]);
    if(statSync(join(dir,"review.xml")).size>LIMIT)throw Error("Netlist exceeds 4 MiB");
    const netlist=JSON.parse(run("python3",["-I","-c",parity,"design.json","review.xml"]));
    run("kicad-cli",["sch","erc","--format","json","--severity-all","-o","erc.json","review.kicad_sch"]);
    if(statSync(join(dir,"erc.json")).size>LIMIT)throw Error("ERC report exceeds 4 MiB");
    const raw=readFileSync(join(dir,"erc.json"));
    if(raw.length>LIMIT)throw Error("ERC report exceeds 4 MiB");
    const report=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)),counts=summarizeErc(report);
    if(digest(readFileSync(join(dir,"review.kicad_sch")))!==digest(text))throw Error("Schematic changed during ERC");
    return {format:"pcbwb-bound-kicad-erc-diagnostic",version:1,
      digestEncoding:"UTF-8 JSON.stringify of parsed inputs; generated output bytes",
      designSha256:digest(design),catalogSha256:digest(parts),schematicSha256:digest(text),
      netlistSha256:digest(readFileSync(join(dir,"review.xml"))),ercReportSha256:digest(raw),
      coverage,objectIdentities,netlistParity:true,netlist,ercExecuted:true,counts,report,
      sourceAuthenticated:false,ercPassed:false,orderReady:false};
  }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  try{
    const args=process.argv.slice(2);
    if(args.length!==2)throw Error("Usage: node scripts/shaped-kicad-erc.mjs DESIGN.json CATALOG.json");
    process.stdout.write(JSON.stringify(runBoundErc(readJson(args[0]),readJson(args[1])))+"\n");
  }catch(e){console.error("KiCad diagnostic rejected: "+e.message);process.exitCode=1;}
}
