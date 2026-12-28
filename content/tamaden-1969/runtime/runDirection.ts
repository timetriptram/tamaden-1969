// 走行方向。上り（渋谷ゆき）・下り（三軒茶屋ゆき）の折り返し運転が要る判断を、ここ一箇所に集める。
//
// なぜ別モジュールにしたか：これらは全部「距離程1本に対して向きをどう読むか」
// という規則で、TrainSimulator の描画ループの中にあると source の文字列でしか
// 検査できない。次停留場の選び方も左側通行の符号も、実際に呼んで確かめられる
// ところに置く（cameraControls.ts と同じ理由）。
import { stopCentreFor } from "./safetyZoneLayout.ts";
import { ROUTE_LENGTH, STOPS, TRAIN_START_OFFSET, TRAIN_TRACK_OFFSET } from "./tamadenRoute.ts";
import { STOP_WINDOW_M } from "./doorControl.ts";

/**
 * 走行方向。`DOWN`（+1）は距離程が増える向き＝下り（三軒茶屋ゆき）、`UP`（-1）は上り（渋谷ゆき）。
 * 値を数のままにしているのは、距離程の向きとして掛け算に使うから。
 *
 * 距離程そのものは片方向のまま（0が渋谷、`ROUTE_LENGTH` が三軒茶屋）にしてある。
 * 向きが決めるのは「距離程をどちらへ積むか」だけで、線形・停留場・勾配は
 * 一組の実測のまま両方向から読む。方向ごとに線形を持つと、同じ曲線が2箇所に
 * 書かれて必ず食い違う。
 */
export type RunDirection = 1 | -1;

/** 下り（三軒茶屋ゆき）。距離程が増える向き。 */
export const DOWN = 1 satisfies RunDirection;
/** 上り（渋谷ゆき）。距離程が減る向き。 */
export const UP = -1 satisfies RunDirection;

/** 反対の向き。 */
export const oppositeDirection = (direction: RunDirection): RunDirection => (direction === DOWN ? UP : DOWN);

/** その向きで目指す終端の停留場。 */
export const terminusStopFor = (direction: RunDirection) => (
  direction === DOWN ? STOPS[STOPS.length - 1] : STOPS[0]
);

/** その向きの終端の距離程。 */
export const terminusDistanceFor = (direction: RunDirection) => (direction === DOWN ? ROUTE_LENGTH : 0);

/**
 * 自列車（`sim.distance`。車体の中心より TRAIN_START_OFFSET 渋谷寄りを指す）が動ける、三軒茶屋の側の端。車体の中心が
 * 線路の端に届く所。2026-12-26 までは `ROUTE_LENGTH` で、着いて画が止まってからも 10.75 m ぶん、速度計と音だけが進んだ。
 */
export const RUN_END_M = ROUTE_LENGTH - TRAIN_START_OFFSET;

/**
 * 左側通行（RTE-OPS-001）で走る軌道の横距離。
 *
 * `worldPoint` の正の lateral は進行方向の左側なので、向きが変われば走る線路も
 * 入れ替わる。複線は全区間に敷いてあるので、どちらの向きにも自分の線路がある。
 *
 * 未実装：渡り線。転線は停車中に横 3.2 m を一度に移るので、実物なら渡り線の
 * 上で起きることが、いまは終端でも中間でもその場で起きる。
 */
export const trainLateralFor = (direction: RunDirection) => TRAIN_TRACK_OFFSET * direction;

/**
 * 進行方向で次に来る停留場。
 *
 * 手前8 mは「もう通過した」とみなす（従来と同じ値）。折り返し運転が入ると
 * 「距離程が大きい方が次」ではなくなるので、判定を1箇所に集めてある。
 */
export function nextStopFor(distanceM: number, direction: RunDirection) {
  // 停まる位置は、その向きの島の中心（大橋は向きごとに違う、safetyZoneLayout.ts）。
  // 起点の渋谷は、車止めの手前で停まっていても「次」にはならない。
  if (direction === DOWN) return STOPS.slice(1).find((stop) => stopCentreFor(stop, DOWN) > distanceM + 8) ?? STOPS[STOPS.length - 1];
  for (let index = STOPS.length - 1; index >= 0; index -= 1) {
    if (stopCentreFor(STOPS[index], UP) < distanceM - 8) return STOPS[index];
  }
  return STOPS[0];
}

/**
 * 画面に出す停留場。前へ動くときは次の停留場、前後のレバーで後ろへ動くときは、合わせ直すいちばん近い停留場
 * （`nextStopFor` は、停まる位置の手前8 mから先を通過したと読むので、行き過ぎたあとは使えない）。
 * 前へ動くときも、扉の開く範囲に入っていれば、着いた停留場のまま出す。そこを発車したら（`departing`、departingFrom）、次へ替える。
 * 起点の停留場（手前の停留場が無い）は、停まっていても次を出す。
 */
export function stopToShowFor(distanceM: number, direction: RunDirection, reverser: 1 | -1, departing = false) {
  if (reverser === 1) return (departing ? null : stopWithinWindow(distanceM, direction)?.stop) ?? nextStopFor(distanceM, direction);
  const away = (stop: (typeof STOPS)[number]) => Math.abs(stopCentreFor(stop, direction) - distanceM);
  return STOPS.reduce((best, stop) => (away(stop) < away(best) ? stop : best));
}

/** 扉の開く範囲に入っている停留場と、停まる位置をどれだけ過ぎたか（手前は負）。起点の停留場は数えない。 */
export function stopWithinWindow(distanceM: number, direction: RunDirection) {
  const pastOf = (stop: (typeof STOPS)[number]) => (distanceM - stopCentreFor(stop, direction)) * direction;
  const stop = STOPS.find((item) => Math.abs(pastOf(item)) <= STOP_WINDOW_M && stopBefore(item, direction) !== null);
  return stop ? { stop, pastM: pastOf(stop) } : null;
}

/**
 * 停留場を発車したところか。停まる位置を過ぎて、扉を閉めて力行を入れたら発車とみなし、力行を切って惰行に移っても、
 * 止まるか範囲を出るまで続ける（切った瞬間に、出てきた停留場の札へ戻さない）。
 */
export function departingFrom(was: boolean, { distanceM, direction, reverser, powered, doorsClosed, speedKmh }: {
  distanceM: number; direction: RunDirection; reverser: 1 | -1; powered: boolean; doorsClosed: boolean; speedKmh: number;
}) {
  const here = reverser === 1 ? stopWithinWindow(distanceM, direction) : null;
  if (!here || here.pastM <= 0) return false;
  return (powered && doorsClosed) || (was && speedKmh >= 0.1);
}

/** その向きで、1つ手前の停留場。札の「上通 → 大橋」の左側。起点の停留場には手前が無い（null）。 */
export function stopBefore(stop: (typeof STOPS)[number], direction: RunDirection) {
  return STOPS[STOPS.findIndex((item) => item.id === stop.id) - direction] ?? null;
}

/**
 * 電車の行き先。走れる範囲の端（terminusStopFor）とは別に持つ。1969年5月の玉川線は「渋谷—二子玉川園」と「渋谷—下高井戸」がほぼ交互に走り、
 * 三軒茶屋で折り返すのはラッシュ時の一部だけだった（日本交通公社『交通公社の時刻表』昭和44年4月号の要約欄に、二子玉川園行と下高井戸行が並ぶ。世田谷線データベース
 * 「運転時刻の変遷」の転記。交互の運行と区間運転はウィキペディア「東急玉川線」）。204号の行先板も「渋谷↔二子玉川園」（Sassy 0129、
 * 1969年）。前は走れる範囲の端に合わせて「三軒茶屋ゆき」としていた（2026-12-28 作者「行き先は電車としては二子玉川園では」で改めた）。
 */
export const destinationFor = (direction: RunDirection) => (direction === DOWN ? "二子玉川園" : "渋谷");

/** 前の側の、線路の端に着いているか。`outerEndM` は三軒茶屋の側の端（昔の撮影の記録は `ROUTE_LENGTH`、simulationStep.ts）。 */
export const atFrontEnd = (distanceM: number, direction: RunDirection, outerEndM = RUN_END_M) => (
  direction === DOWN ? distanceM >= outerEndM : distanceM <= 0
);

/**
 * 折り返し（(a)）の判定。線路の端に居て停まっているか。走って着いたときは、これが真でもすぐには折り返さず、
 * 「お疲れさまでした」を出して待つ（stopArrival.ts）。
 *
 * 反転した瞬間に「その向きの終端」は反対側になるので、同じ終端で二度反転する
 * ことはない。停止判定の 0.2 km/h は変更前の終端停止と同じ値。
 */
export function shouldReverseAtTerminus(distanceM: number, speedKmh: number, direction: RunDirection, outerEndM = RUN_END_M) {
  return atFrontEnd(distanceM, direction, outerEndM) && speedKmh < 0.2;
}
