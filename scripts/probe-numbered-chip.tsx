import { Circuit } from "tscircuit"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { CircuitJsonToKicadPcbConverter, CircuitJsonToKicadProConverter } from "circuit-json-to-kicad"
import { injectManualRoutes, verifyKicadManualSegments } from "./manual-route-export.js"
import { auditImportedKicadOutlines, auditImportedKicadAssemblyLayers, requireCompleteCopperOutline, routedProbeCopper } from "./imported-kicad-outlines.js"
import { buildMixedAutorouterInput } from "./autorouter-input.js"
import { appendCandidate, solveQualifiedMixedCandidates } from "./obstacle-solver.js"
import { routeCopper } from "../site/route-geometry.js"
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

export async function probeNumberedChip(lcsc:string,{route=false,routedExportDir}: {route?:boolean,routedExportDir?:string}={}){
  if(routedExportDir&&!route)throw Error("Routed export requires routing")
  if(routedExportDir)await mkdir(routedExportDir) // refuse stale or existing output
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
    let serializedPadGeometry, serializedAssemblyLayers
    try{
      const pcb=new CircuitJsonToKicadPcbConverter(json)
      pcb.runUntilFinished()
      serializedPadGeometry=auditImportedKicadOutlines(pcb.getOutputString(),placements,expected)
      serializedAssemblyLayers=auditImportedKicadAssemblyLayers(pcb.getOutputString(),json,placements,expected)
    }catch(error){
      serializedPadGeometry={matched:0,expected:importedPadCenters,issues:[{ref:"board",reason:"Converter: "+String(error)}],orderReady:false}
      serializedAssemblyLayers={components:[],issues:[{ref:"board",reason:"Converter: "+String(error)}],centerParityOnly:true,assemblyVerified:false,orderReady:false}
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
    // Separate automatic-only experiment: no hypothetical manual copper.
    // Use the existing validated candidate pipeline and retain the complete
    // result only when every net is solved. This is not a fabrication gate.
    let routingProbe, routedSerialization
    if(route){
      const automaticDraft={...draft,routes:[] as typeof draft.routes}
      const footprints={parts:{[lcsc]:{pads:expected}}}
      const autoInput={...buildMixedAutorouterInput(automaticDraft,footprints,json,
        {expectedPinsByRef:new Map(placements.map(p=>[p.name,pins])),allowPill:true,allowAutomaticOnly:true}),minCopperClearance:.22,experimentalFastPaths:true}
      const before=JSON.stringify({automaticDraft,autoInput})
      const {AutoroutingPipelineSolver}=await import("pcbwb-capacity-autorouter")
      const base={requested:autoInput.connections.length,padObstacles:autoInput.obstacles.length,orderReady:false}
      try{
        const candidates=solveQualifiedMixedCandidates(autoInput,AutoroutingPipelineSolver)
        const routed=candidates.reduce((p,c)=>appendCandidate(p,c),automaticDraft)
        if(routed.routes.length!==base.requested||new Set(routed.routes.map(r=>r.net)).size!==base.requested)
          throw Error("Automatic route coverage mismatch")
        const copper=routed.routes.map(r=>routeCopper(routed,footprints,r))
        routingProbe={...base,accepted:routed.routes.length,segments:copper.reduce((n,c)=>n+c.segments.length,0),
          vias:copper.reduce((n,c)=>n+c.vias.length,0),error:null}
        if(routedExportDir){
          const compiled=injectManualRoutes(json,routed,footprints,new Map(nets.map(n=>[n,n])))
          const pcb=new CircuitJsonToKicadPcbConverter(compiled);pcb.runUntilFinished()
          // Reuse the existing converter net naming convention for manual parity.
          const pcbText=pcb.getOutputString().replace(/(\(net\s+\d+\s+)"([^"]+)"/g,(all,prefix,name)=>nets.includes(name)?prefix+'"/'+name+'"':all)
          const outlines=requireCompleteCopperOutline(auditImportedKicadOutlines(pcbText,placements,expected),"routed numbered probe")
          const blocks=routedProbeCopper(pcbText,routed)
          const parity=verifyKicadManualSegments(pcbText,blocks.segments,compiled,routed,blocks.vias)
          if(parity.routes!==base.requested||parity.segments!==routingProbe.segments||parity.vias!==routingProbe.vias||blocks.pins!==importedPadCenters)throw Error("Routed serialization coverage mismatch")
          const proInput=compiled.map(e=>e.type==="pcb_board"?{...e,min_trace_to_pad_edge_clearance:.22,min_via_pad_diameter:.6,min_via_hole_diameter:.3}:e)
          const pro=new CircuitJsonToKicadProConverter(proInput,{projectName:"board",schematicFilename:"board.kicad_sch",pcbFilename:"board.kicad_pcb"});pro.runUntilFinished()
          const proText=pro.getOutputString(), classes=JSON.parse(proText)?.net_settings?.classes
          if(!Array.isArray(classes)||classes.length!==1||classes[0].name!=="Default"||classes[0].clearance!==.22)throw Error("Unexpected routed probe KiCad clearance")
          const dir=join(routedExportDir,rotations.join("-"));await mkdir(dir)
          routedSerialization={...parity,pins:blocks.pins,outlines,clearanceMm:.22,
            boardSha256:createHash("sha256").update(pcbText,"utf8").digest("hex"),
            assemblyLayers:auditImportedKicadAssemblyLayers(pcbText,compiled,placements,expected),
            expectedViaDrills:copper.flatMap(c=>c.vias.map(({x,y,drill})=>({x,y,drill}))),orderReady:false}
          await writeFile(join(dir,"board.kicad_pcb"),pcbText)
          await writeFile(join(dir,"board.kicad_pro"),proText)
          await writeFile(join(dir,"parity.json"),JSON.stringify(routedSerialization,null,2))
        }
      }catch(error){
        // A genuine route failure is useful diagnostic evidence, not approval.
        // Unexpected programming/geometry errors remain hard failures.
        if(!/^Obstacle router: (solver failed:|solver budget exhausted|copper clearance|board-edge clearance|via copper clearance|via-to-via clearance|via board-edge|both routing orders failed:|routing orders failed:)/.test((error as Error)?.message??""))throw error
        routingProbe={...base,accepted:0,segments:0,vias:0,error:(error as Error).message}
      }
      if(JSON.stringify({automaticDraft,autoInput})!==before)throw Error("Automatic route probe mutated inputs")
    }
    reports.push({rotations,...audit,importedPadCenters,importedPadGeometry,serializedPadGeometry,serializedAssemblyLayers,obstacleProbe,...(routingProbe?{routingProbe}:{}),...(routedSerialization?{routedSerialization}:{})})
  }
  return {lcsc,manufacturer:entry.manufacturer,manufacturerPart:entry.manufacturerPart,
    reports,scope:"Numbered structural probe only; no electrical pinout or manufacture approval",orderReady:false}
}
if(import.meta.main){
  const args=process.argv.slice(2)
  const exportRouted=args[1]==="--export-routed-probe"
  if(args.length<1||(exportRouted?args.length!==3:args.length>2||(args.length===2&&!["--require-geometry","--require-kicad-geometry","--probe-routing","--require-routing"].includes(args[1]))))
    throw new Error("Usage: bun run scripts/probe-numbered-chip.tsx C-number [--require-geometry|--require-kicad-geometry|--probe-routing|--require-routing|--export-routed-probe NEW_DIRECTORY]")
  const report=await probeNumberedChip(args[0],{route:exportRouted||["--probe-routing","--require-routing"].includes(args[1]),routedExportDir:exportRouted?args[2]:undefined})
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
  if(exportRouted&&report.reports.every(r=>r.routedSerialization))await writeFile(join(args[2],"report.json"),JSON.stringify(report,null,2))
  if((args[1]==="--require-routing"||exportRouted)&&report.reports.some(r=>!r.routingProbe||r.routingProbe.accepted!==r.routingProbe.requested||r.routingProbe.error!==null)){
    console.error("Automatic-only routing probe incomplete; candidate remains reference-only")
    process.exitCode=1
  }
}
