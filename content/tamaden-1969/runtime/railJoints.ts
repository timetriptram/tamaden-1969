/*
 * レールの継目を車軸が越える音の拍。
 *
 * 従来は11.8 m走るごとに正弦波を2つ（間隔は速度からの適当な値）鳴らしていた。
 * 実物の拍は車軸の並びで決まる。デハ200は端台車TS-302（2軸、軸距1.5 m）・連接台車
 * TS-501（1軸）・端台車TS-302の5軸で、台車中心の間隔は6.985 m（形式図
 * REF-VEH-MASTER-001、`deha200.geometry.json` の articulationCenterToEndBogieCenter）。
 * 1つの継目を5軸が順に越えるので、拍は「タタン…タン…タタン」になる
 * （間隔 1.5 m・6.235 m・6.235 m・1.5 m）。
 *
 * ここでは車軸ごとに、前のframeと今のframeの距離程の間に継目があるかを数える。
 * 継目は空間に固定（距離程の pitch の倍数）なので、拍の間隔は速度と車軸の間隔
 * だけで決まり、frame rate や時間倍率に依らない。
 *
 * 継目の間隔 RAIL_JOINT_PITCH_M は日本の普通レールの定尺25 m（推定、2026-10-21）。
 * 37 kg・40 kgN・50 kg・50 kgNレールの標準長は25 m、30 kgレールだけが10 mか20 m
 * （ja.wikipedia「軌条」の表、JIS E 1101）。玉川線そのものの軌条の種類と長さを書いた
 * 資料は見つからず、1969年の写真（0113・0115）も併用軌道はアスファルトに埋まっていて
 * 継目の間を読めない。従来値11.8 mはどの定尺とも合わない出典の無い値だった。
 * 30 kgレールだったと分かれば10 mか20 mへ差し替える。
 */

/** 継目の間隔（m）。普通レールの定尺（推定。上記）。 */
export const RAIL_JOINT_PITCH_M = 25;

/**
 * 5軸の距離程。front / rear は端台車の中心、centre は連接台車（1軸）の中心。
 * 並びは距離程の大きい順（front 側から）。
 */
export function axleRouteDistances(frontBogieM: number, centreM: number, rearBogieM: number, wheelbaseM: number) {
  const half = wheelbaseM / 2;
  return [frontBogieM + half, frontBogieM - half, centreM, rearBogieM + half, rearBogieM - half];
}

export type RailJointHit = {
  /** axleRouteDistances の並びでの車軸の番号。 */
  axle: number;
  /** 継目を越えた時刻の、前のframeから今のframeまでの割合（0〜1）。 */
  fraction: number;
  /** 継目の距離程。 */
  jointM: number;
};

/**
 * 前のframeから今のframeまでに車軸が越えた継目。1 frameで pitch 以上進むとき
 * （ワープ・リセット）は音にしないので、呼び出し側で maxStepM を渡す。
 */
export function railJointHits(
  previousAxlesM: ReadonlyArray<number>,
  axlesM: ReadonlyArray<number>,
  pitchM = RAIL_JOINT_PITCH_M,
  maxStepM = pitchM,
): RailJointHit[] {
  const hits: RailJointHit[] = [];
  axlesM.forEach((current, axle) => {
    const previous = previousAxlesM[axle];
    const step = current - previous;
    if (previous === undefined || step === 0 || Math.abs(step) > maxStepM) return;
    // 前は含めず今は含める（継目ちょうどで止まっても2回鳴らない）。
    const lo = Math.min(previous, current);
    const hi = Math.max(previous, current);
    // 継目ちょうどの判定は丸め誤差（3 × 11.8 / 11.8 が3を少し超える）を吸収する。
    const first = step > 0 ? Math.floor(lo / pitchM + 1e-9) + 1 : Math.ceil(lo / pitchM - 1e-9);
    const last = step > 0 ? Math.floor(hi / pitchM + 1e-9) : Math.ceil(hi / pitchM - 1e-9) - 1;
    for (let k = first; k <= last; k += 1) {
      const jointM = k * pitchM;
      hits.push({ axle, fraction: (jointM - previous) / step, jointM });
    }
  });
  return hits.sort((a, b) => a.fraction - b.fraction);
}

/**
 * 1軸が継目を越える音の量。速いほど大きく（段に当たる力の増えは、ほぼ速さに
 * 比例する）、運転席から遠い車軸ほど小さい。反対の端台車でも約半分は残し、
 * 5軸の「タタン・タン・タタン」が全部聞こえるようにする（作者、2026-12-23）。
 */
export function railJointGain(speedKmh: number, distanceFromCabM: number) {
  if (speedKmh <= 4) return 0;
  const bySpeed = Math.min(1.1, 0.12 + 0.88 * speedKmh / 40);
  return bySpeed / (1 + Math.max(0, distanceFromCabM) / 16);
}

/**
 * 継目から距離 m の点での上下の衝撃（0〜1）。車体の跳ねは先頭の車軸が越えた
 * 継目に合わせる（音と画面の拍をそろえる）。
 */
export function railJointKick(routeM: number, pitchM = RAIL_JOINT_PITCH_M) {
  const fraction = ((routeM % pitchM) + pitchM) % pitchM / pitchM;
  const edge = Math.min(fraction, 1 - fraction);
  return Math.exp(-edge * edge * 950);
}
