// 画面の札の値ごとの、出うるいちばん長い字（HudValue.tsx の升の幅）。数字はどれも同じ幅（tabular-nums）
// なので 8 で書く。走る区間で本当に収まるかは tests/content/tamaden-1969/hud-widest.test.mjs が確かめる。
import { DOWN, UP, type RunDirection } from "./runDirection.ts";
import { stopCentreFor } from "./safetyZoneLayout.ts";
import { STOPS } from "./tamadenRoute.ts";

/** 全角を2、半角を1と数えて、いちばん幅の広い字を選ぶ。 */
export const widestOf = (texts: readonly string[]) => {
  const width = (text: string) => [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 0xff ? 2 : 1), 0);
  return texts.reduce((widest, text) => (width(text) > width(widest) ? text : widest), "");
};

export const HUD_WIDEST = {
  // 電車の札。停留場までの距離の升は、区間ごとに stopDistanceDigits で決める。
  stopSection: widestOf(STOPS.slice(1).map((stop, index) => STOPS[index].name + stop.name)),
  grade: "−88.8‰",
  // カメラの値。
  cameraElevation: "888.88m",
  heading: "888.88°",
  pitch: "−88.88°",
  focalLength: "888.8mm",
  // 停止目標の残り（250 m 手前から出る、stopGaugeScale.ts）と、レンズを変えたときの札。
  stopGauge: "888m",
  focalHint: "888",
} as const;

/**
 * 走っている区間で、次の停留場までの距離が何桁まで出るか。1,000 m を超えるのは上通—大橋だけなので、
 * 4桁の幅をどこでも取ると、スマホの札に駅名の長い区間が入らない。次の停留場は、手前の停留場の 8 m
 * 手前で切り替わる（nextStopFor）ので、その分を足す。
 */
export const stopDistanceDigits = (previous: (typeof STOPS)[number] | null, next: (typeof STOPS)[number], direction: RunDirection) => {
  const from = previous ? stopCentreFor(previous, direction) : direction === DOWN ? 0 : stopCentreFor(STOPS[STOPS.length - 1], UP);
  return String(Math.ceil(Math.abs(stopCentreFor(next, direction) - from) + 8)).length;
};
