import test from "node:test";
import assert from "node:assert/strict";
import {scopedFootprintPlacements,qualifiedFootprintId,relativePadAngle,auditQualifiedKicadPads,qualifiedPadBlocks,relativeQualifiedPadAngles,snapTargetForWireEndpoint,setQualifiedValue,qualifiedAutoRoutingProps,verifyQualifiedRoutingProfile,qualifiedFabricationRuleInput,verifyQualifiedFabricationRule} from "../scripts/qualified-kicad.js";
const p={name:"Q1",lcsc:"C65189",pcbRotation:90};
test("qualified footprints use exact supplier + instance identities",()=>{
  assert.equal(qualifiedFootprintId(p),"tscircuit:pcbwb_C65189_Q1");
  assert.notEqual(qualifiedFootprintId(p),qualifiedFootprintId({...p,name:"Q2"}));
  assert.throws(()=>qualifiedFootprintId({...p,lcsc:"../bad"}));
});
test("library pad angle is relative; local center and size unchanged",()=>{
  assert.equal(relativePadAngle('(pad "1" smd rect (at 1 -2 90) (size 1 .65))',90),'(pad "1" smd rect (at 1 -2 0) (size 1 .65))');
  assert.equal(relativePadAngle('(pad "1" smd rect (at 1 -2) (size 1 .65))',90),'(pad "1" smd rect (at 1 -2 -90) (size 1 .65))');
});
const plan={qualifiedChips:["Q1"],placements:[p],traces:[{from:".Q1 > .pin1",to:"net.A"}]};
const json=[{type:"source_component",name:"Q1",source_component_id:"c"},{type:"source_port",source_component_id:"c",source_port_id:"s",pin_number:1},{type:"pcb_port",source_port_id:"s",pcb_port_id:"p"},{type:"pcb_smtpad",pcb_port_id:"p",x:-2,y:1}];
const pad='(pad "1" smd rect (at 1 -2 90) (size 1 .65) (layers "F.Cu" "F.Mask") (net 1 "/A"))';
const fp='(footprint "tscircuit:pcbwb_C65189_Q1" (at 100 100 90) (property "Reference" "Q1") '+pad+')';
function blocks(s,token){const result=[];let i=0;while((i=s.indexOf(token,i))>=0){let depth=0,end=i;do{if(s[end]==="(")depth++;if(s[end]===")")depth--;end++;}while(depth&&end<s.length);result.push({text:s.slice(i,end)});i=end;}return result;}
test("serialized pad audit independently checks rotated position, pin and net",()=>{
  assert.deepEqual(auditQualifiedKicadPads(fp,json,plan,blocks),{components:1,pins:1,orderReady:false});
  for(const bad of [fp.replace("C65189_Q1","chip"),fp.replace('(net 1 "/A")','(net 1 "/B")'),fp.replace("(at 1 -2 90)","(at 1 -3 90)"),fp.replace('(pad "1"','(pad "2"'),fp.replace('"F.Cu"','"B.Cu"'),fp.replace(pad,pad+pad),fp.replace("(at 100 100 90)","(at 100 100 0)")])
    assert.throws(()=>auditQualifiedKicadPads(bad,json,plan,blocks));
});

test("multiline and tab-delimited pad atoms are audited and normalized",()=>{
  for(const whitespace of ["\n    ","\t","\r\n  "]){
    const multiline=fp.replace("(pad ","(pad"+whitespace);
    assert.deepEqual(auditQualifiedKicadPads(multiline,json,plan,blocks),{components:1,pins:1,orderReady:false});
    assert.equal(qualifiedPadBlocks(multiline).length,1);
    assert.equal(relativeQualifiedPadAngles(multiline,90),multiline.replace("(at 1 -2 90)","(at 1 -2 0)"));
  }
});
test("only direct exact pad atoms count; duplicates and missing pads still fail",()=>{
  const noise='(property "Comment" "not (pad fake)") (padstack (pad "9"))';
  const extra=fp.replace(pad,noise+" "+pad);
  assert.equal(qualifiedPadBlocks(extra).length,1);
  assert.equal(qualifiedPadBlocks(extra)[0].text,pad);
  assert.equal(relativeQualifiedPadAngles(extra,90),extra.replace("(at 1 -2 90)","(at 1 -2 0)"));
  assert.throws(()=>auditQualifiedKicadPads(fp.replace(pad,""),json,plan,blocks),/expected 1, serialized 0/);
  assert.throws(()=>auditQualifiedKicadPads(fp.replace(pad,pad+"\n"+pad.replace("(pad ","(pad\n")),json,plan,blocks),/expected 1, serialized 2/);
  assert.throws(()=>qualifiedPadBlocks(fp.slice(0,-1)),/invalid footprint/);
});

test("actual converter style: bare copper layers and independent unnumbered paste apertures",()=>{
  const copper=pad.replace('"F.Cu" "F.Mask"','F.Cu F.Mask');
  const paste='(pad "" smd rect (at 1 -2 90) (size .7 .42) (layers F.Paste))';
  const actual=fp.replace(pad,copper+paste);
  const rendered=JSON.parse(JSON.stringify(json));
  rendered[3].pcb_smtpad_id="smt1";
  rendered.push({type:"pcb_solder_paste",pcb_smtpad_id:"smt1",layer:"top",x:-2,y:1});
  assert.deepEqual(auditQualifiedKicadPads(actual,rendered,plan,blocks),{components:1,pins:1,orderReady:false});
  assert.deepEqual(auditQualifiedKicadPads(actual.replace("F.Paste",'"F.Paste"'),rendered,plan,blocks),{components:1,pins:1,orderReady:false});
  for(const bad of [
    actual.replace(paste,""),
    actual.replace(paste,paste+paste),
    actual.replace(paste,paste.replace("1 -2","1 -3")),
    actual.replace(paste,paste.replace("F.Paste","F.Cu F.Paste")),
    actual.replace(paste,paste.replace('(layers F.Paste)','(layers F.Paste) (net 1 "/A")')),
    actual.replace(paste,paste.replace('pad ""','pad "1"')),
    actual.replace(copper,copper.replace("F.Cu","B.Cu")),
    actual.replace(copper,copper.replace("F.Mask","F.Cu")),
  ])assert.throws(()=>auditQualifiedKicadPads(bad,rendered,plan,blocks));
  assert.throws(()=>auditQualifiedKicadPads(actual,json,plan,blocks),/paste count mismatch/);
});

// Actual failed two-MOSFET CI coupon coordinates after the first pin repair.
test("adjacent already-connected labels and known pin endpoints stay fixed",()=>{
  const labels=[{"x":45.72,"y":147.32},{"x":45.72,"y":149.86},{"x":135.89,"y":148.59},{"x":285.75,"y":147.32},{"x":285.75,"y":149.86},{"x":375.92,"y":148.59}],pins=[{"x":76.2,"y":147.32},{"x":76.2,"y":149.86},{"x":105.41,"y":148.59},{"x":316.23,"y":147.32},{"x":316.23,"y":149.86},{"x":345.44,"y":148.59}];
  for(const p of [...labels,...pins])assert.equal(snapTargetForWireEndpoint(p,labels,pins),null);
  assert.equal(snapTargetForWireEndpoint({x:43.18,y:147.32},labels),labels[0]);
  assert.equal(snapTargetForWireEndpoint({x:43.18,y:147.32},labels,[{x:43.18,y:147.32}]),null);
  assert.equal(snapTargetForWireEndpoint({x:0,y:0},[{x:0,y:2.54},{x:2.54,y:0}]),null);
});
test("exact manufacturer part value is shared by qualified instances",()=>{
  assert.equal(setQualifiedValue('(symbol (property "Value" ""))',"2N7002,215"),'(symbol (property "Value" "2N7002,215"))');
  assert.equal(setQualifiedValue('(footprint (property "Value" "Q1"))',"2N7002,215"),'(footprint (property "Value" "2N7002,215"))');
  assert.throws(()=>setQualifiedValue('(symbol)',"2N7002,215"));
  assert.throws(()=>setQualifiedValue('(symbol (property "Value" "") (property "Value" ""))',"2N7002,215"));
});
test("opt-in routing profile verifies engine metadata and actual via dimensions",()=>{
  const plan={qualifiedChips:["Q1"]},b={"type":"pcb_board","min_via_pad_diameter":0.6,"min_via_hole_diameter":0.3,"min_trace_to_pad_edge_clearance":0.2},v={"type":"pcb_via","outer_diameter":0.6,"hole_diameter":0.3};
  assert.deepEqual(qualifiedAutoRoutingProps({}),{});
  assert.equal(verifyQualifiedRoutingProfile([b,v],plan).vias,1);
  assert.equal(verifyQualifiedRoutingProfile([b],plan).vias,0);
  assert.throws(()=>verifyQualifiedRoutingProfile([{...b,min_via_pad_diameter:.3},v],plan));
  assert.throws(()=>verifyQualifiedRoutingProfile([b,{...v,outer_diameter:.3}],plan));
  assert.throws(()=>verifyQualifiedRoutingProfile([b,{...v,hole_diameter:.4}],plan));
  assert.equal(verifyQualifiedRoutingProfile([],{}),null);
});


test("mixed 0603 and 0805 passives get exact instance library identities only in opt-in path",()=>{
  const placements=[{"name":"Q1","lcsc":"C65189","pcbRotation":90},{"name":"R1","lcsc":"C17414","pcbRotation":0},{"name":"R2","lcsc":"C23162","pcbRotation":0},{"name":"R3","lcsc":"C17414","pcbRotation":0}];
  const plan={qualifiedChips:["Q1"],placements};
  assert.deepEqual(scopedFootprintPlacements({placements}),[]);
  assert.deepEqual(scopedFootprintPlacements(null),[]);
  assert.deepEqual(scopedFootprintPlacements(plan),placements);
  assert.notEqual(scopedFootprintPlacements(plan),placements);
  assert.deepEqual(scopedFootprintPlacements(plan).map(qualifiedFootprintId),["tscircuit:pcbwb_C65189_Q1","tscircuit:pcbwb_C17414_R1","tscircuit:pcbwb_C23162_R2","tscircuit:pcbwb_C17414_R3"]);
  assert.throws(()=>scopedFootprintPlacements({...plan,placements:[p,p]}));
  assert.throws(()=>scopedFootprintPlacements({...plan,qualifiedChips:["Q2"]}));
});

test("mixed serialized audit does not skip passive footprints",()=>{
  const resistor={name:"R1",lcsc:"C17414",pcbRotation:90};
  const mixed={...plan,placements:[p,resistor],traces:[...plan.traces,{from:".R1 > .pin1",to:"net.A"}]};
  const rjson=json.map(e=>({...e,...(e.source_component_id?{source_component_id:"rc"}:{}),...(e.source_port_id?{source_port_id:"rs"}:{}),...(e.pcb_port_id?{pcb_port_id:"rp"}:{}),...(e.name?{name:"R1"}:{})}));
  const rfp=fp.replace("C65189_Q1","C17414_R1").replace('"Reference" "Q1"','"Reference" "R1"');
  assert.deepEqual(auditQualifiedKicadPads(fp+rfp,[...json,...rjson],mixed,blocks),{components:2,pins:2,orderReady:false});
  assert.throws(()=>auditQualifiedKicadPads(fp,[...json,...rjson],mixed,blocks),/R1 footprint/);
  assert.throws(()=>auditQualifiedKicadPads(fp+rfp.replace('(net 1 "/A")','(net 1 "/B")'),[...json,...rjson],mixed,blocks),/net mismatch R1/);
});

test("fine-pitch IC auto-routing has clearance headroom without changing MOSFET policy",()=>{
  const mos={qualifiedChips:["Q1"],placements:[{name:"Q1",lcsc:"C65189"}]};
  const ic={qualifiedChips:["U1"],placements:[{name:"U1",lcsc:"C23654"}]};
  const mixed={qualifiedChips:["Q1","U1"],placements:[...mos.placements,...ic.placements]};
  assert.equal(qualifiedAutoRoutingProps(mos).minTraceToPadEdgeClearance,.2);
  assert.deepEqual(qualifiedAutoRoutingProps(ic),{minViaPadDiameter:.6,minViaHoleDiameter:.3,minTraceToPadEdgeClearance:.30});
  assert.equal(qualifiedAutoRoutingProps(mixed).minTraceToPadEdgeClearance,.30);
  assert.equal(qualifiedAutoRoutingProps({...mos,placements:mixed.placements}).minTraceToPadEdgeClearance,.2);
  const b={type:"pcb_board",min_via_pad_diameter:.6,min_via_hole_diameter:.3,min_trace_to_pad_edge_clearance:.30};
  const v={type:"pcb_via",outer_diameter:.6,hole_diameter:.3};
  assert.deepEqual(verifyQualifiedRoutingProfile([b,v],ic),{profile:qualifiedAutoRoutingProps(ic),vias:1,orderReady:false});
  assert.throws(()=>verifyQualifiedRoutingProfile([{...b,min_trace_to_pad_edge_clearance:.2},v],ic),/not applied/);
  assert.throws(()=>verifyQualifiedRoutingProfile([b,{...v,outer_diameter:.5}],ic),/outside review profile/);
  assert.equal(verifyQualifiedRoutingProfile([{...b,min_trace_to_pad_edge_clearance:.2}],mos).profile.minTraceToPadEdgeClearance,.2);
});

test("IC fabrication rule is independent of planner, preserving previous actual DRC floor",()=>{
  const ic={qualifiedChips:["U1"],placements:[{name:"U1",lcsc:"C23654"}]};
  const mos={qualifiedChips:["Q1"],placements:[{name:"Q1",lcsc:"C65189"}]};
  const b={type:"pcb_board",min_via_pad_diameter:.6,min_via_hole_diameter:.3,min_trace_to_pad_edge_clearance:.30,min_trace_to_hole_edge_clearance:.2};
  const v={type:"pcb_via",outer_diameter:.6,hole_diameter:.3,x:8.481355,y:2.146469};
  const input=[b,v],before=JSON.stringify(input);
  const settings=qualifiedFabricationRuleInput(input,ic);
  assert.deepEqual(settings,[{...b,min_trace_to_pad_edge_clearance:.22},v]);
  assert.equal(settings[1],v);
  assert.equal(JSON.stringify(input),before);
  assert.equal(qualifiedFabricationRuleInput(input,mos),input);
  assert.equal(qualifiedFabricationRuleInput(input,null),input);
  assert.throws(()=>qualifiedFabricationRuleInput([{...b,min_trace_to_pad_edge_clearance:.22},v],ic),/not applied/);
  const project=c=>JSON.stringify({net_settings:{classes:[{name:"Default",clearance:c}]}});
  assert.deepEqual(verifyQualifiedFabricationRule(project(.22),ic),{planningClearanceMm:.30,fabricationClearanceMm:.22,orderReady:false});
  for(const c of [.2,.3,undefined])assert.throws(()=>verifyQualifiedFabricationRule(project(c),ic),/unexpected independent/);
  assert.throws(()=>verifyQualifiedFabricationRule('{"net_settings":{"classes":[{"name":"Default","clearance":0.22},{"name":"Other","clearance":0.1}]}}',ic),/unexpected independent/);
  assert.equal(verifyQualifiedFabricationRule(project(.2),mos),null);
  assert.equal(verifyQualifiedFabricationRule(project(.2),null),null);
});
