"use client";

// 読み込みの帯の塗り。読み込みの画面（TrainSimulator.tsx）と、開いた直後の画の下の帯（FilmCaption.tsx）で使う。
import type { CSSProperties } from "react";
import { loadingFill, type LoadingState, type LoadSegment } from "./loadingProgress.ts";

export function LoadingFill({ state, segments }: { state: LoadingState; segments: readonly LoadSegment[] }) {
  const { fraction, seconds } = loadingFill(state, segments);
  return <span className="loading-fill" data-first={state.segment === "program" || undefined} style={{ transform: `scaleX(${fraction.toFixed(3)})`, "--creep": `${seconds}s` } as CSSProperties} />;
}
