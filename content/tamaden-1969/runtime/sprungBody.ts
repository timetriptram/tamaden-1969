/*
 * ばねの上の車体（2026-12-30、作者「車体自体もバネ上でゆれるのでは」）。three.js には依存しない。
 *
 * 車体は、端台車の心皿・連接台車・反対の端台車の心皿の3点で、ばねに載っている。
 * 線路の凹凸（trackIrregularity.ts）を5軸が踏んだ分と、加速・減速で移る重さを力にして、
 * 運転の step（0.02 s）ごとに、ばねと減衰の式で積み上げる。視点は別に動かさない。
 * 運転席と客席の目は車体に付いているので、車体と一緒に動く。
 *
 * - 上下：支えごとに y'' = ω²(z − y) + 2ζω(z' − y')。z は、その台車の軸が踏んだ高さの平均。
 *   どの支えも受け持つ重さに合わせて同じだけ沈んでいると置くので、ω = √(g/δ) は同じになる。
 * - 前後の傾き：加速すると、重心がばねより上にある分だけ、前の支えが浮き、後ろが沈む。
 *   段が進む・ノッチを切る・止まるときの力の跳ねは、行き過ぎて戻る揺れになる。
 * - 左右の傾き：左右のレールの高さの差で、ばねの足もとが傾いた分。式は bodyRollSpring.ts の
 *   ばねと同じ。蛇行動と曲線の遠心力の傾きとは、足し算でよい（どれも同じ線形の式の答え）。
 *
 * 値と根拠は `REF-VEH-DEHA200-PERFORMANCE` の `ride`。
 */
import vehicle from "../reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };
import { CENTRE_SHARE, END_BOGIE_SHARE, ROLL_PER_LATERAL_ACCELERATION, bodyRollNaturalRadS } from "./bodyRollSpring.ts";
import { TS302_WHEELBASE } from "./deha200Running.ts";
import { BOGIE_CENTER_OFFSET } from "./deha200SideLayout.ts";
import { restingSlack, stepPivotSlack, type PivotKnock, type PivotSlack } from "./pivotSlack.ts";
import { axleRouteDistances } from "./railJoints.ts";
import { RAIL_HALF_GAUGE_M } from "./trackGeometry.ts";
import { railCrossLevelM, railProfileM } from "./trackIrregularity.ts";

const GRAVITY = 9.80665;
const ROLL = vehicle.ride.rollModel;
const ZETA = ROLL.dampingRatio.value;
/** 上下の固有の角振動数（rad/s）。静たわみ δ のばねに載った重さは √(g/δ) で揺れる。 */
export const BODY_BOUNCE_NATURAL_RAD_S = Math.sqrt(GRAVITY / ROLL.staticDeflection_m.value);
const ROLL_NATURAL_RAD_S = bodyRollNaturalRadS();
const CONTACT_SPACING_M = 2 * RAIL_HALF_GAUGE_M + vehicle.ride.railHeadWidth_m.value;

/** ばねに載った1つの動き：今の値・速さ・直前の足もと。 */
interface Sprung { at: number; rate: number; foot: number }
export interface SprungBody { front: Sprung; centre: Sprung; rear: Sprung; roll: Sprung; slack: PivotSlack }

/** 車体の3点の上がり（m）、凹凸による左右の傾き（rad）、台車から見た前後の車体のずれ（m、距離程の増える向きが正）。 */
export interface SprungPose { frontLiftM: number; centreLiftM: number; rearLiftM: number; rollRad: number; frontAlongM: number; rearAlongM: number }

/** 5軸が踏んでいる線路を、支え3点の高さと、足もとの左右の傾きにする。 */
export function trackUnderUnit(centreM: number, track: 1 | -1) {
  const axles = axleRouteDistances(centreM + BOGIE_CENTER_OFFSET, centreM, centreM - BOGIE_CENTER_OFFSET, TS302_WHEELBASE);
  const [z0, z1, z2, z3, z4] = axles.map((routeM) => railProfileM(routeM, track));
  const [c0, c1, c2, c3, c4] = axles.map((routeM) => railCrossLevelM(routeM, track));
  // 右が高いと、頭は左へ倒れる。車両の local の +Z まわりの回転で、曲線の傾き（右曲がりで左へ倒れる）と同じ正。
  const crossLevel = (END_BOGIE_SHARE * (c0 + c1 + c3 + c4)) / 4 + CENTRE_SHARE * c2;
  return { front: (z0 + z1) / 2, centre: z2, rear: (z3 + z4) / 2, tilt: crossLevel / CONTACT_SPACING_M };
}

/**
 * 加速で前後の支えに移る重さが、ばねを伸び縮みさせる量（m）。移る重さは m·a·h/L、支えのばねは
 * 受け持つ重さの割合 s で硬さが決まる（s·m·g/δ）ので、(a·h/(g·L))·δ/s。車体の重さは式から消える。
 */
export const accelerationLiftM = (accelerationAlongRouteMs2: number) => (
  ((accelerationAlongRouteMs2 * ROLL.centreOfGravityAboveSprings_m.value) / (GRAVITY * BOGIE_CENTER_OFFSET))
  * (ROLL.staticDeflection_m.value / END_BOGIE_SHARE)
);

/** 線路の上に落ち着いている車体。走り出しやワープの先は、ここから始める。 */
export function settledBody(centreM: number, track: 1 | -1): SprungBody {
  const under = trackUnderUnit(centreM, track);
  const rest = (foot: number): Sprung => ({ at: foot, rate: 0, foot });
  const roll = rest(under.tilt);
  roll.at = under.tilt * ROLL_STATIC_GAIN;
  return { front: rest(under.front), centre: rest(under.centre), rear: rest(under.rear), roll, slack: restingSlack() };
}

/** 傾くと、重心の重さがさらに倒す。その分だけ、足もとの傾きより大きく傾いて落ち着く。 */
const TOPPLING = GRAVITY * ROLL_PER_LATERAL_ACCELERATION;
const ROLL_STATIC_GAIN = (ROLL_NATURAL_RAD_S ** 2 + TOPPLING) / ROLL_NATURAL_RAD_S ** 2;

function advance(part: Sprung, foot: number, push: number, omega: number, gain: number, dt: number) {
  const footRate = (foot - part.foot) / dt;
  part.foot = foot;
  part.rate += (omega * omega * (gain * foot + push - part.at) + 2 * ZETA * omega * (footRate - part.rate)) * dt;
  part.at += part.rate * dt;
}

/**
 * `dt` 秒だけ進める。`accelerationAlongRouteMs2` は台車の加速度で、距離程の増える向きを正に取る。車体は、
 * 心皿まわりのすき間（pivotSlack.ts）が詰まってから引かれるので、前後の傾きは車体自身の加速度で決まる。
 * すき間が詰まった当たりを返す。
 */
export function stepSprungBody(body: SprungBody, centreM: number, track: 1 | -1, accelerationAlongRouteMs2: number, dt: number): PivotKnock[] {
  const under = trackUnderUnit(centreM, track);
  const pulled = stepPivotSlack(body.slack, accelerationAlongRouteMs2, dt);
  advance(body.front, under.front, accelerationLiftM(pulled.frontAccelerationMs2), BODY_BOUNCE_NATURAL_RAD_S, 1, dt);
  advance(body.centre, under.centre, 0, BODY_BOUNCE_NATURAL_RAD_S, 1, dt);
  advance(body.rear, under.rear, -accelerationLiftM(pulled.rearAccelerationMs2), BODY_BOUNCE_NATURAL_RAD_S, 1, dt);
  advance(body.roll, under.tilt, 0, ROLL_NATURAL_RAD_S, ROLL_STATIC_GAIN, dt);
  return pulled.knocks;
}

export const sprungPose = (body: SprungBody): SprungPose => ({
  frontLiftM: body.front.at, centreLiftM: body.centre.at, rearLiftM: body.rear.at, rollRad: body.roll.at,
  frontAlongM: body.slack.front.at, rearAlongM: body.slack.rear.at,
});
