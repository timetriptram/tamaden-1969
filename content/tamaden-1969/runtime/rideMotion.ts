/*
 * 車体の揺れのうち、車両の寸法から決まる所（2026-12-19）。
 *
 * 揺れの大きさは、前から置いてある値のまま（根拠は無い）。ここで決めるのは
 * 2つだけ。
 *
 * 1. 左右の揺れの速さ。円すいの踏面の輪軸は、まっすぐな線路でも左右へ
 *    うねりながら進む（蛇行動）。うねり1回に進む距離（波長）は、車輪の半径・
 *    左右の車輪がレールに触れる間隔・踏面の勾配・軸距で決まり、速さによらない
 *    （Klingel の式）。だから、揺れは時間ではなく距離程で進める。
 * 2. 継目の突き上げが、運転士の所でどう出るか。車体は端台車の心皿と連接台車の
 *    2点で載っている。運転士は端台車の心皿より外にいるので、端台車が上がれば
 *    それより大きく上がり、連接台車が上がれば逆に下がる。反対の車体の端台車は、
 *    こちらの車体を持ち上げない。
 *
 * 3. ローリング（2026-12-20、作者が仮定の値で入れると決めた）。車体は、ばねの
 *    高さを軸に左右へ傾く。蛇行動で足もとが左右へ振られるのを入力にした、
 *    1自由度の揺れの、定常の答えを使う（速さと距離程だけで決まり、時間の
 *    積分が要らない）。ばねの硬さは、静たわみを置いて出す（assumed）。
 *    ばねの間隔・車体の断面・支える点の位置は、図の数字。
 *
 * 4. 上下と前後（2026-12-20、作者が入れると決めた）。
 *    - 継目：1軸が継目を越えるたびに、その軸の上のばねが車体を1回ゆする。
 *      車体は、端台車の心皿・連接台車・反対の端台車の心皿の3点の高さで据える
 *      ので、どの軸が越えたかで、上がり方と前後の傾きが決まる。
 *    - 加速・減速：重心がばねより上にあるので、加速すると後ろの支えが沈み、
 *      前の支えが浮く。連接台車は前後の車体の分が打ち消す。
 *    ばねの硬さはローリングと同じ静たわみ、継目の段の大きさは置いた値。
 *
 * 値と根拠は `REF-VEH-DEHA200-PERFORMANCE` の `ride`。ばね定数と減衰は資料が無い。
 */
import geometry from "../data/vehicles/deha200.geometry.json" with { type: "json" };
import vehicle from "../reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };
import { D_VEH_EYE, END_BOGIE_CENTER_STATION } from "./deha200Geometry.ts";
import { TS302_WHEELBASE, WHEEL_RADIUS } from "./deha200Running.ts";
import { BOGIE_CENTER_OFFSET } from "./deha200SideLayout.ts";
import { RAIL_JOINT_PITCH_M, railJointKick } from "./railJoints.ts";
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

/** 運転士の目が、端台車の心皿より外にある長さ（m）。 */
const EYE_OVERHANG_M = Math.abs(D_VEH_EYE.z) - BOGIE_CENTER_OFFSET;

/**
 * 1軸が 1 上がったとき、運転士の所がどれだけ上がるか。並びは
 * `axleRouteDistances` と同じ（距離程の大きい側の端台車の2軸・連接台車・
 * 反対の端台車の2軸）。`direction` は進む向き（+1 は距離程の増える向き）。
 *
 * 車体を、端台車の心皿と連接台車で支えた棒として解く。端台車の心皿は2軸の
 * まん中なので、1軸の上がりの半分だけ上がる。
 */
export function cabLiftPerAxle(direction: 1 | -1): number[] {
  const atPivot = 1 + EYE_OVERHANG_M / BOGIE_CENTER_OFFSET;
  const atCentre = -EYE_OVERHANG_M / BOGIE_CENTER_OFFSET;
  const leading = [atPivot / 2, atPivot / 2];
  return direction > 0 ? [...leading, atCentre, 0, 0] : [0, 0, atCentre, ...leading];
}

/**
 * 継目の突き上げが運転士の所で出る量。先頭の1軸が継目の真上にあるときを 1 と
 * する（前の大きさを保つ）。5軸それぞれの突き上げを、`cabLiftPerAxle` で足す。
 */
export function cabJointKick(axlesRouteM: ReadonlyArray<number>, direction: 1 | -1, pitchM = RAIL_JOINT_PITCH_M) {
  const lift = cabLiftPerAxle(direction);
  const unit = Math.max(...lift);
  return axlesRouteM.reduce((sum, routeM, axle) => sum + (lift[axle] / unit) * railJointKick(routeM, pitchM), 0);
}

const mm = (key: string) => (geometry.dimensions as Record<string, { value: number }>)[key].value / 1000;
const GRAVITY = 9.80665;
const ROLL = vehicle.ride.rollModel;

/**
 * 車体1つのローリングの、固有の角振動数（rad/s）。
 *
 * - ばねは、どれも同じ静たわみ δ だけ沈んでいると置く。支える点 i が受け持つ
 *   重さの割合を s_i、ばねの左右の間隔の半分を b_i とすると、傾きを戻す硬さは
 *   (g/δ)·Σ s_i·b_i²（車体の重さ当たり）。
 * - 重さの割合は、長さ方向に一様な車体を、端台車の心皿と連接台車の2点で支えた
 *   ときの値。
 * - 重心がばねの上 h にあるので、傾くと重さが倒す向きに働く（−g·h）。
 * - 回りにくさは、車体の断面を一様な箱と見た k² = (幅²＋高さ²)/12 に、h² を足す。
 * 重さそのものは式から消える。
 */
export function bodyRollNaturalRadS() {
  const span = BOGIE_CENTER_OFFSET;
  const centreOfBody = mm("bodyUnitReferenceLength") / 2 - END_BOGIE_CENTER_STATION;
  const centreShare = centreOfBody / span;
  const endShare = 1 - centreShare;
  const endHalf = mm("endBogieBolsterSpringLateralCentres") / 2;
  const centreHalf = mm("articulationBogieBearingCentres") / 2;
  const restoring = (GRAVITY / ROLL.staticDeflection_m.value) * (endShare * endHalf ** 2 + centreShare * centreHalf ** 2);
  const h = ROLL.centreOfGravityAboveSprings_m.value;
  return Math.sqrt((restoring - GRAVITY * h) / (rollGyrationSquared() + h * h));
}

function rollGyrationSquared() {
  return (mm("bodyWidth") ** 2 + mm("bodySectionHeight") ** 2) / 12;
}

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
  const h = ROLL.centreOfGravityAboveSprings_m.value;
  const gain = (h / (rollGyrationSquared() + h * h)) * (r * r) / Math.hypot(1 - r * r, 2 * zeta * r);
  const lag = Math.atan2(2 * zeta * r, 1 - r * r);
  return swayAmplitudeM * gain * Math.sin(phase - lag);
}

/** ローリングの軸の高さ（車両の local。レール面から、ばねの高さまで）。 */
export const BODY_ROLL_AXIS_HEIGHT_M = ROLL.rollAxisAboveRail_m.value;

const VERTICAL = vehicle.ride.verticalModel;
/** 上下の固有の角振動数（rad/s）。静たわみ δ のばねに載った重さは √(g/δ) で揺れる。 */
export const BODY_BOUNCE_NATURAL_RAD_S = Math.sqrt(GRAVITY / ROLL.staticDeflection_m.value);

/**
 * 1軸が継目を越えてから `sinceM` 進んだ時の、その軸の上の車体の上下（m）。
 *
 * 継目は浅いくぼみ（深さ D、長さ ℓ）。車輪がくぼみを通る時間 ℓ/v は、ばねの上の
 * 揺れの周期より短いので、車体には短い突きとして入り、あとは固有の揺れで
 * 収まる。遅いほど、くぼみに長くいるので大きく、くぼみの深さより大きくはならない。
 * 時間は 進んだ長さ÷速さ で出す（速さはゆっくり変わるので、足りる）。
 */
export function jointBounceM(sinceM: number, speedMs: number) {
  const v = Math.abs(speedMs);
  if (v < 0.5 || sinceM < 0) return 0;
  const zeta = ROLL.dampingRatio.value;
  const wn = BODY_BOUNCE_NATURAL_RAD_S;
  const wd = wn * Math.sqrt(1 - zeta * zeta);
  // 半波の正弦の形のくぼみの面積（2/π·D·ℓ/v）を、突きの大きさにする。
  const amplitude = VERTICAL.jointDip_m.value * Math.min(1, ((2 / Math.PI) * wn * VERTICAL.jointDipLength_m.value) / v);
  const t = sinceM / v;
  return -amplitude * Math.exp(-zeta * wn * t) * Math.sin(wd * t);
}

/** 車体を据える3点の上がり（m）と傾き（rad）。 */
export interface BodyRide {
  rollRad: number;
  /** 距離程の大きい側の端台車の心皿。 */
  frontLiftM: number;
  /** 連接台車。 */
  centreLiftM: number;
  /** 距離程の小さい側の端台車の心皿。 */
  rearLiftM: number;
}

/**
 * 継目と加速・減速で、車体を支える3点が上下する量。`axlesRouteM` は
 * `axleRouteDistances` の並び。`accelerationAlongRouteMs2` は距離程の増える向きを正に取る。
 */
export function supportLifts(
  axlesRouteM: ReadonlyArray<number>,
  direction: 1 | -1,
  speedMs: number,
  accelerationAlongRouteMs2: number,
  pitchM = RAIL_JOINT_PITCH_M,
) {
  const bounce = (routeM: number) => {
    const along = (((routeM * direction) % pitchM) + pitchM) % pitchM;
    // 直前の継目と、その1つ前の継目の揺れの残り。
    return jointBounceM(along, speedMs) + jointBounceM(along + pitchM, speedMs);
  };
  const [a0, a1, centre, a3, a4] = axlesRouteM.map(bounce);
  // 加速で前後の支えに移る重さ：m·a·h/L。その支えのばねは、受け持つ重さの割合 s で
  // 硬さが決まる（s·m·g/δ）ので、沈む量は (a·h/(g·L))·δ/s。重さは式から消える。
  const endShare = 1 - (mm("bodyUnitReferenceLength") / 2 - END_BOGIE_CENTER_STATION) / BOGIE_CENTER_OFFSET;
  const transfer =
    ((accelerationAlongRouteMs2 * ROLL.centreOfGravityAboveSprings_m.value) / (GRAVITY * BOGIE_CENTER_OFFSET)) *
    (ROLL.staticDeflection_m.value / endShare);
  return {
    frontLiftM: (a0 + a1) / 2 + transfer,
    centreLiftM: centre,
    rearLiftM: (a3 + a4) / 2 - transfer,
  };
}
