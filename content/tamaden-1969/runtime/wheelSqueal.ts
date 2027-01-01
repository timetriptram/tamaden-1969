/*
 * 急な曲線で車輪が鳴る音（きしり）の、出る所と強さ。three.js にも Web Audio にも依存しない。
 *
 * 仕組み：端台車（TS-302）の2軸は、台車枠の中で平行のまま曲線に入る。車輪は曲線の向きから少し斜めを
 * 向くので、転がりながらレールの頭の上を横へすべる。すべりと食いつきがくり返して、車輪の板が自分の響きで
 * 鳴る。だから高さは車輪で決まり、速さでは変わらない。斜めの角は、軸距÷曲線半径にほぼ比例する。
 *
 * - 出はじめる半径は、軸距の約100倍より急な曲線（鉄道の曲線きしり音の研究でよく使われる目安。assumed）。
 *   軸距 1.5 m では半径 150 m。それより急なほど強い。
 * - 連接台車（TS-501）は1軸なので、斜めを向かない。数えない。
 * - 雨で出にくくなる事、同じ曲線でも出たり出なかったりする事は、模型に無い（天気が無い）。鳴らす側
 *   （frameLoop.ts）で、長さと間を不ぞろいにしている。
 * - デハ200形の録音は無い。値と根拠は `REF-VEH-DEHA200-PERFORMANCE` の `sound.curveSqueal`。
 */
import vehicle from "../reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };
import { TS302_WHEELBASE } from "./deha200Running.ts";

const SQUEAL = vehicle.sound.curveSqueal;
/** きしりが出はじめる曲線の曲がり（1/m）。 */
export const SQUEAL_ONSET_CURVATURE = 1 / (SQUEAL.onsetRadiusPerWheelbase.value * TS302_WHEELBASE);

/**
 * きしりの強さ（0〜1）。`curvature` は台車の下の線路の曲がり（1/m）。出はじめの半径で 0、その半分の半径で 1。
 * 止まる間際はすべりが小さいので鳴らない（3〜8 km/h で立ち上がる。assumed）。
 */
export function wheelSquealLevel(curvature: number, speedKmh: number) {
  const tightness = Math.abs(curvature) / SQUEAL_ONSET_CURVATURE - 1;
  if (tightness <= 0) return 0;
  const moving = Math.max(0, Math.min(1, (Math.abs(speedKmh) - 3) / 5));
  return Math.min(1, tightness) * moving;
}
