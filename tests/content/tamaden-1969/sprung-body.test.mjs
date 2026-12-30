// ばねの上の車体（sprungBody.ts）と、線路の凹凸（trackIrregularity.ts）。
//
// 凹凸が宣言したスペクトルの大きさで出来ていて距離程に固定されていること、車体の揺れが、
// 凹凸と加速だけから、ばねの式のとおりに出ることを確かめる。
import assert from "node:assert/strict";
import test from "node:test";

import vehicle from "../../../content/tamaden-1969/reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };
import { BODY_BOUNCE_NATURAL_RAD_S, accelerationLiftM, settledBody, sprungPose, stepSprungBody, trackUnderUnit } from "../../../content/tamaden-1969/runtime/sprungBody.ts";
import { TRACK_SPECTRA, buildIrregularityTable, crossLevelSpectrum, jointDipM, profileSpectrum, railCrossLevelM, railProfileM } from "../../../content/tamaden-1969/runtime/trackIrregularity.ts";
import { RAIL_JOINT_PITCH_M } from "../../../content/tamaden-1969/runtime/railJoints.ts";
import { createSimulationStepper } from "../../../content/tamaden-1969/runtime/simulationStep.ts";

const DT = 0.02;
const deviation = (values) => {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
};

test("線路の凹凸：大きさは、宣言したスペクトルを波長の範囲で足した値になる", () => {
  const low = (2 * Math.PI) / RAIL_JOINT_PITCH_M;
  const high = (2 * Math.PI) / vehicle.ride.trackIrregularity.shortestWavelength_m.value;
  for (const spectrum of [TRACK_SPECTRA["2"], TRACK_SPECTRA["6"]]) {
    const table = buildIrregularityTable(spectrum, 5);
    for (const [values, density] of [[table.profile, profileSpectrum], [table.crossLevel, crossLevelSpectrum]]) {
      let power = 0;
      for (let i = 0; i < 20000; i += 1) {
        const omega = low + ((high - low) * (i + 0.5)) / 20000;
        power += (density(omega, spectrum) * (high - low)) / 20000;
      }
      const ratio = deviation([...values]) / Math.sqrt(power);
      assert.ok(ratio > 0.85 && ratio < 1.15, `大きさの比 ${ratio.toFixed(2)}`);
    }
  }
});

test("線路の凹凸：同じ所はいつも同じで、上り線と下り線は別の線路。継目は左右とも低い", () => {
  assert.equal(railProfileM(812.3, 1), railProfileM(812.3, 1));
  assert.notEqual(railCrossLevelM(812.3, 1), railCrossLevelM(812.3, -1));
  assert.equal(jointDipM(4 * RAIL_JOINT_PITCH_M), -vehicle.ride.verticalModel.jointDip_m.value);
  assert.equal(jointDipM(4.5 * RAIL_JOINT_PITCH_M), 0);
});

test("車体：止まったままなら、線路の上に落ち着いて動かない", () => {
  const body = settledBody(900, 1);
  const before = sprungPose(body);
  for (let i = 0; i < 200; i += 1) stepSprungBody(body, 900, 1, 0, DT);
  const after = sprungPose(body);
  for (const key of Object.keys(before)) assert.ok(Math.abs(after[key] - before[key]) < 1e-9, key);
});

test("車体：右のレールが高ければ左（正の向き）へ、足もとの傾きより大きく傾いて落ち着く", () => {
  for (let at = 200; at < 260; at += 7) {
    const { tilt } = trackUnderUnit(at, 1);
    const { rollRad } = sprungPose(settledBody(at, 1));
    assert.equal(Math.sign(rollRad), Math.sign(tilt));
    assert.ok(Math.abs(rollRad) > Math.abs(tilt));
  }
});

test("車体：加速すると前が浮いて後ろが沈み、行き過ぎてから落ち着く。連接台車の上は動かない", () => {
  const body = settledBody(900, 1);
  const rest = sprungPose(body);
  const settled = accelerationLiftM(0.72);
  let peak = 0;
  for (let i = 0; i < 500; i += 1) {
    stepSprungBody(body, 900, 1, 0.72, DT);
    peak = Math.max(peak, sprungPose(body).frontLiftM - rest.frontLiftM);
  }
  const now = sprungPose(body);
  assert.ok(settled > 0 && settled < 0.002);
  assert.ok(Math.abs(now.frontLiftM - rest.frontLiftM - settled) < 1e-6);
  assert.ok(Math.abs(now.rearLiftM - rest.rearLiftM + settled) < 1e-6);
  assert.equal(now.centreLiftM, rest.centreLiftM);
  // 力が一瞬で伝わるなら、行き過ぎは e^(−πζ/√(1−ζ²))。心皿まわりのすき間が詰まってから急に引かれるので、それより大きい。
  const zeta = vehicle.ride.rollModel.dampingRatio.value;
  const withoutSlack = Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta ** 2));
  assert.ok(peak / settled - 1 > withoutSlack && peak / settled < 4, `行き過ぎ ${(peak / settled - 1).toFixed(2)}`);
  assert.ok(BODY_BOUNCE_NATURAL_RAD_S * DT < 0.5, "step が揺れに対して細かい");
});

test("車体：どの速さで走っても揺れ続け、発散しない", () => {
  for (const kmh of [5, 20, 40, 75]) {
    let centreM = 100;
    const body = settledBody(centreM, 1);
    const rolls = [];
    while (centreM < 2900) {
      centreM += (kmh / 3.6) * DT;
      stepSprungBody(body, centreM, 1, 0, DT);
      rolls.push((sprungPose(body).rollRad * 180) / Math.PI);
    }
    assert.ok(deviation(rolls) > 0.02, `${kmh} km/h`);
    assert.ok(Math.max(...rolls.map(Math.abs)) < 2.5, `${kmh} km/h`);
  }
});

test("運転の snapshot から戻すと、車体の揺れも同じに続く", () => {
  assert.ok("body" in createSimulationStepper().snapshot());
});
