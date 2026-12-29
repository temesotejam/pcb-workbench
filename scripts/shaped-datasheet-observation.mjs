// Preserve streaming Node SHA-256 while sharing validation and transport with the browser.
import {createHash} from "node:crypto";
import {observeShapedDatasheets as observe} from "../site/shaped-datasheet-observation.js";
export function observeShapedDatasheets(report,options={}){
 return observe(report,{...options,digestFactory:()=>{
   const digest=createHash("sha256");
   return {update:chunk=>digest.update(chunk),finish:()=>digest.digest("hex")};
 }});
}
