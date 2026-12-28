// カメラを電車のまわりで回り込ませる動き（2026-11-11 作者「ゆっくり始めてゆっくり終わる、
// フワーッと回り込む」「急に変わると混乱する」）。見どころの移りと、追尾の前後の切り替えで使う。
//
// 映像の約束から決めたこと:
// - 位置・向き・画角を同じ曲線で緩める。位置だけ緩めて向きをまっすぐ動かすと、止まる所で跳ねる。
//   曲線は出だしと着きの加速度まで0になる 5次の smootherstep。
// - 長さは時間ではなく、回る角度で決める。平均で毎秒 SWING_DEG_PER_S 度。半周でおよそ10秒、
//   少しずらすだけなら最短の SWING_MIN_S 秒。
// - 電車の同じ側（右、北側）を通って回る（180度ルール。左へ回ると線の向きが入れ替わって見える）。

/** 回り込むときの平均の角速度 [°/s]。半周（180°）で10秒。 */
export const SWING_DEG_PER_S = 18;
/** カメラが動いて移る平均の速さ [m/s]。遠い構図へ飛ぶときの長さを決める。 */
export const SWING_TRAVEL_M_PER_S = 10;
export const SWING_MIN_S = 3;
export const SWING_MAX_S = 12;
/**
 * 追尾の前後のボタンで回り込む長さ [s]。乗る人が押して待つので、見どころの移りより短く
 * する（2026-11-11 作者「3秒くらいでも良い」）。曲線と右側を回るのは同じ。
 */
export const FOLLOW_FLIP_SECONDS = 3;

/** 出だしと着きで速さも加速度も0になる曲線（0〜1）。 */
export function smootherstep(t: number) {
  const c = Math.min(1, Math.max(0, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

/** 角度を (-π, π] に。 */
export function wrapAngle(angle: number) {
  const twoPi = Math.PI * 2;
  let a = (angle + Math.PI) % twoPi;
  if (a <= 0) a += twoPi;
  return a - Math.PI;
}

/**
 * from から to へ回る角度。ほぼ半周より大きく回るときは、途中が電車の右側（横の成分が負、
 * 角度は atan2(横, 前後)）を通る向きを選ぶ。それより小さければ近い向き。
 */
export function swingDelta(fromAngle: number, toAngle: number) {
  let d = wrapAngle(toAngle - fromAngle);
  if (Math.abs(d) > Math.PI * 0.6 && Math.sin(fromAngle + d / 2) > 0) d -= Math.sign(d) * Math.PI * 2;
  return d;
}

/** 回る角度 [rad] と、カメラが動く距離 [m] から、移る長さ [s]。 */
export function swingSeconds(angleRad: number, travelM = 0) {
  const byAngle = (Math.abs(angleRad) * 180 / Math.PI) / SWING_DEG_PER_S;
  const byTravel = Math.abs(travelM) / SWING_TRAVEL_M_PER_S;
  return Math.min(SWING_MAX_S, Math.max(SWING_MIN_S, byAngle, byTravel));
}
