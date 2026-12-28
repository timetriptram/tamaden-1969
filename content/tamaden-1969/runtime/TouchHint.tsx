"use client";

// 指の絵。「ここを触って、こう動かす」を見せる所は、どこも同じ指を使う（2026-12-26 作者「なぞる所は指とか入れて」
// 「コンシステンシーがほしい」）：把手の手本（LeverGuide.tsx）、練習（Practice.tsx）、視点に初めて入ったとき
// （ViewTips.tsx）、「乗り方」の窓（HowToRide.tsx）。
import { useTr } from "./locale.ts";

/** 指先を原点に置いた手と、触れている所の輪。 */
export function TouchFinger() {
  return (
    <g className="touch-finger">
      <circle r="25" />
      <path d="M-9 6 A9 9 0 0 1 9 6 V32 A7.5 7.5 0 0 1 24 33 V36 A7.5 7.5 0 0 1 38 37 V41 A6.5 6.5 0 0 1 50 44 V60 C50 77 39 88 22 88 H14 C3 88 -4 83 -10 74 L-26 51 C-30 43 -20 36 -14 42 L-9 47 Z" />
      <path className="touch-finger-lines" d="M9 32 V46 M24 36 V48 M38 41 V50" />
    </g>
  );
}

/** 左右の矢印の上を、指が行き来する。 */
export function SwipeArrow() {
  return (
    <svg className="swipe-arrow" viewBox="-130 -34 260 126" aria-hidden="true">
      <path className="swipe-hint-arrow" d="M-122 0 L-92 -24 V-9 H92 V-24 L122 0 L92 24 V9 H-92 V24 Z" />
      <g className="swipe-hint-move"><TouchFinger /></g>
    </svg>
  );
}

/** なぞる絵と、2本の指を開いたり閉じたりする絵を、交互に出す（2026-12-28 作者「ここにピンチも図示して」）。寄り引きがホイールの端末では、なぞる絵だけ。 */
export function LookArrows() {
  return (
    <>
      <span className="look-arrow look-arrow-swipe"><SwipeArrow /></span>
      <span className="look-arrow look-arrow-pinch for-touch">
        <svg className="swipe-arrow" viewBox="-130 -34 260 126" aria-hidden="true">
          <path className="swipe-hint-arrow" d="M-122 0 L-92 -24 V-9 H-26 V9 H-92 V24 Z M122 0 L92 -24 V-9 H26 V9 H92 V24 Z" />
          <g className="pinch-hint-left"><g transform="scale(-1 1)"><TouchFinger /></g></g>
          <g className="pinch-hint-right"><TouchFinger /></g>
        </svg>
      </span>
    </>
  );
}

/** 画面をなぞると見回せる。 */
export function SwipeHint({ detail }: {
  /** 2行目。省くと寄り引き。 */
  detail?: { touch: string; mouse: string };
}) {
  const tr = useTr();
  const second = detail ?? { touch: tr("2本の指で寄ったり引いたり", "Two fingers to zoom"), mouse: tr("ホイールで寄ったり引いたり", "Wheel to zoom") };
  return (
    <div className="swipe-hint">
      <SwipeArrow />
      <p className="start-tip">
        <span className="for-touch">{tr("画面をなぞって見回す", "Swipe to look around")}<small>{second.touch}</small></span>
        <span className="for-mouse">{tr("画面をドラッグして見回す", "Drag to look around")}<small>{second.mouse}</small></span>
      </p>
    </div>
  );
}
