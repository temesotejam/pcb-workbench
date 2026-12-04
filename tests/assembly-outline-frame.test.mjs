import test from "node:test";
import assert from "node:assert/strict";
import {auditOutline} from "../scripts/assembly-outline-frame.mjs";
const board='(kicad_pcb (version 20240108) (generator pcbwb_reference_review)\n(gr_rect (start 90 95) (end 110 105) (stroke (width 0.05) (type default)) (fill none) (layer "Edge.Cuts") (uuid "a-b"))\n)';
const g=['G04 test*','%TF.FileFunction,Profile,NP*%','%FSLAX46Y46*%','%MOMM*%','%LPD*%','%ADD10C,0.050000*%','D10*','G01*','X90000000Y-95000000D02*','X110000000Y-95000000D01*','X110000000Y-105000000D01*','X90000000Y-105000000D01*','X90000000Y-95000000D01*','M02*'].join('\n');
test("rectangular native outline agrees with POS axes",()=>{
  assert.deepEqual(auditOutline(board,g),{outlineFrameParity:true,edges:4,coordinateResolutionMm:.000001,posBoundsMm:{minX:90,maxX:110,minY:-105,maxY:-95}});
});
test("reject translated, mirrored, incomplete and unsupported Gerber",()=>{
  for(const v of [g.replace('X110000000Y-95000000D01*','X110001000Y-95000000D01*'),g.replaceAll('Y-','Y'),g.replace('%MOMM*%','%MOIN*%'),g.replace('G01*','G02*'),g.replace('D10*','D11*'),g.replace('X90000000Y-95000000D01*','X90000000Y-95000000D02*'),g.replace('M02*','%OFA1B0*%\nM02*'),g.replace('M02*','M02*\nG01*'),g.replace('%FSLAX46Y46*%','%FSLAX46Y45*%'),g.replace('Profile,NP','Copper,L1,Top')])
    assert.throws(()=>auditOutline(board,v));
});
