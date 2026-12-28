import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { installArrayRelease, installFirstDraw, keepArrays, releaseArraysAfterUpload, releaseIfDrawnOnly, releasesArrays } from "../../../content/tamaden-1969/runtime/gpuOnlyGeometry.ts";

// three の `_attributes.update` の代わり。送った時点の配列の長さを覚える。
const rendererWithUploads = () => {
  const uploaded = new Map();
  const renderer = { _attributes: { update(attribute) { uploaded.set(attribute, (attribute.array ?? attribute.data.array).length); } } };
  installArrayRelease(renderer);
  return { renderer, uploaded, upload: (geometry) => {
    for (const attribute of Object.values(geometry.attributes)) renderer._attributes.update(attribute, 1);
    if (geometry.index) renderer._attributes.update(geometry.index, 2);
  } };
};

test("印を付けた形は、送るときは中身があり、送ったあとは空になる。描く数と囲みは残る", () => {
  const { uploaded, upload } = rendererWithUploads();
  const geometry = new THREE.BoxGeometry(2, 3, 4);
  const count = geometry.attributes.position.count;
  const indexCount = geometry.index.count;
  releaseArraysAfterUpload(geometry);
  upload(geometry);
  assert.equal(uploaded.get(geometry.attributes.position), count * 3);
  assert.equal(geometry.attributes.position.array.length, 0);
  assert.ok(geometry.attributes.position.array instanceof Float32Array);
  assert.equal(geometry.index.array.length, 0);
  assert.equal(geometry.attributes.position.count, count);
  assert.equal(geometry.index.count, indexCount);
  assert.deepEqual(geometry.boundingBox.max.toArray(), [1, 1.5, 2]);
  assert.ok(geometry.boundingSphere.radius > 2.6);
});

test("印の無い形は、送っても配列を残す（ray・複製・まとめ直しが読む）", () => {
  const { upload } = rendererWithUploads();
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  upload(geometry);
  assert.equal(geometry.attributes.position.array.length, geometry.attributes.position.count * 3);
});

test("交互に詰めた配列は、元の buffer ごと空にする", () => {
  const { upload } = rendererWithUploads();
  const buffer = new THREE.InterleavedBuffer(new Float32Array(5 * 6), 5);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.InterleavedBufferAttribute(buffer, 3, 0));
  geometry.setAttribute("uv", new THREE.InterleavedBufferAttribute(buffer, 2, 3));
  releaseArraysAfterUpload(geometry);
  upload(geometry);
  assert.equal(buffer.array.length, 0);
  assert.equal(geometry.attributes.position.count, 6);
});

/** 初めて描く所まで通す：入口（`_objects.get`）で印を付け、送る。 */
const drawn = (root, ...meshes) => {
  const { renderer, upload } = rendererWithUploads();
  renderer._objects = { get: () => null };
  installFirstDraw(renderer, releaseIfDrawnOnly);
  for (const mesh of meshes) { renderer._objects.get(mesh); upload(mesh.geometry); }
};
const lengths = (geometry) => ({ position: geometry.attributes.position.array.length, normal: geometry.attributes.normal.array.length, index: geometry.index.array.length });

test("根の下の形は描いたら捨て、名前か印で残すと言った配列だけが残る。根の外は捨てない", () => {
  const root = new THREE.Group();
  const branch = new THREE.Group();
  root.add(branch);
  releasesArrays(root, (name) => (name === "road" ? ["position", "index"] : []));
  root.userData = {}; // 版を替えると、根の userData は入れ替わる
  const [wall, road, tile, needle, outside] = ["wall", "road", "tile", "needle", "outside"].map((name) => Object.assign(new THREE.Mesh(new THREE.BoxGeometry()), { name }));
  branch.add(wall, road, tile, needle);
  keepArrays(tile.geometry, ["index"]);
  keepArrays(needle.geometry, "all");
  drawn(root, wall, road, tile, needle, outside);
  assert.deepEqual(lengths(wall.geometry), { position: 0, normal: 0, index: 0 });
  assert.deepEqual(lengths(road.geometry), { position: 72, normal: 0, index: 36 });
  assert.deepEqual(lengths(tile.geometry), { position: 0, normal: 0, index: 36 });
  assert.deepEqual(lengths(needle.geometry), { position: 72, normal: 72, index: 36 });
  assert.deepEqual(lengths(outside.geometry), { position: 72, normal: 72, index: 36 });
});

test("棟ごとの値を形に持つ物は、広げるときに形ごと写すので、何も捨てない", () => {
  const root = new THREE.Group();
  releasesArrays(root);
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 2);
  mesh.geometry.setAttribute("instanceRoof", new THREE.InstancedBufferAttribute(new Float32Array(2), 1));
  root.add(mesh);
  drawn(root, mesh);
  assert.deepEqual(lengths(mesh.geometry), { position: 72, normal: 72, index: 36 });
  assert.equal(mesh.geometry.attributes.instanceRoof.array.length, 2);
});
