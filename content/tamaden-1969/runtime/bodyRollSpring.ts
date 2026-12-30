/*
 * 車体のローリングの、ばねと、曲線の遠心力による傾き（2026-12-29）。three.js には依存しない。
 *
 * 蛇行動の傾き（rideMotion.ts の `bodyRollRad`）は、同じ揺れがくり返すので、速さと
 * 距離程だけで決まる定常の答えで足りる。曲線の傾きは、入ったあとの行き過ぎと、抜けた
 * あとの揺れ残りが、そこまでの走り方で決まる。だから運転の step ごとに積み上げる。
 *
 * - 外へ押す加速度は v²/R。車体を支える点（端台車の心皿・連接台車）が線路の曲がりに
 *   沿って受けた分を、支えが受け持つ重さの割合で足す。曲線に入るときは、軸が1本ずつ
 *   入るので、編成の長さの分だけかけて増える。
 * - 前後の車体は、蛇行動の傾きと同じく、同じだけ傾ける（連接台車の上でつながって
 *   いるので。assumed）。
 * - 併用軌道にはカントを付けていないので、打ち消す分は無い。
 * - ばねが当たって止まる傾きは、資料が無いので入れていない。
 *
 * 値と根拠は `REF-VEH-DEHA200-PERFORMANCE` の `ride.rollModel`。
 */
import geometry from "../data/vehicles/deha200.geometry.json" with { type: "json" };
import vehicle from "../reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };
import { END_BOGIE_CENTER_STATION } from "./deha200Geometry.ts";
import { BOGIE_CENTER_OFFSET } from "./deha200SideLayout.ts";
import { routeCurvatureAt } from "./tamadenRoute.ts";

const mm = (key: string) => (geometry.dimensions as Record<string, { value: number }>)[key].value / 1000;
const GRAVITY = 9.80665;
const ROLL = vehicle.ride.rollModel;

/** 車体1つの重さのうち、連接台車が受け持つ割合（長さ方向に一様な車体を2点で支えたとき）。残りが端台車。 */
export const CENTRE_SHARE = (mm("bodyUnitReferenceLength") / 2 - END_BOGIE_CENTER_STATION) / BOGIE_CENTER_OFFSET;
export const END_BOGIE_SHARE = 1 - CENTRE_SHARE;

/**
 * 車体1つのローリングの、固有の角振動数（rad/s）。
 *
 * - ばねは、どれも同じ静たわみ δ だけ沈んでいると置く。支える点 i が受け持つ
 *   重さの割合を s_i、ばねの左右の間隔の半分を b_i とすると、傾きを戻す硬さは
 *   (g/δ)·Σ s_i·b_i²（車体の重さ当たり）。
 * - 重心がばねの上 h にあるので、傾くと重さが倒す向きに働く（−g·h）。
 * - 回りにくさは、車体の断面を一様な箱と見た k² = (幅²＋高さ²)/12 に、h² を足す。
 * 重さそのものは式から消える。
 */
export function bodyRollNaturalRadS() {
  const endHalf = mm("endBogieBolsterSpringLateralCentres") / 2;
  const centreHalf = mm("articulationBogieBearingCentres") / 2;
  const restoring = (GRAVITY / ROLL.staticDeflection_m.value) * (END_BOGIE_SHARE * endHalf ** 2 + CENTRE_SHARE * centreHalf ** 2);
  const h = ROLL.centreOfGravityAboveSprings_m.value;
  return Math.sqrt((restoring - GRAVITY * h) / (rollGyrationSquared() + h * h));
}

function rollGyrationSquared() {
  return (mm("bodyWidth") ** 2 + mm("bodySectionHeight") ** 2) / 12;
}

const NATURAL_RAD_S = bodyRollNaturalRadS();
/** 足もとの左右の加速度（m/s²）から、傾きの角加速度（rad/s²）への割合：h/(k²＋h²)。 */
export const ROLL_PER_LATERAL_ACCELERATION =
  ROLL.centreOfGravityAboveSprings_m.value / (rollGyrationSquared() + ROLL.centreOfGravityAboveSprings_m.value ** 2);

/** 曲線による傾きの、今の値と速さ。正は、車両の local の −x（距離程の増える向きに見て左）へ倒れる向き。 */
export interface CurveRoll {
  rollRad: number;
  rateRadS: number;
}

export const createCurveRoll = (): CurveRoll => ({ rollRad: 0, rateRadS: 0 });

const HALF_WHEELBASE_M = mm("endBogieWheelbase") / 2;

/**
 * 編成の中心が `centreM` にあるとき、車体が受ける線路の曲がり（1/m）。5軸の下の曲がりを、
 * 支えが受け持つ重さの割合で足す。正は、距離程の増える向きに見て右へ曲がる線路。
 *
 * 曲がりは複線の中心の線のもの。走る線はそこから横へ約 1.5 m ずれるが、半径 80 m でも
 * 差は2% ほどなので見ない。
 */
export function unitCurvature(centreM: number) {
  const front = centreM + BOGIE_CENTER_OFFSET;
  const rear = centreM - BOGIE_CENTER_OFFSET;
  const ends = routeCurvatureAt(front + HALF_WHEELBASE_M) + routeCurvatureAt(front - HALF_WHEELBASE_M)
    + routeCurvatureAt(rear + HALF_WHEELBASE_M) + routeCurvatureAt(rear - HALF_WHEELBASE_M);
  return (END_BOGIE_SHARE * ends) / 4 + CENTRE_SHARE * routeCurvatureAt(centreM);
}

/**
 * 傾きを `dt` 秒だけ進める。右へ曲がる線路（正の曲がり）では、車体は外の左へ倒れる（正の傾き）。
 * 遠心力は速さの2乗なので、進む向きによらない。
 */
export function stepCurveRoll(state: CurveRoll, centreM: number, speedMs: number, dt: number) {
  const push = speedMs * speedMs * unitCurvature(centreM) * ROLL_PER_LATERAL_ACCELERATION;
  const acceleration = push - 2 * ROLL.dampingRatio.value * NATURAL_RAD_S * state.rateRadS - NATURAL_RAD_S * NATURAL_RAD_S * state.rollRad;
  state.rateRadS += acceleration * dt;
  state.rollRad += state.rateRadS * dt;
}

/** 曲線の途中で落ち着く傾き（rad）。 */
export const settledCurveRollRad = (curvature: number, speedMs: number) =>
  (speedMs * speedMs * curvature * ROLL_PER_LATERAL_ACCELERATION) / (NATURAL_RAD_S * NATURAL_RAD_S);
