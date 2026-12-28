// デハ200形の運動モデル（直巻電動機・電動カム軸20段・SME-D）。
//
// 数値は REF-VEH-DEHA200-PERFORMANCE が正本。ここでは「二次資料の諸元と
// 食い違わないこと」と「運転の手応えとして要る性質」を、runtimeを動かさずに
// 確かめる。
import assert from "node:assert/strict";
import test from "node:test";

import vehicle from "../../../content/tamaden-1969/reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };
import interiorLayout from "../../../content/tamaden-1969/reference/annotations/REF-VEH-DEHA200-INTERIOR-LAYOUT.json" with { type: "json" };
import { AMMETER_DIAL, ammeterNeedleDegrees } from "../../../content/tamaden-1969/runtime/deha200CabDetail.ts";
import {
  CAM_STEPS,
  TRACTION_CONSTANTS,
  ammeterCurrentA,
  createTractionState,
  dynamicBrakeAvailableN,
  forceAtCurrentN,
  motorForceN,
  motorRps,
  runningResistanceMs2,
  spottingStep,
  stepTraction,
} from "../../../content/tamaden-1969/runtime/tractionModel.ts";
import { ROUTE_LENGTH, gradeFor } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";

const STEP = 0.02;
/** ブレーキ弁の電制1〜3の指令。 */
const DYNAMIC_STEP_COMMANDS = interiorLayout.cab.brakeValve.commandAtDynamicSteps;
const run = (state, input, seconds, onStep) => {
  for (let t = 0; t < seconds; t += STEP) {
    stepTraction(state, { notch: 0, brakeCommand: 0, emergency: false, gradePercent: 0, direction: 1, ...input }, STEP);
    onStep?.(state, t);
  }
  return state;
};
const released = () => {
  const state = createTractionState();
  state.bcKpa = 0;
  return state;
};

test("諸元は資料から読んだ値で、モデルの値は確かさの4語で分けてある", () => {
  assert.equal(vehicle.performance.maxOperatingSpeedKmh.value, 40);
  assert.equal(vehicle.performance.maxStartingAccelerationKmhS.value, 2.6);
  assert.equal(vehicle.control.powerNotches.value, 4);
  assert.equal(vehicle.control.powerStepsInternal.value, CAM_STEPS);
  assert.deepEqual(vehicle.traction.gearTeeth.value, [13, 37, 64]);
  assert.match(vehicle.brake.system.value, /SME-D/);
  // 資料から読んだ値は observed。
  for (const field of [vehicle.unit.unitMassT, vehicle.traction.motorRatedKw, vehicle.traction.wheelDiameterMm]) {
    assert.equal(field.basis, "observed");
  }
  // 確かさは principles.md の4語だけ。値が無い所は、探して決まらなかった undetermined。
  const words = new Set(["observed", "inferred", "assumed", "undetermined"]);
  const walk = (node, path) => {
    if (!node || typeof node !== "object") return;
    if ("basis" in node) {
      assert.ok(words.has(node.basis), `${path}: ${node.basis}`);
      if (node.value === null) assert.equal(node.basis, "undetermined", path);
    }
    for (const [key, child] of Object.entries(node)) walk(child, `${path}.${key}`);
  };
  walk(vehicle, "vehicle");
  // ブレーキと走行抵抗のモデルの値で observed と言えるのは、資料の名前を挙げた物だけ（ブレーキは『三菱電機』1959年2月号の図）。
  for (const group of [vehicle.model.brake, vehicle.model.runningResistance]) {
    for (const [key, field] of Object.entries(group)) {
      if (typeof field === "object" && field && "value" in field && field.basis === "observed") {
        assert.ok(vehicle.sources.some((source) => source.id === field.sourceId), `${key}: observed なのに出典が無い`);
      }
    }
  }
  assert.equal(TRACTION_CONSTANTS.notchStepLimit.length, 5);
  assert.equal(TRACTION_CONSTANTS.notchStepLimit[4], CAM_STEPS);
  // 2ノッチで最終段に達し、2〜4ノッチは限流値で加速度を変える（observed）。
  assert.equal(vehicle.control.notchProgression.basis, "observed");
  assert.deepEqual(TRACTION_CONSTANTS.notchStepLimit.slice(2), [CAM_STEPS, CAM_STEPS, CAM_STEPS]);
  const limits = TRACTION_CONSTANTS.notchCurrentLimitA;
  assert.ok(limits[2] < limits[3] && limits[3] < limits[4]);
});

// 主電動機の1時間定格（二次資料）：端子 275 V・160 A・1,500 rpm で、編成の引張力 1,880 kg・29.3 km/h。
// 回転数と速度は車輪 510 mm・歯車比 64/13 で結ばれ、引張力は 160 A でこの値になる。
test("主電動機の定格の点が、回転数・速度・引張力で食い違わない", () => {
  const ratedKmh = vehicle.traction.motorRatedSpeedKmh.value;
  assert.ok(Math.abs(motorRps(ratedKmh) * 60 - vehicle.traction.motorRatedRpm.value) < 5, `${motorRps(ratedKmh) * 60} rpm`);
  const ratedN = vehicle.traction.ratedTractiveEffortKgf.value * 9.80665;
  assert.ok(Math.abs(forceAtCurrentN(vehicle.traction.motorRatedCurrentA.value, ratedKmh) - ratedN) < 1, "定格の電流で定格引張力");
  // 定格引張力×定格速度は 4×38 kW と1〜2%で合う。
  const powerKw = ratedN * (ratedKmh / 3.6) / 1000;
  const ratedKw = vehicle.traction.motorRatedKw.value * vehicle.traction.motorCount.value;
  assert.ok(Math.abs(powerKw / ratedKw - 1) < 0.02, `${powerKw} kW`);
});

test("P4の最大加速度は約2.6 km/h/sで、平坦なら40 km/hを超えられる", () => {
  let maxAccel = 0;
  let reached40At = null;
  run(released(), { notch: 4 }, 60, (state, t) => {
    maxAccel = Math.max(maxAccel, state.accelerationMs2 * 3.6);
    if (reached40At === null && state.speedKmh >= 40) reached40At = t;
  });
  assert.ok(Math.abs(maxAccel - 2.6) < 0.2, `max ${maxAccel}`);
  assert.ok(reached40At !== null && reached40At < 35, `40 km/h at ${reached40At}`);
});

test("カム軸はノッチの上限まで1段ずつ自動で進み、P1は1段目に留まり、P2から最終段まで進む", () => {
  for (const [notch, limit] of [[1, 1], [2, 20], [3, 20], [4, 20]]) {
    const steps = [];
    const state = run(released(), { notch }, 60, (s) => { if (steps.at(-1) !== s.camStep) steps.push(s.camStep); });
    assert.equal(state.camStep, limit, `P${notch}`);
    // 飛ばさずに1段ずつ。
    for (let i = 1; i < steps.length; i += 1) assert.equal(steps[i] - steps[i - 1], 1);
    assert.equal(state.events.camAdvance, limit - 1);
    assert.equal(state.events.lineBreakerClose, 1);
  }
});

test("P2・P3・P4は限流値の違いで加速度が違い、P4ほど早く20 km/hに達する", () => {
  const timeTo20 = (notch) => {
    let at = null;
    run(released(), { notch }, 60, (s, t) => { if (at === null && s.speedKmh >= 20) at = t; });
    return at;
  };
  const [p2, p3, p4] = [2, 3, 4].map(timeTo20);
  assert.ok(p2 !== null && p3 !== null && p4 !== null);
  assert.ok(p4 < p3 && p3 < p2, `P2 ${p2} P3 ${p3} P4 ${p4}`);
});

test("段が進むたびに引張力が跳ね上がり、速度とともに落ちる（直巻特性）", () => {
  for (let step = 1; step < CAM_STEPS; step += 1) {
    assert.ok(motorForceN(step + 1, 10) > motorForceN(step, 10));
  }
  assert.ok(motorForceN(CAM_STEPS, 40) < motorForceN(CAM_STEPS, 20));
});

test("スポッティング：切るとカム軸は速さに比例した段で待ち、入れ直すと弱い力から数段で全力になる", () => {
  const stepS = vehicle.model.motorCurve.camStepIntervalS.value;
  const state = run(released(), { notch: 4 }, 9);
  const stepAtOff = state.camStep;
  // 切ると主回路は開く。カム軸は1段目へは戻らず、力行の段より少し手前の、惰行の段で待つ。
  run(state, { notch: 0 }, 3);
  assert.equal(state.lineBreakerClosed, false);
  assert.equal(state.tractionN, 0);
  assert.equal(state.camStep, spottingStep(state.speedKmh));
  assert.ok(state.camStep > 1 && state.camStep < stepAtOff, `切った段 ${stepAtOff}、惰行の段 ${state.camStep}`);
  // 入れ直すと、断流器が閉じた所で力が出る。その段では電流が限流値より低いので、
  // 初めは弱く、カム軸が数段進んで全力になる。
  const stepAtCoast = state.camStep;
  const trace = [];
  run(state, { notch: 4 }, 3, (s, t) => trace.push({ t, forceN: s.tractionN, step: s.camStep }));
  const first = trace.find((x) => x.forceN > 0);
  const full = Math.max(...trace.map((x) => x.forceN));
  assert.ok(first.t < 0.4, `${first.t}`);
  assert.ok(first.forceN > 0.3 * full && first.forceN < 0.8 * full, `初め ${first.forceN}、全力 ${full}`);
  const fullAt = trace.find((x) => x.forceN >= 0.9 * full);
  const moved = fullAt.step - stepAtCoast;
  assert.ok(moved >= 2, `${moved} 段`);
  assert.ok(fullAt.t >= first.t + (moved - 1) * stepS, `全力まで ${fullAt.t} s、${moved} 段`);
});

test("スポッティング：止まるまでブレーキを掛けると、カム軸は1段目で待つ", () => {
  const state = run(released(), { notch: 4 }, 20);
  assert.equal(state.camStep, CAM_STEPS);
  const steps = [state.camStep];
  run(state, { notch: 0, brakeCommand: 0.8 }, 40, (s) => { if (steps.at(-1) !== s.camStep) steps.push(s.camStep); });
  assert.equal(state.speedKmh, 0);
  assert.equal(state.camStep, 1);
  // 飛ばさずに1段ずつ動く。
  for (let i = 1; i < steps.length; i += 1) assert.equal(Math.abs(steps[i] - steps[i - 1]), 1);
});

test("カム軸は急には動かない：先の段にいて電流が大きすぎるあいだは、断流器が閉じない", () => {
  // 高い段のまま、急に遅くなった所（そのまま閉じると山の電流を大きく超える）。
  const state = released();
  state.camStep = CAM_STEPS;
  state.speedKmh = 12;
  let closedAt = null;
  let currentAtCloseA = 0;
  run(state, { notch: 4 }, 4, (s, t) => {
    if (closedAt === null && s.lineBreakerClosed) { closedAt = t; currentAtCloseA = ammeterCurrentA(s) / 2; }
  });
  const stepS = vehicle.model.motorCurve.camStepIntervalS.value;
  assert.ok(closedAt !== null && closedAt > 5 * stepS, `${closedAt}`);
  assert.ok(currentAtCloseA <= TRACTION_CONSTANTS.closeCurrentMaxA + 1, `${currentAtCloseA}`);
});

test("ブレーキを掛けているあいだは力行しない", () => {
  const state = run(released(), { notch: 4, brakeCommand: 0.3 }, 5);
  assert.equal(state.lineBreakerClosed, false);
  assert.equal(state.speedKmh, 0);
});

test("発進は、カム軸が限流値に届く段まで回って力が立ち上がる。高いノッチほど先の段まで回る", () => {
  // 止まっているときの電流は、段ごとに大きくなる。1段目は絞った起動の段。
  for (let step = 1; step < 10; step += 1) assert.ok(motorForceN(step, 0) < motorForceN(step + 1, 0));
  assert.ok(motorForceN(1, 0) < 0.7 * motorForceN(2, 0));
  // 断流器が閉じた瞬間に、最大の加速度へ跳ばない。
  const start = (notch, seconds) => {
    let peak = 0;
    const state = run(released(), { notch }, seconds, (s) => { peak = Math.max(peak, s.accelerationMs2 * 3.6); });
    return { peak, step: state.camStep };
  };
  assert.ok(start(4, 0.3).peak < 1.0, `P4 0.3 s ${start(4, 0.3).peak}`);
  assert.ok(start(4, 2).peak > 2.0, `P4 2 s ${start(4, 2).peak}`);
  // 出だしの2秒で、加速度は P1 < P2 < P3 < P4、回った段も P1 < P2 < P3 < P4。
  const starts = [1, 2, 3, 4].map((notch) => start(notch, 2));
  for (let i = 1; i < starts.length; i += 1) {
    assert.ok(starts[i - 1].peak < starts[i].peak, `加速度 ${starts.map((x) => x.peak)}`);
    assert.ok(starts[i - 1].step < starts[i].step, `段 ${starts.map((x) => x.step)}`);
  }
  assert.equal(starts[0].step, 1);
  assert.ok(starts[0].peak < 1.0);
});

test("線路でいちばん急な登りでも、止まった所から P4 で登れる", () => {
  // 勾配は線路のデータから取る。向きごとに、いちばん急な登りの所で止めて、そこから走らせる。
  for (const direction of [1, -1]) {
    let steepest = { grade: 0, at: 0 };
    for (let d = 0; d <= ROUTE_LENGTH; d += 1) {
      const grade = direction * gradeFor(d);
      if (grade > steepest.grade) steepest = { grade, at: d };
    }
    assert.ok(steepest.grade > 3, `向き ${direction} の登り ${steepest.grade}%`);
    const climb = (notch) => {
      const state = released();
      let d = steepest.at;
      for (let t = 0; t < 60; t += STEP) {
        stepTraction(state, { notch, brakeCommand: 0, emergency: false, gradePercent: gradeFor(d), direction }, STEP);
        d = Math.min(ROUTE_LENGTH, Math.max(0, d + direction * (state.speedKmh / 3.6) * STEP));
      }
      return Math.abs(d - steepest.at);
    };
    const p4 = climb(4);
    assert.ok(p4 > 200, `向き ${direction}：P4 で60秒に ${p4} m`);
    // P2 は限流値が低いぶん、同じ坂で遅い。
    assert.ok(climb(2) < p4);
  }
  // 限流値は勾配で変わらない（制御器は勾配を知らない）。勾配抵抗が P4 の限流値の
  // 引張力より大きい坂では、電流が限流値まで落ちないので、カム軸は進まずに這う。
  const limitForceN = forceAtCurrentN(TRACTION_CONSTANTS.notchCurrentLimitA[4], 0);
  const stallGrade = (limitForceN / (TRACTION_CONSTANTS.massKg * 9.80665)) * 100 + 1;
  const crawl = run(released(), { notch: 4, gradePercent: stallGrade }, 60);
  assert.ok(crawl.camStep < CAM_STEPS && crawl.speedKmh < 5, `${stallGrade}% step ${crawl.camStep} ${crawl.speedKmh} km/h`);
  // 下りでは、同じ勾配で登り抵抗を受けない。
  const down = run(released(), { notch: 0, gradePercent: 7.3, direction: -1 }, 0.5);
  assert.ok(down.speedKmh >= 0);
});

test("SME-D：高速では発電ブレーキが受け持ち、低速で空気ブレーキへ替わる", () => {
  const state = released();
  state.speedKmh = 40;
  const samples = [];
  let seconds = 0;
  run(state, { brakeCommand: DYNAMIC_STEP_COMMANDS[2] }, 40, (s, t) => {
    if (s.speedKmh > 0) seconds = t;
    samples.push({ v: s.speedKmh, e: s.electricBrakeN, bc: s.bcKpa, stage: s.dynamicBrakeStage });
  });
  assert.equal(state.speedKmh, 0);
  const fast = samples.find((s) => s.v < 30 && s.v > 25);
  // 発電は4 km/hで効かなくなり、電流は時定数（0.45 s）で減るので、少し下で見る。
  const slow = samples.find((s) => s.v < 2 && s.v > 0);
  // 30 km/h付近は発電ブレーキがほぼ全部を受け持つ。
  assert.ok(fast.e > 10000, `electric ${fast.e}`);
  assert.ok(fast.bc < 40, `bc ${fast.bc}`);
  assert.equal(fast.stage, 3);
  // 止まる直前は空気ブレーキ。
  assert.ok(slow.e < 0.1 * TRACTION_CONSTANTS.dynamicBrakeMaxN, `electric ${slow.e}`);
  assert.ok(slow.bc > 100, `bc ${slow.bc}`);
  assert.ok(dynamicBrakeAvailableN(2) === 0);
  // 減速度はおおよそ指令どおり（電制3＝3.2 km/h/s）で、止まるまでの時間がそれに見合う（立ち上がりの遅れの分だけ長い）。
  assert.ok(seconds > 40 / 3.2 - 1 && seconds < 40 / 3.2 + 2.5, `${seconds}`);
});

test("把手の3つの節度の指令は、図4.9 の電制1〜3の減速度になる", () => {
  const { dynamicBrakeStepsKmhS, serviceMaxDecelKmhS } = vehicle.model.brake;
  DYNAMIC_STEP_COMMANDS.forEach((command, i) => {
    assert.ok(Math.abs(command * serviceMaxDecelKmhS.value - dynamicBrakeStepsKmhS.value[i]) < 0.01, `電制${i + 1}`);
    // 40 km/h から、発電ブレーキだけでその減速度が出る。
    const state = released();
    state.speedKmh = 40;
    run(state, { brakeCommand: command }, 4, (s) => { s.speedKmh = 40; });
    const resistance = runningResistanceMs2(40) * 3.6;
    assert.ok(Math.abs(-state.accelerationMs2 * 3.6 - resistance - dynamicBrakeStepsKmhS.value[i]) < 0.1, `電制${i + 1}：${state.accelerationMs2 * 3.6}`);
    assert.ok(state.bcKpa < 15, `bc ${state.bcKpa}`);
    assert.equal(state.dynamicBrakeStage, i + 1);
  });
});

test("電制3は、道玄坂の下りを30 km/hで保てる", () => {
  const dynamic3 = DYNAMIC_STEP_COMMANDS[2];
  // 7.3%の下り・30 km/h：減速する。
  const down = released();
  down.speedKmh = 30;
  run(down, { brakeCommand: dynamic3, gradePercent: -7.3 }, 2, (s) => { s.speedKmh = 30; });
  assert.ok(down.accelerationMs2 < 0, `${down.accelerationMs2}`);
  // 最高速度の 40 km/h まで、同じ力が出る（図4.8 の第3ノッチ）。
  assert.equal(dynamicBrakeAvailableN(40), TRACTION_CONSTANTS.dynamicBrakeMaxN);
});

test("止まって緩めると空気が抜け、元空気だめが減って圧縮機が補う", () => {
  const state = released();
  state.speedKmh = 30;
  run(state, { brakeCommand: 1 }, 20);
  assert.ok(state.bcKpa > 200);
  const mrBefore = state.mrKpa;
  let releasing = 0;
  run(state, { brakeCommand: 0 }, 3, (s) => { releasing = Math.max(releasing, s.bcReleaseKpaS); assert.equal(s.bcFillKpaS, 0); });
  assert.ok(releasing > 0);
  assert.ok(state.bcKpa < 5);
  assert.ok(state.mrKpa < mrBefore);
  // 何度も込め・緩めを繰り返すと圧縮機が回り、止まる。
  let ran = false;
  for (let i = 0; i < 20; i += 1) {
    run(state, { brakeCommand: 1 }, 3);
    run(state, { brakeCommand: 0 }, 3, (s) => { ran ||= s.compressorOn; });
  }
  assert.ok(ran);
});

test("非常ブレーキは常用最大より強く、発電ブレーキを使わない", () => {
  const stopTime = (input) => {
    const state = released();
    state.speedKmh = 40;
    let t = 0;
    while (state.speedKmh > 0 && t < 60) { stepTraction(state, { notch: 0, brakeCommand: 0, emergency: false, gradePercent: 0, direction: 1, ...input }, STEP); t += STEP; }
    return { t, state };
  };
  const emergency = stopTime({ emergency: true });
  const service = stopTime({ brakeCommand: 1 });
  assert.ok(emergency.t < service.t, `${emergency.t} < ${service.t}`);
  assert.equal(emergency.state.electricBrakeN, 0);
});

test("運転台の電流計は、力行で＋、発電ブレーキで−に振れ、目盛り（±750 A）の中に収まる", () => {
  let maxPowering = 0;
  run(released(), { notch: 4 }, 20, (state) => { maxPowering = Math.max(maxPowering, ammeterCurrentA(state)); });
  // 2群の合計。起動の約21.5 kN は1台 約179 A（定格の約1.1倍）で、合計 約357 A。
  assert.ok(maxPowering > 250 && maxPowering < AMMETER_DIAL.maxA, `力行の最大 ${maxPowering} A`);
  const coasting = released();
  assert.equal(ammeterCurrentA(coasting), 0);
  const braking = released();
  braking.speedKmh = 35;
  let minBraking = 0;
  run(braking, { brakeCommand: 0.8 }, 3, (state) => { minBraking = Math.min(minBraking, ammeterCurrentA(state)); });
  assert.ok(minBraking < -50 && minBraking > -AMMETER_DIAL.maxA, `発電ブレーキの最小 ${minBraking} A`);
  assert.ok(ammeterNeedleDegrees(maxPowering) > 0 && ammeterNeedleDegrees(minBraking) < 0);
  assert.ok(Math.abs(ammeterNeedleDegrees(maxPowering)) < AMMETER_DIAL.halfDeg);
});
