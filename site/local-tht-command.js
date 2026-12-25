// Shared, explicit command boundary for the local-THT common review.
// No file writes, supplier authentication, or manufacturing admission.
import {createLocalThtCommonReviewDocument,openLocalThtCommonReviewDocument,editLocalThtCommonReviewDocument} from "./round-tht-migration.js";
const exact=(o,k)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===k;
export const LOCAL_COMMAND_LIMIT=2000000;
export function parseLocalCommand(text){
  if(typeof text!=="string"||new TextEncoder().encode(text).length>LOCAL_COMMAND_LIMIT)
    throw Error("JSON exceeds 2 MB");
  return JSON.parse(text);
}
export function runLocalCommand(catalog,current,command){
  switch(command?.type){
    case "new":
      if(!exact(command,"height,name,type,width"))throw Error("Explicit name and dimensions required");
      return createLocalThtCommonReviewDocument(catalog,command.name,command.width,command.height);
    case "open":
      if(!exact(command,"document,type"))throw Error("Explicit document required");
      return openLocalThtCommonReviewDocument(catalog,command.document);
    case "edit":{
      if(!current||!exact(command,"edits,type")||!Array.isArray(command.edits)||
         !command.edits.length||command.edits.length>64)throw Error("Open a document and supply 1–64 edits");
      let next=openLocalThtCommonReviewDocument(catalog,current);
      for(const edit of command.edits)next=editLocalThtCommonReviewDocument(catalog,next.document,edit);
      return next;
    }
    default:throw Error("Unknown local review command");
  }
}
