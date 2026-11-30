import { Circuit } from "tscircuit"
import { CircuitJsonToKicadPcbConverter } from "circuit-json-to-kicad"
import { auditImportedKicadOutlines } from "./imported-kicad-outlines.js"
import { buildMixedAutorouterInput } from "./autorouter-input.js"
import catalog from "../library/catalog.json"
import { part, resolveParts, assertSourceParity } from "../library/parts"
import { jlcpcbFootprintResolver } from "../library/footprints"
import { normalizeFootprint } from "../site/footprint-preview.js"
import { verifyNativePinParity } from "./project-adapter.js"
import { numberedChipProps, verifyNumberedPlacement, auditNumberedPlacementGeometry } from "../library/numbered-chip.js"

type Placement = {name:string,lcsc:string,pcbX:number,pcbY:number,pcbRotation:number,schX:number,schY:number,schRotation:number}
export function NumberedChip({lcsc,...placement}:Placement){
  // An isolated candidate renderer, not used in NativeDesign or fabrication.
  return <chip {...placement} {...numberedChipProps(part(lcsc))}/>
}

export async function probeNumberedChip(lcsc:string){
  const entry=part(lcsc)
  const props=numberedChipProps(entry)
  const pins=Object.keys(props.pinLabels).map(k=>k.slice(3))
  const exact=await jlcpcbFootprintResolver(lcsc)
  const expected=normalizeFootprint(exact.footprintCircuitJson,pins.length,{allowPill:true})
  const reports=[]
  // Two independent layouts exercise translation and orthogonal rotation.
  for(const rotations of [[0,0],[90,180]]){
    const placements=[-8,8].map((x,i)=>({name:"U"+(i+1),lcsc,pcbX:x,pcbY:i?3:-3,pcbRotation:rotations[i],schX:x,schY:0,schRotation:0}))
    const nets=pins.map(n=>"PROBE_"+n)
    const traces=placements.flatMap(p=>pins.map(n=>({from:"."+p.name+" > .pin"+n,to:"net.PROBE_"+n})))
    const circuit=new Circuit({platform:{footprintLibraryMap:{jlcpcb:jlcpcbFootprintResolver}}})
    circuit.add(<board width="60mm" height="40mm" routingDisabled={true}>
      {placements.map(p=><NumberedChip key={p.name} {...p}/>)}
      {nets.map(name=><net key={name} name={name}/>)}
      {traces.map(t=><trace key={t.from} from={t.from} to={t.to}/>)}
    </board>)
    await circuit.renderUntilSettled()
    const json=circuit.getCircuitJson()
    assertSourceParity(json,resolveParts(placements.map(p=>({ref:p.name,lcsc,rotationOffset:null,reviewed:false}))))
    const audit=verifyNativePinParity(json,{placements,traces},catalog)
    const importedPadCenters=placements.reduce((total,p)=>total+verifyNumberedPlacement(json,p,expected),0)
    const geometry=placements.map(p=>auditNumberedPlacementGeometry(json,p,expected))
    const importedPadGeometry={matched:geometry.reduce((n,g)=>n+g.matched,0),expected:importedPadCenters,issues:geometry.flatMap(g=>g.issues),orderReady:false}
    // Serialize a separate unrouted structural probe only. A converter failure
    // or shape mismatch is diagnostic, never manufacture eligibility.
    let serializedPadGeometry
    try{
      const pcb=new CircuitJsonToKicadPcbConverter(json)
      pcb.runUntilFinished()
      serializedPadGeometry=auditImportedKicadOutlines(pcb.getOutputString(),placements,expected)
    }catch(error){
      serializedPadGeometry={matched:0,expected:importedPadCenters,issues:[{ref:"board",reason:"Converter: "+String(error)}],orderReady:false}
    }
    // Exercise the real imported rounded-pad geometry in the routing adapter,
    // but do not invoke a solver or qualify this structural test for manufacture.
    const modelNets=pins.map(pin=>({name:"PROBE_"+pin,pins:placements.map(p=>({ref:p.name,pin}))}))
    const draft={board:{width:60,height:40},components:placements.map(p=>({ref:p.name,lcsc,pcb:{x:p.pcbX,y:p.pcbY,rotation:p.pcbRotation}})),
      nets:modelNets,routes:[{id:"T1",net:modelNets[0].name,from:modelNets[0].pins[0],to:modelNets[0].pins[1],layer:"top",width:.2,waypoints:[]}]}
    const input=buildMixedAutorouterInput(draft,{parts:{[lcsc]:{pads:expected}}},json,
      {expectedPinsByRef:new Map(placements.map(p=>[p.name,pins])),allowPill:true})
    const obstacleProbe={padObstacles:input.obstacles.length-1,automaticNets:input.connections.length,
      ownedPadObstacles:input.obstacles.filter(o=>o.connectedTo.length>0).length,orderReady:false}
    reports.push({rotations,...audit,importedPadCenters,importedPadGeometry,serializedPadGeometry,obstacleProbe})
  }
  return {lcsc,manufacturer:entry.manufacturer,manufacturerPart:entry.manufacturerPart,
    reports,scope:"Numbered structural probe only; no electrical pinout or manufacture approval",orderReady:false}
}
if(import.meta.main){
  const args=process.argv.slice(2)
  if(args.length<1||args.length>2||(args.length===2&&!["--require-geometry","--require-kicad-geometry"].includes(args[1])))
    throw new Error("Usage: bun run scripts/probe-numbered-chip.tsx C-number [--require-geometry|--require-kicad-geometry]")
  const report=await probeNumberedChip(args[0])
  console.log(JSON.stringify(report,null,2))
  // Qualification tooling can require every outline match, without promoting
  // the catalog or altering the manufacturing gate.
  if(args[1]==="--require-geometry"&&report.reports.some(r=>r.importedPadGeometry.matched!==r.importedPadGeometry.expected)){
    console.error("Imported pad outline parity failed; candidate remains reference-only")
    process.exitCode=1
  }
  if(args[1]==="--require-kicad-geometry"&&report.reports.some(r=>
    r.importedPadGeometry.matched!==r.importedPadGeometry.expected||
    r.serializedPadGeometry.matched!==r.serializedPadGeometry.expected||
    r.serializedPadGeometry.issues.length!==0)){
    console.error("Serialized KiCad copper outline parity failed; candidate remains reference-only")
    process.exitCode=1
  }
}
