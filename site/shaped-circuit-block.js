// Add an explicit circuit block to a detached editable board, in one transaction.
// No implicit nets, copper, component replacement, or manufacturing approval.
import {buildRoundThtReviewBoard} from "./round-tht-board.js";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const options={allowFourLayer:true,allowVias:true,editingOnly:true,allowShapedPlated:true};
export function appendShapedCircuitBlock(doc,request){
  buildRoundThtReviewBoard(doc,options);
  if(!exact(request,"components,nets,routes")||
     !["components","nets","routes"].every(k=>Array.isArray(request[k]))||
     !["components","nets","routes"].some(k=>request[k].length)||
     doc.components.length+request.components.length>64||
     doc.nets.length+request.nets.length>128||
     doc.routes.length+request.routes.length>256)
    throw Error("Invalid or oversized circuit block");
  // The shared validator rejects duplicate references/net names/route IDs,
  // repeated or unknown endpoints, out-of-bounds pads and invalid layer paths.
  const candidate={...doc,components:[...doc.components,...request.components],
    nets:[...doc.nets,...request.nets],routes:[...doc.routes,...request.routes]};
  buildRoundThtReviewBoard(candidate,options);
  return structuredClone(candidate);
}
