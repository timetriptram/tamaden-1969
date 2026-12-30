import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { BOGIE_CENTER_OFFSET } from "../../../content/tamaden-1969/runtime/deha200SideLayout.ts";
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
const { createTrain } = await loadRuntime("deha200Body.ts");
const { articulatedUnitFrom, cloneArticulatedUnit, poseArticulatedUnit } = await loadRuntime("articulatedUnit.ts");
const { orientLocalZ, vehicleTrackPoint, vehicleTrackTangent } = await loadRuntime("routeFrame.ts");
const { ROUTE_LENGTH, TRAIN_TRACK_OFFSET } = await loadRuntime("tamadenRoute.ts");

const train = createTrain(1);
const unit = articulatedUnitFrom(train);

/** 車体の長さ（約14 m）の間で向きがいちばん変わる距離程（いちばんきつい曲線）。 */
const sharpestCurveM = (() => {
  let best = { distanceM: 0, turn: 0 };
  for (let d = 20; d < ROUTE_LENGTH - 20; d += 5) {
    const turn = vehicleTrackTangent(d - 7).angleTo(vehicleTrackTangent(d + 7));
    if (turn > best.turn) best = { distanceM: d, turn };
  }
  return best.distanceM;
})();

/** いちばんまっすぐな所。 */
const straightestM = (() => {
  let best = { distanceM: 0, turn: Infinity };
  for (let d = 20; d < ROUTE_LENGTH - 20; d += 5) {
    const turn = vehicleTrackTangent(d - 7).angleTo(vehicleTrackTangent(d + 7));
    if (turn < best.turn) best = { distanceM: d, turn };
  }
  return best.distanceM;
})();

const localAxisInWorld = (object, axis) => axis.clone().applyQuaternion(object.getWorldQuaternion(new THREE.Quaternion())).normalize();

test("線路の座標系は右手系で、上はなるべく真上、local +Z を求めた向きへ向ける", () => {
  const object = new THREE.Object3D();
  for (const direction of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0.3, 0.05, -0.95), new THREE.Vector3(-0.6, -0.04, 0.8)]) {
    orientLocalZ(object, direction);
    object.updateMatrixWorld(true);
    assert.ok(Math.abs(new THREE.Matrix4().makeRotationFromQuaternion(object.quaternion).determinant() - 1) < 1e-9, "裏返った（行列式が −1）");
    assert.ok(localAxisInWorld(object, new THREE.Vector3(0, 0, 1)).distanceTo(direction.clone().normalize()) < 1e-9);
    assert.ok(Math.abs(localAxisInWorld(object, new THREE.Vector3(1, 0, 0)).y) < 1e-9, "横が傾いた");
    assert.ok(localAxisInWorld(object, new THREE.Vector3(0, 1, 0)).y > 0.99);
  }
});

test("デハ200は local −Z を距離程の増える向きへ向け、どちらの線路でも折り返しても車体は回らない", () => {
  for (const lateralM of [TRAIN_TRACK_OFFSET, -TRAIN_TRACK_OFFSET]) {
    const pose = poseArticulatedUnit(unit, sharpestCurveM, lateralM);
    assert.ok(localAxisInWorld(train, new THREE.Vector3(0, 0, -1)).distanceTo(pose.routeForward) < 1e-9);
    assert.ok(pose.center.distanceTo(vehicleTrackPoint(sharpestCurveM, lateralM)) < 1e-9, "車体中心が走る軌道に無い");
  }
});

test("3台車の中心は軌道の上にあり、端の台車は TS-501 から 6.985 m の弦で決まる", () => {
  const pose = poseArticulatedUnit(unit, sharpestCurveM, TRAIN_TRACK_OFFSET);
  const worldOf = (object) => object.getWorldPosition(new THREE.Vector3());
  assert.ok(worldOf(unit.frontBogie).distanceTo(vehicleTrackPoint(pose.frontBogieDistanceM, TRAIN_TRACK_OFFSET)) < 1e-6);
  assert.ok(worldOf(unit.rearBogie).distanceTo(vehicleTrackPoint(pose.rearBogieDistanceM, TRAIN_TRACK_OFFSET)) < 1e-6);
  assert.ok(worldOf(unit.centerBogie).distanceTo(pose.center) < 1e-6);
  assert.ok(Math.abs(worldOf(unit.frontBogie).distanceTo(pose.center) - BOGIE_CENTER_OFFSET) < 1e-3);
  assert.ok(Math.abs(worldOf(unit.rearBogie).distanceTo(pose.center) - BOGIE_CENTER_OFFSET) < 1e-3);
  // 曲線では、走る線路に沿った長さが弦より長い（距離程は複線の中央の線の長さなので、曲線の外側の線路では弦より短くなる）。
  const alongTrackM = (fromM, toM) => {
    let lengthM = 0;
    for (let k = 0; k < 200; k += 1) {
      const at = (i) => vehicleTrackPoint(fromM + ((toM - fromM) * i) / 200, TRAIN_TRACK_OFFSET);
      lengthM += at(k).distanceTo(at(k + 1));
    }
    return lengthM;
  };
  assert.ok(alongTrackM(sharpestCurveM, pose.frontBogieDistanceM) > BOGIE_CENTER_OFFSET);
  assert.ok(alongTrackM(pose.rearBogieDistanceM, sharpestCurveM) > BOGIE_CENTER_OFFSET);
  // 他列車は自列車の複製で、同じ関数で反対の線路に据える。
  const otherTrain = cloneArticulatedUnit(train, "oncoming");
  const otherTrainPose = poseArticulatedUnit(otherTrain, sharpestCurveM + 30, -TRAIN_TRACK_OFFSET);
  assert.ok(worldOf(otherTrain.frontBogie).distanceTo(vehicleTrackPoint(otherTrainPose.frontBogieDistanceM, -TRAIN_TRACK_OFFSET)) < 1e-6);
});

test("二車体は TS-501 で折れ、それぞれ自分の端の台車の方を向く。まっすぐな所では折れない", () => {
  const pose = poseArticulatedUnit(unit, sharpestCurveM, TRAIN_TRACK_OFFSET);
  const towards = (from, to) => to.clone().sub(from).normalize();
  assert.ok(localAxisInWorld(unit.frontCar, new THREE.Vector3(0, 0, -1)).distanceTo(towards(pose.center, unit.frontBogie.getWorldPosition(new THREE.Vector3()))) < 1e-6);
  assert.ok(localAxisInWorld(unit.rearCar, new THREE.Vector3(0, 0, 1)).distanceTo(towards(pose.center, unit.rearBogie.getWorldPosition(new THREE.Vector3()))) < 1e-6);
  assert.ok(pose.articulationAngleDeg > 2, `曲線で ${pose.articulationAngleDeg.toFixed(2)}° しか折れない`);
  assert.ok(poseArticulatedUnit(unit, straightestM, TRAIN_TRACK_OFFSET).articulationAngleDeg < 0.2);
});

test("車体の部品は、その形が載る側の車体（第1は連接中心より前、第2は後ろ）と一緒に動く", () => {
  // 形に車体の z を入れて原点に置いた部品は、置く位置では振り分けが決まらない。
  // 第2車体に入ると、曲線で第1車体の中の握り棒だけが振れて見えた（2026-11-02）。
  const fresh = createTrain(1);
  fresh.updateMatrixWorld(true);
  const misplaced = [];
  [[fresh.userData.frontCar, -1], [fresh.userData.rearCar, 1]].forEach(([car, sign]) => car.traverse((object) => {
    if (!object.isMesh) return;
    const box = new THREE.Box3().setFromObject(object);
    if (((box.min.z + box.max.z) / 2) * sign < 0) misplaced.push(`${car.name}: ${object.name || object.userData.fittingClass}`);
  }));
  assert.deepEqual(misplaced, []);
});

test("幌の rib は前の車体から後ろの車体へ順に並び、向きも両車体の間を補間する", () => {
  poseArticulatedUnit(unit, sharpestCurveM, TRAIN_TRACK_OFFSET);
  const front = unit.frontCar.quaternion;
  const rear = unit.rearCar.quaternion;
  const between = front.angleTo(rear);
  const ribs = unit.bellowsRibs;
  assert.ok(ribs.length >= 2);
  let previousToFront = -1;
  for (const rib of ribs) {
    const toFront = rib.quaternion.angleTo(front);
    assert.ok(Math.abs(toFront + rib.quaternion.angleTo(rear) - between) < 1e-6, "rib の向きが両車体の間に無い");
    assert.ok(toFront >= previousToFront - 1e-9, "rib が順に並んでいない");
    previousToFront = toFront;
  }
  assert.ok(ribs[0].quaternion.angleTo(front) < 1e-6 && ribs.at(-1).quaternion.angleTo(rear) < 1e-6);
  // 両端の rib は、車体の妻（TS-501 から ±0.28 m）にある。
  assert.ok(ribs[0].position.distanceTo(new THREE.Vector3(0, 0, -0.28).applyQuaternion(front)) < 1e-6);
  assert.ok(ribs.at(-1).position.distanceTo(new THREE.Vector3(0, 0, 0.28).applyQuaternion(rear)) < 1e-6);
});

test("車輪は TS-302（2軸）・TS-501（1軸）・TS-302（2軸）の10輪で、2軸台車の軸は台車中心から軸距の半分ずつ", async () => {
  const { TS302_WHEELBASE } = await loadRuntime("deha200Running.ts");
  const train = createTrain(1);
  train.updateMatrixWorld(true);
  const wheels = train.userData.wheels;
  assert.equal(wheels.length, 10);
  const axleZ = [...new Set(wheels.map((wheel) => wheel.getWorldPosition(new THREE.Vector3()).z.toFixed(4)))].map(Number).sort((a, b) => a - b);
  const expected = [
    -BOGIE_CENTER_OFFSET - TS302_WHEELBASE / 2, -BOGIE_CENTER_OFFSET + TS302_WHEELBASE / 2,
    0,
    BOGIE_CENTER_OFFSET - TS302_WHEELBASE / 2, BOGIE_CENTER_OFFSET + TS302_WHEELBASE / 2,
  ];
  assert.equal(axleZ.length, expected.length);
  axleZ.forEach((z, index) => assert.ok(Math.abs(z - expected[index]) < 1e-3, `軸 ${index}: ${z} m（${expected[index]} m のはず）`));
  // 1軸に左右2輪。
  for (const z of axleZ) assert.equal(wheels.filter((wheel) => Math.abs(wheel.getWorldPosition(new THREE.Vector3()).z - z) < 1e-3).length, 2);
});

test("編成を組んで対向の器へ複製するまでに、部品・形・材質・テクスチャを JSON に書き出さない", () => {
  // Object3D.clone は userData を JSON に通して写す。userData に部品や材質が入っていると、
  // 頂点の配列やテクスチャの画素まで文字列になり、対向の器3本で約2.5 GB のごみになって、
  // iPhone では読み込みの終わりにページが落ちた（2026-11-04、2a90d6b8 で直した）。
  // 直す前は、複製1回で Object3D 745・BufferGeometry 654・Material 179・Texture 67 回呼ばれていた。
  const calls = [];
  const restore = [THREE.Object3D, THREE.BufferGeometry, THREE.Material, THREE.Texture].map((type) => {
    const original = type.prototype.toJSON;
    type.prototype.toJSON = function (...args) {
      calls.push(type.name);
      return original.apply(this, args);
    };
    return () => { type.prototype.toJSON = original; };
  });
  try {
    cloneArticulatedUnit(createTrain(1), "deha-oncoming-articulated-unit-test");
  } finally {
    restore.forEach((undo) => undo());
  }
  assert.deepEqual(calls, []);
});

test("車体の傾き：ばねの高さの軸は動かず、2つの車体が同じだけ傾き、台車は傾かない。0 に戻せば元の据え付け", async () => {
  const { BODY_ROLL_AXIS_HEIGHT_M } = await loadRuntime("rideMotion.ts");
  const snapshot = () => ({
    front: { q: unit.frontCar.quaternion.clone(), p: unit.frontCar.position.clone() },
    rear: { q: unit.rearCar.quaternion.clone(), p: unit.rearCar.position.clone() },
    bogies: [unit.frontBogie, unit.centerBogie, unit.rearBogie].map((bogie) => bogie.quaternion.clone()),
  });
  poseArticulatedUnit(unit, sharpestCurveM, TRAIN_TRACK_OFFSET);
  const level = snapshot();
  const roll = (1.2 * Math.PI) / 180;
  poseArticulatedUnit(unit, sharpestCurveM, TRAIN_TRACK_OFFSET, { rollRad: roll, frontLiftM: 0, centreLiftM: 0, rearLiftM: 0, frontAlongM: 0, rearAlongM: 0 });
  const tilted = snapshot();
  for (const key of ["front", "rear"]) {
    assert.ok(Math.abs(level[key].q.angleTo(tilted[key].q) - roll) < 1e-9, `${key} の車体の傾き`);
    // 軸の上の点（車体 local の高さ BODY_ROLL_AXIS_HEIGHT_M）は、傾けても同じ所にある。
    const axisPoint = (state) => new THREE.Vector3(0, BODY_ROLL_AXIS_HEIGHT_M, -3).applyQuaternion(state.q).add(state.p);
    assert.ok(axisPoint(level[key]).distanceTo(axisPoint(tilted[key])) < 1e-9);
    // 屋根の高さの点は、横へ動く（高さ×傾き）。
    const roof = (state) => new THREE.Vector3(0, 3, -3).applyQuaternion(state.q).add(state.p);
    assert.ok(Math.abs(roof(level[key]).distanceTo(roof(tilted[key])) - 2 * (3 - BODY_ROLL_AXIS_HEIGHT_M) * Math.sin(roll / 2)) < 1e-9);
  }
  // 2つの車体は同じ向きへ倒れる（屋根の点が、同じ側へ動く）。
  const roofShift = (key) => new THREE.Vector3(0, 3, 0).applyQuaternion(tilted[key].q).add(tilted[key].p).sub(new THREE.Vector3(0, 3, 0).applyQuaternion(level[key].q).add(level[key].p));
  assert.ok(roofShift("front").dot(roofShift("rear")) > 0);
  // 同じ向きかは成分で比べる（angleTo は acos を通るので、同じ値でも 1e-8 ほどの丸めが出る）。
  const sameTurn = (a, b) => Math.abs(1 - Math.abs(a.dot(b))) < 1e-12;
  tilted.bogies.forEach((q, index) => assert.ok(sameTurn(q, level.bogies[index])));
  poseArticulatedUnit(unit, sharpestCurveM, TRAIN_TRACK_OFFSET);
  const again = snapshot();
  for (const key of ["front", "rear"]) {
    assert.ok(sameTurn(again[key].q, level[key].q));
    assert.ok(again[key].p.distanceTo(level[key].p) < 1e-12);
  }
});

test("車体の上下：端台車の心皿と連接台車の上の点が、渡した量だけ上がる。前後の車体はつなぎ目で段にならない", () => {
  poseArticulatedUnit(unit, straightestM, TRAIN_TRACK_OFFSET);
  const at = (car, z) => new THREE.Vector3(0, 0.6, z).applyQuaternion(car.quaternion).add(car.position);
  const level = { front: at(unit.frontCar, -BOGIE_CENTER_OFFSET), frontJoint: at(unit.frontCar, 0), rearJoint: at(unit.rearCar, 0), rear: at(unit.rearCar, BOGIE_CENTER_OFFSET) };
  const ride = { rollRad: 0, frontLiftM: 0.004, centreLiftM: -0.003, rearLiftM: 0.001, frontAlongM: 0, rearAlongM: 0 };
  poseArticulatedUnit(unit, straightestM, TRAIN_TRACK_OFFSET, ride);
  const lifted = { front: at(unit.frontCar, -BOGIE_CENTER_OFFSET), frontJoint: at(unit.frontCar, 0), rearJoint: at(unit.rearCar, 0), rear: at(unit.rearCar, BOGIE_CENTER_OFFSET) };
  assert.ok(Math.abs(lifted.front.y - level.front.y - ride.frontLiftM) < 1e-6);
  assert.ok(Math.abs(lifted.rear.y - level.rear.y - ride.rearLiftM) < 1e-6);
  assert.ok(Math.abs(lifted.frontJoint.y - level.frontJoint.y - ride.centreLiftM) < 1e-6);
  assert.ok(Math.abs(lifted.rearJoint.y - level.rearJoint.y - ride.centreLiftM) < 1e-6);
  poseArticulatedUnit(unit, straightestM, TRAIN_TRACK_OFFSET);
});
