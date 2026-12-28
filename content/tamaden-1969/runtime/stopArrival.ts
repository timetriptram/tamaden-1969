// 停留場に着いて止まったときの知らせ（2026-12-26 作者「止まって停車とか何メートルとか…出てきてもいい」「丸々停車とか」）と、
// 終点に着いてから折り返すまでの待ち（同日作者「自動で方向転換する前に終点到着お疲れ様でしたとか」）。
//
// 状態は運転の状態（SimulationState の stopArrival）の中に持ち、固定 step で進める。画面の側で時間を計ると、5 秒戻す・
// 早送り・撮影の記録の流し直しで、知らせだけが残ったり二重に出たりする。three.js には依存しない。
import { DOOR_STANDSTILL_KMH } from "./doorControl.ts";
import { stopWithinWindow, terminusStopFor, type RunDirection } from "./runDirection.ts";

/** 「停車」を出しておく長さ。見る人の実時間 [s]。 */
export const STOP_NOTICE_S = 4;
/**
 * 終点に着いてから、折り返すまでの長さ。見る人の実時間 [s]。「お疲れさまでした」と「このあと渋谷ゆきになります」を
 * 読んで、着いた街をひと目見られる長さ（好みで決めた値）。
 */
export const TERMINUS_WAIT_S = 8;
/**
 * 終点で扉を開けたとき、閉まり切ってから折り返すまでの長さ。見る人の実時間 [s]。扉を見せるカメラが運転席へ戻り切る
 * 時間（doorView.ts の DOOR_GLIDE_S.back、3 秒）より長くする。
 */
export const AFTER_DOORS_S = 4;

export interface StopNotice {
  stopId: string;
  /** 終点に着いて、折り返すのを待っている。時間が来ても消えず、折り返すと消える。 */
  terminus: boolean;
  /** 停まる位置をどれだけ過ぎて止まったか [m]。手前は負。 */
  pastM: number;
  /** 出してからの、見る人の実時間 [s]。 */
  shownS: number;
  /** 終点で扉を開けたあと、閉まり切ってからの実時間 [s]。開いているあいだは 0、一度も開けていなければ null。 */
  doorsShutS: number | null;
}

export interface StopArrival {
  /**
   * 停留場の窓（扉の開く範囲）の外を走ってきたか。窓の中で止まったら1回だけ知らせて下ろし、窓を出るまで立てない。
   * 窓の中へ直に移ったとき（停留場への移動・始発）は、着いたのではないので下りたまま。終点だけは、窓の中で動いても
   * 立て直す（端まで寄せて止まり直しても、待ってから折り返す）。
   */
  armed: boolean;
  notice: StopNotice | null;
}

export const createStopArrival = (): StopArrival => ({ armed: false, notice: null });

/**
 * 1 step 進め、終点で折り返すときが来ていれば true を返す（出発線が空いていなければ、次の step でもう一度 true）。
 * `viewerS` は、この step のあいだに見る人の時計が進む分（早送りなら、模擬時間より短い）。
 */
export function stepStopArrival(arrival: StopArrival, now: {
  centreM: number; direction: RunDirection; speedKmh: number; running: boolean; doorsShut: boolean; viewerS: number;
}): boolean {
  const here = stopWithinWindow(now.centreM, now.direction);
  const terminus = here?.stop.id === terminusStopFor(now.direction).id;
  const standing = now.speedKmh < DOOR_STANDSTILL_KMH;
  // 動き出したら（発車・位置の直し）、残さない。
  if (!standing || here?.stop.id !== arrival.notice?.stopId) arrival.notice = null;
  if (!here || (terminus && !standing)) {
    arrival.armed = true;
    return false;
  }
  if (arrival.armed && standing && now.running) {
    arrival.armed = false;
    arrival.notice = { stopId: here.stop.id, terminus, pastM: here.pastM, shownS: 0, doorsShutS: null };
    return false;
  }
  const { notice } = arrival;
  if (!notice) return false;
  if (!notice.terminus) {
    notice.shownS += now.viewerS;
    if (notice.shownS >= STOP_NOTICE_S) arrival.notice = null;
    return false;
  }
  // 終点の待ちは、一時停止のあいだは進めない。
  if (!now.running) return false;
  notice.shownS += now.viewerS;
  if (!now.doorsShut) notice.doorsShutS = 0;
  else if (notice.doorsShutS !== null) notice.doorsShutS += now.viewerS;
  return now.doorsShut && notice.shownS >= TERMINUS_WAIT_S && (notice.doorsShutS ?? AFTER_DOORS_S) >= AFTER_DOORS_S;
}

/** 止まった所を、停まる位置からの差で言う。1 m に丸めて 0 なら「ぴったり」。 */
export function stopOffsetOf(pastM: number): { side: "short" | "on" | "past"; metres: number } {
  const metres = Math.round(Math.abs(pastM));
  return { side: metres === 0 ? "on" : pastM < 0 ? "short" : "past", metres };
}
