// 動かない地物の部品を、見え方を変えずにまとめる（staticPartMerge.ts）。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { createPaints } from "../../../content/tamaden-1969/runtime/sharedPaint.ts";
import { mergeStaticParts } from "../../../content/tamaden-1969/runtime/staticPartMerge.ts";

/** 頂点に見える色（材質の色 × 頂点の色）と、色のほかの見え方。 */
const seen = (material, geometry, vertex) => {
  const colour = material.color.clone();
  const own = material.vertexColors ? geometry.getAttribute("color") : null;
  if (own) colour.multiply(new THREE.Color().fromBufferAttribute(own, vertex));
  return [...colour.toArray().map((v) => v.toFixed(4)), material.roughness, material.metalness, material.side, material.map?.uuid].join(",");
};

/** 描かれる三角形の、世界座標での重心と法線の向き（裏返りも見つかる）。見える色ごと。 */
function trianglesOf(root) {
  root.updateMatrixWorld(true);
  const out = [];
  root.traverseVisible((mesh) => {
    if (!mesh.isMesh) return;
    const position = mesh.geometry.getAttribute("position");
    const index = mesh.geometry.index;
    const flipped = mesh.matrixWorld.determinant() < 0;
    const materialAt = (i) => (Array.isArray(mesh.material)
      ? mesh.material[mesh.geometry.groups.find(({ start, count }) => i >= start && i < start + count).materialIndex]
      : mesh.material);
    for (let i = 0; i < (index ? index.count : position.count); i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, index ? index.getX(i + k) : i + k).applyMatrix4(mesh.matrixWorld));
      const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize().multiplyScalar(flipped ? -1 : 1);
      const middle = a.add(b).add(c).divideScalar(3);
      out.push([seen(materialAt(i), mesh.geometry, index ? index.getX(i) : i), mesh.castShadow, ...[...middle, ...normal].map((v) => (Math.round(v * 100) / 100 + 0).toFixed(2))].join(" "));
    }
  });
  return out.sort();
}

test("部品をまとめても、描く三角形・材質・影は変わらず、mesh だけが減る", () => {
  const steel = Object.assign(new THREE.MeshStandardMaterial(), { name: "steel" });
  const glass = Object.assign(new THREE.MeshStandardMaterial({ transparent: true }), { name: "glass" });
  const root = new THREE.Group();
  root.position.set(-900, 3, 250);
  root.rotation.y = 0.4;
  const inner = new THREE.Group();
  inner.position.set(5, 0, -2);
  inner.rotation.y = -0.7;
  root.add(inner);
  const add = (parent, material, x, castShadow = true) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3, 0.6), material);
    mesh.position.set(x, 1.5, 0);
    mesh.castShadow = castShadow;
    parent.add(mesh);
    return mesh;
  };
  for (let x = 0; x < 6; x += 1) add(x % 2 ? inner : root, steel, x);
  add(root, steel, 8).scale.x = -1;
  add(root, steel, 9, false);
  const panes = [add(root, glass, 10), add(root, glass, 11)];
  const hidden = add(root, steel, 12);
  hidden.visible = false;
  const columns = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), steel, 2);
  root.add(columns);

  const before = trianglesOf(root);
  // 影を落とす7枚が1つに。影を落とさない1枚は別のまま。
  assert.deepEqual(mergeStaticParts(root).map((mesh) => mesh.castShadow), [true, false]);
  assert.deepEqual(trianglesOf(root), before);
  // 半透明の物（奥から描く並びが要る）・隠してある物・InstancedMesh は、そのまま残る。
  for (const kept of [...panes, hidden, columns]) assert.ok(kept.parent === root);
});

test("離れた部品は、別の束にする", () => {
  const material = new THREE.MeshStandardMaterial();
  const root = new THREE.Group();
  for (const x of [10, 12, 400, 402]) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
    mesh.position.set(x, 0, 10);
    root.add(mesh);
  }
  const merged = mergeStaticParts(root);
  assert.equal(merged.length, 2);
  for (const mesh of merged) assert.ok(mesh.geometry.boundingSphere.radius < 10);
});

test("面ごとに材質を持つ箱は、材質1つにつき1回だけ描く形になる", () => {
  const [side, face] = [0.4, 0.9].map((roughness) => new THREE.MeshStandardMaterial({ roughness }));
  const root = new THREE.Group();
  root.rotation.y = 0.3;
  for (const x of [0, 500]) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1, 0.3), [side, side, side, side, face, face]);
    box.position.set(x, 2, 0);
    box.castShadow = true;
    root.add(box);
  }
  const before = trianglesOf(root);
  mergeStaticParts(root, Infinity);
  assert.deepEqual(trianglesOf(root), before);
  assert.deepEqual(root.children.map((mesh) => mesh.material.roughness).sort(), [0.4, 0.9]);
});

const plate = (material, x, z = 0) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.5), material);
  mesh.position.set(x, 1, z);
  return mesh;
};

test("色だけが違う材質は、棟をまたいで1つになり、見える色は変わらない", () => {
  const paints = createPaints();
  const colours = [0xb03a2e, 0x1c1c1a, 0xd9d4c6];
  const houses = [0, 1].map((n) => {
    const root = new THREE.Group();
    root.position.z = n * 40;
    colours.forEach((color, i) => root.add(plate(new THREE.MeshStandardMaterial({ color, roughness: 0.8 }), i * 2)));
    // 粗さの違う屋根は、別の材質のまま。
    root.add(plate(new THREE.MeshStandardMaterial({ color: 0x445566, roughness: 0.5 }), 9));
    // 頂点の色も持つ板。
    const striped = plate(new THREE.MeshStandardMaterial({ color: 0x808080, roughness: 0.8, vertexColors: true }), 12);
    striped.geometry.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: 24 * 3 }, (_, i) => (i % 5) / 5), 3));
    root.add(striped);
    // 頂点の色を持っていても、材質が読まない板。
    const ignored = plate(new THREE.MeshStandardMaterial({ color: 0x336699, roughness: 0.8 }), 15);
    ignored.geometry.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(24 * 3), 3));
    root.add(ignored);
    return root;
  });
  const before = houses.map(trianglesOf);
  houses.forEach((root) => mergeStaticParts(root, Infinity, paints));
  assert.deepEqual(houses.map(trianglesOf), before);
  const materials = new Set(houses.flatMap((root) => root.children.map((mesh) => mesh.material)));
  assert.equal(materials.size, 2);
});

test("差し込みは、まとめた材質にも、まとめずに残る部品にも1度だけ掛かる", () => {
  const hooked = [];
  const paints = createPaints((copy) => { hooked.push(copy); return copy; });
  const root = new THREE.Group();
  const wall = new THREE.MeshStandardMaterial({ color: 0xcc8844 });
  const bars = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), wall, 2);
  root.add(plate(wall, 0), plate(new THREE.MeshStandardMaterial({ color: 0x224466 }), 2), bars);
  mergeStaticParts(root, Infinity, paints);
  assert.ok(root.children.every((mesh) => hooked.includes(mesh.material)));
  assert.equal(new Set(hooked).size, 2);
  // 頂点に色を持たない物は、材質が色を持つ。
  assert.equal(bars.material.color.getHex(), 0xcc8844);
  assert.equal(wall.color.getHex(), 0xcc8844);
});

test("差し込みを持つ材質は、写すと差し込みが落ちるので、そのまま使う", () => {
  const plain = new THREE.MeshStandardMaterial({ color: 0x667788 });
  const tinted = new THREE.MeshStandardMaterial({ color: 0x667788 });
  tinted.sunTintNode = {};
  const root = new THREE.Group();
  root.add(plate(plain, 0), plate(tinted, 2), plate(tinted, 4));
  mergeStaticParts(root, Infinity);
  assert.ok(root.children.some((mesh) => mesh.material === tinted));
  assert.equal(root.children.length, 2);
});
