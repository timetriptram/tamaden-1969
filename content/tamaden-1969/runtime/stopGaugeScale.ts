// 停止目標の計器（CabInstruments.tsx の StopGauge）の、出し方と目盛り。残り（m）は、停まる位置の手前が正、行き過ぎると負。
import { STOP_WINDOW_M } from "./doorControl.ts";

/** ここまで近づいたら、薄く出し始める [m]。 */
export const STOP_GAUGE_FADE_FROM_M = 250;
/** ここではっきり見える [m]。目盛りの左の端でもある（2026-12-26 作者「200メートルぐらいから出てきてもいい」）。 */
export const STOP_GAUGE_RANGE_M = 200;

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/**
 * 計器の濃さ（0〜1）。急に出ると、何が出たのか分からない（2026-12-26 作者）。時間でなく距離で決めるので、早送りでも、
 * 行きつ戻りつしても、同じ所で同じ濃さになる。
 */
export const stopGaugeOpacity = (remainingM: number) => (
  clamp01((STOP_GAUGE_FADE_FROM_M - Math.abs(remainingM)) / (STOP_GAUGE_FADE_FROM_M - STOP_GAUGE_RANGE_M))
);

/** 扉の開く範囲の端が、手前の目盛りの長さに占める割合。 */
const WINDOW_SHARE = Math.sqrt(STOP_WINDOW_M / STOP_GAUGE_RANGE_M);

/**
 * 棒の上の位置（0＝200 m 手前、1＝扉の開く範囲の向こうの端）。停まる位置の前後とも、残りの平方根で置く。
 * 等間隔の目盛りだと、200 m のうちの ±18 m は棒の 1/6 しか無く、合わせる所がいちばん読みにくい。一定の強さで
 * ブレーキを掛けると速さは残りの平方根に比例して落ちるので、この目盛りの上では、うまく止まる電車の印は一定の速さで
 * 停まる位置へ寄っていく。
 */
export const stopGaugePosition = (remainingM: number) => (
  clamp01((1 - Math.sign(remainingM) * Math.sqrt(Math.abs(remainingM) / STOP_GAUGE_RANGE_M)) / (1 + WINDOW_SHARE))
);

/** 停まる位置と、扉の開く範囲の、棒の上の位置。 */
export const STOP_GAUGE_MARKS = {
  target: stopGaugePosition(0),
  windowFrom: stopGaugePosition(STOP_WINDOW_M),
  windowTo: stopGaugePosition(-STOP_WINDOW_M),
} as const;

/** 行き過ぎたと言うか。1 m に丸めて 0 になるあいだは、行き過ぎと言わない。 */
export const hasPassedStop = (remainingM: number) => Math.round(remainingM) < 0;
