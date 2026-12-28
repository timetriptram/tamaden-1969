// 自分の乗る編成のまとめ（ownTrainMerge.ts）を、組み立てた実際の編成で動かす。
//
// 確かめたいのは：描く形（三角形・位置・材質・影・印）が変わらないこと、動く物・書き換える物が
// まとめた写しに焼き込まれないこと、車軸の左右がこれまでどおり一緒に回ること。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
const { createTrain } = await loadRuntime("deha200Body.ts");
const { DEHA200_MATERIAL_CONTRACT } = await loadRuntime("deha200Materials.ts");
const { mergeStaticVehicleParts } = await loadRuntime("vehicleRenderMerge.ts");
const { bodyMountedShadowParts } = await loadRuntime("vehicleShadowPass.ts");
const { createCabViewGlass } = await loadRuntime("cabView.ts");
const { mergeOwnTrain, materialContentKey } = await loadRuntime("ownTrainMerge.ts");

const train = createTrain(1);
const bodies = [train.userData.frontCar, train.userData.rearCar];
bodyMountedShadowParts(train).forEach((mesh) => { mesh.userData.shadowFullDetail = true; });
const glassIds = new Set(Object.values(DEHA200_MATERIAL_CONTRACT).filter((c) => c.alphaMode === "transmission").map((c) => c.id));
mergeStaticVehicleParts(bodies, { keepSeparate: (mesh) => glassIds.has(mesh.material.name) });

const drawn = () => {
  const meshes = [];
  train.traverseVisible((object) => { if (object.isMesh && object.layers.isEnabled(0)) meshes.push(object); });
  return meshes;
};
const triangleCount = (geometry) => (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
/** 材質・影の扱いごとの、三角形の数・面積・重心のモーメント。形が動いたり消えたりすれば変わる。 */
const shapeByLook = () => {
  train.updateMatrixWorld(true);
  const looks = new Map();
  const p = [0, 1, 2].map(() => new THREE.Vector3());
  for (const mesh of drawn()) {
    const inShadowMap = mesh.userData.shadowFullDetail ? "proxy" : mesh.castShadow;
    const key = [materialContentKey(mesh.material), inShadowMap, mesh.receiveShadow, mesh.renderOrder].join("|");
    const sum = looks.get(key) ?? { triangles: 0, area: 0, moment: new THREE.Vector3(), facing: new THREE.Vector3() };
    const { index, attributes: { position } } = mesh.geometry;
    const instances = mesh.isInstancedMesh ? mesh.count : 1;
    for (let t = 0; t < triangleCount(mesh.geometry); t += 1) {
      p.forEach((v, k) => v.fromBufferAttribute(position, index ? index.getX(t * 3 + k) : t * 3 + k).applyMatrix4(mesh.matrixWorld));
      const cross = p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0]));
      if (mesh.matrixWorld.determinant() < 0) cross.negate();
      const area = cross.length() / 2;
      sum.triangles += instances;
      sum.area += area;
      sum.moment.addScaledVector(p[0].clone().add(p[1]).add(p[2]), area / 3);
      sum.facing.addScaledVector(cross, Math.abs(p[0].x) + Math.abs(p[0].z) * 0.1);
    }
    looks.set(key, sum);
  }
  return looks;
};

const partsBefore = drawn();
const shapeBefore = shapeByLook();
const materialsBefore = new Map(partsBefore.map((mesh) => [mesh, mesh.material]));
const result = mergeOwnTrain(bodies, train.userData.wheels);
const partsAfter = drawn();
const absorbed = partsBefore.filter((mesh) => !partsAfter.includes(mesh));

if (process.env.LIST_OWN_TRAIN_MERGE) {
  console.log(partsBefore.length, "->", partsAfter.length, "(", result.before, "->", result.after, ")");
  result.merged.forEach((mesh) => console.log(mesh.name, mesh.material.name || mesh.material.color.getHexString(), triangleCount(mesh.geometry), mesh.userData.mergedPartCount, [...new Set(mesh.userData.mergedNames)].join(", ")));
}

test("描く部品は減り、材質・影の扱いごとの形は変わらない", () => {
  assert.ok(partsAfter.length < partsBefore.length);
  assert.equal(partsBefore.length - partsAfter.length, result.before - result.after);
  const shapeAfter = shapeByLook();
  assert.deepEqual([...shapeAfter.keys()].sort(), [...shapeBefore.keys()].sort());
  for (const [look, before] of shapeBefore) {
    const after = shapeAfter.get(look);
    assert.equal(after.triangles, before.triangles, look);
    assert.ok(Math.abs(after.area - before.area) < 1e-3 * Math.max(1, before.area), look);
    assert.ok(after.moment.distanceTo(before.moment) < 1e-3 * Math.max(1, before.area), look);
    assert.ok(after.facing.distanceTo(before.facing) < 1e-3 * Math.max(1, before.area), look);
  }
});

test("動く物・書き換える物・車内の部品は、まとめた写しに入らない", () => {
  const cab = train.userData.cabControls;
  const moving = [cab.front.master, cab.front.brake, cab.rear.master, cab.rear.brake, train.userData.cabGauges.object,
    train.userData.bellowsSleeve, ...train.userData.bellowsRibs];
  train.traverse((object) => { if (object.userData.doorLeaf || object.userData.doorStep) moving.push(object); });
  assert.ok(moving.length > 7);
  for (const root of moving) root.traverse((object) => assert.ok(!absorbed.includes(object), object.name));
  for (const mesh of absorbed) {
    assert.notEqual(mesh.userData.partClass, "vehicle-interior", mesh.name);
    assert.notEqual(mesh.userData.partClass, "side-marking", mesh.name);
    assert.ok(!materialsBefore.get(mesh).userData.fleetNumberPanel, mesh.name);
  }
});

test("材質の実体を後から書き換える一覧にある材質は、一覧に無い材質とまとめない", () => {
  const listed = new Set(train.userData.interiorSkyMaterials);
  for (const mesh of result.merged) {
    for (const part of absorbed.filter((candidate) => candidate.userData.renderMergedInto === mesh.name)) {
      assert.equal(listed.has(materialsBefore.get(part)), listed.has(mesh.material), `${mesh.name}: ${part.name}`);
    }
  }
});

test("側窓のガラスは、左右の側を混ぜない", () => {
  const panes = result.merged.filter((mesh) => mesh.material.name === DEHA200_MATERIAL_CONTRACT.sideGlass.id);
  assert.equal(panes.length, 4);
  for (const { geometry: { boundingBox } } of panes) assert.ok(boundingBox.min.x > 0 || boundingBox.max.x < 0);
});

test("客窓のガラスは、ふだんはまとめた写し、車体検査では元の1枚ずつを描く", () => {
  const groups = result.merged.filter((mesh) => mesh.userData.glassPanes);
  const panes = groups.flatMap((mesh) => mesh.userData.glassPanes);
  assert.equal(panes.length, 44);
  const { show } = createCabViewGlass([train]);
  for (const alpha of [true, false, true]) {
    show(alpha);
    const visible = new Set(drawn());
    for (const mesh of groups) assert.equal(visible.has(mesh), alpha);
    for (const pane of panes) assert.equal(visible.has(pane), !alpha);
    for (const mesh of [...groups, ...panes]) assert.equal(mesh.material.transmission > 0, !alpha);
  }
});

test("まとめて使わなくなった部品を外しても、描く物・車体検査の客窓・車輪は変わらない", () => {
  const { show } = createCabViewGlass([train]);
  const looksAt = () => [true, false].map((alpha) => { show(alpha); return drawn(); });
  const before = looksAt();
  assert.ok(result.unusedSources.length > 0);
  const parents = result.unusedSources.map((part) => part.parent);
  result.unusedSources.forEach((part) => part.removeFromParent());
  assert.deepEqual(looksAt().map((meshes) => new Set(meshes)), before.map((meshes) => new Set(meshes)));
  result.unusedSources.forEach((part, i) => parents[i]?.add(part));
  show(true);
});

test("車軸の左右は、まとめる前と同じ所で同じ向きに回る", () => {
  const { wheels } = train.userData;
  const point = new THREE.Vector3();
  const rims = (meshes) => {
    train.updateMatrixWorld(true);
    return meshes.map((mesh) => {
      const { position } = mesh.geometry.attributes;
      const rows = [];
      for (let i = 0; i < position.count; i += 97) rows.push(point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).toArray());
      return rows;
    });
  };
  // 元の車輪も一緒に回るので、写しの中の同じ頂点と比べる。
  wheels.forEach((wheel) => wheel.rotateY(-(wheel.userData.rollSign ?? 1) * 0.7));
  const merged = result.merged.filter((mesh) => /^axle-\d-wheels$/.test(mesh.name));
  assert.equal(merged.length, 5);
  for (const mesh of merged) {
    const pair = wheels.filter((wheel) => wheel.userData.renderMergedInto === mesh.name);
    assert.equal(pair.length, 2);
    const { position } = mesh.geometry.attributes;
    let offset = 0;
    for (const wheel of pair) {
      const source = rims([wheel])[0];
      source.forEach((expected, row) => {
        point.fromBufferAttribute(position, offset + row * 97).applyMatrix4(mesh.matrixWorld);
        assert.ok(point.distanceTo(new THREE.Vector3(...expected)) < 1e-5);
      });
      offset += wheel.geometry.attributes.position.count;
    }
  }
});
