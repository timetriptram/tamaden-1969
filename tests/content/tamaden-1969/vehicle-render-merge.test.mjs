// 車両の動かない部品を描画のときだけまとめる（vehicleRenderMerge.ts）。
//
// 確かめたいのは：許可した部品だけがまとまること、元の部品が残って描かれなく
// なること、まとめても形（三角形・面の向き）が変わらないこと。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import {
  MERGED_RENDER_PART_CLASS,
  VEHICLE_SOURCE_LAYER,
  mergeStaticVehicleParts,
} from "../../../content/tamaden-1969/runtime/vehicleRenderMerge.ts";

const paint = new THREE.MeshStandardMaterial({ name: "paint" });
const steel = new THREE.MeshStandardMaterial({ name: "steel" });
const glass = new THREE.MeshPhysicalMaterial({ name: "deha200-side-glass" });

const part = (material, [x, y, z], partClass = "vehicle-part") => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.partClass = partClass;
  return mesh;
};
const triangles = (geometry) => (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;

test("許可した部品だけを材質ごとにまとめ、元の部品は描かない layer へ移す", () => {
  const body = new THREE.Group();
  body.name = "body";
  const painted = [part(paint, [0, 1, 0]), part(paint, [0, 1, 1]), part(paint, [0, 1, 2])];
  const steels = [part(steel, [1, 0, 0]), part(steel, [1, 0, 1])];
  const lone = part(new THREE.MeshStandardMaterial(), [2, 0, 0]);
  const panes = [part(glass, [0, 2, 0]), part(glass, [0, 2, 1])];
  const interior = [part(paint, [0, 0, 0], "vehicle-interior"), part(paint, [0, 0, 1], "vehicle-interior")];
  const withChild = part(paint, [0, 1, 3]);
  withChild.add(part(paint, [0, 0.3, 0]));
  body.add(...painted, ...steels, lone, ...panes, ...interior, withChild);

  const { merged, sources } = mergeStaticVehicleParts([body], {
    keepSeparate: (mesh) => mesh.material.name === "deha200-side-glass",
  });

  assert.equal(merged.length, 2);
  assert.deepEqual(merged.map((mesh) => mesh.userData.mergedPartCount).sort(), [2, 3]);
  assert.ok(merged.every((mesh) => mesh.userData.partClass === MERGED_RENDER_PART_CLASS && mesh.parent === body));
  assert.equal(sources.length, 5);
  for (const source of [...painted, ...steels]) {
    assert.ok(!source.layers.isEnabled(0), "まとめた元は描かない");
    assert.ok(source.layers.isEnabled(VEHICLE_SOURCE_LAYER), "元の部品は残る");
    assert.equal(source.parent, body);
  }
  // 1つだけの束、別扱いのガラス、許可していない partClass、子を持つ部品は触らない。
  for (const untouched of [lone, ...panes, ...interior, withChild]) assert.ok(untouched.layers.isEnabled(0));
  const paintMerged = merged.find((mesh) => mesh.material === paint);
  assert.equal(triangles(paintMerged.geometry), painted.reduce((sum, mesh) => sum + triangles(mesh.geometry), 0));
});

test("影の扱いが違う部品は同じ束にしない", () => {
  const body = new THREE.Group();
  const casting = [part(paint, [0, 0, 0]), part(paint, [0, 0, 1])];
  const swapped = [part(paint, [0, 1, 0]), part(paint, [0, 1, 1])];
  swapped.forEach((mesh) => { mesh.userData.shadowFullDetail = true; });
  body.add(...casting, ...swapped);
  const { merged } = mergeStaticVehicleParts([body]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged.map((mesh) => Boolean(mesh.userData.shadowFullDetail)).sort(), [false, true]);
});

test("位置・回転を焼き込んでも形は同じ場所にある", () => {
  const body = new THREE.Group();
  const a = part(paint, [0.5, 1.2, -3]);
  a.rotation.set(0.3, 1.1, -0.4);
  const b = part(paint, [-0.5, 1.2, 3]);
  body.add(a, b);
  const before = new THREE.Box3().setFromObject(a, true).union(new THREE.Box3().setFromObject(b, true));
  const { merged } = mergeStaticVehicleParts([body]);
  const after = merged[0].geometry.boundingBox;
  assert.ok(after.min.distanceTo(before.min) < 1e-6 && after.max.distanceTo(before.max) < 1e-6);
});

test("裏返しの行列の部品は面の向きを戻す（表がそのまま表に見える）", () => {
  const body = new THREE.Group();
  const mirrored = part(paint, [0, 0, 0]);
  mirrored.scale.set(-1, 1, 1);
  const other = part(paint, [3, 0, 0]);
  body.add(mirrored, other);
  const { merged } = mergeStaticVehicleParts([body]);
  const geometry = merged[0].geometry;
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  const index = geometry.index.array;
  // 全三角形で、巻き順から出る法線と頂点の法線が同じ向き。
  const p = [0, 1, 2].map(() => new THREE.Vector3());
  for (let t = 0; t < index.length; t += 3) {
    p.forEach((v, k) => v.fromBufferAttribute(position, index[t + k]));
    const winding = new THREE.Vector3().subVectors(p[1], p[0]).cross(new THREE.Vector3().subVectors(p[2], p[0]));
    const n = new THREE.Vector3().fromBufferAttribute(normal, index[t]);
    assert.ok(winding.dot(n) > 0, `triangle ${t / 3}`);
  }
});
