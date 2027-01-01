"use client";

// メニューの「乗り方」の窓（2026-12-26 作者「かんたんな絵付きの乗り方説明があったほうがよい」）。開いた直後の案内は
// 選ぶと消えるので、あとから見直せる所をここに置く。自動では開かない。
// 上は、乗る順の4つを短い文で。弁の区切りとセルフラップは、いちばん下（2026-12-26 作者「最初はライトな記載で乗り方のフローで」）。
// 把手の図は、起動直後の案内と同じ物（CabInstruments.tsx の把手に LeverGuide.tsx の矢印と数字）を、触れない絵として出す。
// 別に描くと、案内と見た目がずれる（2026-12-26 作者「起動時に出てくる図をヘルプにも。図にはコンシステンシーを」）。
import type { ReactNode } from "react";
import { BrakeValve, MasterController } from "./CabInstruments.tsx";
import { dataUrl } from "./dataUrl.ts";
import { DoorStepPicture } from "./DoorStepFigure.tsx";
import { HudIcon } from "./HudIcon.tsx";
import { useLocale, useTr } from "./locale.ts";
import { SwipeHint } from "./TouchHint.tsx";
import { TapRangeFigure } from "./YearTapFigure.tsx";
import { CAMERA_MODE_ICONS, CAMERA_MODE_LABELS, RIDER_VIEWS, type RiderView } from "./viewNames.ts";

const idle = () => {};

/** 視点ごとの一言。 */
const VIEW_NOTES: Readonly<Record<RiderView, readonly [ja: string, en: string]>> = {
  cab: ["前を見て運転する", "Look ahead and drive"],
  passenger: ["車内を歩いて席に座る", "Walk about, take a seat"],
  follow: ["電車を外から追いかける", "Follow the tram from outside"],
  map: ["空から街を見おろす", "Look down on the town"],
  fixed: ["好きな所から電車を見る", "Watch the tram go by from any spot"],
  sights: ["おすすめの場所から見る", "See it from the best spots"],
};

/** 切の位置のマスコンに、回す向きと段。 */
function ThrottleFigure() {
  const tr = useTr();
  return (
    <MasterController
      power={0} onSelect={idle} guide="idle" reverser={1} onReverser={() => null}
      figure={tr("マスコンを真上から見た図。時計回りに1から4まで回す", "The throttle from above: turn it clockwise, 1 to 4")}
    />
  );
}

/** 切の位置のブレーキに、回す向きと段。 */
function BrakeFigure() {
  const tr = useTr();
  return (
    <BrakeValve
      command={0} emergency={false} onCommand={idle} onEmergency={idle} guide="idle"
      figure={tr("ブレーキを真上から見た図。反時計回りに、1・2・3、いちばん強い所、離れた所に非常", "The brake from above: counter-clockwise, 1 to 3, full, and the emergency stop further round")}
    />
  );
}

export function HowToRide({ years, onPractice, onClose }: { years: readonly string[]; onPractice: () => void; onClose: () => void }) {
  const tr = useTr();
  const locale = useLocale();
  const steps: { title: string; picture: ReactNode; body: string; lever?: boolean; under?: ReactNode }[] = [
    { title: tr("進む", "Go"), lever: true, picture: <ThrottleFigure />, body: tr("左のマスコンを矢印の方へ回すほど速く進む。▲\u00a0も同じ。", "Turn the throttle on the left along the arrow: turn more, go faster. ▲ does the same.") },
    { title: tr("止まる", "Stop"), lever: true, picture: <BrakeFigure />, body: tr("右のブレーキを矢印の方へ回すほど強く止まる。▼\u00a0も同じ。マスコンが入っていれば先に戻る。", "Turn the brake on the right along the arrow: turn more, stop harder. ▼ does the same, once it has eased the throttle off.") },
    {
      title: tr("停留場で扉を開ける", "Open the doors at a stop"),
      picture: <span className="how-to-chip"><HudIcon name="door-open" size={22} /></span>,
      body: tr("左下の扉のボタンを押す。閉めたらまた進む。", "Press the door button at the lower left. Close them, and off you go again."),
      // 渋谷だけはホームが高いので、ステップは出ない。
      under: <figure className="how-to-step">
        <DoorStepPicture />
        <figcaption>{tr("道の上の停留場では、裾の板が倒れてステップになる。", "At stops on the street, a panel in the skirt folds down into a step.")}</figcaption>
      </figure>,
    },
    {
      title: tr("年代を選べる", "Choose the year"),
      picture: <span className="how-to-years">{years.map((year) => <b key={year}>{year}</b>)}</span>,
      body: tr("走っている街をその場で入れ替えられる。", "Swap the city around you, right where you are."),
      // 触る端末だけ：景色のタップと、その効く所。
      under: <figure className="how-to-tap">
        <TapRangeFigure />
        <figcaption><b>{tr("景色をタップしても入れ替わる", "Or just tap the scenery")}</b>{tr("黄色の所ならどこでもよい。もう一度タップすると戻る。", "Anywhere in the yellow area. Tap again to go back.")}</figcaption>
      </figure>,
    },
  ];
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="sources-modal how-to" role="dialog" aria-modal="true" aria-labelledby="how-to-title">
        <button className="modal-close" onClick={onClose} aria-label={tr("乗り方の窓を閉じる", "Close how to ride")}>×</button>
        <h2 id="how-to-title">{tr("乗り方", "How to ride")}</h2>
        <button type="button" className="how-to-practice" onClick={onPractice}>{tr("操作ガイドを始める", "Ride with a guide")}</button>
        <ol className="how-to-steps">
          {steps.map((step) => (
            <li key={step.title} className={step.lever ? "with-lever" : undefined}>
              <div><h3>{step.title}</h3><p>{step.body}</p></div>
              <div className="how-to-picture">{step.picture}</div>
              {step.under}
            </li>
          ))}
        </ol>
        <h3>{tr("視点を選ぶ", "Choose a view")}</h3>
        <div className="how-to-views">
          <p>{tr("上の ", "Pick one with the ")}<span className="how-to-view-button"><HudIcon name={CAMERA_MODE_ICONS.follow} size={20} />▾</span>{tr(" から選ぶ。走りながらでも替えられる。", " button at the top, even while you are moving.")}</p>
          <ul>
            {RIDER_VIEWS.map((view) => (
              <li key={view}>
                <img src={dataUrl(`/tamaden-1969/how-to/${view}.jpg`)} width={480} height={320} alt="" />
                <b><span className="how-to-chip"><HudIcon name={CAMERA_MODE_ICONS[view]} size={18} /></span>{CAMERA_MODE_LABELS[locale][view]}</b>
                <span>{tr(...VIEW_NOTES[view])}</span>
              </li>
            ))}
          </ul>
          <SwipeHint />
        </div>
        <h3>{tr("困ったとき", "If you get stuck")}</h3>
        <dl className="how-to-help">
          <div><dt>{tr("進まない", "It does not move")}</dt><dd>{tr("扉を閉める。▲ はブレーキを1段ずつ緩めてから進む。", "Close the doors. ▲ first eases the brake one notch at a time, then goes.")}</dd></div>
          <div><dt>{tr("行き過ぎた", "You overshot the stop")}</dt><dd>{tr("上の「5秒戻す」を押すか、止まって左のレバーを後ろへ倒す。", "Press “Rewind 5 seconds” at the top, or stop and pull the left lever back.")}</dd></div>
          <div><dt>{tr("向きが分からない", "You lost your bearings")}</dt><dd>{tr("同じ視点をもう一度選ぶ。", "Choose the same view again.")}</dd></div>
          <div className="how-to-keys"><dt>{tr("キーで動かす", "Use the keyboard")}</dt><dd>{tr("キーボードの ", "Press ")}<kbd>?</kbd>{tr(" キーでキーの一覧が出る。", " to see the key list.")}</dd></div>
        </dl>
        <h3>{tr("ブレーキのくわしい話", "More about the brake")}</h3>
        <div className="how-to-brake">
          <BrakeFigure />
          <div>
            <ul className="how-to-key">
              <li><b>1</b><b>2</b><b>3</b><span>{tr("発電ブレーキ", "Dynamic brake")}</span></li>
              <li><b className="strong">{tr("強", "Max")}</b><span>{tr("3 の先から空気ブレーキも加わる", "Beyond 3, the air brake joins in")}</span></li>
              <li><b className="emergency">{tr("非常", "E-stop")}</b><span>{tr("急いで止まるとき", "For stopping in a hurry")}</span></li>
            </ul>
            <p>{tr("回すほど強く効き、手を止めた角度の強さがそのまま続く（セルフラップ式）。弱めるときは矢印と逆へ戻す。", "The further you turn, the harder it brakes, and it holds at the angle where you stop (a “self-lapping” valve). Turn back against the arrow to ease it.")}</p>
            <p>{tr("▲\u00a0と\u00a0▼\u00a0のボタンでも1段ずつ動かせる。", "The ▲ and ▼ buttons move it one notch at a time.")}</p>
          </div>
        </div>
      </section>
    </div>
  );
}
