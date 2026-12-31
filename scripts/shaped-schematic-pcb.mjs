// Read-only independent schematic/serialized bare PCB diagnostic.
import {openSync,closeSync,fstatSync,readSync,constants} from "node:fs";
import {createHash} from "node:crypto";
import {readJson,LIMIT} from "./workspace-json.mjs";
import {serializedTopologyModel} from "../library/shaped-serialized-topology.js";
import {comparePadNetModels} from "./shaped-pad-net-parity.js";
import {runBoundErc} from "./shaped-kicad-erc.mjs";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
function readBoard(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NONBLOCK);
  try{
    const stat=fstatSync(fd);
    if(!stat.isFile()||!stat.size||stat.size>LIMIT)throw Error("Expected regular PCB file of at most 4 MiB");
    const buffer=Buffer.alloc(LIMIT+1);let size=0;
    while(size<buffer.length){
      const n=readSync(fd,buffer,size,buffer.length-size,null);
      if(!n)break;size+=n;
    }
    if(size!==stat.size||size>LIMIT)throw Error("PCB size changed or exceeds limit");
    return buffer.subarray(0,size);
  }finally{closeSync(fd);}
}
export function compareShapedSchematicPcb(doc,catalog,boardBytes){
  if(!Buffer.isBuffer(boardBytes)||!boardBytes.length||boardBytes.length>LIMIT)throw Error("Invalid PCB bytes");
  const board=new TextDecoder("utf-8",{fatal:true}).decode(boardBytes);
  const topology=comparePadNetModels(doc,serializedTopologyModel(board,doc.version));
  const erc=runBoundErc(doc,catalog);
  if(erc.netlist.namedNets!==topology.namedNets||erc.netlist.connectedPins!==topology.connectedPins)
    throw Error("Independent schematic/PCB count mismatch");
  return {format:"pcbwb-schematic-pcb-diagnostic",version:1,
    boardSha256:createHash("sha256").update(boardBytes).digest("hex"),
    topology,schematicPcbParity:true,erc,
    scope:"exact named nets and numbered pad inventory of bare shaped review PCB",
    physicalContinuityVerified:false,boardAuthenticated:false,ercPassed:false,orderReady:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)try{
  if(process.argv.length!==5)throw Error("Usage: node scripts/shaped-schematic-pcb.mjs DESIGN.json CATALOG.json BOARD.kicad_pcb");
  const result=compareShapedSchematicPcb(readJson(process.argv[2]),readJson(process.argv[3]),readBoard(process.argv[4]));
  process.stdout.write(JSON.stringify(result)+"\n");
}catch(e){console.error("Schematic/PCB diagnostic rejected: "+e.message);process.exitCode=1;}
