import type { CameraMode } from "./cameraControls";
import { useTr } from "./locale.ts";

// キーの一覧（2026-12-03 作者）。? で開き、? か Esc か × で閉じる。
// 割り当ての考え方：数字の段は「何をどう見るか」（年代・透過・視点・焦点距離）、文字は運転と動き。
// 主は US 配列、JIS は補足（焦点距離を長くするのは ^ でも効く）。

/** 4〜8 のキーと C の順送りの視点。一覧と同じ順。定点はキーを持たない（視点の値を選んでから入る）。 */
export const KEY_CAMERA_ORDER: readonly CameraMode[] = ["cab", "passenger", "follow", "map", "sights"];

/** 題と説明は [日本語, 英語]。 */
const GROUPS: { title: [string, string]; rows: [string[], string, string][] }[] = [
  {
    title: ["運転", "Driving"],
    rows: [
      [["↑"], "1段上げる（ブレーキを緩めてから力行）", "One notch up (release the brake, then power)"],
      [["↓"], "1段下げる（力行を下げてから電制・空気）", "One notch down (cut power, then dynamic and air brake)"],
      [["Space"], "非常ブレーキ", "Emergency brake"],
      [["P", "Esc"], "一時停止・再開", "Pause / resume"],
      [["Z"], "5 秒戻す", "Rewind 5 seconds"],
      [["R"], "行き先を反対に", "Reverse the destination"],
      [["O"], "扉を開ける・閉める", "Open / close the doors"],
      [[",", "."], "早送りを下げる・上げる", "Fast forward down / up"],
    ],
  },
  {
    title: ["見え方", "Viewing"],
    rows: [
      [["1", "2"], "1969年・2025年", "1969 / 2025"],
      [["3"], "透過ビューの入・切", "Overlay on / off"],
      [["4"], "運転台", "Driver’s seat"],
      [["5"], "客席", "Passenger"],
      [["6"], "追尾", "Chase"],
      [["7"], "俯瞰", "Bird’s eye"],
      [["8"], "見どころ", "Sights"],
      [["C"], "視点を順に", "Next view"],
      [["−", "="], "焦点距離を短く・長く（JIS は ^ でも長く）", "Focal length shorter / longer (^ also lengthens on JIS keyboards)"],
      [["0"], "焦点距離を元に戻す", "Reset the focal length"],
      [["G"], "色の見え方", "Colour look"],
    ],
  },
  {
    title: ["動く", "Moving"],
    rows: [
      [["W", "S"], "客席・定点で前・後ろへ", "Passenger / fixed view: forward / back"],
      [["A", "D"], "客席・定点で左・右へ回る", "Passenger / fixed view: turn left / right"],
      [["E"], "客席で座る・立つ", "Passenger: sit / stand"],
      [["H"], "俯瞰で電車へ戻る", "Bird’s eye: back to the tram"],
      [["←", "→"], "見どころで前・次の構図へ", "Sights: previous / next shot"],
    ],
  },
  {
    title: ["その他", "Other"],
    rows: [
      [["F"], "全画面", "Full screen"],
      [["?"], "この一覧", "This list"],
    ],
  },
];

export function KeyList({ onClose }: { onClose: () => void }) {
  const tr = useTr();
  return (
    <div className="key-list" role="dialog" aria-label={tr("キーの一覧", "Keys")}>
      <header>
        <b>{tr("キーの一覧", "Keys")}</b>
        <button type="button" onClick={onClose} aria-label={tr("キーの一覧を閉じる", "Close the key list")}>×</button>
      </header>
      <div className="key-list-groups">
        {GROUPS.map((group) => (
          <section key={group.title[0]}>
            <h3>{tr(...group.title)}</h3>
            <dl>
              {group.rows.map(([keys, label, labelEn]) => (
                <div key={label}>
                  <dt>{keys.map((key) => <kbd key={key}>{key}</kbd>)}</dt>
                  <dd>{tr(label, labelEn)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}
