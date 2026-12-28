// 前後のレバー（reverser.ts）。停留場を行き過ぎたとき、同じ線路のまま後ろへ動いて合わせ直せること。
import assert from "node:assert/strict";
import test from "node:test";

import { createTractionState } from "../../../content/tamaden-1969/runtime/tractionModel.ts";
import { ROUTE_LENGTH, STOPS } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { departingFrom, stopToShowFor, trainLateralFor } from "../../../content/tamaden-1969/runtime/runDirection.ts";
import { reverserBlock } from "../../../content/tamaden-1969/runtime/reverser.ts";
import { stopCentreFor } from "../../../content/tamaden-1969/runtime/safetyZoneLayout.ts";
import { MIN_FOLLOWING_GAP_M, followingLimitFor } from "../../../content/tamaden-1969/runtime/trainService.ts";
import { createSimulationStepper } from "../../../content/tamaden-1969/runtime/simulationStep.ts";

const newSim = (overrides = {}) => ({
  speed: 0, distance: 0, running: true, emergency: false, timeScale: 1, direction: 1, reverser: 1,
  reversedAtM: null, elapsedS: 0, waitingForDepartureTrack: false, collidedAtS: null,
  doors: { command: "closed", holdS: 0, openFraction: 0, doorLagS: 0, stepFraction: 0, stepLagS: 0 },
  ...overrides,
});
const run = (sim, controls, seconds) => {
  const stepper = createSimulationStepper();
  const traction = createTractionState();
  traction.bcKpa = 0;
  for (let i = 0; i < seconds * 50; i += 1) stepper.step(sim, traction, controls);
  return sim;
};
const stopped = { speedKmh: 0, brakeCommand: 1, emergency: false, distanceM: 500, direction: 1 };

test("レバーは、止まっていてブレーキが掛かっているときだけ動く", () => {
  assert.equal(reverserBlock(-1, stopped), null);
  assert.equal(reverserBlock(-1, { ...stopped, brakeCommand: 0, emergency: true }), null);
  assert.equal(reverserBlock(-1, { ...stopped, speedKmh: 12 }), "moving");
  assert.equal(reverserBlock(-1, { ...stopped, brakeCommand: 0 }), "brake");
  assert.equal(reverserBlock(1, { ...stopped, brakeCommand: 0 }), "brake");
});

test("後ろに線路が無い所では、後ろへ替えられない", () => {
  assert.equal(reverserBlock(-1, { ...stopped, distanceM: 0 }), "end");
  assert.equal(reverserBlock(-1, { ...stopped, distanceM: ROUTE_LENGTH, direction: -1 }), "end");
  assert.equal(reverserBlock(1, { ...stopped, distanceM: 0 }), null);
});

test("後ろへ替えて力行すると、向き（線路と運転台）はそのままで、距離程が逆へ進む", () => {
  for (const direction of [1, -1]) {
    const start = 900;
    const sim = run(newSim({ distance: start, direction, reverser: -1 }), { notch: 1, brakeCommand: 0 }, 8);
    assert.ok((sim.distance - start) * direction < -1, `向き ${direction}：${(sim.distance - start).toFixed(1)} m`);
    assert.equal(sim.direction, direction);
    assert.ok(sim.speed > 0);
  }
});

test("後ろへ動いて線路の端に着いたら止まり、折り返しにはならない", () => {
  const sim = run(newSim({ distance: 5, reverser: -1 }), { notch: 2, brakeCommand: 0 }, 20);
  assert.equal(sim.distance, 0);
  assert.equal(sim.speed, 0);
  assert.equal(sim.direction, 1);
});

test("終端で折り返すと、レバーは前へ戻る", () => {
  const sim = newSim({ distance: ROUTE_LENGTH, direction: 1, reverser: -1 });
  run(sim, { notch: 0, brakeCommand: 1 }, 0.02);
  assert.equal(sim.direction, -1);
  assert.equal(sim.reverser, 1);
});

test("後ろへ動くあいだは、同じ線路の後ろの電車に詰めすぎない", () => {
  for (const direction of [1, -1]) {
    const player = { centerM: 900, direction };
    const behind = { distanceM: 900 - direction * 100, lateralM: trainLateralFor(direction), visible: true };
    const otherTrack = { ...behind, lateralM: trainLateralFor(-direction) };
    assert.equal(followingLimitFor(player, [behind]), null, "前には居ない");
    assert.equal(followingLimitFor(player, [otherTrack], -direction), null, "反対の線路の電車は見ない");
    assert.equal(followingLimitFor(player, [behind], -direction).limitCenterM, behind.distanceM + direction * MIN_FOLLOWING_GAP_M);
  }
});

test("行き過ぎたあと後ろへ替えると、行き過ぎた停留場までの距離が出る", () => {
  for (const direction of [1, -1]) for (const stop of STOPS.slice(1, -1)) {
    for (const overrunM of [5, 20, 40]) {
      const centre = stopCentreFor(stop, direction) + direction * overrunM;
      assert.equal(stopToShowFor(centre, direction, -1).id, stop.id);
      assert.notEqual(stopToShowFor(centre, direction, 1, true).id, stop.id);
    }
  }
});

test("停留場に着くと、出るまでその停留場を指し、発車して離れると次を指す", () => {
  for (const direction of [1, -1]) for (const stop of STOPS.slice(1, -1)) {
    const next = STOPS[STOPS.indexOf(stop) + direction].id;
    let departing = false;
    // 停まる位置から pastM の所で、レバーと扉と速さがこうなったときの札。前の状態を引き継ぐ。
    const at = (pastM, { powered = false, doorsClosed = true, speedKmh = 10, reverser = 1 } = {}) => {
      const distanceM = stopCentreFor(stop, direction) + direction * pastM;
      departing = departingFrom(departing, { distanceM, direction, reverser, powered, doorsClosed, speedKmh });
      return stopToShowFor(distanceM, direction, reverser, departing).id;
    };
    // 惰行で着いて、少し行き過ぎて止まる。
    for (const pastM of [-18, -7, 0, 2]) assert.equal(at(pastM), stop.id, `${stop.id} ${pastM} m`);
    assert.equal(at(2, { speedKmh: 0 }), stop.id);
    // 扉が開いたまま力行を入れても、動かないので替えない。
    assert.equal(at(2, { powered: true, doorsClosed: false, speedKmh: 0 }), stop.id);
    // 発車すると次。範囲の中で力行を切っても戻らない。
    assert.equal(at(2, { powered: true, speedKmh: 0 }), next);
    assert.equal(at(10), next);
    assert.equal(at(19), next);
    // 出たところで止まり直したら、扉が開く停留場を指す。
    departing = true;
    assert.equal(at(10, { speedKmh: 0 }), stop.id);
    // 手前で止まって力行し直すあいだは、その停留場。
    assert.equal(at(-7, { powered: true, speedKmh: 0 }), stop.id);
  }
  // 起点では、停まっていても次の停留場。
  assert.equal(stopToShowFor(stopCentreFor(STOPS[0], 1), 1, 1).id, STOPS[1].id);
  assert.equal(stopToShowFor(stopCentreFor(STOPS.at(-1), -1), -1, 1).id, STOPS.at(-2).id);
});
