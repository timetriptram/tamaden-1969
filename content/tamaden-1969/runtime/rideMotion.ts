/*
 * 車体の揺れのうち、車両の寸法から決まる所（2026-12-19）。
 *
 * 1. 左右の揺れの速さ。円すいの踏面の輪軸は、まっすぐな線路でも左右へ
 *    うねりながら進む（蛇行動）。うねり1回に進む距離（波長）は、車輪の半径・
 *    左右の車輪がレールに触れる間隔・踏面の勾配・軸距で決まり、速さによらない
 *    （Klingel の式）。だから、揺れは時間ではなく距離程で進める。
 * 2. 蛇行動のローリング（2026-12-20、作者が仮定の値で入れると決めた）。蛇行動で
 *    足もとが左右へ振られるのを入力にした、1自由度の揺れの、定常の答えを使う（速さと
 *    距離程だけで決まり、時間の積分が要らない）。足もとの振れの大きさは置いた値。
 *
 * 曲線の遠心力の傾きは bodyRollSpring.ts、線路の凹凸と加速・減速の揺れは sprungBody.ts。
 *
 * 値と根拠は `REF-VEH-DEHA200-PERFORMANCE` の `ride`。ばね定数と減衰は資料が無い。
 */
import vehicle from "../reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };
import { ROLL_PER_LATERAL_ACCELERATION, bodyRollNaturalRadS } from "./bodyRollSpring.ts";
import { TS302_WHEELBASE, WHEEL_RADIUS } from "./deha200Running.ts";
import { RAIL_HALF_GAUGE_M } from "./trackGeometry.ts";

/** 踏面の勾配（assumed）。 */
const TREAD_CONICITY = vehicle.ride.treadConicity.value;
/** 左右の車輪がレールに触れる点の間隔の半分（m）。軌間＋レールの頭の幅の半分ずつ。 */
const CONTACT_HALF_SPACING_M = RAIL_HALF_GAUGE_M + vehicle.ride.railHeadWidth_m.value / 2;

/**
 * 蛇行動の波長（m）。輪軸1本なら 2π√(r·e/γ)、2軸を固く結んだ台車は、
 * それに √(1+(a/e)²) を掛ける（r：車輪の半径、e：触れる点の間隔の半分、
 * γ：踏面の勾配、a：軸距の半分）。
 */
export function huntingWavelengthM(halfWheelbaseM = 0) {
  const wheelset = 2 * Math.PI * Math.sqrt((WHEEL_RADIUS * CONTACT_HALF_SPACING_M) / TREAD_CONICITY);
  return wheelset * Math.hypot(1, halfWheelbaseM / CONTACT_HALF_SPACING_M);
}

/** 端台車（2軸、TS-302）の蛇行動の波長（m）。 */
export const END_BOGIE_HUNTING_WAVELENGTH_M = huntingWavelengthM(TS302_WHEELBASE / 2);
/** 連接台車（1軸、TS-501）の輪軸の蛇行動の波長（m）。 */
export const CENTRE_AXLE_HUNTING_WAVELENGTH_M = huntingWavelengthM(0);

/**
 * 蛇行動の位相（rad）。距離程だけで決まる。端台車の波と、連接台車の輪軸の波。
 */
export function huntingPhases(leadingBogieRouteM: number, centreRouteM: number) {
  return {
    endBogie: (2 * Math.PI * leadingBogieRouteM) / END_BOGIE_HUNTING_WAVELENGTH_M,
    centreAxle: (2 * Math.PI * centreRouteM) / CENTRE_AXLE_HUNTING_WAVELENGTH_M,
  };
}

const ROLL = vehicle.ride.rollModel;

const ROLL_NATURAL_RAD_S = bodyRollNaturalRadS();

/**
 * 車体の傾き（rad）。足もとが `swayAmplitudeM·sin(phase)` で左右へ振られている
 * ときの、定常の答え。速さが、固有の揺れと蛇行動の重なる所へ近づくと大きくなる。
 * 正は、足もとが +（`phase` の sin が正の側）へ寄るのに遅れて、頭が同じ側へ倒れる向き。
 */
export function bodyRollRad(speedMs: number, phase: number, swayAmplitudeM: number, wavelengthM = END_BOGIE_HUNTING_WAVELENGTH_M) {
  const r = (2 * Math.PI * Math.abs(speedMs)) / wavelengthM / ROLL_NATURAL_RAD_S;
  if (r === 0 || swayAmplitudeM === 0) return 0;
  const zeta = ROLL.dampingRatio.value;
  const gain = ROLL_PER_LATERAL_ACCELERATION * (r * r) / Math.hypot(1 - r * r, 2 * zeta * r);
  const lag = Math.atan2(2 * zeta * r, 1 - r * r);
  return swayAmplitudeM * gain * Math.sin(phase - lag);
}

/** ローリングの軸の高さ（車両の local。レール面から、ばねの高さまで）。 */
export const BODY_ROLL_AXIS_HEIGHT_M = ROLL.rollAxisAboveRail_m.value;

/** 車体を据える3点の上がり（m）と傾き（rad）。 */
export interface BodyRide {
  /** 蛇行動・曲線の遠心力・線路の凹凸の傾きの和。 */
  rollRad: number;
  /** 距離程の大きい側の端台車の心皿。 */
  frontLiftM: number;
  /** 連接台車。 */
  centreLiftM: number;
  /** 距離程の小さい側の端台車の心皿。 */
  rearLiftM: number;
  /** 前後の車体が、心皿まわりのすき間の分だけ台車からずれた量（距離程の増える向きが正）。 */
  frontAlongM: number;
  rearAlongM: number;
}
