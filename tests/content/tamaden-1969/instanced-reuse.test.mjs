import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { replaceReusingInstanced } from "../../../content/tamaden-1969/runtime/instancedReuse.ts";

const material = new THREE.MeshStandardMaterial();
function instanced(name, count, offset = 0) {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  geometry.setAttribute("instanceDetailPhase", new THREE.InstancedBufferAttribute(new Float32Array(count * 3).fill(offset), 3));
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = name;
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < count; i += 1) mesh.setMatrixAt(i, matrix.makeTranslation(offset + i, 0, 0));
  return mesh;
}

test("同じ名前の InstancedMesh は器ごと使い回し、中身と数だけ写す", () => {
  const group = new THREE.Group();
  assert.equal(replaceReusingInstanced(group, [instanced("a-body", 10)]), 1);
  const first = group.children[0];
  // 少なくなっても同じ器（WebGPU でノードを組み直さない）。
  assert.equal(replaceReusingInstanced(group, [instanced("a-body", 6, 100)]), 0);
  assert.equal(group.children.length, 1);
  assert.equal(group.children[0], first);
  assert.equal(first.count, 6);
  const m = new THREE.Matrix4();
  first.getMatrixAt(2, m);
  assert.equal(new THREE.Vector3().setFromMatrixPosition(m).x, 102);
  assert.equal(first.geometry.getAttribute("instanceDetailPhase").array[0], 100);
});

test("初めから2倍の器を取り、足りなければ2倍で作り直す。次からはそれに収まる", () => {
  const group = new THREE.Group();
  replaceReusingInstanced(group, [instanced("a-body", 4)]);
  assert.equal(group.children[0].instanceMatrix.count, 8);
  assert.equal(replaceReusingInstanced(group, [instanced("a-body", 8)]), 0);
  assert.equal(replaceReusingInstanced(group, [instanced("a-body", 10)]), 1);
  const grown = group.children[0];
  assert.equal(grown.count, 10);
  assert.equal(grown.instanceMatrix.count, 20);
  assert.equal(grown.geometry.getAttribute("instanceDetailPhase").count, 20);
  assert.equal(replaceReusingInstanced(group, [instanced("a-body", 19)]), 0);
  assert.equal(group.children[0], grown);
});

test("1棟に何個も使う部品は、棟の数の最小にその個数を掛けた器を取る", () => {
  const group = new THREE.Group();
  const panels = instanced("a-roof-panels", 3);
  panels.userData.partsPerBuilding = 3;
  replaceReusingInstanced(group, [instanced("a-body", 1), panels], 10);
  assert.deepEqual(group.children.map((c) => c.instanceMatrix.count), [10, 30]);
  // 窓に入る棟が最大の10棟になっても、作り直さない。
  assert.equal(replaceReusingInstanced(group, [instanced("a-body", 10), instanced("a-roof-panels", 30)], 10), 0);
});

test("当たらなかった古い物は外し、新しい名前は足す", () => {
  const group = new THREE.Group();
  replaceReusingInstanced(group, [instanced("a-body", 3), instanced("b-roof", 3)]);
  replaceReusingInstanced(group, [instanced("a-body", 3), instanced("c-eaves", 2)]);
  assert.deepEqual(group.children.map((c) => c.name).sort(), ["a-body", "c-eaves"]);
});
