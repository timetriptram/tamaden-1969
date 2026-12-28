// 運転席から見る物（cabView.ts）を、組み立てた実際の編成で動かす。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

const { createCanvas } = installFakeDom();
const { createTrain } = await loadRuntime("deha200Body.ts");
const { createCabSightlineAudit, createCabViewGlass } = await loadRuntime("cabView.ts");
const { DEHA200_MATERIAL_CONTRACT } = await loadRuntime("deha200Materials.ts");

const train = createTrain(1);
const frontCar = train.userData.frontCar;
const rearCar = train.userData.rearCar;
const frontGlassContract = train.userData.frontGlassContract;

/** 空き時間の呼び出しを手で回す。deadline は1歩ぶんだけ時間を残す。 */
function manualIdle() {
  const queue = [];
  window.requestIdleCallback = (callback) => { queue.push(callback); return queue.length; };
  window.cancelIdleCallback = () => {};
  return {
    runOne() {
      const callback = queue.shift();
      callback?.({ didTimeout: false, timeRemaining: () => 0 });
      return Boolean(callback);
    },
    get waiting() { return queue.length; },
  };
}

/** 交差判定を何回投げたかを数える。 */
function countRaycasts() {
  const original = THREE.Raycaster.prototype.intersectObject;
  let count = 0;
  THREE.Raycaster.prototype.intersectObject = function (...args) {
    count += 1;
    return original.apply(this, args);
  };
  return { get count() { return count; }, restore() { THREE.Raycaster.prototype.intersectObject = original; } };
}

test("運転士の眼から前面ガラスまでの視線に、許した部品のほかは入らない（D-VEH-EYE）", () => {
  manualIdle();
  const audit = createCabSightlineAudit({ frontCar, rearCar, frontGlassContract, canvas: createCanvas() });
  for (const cabMirror of [1, -1]) {
    const state = audit.update(true, cabMirror);
    assert.equal(state.geometryClear, true, `cab ${cabMirror}: ${state.firstHit}`);
    assert.equal(state.opticalClear, true);
    assert.equal(state.clear, true);
    audit.update(false, cabMirror);
  }
  audit.dispose();
});

test("視界は cab ごとに1回だけ測り、運転席にいるあいだも戻ってきたときも測り直さない", () => {
  manualIdle();
  const canvas = createCanvas();
  const audit = createCabSightlineAudit({ frontCar, rearCar, frontGlassContract, canvas });
  const raycasts = countRaycasts();
  try {
    audit.update(true, 1);
    const firstMeasure = raycasts.count;
    assert.ok(firstMeasure > 0, "運転席へ入ったときに測っていない");
    assert.ok(Number(canvas.dataset.cabAuditMs) >= 0, "測った時間を canvas に書いていない");
    for (let frame = 0; frame < 5; frame += 1) audit.update(true, 1);
    audit.update(false, 1);
    audit.update(true, 1);
    assert.equal(raycasts.count, firstMeasure, "同じ cab を測り直している");
    // 反対の cab は別の答えなので、初めて入ったときに測る。
    audit.update(true, -1);
    assert.ok(raycasts.count > firstMeasure);
  } finally {
    raycasts.restore();
    audit.dispose();
  }
});

test("運転席から離れると判定を持ち越さない", () => {
  manualIdle();
  const audit = createCabSightlineAudit({ frontCar, rearCar, frontGlassContract, canvas: createCanvas() });
  const cabState = { ...audit.update(true, 1) };
  assert.notEqual(cabState.firstHit, "none", "運転席では最初に当たった部品の名前を出す");
  const away = audit.update(false, 1);
  assert.deepEqual({ ...away }, { clear: true, geometryClear: true, opticalClear: true, firstHit: "none" });
  audit.dispose();
});

test("空き時間には部品1つずつ測り、両 cab を測り終えたら運転席へ入っても測らない", () => {
  const idle = manualIdle();
  const audit = createCabSightlineAudit({ frontCar, rearCar, frontGlassContract, canvas: createCanvas() });
  const raycasts = countRaycasts();
  try {
    let calls = 0;
    while (idle.waiting > 0) {
      const before = raycasts.count;
      idle.runOne();
      calls += 1;
      // 1回の空き時間で投げるのは部品1つぶんだけ（時間が残っていなくても1歩は進む）。
      assert.ok(raycasts.count - before <= 1, `空き時間の1回で ${raycasts.count - before} 回当てた`);
      assert.ok(calls < 1_000_000, "空き時間の測定が終わらない");
    }
    assert.ok(calls > audit.sampleCount * 2, "部品ごとに分けていない");
    const measured = raycasts.count;
    audit.update(true, 1);
    audit.update(true, -1);
    assert.equal(raycasts.count, measured, "空き時間に測った答えを使っていない");
  } finally {
    raycasts.restore();
    audit.dispose();
  }
});

test("運転席でだけ、透過のガラスを契約の透過率から決めた半透明へ差し替える", () => {
  const otherTrain = train.clone();
  const glassMeshes = (root) => {
    const meshes = [];
    root.traverse((object) => {
      if (object instanceof THREE.Mesh && !Array.isArray(object.material)
        && DEHA200_MATERIAL_CONTRACT[Object.keys(DEHA200_MATERIAL_CONTRACT).find((key) => DEHA200_MATERIAL_CONTRACT[key].id === object.material.name)]?.alphaMode === "transmission") {
        meshes.push(object);
      }
    });
    return meshes;
  };
  const glass = [...glassMeshes(train), ...glassMeshes(otherTrain)];
  assert.ok(glass.length > 0, "透過の材質のガラスが見つからない");
  const original = new Map(glass.map((mesh) => [mesh, mesh.material]));
  const cabGlass = createCabViewGlass([train, otherTrain]);

  cabGlass.show(true);
  const substitutes = new Map();
  for (const mesh of glass) {
    const contract = Object.values(DEHA200_MATERIAL_CONTRACT).find((candidate) => candidate.id === original.get(mesh).name);
    const material = mesh.material;
    assert.notEqual(material, original.get(mesh), `${mesh.name} を差し替えていない`);
    assert.equal(material.transmission, 0, "代用の材質が透過のまま");
    assert.equal(material.transparent, true);
    assert.equal(material.opacity, 1 - contract.transmission);
    // 他列車は材質を共有しているので、代用も契約の材質1つにつき1つ。
    const shared = substitutes.get(original.get(mesh));
    if (shared) assert.equal(material, shared);
    else substitutes.set(original.get(mesh), material);
  }

  cabGlass.show(false);
  for (const mesh of glass) assert.equal(mesh.material, original.get(mesh), `${mesh.name} を契約の材質へ戻していない`);
});

test("前面窓の間の中央の柱は、運転士の眼・客室・仕切の脇のどこから見ても塞がっていて、柱の脇から外が見えない（2026-11-12）", async () => {
  const { D_VEH_EYE } = await loadRuntime("deha200Geometry.ts");
  frontCar.updateWorldMatrix(true, true);
  const parts = [];
  frontCar.traverse((object) => { if (object.visible && object.isMesh && !object.userData.renderMerged) parts.push(object); });
  const raycaster = new THREE.Raycaster();
  raycaster.layers.enableAll();
  const local = (x, y, z) => frontCar.localToWorld(new THREE.Vector3(x, y, z));
  const box = new THREE.Box3().setFromObject(frontCar);
  const front = frontCar.worldToLocal(box.min.clone()).z;
  // 柱の外板の点：車の前から後ろへ当てて、最初に当たる外板か外の窓枠（左右のガラスの縁の間、|x| ≤ 0.07 m）。
  const pillarPoints = [];
  for (const x of [-0.07, -0.06, -0.05, -0.04, -0.02, 0, 0.02, 0.04, 0.05, 0.06, 0.07]) {
    for (const y of [1.6, 1.9, 2.2]) {
      raycaster.set(local(x, y, front - 1), local(x, y, front).sub(local(x, y, front - 1)).normalize());
      raycaster.near = 0;
      raycaster.far = 3;
      const skin = raycaster.intersectObjects(parts, false).find((hit) => hit.object.name.startsWith("vehicle-body-1") || hit.object.userData.partClass === "front-window-frame");
      assert.ok(skin, `柱の外板 (${x}, ${y}) が見つからない`);
      pillarPoints.push(skin.point);
    }
  }
  // 運転士の眼、客室の中ほど、仕切の右の脇（右の窓の前）、左の側窓ぎわ（車の局所座標、眼は D-VEH-EYE）。
  const eyes = [[D_VEH_EYE.x, D_VEH_EYE.y, D_VEH_EYE.z], [0.2, 2.0, D_VEH_EYE.z + 1.95], [0.35, 1.9, D_VEH_EYE.z + 0.35], [-0.8, 1.8, D_VEH_EYE.z + 0.15]];
  for (const [ex, ey, ez] of eyes) {
    const eye = local(ex, ey, ez);
    for (const target of pillarPoints) {
      const direction = target.clone().sub(eye);
      raycaster.set(eye, direction.clone().normalize());
      raycaster.near = 0.04;
      raycaster.far = direction.length() + 0.003;
      // 柱の外板・外の窓枠まで（3 mm 先まで）に、ガラスでない面（窓枠・柱の覆い・内張り・壁の小口・外の窓枠の裏）
      // に当たる。何にも当たらなければ、柱の脇から外が見えている（裏を描かない面は当たらない）。
      const opaque = raycaster.intersectObjects(parts, false).find((hit) => hit.object.userData.partClass !== "front-glass" && !/glass/.test(hit.object.name));
      const at = frontCar.worldToLocal(target.clone()).toArray().map((v) => v.toFixed(3)).join(", ");
      assert.ok(opaque, `眼 (${ex}, ${ey}, ${ez}) から柱の外板 (${at}) まで、ガラスのほかに何も無い（柱の脇から外が見える）`);
    }
  }
});
