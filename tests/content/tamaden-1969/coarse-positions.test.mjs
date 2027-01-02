import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { coarsenPositions, positionGridOf } from "../../../content/tamaden-1969/runtime/coarsePositions.ts";
import { keepArrays, positionGradeOf, releasesArrays } from "../../../content/tamaden-1969/runtime/gpuOnlyGeometry.ts";

/** シェーダがするのと同じ計算で、元の位置へ戻す。 */
const restored = (geometry, i) => {
  const { scale, offset } = positionGridOf(geometry);
  return new THREE.Vector3().fromBufferAttribute(geometry.attributes.position, i).multiply(scale).add(offset);
};
const at = (x, y, z, size) => new THREE.BoxGeometry(size, 12, size, 5, 3, 5).translate(x, y, z);

test("街の位置は、横 2 mm・高さ 0.5 mm より外れない", () => {
  for (const [x, y, z, size] of [[812.37, 21.4, -1530.11, 249], [3.21, 0.4, 7.77, 6]]) {
    const before = at(x, y, z, size);
    const after = before.clone();
    coarsenPositions(after);
    assert.ok(after.attributes.position.array instanceof Int16Array && after.attributes.normal.array instanceof Int8Array);
    const source = new THREE.Vector3();
    for (let i = 0; i < before.attributes.position.count; i += 1) {
      const error = restored(after, i).sub(source.fromBufferAttribute(before.attributes.position, i));
      assert.ok(Math.max(Math.abs(error.x), Math.abs(error.z)) < 1 / 512 + 2e-4 && Math.abs(error.y) < 1 / 2048 + 1e-4, error.toArray().join());
    }
    // 視野の外の判定に使う囲みは、元の大きさのまま。
    before.computeBoundingSphere();
    assert.ok(Math.abs(after.boundingSphere.radius - before.boundingSphere.radius) < 1e-6);
  }
});

test("電車の位置は、車体の長さの形でも 0.13 mm より外れず、向きは粗くしない", () => {
  const before = new THREE.CapsuleGeometry(1.2, 11.5, 12, 40).rotateX(Math.PI / 2).translate(0, 1.9, 7.1);
  const after = before.clone();
  coarsenPositions(after, "train");
  assert.ok(after.attributes.position.array instanceof Int16Array && after.attributes.normal.array instanceof Float32Array);
  const source = new THREE.Vector3();
  for (let i = 0; i < before.attributes.position.count; i += 1) assert.ok(restored(after, i).distanceTo(source.fromBufferAttribute(before.attributes.position, i)) < 0.00013 * Math.sqrt(3));
});

test("隣り合う形が分け合う頂点は、どちらの形でも同じ所へ丸まる", () => {
  const shared = [1201.1234, 19.8765, -88.4321];
  const shapes = [[0, 0, 0, 150, 9, 140], [0, 0, 0, -170, -11, -150]].map(([, , , dx, dy, dz]) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute([...shared, shared[0] + dx, shared[1] + dy, shared[2] + dz, shared[0] + dx, shared[1], shared[2]], 3));
    coarsenPositions(geometry);
    return restored(geometry, 0);
  });
  assert.ok(shapes[0].distanceTo(shapes[1]) < 2e-4);
});

test("広すぎる形は替えず、位置を分け合う形には同じ目盛りが付く", () => {
  const wide = at(0, 0, 0, 900);
  coarsenPositions(wide);
  assert.ok(wide.attributes.position.array instanceof Float32Array && !positionGridOf(wide));
  const first = at(5, 5, 5, 20);
  const second = new THREE.BufferGeometry().setAttribute("position", first.attributes.position);
  coarsenPositions(first);
  coarsenPositions(second);
  assert.equal(positionGridOf(second), positionGridOf(first));
  assert.ok(second.boundingSphere.radius >= first.boundingSphere.radius - 1e-6);
});

test("写した形の片方だけを粗くしても、もう片方は元のまま。粗くしたあとの写しは同じ目盛りで読む", () => {
  const original = at(5, 5, 5, 20);
  const copy = original.clone();
  coarsenPositions(original);
  assert.equal(positionGridOf(copy), undefined);
  assert.equal(positionGridOf(original.clone()), positionGridOf(original));
  coarsenPositions(copy);
  assert.ok(copy.attributes.position.array instanceof Int16Array && positionGridOf(copy));
});

test("街と電車で目盛りを分ける。並べる物と、あとで位置を読む形は替えない", () => {
  const town = new THREE.Group();
  const train = new THREE.Group();
  releasesArrays(town, (name) => (name === "road" ? ["position"] : []), "town");
  releasesArrays(train, undefined, "train");
  const mesh = (parent, name = "") => {
    const made = new THREE.Mesh(new THREE.BoxGeometry());
    made.name = name;
    parent.add(made);
    return made;
  };
  assert.equal(positionGradeOf(mesh(town), "light"), "town");
  assert.equal(positionGradeOf(mesh(train), "light"), "train");
  // ほかの画質では、街も電車も元の細かさのまま。
  for (const kind of ["phone", "tablet", "pc"]) for (const root of [town, train]) assert.equal(positionGradeOf(mesh(root), kind), null);
  assert.equal(positionGradeOf(mesh(town, "road"), "light"), null);
  const read = mesh(town);
  keepArrays(read.geometry, ["position", "index"]);
  assert.equal(positionGradeOf(read, "light"), null);
  const many = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 2);
  town.add(many);
  assert.equal(positionGradeOf(many, "light"), null);
});
