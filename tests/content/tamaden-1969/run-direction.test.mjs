// 折り返し運転（渋谷ゆき／大橋ゆき）の規則。
//
// 線形は片方向の実測1本しか無いので、方向が変わったときに何が変わって何が
// 変わらないかを、ここで固定する。変わるのは「距離程をどちらへ積むか」「どの
// 軌道を走るか」「次の停留場はどれか」の3つだけである。
import assert from "node:assert/strict";
import test from "node:test";

import * as THREE from "three";

import { ROUTE_LENGTH, SPINE_LENGTH, STOPS, trackCentreSpacing_m, TRAIN_TRACK_OFFSET, gradeFor } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";
import { SIM_STEP_S, createSimulationStepper } from "../../../content/tamaden-1969/runtime/simulationStep.ts";
import { createTractionState, stepTraction } from "../../../content/tamaden-1969/runtime/tractionModel.ts";
import { stopCentreFor } from "../../../content/tamaden-1969/runtime/safetyZoneLayout.ts";
import {
  destinationFor,
  nextStopFor,
  oppositeDirection,
  shouldReverseAtTerminus,
  terminusDistanceFor,
  terminusStopFor,
  trainLateralFor,
} from "../../../content/tamaden-1969/runtime/runDirection.ts";


test("終端は向きで入れ替わり、反対の向きは往復して元へ戻る", () => {
  // F03-4から運転は渋谷—三軒茶屋。大橋は途中停留場。
  assert.equal(terminusStopFor(1).name, "三軒茶屋");
  assert.equal(terminusStopFor(-1).name, "渋谷");
  assert.equal(terminusDistanceFor(1), ROUTE_LENGTH);
  assert.equal(terminusDistanceFor(-1), 0);
  assert.equal(oppositeDirection(1), -1);
  assert.equal(oppositeDirection(oppositeDirection(1)), 1);
});

test("左側通行なので走る軌道は向きで入れ替わり、間隔は軌道中心距離のまま", () => {
  assert.equal(trainLateralFor(1), TRAIN_TRACK_OFFSET);
  assert.equal(trainLateralFor(-1), -TRAIN_TRACK_OFFSET);
  // 2本の間隔は軌道中心間距離そのもの。片方だけ符号を変えたのではない。
  assert.equal(trainLateralFor(1) - trainLateralFor(-1), TRAIN_TRACK_OFFSET * 2);
});

installFakeDom();
const { buildRouteBed } = await loadRuntime("routeBed.ts");
const { DEDICATED_TRACK_END_M, worldPoint } = await loadRuntime("routeFrame.ts");
const { FLAT_BOTTOM_RAIL_HEIGHT_M, RAIL_HALF_GAUGE_M } = await loadRuntime("trackGeometry.ts");
const { RAIL_FASTENING_PITCH_M, STATION_TRACK_FLOOR_DROP_M, railFasteningDistances } = await loadRuntime("directFixationTrack.ts");
const { SIGNAL_CABIN_EAST_END_M } = await loadRuntime("sites/shibuya1969.ts");
const { routeReferenceFor } = await loadRuntime("worldPlacement.ts");

/** 恒久の路盤（routeBed.ts）を、材質だけ置いて組む。 */
async function buildBed() {
  const material = () => new THREE.MeshStandardMaterial();
  const worldRoot = new THREE.Group();
  buildRouteBed({
    worldRoot, anisotropy: 1, withSurfaceDetail: (value) => value, groundDetail: {},
    roadMat: material(), ballastMat: material(), railMat: material(), railRepairMat: material(), curbMat: material(),
    CARRIAGEWAY_HALF_M: 12,
    carriagewayParts: { ribbon: null, kerbs: [] }, continuousEdging: [], eraGhosts: [],
    roadPaint: { lane: null, historical: [], streetRails: [], guardrailParent: null, guardrail: null }, drapeRoadPaint: () => {},
  });
  worldRoot.updateMatrixWorld(true);
  return worldRoot;
}

/** mesh の頂点を距離程と横へ投影する。重いので `stride` おきに読む。`near` を渡すと、当てはまる頂点だけ。 */
function projectVertices(mesh, stride = 7, near = () => true) {
  const position = mesh.geometry.getAttribute("position");
  const vertex = new THREE.Vector3();
  const projected = [];
  for (let index = 0; index < position.count; index += stride) {
    vertex.fromBufferAttribute(position, index).applyMatrix4(mesh.matrixWorld);
    if (near(vertex)) projected.push(routeReferenceFor(vertex.x, vertex.z));
  }
  return projected;
}

test("複線が全区間に敷かれ、どちらの向きにも自分の線路がある", async () => {
  const worldRoot = await buildBed();
  // 4本のレール（2線 × 左右）の中心。
  const rails = [-1, 1].flatMap((track) => [-1, 1].map((rail) => track * trackCentreSpacing_m / 2 + rail * RAIL_HALF_GAUGE_M));
  const coverage = (name, fromM, toM) => {
    const mesh = worldRoot.getObjectByName(name);
    assert.ok(mesh, `${name} が無い`);
    const points = projectVertices(mesh);
    // 50 m ごとの区間のどれにも、4本のレールのどれの頂点もある（片方の線だけ途切れない）。
    for (let start = fromM; start < toM - 50; start += 50) {
      const inBin = points.filter((point) => point.distanceM >= start && point.distanceM < start + 50);
      for (const rail of rails) {
        assert.ok(inBin.some((point) => Math.abs(point.lateralM - rail) < 0.12), `${name}：${start}–${start + 50} m に横 ${rail.toFixed(2)} m のレールが無い`);
      }
    }
    return points;
  };
  // 専用軌道は平底レール（route 0 から）、その先は舗装に埋めたレール（traceした線の終わりまで）。
  const dedicated = coverage("dedicated-track-rail-treads", 0, DEDICATED_TRACK_END_M);
  const embedded = coverage("embedded-track-rail-steel", DEDICATED_TRACK_END_M, SPINE_LENGTH);
  assert.ok(Math.min(...dedicated.map((point) => point.distanceM)) < 1);
  // 終わりは間引かずに見る。間引いた頂点は、分け目の位置で並びがずれると、端の頂点を拾わないことがある。
  const lastPoint = worldPoint(SPINE_LENGTH, 0);
  const atEnd = projectVertices(worldRoot.getObjectByName("embedded-track-rail-steel"), 1, (vertex) => Math.hypot(vertex.x - lastPoint.x, vertex.z - lastPoint.z) < 5)
    .filter((point) => point.distanceM > SPINE_LENGTH - 0.05);
  for (const rail of rails) assert.ok(atEnd.some((point) => Math.abs(point.lateralM - rail) < 0.12), `線の終わりに横 ${rail.toFixed(2)} m のレールが無い`);

  // 枕木は線路ごとに置く（1本の梁を2線に渡さない）。
  const sleepers = worldRoot.getObjectByName("dedicated-track-sleepers");
  assert.ok(sleepers instanceof THREE.InstancedMesh && sleepers.count > 0);
  sleepers.geometry.computeBoundingBox();
  const sleeperLength = sleepers.geometry.boundingBox.max.x - sleepers.geometry.boundingBox.min.x;
  assert.ok(sleeperLength < trackCentreSpacing_m, `枕木の長さ ${sleeperLength.toFixed(2)} m が2線に渡る`);
  const matrix = new THREE.Matrix4();
  const centre = new THREE.Vector3();
  const tracks = new Set();
  for (let index = 0; index < sleepers.count; index += 1) {
    sleepers.getMatrixAt(index, matrix);
    centre.setFromMatrixPosition(matrix);
    const { lateralM } = routeReferenceFor(centre.x, centre.z);
    const track = [-1, 1].find((side) => Math.abs(lateralM - side * trackCentreSpacing_m / 2) < 0.1);
    assert.ok(track, `枕木の中心が線路の中心に無い（横 ${lateralM.toFixed(2)} m）`);
    tracks.add(track);
  }
  assert.equal(tracks.size, 2);
  // 架線を2線ぶん張ることは、createScene.ts の createContactLine の呼び出しにあり、node では組めない。
  // 架線そのものの2線の張り方は overhead-and-track が見る。
});

test("渋谷の駅の平らな床では、枕木を出さず、4本のレールを床にじかに留める", async () => {
  const worldRoot = await buildBed();
  const placed = (name) => {
    const mesh = worldRoot.getObjectByName(name);
    assert.ok(mesh instanceof THREE.InstancedMesh, `${name} が無い`);
    const matrix = new THREE.Matrix4();
    return Array.from({ length: mesh.count }, (_, index) => {
      mesh.getMatrixAt(index, matrix);
      const at = new THREE.Vector3().setFromMatrixPosition(matrix);
      return { ...routeReferenceFor(at.x, at.z), y: at.y };
    });
  };
  // 枕木は砂利の区間だけ（建設史の断面図では、駅の橋はレールごとの台だけで、砂利も横に渡した枕木も無い）。
  const sleepers = placed("dedicated-track-sleepers");
  assert.ok(Math.min(...sleepers.map((s) => s.distanceM)) > SIGNAL_CABIN_EAST_END_M - 0.1, "平らな床の上に枕木がある");

  // 留め具は、床の区間の4本のレールに切れ目なく並ぶ。前は約2〜55 m が抜けていた。
  const fastenings = placed("dedicated-track-rail-fastenings");
  for (const track of [-1, 1]) for (const rail of [-1, 1]) {
    const lateral = track * trackCentreSpacing_m / 2 + rail * RAIL_HALF_GAUGE_M;
    const along = fastenings.filter((f) => Math.abs(f.lateralM - lateral) < 0.05).map((f) => f.distanceM).sort((a, b) => a - b);
    assert.ok(along[0] < RAIL_FASTENING_PITCH_M + 0.05 && along.at(-1) > SIGNAL_CABIN_EAST_END_M - RAIL_FASTENING_PITCH_M - 0.05, `横 ${lateral.toFixed(2)} m の留め具が床の端まで続かない`);
    for (let i = 1; i < along.length; i += 1) assert.ok(along[i] - along[i - 1] < RAIL_FASTENING_PITCH_M + 0.05, `横 ${lateral.toFixed(2)} m、${along[i].toFixed(1)} m の手前で留め具が抜けている`);
  }

  // 鉄板の下の面が床に載り、レールの底は床から浮く。
  const geometry = worldRoot.getObjectByName("dedicated-track-rail-fastenings").geometry;
  geometry.computeBoundingBox();
  assert.ok(Math.abs(geometry.boundingBox.min.y + STATION_TRACK_FLOOR_DROP_M) < 1e-6);
  assert.ok(geometry.boundingBox.max.y < 0, "留め具がレール面より上に出る");
  assert.ok(STATION_TRACK_FLOOR_DROP_M > FLAT_BOTTOM_RAIL_HEIGHT_M);
  // 玉電ビルの中と外で別に置いても、並びが続く。
  const inside = railFasteningDistances(-3.5, -3.5, 0);
  const outside = railFasteningDistances(-3.5, 0, 10);
  assert.ok(Math.abs(outside[0] - inside.at(-1) - RAIL_FASTENING_PITCH_M) < 1e-6);
});

test("次停留場は進行方向で選ばれ、手前8mは通過済みとみなす", () => {
  const [shibuya, uemichi, ohashi] = STOPS;
  // 上通は、向きごとに島が前後にずれる。電車はその向きの島の中心を目指す。
  const down = stopCentreFor(uemichi, 1);
  const up = stopCentreFor(uemichi, -1);
  const terminus = STOPS.at(-1);
  const beforeTerminus = STOPS.at(-2);
  // 三軒茶屋ゆき：変更前と同じ選び方であること。
  assert.equal(nextStopFor(0, 1).name, uemichi.name);
  assert.equal(nextStopFor(down - 9, 1).name, uemichi.name);
  assert.equal(nextStopFor(down - 7, 1).name, ohashi.name);
  assert.equal(nextStopFor(ROUTE_LENGTH, 1).name, terminus.name);
  // 渋谷ゆき：距離程が減る側の停留場を返す。
  assert.equal(nextStopFor(ROUTE_LENGTH, -1).name, beforeTerminus.name);
  assert.equal(nextStopFor(up + 9, -1).name, uemichi.name);
  assert.equal(nextStopFor(up + 7, -1).name, shibuya.name);
  assert.equal(nextStopFor(0, -1).name, shibuya.name);
});

test("折り返しは終端で停まったときだけ起き、同じ終端で二度は起きない", () => {
  assert.equal(shouldReverseAtTerminus(ROUTE_LENGTH, 0.1, 1), true);
  // 走ったまま終端へ突き当たっただけでは折り返さない。
  assert.equal(shouldReverseAtTerminus(ROUTE_LENGTH, 12, 1), false);
  // 中間で停まっただけでも折り返さない。
  assert.equal(shouldReverseAtTerminus(STOPS[1].distance, 0, 1), false);
  // 反転した直後は、同じ地点がもう「その向きの終端」ではない。
  assert.equal(shouldReverseAtTerminus(ROUTE_LENGTH, 0, oppositeDirection(1)), false);
  assert.equal(shouldReverseAtTerminus(0, 0, -1), true);
  assert.equal(shouldReverseAtTerminus(0, 0, oppositeDirection(-1)), false);
});

test("行き先は当時の系統の端で、下りは走れる範囲の端（三軒茶屋）とは違う", () => {
  assert.equal(destinationFor(1), "二子玉川園");
  assert.equal(destinationFor(-1), terminusStopFor(-1).name);
  assert.equal(terminusStopFor(1).name, "三軒茶屋");
});

const newSim = (overrides = {}) => ({
  speed: 0, distance: 0, running: true, emergency: false, timeScale: 1, direction: 1,
  reversedAtM: null, elapsedS: 0, waitingForDepartureTrack: false, collidedAtS: null,
  doors: { command: "closed", holdS: 0, openFraction: 0, doorLagS: 0, stepFraction: 0, stepLagS: 0 },
  ...overrides,
});

test("渋谷ゆきは距離程を減らす向きに積み、速度は向きによらず正のまま", () => {
  const stepper = createSimulationStepper();
  const sim = newSim({ distance: 2000, direction: -1 });
  const traction = createTractionState();
  traction.bcKpa = 0;
  for (let index = 0; index < 500; index += 1) stepper.step(sim, traction, { notch: 4, brakeCommand: 0 });
  assert.ok(sim.speed > 10, `速度 ${sim.speed}`);
  assert.ok(sim.distance < 2000 - 20, `距離程 ${sim.distance}`);
});

test("勾配は距離程が増える向きで測ってあるので、逆向きに走ると上り下りが入れ替わる", () => {
  // 全線でいちばん急な所（route 1,250 m 付近、約 −7‰）。
  let steepest = 0;
  for (let d = 0; d <= ROUTE_LENGTH; d += 10) if (Math.abs(gradeFor(d)) > Math.abs(gradeFor(steepest))) steepest = d;
  const grade = gradeFor(steepest);
  assert.ok(Math.abs(grade) > 0.5, `勾配 ${grade}`);
  const coast = (direction) => {
    const stepper = createSimulationStepper();
    const sim = newSim({ distance: steepest, direction, speed: 20 });
    const traction = createTractionState();
    traction.bcKpa = 0;
    traction.speedKmh = 20;
    for (let index = 0; index < 50; index += 1) stepper.step(sim, traction, { notch: 0, brakeCommand: 0 });
    return sim.speed;
  };
  // 惰行1秒。下る向きのほうが速い。
  const outbound = coast(1);
  const inbound = coast(-1);
  assert.equal(Math.sign(outbound - inbound), -Math.sign(grade), `三軒茶屋ゆき ${outbound}・渋谷ゆき ${inbound} km/h`);
});

test("終端で停まったとみなせる電車に力行を入れても、その step の前に折り返す", () => {
  // 停車の判定は 0.2 km/h。そのすぐ下で終端にいる電車に力行を入れると、積分の後だけで
  // 見たのでは 0.2 km/h を超えて二度と成立せず、車止めを押し続ける。
  // 力行は断流器とカム軸が入るまで約0.3秒かかるので、加速し始めて 0.15〜0.2 km/h に
  // なった所で終端にいる形にする。
  const traction = createTractionState();
  traction.bcKpa = 0;
  const power = { notch: 4, brakeCommand: 0, emergency: false, gradePercent: 0, direction: 1 };
  let previous = 0;
  for (let index = 0; index < 500 && !(traction.speedKmh > previous && traction.speedKmh >= 0.15 && traction.speedKmh < 0.2); index += 1) {
    previous = traction.speedKmh;
    stepTraction(traction, power, SIM_STEP_S);
  }
  assert.ok(traction.speedKmh >= 0.15 && traction.speedKmh < 0.2, `力行の途中の速度 ${traction.speedKmh}`);
  const stepper = createSimulationStepper();
  const sim = newSim({ distance: ROUTE_LENGTH, direction: 1, speed: traction.speedKmh });
  stepper.step(sim, traction, { notch: 4, brakeCommand: 0 });
  assert.equal(sim.direction, -1);
  assert.equal(sim.running, false);
  assert.equal(sim.reversedAtM, ROUTE_LENGTH);
});
