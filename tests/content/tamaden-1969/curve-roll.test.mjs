// 曲線の遠心力による車体の傾き（bodyRollSpring.ts と、運転の step・線形とのつながり）。
import assert from "node:assert/strict";
import test from "node:test";

import vehicle from "../../../content/tamaden-1969/reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };
import { bodyRollNaturalRadS, createCurveRoll, settledCurveRollRad, stepCurveRoll, unitCurvature } from "../../../content/tamaden-1969/runtime/bodyRollSpring.ts";
import { SIM_STEP_S, createSimulationStepper } from "../../../content/tamaden-1969/runtime/simulationStep.ts";
import { ROUTE_LENGTH, TRAIN_START_OFFSET, routeCurvatureAt, routeX, routeZ } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { createTractionState } from "../../../content/tamaden-1969/runtime/tractionModel.ts";

const DEG = 180 / Math.PI;

/** いちばん急な円曲線（範囲と曲がり）を、線形から探す。 */
const sharpest = (() => {
  let best = { curvature: 0, startM: 0, endM: 0 };
  for (let m = 0; m < ROUTE_LENGTH; m += 0.5) {
    const curvature = routeCurvatureAt(m);
    if (Math.abs(curvature) > Math.abs(best.curvature)) best = { curvature, startM: m, endM: m };
    if (curvature === best.curvature) best.endM = m;
  }
  return best;
})();

/** 速さを保って、中心を from から to まで走らせ、位置ごとの傾きを返す。 */
const run = (fromM, toM, speedMs, dt = SIM_STEP_S) => {
  const state = createCurveRoll();
  const trace = [];
  const way = Math.sign(toM - fromM);
  for (let m = fromM; (toM - m) * way > 0; m += way * speedMs * dt) {
    stepCurveRoll(state, m, speedMs, dt);
    trace.push({ m, rollRad: state.rollRad });
  }
  return trace;
};

test("線路の曲がりは、据えた線の向きの変わり方と、符号も大きさも合う", () => {
  const heading = (m) => Math.atan2(routeZ(m + 2) - routeZ(m - 2), routeX(m + 2) - routeX(m - 2));
  let checked = 0;
  for (let m = 20; m < ROUTE_LENGTH - 20; m += 3) {
    const here = routeCurvatureAt(m);
    if ([-12, 12].some((d) => routeCurvatureAt(m + d) !== here)) continue;
    const turn = heading(m + 8) - heading(m - 8);
    const measured = Math.atan2(Math.sin(turn), Math.cos(turn)) / 16;
    assert.ok(Math.abs(measured - here) < 2.5e-4, `${m} m：線形 ${here.toFixed(5)}、据えた線 ${measured.toFixed(5)}`);
    if (here !== 0) checked += 1;
  }
  assert.ok(checked > 50);
});

test("曲線の途中では v²/R の傾きに近づき、外側へ倒れ、抜けたあとは直立に戻る", () => {
  const speedMs = 20 / 3.6;
  const trace = run(sharpest.startM - 30, sharpest.endM + 60, speedMs);
  const settled = settledCurveRollRad(sharpest.curvature, speedMs);
  const peak = trace.reduce((a, b) => (Math.abs(b.rollRad) > Math.abs(a.rollRad) ? b : a));
  assert.equal(Math.sign(peak.rollRad), Math.sign(sharpest.curvature), "正の曲がり（右へ）で、正の傾き（左へ）");
  // 軸が1本ずつ入るので、行き過ぎは、急に力をかけたときより小さい。
  const zeta = vehicle.ride.rollModel.dampingRatio.value;
  const suddenOvershoot = 1 + Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta * zeta));
  const ratio = peak.rollRad / settled;
  assert.ok(ratio > 0.9 && ratio < suddenOvershoot, `落ち着く傾きの ${ratio.toFixed(2)} 倍`);
  assert.ok(Math.abs(trace[0].rollRad) < 1e-9);
});

test("落ち着く傾きは、速さの2乗と、半径の逆数に比例する", () => {
  assert.ok(Math.abs(settledCurveRollRad(1 / 80, 10) / settledCurveRollRad(1 / 80, 5) - 4) < 1e-9);
  assert.ok(Math.abs(settledCurveRollRad(1 / 80, 5) / settledCurveRollRad(1 / 160, 5) - 2) < 1e-9);
  // 傾きを戻すモーメントとのつり合い：ωn²·φ = a·h/(k²+h²)。長く押し続けた答えが、そこで止まる。
  const longCurve = createCurveRoll();
  const middleM = (sharpest.startM + sharpest.endM) / 2;
  for (let t = 0; t < 20; t += SIM_STEP_S) stepCurveRoll(longCurve, middleM, 5, SIM_STEP_S);
  assert.ok(Math.abs(longCurve.rollRad - settledCurveRollRad(unitCurvature(middleM), 5)) < 1e-6);
});

test("外へ倒れる向きは、上りでも下りでも同じ", () => {
  const speedMs = 25 / 3.6;
  // すぐ隣に逆向きの曲線があるので、この曲線の中にいる間の一番大きい傾きだけを見る。
  const peakOf = (trace) => trace.filter((p) => p.m > sharpest.startM && p.m < sharpest.endM)
    .reduce((a, b) => (Math.abs(b.rollRad) > Math.abs(a) ? b.rollRad : a), 0);
  const down = peakOf(run(sharpest.startM - 20, sharpest.endM, speedMs));
  const up = peakOf(run(sharpest.endM + 20, sharpest.startM, speedMs));
  assert.equal(Math.sign(down), Math.sign(sharpest.curvature));
  assert.equal(Math.sign(up), Math.sign(sharpest.curvature));
});

test("0.02 秒の刻みは、10倍細かい刻みと同じ揺れになる", () => {
  const speedMs = 40 / 3.6;
  const coarse = run(sharpest.startM - 20, sharpest.endM + 40, speedMs);
  const fine = run(sharpest.startM - 20, sharpest.endM + 40, speedMs, SIM_STEP_S / 10);
  const peak = Math.max(...fine.map((p) => Math.abs(p.rollRad)));
  coarse.forEach((point, i) => {
    const same = fine[Math.min(fine.length - 1, i * 10 + 9)];
    assert.ok(Math.abs(point.rollRad - same.rollRad) < peak * 0.06, `${point.m.toFixed(1)} m`);
  });
  assert.ok(bodyRollNaturalRadS() * SIM_STEP_S < 0.2);
});

const simAt = (distance, speed) => ({
  speed, distance, running: true, emergency: false, timeScale: 1, direction: 1, reverser: 1, reversedAtM: null, elapsedS: 0,
  waitingForDepartureTrack: false, collidedAtS: null,
  doors: { command: "closed", holdS: 0, openFraction: 0, doorLagS: 0, stepFraction: 0, stepLagS: 0 },
});
const COAST = { notch: 0, brakeCommand: 0 };

/** 曲線の手前から惰行で入り、傾いた所で止める。 */
const intoCurve = () => {
  const stepper = createSimulationStepper();
  const sim = simAt(sharpest.startM - TRAIN_START_OFFSET - 10, 30);
  const traction = createTractionState();
  traction.bcKpa = 0;
  traction.speedKmh = 30;
  let view;
  for (let t = 0; t < 2.5; t += 1 / 60) ({ view } = stepper.advanceFrame(sim, traction, COAST, 1 / 60));
  return { stepper, sim, traction, view };
};

test("運転の step が傾きを進め、一時停止では止まり、ワープで直立に戻る", () => {
  const { stepper, sim, traction, view } = intoCurve();
  assert.ok(Math.abs(view.curveRollRad) * DEG > 0.3, `${(view.curveRollRad * DEG).toFixed(2)}°`);

  sim.running = false;
  const paused = [1, 2, 3].map(() => stepper.advanceFrame(sim, traction, COAST, 0.1).view.curveRollRad);
  assert.equal(paused[0], paused[2]);
  assert.ok(Math.abs(paused[0]) > 0);

  sim.distance = 0;
  sim.speed = 0;
  assert.equal(stepper.advanceFrame(sim, traction, COAST, 1 / 60).view.curveRollRad, 0);
});

test("写して戻すと傾きも戻る。傾きの無い昔の記録は、直立から始まる", () => {
  const { stepper, sim, traction } = intoCurve();
  const saved = stepper.snapshot();
  const simThen = structuredClone(sim);
  const tractionThen = structuredClone(traction);
  const first = stepper.advanceFrame(sim, traction, COAST, 0.1).view.curveRollRad;

  const again = createSimulationStepper();
  again.restore(saved);
  assert.equal(again.advanceFrame(simThen, tractionThen, COAST, 0.1).view.curveRollRad, first);

  const old = { ...saved };
  delete old.curveRoll;
  delete old.previousCurveRollRad;
  const fromOld = createSimulationStepper();
  fromOld.restore(old);
  const start = { ...structuredClone(sim), running: false };
  assert.equal(fromOld.advanceFrame(start, structuredClone(traction), COAST, 0).view.curveRollRad, 0);
});
