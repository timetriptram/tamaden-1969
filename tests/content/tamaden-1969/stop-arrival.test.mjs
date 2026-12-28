// 停留場に着いたときの知らせと、終点での待ち（stopArrival.ts）。固定 step の運転を実際に回して確かめる。
import assert from "node:assert/strict";
import test from "node:test";

import { createDoorState } from "../../../content/tamaden-1969/runtime/doorControl.ts";
import { createRewindHistory } from "../../../content/tamaden-1969/runtime/rewindHistory.ts";
import { RUN_END_M, oppositeDirection, terminusStopFor, trainLateralFor } from "../../../content/tamaden-1969/runtime/runDirection.ts";
import { stopCentreFor } from "../../../content/tamaden-1969/runtime/safetyZoneLayout.ts";
import { SIM_STEP_S, createSimulationStepper } from "../../../content/tamaden-1969/runtime/simulationStep.ts";
import { AFTER_DOORS_S, STOP_NOTICE_S, TERMINUS_WAIT_S, createStopArrival, stopOffsetOf } from "../../../content/tamaden-1969/runtime/stopArrival.ts";
import { ROUTE_LENGTH, STOPS, TRAIN_START_OFFSET } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { DOOR_GLIDE_S } from "../../../content/tamaden-1969/runtime/doorView.ts";
import { createTractionState } from "../../../content/tamaden-1969/runtime/tractionModel.ts";
import { MIN_FOLLOWING_GAP_M, trackClearFor } from "../../../content/tamaden-1969/runtime/trainService.ts";

const centreOf = (sim) => Math.min(ROUTE_LENGTH, sim.distance + TRAIN_START_OFFSET);
const MIDDLE = STOPS.slice(1, -1);
const mishuku = STOPS.find((stop) => stop.id === "mishuku");

/** 停留場の `shortM` 手前に置いた運転。 */
function newRide(stop, direction, shortM, { timeScale = 1 } = {}) {
  const target = stopCentreFor(stop, direction);
  const sim = {
    speed: 0, distance: target - direction * shortM - TRAIN_START_OFFSET, running: true, emergency: false, timeScale, direction, reverser: 1,
    reversedAtM: null, elapsedS: 0, waitingForDepartureTrack: false, collidedAtS: null, doors: createDoorState(), stopArrival: createStopArrival(),
  };
  const traction = createTractionState();
  traction.bcKpa = 0;
  const ride = {
    sim, traction, stepper: createSimulationStepper(), target,
    /** 出た知らせ（1回の知らせは1つの object）。 */
    shown: [],
    step(controls = { notch: 0, brakeCommand: 1 }) {
      ride.stepper.step(sim, ride.traction, controls);
      const notice = sim.stopArrival.notice;
      if (notice && ride.last !== notice) ride.shown.push(structuredClone(notice));
      ride.last = notice;
    },
    seconds(s, controls) { for (let i = 0; i < Math.round(s / SIM_STEP_S); i += 1) ride.step(controls); },
    remaining: () => (target - centreOf(sim)) * direction,
    /** 力行を少し入れて `metres` 進み、止まり直す。 */
    nudge(metres) {
      const from = sim.distance;
      while (Math.abs(sim.distance - from) < metres) ride.step({ notch: 2, brakeCommand: 0 });
      while (sim.speed >= 0.2) ride.step();
    },
    /** 走って、停まる位置の `aimShortM` 手前をねらって止まる。 */
    driveIn(aimShortM = 0) {
      const start = sim.elapsedS;
      let braking = false;
      do {
        const toGo = Math.max(0.05, ride.remaining() - aimShortM);
        const needed = (sim.speed / 3.6) ** 2 / (2 * toGo);
        if (needed > 0.7) braking = true;
        ride.step(braking ? { notch: 0, brakeCommand: Math.min(1, Math.max(0.2, needed / 1.2)) } : { notch: sim.speed < 25 ? 2 : 0, brakeCommand: 0 });
        assert.ok(sim.elapsedS - start < 120, "着かない");
      } while (!(braking && sim.speed < 0.2));
    },
  };
  return ride;
}

test("途中の停留場に走ってきて止まると、止まった所の差と一緒に1回だけ知らせ、4 秒で消える", () => {
  for (const direction of [1, -1]) for (const stop of MIDDLE) for (const aimM of [3, -3]) {
    const name = `${stop.id}（向き ${direction}、${aimM} m 手前をねらう）`;
    const ride = newRide(stop, direction, 150);
    ride.driveIn(aimM);
    assert.ok(Math.abs(ride.remaining()) < 15, `${name}：窓の外で止まった ${ride.remaining().toFixed(1)} m`);
    assert.equal(ride.shown.length, 1, name);
    assert.equal(ride.shown[0].stopId, stop.id);
    assert.ok(Math.abs(ride.shown[0].pastM + ride.remaining()) < 0.05, name);
    ride.seconds(STOP_NOTICE_S - 0.1);
    assert.ok(ride.sim.stopArrival.notice, `${name}：早く消えた`);
    ride.seconds(0.2);
    assert.equal(ride.sim.stopArrival.notice, null, `${name}：残った`);
    // 止まったまま・窓の中で合わせ直しても、発車して窓を出ても、もう出ない。
    ride.seconds(20);
    ride.nudge(0.5);
    ride.seconds(3);
    ride.nudge(60);
    assert.equal(ride.shown.length, 1, `${name}：二重に出た`);
  }
});

test("早送りでも、見る人には同じ長さで見える", () => {
  for (const timeScale of [2, 8]) {
    const ride = newRide(mishuku, 1, 150, { timeScale });
    ride.driveIn();
    let viewerS = 0;
    while (ride.sim.stopArrival.notice) { ride.step(); viewerS += SIM_STEP_S / timeScale; }
    assert.ok(Math.abs(viewerS - STOP_NOTICE_S) < 0.05, `×${timeScale}：${viewerS.toFixed(2)} 秒`);
  }
});

test("発車すると、知らせはすぐ消える", () => {
  const ride = newRide(mishuku, 1, 150);
  ride.driveIn();
  let steps = 0;
  while (ride.sim.stopArrival.notice) { ride.step({ notch: 3, brakeCommand: 0 }); steps += 1; }
  assert.ok(ride.sim.speed >= 0.2 && ride.sim.speed < 1, `${ride.sim.speed} km/h`);
  assert.ok(steps * SIM_STEP_S < STOP_NOTICE_S);
});

test("一時停止しても、知らせは残らない", () => {
  const ride = newRide(mishuku, 1, 150);
  ride.driveIn();
  ride.sim.running = false;
  ride.seconds(STOP_NOTICE_S + 0.1);
  assert.equal(ride.sim.stopArrival.notice, null);
  ride.sim.running = true;
  ride.seconds(5);
  assert.equal(ride.shown.length, 1);
});

test("停留場の外で止まっても知らせず、窓へ入って止まり直したら知らせる", () => {
  const ride = newRide(mishuku, 1, 150);
  ride.driveIn(40);
  ride.seconds(3);
  assert.equal(ride.shown.length, 0);
  ride.driveIn(4);
  assert.equal(ride.shown.length, 1);
});

test("停留場へ移ったあと・始発・行き先を替えたあとは、着いたと言わない", () => {
  // 停留場へ移ると、状態は作り直される（useDriving.ts）。そこから少し動いて止まっても、着いたのではない。
  const warped = newRide(mishuku, 1, 0);
  warped.seconds(3);
  warped.nudge(3);
  warped.seconds(3);
  assert.ok(warped.remaining() < -2 && warped.remaining() > -18, `${warped.remaining()}`);
  assert.equal(warped.shown.length, 0);
  // 始発の停留場は、着く所に数えない。
  for (const direction of [1, -1]) {
    const origin = direction === 1 ? STOPS[0] : STOPS.at(-1);
    const ride = newRide(origin, direction, 0);
    ride.seconds(2);
    ride.nudge(3);
    ride.seconds(3);
    assert.equal(ride.shown.length, 0, origin.id);
  }
  // 着いたあとに行き先を替えると、反対の運転台では出し直さない。
  const turned = newRide(mishuku, 1, 150);
  turned.driveIn();
  turned.sim.direction = oppositeDirection(turned.sim.direction);
  turned.sim.stopArrival = createStopArrival();
  turned.seconds(6);
  assert.equal(turned.shown.length, 1);
});

test("5 秒戻すと、着く前へ戻って出し直し、着いたあとへ戻ると残りの時間だけ出る", () => {
  const history = createRewindHistory();
  const ride = newRide(mishuku, 1, 150);
  const drive = (steps, controls) => {
    for (let i = 0; i < steps; i += 1) {
      ride.step(controls);
      history.note(SIM_STEP_S, () => structuredClone({ sim: ride.sim, traction: ride.traction, stepper: ride.stepper.snapshot(), powerNotch: controls.notch, brakeCommand: controls.brakeCommand }));
    }
  };
  const rewind = () => {
    const point = history.rewind();
    Object.assign(ride.sim, point.sim);
    ride.traction = point.traction;
    ride.stepper.restore(point.stepper);
    ride.last = ride.sim.stopArrival.notice;
  };
  ride.sim.distance = ride.target - 30 - TRAIN_START_OFFSET;
  ride.sim.speed = 20;
  ride.sim.stopArrival.armed = true;
  const brake = { notch: 0, brakeCommand: 0.5 };
  const secondsOf = (s) => Math.round(s / SIM_STEP_S);
  const arrive = (count) => { for (let i = 0; ride.shown.length < count; i += 1) { drive(1, brake); assert.ok(i < 2000, "着かない"); } };
  arrive(1);
  drive(secondsOf(2), brake);
  rewind();
  assert.equal(ride.sim.stopArrival.notice, null, "着く前へ戻ったのに、残った");
  arrive(2);
  // 止まって 6 秒後に戻すと、止まって 1 秒ほどの所。知らせの続きが出て、また消える。
  drive(secondsOf(6), brake);
  assert.equal(ride.sim.stopArrival.notice, null);
  rewind();
  assert.ok(ride.sim.stopArrival.notice?.shownS <= 1.1, "続きが出ない");
  drive(secondsOf(STOP_NOTICE_S), brake);
  assert.equal(ride.sim.stopArrival.notice, null);
  assert.equal(ride.shown.length, 2);
});

test("差は 1 m に丸めて、手前・ぴったり・過ぎた所で言う", () => {
  assert.deepEqual(stopOffsetOf(-2.2), { side: "short", metres: 2 });
  assert.deepEqual(stopOffsetOf(0.4), { side: "on", metres: 0 });
  assert.deepEqual(stopOffsetOf(-0.4), { side: "on", metres: 0 });
  assert.deepEqual(stopOffsetOf(6.6), { side: "past", metres: 7 });
});

// ——終点——

/** 終点の `shortM` 手前から走ってきて止まった運転。 */
function arriveAtTerminus(direction, { aimM = 0, timeScale = 1, warmUpS = 0 } = {}) {
  const ride = newRide(terminusStopFor(direction), direction, 150, { timeScale });
  // 対向列車の時刻をずらす（自列車はブレーキを掛けたまま動かない）。
  ride.seconds(warmUpS);
  ride.driveIn(aimM);
  return ride;
}
/** 折り返すまで回し、折り返すときが来るまでの、見る人の実時間 [s] を返す（出発線が空くのを待った分は入れない）。 */
function viewerSecondsUntilTurn(ride) {
  const { direction, timeScale } = ride.sim;
  let viewerS = 0;
  for (let i = 0; ride.sim.direction === direction; i += 1) {
    ride.step();
    if (!ride.sim.waitingForDepartureTrack) viewerS += SIM_STEP_S / timeScale;
    assert.ok(i < 180 / SIM_STEP_S, "3 分たっても折り返さない");
  }
  return viewerS;
}

test("終点に走って着くと、向きを替えずに待って知らせ、見る人の 8 秒あとに折り返す", () => {
  for (const direction of [1, -1]) for (const timeScale of [1, 8]) for (const aimM of [0, 8]) {
    const name = `${terminusStopFor(direction).id} ×${timeScale}、${aimM} m 手前`;
    const ride = arriveAtTerminus(direction, { aimM, timeScale });
    assert.equal(ride.sim.direction, direction, `${name}：着いてすぐ向きが返った`);
    assert.equal(ride.sim.stopArrival.notice?.terminus, true, name);
    assert.equal(ride.sim.stopArrival.notice.stopId, terminusStopFor(direction).id);
    const stoodAtM = centreOf(ride.sim);
    const waitedS = viewerSecondsUntilTurn(ride);
    assert.ok(Math.abs(waitedS - TERMINUS_WAIT_S) < 0.1, `${name}：${waitedS.toFixed(2)} 秒`);
    assert.ok(Math.abs(centreOf(ride.sim) - stoodAtM) < 0.1, `${name}：待つあいだに動いた`);
    assert.equal(ride.sim.running, false);
    assert.equal(ride.sim.stopArrival.notice, null, `${name}：折り返したあとも残った`);
    // 折り返したあとは、力行を入れれば反対へ走り出し、着いたとは言わない。
    ride.sim.running = true;
    ride.seconds(8, { notch: 3, brakeCommand: 0 });
    assert.ok((centreOf(ride.sim) - stoodAtM) * -direction > 5, name);
    assert.equal(ride.sim.direction, -direction);
    assert.equal(ride.shown.length, 1, name);
  }
});

test("終点の端まで走ると、画の車体が止まるのと同時に速度も 0 になり、出るときはすぐ動く", () => {
  for (const direction of [1, -1]) {
    const ride = newRide(terminusStopFor(direction), direction, 60);
    // ブレーキを掛けずに端まで。力行を入れたままでも、車止めを押し続けずに待ちに入る。
    const power = { notch: 1, brakeCommand: 0 };
    for (let i = 0; ride.remaining() > 1e-6; i += 1) { ride.step(power); assert.ok(i < 5000); }
    assert.equal(ride.sim.speed, 0);
    ride.seconds(3, power);
    assert.equal(ride.sim.speed, 0);
    assert.equal(ride.sim.direction, direction);
    assert.equal(ride.sim.stopArrival.notice?.terminus, true);
    viewerSecondsUntilTurn(ride);
    ride.sim.running = true;
    const from = centreOf(ride.sim);
    while (ride.sim.speed < 1) ride.step({ notch: 3, brakeCommand: 0 });
    assert.ok(Math.abs(centreOf(ride.sim) - from) > 0, "走り出しても、画の車体が動かない");
  }
});

test("終点で扉を開けると、閉まり切ってカメラが戻り、少したつまで折り返さない", () => {
  assert.ok(AFTER_DOORS_S > DOOR_GLIDE_S.back, "カメラが運転席へ戻る前に折り返す");
  for (const direction of [1, -1]) for (const timeScale of [1, 8]) {
    const ride = arriveAtTerminus(direction, { timeScale });
    ride.sim.doors.command = "open";
    ride.seconds(60 * timeScale);
    assert.equal(ride.sim.direction, direction, "扉を開けたまま折り返した");
    ride.sim.doors.command = "closed";
    while (ride.sim.doors.openFraction > 0 || ride.sim.doors.stepFraction > 0) { ride.step(); assert.equal(ride.sim.direction, direction); }
    const waitedS = viewerSecondsUntilTurn(ride);
    assert.ok(Math.abs(waitedS - AFTER_DOORS_S) < 0.1, `×${timeScale}：${waitedS.toFixed(2)} 秒`);
  }
  // 早く閉めても、着いてから 8 秒は待つ。
  const quick = arriveAtTerminus(1);
  quick.sim.doors.command = "open";
  quick.seconds(1);
  quick.sim.doors.command = "closed";
  assert.ok(Math.abs(1 + viewerSecondsUntilTurn(quick) - TERMINUS_WAIT_S) < 0.1);
});

test("終点の待ちは、一時停止のあいだは進まず、位置を直すと着き直しになる", () => {
  const ride = arriveAtTerminus(1, { aimM: 12 });
  ride.seconds(5);
  ride.sim.running = false;
  ride.seconds(30);
  assert.equal(ride.sim.direction, 1);
  ride.sim.running = true;
  assert.ok(Math.abs(5 + viewerSecondsUntilTurn(ride) - TERMINUS_WAIT_S) < 0.1);

  const again = arriveAtTerminus(1, { aimM: 12 });
  again.seconds(5);
  again.nudge(5);
  assert.equal(again.sim.direction, 1);
  assert.equal(again.shown.length, 2);
  assert.ok(Math.abs(viewerSecondsUntilTurn(again) - TERMINUS_WAIT_S) < 0.1);
});

test("終点で待つあいだに行き先を替えると、そのまま反対へ出られる", () => {
  const ride = arriveAtTerminus(1);
  ride.seconds(3);
  // 行き先のボタン（useDriving.ts の changeDirection）と同じ書き換え。
  Object.assign(ride.sim, { direction: -1, reverser: 1, speed: 0, running: false, reversedAtM: null, stopArrival: createStopArrival() });
  ride.seconds(20);
  assert.equal(ride.sim.direction, -1);
  assert.equal(ride.sim.stopArrival.notice, null);
  ride.sim.running = true;
  ride.seconds(8, { notch: 3, brakeCommand: 0 });
  assert.ok(centreOf(ride.sim) < ROUTE_LENGTH - 5);
});

test("終点へ移った・終点で走り出した電車は、待たずに折り返す。扉が開いていれば、閉まってから", () => {
  for (const direction of [1, -1]) {
    const ride = newRide(terminusStopFor(direction), direction, 0);
    ride.step({ notch: 1, brakeCommand: 0 });
    assert.equal(ride.sim.direction, -direction, terminusStopFor(direction).id);
    assert.equal(ride.sim.running, false);

    const open = newRide(terminusStopFor(direction), direction, 0);
    open.sim.doors.command = "open";
    open.seconds(6);
    assert.equal(open.sim.direction, direction, "扉を開けたまま折り返した");
    open.sim.doors.command = "closed";
    open.seconds(6);
    assert.equal(open.sim.direction, -direction);
  }
});

test("待ちの状態が無かったころの撮影の記録は、昔のとおり、線路の端で止まった step で折り返す", () => {
  const ride = newRide(terminusStopFor(1), 1, 60);
  ride.sim.speed = 25;
  delete ride.sim.stopArrival;
  const traction = createTractionState();
  traction.speedKmh = 25;
  const stepper = createSimulationStepper();
  for (let i = 0; ride.sim.direction === 1; i += 1) {
    stepper.step(ride.sim, traction, { notch: 0, brakeCommand: ride.sim.distance > RUN_END_M ? 0.75 : 0 });
    assert.ok(i < 5000, "折り返さない");
  }
  assert.equal(ride.sim.reversedAtM, ROUTE_LENGTH);
  assert.equal(ride.sim.stopArrival, undefined);
});

test("終点で長く待っても、後ろの電車とも、折り返した先の電車とも重ならない", () => {
  for (const direction of [1, -1]) for (let warmUpS = 0; warmUpS < 300; warmUpS += 25) {
    const name = `${terminusStopFor(direction).id}、着くまでに ${warmUpS} 秒`;
    const ride = arriveAtTerminus(direction, { warmUpS });
    ride.sim.doors.command = "open";
    const check = () => {
      const { otherTrains } = ride.stepper.advanceFrame(ride.sim, ride.traction, { notch: 0, brakeCommand: 1 }, 0.1).view;
      const gaps = otherTrains.filter((other) => other.onRoute && other.lateralM === trainLateralFor(ride.sim.direction))
        .map((other) => Math.abs(other.distanceM - centreOf(ride.sim)));
      assert.ok(Math.min(Infinity, ...gaps) >= MIN_FOLLOWING_GAP_M - 1e-6, `${name}：${Math.min(...gaps).toFixed(1)} m`);
      return otherTrains;
    };
    for (let i = 0; i < 1500; i += 1) check();
    assert.equal(ride.sim.direction, direction);
    ride.sim.doors.command = "closed";
    let others = [];
    for (let i = 0; ride.sim.direction === direction; i += 1) { others = check(); assert.ok(i < 6000, `${name}：折り返せない`); }
    assert.ok(trackClearFor({ centerM: centreOf(ride.sim), direction: -direction }, others), name);
  }
});

test("折り返したあとに 5 秒戻すと、待っている途中へ戻り、残りを待って折り返す", () => {
  const history = createRewindHistory();
  const ride = arriveAtTerminus(1);
  const drive = () => {
    ride.step();
    history.note(ride.sim.running ? SIM_STEP_S : 0, () => structuredClone({ sim: ride.sim, traction: ride.traction, stepper: ride.stepper.snapshot(), powerNotch: 0, brakeCommand: 1 }));
  };
  while (ride.sim.direction === 1) drive();
  const point = history.rewind();
  assert.equal(point.sim.direction, 1);
  assert.equal(point.sim.running, true);
  Object.assign(ride.sim, point.sim);
  ride.traction = point.traction;
  ride.stepper.restore(point.stepper);
  assert.equal(ride.sim.stopArrival.notice?.terminus, true);
  const left = TERMINUS_WAIT_S - ride.sim.stopArrival.notice.shownS;
  assert.ok(left >= 4.9 && left <= 5.6, `残り ${left.toFixed(2)} 秒`);
  assert.ok(Math.abs(viewerSecondsUntilTurn(ride) - left) < 0.1);
});
