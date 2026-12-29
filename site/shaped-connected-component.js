// Atomic, review-only placement of an explicit part with existing net bindings.
// Copper is never inferred. Both snapshots pass the existing geometry/model validator.
import {addExplicitReviewComponent,connectReviewPins} from "./round-tht-edit.js";
import {buildRoundThtReviewBoard} from "./round-tht-board.js";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k;
const name=v=>typeof v==="string"&&/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(v);
const options={allowFourLayer:true,allowVias:true,editingOnly:true,allowShapedPlated:true};
export function placeConnectedReviewComponent(doc,request){
  buildRoundThtReviewBoard(doc,options);
  if(!exact(request,"bindings,ref,reference,rotation,x,y")||![0,90,180,270].includes(request.rotation)||
     !Array.isArray(request.bindings)||!request.bindings.length||request.bindings.length>64)
    throw Error("Invalid connected placement request");
  let next=addExplicitReviewComponent(doc,JSON.stringify(request.reference),request.ref,request.x,request.y);
  next.components.at(-1).pcb.rotation=request.rotation;
  const seen=new Set();
  for(const binding of request.bindings){
    if(!exact(binding,"net,pin")||typeof binding.pin!=="string"||seen.has(binding.pin)||!name(binding.net))
      throw Error("Invalid or duplicate pin binding");
    const existing=doc.nets.find(n=>n.name===binding.net);
    if(!existing)throw Error("Binding requires an existing net: "+binding.net);
    seen.add(binding.pin);
    next=connectReviewPins(next,{ref:request.ref,pin:binding.pin},existing.pins[0],existing.name);
  }
  buildRoundThtReviewBoard(next,options);
  return next;
}
