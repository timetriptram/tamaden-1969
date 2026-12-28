// 車体の揺れのうち、寸法から決まる所（rideMotion.ts）。
//
// 蛇行動の波長が Klingel の式のとおり車輪・軌間・軸距から出ること、継目の
// 突き上げが運転士の所で、車体を2点で支えた棒のとおりに出ることを確かめる。
import assert from "node:assert/strict";
import test from "node:test";

import vehicle from "../../../content/tamaden-1969/reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };
import { bodyRollNaturalRadS } from "../../../content/tamaden-1969/runtime/bodyRollSpring.ts";
import { D_VEH_EYE } from "../../../content/tamaden-1969/runtime/deha200Geometry.ts";
import { TS302_WHEELBASE, WHEEL_RADIUS } from "../../../content/tamaden-1969/runtime/deha200Running.ts";
import { BOGIE_CENTER_OFFSET } from "../../../content/tamaden-1969/runtime/deha200SideLayout.ts";
import { RAIL_JOINT_PITCH_M, axleRouteDistances } from "../../../content/tamaden-1969/runtime/railJoints.ts";
import {
  CENTRE_AXLE_HUNTING_WAVELENGTH_M,
  END_BOGIE_HUNTING_WAVELENGTH_M,
  cabJointKick,
  BODY_BOUNCE_NATURAL_RAD_S,
  bodyRollRad,
  cabLiftPerAxle,
  huntingPhases,
  jointBounceM,
  supportLifts,
} from "../../../content/tamaden-1969/runtime/rideMotion.ts";
import { RAIL_HALF_GAUGE_M } from "../../../content/tamaden-1969/runtime/trackGeometry.ts";

test("蛇行動の波長：輪軸1本は 2π√(r·e/γ)、2軸の台車は軸距の分だけ長い", () => {
  const e = RAIL_HALF_GAUGE_M + vehicle.ride.railHeadWidth_m.value / 2;
  const wheelset = 2 * Math.PI * Math.sqrt((WHEEL_RADIUS * e) / vehicle.ride.treadConicity.value);
  assert.ok(Math.abs(CENTRE_AXLE_HUNTING_WAVELENGTH_M - wheelset) < 1e-9);
  const bogie = wheelset * Math.hypot(1, TS302_WHEELBASE / 2 / e);
  assert.ok(Math.abs(END_BOGIE_HUNTING_WAVELENGTH_M - bogie) < 1e-9);
  assert.ok(END_BOGIE_HUNTING_WAVELENGTH_M > CENTRE_AXLE_HUNTING_WAVELENGTH_M);
  // 最高運転速度 40 km/h で、同じ頃の本が言う左右の動揺（1〜2 c/s）より遅い側、0.5〜1 Hz に入る。
  const hz = 40 / 3.6 / END_BOGIE_HUNTING_WAVELENGTH_M;
  assert.ok(hz > 0.5 && hz < 1, `40 km/h で ${hz.toFixed(2)} Hz`);
});

test("蛇行動の位相：波長だけ進むと1回りする。速さと時間によらない", () => {
  const a = huntingPhases(100, 93);
  const b = huntingPhases(100 + END_BOGIE_HUNTING_WAVELENGTH_M, 93 + CENTRE_AXLE_HUNTING_WAVELENGTH_M);
  assert.ok(Math.abs(b.endBogie - a.endBogie - 2 * Math.PI) < 1e-9);
  assert.ok(Math.abs(b.centreAxle - a.centreAxle - 2 * Math.PI) < 1e-9);
});

test("継目の突き上げ：端台車が上がれば運転士の所はそれより上がり、連接台車が上がれば下がる", () => {
  const overhang = Math.abs(D_VEH_EYE.z) - BOGIE_CENTER_OFFSET;
  assert.ok(overhang > 0, "運転士の目は端台車の心皿より外にある");
  for (const direction of [1, -1]) {
    const lift = cabLiftPerAxle(direction);
    const leading = direction > 0 ? [0, 1] : [3, 4];
    const trailing = direction > 0 ? [3, 4] : [0, 1];
    // 端台車の2軸がそろって 1 上がると、心皿が 1 上がり、運転士の所は 1 + 外に出た長さの比。
    assert.ok(Math.abs(lift[leading[0]] + lift[leading[1]] - (1 + overhang / BOGIE_CENTER_OFFSET)) < 1e-9);
    assert.ok(lift[2] < 0);
    assert.deepEqual(trailing.map((axle) => lift[axle]), [0, 0]);
    // 5軸がそろって 1 上がれば、車体はそのまま 1 上がる。反対の端台車の分は、連接台車を通して入る。
    assert.ok(Math.abs(lift[leading[0]] + lift[leading[1]] + lift[2] - 1) < 1e-9);
  }
});

test("継目の突き上げ：先頭の軸が継目の真上で 1、連接台車が真上のときは負、反対の端台車では 0", () => {
  const axlesAt = (centreM) => axleRouteDistances(centreM + BOGIE_CENTER_OFFSET, centreM, centreM - BOGIE_CENTER_OFFSET, TS302_WHEELBASE);
  const joint = 8 * RAIL_JOINT_PITCH_M;
  const half = TS302_WHEELBASE / 2;
  // 上り向き（+1）：先頭は並びの0番。1.5 m 後ろの2軸目の裾（約 0.03）が重なる。
  assert.ok(Math.abs(cabJointKick(axlesAt(joint - BOGIE_CENTER_OFFSET - half), 1) - 1) < 0.05);
  assert.ok(cabJointKick(axlesAt(joint), 1) < -0.1);
  assert.ok(Math.abs(cabJointKick(axlesAt(joint + BOGIE_CENTER_OFFSET + half), 1)) < 1e-6);
  // 下り向き（−1）：先頭は並びの4番。
  assert.ok(Math.abs(cabJointKick(axlesAt(joint + BOGIE_CENTER_OFFSET + half), -1) - 1) < 0.05);
  assert.ok(Math.abs(cabJointKick(axlesAt(joint - BOGIE_CENTER_OFFSET - half), -1)) < 1e-6);
});

test("ローリング：固有の揺れは、止まっている車体を傾けて戻る速さ。蛇行動と重なる速さで傾きが一番大きい", () => {
  const naturalHz = bodyRollNaturalRadS() / (2 * Math.PI);
  // 置いた静たわみ（同じ頃の電車の幅のまん中）で、同じ頃の本が言う下心ローリング（1 c/s 前後）より遅い側。
  assert.ok(naturalHz > 0.4 && naturalHz < 1.2, `固有の揺れ ${naturalHz.toFixed(2)} Hz`);
  const amplitudeAt = (kmh) => {
    let peak = 0;
    for (let i = 0; i < 360; i += 1) peak = Math.max(peak, Math.abs(bodyRollRad(kmh / 3.6, (i / 180) * Math.PI, 0.018)));
    return peak;
  };
  const resonantKmh = naturalHz * END_BOGIE_HUNTING_WAVELENGTH_M * 3.6;
  assert.ok(amplitudeAt(resonantKmh) > amplitudeAt(resonantKmh * 0.5));
  assert.ok(amplitudeAt(resonantKmh) > amplitudeAt(resonantKmh * 1.6));
  // 止まっていれば傾かない。ゆっくりなら、ほとんど傾かない。
  assert.equal(bodyRollRad(0, 1, 0.018), 0);
  assert.ok(amplitudeAt(5) < amplitudeAt(40) / 10);
  // 最高運転速度 40 km/h で、傾きは 2° より小さい（車体が倒れるような値にならない）。
  assert.ok(amplitudeAt(40) < (2 * Math.PI) / 180, `40 km/h で ${((amplitudeAt(40) * 180) / Math.PI).toFixed(2)}°`);
});

test("ローリング：揺れの大きさに比例し、速さが上がるほど足もとの振れに遅れる", () => {
  const a = bodyRollRad(8, 0.7, 0.01);
  const b = bodyRollRad(8, 0.7, 0.02);
  assert.ok(Math.abs(b - 2 * a) < 1e-12);
  // 足もとが一番右に来た時（位相 π/2）の傾き：遅い時はほぼ同時に一番大きく、速い時は遅れて小さい側にいる。
  const slow = bodyRollRad(2, Math.PI / 2, 0.018) / Math.max(...[...Array(360)].map((_, i) => Math.abs(bodyRollRad(2, (i / 180) * Math.PI, 0.018))));
  const fast = bodyRollRad(20, Math.PI / 2, 0.018) / Math.max(...[...Array(360)].map((_, i) => Math.abs(bodyRollRad(20, (i / 180) * Math.PI, 0.018))));
  assert.ok(slow > 0.98);
  assert.ok(fast < slow);
});

test("継目の上下：越えた直後は 0 から沈み、固有の揺れで収まる。くぼみの深さより大きくならず、遅いほど大きい", () => {
  const dip = vehicle.ride.verticalModel.jointDip_m.value;
  const peak = (speedMs) => {
    let worst = 0;
    for (let since = 0; since < 25; since += 0.02) worst = Math.max(worst, Math.abs(jointBounceM(since, speedMs)));
    return worst;
  };
  assert.ok(Math.abs(jointBounceM(0, 10)) < 1e-15);
  assert.ok(jointBounceM(0.5, 10) < 0, "くぼみへ落ちるので、まず沈む");
  for (const kmh of [10, 20, 40]) assert.ok(peak(kmh / 3.6) <= dip + 1e-12);
  assert.ok(peak(20 / 3.6) >= peak(40 / 3.6));
  // 40 km/h で、次の継目（25 m 先）までに、ほぼ収まっている。
  assert.ok(Math.abs(jointBounceM(25, 40 / 3.6)) < peak(40 / 3.6) / 20);
  // 揺れの速さは固有の揺れ：半周期ぶん進むと向きが返る。
  const v = 40 / 3.6;
  const halfPeriodM = (Math.PI / (BODY_BOUNCE_NATURAL_RAD_S * Math.sqrt(1 - vehicle.ride.rollModel.dampingRatio.value ** 2))) * v;
  assert.ok(jointBounceM(halfPeriodM * 0.5, v) < 0 && jointBounceM(halfPeriodM * 1.5, v) > 0);
  assert.ok(Math.abs(jointBounceM(3, 0)) < 1e-15);
});

test("支えの上下：越えた軸の上の支えだけが動き、加速では前が浮いて後ろが沈み、連接台車は動かない", () => {
  const axlesAt = (centreM) => axleRouteDistances(centreM + BOGIE_CENTER_OFFSET, centreM, centreM - BOGIE_CENTER_OFFSET, TS302_WHEELBASE);
  const joint = 8 * RAIL_JOINT_PITCH_M;
  const v = 40 / 3.6;
  // 上り向きで、連接台車の軸が継目を 2 m 過ぎた所。端台車の軸は、前の継目から 7 m 以上先で、揺れはほぼ残っていない。
  const centreJustOver = supportLifts(axlesAt(joint + 2), 1, v, 0);
  assert.ok(Math.abs(centreJustOver.centreLiftM) > 5 * Math.abs(centreJustOver.frontLiftM));
  // 下り向きでは、距離程の小さい方へ進む。継目を 2 m 過ぎた所は joint − 2。
  const down = supportLifts(axlesAt(joint - 2), -1, v, 0);
  assert.ok(Math.abs(down.centreLiftM - centreJustOver.centreLiftM) < 1e-9);
  // 加速だけ（継目の揺れが無いよう、止まる寸前の速さで）。
  const accel = supportLifts(axlesAt(joint + 12), 1, 0.1, 0.72);
  assert.ok(accel.frontLiftM > 0 && accel.rearLiftM < 0);
  assert.ok(Math.abs(accel.frontLiftM + accel.rearLiftM) < 1e-12);
  assert.ok(Math.abs(accel.centreLiftM) < 1e-15);
  // 起動加速度（2.6 km/h/s）で、心皿の上下は 2 mm より小さい。
  assert.ok(accel.frontLiftM < 0.002, `${(accel.frontLiftM * 1000).toFixed(2)} mm`);
});
