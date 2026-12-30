// 車体の揺れのうち、寸法から決まる所（rideMotion.ts）。
//
// 蛇行動の波長が Klingel の式のとおり車輪・軌間・軸距から出ること、蛇行動の
// ローリングが、揺れの重なる速さで一番大きくなることを確かめる。
import assert from "node:assert/strict";
import test from "node:test";

import vehicle from "../../../content/tamaden-1969/reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };
import { bodyRollNaturalRadS } from "../../../content/tamaden-1969/runtime/bodyRollSpring.ts";
import { TS302_WHEELBASE, WHEEL_RADIUS } from "../../../content/tamaden-1969/runtime/deha200Running.ts";
import {
  CENTRE_AXLE_HUNTING_WAVELENGTH_M,
  END_BOGIE_HUNTING_WAVELENGTH_M,
  bodyRollRad,
  huntingPhases,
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

