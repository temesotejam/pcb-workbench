// Offline browser ZIP. Unlike the CLI export, neither KiCad nor DRC has run.
import {zipSync,strToU8,unzipSync} from "fflate";
import {filledZoneGeometry} from "./native-zone-preview.js";
import {zoneReviewManifestIdentity} from "./zone-review-manifest.js";
import {independentReviewProjectInput,localLibraryTable} from "../site/independent-review-project.js";
import {createIndependentFootprintCandidate} from "../site/independent-footprint.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {validateTemplate,collectCommonVariant} from "../site/assembly-evidence-model.js";
import {shapedEvidenceTemplate,shapedEvidenceReview} from "../site/shaped-assembly-evidence.js";
import {compareShapedFootprintEvidence} from "../site/shaped-footprint-evidence.js";
import {drawingRows} from "../site/shaped-drawing-form.js";
import {boundShapedPinConnections} from "../site/shaped-pin-connections.js";
import {boundShapedNumberedLands} from "./shaped-numbered-land-audit.js";
import pinCatalog from "./catalog.json" with {type:"json"};
import {validateShapedCatalogBomEvidence,crossCheckArchivedShapedCatalogPlacement,shapedThtBindingChoices,archivedShapedThtBindings} from "../site/shaped-catalog-bom-preflight.js";
import {archivedShapedJlcpcbPreview} from "../site/shaped-jlcpcb-preview.js";
import {readManufacturingCapability} from "../site/manufacturing-capabilities.js";

export async function browserIndependentReviewZip(base,doc,footprints,importer){
  const {board,references,covered,uncovered}=independentReviewProjectInput(base,doc,footprints,importer);
  const files={
    "reference.kicad_pcb":board,
    "reference.kicad_pro":"{}\n",
    "reference.kicad_dru":referenceReviewRules,
    "fp-lib-table":localLibraryTable,
    "references.json":JSON.stringify(references,null,2)+"\n",
    "DO_NOT_ORDER.txt":"UNVERIFIED REVIEW ONLY. KiCad round-trip and DRC not executed. No source, assembly, mask or paste qualification. Do not order.\n"
  };
  for(const ref of references){
    const module=createIndependentFootprintCandidate(ref);
    files["library/PCBWB_Review.pretty/"+module.moduleName+".kicad_mod"]=module.moduleText;
  }
  const bytes=Object.fromEntries(Object.entries(files).map(([name,content])=>[name,strToU8(content)]));
  if(Object.values(bytes).reduce((n,v)=>n+v.byteLength,0)>8*1024*1024)throw Error("Review project exceeds 8 MiB");
  const sha=async v=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
  const manifest={format:"pcbwb-browser-independent-review-project",version:1,scope:"unverified-portable-review-only",
    workspaceSha256:await sha(strToU8(JSON.stringify(doc))),
    catalogSha256:await sha(strToU8(JSON.stringify(base))),
    footprintsSha256:footprints===undefined?null:await sha(strToU8(JSON.stringify(footprints))),
    covered,uncovered,files:Object.fromEntries(await Promise.all(Object.entries(bytes).map(async ([name,v])=>[name,await sha(v)]))),
    independentDrcExecuted:false,kicadRoundtripVerified:false,sourceAuthenticated:false,geometryReviewed:false,maskPasteReviewed:false,orderReady:false};
  bytes["manifest.json"]=strToU8(JSON.stringify(manifest,null,2)+"\n");
  return {bytes:zipSync(bytes,{level:6}),manifest};
}


// Parse the exact review-only BOM schema, including CSV-quoted fields. No
// source or manufacturing authentication is implied by these internal checks.
function parseReviewParts(csv,header=["Status","Revision SHA-256","Reference","LCSC","Manufacturer part","Value","Package","Quantity"]){
  const rows=[], field=/"((?:[^"]|"")*)"|([^",\r\n]*)/y;
  let i=0;
  const invalid=()=>{throw Error("実装補正テンプレートと部品表が一致しません")};
  while(i<csv.length){
    const row=[];
    for(let j=0;j<header.length;j++){
      field.lastIndex=i;
      const match=field.exec(csv);
      if(!match)invalid();
      i=field.lastIndex;
      row.push(match[1]===undefined?match[2]:match[1].replace(/""/g,'"'));
      if(j<header.length-1){if(csv[i]!==",")invalid();i++}
    }
    rows.push(row);
    if(rows.length>101)invalid();
    if(i===csv.length)break;
    if(csv.startsWith("\r\n",i))i+=2;
    else if(csv[i]==="\n")i++;
    else invalid();
  }
  if(!rows.length||rows[0].some((v,j)=>v!==header[j]))invalid();
  return rows.slice(1);
}
function evidenceParts(csv,template){
  const rows=parseReviewParts(csv);
  const invalid=()=>{throw Error("実装補正テンプレートと部品表が一致しません")};
  if(rows.length!==template.placements.length)invalid();
  const byRef=new Map(template.placements.map(p=>[p.ref,p]));
  for(const [status,revision,ref,lcsc,mpn,,pkg,quantity] of rows){
    const p=byRef.get(ref);
    if(!p||status!=="REVIEW_ONLY_DO_NOT_ORDER"||revision!==template.revisionSha256||
      lcsc!==p.lcsc||mpn!==p.manufacturerPart||pkg!==p.package||quantity!=="1")invalid();
    byRef.delete(ref);
  }
  if(byRef.size)invalid();
}
export async function importHostedAssemblyEvidence(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>32*1024*1024)
    throw Error("参考ZIPは32 MiB以下のファイルを選択してください");
  const {evidence}=await hostedIndependentDrcSummary(bytes,null,false,false,true,false,false,true);
  return evidence;
}

// Read only the two bounded JSON records and exact request from the hosted ZIP.
// The caller already checks the response bundle hash; this checks the inner binding.
export async function hostedIndependentDrcSummary(bytes,source,withApertures=false,withViaDrills=false,withAnchors=false,withCopperOutline=false,withSilkscreen=false,withEvidence=false){
  if(withEvidence&&!withAnchors)throw Error("実装補正には配置原点検証が必要です");
  if(withSilkscreen&&!withCopperOutline)throw Error("シルク検証には銅箔・外形検証が必要です");
  if(withCopperOutline&&(!withApertures||!withAnchors))throw Error("銅箔・外形検証には一括検証が必要です");
  if(withViaDrills&&!withApertures)throw Error("ドリル検証には開口検証が必要です");
  const limits=new Map([["review/manifest.json",4*1024*1024],["review/drc.json",4*1024*1024],["source-request.json",2000000]]);
  const layers={"F.Mask":"review.gts","B.Mask":"review.gbs","F.Paste":"review.gtp"};
  const copperLayers={"F.Cu":"review.gtl","B.Cu":"review.gbl","Edge.Cuts":"review.gm1"};
  if(withCopperOutline)Object.assign(layers,copperLayers);
  const silkLayers={"F.SilkS":"review.gto","B.SilkS":"review.gbo"};
  if(withSilkscreen)Object.assign(layers,silkLayers);
  if(withApertures){
    limits.set("review/reference.kicad_pcb",8*1024*1024);
    limits.set("apertures/manifest.json",4*1024*1024);
    for(const name of Object.values(layers))limits.set("apertures/"+name,8*1024*1024);
  }
  if(withViaDrills)limits.set("apertures/review.drl",8*1024*1024);
  if(withAnchors){
    limits.set("review/reference.kicad_pcb",8*1024*1024);
    limits.set("anchors/anchor-audit.json",4*1024*1024);
    for(const name of ["REVIEW_ONLY-parts.csv","REVIEW_ONLY-placement.csv"])limits.set("anchors/"+name,2*1024*1024);
  }
  if(withEvidence)limits.set("anchors/assembly-correction-template.json",2*1024*1024);
  const seen=new Set();
  let total=0;
  const files=unzipSync(bytes,{filter:entry=>{
    if(!limits.has(entry.name))return false;
    if(seen.has(entry.name)||!Number.isSafeInteger(entry.originalSize)||entry.originalSize<1||entry.originalSize>limits.get(entry.name))
      throw Error("参考ZIPの検査ファイルサイズまたは構成が不正です");
    total+=entry.originalSize;
    if(total>32*1024*1024)throw Error("参考ZIPの検査ファイル合計サイズが上限を超えています");
    seen.add(entry.name);return true;
  }});
  for(const [name,limit] of limits)if(!files[name]?.length||files[name].length>limit)
    throw Error("参考ZIPの検査ファイルが不足または不正です");
  if(Object.values(files).reduce((n,v)=>n+v.length,0)>32*1024*1024)throw Error("参考ZIPの検査ファイル合計サイズが上限を超えています");
  const sha=async v=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
  if(!(withEvidence&&source===null)&&await sha(files["source-request.json"])!==await sha(source))throw Error("参考ZIPの内部入力が一致しません");
  const parse=name=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(files[name]));
  const m=parse("review/manifest.json"),d=parse("review/drc.json");
  if(m?.format!=="pcbwb-independent-review-project"||m.version!==1||m.scope!=="portable-review-only"||
    m.independentDrcExecuted!==true||["sourceAuthenticated","geometryReviewed","maskPasteReviewed","orderReady"].some(k=>m[k]!==false)||
    m.files?.["drc.json"]!==await sha(files["review/drc.json"])||
    !Array.isArray(d?.violations)||!Array.isArray(d.unconnected_items)||
    m.findings!==d.violations.length+d.unconnected_items.length)
    throw Error("参考ZIPのDRCレポートが一致しません");
  const bounded=v=>typeof v==="string"?v.replace(/[\r\n\t]+/g," ").slice(0,240):"";
  const entries=[...d.violations,...d.unconnected_items];
  if(entries.some(v=>!v||typeof v!=="object"||Array.isArray(v)))throw Error("DRC指摘形式が不正です");
  const count=severity=>entries.filter(v=>v.severity===severity).length;
  const errors=count("error"),warnings=count("warning");
  let apertures,copperOutline,silkscreen;
  if(withApertures){
    const a=parse("apertures/manifest.json"),p=m.processDeclarations?.coveredPads;
    const invalid=()=>{throw Error("参考ZIPの開口検証結果が一致しません")};
    if(a?.scope!==(withSilkscreen?"two-layer-copper-outline-aperture-silkscreen-conditional-drill-parity-only":withCopperOutline?"two-layer-copper-outline-aperture-conditional-drill-parity-only":withViaDrills?"through-via-top-smd-zero-margin-plot-and-drill-parity-only":"via-free-top-smd-zero-margin-plot-parity-only")||
      ("drill" in a)!==withViaDrills||
      (withCopperOutline?a.copperOutlineParity!==true:"copperOutlineParity" in a)||
      (withSilkscreen?a.silkscreenParity!==true||a.silkQualified!==false:"silkscreenParity" in a||"silkQualified" in a)||
      ["maskPasteReviewed","stencilQualified","orderReady"].some(k=>a[k]!==false)||
      m.findings!==0||!Array.isArray(m.uncovered)||m.uncovered.length!==0||
      m.processDeclarations?.allComponentsCovered!==true||!Number.isSafeInteger(p)||p<1||
      !a.layers||Object.keys(a.layers).length!==Object.keys(layers).length||
      a.reviewManifestSha256!==await sha(files["review/manifest.json"])||
      a.boardSha256!==await sha(files["review/reference.kicad_pcb"])||
      a.boardSha256!==m.files?.["reference.kicad_pcb"])invalid();
    for(const [key,name] of Object.entries(layers)){
      const l=a.layers[key];
      if(!l||l.file!==name||l.sha256!==await sha(files["apertures/"+name]))invalid();
      if(Object.hasOwn(copperLayers,key)||Object.hasOwn(silkLayers,key))continue;
      if(l.orderReady!==false)invalid();
      if(key==="F.Paste"){
        if(l.padFlashes!==p||l.pasteExpansionMm!==0||l.stencilQualified!==false)invalid();
      }else if(l.side!==(key==="F.Mask"?"Top":"Bot")||l.padOpenings!==(key==="F.Mask"?p:0)||
        l.viaOpenings!==0||l.viaPolicy!=="tented"||l.maskExpansionMm!==0||l.maskQualified!==false)invalid();
    }
    apertures={topMask:p,bottomMask:0,topPaste:p};
    if(withViaDrills){
      const drill=a.drill, routes=parse("source-request.json")?.workspace?.project?.routes;
      const expected=Array.isArray(routes)?routes.reduce((n,r)=>n+(Array.isArray(r?.waypoints)?r.waypoints.filter(w=>w?.via).length:0),0):0;
      if(!drill||drill.file!=="review.drl"||drill.sha256!==await sha(files["apertures/review.drl"])||
        !Number.isSafeInteger(drill.platedViaHoles)||expected<1||drill.platedViaHoles!==expected||
        drill.resolutionMm!==0.001||drill.coordinateSystem!=="absolute metric; serialized board X, inverted Y"||
        drill.platingQualified!==false||drill.orderReady!==false)throw Error("参考ZIPのドリル検証結果が一致しません");
      apertures.viaHoles=drill.platedViaHoles;
    }
  }
  if(withCopperOutline){
    const a=parse("apertures/manifest.json"),p=m.processDeclarations.coveredPads,vias=apertures.viaHoles??0;
    const top=a.layers["F.Cu"],bottom=a.layers["B.Cu"],edge=a.layers["Edge.Cuts"];
    const invalid=()=>{throw Error("参考ZIPの銅箔・外形検証結果が一致しません")};
    for(const [layer,pads] of [[top,p],[bottom,0]]){
      if(!Number.isSafeInteger(layer.tracks)||layer.tracks<0||layer.padFlashes!==pads||layer.viaFlashes!==vias)invalid();
    }
    const dimension=v=>typeof v==="string"&&/^\d+(?:\.\d+)?$/.test(v)&&Number.isFinite(Number(v))&&Number(v)>0;
    const board=parse("source-request.json")?.workspace?.project?.board;
    if(edge.segments!==4||!dimension(edge.widthMm)||!dimension(edge.heightMm)||
      !Number.isFinite(board?.width)||!Number.isFinite(board?.height)||
      Math.abs(Number(edge.widthMm)-board.width)>0.000002||Math.abs(Number(edge.heightMm)-board.height)>0.000002)invalid();
    copperOutline={topTracks:top.tracks,bottomTracks:bottom.tracks,widthMm:edge.widthMm,heightMm:edge.heightMm};
  }
  if(withSilkscreen){
    const a=parse("apertures/manifest.json"),project=parse("source-request.json")?.workspace?.project;
    const strokes=project?.silkscreen??[];
    const invalid=()=>{throw Error("参考ZIPのシルク検証結果が一致しません")};
    if(!Array.isArray(strokes)||strokes.some(s=>!s||!["top","bottom"].includes(s.layer)))invalid();
    for(const [key,side,layer] of [["F.SilkS","Top","top"],["B.SilkS","Bot","bottom"]]){
      const record=a.layers[key],expected=strokes.filter(s=>s.layer===layer).length;
      if(record.side!==side||!Number.isSafeInteger(record.strokes)||record.strokes!==expected||record.silkQualified!==false||record.orderReady!==false)invalid();
    }
    silkscreen={topStrokes:a.layers["F.SilkS"].strokes,bottomStrokes:a.layers["B.SilkS"].strokes};
  }
  let anchors,evidence;
  if(withAnchors){
    const a=parse("anchors/anchor-audit.json"),components=parse("source-request.json")?.workspace?.project?.components;
    const invalid=()=>{throw Error("参考ZIPの配置原点検証結果が一致しません")};
    if(a?.format!=="pcbwb-independent-review-anchor-audit"||a.version!==1||
      a.scope!=="model-anchor-and-angle-only-not-jlcpcb-cpl"||
      ["anchorParity","modelAngleParity","reviewPartsPlacementParity"].some(k=>a[k]!==true)||
      ["sourceAuthenticated","drcRerun","centroidVerified","rotationVerified","assemblyVerified","orderReady"].some(k=>a[k]!==false)||
      m.findings!==0||!Array.isArray(m.uncovered)||m.uncovered.length!==0||m.processDeclarations?.allComponentsCovered!==true||
      a.reviewManifestSha256!==await sha(files["review/manifest.json"])||
      a.boardSha256!==await sha(files["review/reference.kicad_pcb"])||a.boardSha256!==m.files?.["reference.kicad_pcb"]||
      ["workspaceSha256","catalogSha256","footprintsSha256"].some(k=>typeof a[k]!=="string"||!/^[0-9a-f]{64}$/.test(a[k])||a[k]!==m[k])||
      !/^[0-9a-f]{64}$/.test(a.revisionSha256)||a.reviewPartsSha256!==await sha(files["anchors/REVIEW_ONLY-parts.csv"])||
      a.placementSha256!==await sha(files["anchors/REVIEW_ONLY-placement.csv"])||
      !Array.isArray(components)||components.length<1||components.length>100||a.reviewPartsCount!==components.length||
      !Array.isArray(a.placements)||a.placements.length!==components.length||
      !Array.isArray(m.covered)||m.covered.length!==components.length)invalid();
    const byRef=new Map(components.map(c=>[c.ref,c])), covered=new Set(), checked=new Set();
    if(byRef.size!==components.length)invalid();
    for(const c of m.covered){
      if(!c||covered.has(c.ref)||!byRef.has(c.ref)||byRef.get(c.ref).lcsc!==c.lcsc)invalid();
      covered.add(c.ref);
    }
    for(const p of a.placements){
      const c=p&&byRef.get(p.ref),q=c?.pcb;
      if(!q||checked.has(p.ref)||p.side!=="Top"||(q.side!==undefined&&q.side!=="top")||
        ![q.x,q.y,q.rotation,p.modelXmm,p.modelYmm,p.modelRotationDeg,p.kiCadXmm,p.kiCadYmm,p.kiCadRotationDeg].every(Number.isFinite)||
        ![0,90,180,270].includes(q.rotation)||p.modelXmm!==q.x||p.modelYmm!==q.y||p.modelRotationDeg!==q.rotation||
        Math.abs(p.kiCadXmm-(100+q.x))>0.000002||Math.abs(p.kiCadYmm-(q.y-100))>0.000002||
        Math.abs(((p.kiCadRotationDeg-q.rotation+180)%360+360)%360-180)>0.000002)invalid();
      checked.add(p.ref);
    }
    anchors={parts:a.reviewPartsCount};
    if(withEvidence){
      const template=validateTemplate(parse("anchors/assembly-correction-template.json"));
      if(["revisionSha256","boardSha256","reviewManifestSha256"].some(k=>template[k]!==a[k])||
        template.placements.length!==a.placements.length||
        template.placements.some(p=>!checked.has(p.ref)||byRef.get(p.ref)?.lcsc!==p.lcsc||
          ["offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"].some(k=>p[k]!==null)))
        throw Error("実装補正テンプレートと配置原点が一致しません");
      evidenceParts(new TextDecoder("utf-8",{fatal:true}).decode(files["anchors/REVIEW_ONLY-parts.csv"]),template);
      // Retain the exact original manifest text and source workspace for the
      // explicit same-origin correction request. Neither is trusted by the server.
      const reviewManifest=new TextDecoder("utf-8",{fatal:true}).decode(files["review/manifest.json"]);
      const request=parse("source-request.json");
      if(!request||Object.keys(request).length!==1||!request.workspace||typeof request.workspace!=="object"||Array.isArray(request.workspace))
        throw Error("参考ZIPの設計入力が不正です");
      evidence={template,anchor:a,reviewManifest,workspace:request.workspace};
    }
  }
  return {findings:m.findings,errors,warnings,other:m.findings-errors-warnings,unconnected:d.unconnected_items.length,
    ...(withApertures?{apertures}:{}),...(withAnchors?{anchors}:{}),...(withCopperOutline?{copperOutline}:{}),...(withSilkscreen?{silkscreen}:{}),
    ...(withEvidence?{evidence}:{}),
    details:entries.slice(0,5).map(v=>({type:bounded(v.type),severity:bounded(v.severity),description:bounded(v.description),
      items:Array.isArray(v.items)?v.items.slice(0,4).map(i=>bounded(i?.description)).filter(Boolean):[]}))};
}


// Hosted mixed schema-3 ZIP: validate the complete bounded inventory before
// download. This checks transport and report binding, not Gerber geometry in JS.
export function hostedMixedReviewSummary(bytes,source,partsReview=false){
  return hostedFabricationSummary(bytes,source,partsReview,false);
}
export function hostedCommonReviewSummary(bytes,source){
  return hostedFabricationSummary(bytes,source,true,true);
}
export function hostedCommonLocalReviewSummary(bytes,source){
  return hostedFabricationSummary(bytes,source,true,true,true);
}
export function hostedLocalThtReviewSummary(bytes,source){
  return hostedFabricationSummary(bytes,source,false,true,false,true);
}
export function hostedLocalThtFourLayerReviewSummary(bytes,source){
  return hostedFabricationSummary(bytes,source,false,true,false,true,null,true);
}
export function hostedLocalThtPartsReviewSummary(bytes,source,expectedTables){
  return hostedFabricationSummary(bytes,source,true,true,false,true,expectedTables);
}
export function hostedLocalThtFourLayerPartsReviewSummary(bytes,source,expectedTables){
  return hostedFabricationSummary(bytes,source,true,true,false,true,expectedTables,true);
}
// Shared review-only model-datum verification. Mixed sides are explicitly opted in.
function validateModelDatumReviewParts(m,files,sourceDoc,decoder,parse,record,reject,{localEvidence=false,allowMixedSides=false}={}){
  const bom="REVIEW_ONLY-parts.csv",pos="REVIEW_ONLY-placement.csv",audit="REVIEW_ONLY-anchor-audit.json";
  const a=m.assemblyReview,p=parse(audit),rev=record["design.json"].sha256,cs=sourceDoc?.project?.components;
  const count=a?.count;
  if(!Number.isInteger(count)||count<1||count>100||!Array.isArray(cs)||cs.length!==count||
     a.scope!==(localEvidence?"local-evidence-model-datum-only-not-jlcpcb-cpl":"model-datum-only-not-jlcpcb-cpl")||a.revisionSha256!==rev||
     (localEvidence&&["sourceAuthenticityVerified","partIdentityVerified"].some(k=>a[k]!==false))||
     !Array.isArray(a.files)||a.files.length!==3||new Set(a.files).size!==3||[bom,pos,audit].some(n=>!a.files.includes(n))||
     p?.format!=="pcbwb-detached-review-anchor-audit"||p.version!==1||p.revisionSha256!==rev||
     p.reviewPartsCount!==count||p.reviewPartsPlacementParity!==true||
     [a,p].some(v=>v.anchorParity!==true||v.modelAngleParity!==true||["centroidVerified","rotationVerified","assemblyVerified","orderReady"].some(k=>v[k]!==false))||
     p.boardSha256!==record["reference.kicad_pcb"].sha256||p.reviewPartsSha256!==record[bom].sha256||
     p.placementSha256!==record[pos].sha256||!Array.isArray(p.placements)||p.placements.length!==count)reject();
  // These review tables are generated by the shared all-quoted CSV writer.
  // Reject other dialects, embedded control characters, and duplicate references.
  const table=(name,header)=>{
    const raw=decoder.decode(files[name]);
    if(!raw.endsWith("\r\n"))reject();
    const rows=raw.slice(0,-2).split("\r\n").map(line=>{
      if(!/^"(?:[^"\r\n]|"")*"(?:,"(?:[^"\r\n]|"")*")*$/.test(line))reject();
      return [...line.matchAll(/"((?:[^"\r\n]|"")*)"(?:,|$)/g)].map(v=>v[1].replaceAll('""','"'));
    });
    if(JSON.stringify(rows.shift())!==JSON.stringify(header)||rows.length!==count)reject();
    const map=new Map();
    for(const row of rows){
      if(row.length!==header.length||row[0]!=="REVIEW_ONLY_DO_NOT_ORDER"||row[1]!==rev||map.has(row[2]))reject();
      map.set(row[2],row);
    }
    return map;
  };
  const common=["Status","Revision SHA-256","Reference","LCSC"];
  const b=table(bom,[...common,"Manufacturer part","Value","Package","Quantity"]);
  const t=table(pos,[...common,"Model X mm (board center)","Model Y mm (up)","Model rotation deg (NOT JLCPCB)","Model side"]);
  const byRef=new Map(p.placements.map(v=>[v?.ref,v]));
  if(byRef.size!==count||new Set(cs.map(c=>c.ref)).size!==count||new Set(cs.map(c=>c.ref.toUpperCase())).size!==count)reject();
  const near=(v,w)=>Number.isFinite(v)&&Math.abs(v-w)<=0.000002;
  for(const c of cs){
    const v=byRef.get(c.ref),br=b.get(c.ref),tr=t.get(c.ref),pcb=c.pcb;
    if(!v||!br||!tr||!pcb||!/^C[1-9][0-9]{0,11}$/.test(c.lcsc)||br[3]!==c.lcsc||tr[3]!==c.lcsc||
       br[7]!=="1"||br.slice(4,7).some(x=>!x.trim()||x.length>256||/[\u0000-\u001f\u007f]/.test(x)||/^\s*[=+@-]/u.test(x))||
       !Number.isFinite(pcb.x)||!Number.isFinite(pcb.y)||![0,90,180,270].includes(pcb.rotation)||
       !["top","bottom"].includes(pcb.side??"top")||(!allowMixedSides&&(pcb.side??"top")!=="top")||
       tr[7]!==((pcb.side??"top")==="top"?"Top":"Bottom")||v.side!==tr[7]||
       [pcb.x,pcb.y,pcb.rotation].some((x,i)=>tr[i+4]!==String(x))||
       v.modelXmm!==pcb.x||v.modelYmm!==pcb.y||v.modelRotationDeg!==pcb.rotation||
       !near(v.kiCadXmm,100+pcb.x)||!near(v.kiCadYmm,pcb.y-100)||
       !Number.isFinite(v.kiCadRotationDeg)||Math.abs(((v.kiCadRotationDeg-pcb.rotation+180)%360+360)%360-180)>0.000002)reject();
  }
  return count;
}

// The expected CSV strings are generated from the current browser snapshot
// and catalog, using the same canonical CSV writer as the CLI.
function validateLocalThtModelDatumParts(m,files,sourceDoc,decoder,parse,record,reject,expectedTables){
  const bom="REVIEW_ONLY-parts.csv",pos="REVIEW_ONLY-placement.csv",audit="REVIEW_ONLY-anchor-audit.json";
  const a=m.assemblyReview,p=parse(audit),rev=record["design.json"].sha256,cs=sourceDoc.project.components;
  const count=cs.length;
  if(!Number.isInteger(count)||count<1||count>100||
     !expectedTables||typeof expectedTables.partsCsv!=="string"||typeof expectedTables.placementCsv!=="string"||
     decoder.decode(files[bom])!==expectedTables.partsCsv||decoder.decode(files[pos])!==expectedTables.placementCsv||
     a?.scope!=="local-tht-model-datum-only-not-jlcpcb-cpl"||a.revisionSha256!==rev||a.count!==count||
     ["sourceAuthenticityVerified","partIdentityVerified"].some(k=>a[k]!==false)||
     !Array.isArray(a.files)||a.files.length!==3||new Set(a.files).size!==3||[bom,pos,audit].some(n=>!a.files.includes(n))||
     p?.format!=="pcbwb-detached-review-anchor-audit"||p.version!==1||p.revisionSha256!==rev||
     p.reviewPartsCount!==count||p.reviewPartsPlacementParity!==true||
     p.boardSha256!==record["reference.kicad_pcb"].sha256||p.reviewPartsSha256!==record[bom].sha256||
     p.placementSha256!==record[pos].sha256||typeof p.kiCadPositionsSha256!=="string"||! /^[0-9a-f]{64}$/.test(p.kiCadPositionsSha256)||
     [a,p].some(v=>v.anchorParity!==true||v.modelAngleParity!==true||["centroidVerified","rotationVerified","assemblyVerified","orderReady"].some(k=>v[k]!==false))||
     !Array.isArray(p.placements)||p.placements.length!==count)reject();
  const byRef=new Map(p.placements.map(v=>[v?.ref,v]));
  if(byRef.size!==count||new Set(cs.map(c=>c.ref)).size!==count)reject();
  const near=(v,w)=>Number.isFinite(v)&&Math.abs(v-w)<=0.000002;
  for(const c of cs){
    const v=byRef.get(c.ref),pcb=c.pcb;
    if(!v||!pcb||!Number.isFinite(pcb.x)||!Number.isFinite(pcb.y)||
       ![0,90,180,270].includes(pcb.rotation)||(pcb.side??"top")!=="top"||v.side!=="Top"||
       v.modelXmm!==pcb.x||v.modelYmm!==pcb.y||v.modelRotationDeg!==pcb.rotation||
       !near(v.kiCadXmm,100+pcb.x)||!near(v.kiCadYmm,pcb.y-100)||
       !Number.isFinite(v.kiCadRotationDeg)||Math.abs(((v.kiCadRotationDeg-pcb.rotation+180)%360+360)%360-180)>0.000002)reject();
  }
  return count;
}

async function hostedFabricationSummary(bytes,source,partsReview,commonReview,localEvidence=false,localTht=false,expectedTables=null,localThtFour=false){
  if(localThtFour&&(!localTht||!commonReview||localEvidence))throw Error("Invalid local four-layer scope");
  const max=32*1024*1024, individual=4*1024*1024;
  const reject=()=>{throw Error("混在参考ZIPの内容照合に失敗しました")};
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>max||
     !(source instanceof Uint8Array)||!source.length||source.length>2000000)reject();
  const fixed=["design.json","reference.kicad_pcb","reference.kicad_dru","drc.json"];
  if(typeof partsReview!=="boolean")reject();
  if(partsReview)fixed.push("REVIEW_ONLY-parts.csv","REVIEW_ONLY-placement.csv","REVIEW_ONLY-anchor-audit.json");
  const fileCount=localThtFour?(partsReview?16:13):partsReview?14:11;
  const extra=commonReview?["review-manifest.json"]:["review-manifest.json","submitted-design.json","DO_NOT_ORDER.txt"];
  const zipCount=fileCount+extra.length;
  const seen=new Map();let total=0;
  const files=unzipSync(bytes,{filter:entry=>{
    const n=entry.name, size=entry.originalSize;
    if(seen.has(n)||(!fixed.includes(n)&&!extra.includes(n)&&!/^plots\/reference[\w.-]*$/.test(n))||
       !Number.isSafeInteger(size)||size<1||size>(n==="submitted-design.json"?2000000:individual))reject();
    seen.set(n,size);total+=size;
    if(total>max||seen.size>zipCount)reject();
    return true;
  }});
  if(seen.size!==zipCount||Object.keys(files).length!==zipCount||[...seen].some(([n,s])=>files[n]?.length!==s)||
     [...fixed,...extra].some(n=>!seen.has(n)))reject();
  const decoder=new TextDecoder("utf-8",{fatal:true});
  const parse=n=>JSON.parse(decoder.decode(files[n]));
  const sha=async v=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
  const submitted=files["submitted-design.json"];
  if(!commonReview&&(submitted.length!==source.length||submitted.some((b,i)=>b!==source[i])))reject();
  // JSON object key ordering and whitespace are not part of the normalized document.
  const stable=v=>v===null||typeof v!=="object"?JSON.stringify(v):
    Array.isArray(v)?"["+v.map(stable).join(",")+"]":
    "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}";
  const sourceDoc=JSON.parse(decoder.decode(source));
  if(stable(parse("design.json"))!==stable(sourceDoc))reject();
  const m=parse("review-manifest.json"),record=m?.files;
  if(m?.format!==(localTht?(localThtFour?(partsReview?"pcbwb-local-tht-four-layer-parts-review":"pcbwb-local-tht-four-layer-fabrication-review"):partsReview?"pcbwb-local-tht-parts-review":"pcbwb-local-tht-fabrication-review"):commonReview?"pcbwb-common-fabrication-review":"pcbwb-mixed-fabrication-review")||m.version!==1||m.status!=="review-only"||
     (commonReview&&m.independentDrcExecuted!==true)||
     m.orderReady!==false||m.manufacturingQualified!==false||
     !record||typeof record!=="object"||Array.isArray(record)||
     Object.hasOwn(m,"assemblyReview")!==partsReview||Object.keys(record).length!==fileCount||[...seen.keys()].filter(n=>!extra.includes(n)).some(n=>!Object.hasOwn(record,n)))reject();
  if(commonReview){
    const evidence=sourceDoc?.evidence,components=sourceDoc?.project?.components;
    if(!Array.isArray(evidence)||!Array.isArray(components))reject();
    const used=new Set(components.map(c=>c.lcsc));
    const ids=[...new Set(evidence.filter(e=>e?.registeredDraft!==true&&used.has(e?.candidate?.lcsc)).map(e=>e.candidate.lcsc))].sort();
    if(localTht){
      const scope=m.localThtReview,defs=sourceDoc.localParts;
      const localIds=[...new Set(components.filter(c=>Object.hasOwn(c,"localPartId")).map(c=>c.localPartId))].sort();
      if(sourceDoc.format!=="pcbwb-local-tht-common-review"||sourceDoc.version!==(localThtFour?2:1)||sourceDoc.project.schemaVersion!==(localThtFour?4:3)||
         (localThtFour&&sourceDoc.project.board?.copperLayerCount!==4)||
         !Array.isArray(defs)||!localIds.length||localIds.some(id=>typeof id!=="string"||!defs.some(p=>p.id===id))||
         ids.length||Object.hasOwn(m,"localEvidenceReview")||!scope||
         stable(scope.partIds)!==stable(localIds)||["sourceAuthenticityVerified","partIdentityVerified","assemblyVerified","orderReady"].some(k=>scope[k]!==false))reject();
    }else if(localEvidence){
      const scope=m.localEvidenceReview;
      if(!ids.length||!scope||Object.keys(scope).sort().join(",")!=="assemblyVerified,orderReady,partIdentityVerified,partIds,sourceAuthenticityVerified"||
         stable(scope.partIds)!==stable(ids)||["sourceAuthenticityVerified","partIdentityVerified","assemblyVerified","orderReady"].some(k=>scope[k]!==false))reject();
    }else if(ids.length||Object.hasOwn(m,"localEvidenceReview"))reject();
  }
  for(const [n,r] of Object.entries(record)){
    if(!seen.has(n)||extra.includes(n)||r?.bytes!==files[n].length||r.sha256!==await sha(files[n]))reject();
  }
  const g=m.gerber,d=m.drill;
  if(g?.outlineGeometryVerified!==true||g.orderReady!==false||d?.orderReady!==false||d.platingQualified!==false||
     Object.keys(g.layers??{}).sort().join(",")!==(localThtFour?"B.Cu,F.Cu,In1.Cu,In2.Cu":"B.Cu,F.Cu")||
     Object.keys(g.maskGeometry??{}).sort().join(",")!=="B.Mask,F.Mask")reject();
  const audited=[g.outlineIdentity,g.frontPasteGeometry,...Object.values(g.layers),...Object.values(g.maskGeometry)];
  const names=[d.file,...audited.map(v=>v?.file)];
  if(new Set(names).size!==(localThtFour?9:7)||names.some(n=>typeof n!=="string"||!Object.hasOwn(record,"plots/"+n))||
     d.sha256!==record["plots/"+d.file]?.sha256||
     audited.some(v=>v?.sha256!==record["plots/"+v?.file]?.sha256))reject();
  const routes=sourceDoc?.project?.routes;
  if(!Array.isArray(routes)||routes.some(r=>!Array.isArray(r?.waypoints)))reject();
  const expectedVias=routes.reduce((n,r)=>n+r.waypoints.filter(w=>w?.via).length,0);
  const holes=d.platedComponentHoles,vias=d.platedViaHoles;
  if(!Number.isSafeInteger(holes)||holes<(commonReview?0:1)||!Number.isSafeInteger(vias)||vias!==expectedVias||
     d.resolutionMm!==0.001||d.coordinateSystem!=="absolute metric; x=100+x_model, y=-100+y_model"||
     Object.values(g.layers).some(v=>v.platedPadFlashes!==holes||v.viaFlashes!==vias)||
     Object.values(g.maskGeometry).some(v=>v.platedPadOpenings!==holes||v.viaOpenings!==0))reject();
  if(commonReview){
    const smd=g.frontPasteGeometry?.padFlashes;
    const holeClass=holes?(vias?"mixed":"component-only"):(vias?"via-only":"drill-free");
    const mountClass=holes?(smd?"mixed":"tht-only"):"smd-only";
    if(!Number.isSafeInteger(smd)||smd<0||smd+holes===0||d.holeClass!==holeClass||d.file!=="reference.drl"||
       g.mountClass!==mountClass||g.frontPasteGeometry.stencilQualified!==false||g.frontPasteGeometry.orderReady!==false||
       m.documentSha256!==record["design.json"].sha256||m.boardSha256!==record["reference.kicad_pcb"].sha256||
       m.drc?.sha256!==record["drc.json"].sha256||m.drc?.rulesSha256!==record["reference.kicad_dru"].sha256)reject();
    for(const [c,k,n] of [["F.Cu","F.Mask",smd],["B.Cu","B.Mask",0]]){
      const copper=g.layers[c],mask=g.maskGeometry[k];
      if(copper.smdPadFlashes!==n||mask.smdPadOpenings!==n||mask.maskQualified!==false||mask.orderReady!==false)reject();
    }
  }
  const report=parse("drc.json"),drc=m.drc;
  if(!Array.isArray(report?.violations)||!Array.isArray(report.unconnected_items)||report.unconnected_items.length||
     report.violations.some(v=>v?.severity!=="warning")||drc?.errors!==0||drc.unconnected!==0||
     drc.findings!==report.violations.length||(!commonReview&&!decoder.decode(files["DO_NOT_ORDER.txt"]).includes("REVIEW ONLY")))reject();
  const summary={findings:drc.findings,files:fileCount,componentHoles:holes,viaHoles:vias};
  if(localThtFour){
    for(const layer of ["In1.Cu","In2.Cu"]){
      const c=g.layers[layer];
      if(c.smdPadFlashes!==0||!Number.isSafeInteger(c.tracks)||c.tracks<0)reject();
    }
    summary.copperLayers=4;
  }
  if(localTht){
    const net=m.netAudit,layers=Object.values(g.layers);
    if(holes<1||net?.serializedNetAssignmentsVerified!==true||net.gerberNetAttributesVerified!==false||
       net.orderReady!==false||["pads","tracks","vias"].some(k=>!Number.isSafeInteger(net[k])||net[k]<0)||
       net.pads!==holes+g.frontPasteGeometry.padFlashes||net.vias!==vias||
       layers.some(c=>c.regions!==0||!Number.isSafeInteger(c.tracks)||c.tracks<0)||
       net.tracks!==layers.reduce((n,c)=>n+c.tracks,0))reject();
    summary.localPartIds=[...m.localThtReview.partIds];
  }
  if(partsReview){
    summary.partsCount=localTht?validateLocalThtModelDatumParts(m,files,sourceDoc,decoder,parse,record,reject,expectedTables):
      validateModelDatumReviewParts(m,files,sourceDoc,decoder,parse,record,reject,{localEvidence});
    if(localEvidence)summary.localPartIds=[...m.localEvidenceReview.partIds];
  }
  return summary;
}

/** Review-only zoned plot archive: verify bytes, scope and reported audit bindings.
 * KiCad and independent plot geometry audits run on the server, not here. */
async function hostedZonePlotSummary(bytes,source,{fourLayer=false,includeSilk=false,includeParts=false,mixedSides=false,singleMount=false,localTht=false,withGeometry=false}={}){
  const reject=()=>{throw Error("銅箔参考ZIPの内容照合に失敗しました")};
  const max=32*1024*1024;
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>max||
     !(source instanceof Uint8Array)||!source.length||source.length>2000000)reject();
  if(typeof fourLayer!=="boolean"||typeof includeSilk!=="boolean"||typeof includeParts!=="boolean"||(includeParts&&!includeSilk&&!singleMount)||typeof mixedSides!=="boolean"||
     (mixedSides&&!fourLayer)||typeof singleMount!=="boolean"||(singleMount&&(!fourLayer||mixedSides))||
     typeof localTht!=="boolean"||(localTht&&(mixedSides||singleMount||includeSilk||includeParts))||
     typeof withGeometry!=="boolean"||(withGeometry&&!localTht))reject();
  const plotCount=(mixedSides||singleMount)?10:fourLayer?9:7,legendCount=includeSilk?2:0,zipCount=plotCount+legendCount+7+(includeParts?3:0);
  const fixed=["design.json","bare.kicad_pcb","reference.kicad_pcb","reference.kicad_dru","drc.json","DO_NOT_ORDER.txt"];
  const bom="REVIEW_ONLY-parts.csv",pos="REVIEW_ONLY-placement.csv",audit="REVIEW_ONLY-anchor-audit.json";
  if(includeParts)fixed.push(bom,pos,audit);
  const manifestName="review-manifest.json",seen=new Map();let total=0;
  const files=unzipSync(bytes,{filter:entry=>{
    const n=entry.name,s=entry.originalSize;
    if(seen.has(n)||(!fixed.includes(n)&&n!==manifestName&&!/^plots\/reference[A-Za-z0-9_.-]*$/.test(n)&&
       !(includeSilk&&/^legend\/reference[A-Za-z0-9_.-]*$/.test(n)))||
       !Number.isSafeInteger(s)||s<1||s>max)reject();
    seen.set(n,s);total+=s;
    if(total>max||seen.size>zipCount)reject();
    return true;
  }});
  if(seen.size!==zipCount||Object.keys(files).length!==zipCount||
     [...seen].some(([n,s])=>files[n]?.length!==s)||[...fixed,manifestName].some(n=>!seen.has(n)))reject();
  const decoder=new TextDecoder("utf-8",{fatal:true});
  const parse=n=>JSON.parse(decoder.decode(files[n]));
  const stable=v=>v===null||typeof v!=="object"?JSON.stringify(v):
    Array.isArray(v)?"["+v.map(stable).join(",")+"]":
    "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}";
  const request=JSON.parse(decoder.decode(source)),doc=localTht?request:request?.document,local=localTht?false:request?.localEvidence;
  if(localTht&&(doc?.format!=="pcbwb-local-tht-common-review"||doc.version!==(fourLayer?2:1)||
     (fourLayer&&doc.project?.board?.copperLayerCount!==4)||!Array.isArray(doc.localParts)||
     !Array.isArray(doc.project?.components)||!doc.project.components.some(c=>c?.localPartId)||
     doc.project.components.some(c=>Object.hasOwn(c,"localPartId")&&(!doc.localParts.some(p=>p.id===c.localPartId)))))reject();
  const zones=doc?.project?.zones;
  if(doc?.project?.schemaVersion!==(fourLayer?4:3)||typeof local!=="boolean"||((mixedSides||singleMount)&&local!==false)||!Array.isArray(zones)||!zones.length||zones.length>16||
     stable(doc)!==stable(parse("design.json")))reject();
  const m=parse(manifestName),record=m?.files;
  const identity=localTht?{format:fourLayer?"pcbwb-local-tht-four-layer-zone-plot-review":"pcbwb-local-tht-zone-plot-review",scope:"filled-board-plot-review-only"}:
    zoneReviewManifestIdentity({fourLayer,mixedSides,singleMount,includeSilk,includeParts,includeGerbers:true});
  if(localTht?(m?.localTht!==true||m.copperLayers!==(fourLayer?4:2)):Object.hasOwn(m,"localTht"))reject();
  if(m?.format!==identity.format||m.version!==1||m.scope!==identity.scope||
     m.localEvidence!==local||m.gerberVerified!==true||Object.hasOwn(m,"assemblyReview")!==includeParts||
     ["sourceModelParityVerified","partIdentityVerified","assemblyVerified","orderReady"].some(k=>m[k]!==false)||
     !record||typeof record!=="object"||Array.isArray(record)||Object.keys(record).length!==zipCount-1||
     [...seen.keys()].filter(n=>n!==manifestName).some(n=>!Object.hasOwn(record,n)))reject();
  const sha=async v=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
  for(const [n,r] of Object.entries(record)){
    if(n===manifestName||!seen.has(n)||r?.bytes!==files[n].length||r.sha256!==await sha(files[n]))reject();
  }
  const drc=parse("drc.json");
  if(m.drc?.errors!==0||m.drc.unconnected!==0||!Array.isArray(drc?.unconnected_items)||drc.unconnected_items.length||
     !Array.isArray(drc.violations)||drc.violations.some(v=>v?.severity!=="warning"))reject();
  const parity=m.zoneParity,layers={top:"F.Cu",bottom:"B.Cu",...(fourLayer?{inner1:"In1.Cu",inner2:"In2.Cu"}:{})};
  if(!Array.isArray(parity)||parity.length!==zones.length||
     new Set(zones.map(z=>z.id)).size!==zones.length||
     new Set(parity.map(z=>z?.id)).size!==zones.length)reject();
  for(const z of zones){
    const p=parity.find(v=>v?.id===z.id);
    if(!p||!Object.hasOwn(layers,z.layer)||p.layer!==layers[z.layer]||p.net!==z.net||
       !Number.isSafeInteger(p.filledPolygons)||p.filledPolygons<1)reject();
  }
  const evidence=m.plotEvidence,d=evidence?.drill,g=evidence?.gerber;
  if(evidence?.filledBoardSha256!==record["reference.kicad_pcb"].sha256||
     d?.orderReady!==false||d.platingQualified!==false||g?.orderReady!==false||g.outlineGeometryVerified!==true||
     Object.keys(g.layers??{}).sort().join(",")!==Object.values(layers).sort().join(",")||
     Object.keys(g.maskGeometry??{}).sort().join(",")!=="B.Mask,F.Mask")reject();
  for(const layer of Object.values(layers)){
    const expected=parity.filter(z=>z.layer===layer).reduce((n,z)=>n+z.filledPolygons,0);
    if(!Number.isSafeInteger(expected)||g.layers[layer]?.regions!==expected)reject();
  }
  const audits=[d,g.outlineIdentity,g.frontPasteGeometry,...Object.values(g.layers),...Object.values(g.maskGeometry)];
  if(singleMount&&!(["smd-only","tht-only"].includes(g.mountClass)))reject();
  if(mixedSides||singleMount){
    for(const [key,side] of [["frontPasteGeometry","Top"],["backPasteGeometry","Bot"]]){
      const p=g[key];
      if(p?.side!==side||p.orderReady!==false||p.stencilQualified!==false)reject();
    }
    audits.push(g.backPasteGeometry);
  }
  const names=audits.map(v=>"plots/"+v?.file);
  if(names.length!==plotCount||new Set(names).size!==plotCount||names.some((n,i)=>!n.startsWith("plots/")||!Object.hasOwn(record,n)||audits[i]?.sha256!==record[n].sha256))reject();
  const legends=[...seen.keys()].filter(n=>n.startsWith("legend/"));
  if(legends.length!==legendCount)reject();
  const summary={zoneCount:parity.length,findings:drc.violations.length,localEvidence:local};
  if(withGeometry){
    // Only parse the actual filled board after every archive member is hash-checked.
    summary.filledZones=filledZoneGeometry(decoder.decode(files["reference.kicad_pcb"]),doc.project,parity);
  }
  if(includeSilk){
    const silk=doc.project.silkscreen,rows=evidence.silkscreenParity;
    if(m.silkQualified!==false||m.copperLayers!==(fourLayer?4:2)||
       !Array.isArray(silk)||!silk.length||silk.some(l=>!["top","bottom"].includes(l?.layer))||
       !rows||Object.keys(rows).sort().join(",")!=="Bot,Top")reject();
    const used=new Set();
    for(const [side,layer] of [["Top","top"],["Bot","bottom"]]){
      const row=rows[side],count=silk.filter(l=>l.layer===layer).length;
      if(!row||!legends.includes(row.file)||used.has(row.file)||row.side!==side||
         row.strokes!==count||row.silkQualified!==false||row.orderReady!==false||
         row.sha256!==record[row.file].sha256)reject();
      used.add(row.file);
    }
    summary.silkStrokes={top:rows.Top.strokes,bottom:rows.Bot.strokes};
  }else if(Object.hasOwn(evidence,"silkscreenParity")||Object.hasOwn(m,"silkQualified"))reject();
  if(includeParts&&singleMount){
    const a=m.assemblyReview;
    if(a?.boardSha256!==record["reference.kicad_pcb"].sha256||
       a.partIdentityVerified!==false||a.sourceAuthenticityVerified!==false||
       typeof m.catalogSha256!=="string"||!/^[0-9a-f]{64}$/.test(m.catalogSha256))reject();
    summary.partsCount=validateModelDatumReviewParts(m,files,doc,decoder,parse,record,reject,{allowMixedSides:true});
  }else if(includeParts&&mixedSides){
    const a=m.assemblyReview;
    if(a?.boardSha256!==record['reference.kicad_pcb'].sha256||a.partIdentityVerified!==false||a.sourceAuthenticityVerified!==false||
       JSON.stringify(a.files)!==JSON.stringify([bom,pos,audit]))reject();
    summary.partCount=validateModelDatumReviewParts(m,files,doc,decoder,parse,record,reject,{allowMixedSides:true});
    const p=parse(audit),rows=parseReviewParts(decoder.decode(files[bom])),anchors=new Map(p.placements.map(v=>[v.ref,v]));
    const placements=rows.map(row=>({ref:row[2],lcsc:row[3],manufacturerPart:row[4],package:row[6],side:anchors.get(row[2])?.side,
      offsetXmm:null,offsetYmm:null,angleOffsetDeg:null,datumSource:null,orientationSource:null})).sort((a,b)=>a.ref<b.ref?-1:a.ref>b.ref?1:0);
    const manifestHash=await sha(files[manifestName]);
    summary.correctionSnapshot={mixedSides:true,anchor:p,bomRows:rows,outline:evidence.gerber.outlineIdentity,reviewManifestSha256:manifestHash};
    summary.correctionTemplate=validateTemplate({format:"pcbwb-common-artwork-assembly-correction-input",version:1,
      revisionSha256:a.revisionSha256,boardSha256:a.boardSha256,placements,reviewManifestSha256:manifestHash},false,"pcbwb-common-artwork-assembly-correction-input",true);
  }else if(includeParts){
    const a=m.assemblyReview,p=parse(audit),cs=doc.project.components,rev=record['design.json'].sha256,board=record['reference.kicad_pcb'].sha256;
    const count=a?.count;
    const flags=['centroidVerified','rotationVerified','assemblyVerified','orderReady'];
    if(!Number.isSafeInteger(count)||count<1||count>100||!Array.isArray(cs)||cs.length!==count||
       a.scope!=='model-datum-only-not-jlcpcb-cpl'||a.revisionSha256!==rev||a.boardSha256!==board||
       JSON.stringify(a.files)!==JSON.stringify([bom,pos,audit])||a.partIdentityVerified!==false||a.sourceAuthenticityVerified!==false||
       p?.format!=='pcbwb-detached-review-anchor-audit'||p.version!==1||p.revisionSha256!==rev||p.boardSha256!==board||
       p.reviewPartsSha256!==record[bom].sha256||p.placementSha256!==record[pos].sha256||p.reviewPartsCount!==count||p.reviewPartsPlacementParity!==true||
       [a,p].some(v=>v.anchorParity!==true||v.modelAngleParity!==true||flags.some(k=>v[k]!==false))||
       !Array.isArray(p.placements)||p.placements.length!==count)reject();
    const refs=new Set(cs.map(c=>c.ref)), actual=new Set(p.placements.map(v=>v?.ref));
    if(refs.size!==count||new Set(cs.map(c=>c.ref.toUpperCase())).size!==count||actual.size!==count||[...refs].some(ref=>!actual.has(ref)))reject();
    const rows=parseReviewParts(decoder.decode(files[bom]));
    const byRef=new Map(cs.map(c=>[c.ref,c])), anchors=new Map(p.placements.map(v=>[v.ref,v]));
    const placements=[];
    if(rows.length!==count)reject();
    for(const [status,revision,ref,lcsc,mpn,,pkg,quantity] of rows){
      const c=byRef.get(ref),v=anchors.get(ref),pcb=c?.pcb;
      if(!pcb||!v||status!=="REVIEW_ONLY_DO_NOT_ORDER"||revision!==rev||lcsc!==c.lcsc||
         !/^C[1-9][0-9]{0,11}$/.test(lcsc)||quantity!=="1"||
         [mpn,pkg].some(x=>!x.trim()||/[\u0000-\u001f\u007f]/.test(x))||
         (pcb.side??"top")!=="top"||v.side!=="Top"||![0,90,180,270].includes(pcb.rotation)||
         v.modelRotationDeg!==pcb.rotation||v.modelXmm!==pcb.x||v.modelYmm!==pcb.y)reject();
      byRef.delete(ref);
      placements.push({ref,lcsc,manufacturerPart:mpn,package:pkg,side:v.side,
        offsetXmm:null,offsetYmm:null,angleOffsetDeg:null,datumSource:null,orientationSource:null});
    }
    if(byRef.size)reject();
    placements.sort((a,b)=>a.ref<b.ref?-1:a.ref>b.ref?1:0);
    summary.partCount=count;
    summary.correctionSnapshot={anchor:p,bomRows:rows,outline:evidence.gerber.outlineIdentity,reviewManifestSha256:await sha(files[manifestName])};
    summary.correctionTemplate={format:"pcbwb-common-artwork-assembly-correction-input",version:1,
      revisionSha256:rev,boardSha256:board,placements,reviewManifestSha256:await sha(files[manifestName])};
  }
  return summary;
}

// Distinct raw local-identity envelope; never admit common, parts or bare scopes.
export function hostedLocalThtZonePlotSummary(bytes,source,{fourLayer=false,withGeometry=false}={}){
  return hostedZonePlotSummary(bytes,source,{fourLayer,localTht:true,withGeometry});
}

export function hostedCommonZonePlotSummary(bytes,source,{fourLayer=false}={}){
  return hostedZonePlotSummary(bytes,source,{fourLayer});
}

// Explicit single-mount scope: both paste plots, frozen evidence, no assembly or silk.
export function hostedCommonSingleFourZonePlotSummary(bytes,source){
  return hostedZonePlotSummary(bytes,source,{fourLayer:true,singleMount:true});
}

// Explicit single-mount artwork scope; parts and legacy scopes remain separate.
export function hostedCommonSingleFourZonedSilkPlotSummary(bytes,source){
  return hostedZonePlotSummary(bytes,source,{fourLayer:true,singleMount:true,includeSilk:true});
}

// Explicit single-mount artwork and reference placement tables; no CPL qualification.
export function hostedCommonSingleFourZonedSilkPartsSummary(bytes,source){
  return hostedZonePlotSummary(bytes,source,{fourLayer:true,singleMount:true,includeSilk:true,includeParts:true});
}

// Distinct scope: mixed mounting faces, both paste plots, registered evidence only.
export function hostedCommonMixedFourZonePlotSummary(bytes,source){
  return hostedZonePlotSummary(bytes,source,{fourLayer:true,mixedSides:true});
}

// Mixed mounting faces plus both legend faces, frozen evidence only.
export function hostedCommonMixedFourZonedSilkPlotSummary(bytes,source){
  return hostedZonePlotSummary(bytes,source,{fourLayer:true,mixedSides:true,includeSilk:true});
}

// Explicit mixed-side parts archive and exact-revision blank correction template; no factory approval.
export function hostedCommonMixedFourZonedSilkPartsSummary(bytes,source){
  return hostedZonePlotSummary(bytes,source,{fourLayer:true,mixedSides:true,includeSilk:true,includeParts:true});
}

// Deliberately separate scope; legacy zone-only callers cannot accept legend archives.
export function hostedCommonZonedSilkPlotSummary(bytes,source,{fourLayer=false}={}){
  return hostedZonePlotSummary(bytes,source,{fourLayer,includeSilk:true});
}


// Explicit parts-only extension; ordinary plot callers remain strict.
export function hostedCommonArtworkPartsSummary(bytes,source,{fourLayer=false}={}){
  return hostedZonePlotSummary(bytes,source,{fourLayer,includeSilk:true,includeParts:true});
}

/** Admit only the five-file corrected tables archive, bound to the previously
 * checked parts archive and exact complete evidence. No factory qualification. */
export function hostedCommonCorrectionSummary(bytes,input,snapshot){
  return commonTableSummary(bytes,input,snapshot,null);
}

export function hostedCommonMixedZonedSilkCorrectionSummary(bytes,input,snapshot){
  return commonTableSummary(bytes,input,snapshot,null,true);
}

export async function hostedCommonVariantSummary(bytes,input,snapshot,selection){
  const expected=collectCommonVariant(input,selection?.excludedRefs);
  if(!selection||Object.keys(selection).length!==Object.keys(expected).length||
     Object.keys(expected).some(k=>JSON.stringify(selection[k])!==JSON.stringify(expected[k])))
    throw Error("DNP選択が補正入力と一致しません");
  return commonTableSummary(bytes,input,snapshot,expected);
}

async function commonTableSummary(bytes,input,snapshot,selection,mixedSides=false){
  const reject=()=>{throw Error("補正済みBOM/CPLの内容照合に失敗しました")};
  if((snapshot?.mixedSides??false)!==mixedSides||(mixedSides&&selection))reject();
  input=validateTemplate(input,true,"pcbwb-common-artwork-assembly-correction-input",mixedSides);
  const max=32*1024*1024;
  const bom="REVIEW_ONLY-JLCPCB-BOM.csv",cpl="REVIEW_ONLY-JLCPCB-CPL.csv",reportName="correction-review.json",manifestName="review-manifest.json";
  const names=[bom,cpl,reportName,manifestName,"DO_NOT_ORDER.txt",...(selection?["assembly-variant.json"]:[])];
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>max||!snapshot?.anchor||!Array.isArray(snapshot.bomRows)||!snapshot.outline)reject();
  const seen=new Map();let total=0;
  const files=unzipSync(bytes,{filter:e=>{
    if(!names.includes(e.name)||seen.has(e.name)||!Number.isSafeInteger(e.originalSize)||e.originalSize<1||e.originalSize>max)reject();
    seen.set(e.name,e.originalSize);total+=e.originalSize;if(total>max)reject();return true;
  }});
  if(seen.size!==names.length||Object.keys(files).length!==names.length||names.some(n=>!seen.has(n)||files[n]?.length!==seen.get(n)))reject();
  const decoder=new TextDecoder("utf-8",{fatal:true}),read=n=>decoder.decode(files[n]),parse=n=>JSON.parse(read(n));
  const sha=async v=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
  const m=parse(manifestName),p=parse(reportName),a=snapshot.anchor,f=p?.anchorAudit;
  const flags=["centroidVerified","rotationVerified","assemblyVerified","orderReady","sourceAuthenticated","partIdentityVerified"];
  const binding=["revisionSha256","boardSha256","reviewManifestSha256"];
  const anchorKeys=["format","version","revisionSha256","boardSha256","placementSha256","reviewPartsSha256","reviewPartsCount","reviewPartsPlacementParity","anchorParity","modelAngleParity","centroidVerified","rotationVerified","assemblyVerified","orderReady"];
  const count=input.placements.length;
  const isHash=s=>typeof s==="string"&&/^[0-9a-f]{64}$/.test(s);
  const exact=(o,k)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(n=>Object.hasOwn(o,n));
  const omitted=new Set(selection?.excludedRefs??[]), retained=count-omitted.size;
  if(selection){
    const actual=parse("assembly-variant.json");
    if(!exact(actual,Object.keys(selection))||Object.keys(selection).some(k=>JSON.stringify(actual[k])!==JSON.stringify(selection[k]))||
       m?.sourceCount!==count||JSON.stringify(m.excludedRefs)!==JSON.stringify(selection.excludedRefs)||
       m.physicalDesignChanged!==false||m.pasteAdjusted!==false||
       !exact(m.fullTableSha256,[bom,cpl])||!Object.values(m.fullTableSha256).every(isHash))reject();
  }
  if((m?.mixedSides??false)!==mixedSides||(p?.mixedSides??false)!==mixedSides||
     m?.format!==(selection?"pcbwb-common-jlcpcb-variant-review":"pcbwb-common-jlcpcb-table-review")||m.version!==1||
     m.scope!==(selection?"jlcpcb-headers-dnp-selection-review-only":"jlcpcb-headers-review-only")||
     m.count!==retained||m.coordinateUnits!=="mm"||m.rotationConvention!=="counterclockwise degrees, candidate only"||
     [...flags,"factoryOriginVerified","stockVerified"].some(k=>m[k]!==false)||
     p?.format!=="pcbwb-common-artwork-assembly-correction-review"||p.version!==1||
     p.coordinateFrame!=="KiCad POS absolute X right Y up; archived Gerber outline matches model frame"||
     [...flags,"freshIndependentDrc","freshGerberAudit"].some(k=>p[k]!==false)||
     p.freshIndependentPosAudit!==true||p.freshGerberOutlineAudit!==true||p.sideSpecificAngleOffset!==true||
     binding.some(k=>m[k]!==input[k]||p[k]!==input[k])||snapshot.reviewManifestSha256!==input.reviewManifestSha256||
     a.revisionSha256!==input.revisionSha256||a.boardSha256!==input.boardSha256||
     !isHash(a.reviewPartsSha256)||!isHash(a.placementSha256)||m.sourceBomSha256!==a.reviewPartsSha256||
     m.sourcePlacementSha256!==a.placementSha256||p.bomSha256!==a.reviewPartsSha256||p.placementSha256!==a.placementSha256||
     !f||anchorKeys.some(k=>f[k]!==a[k])||a.reviewPartsCount!==count||
     [a,f].some(v=>["anchorParity","modelAngleParity","reviewPartsPlacementParity"].some(k=>v[k]!==true))||
     !p.gerberOutlineFrame||p.gerberOutlineFrame.posAndGerberOutlineFrameVerified!==true||
     p.gerberOutlineFrame.factoryOriginVerified!==false||p.gerberOutlineFrame.file!=="plots/"+snapshot.outline.file||
     p.gerberOutlineFrame.sha256!==snapshot.outline.sha256||
     JSON.stringify(p.gerberOutlineFrame.modelCenterInPosAndGerberMm)!=="[100,-100]"||
     !exact(m.files,names.filter(n=>n!==manifestName)))reject();
  for(const [n,v] of Object.entries(m.files)){
    if(!exact(v,["bytes","sha256"])||v.bytes!==files[n].length||v.sha256!==await sha(files[n]))reject();
  }
  if(!read("DO_NOT_ORDER.txt").includes("Do not upload for ordering"))reject();
  const maps=[a.placements,f.placements,p.placements].map(rows=>{
    if(!Array.isArray(rows)||rows.length!==count)reject();
    const map=new Map(rows.map(v=>[v?.ref,v]));if(map.size!==count)reject();return map;
  });
  const [old,fresh,corrected]=maps;
  const source=new Map(snapshot.bomRows.map(row=>[row[2],row]));
  const b=new Map(),c=new Map();
  for(const row of parseReviewParts(read(bom),["Comment","Designator","Footprint","JLCPCB Part #"])){if(b.has(row[1]))reject();b.set(row[1],row);}
  for(const row of parseReviewParts(read(cpl),["Designator","Mid X","Mid Y","Layer","Rotation"])){if(c.has(row[0]))reject();c.set(row[0],row);}
  if(source.size!==count||b.size!==retained||c.size!==retained||snapshot.bomRows.length!==count)reject();
  const coord=["modelXmm","modelYmm","modelRotationDeg","kiCadXmm","kiCadYmm","kiCadRotationDeg"];
  const near=(v,w)=>Number.isFinite(v)&&Math.abs(v-w)<=0.0000011;
  const angleNear=(v,w)=>Number.isFinite(v)&&v>=0&&v<360&&Math.abs(((v-w+180)%360+360)%360-180)<=0.0000011;
  const decimal=v=>/^-?\d+\.\d{6}$/.test(v)&&Number.isFinite(Number(v));
  for(const e of input.placements){
    const o=old.get(e.ref),n=fresh.get(e.ref),q=corrected.get(e.ref),r=source.get(e.ref),br=b.get(e.ref),cr=c.get(e.ref);
    if(!o||!n||!q||!r||!(e.side==="Top"||(mixedSides&&e.side==="Bottom"))||[o,n,q].some(v=>v.side!==e.side)||
       coord.some(k=>!Number.isFinite(o[k])||o[k]!==n[k])||![0,90,180,270].includes(o.modelRotationDeg)||
       q.lcsc!==e.lcsc||!exact(q.correction,Object.keys(e))||Object.keys(e).some(k=>q.correction[k]!==e[k])||
       r[3]!==e.lcsc||r[4]!==e.manufacturerPart||r[6]!==e.package)reject();
    const x=e.side==="Bottom"?-e.offsetXmm:e.offsetXmm,y=e.offsetYmm,[dx,dy]=[[x,y],[-y,x],[-x,-y],[y,-x]][o.modelRotationDeg/90];
    const angle=((o.modelRotationDeg+e.angleOffsetDeg)%360+360)%360;
    if(!near(q.candidateXmm,o.kiCadXmm+dx)||!near(q.candidateYmm,o.kiCadYmm+dy)||
       !angleNear(q.candidateRotationDeg,angle))reject();
    if(omitted.has(e.ref)){if(br||cr)reject();continue;}
    if(!br||!cr||br[0]!==r[5]||br[2]!==e.package||br[3]!==e.lcsc||cr[3]!==e.side||
       ![cr[1],cr[2],cr[4]].every(decimal)||!near(Number(cr[1]),q.candidateXmm)||
       !near(Number(cr[2]),q.candidateYmm)||!angleNear(Number(cr[4]),q.candidateRotationDeg))reject();
  }
  return {count:retained,orderReady:false};
}


// Verify the exact hosted detached-model review archive before offering it as a download.
// These are consistency checks, not a signature or a new independent DRC run.
export async function hostedDetachedModelPlotSummary(bytes,source){
  return modelPlotSummary(bytes,source,false);
}
export async function hostedCommonSideModelPlotSummary(bytes,source){
  return modelPlotSummary(bytes,source,true);
}
export async function hostedCommonSideCombinedSummary(bytes,source){
  return modelPlotSummary(bytes,source,true,true);
}
async function modelPlotSummary(bytes,source,common,combined=false){
  const reject=()=>{throw Error("両面設計の参考ZIP内部照合に失敗しました")};
  const max=32*1024*1024;
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>max||
     !(source instanceof Uint8Array)||!source.length||source.length>2000000)reject();
  const inputs=["model.json","catalog.json","footprints.json","reference-4layer.kicad_pcb","reference-4layer.kicad_dru"];
  if(common)inputs.push("common-design.json");
  const sourceName=common?"source-request.json":"source-project.json";
  const previewNames=["REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv","corrections-review.json","preview-manifest.json"];
  const fixed=[sourceName,...inputs.map(n=>"review/"+n),
    ...["manifest.json","model-provenance.json","drc.json","DO_NOT_ORDER.txt","model-gerber-audit.json"].map(n=>"review/"+n),
    ...(common&&!combined?[]:["anchor-audit.json","review-parts.csv","review-placement.csv"].map(n=>"assembly-review/"+n)),
    ...(combined?["combined-manifest.json",...previewNames.map(n=>"assembly-preview/"+n)]:[])];
  const seen=new Map();let total=0;
  const files=unzipSync(bytes,{filter:entry=>{
    const n=entry.name,s=entry.originalSize;
    if(seen.has(n)||(!fixed.includes(n)&&!/^review\/plots\/[A-Za-z0-9][A-Za-z0-9_.-]{0,179}$/.test(n))||
       !Number.isSafeInteger(s)||s<1||s>max)reject();
    seen.set(n,s);total+=s;
    if(total>max||seen.size>fixed.length+16)reject();
    return true;
  }});
  if(seen.size<fixed.length+11||Object.keys(files).length!==seen.size||
     [...seen].some(([n,s])=>files[n]?.length!==s)||fixed.some(n=>!seen.has(n)))reject();
  const sha=async v=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
  const digests=Object.fromEntries(await Promise.all([...seen.keys()].map(async n=>[n,await sha(files[n])])));
  const decoder=new TextDecoder("utf-8",{fatal:true}),parse=n=>JSON.parse(decoder.decode(files[n]));
  const stable=v=>v===null||typeof v!=="object"?JSON.stringify(v):
    Array.isArray(v)?"["+v.map(stable).join(",")+"]":
    "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}";
  const record=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
  const exact=(v,expected)=>record(v)&&Object.keys(v).length===Object.keys(expected).length&&
    Object.entries(expected).every(([k,h])=>Object.hasOwn(v,k)&&v[k]===h);
  const flags=(v,positive,negative)=>record(v)&&positive.every(k=>v[k]===true)&&negative.every(k=>v[k]===false);
  if(digests[sourceName]!==await sha(source))reject();
  const submitted=JSON.parse(decoder.decode(source));
  if(common){
    if(!record(submitted)||Object.keys(submitted).length!==(combined?3:2)||!Object.hasOwn(submitted,"document")||
       (combined&&(!Object.hasOwn(submitted,"corrections")||!record(submitted.corrections)))||typeof submitted.localEvidence!=="boolean"||
       submitted.document?.format!=="pcbwb-persistent-mixed-review"||submitted.document.version!==1||
       submitted.document.project?.schemaVersion!==4||submitted.document.project.board?.copperLayerCount!==4||
       stable(submitted.document)!==stable(parse("review/common-design.json"))||
       stable({...submitted.document.project,schemaVersion:2})!==stable(parse("review/model.json")))reject();
  }else if(stable(submitted)!==stable(parse("review/model.json")))reject();
  const m=parse("review/manifest.json"),p=parse("review/model-provenance.json"),a=parse("review/model-gerber-audit.json");
  const no=["orderReady","sourceModelParityVerified","assemblyVerified"];
  const yes=["modelGerberGeometryVerified","modelDrillInventoryVerified","modelNetAssignmentsVerified"];
  const review=n=>digests["review/"+n];
  const plotNames=[...seen.keys()].filter(n=>n.startsWith("review/plots/"));
  const plots=Object.fromEntries(plotNames.map(n=>[n.slice("review/plots/".length),digests[n]]));
  const layers=["F.Cu","In1.Cu","In2.Cu","B.Cu","F.Mask","B.Mask","F.Paste","B.Paste","F.SilkS","B.SilkS","Edge.Cuts"];
  if(!flags(m,["independentDrcExecuted"],[...no,"stackupQualified"])||m.format!=="pcbwb-detached-four-layer-review"||m.version!==1||
     !exact(m.files,plots)||!record(m.layers)||Object.keys(m.layers).length!==layers.length||
     layers.some(k=>!Object.hasOwn(m.layers,k)||!record(m.layers[k])||
       !Object.hasOwn(plots,m.layers[k].file)||m.layers[k].sha256!==plots[m.layers[k].file])||
     new Set(layers.map(k=>m.layers[k].file)).size!==layers.length||
     !exact(m.inputSha256,{board:review("reference-4layer.kicad_pcb"),rules:review("reference-4layer.kicad_dru")})||
     m.drcSha256!==review("drc.json"))reject();
  const drc=parse("review/drc.json");
  if(!Array.isArray(drc?.violations)||drc.violations.some(v=>v?.severity!=="warning")||
     !Array.isArray(drc.unconnected_items)||drc.unconnected_items.length||
     (drc.schematic_parity!=null&&(!Array.isArray(drc.schematic_parity)||drc.schematic_parity.length)))reject();
  if(!flags(p,yes,no)||p.format!=="pcbwb-detached-model-review"||p.version!==1||
     !exact(p.inputs,Object.fromEntries(inputs.map(n=>[n,review(n)])))||
     p.reviewManifestSha256!==review("manifest.json")||p.modelGerberAuditSha256!==review("model-gerber-audit.json")||
     !flags(a,yes,no)||a.format!=="pcbwb-detached-model-gerber-audit"||a.version!==1||
     a.modelSha256!==review("model.json")||a.footprintsSha256!==review("footprints.json")||
     a.boardSha256!==review("reference-4layer.kicad_pcb")||a.reviewManifestSha256!==review("manifest.json")||
     !flags(a.audit,[],["orderReady"])||
     !flags(a.audit.modelNetParity,["serializedNetAssignmentsVerified"],["gerberNetAttributesVerified","orderReady"])||
     !flags(a.audit.modelDrillParity,[],["orderReady"]))reject();
  if(common){
    if(p.commonDocumentSha256!==review("common-design.json"))reject();
    if(!combined)return {layers:layers.length,plotFiles:plotNames.length,findings:drc.violations.length,orderReady:false};
  }
  const anchor=parse("assembly-review/anchor-audit.json");
  if(!flags(anchor,["anchorParity","modelAngleParity","reviewPartsPlacementParity"],[...no,"centroidVerified","rotationVerified"])||
     anchor.format!=="pcbwb-detached-review-anchor-audit"||anchor.version!==1)reject();
  const bindings={revisionSha256:review("model.json"),boardSha256:review("reference-4layer.kicad_pcb"),
    catalogSha256:review("catalog.json"),footprintsSha256:review("footprints.json"),
    modelProvenanceSha256:review("model-provenance.json"),reviewManifestSha256:review("manifest.json"),
    reviewPartsSha256:digests["assembly-review/review-parts.csv"],placementSha256:digests["assembly-review/review-placement.csv"]};
  if(Object.entries(bindings).some(([k,h])=>anchor[k]!==h))reject();
  if(combined){
    const summary=parse("combined-manifest.json"),correction=parse("assembly-preview/corrections-review.json");
    const all=Object.fromEntries(Object.entries(digests).filter(([n])=>n!=="combined-manifest.json"));
    if(summary?.format!=="pcbwb-common-side-combined-review"||summary.version!==1||
       summary.status!=="REVIEW_ONLY_DO_NOT_ORDER"||
       !flags(summary,[],["orderReady","assemblyVerified","factoryOriginVerified","partIdentityVerified","stockVerified"])||
       !exact(summary.files,all))reject();
    const cross={...bindings,commonDocumentSha256:review("common-design.json"),
      modelGerberAuditSha256:review("model-gerber-audit.json"),bomSha256:bindings.reviewPartsSha256};
    delete cross.catalogSha256;delete cross.reviewPartsSha256;
    if(!record(correction)||Object.entries(cross).some(([k,h])=>correction[k]!==h)||
       correction.gerberOutlineFrame?.file!=="plots/"+m.layers["Edge.Cuts"].file||
       correction.gerberOutlineFrame?.sha256!==plots[m.layers["Edge.Cuts"].file])reject();
    const subset=Object.fromEntries(previewNames.map(n=>[n,files["assembly-preview/"+n]]));
    subset[sourceName]=files[sourceName];
    const assembly=await assemblySummary(null,source,subset);
    return {layers:layers.length,plotFiles:plotNames.length,findings:drc.violations.length,count:assembly.count,orderReady:false};
  }
  return {layers:layers.length,plotFiles:plotNames.length,orderReady:false};
}


// Common-side stateless assembly API: exact request echo and bounded ZIP,
// review-only identity/coordinate parity. Hashes do not authenticate suppliers.
export async function hostedCommonSideAssemblySummary(bytes,source){
  return assemblySummary(bytes,source);
}
export async function hostedCommonSingleFourCorrectionSummary(bytes,source){
  return assemblySummary(bytes,source,null,false,true);
}
export async function hostedCommonSingleFourZonedCorrectionSummary(bytes,source){
  return assemblySummary(bytes,source,null,false,true,true);
}
export async function hostedCommonSingleFourZonedSilkCorrectionSummary(bytes,source){
  return assemblySummary(bytes,source,null,false,true,true,true);
}
async function assemblySummary(bytes,source,providedFiles=null,mixed=false,single=false,zoned=false,silk=false){
  const commonFour=mixed||single;
  const reject=()=>{throw Error("両面実装参考ZIPの内容照合に失敗しました")};
  const max=32*1024*1024,dec=new TextDecoder("utf-8",{fatal:true});
  const exact=(o,keys)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
  const sha=async v=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
  const hash=v=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
  const description=v=>typeof v==="string"&&v.trim().length>0&&[...v].length<=500;
  const number=(v,max)=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=max;
  const fields=["offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"];
  const identities=["ref","lcsc","manufacturerPart","package","side"];
  if(!(source instanceof Uint8Array)||source.length>2000000||(!providedFiles&&(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>max)))reject();
  const req=JSON.parse(dec.decode(source)),doc=req.document,cs=doc?.project?.components;
  if(!exact(req,single?(silk?["document","corrections","zoned","silk"]:zoned?["document","corrections","zoned"]:["document","corrections"]):["document","localEvidence","corrections"])||(!single&&typeof req.localEvidence!=="boolean")||
     (single&&(doc?.project?.board?.copperLayerCount!==4||(zoned?(req.zoned!==true||!Array.isArray(doc.project.zones)||!doc.project.zones.length):!!doc.project.zones?.length)||(silk?(req.silk!==true||!Array.isArray(doc.project.silkscreen)||!doc.project.silkscreen.length):(Object.hasOwn(doc.project,"silkscreen")||Object.hasOwn(doc.project,"silkLabels")))))||
     doc?.project?.schemaVersion!==4||!Array.isArray(cs)||!cs.length||cs.length>100)reject();
  const components=new Map(cs.map(c=>[c.ref,c]));
  if(components.size!==cs.length)reject();
  const template=t=>{
    const binding=single?["revisionSha256","boardSha256","catalogSha256","bomSha256","placementSha256","inputDocumentSha256"]:mixed?["revisionSha256","boardSha256","catalogSha256"]:["inputDocumentSha256","commonDocumentSha256","footprintsSha256"];
    if(!exact(t,["format","version","placements",...binding,...(commonFour?[]:["orderReady","localEvidence"])])||
       t.format!==(single?(silk?"pcbwb-common-single-mount-four-layer-zoned-silk-correction-input":zoned?"pcbwb-common-single-mount-four-layer-zone-correction-input":"pcbwb-common-single-mount-four-layer-correction-input"):mixed?"pcbwb-common-mixed-four-layer-correction-input":"pcbwb-hosted-common-side-correction-input")||t.version!==1||
       (!single&&(mixed?req.localEvidence!==false:(t.orderReady!==false||t.localEvidence!==req.localEvidence)))||!binding.every(k=>hash(t[k]))||
       !Array.isArray(t.placements)||t.placements.length!==cs.length)reject();
    const refs=new Set();
    for(const e of t.placements){
      const c=components.get(e?.ref);
      if(!exact(e,[...identities,...fields])||!c||refs.has(e.ref)||e.lcsc!==c.lcsc||
         !/^C[1-9][0-9]{0,11}$/.test(e.lcsc)||!description(e.manufacturerPart)||!description(e.package)||
         e.side!==(c.pcb.side==="bottom"?"Bottom":"Top"))reject();
      if(req.corrections===null?fields.some(k=>e[k]!==null):
         !number(e.offsetXmm,100)||!number(e.offsetYmm,100)||!number(e.angleOffsetDeg,360)||
         !description(e.datumSource)||!description(e.orientationSource))reject();
      refs.add(e.ref);
    }
    return t;
  };
  const bom="REVIEW_ONLY-JLCPCB-BOM.csv",cpl="REVIEW_ONLY-JLCPCB-CPL.csv",report="corrections-review.json",manifest="preview-manifest.json";
  const names=req.corrections===null?["source-request.json","corrections-template.json"]:["source-request.json",bom,cpl,report,manifest];
  const seen=new Map();let total=0;
  const files=providedFiles??unzipSync(bytes,{filter:e=>{
    if(!names.includes(e.name)||seen.has(e.name)||!Number.isSafeInteger(e.originalSize)||e.originalSize<1||e.originalSize>max)reject();
    seen.set(e.name,e.originalSize);total+=e.originalSize;if(total>max)reject();return true;
  }});
  if(Object.keys(files).length!==names.length||
     (providedFiles?names.some(n=>!(files[n] instanceof Uint8Array)||!files[n].length):
       seen.size!==names.length||names.some(n=>!seen.has(n)||files[n]?.length!==seen.get(n))))reject();
  const echo=files["source-request.json"];
  if(echo.length!==source.length||!echo.every((v,i)=>v===source[i]))reject();
  const parse=n=>JSON.parse(dec.decode(files[n]));
  if(req.corrections===null)return {template:template(parse("corrections-template.json")),count:cs.length,orderReady:false};
  const t=template(req.corrections),m=parse(manifest),p=parse(report);
  const flags=["orderReady","assemblyVerified","partIdentityVerified","stockVerified"];
  const binding=commonFour?["boardSha256","catalogSha256"]:["commonDocumentSha256","footprintsSha256"];
  if(m?.format!==(single?(silk?"pcbwb-common-single-mount-four-layer-zoned-silk-jlcpcb-csv-preview":zoned?"pcbwb-common-single-mount-four-layer-zone-jlcpcb-csv-preview":"pcbwb-common-single-mount-four-layer-jlcpcb-csv-preview"):mixed?"pcbwb-common-mixed-four-layer-jlcpcb-csv-preview":"pcbwb-common-side-jlcpcb-csv-preview")||m.version!==1||m.status!=="REVIEW_ONLY_DO_NOT_ORDER"||
     m.units!=="mm"||m.referenceCount!==cs.length||[...flags,"factoryOriginVerified"].some(k=>m[k]!==false)||
     p?.format!==(single?(silk?"pcbwb-common-single-mount-four-layer-zoned-silk-correction-review":zoned?"pcbwb-common-single-mount-four-layer-zone-correction-review":"pcbwb-common-single-mount-four-layer-correction-review"):mixed?"pcbwb-common-mixed-four-layer-correction-review":"pcbwb-common-side-assembly-correction-review")||p.version!==1||
     (silk&&[m,p].some(v=>v.freshSilkscreenParity!==true||v.silkQualified!==false))||
     (commonFour&&(p.freshIndependentFabricationReview!==true||p.factoryOriginVerified!==false||
       ["centroidVerified","rotationVerified","sourceAuthenticated"].some(k=>m[k]!==false)||
       m.commonDocumentSha256!==t.revisionSha256||p.revisionSha256!==t.revisionSha256))||
     [...flags,"sourceAuthenticated","centroidVerified","rotationVerified"].some(k=>p[k]!==false)||
     p.freshIndependentPosAudit!==true||p.freshGerberOutlineAudit!==true||p.sideSpecificAngleOffset!==true||
     p.gerberOutlineFrame?.posAndGerberOutlineFrameVerified!==true||p.gerberOutlineFrame.factoryOriginVerified!==false||
     JSON.stringify(p.gerberOutlineFrame.modelCenterInPosAndGerberMm)!=="[100,-100]"||
     binding.some(k=>m[k]!==t[k]||p[k]!==t[k])||!exact(m.files,[bom,cpl,report]))reject();
  if(single&&(p.bomSha256!==t.bomSha256||p.placementSha256!==t.placementSha256||
     p.anchorAudit?.boardSha256!==t.boardSha256||p.anchorAudit?.revisionSha256!==t.revisionSha256||
     p.anchorAudit?.reviewPartsSha256!==t.bomSha256||p.anchorAudit?.placementSha256!==t.placementSha256||
     p.anchorAudit?.anchorParity!==true||p.anchorAudit?.modelAngleParity!==true||
     p.anchorAudit?.reviewPartsPlacementParity!==true||p.anchorAudit?.orderReady!==false||
     !hash(m.outlineSha256)||m.outlineSha256!==p.gerberOutlineFrame.sha256||
     Math.abs(Number(p.gerberOutlineFrame.outlineGeometry?.widthMm)-doc.project.board.width)>0.0000011||
     Math.abs(Number(p.gerberOutlineFrame.outlineGeometry?.heightMm)-doc.project.board.height)>0.0000011||
     !Number.isFinite(Number(p.gerberOutlineFrame.outlineGeometry?.widthMm))||
     !Number.isFinite(Number(p.gerberOutlineFrame.outlineGeometry?.heightMm))))reject();
  for(const n of [bom,cpl,report])if(m.files[n]!==await sha(files[n]))reject();
  const map=(rows,key)=>{
    const result=new Map();
    if(!Array.isArray(rows)||rows.length!==cs.length)reject();
    for(const row of rows){const ref=key(row);if(!components.has(ref)||result.has(ref))reject();result.set(ref,row);}
    return result;
  };
  const corrected=map(p.placements,v=>v?.ref),anchors=map(p.anchorAudit?.placements,v=>v?.ref);
  const br=map(parseReviewParts(dec.decode(files[bom]),["Comment","Designator","Footprint","LCSC Part #"]),v=>v[1]);
  const cr=map(parseReviewParts(dec.decode(files[cpl]),["Designator","Mid X","Mid Y","Layer","Rotation"]),v=>v[0]);
  const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=0.0000011;
  const decimal=v=>typeof v==="string"&&/^-?\d+(?:\.\d+)?$/.test(v)?Number(v):NaN;
  const angle=(v,w)=>Number.isFinite(v)&&v>=0&&v<360&&Math.abs(((v-w+180)%360+360)%360-180)<=0.0000011;
  const board=doc.project.board;
  for(const e of t.placements){
    const c=components.get(e.ref),q=corrected.get(e.ref),a=anchors.get(e.ref),b=br.get(e.ref),row=cr.get(e.ref);
    const rot=((c.pcb.rotation%360)+360)%360;
    if(![0,90,180,270].includes(rot)||a.side!==e.side||a.modelRotationDeg!==rot||
       !near(a.modelXmm,c.pcb.x)||!near(a.modelYmm,c.pcb.y)||
       !near(a.kiCadXmm,100+c.pcb.x)||!near(a.kiCadYmm,-100+c.pcb.y)||
       q.side!==e.side||q.lcsc!==e.lcsc||!exact(q.correction,Object.keys(e))||Object.keys(e).some(k=>q.correction[k]!==e[k]))reject();
    const x=e.side==="Bottom"?-e.offsetXmm:e.offsetXmm,y=e.offsetYmm;
    const [dx,dy]=[[x,y],[-y,x],[-x,-y],[y,-x]][rot/90];
    if(!near(q.candidateXmm,a.kiCadXmm+dx)||!near(q.candidateYmm,a.kiCadYmm+dy)||
       !angle(q.candidateRotationDeg,rot+e.angleOffsetDeg)||
       Math.abs(q.candidateXmm-100)>board.width/2||Math.abs(q.candidateYmm+100)>board.height/2||
       !description(b[0])||b[2]!==e.package||b[3]!==e.lcsc||row[3]!==e.side||
       !near(decimal(row[1]),q.candidateXmm)||!near(decimal(row[2]),q.candidateYmm)||!angle(decimal(row[4]),q.candidateRotationDeg))reject();
  }
  return {count:cs.length,orderReady:false};
}


// Mixed plated/SMD service uses the frozen common CLI archive, not the SMD
// model archive. Check every entry before offering it to the user.
export async function hostedCommonMixedFourPlotSummary(bytes,source,baseCatalog,{partsReview=false}={}){
  return commonFourPlotSummary(bytes,source,baseCatalog,partsReview,false);
}
export async function hostedCommonSingleFourPlotSummary(bytes,source){
  return commonFourPlotSummary(bytes,source,null,false,true);
}
export async function hostedCommonSingleFourPartsSummary(bytes,source){
  return commonFourPlotSummary(bytes,source,null,true,true);
}
async function commonFourPlotSummary(bytes,source,baseCatalog,partsReview,single){
  if(typeof partsReview!=="boolean")throw Error("Invalid mixed parts review scope");
  const reject=()=>{throw Error("混在4層参考ZIP内部照合に失敗しました")};
  const max=32*1024*1024;
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>max||
     !(source instanceof Uint8Array)||!source.length||source.length>2000000)reject();
  const fixed=["design.json","reference.kicad_pcb","reference.kicad_dru","drc.json"];
  if(!single)fixed.push("catalog.json");
  if(partsReview)fixed.push("REVIEW_ONLY-parts.csv","REVIEW_ONLY-placement.csv","REVIEW_ONLY-anchor-audit.json");
  const zipCount=single?(partsReview?18:15):partsReview?19:16;
  const manifestName="review-manifest.json",seen=new Map();let total=0;
  const files=unzipSync(bytes,{filter:e=>{
    if(seen.has(e.name)||(!fixed.includes(e.name)&&e.name!==manifestName&&
       !/^plots\/reference[A-Za-z0-9_.-]*$/.test(e.name))||
       !Number.isSafeInteger(e.originalSize)||e.originalSize<1||e.originalSize>max)reject();
    seen.set(e.name,e.originalSize);total+=e.originalSize;
    if(total>max||seen.size>zipCount)reject();
    return true;
  }});
  if(seen.size!==zipCount||Object.keys(files).length!==zipCount||
     [...seen].some(([n,s])=>files[n]?.length!==s)||
     [...fixed,manifestName].some(n=>!seen.has(n)))reject();
  const record=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
  const keys=(v,k)=>record(v)&&Object.keys(v).length===k.length&&k.every(n=>Object.hasOwn(v,n));
  const stable=v=>v===null||typeof v!=="object"?JSON.stringify(v):
    Array.isArray(v)?"["+v.map(stable).join(",")+"]":
    "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}";
  const decoder=new TextDecoder("utf-8",{fatal:true}),parse=n=>JSON.parse(decoder.decode(files[n]));
  const submitted=JSON.parse(decoder.decode(source)),doc=single?submitted:submitted?.document;
  if(!record(doc)||!Array.isArray(doc.project?.nets)||stable(doc)!==stable(parse("design.json")))reject();
  if(single){
    if(!keys(doc,["format","version","project","evidence"])||doc.format!=="pcbwb-persistent-mixed-review"||
       doc.version!==1||doc.project.schemaVersion!==4||doc.project.board?.copperLayerCount!==4)reject();
  }else if(!keys(submitted,["document","localEvidence"])||submitted.localEvidence!==false||
     !record(baseCatalog)||stable(baseCatalog)!==stable(parse("catalog.json")))reject();
  const m=parse(manifestName),names=[...seen.keys()].filter(n=>n!==manifestName);
  if(m?.format!==(single?(partsReview?"pcbwb-common-single-mount-four-layer-parts-review":"pcbwb-common-single-mount-four-layer-fabrication-review"):"pcbwb-common-mixed-four-layer-fabrication-review")||m.version!==1||
     m.status!=="review-only"||m.orderReady!==false||m.manufacturingQualified!==false||
     Object.hasOwn(m,"assemblyReview")!==partsReview||!keys(m.files,names))reject();
  const sha=async v=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
  for(const n of names){
    if(m.files[n]?.bytes!==files[n].length||m.files[n]?.sha256!==await sha(files[n]))reject();
  }
  if(single){
    if(m.documentSha256!==m.files["design.json"].sha256||m.boardSha256!==m.files["reference.kicad_pcb"].sha256||
       m.independentDrcExecuted!==true||Object.hasOwn(m,"localEvidenceReview")||
       typeof m.catalogSha256!=="string"||!/^[a-f0-9]{64}$/.test(m.catalogSha256))reject();
  }else if(m.commonDocumentSha256!==m.files["design.json"].sha256||
     m.catalogSha256!==m.files["catalog.json"].sha256)reject();
  const report=parse("drc.json"),d=m.drc,g=m.gerber,dr=m.drill,net=m.netAudit;
  if(d?.errors!==0||d.unconnected!==0||!Array.isArray(report?.violations)||
     report.violations.some(v=>v?.severity!=="warning")||d.findings!==report.violations.length||
     !Array.isArray(report.unconnected_items)||report.unconnected_items.length)reject();
  const tht=dr?.platedComponentHoles,vias=dr?.platedViaHoles;
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  if(!count(tht)||(!single&&tht===0)||!count(vias)||dr.holeClass!==(tht?(vias?"mixed":"component-only"):(vias?"via-only":"drill-free"))||
     dr.file!=="reference.drl"||dr.orderReady!==false||dr.platingQualified!==false||
     g?.mountClass!==(single?(tht?"tht-only":"smd-only"):"mixed")||g.orderReady!==false||g.outlineGeometryVerified!==true||
     !keys(g.layers,["F.Cu","In1.Cu","In2.Cu","B.Cu"])||!keys(g.maskGeometry,["F.Mask","B.Mask"])||
     Object.values(g.layers).some(v=>v?.regions!==0)||
     net?.serializedNetAssignmentsVerified!==true||net.gerberNetAttributesVerified!==false||
     net.orderReady!==false||net.nets!==doc.project.nets.length||net.vias!==vias)reject();
  const front=g.frontPasteGeometry,back=g.backPasteGeometry;
  if([front,back].some(p=>!count(p?.padFlashes)||p.stencilQualified!==false||p.orderReady!==false)||
     (single?Boolean(tht)===Boolean(front.padFlashes+back.padFlashes):front.padFlashes+back.padFlashes<=0)||
     net.pads!==tht+front.padFlashes+back.padFlashes)reject();
  if(single){
    if(d.sha256!==m.files["drc.json"].sha256||d.rulesSha256!==m.files["reference.kicad_dru"].sha256||
       !["nets","pads","tracks","vias","unassignedPads"].every(k=>count(net[k]))||net.unassignedPads>net.pads||
       net.tracks!==Object.values(g.layers).reduce((n,l)=>n+l.tracks,0))reject();
    for(const [layer,pads] of [["F.Cu",front.padFlashes],["B.Cu",back.padFlashes],["In1.Cu",0],["In2.Cu",0]]){
      const c=g.layers[layer];
      if(!count(c.tracks)||c.smdPadFlashes!==pads||c.platedPadFlashes!==tht||c.viaFlashes!==vias)reject();
    }
    for(const [layer,paste,side] of [["F.Mask",front,"Top"],["B.Mask",back,"Bot"]]){
      const a=g.maskGeometry[layer];
      if(paste.side!==side||a.side!==side||a.viaPolicy!=="tented"||a.smdPadOpenings!==paste.padFlashes||
         a.platedPadOpenings!==tht||a.viaOpenings!==0||a.maskQualified!==false||a.orderReady!==false)reject();
    }
  }
  const audits=[dr,g.outlineIdentity,front,back,...Object.values(g.layers),...Object.values(g.maskGeometry)];
  const plots=names.filter(n=>n.startsWith("plots/")),identities=audits.map(a=>"plots/"+a?.file);
  if(plots.length!==10||new Set(identities).size!==10||
     audits.some((a,i)=>!plots.includes(identities[i])||a.sha256!==m.files[identities[i]].sha256))reject();
  const summary={layers:9,plotFiles:10,findings:d.findings,platedComponentHoles:tht,platedViaHoles:vias,orderReady:false};
  if(partsReview)summary.partsCount=validateModelDatumReviewParts(m,files,doc,decoder,parse,m.files,reject,{allowMixedSides:true});
  return summary;
}


// Mixed assembly uses the same correction/CSV checks as the SMD path, plus
// the exact 19-entry fabrication archive and its same-run outline and anchors.
export async function hostedCommonMixedFourAssemblySummary(bytes,source,baseCatalog){
  const reject=()=>{throw Error("混在4層実装参考ZIP内部照合に失敗しました")};
  const max=32*1024*1024,dec=new TextDecoder("utf-8",{fatal:true});
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>max||
     !(source instanceof Uint8Array)||!source.length||source.length>2000000)reject();
  const req=JSON.parse(dec.decode(source));
  if(req?.localEvidence!==false||!Object.hasOwn(req,"corrections")||
     req.document?.project?.schemaVersion!==4||req.document.project.board?.copperLayerCount!==4)reject();
  if(req.corrections===null)return assemblySummary(bytes,source,null,true);
  const preview=["REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv","corrections-review.json","preview-manifest.json"];
  const extra=["source-request.json",...preview.map(n=>"assembly-preview/"+n)];
  const fixed=["design.json","catalog.json","reference.kicad_pcb","reference.kicad_dru","drc.json","review-manifest.json",
    "REVIEW_ONLY-parts.csv","REVIEW_ONLY-placement.csv","REVIEW_ONLY-anchor-audit.json"];
  const seen=new Map();let total=0;
  const files=unzipSync(bytes,{filter:e=>{
    if(seen.has(e.name)||(!extra.includes(e.name)&&!fixed.includes(e.name)&&!/^plots\/reference[A-Za-z0-9_.-]*$/.test(e.name))||
       !Number.isSafeInteger(e.originalSize)||e.originalSize<1||e.originalSize>max)reject();
    seen.set(e.name,e.originalSize);total+=e.originalSize;
    if(total>max||seen.size>24)reject();return true;
  }});
  if(seen.size!==24||Object.keys(files).length!==24||[...seen].some(([n,v])=>files[n]?.length!==v)||
     [...extra,...fixed].some(n=>!seen.has(n)))reject();
  const subset=Object.fromEntries(preview.map(n=>[n,files["assembly-preview/"+n]]));
  subset["source-request.json"]=files["source-request.json"];
  const assembly=await assemblySummary(null,source,subset,true);
  const fab=Object.fromEntries(Object.entries(files).filter(([n])=>!extra.includes(n)));
  const fabSource=strToU8(JSON.stringify({document:req.document,localEvidence:false}));
  const summary=await hostedCommonMixedFourPlotSummary(zipSync(fab),fabSource,baseCatalog,{partsReview:true});
  const parse=n=>JSON.parse(dec.decode(files[n]));
  const m=parse("review-manifest.json"),p=parse("assembly-preview/corrections-review.json"),a=parse("assembly-preview/preview-manifest.json");
  const anchor=parse("REVIEW_ONLY-anchor-audit.json"),sha=n=>m.files[n]?.sha256;
  const stable=v=>v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?
    "["+v.map(stable).join(",")+"]":"{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}";
  const outline=m.gerber.outlineIdentity;
  if(assembly.count!==summary.partsCount||p.revisionSha256!==sha("design.json")||
     p.catalogSha256!==sha("catalog.json")||p.boardSha256!==sha("reference.kicad_pcb")||
     p.bomSha256!==sha("REVIEW_ONLY-parts.csv")||p.placementSha256!==sha("REVIEW_ONLY-placement.csv")||
     stable(p.anchorAudit)!==stable(anchor)||
     p.gerberOutlineFrame.file!==outline.file||p.gerberOutlineFrame.sha256!==outline.sha256||
     a.outlineSha256!==outline.sha256||
     stable(p.gerberOutlineFrame.outlineGeometry)!==stable(m.gerber.outlineGeometry))reject();
  // Bind corrections and final BOM values to the independently reviewed parts.
  const original=new Map(parseReviewParts(dec.decode(files["REVIEW_ONLY-parts.csv"])).map(v=>[v[2],v]));
  const final=parseReviewParts(dec.decode(subset["REVIEW_ONLY-JLCPCB-BOM.csv"]),["Comment","Designator","Footprint","LCSC Part #"]);
  const corrections=new Map(req.corrections.placements.map(v=>[v.ref,v]));
  for(const [value,ref,pkg,lcsc] of final){
    const v=original.get(ref),e=corrections.get(ref);
    if(!v||!e||v[3]!==lcsc||v[4]!==e.manufacturerPart||v[5]!==value||v[6]!==pkg)reject();
  }
  return {...summary,count:assembly.count};
}


// Single-mount combined archive: reuse both existing bounded validators, and
// bind their separately checked outputs to the same fresh fabrication.
// Shared bounded inventory admission for both four-layer combined archive layouts.
// The caller supplies the exact layout; cryptographic and semantic checks remain separate.
function readCombinedFourInventory(bytes,required,optional,count,max,reject){
  const seen=new Map();let total=0;
  const names=new Set(required);
  const files=unzipSync(bytes,{filter:e=>{
    const n=e.name,v=e.originalSize;
    if(seen.has(n)||(!names.has(n)&&!optional.test(n))||
       !Number.isSafeInteger(v)||v<1||v>max)reject();
    seen.set(n,v);total+=v;
    if(total>max||seen.size>count)reject();
    return true;
  }});
  if(seen.size!==count||Object.keys(files).length!==count||
     [...seen].some(([n,v])=>files[n]?.length!==v)||
     required.some(n=>!seen.has(n)))reject();
  return {files,seen};
}

// Admit the entire outer file table before computing any potentially expensive
// digests. Both archive layouts require an exact member bijection and schema.
async function verifyCombinedFourDigests(entries,files,seen,manifest,sha,reject){
  const names=[...seen.keys()].filter(n=>n!==manifest);
  if(!entries||typeof entries!=="object"||Array.isArray(entries)||
     Object.keys(entries).length!==names.length)reject();
  for(const n of names){
    if(!Object.hasOwn(entries,n))reject();
    const e=entries[n];
    if(!e||typeof e!=="object"||Array.isArray(e)||Object.keys(e).length!==2||
       !Object.hasOwn(e,"bytes")||!Object.hasOwn(e,"sha256")||
       e.bytes!==files[n].length||typeof e.sha256!=="string"||
       !/^[0-9a-f]{64}$/.test(e.sha256))reject();
  }
  for(const n of names)if(entries[n].sha256!==await sha(files[n]))reject();
  return names;
}

export async function hostedCommonSingleFourCombinedSummary(bytes,source){
  return singleFourCombinedSummary(bytes,source,false);
}
export async function hostedCommonSingleFourZonedCombinedSummary(bytes,source){
  return singleFourCombinedSummary(bytes,source,true);
}
export async function hostedCommonSingleFourZonedSilkCombinedSummary(bytes,source){
  return singleFourCombinedSummary(bytes,source,true,true);
}
async function singleFourCombinedSummary(bytes,source,zoned,silk=false){
  const reject=()=>{throw Error("単一実装4層統合参考ZIP内部照合に失敗しました")};
  const max=32*1024*1024,dec=new TextDecoder("utf-8",{fatal:true});
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>max||
     !(source instanceof Uint8Array)||!source.length||source.length>2000000)reject();
  const req=JSON.parse(dec.decode(source));
  if(!req?.corrections||typeof req.corrections!=="object")reject();
  const preview=["source-request.json","REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv",
    "corrections-review.json","preview-manifest.json"];
  const fixed=["design.json","reference.kicad_pcb","reference.kicad_dru","drc.json","review-manifest.json",
    "REVIEW_ONLY-parts.csv","REVIEW_ONLY-placement.csv","REVIEW_ONLY-anchor-audit.json"];
  if(zoned)fixed.push("bare.kicad_pcb","DO_NOT_ORDER.txt");
  const manifest="combined-manifest.json";
  const {files,seen}=readCombinedFourInventory(bytes,[...preview,...fixed,manifest],
    silk?/^(?:plots|legend)\/reference[A-Za-z0-9_.-]*$/:/^plots\/reference[A-Za-z0-9_.-]*$/,silk?28:zoned?26:24,max,reject);
  const parse=n=>JSON.parse(dec.decode(files[n]));
  const combined=parse(manifest),m=parse("review-manifest.json"),p=parse("corrections-review.json"),a=parse("preview-manifest.json");
  if(combined?.format!==(silk?"pcbwb-common-single-mount-four-layer-zoned-silk-combined-review":zoned?"pcbwb-common-single-mount-four-layer-zone-combined-review":"pcbwb-common-single-mount-four-layer-combined-review")||combined.version!==1||
     combined.status!=="REVIEW_ONLY_DO_NOT_ORDER"||combined.independentDrcExecuted!==true||
     (silk&&(combined.freshSilkscreenParity!==true||combined.silkQualified!==false))||
     ["orderReady","manufacturingQualified","assemblyVerified"].some(k=>combined[k]!==false)||
     combined.inputDocumentSha256!==req.corrections.inputDocumentSha256||
     combined.catalogSha256!==m.catalogSha256||
     combined.documentSha256!==(zoned?m.files?.["design.json"]?.sha256:m.documentSha256)||
     combined.boardSha256!==(zoned?m.plotEvidence?.filledBoardSha256:m.boardSha256))reject();
  const sha=async v=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
  await verifyCombinedFourDigests(combined.files,files,seen,manifest,sha,reject);
  const subset=Object.fromEntries(preview.map(n=>[n,files[n]]));
  const assembly=await assemblySummary(null,source,subset,false,true,zoned,silk);
  const fab=Object.fromEntries(Object.entries(files).filter(([n])=>n!==manifest&&!preview.includes(n)));
  const summary=zoned?await hostedZonePlotSummary(zipSync(fab),strToU8(JSON.stringify({document:req.document,localEvidence:false})),{fourLayer:true,singleMount:true,includeParts:true,includeSilk:silk}):
    await hostedCommonSingleFourPartsSummary(zipSync(fab),strToU8(JSON.stringify(req.document)));
  const anchor=parse("REVIEW_ONLY-anchor-audit.json"),digest=n=>m.files[n]?.sha256;
  const stable=v=>v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?
    "["+v.map(stable).join(",")+"]":"{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}";
  const gerber=zoned?m.plotEvidence.gerber:m.gerber,outline=gerber.outlineIdentity;
  if(assembly.count!==summary.partsCount||p.revisionSha256!==digest("design.json")||
     p.catalogSha256!==m.catalogSha256||p.boardSha256!==digest("reference.kicad_pcb")||
     p.bomSha256!==digest("REVIEW_ONLY-parts.csv")||p.placementSha256!==digest("REVIEW_ONLY-placement.csv")||
     stable(p.anchorAudit)!==stable(anchor)||a.commonDocumentSha256!==combined.documentSha256||
     p.gerberOutlineFrame.file!==outline.file||p.gerberOutlineFrame.sha256!==outline.sha256||a.outlineSha256!==outline.sha256||
     stable(p.gerberOutlineFrame.outlineGeometry)!==stable(gerber.outlineGeometry))reject();
  const original=new Map(parseReviewParts(dec.decode(files["REVIEW_ONLY-parts.csv"])).map(v=>[v[2],v]));
  const final=parseReviewParts(dec.decode(subset["REVIEW_ONLY-JLCPCB-BOM.csv"]),["Comment","Designator","Footprint","LCSC Part #"]);
  const corrections=new Map(req.corrections.placements.map(v=>[v.ref,v]));
  for(const [value,ref,pkg,lcsc] of final){
    const v=original.get(ref),e=corrections.get(ref);
    if(!v||!e||v[3]!==lcsc||v[4]!==e.manufacturerPart||v[5]!==value||v[6]!==pkg)reject();
  }
  return {...summary,...(zoned?{layers:4}:{}),count:assembly.count};
}


/** Combined mixed-zoned archive: bind the exact request and previously checked
 * fabrication manifest, then recheck every member and corrected CSV. No fresh DRC. */
export async function hostedCommonMixedZonedCombinedSummary(bytes,source,cached){
  const reject=()=>{throw Error("混在4層統合参考ZIP内部照合に失敗しました")};
  const max=32*1024*1024,dec=new TextDecoder("utf-8",{fatal:true});
  const isHash=s=>typeof s==="string"&&/^[0-9a-f]{64}$/.test(s);
  const record=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>max||
     !(source instanceof Uint8Array)||!source.length||source.length>2000000||
     !isHash(cached?.bundleSha256)||!isHash(cached?.snapshot?.reviewManifestSha256))reject();
  const req=JSON.parse(dec.decode(source));
  if(req?.bundleSha256!==cached.bundleSha256||!record(req.corrections))reject();
  const manifest="combined-manifest.json",fab="fabrication/",asm="assembly/";
  const assemblyNames=["REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv","correction-review.json","review-manifest.json","DO_NOT_ORDER.txt"];
  const fixed=["design.json","bare.kicad_pcb","reference.kicad_pcb","reference.kicad_dru","drc.json","DO_NOT_ORDER.txt",
    "REVIEW_ONLY-parts.csv","REVIEW_ONLY-placement.csv","REVIEW_ONLY-anchor-audit.json","review-manifest.json"];
  const {files,seen}=readCombinedFourInventory(bytes,[manifest,...fixed.map(n=>fab+n),...assemblyNames.map(n=>asm+n)],
    /^fabrication\/(?:plots|legend)\/reference[A-Za-z0-9_.-]*$/,28,max,reject);
  const parse=n=>JSON.parse(dec.decode(files[n]));
  const sha=async v=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
  const m=parse(manifest),fm=parse(fab+"review-manifest.json");
  if(m?.format!=="pcbwb-mixed-zoned-combined-review"||m.version!==1||m.status!=="REVIEW_ONLY_DO_NOT_ORDER"||
     ["orderReady","assemblyVerified","manufacturingQualified","freshIndependentDrc","freshGerberAudit"].some(k=>m[k]!==false)||
     m.partsBundleSha256!==cached.bundleSha256||m.sourceRequestSha256!==await sha(source)||
     await sha(files[fab+"review-manifest.json"])!==cached.snapshot.reviewManifestSha256||
     fm?.format!=="pcbwb-common-mixed-four-layer-zoned-silk-parts-review"||fm.localEvidence!==false||
     fm.orderReady!==false||fm.assemblyVerified!==false||!record(fm.files)||Object.keys(fm.files).length!==21)reject();
  const names=await verifyCombinedFourDigests(m.files,files,seen,manifest,sha,reject);
  for(const n of names){
    const e=m.files[n];
    if(n.startsWith(fab)&&n!==fab+"review-manifest.json"){
      const key=n.slice(fab.length),v=fm.files[key];
      if(!Object.hasOwn(fm.files,key)||v?.bytes!==e.bytes||v.sha256!==e.sha256)reject();
    }
  }
  const tables=Object.fromEntries(assemblyNames.map(n=>[n,files[asm+n]]));
  return hostedCommonMixedZonedSilkCorrectionSummary(zipSync(tables),req.corrections,cached.snapshot);
}


// Shaped plated review: bound exact detached copper request and every audited
// member. This validates delivery integrity, not fresh geometry or qualification.
function validateSingleElectricalEvidence(m,files,e,drc,model,reject){
  const h=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
  const meta=m.electricalDiagnostic,cross=e?.schematicPcb,erc=cross?.erc;
  if(!meta||Object.keys(meta).length!==4||meta.file!=="electrical-diagnostic.json"||
     meta.singleExportExecution!==true||meta.ercPassed!==false||!h(meta.catalogFileSha256)||
     !files["electrical-diagnostic.json"]||files["electrical-diagnostic.json"].length>12*1024*1024||
     e?.format!=="pcbwb-shaped-electrical-fabrication-evidence"||e.version!==1||
     e.singleExportExecution!==true||e.copperLayers!==m.copperLayers||
     ["ercPassed","manufacturingQualified","orderReady"].some(k=>e[k]!==false))reject();
  for(const [k,n] of [["designSha256","design.json"],["boardSha256","reference.kicad_pcb"],
      ["rulesSha256","reference.kicad_dru"],["drcReportSha256","drc.json"]]){
    if(!h(e[k])||e[k]!==m.files[n]?.sha256)reject();
  }
  if(cross?.format!=="pcbwb-schematic-pcb-diagnostic"||cross.version!==1||
     cross.schematicPcbParity!==true||cross.boardSha256!==e.boardSha256||
     ["physicalContinuityVerified","boardAuthenticated","ercPassed","orderReady"].some(k=>cross[k]!==false)||
     erc?.ercExecuted!==true||erc.netlistParity!==true||erc.ercPassed!==false||
     !h(erc.designSha256)||!h(erc.catalogSha256))reject();
  validateShapedCatalogBomEvidence(e.catalogBomPreflight,model,e.designSha256,erc.catalogSha256);
  const counts=e.drcCounts,n=drc.violations.length;
  const expected={violations:n,error:0,warning:n,other:0,unconnected:0};
  if(!counts||Object.keys(counts).length!==5||Object.entries(expected).some(([k,v])=>counts[k]!==v))reject();
  return {singleExportExecution:true,ercPassed:false,manufacturingQualified:false,orderReady:false};
}

// Exact sidecar scope, shared by request and archive verification.
async function explicitThtSelection(source,bindings,model,sha){
  if(!(bindings instanceof Uint8Array)||!bindings.length||bindings.length>65536)throw Error("Invalid THT sidecar size");
  const b=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bindings)),selected=new Map();
  if(b?.format!=="pcbwb-tht-supplier-bindings"||b.version!==1||Object.keys(b).length!==4||
     b.designSha256!==await sha(source)||!Array.isArray(b.bindings)||!b.bindings.length||
     b.bindings.length>model.components.length)throw Error("Invalid THT sidecar revision");
  for(const row of b.bindings){
    if(!row||Object.keys(row).length!==2||typeof row.ref!=="string"||typeof row.lcsc!=="string"||
       !/^C[1-9][0-9]{0,11}$/.test(row.lcsc)||selected.has(row.ref)||
       !model.components.some(c=>c.ref===row.ref&&["pcbwb-round-tht-reference","pcbwb-shaped-tht-reference"].includes(c.reference?.format)))
      throw Error("Invalid THT selection");
    selected.set(row.ref,row.lcsc);
  }
  return selected;
}
export async function hostedShapedPlatedReviewSummary(bytes,source,{assemblyReference=false,filledZone=false,withGeometry=false,withEvidence=false,electricalExport=false,bindings=null}={}){
  const reject=()=>{throw Error("新パッド形状参考ZIP内部照合に失敗しました")};
  const max=32*1024*1024,dec=new TextDecoder("utf-8",{fatal:true});
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>max||
     !(source instanceof Uint8Array)||!source.length||source.length>2000000)reject();
  const envelope=JSON.parse(dec.decode(source));
  if(typeof assemblyReference!=="boolean"||typeof filledZone!=="boolean"||typeof withGeometry!=="boolean"||(withGeometry&&!filledZone)||typeof withEvidence!=="boolean"||(withEvidence&&!assemblyReference))reject();
  if(typeof electricalExport!=="boolean"||(electricalExport&&(!assemblyReference||filledZone||withEvidence)))reject();
  if(filledZone&&(envelope?.format!=="pcbwb-shaped-zone-review"||envelope.version!==1))reject();
  const req=filledZone?envelope.design:envelope;
  if(req?.format!=="pcbwb-detached-round-tht-board"||![1,2].includes(req.version))reject();
  const four=req.version===2;
  const manifest="review-manifest.json",marker="DO_NOT_ORDER.txt";
  const fixed=["design.json","reference.kicad_pcb","reference.kicad_dru","drc.json"];
  if(assemblyReference)fixed.push("REFERENCE_ONLY-parts.csv","REFERENCE_ONLY-placement.csv");
  if(filledZone)fixed.push("bare.kicad_pcb");
  if(electricalExport)fixed.push("electrical-diagnostic.json");
  if(bindings!==null){if(!electricalExport||filledZone||withEvidence)reject();fixed.push("tht-supplier-bindings.json","tht-bom-evidence.json");}
  const {files,seen}=readCombinedFourInventory(bytes,[...fixed,manifest,marker],
    /^plots\/reference[A-Za-z0-9_.-]*$/,(four?15:13)+(assemblyReference?2:0)+(filledZone?1:0)+(electricalExport?1:0)+(bindings!==null?2:0),max,reject);
  const parse=n=>JSON.parse(dec.decode(files[n]));
  const m=parse(manifest);
  const a=filledZone?{format:"pcbwb-shaped-plated-parity",version:1,orderReady:false,nets:m?.bareNetParity,gerber:m?.plotEvidence?.gerber,drills:m?.plotEvidence?.drill}:m?.audit;
  const g=a?.gerber,d=a?.drills;
  const layers=four?["F.Cu","In1.Cu","In2.Cu","B.Cu"]:["F.Cu","B.Cu"];
  if(m?.format!==(filledZone?(assemblyReference?"pcbwb-shaped-zone-assembly-review":"pcbwb-shaped-zone-plot-review"):"pcbwb-shaped-plated-fabrication-review")||m.version!==1||m.status!=="review-only"||
     m.orderReady!==false||m.manufacturingQualified!==false||m.independentDrcExecuted!==true||
     m.copperLayers!==(four?4:2)||m.drc?.errors!==0||m.drc.unconnected!==0||
     a?.format!=="pcbwb-shaped-plated-parity"||a.version!==1||a.orderReady!==false||
     a.nets?.serializedNetAssignmentsVerified!==true||a.nets.gerberNetAttributesVerified!==false||
     d?.orderReady!==false||d.platingQualified!==false||g?.orderReady!==false||g.outlineGeometryVerified!==true||
     Object.keys(g.layers??{}).sort().join()!==layers.slice().sort().join()||
     Object.keys(g.maskGeometry??{}).sort().join()!=="B.Mask,F.Mask")reject();
  const layerItems={...g.layers,...g.maskGeometry,"Edge.Cuts":g.outlineIdentity,"F.Paste":g.frontPasteGeometry};
  const ext={"F.Cu":".gtl","B.Cu":".gbl","In1.Cu":".g1","In2.Cu":".g2",
    "F.Mask":".gts","B.Mask":".gbs","Edge.Cuts":".gm1","F.Paste":".gtp"};
  const names=[d.file,...Object.values(layerItems).map(p=>p?.file)];
  if(new Set(names).size!==(four?9:7)||names.some(n=>typeof n!=="string"||!/^reference[A-Za-z0-9_.-]*$/.test(n)||!seen.has("plots/"+n))||
     !d.file.toLowerCase().endsWith(".drl")||Object.entries(layerItems).some(([k,p])=>
       ![".gbr",ext[k]].some(s=>p.file.toLowerCase().endsWith(s))||p.sha256!==m.files?.["plots/"+p.file]?.sha256))reject();
  if(!dec.decode(files[marker]).includes("REVIEW ONLY"))reject();
  const sha=async v=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
  const hashed=new Map(seen);hashed.delete(marker);
  await verifyCombinedFourDigests(m.files,files,hashed,manifest,sha,reject);
  const stable=v=>v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?
    "["+v.map(stable).join(",")+"]":"{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}";
  if(stable(parse("design.json"))!==stable(envelope))reject();
  if(!filledZone&&Object.hasOwn(m,"plotEvidence"))reject();
  if(filledZone)validateShapedFilledZoneEvidence(envelope,m,layers,reject);
  const drc=parse("drc.json");
  if(!Array.isArray(drc.violations)||!Array.isArray(drc.unconnected_items)||drc.unconnected_items.length||
     drc.violations.length!==m.drc.findings||drc.violations.some(v=>v.severity!=="warning")||
     !Number.isSafeInteger(d.platedComponentHoles)||d.platedComponentHoles<1||
     !Number.isSafeInteger(d.platedViaHoles)||d.platedViaHoles<0)reject();
  const electrical=electricalExport?validateSingleElectricalEvidence(m,files,parse("electrical-diagnostic.json"),drc,req,reject):null;
  if(!electricalExport&&Object.hasOwn(m,"electricalDiagnostic"))reject();
  let explicitTht=null;
  if(bindings!==null){
    const selected=await explicitThtSelection(source,bindings,req,sha);
    const meta=m.explicitThtBomEvidence,e=parse("tht-bom-evidence.json"),baseline=parse("electrical-diagnostic.json");
    if(stable(meta)!==stable({file:"tht-bom-evidence.json",bindingFile:"tht-supplier-bindings.json",orderReady:false})||
       await sha(source)!==m.files["design.json"].sha256||
       await sha(bindings)!==m.files["tht-supplier-bindings.json"].sha256||
       e.bindingFileSha256!==m.files["tht-supplier-bindings.json"].sha256||e.bindingCount!==selected.size)reject();
    validateShapedCatalogBomEvidence(e,req,m.files["design.json"].sha256,baseline.schematicPcb.erc.catalogSha256,selected);
    if(e.rows.some((row,i)=>!selected.has(row.ref)&&stable(row)!==stable(baseline.catalogBomPreflight.rows[i])))reject();
    explicitTht={bindingCount:selected.size,orderReady:false};
  }else if(Object.hasOwn(m,"explicitThtBomEvidence"))reject();
  let partsCount;
  if(assemblyReference){
    partsCount=validateShapedAssemblyReference(req,m,dec.decode(files["REFERENCE_ONLY-parts.csv"]),
      dec.decode(files["REFERENCE_ONLY-placement.csv"]),reject);
    validateShapedIndependentAnchor(req.components,m,reject,filledZone);
  }else if(Object.hasOwn(m,"assemblyReference")||Object.hasOwn(m,"independentAnchorEvidence"))reject();
  // The detached shaped envelope stores zones beside the design, not inside it.
  // Reuse the bounded parser only after exact request, archive digests and DRC pass.
  const filledZones=withGeometry?filledZoneGeometry(dec.decode(files["reference.kicad_pcb"]),{zones:envelope.zones},m.zoneParity):null;
  const context=withEvidence?{model:req,boardBytes:files["reference.kicad_pcb"],binding:{designSha256:m.files["design.json"].sha256,boardSha256:m.files["reference.kicad_pcb"].sha256,
    manifestSha256:await sha(files[manifest]),partsSha256:m.files["REFERENCE_ONLY-parts.csv"].sha256,
    placementSha256:m.files["REFERENCE_ONLY-placement.csv"].sha256,bareBoardSha256:filledZone?m.files["bare.kicad_pcb"].sha256:null,filledZone},
    artifactIdentity:{boardSha256:m.files["reference.kicad_pcb"].sha256,rulesSha256:m.files["reference.kicad_dru"].sha256},
    positions:m.independentAnchorEvidence.positions,outlineRecord:{sha256:g.outlineIdentity.sha256,outlineGeometry:g.outlineGeometry,
      archivedOutlineRecordOnly:true,posAndGerberOutlineFrameVerified:false,factoryOriginVerified:false,
      modelCenterInPosAndGerberMm:[100,-100]}}:null;
  return {findings:m.drc.findings,componentHoles:d.platedComponentHoles,viaHoles:d.platedViaHoles,layers:m.copperLayers,orderReady:false,
    ...(assemblyReference?{partsCount}:{}),...(filledZone?{zoneCount:m.zoneParity.length}:{}),...(withGeometry?{filledZones}:{}),...(withEvidence?{evidenceContext:context}:{}),...(electricalExport?{electrical}: {}),...(explicitTht?{explicitTht}:{})};
}

// Check the trusted server evidence against the exact requested zone identities and archived board.
function validateShapedFilledZoneEvidence(envelope,m,layers,reject){
  const hash=m.files["reference.kicad_pcb"].sha256,e=m.plotEvidence,n=m.bareNetParity;
  if(e.filledBoardSha256!==hash||e.drill.sha256!==m.files["plots/"+e.drill.file]?.sha256 )reject();
  const [r,p,o]=[m.filledRouteParity,m.filledPadParity,m.filledOutlineParity];
  for(const [v,k] of [[r,"serializedRouteParityVerified"],[p,"serializedPadParityVerified"],[o,"serializedOutlineParityVerified"]])
    if(v?.[k]!==true||v.orderReady!==false||v.filledBoardSha256!==hash)reject();
  if(["tracks","vias"].some(k=>!Number.isSafeInteger(r[k])||r[k]<0||r[k]!==n[k])||
     ["pads","unassignedPads"].some(k=>!Number.isSafeInteger(p[k])||p[k]<0||p[k]!==n[k])||
     p.footprints!==envelope.design.components.length||o.outlineCount!==1)reject();
  const zones=envelope.zones,parity=m.zoneParity,map={top:"F.Cu",bottom:"B.Cu",inner1:"In1.Cu",inner2:"In2.Cu"};
  if(!Array.isArray(zones)||!zones.length||zones.length>16||!Array.isArray(parity)||parity.length!==zones.length)reject();
  const expected=new Map(zones.map(z=>[z.id,z])),seen=new Set(),totals=new Map(layers.map(l=>[l,0]));
  if(expected.size!==zones.length)reject();
  for(const z of parity){
    const intent=expected.get(z?.id);
    if(!intent||seen.has(z.id)||intent.net!==z.net||map[intent.layer]!==z.layer||!totals.has(z.layer)||
       !Number.isSafeInteger(z.filledPolygons)||z.filledPolygons<1||!Number.isFinite(z.polygonAreaMm2)||z.polygonAreaMm2<=0||z.polygonAreaMm2>10000)reject();
    seen.add(z.id);totals.set(z.layer,totals.get(z.layer)+z.filledPolygons);
  }
  for(const [layer,total] of totals)if(e.gerber.layers[layer].regions!==total)reject();
}

// Bind independent KiCad POS evidence to the same validated design and CSV bytes.
function validateShapedIndependentAnchor(components,m,reject,filledZone=false){
  const e=m.independentAnchorEvidence;
  if(!Array.isArray(components)||!components.length||components.length>64||
     e?.format!==(filledZone?"pcbwb-shaped-filled-independent-anchor-audit":"pcbwb-shaped-independent-anchor-audit")||e.version!==1||
     e.components!==components.length||!Array.isArray(e.positions)||e.positions.length!==components.length||
     e.anchorParity!==true||e.modelAngleParity!==true||
     ["supplierAuthenticated","centroidVerified","rotationQualified","assemblyVerified","orderReady"].some(k=>e[k]!==false)||
     typeof e.kiCadVersion!=="string"||!/^10\./.test(e.kiCadVersion)||
     typeof e.kiCadPositionsSha256!=="string"||!/^[a-f0-9]{64}$/.test(e.kiCadPositionsSha256)||
     Object.hasOwn(e,"manifestSha256"))reject();
  for(const [key,name] of [["designSha256","design.json"],["boardSha256","reference.kicad_pcb"],
      ["partsSha256","REFERENCE_ONLY-parts.csv"],["placementSha256","REFERENCE_ONLY-placement.csv"]])
    if(e[key]!==m.files[name].sha256)reject();
  if(filledZone?e.bareBoardSha256!==m.files["bare.kicad_pcb"].sha256:Object.hasOwn(e,"bareBoardSha256"))reject();
  const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=.000002;
  const seen=new Set();
  for(let i=0;i<components.length;i++){
    const {ref,pcb}=components[i],p=e.positions[i],angle=p?.kiCadRotationDeg;
    if(!p||seen.has(ref)||p.ref!==ref||p.side!=="Top"||
       !near(p.modelXmm,pcb.x)||!near(p.modelYmm,pcb.y)||!near(p.modelRotationDeg,pcb.rotation)||
       !near(p.kiCadXmm,100+pcb.x)||!near(p.kiCadYmm,pcb.y-100)||
       !Number.isFinite(angle)||Math.abs(angle)>10100||
       Math.min(((angle-pcb.rotation)%360+360)%360,((pcb.rotation-angle)%360+360)%360)>.000002)reject();
    seen.add(ref);
  }
}

// Internal CSV scope and source parity, not physical centroid or supplier qualification.
function validateShapedAssemblyReference(req,m,partsCsv,placementCsv,reject){
  const a=m.assemblyReference,components=req.components;
  if(!Array.isArray(components)||!components.length||components.length>64||
     a?.format!=="pcbwb-shaped-assembly-reference"||a.version!==1||
     a.components!==components.length||a.designSha256!==m.files["design.json"].sha256||
     a.serializedAnchorParity!==true||["orderReady","supplierAuthenticated","centroidVerified","rotationQualified"].some(k=>a[k]!==false))reject();
  const parts=parseReviewParts(partsCsv,["Scope","Design SHA-256","Designator","Declared LCSC (unverified)",
    "Manufacturer part","Package","Mount","Reference URL","Drawing","Datum","Quantity"]);
  const positions=parseReviewParts(placementCsv,["Scope","Design SHA-256","Designator","Model anchor X (mm)",
    "Model anchor Y (mm)","Model rotation (deg)","KiCad anchor X (mm)","KiCad anchor Y (mm)","KiCad rotation (deg)","Side","Datum"]);
  if(parts.length!==components.length||positions.length!==components.length||
     new Set(components.map(c=>c.ref)).size!==components.length)reject();
  const safe=v=>{const s=String(v??"");return typeof v==="string"&&/^[\s\uFEFF]*[=+\-@]/u.test(s)?"'"+s:s;};
  const near=(s,v)=>typeof s==="string"&&/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(s)&&
    Number.isFinite(v)&&Math.abs(Number(s)-v)<=1e-6;
  for(let i=0;i<components.length;i++){
    const {ref,reference,pcb}=components[i],p=parts[i],q=positions[i];
    const plated=["pcbwb-shaped-tht-reference","pcbwb-round-tht-reference"].includes(reference?.format);
    if(!plated&&reference?.format!=="pcbwb-exact-footprint-reference")reject();
    const expected=["DO_NOT_ORDER_REFERENCE_ONLY",a.designSha256,ref,plated?"":reference.lcsc,reference.manufacturerPart,
      reference.package,plated?"THT":"SMD",reference.source,reference.drawing,reference.datum,1].map(safe);
    if(p.some((v,j)=>v!==expected[j])||q[0]!==expected[0]||q[1]!==a.designSha256||q[2]!==safe(ref)||
       !near(q[3],pcb.x)||!near(q[4],pcb.y)||!near(q[5],pcb.rotation)||
       !near(q[6],100+pcb.x)||!near(q[7],100-pcb.y)||!near(q[8],pcb.rotation)||
       q[9]!=="Top"||q[10]!==safe(reference.datum))reject();
  }
  return components.length;
}

// A detached ZIP is untrusted input. Validate the entire bounded inventory and
// embedded design/anchor parity before exposing a local read-only evidence session.
// This is not a fresh KiCad execution or authentication of an external archive.
export async function importShapedAssemblyEvidence(bytes,expectedSource){
  const max=32*1024*1024, sourceMax=2000000;
  const reject=()=>{throw Error("実装参考ZIPを読み込めません")};
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>max)reject();
  // Keep a private immutable-by-ownership snapshot for later combined export.
  bytes=new Uint8Array(bytes);
  let count=0,total=0,found=false;
  const names=new Set();
  const preliminary=unzipSync(bytes,{filter:e=>{
    if(names.has(e.name)||++count>18||!Number.isSafeInteger(e.originalSize)||e.originalSize<1||e.originalSize>max)reject();
    names.add(e.name);total+=e.originalSize;if(total>max)reject();
    if(e.name!=="design.json")return false;
    if(e.originalSize>sourceMax)reject();
    found=true;return true;
  }});
  const source=preliminary["design.json"];
  if(!found||!(source instanceof Uint8Array)||!source.length||source.length>sourceMax)reject();
  const submitted=expectedSource===undefined?source:expectedSource;
  if(!(submitted instanceof Uint8Array)||!submitted.length||submitted.length>sourceMax)reject();
  const envelope=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(submitted));
  const filledZone=envelope?.format==="pcbwb-shaped-zone-review";
  const {evidenceContext}=await hostedShapedPlatedReviewSummary(bytes,submitted,{assemblyReference:true,filledZone,withEvidence:true});
  const {model,binding,positions,outlineRecord,boardBytes,artifactIdentity}=evidenceContext;
  const template=shapedEvidenceTemplate(model,binding);
  const copy=raw=>{
    if(!(raw instanceof Uint8Array)||!raw.length||raw.length>4*1024*1024)reject();
    return new Uint8Array(raw);
  };
  const parse=raw=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
  const sha=async raw=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",raw)),x=>x.toString(16).padStart(2,"0")).join("");
  const review=async (evidenceBytes,geometryBytes)=>{
    const evidence=copy(evidenceBytes),geometry=geometryBytes===undefined?undefined:copy(geometryBytes);
    const result=shapedEvidenceReview(model,binding,positions,parse(evidence));
    const report={...result,evidenceSha256:await sha(evidence),archiveIntegrityChecked:true,
      archivedPosEvidenceOnly:true,archiveAuthenticated:false,freshIndependentPosAudit:false,freshIndependentDrc:false,freshGerberAudit:false};
    if(geometry!==undefined){
      report.footprintComparison={...compareShapedFootprintEvidence(model,report,parse(geometry)),geometryEvidenceSha256:await sha(geometry)};
      // An invalid or incomplete table must not hide the underlying geometry comparison.
      try{report.jlcpcbPreview=archivedShapedJlcpcbPreview(report,model,{...outlineRecord,...binding});}
      catch(e){report.jlcpcbPreviewError=e.message;}
    }
    return report;
  };
  // Explicitly opt in to a catalog-bound pair. No fresh verification is
  // implied by reusing the checked archive; keep the older preview unchanged.
  const catalogPreviewArchive=async (evidenceBytes,geometryBytes,bindingBytes=null,{includeFabrication=false}={})=>{
    if(typeof includeFabrication!=="boolean")reject();
    if(filledZone)throw Error("カタログ照合付き一括表はゾーンなし設計のみ対応");
    const evidence=copy(evidenceBytes),geometry=copy(geometryBytes);
    const sidecar=bindingBytes===null?null:copy(bindingBytes);
    if(sidecar!==null&&sidecar.length>65536)reject();
    const report=await review(evidence,geometry),v=report.jlcpcbPreview;
    if(!v||v.format!=="pcbwb-shaped-archived-jlcpcb-table-preview")throw Error("全端子照合と外形記録の一致が必要です");
    const p=crossCheckArchivedShapedCatalogPlacement(model,pinCatalog,sidecar===null?null:parse(sidecar),binding.designSha256,report);
    if(p.count!==v.count)reject();
    const catalog=strToU8(JSON.stringify(pinCatalog,null,2));
    const catalogSnapshotSha256=await sha(catalog),bindingFileSha256=sidecar===null?null:await sha(sidecar);
    const parity={...p,catalogSnapshotSha256,bindingFileSha256};
    const files={
      "REVIEW_ONLY-JLCPCB-BOM.csv":strToU8(p.files["REVIEW_ONLY-catalog-identity-BOM.csv"]),
      "REVIEW_ONLY-JLCPCB-CPL.csv":strToU8(v.files["REVIEW_ONLY-JLCPCB-CPL.csv"]),
      "review.json":strToU8(JSON.stringify({...report,catalogBomParity:parity},null,2)+"\n"),
      "DO_NOT_ORDER.txt":strToU8("REVIEW ONLY. Archived, unauthenticated placement and outline evidence. No fresh KiCad, DRC or Gerber audit. Catalog identity is not supplier, stock or assembly qualification. Do not order.\n"),
      "evidence/correction.json":evidence,"evidence/geometry.json":geometry,
      "evidence/catalog-snapshot.json":catalog,
      ...(sidecar===null?{}:{"evidence/tht-supplier-bindings.json":sidecar})
    };
    let total=0;const inventory={};
    for(const [name,data] of Object.entries(files)){
      if(!data.length||(total+=data.length)>16*1024*1024)reject();
      inventory[name]={bytes:data.length,sha256:await sha(data)};
    }
    // Only include files from the private, already checked source archive.
    // Keep the original paths under a separate prefix and the original manifest intact.
    if(includeFabrication){
      for(const [name,data] of Object.entries(unzipSync(bytes))){
        const path="fabrication-review/"+name;
        if(Object.hasOwn(files,path)||!(data instanceof Uint8Array)||!data.length||(total+=data.length)>48*1024*1024)reject();
        files[path]=data;inventory[path]={bytes:data.length,sha256:await sha(data)};
      }
    }
    files["review-manifest.json"]=strToU8(JSON.stringify({
      format:includeFabrication?"pcbwb-shaped-archived-catalog-combined-review":"pcbwb-shaped-archived-catalog-placement-files",version:1,scope:"review-only-not-for-order",
      ...(includeFabrication?{manufacturingQualified:false}:{}),
      archiveIntegrityChecked:true,archivedPosEvidenceOnly:true,archiveAuthenticated:false,
      freshIndependentPosAudit:false,freshIndependentDrc:false,freshGerberAudit:false,freshGerberOutlineAudit:false,
      supplierAuthenticated:false,stockVerified:false,centroidVerified:false,rotationQualified:false,assemblyVerified:false,orderReady:false,
      sourceArchiveSha256:await sha(bytes),designSha256:binding.designSha256,boardSha256:binding.boardSha256,manifestSha256:binding.manifestSha256,
      evidenceSha256:report.evidenceSha256,geometryEvidenceSha256:v.geometryEvidenceSha256,outlineSha256:v.outlineSha256,
      catalogSnapshotSha256,bindingFileSha256,count:p.count,groupCount:p.groupCount,catalogPlacementIdentityParity:true,files:inventory
    },null,2)+"\n");
    return zipSync(files);
  };
  const numberedLands=async referenceBytes=>{
    const raw=copy(referenceBytes),references=parse(raw);
    return boundShapedNumberedLands(model,new TextDecoder("utf-8",{fatal:true}).decode(boardBytes),
      references,{...binding,referencesSha256:await sha(raw)});
  };
  return {template,archiveBytes:()=>new Uint8Array(bytes),artifactIdentity:()=>({...artifactIdentity}),catalogPreviewArchive,
    catalogBindingChoices:()=>filledZone?[]:shapedThtBindingChoices(model,pinCatalog),
    catalogBindingBytes:selections=>{
      if(filledZone)throw Error("カタログ照合付き一括表はゾーンなし設計のみ対応");
      const selected=archivedShapedThtBindings(model,pinCatalog,binding.designSha256,selections);
      return selected===null?null:strToU8(JSON.stringify(selected,null,2)+"\n");
    },drawingRows:()=>drawingRows(model),pinConnections:()=>boundShapedPinConnections(model,pinCatalog,binding),numberedLands,review,async previewArchive(evidenceBytes,geometryBytes,{includeFabrication=false}={}){
    if(typeof includeFabrication!=="boolean")reject();
    const evidence=copy(evidenceBytes),geometry=geometryBytes===undefined?undefined:copy(geometryBytes);
    const report=await review(evidence,geometry);
    if(!report.jlcpcbPreview)throw Error("BOM/CPL参考出力には全端子照合と外形記録の一致が必要です");
    const files={...report.jlcpcbPreview.files,"review.json":JSON.stringify(report,null,2)+"\n",
      "DO_NOT_ORDER.txt":"REVIEW ONLY. Archived, unauthenticated POS and outline records; no fresh KiCad, DRC or Gerber audit. No supplier, stock, physical datum or factory qualification. Do not order.\n"};
    const output=Object.fromEntries(Object.entries(files).map(([name,content])=>[name,strToU8(content)]));
    if(includeFabrication){
      // Reuse the exact previously validated archive bytes, never caller-owned bytes.
      // Preserve the original manifest relative paths and avoid a second interpretation.
      const original=unzipSync(bytes);
      const packageFiles=Object.fromEntries(Object.entries(original).map(([name,value])=>["fabrication-review/"+name,value]));
      Object.assign(output,packageFiles,{"evidence/correction.json":evidence,"evidence/geometry.json":geometry});
      output["DO_NOT_ORDER.txt"]=strToU8("REVIEW ONLY. Combined archived fabrication and assembly data. No fresh KiCad, DRC or Gerber audit; no authentication, supplier, stock, physical datum or factory qualification. Do not order.\n");
      let total=0;
      const inventory={};
      for(const [name,value] of Object.entries(output)){
        if(!(value instanceof Uint8Array)||!value.length||(total+=value.length)>48*1024*1024)reject();
        inventory[name]={bytes:value.length,sha256:await sha(value)};
      }
      output["combined-review-manifest.json"]=strToU8(JSON.stringify({
        format:"pcbwb-shaped-archived-combined-review",version:1,orderReady:false,
        manufacturingQualified:false,archiveAuthenticated:false,freshIndependentDrc:false,
        freshIndependentPosAudit:false,freshGerberAudit:false,
        sourceArchiveSha256:await sha(bytes),designSha256:binding.designSha256,
        boardSha256:binding.boardSha256,manifestSha256:binding.manifestSha256,
        evidenceSha256:report.evidenceSha256,geometryEvidenceSha256:report.footprintComparison.geometryEvidenceSha256,
        files:inventory
      },null,2)+"\n");
    }
    return zipSync(output);
  }};
}

/** Explicit same-origin acquisition. Never accepts a caller-selected endpoint or
 * promotes the returned review archive to assembly/manufacturing qualification. */
export async function requestShapedAssemblyEvidence(raw,{signal,fetcher=fetch,electricalExport=false,bindings=null}={}){
  const max=32*1024*1024,sourceMax=2000000;
  if(!(raw instanceof Uint8Array)||!raw.length||raw.length>sourceMax)throw Error("設計JSONは2 MB以下にしてください");
  const source=new Uint8Array(raw),dec=new TextDecoder("utf-8",{fatal:true});
  const envelope=JSON.parse(dec.decode(source));
  const filledZone=envelope?.format==="pcbwb-shaped-zone-review";
  if(filledZone&&(envelope.version!==1||!Array.isArray(envelope.zones)||!envelope.zones.length))throw Error("未対応のゾーン入力");
  const model=filledZone?envelope.design:envelope;
  if(model?.format!=="pcbwb-detached-round-tht-board"||![1,2].includes(model.version))throw Error("独立設計の検証用JSONを選択してください");
  if(!globalThis.crypto?.subtle)throw Error("HTTPSまたはlocalhostが必要です");
  if(typeof electricalExport!=="boolean"||(electricalExport&&filledZone))throw Error("一括電気検証はゾーンなし設計のみ対応");
  if(bindings!==null&&(!electricalExport||filledZone||!(bindings instanceof Uint8Array)))throw Error("未対応のTHT対応付け");
  const sidecar=bindings===null?null:new Uint8Array(bindings);
  const scope=sidecar?"shaped-plated-tht-export":electricalExport?"shaped-plated-electrical-export":filledZone?"shaped-plated-zone-assembly-reference":"shaped-plated-assembly-reference";
  const endpoint=new URL("/api/"+scope,location.origin);
  const current=()=>!signal?.aborted;
  const opts={cache:"no-store",redirect:"error",mode:"same-origin",credentials:"same-origin",signal};
  const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
  async function readBounded(response,limit){
    const declared=response.headers.get("Content-Length");
    if(!current()||!response.ok||!response.body||(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limit))){
      await response.body?.cancel();throw Error("HTTP "+response.status+" または応答サイズ・中断");
    }
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{
      for(;;){
        const {done,value}=await reader.read();
        if(!current()){if(!done)await reader.cancel();throw Error("取得中断");}
        if(done)break;
        if((size+=value.byteLength)>limit){await reader.cancel();throw Error("応答サイズ超過");}
        chunks.push(value);
      }
    }finally{reader.releaseLock();}
    const bytes=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    return bytes;
  }
  let payload=source;
  if(sidecar){
    await explicitThtSelection(source,sidecar,model,sha);
    payload=new TextEncoder().encode(JSON.stringify({designJson:dec.decode(source),bindingsJson:dec.decode(sidecar)}));
    if(payload.length>sourceMax)throw Error("送信JSONは2 MB以下にしてください");
  }
  const info=await readManufacturingCapability(endpoint,"zip",opts,current,async(response,limit)=>{
    if(!response.headers.get("content-type")?.startsWith("application/json")){await response.body?.cancel();throw Error("製造機能一覧がJSONではありません");}
    return JSON.parse(dec.decode(await readBounded(response,limit)));
  },fetcher);
  if(info?.service!=="pcbwb-"+scope+"-v1"||info.orderReady!==false||!Array.isArray(info.copperLayers)||info.copperLayers.join()!=="2,4"||
     info.shapedPlated!==true||info.assemblyReference!==true||info.assemblyVerified!==false||
     (electricalExport?(info.filledZones!==false||info.singleExportExecution!==true||info.serverCatalog!==true):filledZone?info.filledZones!==true:Object.hasOwn(info,"filledZones")))throw Error("未対応の実装参考サービス");
  if(sidecar&&info.explicitThtBindings!==true)throw Error("THT対応付けサービス未対応");
  const sourceHash=await sha(payload);
  if(!current())throw Error("取得中断");
  const response=await fetcher(endpoint,{...opts,method:"POST",headers:{"Content-Type":"application/json"},body:payload});
  if(!response.headers.get("content-type")?.startsWith("application/zip")||response.headers.get("X-PCBWB-Source-SHA256")!==sourceHash){
    await response.body?.cancel();throw Error("参考ZIPの応答・送信ハッシュ照合に失敗しました");
  }
  const bytes=await readBounded(response,max);
  if(bytes.length<4||bytes[0]!==80||bytes[1]!==75||bytes[2]!==3||bytes[3]!==4||
     response.headers.get("X-PCBWB-Bundle-SHA256")!==await sha(bytes))throw Error("参考ZIPのハッシュ照合に失敗しました");
  const session=electricalExport?{summary:await hostedShapedPlatedReviewSummary(bytes,source,{assemblyReference:true,electricalExport:true,bindings:sidecar}),archiveBytes:()=>new Uint8Array(bytes)}:await importShapedAssemblyEvidence(bytes,source);
  if(!current())throw Error("取得中断");
  return session;
}
