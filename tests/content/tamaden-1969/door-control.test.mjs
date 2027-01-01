// 停留場の側扉の開け閉め（doorControl.ts・simulationStep.ts・deha200Door.ts の poseDoorLeaves）を、
// 実際の運転の step と組み立てた編成で動かす。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
const { createTrain } = await loadRuntime("deha200Body.ts");
const { collectDoorLeaves, collectDoorSteps, doorStepPoseAt, poseDoorLeaves, poseDoorSteps } = await loadRuntime("deha200Door.ts");
const { BODY_MAX_HALF_WIDTH, bodySideXAt, doorStepBoardEdges, DOOR_STEP_LINKAGE, DOOR_STEP_PANEL } = await loadRuntime("deha200Geometry.ts");
const { articulatedUnitFrom, poseArticulatedUnit } = await loadRuntime("articulatedUnit.ts");
const { vehicleTrackPoint } = await loadRuntime("routeFrame.ts");
const { trainLateralFor } = await loadRuntime("runDirection.ts");
const { STOPS, TRAIN_START_OFFSET } = await loadRuntime("tamadenRoute.ts");
const { createSimulationStepper, SIM_STEP_S } = await loadRuntime("simulationStep.ts");
const { createTractionState } = await loadRuntime("tractionModel.ts");
const { canOpenDoors, createDoorState, doorArrivals, doorLeafSpeed, doorPhase, doorValveSwitches, shutDoorsAtOnce, doorsClosed, stepDoors, stepsUsedAt, DOOR_START_LAG_S, DOOR_STEP_START_LAG_S, DOOR_STEP_TRAVEL_S, DOOR_TRAVEL_S, STOP_WINDOW_M } = await loadRuntime("doorControl.ts");

// 途中の停留場（渋谷・三軒茶屋の終端では折り返しが入るので、途中で確かめる）。
const stop = STOPS[Math.floor(STOPS.length / 2)];
const simAtStop = (overrides = {}) => ({
  speed: 0, distance: stop.distance - TRAIN_START_OFFSET, running: true, emergency: false, timeScale: 1, direction: 1,
  reversedAtM: null, elapsedS: 0, waitingForDepartureTrack: false, collidedAtS: null,
  doors: createDoorState(),
  ...overrides,
});
const run = (stepper, sim, traction, controls, seconds) => {
  for (let i = 0; i < Math.round(seconds / SIM_STEP_S); i += 1) stepper.step(sim, traction, controls);
};

test("扉は停留場の窓の中で止まっているときだけ開けられる", () => {
  assert.ok(canOpenDoors(0, stop.distance), "停留場の中心で止まって開けられない");
  assert.ok(canOpenDoors(0, stop.distance + STOP_WINDOW_M - 0.5), "窓の端の内で開けられない");
  assert.ok(!canOpenDoors(0, stop.distance + STOP_WINDOW_M + 0.5), "窓の外で開けられる");
  assert.ok(!canOpenDoors(5, stop.distance), "走っているのに開けられる");
});

test("開けるときはステップが出てから戸が開き、閉めるときは戸が閉まってからステップが収まる（守谷 p.132）", () => {
  const stepper = createSimulationStepper();
  const sim = simAtStop();
  const traction = createTractionState();
  const idle = { notch: 0, brakeCommand: 0 };
  // 1 step ずつ進め、戸とステップが同時に途中にある時が無いことと、動く順番を見る。
  const order = [];
  const watch = (seconds) => {
    for (let i = 0; i < Math.round(seconds / SIM_STEP_S); i += 1) {
      const before = { ...sim.doors };
      stepper.step(sim, traction, idle);
      const { openFraction, stepFraction } = sim.doors;
      assert.ok(openFraction === 0 || stepFraction === 1, `ステップが出切る前に戸が開いている（戸 ${openFraction}、ステップ ${stepFraction}）`);
      const moved = openFraction !== before.openFraction ? "door" : stepFraction !== before.stepFraction ? "step" : null;
      if (moved && order.at(-1) !== moved) order.push(moved);
    }
  };
  sim.doors.command = "open";
  watch(DOOR_STEP_TRAVEL_S + DOOR_TRAVEL_S + 0.5);
  assert.equal(doorPhase(sim.doors), "open");
  assert.deepEqual(order, ["step", "door"]);
  order.length = 0;
  sim.doors.command = "closed";
  watch(DOOR_STEP_TRAVEL_S + DOOR_TRAVEL_S + 0.5);
  assert.equal(doorPhase(sim.doors), "closed");
  assert.deepEqual(order, ["door", "step"]);
});

test("戸は開き切るまでにステップと戸の時間がかかり、戸が閉まりステップが収まり切るまで力行しない（戸閉め連動）", () => {
  const stepper = createSimulationStepper();
  const sim = simAtStop();
  const traction = createTractionState();
  const cycleS = DOOR_STEP_TRAVEL_S + DOOR_TRAVEL_S;
  sim.doors.command = "open";
  run(stepper, sim, traction, { notch: 0, brakeCommand: 0 }, cycleS / 2);
  assert.equal(doorPhase(sim.doors), "opening");
  run(stepper, sim, traction, { notch: 0, brakeCommand: 0 }, cycleS / 2 + SIM_STEP_S);
  assert.equal(doorPhase(sim.doors), "open");

  // 開けたまま力行4ノッチを入れても、動き出さない。
  run(stepper, sim, traction, { notch: 4, brakeCommand: 0 }, 3);
  assert.ok(sim.speed < 0.2, `戸が開いているのに ${sim.speed.toFixed(2)} km/h で動いた`);

  // 閉め始めても、戸が閉まり、ステップが収まり切るまでは動かない。収まり切れば走り出す。
  sim.doors.command = "closed";
  run(stepper, sim, traction, { notch: 4, brakeCommand: 0 }, cycleS - 0.1);
  assert.equal(sim.doors.openFraction, 0, "戸がまだ閉まっていない");
  assert.ok(!doorsClosed(sim.doors), "ステップが出ているのに、閉まり切った扱いになった");
  assert.ok(sim.speed < 0.2, `ステップが収まる途中で ${sim.speed.toFixed(2)} km/h で動いた`);
  run(stepper, sim, traction, { notch: 4, brakeCommand: 0 }, 3);
  assert.ok(doorsClosed(sim.doors));
  assert.ok(sim.speed > 3, `戸を閉めたのに走り出さない（${sim.speed.toFixed(2)} km/h）`);
});

const train = createTrain(1);
const leaves = collectDoorLeaves(train);

test("編成の戸板は片側に片開き1枚・両開き4枚、両側で10枚", () => {
  assert.equal(leaves.length, 10);
  ([-1, 1]).forEach((side) => {
    const kinds = leaves.filter((leaf) => leaf.side === side).map((leaf) => leaf.group.userData.doorLeaf.kind).sort();
    assert.deepEqual(kinds, ["doubleDoor", "doubleDoor", "doubleDoor", "doubleDoor", "singleDoor"]);
  });
});

test("開いた戸板は自分の戸口から戸板の幅だけ外へ滑り、ほかの戸口や車体の端にかからない", () => {
  // 戸口（閉めた戸板の範囲）。両開きは合わせ目から戸板の幅ずつ。
  const doorwayOf = (leaf) => {
    const { kind, leaf: index } = leaf.group.userData.doorLeaf;
    const centre = kind === "doubleDoor" ? leaf.closedZ - (index * leaf.width) / 2 : leaf.closedZ;
    const half = kind === "doubleDoor" ? leaf.width : leaf.width / 2;
    return { parent: leaf.group.parent, side: leaf.side, from: centre - half, to: centre + half, centre };
  };
  try {
    ([-1, 1]).forEach((openSide) => {
      poseDoorLeaves(leaves, 1, openSide);
      leaves.forEach((leaf) => {
        const z = leaf.group.position.z;
        if (leaf.side !== openSide) {
          assert.equal(z, leaf.closedZ, "開けない側の戸板が動いた");
          return;
        }
        assert.ok(Math.abs(Math.abs(z - leaf.closedZ) - leaf.width) < 1e-9, "戸板の幅だけ滑っていない");
        const own = doorwayOf(leaf);
        // 戸口の中心から離れる向き（両開きは左右へ、片開きは後ろ＝連接の側へ）。
        assert.ok(Math.abs(z - own.centre) > Math.abs(leaf.closedZ - own.centre) || leaf.group.userData.doorLeaf.kind === "singleDoor");
        if (leaf.group.userData.doorLeaf.kind === "singleDoor") assert.ok(Math.abs(z) < Math.abs(leaf.closedZ), "片開き戸が前（運転台の側）へ開いた");
        const from = z - leaf.width / 2;
        const to = z + leaf.width / 2;
        // 連接の側の妻（車体の中心から ±0.3 m）を越えない。
        assert.ok(Math.min(Math.abs(from), Math.abs(to)) > 0.3, `戸板が連接の妻を越える（${from.toFixed(2)}〜${to.toFixed(2)} m）`);
        leaves
          .filter((other) => other.side === leaf.side && other.group.parent === leaf.group.parent)
          .map(doorwayOf)
          .filter((doorway) => Math.abs(doorway.centre - own.centre) > 1e-6)
          .forEach((doorway) => {
            assert.ok(to <= doorway.from || from >= doorway.to, `開いた戸板（${from.toFixed(2)}〜${to.toFixed(2)} m）がほかの戸口（${doorway.from.toFixed(2)}〜${doorway.to.toFixed(2)} m）にかかる`);
          });
      });
    });
  } finally {
    poseDoorLeaves(leaves, 0, 1);
  }
});

test("閉めた戸口を外から真横に見ると、どの戸でも戸板が最初に見える（塗りの膜や外板が前を覆わない）", () => {
  // 先頭部のクリームは外板から浮かせた膜で塗ってある。片開き戸の戸口で膜を抜かないと、戸板の前を覆い、
  // 戸を開けても戸口の下半分が塞がる（2026-12-19 作者指摘）。車の外から戸口へ水平の線を引いて確かめる。
  train.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  const isLeaf = (object) => { for (let o = object; o; o = o.parent) if (o.userData.partClass === "door-leaf") return true; return false; };
  leaves.forEach((leaf) => {
    const car = leaf.group.parent;
    // 戸板の縁から 0.1 m 内、腰（クリーム）・帯・窓の下の高さ。
    ([-1, 0, 1]).forEach((along) => ([0.7, 1.0, 1.25, 1.36]).forEach((y) => {
      const z = leaf.closedZ + along * (leaf.width / 2 - 0.1);
      const origin = car.localToWorld(new THREE.Vector3(leaf.side * 3, y, z));
      const toward = car.localToWorld(new THREE.Vector3(0, y, z)).sub(origin).normalize();
      raycaster.set(origin, toward);
      const first = raycaster.intersectObject(car, true).find((hit) => hit.object.visible && hit.object.material?.name !== "vehicle-body-shadow-proxy");
      assert.ok(first && isLeaf(first.object), `${leaf.group.name} の前（z ${z.toFixed(2)}、高さ ${y} m）に ${first?.object.name || first?.object.material?.name || "名前の無い面"} がある`);
    }));
  });
});

test("戸口の中に、外板の面が残っていない（戸口を上から下へ通る線が、外板に当たらない）", () => {
  // 前面のクリームの塗り分けで外板の網目を分けたとき、高さ 1.31 m に、片開き戸の戸口を横切る細い三角形
  // （高さ 3 mm）が残った（2026-12-20 に見つけた）。閉めた戸板の中に隠れ、戸を開けると戸口に糸のように見える。
  train.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  leaves.forEach((leaf) => {
    const car = leaf.group.parent;
    ([-0.4, 0, 0.4]).forEach((along) => ([0.01, 0.03, 0.045, 0.06, 0.08]).forEach((depth) => {
      const z = leaf.closedZ + along * leaf.width;
      // 戸口のいちばん狭い高さ（上の縁）の外板の位置から、真横へ depth だけ内。
      const x = leaf.side * (bodySideXAt(2.25) * 0.93 - depth);
      const origin = car.localToWorld(new THREE.Vector3(x, 2.25, z));
      const end = car.localToWorld(new THREE.Vector3(x, 0.62, z));
      raycaster.set(origin, end.clone().sub(origin).normalize());
      raycaster.far = origin.distanceTo(end);
      const skin = raycaster.intersectObject(car, true).find((hit) => /^vehicle-body-\d$/.test(hit.object.name));
      assert.ok(!skin, `${leaf.group.name} の戸口の中（z ${z.toFixed(2)}）で、高さ ${skin ? car.worldToLocal(skin.point.clone()).y.toFixed(3) : ""} m に外板の面がある`);
    }));
  });
});

test("戸板の通り道（壁の中の層）に、動かない物が無い：戸板の厚みの中ほどを、閉めた所から開き切りの先まで通る線が、何にも当たらない", () => {
  // 2026-12-19 の干渉の調べ：窓と戸口の小口が外板から内張りまで1枚で、戸板が開け閉めのたびに突き抜けていた。
  // 小口は壁の中の層を空け、戸板は壁の線に沿って滑る。面の向きにかかわらず当たりを見るため、材質を両面にして測る。
  train.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  const isLeaf = (object) => { for (let o = object; o; o = o.parent) if (o.userData.partClass === "door-leaf") return true; return false; };
  const materials = new Map();
  train.traverse((object) => { for (const material of [object.material].flat()) if (material && !materials.has(material)) materials.set(material, material.side); });
  materials.forEach((_, material) => { material.side = THREE.DoubleSide; });
  try {
    leaves.forEach((leaf) => {
      const car = leaf.group.parent;
      ([0.7, 1.0, 1.3, 1.6, 1.9, 2.2]).forEach((y) => ([0.008, 0.015, 0.022]).forEach((into) => {
        // 閉めた戸板の外の面を真横から探し、そこから into だけ内（厚さ 30 mm の中）を通す。窓の所は戸板の縁の寄りで探す。
        const zProbe = leaf.closedZ - leaf.slide * (leaf.width / 2 - 0.03);
        const outside = car.localToWorld(new THREE.Vector3(leaf.side * 3, y, zProbe));
        raycaster.set(outside, car.localToWorld(new THREE.Vector3(0, y, zProbe)).sub(outside).normalize());
        raycaster.far = Infinity;
        const face = raycaster.intersectObject(leaf.group, true)[0];
        assert.ok(face, `${leaf.group.name} の面が、高さ ${y} m で見つからない`);
        const x = car.worldToLocal(face.point.clone()).x - leaf.side * into;
        const from = new THREE.Vector3(x, y, leaf.closedZ - leaf.slide * leaf.width / 2);
        const to = new THREE.Vector3(x + leaf.side * leaf.openShiftX * 2, y, leaf.closedZ + leaf.slide * leaf.width * 1.5);
        const [fromWorld, toWorld] = [car.localToWorld(from.clone()), car.localToWorld(to.clone())];
        raycaster.set(fromWorld, toWorld.clone().sub(fromWorld).normalize());
        raycaster.far = fromWorld.distanceTo(toWorld);
        const blocked = raycaster.intersectObject(car, true).find((hit) => hit.object.visible && !isLeaf(hit.object) && hit.object.material?.name !== "vehicle-body-shadow-proxy");
        assert.ok(!blocked, `${leaf.group.name}：高さ ${y} m、戸板の面から ${into * 1000} mm 内の通り道に ${blocked?.object.name || blocked?.object.userData.fittingClass || blocked?.object.material?.name} がある（閉めた縁から ${blocked?.distance.toFixed(3)} m）`);
      }));
    });
  } finally {
    materials.forEach((side, material) => { material.side = side; });
  }
});

test("開いていく戸板は、どの戸でも壁の中の同じ深さ（外板の面から約 30 mm 奥）を滑る", () => {
  // 車端の寄りは壁が平面で絞られている。長手へまっすぐ滑らせると、片開き戸は開き切りで壁の内へ約 30 mm ずれ、
  // 内張り・握り棒に当たった（2026-12-19）。腰の高さで外から水平に線を引き、外板の面と戸板の面の間を測る。
  const raycaster = new THREE.Raycaster();
  const isLeafFace = (object) => object.name.endsWith("-face") && object.parent?.userData.partClass === "door-leaf";
  try {
    for (const openSide of [-1, 1]) {
      for (const fraction of [0.5, 1]) {
        poseDoorLeaves(leaves, fraction, openSide);
        train.updateMatrixWorld(true);
        leaves.filter((leaf) => leaf.side === openSide).forEach((leaf) => {
          const car = leaf.group.parent;
          let measured = 0;
          ([-0.8, -0.4, 0, 0.4, 0.8]).forEach((along) => ([0.7, 1.0, 1.25]).forEach((y) => {
            const z = leaf.group.position.z + along * (leaf.width / 2);
            const origin = car.localToWorld(new THREE.Vector3(leaf.side * 3, y, z));
            const toward = car.localToWorld(new THREE.Vector3(0, y, z)).sub(origin).normalize();
            raycaster.set(origin, toward);
            const hits = raycaster.intersectObject(car, true);
            const skin = hits.find((hit) => /^vehicle-body-\d$/.test(hit.object.name));
            const face = hits.find((hit) => isLeafFace(hit.object));
            // 戸口の中（外板が無い所）は測らない。
            if (!skin || !face || skin.distance > face.distance) return;
            measured += 1;
            const gap = face.distance - skin.distance;
            assert.ok(Math.abs(gap - 0.03) < 0.005, `${leaf.group.name}：開き具合 ${fraction}、z ${z.toFixed(2)}、高さ ${y} m で、外板の面から戸板の面まで ${(gap * 1000).toFixed(1)} mm`);
          }));
          assert.ok(measured > 0, `${leaf.group.name}：開き具合 ${fraction} で、壁の裏に入った所を1点も測れなかった`);
        });
      }
    }
  } finally {
    poseDoorLeaves(leaves, 0, 1);
    poseDoorLeaves(leaves, 0, -1);
    train.updateMatrixWorld(true);
  }
});

test("開く側は安全地帯の側（走っている線路の外側）", () => {
  const unit = articulatedUnitFrom(train);
  try {
    ([1, -1]).forEach((direction) => {
      const lateral = trainLateralFor(direction);
      poseArticulatedUnit(unit, stop.distance, lateral);
      poseDoorLeaves(leaves, 1, -direction);
      train.updateMatrixWorld(true);
      const centre = vehicleTrackPoint(stop.distance, 0);
      const outward = vehicleTrackPoint(stop.distance, Math.sign(lateral)).sub(centre).normalize();
      leaves.forEach((leaf) => {
        // group の原点は車体の中心線にあり、横の位置は形が持つ。形の中心で測る。
        const offset = new THREE.Box3().setFromObject(leaf.group).getCenter(new THREE.Vector3()).sub(centre).dot(outward);
        if (leaf.side === -direction) assert.ok(offset > Math.abs(lateral), `開く戸板が線路の内側にある（外へ ${offset.toFixed(2)} m）`);
        else assert.ok(offset < Math.abs(lateral), `閉めたままの戸板が線路の外側にある（外へ ${offset.toFixed(2)} m）`);
      });
    });
  } finally {
    poseDoorLeaves(leaves, 0, 1);
  }
});

const steps = collectDoorSteps(train);
// 板の外の面（外板の塗り）と踏面の頂点を、車体 local の座標で返す。
const boardPoints = (step, name) => {
  const mesh = step.board.children.find((child) => child.name.endsWith(name));
  step.board.updateMatrix();
  const position = mesh.geometry.getAttribute("position");
  return Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(step.board.matrix));
};

test("ステップは戸ごとに1つで、しまうと板の裏の機構は描かない", () => {
  // 戸の数は戸板から数える（両開きは2枚で1つ）。
  assert.equal(steps.length, leaves.filter((leaf) => leaf.group.userData.doorLeaf.leaf <= 0).length);
  poseDoorSteps(steps, 0, 1);
  for (const step of steps) assert.ok([step.beams, step.crossheads, step.hangers].every((part) => !part.visible), "しまったのに機構を描いている");
});

test("出たステップは、開く側だけ、踏面が水平で、車体のいちばん広い所の内に納まる", () => {
  try {
    ([-1, 1]).forEach((openSide) => {
      poseDoorSteps(steps, 1, openSide);
      for (const step of steps) {
        const tread = boardPoints(step, "-tread");
        const ys = tread.map((p) => p.y);
        if (step.side !== openSide) {
          assert.ok(Math.max(...ys) > doorStepBoardEdges().topY - 1e-6, "開けない側のステップが動いた");
          continue;
        }
        // 両開き戸（車体の平らな所）では平面。片開き戸は先頭部の絞りの中で、板が絞りに沿ってねじれるぶん（戸の幅で
        // 約 16 mm）だけ水平から外れる。
        const tolerance = step.board.name.includes("singleDoor") ? 0.02 : 1e-6;
        assert.ok(Math.max(...ys) - Math.min(...ys) < tolerance, `出た踏面が水平でない（差 ${((Math.max(...ys) - Math.min(...ys)) * 1000).toFixed(1)} mm）`);
        assert.ok(Math.abs(Math.min(...ys) - doorStepBoardEdges().bottomY) < tolerance, "出た踏面の高さが、しまった板の下の辺の高さと違う");
        const reach = Math.max(...tread.map((p) => p.x * step.side));
        assert.ok(reach <= BODY_MAX_HALF_WIDTH + 1e-6, `踏面が車体の幅の外へ ${((reach - BODY_MAX_HALF_WIDTH) * 1000).toFixed(0)} mm 出る`);
        assert.ok(reach > bodySideXAt(DOOR_STEP_PANEL.topY), "踏面が外へ出ていない");
        assert.ok([step.beams, step.crossheads, step.hangers].every((part) => part.visible), "出たのに機構を描いていない");
      }
    });
  } finally {
    poseDoorSteps(steps, 0, 1);
  }
});

// ステップの機構（守谷 図-5）。板がただ回るのではなく、長さの決まった部品がピンでつながって動くことを確かめる。
const FRACTIONS = Array.from({ length: 21 }, (_, i) => i / 20);
const local = (object, x, y, z) => { object.updateMatrix(); return new THREE.Vector3(x, y, z).applyMatrix4(object.matrix); };

test("吊棒の長さは動きの間じゅう変わらず、板は戻らずに倒れ切る", () => {
  for (const step of steps) {
    const { linkage } = step;
    let previous = Infinity;
    for (const out of FRACTIONS) {
      const pose = doorStepPoseAt(linkage, out);
      const rod = Math.hypot(pose.hangerPin[0] - pose.crosshead[0], pose.hangerPin[1] - pose.crosshead[1]);
      assert.ok(Math.abs(rod - DOOR_STEP_LINKAGE.hangerLength) < 1e-9, `出具合 ${out} で吊棒が ${((rod - DOOR_STEP_LINKAGE.hangerLength) * 1000).toFixed(3)} mm 伸び縮みする`);
      const pin = Math.hypot(pose.hangerPin[0] - pose.pivot[0], pose.hangerPin[1] - pose.pivot[1]);
      assert.ok(Math.abs(pin - DOOR_STEP_LINKAGE.hangerFromPivot) < 1e-9, "板の上の2つのピンの間が変わる");
      assert.ok(pose.angle < previous, `出具合 ${out} で板が戻る`);
      previous = pose.angle;
    }
    assert.ok(Math.abs(doorStepPoseAt(linkage, 0).angle - linkage.stowedAngle) < 1e-9, "しまった姿で、板が外板の面に無い");
    assert.ok(Math.abs(doorStepPoseAt(linkage, 1).angle) < 1e-9, "出切った姿で、踏面が水平でない");
  }
});

test("描く部品は、動きの間じゅうピンでつながっている（吊棒の両端が頭と板の金具に、受梁の先が板の軸に）", () => {
  try {
    for (const openSide of [-1, 1]) for (const t of FRACTIONS) {
      poseDoorSteps(steps, t, openSide);
      for (const step of steps.filter((candidate) => candidate.side === openSide)) {
        const { side, linkage } = step;
        const pose = doorStepPoseAt(linkage, t);
        // 板の金具のピン：しまった姿での位置を、板（原点＝下の辺）の座標にして、板の行列で動かす。
        const stowed = doorStepPoseAt(linkage, 0);
        const onBoard = ([x, y]) => local(step.board, side * (x - stowed.tip[0]), y - stowed.tip[1], 0);
        const close = (a, b, what) => assert.ok(Math.hypot(a.x - side * b[0], a.y - b[1]) < 1e-9, `${step.board.name} 出具合 ${t}：${what}が ${(Math.hypot(a.x - side * b[0], a.y - b[1]) * 1000).toFixed(3)} mm 離れる`);
        close(onBoard(stowed.pivot), pose.pivot, "板の軸の金具と受梁の先");
        close(onBoard(stowed.hangerPin), pose.hangerPin, "板の吊棒の金具と吊棒の下の端");
        // 受梁の先（しまった位置で作ってある）と、頭のピン。
        close(local(step.beams, side * stowed.pivot[0], stowed.pivot[1], 0), pose.pivot, "受梁の先と板の軸");
        close(local(step.crossheads, side * stowed.crosshead[0], stowed.crosshead[1], 0), pose.crosshead, "頭のピンと吊棒の上の端");
        // 吊棒（原点が上の端、+x に長さ）。
        close(local(step.hangers, 0, 0, 0), pose.crosshead, "吊棒の上の端と頭");
        close(local(step.hangers, DOOR_STEP_LINKAGE.hangerLength, 0, 0), pose.hangerPin, "吊棒の下の端と板の金具");
        // 受梁は水平にだけ、頭もレールの高さのまま動く。
        assert.equal(step.beams.position.y, 0);
        assert.equal(step.crossheads.position.y, 0);
      }
    }
  } finally {
    poseDoorSteps(steps, 0, 1);
  }
});

test("機構は、床の板と裾の外板の間に納まり、動きの間に外板・板・互いに当たらない", () => {
  const { bottomY, topY, hangerRodDiameter } = DOOR_STEP_PANEL;
  const { bayCeilingY, railY, crosshead, beam, guide, cylinderDiameter, pinHeight, railThickness } = DOOR_STEP_LINKAGE;
  const clearance = 0.01;
  // 車体の平らな所（両開き戸）の断面で確かめる。x は中心から外へ。
  const step = steps.find((candidate) => candidate.board.name.includes("doubleDoor"));
  const { linkage } = step;
  const skinX = (y) => bodySideXAt(y);
  // その点が、外板の内にすきまを空けて納まっているか（その高さで、外板より内）。
  const inside = (x, y, what) => assert.ok(x <= skinX(y) - clearance, `${what}が外板に近すぎる（${((skinX(y) - x) * 1000).toFixed(0)} mm）`);
  // 固定の部品：レールの外の端、案内の箱の下の外の角、シリンダの内の端。
  const railOuterX = linkage.crossheadStowedX + linkage.stroke + crosshead.length / 2 + 0.01;
  const railHalf = crosshead.height / 2 + railThickness + 0.002;
  inside(railOuterX, railY - railHalf, "レールの外の端");
  inside(railOuterX, railY + railHalf, "レールの外の端");
  assert.ok(railY + Math.max(railHalf, cylinderDiameter / 2) <= bayCeilingY - 0.005, "レール・シリンダが床の板に当たる");
  const guideOuterX = linkage.pivotStowedX - guide.outerFromPivot;
  inside(guideOuterX, linkage.pivotY - guide.height / 2, "踏段受梁案内の下の外の角");
  const cylinderInnerX = linkage.crossheadStowedX - crosshead.length / 2 - 0.015 - linkage.stroke - 0.09;
  assert.ok(cylinderInnerX > 0.05, `シリンダが車体の中心を越える（内の端 ${cylinderInnerX.toFixed(3)} m）`);
  // シリンダ・レール（上）と、受梁・案内（下）の間。
  assert.ok(railY - railHalf - (linkage.pivotY + guide.height / 2) >= clearance, "レールと踏段受梁案内が重なる");
  // 受梁は、出切っても案内の中に残る。しまっても、案内の内の端より先（内）へ、奥の面を越えない。
  const beamInnerOpen = linkage.pivotStowedX + linkage.slide - beam.length;
  assert.ok(guideOuterX - beamInnerOpen >= 0.15, `出切ったとき、受梁が案内に ${((guideOuterX - beamInnerOpen) * 1000).toFixed(0)} mm しか残らない`);
  assert.ok(linkage.pivotStowedX - beam.length > 0.07, "しまった受梁が奥の面を越える");

  // 吊棒と板の金具は、レール・頭と同じ高さを通る（しまった姿で重なって見える）ので、長手にずらしてある。
  // 金具の板の内の縁（吊棒の中心から、棒の半径＋すきま＋板の厚さ）と、レールの縁の間。
  const rodSideReach = hangerRodDiameter / 2 + 0.004 + 0.008 + 0.004;
  const railHalfWidth = (crosshead.width + 0.02) / 2;
  assert.ok(DOOR_STEP_LINKAGE.mechanismInsetFromRod - rodSideReach - railHalfWidth >= clearance, "吊棒の金具がレールの脇に当たる");

  for (const out of FRACTIONS) {
    const pose = doorStepPoseAt(linkage, out);
    const cos = Math.cos(pose.angle);
    const sin = Math.sin(pose.angle);
    // 板の踏面の上の端（外の縁）。
    const edge = [pose.tip[0] + linkage.chord * cos, pose.tip[1] + linkage.chord * sin];
    // 板は、穴の上と下の外板を横切らない：下の辺は穴の下の縁より外か上、上の辺は穴の上の縁より外か下。
    assert.ok(pose.tip[0] >= skinX(bottomY) - 1e-9 || pose.tip[1] >= bottomY, `出具合 ${out}：板の下の辺が、穴の下の外板に入る`);
    assert.ok(edge[1] <= topY + 1e-9, `出具合 ${out}：板の上の辺が、穴の上の縁より上へ行く`);
    assert.ok(edge[0] >= skinX(Math.min(topY, edge[1])) - 1e-9, `出具合 ${out}：板の上の辺が、外板の内へ入る`);
    // 吊棒：外板を横切る所は、穴の中（上下の縁から棒の太さより離れる）。
    for (let i = 0; i <= 40; i += 1) {
      const x = pose.crosshead[0] + ((pose.hangerPin[0] - pose.crosshead[0]) * i) / 40;
      const y = pose.crosshead[1] + ((pose.hangerPin[1] - pose.crosshead[1]) * i) / 40;
      if (x > skinX(y) - hangerRodDiameter) assert.ok(y > bottomY + hangerRodDiameter && y < topY - hangerRodDiameter, `出具合 ${out}：吊棒が穴の縁に当たる（高さ ${y.toFixed(3)} m）`);
    }
    // 吊棒の上の端（頭のピン）は、踏面より、棒の太さ以上、上にある（棒が板にめり込まない）。
    const aboveTread = -(pose.crosshead[0] - pose.tip[0]) * sin + (pose.crosshead[1] - pose.tip[1]) * cos;
    assert.ok(aboveTread >= pinHeight, `出具合 ${out}：吊棒が踏面に近すぎる（${(aboveTread * 1000).toFixed(0)} mm）`);
    // 頭は、外板の内。
    inside(pose.crosshead[0] + crosshead.length / 2, railY - crosshead.height / 2, `出具合 ${out}：頭`);
    // しまった板の踏面と、固定の部品（レールの外の端・案内の外の端）の間。踏面の線から内へ測る。
    const behindTread = (x, y) => -(x - pose.tip[0]) * sin + (y - pose.tip[1]) * cos;
    assert.ok(behindTread(railOuterX, railY - railHalf) >= clearance, `出具合 ${out}：板がレールの外の端に当たる`);
    assert.ok(behindTread(guideOuterX, linkage.pivotY - guide.height / 2) >= clearance, `出具合 ${out}：板が踏段受梁案内に当たる`);
  }
});

test("ステップの機構は、車輪・台車と重ならない", () => {
  // ほかのテストが編成を線路の上へ置いている（車体と台車が別々に回る）ので、置く前の編成で測る。
  const fresh = createTrain(1);
  const freshSteps = collectDoorSteps(fresh);
  const running = [];
  fresh.traverse((object) => {
    if (object.isMesh && (object.userData.rollSign || /ts302|ts501/.test(`${object.name} ${object.parent?.name ?? ""}`))) running.push(object);
  });
  assert.ok(running.length > 0);
  const fixed = [];
  fresh.traverse((object) => { if (object.userData.fittingClass === "door-step-mechanism" || object.userData.fittingClass === "door-step-bay") fixed.push(object); });
  assert.equal(fixed.length, freshSteps.length * 2, "固定の部品（機構と内張り）が、ステップごとに無い");
  for (const openSide of [-1, 1]) {
    for (const t of [0, 0.5, 1]) {
      poseDoorSteps(freshSteps, t, openSide);
      fresh.updateMatrixWorld(true);
      const boxes = [
        ...fixed.map((object) => [object.userData.fittingClass, new THREE.Box3().setFromObject(object, true)]),
        ...freshSteps.flatMap((step) => [step.board, step.beams, step.crossheads, step.hangers].map((part) => [part.name, new THREE.Box3().setFromObject(part, true)])),
      ];
      for (const wheel of running) {
        const wheelBox = new THREE.Box3().setFromObject(wheel, true);
        for (const [name, box] of boxes) assert.ok(!box.intersectsBox(wheelBox), `${name} が ${wheel.name || "車輪"} と重なる`);
      }
    }
  }
});

test("ステップは、切り替えから少し間を置いて一気に動き、終わりの1割をゆっくり収まる（日立評論 1951-10 の戸閉機械の曲線の形。出るときも、しまうときも）", () => {
  const dt = SIM_STEP_S;
  for (const command of ["open", "closed"]) {
    // 出るとき：0 → 1。しまうとき：戸は閉まっていて、ステップだけ 1 → 0。
    const doors = { ...createDoorState(), command, stepFraction: command === "open" ? 0 : 1 };
    const progress = () => (command === "open" ? doors.stepFraction : 1 - doors.stepFraction);
    let elapsed = 0;
    let startedAt = null;
    let at90 = null;
    let previous = 0;
    while (progress() < 1 && elapsed < 5) {
      stepDoors(doors, dt);
      elapsed += dt;
      if (startedAt === null && progress() > 0) startedAt = elapsed;
      if (startedAt === null) assert.ok(elapsed <= DOOR_STEP_START_LAG_S + dt, "間を過ぎても動き出さない");
      else assert.ok(progress() > previous, "動き出したステップが止まる・戻る");
      previous = progress();
      if (at90 === null && progress() >= 0.9) at90 = elapsed;
      if (command === "open" && progress() < 1) assert.equal(doors.openFraction, 0, "ステップが出切る前に戸が動いた");
    }
    assert.ok(startedAt > DOOR_STEP_START_LAG_S - 1e-9, `切り替えから ${startedAt.toFixed(3)} s で動き出した（間は ${DOOR_STEP_START_LAG_S} s）`);
    assert.ok(Math.abs(elapsed - DOOR_STEP_TRAVEL_S) <= DOOR_STEP_TRAVEL_S * 0.05 + dt, `行き着くまで ${elapsed.toFixed(3)} s（決めた時間は ${DOOR_STEP_TRAVEL_S} s）`);
    // 記事の 3.0 s の記録：動いている約 2.7 s のうち、クッションの後（行程の約1割）に約 1 s。
    const movingS = elapsed - DOOR_STEP_START_LAG_S;
    assert.ok(elapsed - at90 >= movingS * 0.3, `終わりの1割が ${(elapsed - at90).toFixed(3)} s（動いている時間 ${movingS.toFixed(3)} s）。ゆっくりになっていない`);
    assert.ok(elapsed - at90 <= movingS * 0.5, "終わりの1割が長すぎて、一気に動く所が無い");
    assert.equal(doors.stepLagS, 0, "行き着いたのに、間の時計が残っている");
  }
});

test("戸板は、切り替えから少し間を置いて動き出し、約 1.8 s でクッションに入り、終わりの1割をゆっくり進む（日立評論 1951-10 の 3.0 s の記録の形。開くときも、閉まるときも）", () => {
  const dt = SIM_STEP_S;
  for (const command of ["open", "closed"]) {
    // 開くとき：ステップを使わない停留場で 0 → 1。閉まるとき：1 → 0（ステップは出たまま待つ）。
    const doors = { ...createDoorState(), command, openFraction: command === "open" ? 0 : 1, stepFraction: command === "open" ? 0 : 1 };
    const progress = () => (command === "open" ? doors.openFraction : 1 - doors.openFraction);
    let elapsed = 0;
    let startedAt = null;
    let at90 = null;
    let previous = 0;
    while (progress() < 1 && elapsed < 8) {
      stepDoors(doors, dt, false);
      elapsed += dt;
      if (startedAt === null && progress() > 0) startedAt = elapsed;
      if (startedAt === null) assert.ok(elapsed <= DOOR_START_LAG_S + dt, "間を過ぎても動き出さない");
      else assert.ok(progress() > previous, "動き出した戸が止まる・戻る");
      previous = progress();
      if (at90 === null && progress() >= 0.9) at90 = elapsed;
      if (command === "closed" && progress() < 1) assert.equal(doors.stepFraction, 1, "戸が閉まり切る前にステップが動いた");
    }
    assert.ok(startedAt > DOOR_START_LAG_S - 1e-9, `切り替えから ${startedAt.toFixed(3)} s で動き出した（間は ${DOOR_START_LAG_S} s）`);
    assert.ok(Math.abs(elapsed - DOOR_TRAVEL_S) <= DOOR_TRAVEL_S * 0.03 + dt, `行き着くまで ${elapsed.toFixed(3)} s（決めた時間は ${DOOR_TRAVEL_S} s）`);
    // 記事の 3.0 s の記録：弁を切り替えてから 1.8〜2.1 s でクッションに入り（行程の約9割）、残りに約 1 s。
    assert.ok(at90 >= 1.7 && at90 <= 2.1, `行程の9割に届くのが ${at90.toFixed(2)} s（記録は 1.8〜2.1 s）`);
    assert.equal(doors.doorLagS, 0, "行き着いたのに、間の時計が残っている");
  }
});

test("戸板は、途中で向きを替えると、間を置かずにその位置から戻る", () => {
  const dt = SIM_STEP_S;
  const doors = { ...createDoorState(), command: "open" };
  while (doors.openFraction < 0.5) stepDoors(doors, dt, false);
  doors.command = "closed";
  const before = doors.openFraction;
  stepDoors(doors, dt, false);
  assert.ok(doors.openFraction < before, "向きを替えた最初の刻みで戻り始めない");
  assert.equal(doors.doorLagS, 0);
});

test("ステップは、途中で向きを替えると、間を置かずにその位置から戻る。端で待つ間に取り消すと、時計は戻る", () => {
  const dt = SIM_STEP_S;
  const doors = { ...createDoorState(), command: "open" };
  // 間の途中で取り消す。
  stepDoors(doors, dt * 3);
  assert.equal(doors.stepFraction, 0);
  assert.ok(doors.stepLagS > 0);
  doors.command = "closed";
  stepDoors(doors, dt);
  assert.equal(doors.stepLagS, 0, "取り消したのに、間の時計が進んだまま");
  // 出る途中で閉めに替える。
  doors.command = "open";
  while (doors.stepFraction < 0.5) stepDoors(doors, dt);
  doors.command = "closed";
  const before = doors.stepFraction;
  stepDoors(doors, dt);
  assert.ok(doors.stepFraction < before, "向きを替えた step で戻り始めない");
  assert.ok(before - doors.stepFraction < 0.2, "向きを替えた所で飛ぶ");
});

test("渋谷の乗り場ではステップを出さずに戸だけを開け、路面の停留場では出す（2026-12-19 作者）", () => {
  const shibuya = STOPS.find((candidate) => candidate.id === "shibuya");
  assert.ok(shibuya, "渋谷の停留場が無い");
  assert.equal(stepsUsedAt(shibuya.distance), false);
  assert.equal(stepsUsedAt(shibuya.distance + STOP_WINDOW_M - 1), false, "渋谷の停止の窓の中で、ステップを出す");
  for (const other of STOPS.filter((candidate) => candidate.id !== "shibuya")) assert.equal(stepsUsedAt(other.distance), true, `${other.name} でステップを出さない`);
  // 運転の step で：渋谷で開けると、ステップは 0 のまま戸が開き切る。閉めると、すぐ発車できる。
  const stepper = createSimulationStepper();
  const sim = simAtStop({ distance: shibuya.distance - TRAIN_START_OFFSET < 0 ? 0 : shibuya.distance - TRAIN_START_OFFSET });
  const traction = createTractionState();
  const idle = { notch: 0, brakeCommand: 0 };
  sim.doors.command = "open";
  run(stepper, sim, traction, idle, DOOR_TRAVEL_S + 0.2);
  assert.equal(sim.doors.stepFraction, 0, "渋谷でステップが出た");
  assert.equal(sim.doors.openFraction, 1, "渋谷で、ステップを待たずに戸が開き切っていない");
  sim.doors.command = "closed";
  run(stepper, sim, traction, idle, DOOR_TRAVEL_S + 0.2);
  assert.ok(doorsClosed(sim.doors));
});

test("扉の音の合図：開ける時はステップ→戸、閉める時は戸→ステップの順に、弁が1回ずつ切り替わり、1回ずつ行き着く", () => {
  const doors = createDoorState();
  const events = [];
  const run = (seconds) => {
    for (let i = 0; i < seconds / 0.02; i += 1) {
      const before = { ...doors };
      stepDoors(doors, 0.02);
      const valves = doorValveSwitches(before, doors);
      const arrived = doorArrivals(before, doors);
      // 行き着いた同じ frame で、次の弁が切り替わる。
      for (const part of ["step", "leaf"]) if (arrived[part]) events.push(`stop ${part}`);
      for (const part of ["step", "leaf"]) if (valves[part]) events.push(`valve ${part}`);
    }
  };
  run(1);
  assert.deepEqual(events, []);
  doors.command = "open";
  run(6);
  assert.deepEqual(events, ["valve step", "stop step", "valve leaf", "stop leaf"]);
  assert.equal(doorPhase(doors), "open");
  events.length = 0;
  doors.command = "closed";
  run(6);
  assert.deepEqual(events, ["valve leaf", "stop leaf", "valve step", "stop step"]);
});

test("扉の音の合図：動いている途中で向きを替えると、その場で弁が切り替わる", () => {
  const doors = createDoorState();
  doors.command = "open";
  for (let i = 0; i < 100; i += 1) stepDoors(doors, 0.02);
  assert.ok(doors.openFraction > 0 && doors.openFraction < 1);
  const before = { ...doors };
  doors.command = "closed";
  stepDoors(doors, 0.02);
  assert.deepEqual(doorValveSwitches(before, doors), { leaf: true, step: false });
});

test("戸板の速さ：動き出すまでの間と行き着いたあとは 0、行き着く手前は絞られて遅い", () => {
  const doors = createDoorState();
  assert.equal(doorLeafSpeed(doors), 0);
  doors.command = "open";
  const speeds = [];
  for (let i = 0; i < 6 / 0.02; i += 1) {
    stepDoors(doors, 0.02);
    speeds.push(doorLeafSpeed(doors));
  }
  assert.equal(speeds[0], 0);
  assert.equal(Math.max(...speeds), 1);
  const lastMoving = speeds.findLastIndex((speed) => speed > 0);
  assert.ok(speeds[lastMoving] < 0.2, `${speeds[lastMoving]}`);
  assert.equal(speeds.at(-1), 0);
});

test("扉の当たる音：一気に閉めた姿へ戻したとき（ワープなど）は鳴らさない", () => {
  const doors = createDoorState();
  doors.command = "open";
  for (let i = 0; i < 100; i += 1) stepDoors(doors, 0.02);
  const before = { ...doors };
  assert.ok(before.openFraction > 0 && before.openFraction < 0.9);
  shutDoorsAtOnce(doors);
  assert.deepEqual(doorArrivals(before, doors), { leaf: false, step: false });
  assert.equal(doorLeafSpeed(doors), 0);
});
