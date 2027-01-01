// 景色のタップで年代を入れ替える（2027-01-02 作者）のを、画面の状態につなぐ。数えるかどうかの決まりは yearTap.ts。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createTapGate, onScenery, tapSwitchesYear, withMargin, type Box, type TapScene } from "./yearTap.ts";

/** 上の段のボタンと、下の運転台（把手・計器・レンズ・歩くスティック）。ここと、その縁に触れた指は数えない。 */
const TOP_ROW = ".camera-controls, .top-actions .hud-button";
const CONSOLE = ".cab-console > *, .cab-console button, .lens-slider, .passenger-stick, .master-controller, .brake-valve, .air-gauges, .meter-plate, .speedometer";
/** 読む札。中だけ数えない。押す所は札の内側にあるので、縁は要らない。 */
const CARDS = ".start-card, .start-tip";
/** 見せている範囲が裏まで続いているガイドの札（Practice.tsx）。札の上でも数える。「やめる」だけは除く。 */
const COVERED_CARD = '[data-tap-through="true"]';
/** 電車の札と視点の値。指を自分で受けるので、触れても景色へ届かない。 */
const READOUTS = ".scene-label, .camera-readout";
/** タップの範囲の四角（YearTapFigure.tsx）が横切らない、1行の字。 */
export const LINES = `${READOUTS}, .credit-line`;
/** 隠さない物：出典と視点の値、案内の札。 */
export const READ_ONLY = `.map-credit, ${READOUTS}, ${CARDS}`;
/** 今見えている部品と札の場所。中身が出ていない大きさ 0 の入れ物と、消してある字（ガイドの札が出ているあいだの出典）は数えない。 */
export const boxesOnScreen = (selector: string): Box[] => [...document.querySelectorAll(selector)]
  .filter((part) => part.getClientRects().length > 0 && getComputedStyle(part).visibility !== "hidden" && getComputedStyle(part).opacity !== "0")
  .map((part) => part.getBoundingClientRect())
  .filter((box) => box.width > 0 && box.height > 0);

/** 運転台の部品の、縁を足さない箱。 */
export const consoleBoxes = (): Box[] => boxesOnScreen(CONSOLE);

/** 年の札（YearTapLabel.tsx）をよけて置く、字・札・部品。 */
export const shownBoxes = (): Box[] => boxesOnScreen(`${READ_ONLY}, ${TOP_ROW}, ${CONSOLE}`);

/** 今の画面で、タップに数えない部品とその縁。すき間に触れた指も数えないよう、上の段は端から端までを1つに、運転台は画面の下の端まで延ばす。 */
export function partHoles(): Box[] {
  const top = boxesOnScreen(TOP_ROW);
  const row = { left: Math.min(...top.map((box) => box.left)), top: 0, right: Math.max(...top.map((box) => box.right)), bottom: Math.max(...top.map((box) => box.bottom)) };
  return [
    ...(top.length ? [withMargin(row)] : []),
    ...boxesOnScreen(CONSOLE).map((part) => withMargin({ left: part.left, top: part.top, right: part.right, bottom: window.innerHeight })),
  ];
}

/** 今の画面で、タップに数えない所の全部。 */
export const tapHoles = (): Box[] => [
  ...partHoles(),
  ...boxesOnScreen(`:is(${CARDS}):not(${COVERED_CARD}), ${READOUTS}`).map((card) => withMargin(card, 0)),
  ...boxesOnScreen(`${COVERED_CARD} button`).map((button) => withMargin(button)),
];

/** 行き先の一覧が開いているか（RouteSwitch.tsx が自分で持つ）。外を触ると閉じる。 */
export const routeMenuOpen = () => document.querySelector("#route-menu:not([hidden])") !== null;

/** 指で触る端末か。「景色をタップ」の札・囲み・「乗り方」の絵を出すのと同じ条件（globals.css の .for-touch）。 */
export const touchFirst = () => window.matchMedia("(pointer: coarse)").matches;

/** 替えた年を、指の上に出す所。 */
export interface YearTapMark { id: number; x: number; y: number }
/** 出しておく長さ [ms]。街の余韻（editionSweep.ts、0.8 秒）が済むまで。 */
export const MARK_MS = 1200;

export function useYearTap(scene: TapScene, onSwitch: () => void) {
  const [mark, setMark] = useState<YearTapMark | null>(null);
  const latest = useRef({ scene, onSwitch });
  useLayoutEffect(() => { latest.current = { scene, onSwitch }; });
  const [gate] = useState(createTapGate);
  /** 触る端末につないだマウスで操作している。クリックでは替えないので、ガイドはボタンの方を指す。 */
  const [mouse, setMouse] = useState(false);
  /** 景色のタップで替えたことがある。 */
  const [used, setUsed] = useState(false);
  useEffect(() => {
    // 札・一覧・ムービーは、触れた瞬間に自分で閉じる。閉じたあとの画面を見ると、閉じるための指まで数えてしまうので、どれよりも先に
    // 見る：この部品が出たときから window の capture で待つ（あとから出る札は、この後ろに並ぶ）。
    const onKind = (event: PointerEvent) => setMouse(event.pointerType === "mouse");
    const onDown = (event: PointerEvent) => {
      onKind(event);
      gate.down(event.pointerId, event.clientX, event.clientY, event.timeStamp, event.pointerType !== "mouse" && !routeMenuOpen()
        && tapSwitchesYear(latest.current.scene) && onScenery(event.clientX, event.clientY, tapHoles()));
    };
    const onUp = (event: PointerEvent) => gate.up(event.pointerId, event.timeStamp);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointerover", onKind, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointerover", onKind, true);
    };
  }, [gate]);
  const onTap = useCallback((x: number, y: number, atMs: number) => {
    gate.tapped(atMs);
    latest.current.onSwitch();
    setMark({ id: atMs, x, y });
    setUsed(true);
  }, [gate]);
  useEffect(() => {
    if (!mark) return;
    const timer = window.setTimeout(() => setMark(null), MARK_MS);
    return () => window.clearTimeout(timer);
  }, [mark]);
  /** ガイドが教えたあとなら、今の画面でタップが効くか。 */
  const open = !mouse && tapSwitchesYear({ ...scene, guide: null });
  return { canTap: gate.counts, onTap, mark, open, used };
}
