import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { WALK_OPEN_S, WALK_S, WALK_SHUT_S, guideWalkPath, stepWalk, walkBlocked, walkClockFrom, walkCurtain, walkDivesFrom } from "../../../content/tamaden-1969/runtime/guideWalk.ts";
import { trainLateralFor } from "../../../content/tamaden-1969/runtime/runDirection.ts";
import { createSimulationStepper } from "../../../content/tamaden-1969/runtime/simulationStep.ts";
import { createDoorState, stepDoors } from "../../../content/tamaden-1969/runtime/doorControl.ts";
import { CAB_DEFAULT_PITCH, CAB_VIEWPOINT, DEFAULT_CAMERA_FOCAL_LENGTH_MM } from "../../../content/tamaden-1969/runtime/cameraControls.ts";
import { createEditionLayerContext, servePublicFiles, settle } from "./editionLayerHarness.mjs";
import { SHIBUYA_TERMINAL } from "../../../content/tamaden-1969/runtime/terminalDatum.ts";
import { createTractionState } from "../../../content/tamaden-1969/runtime/tractionModel.ts";
import { TRAIN_START_OFFSET, TRAIN_TRACK_OFFSET } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
const { createTrain } = await loadRuntime("deha200Body.ts");
const { collectDoorLeaves, poseDoorLeaves } = await loadRuntime("deha200Door.ts");

const train = createTrain(1);
poseDoorLeaves(collectDoorLeaves(train), 1, -1);
train.updateMatrixWorld(true);

/** 押したときの画：ガイドが見せる構図と、待つあいだに回り終えた構図。前・左・高さ・向き・上下・レンズ。 */
const STARTS = [[0, 244.4, 37.6, 97.2, -171.3, -21.3, 27], [0, 225.6, 83.5, 92.5, -159.7, -21, 27]];
const PATHS = [...STARTS, null].map(guideWalkPath);
const guideWalkAt = PATHS[2];
const FRAMES = Array.from({ length: Math.round(WALK_S * 60) + 1 }, (_, i) => i / 60);

test("歩いて乗る道は、扉を開けた電車のどこにもぶつからない", () => {
  const solids = [];
  train.traverse((object) => { if (object.isMesh && object.visible) solids.push(object); });
  const ray = new THREE.Raycaster();
  const at = (t) => { const [ahead, left, up] = guideWalkAt(t).eye; return new THREE.Vector3(-left, up, -ahead); };
  for (let i = 6; i < FRAMES.length; i += 6) {
    const [from, to] = [at(FRAMES[i - 6]), at(FRAMES[i])];
    const step = to.clone().sub(from);
    if (step.length() < 1e-6) continue;
    // 進む先を、目の前 12 cm まで見る。ガラスも含める。
    ray.set(from, step.clone().normalize());
    ray.far = step.length() + 0.12;
    const [hit] = ray.intersectObjects(solids, false);
    assert.ok(!hit, `${FRAMES[i].toFixed(2)} 秒に ${hit?.object.name || "名の無い物"} まで ${hit?.distance.toFixed(2)} m`);
  }
});

test("引いた街からホームへ降りる道は、玉電ビルの壁・柱・改札・上屋のどれも通り抜けない", async () => {
  servePublicFiles();
  const harness = await createEditionLayerContext("tamaden-1969");
  const { buildAssets1969Layer } = await loadRuntime("layers/assets1969.ts");
  buildAssets1969Layer(harness.ctx);
  await settle();
  const { RAIL_TOP_Y } = await loadRuntime("trackGeometry.ts");
  const terminal = harness.worldRoot.getObjectByName("shibuya-tamaden-terminal-rec2");
  const hall = terminal.getObjectByName("tamaden-terminal-hall");
  terminal.updateWorldMatrix(true, true);
  const solids = terminal.getObjectsByProperty("isMesh", true);
  const { minimumRouteDistanceM, maximumRouteDistanceM } = SHIBUYA_TERMINAL.terminalEnvelope;
  const anchorM = (minimumRouteDistanceM + maximumRouteDistanceM) / 2;
  const ray = new THREE.Raycaster();
  for (const path of PATHS) {
    const at = (t) => {
      const [ahead, left, up] = path(t).eye;
      return hall.localToWorld(new THREE.Vector3(TRAIN_TRACK_OFFSET + left, RAIL_TOP_Y + up, TRAIN_START_OFFSET + ahead - anchorM));
    };
    for (let i = 3; i < FRAMES.length; i += 3) {
      // 駅のホームは線路に沿ってまっすぐなので、曲がり始める前まで見る。
      if (path(FRAMES[i - 3]).eye[0] > 40) continue;
      const [from, to] = [at(FRAMES[i - 3]), at(FRAMES[i])];
      const step = to.clone().sub(from);
      if (step.length() < 1e-6) continue;
      ray.set(from, step.clone().normalize());
      ray.far = step.length() + 0.12;
      const [hit] = ray.intersectObjects(solids, false);
      assert.ok(!hit, `${FRAMES[i].toFixed(2)} 秒に ${hit?.object.name || "名の無い物"}`);
    }
  }
});

test("改札口まで減速しながら降り、右回りに1度だけ、なだらかに回る", () => {
  for (const path of PATHS) {
    const speeds = [];
    const turns = [];
    let last = path(0);
    for (const t of FRAMES.slice(1)) {
      const now = path(t);
      speeds.push(Math.hypot(...now.eye.map((value, i) => value - last.eye[i])) * 60);
      turns.push(((now.yaw - last.yaw) * 60 * 180) / Math.PI);
      last = now;
    }
    const at = (seconds) => Math.round(seconds * 60);
    const nearest = FRAMES.reduce((best, t) => (path(t).eye[0] < path(best).eye[0] ? t : best), 0);
    const stop = speeds.slice(at(3), at(nearest));
    assert.ok(stop.every((speed, i) => i === 0 || speed <= stop[i - 1] + 0.02), "改札へ着く前に、また速くなる");
    // 電車の後ろを回るあいだは、向きを止めも戻しもせず、回る速さの山は1つだけ。
    const round = turns.slice(at(5), at(11));
    assert.ok(Math.max(...round) < 0, "回る途中で戻る");
    const peak = round.indexOf(Math.min(...round));
    assert.ok(round.every((turn, i) => i === 0 || (i <= peak ? turn <= round[i - 1] + 0.1 : turn >= round[i - 1] - 0.1)), "回る速さに山が2つある");
    const sharpest = Math.max(...turns.slice(1).map((turn, i) => Math.abs(turn - turns[i]) * 60));
    assert.ok(Math.min(...turns) > -90 && Math.max(...turns) < 90 && sharpest < 200, `向きの変わり方が ${sharpest.toFixed(0)}°/s²`);
    // 戸口に入るころには、人の歩く速さ。
    assert.ok(Math.max(...speeds.slice(at(WALK_OPEN_S + 4))) < 1.6);
  }
});

test("駅へ近づいてから戸口に着くまで、縦の画面でも電車の頭が画から外れない", () => {
  // 前と後ろの頭の、目の高さあたり。車体の端は、中心から 10.56 m。
  const heads = [10.56, -10.56];
  const portrait = 390 / 750;
  for (const path of PATHS) {
    for (const t of FRAMES.filter((at) => at > 3 && at < WALK_OPEN_S + 3)) {
      const { eye, yaw, pitch, focalLengthMm } = path(t);
      const half = 12 / focalLengthMm;
      const seen = heads.some((ahead) => {
        const [dx, dy, dz] = [ahead - eye[0], -eye[1], 1.8 - eye[2]];
        const level = dx * Math.cos(yaw) + dy * Math.sin(yaw);
        const depth = level * Math.cos(pitch) + dz * Math.sin(pitch);
        const side = dy * Math.cos(yaw) - dx * Math.sin(yaw);
        const rise = dz * Math.cos(pitch) - level * Math.sin(pitch);
        return depth > 0 && Math.abs(side) < half * portrait * depth && Math.abs(rise) < half * depth;
      });
      assert.ok(seen, `${t.toFixed(2)} 秒`);
    }
  }
});

test("行き先を上りにして戻し、隣の線に電車が停まったときは、歩くムービーを出さない", () => {
  const sim = {
    speed: 0, distance: 0, running: true, emergency: false, timeScale: 1, direction: 1, reverser: 1,
    reversedAtM: null, elapsedS: 0, waitingForDepartureTrack: false, collidedAtS: null, doors: createDoorState(),
  };
  const stepper = createSimulationStepper();
  const blocked = () => walkBlocked(stepper.peekOtherTrains(sim).filter((other) => other.visible), sim.distance + TRAIN_START_OFFSET, trainLateralFor(sim.direction));
  const traction = createTractionState();
  const step = () => stepper.advanceFrame(sim, traction, { notch: 0, brakeCommand: 0 }, 1 / 60);
  step();
  assert.equal(blocked(), false, "起動してすぐ");
  for (const direction of [-1, 1]) {
    Object.assign(sim, { direction, running: false });
    step();
  }
  assert.equal(blocked(), true, "上りにして戻したあと");
  // 道が屋根より低い所のどこにも、居てよい隣の電車はかからない。
  const [centreM, own, next] = [TRAIN_START_OFFSET, trainLateralFor(1), trainLateralFor(-1)];
  for (const { eye: [ahead, left, up] } of FRAMES.map(guideWalkAt)) {
    if (up > 4.9 || left > -0.5) continue;
    for (const end of [-10.56, 10.56]) assert.ok(walkBlocked([{ distanceM: centreM + ahead + end, lateralM: next }], centreM, own), `前 ${ahead.toFixed(1)} m`);
  }
  assert.equal(walkBlocked([{ distanceM: centreM + 20, lateralM: own }], centreM, own), false);
  assert.equal(walkBlocked([{ distanceM: centreM + 120, lateralM: next }], centreM, own), false);
});

test("終わりは運転席の視点そのもの", () => {
  const last = guideWalkAt(WALK_S);
  assert.ok(Math.hypot(last.eye[0] + CAB_VIEWPOINT.z, last.eye[1] + CAB_VIEWPOINT.x, last.eye[2] - CAB_VIEWPOINT.y) < 1e-6);
  // 運転席の俯仰は、36 m 先の点を 30 m 分の高さだけ下げて決める（cameraRig.ts）。
  assert.ok(Math.abs(last.pitch - Math.atan(Math.tan(CAB_DEFAULT_PITCH) * 30 / 36)) < 1e-3);
  assert.ok(Math.abs(last.yaw + 2 * Math.PI) < 1e-9);
  assert.equal(last.focalLengthMm, DEFAULT_CAMERA_FOCAL_LENGTH_MM.cab);
});

test("戸口を通るときには戸が開き切っていて、車内に入ってから閉める", () => {
  const doors = Object.assign(createDoorState(), { command: "open" });
  let openAt = 0;
  while (doors.openFraction < 1) { stepDoors(doors, 1 / 60, false); openAt += 1 / 60; }
  const bodySide = 1.25;
  const enterAt = FRAMES.find((t) => t > WALK_OPEN_S && guideWalkAt(t).eye[1] < bodySide);
  assert.ok(WALK_OPEN_S + openAt < enterAt - 0.3, `開き切るのが ${(WALK_OPEN_S + openAt).toFixed(1)} 秒、入るのが ${enterAt.toFixed(1)} 秒`);
  assert.ok(guideWalkAt(WALK_SHUT_S).eye[1] < bodySide - 0.4);
});

test("引きの画を見ていた人は暗くせずに降り、ほかの所を見ていた人は暗転してから駅の前に入る", () => {
  for (const start of STARTS) {
    assert.ok(walkDivesFrom(start));
    const { eye, yaw } = guideWalkPath(start)(0);
    assert.deepEqual([...eye, Math.round((yaw * 180) / Math.PI * 10) / 10], start.slice(1, 5));
  }
  assert.ok(!walkDivesFrom([0, -20, 8, 7, -20, -10, 27]));
  assert.ok(!walkDivesFrom([0, -200, 60, 90, -20, -21, 27]));
  const dive = walkClockFrom(true);
  assert.deepEqual([dive.elapsedS, walkCurtain(dive)], [0, 0]);
  const walk = walkClockFrom(false);
  assert.equal(walkCurtain(walk), 0);
  let cut = 0;
  while (walk.elapsedS < WALK_S) {
    const before = { ...walk };
    stepWalk(walk, 1 / 60);
    if (walk.elapsedS - before.elapsedS < 0.1) continue;
    // 画が替わるコマでは、幕が閉じ切っている。
    assert.ok(walkCurtain(before) > 0.9 && walkCurtain(walk) === 1);
    cut += 1;
  }
  assert.equal(cut, 1);
  assert.equal(walkCurtain(walk), 0);
});
