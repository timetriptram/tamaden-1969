"use client";

// 読み込みの帯の中身：塗り・光・「空と光を準備中 36%」・右の添え書き。読み込みの画面（TrainSimulator.tsx）と、開いた直後の画の下の帯
// （FilmCaption.tsx）で同じ物を使う。
import { useLayoutEffect, useRef } from "react";
import { CREEP_EASING, ONES, TENS, countKeyframes, creepAt, percentAt, stripTransform, type Creep, type DigitStrip } from "./loadingCreep.ts";
import { INITIAL_LOADING_STATE, loadingFill, loadSegments, type LoadingState, type LoadSegment } from "./loadingProgress.ts";

// プログラムが届くまでは、CSS だけで帯と数字を進める。
const FIRST: Creep = (({ fraction, seconds }) => ({ from: 0, to: fraction, seconds }))(loadingFill(INITIAL_LOADING_STATE, loadSegments(1)));
const firstCount = (name: string, strip: DigitStrip) =>
  `@keyframes ${name}{${countKeyframes(FIRST).map(({ percent, offset }) => `${(offset * 100).toFixed(3)}%{transform:${stripTransform(strip, percent)}}`).join("")}}`;
const FIRST_COUNT_CSS = firstCount("loading-first-tens", TENS) + firstCount("loading-first-ones", ONES);

// いまの伸び。帯は画面が替わっても続きから伸ばすので、部品の外に持つ。
let current: { state: LoadingState; creep: Creep; startedAt_ms: number } | null = null;

function creepFor(state: LoadingState, segments: readonly LoadSegment[], fill: HTMLElement) {
  if (current?.state === state) return current;
  const now_ms = performance.now();
  const matrix = getComputedStyle(fill).transform;
  const shown = current ? creepAt(current.creep, (now_ms - current.startedAt_ms) / 1000) : matrix === "none" ? 0 : new DOMMatrix(matrix).a;
  const { fraction, seconds } = loadingFill(state, segments);
  // 帯は後戻りさせない。
  current = { state, creep: { from: shown, to: Math.max(shown, fraction), seconds }, startedAt_ms: now_ms };
  return current;
}

export function LoadingFill({ state, segments, label, note }: { state: LoadingState; segments: readonly LoadSegment[]; label: string; note?: string }) {
  const fillRef = useRef<HTMLSpanElement>(null);
  const tensRef = useRef<HTMLSpanElement>(null);
  const onesRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const fill = fillRef.current;
    const tens = tensRef.current;
    const ones = onesRef.current;
    if (!fill || !tens || !ones || state.segment === "program") return;
    const { creep, startedAt_ms } = creepFor(state, segments, fill);
    const timing = { duration: creep.seconds * 1000, fill: "forwards" as const };
    const count = (element: HTMLElement, strip: DigitStrip) =>
      element.animate(countKeyframes(creep).map(({ percent, offset }) => ({ transform: stripTransform(strip, percent), offset })), timing);
    const moves = [
      fill.animate([{ transform: `scaleX(${creep.from})` }, { transform: `scaleX(${creep.to})` }], { ...timing, easing: CREEP_EASING }),
      count(tens, TENS),
      count(ones, ONES),
    ];
    for (const move of moves) move.currentTime = performance.now() - startedAt_ms;
    return () => { for (const move of moves) move.cancel(); };
    // segments は言葉のほか変わらない。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return (
    <>
      <style>{FIRST_COUNT_CSS}</style>
      <span ref={fillRef} className="loading-fill" style={{ transform: `scaleX(${FIRST.to.toFixed(3)})` }} />
      <span className="loading-shimmer" />
      <span className="loading-now">
        <span>{label}</span>
        <b className="loading-count" aria-hidden="true">
          <span><span ref={tensRef} style={{ transform: stripTransform(TENS, percentAt(FIRST.to)) }}>{TENS.rows.join("\n")}</span></span>
          <span><span ref={onesRef} style={{ transform: stripTransform(ONES, percentAt(FIRST.to)) }}>{ONES.rows.join("\n")}</span></span>
        </b>
        <span className="loading-remaining">{note}</span>
      </span>
    </>
  );
}
