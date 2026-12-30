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

// Explicit atomic replacement, including pure deletion. No cascading removal,
// implicit net merge or validation of a half-completed intermediate snapshot.
export function replaceShapedCircuitBlock(doc,request){
  buildRoundThtReviewBoard(doc,options);
  if(!exact(request,"add,remove")||!exact(request.remove,"components,nets,routes")||
     !exact(request.add,"components,nets,routes"))throw Error("Invalid replacement block");
  const keys=["components","nets","routes"], identity={components:"ref",nets:"name",routes:"id"};
  const candidate={...doc};
  let count=0;
  for(const k of keys){
    const remove=request.remove[k],add=request.add[k];
    if(!Array.isArray(remove)||!Array.isArray(add)||remove.length>doc[k].length||
       !remove.every(id=>typeof id==="string")||new Set(remove).size!==remove.length)
      throw Error("Invalid removal list: "+k);
    const existing=new Set(doc[k].map(x=>x[identity[k]]));
    if(remove.some(id=>!existing.has(id)))throw Error("Unknown removal identity: "+k);
    const removed=new Set(remove);
    candidate[k]=[...doc[k].filter(x=>!removed.has(x[identity[k]])),...add];
    count+=remove.length+add.length;
  }
  if(!count||candidate.components.length>64||candidate.nets.length>128||candidate.routes.length>256)
    throw Error("Empty or oversized replacement block");
  // Final validation rejects any remaining references to removed identities.
  // Same-identity replacement is explicit and allowed, but never inferred.
  buildRoundThtReviewBoard(candidate,options);
  return structuredClone(candidate);
}
