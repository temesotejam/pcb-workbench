import { Circuit } from "tscircuit"
import { repairAutoVias } from "./auto-via-repair.js"
import { auditAutomaticViaParity } from "./automatic-via-parity.js"
import { CircuitJsonToKicadSchConverter, CircuitJsonToKicadPcbConverter, CircuitJsonToKicadProConverter } from "circuit-json-to-kicad"
import { convertCircuitJsonToSchematicSvg, convertCircuitJsonToPcbSvg } from "circuit-to-svg"
import { cp, mkdir, readdir, readFile, writeFile, rm } from "node:fs/promises"
import { resolve } from "node:path"
import { resolveParts, assertSourceParity } from "../library/parts"
import { jlcpcbFootprintResolver } from "../library/footprints"
import { buildProjectInput, projectToCircuitPlan, planMetadata, neutralEnginePlan, restoreEngineNetNames, nativeRoutingPolicy, verifyNativePinParity } from "./project-adapter.js"
import { NativeDesign } from "./native-design"
import catalog from "../library/catalog.json"
import { normalizeFootprint } from "../site/footprint-preview.js"
import { roundThtObservation } from "../site/round-tht-observation.js"
import { qualifiedWorkspaceProject } from "./qualified-workspace.js"
import { readJson } from "./workspace-json.mjs"
import { designPartSpec } from "../site/project-model.js"
import { auditNumberedPlacementGeometry } from "../library/numbered-chip.js"
import { auditImportedKicadOutlines, requireCompleteCopperOutline } from "./imported-kicad-outlines.js"
import { qualifiedManualDraftPart } from "../site/pin-functions.js"
import { scopedFootprintPlacements, qualifiedFootprintId, relativeQualifiedPadAngles, auditQualifiedKicadPads, snapTargetForWireEndpoint, setQualifiedValue, verifyQualifiedRoutingProfile, qualifiedFabricationRuleInput, verifyQualifiedFabricationRule, qualifiedMixedClearance } from "./qualified-kicad.js"
import { injectManualRoutes, verifyKicadManualSegments } from "./manual-route-export.js"
import { splitManualProject, prepareMixedRouting, mixedManualSegmentBlocks } from "./mixed-route-export.js"
import { buildMixedAutorouterInput } from "./autorouter-input.js"
import { appendCandidate, solveTopCandidates, solveTwoLayerCandidates, solveQualifiedMixedCandidates } from "./obstacle-solver.js"

type SExprBlock = { start:number; end:number; text:string }
function sexprBlocks(source:string, token:string):SExprBlock[] {
  const blocks:SExprBlock[]=[]
  let cursor=0
  while(true){
    const start=source.indexOf(token,cursor)
    if(start<0)break
    let depth=0,inString=false,escaped=false,end=-1
    for(let i=start;i<source.length;i++){
      const c=source[i]
      if(inString){
        if(escaped)escaped=false
        else if(c==="\\")escaped=true
        else if(c==='"')inString=false
        continue
      }
      if(c==='"'){inString=true;continue}
      if(c==="(")depth++
      else if(c===")"){depth--;if(depth===0){end=i+1;break}}
    }
    if(end<0)throw new Error("Unbalanced KiCad S-expression starting at "+start)
    blocks.push({start,end,text:source.slice(start,end)})
    cursor=end
  }
  return blocks
}
function replaceSexprBlocks(source:string,token:string,transform:(block:string)=>string):string{
  for(const b of sexprBlocks(source,token).reverse())source=source.slice(0,b.start)+transform(b.text)+source.slice(b.end)
  return source
}
function quoteKicad(s:string){return s.replace(/\\/g,"\\\\").replace(/"/g,'\\"')}
function snapLabelsAndWiresToSymbolPins(source:string){
  const pinBySymbolUnit=new Map<string,{x:number,y:number}[]>()
  for(const libBlock of sexprBlocks(source,"(lib_symbols")){
    for(const root of sexprBlocks(libBlock.text,"(symbol")){
      const libId=root.text.match(/^\(symbol\s+"([^"]+)"/)?.[1]
      if(!libId)continue
      const nestedStart=root.text.indexOf("\n")+1
      for(const child of sexprBlocks(root.text.slice(nestedStart),"(symbol")){
        const childName=child.text.match(/^\(symbol\s+"([^"]+)"/)?.[1]
        const suffix=childName?.match(/_(\d+)_(\d+)$/)
        if(!suffix)continue
        const unit=Number(suffix[1])
        for(const pin of sexprBlocks(child.text,"(pin ")){
          const at=pin.text.match(/\(at\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\)/)
          if(!at)continue
          const key=libId+"|"+unit
          if(!pinBySymbolUnit.has(key))pinBySymbolUnit.set(key,[])
          pinBySymbolUnit.get(key)!.push({x:Number(at[1]),y:Number(at[2])})
        }
      }
    }
  }
  const labels=sexprBlocks(source,"(label").flatMap(block=>{
    const at=block.text.match(/^\(label\s+"([^"]+)"[\s\S]*?\(at\s+(-?[\d.]+)\s+(-?[\d.]+)/)
    return at?[{name:at[1],x:Number(at[2]),y:Number(at[3])}]:[]
  })
  const wires=sexprBlocks(source,"(wire").flatMap(block=>{
    const pts=[...block.text.matchAll(/\(xy\s+(-?[\d.]+)\s+(-?[\d.]+)\)/g)]
    return pts.length===2?[{a:{x:Number(pts[0][1]),y:Number(pts[0][2])},b:{x:Number(pts[1][1]),y:Number(pts[1][2])}}]:[]
  })
  const replacements=new Map<string,{pin:{x:number,y:number},label:{x:number,y:number}}>()
  const moveDetails:{name:string,from:{x:number,y:number},pin:{x:number,y:number},to:{x:number,y:number},connectedWireCount:number}[]=[]
  for(const instance of sexprBlocks(source,"(symbol")){
    const libId=instance.text.match(/\(lib_id\s+"([^"]+)"/)?.[1]
    if(!libId)continue
    const at=instance.text.match(/\(at\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/)
    const unit=Number(instance.text.match(/\(unit\s+(\d+)\)/)?.[1]??0)
    if(!at)continue
    const originX=Number(at[1]),originY=Number(at[2]),angle=Number(at[3])*Math.PI/180
    for(const pin of pinBySymbolUnit.get(libId+"|"+unit)??[]){
      const x=originX+pin.x*Math.cos(angle)-pin.y*Math.sin(angle)
      const y=originY-(pin.x*Math.sin(angle)+pin.y*Math.cos(angle))
      const candidates=labels.filter(label=>{
        const dx=Math.abs(label.x-x),dy=Math.abs(label.y-y)
        return (dx<=2.55&&dy<=0.01)||(dy<=2.55&&dx<=0.01)
      })
      if(candidates.length!==1)continue
      const old=candidates[0],key=old.x.toFixed(5)+","+old.y.toFixed(5)
      const prior=replacements.get(key)
      if(prior&&(Math.abs(prior.pin.x-x)>0.01||Math.abs(prior.pin.y-y)>0.01))continue
      const connected=wires.filter(w=>(
        Math.abs(w.a.x-x)<=0.01&&Math.abs(w.a.y-y)<=0.01
      )||(
        Math.abs(w.b.x-x)<=0.01&&Math.abs(w.b.y-y)<=0.01
      ))
      let labelTarget={x,y}
      if(connected.length===1){
        const w=connected[0]
        labelTarget=Math.abs(w.a.x-x)<=0.01&&Math.abs(w.a.y-y)<=0.01?w.b:w.a
      }
      replacements.set(key,{pin:{x,y},label:labelTarget})
      moveDetails.push({name:old.name,from:{x:old.x,y:old.y},pin:{x,y},to:labelTarget,connectedWireCount:connected.length})
    }
  }
  if(!replacements.size)return {content:source,snapped:0}
  const format=(v:number)=>Number(v.toFixed(6)).toString()
  let content=replaceSexprBlocks(source,"(label",block=>block.replace(/\(at\s+(-?[\d.]+)\s+(-?[\d.]+)/,(all,x,y)=>{
    const target=replacements.get(Number(x).toFixed(5)+","+Number(y).toFixed(5))?.label
    return target?"(at "+format(target.x)+" "+format(target.y):all
  }))
  content=replaceSexprBlocks(content,"(wire",block=>block.replace(/\(xy\s+(-?[\d.]+)\s+(-?[\d.]+)\)/g,(all,x,y)=>{
    const target=replacements.get(Number(x).toFixed(5)+","+Number(y).toFixed(5))?.pin
    return target?"(xy "+format(target.x)+" "+format(target.y)+")":all
  }))
  return {content,snapped:replacements.size,moves:moveDetails}
}

function snapWireEndsToLabels(source:string,names:Set<string>,protectedPoints:{x:number,y:number}[]=[]){
  const labels=sexprBlocks(source,"(label").flatMap(b=>{
    const name=b.text.match(/^\(label\s+"([^"]+)"/)?.[1],at=b.text.match(/\(at\s+(-?[\d.]+)\s+(-?[\d.]+)/)
    return name&&names.has(name)&&at?[{name,x:Number(at[1]),y:Number(at[2])}]:[]
  })
  let snapped=0
  const content=replaceSexprBlocks(source,"(wire",block=>{
    const points=[...block.matchAll(/\(xy\s+(-?[\d.]+)\s+(-?[\d.]+)\)/g)]
    let updated=block
    for(const p of points){
      const x=Number(p[1]),y=Number(p[2])
      const target=snapTargetForWireEndpoint({x,y},labels,protectedPoints)
      if(target){updated=updated.replace(p[0],"(xy "+target.x+" "+target.y+")");snapped++}
    }
    return updated
  })
  return {content,snapped}
}
function prepareKicadParity(schematicFiles:{filename:string,content:string}[],pcbText:string,netNames:string[],qualifiedPlacements:{name:string,lcsc:string,pcbRotation:number}[]=[],qualifiedChips:string[]=[]){
  const qualifiedByRef=new Map(qualifiedPlacements.map(p=>[p.name,p]))
  const chipRefs=new Set(qualifiedChips)
  const qualifiedValues=new Map(qualifiedPlacements.filter(p=>chipRefs.has(p.name)).map(p=>{
    const value=catalog.parts.find(e=>e.lcsc===p.lcsc)?.manufacturerPart
    if(!value)throw new Error("Missing qualified catalog manufacturer part: "+p.lcsc)
    return [p.name,value]
  }))
  // Keep each experimental instance in a separate, exact local library entry.
  // Do not weaken the shared-ID geometry conflict check for existing parts.
  pcbText=replaceSexprBlocks(pcbText,"(footprint",block=>{
    const ref=block.match(/\(property "Reference" "([^"]+)"/)?.[1],p=ref?qualifiedByRef.get(ref):undefined
    if(!p)return block
    const renamed=block.replace(/^\(footprint\s+"[^"]+"/,'(footprint "'+qualifiedFootprintId(p)+'"')
    return chipRefs.has(p.name)?setQualifiedValue(renamed,qualifiedValues.get(p.name)):renamed
  })
  const footprintByRef=new Map<string,string>(),descriptionByRef=new Map<string,string>(),footprintLibraryFiles=new Map<string,string>(),symbolIdMap=new Map<string,string>(),symbolLibraryFiles=new Map<string,string>()
  for(const block of sexprBlocks(pcbText,"(footprint")){
    const fullName=block.text.match(/^\(footprint\s+"([^"]+)"/)?.[1],ref=block.text.match(/\(property "Reference" "([^"]+)"/)?.[1]
    if(!fullName||!ref)continue
    footprintByRef.set(ref,fullName)
    const split=fullName.indexOf(":")
    if(split<1)throw new Error("KiCad footprint ID must include a library: "+fullName)
    const lib=fullName.slice(0,split),item=fullName.slice(split+1)
    let snapshot=block.text.replace(/^\(footprint\s+"[^"]+"/,'(footprint "'+quoteKicad(item)+'" (version 20250114) (generator "pcbnew")')
    snapshot=snapshot.replace(/(\n\s*)\(at [^\n]*\)/,"$1(at 0 0 0)")
    snapshot=snapshot.replace(/\(uuid\s+[^)]+\)/g,"")
    snapshot=snapshot.replace(/\(net\s+\d+\s+"[^"]+"\)/g,"")
    snapshot=snapshot.replace(/\(property "Reference" "[^"]*"/,'(property "Reference" "REF**"')
    snapshot=snapshot.replace(/\(property "Value" "[^"]*"/,'(property "Value" "'+quoteKicad(item)+'"')
    snapshot=snapshot.replace(/\(property "Supplier Part Number" "[^"]*"/g,'(property "Supplier Part Number" ""')
    snapshot=replaceSexprBlocks(snapshot,"(model",()=> "")
    const qualified=qualifiedByRef.get(ref)
    if(qualified)snapshot=relativeQualifiedPadAngles(snapshot,qualified.pcbRotation)
    const key=lib+"/"+item,prior=footprintLibraryFiles.get(key)
    if(prior&&prior!==snapshot)throw new Error("Same KiCad footprint ID has different geometry: "+key)
    footprintLibraryFiles.set(key,snapshot)
  }
  for(const file of schematicFiles){
    for(const libBlock of sexprBlocks(file.content,"(lib_symbols")){
      for(const symbolBlock of sexprBlocks(libBlock.text,"(symbol")){
        const fullName=symbolBlock.text.match(/^\(symbol\s+"([^"]+)"/)?.[1]
        if(!fullName)continue
        const split=fullName.indexOf(":")
        if(split<1)continue
        const originalLib=fullName.slice(0,split),item=fullName.slice(split+1)
        const libraryItem=originalLib+"__"+item,newId="tscircuit:"+libraryItem
        symbolIdMap.set(fullName,newId)
        const snapshot=symbolBlock.text.replace(/^\(symbol\s+"[^"]+"/,'(symbol "'+quoteKicad(libraryItem)+'"').replaceAll('(symbol "'+quoteKicad(item)+'_','(symbol "'+quoteKicad(libraryItem)+'_')
        const prior=symbolLibraryFiles.get(libraryItem)
        if(prior&&prior!==snapshot)throw new Error("Duplicate custom symbol has different definition: "+libraryItem)
        symbolLibraryFiles.set(libraryItem,snapshot)
      }
    }
    for(const block of sexprBlocks(file.content,"(symbol")){
      const ref=block.text.match(/\(property "Reference" "([^"]+)"/)?.[1]
      if(!ref||!footprintByRef.has(ref))continue
      const desc=block.text.match(/\(property "Description" "([^"]*)"/)?.[1]
      if(desc)descriptionByRef.set(ref,desc)
    }
  }
  const schematicFixes:{filename:string,pinLabelMoves:number,netWireSnaps:number}[]=[]
  let patchedSchematics=schematicFiles.map(file=>{
    let content=file.content
    for(const [oldId,newId] of symbolIdMap){content=content.replaceAll('"'+oldId+'"','"'+newId+'"');const oldItem=oldId.slice(oldId.indexOf(':')+1),newItem=newId.slice(newId.indexOf(':')+1);content=content.replaceAll('(symbol "'+oldItem+'_','(symbol "'+newItem+'_')}
    content=replaceSexprBlocks(content,"(symbol",block=>{
      const ref=block.match(/\(property "Reference" "([^"]+)"/)?.[1],footprint=ref?footprintByRef.get(ref):undefined
      if(!footprint)return block
      if(ref&&qualifiedByRef.has(ref)){
        if(!/\(property "Footprint" "[^"]*"/.test(block))throw new Error("Missing qualified schematic footprint property: "+ref)
        const renamed=block.replace(/\(property "Footprint" "[^"]*"/,'(property "Footprint" "'+quoteKicad(footprint)+'"')
        return chipRefs.has(ref)?setQualifiedValue(renamed,qualifiedValues.get(ref)):renamed
      }
      return block.replace(/\(property "Footprint" ""/,'(property "Footprint" "'+quoteKicad(footprint)+'"')
    })
    const pinSnap=snapLabelsAndWiresToSymbolPins(content)
    content=pinSnap.content
    const netSnap=snapWireEndsToLabels(content,new Set(netNames),(pinSnap.moves??[]).map(m=>m.pin))
    content=netSnap.content
    const finalLabels=sexprBlocks(content,"(label").flatMap(block=>{const m=block.text.match(/^\(label\s+"([^"]+)"[\s\S]*?\(at\s+(-?[\d.]+)\s+(-?[\d.]+)/);return m&&netNames.includes(m[1])?[{name:m[1],x:Number(m[2]),y:Number(m[3])}]:[]})
    schematicFixes.push({filename:file.filename,pinLabelMoves:pinSnap.snapped,netWireSnaps:netSnap.snapped,moves:pinSnap.moves,finalLabels})
    return {...file,content}
  })
  const patchedPcb=replaceSexprBlocks(pcbText,"(footprint",block=>{
    const ref=block.match(/\(property "Reference" "([^"]+)"/)?.[1],description=ref?descriptionByRef.get(ref):undefined
    if(!description)return block
    return block.replace(/\(property "Description" ""/,'(property "Description" "'+quoteKicad(description)+'"')
  }).replace(/(\(net\s+\d+\s+)"([^"]+)"/g,(all,prefix,name)=>netNames.includes(name)?prefix+'"/'+name+'"':all)
  for(const [ref,fullName] of footprintByRef){
    const description=descriptionByRef.get(ref)
    if(!description)continue
    const split=fullName.indexOf(":"),key=fullName.slice(0,split)+"/"+fullName.slice(split+1),snapshot=footprintLibraryFiles.get(key)
    if(snapshot)footprintLibraryFiles.set(key,snapshot.replace(/\(property "Description" ""/,'(property "Description" "'+quoteKicad(description)+'"'))
  }
  const symHeader='(kicad_symbol_lib\n  (version 20231120)\n  (generator "kicad_symbol_editor")\n'
  const symFile=symHeader+[...symbolLibraryFiles.values()].join("\n")+"\n)\n"
  const projectPrefix="$"+"{KIPRJMOD}/"
  const symTable='(sym_lib_table\n  (lib (name "tscircuit") (type "KiCad") (uri "'+projectPrefix+'tscircuit.kicad_sym") (options "") (descr "Generated source symbols"))\n)\n'
  const fpTable='(fp_lib_table\n  (lib (name "tscircuit") (type "KiCad") (uri "'+projectPrefix+'tscircuit.pretty") (options "") (descr "Exact imported component geometry"))\n)\n'
  return {schematicFiles:patchedSchematics,schematicFixes,pcbText:patchedPcb,footprintLibraryFiles,symFile,symTable,fpTable}
}

const root=resolve(import.meta.dir,"..")
const args=process.argv.slice(2)
if(args.length!==0&&(args.length!==2||!["--project-json","--logical-netlist","--qualified-project-json","--qualified-workspace-json"].includes(args[0])))throw new Error("Usage: bun run build [--project-json FILE | --logical-netlist FILE | --qualified-project-json FILE | --qualified-workspace-json FILE]")
const standalone=args.length===2
// Parse before removing output; do not publish arbitrary browser exports to Pages.
const qualifiedWorkspace=args[0]==="--qualified-workspace-json"
const qualifiedMode=qualifiedWorkspace||args[0]==="--qualified-project-json"
const inputProject=qualifiedWorkspace?await qualifiedWorkspaceProject(catalog,readJson(resolve(args[1])),async (id:string,count:number)=>{
  const exact=await jlcpcbFootprintResolver(id)
  return normalizeFootprint(exact.footprintCircuitJson,count)
}):standalone?buildProjectInput(args[0],JSON.parse(await readFile(resolve(args[1]),"utf8")),catalog):null
const input=inputProject?projectToCircuitPlan(inputProject,catalog,{allowManual:true,allowZones:process.env.PCBWB_ZONE_FILL==="1",allowQualifiedAuto:qualifiedMode,allowQualifiedManual:qualifiedMode}):null
const privateOutput=process.env.PCBWB_PRIVATE_OUTPUT
if(privateOutput&&!standalone)throw new Error("Private output requires a standalone project")
const out=privateOutput?resolve(privateOutput):resolve(root,standalone?"dist-native":"dist")
if(privateOutput){
  // Never remove an existing override directory.
  await mkdir(out,{recursive:false})
}else{
  await rm(out,{recursive:true,force:true})
  await mkdir(out,{recursive:true})
}
if(!standalone){
await cp(resolve(root,"site"),out,{recursive:true})
const handoff=await Bun.build({entrypoints:[resolve(root,"site/handoff-entry.js")],target:"browser",outdir:out,naming:"handoff.js",minify:true})
if(!handoff.success)throw new Error(handoff.logs.map(String).join("\n"))
await rm(resolve(out,"handoff-entry.js"))
const zonePreview=await Bun.build({entrypoints:[resolve(root,"library/native-zone-preview.js")],target:"browser",format:"esm",outdir:out,naming:"browser-native-zone-preview.js",minify:true})
if(!zonePreview.success)throw new Error(zonePreview.logs.map(String).join("\n"))
const reviewedImport=await Bun.build({entrypoints:[resolve(root,"library/reviewed-part-import.js")],target:"browser",format:"esm",outdir:out,naming:"browser-reviewed-part-import.js",minify:true})
if(!reviewedImport.success)throw new Error(reviewedImport.logs.map(String).join("\n"))
const reviewZip=await Bun.build({entrypoints:[resolve(root,"library/browser-independent-review-project.js")],target:"browser",format:"esm",outdir:out,naming:"browser-independent-review-project.js",minify:true})
if(!reviewZip.success)throw new Error(reviewZip.logs.map(String).join("\n"))
await cp(resolve(root,"library","catalog.json"),resolve(out,"catalog.json"))
// Publish only supported numeric pad geometry, not raw library assets or model metadata.
const parts:Record<string,unknown>={}
const thtObservations:Record<string,unknown>={}
for(const p of catalog.parts){
  // Plated connector geometry is not a numbered SMD preview. Keep it logical-only
  // until a dedicated THT reference and independent physical validation are available.
  if(p.assembly==="tht"){
    parts[p.lcsc]={pads:[],geometryReviewed:false,error:"THT part; physical pad preview not qualified"}
    try{
      const exact=await jlcpcbFootprintResolver(p.lcsc)
      thtObservations[p.lcsc]=roundThtObservation(p,exact.footprintCircuitJson)
    }catch(e){console.warn("Round THT observation unavailable for",p.lcsc,String(e))}
    continue
  }
  if("designOnly" in p && p.designOnly===true){
    // Only exact identities with previously verified imported geometry get draft route pads.
    // All other numbered parts retain reference-only geometry, never route targets.
    try{
      const exact=await jlcpcbFootprintResolver(p.lcsc)
      const pads=normalizeFootprint(exact.footprintCircuitJson,p.pinCount,{allowPill:!qualifiedManualDraftPart(p)})
      parts[p.lcsc]=qualifiedManualDraftPart(p)?{pads,source:"exact LCSC footprint resolver",geometryReviewed:false}:{pads:[],previewPads:pads,source:"exact LCSC footprint resolver",geometryReviewed:false,error:"Draft-only part; physical pin mapping not qualified"}
    }catch(e){console.warn("Draft preview unavailable for",p.lcsc,String(e));parts[p.lcsc]={pads:[],error:"Draft-only part; exact numbered pad preview unavailable"}}
    continue
  }
  try{
    const exact=await jlcpcbFootprintResolver(p.lcsc)
    parts[p.lcsc]={pads:normalizeFootprint(exact.footprintCircuitJson),source:"exact LCSC footprint resolver",geometryReviewed:false}
  }catch(e){console.warn("Preview unavailable for",p.lcsc,String(e));parts[p.lcsc]={pads:[],error:"Exact pad preview unavailable"}}
}
await writeFile(resolve(out,"footprint-preview.json"),JSON.stringify({version:1,parts},null,2))
await writeFile(resolve(out,"round-tht-observations.json"),JSON.stringify({version:1,parts:thtObservations},null,2))
}
const index=[]
let failed=false
for(const id of (standalone?["native"]:(await readdir(resolve(root,"projects"))).sort())){
  if(!/^[a-z0-9][a-z0-9-]*$/.test(id))throw new Error("Invalid project slug: "+id)
  const dir=resolve(root,"projects",id)
  const plan=input??(await Bun.file(resolve(dir,"native.json")).exists()?projectToCircuitPlan(JSON.parse(await readFile(resolve(dir,"native.json"),"utf8")),catalog,{allowManual:true}):null)
  const meta=plan?planMetadata(plan,id):JSON.parse(await readFile(resolve(dir,"project.json"),"utf8"))
  if(standalone){const metadataDir=resolve(out,"input-projects",id);await mkdir(metadataDir,{recursive:true});await writeFile(resolve(metadataDir,"project.json"),JSON.stringify(meta,null,2))}
  if(meta.id!==id)throw new Error("Project id mismatch: "+id)
  const path=resolve(out,"projects",id)
  await mkdir(path,{recursive:true})
  // Make the provisional physical layout inspectable/editable; never restore copper or release flags.
  if(args[0]==="--logical-netlist"||qualifiedWorkspace)await writeFile(resolve(path,"imported-project.json"),JSON.stringify(inputProject,null,2))
  const result={id,name:meta.name,revision:meta.revision,purpose:meta.purpose,fabricationLayers:meta.layers,...(plan?.zones?{expectedZones:plan.zones}:{}),status:"blocked",...(plan?.manualProject?{expectedViaDrills:plan.manualProject.routes.flatMap((r:any)=>r.waypoints.filter((p:any)=>p.via).map((p:any)=>({x:p.x,y:p.y,drill:p.via.drill})))}:{}),parts:[] as ReturnType<typeof resolveParts>,errors:[] as string[],files:[] as string[]}
  try{
    result.parts=resolveParts(meta.parts)
    const circuit=new Circuit({platform:{footprintLibraryMap:{jlcpcb:jlcpcbFootprintResolver}}})
    const engine=plan?neutralEnginePlan(plan):null
    const restore=(text:string)=>engine?restoreEngineNetNames(text,engine.aliases):text
    const {routingDisabled,obstacleMode,twoLayerMode,retryReverse}=nativeRoutingPolicy(plan,Boolean(privateOutput),process.env)
    if(engine)circuit.add(<NativeDesign plan={engine.plan} routingDisabled={routingDisabled}/>)
    else {const Design=(await import(resolve(dir,"design.tsx"))).default;circuit.add(<Design />)}
    await circuit.renderUntilSettled()
    let json=circuit.getCircuitJson()
    const mixed=plan?.manualProject&&plan.mixedRouting?splitManualProject(plan.manualProject):null
    let compiledManualProject=plan?.manualProject
    if(plan?.manualProject&&engine){
      const parts:Record<string,unknown>={}
      for(const lcsc of new Set<string>(plan.manualProject.components.map((c:any)=>c.lcsc))){
        const exact=await jlcpcbFootprintResolver(lcsc)
        const spec=designPartSpec(catalog.parts.find(p=>p.lcsc===lcsc))
        if(!spec)throw new Error("Unknown manual footprint identity: "+lcsc)
        parts[lcsc]={pads:normalizeFootprint(exact.footprintCircuitJson,spec.pins.length)}
      }
      if(mixed){
        const {unrouted,retained}=obstacleMode?{unrouted:json,retained:[]}:prepareMixedRouting(json,mixed.automaticNets,engine.aliases)
        const expectedPinsByRef=new Map(plan.manualProject.components.map((c:any)=>[c.ref,designPartSpec(catalog.parts.find(p=>p.lcsc===c.lcsc))!.pins]))
        const routingInput={...buildMixedAutorouterInput(plan.manualProject,{parts},unrouted,{expectedPinsByRef}),...(plan.qualifiedChips?.length?{minCopperClearance:qualifiedMixedClearance(plan)}:{})}
        await writeFile(resolve(path,"autorouter-input.json"),JSON.stringify(routingInput,null,2));result.files.push("autorouter-input.json")
        if(obstacleMode){
          const {AutoroutingPipelineSolver}=await import("pcbwb-capacity-autorouter")
          const candidates=plan.qualifiedChips?.length?solveQualifiedMixedCandidates(routingInput,AutoroutingPipelineSolver):twoLayerMode?solveTwoLayerCandidates(routingInput,AutoroutingPipelineSolver,{retryReverse}):solveTopCandidates(routingInput,AutoroutingPipelineSolver)
          compiledManualProject=candidates.reduce((project,candidate)=>appendCandidate(project,candidate),plan.manualProject)
          projectToCircuitPlan(compiledManualProject,catalog,{allowManual:true,allowQualifiedAuto:qualifiedMode,allowQualifiedManual:qualifiedMode})
          result.expectedViaDrills=compiledManualProject.routes.flatMap((r:any)=>r.waypoints.filter((p:any)=>p.via).map((p:any)=>({x:p.x,y:p.y,drill:p.via.drill})))
          json=injectManualRoutes(unrouted,compiledManualProject,{parts},engine.aliases)
          await writeFile(resolve(path,"obstacle-route-candidate.json"),JSON.stringify({project:compiledManualProject,candidates,...(candidates.length===1?{candidate:candidates[0]}:{}),orderReady:false},null,2));result.files.push("obstacle-route-candidate.json")
          for(const candidate of candidates)console.log(id,"obstacle candidate",candidate.name,candidate.segments,"segments")
        }else{
          console.log(id,"draft obstacle routing input",routingInput.connections.length,"connections",routingInput.obstacles.length,"obstacles (solver not invoked)")
          json=[...injectManualRoutes(unrouted,mixed.manual,{parts},engine.aliases),...retained]
        }
      }else json=injectManualRoutes(json,plan.manualProject,{parts},engine.aliases)
    }
    // Exact fine-pitch IC auto-only path: repair generated via locations, not the user's design.
    // Unsupported/failed local candidates retain the original copper for independent DRC.
    if(engine?.plan.qualifiedChips?.length&&!plan?.manualProject&&!plan?.zones&&engine.plan.placements.some(p=>p.lcsc==="C23654"&&engine.plan.qualifiedChips.includes(p.name))){
      const repair=repairAutoVias(json)
      json=repair.json
      await writeFile(resolve(path,"auto-via-repair.json"),JSON.stringify(repair.report,null,2));result.files.push("auto-via-repair.json")
      console.log(id,"automatic via repair",JSON.stringify(repair.report))
    }
    const namedNets=json.filter((x:any)=>x.type==="source_net").map((x:any)=>x.name)
    for(const expected of engine?.plan.nets??meta.expectedNets??[])if(!namedNets.includes(expected))throw new Error("Named net missing from Circuit JSON: "+expected)
    await writeFile(resolve(path,"circuit.json"),restore(JSON.stringify(json,null,2)));result.files.push("circuit.json")
    assertSourceParity(json,result.parts)
    const qualifiedOutlines=new Map<string,ReturnType<typeof normalizeFootprint>>()
    if(engine){
      const routingAudit=verifyQualifiedRoutingProfile(json,engine.plan)
      if(routingAudit){
        console.log(id,"qualified routing profile",JSON.stringify(routingAudit))
        await writeFile(resolve(path,"qualified-routing-profile.json"),JSON.stringify(routingAudit,null,2));result.files.push("qualified-routing-profile.json")
      }
      const pinAudit=verifyNativePinParity(json,engine.plan,catalog)
      for(const placement of engine.plan.placements.filter(p=>engine.plan.qualifiedChips?.includes(p.name))){
        const entry=catalog.parts.find(p=>p.lcsc===placement.lcsc)
        if(!entry||!("pinCount" in entry))throw new Error("Missing qualified chip catalog pin count")
        const exact=await jlcpcbFootprintResolver(placement.lcsc)
        const pads=normalizeFootprint(exact.footprintCircuitJson,entry.pinCount)
        requireCompleteCopperOutline(auditNumberedPlacementGeometry(json,placement,pads),placement.name+" rendered")
        qualifiedOutlines.set(placement.name,pads)
      }
      console.log(id,"native pin parity",JSON.stringify(pinAudit))
      await writeFile(resolve(path,"native-pin-parity.json"),JSON.stringify(pinAudit,null,2));result.files.push("native-pin-parity.json")
    }
    await writeFile(resolve(path,"schematic.svg"),restore(convertCircuitJsonToSchematicSvg(json)))
    await writeFile(resolve(path,"pcb.svg"),restore(convertCircuitJsonToPcbSvg(json)));result.files.push("schematic.svg","pcb.svg")
    const sch=new CircuitJsonToKicadSchConverter(json);sch.runUntilFinished()
    const schFiles=sch.getOutputFiles({schematicFilename:"board.kicad_sch"}).filter((f:any)=>/^[a-zA-Z0-9_. -]+\.kicad_sch$/.test(f.filename)).map((f:any)=>({filename:f.filename,content:f.content}))
    const pcb=new CircuitJsonToKicadPcbConverter(json);pcb.runUntilFinished()
    const qualifiedPlacements=scopedFootprintPlacements(engine?.plan)
    const rawPcb=pcb.getOutputString()
    const prepared=await (async()=>{
      try{return prepareKicadParity(schFiles,rawPcb,namedNets,qualifiedPlacements,engine?.plan.qualifiedChips??[])}
      catch(error){
        if(qualifiedPlacements.length)await writeFile(resolve(path,"qualified-unverified-pcb.txt"),rawPcb)
        throw error
      }
    })()
    if(engine&&qualifiedPlacements.length){
      let audit:ReturnType<typeof auditQualifiedKicadPads>
      try{
        audit=auditQualifiedKicadPads(prepared.pcbText,json,engine.plan,sexprBlocks)
        const outlines=engine.plan.placements.filter(p=>engine.plan.qualifiedChips?.includes(p.name)).map(placement=>{
          const pads=qualifiedOutlines.get(placement.name)
          if(!pads)throw Error("Missing audited copper outline "+placement.name)
          return {ref:placement.name,lcsc:placement.lcsc,...auditImportedKicadOutlines(prepared.pcbText,[placement],pads)}
        })
        if(!outlines.length||outlines.length!==qualifiedOutlines.size)throw Error("Incomplete qualified outline coverage")
        const report={matched:outlines.reduce((n,p)=>n+p.matched,0),expected:outlines.reduce((n,p)=>n+p.expected,0),issues:outlines.flatMap(p=>p.issues),orderReady:false,components:outlines}
        await writeFile(resolve(path,"qualified-copper-outline-parity.json"),JSON.stringify(report,null,2))
        result.files.push("qualified-copper-outline-parity.json")
        requireCompleteCopperOutline(report,"serialized KiCad")
        console.log(id,"qualified copper outline parity",JSON.stringify(report))
      }catch(error){
        // Diagnostic only: never write this as a manufacturable PCB on failure.
        await writeFile(resolve(path,"qualified-unverified-pcb.txt"),prepared.pcbText)
        throw error
      }
      console.log(id,"qualified KiCad pad parity",JSON.stringify(audit))
      await writeFile(resolve(path,"qualified-kicad-pad-parity.json"),JSON.stringify(audit,null,2));result.files.push("qualified-kicad-pad-parity.json")
    }
    // Only the already-qualified IC auto-only path: its final via geometry
    // must survive both KiCad serialization and the independent Excellon audit.
    if(engine?.plan.qualifiedChips?.length&&!plan?.manualProject&&!plan?.zones&&engine.plan.placements.some(p=>p.lcsc==="C23654"&&engine.plan.qualifiedChips.includes(p.name))){
      const viaBlocks=sexprBlocks(prepared.pcbText,"(via").filter(b=>/^\(via(?:\s|\))/.test(b.text)).map(b=>b.text)
      const audit=auditAutomaticViaParity(json,prepared.pcbText,viaBlocks)
      result.expectedViaDrills=audit.expectedViaDrills
      await writeFile(resolve(path,"automatic-via-parity.json"),JSON.stringify(audit,null,2));result.files.push("automatic-via-parity.json")
      console.log(id,"automatic via parity",JSON.stringify(audit))
    }
    if(plan){
      const labels=prepared.schematicFiles.map(f=>restore(f.content)).join("\n")
      const pcbText=restore(prepared.pcbText)
      if(plan.manualProject){
        // KiCad's serializer may place a newline immediately after the atom.
        // Match the exact token followed by any whitespace, not just a space.
        const blocks=(atom:string)=>sexprBlocks(pcbText,"("+atom).filter(b=>new RegExp("^\\("+atom+"(?:\\s|\\))").test(b.text)).map(b=>b.text)
        if(blocks("zone").length||blocks("arc").length)throw new Error("Unexpected KiCad zones or arc tracks in manual mode")
        const viaBlocks=blocks("via")
        console.log(id,"serialized via count",viaBlocks.length,"route-defined via count",json.filter((e:any)=>e.type==="pcb_trace").flatMap((e:any)=>e.route).filter((p:any)=>p.route_type==="via").length)
        const segments=blocks("segment")
        const manualSegments=mixed&&!obstacleMode?mixedManualSegmentBlocks(pcbText,segments,mixed.manual.nets.map((n:any)=>n.name),mixed.automaticNets):segments
        const audit={...verifyKicadManualSegments(pcbText,manualSegments,json,obstacleMode?compiledManualProject:(mixed?.manual??plan.manualProject),viaBlocks),...(mixed&&!obstacleMode?{automaticNets:mixed.automaticNets,automaticSegments:segments.length-manualSegments.length}:{})}
        console.log(id,"serialized manual route parity",JSON.stringify(audit))
        await writeFile(resolve(path,"manual-route-parity.json"),JSON.stringify(audit,null,2));result.files.push("manual-route-parity.json")
      }
      for(const name of plan.nets){
        if(!labels.includes('(label "'+name+'"'))throw new Error("Missing explicit local KiCad label: "+name)
        if(!pcbText.includes('"/'+name+'"'))throw new Error("Missing explicit local PCB net: "+name)
      }
    }
    await writeFile(resolve(path,"schematic-fix-report.json"),restore(JSON.stringify(prepared.schematicFixes,null,2)));result.files.push("schematic-fix-report.json")
    for(const f of prepared.schematicFiles){await writeFile(resolve(path,f.filename),restore(f.content));result.files.push(f.filename)}
    await writeFile(resolve(path,"board.kicad_pcb"),restore(prepared.pcbText))
    const proInput=qualifiedFabricationRuleInput(json,engine?.plan)
    const pro=new CircuitJsonToKicadProConverter(proInput,{projectName:"board",schematicFilename:"board.kicad_sch",pcbFilename:"board.kicad_pcb"});pro.runUntilFinished()
    const proText=restore(pro.getOutputString())
    const ruleAudit=verifyQualifiedFabricationRule(proText,engine?.plan)
    if(ruleAudit){
      await writeFile(resolve(path,"qualified-fabrication-rule.json"),JSON.stringify(ruleAudit,null,2));result.files.push("qualified-fabrication-rule.json")
      console.log(id,"qualified independent rule",JSON.stringify(ruleAudit))
    }
    await writeFile(resolve(path,"board.kicad_pro"),proText)
    const prettyByLib=new Map<string,string[]>()
    for(const [key,content] of prepared.footprintLibraryFiles){
      const [lib,item]=key.split("/"),libDir=resolve(path,lib+".pretty")
      await mkdir(libDir,{recursive:true});await writeFile(resolve(libDir,item+".kicad_mod"),content)
      prettyByLib.set(lib,[...(prettyByLib.get(lib)??[]),item+".kicad_mod"])
    }
    await writeFile(resolve(path,"tscircuit.kicad_sym"),prepared.symFile)
    await writeFile(resolve(path,"sym-lib-table"),prepared.symTable)
    await writeFile(resolve(path,"fp-lib-table"),prepared.fpTable)
    result.files.push("board.kicad_pcb","board.kicad_pro","tscircuit.kicad_sym","sym-lib-table","fp-lib-table",...([...prettyByLib].flatMap(([lib,files])=>files.map(f=>lib+".pretty/"+f))))
    const errors=json.filter((e:any)=>typeof e.type==="string"&&e.type.endsWith("_error"))
    result.errors=errors.map((e:any)=>JSON.stringify(e));result.status="preview"
  }catch(e){failed=true;result.errors.push(String(e));console.error(id,e)}
  await writeFile(resolve(path,"project.json"),JSON.stringify(result,null,2))
  index.push({id,name:meta.name,revision:meta.revision})
}
await writeFile(resolve(out,"projects.json"),JSON.stringify(index,null,2))
if(failed)process.exitCode=1
