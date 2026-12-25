// Independent working copy: no storage writes; explicit hosted review only.
import {requestParts,partReviewRequest} from "./live-part-search.js";
import {readManufacturingCapability} from "./manufacturing-capabilities.js";
import {searchDesignParts} from "./project-model.js";
import {createBlankMixedReviewDocument} from "./round-tht-migration.js";
import {INDEPENDENT_PREVIEW_SOURCE,unusedIndependentReferenceChoices,unusedIndependentReferenceTemplate,unusedRegisteredDraftIds} from "./draft-workspace.js";
import {openCommonSideAwareReviewDocument,editCommonSideAwareReviewDocument} from "./common-side-aware-review.js";

import {openMixedZonedSilkEditorDocument,editMixedZonedSilkEditorDocument} from "./common-silk-review.js";
import {ordinaryDisplayFootprint} from "./registered-round-tht.js";
import {appendRouteWaypoint,routeDraftCopper} from "./route-geometry.js";
import {attachGraphicEditor} from "./editor-graphics.js";
import {sidePadContacts,sidePadRouteClearances} from "./editor-geometry.js";
import {inspectSideRoutedCopper,inspectCommonRouteDraftClearance,requireCommonDraftClearance} from "./copper-clearance.js";

import {inspectCommonZonePreview,zoneContourPath,PREVIEW_LIMIT} from "./detached-zone-preview.js";

const layers=["top","inner1","inner2","bottom"];
const colors={top:"#e6a36c",inner1:"#62d4ad",inner2:"#c1a1ff",bottom:"#75a7f5"};
const limit=2000000;
export function mountCommonSideEditor(parent,{catalog,options,source,download,confirmReplace,readServiceJson,hasLocalEvidence,sourceEvidence=()=>[]}){
  const panel=document.createElement("details");
  panel.id="common-side-panel";
  panel.innerHTML=`<summary>共通4層・両面配置と配線（参考）</summary>
  <p>中心原点・表面から透視（右・上が正）。独立した作業コピー。混在モードは矩形銅箔ゾーンと両面シルク線分・文字に対応（固定資料のみ）。THT混在は明示選択した編集試験版のみ。独立DRC未実行、発注不可。JSON保存で元データと区別してください。</p>
  <label><input type="checkbox" id="common-side-mixed-load"> 次の読込をTHT・SMD混在4層の編集モードにする</label><p>混在モードでは基板寸法・登録済み円形THT（表面基準）・固定資料SMDの追加/未接続部品削除・論理ネット編集・未配線部品配置・数値配線・JSON/PCB保存に対応。回路図の部品移動・回転・ピン間配線・ラベル・経由点編集に対応。混在時もPCBマウス配線・貫通ビアに対応。回路図分岐・接合点・線分ラベル編集に対応。電気的な線分分割は対象ネットのPCB配線削除後のみ。未配線部品のPCBドラッグ移動（THT・表面/裏面SMD）に対応。混在4層の独立製造参考ZIPは認証付きホストサービス接続時のみ取得できます。混在4層のBOM/CPL補正入力と統合参考ZIPに対応（固定資料のみ）。混在モードは未充填ゾーンの追加・更新・削除に対応。ゾーン付き製造参考ZIPは専用ボタンから取得可能、発注不可。</p>
  <button type="button" id="common-side-new">空の混在4層プロジェクトを新規作成</button>
  <p>部品・ネット・配線・銅箔・シルクは空から開始。登録済み固定資料のみ引き継ぎます（作業コピーがあればその資料、なければ通常設計の資料）。SMDのみ・THTのみでも配線編集できます。固定資料の単一実装でも銅箔・シルクを編集できます。単一実装の銅箔・両面シルク付きGerber参考ZIPに対応（BOM/CPL・充填プレビューは未対応）。</p>
  <button type="button" id="common-side-copy">現在の共通4層設計からコピー</button>
  <label>共通JSON読込<input type="file" accept=".json,application/json" id="common-side-load"></label>
  <p role="status" id="common-side-status">未読込</p>
  <fieldset id="common-side-controls" disabled>
  <fieldset><legend>プロジェクト名・基板寸法</legend>
  <label>名称<input id="common-side-project-name" maxlength="100"></label>
  <label>基板幅 mm<input id="common-side-board-width" type="number" min="1" max="1000" step="any"></label>
  <label>基板高さ mm<input id="common-side-board-height" type="number" min="1" max="1000" step="any"></label>
  <button type="button" id="common-side-board-settings">名称・寸法を反映</button>
  <p>中心原点を固定し、部品・配線・ビアは移動しません。収まらない縮小は拒否されます。製造検証は再取得してください。</p>
  </fieldset>
  <fieldset id="common-side-reference-group" disabled><legend>登録済み部品の独立参考形状を追加（混在4層）</legend>
  <label>未登録形状の部品<select id="common-side-reference-choice"></select></label>
  <button type="button" id="common-side-reference-template">形状調査用JSONひな形を保存</button>
  <p>登録型番とピン番号だけを記入した未完成のひな形です。メーカー資料から出典・図面・座標基準と全ランド寸法・角度を確認して記入してください。未記入のままでは登録できません。</p>
  <label>参考形状JSON<input type="file" accept=".json,application/json" id="common-side-reference-file"></label>
  <button type="button" id="common-side-reference-import">未配置の参考形状をこの設計に登録</button>
  <label>未使用の登録資料<select id="common-side-reference-unused"></select></label>
  <button type="button" id="common-side-reference-remove">未使用資料を解除</button>
  <p>配置済み部品の資料は解除できません。未使用資料のみをこの設計から解除し、通常カタログ・既存配線は変更しません。</p>
  <p>登録済みC番号の pcbwb-exact-footprint-reference JSON（単体または配列、128 KiB以下）。矩形直交SMDランドのみ。形状・出典・実装適合性は未認証、発注不可。通常設計のカタログや既存部品の形状は変更しません。</p>
  </fieldset>
  <fieldset id="common-side-local-group" disabled><legend>カタログ未登録SMDの設計内登録（混在4層・参考）</legend>
  <p>確認依頼・部品候補・メーカー図面に基づく参考形状を含む add-local-independent-part JSONを明示登録します。通常カタログは変更しません。独自資料がある間は混在4層のホスト製造・シルク検証は不可。出典・在庫・実装適合性は未認証、発注不可。</p>
  <label>独自部品JSON<input type="file" accept=".json,application/json" id="common-side-local-file"></label>
  <button type="button" id="common-side-local-import">独自部品を設計内に登録</button>
  <label>未配置の独自部品<select id="common-side-local-unused"></select></label>
  <button type="button" id="common-side-local-remove">未使用の独自部品を解除</button>
  </fieldset>
  <details><summary>外部部品検索（非公式・参考）</summary>
  <p>明示検索時のみ tscircuit JLCPCB 検索へ検索語を送信します。在庫は観測値であり、公式ページで再確認してください。登録型番・パッケージが一致し、現在の設計で配置可能な部品だけ選択できます。検索は設計・資料を変更しません。</p>
  <label>検索語<input id="common-side-live-query" type="search" maxlength="160"></label>
  <button type="button" id="common-side-live-submit">外部検索</button>
  <p id="common-side-live-status" role="status"></p><div id="common-side-live-results"></div>
  </details>
  <label>登録部品検索<input id="common-side-part-query" type="search" maxlength="120" placeholder="C番号・型番・値・パッケージ"></label>
  <p id="common-side-part-search-status" role="status"></p>
  <label>追加部品（固定資料）<select id="common-side-new-part"></select></label>
  <label>新規 X mm<input type="number" step="any" value="0" id="common-side-new-x"></label>
  <label>新規 Y mm<input type="number" step="any" value="0" id="common-side-new-y"></label>
  <label>新規面<select id="common-side-new-face"><option value="top">表面</option><option value="bottom">裏面</option></select></label>
  <button type="button" id="common-side-add-part">未接続部品を追加</button>
  <p>固定資料のあるSMDと、混在モードで対応する円形THTのみ。追加時の回路図座標は原点、角度は0°です。接続済み部品の削除は拒否します。</p>
  <fieldset id="common-side-schematic-group"><legend>グラフィカル回路図（回路図・PCB共通）</legend>
  <p>部品をドラッグまたは矢印キーで移動、Rで回転。ピン→任意の経由点→別ピンで配線を描画します。破線は論理接続のみ、交差は自動接続しません。Lでネットラベル、Shift+Deleteで明示的な電気切断（銅箔付きは拒否）。独立ERC未実行。</p>
  <svg id="common-side-schematic" role="img" aria-label="両面設計の回路図編集" style="width:100%;max-height:480px;min-height:200px;touch-action:none"></svg>
  </fieldset>
  <fieldset id="common-side-net-group"><legend>論理ネット編集（回路図・PCB共通）</legend>
  <label>接続元ピン<select id="common-side-net-from"></select></label>
  <label>接続先ピン<select id="common-side-net-to"></select></label>
  <button type="button" id="common-side-net-connect">2ピンを接続</button>
  <button type="button" id="common-side-net-disconnect">接続元ピンを切断</button>
  <label>対象ネット<select id="common-side-net-name"></select></label>
  <label>新名称<input id="common-side-net-new-name" maxlength="64" pattern="[A-Za-z][A-Za-z0-9_]*"></label>
  <button type="button" id="common-side-net-rename">ネット名称変更</button>
  <label>結合先<select id="common-side-net-target"></select></label>
  <button type="button" id="common-side-net-merge">明示的にネット結合</button>
  <button type="button" id="common-side-net-remove">ネット削除（銅箔・描画なし）</button>
  <p>名称変更・結合は銅箔形状を保持します。結合後の物理接続や電気的妥当性は未検証です。削除は所属ピンを未接続にします。</p>
  <p>未接続ピンは既存ネットへの追加または新規ネット作成が可能です。異なる既存ネットの結合、配線付きピンの切断は拒否します。</p>
  </fieldset>
  <label>部品<select id="common-side-ref"></select></label>
  <button type="button" id="common-side-remove-part">選択した未接続部品を削除</button>
  <label>X mm<input type="number" step="any" id="common-side-x"></label>
  <label>Y mm<input type="number" step="any" id="common-side-y"></label>
  <label>角度<select id="common-side-angle"><option>0</option><option>90</option><option>180</option><option>270</option></select></label>
  <label>面<select id="common-side-face"><option value="top">表面</option><option value="bottom">裏面</option></select></label>
  <button type="button" id="common-side-place">配置を反映</button>
  <label>表示層<select id="common-side-view"><option value="all">全層</option><option value="top">F.Cu</option><option value="inner1">In1.Cu</option><option value="inner2">In2.Cu</option><option value="bottom">B.Cu</option></select></label>
  <label><input type="checkbox" id="common-side-drag"> ランドをドラッグして部品移動（0.25 mmグリッド）</label>
  <p>ドラッグ中は仮表示。離した時に既存の配置検証を実行します。Escで取消。PCB画面にフォーカスして矢印キーを押すと選択部品を0.25 mm移動します。配線済み部品は移動できません。</p>
  <label><input type="checkbox" id="common-side-sketch"> ランドをクリックして新規配線（0.25 mmグリッド）</label>
  <p>混在基板のTHT始点は、マウス配線を有効にしてから下の開始層を指定してください。SMD始点は実装面に固定、THT終点は全銅箔層に接続可能です。</p>
  <label><input type="checkbox" id="common-side-sketch-via"> 次の中継点を貫通ビアにする</label>
  <label>ビア接続先<select id="common-side-sketch-layer"><option value="top">F.Cu</option><option value="inner1">In1.Cu</option><option value="inner2">In2.Cu</option><option value="bottom">B.Cu</option></select></label>
  <label>ビア外径 mm<input type="number" step="any" id="common-side-sketch-diameter" value="0.7"></label>
  <label>穴径 mm<input type="number" step="any" id="common-side-sketch-drill" value="0.3"></label>
  <button type="button" id="common-side-sketch-back">直前の中継点を戻す</button>
  <button type="button" id="common-side-sketch-cancel">仮配線を取消</button>
  <p role="status" id="common-side-sketch-status">始点ランド→中継点（任意）→同一ネットの終点ランド。Escで取消。仮配線はDRC未実行です。</p>
  <p role="status" id="common-side-sketch-clearances">仮配線間隔: 未確認</p><p>仮配線と既存ランド・配線・貫通ビア・基板端の参考間隔を検査し、候補を橙色で表示します。自動回避は行いません。</p>
  <label><input type="checkbox" id="common-side-sketch-protect"> マウス配線の確定保護（参考間隔違反・未検査時は確定しない）</label>
  <p>初期状態は無効。実際の終点ランド中心で再検査し、拒否時は仮配線を保持します。数値配線・穴・ゾーン・正式DRCの保護ではありません。</p>
  <svg id="common-side-preview" tabindex="0" role="img" aria-label="両面PCB参考プレビュー" style="width:100%;max-height:480px;min-height:160px"></svg>
  <p role="status" id="common-side-pad-contacts">ランド接触: 未確認</p><p>異なる部品の同一銅箔層にあるランド外形の接触候補を表示します。部品外形・穴間隔・配線・ネットのDRCではありません。接触候補がなくても製造可を意味しません。</p>
  <label>銅箔間の参考最小間隔 mm（0で無効）<input id="common-side-clearance" type="number" min="0" max="5" step="any" value="0.2"></label>
  <p role="status" id="common-side-pad-clearances">ランド間隔: 未確認</p><p>異ネット・未割当のランド間隔候補を橙色、従来の接触候補を優先して赤色表示します。同一部品内も対象。穴・配線・ビア・ゾーン・製造ルールのDRCではありません。設定値は参考表示のみです。</p>
  <p role="status" id="common-side-route-clearances">ランド対配線・ビア間隔: 未確認</p><p>同じ参考値で異ネット・未割当ランド対配線/貫通ビアの外形間隔を検査します。橙色のランド・配線・ビアが候補です。穴・ゾーンは対象外です。</p>
  <p role="status" id="common-side-copper-clearances">配線・ビア同士: 未確認</p><p>確定済みの異ネット配線・貫通ビアの外形間隔候補を橙色で表示します。層ごとの件数（ビア同士は最大4層）。穴・ゾーン・仮配線・正式DRCは対象外です。</p>
  <label>既存配線<select id="common-side-route"></select></label>
  <label>始点<select id="common-side-from"></select></label>
  <label>終点<select id="common-side-to"></select></label>
  <label>混在配線の開始層<select id="common-side-start-layer" disabled><option value="top">F.Cu</option><option value="inner1">In1.Cu</option><option value="inner2">In2.Cu</option><option value="bottom">B.Cu</option></select></label>
  <label>幅 mm<input id="common-side-width" type="number" step="any" value="0.25"></label>
  <label>中継点JSON（例: [{"x":0,"y":3,"via":{"diameter":0.7,"drill":0.3,"toLayer":"bottom"}}]）<textarea id="common-side-waypoints" rows="3" maxlength="64000">[]</textarea></label>
  <button type="button" id="common-side-add">配線を追加</button>
  <button type="button" id="common-side-update">選択配線を更新</button>
  <button type="button" id="common-side-remove">選択配線を削除</button>
  <fieldset id="common-side-zone-group" disabled><legend>4層の銅箔ゾーン（未充填・最大16個）</legend>
  <p>中心原点・表面基準の矩形範囲です。破線は銅箔ではありません。ゾーン・シルクを保持したまま基板寸法・部品・回路図・配線を編集できます。収まらない縮小、銅箔の所属を壊す切断、通常の製造出力は拒否します。編集後は再充填・独立検証が必要です。混在実装ではシルク付きの充填表示にも対応します。単一実装では配線完了後の銅箔付きGerber・ドリル参考ZIPのみ取得できます（シルク・充填表示・BOM/CPLは未対応）。認証付き同一オリジンのKiCadサービスで充填・独立DRCを行います（登録済み固定資料のみ）。静的Pages単体では利用できません。</p>
  <label>対象ゾーン<select id="common-side-zone-id"></select></label>
  <label>ネット<select id="common-side-zone-net"></select></label>
  <label>層<select id="common-side-zone-layer"><option value="top">F.Cu</option><option value="inner1">In1.Cu</option><option value="inner2">In2.Cu</option><option value="bottom">B.Cu</option></select></label>
  <label>間隔 mm<input type="number" step="any" value="0.2" id="common-side-zone-clearance"></label>
  <label>X min mm<input type="number" step="any" id="common-side-zone-xMin"></label>
  <label>Y min mm<input type="number" step="any" id="common-side-zone-yMin"></label>
  <label>X max mm<input type="number" step="any" id="common-side-zone-xMax"></label>
  <label>Y max mm<input type="number" step="any" id="common-side-zone-yMax"></label>
  <button type="button" id="common-side-zone-add">ゾーン追加</button>
  <button type="button" id="common-side-zone-update">ゾーン更新</button>
  <button type="button" id="common-side-zone-remove">ゾーン削除</button>
  <p role="status" id="common-side-zone-status">未読込</p>
  <button type="button" id="common-side-fill-run" disabled>銅箔充填・独立DRC（表示専用）</button>
  <button type="button" id="common-side-zone-plots" disabled>銅箔付きGerber・ドリル参考ZIP取得（発注不可）</button>
  <button type="button" id="common-side-zoned-silk-plots" disabled>銅箔・両面シルク付き製造参考ZIP取得（発注不可）</button>
  <button type="button" id="common-side-zoned-silk-parts" disabled>銅箔・両面シルク・部品表/配置基準点付き参考ZIP取得（発注不可）</button>
  <button type="button" id="common-side-fill-clear" disabled>充填表示を破棄／中止</button>
  <p role="status" id="common-side-fill-status">充填未実行</p>
  </fieldset>
  <fieldset id="common-side-silk-group" disabled><legend>共通4層・両面シルク（参考）</legend>
  <p>中心原点・表面から透視した mm 座標。裏面も同じ座標系。文字は裏面用に自動反転します。文字が所有する線分は文字単位で編集します。単一実装方式のシルクは編集・JSON保存のみ、製造出力は未対応です。</p>
  <label>対象線分<select id="common-side-silk-id"></select></label>
  <label>面<select id="common-side-silk-layer"><option value="top">F.SilkS</option><option value="bottom">B.SilkS</option></select></label>
  ${["x1","y1","x2","y2","width"].map(k=>`<label>${k} mm<input id="common-side-silk-${k}" type="number" step="0.001"></label>`).join("")}
  <button type="button" id="common-side-silk-add">線分追加</button>
  <button type="button" id="common-side-silk-update">線分更新</button>
  <button type="button" id="common-side-silk-remove">線分削除</button>
  <p role="status" id="common-side-silk-status">未読込</p>
  <label>対象文字<select id="common-side-label-id"></select></label>
  <label>文字（部品番号など、英大文字・数字・空白・+.-/_）<input id="common-side-label-text" maxlength="24"></label>
  <label>面<select id="common-side-label-layer"><option value="top">F.SilkS</option><option value="bottom">B.SilkS</option></select></label>
  ${["x","y","height","width"].map(k=>`<label>${k} mm<input id="common-side-label-${k}" type="number" step="0.001"></label>`).join("")}
  <button type="button" id="common-side-label-add">文字追加</button>
  <button type="button" id="common-side-label-update">文字更新</button>
  <button type="button" id="common-side-label-remove">文字削除</button>
  <p role="status" id="common-side-label-status">未読込</p>
  </fieldset>
  <button type="button" id="common-side-save">共通JSON保存</button>
  <button type="button" id="common-side-board">参考KiCad PCB保存</button>
  <p>同一オリジンのKiCadサービスへ作業コピーと固定資料を送信して独立検証します。静的Pages単体では利用不可。BOM/CPL・発注承認なし。</p>
  <button type="button" id="common-side-auto-review" disabled>設計に合わせて製造参考ZIPを取得（発注不可）</button>
  <p role="status" id="common-side-auto-review-status">未読込</p>
  <button type="button" id="common-side-plots" disabled>両面独立製造検証・参考ZIP取得</button>
  <button type="button" id="common-side-parts-plots" disabled>混在4層・部品表/配置基準点付き参考ZIP取得</button>
  <button type="button" id="common-side-plots-cancel" disabled>製造ZIP取得を中止</button>
  <p role="status" id="common-side-plots-status">製造参考ZIP未取得</p>
  <h3>両面実装情報・BOM/CPL（発注不可）</h3>
  <p>中心補正は部品の未反転ローカル軸（右・上が正）、角度補正は実装面固有のPOS角度です。資料に基づき入力してください。空欄を0とみなしません。個別BOM/CPLまたはGerber・ドリルを含む同一設計の統合参考ZIPを選べます。</p>
  <button type="button" id="common-side-assembly-template" disabled>独立検証・補正入力を開始</button>
  <div id="common-side-assembly-fields"></div>
  <button type="button" id="common-side-assembly-submit" disabled>BOM/CPL参考ZIP取得</button>
  <button type="button" id="common-side-zoned-silk-correction" disabled>銅箔・シルク付き設計の補正済みBOM/CPL参考ZIP取得</button>
  <button type="button" id="common-side-zoned-combined" disabled>銅箔・シルク付き設計の統合製造参考ZIP取得</button>
  <button type="button" id="common-side-assembly-combined" disabled>Gerber・ドリル・BOM/CPL統合参考ZIP取得</button>
  <button type="button" id="common-side-assembly-cancel" disabled>実装参考ZIP取得を中止</button>
  <p role="status" id="common-side-assembly-status">実装参考ZIP未取得</p>
  </fieldset>`;
  parent.append(panel);
  const $=id=>panel.querySelector("#common-side-"+id);
  let current=null,epoch=0,plotBusy=false,drag=null,sketch=null,sketchCursor=null;
  let partChoices=[],referenceChoices=[],searchGeneration=0;
  let assembly=null,assemblyBusy=false,plotRequest=null,assemblyRequest=null;
  let fillRows=[],fillSnapshot=null,fillRequest=null;
  const mixedMountReady=()=>!!current?.mixed&&!!current.report.expectedDrills?.length&&current.report.preview.pads.some(p=>p.drill===undefined);
  const artwork=p=>Object.hasOwn(p??{},"silkscreen")||Object.hasOwn(p??{},"silkLabels");
  const fillStatus=s=>$("fill-status").textContent=s;
  const fillButtons=()=>{
    $("fill-run").disabled=!!fillRequest||plotBusy||assemblyBusy||!mixedMountReady()||!current.document.project.zones?.length||!!current.report.preview.ratlines.length||hasLocalEvidence(current.document)||(artwork(current.document.project)&&!zonePlotReady(true));
    $("fill-clear").disabled=!fillRequest&&!fillRows.length;
    $("zone-plots").disabled=plotBusy||assemblyBusy||!!fillRequest||!zonePlotReady();
    $("zoned-silk-plots").disabled=plotBusy||assemblyBusy||!!fillRequest||!zonePlotReady(true);
    $("zoned-silk-parts").disabled=$("zoned-silk-plots").disabled||!(mixedMountReady()||singleSilkReady());
    $("zoned-silk-correction").disabled=plotBusy||assemblyBusy||!!fillRequest||!mixedMountReady()||!zonePlotReady(true)||!assembly?.zonedSnapshot;
    $("zoned-combined").disabled=$("zoned-silk-correction").disabled;
    autoPlotButtons();
  };
  function clearFill(message="充填未実行"){
    fillRequest?.abort();fillRows=[];fillSnapshot=null;fillStatus(message);fillButtons();
  }
  const plotReady=()=>!!current?.report.board&&!current.report.preview.ratlines.length&&
    (!current.mixed||!hasLocalEvidence(current.document));
  const singleZoneEditable=()=>!!current?.mixed&&!mixedMountReady()&&!!current.report.preview.pads.length&&!hasLocalEvidence(current.document);
  const singleZoneReady=()=>singleZoneEditable()&&!artwork(current.document.project)&&!!current.document.project.zones?.length&&!!current.document.project.routes?.length&&!current.report.preview.ratlines.length;
  const singleSilkReady=()=>singleZoneEditable()&&!!current.document.project.zones?.length&&!!current.document.project.routes?.length&&!!current.document.project.silkscreen?.length&&!current.report.preview.ratlines.length;
  const zonePlotReady=(silk=false)=>!!current?.mixed&&!!current.document.project.zones?.length&&!current.report.preview.ratlines.length&&!hasLocalEvidence(current.document)&&(silk?(mixedMountReady()&&!!current.document.project.silkscreen?.length||singleSilkReady()):!artwork(current.document.project)&&(mixedMountReady()||singleZoneReady()));
  const ready=()=>plotReady()&&(!current.mixed||!hasLocalEvidence(current.document));
  const singlePlotReady=()=>!!current?.mixed&&!current.report.board&&!mixedMountReady()&&
    !!current.report.preview.pads.length&&!current.report.preview.ratlines.length&&
    !!current.document.project.routes?.length&&!current.document.project.zones?.length&&
    !artwork(current.document.project)&&!hasLocalEvidence(current.document);
  // Select the richest supported review scope without dropping physical features.
  // Existing service-specific admission, hashes and review-only gates still apply.
  function autoPlotMode(){
    if(!current)return null;
    const p=current.document.project;
    if(current.mixed){
      if(p.zones?.length)return singleSilkReady()?"zoned-silk-plots":zonePlotReady(true)?"zoned-silk-parts":zonePlotReady()?"zone-plots":null;
      if(artwork(p))return null;
      return ready()||singlePlotReady()?"parts-plots":null;
    }
    return plotReady()?"plots":null;
  }
  function autoPlotButtons(){
    const mode=autoPlotMode();
    $("auto-review").disabled=!mode||plotBusy||assemblyBusy||!!fillRequest;
    const descriptions={"zoned-silk-plots":"単一実装4層・銅箔・両面シルク付きGerber（BOM/CPLなし）","zoned-silk-parts":"銅箔・両面シルク・部品表/配置基準点付き（補正前）",
      "zone-plots":singleZoneReady()?"銅箔付きGerber・ドリル（補正/統合ZIPは実装参考操作から取得）":"銅箔付きGerber・ドリル（部品表/配置補正は未対応）",
      "parts-plots":singlePlotReady()?"単一実装4層・Gerber・ドリル・部品表/配置基準点付き（補正前）":"Gerber・ドリル・部品表/配置基準点付き（補正前）",
      plots:singlePlotReady()?"単一実装4層・Gerber・ドリル（BOM/CPLなし）":"Gerber・ドリル（BOM/CPLなし）"};
    $("auto-review-status").textContent=mode?descriptions[mode]+" / 発注不可":current?
      "この設計は未配線または未対応の製造参考形式です。設計の内容を省略して出力しません。":"未読込";
  }
  const plotButtons=()=>{
    const single=singlePlotReady();
    $("plots").textContent=single?"単一実装4層・Gerber/ドリル参考ZIP取得（発注不可）":"両面独立製造検証・参考ZIP取得";
    $("plots").disabled=plotBusy||assemblyBusy||!!fillRequest||!(plotReady()||single);
    $("zone-plots").disabled=plotBusy||assemblyBusy||!!fillRequest||!zonePlotReady();
    $("zoned-silk-plots").disabled=plotBusy||assemblyBusy||!!fillRequest||!zonePlotReady(true);
    $("zoned-silk-parts").disabled=$("zoned-silk-plots").disabled||!(mixedMountReady()||singleSilkReady());
    $("parts-plots").textContent=(single?"単一実装4層":"混在4層")+"・部品表/配置基準点付き参考ZIP取得（発注不可）";
    $("parts-plots").disabled=$("plots").disabled||!current?.mixed||!(ready()||single);
    $("plots-cancel").disabled=!plotRequest||plotRequest.signal.aborted;
    const silk=singleSilkReady(),zoned=singleZoneReady()||silk,singleAssembly=single||zoned;
    $("assembly-template").disabled=plotBusy||assemblyBusy||!!fillRequest||!(ready()||singleAssembly);
    $("assembly-submit").disabled=plotBusy||assemblyBusy||!!fillRequest||!(ready()||singleAssembly)||!assembly|| (!!current?.mixed&&!singleAssembly)|| (singleAssembly&&(!assembly.singleFour||Boolean(assembly.singleZoned)!==zoned||Boolean(assembly.singleSilk)!==silk));
    $("zoned-silk-correction").disabled=plotBusy||assemblyBusy||!!fillRequest||!mixedMountReady()||!zonePlotReady(true)||!assembly?.zonedSnapshot;
    $("zoned-combined").disabled=$("zoned-silk-correction").disabled;
    autoPlotButtons();
    $("assembly-combined").disabled=plotBusy||assemblyBusy||!!fillRequest||!(ready()||singleAssembly)||!assembly||(singleAssembly&&(!assembly.singleFour||Boolean(assembly.singleZoned)!==zoned||Boolean(assembly.singleSilk)!==silk));
    $("assembly-cancel").disabled=!assemblyRequest||assemblyRequest.signal.aborted;
    for(const el of $("assembly-fields").querySelectorAll("input"))el.disabled=assemblyBusy;
  };
  const assemblyStatus=s=>$("assembly-status").textContent=s;
  function clearAssembly(message="実装参考ZIP未取得"){
    assembly=null;$("assembly-fields").replaceChildren();
    assemblyStatus(message);plotButtons();
  }
  function cancelAssembly(message){
    if(!assemblyRequest||assemblyRequest.signal.aborted)return false;
    assemblyRequest.abort();assemblyStatus(message);plotButtons();return true;
  }
  $("assembly-cancel").onclick=()=>cancelAssembly("実装参考ZIP取得を中止しました（サーバー処理は継続する場合があります）");
  const plotStatus=s=>$("plots-status").textContent=s;
  function cancelPlots(message){
    if(!plotRequest||plotRequest.signal.aborted)return;
    plotRequest.abort();plotStatus(message);plotButtons();
  }
  $("plots-cancel").onclick=()=>cancelPlots("製造ZIP取得を中止しました（サーバー処理は継続する場合があります）");
  const status=s=>$("status").textContent=s;
  const guard=fn=>{try{fn()}catch(e){status("変更拒否: "+e.message)}};
  const renderSchematic=attachGraphicEditor($("schematic"),"schematic",change=>guard(()=>
    edit(change.type==="connect-pins"?{...change,waypoints:change.waypoints??[]}:change)),status);
  const editorOptions=()=>({...options(),allowZones:false,includeCatalog:true});
  const mixedOptions=()=>({...editorOptions(),allowZones:true,includeRouteIdentity:true,allowIncompleteMixedDraft:true,allowSingleMountZones:true});
  const base=()=>{const b=catalog();if(!b)throw Error("カタログ未読込");return b};
  const requireCurrent=()=>{if(!current)throw Error("先に共通JSONを読込してください");return current};
  const fill=(id,rows,preferred="")=>{
    const s=$(id);s.replaceChildren();
    for(const [value,label] of rows){const o=document.createElement("option");o.value=value;o.textContent=label;s.append(o)}
    if(rows.some(r=>r[0]===preferred))s.value=preferred;
  };
  function refreshPartChoices(preferred=$("new-part").value){
    if(!current)return;
    const ids=new Set(searchDesignParts(current.catalog,$("part-query").value).map(p=>p.lcsc));
    const rows=partChoices.filter(([id])=>ids.has(id));
    fill("new-part",rows,preferred);
    $("add-part").disabled=!$("new-part").value;
    $("part-search-status").textContent=rows.length+" 件（現在配置可能・在庫未確認）";
  }
  function saveReferenceTemplate(id){
    const before=requireCurrent();
    if(!before.mixed)throw Error("混在4層編集モードが必要です");
    const template=unusedIndependentReferenceTemplate(base(),before.document.project,before.document.evidence,id);
    download("pcbwb-footprint-template-"+id+".json",JSON.stringify(template,null,2));
  }
  $("reference-template").onclick=()=>guard(()=>saveReferenceTemplate($("reference-choice").value));
  function resetPartSearch(){
    searchGeneration++;
    $("part-query").value="";$("live-query").value="";
    $("live-results").replaceChildren();$("live-status").textContent="";
    $("live-submit").disabled=false;
  }
  $("part-query").oninput=()=>refreshPartChoices();
  $("new-part").onchange=()=>{$("add-part").disabled=!$("new-part").value;};
  $("live-submit").onclick=async()=>{
    const submit=$("live-submit"),target=$("live-results"),message=$("live-status"),q=$("live-query").value.trim();
    const before=current,baseSnapshot=catalog();
    if(!before||!baseSnapshot||submit.disabled)return;
    const generation=++searchGeneration,token=epoch;
    const valid=()=>generation===searchGeneration&&epoch===token&&current===before&&catalog()===baseSnapshot;
    submit.disabled=true;target.replaceChildren();message.textContent="外部検索中…";
    const element=(tag,text,parent)=>{const el=document.createElement(tag);el.textContent=text;parent.append(el);return el;};
    const action=(parent,label,fn)=>{const b=element("button",label,parent);b.type="button";b.onclick=()=>{if(valid())fn();};};
    try{
      const hits=await requestParts(q,baseSnapshot,{signal:AbortSignal.timeout(15000)});
      if(!valid())return;
      const observedAt=new Date().toISOString();
      message.textContent=q+" : "+hits.length+" 件（非公式・取得 "+new Date(observedAt).toLocaleString("ja-JP")+"）。在庫は参考値です。";
      const table=element("table","",target),head=element("thead","",table),header=element("tr","",head),body=element("tbody","",table);
      for(const label of ["C番号 / 公式","型番 / Package","参考在庫","操作"])element("th",label,header);
      for(const hit of hits){
        const row=element("tr","",body),link=element("a",hit.id,element("td","",row));
        link.href="https://jlcpcb.com/partdetail/"+hit.id;link.target="_blank";link.rel="noopener noreferrer";
        element("td",(hit.mfr??"未確認")+" / "+(hit.pkg??"未確認"),row);
        element("td",String(hit.stock??"未確認"),row);
        const cell=element("td","",row);
        if(hit.selectable&&partChoices.some(([id])=>id===hit.id)){
          action(cell,"登録部品を選択",()=>{
            $("part-query").value=hit.id;refreshPartChoices(hit.id);
            if($("new-part").value===hit.id)message.textContent=hit.id+" を選択しました。座標・面を指定して部品追加してください（発注不可）。";
          });
        }else if(hit.selectable){
          cell.textContent="現在配置不可（独立資料・対応形状が必要）";
          if(referenceChoices.some(t=>t.lcsc===hit.id))
            action(cell,"形状調査用JSONひな形",()=>guard(()=>saveReferenceTemplate(hit.id)));
        }else{
          cell.textContent=hit.identityConflict?"外部検索結果の型番・パッケージが矛盾":hit.registered?"型番・パッケージ要確認":"未登録";
          action(cell,"確認依頼JSON",()=>download("pcbwb-review-"+hit.id+".json",JSON.stringify(partReviewRequest(hit,q,observedAt),null,2)));
        }
      }
    }catch(e){if(valid())message.textContent="外部検索失敗: "+e.message+"。登録部品検索は引き続き使用できます。";}
    finally{if(valid())submit.disabled=false;}
  };
  const pinValue=p=>JSON.stringify({ref:p.ref,pin:p.pin});
  const selectedPin=id=>JSON.parse($(id).value);
  const padLayer=pin=>{
    const p=requireCurrent().report.preview.pads.find(q=>q.ref===pin.ref&&q.pin===pin.pin);
    if(!p)throw Error("対応ランドなし");return p.layer;
  };
  function placement(){
    const c=current?.document.project.components.find(c=>c.ref===$("ref").value);
    if(!c)return;
    $("x").value=c.pcb.x;$("y").value=c.pcb.y;$("angle").value=((c.pcb.rotation%360)+360)%360;
    $("face").value=c.pcb.side??"top";
  }
  function routeSelection(){
    const r=current?.document.project.routes.find(r=>r.id===$("route").value);
    $("update").disabled=$("remove").disabled=!r;
    $("from").disabled=$("to").disabled=Boolean(r);
    if(r){$("start-layer").value=r.layer;$("from").value=pinValue(r.from);$("to").value=pinValue(r.to);$("width").value=r.width;$("waypoints").value=JSON.stringify(r.waypoints)}
    else{$("width").value=.25;$("waypoints").value="[]";if($("from").value)$("start-layer").value=padLayer(selectedPin("from"));}
  }
  function draw(){
    const svg=$("preview");svg.replaceChildren();if(!current)return;
    if(fillSnapshot&&(fillSnapshot.design!==current||fillSnapshot.catalog!==catalog()))clearFill("設計またはカタログ変更により充填未実行");
    const {width,height}=current.document.project.board,p=current.report.preview,view=$("view").value;
    const input=$("clearance"),value=input.valueAsNumber,valid=input.value!==""&&Number.isFinite(value)&&value>=0&&value<=5;
    const netByPin=new Map(current.document.project.nets.flatMap(n=>n.pins.map(p=>[p.ref+":"+p.pin,n.name])));
    const scan=sidePadContacts(p.pads,{clearance:valid?value:0,netByPin}),contactPins=new Set(scan.contacts.flatMap(c=>[c.a,c.b]));
    const clearancePins=new Set((scan.clearances??[]).flatMap(c=>[c.a,c.b]));
    const routeScan=sidePadRouteClearances(p.pads,p.segments,p.vias,{clearance:valid?value:0,netByPin});
    const routePins=new Set(routeScan.findings.map(f=>f.pin)),nearSegments=new Set(),nearVias=new Set();
    for(const f of routeScan.findings)(f.kind==="segment"?nearSegments:nearVias).add(f.index);
    const copperScan=inspectSideRoutedCopper(p.segments,p.vias,valid?value:0),copperSegments=new Set(),copperVias=new Set();
    for(const f of copperScan.findings)for(const id of [f.a,f.b]){
      const [kind,index]=id.split(":");
      (kind==="segment"?copperSegments:copperVias).add(Number(index));
    }
    $("copper-clearances").textContent=!valid?"配線・ビア同士: 0〜5 mmの数値を入力してください":value===0?"配線・ビア同士: 無効":
      "配線・ビア同士の間隔候補: "+(!copperScan.complete?"検査範囲内 ":"")+copperScan.totalFindings+" 件（層別）"+
      (!copperScan.complete?"（一部未検査）":"")+(copperScan.totalFindings>copperScan.findings.length?"（先頭"+copperScan.findings.length+"組を強調）":"")+" / 独立DRC未実行";
    $("route-clearances").textContent=!valid?"ランド対配線・ビア間隔: 0〜5 mmの数値を入力してください":value===0?"ランド対配線・ビア間隔: 無効":
      "ランド対配線・ビア間隔候補: "+(routeScan.incomplete?"検査範囲内 ":"")+routeScan.total+" 件"+
      (routeScan.incomplete?"（一部未検査）":"")+(routeScan.total>routeScan.findings.length?"（先頭"+routeScan.findings.length+"組を強調）":"")+" / 独立DRC未実行";
    $("pad-clearances").textContent=!valid?"ランド間隔: 0〜5 mmの数値を入力してください":value===0?"ランド間隔: 無効":
      "ランド間隔候補: "+(scan.incomplete?"検査範囲内 ":"")+scan.clearanceTotal+" 件"+
      (scan.incomplete?"（一部未検査）":"")+(scan.clearanceTotal>scan.clearances.length?"（先頭"+scan.clearances.length+"組を強調）":"")+" / 独立DRC未実行";
    $("pad-contacts").textContent="ランド接触候補: "+(scan.incomplete?"検査範囲内 ":"")+scan.total+" 件"+
      (scan.incomplete?"（一部未検査）":"")+(scan.total>scan.contacts.length?"（先頭"+scan.contacts.length+"組を強調）":"")+
      " / 独立DRC未実行";
    svg.setAttribute("viewBox",[-width/2-1,-height/2-1,width+2,height+2].join(" "));
    const add=(tag,attrs,label)=>{
      const e=document.createElementNS("http://www.w3.org/2000/svg",tag);
      for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));
      if(label){const t=document.createElementNS(e.namespaceURI,"title");t.textContent=label;e.append(t)}
      svg.append(e);
    };
    const visible=l=>view==="all"||view===l;
    const line=(s,attrs)=>add("line",{x1:s.from.x,y1:-s.from.y,x2:s.to.x,y2:-s.to.y,...attrs},s.net);
    add("rect",{x:-width/2,y:-height/2,width,height,fill:"#16332e",stroke:"#61d1b3","stroke-width":.15});
    for(const z of fillRows)if(visible(z.layer)){
      add("path",{d:zoneContourPath(z.contours),fill:colors[z.layer],"fill-rule":"evenodd","fill-opacity":.32,stroke:"none","pointer-events":"none","data-side-filled-zone":z.id,"data-layer":z.layer},z.id+" / "+z.net+" / 充填表示（発注不可）");
    }
    for(const z of current.document.project.zones??[])if(visible(z.layer)){
      const b=z.bounds;
      add("rect",{x:b.xMin,y:-b.yMax,width:b.xMax-b.xMin,height:b.yMax-b.yMin,fill:"none",stroke:colors[z.layer],"stroke-width":.18,"stroke-dasharray":".6 .3","pointer-events":"none","data-side-zone":z.id,"data-layer":z.layer},z.id+" / "+z.net+" / 未充填");
    }
    if(view==="all")for(const s of p.ratlines)line(s,{stroke:"#d4d4d4","stroke-width":.12,"stroke-dasharray":".5 .4","data-side-ratline":s.net});
    for(const [i,s] of p.segments.entries())if(visible(s.layer))line(s,{stroke:nearSegments.has(i)||copperSegments.has(i)?"#ffb347":colors[s.layer],"stroke-width":s.width,"stroke-linecap":"round","data-side-segment":s.routeId,"data-layer":s.layer,...(nearSegments.has(i)?{"data-side-route-clearance":""}:{}),...(copperSegments.has(i)?{"data-side-copper-clearance":""}:{})});
    for(const a of p.pads)if(a.drill!==undefined||visible(a.layer)){
      const plated=a.drill!==undefined,contact=contactPins.has(a.ref+":"+a.pin),near=clearancePins.has(a.ref+":"+a.pin)||routePins.has(a.ref+":"+a.pin),
        attrs={fill:plated?"#d3a552":colors[a.layer],stroke:contact?"#ff6666":near?"#ffb347":"#fff","stroke-width":contact||near?.20:.06,
        ...(contact?{"data-side-pad-contact":""}:{}),...(clearancePins.has(a.ref+":"+a.pin)?{"data-side-pad-clearance":""}:{}),...(routePins.has(a.ref+":"+a.pin)?{"data-side-route-clearance":""}:{}),
        "data-side-pad":a.ref+":"+a.pin,"data-side-ref":a.ref,"data-side-pin":a.pin,"data-layer":plated?"all":a.layer};
      const label=a.ref+":"+a.pin+" / "+(plated?"THT / 全銅箔層":a.layer);
      if(a.shape==="circle")add("circle",{cx:a.x,cy:-a.y,r:a.radius,...attrs},label);
      else add("rect",{x:a.x-a.width/2,y:-a.y-a.height/2,width:a.width,height:a.height,
        ...(a.shape==="pill"?{rx:Math.min(a.width,a.height)/2}:{}),
        transform:"rotate("+(-a.rotation)+" "+a.x+" "+(-a.y)+")",...attrs},label);
      if(plated)add("circle",{cx:a.x,cy:-a.y,r:a.drill/2,fill:"#16332e","pointer-events":"none","data-side-plated-hole":a.ref+":"+a.pin,"data-side-hole-ref":a.ref});
    }
    for(const s of current.document.project.silkscreen??[])if(visible(s.layer))line(s,{stroke:s.layer==="top"?"#fff1b8":"#d7e6ff","stroke-width":s.width,"stroke-linecap":"round","pointer-events":"none","data-side-silk":s.id,"data-layer":s.layer});
    for(const [i,v] of p.vias.entries()){add("circle",{cx:v.x,cy:-v.y,r:v.diameter/2,fill:nearVias.has(i)||copperVias.has(i)?"#ffb347":"#d3a552","data-side-via":v.routeId??v.net,...(nearVias.has(i)?{"data-side-route-clearance":""}:{}),...(copperVias.has(i)?{"data-side-copper-clearance":""}:{})},v.net);
      add("circle",{cx:v.x,cy:-v.y,r:v.drill/2,fill:"#16332e"});}
  }
  function accept(next,replace=false){
    const ref=replace?"":$("ref").value,from=replace?"":$("from").value,to=replace?"":$("to").value;
    cancelDrag();cancelSketch();cancelPlots("設計変更により取得を無効化しました");
    const interrupted=cancelAssembly("設計変更により実装参考ZIP取得を無効化しました");current=next;epoch++;clearFill();$("controls").disabled=false;
    $("project-name").value=next.document.project.name;
    $("board-width").value=next.document.project.board.width;
    $("board-height").value=next.document.project.board.height;
    fill("ref",next.document.project.components.map(c=>[c.ref,c.ref]),ref);
    partChoices=next.document.evidence.filter(e=>e.editableDraft===true&&e.preview?.previewPads?.length&&
      e.preview.previewPads.every(p=>p.shape==="rect"&&p.rotation%90===0&&p.drill===undefined))
      .map(e=>[e.candidate.lcsc,e.candidate.lcsc+" / "+e.candidate.manufacturerPart]);
    if(next.mixed)for(const part of next.catalog.parts){
      if(part.assembly==="tht"&&ordinaryDisplayFootprint(part,undefined)?.roundThtReview)
        partChoices.push([part.lcsc,part.lcsc+" / "+part.manufacturerPart+" / THT（表面基準・参考）"]);
    }
    $("reference-group").disabled=!next.mixed;
    referenceChoices=next.mixed?unusedIndependentReferenceChoices(base(),next.document.project,next.document.evidence):[];
    fill("reference-choice",referenceChoices.map(t=>[t.lcsc,t.lcsc+" / "+t.manufacturerPart+" / "+t.package]),$("reference-choice").value);
    $("reference-template").disabled=!referenceChoices.length;
    const unused=next.mixed?unusedRegisteredDraftIds(next.document.project,next.document.evidence):[];
    fill("reference-unused",unused.map(id=>[id,id+" / "+next.document.evidence.find(e=>e.candidate.lcsc===id).candidate.manufacturerPart]),$("reference-unused").value);
    $("reference-remove").disabled=!unused.length;
    $("local-group").disabled=!next.mixed||artwork(next.document.project);
    $("local-import").disabled=next.document.evidence.length>=16;
    const placed=new Set(next.document.project.components.map(c=>c.lcsc));
    const localUnused=next.mixed?next.document.evidence.filter(e=>e.registeredDraft!==true&&!placed.has(e.candidate.lcsc)):[];
    fill("local-unused",localUnused.map(e=>[e.candidate.lcsc,e.candidate.lcsc+" / "+e.candidate.manufacturerPart]),$("local-unused").value);
    $("local-remove").disabled=!localUnused.length;
    resetPartSearch();
    refreshPartChoices();
    $("remove-part").disabled=!next.document.project.components.length;
    const pins=next.report.preview.pads.map(p=>[pinValue(p),p.ref+":"+p.pin+" / "+(p.drill!==undefined?"THT 全層":p.layer)]);
    fill("from",pins,from);fill("to",pins,to);
    const membership=new Map(next.document.project.nets.flatMap(n=>n.pins.map(p=>[pinValue(p),n.name])));
    const netPins=pins.map(([value,label])=>[value,label+" / "+(membership.get(value)??"未接続")]);
    fill("net-from",netPins,$("net-from").value);
    fill("net-to",netPins,$("net-to").value);
    $("net-connect").disabled=netPins.length<2;
    $("net-disconnect").disabled=!netPins.length;
    const nets=next.document.project.nets.map(n=>[n.name,n.name]);
    fill("net-name",nets,replace?"":$("net-name").value);
    fill("net-target",nets,replace?"":$("net-target").value);
    if($("net-target").value===$("net-name").value&&nets.length>1)$("net-target").value=nets.find(n=>n[0]!==$("net-name").value)[0];
    $("net-new-name").value=$("net-name").value;
    $("net-rename").disabled=$("net-remove").disabled=!nets.length;
    $("net-merge").disabled=nets.length<2;
    fill("route",[["","新規"],...next.document.project.routes.map(r=>[r.id,r.id+" / "+r.net])]);
    $("place").disabled=!next.document.project.components.length;
    $("add").disabled=pins.length<2;$("board").disabled=!next.report.board;
    $("start-layer").disabled=!next.mixed;
    $("schematic-group").disabled=false;$("net-group").disabled=false;
    $("sketch").disabled=pins.length<2;$("drag").disabled=false;
    placement();routeSelection();refreshZones(replace);refreshSilk(replace);draw();renderSchematic(next.document.project,next.catalog);
    clearAssembly(interrupted?"設計変更により実装参考ZIP取得を無効化しました":undefined);
    if(!plotBusy)plotStatus("製造参考ZIP未取得");
    status((next.mixed?(mixedMountReady()?"混在編集: ":(singlePlotReady()||singleZoneReady())?"単一実装4層（参考ZIP取得可能）: ":"単一実装または空の編集下書き（製造出力不可）: "):"参考設計: ")+next.report.preview.ratlines.length+" 未配線リンク・独立DRC未実行・発注不可"+(next.document.project.zones?.length?"・未充填ゾーンあり（専用参考ZIPのみ）":""));
  }
  function load(doc,mixed=$("mixed-load").checked){
    const next=mixed?mixedView(openMixedZonedSilkEditorDocument(base(),doc,mixedOptions())):
      openCommonSideAwareReviewDocument(base(),doc,editorOptions());
    if(current&&!confirmReplace()){status("置換を取消しました");return}
    accept(next,true);
    $("mixed-load").checked=mixed;
  }
  function mixedView(next){
    return {...next,mixed:true,report:{...next.report,preview:{...next.report.preview,
      segments:next.report.clearanceSegments,vias:next.report.preview.vias??[]}}};
  }
  function edit(change){
    const before=requireCurrent();
    accept(before.mixed?mixedView(editMixedZonedSilkEditorDocument(base(),before.document,change,mixedOptions())):
      editCommonSideAwareReviewDocument(base(),before.document,change,editorOptions()));
  }
  const zoneKeys=["xMin","yMin","xMax","yMax"];
  function selectZone(){
    const z=current?.document.project.zones?.find(z=>z.id===$("zone-id").value);
    $("zone-update").disabled=$("zone-remove").disabled=!z;
    if(!z)return;
    $("zone-net").value=z.net;$("zone-layer").value=z.layer;$("zone-clearance").value=z.clearance;
    for(const k of zoneKeys)$("zone-"+k).value=z.bounds[k];
  }
  function refreshZones(replace){
    const p=current.document.project,zones=p.zones??[];
    $("zone-group").disabled=!(mixedMountReady()||singleZoneEditable());
    fill("zone-net",p.nets.map(n=>[n.name,n.name]),replace?"":$("zone-net").value);
    fill("zone-id",[["","新規"],...zones.map(z=>[z.id,z.id+" / "+z.net+" / "+z.layer])],replace?"":$("zone-id").value);
    $("zone-add").disabled=!current.mixed||!p.nets.length||zones.length>=16;
    if(replace){$("zone-clearance").value=.2;$("zone-layer").value="top";for(const k of zoneKeys)$("zone-"+k).value="";}
    selectZone();
    $("zone-status").textContent=current.mixed?zones.length+" / 16 未充填ゾーン（充填・DRC未実行）":"混在4層モードのみ";
  }
  function zoneEdit(type){
    guard(()=>{
      if(!requireCurrent().mixed||!(mixedMountReady()||singleZoneEditable()))throw Error("対応する4層の銅箔編集設計が必要です");
      if(type==="remove-zone"){edit({type,id:$("zone-id").value});return;}
      if(sketch||drag)throw Error("先に仮操作を取消してください");
      const bounds=Object.fromEntries(zoneKeys.map(k=>[k,$("zone-"+k).valueAsNumber]));
      edit({type,...(type==="update-zone"?{id:$("zone-id").value}:{}),net:$("zone-net").value,layer:$("zone-layer").value,clearance:$("zone-clearance").valueAsNumber,bounds});
    });
  }
  function selectSilk(){
    const s=current?.document.project.silkscreen?.find(s=>s.id===$("silk-id").value);
    $("silk-update").disabled=$("silk-remove").disabled=!s;
    if(!s)return;
    $("silk-layer").value=s.layer;
    for(const [k,v] of Object.entries({x1:s.from.x,y1:s.from.y,x2:s.to.x,y2:s.to.y,width:s.width}))$("silk-"+k).value=v;
  }
  function refreshSilk(replace){
    const lines=current.document.project.silkscreen??[],labels=current.document.project.silkLabels??[];
    const owned=new Set(labels.flatMap(l=>l.lineIds));
    $("silk-group").disabled=!(mixedMountReady()||singleZoneEditable())||hasLocalEvidence(current.document);
    $("silk-add").disabled=lines.length>=500;
    fill("silk-id",[["","新規"],...lines.filter(s=>!owned.has(s.id)).map(s=>[s.id,s.id+" / "+s.layer])],replace?"":$("silk-id").value);
    if(replace){$("silk-layer").value="top";$("silk-width").value=.2;for(const k of ["x1","y1","x2","y2"])$("silk-"+k).value="";}
    selectSilk();
    $("silk-status").textContent=lines.length+" / 500 シルク線分（独立検証未実行）";
    refreshLabels(replace,labels,lines.length);
  }
  function silkEdit(type){
    guard(()=>{
      if(!requireCurrent().mixed||hasLocalEvidence(current.document))throw Error("固定資料の混在4層モードが必要です");
      if(sketch||drag)throw Error("先に仮操作を取消してください");
      const id=$("silk-id").value;
      if(type==="remove-silk-line"){edit({type,id});return;}
      const n=k=>$("silk-"+k).valueAsNumber;
      edit({type,...(type==="update-silk-line"?{id}:{}),layer:$("silk-layer").value,width:n("width"),
        from:{x:n("x1"),y:n("y1")},to:{x:n("x2"),y:n("y2")}});
    });
  }
  $("silk-id").onchange=selectSilk;
  for(const kind of ["add","update","remove"])$("silk-"+kind).onclick=()=>silkEdit(kind+"-silk-line");
  function selectLabel(){
    const l=current?.document.project.silkLabels?.find(l=>l.id===$("label-id").value);
    $("label-update").disabled=$("label-remove").disabled=!l;
    if(!l)return;
    $("label-text").value=l.text;$("label-layer").value=l.layer;
    for(const [k,v] of Object.entries({...l.at,height:l.height,width:l.width}))$("label-"+k).value=v;
  }
  function refreshLabels(replace,labels,lineCount){
    fill("label-id",[["","新規"],...labels.map(l=>[l.id,l.id+" / "+l.text+" / "+l.layer])],replace?"":$("label-id").value);
    if(replace){
      $("label-text").value="";$("label-layer").value="top";
      for(const [k,v] of Object.entries({x:"",y:"",height:1.2,width:.2}))$("label-"+k).value=v;
    }
    $("label-add").disabled=lineCount>=500;
    selectLabel();
    $("label-status").textContent=labels.length+" 文字オブジェクト（独立検証未実行）";
  }
  function labelEdit(type){
    guard(()=>{
      if(!requireCurrent().mixed||hasLocalEvidence(current.document))throw Error("固定資料の混在4層モードが必要です");
      if(sketch||drag)throw Error("先に仮操作を取消してください");
      const id=$("label-id").value;
      if(type==="remove-silk-label"){edit({type,id});return;}
      const n=k=>$("label-"+k).valueAsNumber;
      edit({type,...(type==="update-silk-label"?{id}:{}),text:$("label-text").value,layer:$("label-layer").value,
        at:{x:n("x"),y:n("y")},height:n("height"),width:n("width")});
    });
  }
  $("label-id").onchange=selectLabel;
  for(const kind of ["add","update","remove"])$("label-"+kind).onclick=()=>labelEdit(kind+"-silk-label");
  async function requestFill(){
    if(fillRequest||plotBusy||assemblyBusy)return;
    clearFill();draw();
    const before=current,token=epoch,baseSnapshot=catalog(),controller=new AbortController();
    const valid=()=>!controller.signal.aborted&&token===epoch&&current===before&&catalog()===baseSnapshot;
    fillRequest=controller;fillButtons();
    const deadline=setTimeout(()=>{if(fillRequest===controller){clearFill("充填不可: 制限時間を超過しました");draw();}},240000);
    try{
      if(!mixedMountReady()||!before?.mixed||!before.document.project.zones?.length||(artwork(before.document.project)&&!before.document.project.silkscreen?.length)||before.report.preview.ratlines.length||!baseSnapshot||!globalThis.crypto?.subtle)
        throw Error("配線済み混在4層ゾーン設計とHTTPSまたはlocalhostが必要です");
      if(hasLocalEvidence(before.document))throw Error("登録済み固定資料のみ対応しています");
      if(!window.confirm("現在の設計と固定部品資料を同一オリジンの銅箔充填サービスへ送信します。表示専用・発注不可。続行しますか？")){fillStatus("送信を取り消しました");return;}
      const bytes=new TextEncoder().encode(JSON.stringify({document:before.document,localEvidence:false}));
      if(bytes.length>limit)throw Error("送信JSONは2 MB以下にしてください");
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
      if(!valid())return;
      const silkPreview=artwork(before.document.project);
      const service=silkPreview?"pcbwb-common-mixed-four-layer-zoned-silk-preview":"pcbwb-common-mixed-four-layer-zone-preview";
      const endpoint=new URL(silkPreview?"/api/common-mixed-four-layer-zoned-silk-preview":"/api/common-mixed-four-layer-zone-preview",location.origin),opts={cache:"no-store",redirect:"error",credentials:"same-origin",signal:controller.signal};
      fillStatus("銅箔充填サービス確認中…");
      const info=await readManufacturingCapability(endpoint,"json",opts,valid,readServiceJson);
      if(!valid())return;
      if(info?.service!==service+"-v1"||info.orderReady!==false||info.copperLayers!==4||info.previewOnly!==true||info.localEvidenceOptIn!==false||(silkPreview&&info.silkQualified!==false))throw Error("未対応の混在4層銅箔充填サービス");
      fillStatus("KiCad銅箔充填・独立DRC中…");
      const data=await readServiceJson(await fetch(endpoint,{...opts,method:"POST",headers:{"Content-Type":"application/json"},body:bytes}),PREVIEW_LIMIT,valid);
      if(!valid())return;
      fillRows=inspectCommonZonePreview(data,before.document,hash,false,{fourLayer:true,mixedSides:true,silkPreview});
      fillSnapshot={design:before,catalog:baseSnapshot};draw();
      fillStatus(fillRows.length+" 件の充填形状（サービス検証済み・表示専用・発注不可）");
    }catch(e){if(valid()){fillRows=[];fillSnapshot=null;draw();fillStatus("充填不可: "+e.message);}}
    finally{clearTimeout(deadline);if(!valid()&&!controller.signal.aborted)clearFill("設計変更により以前の充填結果を破棄しました");fillRequest=null;fillButtons();}
  }
  $("fill-run").onclick=requestFill;
  $("fill-clear").onclick=()=>{clearFill("充填表示を破棄しました");draw();};
  $("zone-id").onchange=selectZone;
  for(const kind of ["add","update","remove"])$("zone-"+kind).onclick=()=>zoneEdit(kind+"-zone");
  $("new").onclick=()=>guard(()=>{
    const frozen=(current?.document.evidence??sourceEvidence()).filter(e=>e.registeredDraft===true&&e.preview?.source===INDEPENDENT_PREVIEW_SOURCE);
    const {document:doc}=createBlankMixedReviewDocument(base(),"Untitled mixed four-layer",40,30,frozen);
    doc.project.schemaVersion=4;doc.project.board.copperLayerCount=4;
    load(doc,true);
  });
  $("reference-remove").onclick=()=>guard(()=>{
    const before=requireCurrent(),id=$("reference-unused").value;
    if(!before.mixed||!id||$("reference-remove").disabled)throw Error("未使用の登録資料を選択してください");
    if(!window.confirm(id+" の未使用資料をこの設計から解除しますか？"))return;
    edit({type:"remove-unused-independent-references",ids:[id]});
    status("未使用資料 "+id+" を解除しました。");
  });
  $("local-remove").onclick=()=>guard(()=>{
    const before=requireCurrent(),id=$("local-unused").value;
    if(!before.mixed||artwork(before.document.project)||!id||$("local-remove").disabled)
      throw Error("未使用の独自部品を選択してください");
    if(!window.confirm(id+" の未使用独自部品をこの設計から解除しますか？"))return;
    edit({type:"remove-unused-local-independent-part",lcsc:id});
    status("未使用独自部品 "+id+" を解除しました。");
  });
  $("local-import").onclick=async()=>{
    const input=$("local-file"),button=$("local-import"),file=input.files[0];
    const before=current,token=epoch,baseSnapshot=catalog();
    if(button.disabled||!before?.mixed||artwork(before.document.project))return;
    button.disabled=true;
    const valid=()=>current===before&&epoch===token&&catalog()===baseSnapshot&&input.files[0]===file;
    try{
      if(!baseSnapshot||!file||file.size<1||file.size>128*1024)throw Error("128 KiB以下の独自部品JSONが必要です");
      const raw=await file.text();if(!valid())return;
      if(new TextEncoder().encode(raw).length>128*1024)throw Error("入力上限128 KiB");
      const change=JSON.parse(raw);
      if(change?.type!=="add-local-independent-part")throw Error("add-local-independent-part 形式が必要です");
      const next=mixedView(editMixedZonedSilkEditorDocument(baseSnapshot,before.document,change,mixedOptions()));
      if(!window.confirm(change.candidate.lcsc+" の独自部品をこの設計に固定します。出典・製造未認証、発注不可。続行しますか？")){
        if(valid())status("独自部品追加を取消しました。以前の設計を保持します。");
        return;
      }
      if(!valid())return;
      accept(next);input.value="";
      refreshPartChoices(change.candidate.lcsc);
      status("独自部品を追加しました。部品選択から配置できます。発注不可。");
    }catch(e){if(valid())status("独自部品追加拒否（以前の設計を保持）: "+e.message);}
    finally{button.disabled=!current?.mixed||current.document.evidence.length>=16||artwork(current.document.project);}
  };
  $("reference-import").onclick=async()=>{
    const input=$("reference-file"),button=$("reference-import"),file=input.files[0];
    const before=current,token=epoch,baseSnapshot=catalog();
    if(button.disabled||!before?.mixed)return;
    button.disabled=true;
    const valid=()=>current===before&&epoch===token&&catalog()===baseSnapshot&&input.files[0]===file;
    try{
      if(!baseSnapshot||!file||file.size<1||file.size>128*1024)throw Error("128 KiB以下の参考形状JSONが必要です");
      const raw=await file.text();
      if(!valid())return;
      if(new TextEncoder().encode(raw).length>128*1024)throw Error("入力上限128 KiB");
      const data=JSON.parse(raw),references=Array.isArray(data)?data:[data];
      if(!references.length||references.length>16||references.some(r=>r?.format!=="pcbwb-exact-footprint-reference"||!/^C[1-9][0-9]{0,11}$/.test(r.lcsc)))
        throw Error("独立資料は1〜16部品のC番号付きJSONを指定してください");
      if(!window.confirm(references.map(r=>r.lcsc).join(", ")+" の未配置参考形状をこの設計に固定します。出典・実装角度未認証、発注不可。続行しますか？")){
        if(valid())status("独立資料追加を取消しました。以前の設計を保持します。");
        return;
      }
      if(!valid())return;
      edit({type:"add-independent-references",references});
      input.value="";
      $("new-part").value=references[0].lcsc;
      status("独立参考形状 "+references.length+" 件を追加しました。部品選択から配置できます。発注不可。");
    }catch(e){if(valid())status("独立資料追加拒否（以前の設計を保持）: "+e.message);}
    finally{button.disabled=false;}
  };
  $("copy").onclick=()=>guard(()=>{const doc=source();if(!doc)throw Error("確定した共通4層設計が必要です");load(doc)});
  $("load").onchange=async()=>{
    cancelDrag();cancelSketch();const input=$("load"),file=input.files[0],token=++epoch;
    cancelPlots("設計読込により取得を無効化しました");
    clearFill();draw();
    const interrupted=cancelAssembly("設計読込により実装参考ZIP取得を無効化しました");
    clearAssembly(interrupted?"設計読込により実装参考ZIP取得を無効化しました":undefined);
    if(!file)return;
    try{if(file.size>limit)throw Error("JSONは2 MB以下にしてください");
      const raw=await file.text();if(token!==epoch||input.files[0]!==file)return;
      load(JSON.parse(raw));
    }catch(e){if(token===epoch)status("読込拒否: "+e.message)}
    finally{if(input.files[0]===file)input.value=""}
  };
  const canvas=$("preview");
  const point=e=>{
    const matrix=canvas.getScreenCTM();
    if(!matrix)throw Error("座標変換不可");
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
    if(!Number.isFinite(p.x)||!Number.isFinite(p.y))throw Error("座標変換不可");
    return {x:p.x,y:-p.y};
  };
  const snap=v=>Math.round(v*4)/4;
  function cancelDrag(){
    if(!drag)return;
    const d=drag;drag=null;
    d.ghost.remove();
    if(canvas.hasPointerCapture(d.id))canvas.releasePointerCapture(d.id);
  }
  $("drag").onchange=()=>{
    cancelDrag();
    if($("drag").checked){$("sketch").checked=false;cancelSketch();}
    canvas.style.touchAction=$("drag").checked?"none":"";
    canvas.style.cursor=$("drag").checked?"grab":"";
  };
  canvas.addEventListener("pointerdown",e=>{
    if(!$("drag").checked||!current||drag||!e.isPrimary||e.button!==0)return;
    const ref=e.target.closest("[data-side-ref]")?.getAttribute("data-side-ref");
    const c=current.document.project.components.find(c=>c.ref===ref);
    if(!c)return;
    e.preventDefault();
    guard(()=>{
      $("ref").value=ref;placement();
      if(current.document.project.routes.some(r=>r.from.ref===ref||r.to.ref===ref))
        throw Error("配線済み部品は移動前に配線を削除してください");
      const start=point(e),ghost=document.createElementNS(canvas.namespaceURI,"g");
      ghost.setAttribute("pointer-events","none");ghost.setAttribute("opacity",".65");
      ghost.setAttribute("data-side-drag-preview","");
      // Preserve the plated annulus and hole as separate preview shapes.
      // The ghost must not be selectable or count as actual board geometry.
      for(const pad of canvas.querySelectorAll("[data-side-ref],[data-side-hole-ref]")){
        if((pad.getAttribute("data-side-ref")??pad.getAttribute("data-side-hole-ref"))!==ref)continue;
        const clone=pad.cloneNode(true);
        for(const key of ["data-side-ref","data-side-pad","data-side-pin","data-side-hole-ref","data-side-plated-hole","data-side-pad-contact","data-side-pad-clearance","data-side-route-clearance"])
          clone.removeAttribute(key);
        ghost.append(clone);
      }
      canvas.setPointerCapture(e.pointerId);
      canvas.append(ghost);
      drag={id:e.pointerId,epoch,ref,pcb:{...c.pcb},start,startClientX:e.clientX,startClientY:e.clientY,ghost};
      canvas.focus({preventScroll:true});
    });
  });
  function destination(d,e){
    const p=point(e);
    return {x:snap(d.pcb.x+p.x-d.start.x),y:snap(d.pcb.y+p.y-d.start.y)};
  }
  canvas.addEventListener("pointermove",e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(drag.epoch!==epoch){cancelDrag();return;}
    try{
      const p=destination(drag,e);
      drag.ghost.setAttribute("transform","translate("+(p.x-drag.pcb.x)+" "+(drag.pcb.y-p.y)+")");
    }catch{cancelDrag();}
  });
  canvas.addEventListener("pointerup",e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const d=drag;cancelDrag();
    if(d.epoch!==epoch)return;
    guard(()=>{
      const p=destination(d,e);
      if(Math.hypot(e.clientX-d.startClientX,e.clientY-d.startClientY)<3)return;
      if(p.x===d.pcb.x&&p.y===d.pcb.y)return;
      edit({type:"place",view:"pcb",ref:d.ref,...p,rotation:d.pcb.rotation,side:d.pcb.side??"top"});
    });
  });
  // Keyboard fine placement shares the same atomic model edit and route guards.
  canvas.addEventListener("keydown",e=>{
    if(!$("drag").checked||!current||drag||sketch||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    const delta={ArrowLeft:[-.25,0],ArrowRight:[.25,0],ArrowUp:[0,.25],ArrowDown:[0,-.25]};
    if(!Object.hasOwn(delta,e.key))return;
    const c=current.document.project.components.find(c=>c.ref===$("ref").value);
    if(!c)return;
    e.preventDefault();
    const [dx,dy]=delta[e.key];
    guard(()=>edit({type:"place",view:"pcb",ref:c.ref,x:c.pcb.x+dx,y:c.pcb.y+dy,
      rotation:c.pcb.rotation,side:c.pcb.side??"top"}));
  });
  canvas.addEventListener("pointercancel",e=>{if(drag?.id===e.pointerId)cancelDrag();});
  canvas.addEventListener("lostpointercapture",e=>{if(drag?.id===e.pointerId)cancelDrag();});
  const sketchStatus=s=>$("sketch-status").textContent=s;
  function cancelSketch(){
    sketch=null;sketchCursor=null;
    $("preview").querySelector("[data-side-sketch-preview]")?.remove();
    $("sketch-via").checked=false;
    $("sketch-clearances").textContent="仮配線間隔: 未確認";
    sketchStatus("始点ランド→中継点（任意）→同一ネットの終点ランド。Escで取消。仮配線はDRC未実行です。");
  }
  function drawSketch(){
    canvas.querySelector("[data-side-sketch-preview]")?.remove();
    if(!sketch)return;
    const ghost=document.createElementNS(canvas.namespaceURI,"g");
    ghost.setAttribute("data-side-sketch-preview","");
    ghost.setAttribute("pointer-events","none");ghost.setAttribute("opacity",".75");
    const add=(tag,attrs)=>{
      const e=document.createElementNS(canvas.namespaceURI,tag);
      for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));
      ghost.append(e);
    };
    const path=routeDraftCopper(sketch,sketchCursor),warning=new Set();
    const input=$("clearance"),value=input.valueAsNumber;
    const note=s=>{$("sketch-clearances").textContent=s;};
    if(input.value===""||!Number.isFinite(value)||value<0||value>5)note("仮配線間隔: 0〜5 mmの数値を入力してください");
    else if(value===0)note("仮配線間隔: 無効");
    else if(!path.segments.length&&!path.vias.length)note("仮配線間隔: 未確認");
    else try{
      const report=inspectCommonRouteDraftClearance(current.document.project,current.report.preview,path,sketch.net,value);
      for(const f of report.findings)for(const id of [f.a,f.b])if(id.startsWith("draft-"))warning.add(id);
      note("仮配線間隔候補: "+report.totalFindings+" 件（層別）"+
        (!report.complete?"（一部未検査）":"")+
        (report.totalFindings>report.findings.length?"（先頭"+report.findings.length+"組を強調）":"")+" / 独立DRC未実行");
    }catch{note("仮配線間隔: 検査未完了 / 独立DRC未実行");}
    const attrs=id=>warning.has(id)?{"data-sketch-clearance":""}:{};
    for(const [i,s] of path.segments.entries())add("line",{x1:s.from.x,y1:-s.from.y,x2:s.to.x,y2:-s.to.y,
      stroke:warning.has("draft-segment:"+i)?"#ffb347":colors[s.layer],"stroke-width":s.width,"stroke-dasharray":".6 .3","stroke-linecap":"round","data-sketch-layer":s.layer,...attrs("draft-segment:"+i)});
    for(const [i,v] of path.vias.entries())add("circle",{cx:v.x,cy:-v.y,r:v.diameter/2,fill:"none",
      stroke:warning.has("draft-via:"+i)?"#ffb347":"#ffdc82","stroke-width":.15,...attrs("draft-via:"+i)});
    add("circle",{cx:sketch.start.x,cy:-sketch.start.y,r:.45,fill:"none",stroke:"white","stroke-width":.15});
    canvas.append(ghost);
  }
  const activeLayer=()=>routeDraftCopper(sketch).layer;
  function describeSketch(){
    sketchStatus("仮配線 "+sketch.net+" / "+activeLayer()+" / 中継点 "+sketch.waypoints.length+"（未確定・DRC未実行）");
  }
  $("sketch").onchange=()=>{
    cancelDrag();cancelSketch();
    if($("sketch").checked){
      $("drag").checked=false;$("route").value="";routeSelection();
      $("view").value="all";draw();
    }
    canvas.style.touchAction=$("sketch").checked||$("drag").checked?"none":"";
    canvas.style.cursor=$("sketch").checked?"crosshair":$("drag").checked?"grab":"";
  };
  $("sketch-back").onclick=()=>{
    if(!sketch)return;
    if(sketch.waypoints.length===0){cancelSketch();return;}
    sketch={...sketch,waypoints:sketch.waypoints.slice(0,-1)};
    $("sketch-via").checked=false;describeSketch();drawSketch();
  };
  $("sketch-cancel").onclick=cancelSketch;
  canvas.addEventListener("pointermove",e=>{
    if(!sketch||!$("sketch").checked||!e.isPrimary)return;
    try{const p=point(e);sketchCursor={x:snap(p.x),y:snap(p.y)};drawSketch();}
    catch{sketchCursor=null;drawSketch();}
  });
  canvas.addEventListener("pointerleave",()=>{if(sketch){sketchCursor=null;drawSketch();}});
  canvas.addEventListener("click",e=>{
    if(!$("sketch").checked||!current||e.button!==0)return;
    e.preventDefault();
    try{
      const target=e.target.closest("[data-side-pad]");
      const pin=target?{ref:target.getAttribute("data-side-ref"),pin:target.getAttribute("data-side-pin")}:null;
      if(pin){
        const p=current.report.preview.pads.find(a=>a.ref===pin.ref&&a.pin===pin.pin);
        if(!p)throw Error("対応ランドなし");
        const net=current.document.project.nets.find(n=>n.pins.some(a=>a.ref===pin.ref&&a.pin===pin.pin));
        if(!net)throw Error("論理ネット未接続のランド");
        if(!sketch){
          const width=$("width").valueAsNumber;
          if(!Number.isFinite(width)||width<.05||width>5||Number(width.toFixed(6))!==width)throw Error("配線幅が不正です");
          const startLayer=p.drill!==undefined?$("start-layer").value:p.layer;
          if(!layers.includes(startLayer))throw Error("開始銅箔層が不正です");
          sketch={from:pin,net:net.name,start:{x:p.x,y:p.y},startLayer,width,fourLayer:true,waypoints:[]};
          $("start-layer").value=startLayer;
          $("from").value=pinValue(pin);canvas.focus({preventScroll:true});
        }else{
          if($("sketch-via").checked)throw Error("ビア位置はランド以外の基板上を選択してください");
          if(net.name!==sketch.net)throw Error("異なるネットへの配線はできません");
          if(pin.ref===sketch.from.ref&&pin.pin===sketch.from.pin)throw Error("別の終点ランドを選択してください");
          if(p.drill===undefined&&p.layer!==activeLayer())throw Error("終点の面へビアで切り替えてください");
          const change={type:"add-route",from:sketch.from,to:pin,layer:sketch.startLayer,width:sketch.width,waypoints:sketch.waypoints};
          // Use exact pad coordinates even if the last hover was snapped elsewhere.
          if($("sketch-protect").checked){
            sketchCursor={x:p.x,y:p.y};
            drawSketch();
            requireCommonDraftClearance(current.document.project,current.report.preview,sketch,sketchCursor,$("clearance").valueAsNumber);
          }
          // The same atomic model admission used by numeric edits validates all geometry.
          edit(change);sketchStatus("配線を確定しました（独立DRC未実行）");return;
        }
      }else{
        if(!sketch)return;
        const p=point(e);
        const via=$("sketch-via").checked?{diameter:$("sketch-diameter").valueAsNumber,drill:$("sketch-drill").valueAsNumber,toLayer:$("sketch-layer").value}:undefined;
        sketch=appendRouteWaypoint({...current.document.project,schemaVersion:2},sketch,{x:p.x,y:-p.y},via);
        $("sketch-via").checked=false;
      }
      sketchCursor=null;describeSketch();drawSketch();
    }catch(e){sketchStatus("仮配線拒否: "+e.message);}
  });
  panel.addEventListener("keydown",e=>{if(e.key==="Escape"&&(drag||sketch)){e.preventDefault();cancelDrag();cancelSketch();}});
  panel.addEventListener("toggle",()=>{if(!panel.open){cancelDrag();cancelSketch();}});
  $("ref").onchange=()=>{cancelDrag();cancelSketch();placement()};
  $("route").onchange=()=>{cancelSketch();if($("route").value){$("sketch").checked=false;$("sketch").onchange();}routeSelection();};
  $("view").onchange=()=>{cancelDrag();cancelSketch();draw()};
  $("clearance").onchange=()=>{cancelDrag();cancelSketch();draw()};
  $("from").addEventListener("change",()=>{if($("from").value)$("start-layer").value=padLayer(selectedPin("from"));});
  for(const id of ["from","to","width","waypoints","start-layer"])$(id).addEventListener("change",cancelSketch);
  $("board-settings").onclick=()=>guard(()=>edit({type:"board-settings",name:$("project-name").value,
    width:$("board-width").valueAsNumber,height:$("board-height").valueAsNumber}));
  $("add-part").onclick=()=>guard(()=>edit({type:"add-component",lcsc:$("new-part").value,
    x:$("new-x").valueAsNumber,y:$("new-y").valueAsNumber,rotation:0,side:$("new-face").value}));
  $("remove-part").onclick=()=>guard(()=>edit({type:"remove-component",ref:$("ref").value}));
  $("net-connect").onclick=()=>guard(()=>edit({type:"connect-pins",from:selectedPin("net-from"),to:selectedPin("net-to")}));
  $("net-disconnect").onclick=()=>guard(()=>edit({type:"disconnect-schematic-pin",...selectedPin("net-from")}));
  $("net-name").onchange=()=>{$("net-new-name").value=$("net-name").value};
  $("net-rename").onclick=()=>guard(()=>edit({type:"rename-net",name:$("net-name").value,newName:$("net-new-name").value}));
  $("net-merge").onclick=()=>guard(()=>edit({type:"merge-net",name:$("net-name").value,target:$("net-target").value}));
  $("net-remove").onclick=()=>guard(()=>edit({type:"remove-net",name:$("net-name").value}));
  $("place").onclick=()=>guard(()=>edit({type:"place",view:"pcb",ref:$("ref").value,x:$("x").valueAsNumber,y:$("y").valueAsNumber,rotation:Number($("angle").value),side:$("face").value}));
  const geometry=from=>{
    if($("waypoints").value.length>64000)throw Error("中継点JSONが長すぎます");
    return {layer:requireCurrent().mixed?$("start-layer").value:padLayer(from),width:$("width").valueAsNumber,waypoints:JSON.parse($("waypoints").value)};
  };
  $("add").onclick=()=>guard(()=>{
    if(sketch)throw Error("先に仮配線を確定または取消してください");
    if($("route").value)throw Error("新規を選択してください");
    const from=selectedPin("from"),to=selectedPin("to");
    edit({type:"add-route",from,to,...geometry(from)});
  });
  $("update").onclick=()=>guard(()=>{
    const r=requireCurrent().document.project.routes.find(r=>r.id===$("route").value);
    if(!r)throw Error("配線を選択してください");
    edit({type:"update-route",id:r.id,...geometry(r.from)});
  });
  $("remove").onclick=()=>guard(()=>edit({type:"remove-route",id:$("route").value}));
  $("save").onclick=()=>guard(()=>download("DO_NOT_ORDER-common-side-aware.json",JSON.stringify(requireCurrent().document,null,2)));
  $("board").onclick=()=>guard(()=>{const b=requireCurrent().report.board;if(!b)throw Error("対応部品なし");download("DO_NOT_ORDER-common-side-aware.kicad_pcb",b)});
  async function readSideZip(response,hash,sha,valid){
      if(!valid()){await response.body?.cancel();return;}
      if(!response.ok||!response.headers.get("content-type")?.startsWith("application/zip")||
         response.headers.get("X-PCBWB-Source-SHA256")!==hash){
        await response.body?.cancel();throw Error("両面参考ZIP応答または入力照合が不正です (HTTP "+response.status+")");
      }
      const max=32*1024*1024,declared=response.headers.get("Content-Length");
      if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max)){
        await response.body?.cancel();throw Error("レスポンスサイズが不正です");
      }
      if(!response.body)throw Error("レスポンスがありません");
      const reader=response.body.getReader(),chunks=[];let size=0;
      try{
        for(;;){
          const {done,value}=await reader.read();
          if(!valid()){if(!done)await reader.cancel();return;}
          if(done)break;
          size+=value.byteLength;
          if(size>max){await reader.cancel();throw Error("レスポンスが大きすぎます");}
          chunks.push(value);
        }
      }finally{reader.releaseLock();}
      const bytes=new Uint8Array(size);let offset=0;
      for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
      if(size<4||bytes[0]!==80||bytes[1]!==75||bytes[2]!==3||bytes[3]!==4||
         response.headers.get("X-PCBWB-Bundle-SHA256")!==await sha(bytes))throw Error("参考ZIPのハッシュ照合に失敗しました");
      if(!valid())return;
      return bytes;
  }
  async function requestPlots(partsReview=false,zoned=false,silk=false){
    if(plotBusy||assemblyBusy||fillRequest)return;
    const before=current,token=epoch,baseSnapshot=catalog();
    const controller=new AbortController();
    const valid=()=>!controller.signal.aborted&&token===epoch&&current===before&&catalog()===baseSnapshot;
    plotRequest=controller;plotBusy=true;plotButtons();fillButtons();
    const deadline=setTimeout(()=>cancelPlots("取得不可: 製造ZIP取得の制限時間を超過しました"),360000);
    try{
      if(!(zoned?zonePlotReady(silk):plotReady()||singlePlotReady())||!baseSnapshot||!globalThis.crypto?.subtle)
        throw Error("配線済みの設計とHTTPSまたはlocalhostが必要です");
      const document=before.document,mixed=Boolean(before.mixed),localEvidence=hasLocalEvidence(document);
      const single=!zoned&&singlePlotReady(),singleZone=zoned&&!silk&&!partsReview&&singleZoneReady(),singleSilk=zoned&&silk&&singleSilkReady();
      if(partsReview&&zoned&&!silk)throw Error("シルク付き銅箔設計が必要です");
      if(partsReview&&!mixed)throw Error("混在4層の設計が必要です");
      if(mixed&&localEvidence)throw Error("混在4層の製造サービスは登録済み固定資料に限定しています");
      if(!window.confirm("同一オリジンの製造サービスへ現在の設計と固定資料を送信します。発注不可。"+(localEvidence?" 独自部品の資料・型番・実装適合性は未検証です。":"")+" 続行しますか？")){
        plotStatus("送信を取り消しました");return;
      }
      const source=new TextEncoder().encode(JSON.stringify(single?document:{document,localEvidence}));
      if(source.length>limit)throw Error("送信JSONは2 MB以下にしてください");
      const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
      const hash=await sha(source);
      if(!valid())return;
      const zonedParts=zoned&&silk&&partsReview,singleSilkParts=singleSilk&&zonedParts;
      if(zonedParts||assembly?.zonedSnapshot)clearAssembly();
      const endpoint=new URL(singleSilkParts?"/api/common-single-mount-four-layer-zoned-silk-parts-review":singleSilk?"/api/common-single-mount-four-layer-zoned-silk-plots":singleZone?"/api/common-single-mount-four-layer-zone-plots":single?(partsReview?"/api/common-single-mount-four-layer-parts":"/api/common-single-mount-four-layer-plots"):zonedParts?"/api/common-mixed-four-layer-zoned-silk-parts-review":zoned?(silk?"/api/common-mixed-four-layer-zoned-silk-plots":"/api/common-mixed-four-layer-zone-plots"):partsReview?"/api/common-mixed-four-layer-parts-review":mixed?"/api/common-mixed-four-layer-plots":"/api/common-side-model-plots",location.origin);
      const opts={cache:"no-store",redirect:"error",credentials:"same-origin",signal:controller.signal};
      plotStatus((single||singleZone||singleSilk?"単一実装4層":"両面")+"製造参考サービスを確認中…");
      const info=await readManufacturingCapability(endpoint,"zip",opts,valid,readServiceJson);
      if(!valid())return;
      if(info?.service!==(singleSilkParts?"pcbwb-common-single-mount-four-layer-zoned-silk-parts-review-v1":singleSilk?"pcbwb-common-single-mount-four-layer-zoned-silk-plots-v1":singleZone?"pcbwb-common-single-mount-four-layer-zone-plots-v1":single?(partsReview?"pcbwb-common-single-mount-four-layer-parts-v1":"pcbwb-common-single-mount-four-layer-plots-v1"):zonedParts?"pcbwb-common-mixed-four-layer-zoned-silk-parts-review-v1":zoned?(silk?"pcbwb-common-mixed-four-layer-zoned-silk-plots-v1":"pcbwb-common-mixed-four-layer-zone-plots-v1"):partsReview?"pcbwb-common-mixed-four-layer-parts-review-v1":mixed?"pcbwb-common-mixed-four-layer-plots-v1":"pcbwb-common-side-model-plots-v1")||info.orderReady!==false||
         info.copperLayers!==4||info.assemblyVerified!==false||
         (mixed?(info.gerberLayers!==(silk?11:9)||info.localEvidenceOptIn!==false):(info.modelGerberAudit!==true||info.localEvidenceOptIn!==true))||
         (single&&info.manifestFiles!==(partsReview?17:14))||
         (partsReview&&!single&&!zonedParts&&(info.partsReview!==true||info.manifestFiles!==18))||
         (zonedParts&&!singleSilkParts&&info.anchorReviewOnly!==true)||
         (zoned&&(info.manifestFiles!==(zonedParts?21:silk?18:16)||(silk&&info.silkQualified!==false))))
        throw Error("未対応の両面製造参考サービス");
      plotStatus("独立DRC・Gerber・ドリル・ネット照合中…");
      const response=await fetch(endpoint,{...opts,method:"POST",headers:{"Content-Type":"application/json"},body:source});
      const bytes=await readSideZip(response,hash,sha,valid);
      if(!bytes||!valid())return;
      const {hostedCommonSingleFourZonedSilkPartsSummary,hostedCommonSingleFourZonedSilkPlotSummary,hostedCommonSingleFourZonePlotSummary,hostedCommonSingleFourPartsSummary,hostedCommonSingleFourPlotSummary,hostedCommonSideModelPlotSummary,hostedCommonMixedFourPlotSummary,hostedCommonMixedFourZonePlotSummary,hostedCommonMixedFourZonedSilkPlotSummary,hostedCommonMixedFourZonedSilkPartsSummary}=await import("./browser-independent-review-project.js");
      const summary=await (singleSilkParts?hostedCommonSingleFourZonedSilkPartsSummary(bytes,source):singleSilk?hostedCommonSingleFourZonedSilkPlotSummary(bytes,source):singleZone?hostedCommonSingleFourZonePlotSummary(bytes,source):single?(partsReview?hostedCommonSingleFourPartsSummary(bytes,source):hostedCommonSingleFourPlotSummary(bytes,source)):zonedParts?hostedCommonMixedFourZonedSilkPartsSummary(bytes,source):zoned?(silk?hostedCommonMixedFourZonedSilkPlotSummary(bytes,source):hostedCommonMixedFourZonePlotSummary(bytes,source)):mixed?hostedCommonMixedFourPlotSummary(bytes,source,baseSnapshot,{partsReview}):hostedCommonSideModelPlotSummary(bytes,source));
      if(!valid())return;
      const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"})),a=window.document.createElement("a");
      a.href=url;a.download=singleSilkParts?"PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-SILK-PARTS-DO-NOT-ORDER.zip":singleSilk?"PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-SILK-DO-NOT-ORDER.zip":singleZone?"PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-DO-NOT-ORDER.zip":single?(partsReview?"PCBWB-COMMON-SINGLE-FOUR-LAYER-PARTS-DO-NOT-ORDER.zip":"PCBWB-COMMON-SINGLE-FOUR-LAYER-DO-NOT-ORDER.zip"):zonedParts?"PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-SILK-PARTS-DO-NOT-ORDER.zip":zoned?(silk?"PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-SILK-DO-NOT-ORDER.zip":"PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-DO-NOT-ORDER.zip"):partsReview?"PCBWB-COMMON-MIXED-FOUR-LAYER-PARTS-DO-NOT-ORDER.zip":mixed?"PCBWB-COMMON-MIXED-FOUR-LAYER-DO-NOT-ORDER.zip":"PCBWB-COMMON-SIDE-MODEL-DO-NOT-ORDER.zip";
      window.document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      if(singleSilkParts){
        plotStatus("銅箔・両面シルク・部品表付き単一実装4層参考ZIP取得（発注不可）・Gerber 11 層・参考部品 "+summary.partsCount+" 件（実装中心・角度未検証）");
      }else if(zonedParts){
        const bundleSha256=await sha(bytes);
        if(!valid())return;
        showAssembly(summary.correctionTemplate,before,token,baseSnapshot,false);
        assembly.zonedSnapshot={bundleSha256,snapshot:summary.correctionSnapshot};
        assemblyStatus(summary.partCount+" 部品の補正根拠を入力してください（取得したZIPに限定・発注不可）");
        plotStatus("銅箔・両面シルク・部品表付き混在4層参考ZIP取得（発注不可）・Gerber 11 層・参考部品 "+summary.partCount+" 件（実装中心・角度未検証）");
      }
      else if(silk)plotStatus("銅箔・両面シルク付き"+(singleSilk?"単一実装":"混在")+"4層参考ZIP取得（発注不可）・Gerber 11 層・BOM/CPL未対応");
      else if(zoned)plotStatus("銅箔付き"+(singleZone?"単一実装":"混在")+"4層参考ZIP取得（発注不可）・Gerber 9 層・ゾーン "+summary.zoneCount+" 件・警告 "+summary.findings+" 件・シルク/BOM/CPL未対応");
      else plotStatus((single?"単一実装方式4層":mixed?"混在4層":"両面")+"参考ZIP取得（発注不可）・Gerber "+summary.layers+" 層・警告 "+summary.findings+" 件"+(partsReview?"・参考部品 "+summary.partsCount+" 件（実装中心・角度未検証）":"")+"・正式BOM/CPL未対応");
    }catch(e){if(valid())plotStatus("取得不可: "+e.message)}
    finally{clearTimeout(deadline);plotRequest=null;plotBusy=false;plotButtons();fillButtons();}
  }
  $("zone-plots").onclick=()=>requestPlots(false,true);
  $("zoned-silk-plots").onclick=()=>requestPlots(false,true,true);
  $("zoned-silk-parts").onclick=()=>requestPlots(true,true,true);
  $("plots").onclick=()=>requestPlots();
  $("parts-plots").onclick=()=>requestPlots(true);
  $("auto-review").onclick=()=>{
    const mode=autoPlotMode();
    if(!mode||plotBusy||assemblyBusy||fillRequest)return;
    // Delegate rather than bypass the explicit scope-specific request checks.
    $(mode).click();
  };
  const assemblyKeys=["offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"];
  const assemblyLabels=["中心X mm","中心Y mm","角度補正 °","中心位置の根拠","角度の根拠"];
  function showAssembly(t,before,token,baseSnapshot,localEvidence){
    const host=$("assembly-fields");host.replaceChildren();
    const rows=[];
    for(const row of t.placements){
      const group=document.createElement("fieldset"),legend=document.createElement("legend");
      legend.textContent=[row.ref,row.side,row.lcsc,row.manufacturerPart,row.package].join(" / ");
      group.append(legend);
      const inputs=assemblyKeys.map((key,i)=>{
        const label=document.createElement("label"),input=document.createElement("input");
        label.textContent=assemblyLabels[i]+" ";
        input.dataset.correction=key;input.required=true;
        if(i<3){input.type="number";input.step="any";input.min=i===2?"-360":"-100";input.max=i===2?"360":"100";}
        else{input.type="text";input.maxLength=500;}
        label.append(input);group.append(label);return input;
      });
      host.append(group);rows.push({ref:row.ref,inputs});
    }
    assembly={template:t,before,token,baseSnapshot,localEvidence,rows};
    plotButtons();
  }
  function collectAssembly(a){
    const t=structuredClone(a.template);
    for(let j=0;j<t.placements.length;j++){
      const row=t.placements[j],inputs=a.rows[j].inputs;
      if(row.ref!==a.rows[j].ref)throw Error("部品識別が一致しません");
      for(let i=0;i<inputs.length;i++){
        const input=inputs[i],value=i<3?input.valueAsNumber:input.value.trim();
        if(i<3?(!Number.isFinite(value)||Math.abs(value)>(i===2?360:100)):(!value||[...value].length>500))throw Error(row.ref+" の補正値・根拠を全て入力してください");
        row[assemblyKeys[i]]=value;
      }
    }
    return t;
  }
  async function requestZonedCorrection(combined=false){
    if(plotBusy||assemblyBusy||fillRequest)return;
    const before=current,token=epoch,baseSnapshot=catalog(),previous=assembly;
    const controller=new AbortController();
    const valid=()=>!controller.signal.aborted&&token===epoch&&current===before&&catalog()===baseSnapshot;
    assemblyRequest=controller;assemblyBusy=true;plotButtons();fillButtons();
    const deadline=setTimeout(()=>cancelAssembly("取得不可: 実装参考ZIP取得の制限時間を超過しました"),360000);
    try{
      if(!zonePlotReady(true)||!globalThis.crypto?.subtle||!previous?.zonedSnapshot||
         previous.before!==before||previous.token!==token||previous.baseSnapshot!==baseSnapshot){
        clearAssembly();throw Error("現在の設計で部品表付き参考ZIPを再取得してください");
      }
      const corrections=collectAssembly(previous);
      if(!window.confirm("同一オリジンの製造サービスに補正根拠を送信します。発注不可。続行しますか？")){
        assemblyStatus("送信を取り消しました");return;
      }
      const source=new TextEncoder().encode(JSON.stringify({bundleSha256:previous.zonedSnapshot.bundleSha256,corrections}));
      if(source.length>limit)throw Error("送信JSONは2 MB以下にしてください");
      const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
      const hash=await sha(source);
      if(!valid())return;
      const endpoint=new URL(combined?"/api/common-mixed-four-layer-zoned-combined-review":"/api/common-mixed-four-layer-zoned-silk-correction",location.origin);
      const opts={cache:"no-store",redirect:"error",credentials:"same-origin",signal:controller.signal};
      const info=await readManufacturingCapability(endpoint,"zip",opts,valid,readServiceJson);
      if(!valid())return;
      if(info?.service!==(combined?"pcbwb-common-mixed-four-layer-zoned-combined-review-v1":"pcbwb-common-mixed-four-layer-zoned-silk-correction-v1")||
         info.orderReady!==false||info.assemblyVerified!==false||info.mixedSides!==true||
         info.requiresLatestPartsSnapshot!==true||info.snapshotTtlSeconds!==3600)
        throw Error("未対応の混在シルク実装参考サービス");
      assemblyStatus("取得済み設計の配置・補正情報を照合中…");
      const response=await fetch(endpoint,{...opts,method:"POST",headers:{"Content-Type":"application/json"},body:source});
      const bytes=await readSideZip(response,hash,sha,valid);
      if(!bytes||!valid())return;
      const {hostedCommonMixedZonedSilkCorrectionSummary,hostedCommonMixedZonedCombinedSummary}=await import("./browser-independent-review-project.js");
      const result=await (combined?hostedCommonMixedZonedCombinedSummary(bytes,source,previous.zonedSnapshot):hostedCommonMixedZonedSilkCorrectionSummary(bytes,corrections,previous.zonedSnapshot.snapshot));
      if(!valid())return;
      const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"})),a=document.createElement("a");
      a.href=url;a.download=combined?"PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-COMBINED-DO-NOT-ORDER.zip":"PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-SILK-JLCPCB-TABLES-DO-NOT-ORDER.zip";
      document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      assemblyStatus(result.count+(combined?" 部品・Gerber・ドリルの統合参考ZIP取得（発注不可）":" 部品の補正済みBOM/CPL参考ZIP取得（発注不可）"));
    }catch(e){if(valid())assemblyStatus("取得不可: "+e.message+"（必要に応じて部品表付き参考ZIPを再取得）");}
    finally{clearTimeout(deadline);assemblyRequest=null;assemblyBusy=false;plotButtons();fillButtons();}
  }
  $("zoned-silk-correction").onclick=()=>requestZonedCorrection(false);
  $("zoned-combined").onclick=()=>requestZonedCorrection(true);
  async function requestAssembly(submit,combined=false){
    if(plotBusy||assemblyBusy||fillRequest)return;
    const before=current,token=epoch,baseSnapshot=catalog(),previous=assembly;
    const controller=new AbortController();
    const valid=()=>!controller.signal.aborted&&token===epoch&&current===before&&catalog()===baseSnapshot;
    assemblyRequest=controller;assemblyBusy=true;plotButtons();
    const deadline=setTimeout(()=>cancelAssembly("取得不可: 実装参考ZIP取得の制限時間を超過しました"),360000);
    try{
      const silk=singleSilkReady(),zoned=singleZoneReady()||silk,single=singlePlotReady()||zoned;
      if(!(ready()||single)||!globalThis.crypto?.subtle)throw Error("配線済みの設計とHTTPSまたはlocalhostが必要です");
      const document=before.document,localEvidence=hasLocalEvidence(document),mixed=Boolean(before.mixed)&&!single;
      if(single&&localEvidence)throw Error("単一実装4層は固定資料のみ対応します");
      if(mixed&&(localEvidence||(submit&&!combined)))throw Error("混在4層は固定資料・統合参考ZIPのみ対応します");
      if(submit&&(!previous||previous.before!==before||previous.token!==token||
         previous.baseSnapshot!==baseSnapshot||previous.localEvidence!==localEvidence||Boolean(previous.singleFour)!==single||Boolean(previous.singleZoned)!==zoned||Boolean(previous.singleSilk)!==silk)){
        clearAssembly();throw Error("設計または資料が変更されました。補正入力を再取得してください");
      }
      const corrections=submit?collectAssembly(previous):null;
      if(!window.confirm("同一オリジンの製造サービスへ設計・固定資料"+(submit?"・入力した補正根拠":"")+"を送信します。発注不可。"+(localEvidence?" 独自部品の資料・型番・実装適合性は未検証です。":"")+" 続行しますか？")){
        assemblyStatus("送信を取り消しました");return;
      }
      if(!submit)clearAssembly();
      const source=new TextEncoder().encode(JSON.stringify(single?(silk?{document,corrections,zoned:true,silk:true}:zoned?{document,corrections,zoned:true}:{document,corrections}):{document,localEvidence,corrections}));
      if(source.length>limit)throw Error("送信JSONは2 MB以下にしてください");
      const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",v)),x=>x.toString(16).padStart(2,"0")).join("");
      const hash=await sha(source);
      if(!valid())return;
      const endpoint=new URL(single?(combined?"/api/common-single-mount-four-layer-combined-review":"/api/common-single-mount-four-layer-correction"):mixed?"/api/common-mixed-four-layer-assembly-preview":combined?"/api/common-side-combined-review":"/api/common-side-assembly-preview",location.origin);
      const opts={cache:"no-store",redirect:"error",credentials:"same-origin",signal:controller.signal};
      assemblyStatus("実装参考サービスを確認中…");
      const info=await readManufacturingCapability(endpoint,"zip",opts,valid,readServiceJson);
      if(!valid())return;
      if(info?.service!==(single?(combined?"pcbwb-common-single-mount-four-layer-combined-review-v1":"pcbwb-common-single-mount-four-layer-correction-v1"):mixed?"pcbwb-common-mixed-four-layer-assembly-preview-v1":combined?"pcbwb-common-side-combined-review-v1":"pcbwb-common-side-assembly-preview-v1")||info.orderReady!==false||
         info.assemblyVerified!==false||info.copperLayers!==4||info.localEvidenceOptIn!==(!mixed&&!single)||
         (single?(info.freshReviewRequired!==true||info.correctionsRequired!==true):info.templateRequired!==true)||
         (mixed&&info.combinedFabrication!==true))
        throw Error("未対応の両面実装参考サービス");
      assemblyStatus("独立DRC・部品配置・実装情報を照合中…");
      const response=await fetch(endpoint,{...opts,method:"POST",headers:{"Content-Type":"application/json"},body:source});
      const bytes=await readSideZip(response,hash,sha,valid);
      if(!bytes||!valid())return;
      const {hostedCommonSingleFourZonedSilkCombinedSummary,hostedCommonSingleFourZonedSilkCorrectionSummary,hostedCommonSingleFourZonedCombinedSummary,hostedCommonSingleFourZonedCorrectionSummary,hostedCommonSingleFourCombinedSummary,hostedCommonSingleFourCorrectionSummary,hostedCommonSideAssemblySummary,hostedCommonSideCombinedSummary,hostedCommonMixedFourAssemblySummary}=await import("./browser-independent-review-project.js");
      const result=await (single?(silk?(combined?hostedCommonSingleFourZonedSilkCombinedSummary:hostedCommonSingleFourZonedSilkCorrectionSummary):zoned?(combined?hostedCommonSingleFourZonedCombinedSummary:hostedCommonSingleFourZonedCorrectionSummary):(combined?hostedCommonSingleFourCombinedSummary:hostedCommonSingleFourCorrectionSummary))(bytes,source):mixed?hostedCommonMixedFourAssemblySummary(bytes,source,baseSnapshot):(combined?hostedCommonSideCombinedSummary:hostedCommonSideAssemblySummary)(bytes,source));
      if(!valid())return;
      if(!submit){
        showAssembly(result.template,before,token,baseSnapshot,localEvidence);
        assembly.singleFour=single;assembly.singleZoned=zoned;assembly.singleSilk=silk;plotButtons();
        assemblyStatus(result.count+" 部品の補正根拠を入力してください（未検証・発注不可）");
      }else{
        const url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"})),a=window.document.createElement("a");
        a.href=url;a.download=single?(silk?(combined?"PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-SILK-COMBINED-DO-NOT-ORDER.zip":"PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-SILK-JLCPCB-TABLES-DO-NOT-ORDER.zip"):zoned?(combined?"PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-COMBINED-DO-NOT-ORDER.zip":"PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-JLCPCB-TABLES-DO-NOT-ORDER.zip"):(combined?"PCBWB-COMMON-SINGLE-FOUR-LAYER-COMBINED-DO-NOT-ORDER.zip":"PCBWB-COMMON-SINGLE-FOUR-LAYER-JLCPCB-TABLES-DO-NOT-ORDER.zip")):mixed?"PCBWB-COMMON-MIXED-FOUR-LAYER-ASSEMBLY-DO-NOT-ORDER.zip":combined?"PCBWB-COMMON-SIDE-COMBINED-DO-NOT-ORDER.zip":"PCBWB-COMMON-SIDE-ASSEMBLY-DO-NOT-ORDER.zip";
        window.document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
        assemblyStatus(combined?result.count+" 部品・Gerber "+result.layers+" 層の統合参考ZIP取得（発注不可）":result.count+" 部品のBOM/CPL参考ZIP取得（発注不可）");
      }
    }catch(e){if(valid())assemblyStatus("取得不可: "+e.message)}
    finally{clearTimeout(deadline);assemblyRequest=null;assemblyBusy=false;plotButtons();}
  }
  $("assembly-template").onclick=()=>requestAssembly(false);
  $("assembly-submit").onclick=()=>requestAssembly(true);
  $("assembly-combined").onclick=()=>requestAssembly(true,true);

}
