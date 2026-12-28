// 運転の固定step（simulationStep.ts）。
//
// 確かめたいのは「frame rate が運転の結果を変えない」ことである。以前は
// 1 frame の経過をそのまま積分し、0.05 s で頭打ちにしていたので、20 FPS を
// 切ると模擬時間が遅れ、端数の刻みで結果も frame rate ごとに違った。
import assert from "node:assert/strict";
import test from "node:test";

import { createTractionState } from "../../../content/tamaden-1969/runtime/tractionModel.ts";
import { ROUTE_LENGTH, TRAIN_START_OFFSET } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { trainLateralFor } from "../../../content/tamaden-1969/runtime/runDirection.ts";
import { MIN_FOLLOWING_GAP_M } from "../../../content/tamaden-1969/runtime/trainService.ts";
import {
  MAX_FRAME_REAL_S,
  SIM_STEP_S,
  createSimulationStepper,
} from "../../../content/tamaden-1969/runtime/simulationStep.ts";

const newSim = (overrides = {}) => ({
  speed: 0,
  distance: 0,
  running: true,
  emergency: false,
  timeScale: 1,
  direction: 1,
  reversedAtM: null,
  elapsedS: 0,
  waitingForDepartureTrack: false,
  collidedAtS: null,
  doors: { command: "closed", holdS: 0, openFraction: 0, doorLagS: 0, stepFraction: 0, stepLagS: 0 },
  ...overrides,
});

/**
 * 力行4ノッチで発車し、模擬時刻20 s でブレーキへ替える運転を `frameS` 刻みの
 * frame で回す。操作は frame ごとに読む（runtimeと同じ）ので、切り替えの時刻は
 * どの frame 刻みでも割り切れる値にしてある。
 */
const drive = ({ frameS, seconds, timeScale = 1 }) => {
  const sim = newSim({ timeScale });
  const traction = createTractionState();
  traction.bcKpa = 0;
  const stepper = createSimulationStepper();
  const frames = Math.round(seconds / timeScale / frameS);
  for (let frame = 0; frame < frames; frame += 1) {
    const simulatedS = frame * frameS * timeScale;
    const controls = simulatedS < 20 - 1e-9 ? { notch: 4, brakeCommand: 0 } : { notch: 0, brakeCommand: 0.6 };
    stepper.advanceFrame(sim, traction, controls, frameS);
  }
  return { sim, real: frames * frameS };
};

test("1 frame に回す step 数は、実時間×倍率を 0.02 s で割った数", () => {
  const stepper = createSimulationStepper();
  const sim = newSim({ running: false });
  const traction = createTractionState();
  const controls = { notch: 0, brakeCommand: 0 };
  assert.equal(stepper.advanceFrame(sim, traction, controls, 0.1).steps, 5);
  sim.timeScale = 8;
  assert.equal(stepper.advanceFrame(sim, traction, controls, 0.05).steps, 20);
});

test("20 FPS を切っても模擬時間は遅れない（以前は 0.05 s で頭打ち）", () => {
  const sim = newSim({ running: false });
  const stepper = createSimulationStepper();
  const traction = createTractionState();
  for (let frame = 0; frame < 100; frame += 1) {
    stepper.advanceFrame(sim, traction, { notch: 0, brakeCommand: 0 }, 0.1); // 10 FPS
  }
  assert.ok(Math.abs(sim.elapsedS - 10) < 1e-6, `elapsed ${sim.elapsedS}`);
});

test("長い停止（タブが背面へ回った等）は上限で切り、まとめて進めない", () => {
  const sim = newSim({ running: false });
  const stepper = createSimulationStepper();
  const { steps } = stepper.advanceFrame(sim, createTractionState(), { notch: 0, brakeCommand: 0 }, 5);
  assert.equal(steps, Math.floor(MAX_FRAME_REAL_S / SIM_STEP_S));
});

test("同じ運転は frame rate によらず同じ結果になる", () => {
  const a = drive({ frameS: 0.02, seconds: 40 }).sim;
  for (const frameS of [0.04, 0.1, 0.2]) {
    const other = drive({ frameS, seconds: 40 }).sim;
    assert.ok(Math.abs(other.elapsedS - a.elapsedS) < 1e-6, `elapsed @${frameS}`);
    assert.equal(other.distance, a.distance, `distance @${frameS}`);
    assert.equal(other.speed, a.speed, `speed @${frameS}`);
  }
  assert.ok(a.distance > 100, `走っている: ${a.distance}`);
});

test("時間倍率は同じ模擬時刻の結果を変えない（×1 と ×8）", () => {
  const x1 = drive({ frameS: 0.02, seconds: 32, timeScale: 1 });
  const x8 = drive({ frameS: 0.02, seconds: 32, timeScale: 8 });
  assert.ok(Math.abs(x8.sim.elapsedS - x1.sim.elapsedS) < 1e-6);
  assert.equal(x8.sim.distance, x1.sim.distance);
  assert.ok(x8.real < x1.real / 7, "×8 は実時間で8倍速い");
});

test("描画の位置は直前の2 step の間に入り、ワープでは滑らない", () => {
  const sim = newSim({ speed: 36 });
  const traction = createTractionState();
  traction.bcKpa = 0;
  traction.speedKmh = 36;
  const stepper = createSimulationStepper();
  const controls = { notch: 0, brakeCommand: 0 };
  stepper.advanceFrame(sim, traction, controls, 0.1);
  const before = sim.distance;
  const { steps, view } = stepper.advanceFrame(sim, traction, controls, 0.01); // 端数だけ
  assert.equal(steps, 0);
  assert.ok(view.distanceM < before + 1e-9 && view.distanceM > before - 36 / 3.6 * SIM_STEP_S - 1e-9);

  sim.distance = ROUTE_LENGTH / 2; // ワープ
  sim.running = false;
  const warped = stepper.advanceFrame(sim, traction, controls, 0.005);
  assert.equal(warped.view.distanceM, ROUTE_LENGTH / 2);
});

test("リセットで模擬時計が戻ると対向列車の時計も戻る", () => {
  const sim = newSim();
  const stepper = createSimulationStepper();
  const traction = createTractionState();
  for (let i = 0; i < 50; i += 1) stepper.advanceFrame(sim, traction, { notch: 0, brakeCommand: 0 }, 0.1);
  assert.ok(stepper.otherTrainClockS > 4);
  sim.elapsedS = 0;
  stepper.advanceFrame(sim, traction, { notch: 0, brakeCommand: 0 }, 0);
  assert.equal(stepper.otherTrainClockS, 0);
});

test("自列車が走っていないあいだは対向列車も動かず、走り出すと動く", () => {
  const sim = newSim();
  const stepper = createSimulationStepper();
  const traction = createTractionState();
  const controls = { notch: 0, brakeCommand: 1 };
  for (let i = 0; i < 100; i += 1) stepper.advanceFrame(sim, traction, controls, 0.1);
  sim.running = false;
  const positions = (view) => view.otherTrains.map((other) => other.distanceM);
  const paused = positions(stepper.advanceFrame(sim, traction, controls, 0.1).view);
  let view;
  for (let i = 0; i < 300; i += 1) view = stepper.advanceFrame(sim, traction, controls, 0.1).view;
  assert.deepEqual(positions(view), paused);
  sim.running = true;
  for (let i = 0; i < 100; i += 1) view = stepper.advanceFrame(sim, traction, controls, 0.1).view;
  assert.notDeepEqual(positions(view), paused);
});

// ワープ・転線は自列車を step の外から動かす。走っていた編成は区間の途中で止まれないので、
// 以前は移った先で後ろから自列車をすり抜けた（2026-11-07、28 km/h の編成の60 m 前に置くと
// 減速せずに通り抜けた）。今は時刻表ごとずらして、同じ向きの前後の編成のあいだに入れる。
// 前は広く空け、後ろは詰める（2026-11-12 作者：ワープのあと前を走る電車に追突する）。
test("ワープ・転線のあと、止まったままの自列車に後ろの編成が追突しない", () => {
  let nearestAheadAfterWarp = Infinity;
  let nearestWhileStanding = Infinity;
  for (const warpAtS of [37, 611]) {
    for (const direction of [1, -1]) {
      for (let centerM = 0; centerM <= ROUTE_LENGTH; centerM += 300) {
        const sim = newSim();
        const stepper = createSimulationStepper();
        const traction = createTractionState();
        const controls = { notch: 0, brakeCommand: 1 };
        for (let t = 0; t < warpAtS; t += 0.1) stepper.advanceFrame(sim, traction, controls, 0.1);
        sim.distance = Math.max(0, Math.min(ROUTE_LENGTH, centerM - TRAIN_START_OFFSET));
        sim.direction = direction;
        const center = Math.min(ROUTE_LENGTH, sim.distance + TRAIN_START_OFFSET);
        const lateral = trainLateralFor(direction);
        let view = stepper.advanceFrame(sim, traction, controls, 0.02).view;
        for (const other of view.otherTrains) {
          const ahead = (other.distanceM - center) * direction;
          if (other.onRoute && other.lateralM === lateral && ahead > 0) nearestAheadAfterWarp = Math.min(nearestAheadAfterWarp, ahead);
        }
        // 運転中のまま5分止まっている。後ろの編成は前の停留場で待つ。
        for (let i = 0; i < 3000; i += 1) {
          view = stepper.advanceFrame(sim, traction, controls, 0.1).view;
          for (const other of view.otherTrains) {
            if (other.onRoute && other.lateralM === lateral) nearestWhileStanding = Math.min(nearestWhileStanding, Math.abs(other.distanceM - center));
          }
        }
        assert.equal(sim.collidedAtS, null, `warp ${warpAtS}s ${direction} ${centerM}m`);
      }
    }
  }
  // 前の編成までは運転間隔の3/4（225 s）。所定の運転曲線で約1.2〜1.4 km にあたる。
  // 停留場に止まらずに40 km/h で追っても、三軒茶屋までに追いつかない距離として1 km を下限にする。
  assert.ok(nearestAheadAfterWarp > 1000, `${nearestAheadAfterWarp}`);
  // 後ろの編成は自列車の手前、最小間隔ちょうどで止まる（続行運転）。
  assert.ok(nearestWhileStanding >= MIN_FOLLOWING_GAP_M - 1e-6, `${nearestWhileStanding}`);
});

// 前の電車に速いまま詰めると、運転の側で非常ブレーキが掛かる。掛かったままなら力行を
// 入れても動かず、ブレーキ弁を動かして緩めれば走り出す（2026-11-12 作者：追突のあと
// 二度と動けなくなった。運転台の把手が非常を示さず、主幹制御器では緩まなかった）。
test("前の電車に詰めて非常停止したあと、非常を緩めれば走り出す", () => {
  const sim = newSim();
  const stepper = createSimulationStepper();
  const traction = createTractionState();
  const controls = { notch: 0, brakeCommand: 1 };
  for (let t = 0; t < 900; t += 0.1) stepper.advanceFrame(sim, traction, controls, 0.1);
  // 渋谷と上通の間（550 m）へ置き、停留場に止まらずに全力行で前の編成を追う。
  // 2026-11-12 の計測で約140 s 後、三宿の手前で追いつく。
  sim.distance = 550 - TRAIN_START_OFFSET;
  sim.running = false;
  stepper.advanceFrame(sim, traction, controls, 0.02);
  sim.running = true;
  controls.notch = 4;
  controls.brakeCommand = 0;
  for (let t = 0; t < 300 && sim.collidedAtS === null; t += 0.1) stepper.advanceFrame(sim, traction, controls, 0.1);
  assert.notEqual(sim.collidedAtS, null, "前の編成に追いつかなかった");
  assert.equal(sim.emergency, true);

  const stoppedAtM = sim.distance;
  for (let t = 0; t < 10; t += 0.1) stepper.advanceFrame(sim, traction, controls, 0.1);
  assert.equal(sim.distance, stoppedAtM, "非常が掛かったまま力行で動いた");

  sim.emergency = false; // ブレーキ弁を運転位置へ
  for (let t = 0; t < 30; t += 0.1) stepper.advanceFrame(sim, traction, controls, 0.1);
  assert.ok((sim.distance - stoppedAtM) * sim.direction > 5, `${sim.distance - stoppedAtM}`);
});
