// 練習（practiceSteps.ts）が、運転の実際の値で先へ進むこと。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createSimulationStepper } from "../../../content/tamaden-1969/runtime/simulationStep.ts";
import { stopCentreFor } from "../../../content/tamaden-1969/runtime/safetyZoneLayout.ts";
import { SHARED_TRACK_START, STOPS, TRAIN_START_OFFSET } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { createTractionState } from "../../../content/tamaden-1969/runtime/tractionModel.ts";
import { loadRuntime } from "./runtimeModule.mjs";

const { PRACTICE_BRAKE_CUE_M, PRACTICE_LOOKS, PRACTICE_NEAR_M, PRACTICE_STEPS, nextPracticeStep, practiceLapse, practiceLeavingStop, practiceOnward, practiceStepDone, practiceStepLate, practiceStepReady, practiceSlopePhase, practiceStepBarred, practiceStopDistances, practiceStopFor, practiceStopOffset, practiceStopPhase } = await loadRuntime("practiceSteps.ts");
const { beatAim, depotAim, openingPart } = await loadRuntime("practiceView.ts");
const { OPENING } = await loadRuntime("guideOpening.ts");
const { STOP_WINDOW_M } = await loadRuntime("doorControl.ts");
const { MAP_FOG_OFF_DISTANCE_M } = await loadRuntime("cameraControls.ts");
const { MARK_CITY_EAST_M, MARK_CITY_WEST_M, OHASHI_DEPOT_FROM_M, OHASHI_DEPOT_TO_M, OSAKA_TOP_M, routeNoteAt } = await loadRuntime("practiceRoute.ts");
const { DEDICATED_TRACK_END_M, worldPoint } = await loadRuntime("routeFrame.ts");

const still = { cameraMode: "cab", year: "2025", power: 0, brake: 0, emergency: false, speedKmh: 0, looked: false, doors: "closed", doorsOperable: true, doorsShown: false, paused: false, looksTried: 0, worldReady: true, trainCentreM: 500, direction: 1, aheadM: 0, pastM: 0 };

const newSim = () => ({
  speed: 0, distance: 0, running: true, emergency: false, timeScale: 1, direction: 1, reverser: 1,
  reversedAtM: null, elapsedS: 0, waitingForDepartureTrack: false, collidedAtS: null,
  doors: { command: "closed", holdS: 0, openFraction: 0, doorLagS: 0, stepFraction: 0, stepLagS: 0 },
});
/** 1歩が「できた」になるまで走らせ、掛かった秒を返す。`limitS` までにならなければ null。 */
const secondsUntil = (step, sim, traction, controls, limitS) => {
  const stepper = createSimulationStepper();
  for (let i = 0; i < limitS * 50; i += 1) {
    if (practiceStepDone(step, { ...still, power: controls.notch, brake: controls.brakeCommand, emergency: sim.emergency, speedKmh: sim.speed })) return i / 50;
    stepper.step(sim, traction, controls);
  }
  return null;
};

test("渋谷で1段でも力行すれば数秒で「進んだ」になり、弱いブレーキでも「止まった」まで行ける", () => {
  for (const notch of [1, 2, 3, 4]) {
    const sim = newSim();
    const traction = createTractionState();
    const go = secondsUntil("go", sim, traction, { notch, brakeCommand: 0 }, 20);
    assert.ok(go !== null && go > 0 && go < 10, `${notch} 段：${go} 秒`);
    const stop = secondsUntil("stop", sim, traction, { notch: 0, brakeCommand: 0.25 }, 60);
    assert.ok(stop !== null && stop > 0, `${notch} 段から止まるまで：${stop} 秒`);
  }
});

test("動かしていないあいだは、どの歩も済まない。惰行で止まっただけでは「止まった」にしない", () => {
  // 2025年を見る歩は1969年へ替えたあと、外から見る歩は運転席から、再開は一時停止のあとにだけ回ってくる。
  const from = { year: { year: "2025" }, resume: { paused: true }, outside: { cameraMode: "cab" }, depotThen: { year: "2025" } };
  for (const step of PRACTICE_STEPS) assert.equal(practiceStepDone(step, { ...still, year: "1969", cameraMode: "follow", ...from[step] }), false, step);
});

test("扉の歩は、開けてから閉まり切ると済み、扉を扱えない所では飛ばす", () => {
  const stopped = { ...still, year: "1969", trainCentreM: stopCentreFor(STOPS[1], 1) };
  for (const doors of ["opening", "open", "closing"]) assert.equal(practiceStepDone("doors", { ...stopped, doors, doorsShown: true }), false, doors);
  assert.ok(practiceStepDone("doors", { ...stopped, doorsShown: true }));
  const from = PRACTICE_STEPS.indexOf("doors");
  assert.equal(PRACTICE_STEPS[nextPracticeStep(from, stopped)], "doors");
  assert.equal(PRACTICE_STEPS[nextPracticeStep(from, { ...stopped, doorsOperable: false })], "leave");
});

test("年代は、街の入れ替えが済んでから「替わった」になる", () => {
  assert.equal(practiceStepDone("year", { ...still, year: "1969", worldReady: false }), false);
  assert.equal(practiceStepDone("year", { ...still, year: "1969" }), true);
});

test("先に済ませた歩は飛ばし、全部済んでいれば終わる", () => {
  const running = { ...still, year: "1969", power: 2, speedKmh: 20 };
  // 外から見たまま走り出した人には、運転席へ移るように言う。もう運転席にいる人には言わない。
  assert.equal(PRACTICE_STEPS[nextPracticeStep(0, { ...running, cameraMode: "follow" })], "cab");
  assert.equal(PRACTICE_STEPS[nextPracticeStep(0, running)], "look");
  assert.equal(PRACTICE_STEPS[nextPracticeStep(0, { ...running, looked: true })], "stop");
  const stopped = { ...running, power: 0, speedKmh: 0, brake: 1, looked: true };
  const last = PRACTICE_STEPS.indexOf("stop");
  // 停まったら扉。開け閉めまで済んでいれば、発車。
  assert.equal(PRACTICE_STEPS[nextPracticeStep(last, stopped)], "doors");
  Object.assign(stopped, { doorsShown: true });
  assert.equal(PRACTICE_STEPS[nextPracticeStep(last, stopped)], "leave");
  // 色まで選び終えていれば、残りは無い。
  assert.equal(nextPracticeStep(PRACTICE_STEPS.indexOf("colour"), { ...stopped, looksTried: PRACTICE_LOOKS }), PRACTICE_STEPS.length);
});

const stopNow = (sim, power, brake) => ({ ...still, power, brake, speedKmh: sim.speed, ...practiceStopDistances(sim.distance + TRAIN_START_OFFSET, 1) });

/** 札の言うとおりに運転する人。合図が替わってから `lateS` 秒後に手を動かす。止まるまで走らせ、停止位置を何 m 過ぎたかを返す。 */
function obey({ sim, leaving = null, notch, brake, lateS }) {
  const traction = createTractionState();
  const stepper = createSimulationStepper();
  let [power, braking, phase, since] = [notch, 0, null, 0];
  for (let i = 0; i < 300 * 50; i += 1) {
    const now = { ...still, power, brake: braking, speedKmh: sim.speed, ...practiceStopDistances(sim.distance + TRAIN_START_OFFSET, 1, leaving) };
    if (practiceStepDone("stop", now)) return now.pastM;
    const next = practiceStopPhase(now);
    if (next !== phase) [phase, since] = [next, i];
    if (i - since > lateS * 50) {
      if (phase === "brake" && braking === 0) [power, braking] = [0, brake];
      if (phase === "short" && power === 0) [power, braking] = [2, 0];
    }
    stepper.step(sim, traction, { notch: power, brakeCommand: braking });
  }
  return null;
}

test("札のとおりに掛ければ、どの段・どの強さでも次の停留場に止まり、ほとんどは扉の開く範囲に入る", () => {
  const past = [2, 3, 4].flatMap((lateS) => [2, 3, 4].flatMap((notch) => [0.25, 0.5, 1].map((brake) => obey({ sim: newSim(), notch, brake, lateS }))));
  for (const m of past) assert.ok(m !== null && m >= -STOP_WINDOW_M && m <= PRACTICE_NEAR_M, `${m} m`);
  assert.ok(past.filter((m) => m <= STOP_WINDOW_M).length >= past.length * 0.9, past.map(Math.round).join(" "));
});

test("車庫の前で再開した人も、坂を下った速さのまま大橋で止まれる", () => {
  const leaving = STOPS[1];
  for (const fromM of [OHASHI_DEPOT_FROM_M, OHASHI_DEPOT_TO_M]) for (const speed of [30, 40, 45]) for (const brake of [0.5, 1]) {
    const m = obey({ sim: { ...newSim(), distance: fromM - TRAIN_START_OFFSET, speed }, leaving, notch: 0, brake, lateS: 2 });
    assert.ok(m !== null && Math.abs(m) <= STOP_WINDOW_M, `${fromM} m・${speed} km/h・${brake}：${m} m`);
  }
});

test("大坂は、何もしなければ速すぎると言い、軽いブレーキ1段でちょうどよい速さのまま車庫の前へ着く", () => {
  const down = (brakeCommand) => {
    const sim = { ...newSim(), distance: OSAKA_TOP_M - TRAIN_START_OFFSET, speed: 45 };
    const traction = createTractionState();
    const stepper = createSimulationStepper();
    while (sim.distance + TRAIN_START_OFFSET < OHASHI_DEPOT_FROM_M) stepper.step(sim, traction, { notch: 0, brakeCommand });
    return practiceSlopePhase(sim.speed);
  };
  assert.equal(down(0), "fast");
  assert.equal(down(0.25), "ok");
});

test("車庫の歩は、止めているあいだだけ。通り過ぎた人・再開した人・ほかの向きの人には飛ばす", () => {
  const here = { ...still, year: "1969", trainCentreM: OHASHI_DEPOT_FROM_M + 20, speedKmh: 40 };
  const next = (from, now) => PRACTICE_STEPS[nextPracticeStep(PRACTICE_STEPS.indexOf(from), now)];
  assert.equal(next("slope", here), "pause");
  assert.equal(next("pause", { ...here, paused: true }), "outside");
  // もう「追尾」にいる人にも、車庫の見える所まで引く歩を出す。
  assert.equal(next("pause", { ...here, paused: true, cameraMode: "follow" }), "outside");
  assert.equal(next("depotNow", { ...here, paused: true, cameraMode: "follow" }), "depotNow");
  assert.equal(next("depotNow", { ...here, paused: true, cameraMode: "follow", year: "2025" }), "depotThen");
  assert.equal(next("depotThen", { ...here, paused: true, cameraMode: "follow" }), "inside");
  for (const step of ["outside", "depotNow", "depotThen", "inside", "resume"]) assert.equal(next(step, here), "stopOhashi", step);
  assert.equal(next("pause", { ...here, trainCentreM: OHASHI_DEPOT_TO_M + 1 }), "stopOhashi");
  // 上通を通り過ぎた人にも、坂と車庫は見せる。
  assert.equal(next("stop", { ...here, trainCentreM: stopCentreFor(STOPS[1], 1) + PRACTICE_NEAR_M + 1, doorsOperable: false }), "slope");
  // 大橋から先や、渋谷ゆきで始めた人は、発車したら色を選ぶ。
  for (const now of [{ trainCentreM: 2100 }, { trainCentreM: 1000, direction: -1 }]) assert.equal(next("leave", { ...here, doorsOperable: false, ...now }), "colour");
  // 区間の端に着いた人には、発車と言わない。
  assert.ok(practiceStepBarred("leave", { ...here, trainCentreM: stopCentreFor(STOPS.at(-1), 1) }));
});

test("行き過ぎて5秒戻した人には、ブレーキを掛けて走っているあいだ、発車と言わない", () => {
  const back = { ...still, speedKmh: 13, brake: 0.5, trainCentreM: stopCentreFor(STOPS[1], 1) - 15, doorsOperable: false };
  assert.equal(practiceStepDone("leave", back), false);
  assert.equal(practiceStepDone("leave", { ...back, brake: 0 }), true);
});

test("ブレーキの合図が出てから止まるまで、強く掛けても合図の札は引っ込まない", () => {
  for (const speed of [35, 40, 45]) for (const brake of [0.5, 0.75, 1]) for (const lateS of [1, 2]) {
    const sim = { ...newSim(), distance: OHASHI_DEPOT_FROM_M - TRAIN_START_OFFSET, speed };
    const traction = createTractionState();
    const stepper = createSimulationStepper();
    let since = null;
    for (let i = 0; i < 60 * 50 && sim.speed > 0.3; i += 1) {
      const braking = since !== null && i - since > lateS * 50 ? brake : 0;
      const phase = practiceStopPhase({ power: 0, brake: braking, speedKmh: sim.speed, ...practiceStopDistances(sim.distance + TRAIN_START_OFFSET, 1, STOPS[1]) });
      if (phase === "brake") since ??= i;
      else if (since !== null) assert.fail(`${speed} km/h・${brake}・${lateS} 秒：${phase}`);
      stepper.step(sim, traction, { notch: 0, brakeCommand: braking });
    }
    assert.notEqual(since, null);
  }
});

test("車庫を見る構図は、どこで止めても電車から見て車庫の反対の側に回る", () => {
  for (const m of [OHASHI_DEPOT_FROM_M, OHASHI_DEPOT_TO_M]) for (const height of [390, 844]) {
    const { yaw, zoom } = depotAim(m, height);
    // yaw 0 が真後ろ、負が進行方向の右。
    assert.ok(yaw < -0.3 && yaw > -Math.PI / 2, `${yaw}`);
    assert.ok(23 * zoom < MAP_FOG_OFF_DISTANCE_M);
  }
});

test("坂の途中で止まっても、済んだ事にもブレーキの合図にもせず、進むように言う", () => {
  // 1段だけだと、上通の手前の上り坂を登り切れない。
  const sim = newSim();
  const traction = createTractionState();
  const stepper = createSimulationStepper();
  for (let i = 0; i < 200 * 50; i += 1) stepper.step(sim, traction, { notch: 1, brakeCommand: 0 });
  const now = stopNow(sim, 1, 0);
  assert.ok(sim.speed < 0.3 && now.aheadM > PRACTICE_BRAKE_CUE_M, `残り ${now.aheadM} m、${sim.speed} km/h`);
  assert.equal(practiceStopPhase(now), "short");
  assert.equal(practiceStepDone("stop", { ...now, power: 0, brake: 1 }), false);
});

test("見回すのはホームの上屋を抜けてから言い、触らないまま停留場が近づいたら、そこまでの歩を飛ばす", async () => {
  const station = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/data/world/shibuya-terminal-rec2.json", import.meta.url), "utf8"));
  const canopyEndM = Math.max(...JSON.stringify(station).matchAll(/"canopyToRouteM":(\d+)/g).map((found) => Number(found[1])));
  assert.equal(practiceStepReady("look", canopyEndM - 1, 1), false);
  assert.equal(practiceStepReady("look", canopyEndM, 1), true);
  for (const step of ["cab", "go", "stop"]) assert.equal(practiceStepReady(step, 0, 1), true, step);
  assert.equal(practiceStepReady("slope", OSAKA_TOP_M - 1, 1), false);
  assert.equal(practiceStepReady("slope", OSAKA_TOP_M, 1), true);
  // 上通から始めて見回さない人にも、坂の速さと車庫を言う。
  assert.equal(practiceStepLate("look", { aheadM: 590, trainCentreM: OSAKA_TOP_M - 1, direction: 1 }), false);
  assert.equal(practiceStepLate("look", { aheadM: 590, trainCentreM: OSAKA_TOP_M, direction: 1 }), true);
  const at = (trainCentreM) => ({ trainCentreM, direction: 1, ...practiceStopDistances(trainCentreM, 1) });
  const cueM = stopCentreFor(STOPS[1], 1) - PRACTICE_BRAKE_CUE_M;
  assert.deepEqual(["look", "cab", "stop"].map((step) => practiceStepLate(step, at(cueM + 1))), [true, true, false]);
  assert.deepEqual(["look", "cab", "stop"].map((step) => practiceStepLate(step, at(cueM - 1))), [false, false, false]);
  // 何もしない人にも路線の話を出す。上通から先で始めた練習では、停留場が近づくまで待つ。
  assert.deepEqual([150, 210, 800].map((m) => practiceStepLate("look", at(m))), [false, true, false]);
  // 何もなぞらず、視点も替えず、1969年へも替えずに走り続けた人。
  const ride = (from, step) => {
    const seen = [];
    let far = false;
    for (let m = from; m < stopCentreFor(STOPS[1], 1); m += 1) {
      const lapse = practiceLapse(step, at(m), far);
      far = lapse.far;
      if (!lapse.lapsed) continue;
      step = PRACTICE_STEPS[PRACTICE_STEPS.indexOf(step) + 1];
      seen.push([step, m]);
    }
    return seen;
  };
  assert.deepEqual(ride(60, "look"), [["stop", 200]]);
  assert.equal(ride(60, "year").at(-1)[0], "stop");
  // 停留場のすぐ手前で始めた練習では、まだ何もしていないうちに飛ばさない。
  assert.deepEqual(ride(cueM + 30, "look"), []);
});

test("待つあいだにカメラを回すのは渋谷で止まっているあいだだけで、霧も読む範囲も変えず、同じ向きに回り続ける", () => {
  const waiting = { step: "year", praise: false, again: false, following: true, standing: true, trainCentreM: TRAIN_START_OFFSET, direction: 1 };
  assert.equal(openingPart(waiting), "before");
  assert.equal(openingPart({ ...waiting, praise: true }), "after");
  assert.equal(openingPart({ ...waiting, again: true }), "again");
  assert.equal(openingPart({ ...waiting, step: "cab" }), "ready");
  for (const change of [{ step: "cab", praise: true }, { step: "go" }, { step: "look" }, { step: null }, { following: false }, { standing: false }, { trainCentreM: 700 }, { direction: -1 }]) assert.equal(openingPart({ ...waiting, ...change }), null);
  const aims = [...OPENING.before, ...OPENING.after].flatMap((beat) => beat.aim ?? []);
  for (const [i, aim] of aims.entries()) {
    assert.ok(23 * aim.zoom < MAP_FOG_OFF_DISTANCE_M);
    assert.ok(aim.yaw < (aims[i - 1]?.yaw ?? 0), "引き返さない");
  }
  // 札が替わっても、回る先は同じ。
  assert.deepEqual(OPENING.ready.at(-1).aim, OPENING.after.at(-1).aim);
});

test("どの場面も、最後は乗る人が触るまで待つ。押した直後はカメラを止める", () => {
  for (const beats of Object.values(OPENING)) {
    assert.deepEqual(beats.map((beat) => beat.s === null), beats.map((_, i) => i === beats.length - 1));
  }
  assert.equal(OPENING.after[0].id, "hush");
  assert.equal(OPENING.after[0].aim, undefined);
});

test("着いた向きが畳まれても、同じ側へ回り続け、押し直した人を1周させない", () => {
  const [, town] = OPENING.after; // 引く場面。
  const drift = OPENING.ready.at(-1);
  const folded = Math.atan2(Math.sin(town.aim.yaw), Math.cos(town.aim.yaw));
  assert.equal(beatAim(town, OPENING.before[0].aim.yaw).yaw, town.aim.yaw);
  assert.ok(Math.abs(beatAim(town, folded).yaw - folded) < 1e-9);
  const turned = beatAim(drift, folded).yaw - folded;
  assert.ok(Math.abs(turned - (drift.aim.yaw - town.aim.yaw)) < 1e-9, `${turned}`);
  assert.equal(beatAim(OPENING.after[0], 0), null);
});

test("出てきた起点は、止まる停留場に数えない", () => {
  assert.ok(Math.abs(practiceStopDistances(TRAIN_START_OFFSET, 1).pastM) > PRACTICE_NEAR_M);
});

test("練習を始めた停留場は、出てすぐの「止まる所」に数えない", () => {
  for (const [index, direction] of [[1, 1], [2, -1]]) {
    const m = (pastM) => stopCentreFor(STOPS[index], direction) + pastM * direction;
    for (const from of [-STOP_WINDOW_M, 0, PRACTICE_NEAR_M]) assert.equal(practiceLeavingStop(m(from), direction), STOPS[index]);
    // これから停まる手前なら、その停留場で練習できる。
    assert.equal(practiceLeavingStop(m(-STOP_WINDOW_M - 5), direction), null);
    for (const pastM of [-2, 30]) {
      const now = { power: 0, brake: 0, speedKmh: 20, ...practiceStopDistances(m(pastM), direction, STOPS[index]) };
      assert.equal(practiceStopPhase(now), "ride", `${pastM} m`);
      assert.equal(practiceStopFor(m(pastM), direction, STOPS[index]), STOPS[index + direction]);
    }
  }
  assert.ok(practiceStepDone("go", { ...still, power: 0, speedKmh: 30 }), "惰行でも、もう走っている");
});

test("練習のあとの「次は」は、着いた停留場の先を言い、区間の端では言わない", () => {
  const at = (index, direction, offM = 0) => practiceOnward(stopCentreFor(STOPS[index], direction) + offM, direction);
  for (const offM of [-PRACTICE_NEAR_M, -STOP_WINDOW_M, 0, STOP_WINDOW_M, PRACTICE_NEAR_M]) {
    assert.equal(practiceStopFor(stopCentreFor(STOPS[1], 1) + offM, 1), STOPS[1], `止まる停留場：${offM} m`);
    // 扉の開く範囲より手前で止まったら、「次は」はまだその停留場。
    assert.equal(at(1, 1, offM).stop, offM < -STOP_WINDOW_M ? STOPS[1] : STOPS[2], `${offM} m`);
    assert.equal(at(2, -1, offM).stop, offM > STOP_WINDOW_M ? STOPS[2] : STOPS[1], `${offM} m`);
  }
  assert.equal(at(STOPS.length - 1, 1), null);
  assert.equal(at(0, -1), null);
  // 上通は向きごとに停まる所がずれている。反対の向きの停止位置で扉を開けたら、もう着いている。
  const across = stopCentreFor(STOPS[1], -1);
  assert.equal(practiceOnward(across, 1, true).stop, STOPS[2]);
  const end = stopCentreFor(STOPS.at(-1), 1) - stopCentreFor(STOPS[1], 1);
  assert.ok(Math.abs(at(1, 1).toEndM - end) < 1e-6);
});

test("扉の開く範囲から外れて止まったら、どちらへ何 m 外れたかを言う", () => {
  for (const [index, direction] of [[1, 1], [2, -1]]) {
    const off = (pastM) => practiceStopOffset(stopCentreFor(STOPS[index], direction) + pastM * direction, direction);
    assert.equal(off(0), null);
    assert.equal(off(-STOP_WINDOW_M), null);
    assert.deepEqual(off(-42), { side: "short", metres: 42 });
    assert.deepEqual(off(42), { side: "past", metres: 42 });
  }
});

test("路線の説明は、渋谷から大坂の上までだけで、年代ごとに出す", () => {
  for (const edition of ["1969", "2025"]) {
    assert.equal(routeNoteAt(DEDICATED_TRACK_END_M, 1, edition), edition === "1969" ? "cobbles" : null);
    // 上通に停まっていた人が発車したら、石畳の話をくり返さず、すぐに次の話へ移る。
    assert.equal(routeNoteAt(stopCentreFor(STOPS[1], 1) - 1, 1, edition), null);
    assert.equal(routeNoteAt(stopCentreFor(STOPS[1], 1), 1, edition), "route246");
    assert.equal(routeNoteAt(MARK_CITY_WEST_M, 1, edition), edition === "2025" ? "toStreetModern" : "toStreet");
    assert.equal(routeNoteAt(OSAKA_TOP_M - 1, 1, edition), edition === "1969" ? "openSky" : "underExpressway");
    assert.equal(routeNoteAt(OSAKA_TOP_M, 1, edition), null);
    for (let m = 0; m < 1100; m += 10) assert.equal(routeNoteAt(m, -1, edition), null);
  }
  assert.equal(routeNoteAt(160, 1, "1969"), "jointBeat");
  assert.equal(routeNoteAt(250, 1, "1969"), "ginzaDepot");
  // 札は4.5秒残るので、銀座線の電車が見えなくなる手前で出すのをやめる。
  assert.equal(routeNoteAt(280, 1, "1969"), null);
  assert.equal(routeNoteAt(250, 1, "2025"), null);
});

test("渋谷マークシティの範囲は、配る2025年の建物の輪郭が線路に掛かる範囲", async () => {
  const tile = JSON.parse(await readFile(new URL("../../../public/tamaden-1969/modern/buildings-0.json", import.meta.url), "utf8"));
  const index = tile.lod2Buildings.findIndex((_, i) => tile.lod2Ids[i] === "shibuya-station-block");
  const building = tile.lod2Buildings[index];
  const [cx, cz] = tile.headers[building];
  const ring = [];
  for (let i = 0; i < tile.rings[building].length; i += 2) ring.push([(cx + tile.rings[building][i]) / 100, (cz + tile.rings[building][i + 1]) / 100]);
  const covered = (m) => {
    const { x, z } = worldPoint(m, 0, 0);
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[j];
      if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
    }
    return inside;
  };
  for (let m = MARK_CITY_EAST_M + 1; m < MARK_CITY_WEST_M; m += 5) assert.ok(covered(m), `${m} m`);
  assert.ok(!covered(MARK_CITY_EAST_M - 3) && !covered(MARK_CITY_WEST_M + 3));
});
