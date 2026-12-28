// 5 秒戻す（rewindHistory.ts）。実際の運転の step を回し、描画ループと同じ順に記録して戻す。
import assert from "node:assert/strict";
import test from "node:test";

import { createTractionState } from "../../../content/tamaden-1969/runtime/tractionModel.ts";
import { MAX_FRAME_REAL_S, createSimulationStepper } from "../../../content/tamaden-1969/runtime/simulationStep.ts";
import { REWIND_KEEP_S, REWIND_SAMPLE_S, REWIND_STEP_S, createRewindHistory } from "../../../content/tamaden-1969/runtime/rewindHistory.ts";

const FRAME_S = 1 / 60;

/** 描画ループ（frameLoop.ts）と同じ並び：進めて、走っていた実時間で残す。 */
const createRun = ({ timeScale = 1 } = {}) => {
  const controls = {
    sim: {
      speed: 0, distance: 0, running: true, emergency: false, timeScale, direction: 1, reversedAtM: null,
      elapsedS: 0, waitingForDepartureTrack: false, collidedAtS: null, doors: { command: "closed", holdS: 0, openFraction: 0, doorLagS: 0, stepFraction: 0, stepLagS: 0 },
    },
    traction: createTractionState(),
    powerNotch: 4,
    brakeCommand: 0,
  };
  const stepper = createSimulationStepper();
  const history = createRewindHistory();
  const frame = () => {
    stepper.advanceFrame(controls.sim, controls.traction, { notch: controls.powerNotch, brakeCommand: controls.brakeCommand }, FRAME_S);
    history.note(controls.sim.running ? Math.min(FRAME_S, MAX_FRAME_REAL_S) : 0, () => ({
      sim: structuredClone(controls.sim),
      traction: structuredClone(controls.traction),
      stepper: stepper.snapshot(),
      powerNotch: controls.powerNotch,
      brakeCommand: controls.brakeCommand,
    }));
  };
  const play = (seconds) => { for (let i = 0; i < Math.round(seconds / FRAME_S); i += 1) frame(); };
  /** frameLoop.ts の rewind() と同じ入れ方。 */
  const rewind = () => {
    const point = history.rewind();
    if (!point) return null;
    const { running, timeScale: scale } = controls.sim;
    Object.assign(controls.sim, point.sim, { running, timeScale: scale });
    controls.traction = point.traction;
    stepper.restore(point.stepper);
    controls.powerNotch = point.powerNotch;
    controls.brakeCommand = point.brakeCommand;
    return point;
  };
  return { controls, history, stepper, play, rewind };
};

test("走った時間が 5 秒に満たなければ戻らず、何も変えない", () => {
  const run = createRun();
  run.play(4);
  const before = structuredClone(run.controls.sim);
  assert.equal(run.history.canRewind(), false);
  assert.equal(run.rewind(), null);
  assert.deepEqual(run.controls.sim, before);
});

test("1回で 5 秒前の状態へそのまま戻り、続けて走ると前と同じ走りになる", () => {
  const run = createRun();
  run.play(12);
  const point = run.rewind();
  assert.ok(point);
  // 0.5 s おきに残すので、戻る先は 5〜5.5 秒前。
  assert.ok(12 - point.playS >= REWIND_STEP_S - 1e-6 && 12 - point.playS <= REWIND_STEP_S + REWIND_SAMPLE_S + 1e-6, `${point.playS}`);

  // 同じ時刻まで走らせただけの運転と、位置・速度・運動が同じ。
  const reference = createRun();
  reference.play(point.playS);
  assert.deepEqual(run.controls.sim, reference.controls.sim);
  assert.deepEqual(run.controls.traction, reference.controls.traction);
  // 戻した所から同じ操作で走れば、同じ時刻に同じ所に居る（運転整理ごと戻している）。
  run.play(6);
  reference.play(6);
  assert.deepEqual(run.controls.sim, reference.controls.sim);
  assert.deepEqual(run.stepper.peekOtherTrains(run.controls.sim), reference.stepper.peekOtherTrains(reference.controls.sim));
});

test("2回・3回押すと 10 秒・15 秒前へ。それより前が無ければ戻らない", () => {
  const run = createRun({ timeScale: 2 });
  run.play(17);
  const first = run.rewind();
  const second = run.rewind();
  const third = run.rewind();
  assert.ok(first && second && third);
  assert.ok(Math.abs(17 - third.playS - 15) <= 3 * REWIND_SAMPLE_S + 1e-6, `${third.playS}`);
  assert.ok(first.sim.distance > second.sim.distance && second.sim.distance > third.sim.distance);
  const at = structuredClone(run.controls.sim);
  assert.equal(run.rewind(), null);
  assert.deepEqual(run.controls.sim, at);
});

test("一時停止の間は時計が進まないので、止める前の 5 秒へ戻る", () => {
  const run = createRun();
  run.play(12);
  const distanceAtPause = run.controls.sim.distance;
  run.controls.sim.running = false;
  run.play(30);
  const point = run.rewind();
  assert.ok(point);
  assert.ok(point.sim.distance < distanceAtPause - 3, `${point.sim.distance} vs ${distanceAtPause}`);
  // 一時停止のまま戻る（走らせるかは今のまま）。
  assert.equal(run.controls.sim.running, false);
});

test("記録は 60 秒ぶんまでで、長く走っても増え続けない", () => {
  const run = createRun();
  run.play(240);
  assert.ok(run.history.size <= Math.ceil(REWIND_KEEP_S / REWIND_SAMPLE_S) + 1, `${run.history.size}`);
  let presses = 0;
  while (run.rewind()) presses += 1;
  assert.equal(presses, REWIND_KEEP_S / REWIND_STEP_S);
});
