// 対向列車の運転（F05-2、F05-3bで運転間隔の列車群へ）。
//
// 位置が時計の純関数であることが、この設計の要点である。ここではその性質——
// 運転間隔、所要、周期、すれ違い、走る軌道——を、runtimeを動かさずに数として
// 確かめる。値の正本は REF-RTE-TAMAGAWA-1969-SERVICE-PATTERN で、間隔と所要は
// REF-RTE-TAMAGAWA-1969-TIMETABLE（時刻表の要約欄から導いた値）から来る。
import assert from "node:assert/strict";
import test from "node:test";
import { createSimulationStepper } from "../../../content/tamaden-1969/runtime/simulationStep.ts";
import { createTractionState } from "../../../content/tamaden-1969/runtime/tractionModel.ts";
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

import { ROUTE_LENGTH, SPINE_LENGTH, STOPS, trackCentreSpacing_m, TRAIN_START_OFFSET } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { trainLateralFor } from "../../../content/tamaden-1969/runtime/runDirection.ts";
import { SHIBUYA_TERMINAL } from "../../../content/tamaden-1969/runtime/terminalDatum.ts";
import servicePattern from "../../../content/tamaden-1969/reference/annotations/REF-RTE-TAMAGAWA-1969-SERVICE-PATTERN.json" with { type: "json" };
import timetable from "../../../content/tamaden-1969/reference/annotations/REF-RTE-TAMAGAWA-1969-TIMETABLE.json" with { type: "json" };
import vehiclePerformance from "../../../content/tamaden-1969/reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };
import { CAR_BODY_LENGTH, CAR_CENTER_OFFSET, VEHICLE_LENGTH } from "../../../content/tamaden-1969/runtime/deha200SideLayout.ts";
import {
  MIN_FOLLOWING_GAP_M,
  OTHER_TRAIN_CRUISE_KMH,
  OTHER_TRAIN_CYCLE_SECONDS,
  OTHER_TRAIN_HEADWAY_S,
  OTHER_TRAIN_LEGS,
  OTHER_TRAIN_ON_ROUTE_SECONDS,
  OTHER_TRAIN_RENDER_POOL,
  TRAIN_SERVICE_SOURCE_ID,
  OTHER_TRAIN_UNIT_COUNT,
  ROUTE_EDGE_M,
  UNIT_LENGTH_M,
  createOtherTrainDispatcher,
  followingLimitFor,
  trainServiceStatesAt,
  playerBlocksLeg,
  trackClearFor,
} from "../../../content/tamaden-1969/runtime/trainService.ts";
import { SHIBUYA_STOP_CENTER_M } from "../../../content/tamaden-1969/runtime/safetyZoneLayout.ts";


test("運転の数値はruntimeではなく宣言annotationが正本で、間隔と所要は時刻表の要約欄から導く", () => {
  assert.equal(servicePattern.id, TRAIN_SERVICE_SOURCE_ID);
  // 時刻表Masterの取得状況を、Master側の状態と食い違わずに書いてある。
  assert.equal(servicePattern.pendingMaster.id, timetable.id);
  assert.equal(servicePattern.pendingMaster.status, timetable.status);
  // 間隔と所要は導いた値で、出典を持つ。
  const service = servicePattern.service;
  assert.equal(service.trunkHeadwayS.basis, "derived");
  assert.equal(service.trunkHeadwayS.sourceId, timetable.id);
  assert.equal(service.trunkHeadwayS.value, timetable.derived.daytimeTrunkHeadwayMin.value * 60);
  assert.equal(service.shibuyaSangenjayaRunS.basis, "derived");
  assert.equal(service.shibuyaSangenjayaRunS.value, timetable.derived.shibuyaSangenjayaRunMin.value * 60);
  // 巡航速度は宣言しない（所要から解く）。
  assert.equal(service.cruiseSpeedKmh.value, undefined);
  assert.equal(service.cruiseSpeedKmh.derivedFrom, "shibuyaSangenjayaRunS");
  // 加減速・停車時分は史料ではなく宣言値。
  for (const key of ["accelerationMs2", "brakingMs2", "stopDwellS", "terminusDwellS"]) {
    assert.equal(service[key].basis, "assumed", key);
    assert.ok(service[key].note.length > 0, key);
  }
  // 系統は時刻表Masterの交互運転から。
  assert.deepEqual(service.systems.value.map((system) => system.destination), ["二子玉川園", "下高井戸"]);
  // 演出上の選択は史料と混ぜず、別の節に置く。
  for (const key of ["startAtStopId", "startOffsetS", "entryExit"]) {
    assert.equal(servicePattern.scenario[key].basis, "declared-scenario-choice", key);
  }
  assert.ok(servicePattern.unresolved.length > 0);
});

test("対向列車は渋谷で車止めを越えない", () => {
  // 1周ぶんを1秒おきに見て、渋谷寄りの車体の端がいちばん出た所を測る。
  const bufferStopM = SHIBUYA_TERMINAL.terminalEnvelope.bufferStopRouteDistanceM;
  let frontmostM = Infinity;
  for (let t = 0; t < OTHER_TRAIN_CYCLE_SECONDS; t += 1) {
    for (const state of trainServiceStatesAt(t)) {
      if (state.onRoute) frontmostM = Math.min(frontmostM, state.distanceM - UNIT_LENGTH_M / 2);
    }
  }
  assert.ok(frontmostM >= bufferStopM, `先頭 ${frontmostM.toFixed(2)} m、車止め ${bufferStopM} m`);
  // 自列車と同じ位置に止まる（同じ datum から読む）。
  assert.ok(Math.abs(frontmostM + UNIT_LENGTH_M / 2 - SHIBUYA_TERMINAL.stopDatum.vehicleCenterRouteDistanceM) < 0.01);
});

test("ループは渋谷を出て三軒茶屋の先から画面外へ出、先端から入って渋谷で折り返す", () => {
  // 停留場の数だけの往復＋画面外への出入りの2 leg。
  assert.equal(OTHER_TRAIN_LEGS.length, (STOPS.length - 1) * 2 + 2);
  assert.equal(OTHER_TRAIN_LEGS[0].fromM, OTHER_TRAIN_LEGS.at(-1).toM);
  for (let index = 1; index < OTHER_TRAIN_LEGS.length; index += 1) {
    assert.equal(OTHER_TRAIN_LEGS[index].fromM, OTHER_TRAIN_LEGS[index - 1].toM);
    assert.ok(Math.abs(OTHER_TRAIN_LEGS[index].startS
      - (OTHER_TRAIN_LEGS[index - 1].startS + OTHER_TRAIN_LEGS[index - 1].runS + OTHER_TRAIN_LEGS[index - 1].dwellS)) < 1e-9);
  }
  // 三軒茶屋では折り返さない：出入りは線の先端で、車体の端は線の端を越えない。
  const exit = OTHER_TRAIN_LEGS.find((leg) => leg.offRouteAfter);
  assert.equal(exit.fromM, ROUTE_LENGTH);
  assert.equal(exit.toM, ROUTE_EDGE_M);
  assert.ok(ROUTE_EDGE_M + UNIT_LENGTH_M / 2 <= SPINE_LENGTH);
  assert.ok(ROUTE_EDGE_M > ROUTE_LENGTH + 200);
  assert.ok(exit.leavesAtSpeed);
  assert.ok(OTHER_TRAIN_LEGS.find((leg) => leg.fromM === ROUTE_EDGE_M).entersAtSpeed);
  // ループの長さは運転間隔の整数倍で、系統が交互なので運用数は偶数。
  assert.equal(OTHER_TRAIN_CYCLE_SECONDS, OTHER_TRAIN_UNIT_COUNT * OTHER_TRAIN_HEADWAY_S);
  assert.equal(OTHER_TRAIN_UNIT_COUNT % 2, 0);
  assert.ok(exit.dwellS >= servicePattern.service.offRouteLoopS.value);
});

test("渋谷—三軒茶屋の所要は約9分で、どちら向きも同じ。巡航速度は最高運転速度より低い", () => {
  const runBetween = (fromM, toM) => {
    const legs = OTHER_TRAIN_LEGS.filter((leg) => !leg.offRouteAfter && !leg.entersAtSpeed
      && Math.min(leg.fromM, leg.toM) >= Math.min(fromM, toM) && Math.max(leg.fromM, leg.toM) <= Math.max(fromM, toM)
      && Math.sign(leg.toM - leg.fromM) === Math.sign(toM - fromM));
    // 最後の停留場（終点）での停車は所要に含めない。
    return legs.reduce((sum, leg) => sum + leg.runS + leg.dwellS, 0) - legs.at(-1).dwellS;
  };
  const outbound = runBetween(0, ROUTE_LENGTH);
  const inbound = runBetween(ROUTE_LENGTH, 0);
  assert.ok(Math.abs(outbound - servicePattern.service.shibuyaSangenjayaRunS.value) < 0.5, `${outbound}`);
  assert.ok(Math.abs(inbound - outbound) < 1e-6);
  assert.ok(OTHER_TRAIN_CRUISE_KMH < 40 && OTHER_TRAIN_CRUISE_KMH > 20, `${OTHER_TRAIN_CRUISE_KMH}`);
  let maxSpeed = 0;
  for (let t = 0; t < OTHER_TRAIN_CYCLE_SECONDS; t += 1) {
    for (const state of trainServiceStatesAt(t)) maxSpeed = Math.max(maxSpeed, state.speedKmh);
  }
  assert.ok(maxSpeed <= OTHER_TRAIN_CRUISE_KMH + 1e-6, `${maxSpeed}`);
});

test("位置は時計の純関数で、編成は運転間隔ずつずれて同じループを回る", () => {
  for (const t of [0, 37.5, 120, 301, 1777]) {
    const a = trainServiceStatesAt(t);
    assert.deepEqual(a, trainServiceStatesAt(t));
    const later = trainServiceStatesAt(t + OTHER_TRAIN_HEADWAY_S);
    const wrapped = trainServiceStatesAt(t + OTHER_TRAIN_CYCLE_SECONDS);
    for (let unit = 0; unit < OTHER_TRAIN_UNIT_COUNT; unit += 1) {
      // 1運転間隔あとの次の編成は、いまのこの編成と同じ場所に居る。
      const next = later[(unit + 1) % OTHER_TRAIN_UNIT_COUNT];
      assert.ok(Math.abs(next.distanceM - a[unit].distanceM) < 1e-6, `t=${t} unit=${unit}`);
      assert.equal(next.direction, a[unit].direction);
      assert.ok(Math.abs(wrapped[unit].distanceM - a[unit].distanceM) < 1e-6);
    }
  }
});

test("渋谷からは5分おきに発車し、画面内には常に4〜5本、三軒茶屋で折り返す電車は無い", () => {
  const departures = [];
  let previous = trainServiceStatesAt(0);
  for (let t = 0.5; t <= 3600; t += 0.5) {
    const states = trainServiceStatesAt(t);
    const onRoute = states.filter((state) => state.onRoute).length;
    assert.ok(onRoute >= 4 && onRoute <= 5, `t=${t} onRoute=${onRoute}`);
    assert.ok(onRoute <= OTHER_TRAIN_RENDER_POOL);
    states.forEach((state, unit) => {
      const before = previous[unit];
      if (before.distanceM === SHIBUYA_STOP_CENTER_M && state.distanceM > SHIBUYA_STOP_CENTER_M) departures.push(t);
      // 画面内で向きが変わるのは渋谷だけ。
      if (before.onRoute && state.onRoute && before.direction !== state.direction) assert.equal(state.distanceM, SHIBUYA_STOP_CENTER_M, `t=${t}`);
    });
    previous = states;
  }
  assert.equal(departures.length, 12);
  for (let index = 1; index < departures.length; index += 1) {
    assert.ok(Math.abs(departures[index] - departures[index - 1] - OTHER_TRAIN_HEADWAY_S) <= 0.5);
  }
});

test("所定どおりに走る自列車は、片道で3〜4回、約2.5分ごとにすれ違う", () => {
  // 自列車を、編成と同じ運転曲線で、前後の編成のちょうど中間（半間隔）に置く。
  const halfwayUnit = (t) => trainServiceStatesAt(t - OTHER_TRAIN_HEADWAY_S / 2)[0];
  const tripStart = (() => {
    for (let t = 0; t < 3600; t += 0.5) {
      if (halfwayUnit(t).distanceM === SHIBUYA_STOP_CENTER_M && halfwayUnit(t + 0.5).distanceM > SHIBUYA_STOP_CENTER_M) return t;
    }
    throw new Error("no departure");
  })();
  const meetings = [];
  let previousSide = null;
  for (let t = tripStart; t <= tripStart + servicePattern.service.shibuyaSangenjayaRunS.value; t += 0.25) {
    const player = halfwayUnit(t);
    const sides = trainServiceStatesAt(t).map((state) => (
      state.onRoute && state.direction < 0 ? Math.sign(state.distanceM - player.distanceM) : 0
    ));
    if (previousSide) sides.forEach((side, unit) => { if (previousSide[unit] > 0 && side < 0) meetings.push({ t, at: player.distanceM }); });
    previousSide = sides;
  }
  assert.ok(meetings.length >= 3 && meetings.length <= 4, `${meetings.length}`);
  for (let index = 1; index < meetings.length; index += 1) {
    const interval = meetings[index].t - meetings[index - 1].t;
    assert.ok(interval > 100 && interval < 200, `${interval}`);
  }
});

test("編成は自分の向きの線路を走り、正対する自列車とは軌道中心間隔だけ離れる", () => {
  const seen = new Set();
  for (let t = 0; t < OTHER_TRAIN_CYCLE_SECONDS; t += 7) {
    for (const state of trainServiceStatesAt(t)) {
      if (!state.onRoute) continue;
      const lateral = trainLateralFor(state.direction);
      seen.add(lateral);
      assert.equal(Math.abs(lateral - trainLateralFor(state.direction > 0 ? -1 : 1)), trackCentreSpacing_m);
    }
  }
  assert.equal(seen.size, 2);
});

test("系統は交互で、各編成はいつも同じ系統を回る", () => {
  const states = trainServiceStatesAt(0);
  states.forEach((state, unit) => {
    assert.equal(state.systemDestination, servicePattern.service.systems.value[unit % 2].destination);
    assert.equal(trainServiceStatesAt(OTHER_TRAIN_CYCLE_SECONDS * 3 + 11)[unit].systemDestination, state.systemDestination);
  });
});

test("対向列車は自列車の複製で形と材質を共有し、運転整理は自列車と同じ時計の刻みで進む", async () => {
  installFakeDom();
  const { createTrain } = await loadRuntime("deha200Body.ts");
  const { cloneArticulatedUnit } = await loadRuntime("articulatedUnit.ts");
  // geometryとmaterialは共有する。塗色textureを作り直さない。
  const train = createTrain(1);
  const otherTrain = cloneArticulatedUnit(train, "oncoming-0");
  const meshes = (root) => root.getObjectsByProperty("isMesh", true);
  const own = meshes(train);
  const copy = meshes(otherTrain.root);
  assert.equal(copy.length, own.length);
  copy.forEach((mesh, index) => {
    assert.equal(mesh.geometry, own[index].geometry);
    assert.equal(mesh.material, own[index].material);
  });
  assert.notEqual(otherTrain.root, train);
  // 位置は模擬時計で進む運転整理から引く。運転整理は固定stepの中で、自列車と同じ刻みで進む。
  const stepper = createSimulationStepper();
  const sim = {
    speed: 0, distance: 0, running: true, emergency: false, timeScale: 1, direction: 1,
    reversedAtM: null, elapsedS: 0, waitingForDepartureTrack: false, collidedAtS: null,
    doors: { command: "closed", holdS: 0, openFraction: 0, doorLagS: 0, stepFraction: 0, stepLagS: 0 },
  };
  const traction = createTractionState();
  for (const frameS of [0.016, 0.033, 0.5, 0.1]) {
    stepper.advanceFrame(sim, traction, { notch: 0, brakeCommand: 0 }, frameS);
    assert.ok(Math.abs(stepper.otherTrainClockS - sim.elapsedS) < 1e-9, `運転整理の時計 ${stepper.otherTrainClockS} と模擬時計 ${sim.elapsedS}`);
  }
});

// ---------------------------------------------------------------------------
// 運転整理（対向の1本だけだった物をN本へ）。自列車をいろいろな速さ・停車時分で
// 往復させ、自列車と編成、編成どうしが同じ線路で編成長より近づかないこと、
// 編成が止まりきらないこと、画面外で遅れが戻ることを確かめる。
// ---------------------------------------------------------------------------

/** 自列車の単純な運転：巡航→停留場で停車→終端で折り返し。追従限界を守る。 */
function simulate({ cruiseKmh, dwellS, terminusWaitS, durationS, startDirection = 1, startDistance = 0, stopPlayerS = null }) {
  const dispatcher = createOtherTrainDispatcher();
  const step = 0.1;
  let distance = startDistance;
  let direction = startDirection;
  let speed = 0;
  let waitS = 0;
  let lastStop = STOPS.find((stop) => stop.distance === startDistance)?.id ?? null;
  let minPlayerGap = Infinity;
  let minUnitGap = Infinity;
  let heldS = 0;
  let shibuyaDepartures = 0;
  let pendingReverse = false;
  let reverseWaitS = 0;
  const centerOf = () => Math.min(ROUTE_LENGTH, distance + TRAIN_START_OFFSET);
  let fleet = dispatcher.advance(0, { centerM: centerOf(), direction });
  for (let t = 0; t < durationS; t += step) {
    if (pendingReverse) {
      if (trackClearFor({ centerM: centerOf(), direction: -direction }, fleet)) {
        direction = -direction;
        pendingReverse = false;
      } else {
        reverseWaitS += step;
      }
    }
    const stopped = stopPlayerS && t >= stopPlayerS[0] && t < stopPlayerS[1];
    if (waitS > 0 || pendingReverse || stopped) {
      waitS -= step;
      speed = 0;
    } else {
      speed = Math.min(cruiseKmh, speed + 2.6 * step);
    }
    let next = Math.max(0, Math.min(ROUTE_LENGTH, distance + direction * (speed / 3.6) * step));
    for (const stop of STOPS) {
      const crossed = (stop.distance - distance) * direction >= 0 && (stop.distance - next) * direction <= 0;
      if (crossed && lastStop !== stop.id && waitS <= 0) {
        next = stop.distance;
        lastStop = stop.id;
        speed = 0;
        const terminus = stop.distance === 0 || stop.distance === ROUTE_LENGTH;
        waitS = terminus ? terminusWaitS : dwellS;
        if (terminus) pendingReverse = true;
      }
    }
    const limit = followingLimitFor({ centerM: Math.min(ROUTE_LENGTH, next + TRAIN_START_OFFSET), direction }, fleet);
    if (limit && limit.gapM < MIN_FOLLOWING_GAP_M) {
      next = distance;
      speed = 0;
    }
    distance = next;
    const previous = fleet;
    fleet = dispatcher.advance(step, { centerM: centerOf(), direction });
    fleet.forEach((state, unit) => {
      if (state.held) heldS += step;
      if (previous[unit].distanceM === SHIBUYA_STOP_CENTER_M && state.distanceM > SHIBUYA_STOP_CENTER_M) shibuyaDepartures += 1;
    });
    const playerLateral = trainLateralFor(direction);
    const shown = fleet.filter((state) => state.visible);
    for (const state of shown) {
      if (state.lateralM === playerLateral) minPlayerGap = Math.min(minPlayerGap, Math.abs(state.distanceM - centerOf()));
    }
    for (let a = 0; a < shown.length; a += 1) {
      for (let b = a + 1; b < shown.length; b += 1) {
        if (shown[a].lateralM === shown[b].lateralM) minUnitGap = Math.min(minUnitGap, Math.abs(shown[a].distanceM - shown[b].distanceM));
      }
    }
  }
  return { minPlayerGap, minUnitGap, heldS, shibuyaDepartures, reverseWaitS, delaysS: dispatcher.delaysS };
}

test("編成長は描いている車体の全長（形式図の21,000 mm）と同じで、二次資料の車体長×2に連接部を足した長さに合う", () => {
  assert.equal(UNIT_LENGTH_M, VEHICLE_LENGTH);
  // 1車体10,200 mm（先端から連接部の基準線まで）×2と、2つの車体殻のあいだの連接部。
  const articulationM = 2 * CAR_CENTER_OFFSET - CAR_BODY_LENGTH;
  assert.ok(Math.abs(articulationM - 0.6) < 1e-9);
  assert.ok(Math.abs((vehiclePerformance.unit.bodyLengthMm.value * 2) / 1000 + articulationM - UNIT_LENGTH_M) < 1e-9);
  assert.ok(MIN_FOLLOWING_GAP_M > UNIT_LENGTH_M);
});

test("自列車がどんな速さ・停車時分で往復しても、自列車とも編成どうしでも同じ線路で重ならない", () => {
  let anyHeld = false;
  let anyReverseWait = false;
  for (const cruiseKmh of [12, 25, 40]) {
    for (const dwellS of [0, 60]) {
      for (const terminusWaitS of [0, 40, 300]) {
        for (const startDirection of [1, -1]) {
          const scenario = { cruiseKmh, dwellS, terminusWaitS, startDirection, startDistance: startDirection > 0 ? 0 : ROUTE_LENGTH, durationS: 1500 };
          const result = simulate(scenario);
          const label = JSON.stringify(scenario);
          anyHeld ||= result.heldS > 0;
          anyReverseWait ||= result.reverseWaitS > 0;
          assert.ok(result.minPlayerGap >= UNIT_LENGTH_M, `${label} player gap=${result.minPlayerGap}`);
          assert.ok(result.minUnitGap >= UNIT_LENGTH_M, `${label} unit gap=${result.minUnitGap}`);
          // 編成は止まりきらず、渋谷から出続ける（所定なら25分で5本）。自列車が
          // 12 km/hで這うと後ろが詰まって本数が減る（団子）が、止まりはしない。
          assert.ok(result.shibuyaDepartures >= (cruiseKmh >= 25 ? 4 : 2), `${label} departures=${result.shibuyaDepartures}`);
        }
      }
    }
  }
  // 規則が実際に働く場面（発車待ち・折り返し待ち）を、このケース群が踏んでいる。
  assert.ok(anyHeld);
  assert.ok(anyReverseWait);
});

test("自列車が途中で長く止まって編成が詰まっても、画面外を回るあいだに5分おきへ戻る", () => {
  // 上通の手前で10分止まる。後ろの編成は発車を待たされて遅れる。
  const result = simulate({ cruiseKmh: 28, dwellS: 18, terminusWaitS: 95, startDirection: 1, startDistance: 0, durationS: 3 * 3600, stopPlayerS: [40, 640] });
  assert.ok(result.heldS > 300, `${result.heldS}`);
  // 自列車はその後も往復を続けるので、遅れは残っても1運転間隔に収まる。
  for (const delay of result.delaysS) assert.ok(Math.abs(delay) < OTHER_TRAIN_HEADWAY_S, `${result.delaysS}`);
});

/** 28 km/h 前後で走っている下りの編成の前、`aheadM` に自列車を止めて置き、60秒後に 7 m/s で走らせる。 */
function standInFrontOfRunningTrain(aheadM) {
  const dispatcher = createOtherTrainDispatcher();
  const away = { centerM: -9999, direction: 1 };
  let fleet = dispatcher.advance(0, away);
  let runner;
  for (let t = 0; t < 3600 && !runner; t += 0.02) {
    fleet = dispatcher.advance(0.02, away);
    runner = fleet.find((state) => state.onRoute && !state.dwelling && state.direction === 1 && state.speedKmh > 27 && state.distanceM > 300);
  }
  const player = { centerM: runner.distanceM + aheadM, direction: 1 };
  let previousMs = runner.speedKmh / 3.6;
  const result = { minGapM: Infinity, maxDecelMs2: 0, maxAccelMs2: 0, stopped: false, movedAfterPlayerLeft: false };
  let distanceWhenPlayerLeft = null;
  for (let step = 0; step < 180 / 0.02; step += 1) {
    if (step * 0.02 > 60) {
      distanceWhenPlayerLeft ??= fleet[runner.unitIndex].distanceM;
      player.centerM += 7 * 0.02;
    }
    fleet = dispatcher.advance(0.02, player);
    const state = fleet[runner.unitIndex];
    const speedMs = state.speedKmh / 3.6;
    result.maxDecelMs2 = Math.max(result.maxDecelMs2, (previousMs - speedMs) / 0.02);
    result.maxAccelMs2 = Math.max(result.maxAccelMs2, (speedMs - previousMs) / 0.02);
    previousMs = speedMs;
    result.minGapM = Math.min(result.minGapM, player.centerM - state.distanceM);
    result.stopped ||= speedMs === 0;
    if (distanceWhenPlayerLeft !== null && state.distanceM > distanceWhenPlayerLeft + 50) result.movedAfterPlayerLeft = true;
  }
  return result;
}

// 続行運転（2026-11-07 作者：わざと追突されたように見えるのはどんな場合でも嫌）。走っている
// 編成も、同じ線路の前の電車の手前で止まる。前は区間の途中では止まれず、すり抜けていた。
test("走っている編成は、同じ線路の前に止まっている自列車の手前で止まり、自列車が走り出すとついて来る", () => {
  const result = standInFrontOfRunningTrain(60);
  assert.ok(result.stopped);
  assert.ok(result.minGapM >= MIN_FOLLOWING_GAP_M - 1e-6, `${result.minGapM}`);
  // 止まり方は常用の減速度（宣言値 1.05 m/s²）。速さを位置の差から出すので、刻みの端で少し超える。
  assert.ok(result.maxDecelMs2 <= servicePattern.service.brakingMs2.value * 1.5, `${result.maxDecelMs2}`);
  assert.ok(result.maxAccelMs2 <= servicePattern.service.accelerationMs2.value + 1e-6, `${result.maxAccelMs2}`);
  assert.ok(result.movedAfterPlayerLeft);
});

test("止まりきれない近さに置かれても、編成は自列車と重ならない", () => {
  // 28 km/h から常用で止まるには約28 m 要る。35 m 先（余裕は11 m）では止まりきれないので、その位置で止める。
  const result = standInFrontOfRunningTrain(35);
  assert.ok(result.minGapM >= MIN_FOLLOWING_GAP_M - 1e-6, `${result.minGapM}`);
});

test("所定の位相では、自列車の出発位置（渋谷の出発線）に編成が居ない", () => {
  const fleet = createOtherTrainDispatcher().advance(0, { centerM: TRAIN_START_OFFSET, direction: 1 });
  for (const state of fleet) {
    if (!state.onRoute || state.lateralM !== trainLateralFor(1)) continue;
    assert.ok(Math.abs(state.distanceM - TRAIN_START_OFFSET) >= MIN_FOLLOWING_GAP_M, `${state.unitIndex} ${state.distanceM}`);
  }
  // ON_ROUTE は画面外を除いたループの長さ。
  assert.ok(OTHER_TRAIN_ON_ROUTE_SECONDS < OTHER_TRAIN_CYCLE_SECONDS);
});

test("前の区間の同じ線路に自列車が居れば発車しない。後ろや反対線なら発車する", () => {
  const leg = { fromM: 0, toM: STOPS[1].distance, direction: 1 };
  assert.equal(playerBlocksLeg(leg, { centerM: 100, direction: 1 }), true);
  assert.equal(playerBlocksLeg(leg, { centerM: 100, direction: -1 }), false);
  assert.equal(playerBlocksLeg(leg, { centerM: STOPS[1].distance + MIN_FOLLOWING_GAP_M + 1, direction: 1 }), false);
  // 終端では自列車の車体中心が終端に張り付くので、ちょうど発車点も塞ぐ。
  assert.equal(playerBlocksLeg({ fromM: ROUTE_LENGTH, toM: STOPS.at(-2).distance, direction: -1 }, { centerM: ROUTE_LENGTH, direction: -1 }), true);
});

test("三軒茶屋で、先端から入ってくる渋谷ゆきの前へは折り返さない", () => {
  const approaching = { distanceM: ROUTE_LENGTH + 120, lateralM: trainLateralFor(-1), onRoute: true, dwelling: false, direction: -1, legToM: ROUTE_LENGTH };
  assert.equal(trackClearFor({ centerM: ROUTE_LENGTH, direction: -1 }, [approaching]), false);
  // 反対線を出ていく電車は妨げない。
  const leaving = { ...approaching, lateralM: trainLateralFor(1), direction: 1, legToM: ROUTE_EDGE_M };
  assert.equal(trackClearFor({ centerM: ROUTE_LENGTH, direction: -1 }, [leaving]), true);
  // 画面外の編成は数えない。
  assert.equal(trackClearFor({ centerM: ROUTE_LENGTH, direction: -1 }, [{ ...approaching, onRoute: false }]), true);
});

test("運転整理の規則は宣言annotationが正本", () => {
  const dispatch = servicePattern.dispatch;
  for (const key of ["followingMarginM", "releaseDistanceM", "departureRule", "terminusPlatformRule", "offRouteRecovery"]) {
    assert.equal(dispatch[key].basis, "declared-scenario-choice", key);
  }
  assert.equal(dispatch.unitLengthSourceId, "REF-VEH-MASTER-001");
});
