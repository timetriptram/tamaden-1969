"use client";

// 読み込みの帯の中身：塗り・光・「空と光を準備中 36%」・右の添え書き。読み込みの画面（TrainSimulator.tsx）と、開いた直後の画の下の帯
// （FilmCaption.tsx）で同じ物を使う。
import { useLayoutEffect, useRef } from "react";
import { CREEP_EASING, creepAt, percentAt, percentSteps, type Creep } from "./loadingCreep.ts";
import { INITIAL_LOADING_STATE, loadingFill, loadSegments, type LoadingState, type LoadSegment } from "./loadingProgress.ts";

/** 数字の1行の高さ [em]。CSS の `.loading-count` と同じ。 */
const LINE_EM = 1.5;
const NUMBERS = Array.from({ length: 101 }, (_, percent) => percent).join("\n");
const atPercent = (percent: number) => `translateY(${-percent * LINE_EM}em)`;

// プログラムが届くまでは、CSS だけで帯と数字を進める。
const FIRST: Creep = (({ fraction, seconds }) => ({ from: 0, to: fraction, seconds }))(loadingFill(INITIAL_LOADING_STATE, loadSegments(1)));
const FIRST_COUNT_CSS = `@keyframes loading-first-count{${percentSteps(FIRST).map(({ percent, offset }) => `${(offset * 100).toFixed(2)}%{transform:${atPercent(percent)};animation-timing-function:step-end}`).join("")}100%{transform:${atPercent(percentAt(FIRST.to))}}}`;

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
  const countRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const fill = fillRef.current;
    const count = countRef.current;
    if (!fill || !count || state.segment === "program") return;
    const { creep, startedAt_ms } = creepFor(state, segments, fill);
    const timing = { duration: creep.seconds * 1000, fill: "forwards" as const };
    const steps = percentSteps(creep);
    const moves = [
      fill.animate([{ transform: `scaleX(${creep.from})` }, { transform: `scaleX(${creep.to})` }], { ...timing, easing: CREEP_EASING }),
      count.animate([...steps.map(({ percent, offset }) => ({ transform: atPercent(percent), offset, easing: "step-end" })), { transform: atPercent(steps[steps.length - 1].percent), offset: 1 }], timing),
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
        <b className="loading-count" aria-hidden="true"><span><span ref={countRef} style={{ transform: atPercent(percentAt(FIRST.to)) }}>{NUMBERS}</span></span>%</b>
        <span className="loading-remaining">{note}</span>
      </span>
    </>
  );
}
