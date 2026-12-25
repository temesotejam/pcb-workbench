// Opt-in working copy mounted in the normal editor. Never writes autosave.
import {parseLocalCommand,runLocalCommand,LOCAL_COMMAND_LIMIT} from "./local-tht-command.js";
export function mountLocalThtEditor(parent,{catalog,download,confirmReplace}){
  const panel=document.createElement("details");
  panel.id="local-tht-common-panel";
  panel.innerHTML=`<summary>独自THT部品の回路図・PCB共通設計（2層・参考）</summary>
  <p>独立した作業コピー。LCSC番号を持たない丸形めっきスルーホールを登録し、論理接続・配置・配線を編集できます。JSON操作は人間・AIで共通です。独立DRC未実行、発注不可。</p>
  <label>設計名<input id="local-tht-name" value="Local board" maxlength="100"></label>
  <label>幅 mm<input id="local-tht-width" type="number" value="40" step="any"></label>
  <label>高さ mm<input id="local-tht-height" type="number" value="30" step="any"></label>
  <button type="button" id="local-tht-new">空の設計を作成</button>
  <label>設計JSON読込<input id="local-tht-load" type="file" accept=".json,application/json"></label>
  <p id="local-tht-status" role="status">未読込</p>
  <fieldset id="local-tht-controls" disabled>
  <label>編集コマンドJSON（1～64件、一括反映）<textarea id="local-tht-command" rows="8" spellcheck="false"></textarea></label>
  <p>例: {"type":"edit","edits":[{"type":"add-local-component","id":"header","x":0,"y":0,"rotation":0}]}</p>
  <p>登録: register-local-tht（id, reference）、削除: remove-local-tht / remove-component、配置: place、接続: connect-pins、配線: add-route、削除: remove-route。詳細な入力形式はJSONモデルとCLIで共通です。</p>
  <button type="button" id="local-tht-apply">一括編集を反映</button>
  <button type="button" id="local-tht-save">設計JSON保存</button>
  <button type="button" id="local-tht-board">KiCad参考基板保存</button>
  <h3>部品・ネット・配線</h3><pre id="local-tht-inspect" style="white-space:pre-wrap"></pre>
  </fieldset>`;
  parent.append(panel);
  const $=id=>panel.querySelector("#local-tht-"+id);
  let state=null,epoch=0;
  const status=message=>{$("status").textContent=message};
  const render=()=>{
    $("controls").disabled=!state;
    $("board").disabled=!state?.report.board;
    if(!state)return;
    const {project,localParts}=state.document;
    $("inspect").textContent=JSON.stringify({name:project.name,board:project.board,
      localParts:localParts.map(p=>({id:p.id,manufacturerPart:p.reference.manufacturerPart,pins:p.reference.pads.map(x=>x.pin)})),
      components:project.components,nets:project.nets,routes:project.routes,
      platedHoles:state.report.expectedDrills?.length??0,orderReady:false},null,2);
  };
  const replace=next=>{state=next;epoch++;render();status("変更反映済み（独立DRC未実行・発注不可）")};
  const attempt=fn=>{try{fn()}catch(e){status("拒否（以前の設計を保持）: "+e.message)}};
  $("new").onclick=()=>attempt(()=>{
    const next=runLocalCommand(catalog(),null,{type:"new",name:$("name").value,width:$("width").valueAsNumber,height:$("height").valueAsNumber});
    if(state&&!confirmReplace())return;
    replace(next);
  });
  $("load").onchange=async()=>{
    const file=$("load").files[0];$("load").value="";
    if(!file)return;
    const token=++epoch;
    try{
      if(file.size>LOCAL_COMMAND_LIMIT)throw Error("2 MB上限");
      const data=parseLocalCommand(await file.text());
      if(token!==epoch)return;
      const next=runLocalCommand(catalog(),null,{type:"open",document:data});
      if(state&&!confirmReplace())return;
      replace(next);
    }catch(e){if(token===epoch)status("読込拒否（以前の設計を保持）: "+e.message)}
  };
  $("apply").onclick=()=>attempt(()=>{
    const command=parseLocalCommand($("command").value);
    if(command?.type!=="edit")throw Error("この欄はedit専用です");
    replace(runLocalCommand(catalog(),state?.document,command));
  });
  $("save").onclick=()=>attempt(()=>{
    if(!state)return;
    download("DO_NOT_ORDER-local-tht.json",JSON.stringify(state.document));
  });
  $("board").onclick=()=>attempt(()=>{
    if(!state?.report.board)throw Error("参考基板なし");
    download("DO_NOT_ORDER-local-tht.kicad_pcb",state.report.board);
  });
  render();
}
