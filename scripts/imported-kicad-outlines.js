// Read-only comparison of supplier copper geometry and raw serialized KiCad
// board instances. No routing, rewriting, release or manufacturing permission.
const eps=1e-5;
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=eps;
const angleNear=(a,b)=>near(((a-b+90)%180+180)%180-90,0);
const pos=n=>Number.isFinite(n)&&n>0;

// Parse a bounded subset of KiCad S-expressions as exact direct children.
// Quoted strings (including parentheses and escaped quotes) stay single atoms.
export function parseKicadBoard(text){
  const tokens=text.match(/"(?:\\.|[^"\\])*"|[()]|[^\s()"]+/g)??[];
  if(tokens.join("")!==text.replace(/"(?:\\.|[^"\\])*"|[\s]/g,m=>m.startsWith('"')?m:""))
    throw Error("Malformed KiCad tokens");
  const stack=[],roots=[];
  for(const token of tokens){
    if(token==="("){const node=[];(stack.at(-1)??roots).push(node);stack.push(node);}
    else if(token===")"){if(!stack.length)throw Error("Unbalanced KiCad expression");stack.pop();}
    else {if(!stack.length)throw Error("Unexpected KiCad atom");stack.at(-1).push(token);}
  }
  if(stack.length||roots.length!==1||roots[0][0]!=="kicad_pcb")throw Error("Invalid KiCad board");
  return roots[0];
}
const atom=s=>typeof s==="string"?(s.startsWith('"')?s.slice(1,-1):s):undefined;
const children=(node,key)=>node.filter(e=>Array.isArray(e)&&e[0]===key);
const one=(items,label)=>{if(items.length!==1)throw Error(label+" count "+items.length);return items[0];};
function num(s){
  if(typeof s!=="string"||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(s)||!Number.isFinite(Number(s)))
    throw Error("Invalid numeric atom");
  return Number(s);
}
function at(node){
  const a=one(children(node,"at"),"at");
  if(a.length!==3&&a.length!==4)throw Error("Invalid at");
  return {x:num(a[1]),y:num(a[2]),angle:a.length===4?num(a[3]):0};
}
function compareOutline(pad,p,placement,origin){
  const shape=atom(pad[3]),loc=at(pad),size=one(children(pad,"size"),"size");
  if(size.length!==3)throw Error("Invalid size");
  const w=num(size[1]),h=num(size[2]);
  if(!pos(w)||!pos(h))throw Error("Nonpositive size");
  const a=origin.angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  const b=placement.pcbRotation*Math.PI/180,cb=Math.cos(b),sb=Math.sin(b);
  const x=origin.x+c*loc.x+s*loc.y,y=origin.y-s*loc.x+c*loc.y;
  if(!near(x,100+placement.pcbX+p.x*cb-p.y*sb)||!near(y,100-placement.pcbY-p.x*sb-p.y*cb))
    throw Error("World center mismatch");
  const layers=one(children(pad,"layers"),"layers").slice(1).map(atom);
  if(!layers.includes("F.Cu")||new Set(layers).size!==layers.length||layers.some(l=>!["F.Cu","F.Mask","F.Paste"].includes(l)))
    throw Error("Copper layer mismatch");
  if(p.shape==="circle"){
    if(shape!=="circle"||!pos(p.radius)||!near(w,2*p.radius)||!near(h,2*p.radius))throw Error("Circle mismatch");
    return;
  }
  if(!["rect","rotated_rect","pill"].includes(p.shape)||!pos(p.width)||!pos(p.height)||!Number.isFinite(p.rotation))
    throw Error("Unsupported supplier geometry");
  const expectedAngle=p.rotation+placement.pcbRotation;
  // KiCad board-instance pad angles are absolute CCW, not footprint-local.
  const direct=near(w,p.width)&&near(h,p.height)&&angleNear(loc.angle,expectedAngle);
  const swapped=near(w,p.height)&&near(h,p.width)&&angleNear(loc.angle+90,expectedAngle);
  if(!direct&&!swapped)throw Error("Size or angle mismatch");
  if(p.shape!=="pill"){
    if(shape!=="rect")throw Error("Rectangle shape mismatch");
    return;
  }
  if(!pos(p.radius)||p.radius>Math.min(p.width,p.height)/2+eps)throw Error("Invalid supplier radius");
  let radius;
  if(shape==="oval")radius=Math.min(w,h)/2;
  else if(shape==="roundrect"){
    const ratio=one(children(pad,"roundrect_rratio"),"roundrect ratio");
    if(ratio.length!==2)throw Error("Invalid roundrect ratio");
    const value=num(ratio[1]);
    if(value<=0||value>.5)throw Error("Invalid roundrect ratio");
    radius=Math.min(w,h)*value;
  }else throw Error("Pill shape mismatch");
  if(!near(radius,p.radius))throw Error("Corner radius mismatch");
}
export function auditImportedKicadOutlines(pcbText,placements,expectedPads){
  const issues=[];let matched=0;
  const expected=placements.length*expectedPads.length;
  try{
    if(!expected||new Set(placements.map(p=>p.name)).size!==placements.length||
       new Set(expectedPads.map(p=>p.pin)).size!==expectedPads.length)throw Error("Invalid expected pin identities");
    const fps=children(parseKicadBoard(pcbText),"footprint");
    for(const placement of placements){
      try{
        const fp=one(fps.filter(f=>children(f,"property").some(p=>atom(p[1])==="Reference"&&atom(p[2])===placement.name)),"footprint");
        const origin=at(fp);
        if(!near(((origin.angle-placement.pcbRotation+180)%360+360)%360-180,0)||
           !near(origin.x,100+placement.pcbX)||!near(origin.y,100-placement.pcbY))throw Error("Footprint placement mismatch");
        const pads=children(fp,"pad").filter(p=>{
          const layer=one(children(p,"layers"),"layers").slice(1).map(atom);
          // Ignore only actual paste-only, unnumbered, netless apertures.
          return !(atom(p[1])===""&&atom(p[2])==="smd"&&layer.length===1&&layer[0]==="F.Paste"&&!children(p,"net").length);
        });
        if(pads.length!==expectedPads.length)throw Error("Copper pad count mismatch");
        for(const p of expectedPads){
          try{
            const actual=one(pads.filter(q=>atom(q[1])===p.pin),"pad");
            if(atom(actual[2])!=="smd")throw Error("Non-SMD pad");
            compareOutline(actual,p,placement,origin);matched++;
          }catch(e){issues.push({ref:placement.name+":"+p.pin,reason:String(e.message??e)});}
        }
      }catch(e){issues.push({ref:placement.name,reason:String(e.message??e)});}
    }
  }catch(e){issues.push({ref:"board",reason:String(e.message??e)});}
  return {matched,expected,issues,orderReady:false};
}

 // Mandatory gate for already-admitted parts only. Diagnostics alone are not
 // evidence of complete geometry; do not accept a zero-size or partial report.
export function requireCompleteCopperOutline(report,label){
  if(!report||!Number.isInteger(report.expected)||report.expected<1||
     report.matched!==report.expected||!Array.isArray(report.issues)||report.issues.length!==0||
     report.orderReady!==false)
    throw Error("Qualified copper outline parity failed "+label+": "+JSON.stringify(report));
  return report;
}


// Read the exact top-level copper expressions for the existing manual-route
// parity verifier, and ensure every numbered pad has its intended net.
export function routedProbeCopper(pcbText,project){
  const board=parseKicadBoard(pcbText);
  if(children(board,"zone").length||children(board,"arc").length)
    throw Error("Unexpected routed probe zones or arc tracks");
  const nets=children(board,"net"),ids=new Map();
  for(const n of nets){
    if(n.length!==3)throw Error("Invalid board net");
    const id=num(n[1]),name=atom(n[2]);
    if(!Number.isInteger(id)||id<0||typeof name!=="string"||ids.has(name)||[...ids.values()].includes(id))
      throw Error("Ambiguous board net");
    ids.set(name,id);
  }
  const fps=children(board,"footprint"),seen=new Set();
  for(const n of project.nets){
    const id=ids.get("/"+n.name);
    if(!id)throw Error("Missing routed probe net "+n.name);
    for(const p of n.pins){
      const key=p.ref+":"+p.pin;
      if(seen.has(key))throw Error("Duplicate routed probe pin "+key);
      seen.add(key);
      const fp=one(fps.filter(f=>children(f,"property").some(q=>atom(q[1])==="Reference"&&atom(q[2])===p.ref)),"routed probe footprint");
      const pad=one(children(fp,"pad").filter(q=>atom(q[1])===String(p.pin)),"routed probe pad");
      const pn=one(children(pad,"net"),"routed probe pad net");
      if(pn.length!==3||num(pn[1])!==id||atom(pn[2])!=="/"+n.name)
        throw Error("Wrong routed probe pad net "+key);
    }
  }
  const serialize=node=>Array.isArray(node)?"("+node.map(serialize).join(" ")+")":node;
  return {segments:children(board,"segment").map(serialize),vias:children(board,"via").map(serialize),pins:seen.size};
}

// Diagnostic inventory of actual serialized assembly layers. Match paste
// centers against independent rendered Circuit JSON, not the copper centers.
// Does NOT prove mask opening size, stencil geometry or manufacturer approval.
export function auditImportedKicadAssemblyLayers(pcbText,json,placements,expectedPads){
  const issues=[],components=[];
  const report=()=>({components,issues,centerParityOnly:true,assemblyVerified:false,orderReady:false});
  try{
    requireCompleteCopperOutline(auditImportedKicadOutlines(pcbText,placements,expectedPads),"assembly diagnostic");
    const board=parseKicadBoard(pcbText),fps=children(board,"footprint");
    for(const placement of placements){
      const ref=placement.name;
      try{
        const fp=one(fps.filter(f=>children(f,"property").some(p=>atom(p[1])==="Reference"&&atom(p[2])===ref)),"footprint");
        const origin=at(fp),a=origin.angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
        const source=one(json.filter(e=>e.type==="source_component"&&e.name===ref),"source component");
        const body=one(json.filter(e=>e.type==="pcb_component"&&e.source_component_id===source.source_component_id),"PCB component");
        if(!body.pcb_component_id)throw Error("Missing PCB component identity");
        const smtIds=new Set(json.filter(e=>e.type==="pcb_smtpad"&&e.pcb_component_id===body.pcb_component_id).map(e=>e.pcb_smtpad_id).filter(Boolean));
        const expected=json.filter(e=>e.type==="pcb_solder_paste"&&(e.pcb_component_id===body.pcb_component_id||smtIds.has(e.pcb_smtpad_id)));
        if(expected.some(e=>e.layer!=="top"||![e.x,e.y].every(Number.isFinite)))throw Error("Unsupported rendered paste center or layer");
        const maskPins=[],missingMaskPins=[],mask=[],paste=[];
        for(const pad of children(fp,"pad")){
          const pin=atom(pad[1]),layers=one(children(pad,"layers"),"layers").slice(1).map(atom);
          if(pin){
            if(layers.includes("F.Mask"))maskPins.push(pin);else missingMaskPins.push(pin);
          }
          if(!layers.includes("F.Paste")&&!layers.includes("F.Mask"))continue;
          const loc=at(pad),size=one(children(pad,"size"),"paste size"),shape=atom(pad[3]);
          if(size.length!==3||!["rect","roundrect","oval","circle"].includes(shape))throw Error("Unsupported serialized paste shape");
          const width=num(size[1]),height=num(size[2]);
          if(!pos(width)||!pos(height))throw Error("Nonpositive serialized paste size");
          const geometry={pin:pin||null,shape,width,height,rotation:loc.angle,
            x:origin.x+c*loc.x+s*loc.y-100,y:100-origin.y+s*loc.x-c*loc.y};
          if(layers.includes("F.Mask"))mask.push(geometry);
          if(layers.includes("F.Paste"))paste.push(geometry);
        }
        const unused=[...expected];let matched=0;
        for(const p of paste){
          const candidates=unused.filter(e=>near(e.x,p.x)&&near(e.y,p.y));
          if(candidates.length!==1)issues.push({ref,reason:"Missing or ambiguous rendered paste center"});
          else{unused.splice(unused.indexOf(candidates[0]),1);matched++;}
        }
        if(unused.length)issues.push({ref,reason:"Unserialized rendered paste centers",count:unused.length});
        if(!expected.length)issues.push({ref,reason:"No independent rendered paste centers"});
        if(missingMaskPins.length)issues.push({ref,reason:"Numbered pads without F.Mask",pins:missingMaskPins});
        components.push({ref,maskPins,missingMaskPins,mask,paste,expectedPasteCenters:expected.length,matchedPasteCenters:matched,rectangularCoverage:rectangularPasteCoverage(placement,expectedPads,paste)});
      }catch(e){issues.push({ref,reason:String(e.message??e)});}
    }
  }catch(e){issues.push({ref:"board",reason:String(e.message??e)});}
  return report();
}

// Nominal rectangular paste/copper area comparison only. This is not the
// actual plotted stencil or a process rule; split, offset and nonrectangular
// apertures are deliberately reported as unsupported rather than guessed.
export function rectangularPasteCoverage(placement,expectedPads,paste){
  const rows=[],issues=[],used=new Set();
  const angle=placement.pcbRotation,t=angle*Math.PI/180,c=Math.cos(t),s=Math.sin(t);
  for(const pad of expectedPads){
    const pin=pad.pin;
    if(!["rect","rotated_rect"].includes(pad.shape)||!pos(pad.width)||!pos(pad.height)||!Number.isFinite(pad.rotation)){
      issues.push({pin,reason:"Unsupported copper rectangle"});continue;
    }
    const x=placement.pcbX+c*pad.x-s*pad.y,y=placement.pcbY+s*pad.x+c*pad.y;
    const candidates=paste.map((a,i)=>({a,i})).filter(({a})=>near(a.x,x)&&near(a.y,y));
    if(candidates.length!==1){issues.push({pin,reason:"Missing or ambiguous centered aperture"});continue;}
    const {a,i}=candidates[0];
    if(used.has(i)){issues.push({pin,reason:"Aperture shared by multiple copper pads"});continue;}
    used.add(i);
    if(a.shape!=="rect"||!pos(a.width)||!pos(a.height)||!Number.isFinite(a.rotation)||(a.pin!==null&&a.pin!==pin)){
      issues.push({pin,reason:"Unsupported aperture geometry or pin"});continue;
    }
    const target=angle+pad.rotation;
    const direct=angleNear(a.rotation,target),swapped=angleNear(a.rotation+90,target);
    if(!direct&&!swapped){issues.push({pin,reason:"Aperture axes not aligned with copper"});continue;}
    const width=direct?a.width:a.height,height=direct?a.height:a.width;
    const areaRatio=(width*height)/(pad.width*pad.height);
    if(!Number.isFinite(areaRatio)||!pos(areaRatio)){issues.push({pin,reason:"Invalid area ratio"});continue;}
    rows.push({pin,copperWidth:pad.width,copperHeight:pad.height,pasteWidth:width,pasteHeight:height,areaRatio});
  }
  if(used.size!==paste.length)issues.push({reason:"Unassigned apertures",count:paste.length-used.size});
  return {rows,issues,complete:expectedPads.length>0&&rows.length===expectedPads.length&&issues.length===0,
    scope:"Centered aligned rectangular nominal aperture area only",assemblyVerified:false,orderReady:false};
}


// Audit the standalone footprint after KiCad has loaded and re-saved it.
// No board placement, mask/paste geometry or manufacturing approval is implied.
export function auditIndependentKicadModule(moduleText, candidate){
  const issues=[];let matched=0;
  const expected=candidate?.pads?.length??0;
  try{
    if(!expected||candidate.orderReady!==false||candidate.scope!=="smd-copper-pad-only-review"||
       new Set(candidate.pads.map(p=>p.pin)).size!==expected)
      throw Error("Invalid independent candidate");
    const board=parseKicadBoard("(kicad_pcb "+moduleText+")");
    if(board.length!==2||!Array.isArray(board[1])||board[1][0]!=="footprint")
      throw Error("Expected one standalone footprint");
    const fp=board[1];
    if(atom(fp[1])!==candidate.moduleName)throw Error("Footprint identity mismatch");
    const layer=one(children(fp,"layer"),"footprint layer");
    if(layer.length!==2||atom(layer[1])!=="F.Cu")throw Error("Footprint side mismatch");
    const pads=children(fp,"pad");
    if(pads.length!==expected)throw Error("Pad count mismatch");
    for(const p of candidate.pads){
      try{
        const actual=one(pads.filter(q=>atom(q[1])===p.pin),"pad");
        if(atom(actual[2])!=="smd")throw Error("Non-SMD pad");
        const layers=one(children(actual,"layers"),"layers").slice(1).map(atom).sort();
        if(layers.join(",")!=="F.Cu,F.Mask,F.Paste")throw Error("Unexpected pad layers");
        compareOutline(actual,p,{pcbX:0,pcbY:0,pcbRotation:0},{x:100,y:100,angle:0});
        matched++;
      }catch(e){issues.push({pin:p.pin,reason:String(e.message??e)});}
    }
  }catch(e){issues.push({reason:String(e.message??e)});}
  return {matched,expected,issues,scope:"standalone-copper-outline-parity",orderReady:false};
}


 // Compare native review-board instances against independent, normalized candidates.
 // Only caller-selected top SMD instances; never substitutes geometry or certifies DRC.
// Report raw local copper geometry even when the strict comparator fails on
// the first mismatch. Local coordinates use +Y up, independently of placement.
// Axis dimensions/angles are raw, not optimized or used to grant approval.
// Canonicalize signed zero at the report boundary: JSON cannot preserve -0.
const reportZero=n=>n===0?0:n;
const reportPoint=(x,y)=>({x:reportZero(x),y:reportZero(y)});

// Fixed pin identities; compare only coordinate-frame hypotheses. A reflected
// frame is diagnostic, never a valid top-side placement or a pin permutation.
// The fitted translation is the mean residual, not a change to the design.
function independentFrameHypotheses(rows,expected){
  if(expected<2||rows.length!==expected||
    new Set(rows.map(p=>p.pin)).size!==expected||
    rows.some(p=>![p.expected.x,p.expected.y,p.observed.x,p.observed.y].every(Number.isFinite)))
    return {complete:false};
  const transforms=[
    [0,(x,y)=>[x,y]], [90,(x,y)=>[-y,x]],
    [180,(x,y)=>[-x,-y]], [270,(x,y)=>[y,-x]]
  ];
  const hypotheses=[];
  for(const reflectedX of [false,true])for(const [rotationDeg,rotate] of transforms){
    const deltas=rows.map(p=>{
      const [x,y]=rotate(reflectedX?-p.expected.x:p.expected.x,p.expected.y);
      return {x:p.observed.x-x,y:p.observed.y-y};
    });
    const offset=reportPoint(deltas.reduce((s,p)=>s+p.x,0)/expected,
      deltas.reduce((s,p)=>s+p.y,0)/expected);
    const distances=deltas.map(p=>Math.hypot(p.x-offset.x,p.y-offset.y));
    const maxResidualMm=Math.max(...distances),rmsResidualMm=Math.hypot(...distances)/Math.sqrt(expected);
    if(![offset.x,offset.y,maxResidualMm,rmsResidualMm].every(Number.isFinite))return {complete:false};
    hypotheses.push({rotationDeg,reflectedX,offsetMm:offset,maxResidualMm,rmsResidualMm});
  }
  return {complete:true,scope:"pin-center-frame-diagnostic-only",hypotheses};
}

function independentPadDelta(actual,source,placement){
  const loc=at(actual),size=one(children(actual,"size"),"size");
  if(size.length!==3)throw Error("Invalid size");
  const width=num(size[1]),height=num(size[2]),shape=atom(actual[3]);
  if(!pos(width)||!pos(height))throw Error("Nonpositive size");
  const radius=shape==="circle"||shape==="oval"?Math.min(width,height)/2:
    shape==="roundrect"?Math.min(width,height)*num(one(children(actual,"roundrect_rratio"),"roundrect ratio")[1]):null;
  const expected={...reportPoint(source.x,source.y),width:source.shape==="circle"?2*source.radius:source.width,
    height:source.shape==="circle"?2*source.radius:source.height,rotation:source.rotation??0,
    shape:source.shape,radius:source.radius??null};
  const observed={...reportPoint(loc.x,-loc.y),width,height,rotation:((loc.angle-placement.pcbRotation)%360+360)%360,shape,radius};
  const delta=reportPoint(observed.x-expected.x,observed.y-expected.y);
  return {pin:source.pin,expected,observed,centerDeltaMm:delta,
    centerDistanceMm:Math.hypot(delta.x,delta.y)};
}
function independentCenterSummary(rows,expected){
  if(!expected||rows.length!==expected)return {complete:false};
  const mean=reportPoint(rows.reduce((s,p)=>s+p.centerDeltaMm.x,0)/expected,
    rows.reduce((s,p)=>s+p.centerDeltaMm.y,0)/expected);
  const maxResidualMm=Math.max(...rows.map(p=>Math.hypot(p.centerDeltaMm.x-mean.x,p.centerDeltaMm.y-mean.y)));
  return {complete:true,meanLocalOffsetMm:mean,maxResidualMm,
    uniformNonzeroOffset:Math.hypot(mean.x,mean.y)>eps&&maxResidualMm<=eps,
    maxCenterDistanceMm:Math.max(...rows.map(p=>p.centerDistanceMm))};
}

export function auditNativeIndependentOutlines(pcbText,entries){
  if(!Array.isArray(entries)||!entries.length||entries.length>100||
     new Set(entries.map(e=>e.ref)).size!==entries.length)throw Error("Invalid independent board selection");
  const fps=children(parseKicadBoard(pcbText),"footprint");
  const results=entries.map(({ref,placement,candidate})=>{
    let matched=0;const issues=[],padDeltas=[],expected=candidate?.pads?.length??0;
    try{
      if(typeof ref!=="string"||!ref||!expected||candidate.orderReady!==false||
        candidate.scope!=="smd-copper-pad-only-review"||!placement||
        ![placement.x,placement.y,placement.rotation].every(Number.isFinite)||
        (placement.side!==undefined&&placement.side!=="top"))throw Error("Invalid independent board instance");
      // Native serializer uses fp_text reference, not KiCad's rewritten property.
      const identity=fp=>[
        ...children(fp,"fp_text").filter(p=>atom(p[1])==="reference"),
        ...children(fp,"property").filter(p=>atom(p[1])==="Reference")
      ].map(p=>atom(p[2]));
      const fp=one(fps.filter(f=>identity(f).includes(ref)),"reference footprint");
      if(identity(fp).some(v=>v!==ref))throw Error("Conflicting footprint identity");
      const layer=one(children(fp,"layer"),"footprint layer");
      if(layer.length!==2||atom(layer[1])!=="F.Cu")throw Error("Not a top footprint");
      const origin=at(fp),p={pcbX:placement.x,pcbY:placement.y,pcbRotation:placement.rotation};
      if(!near(origin.x,100+p.pcbX)||!near(origin.y,100-p.pcbY)||
        !near(((origin.angle-p.pcbRotation+180)%360+360)%360-180,0))throw Error("Footprint placement mismatch");
      const pads=children(fp,"pad");
      if(pads.length!==expected)throw Error("Copper pad count mismatch");
      for(const source of candidate.pads){
        try{
          const actual=one(pads.filter(q=>atom(q[1])===source.pin),"pad");
          if(atom(actual[2])!=="smd")throw Error("Non-SMD pad");
          padDeltas.push(independentPadDelta(actual,source,p));
          compareOutline(actual,source,p,origin);matched++;
        }catch(e){issues.push({pin:source.pin,reason:String(e.message??e)});}
      }
    }catch(e){issues.push({reason:String(e.message??e)});}
    return {ref,lcsc:candidate?.lcsc,expected,matched,issues,padDeltas,centerSummary:independentCenterSummary(padDeltas,expected),frameDiagnostic:independentFrameHypotheses(padDeltas,expected)};
  });
  return {instances:results,allSelectedMatch:results.every(x=>x.expected>0&&x.matched===x.expected&&!x.issues.length),
    scope:"selected-native-top-smd-copper-only",orderReady:false};
}
