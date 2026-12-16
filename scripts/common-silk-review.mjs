// Explicit, separate silk-only review delivery. Not a complete fabrication pack.
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,readdirSync,lstatSync,copyFileSync,constants} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readJson} from "./workspace-json.mjs";
import {openCommonSilkReviewDocument} from "../site/common-silk-review.js";
import {importReviewedPart} from "../library/reviewed-part-import.js";
import {referenceReviewRules} from "../site/reference-review-board.js";
import {checkCommonReviewDrc} from "./common-drill-review.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const sha=v=>createHash("sha256").update(v).digest("hex");
export function reviewCommonSilk(inputPath,outputPath,{localEvidence=false}={}){
  if(typeof localEvidence!=="boolean")throw Error("Invalid local evidence option");
  const output=resolve(outputPath);
  try{lstatSync(output);throw Error("Refusing existing silk review output");}catch(e){if(e.code!=="ENOENT")throw e;}
  const catalogBytes=readFileSync(join(root,"library/catalog.json"));
  const {document,report}=openCommonSilkReviewDocument(JSON.parse(catalogBytes),readJson(inputPath),
    localEvidence?{localImporter:importReviewedPart}:{});
  const used=new Set(document.project.components.map(c=>c.lcsc));
  if(localEvidence&&!document.evidence.some(e=>e.registeredDraft!==true&&used.has(e.candidate.lcsc)))
    throw Error("Local evidence requires a used design-local part");
  if(!report.board||report.preview.ratlines.length||!document.project.silkscreen?.length)
    throw Error("Silk review requires a nonempty routed board and artwork");
  const dir=mkdtempSync(join(tmpdir(),"pcbwb-common-silk-"));
  let created=false;
  try{
    const env={...process.env,QT_QPA_PLATFORM:"offscreen",PYTHONPATH:root};
    const run=(cmd,args)=>execFileSync(cmd,args,{cwd:dir,env,encoding:"utf8",timeout:120000,maxBuffer:4*1024*1024});
    const bounded=p=>{const f=join(dir,p),s=lstatSync(f);if(!s.isFile()||!s.size||s.size>32*1024*1024)throw Error("Invalid silk review file");return readFileSync(f);};
    writeFileSync(join(dir,"design.json"),JSON.stringify(document));
    writeFileSync(join(dir,"reference.kicad_pcb"),report.board);
    writeFileSync(join(dir,"reference.kicad_dru"),referenceReviewRules);
    run("kicad-cli",["pcb","drc","--severity-all","--format","json","-o","drc.json","reference.kicad_pcb"]);
    const drc=checkCommonReviewDrc(JSON.parse(bounded("drc.json")));
    mkdirSync(join(dir,"plots"));
    run("kicad-cli",["pcb","export","gerbers","--layers","F.SilkS,B.SilkS","--exclude-refdes","--exclude-value","-o","plots/","reference.kicad_pcb"]);
    const entries=readdirSync(join(dir,"plots")).filter(n=>n!=="reference-job.gbrjob");
    if(entries.length!==2||entries.some(n=>!/^reference[A-Za-z0-9_.-]*$/.test(n)))throw Error("Unexpected silk plot inventory");
    const parity={},paths=["design.json","reference.kicad_pcb","reference.kicad_dru","drc.json"];
    for(const [side,layer] of [["Top","top"],["Bot","bottom"]]){
      const files=entries.filter(n=>bounded("plots/"+n).includes(Buffer.from("TF.FileFunction,Legend,"+side+"*")));
      if(files.length!==1)throw Error("Missing or duplicate silk plot: "+side);
      const p="plots/"+files[0],digest=sha(bounded(p));
      const audit=JSON.parse(run("python3",["-m","scripts.silkscreen_audit","reference.kicad_pcb",p,"--side",side]));
      if(audit.side!==side||audit.strokes!==report.silkStrokes[layer]||audit.silkQualified!==false||audit.orderReady!==false||sha(bounded(p))!==digest)
        throw Error("Common silk plot parity mismatch: "+side);
      parity[side]={...audit,file:p,sha256:digest};paths.push(p);
    }
    if(sha(bounded("reference.kicad_pcb"))!==sha(report.board)||sha(bounded("reference.kicad_dru"))!==sha(referenceReviewRules)||
       sha(bounded("design.json"))!==sha(JSON.stringify(document)))throw Error("Silk review input changed");
    writeFileSync(join(dir,"DO_NOT_ORDER.txt"),"REVIEW ONLY: legend stroke geometry, not complete manufacturing files, process or assembly approval.\n");
    paths.push("DO_NOT_ORDER.txt");
    const files=Object.fromEntries(paths.map(p=>{const b=bounded(p);return [p,{bytes:b.length,sha256:sha(b)}]}));
    const manifest={format:"pcbwb-common-silk-review",version:1,copperLayers:document.project.schemaVersion===4?4:2,
      catalogSha256:sha(catalogBytes),localEvidence,drc,silkscreenParity:parity,files,
      silkQualified:false,assemblyVerified:false,orderReady:false};
    writeFileSync(join(dir,"review-manifest.json"),JSON.stringify(manifest,null,2)+"\n");
    mkdirSync(output);created=true;mkdirSync(join(output,"plots"));
    for(const p of [...paths,"review-manifest.json"]){
      const b=bounded(p);
      if(p!=="review-manifest.json"&&sha(b)!==files[p].sha256)throw Error("Silk evidence changed");
      copyFileSync(join(dir,p),join(output,p),constants.COPYFILE_EXCL);
      if(sha(readFileSync(join(output,p)))!==sha(b))throw Error("Silk delivery mismatch");
    }
    return manifest;
  }catch(e){if(created)rmSync(output,{recursive:true,force:true});throw e;}
  finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [input,output,...extra]=process.argv.slice(2);
  if(!input||!output||extra.length>1||extra.some(v=>v!=="--local-evidence"))
    throw Error("Usage: node scripts/common-silk-review.mjs INPUT.json NEW_DIRECTORY [--local-evidence]");
  console.log(JSON.stringify(reviewCommonSilk(input,output,{localEvidence:extra.length===1}),null,2));
}
