const identity=["lcsc","manufacturerPart","package","side"], correction=["offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"], top=["format","version","revisionSha256","boardSha256","reviewManifestSha256","placements"];
function exact(o,keys){return o!==null&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(o,k))}

function hash(s){return typeof s==="string"&&/^[0-9a-f]{64}$/.test(s)}

function description(s){return typeof s==="string"&&s.trim().length>0&&[...s].length<=500}

function validIdentity(v,allowBottom=false){return typeof v.lcsc==="string"&&/^C[1-9][0-9]{0,11}$/.test(v.lcsc)&&description(v.manufacturerPart)&&description(v.package)&&(v.side==="Top"||(allowBottom&&v.side==="Bottom"))}

function validValue(k,v,partial){if(v===null)return partial;if(k==="datumSource"||k==="orientationSource")return description(v);return typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=(k==="angleOffsetDeg"?360:100)}

function validateTemplate(doc,complete=false,format="pcbwb-independent-assembly-correction-input",allowBottom=false){
 if(typeof allowBottom!=="boolean"||(allowBottom&&format!=="pcbwb-common-artwork-assembly-correction-input"))throw Error("Invalid correction scope");
 if(!exact(doc,top)||doc.format!==format||doc.version!==1||!["revisionSha256","boardSha256","reviewManifestSha256"].every(k=>hash(doc[k]))||!Array.isArray(doc.placements)||doc.placements.length<1||doc.placements.length>100)throw Error("独立実装補正テンプレートの形式が不正です");
 const seen=new Set();
 for(const row of doc.placements){
  if(!exact(row,["ref",...identity,...correction])||typeof row.ref!=="string"||!/^[A-Za-z]+[0-9]+$/.test(row.ref)||row.ref.length>128||seen.has(row.ref)||!validIdentity(row,allowBottom)||!correction.every(k=>validValue(k,row[k],!complete)))throw Error("部品識別情報または補正値が不正・未入力です: "+String(row?.ref??"?"));
  seen.add(row.ref);
 }
 return JSON.parse(JSON.stringify(doc));
}

function editTemplate(doc,ref,key,value){
 const copy=validateTemplate(doc);
 if(!correction.includes(key))throw Error("識別情報は変更できません");
 const row=copy.placements.find(p=>p.ref===ref);
 if(!row||!validValue(key,value,true))throw Error("補正入力が不正です");
 row[key]=value;return copy;
}

function prefillTemplate(doc,anchor,catalog){
 const copy=validateTemplate(doc);
 if(!anchor||anchor.format!=="pcbwb-independent-review-anchor-audit"||anchor.version!==1||anchor.scope!=="model-anchor-and-angle-only-not-jlcpcb-cpl"||!["revisionSha256","boardSha256","reviewManifestSha256"].every(k=>anchor[k]===copy[k])||!hash(anchor.footprintsSha256)||["orderReady","sourceAuthenticated","drcRerun","centroidVerified","rotationVerified","assemblyVerified"].some(k=>anchor[k]!==false)||["anchorParity","modelAngleParity","reviewPartsPlacementParity"].some(k=>anchor[k]!==true))throw Error("配置原点レポートがテンプレートと一致しません");
 if(!exact(catalog,["format","version","footprintsSha256","entries"])||catalog.format!=="pcbwb-detached-assembly-evidence-catalog"||catalog.version!==1||catalog.footprintsSha256!==anchor.footprintsSha256||!Array.isArray(catalog.entries)||catalog.entries.length>10000)throw Error("カタログのフットプリントスナップショットが一致しません");
 const key=v=>JSON.stringify(identity.map(k=>v[k])), byId=new Map();
 for(const e of catalog.entries){
  if(!exact(e,[...identity,...correction])||!validIdentity(e,true)||!correction.every(k=>validValue(k,e[k],false))||byId.has(key(e)))throw Error("カタログに不正または重複する部品があります");
  byId.set(key(e),e);
 }
 let filled=0;
 for(const p of copy.placements){
  const e=byId.get(key(p));if(!e)continue;
  for(const k of correction)if(p[k]!==null&&p[k]!==e[k])throw Error("入力済み補正とカタログが矛盾します: "+p.ref);
  if(correction.some(k=>p[k]===null))filled++;
  for(const k of correction)p[k]=e[k];
 }
 return {document:copy,filled};
}
export {validateTemplate,editTemplate,prefillTemplate};

/** Validate a fresh hosted calculation against the exact submitted evidence and
 * the previously checked ZIP anchor. This is review only, not factory approval. */
// Top-side local X right, Y up; CCW. No factory qualification.
export function topPlacementCorrection(a,e){
 if(![0,90,180,270].includes(a?.modelRotationDeg)||
    ![a.kiCadXmm,a.kiCadYmm,e?.offsetXmm,e?.offsetYmm,e?.angleOffsetDeg].every(Number.isFinite))
   throw Error("Invalid top-side placement correction");
 const x=e.offsetXmm,y=e.offsetYmm;
 const [dx,dy]=[[x,y],[-y,x],[-x,-y],[y,-x]][a.modelRotationDeg/90];
 return {candidateXmm:a.kiCadXmm+dx,candidateYmm:a.kiCadYmm+dy,
   candidateRotationDeg:((a.modelRotationDeg+e.angleOffsetDeg)%360+360)%360};
}

function validateHostedCorrection(report,doc,anchor,requestSha){
 const input=validateTemplate(doc,true), invalid=()=>{throw Error("実装補正の再検証結果が一致しません")};
 const falseFlags=["orderReady","sourceAuthenticated","centroidVerified","rotationVerified","assemblyVerified"];
 const bound=["boardSha256","revisionSha256"];
 const snapshots=["workspaceSha256","catalogSha256","footprintsSha256"];
 const fresh=report?.anchorAudit;
 if(!anchor||!hash(requestSha)||!report||report.format!=="pcbwb-independent-assembly-correction-review"||report.version!==1||
   report.requestSha256!==requestSha||report.inputReviewManifestSha256!==input.reviewManifestSha256||
   anchor.reviewManifestSha256!==input.reviewManifestSha256||!hash(report.reviewManifestSha256)||
   report.freshIndependentDrc!==true||report.sideSpecificAngleOffset!==true||
   report.coordinateFrame!=="KiCad POS absolute X right Y up; Gerber origin not checked"||
   falseFlags.some(k=>report[k]!==false)||
   bound.some(k=>report[k]!==input[k]||anchor[k]!==input[k])||
   snapshots.some(k=>!hash(anchor[k])||report[k]!==anchor[k])||
   !hash(anchor.reviewPartsSha256)||!hash(anchor.placementSha256)||
   report.bomSha256!==anchor.reviewPartsSha256||report.placementSha256!==anchor.placementSha256||
   !fresh||fresh.format!=="pcbwb-independent-review-anchor-audit"||fresh.version!==1||
   fresh.scope!=="model-anchor-and-angle-only-not-jlcpcb-cpl"||fresh.reviewManifestSha256!==report.reviewManifestSha256||
   [...bound,...snapshots,"reviewPartsSha256","placementSha256"].some(k=>fresh[k]!==anchor[k])||
   [...falseFlags,"drcRerun"].some(k=>fresh[k]!==false)||
   ["anchorParity","modelAngleParity","reviewPartsPlacementParity"].some(k=>fresh[k]!==true)||
   fresh.reviewPartsCount!==input.placements.length||
   ![report.placements,anchor.placements,fresh.placements].every(p=>Array.isArray(p)&&p.length===input.placements.length))invalid();
 const byRef=new Map(input.placements.map(p=>[p.ref,p]));
 const old=new Map(anchor.placements.map(p=>[p?.ref,p]));
 const now=new Map(fresh.placements.map(p=>[p?.ref,p]));
 if(old.size!==byRef.size||now.size!==byRef.size)invalid();
 const coord=["modelXmm","modelYmm","modelRotationDeg","kiCadXmm","kiCadYmm","kiCadRotationDeg"];
 const seen=new Set();
 for(const p of report.placements){
  const e=byRef.get(p?.ref),a=old.get(p?.ref),b=now.get(p?.ref);
  if(!e||!a||!b||seen.has(p.ref)||p.lcsc!==e.lcsc||p.side!==e.side||
    a.side!==e.side||b.side!==e.side||coord.some(k=>!Number.isFinite(a[k])||a[k]!==b[k])||
    ![0,90,180,270].includes(a.modelRotationDeg)||
    !exact(p.correction,Object.keys(e))||Object.keys(e).some(k=>p.correction[k]!==e[k])||
    ![p.candidateXmm,p.candidateYmm,p.candidateRotationDeg].every(Number.isFinite))invalid();
  const expected=topPlacementCorrection(a,e);
  if(Math.abs(p.candidateXmm-expected.candidateXmm)>0.000001||
     Math.abs(p.candidateYmm-expected.candidateYmm)>0.000001||
     Math.abs(p.candidateRotationDeg-expected.candidateRotationDeg)>0.000001)invalid();
  seen.add(p.ref);
 }
 return report;
}
export {validateHostedCorrection};

/** Common artwork inputs are deliberately distinct from independent workspace inputs.
 * Copy immutable identities and digest bindings from the checked snapshot only. */
export function collectCommonCorrections(template,values,complete=false){
 const format="pcbwb-common-artwork-assembly-correction-input";
 const copy=validateTemplate(template,false,format);
 if(!Array.isArray(values)||values.length!==copy.placements.length)throw Error("全部品の補正入力が必要です");
 const rows=new Map();
 for(const row of values){
  if(!exact(row,["ref",...correction])||typeof row.ref!=="string"||rows.has(row.ref)||
     !correction.every(k=>validValue(k,row[k],!complete)))throw Error("補正入力が不正・未入力です");
  rows.set(row.ref,row);
 }
 for(const p of copy.placements){
  const row=rows.get(p.ref);
  if(!row)throw Error("部品番号が一致しません");
  for(const k of correction)p[k]=row[k];
 }
 return validateTemplate(copy,complete,format);
}


/** Restore user-entered evidence only against the exact checked snapshot.
 * Import is not qualification, and cannot rebind an older board or manifest. */
export function restoreCommonCorrections(template,saved){
 const format="pcbwb-common-artwork-assembly-correction-input";
 const current=validateTemplate(template,false,format), imported=validateTemplate(saved,false,format);
 if(["revisionSha256","boardSha256","reviewManifestSha256"].some(k=>current[k]!==imported[k])||
    current.placements.length!==imported.placements.length)throw Error("現在の製造参考ZIPと補正JSONが一致しません");
 const byRef=new Map(imported.placements.map(p=>[p.ref,p]));
 const values=current.placements.map(p=>{
  const row=byRef.get(p.ref);
  if(!row||identity.some(k=>row[k]!==p[k]))throw Error("部品識別情報が一致しません: "+p.ref);
  return Object.fromEntries(["ref",...correction].map(k=>[k,row[k]]));
 });
 return collectCommonCorrections(current,values);
}

/** Explicit DNP selection for the checked common artwork snapshot.
 * This changes neither the board nor the correction evidence. */
export function collectCommonVariant(template,excludedRefs){
 const current=validateTemplate(template,false,"pcbwb-common-artwork-assembly-correction-input");
 const refs=new Set(current.placements.map(p=>p.ref));
 if(new Set([...refs].map(r=>r.toUpperCase())).size!==refs.size||
    !Array.isArray(excludedRefs)||excludedRefs.length<1||excludedRefs.length>=refs.size||
    !excludedRefs.every(r=>typeof r==="string"&&refs.has(r))||
    new Set(excludedRefs).size!==excludedRefs.length)throw Error("実在する部品を重複なく選び、少なくとも1部品を実装してください");
 return {format:"pcbwb-common-artwork-assembly-variant-input",version:1,
  revisionSha256:current.revisionSha256,boardSha256:current.boardSha256,
  reviewManifestSha256:current.reviewManifestSha256,excludedRefs:[...excludedRefs].sort()};
}

// Restore only selection intent, never approval or correction evidence.
// An explicit rebind permits a newly generated manifest for an identical design
// and PCB; the returned selection always belongs to the current checked snapshot.
function validateVariantShape(saved){
 const keys=["format","version","revisionSha256","boardSha256","reviewManifestSha256","excludedRefs"];
 if(!exact(saved,keys)||saved.format!=="pcbwb-common-artwork-assembly-variant-input"||saved.version!==1||
    !["revisionSha256","boardSha256","reviewManifestSha256"].every(k=>hash(saved[k]))||
    !Array.isArray(saved.excludedRefs)||saved.excludedRefs.length<1||saved.excludedRefs.length>99||
    !saved.excludedRefs.every(r=>typeof r==="string"&&r.length<=128&&/^[A-Za-z]+[0-9]+$/.test(r))||
    new Set(saved.excludedRefs).size!==saved.excludedRefs.length)throw Error("DNP選択JSONの形式が不正です");
}
export function restoreCommonVariant(template,saved,allowManifestRebind=false){
 validateVariantShape(saved);
 if(typeof allowManifestRebind!=="boolean")throw Error("DNP引継ぎ指定が不正です");
 const selection=collectCommonVariant(template,saved.excludedRefs);
 if(["revisionSha256","boardSha256"].some(k=>saved[k]!==selection[k]))
   throw Error("現在の設計・PCBとDNP選択JSONが一致しません");
 const rebound=saved.reviewManifestSha256!==selection.reviewManifestSha256;
 if(rebound&&!allowManifestRebind)throw Error("製造マニフェストが異なります。選択のみ引継ぐ場合は明示的に許可してください");
 return {selection,rebound};
}


// Named local intent only. Keep storage separate from physical design and
// manufacturing hashes. A fresh checked template is required for every action.
const variantArchiveFormat="pcbwb-common-named-dnp-local";
function variantName(name){
  if(typeof name!=="string"||name!==name.trim()||!name||[...name].length>80||/[\u0000-\u001f\u007f]/u.test(name))
    throw Error("DNP名は1〜80文字で入力してください");
  return name;
}
export function commonVariantStorageKey(template){
  const t=validateTemplate(template,false,"pcbwb-common-artwork-assembly-correction-input");
  return "pcbwb.common-dnp.v1."+t.revisionSha256+"."+t.boardSha256;
}
function parseNamedArchive(raw){
  if(raw===null)return [];
  if(typeof raw!=="string"||raw.length>500000)throw Error("DNP保存データのサイズが不正です");
  const doc=JSON.parse(raw);
  if(!exact(doc,["format","version","entries"])||doc.format!==variantArchiveFormat||doc.version!==1||
     !Array.isArray(doc.entries)||doc.entries.length>20)throw Error("DNP保存データの形式が不正です");
  const seen=new Set();
  return doc.entries.map(e=>{
    if(!exact(e,["name","selection"])||seen.has(variantName(e.name)))throw Error("DNP保存名が不正・重複しています");
    seen.add(e.name);
    validateVariantShape(e.selection);
    return e;
  });
}
export function readCommonNamedVariants(template,raw){
  commonVariantStorageKey(template);
  return parseNamedArchive(raw).map(e=>{
    // Validate against current design, but do not silently rebind stored manifest.
    const {selection}=restoreCommonVariant(template,e.selection,true);
    return {name:e.name,selection:{...selection,reviewManifestSha256:e.selection.reviewManifestSha256}};
  });
}
export function editCommonNamedVariants(template,raw,name,excludedRefs){
  name=variantName(name);
  const entries=readCommonNamedVariants(template,raw),index=entries.findIndex(e=>e.name===name);
  if(excludedRefs===null){
    if(index<0)throw Error("保存名が存在しません");
    entries.splice(index,1);
  }else{
    if(index>=0)throw Error("同名のDNP設定が存在します。別名で保存してください");
    if(entries.length>=20)throw Error("DNP保存数は20件までです");
    entries.push({name,selection:collectCommonVariant(template,excludedRefs)});
  }
  return JSON.stringify({format:variantArchiveFormat,version:1,entries});
}


/** Transfer a collection of named DNP intents, not manufacturing evidence.
 * Keep each original manifest binding; restore still requires explicit rebind. */
export function exportCommonNamedVariants(template,raw){
  const entries=readCommonNamedVariants(template,raw);
  if(!entries.length)throw Error("保存済みDNP設定がありません");
  return JSON.stringify({format:variantArchiveFormat,version:1,entries});
}

/** Atomic additive import. Do not silently replace even an identical name. */
export function mergeCommonNamedVariants(template,raw,incomingRaw){
  const existing=readCommonNamedVariants(template,raw);
  if(typeof incomingRaw!=="string")throw Error("DNPアーカイブが不正です");
  const incoming=readCommonNamedVariants(template,incomingRaw);
  if(!incoming.length)throw Error("読込対象のDNP設定がありません");
  const names=new Set(existing.map(e=>e.name));
  if(incoming.some(e=>names.has(e.name)))throw Error("同名のDNP設定が存在します。既存の設定は変更しません");
  if(existing.length+incoming.length>20)throw Error("DNP保存数は20件までです");
  const next=JSON.stringify({format:variantArchiveFormat,version:1,entries:[...existing,...incoming]});
  readCommonNamedVariants(template,next);
  return next;
}

/** Portable artwork project + named assembly intent. Not an approved design or
 * a replacement for the native schema. Open the design first, then generate a
 * fresh checked parts snapshot before explicitly importing the named variants. */
export const commonVariantProjectFormat="pcbwb-common-artwork-project-variants";
export function readCommonVariantProject(raw){
  if(typeof raw!=="string"||raw.length<1||raw.length>4000000)throw Error("統合プロジェクトのサイズが不正です");
  const envelope=JSON.parse(raw);
  if(!exact(envelope,["format","version","documentJson","revisionSha256","boardSha256","archiveJson"])||
     envelope.format!==commonVariantProjectFormat||envelope.version!==1||
     !hash(envelope.revisionSha256)||!hash(envelope.boardSha256)||
     typeof envelope.documentJson!=="string"||envelope.documentJson.length>2000000||
     typeof envelope.archiveJson!=="string")throw Error("統合プロジェクトの形式が不正です");
  const document=JSON.parse(envelope.documentJson),p=document?.project;
  // The actual artwork editor must still admit this document with its catalog.
  if(!p||![3,4].includes(p.schemaVersion)||!Array.isArray(p.components)||p.components.length<2||p.components.length>100||
     !p.components.every(c=>typeof c?.ref==="string"&&c.ref.length<=128&&/^[A-Za-z]+[0-9]+$/.test(c.ref)))
    throw Error("統合プロジェクトの部品情報が不正です");
  const refs=new Set(p.components.map(c=>c.ref));
  if(refs.size!==p.components.length||new Set([...refs].map(r=>r.toUpperCase())).size!==refs.size)
    throw Error("部品番号が重複しています");
  const entries=parseNamedArchive(envelope.archiveJson);
  if(!entries.length||entries.some(({selection:s})=>s.revisionSha256!==envelope.revisionSha256||
     s.boardSha256!==envelope.boardSha256||s.excludedRefs.length>=refs.size||
     !s.excludedRefs.every(r=>refs.has(r))))throw Error("統合プロジェクトのDNP設定が一致しません");
  return {document,documentJson:envelope.documentJson,archiveJson:envelope.archiveJson,
    revisionSha256:envelope.revisionSha256,boardSha256:envelope.boardSha256};
}
export function createCommonVariantProject(document,template,raw){
  const archiveJson=exportCommonNamedVariants(template,raw);
  const result=JSON.stringify({format:commonVariantProjectFormat,version:1,documentJson:JSON.stringify(document),
    revisionSha256:template.revisionSha256,boardSha256:template.boardSha256,archiveJson});
  readCommonVariantProject(result);
  return result;
}
export function mergeCommonVariantProject(document,template,raw,incomingRaw){
  const incoming=readCommonVariantProject(incomingRaw);
  if(incoming.documentJson!==JSON.stringify(document)||
     incoming.revisionSha256!==template.revisionSha256||incoming.boardSha256!==template.boardSha256)
    throw Error("現在の設計・検証済みPCBと統合プロジェクトが一致しません");
  return mergeCommonNamedVariants(template,raw,incoming.archiveJson);
}
