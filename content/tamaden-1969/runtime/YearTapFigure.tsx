"use client";

// タップして年代が替わる範囲を、絵で見せる（2027-01-02 作者「ボタンの有効範囲はグラフィカルに」）。ガイドでは実際の画面に、四角を1つだけ置く（同じ日
// 作者。効く形をそのまま塗ると、札や部品のまわりで線が二重になり、凸凹して分かりにくい）。札が消えたあとに効く所も入れて、札の裏まで大まかに覆う。
// 「乗り方」では小さな画面の絵に置く。どちらも同じ黄の点線と、同じ指の絵（TouchHint.tsx）。
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTr } from "./locale.ts";
import { TouchFinger } from "./TouchHint.tsx";
import { boxesOnScreen, consoleBoxes, LINES, partHoles, READ_ONLY, routeMenuOpen, touchFirst } from "./useYearTap.ts";
import { areaFits, overlaps, shownArea, widestScenery, type Box } from "./yearTap.ts";

/** 札と部品の場所を見直す間 [ms]。 */
const TRACK_MS = 200;

/** タップの効く範囲として見せる四角と、その上に載って四角を隠す部品（行き先の札など）、札と出典の掛からない、指の絵を置く所。 */
export interface TapRegion { area: Box; over: Box[]; finger: Box }

/** 今の画面で見せる範囲。`wanted` でないとき・指で触る端末でないとき・行き先の一覧が開いているとき・指の絵を置けないほど狭いときは null。 */
export function useTapRegion(wanted: boolean): TapRegion | null {
  const [region, setRegion] = useState<TapRegion | null>(null);
  useLayoutEffect(() => {
    if (!wanted || !touchFirst()) return;
    const measure = () => {
      const [width, height, parts] = [window.innerWidth, window.innerHeight, partHoles()];
      // 札は、ふわっと出てくる途中で透けていても数える。
      const card = document.querySelector(".practice-card")?.getBoundingClientRect();
      const area = routeMenuOpen() || !card ? null : shownArea(width, height, parts, boxesOnScreen(LINES), card);
      const finger = widestScenery(width, height, [...parts, ...boxesOnScreen(READ_ONLY)]);
      setRegion((now) => {
        if (!area || !card || !areaFits(finger, now !== null)) return null;
        const next = { area, over: consoleBoxes().filter((box) => overlaps(box, area)).map(({ left, top, right, bottom }) => ({ left, top, right, bottom })), finger };
        return JSON.stringify(now) === JSON.stringify(next) ? now : next;
      });
    };
    measure();
    const timer = window.setInterval(measure, TRACK_MS);
    return () => { window.clearInterval(timer); setRegion(null); };
  }, [wanted]);
  return wanted ? region : null;
}

/** その四角を黄で塗って点線でふちどり、空いた所の真ん中で指が押す。触る端末だけ。字と部品と札の下、景色のすぐ上に敷く。 */
export function TapArea({ region: { area, over, finger } }: { region: TapRegion }) {
  const stage = document.querySelector(".sim-stage");
  if (!stage) return null;
  const [width, height] = [area.right - area.left, area.bottom - area.top];
  return createPortal(
    <div className="tap-area for-touch" aria-hidden="true">
      <svg className="tap-area-shape" style={{ left: area.left, top: area.top, width, height }} viewBox={`0 0 ${width} ${height}`}>
        <mask id="tap-area-mask" maskUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}>
          <rect width={width} height={height} fill="#fff" />
          {over.map((box) => <rect key={`${box.left},${box.top}`} x={box.left - area.left} y={box.top - area.top} width={box.right - box.left} height={box.bottom - box.top} rx={4} fill="#000" />)}
        </mask>
        <g mask="url(#tap-area-mask)"><rect className="tap-area-box" x={1.5} y={1.5} width={width - 3} height={height - 3} rx={9} /></g>
      </svg>
      <svg className="tap-area-finger" style={{ left: (finger.left + finger.right) / 2, top: (finger.top + finger.bottom) / 2 }} viewBox="-40 -34 100 126"><g className="tap-hint-move"><TouchFinger /></g></svg>
    </div>,
    stage,
  );
}

/** 「乗り方」の、小さな画面の絵。運転の画面の並びのとおりに、上の段・把手・ボタンを暗い升で、タップの効く景色を黄で塗る。 */
export function TapRangeFigure() {
  const tr = useTr();
  return (
    <svg className="tap-range" viewBox="0 0 150 230" role="img" aria-label={tr("スマホの画面の絵。上の段のボタンと下の把手のあいだの、景色の所をタップする", "The phone screen: tap the scenery between the buttons at the top and the levers at the bottom")}>
      <rect className="tap-range-body" x="1" y="1" width="148" height="228" rx="13" />
      {[[10, 36], [50, 20], [80, 12], [96, 12], [112, 12], [128, 12]].map(([x, w]) => <rect key={x} className="tap-range-part" x={x} y="11" width={w} height="14" rx="2" />)}
      <rect className="tap-range-area" x="4" y="32" width="142" height="110" rx="4" />
      <rect className="tap-range-part" x="10" y="149" width="60" height="42" rx="4" />
      <rect className="tap-range-part" x="80" y="149" width="60" height="42" rx="4" />
      <rect className="tap-range-part" x="10" y="199" width="60" height="18" rx="2" />
      <rect className="tap-range-part" x="80" y="199" width="60" height="18" rx="2" />
      <g transform="translate(70 84) scale(.5)"><TouchFinger /></g>
    </svg>
  );
}
