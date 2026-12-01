import {test} from "node:test";
import assert from "node:assert/strict";
import {searchResults,requestParts} from "../site/live-part-search.js";
const cat={"parts":[{"lcsc":"C5423","manufacturerPart":"LM358DR","package":"SOIC-8"}]}, fake={"components":[{"lcsc":5423,"mfr":"LM358DR","package":"soic-8","stock":0},{"lcsc":"C5423","mfr":"LM358DR"},{"lcsc":99,"mfr":"x","package":"SOT","stock":-1},{"lcsc":"C0"}]};
test("external result identity, deduplication and exact C-number gate",()=>{
 const hit=searchResults(fake,"LM",cat);
 assert.equal(hit.length,2);assert.equal(hit[0].selectable,true);assert.equal(hit[0].stock,0);
 assert.equal(hit[1].registered,false);assert.equal(hit[1].stock,null);
 assert.equal(searchResults(fake,"C5423",cat).length,1);assert.equal(searchResults(fake,"C999",cat).length,0);
 assert.equal(searchResults({components:[{lcsc:5423,mfr:"wrong",package:"SOIC-8"}]},"x",cat)[0].selectable,false);
 assert.throws(()=>searchResults({},"x",cat));
});
test("external request encoding and failure",async()=>{
 let args;const hits=await requestParts("C5423",cat,{fetcher:async(...a)=>{args=a;return {ok:true,json:async()=>fake}}});
 assert.equal(hits.length,1);assert.match(args[0],/q=C5423&/);assert.equal(args[1].credentials,"omit");
 await assert.rejects(requestParts("x",cat,{fetcher:async()=>({ok:false,status:503})}),/503/);
});
